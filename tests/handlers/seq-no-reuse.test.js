// @ts-nocheck — plain-JS test like the rest of tests/
/**
 * A device must never number two different updates with the same seq.
 * The receive-side sequencer reports that as a fork ("played on two devices
 * at once") and the player sees a warning, so a reused seq on ONE device is
 * a false alarm.  Two ways it could happen:
 *
 *   - the own echo arrives after the 10 s echo timeout: the next action was
 *     numbered from state.last_seq, which the missing echo had not raised;
 *   - an own update that the listener could not apply (applyDelta threw)
 *     never raised state.last_seq either.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markTokenSeen, setEmitter } from '../../scripts/LocalEngine.js';
import {
  ECHO_TIMEOUT_MS,
  __resetBootForTest,
  boot,
  getSyncReport,
  setState,
} from '../../scripts/boot.js';
import { clearOverride, setOverride } from '../../scripts/clock.js';
import { FIXED_NOW, mkState } from './_fixtures.js';

const ME = 'test@local';
let sent;
let delays;
let listener;

function install() {
  sent = [];
  delays = [];
  listener = null;
  globalThis.webxdc = {
    selfAddr: ME,
    selfName: 'Test',
    sendUpdate(update) {
      const entry = { ...JSON.parse(JSON.stringify(update)), serial: sent.length + 1 };
      entry.max_serial = entry.serial;
      sent.push(entry.payload);
      const delay = delays.length ? delays.shift() : 0;
      setTimeout(() => listener && listener(entry), delay);
    },
    setUpdateListener(cb) {
      listener = cb;
      return Promise.resolve();
    },
  };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  setOverride(FIXED_NOW);
  install();
  __resetBootForTest();
  await boot({ selfAddr: ME });
  setEmitter(() => {});
  setState(mkState());
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  clearOverride();
  setEmitter(null);
  __resetBootForTest();
  delete globalThis.webxdc;
});

describe('seq is never reused on one device', () => {
  it('after an echo that arrives later than the echo timeout', async () => {
    delays.push(ECHO_TIMEOUT_MS + 2_000); // first echo is late
    const first = markTokenSeen('token001');
    await vi.advanceTimersByTimeAsync(ECHO_TIMEOUT_MS);
    await first; // gave up waiting
    const second = markTokenSeen('token002');
    await vi.advanceTimersByTimeAsync(5_000);
    await second;

    const seqs = sent.filter((p) => p.kind === 'delta').map((p) => p.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(getSyncReport()).toMatchObject({ forks: 0, held: 0 });
  });

  it('after an own update the listener could not apply', async () => {
    // A malformed own update (legacy integrate with a non-array `nodes`)
    // makes applyDelta throw; boot.ts skips it.
    webxdc.sendUpdate({
      payload: {
        kind: 'delta',
        addr: ME,
        op: 'integrateCollected',
        args: ['cq_x'],
        result: { nodes: 'not-an-array' },
        seq: 1,
        id: 'bad1',
        ts: FIXED_NOW,
      },
    });
    await vi.advanceTimersByTimeAsync(0);

    const p = markTokenSeen('token001');
    await vi.advanceTimersByTimeAsync(0);
    await p;

    expect(sent.at(-1).seq).toBe(2);
    expect(getSyncReport().forks).toBe(0);
  });
});
