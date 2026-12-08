// Injectable clock for the webxdc port of Data Dealer.
//
// clock.now() is the single authoritative time source for all game logic.
// Tests advance time in O(1) via setOverride / advance; production never sets
// an override so window.__dd is never defined (see scripts/devtools.js).
//
// No DOM globals — safe to import from Node test environments.

let _override: number | null = null;

/**
 * Returns the current time in epoch-ms.
 *
 * If an override is set (via setOverride or advance), that value is returned
 * until clearOverride() is called; otherwise returns Date.now().
 */
export function now(): number {
  return _override !== null ? _override : Date.now();
}

/**
 * Pin the clock to a fixed epoch-ms value.  All subsequent calls to now()
 * return this value until clearOverride() is called.
 *
 * Useful in tests to jump forward by hours or days in O(1).
 */
export function setOverride(t: number): void {
  _override = t;
}

/** Remove the override; now() reverts to Date.now(). */
export function clearOverride(): void {
  _override = null;
}

/**
 * Advance the clock by deltaMs milliseconds relative to the current now().
 *
 * Equivalent to setOverride(now() + deltaMs).  If no override is currently
 * active, the base is the real Date.now() at the moment advance() is called.
 *
 * The contract is forward-only: deltaMs must be >= 0.  Passing a negative
 * value throws RangeError so test bugs surface immediately rather than
 * silently producing impossible clock states.
 */
export function advance(deltaMs: number): void {
  if (deltaMs < 0) throw new RangeError('clock.advance: deltaMs must be >= 0');
  _override = now() + deltaMs;
}
