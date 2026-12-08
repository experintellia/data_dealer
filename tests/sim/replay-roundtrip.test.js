// @ts-nocheck — plain-JS test like the rest of tests/
/**
 * Wire-format and replay properties, checked over seeded random sessions.
 *
 * The game has no server: a player's progress IS the list of webxdc updates
 * they sent, replayed on every cold start and on every other device in the
 * chat.  The handler suites check each op on hand-built states; these tests
 * play long random sessions through the real handlers (starting from a fresh
 * game, no setState shortcuts) and check that:
 *
 *   1. every payload survives JSON (what a messenger actually stores);
 *   2. a cold start that replays the JSON log rebuilds the live state;
 *   3. another player replaying the same log keeps their own state and sees
 *      a consistent leaderboard entry for the first player;
 *   4. a save exported and imported into a fresh chat restores the game;
 *   5. game_values stay finite and non-negative throughout.
 *
 * A failure names its seed: re-run just that one with SIM_SEED=<n>, or sweep
 * more seeds locally with SIM_SEEDS=<count>.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAVE_FILE_NAME, exportSave, importSave, loadGame } from '../../scripts/LocalEngine.js';
import { getState } from '../../scripts/boot.js';
import { clearOverride, now, setOverride } from '../../scripts/clock.js';
import { materialize } from '../../scripts/materializer.js';
import { makeChat, makeRng, persistentView, playRandom, startPlayer, stopPlayer } from './_sim.js';

const T0 = 1_700_000_000_000;
const STEPS = Number(process.env.SIM_STEPS) || 250;
// SIM_SEED=<n> replays one seed; SIM_SEEDS=<count> runs a longer sweep.
const SEEDS = process.env.SIM_SEED
  ? [Number(process.env.SIM_SEED)]
  : Array.from({ length: Number(process.env.SIM_SEEDS) || 8 }, (_, i) => i + 1);
const ALICE = 'alice@example.org';
const BOB = 'bob@example.org';

beforeEach(() => {
  // Charge-ready timers would otherwise fire after the test has torn the
  // engine down.  The game clock is the injectable one, not these timers.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  setOverride(T0);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  stopPlayer();
  clearOverride();
});

/** Play one random session as Alice; returns the chat and her live state. */
async function aliceSession(seed, opts) {
  const chat = makeChat();
  await startPlayer(chat, ALICE);
  const log = await playRandom(makeRng(seed), STEPS, opts);
  // Reopening the app runs loadGame, which materializes to "now".
  await loadGame();
  return { chat, log, live: getState() };
}

describe.each(SEEDS)('random session, seed %i', (seed) => {
  it('every update payload survives a JSON round trip unchanged', async () => {
    const { chat } = await aliceSession(seed);
    expect(chat.wire.length).toBeGreaterThan(0);
    for (const { sent, text } of chat.wire) {
      // What the sender's handler built vs what every device replays.
      expect(JSON.parse(text).payload, text.slice(0, 200)).toEqual(sent);
    }
  });

  it('no update payload grows with the size of the database', async () => {
    const { chat } = await aliceSession(seed);
    // integrateCollected used to re-send every token node whole, so it grew
    // with (tokens × tokens); a token charge carried the whole token map.
    // Per update: a fixed envelope plus at most ~40 bytes per token share.
    const tokens = new Set();
    for (const { sent } of chat.wire) {
      const shares = sent && sent.result && sent.result.shares;
      if (shares) for (const g of Object.keys(shares)) tokens.add(g);
    }
    const budget = 2048 + 40 * tokens.size;
    const over = chat.wire
      .filter(({ text }) => text.length > budget)
      .map(({ sent, text }) => `${sent.op || sent.kind}: ${text.length} B`);
    expect(over, `seed ${seed}, budget ${budget} B`).toEqual([]);
  });

  it('a cold start replaying the log rebuilds the live state', async () => {
    const { chat, live, log } = await aliceSession(seed);
    const liveView = persistentView(live);

    const replayed = await startPlayer(chat, ALICE);
    await loadGame();
    const coldView = persistentView(getState());

    expect(coldView, `seed ${seed}, actions: ${log.join(' ')}`).toEqual(liveView);
    expect(replayed.nodes.length).toBe(live.nodes.length);
  });

  it("another player replaying the log keeps their own game and sees Alice's score", async () => {
    const { chat, live } = await aliceSession(seed);

    await startPlayer(chat, BOB);
    await loadGame();
    const bob = getState();

    // Bob's own game is the untouched starting game.
    expect(bob.addr).toBe(BOB);
    expect(bob.nodes.map((n) => n.full_path)).toEqual(['Imperium.database001']);
    expect(bob.game_values.cash_spent).toBe(0);

    // Bob's leaderboard entry for Alice tracks her actual totals.
    const entry = bob.peers[ALICE];
    expect(entry, 'Alice missing from Bob peers').toBeDefined();
    const gv = live.game_values;
    expect(entry, `seed ${seed}`).toMatchObject({
      cash: gv.cash_value,
      profiles: gv.profiles_value,
      xp: gv.xp_value,
      level: gv.xp_level,
      spent: gv.cash_spent,
    });
    if (live.display_name) expect(entry.display_name).toBe(live.display_name);
  });

  it('a save exported with exportSave and loaded with importSave in a new chat restores the game', async () => {
    const { chat, live } = await aliceSession(seed);
    expect((await exportSave()).result.ok).toBe(true);
    const file = chat.sentFiles.at(-1);
    expect(file.name).toBe(SAVE_FILE_NAME);

    // A different chat: Alice imports the file, then the app reloads.
    const chat2 = makeChat();
    chat2.filesToImport.push(file);
    await startPlayer(chat2, ALICE);
    expect((await importSave()).result).toEqual({ ok: true });
    await startPlayer(chat2, ALICE);
    await loadGame();

    const restored = persistentView(getState());
    const expected = persistentView(live);
    for (const key of Object.keys(expected)) {
      if (key === 'peers') continue; // saves carry own progress only
      // The update counter belongs to a chat's history, not to the save.
      if (key === 'last_seq') continue;
      expect(restored[key], `seed ${seed}: ${key}`).toEqual(expected[key]);
    }
  });

  it('game_values stay finite and non-negative after every action', async () => {
    const bad = [];
    await aliceSession(seed, {
      afterStep(s, log) {
        if (bad.length) return;
        for (const [k, v] of Object.entries(s.game_values)) {
          if (typeof v !== 'number') continue;
          if (!Number.isFinite(v) || v < 0) bad.push(`${k}=${v} after ${log.join(' ')}`);
        }
      },
    });
    expect(bad).toEqual([]);
  });
});

describe('materialize composes over time', () => {
  it.each(SEEDS)('seed %i: materializing in steps equals materializing once', async (seed) => {
    const { live } = await aliceSession(seed);
    const t = now();
    const rng = makeRng(seed ^ 0x5eed);
    const end = t + 12 * 3_600_000;

    const once = materialize(live, end).state;
    let stepped = live;
    let at = t;
    while (at < end) {
      at = Math.min(end, at + 1 + rng.int(3 * 3_600_000));
      stepped = materialize(stepped, at).state;
    }
    expect(persistentView(stepped)).toEqual(persistentView(once));
  });
});

describe('two players taking turns in one chat', () => {
  it.each(SEEDS)("seed %i: each player's game depends only on their own updates", async (seed) => {
    const chat = makeChat();
    const rng = makeRng(seed);
    for (let round = 0; round < 6; round++) {
      for (const addr of [ALICE, BOB]) {
        await startPlayer(chat, addr);
        await playRandom(rng, 40);
      }
    }

    for (const addr of [ALICE, BOB]) {
      // The shared chat, as this player sees it on a cold start…
      await startPlayer(chat, addr);
      await loadGame();
      const { peers: _p, ...shared } = persistentView(getState());

      // …vs a chat that only ever held this player's own updates.
      const solo = makeChat();
      solo.updates = chat.updates
        .filter((u) => u.payload && u.payload.addr === addr)
        .map((u, i) => ({ ...u, serial: i + 1, max_serial: i + 1 }));
      await startPlayer(solo, addr);
      await loadGame();
      const { peers: _q, ...alone } = persistentView(getState());

      expect(shared, `seed ${seed}, ${addr}`).toEqual(alone);
    }
  });
});
