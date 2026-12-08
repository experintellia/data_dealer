// @ts-nocheck — plain-JS test like the rest of tests/
/**
 * What happens when the messenger delivers updates badly, and which of the
 * mitigations keep the game consistent anyway.
 *
 * webxdc promises nothing about delivery: "assume that updates may be
 * reordered and some updates may be lost" (webxdc.org docs, FAQ).  The device
 * that sent an update always has it, in order, so the cases that matter are:
 *
 *   - the SAME player's other device (phone + desktop on one account): its
 *     history is the order updates arrived there, replayed on every start;
 *   - OTHER players, who only use our updates for the leaderboard row.
 *
 * Mitigations under test:
 *   - absolute values on the wire (game_values snapshots, token shares), so
 *     the next update repairs a lost one (#387 compact format keeps this);
 *   - the per-player `seq` counter (#388) and the receive-side sequencer
 *     (#389): early updates wait up to 15 s for a missing one, a gap is
 *     released in order, forks (two devices at once) are reported;
 *   - leaderboard rows ordered by seq, not by the sender's clock (#388);
 *   - handlers wait for their own echo (#385).
 *
 * "Truth" is the sending device's own state, replayed in send order.  A
 * failure names its seed: re-run with SIM_SEED=<n>, sweep with SIM_SEEDS=<n>.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importSave, loadGame } from '../../scripts/LocalEngine.js';
import { getState, getSyncReport } from '../../scripts/boot.js';
import { clearOverride, now, setOverride } from '../../scripts/clock.js';
import { materialize } from '../../scripts/materializer.js';
import { GAP_TIMEOUT_MS } from '../../scripts/sequencer.js';
import {
  chatOf,
  deliver,
  makeChat,
  makeRng,
  persistentView,
  playRandom,
  startPlayer,
  stopPlayer,
} from './_sim.js';

const T0 = 1_700_000_000_000;
const ALICE = 'alice@example.org';
const BOB = 'bob@example.org';
const STEPS = Number(process.env.SIM_STEPS) || 150;
const SEEDS = process.env.SIM_SEED
  ? [Number(process.env.SIM_SEED)]
  : Array.from({ length: Number(process.env.SIM_SEEDS) || 6 }, (_, i) => i + 1);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  setOverride(T0);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  stopPlayer();
  clearOverride();
});

/** Alice plays a random session on her phone; returns the sent payloads. */
async function phoneSession(seed, steps = STEPS) {
  const chat = makeChat();
  await startPlayer(chat, ALICE);
  await playRandom(makeRng(seed), steps);
  // The phone's charge-ready timers would fire on the next device's state.
  vi.clearAllTimers();
  return chat.updates.map((u) => u.payload);
}

/**
 * The current state as the game shows it: materialized to the game clock, so
 * a charge-ready timer left over from an earlier device in this process
 * (which materializes the state it finds) can't make two views differ.
 */
const shown = () => persistentView(materialize(getState(), now()).state);

/** Alice's state on a device whose history is `payloads`, in this order. */
async function replayAs(addr, payloads) {
  await startPlayer(chatOf(payloads), addr);
  return { view: shown(), report: getSyncReport() };
}

/** Top-level LocalState keys where two views differ. */
function diffKeys(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();
}

const isOwn = (p) => p && p.kind === 'delta' && p.addr === ALICE && typeof p.seq === 'number';

/** Move each own update up to `k` places later, as a slow transport might. */
function displace(payloads, rng, k) {
  const keyed = payloads.map((p, i) => ({ p, at: i + (rng.next() < 0.4 ? rng.int(k + 1) : 0) }));
  keyed.sort((x, y) => x.at - y.at);
  return keyed.map((x) => x.p);
}

const LEADERBOARD = ['cash', 'profiles', 'xp', 'level', 'spent'];
const row = (state, addr) => {
  const r = (state.peers || {})[addr] || {};
  return Object.fromEntries(LEADERBOARD.map((k) => [k, r[k]]));
};

// ---------------------------------------------------------------------------
// Alice's second device: reordered, duplicated, lost and late updates
// ---------------------------------------------------------------------------

describe.each(SEEDS)("Alice's second device, seed %i", (seed) => {
  it.each([2, 8, 40])('updates displaced up to %i places rebuild the same game', async (k) => {
    const sent = await phoneSession(seed);
    const truth = (await replayAs(ALICE, sent)).view;
    const moved = displace(sent, makeRng(seed * 31 + k), k);
    const { view, report } = await replayAs(ALICE, moved);
    expect(diffKeys(view, truth), `seed ${seed}, k ${k}`).toEqual([]);
    expect(report).toMatchObject({ gaps: 0, late: 0, forks: 0, held: 0 });
  });

  it('every update delivered twice, straight after itself, changes nothing', async () => {
    const sent = await phoneSession(seed);
    const truth = (await replayAs(ALICE, sent)).view;
    const { view, report } = await replayAs(
      ALICE,
      sent.flatMap((p) => [p, p])
    );
    expect(diffKeys(view, truth), `seed ${seed}`).toEqual([]);
    expect(report).toMatchObject({ gaps: 0, forks: 0, held: 0 });
  });

  it('an old update delivered again at the end changes nothing', async () => {
    const sent = await phoneSession(seed);
    const truth = (await replayAs(ALICE, sent)).view;
    const own = sent.filter(isOwn);
    const rng = makeRng(seed ^ 0xd0b);
    // A few re-deliveries of earlier updates after the whole history.
    const again = [0, 1, 2].map(() => own[rng.int(own.length - 1)]);
    const { view, report } = await replayAs(ALICE, [...sent, ...again]);
    expect(diffKeys(view, truth), `seed ${seed}, seqs ${again.map((p) => p.seq)}`).toEqual([]);
    expect(report.forks).toBe(0);
  });

  it('an update that arrives after the 15 s wait was given up changes nothing once it lands', async () => {
    const sent = await phoneSession(seed);
    const truth = (await replayAs(ALICE, sent)).view;
    const own = sent.filter(isOwn);
    const late = own[Math.floor(own.length / 3)];

    // The desktop is running; everything else arrives, then the wait expires…
    const desk = makeChat();
    await startPlayer(desk, ALICE);
    for (const p of sent) if (p !== late) deliver(desk, p);
    vi.advanceTimersByTime(GAP_TIMEOUT_MS + 1);
    expect(getSyncReport()).toMatchObject({ gaps: 1, held: 0 });
    // …and only then does the missing update arrive.
    deliver(desk, late);
    expect(getSyncReport().late).toBe(1);
    const live = shown();
    expect(diffKeys(live, truth), `seed ${seed}, late seq ${late.seq} (${late.op})`).toEqual([]);

    // The desktop's next cold start replays the same arrival order.
    const cold = (
      await replayAs(
        ALICE,
        desk.updates.map((u) => u.payload)
      )
    ).view;
    expect(diffKeys(cold, truth), `seed ${seed}, cold start`).toEqual([]);
  });

  it('an update that arrives late but within 15 s is put back in order', async () => {
    const sent = await phoneSession(seed);
    const truth = (await replayAs(ALICE, sent)).view;
    const own = sent.filter(isOwn);
    const late = own[Math.floor(own.length / 3)];
    const desk = makeChat();
    await startPlayer(desk, ALICE);
    for (const p of sent) if (p !== late) deliver(desk, p);
    vi.advanceTimersByTime(GAP_TIMEOUT_MS - 1000);
    expect(getSyncReport().held).toBeGreaterThan(0);
    deliver(desk, late);
    expect(getSyncReport()).toMatchObject({ gaps: 0, late: 0, held: 0 });
    expect(diffKeys(shown(), truth), `seed ${seed}`).toEqual([]);
  });

  it('game_values heal after a lost update once a later update carries them', async () => {
    const sent = await phoneSession(seed);
    const truth = (await replayAs(ALICE, sent)).view;
    const own = sent.filter(isOwn);
    const bad = [];
    for (const lost of own) {
      const rest = sent.filter((p) => p !== lost);
      const laterGv = rest.some(
        (p) => isOwn(p) && p.seq > lost.seq && p.result && p.result.game_values
      );
      if (!laterGv) continue;
      const { view } = await replayAs(ALICE, rest);
      const gvDiff = Object.keys(truth.game_values).filter(
        (k) => view.game_values[k] !== truth.game_values[k]
      );
      if (gvDiff.length) bad.push(`seq ${lost.seq} ${lost.op}: ${gvDiff.join(',')}`);
    }
    expect(bad, `seed ${seed}`).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Which lost updates self-heal (report, plus the ones that must)
// ---------------------------------------------------------------------------

describe('a lost update, op by op', () => {
  it('only the ops that build structure stay lost; snapshots heal', async () => {
    // op → { lost, healed, keys: Set of keys still wrong at the end }
    const table = {};
    for (const seed of SEEDS) {
      const sent = await phoneSession(seed);
      const truth = (await replayAs(ALICE, sent)).view;
      for (const lost of sent.filter(isOwn)) {
        const { view } = await replayAs(
          ALICE,
          sent.filter((p) => p !== lost)
        );
        const keys = diffKeys(view, truth).filter((k) => k !== 'last_seq');
        const t = (table[lost.op] ||= { lost: 0, healed: 0, keys: new Set() });
        t.lost++;
        if (!keys.length) t.healed++;
        keys.forEach((k) => t.keys.add(k));
      }
    }
    const lines = Object.entries(table)
      .sort()
      .map(
        ([op, t]) =>
          `${op}: ${t.healed}/${t.lost} healed; stays wrong: ${[...t.keys].join(', ') || '-'}`
      );
    console.log(`lost-update healing over seeds ${SEEDS.join(',')}:\n  ${lines.join('\n  ')}`);

    // Ops whose whole effect is an absolute value that a later update of any
    // kind re-sends must never leave a lasting difference.
    for (const op of ['recheckMissions', 'achievement']) {
      if (table[op]) expect(table[op].keys.size, `${op}: ${[...table[op].keys]}`).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Bob's leaderboard row for Alice
// ---------------------------------------------------------------------------

describe.each(SEEDS)("Bob's leaderboard row for Alice, seed %i", (seed) => {
  it('converges under reordering, duplicates and late old updates', async () => {
    const sent = await phoneSession(seed);
    await startPlayer(chatOf(sent), BOB);
    const truth = row(getState(), ALICE);
    expect(truth.cash).toBeDefined();

    const rng = makeRng(seed ^ 0xb0b);
    const own = sent.filter(isOwn);
    const variants = {
      displaced: displace(sent, rng, 20),
      duplicated: sent.flatMap((p) => (rng.next() < 0.2 ? [p, p] : [p])),
      'old ones again at the end': [...sent, own[0], own[Math.floor(own.length / 2)]],
      'lost middle update': sent.filter((p) => p !== own[Math.floor(own.length / 2)]),
    };
    for (const [name, payloads] of Object.entries(variants)) {
      await startPlayer(chatOf(payloads), BOB);
      expect(row(getState(), ALICE), `seed ${seed}: ${name}`).toEqual(truth);
    }
  });

  it('shows the last update even when it arrives first', async () => {
    const sent = await phoneSession(seed);
    await startPlayer(chatOf(sent), BOB);
    const truth = row(getState(), ALICE);
    const last = sent.filter(isOwn).at(-1);
    await startPlayer(chatOf([last, ...sent.filter((p) => p !== last)]), BOB);
    expect(row(getState(), ALICE)).toEqual(truth);
  });
});

// ---------------------------------------------------------------------------
// Two devices of one player acting at the same time
// ---------------------------------------------------------------------------

describe.each(SEEDS)('two devices playing at once, seed %i', (seed) => {
  it('both devices see a fork, and report what each ends up with', async () => {
    const common = await phoneSession(seed, 60);

    // Both start from the shared history, then act before syncing.
    const phone = chatOf(common);
    await startPlayer(phone, ALICE);
    await playRandom(makeRng(seed + 100), 25);
    const phoneNew = phone.updates.slice(common.length).map((u) => u.payload);

    const desk = chatOf(common);
    await startPlayer(desk, ALICE);
    await playRandom(makeRng(seed + 200), 25);
    const deskNew = desk.updates.slice(common.length).map((u) => u.payload);

    // Then each receives the other's updates.
    const onPhone = await replayAs(ALICE, [...common, ...phoneNew, ...deskNew]);
    const onDesk = await replayAs(ALICE, [...common, ...deskNew, ...phoneNew]);
    // Bob receives both in some interleaving.
    await startPlayer(chatOf([...common, ...phoneNew, ...deskNew]), BOB);
    const bob1 = row(getState(), ALICE);
    await startPlayer(chatOf([...common, ...deskNew, ...phoneNew]), BOB);
    const bob2 = row(getState(), ALICE);

    const forked = phoneNew.some(isOwn) && deskNew.some(isOwn);
    if (forked) {
      expect(onPhone.report.forks).toBeGreaterThan(0);
      expect(onDesk.report.forks).toBeGreaterThan(0);
    }
    const devicesDiffer = diffKeys(onPhone.view, onDesk.view);
    console.log(
      `seed ${seed}: phone sent ${phoneNew.length}, desktop ${deskNew.length}; ` +
        `devices end up different in: ${devicesDiffer.join(', ') || 'nothing'}; ` +
        `Bob's row ${JSON.stringify(bob1) === JSON.stringify(bob2) ? 'agrees' : 'depends on arrival order'}`
    );
    // Not a pass/fail property today: concurrent play is last-writer-wins
    // (see docs/architecture.md).  What must hold: nothing throws, nothing
    // is held back, and the state stays well-formed.
    expect(onPhone.report.held).toBe(0);
    expect(onDesk.report.held).toBe(0);
    for (const v of [onPhone.view, onDesk.view]) {
      for (const [k, x] of Object.entries(v.game_values)) {
        if (typeof x === 'number') expect(Number.isFinite(x) && x >= 0, k).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Updates and save files written by older releases
// ---------------------------------------------------------------------------
//
// A newer .xdc sent into a chat is a new app with an empty history, so old
// updates reach new code when a player imports a save file exported by an
// older release, or if a messenger ever replaces the app in place.  The
// fixtures are real sessions played by those releases' own handlers (see
// tests/sim/fixtures/README.md): their update log, the state that release
// computed for each player, and Alice's exported save file.

const FIXTURES = {
  'v0.5.0 (no seq or id; same wire format as v0.4.0)': 'release-v0.5.0.json.gz',
  'master 142fd2a (seq + id, before the compact format of #387)': 'master-142fd2a.json.gz',
};

function loadFixture(file) {
  const gz = readFileSync(new URL(`./fixtures/${file}`, import.meta.url));
  return JSON.parse(gunzipSync(gz).toString('utf8'));
}

/** The fields an old release's state had, as the current code computes them. */
function sameAsOld(view, old, { skip = [] } = {}) {
  const wrong = [];
  for (const k of Object.keys(old)) {
    if (skip.includes(k)) continue;
    if (JSON.stringify(view[k]) !== JSON.stringify(old[k])) wrong.push(k);
  }
  return wrong;
}

describe.each(Object.entries(FIXTURES))('history from %s', (_name, file) => {
  const fx = loadFixture(file);

  it.each([ALICE, BOB])('replays to the state that release computed for %s', async (addr) => {
    setOverride(fx.now);
    await startPlayer(chatOf(fx.updates), addr);
    await loadGame();
    const view = persistentView(getState());
    // peers: rows gained fields since (last_seen_serial); compared below.
    expect(sameAsOld(view, fx.finals[addr], { skip: ['peers', 'game_values'] })).toEqual([]);
    // #388 deliberately pauses the AP regen clock while AP is full, so an
    // idle player's ap_update now reads "now"; every other value must match.
    const { ap_update: _a, ...gv } = view.game_values;
    const { ap_update: _b, ...oldGv } = fx.finals[addr].game_values;
    expect(gv).toEqual(oldGv);
    for (const [peer, oldRow] of Object.entries(fx.finals[addr].peers || {})) {
      expect(row(view, peer), peer).toEqual(row({ peers: { [peer]: oldRow } }, peer));
    }
  });

  it('a save file that release exported imports to the same game', async () => {
    const chat = makeChat();
    setOverride(fx.now);
    chat.filesToImport.push(fx.save);
    await startPlayer(chat, ALICE);
    expect((await importSave()).result).toEqual({ ok: true });
    await startPlayer(chat, ALICE);
    await loadGame();
    // A save carries own progress only; the update counter belongs to the chat.
    const skip = ['peers', 'last_seq'];
    expect(sameAsOld(persistentView(getState()), fx.finals[ALICE], { skip })).toEqual([]);
  });

  it('playing on with the current release keeps cold starts and other devices consistent', async () => {
    const chat = chatOf(fx.updates);
    await startPlayer(chat, ALICE);
    await playRandom(makeRng(7), 80);
    vi.clearAllTimers();
    const all = chat.updates.map((u) => u.payload);
    const truth = (await replayAs(ALICE, all)).view;
    // Another device of Alice's gets the new updates reordered.
    const old = all.slice(0, fx.updates.length);
    const moved = displace(all.slice(fx.updates.length), makeRng(8), 10);
    const { view, report } = await replayAs(ALICE, [...old, ...moved]);
    expect(diffKeys(view, truth)).toEqual([]);
    expect(report).toMatchObject({ gaps: 0, late: 0, forks: 0, held: 0 });
  });
});
