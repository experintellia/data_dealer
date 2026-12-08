// @ts-nocheck — plain-JS test like the rest of tests/
/**
 * One player, two devices (the same chat account on phone and desktop).
 *
 * The sending device always replays its own updates in send order.  Another
 * device of the same player may receive them reordered or not at all; the
 * sequencer in boot.ts puts them back in seq order before they reach
 * applyDelta.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadGame } from '../../scripts/LocalEngine.js';
import { getState, getSyncReport } from '../../scripts/boot.js';
import { clearOverride, setOverride } from '../../scripts/clock.js';
import { makeChat, makeRng, persistentView, playRandom, startPlayer, stopPlayer } from './_sim.js';

const T0 = 1_700_000_000_000;
const ALICE = 'alice@example.org';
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

/** A chat holding `updates` in this order, serials renumbered. */
function chatOf(updates) {
  const chat = makeChat();
  chat.updates = updates.map((u, i) => ({ ...u, serial: i + 1, max_serial: i + 1 }));
  return chat;
}

async function coldStart(chat) {
  await startPlayer(chat, ALICE);
  await loadGame();
  return persistentView(getState());
}

/** Swap some neighbouring own updates, as a second device might receive them. */
function shuffleNeighbours(updates, rng) {
  const out = updates.slice();
  for (let i = 0; i + 1 < out.length; i++) {
    if (rng.next() < 0.3) {
      [out[i], out[i + 1]] = [out[i + 1], out[i]];
      i++;
    }
  }
  return out;
}

describe.each(SEEDS)('seed %i', (seed) => {
  it('one device playing alone reports no gap, late update or fork', async () => {
    const chat = makeChat();
    await startPlayer(chat, ALICE);
    await playRandom(makeRng(seed), 150);
    expect(getSyncReport()).toEqual({ gaps: 0, late: 0, forks: 0, held: 0 });
    await coldStart(chat);
    expect(getSyncReport()).toEqual({ gaps: 0, late: 0, forks: 0, held: 0 });
  });

  it('a device that received the updates reordered rebuilds the same game', async () => {
    const chat = makeChat();
    await startPlayer(chat, ALICE);
    await playRandom(makeRng(seed), 150);
    const inOrder = await coldStart(chatOf(chat.updates));

    const shuffled = shuffleNeighbours(chat.updates, makeRng(seed ^ 0xabc));
    expect(shuffled.map((u) => u.serial)).not.toEqual(chat.updates.map((u) => u.serial));
    const reordered = await coldStart(chatOf(shuffled));

    expect(reordered, `seed ${seed}`).toEqual(inOrder);
    expect(getSyncReport()).toMatchObject({ gaps: 0, late: 0, forks: 0, held: 0 });
  });

  it('a lost update does not stall the rest of the history', async () => {
    const chat = makeChat();
    await startPlayer(chat, ALICE);
    await playRandom(makeRng(seed), 150);
    const total = chat.updates.length;
    const own = chat.updates.filter((u) => typeof u.payload.seq === 'number');
    expect(own.length).toBeGreaterThan(5);
    const lost = own[Math.floor(own.length / 2)];
    const last = own.at(-1);

    await coldStart(chatOf(chat.updates.filter((u) => u !== lost)));
    expect(getSyncReport()).toMatchObject({ gaps: 1, held: 0 });
    // Everything after the lost update was applied anyway.
    expect(getState().last_seq).toBe(last.payload.seq);
    expect(total).toBe(chat.updates.length);
  });
});

it('playing on two devices at once is reported as a fork', async () => {
  const phone = makeChat();
  await startPlayer(phone, ALICE);
  await playRandom(makeRng(1), 30);

  // The desktop has seen the same history; both now act before syncing.
  const desktop = chatOf(phone.updates);
  await startPlayer(desktop, ALICE);
  await playRandom(makeRng(2), 10);
  const desktopNew = desktop.updates.slice(phone.updates.length);
  expect(desktopNew.some((u) => typeof u.payload.seq === 'number')).toBe(true);

  await startPlayer(phone, ALICE);
  const before = phone.updates.length;
  await playRandom(makeRng(3), 10);
  expect(phone.updates.slice(before).some((u) => typeof u.payload.seq === 'number')).toBe(true);
  expect(getSyncReport().forks).toBe(0);

  // The phone then receives the desktop's updates.
  await coldStart(chatOf([...phone.updates, ...desktopNew]));
  expect(getSyncReport().forks).toBeGreaterThan(0);
});
