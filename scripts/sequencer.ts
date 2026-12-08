// Receive-side ordering of a player's own updates by their `seq` counter.
//
// Every update a player sends carries `seq` (1, 2, 3 …; LocalEngine
// _persistDelta).  The device that sent them always gets them back in order,
// but the same player's OTHER device (the same chat account on phone and
// desktop) can receive them reordered, late or never.  Reducers mostly carry
// absolute values, yet a few ops don't commute: a collect that lands before
// its charge leaves the perp collectable again on that device.
//
// The sequencer sits between the update listener (boot.ts) and applyDelta:
//   - an own update with the next seq is applied at once, then any held
//     updates that now follow on;
//   - one that arrives early is held until the missing one arrives;
//   - held updates are released in seq order after GAP_TIMEOUT_MS, or when
//     flush() is called (boot.ts does at the end of replay), so a lost update
//     can never stall the game;
//   - an update for a slot already given up is still applied ("late");
//   - two different updates with the same seq are a "fork": the player acted
//     on two devices at once.  Both are applied; the later snapshot wins,
//     which is today's behaviour, but now it is detected and reported.
//
// Other players' updates and updates without seq (older history) pass
// straight through: the leaderboard orders those itself (_applyPeerDelta).

/** How long held updates wait for a missing earlier one. */
export const GAP_TIMEOUT_MS = 15_000;

/** Remembered (seq → update id) pairs, for spotting forks; older ones drop. */
const MAX_REMEMBERED = 5_000;

export type SyncIssue = 'gap' | 'late' | 'fork';

export interface SyncReport {
  /** Released held updates while an earlier seq was still missing. */
  gaps: number;
  /** Updates applied after their slot had been given up. */
  late: number;
  /** Different updates seen with the same seq (two devices at once). */
  forks: number;
  /** Updates currently held back. */
  held: number;
}

export interface SequencerOptions {
  /** Counter already reached outside this sequencer: a number, or a getter
   *  read on every receive (boot.ts passes state.last_seq). Default 0. */
  lastSeq?: number | (() => number);
  /** Called once per detected issue. */
  onIssue?: (kind: SyncIssue, seq: number) => void;
  timeoutMs?: number;
}

export interface Sequencer {
  receive(payload: unknown): void;
  /** Release every held update now, in seq order. */
  flush(): void;
  report(): SyncReport;
  /** Highest own seq received (applied, or given up on). */
  high(): number;
  /** Cancel the pending release timer (teardown). */
  dispose(): void;
}

interface Seqd {
  seq: number;
  id: unknown;
  payload: unknown;
}

function _ownSeq(selfAddr: string, payload: unknown): Seqd | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as { kind?: unknown; addr?: unknown; seq?: unknown; id?: unknown };
  if (p.kind !== 'delta' || !selfAddr || p.addr !== selfAddr) return null;
  if (typeof p.seq !== 'number' || !Number.isInteger(p.seq) || p.seq < 1) return null;
  return { seq: p.seq, id: p.id, payload: payload };
}

export function createSequencer(
  selfAddr: string,
  apply: (payload: unknown) => void,
  options?: SequencerOptions
): Sequencer {
  const opts = options || {};
  const timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : GAP_TIMEOUT_MS;
  const lastSeq = opts.lastSeq;
  const external = typeof lastSeq === 'function' ? lastSeq : () => lastSeq || 0;
  let high = external(); // highest seq applied (or given up on)
  const held = new Map<number, Seqd[]>(); // seq → updates in arrival order
  const seen = new Map<number, unknown>(); // seq → id of the update applied there
  const counts = { gaps: 0, late: 0, forks: 0 };
  let timer: ReturnType<typeof setTimeout> | null = null;

  function issue(kind: SyncIssue, seq: number): void {
    counts[kind === 'gap' ? 'gaps' : kind === 'late' ? 'late' : 'forks']++;
    console.warn('sequencer:', kind, 'at seq', seq);
    if (opts.onIssue) {
      try {
        opts.onIssue(kind, seq);
      } catch (_) {
        /* a UI hook must not break replay */
      }
    }
  }

  function remember(u: Seqd): void {
    const prev = seen.get(u.seq);
    if (prev !== undefined) {
      if (prev !== u.id) issue('fork', u.seq);
      return;
    }
    seen.set(u.seq, u.id);
    if (seen.size > MAX_REMEMBERED) {
      const oldest = seen.keys().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
  }

  function applyOne(u: Seqd): void {
    remember(u);
    if (u.seq > high) high = u.seq;
    apply(u.payload);
  }

  function release(seq: number): void {
    const list = held.get(seq) || [];
    held.delete(seq);
    for (const u of list) applyOne(u);
  }

  function drain(): void {
    while (held.has(high + 1)) release(high + 1);
    if (!held.size) stopTimer();
  }

  function stopTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function startTimer(): void {
    if (timer !== null || typeof setTimeout !== 'function') return;
    timer = setTimeout(function () {
      timer = null;
      flush();
    }, timeoutMs);
  }

  function flush(): void {
    stopTimer();
    const seqs = Array.from(held.keys()).sort((a, b) => a - b);
    for (const s of seqs) {
      if (!held.has(s)) continue; // already drained
      if (s > high + 1) issue('gap', high + 1);
      release(s);
      drain();
    }
  }

  function receive(payload: unknown): void {
    const u = _ownSeq(selfAddr, payload);
    if (!u) {
      apply(payload);
      return;
    }
    const ext = external();
    if (ext > high) high = ext;
    if (u.seq <= high) {
      // Its slot is filled (a twin = fork, or the same update again) or was
      // given up on (late).  Either way apply it: reducers are idempotent on
      // re-delivery, and dropping a late buy would lose the perp for good.
      if (!seen.has(u.seq)) issue('late', u.seq);
      applyOne(u);
      return;
    }
    if (u.seq === high + 1) {
      applyOne(u);
      // A twin of this seq held from earlier (the other device got there
      // first but arrived early): apply it too; remember() reports the fork.
      if (held.has(u.seq)) release(u.seq);
      drain();
      return;
    }
    // Early: hold it.  A twin with the same seq is held beside it and both
    // are applied in arrival order; remember() reports the fork then.
    const list = held.get(u.seq);
    if (list) list.push(u);
    else held.set(u.seq, [u]);
    startTimer();
  }

  return {
    receive: receive,
    flush: flush,
    report: function (): SyncReport {
      let n = 0;
      held.forEach(function (list) {
        n += list.length;
      });
      return { gaps: counts.gaps, late: counts.late, forks: counts.forks, held: n };
    },
    high: function (): number {
      return high;
    },
    dispose: stopTimer,
  };
}
