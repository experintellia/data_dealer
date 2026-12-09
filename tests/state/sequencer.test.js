// @ts-nocheck — plain-JS test like the rest of tests/
/**
 * The receive-side sequencer for a player's own updates.
 *
 * Every update carries `seq`, the player's own counter (1, 2, 3 …).  This
 * device always gets its own sends in order, but the player's OTHER devices
 * (same account on phone and desktop) can receive them late, out of order,
 * or not at all.  The sequencer puts them back in order, stops waiting after
 * a while so a lost update can't stall the game, and counts what it saw:
 *
 *   gap   — held updates released although an earlier seq never arrived
 *   late  — an update that arrived after its slot was given up
 *   fork  — two different updates with the same seq: the player acted on
 *           two devices at once, and the last snapshot overwrites the other
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAP_TIMEOUT_MS, createSequencer } from '../../scripts/sequencer.js';

const ME = 'alice@example.org';
const d = (seq, id = `id${seq}`, addr = ME) => ({ kind: 'delta', addr, op: 'x', seq, id });

let applied;
let seqr;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  applied = [];
  seqr = createSequencer(ME, (p) => applied.push(p.id));
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('in-order updates', () => {
  it('applies them at once', () => {
    seqr.receive(d(1));
    seqr.receive(d(2));
    expect(applied).toEqual(['id1', 'id2']);
    expect(seqr.report()).toEqual({ gaps: 0, late: 0, forks: 0, held: 0 });
  });

  it("passes other players' updates and updates without seq straight through", () => {
    seqr.receive(d(5, 'bob5', 'bob@example.org'));
    seqr.receive({ kind: 'delta', addr: ME, op: 'x', id: 'legacy' });
    seqr.receive({ kind: 'achievement', addr: ME });
    expect(applied).toEqual(['bob5', 'legacy', undefined]);
    expect(seqr.report().held).toBe(0);
  });

  it('starts from the counter already reached (older history before seq)', () => {
    const s = createSequencer(ME, (p) => applied.push(p.id), { lastSeq: 7 });
    s.receive(d(8));
    expect(applied).toEqual(['id8']);
  });
});

describe('reordered updates', () => {
  it('holds an early update until the missing one arrives, then applies both in order', () => {
    seqr.receive(d(1));
    seqr.receive(d(3));
    seqr.receive(d(4));
    expect(applied).toEqual(['id1']);
    expect(seqr.report().held).toBe(2);
    seqr.receive(d(2));
    expect(applied).toEqual(['id1', 'id2', 'id3', 'id4']);
    expect(seqr.report()).toEqual({ gaps: 0, late: 0, forks: 0, held: 0 });
  });

  it('ignores a re-delivered update, even much later, without calling it a fork', () => {
    // Applying it again would put its (older) snapshot back over newer ones.
    seqr.receive(d(1));
    seqr.receive(d(1));
    seqr.receive(d(2));
    seqr.receive(d(3));
    seqr.receive(d(2));
    expect(applied).toEqual(['id1', 'id2', 'id3']);
    expect(seqr.report().forks).toBe(0);
  });

  it('ignores a re-delivered update that is still held', () => {
    seqr.receive(d(1));
    seqr.receive(d(3));
    seqr.receive(d(3));
    seqr.receive(d(2));
    expect(applied).toEqual(['id1', 'id2', 'id3']);
  });

  it('still applies a re-delivered update without an id (it cannot be told apart)', () => {
    seqr.receive(d(1, null));
    seqr.receive(d(1, null));
    expect(applied).toHaveLength(2);
  });
});

describe('lost updates', () => {
  it('flush() releases held updates in seq order and counts the gap', () => {
    seqr.receive(d(1));
    seqr.receive(d(5));
    seqr.receive(d(3));
    seqr.flush();
    expect(applied).toEqual(['id1', 'id3', 'id5']);
    expect(seqr.report()).toEqual({ gaps: 2, late: 0, forks: 0, held: 0 });
  });

  it(`gives up waiting after ${GAP_TIMEOUT_MS} ms on its own`, () => {
    seqr.receive(d(1));
    seqr.receive(d(3));
    vi.advanceTimersByTime(GAP_TIMEOUT_MS - 1);
    expect(applied).toEqual(['id1']);
    vi.advanceTimersByTime(1);
    expect(applied).toEqual(['id1', 'id3']);
    expect(seqr.report().gaps).toBe(1);
  });

  it('still applies an update that arrives after its slot was given up, and counts it late', () => {
    seqr.receive(d(1));
    seqr.receive(d(3));
    seqr.flush();
    seqr.receive(d(2));
    expect(applied).toEqual(['id1', 'id3', 'id2']);
    expect(seqr.report()).toMatchObject({ gaps: 1, late: 1, forks: 0 });
  });

  it('hands a late update to onLate instead of applying it on top of newer ones', () => {
    const late = [];
    const s2 = createSequencer(ME, (p) => applied.push(p.id), {
      onLate: (p) => late.push(p.id),
    });
    s2.receive(d(1));
    s2.receive(d(3));
    s2.flush();
    s2.receive(d(2));
    expect(applied).toEqual(['id1', 'id3']);
    expect(late).toEqual(['id2']);
    expect(s2.report()).toMatchObject({ gaps: 1, late: 1, forks: 0 });
    // It is remembered: a re-delivery of it is ignored like any other.
    s2.receive(d(2));
    expect(late).toEqual(['id2']);
  });

  it('keeps applying in order after a gap was given up', () => {
    seqr.receive(d(2));
    seqr.flush();
    seqr.receive(d(3));
    expect(applied).toEqual(['id2', 'id3']);
    expect(seqr.report().held).toBe(0);
  });
});

describe('two devices at once', () => {
  it('counts a fork when two different updates carry the same seq, and still applies it', () => {
    const issues = [];
    const s = createSequencer(ME, (p) => applied.push(p.id), {
      onIssue: (kind, seq) => issues.push([kind, seq]),
    });
    s.receive(d(1));
    s.receive(d(2, 'phone2'));
    s.receive(d(2, 'desktop2'));
    expect(applied).toEqual(['id1', 'phone2', 'desktop2']);
    expect(s.report().forks).toBe(1);
    expect(issues).toEqual([['fork', 2]]);
  });

  it('spots a fork whose twin was held back', () => {
    seqr.receive(d(1));
    seqr.receive(d(3, 'desktop3'));
    seqr.receive(d(2, 'phone2'));
    seqr.receive(d(2, 'desktop2'));
    expect(seqr.report().forks).toBe(1);
  });
});
