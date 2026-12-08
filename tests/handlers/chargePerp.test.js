import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chargePerp, loadGame, setEmitter } from '../../scripts/LocalEngine.js';
import { getState, setState } from '../../scripts/boot.js';
import { clearOverride, setOverride } from '../../scripts/clock.js';
import { materialize } from '../../scripts/materializer.js';
import { applyDelta, freshState } from '../../scripts/state.js';
import { FIXED_NOW, mkState as _mkBaseState, mkNode as _mkNode } from './_fixtures.js';
import { installWebxdc, setSendDelta, uninstallWebxdc } from './_webxdc-harness.js';

beforeEach(async () => {
  await installWebxdc();
});
afterEach(() => {
  uninstallWebxdc();
});

// ── fixtures ─────────────────────────────────────────────────────────────────

// contact035 from ruleset_3.de.json:
//   charge_time:     30000  (30 s)
//   charge_cost:     60
//   collect_amount:  1100
//   xp_inc:          1
//   game_type:       ContactPerp
const GESTALT = 'contact035';
const CHARGE_TIME = 30_000;
const CHARGE_COST = 60;
const NODE_PATH = 'Imperium.CityVienna.Agent0.contact035';

// chargePerp-specific game_values: lower starting cash (500) and AP (3) so
// tests can exercise deduction and AP failure without extra overrides.
var BASE_GV = {
  cash_value: 500,
  cash_spent: 0,
  xp_value: 0,
  ap_snapshot: 3,
  // ap_update at FIXED_NOW so the materialize-on-entry call regenerates
  // zero ticks (elapsed = 0). Tests that exercise regen explicitly
  // override this.
  ap_update: FIXED_NOW,
  ap_inc_value: 1,
  ap_inc_interval: 120_000,
  ap_max: 6,
};

function mkState(overrides) {
  overrides = overrides || {};
  var gv = Object.assign({}, BASE_GV, overrides.game_values || {});
  return _mkBaseState(
    Object.assign({ nodes: [_mkNode('ContactPerp', NODE_PATH)] }, overrides, { game_values: gv })
  );
}

// Reset injectable hooks after each test.
afterEach(() => {
  clearOverride();
  setSendDelta(null);
  setEmitter(null);
});

// ── happy path ────────────────────────────────────────────────────────────────

describe('chargePerp — happy path', () => {
  beforeEach(() => {
    setOverride(FIXED_NOW);
    setState(mkState());
  });

  it('resolves to an object with result', async () => {
    const data = await chargePerp(NODE_PATH);
    expect(data).toHaveProperty('result');
  });

  it('returns duration from ruleset charge_time', async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.error).toBeUndefined();
    expect(result.duration).toBe(CHARGE_TIME);
  });

  it('returns game_values with cash deducted', async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.game_values.cash_value).toBe(500 - CHARGE_COST);
  });

  it('records cash_spent', async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.game_values.cash_spent).toBe(CHARGE_COST);
  });

  it('decrements ap_snapshot by 1', async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.game_values.ap_snapshot).toBe(2);
  });

  it('increments xp_value by xp_inc from ruleset', async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.game_values.xp_value).toBe(1); // xp_inc=1 for contact035
  });

  it('returns levelup: false (no level logic in phase 3)', async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.levelup).toBe(false);
  });

  it('returns missions (empty object for now)', async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.missions).toBeDefined();
  });

  it('pushes one entry onto nodes_charging in state', async () => {
    await chargePerp(NODE_PATH);
    const s = getState();
    expect(s.nodes_charging).toHaveLength(1);
  });

  it('nodes_charging entry has correct path', async () => {
    await chargePerp(NODE_PATH);
    expect(getState().nodes_charging[0].path).toBe(NODE_PATH);
  });

  it('nodes_charging entry has correct charge_end = now + duration', async () => {
    await chargePerp(NODE_PATH);
    const entry = getState().nodes_charging[0];
    expect(entry.charge_end).toBe(FIXED_NOW + CHARGE_TIME);
  });

  it('nodes_charging entry has correct charge_start', async () => {
    await chargePerp(NODE_PATH);
    const entry = getState().nodes_charging[0];
    expect(entry.charge_start).toBe(FIXED_NOW);
  });

  it('nodes_charging entry carries a pre-computed result', async () => {
    await chargePerp(NODE_PATH);
    const entry = getState().nodes_charging[0];
    expect(entry.result).toBeDefined();
    expect(typeof entry.result.amount).toBe('number');
  });

  it('pre-computed amount is within ±5% of collect_amount', async () => {
    await chargePerp(NODE_PATH);
    const amount = getState().nodes_charging[0].result.amount;
    expect(amount).toBeGreaterThanOrEqual(Math.round(1100 * 0.95));
    expect(amount).toBeLessThanOrEqual(Math.round(1100 * 1.05));
  });

  it('sets charge_start on the node instance_data', async () => {
    await chargePerp(NODE_PATH);
    const node = getState().nodes[0];
    expect(node.instance_data.charge_start).toBe(FIXED_NOW);
  });

  it('omits last_upgrade_values for non-TokenPerp charges', async () => {
    await chargePerp(NODE_PATH); // contact035 = ContactPerp
    expect(getState().nodes_charging[0].result.last_upgrade_data).toBeUndefined();
    expect(getState().nodes[0].instance_data.last_upgrade_values).toBeUndefined();
  });

  it('snapshots last_upgrade_values for TokenPerp charges', async () => {
    // supertoken002 is the canonical SuperTokenPerp in the ruleset (charge_time set,
    // contained_tokens non-empty). Seed two sibling TokenPerps so the snapshot map
    // is non-trivial.
    const TP_PATH = 'Database.supertoken002';
    setState(
      _mkBaseState({
        nodes: [
          _mkNode('TokenPerp', TP_PATH),
          _mkNode('TokenPerp', 'Database.token018', { amount: 30 }),
          _mkNode('TokenPerp', 'Database.token125', { amount: 70 }),
        ],
        game_values: Object.assign({}, BASE_GV, { profiles_value: 12345 }),
      })
    );

    await chargePerp(TP_PATH);

    const node = getState().nodes.find((n) => n.full_path === TP_PATH);
    expect(node.instance_data.last_upgrade_values).toEqual({
      profiles_value: 12345,
      token_map: { supertoken002: 0, token018: 30, token125: 70 },
    });
    expect(getState().nodes_charging[0].result.last_upgrade_data).toEqual(
      node.instance_data.last_upgrade_values
    );
  });

  it('is deterministic: same ts+path produces same amount on repeated calls', async () => {
    // Charge, collect state, reset to initial, charge again — same result.
    await chargePerp(NODE_PATH);
    const amount1 = getState().nodes_charging[0].result.amount;

    // Reset and re-run with the same clock.
    setState(mkState());
    await chargePerp(NODE_PATH);
    const amount2 = getState().nodes_charging[0].result.amount;
    expect(amount1).toBe(amount2);
  });
});

// ── delta emission & applyDelta replay ───────────────────────────────────────

describe('chargePerp — delta replay', () => {
  beforeEach(() => setOverride(FIXED_NOW));

  it('calls the injected sendDelta function', async () => {
    const captured = [];
    setSendDelta((d) => captured.push(d));
    setState(mkState());

    await chargePerp(NODE_PATH);

    expect(captured).toHaveLength(1);
  });

  it('emitted delta has kind=delta and op=chargePerp', async () => {
    const captured = [];
    setSendDelta((d) => captured.push(d));
    setState(mkState());

    await chargePerp(NODE_PATH);

    const delta = captured[0];
    expect(delta.kind).toBe('delta');
    expect(delta.op).toBe('chargePerp');
  });

  it('emitted delta carries the charge entry in result', async () => {
    const captured = [];
    setSendDelta((d) => captured.push(d));
    setState(mkState());

    await chargePerp(NODE_PATH);

    const { chargeEntry } = captured[0].result;
    expect(chargeEntry).toBeDefined();
    expect(chargeEntry.path).toBe(NODE_PATH);
    expect(chargeEntry.charge_end).toBe(FIXED_NOW + CHARGE_TIME);
  });

  it('applyDelta replay reconstructs the same state as the handler', async () => {
    const captured = [];
    setSendDelta((d) => captured.push(d));

    const initial = mkState();
    setState(initial);

    await chargePerp(NODE_PATH);
    const handlerState = getState();

    // Replay delta from scratch.
    const replayed = applyDelta(initial, captured[0]);

    // Core economy fields must match.
    expect(replayed.game_values.cash_value).toBe(handlerState.game_values.cash_value);
    expect(replayed.game_values.cash_spent).toBe(handlerState.game_values.cash_spent);
    expect(replayed.game_values.ap_snapshot).toBe(handlerState.game_values.ap_snapshot);
    expect(replayed.game_values.xp_value).toBe(handlerState.game_values.xp_value);
    // nodes_charging must contain the same entry.
    expect(replayed.nodes_charging).toHaveLength(1);
    expect(replayed.nodes_charging[0]).toEqual(handlerState.nodes_charging[0]);
    // charge_start set on node.
    expect(replayed.nodes[0].instance_data.charge_start).toBe(
      handlerState.nodes[0].instance_data.charge_start
    );
  });
});

// ── materialization integration ───────────────────────────────────────────────

describe('chargePerp — materialization integration', () => {
  beforeEach(() => {
    setOverride(FIXED_NOW);
    setState(mkState());
  });

  it('materializer detects a completed charge and emits node_ready', async () => {
    await chargePerp(NODE_PATH);
    const s = getState();

    const mat = materialize(s, FIXED_NOW + CHARGE_TIME + 1);
    expect(mat.events).toHaveLength(1);
    expect(mat.events[0].ev).toBe('node_ready');
    expect(mat.events[0].pl.path).toBe(NODE_PATH);
  });

  it('node_ready event carries the pre-computed charge result', async () => {
    await chargePerp(NODE_PATH);
    const s = getState();
    const expected = s.nodes_charging[0].result;

    const mat = materialize(s, FIXED_NOW + CHARGE_TIME + 1);
    expect(mat.events[0].pl.result).toEqual(expected);
  });

  it('after materialization the entry moves to nodes_collect', async () => {
    await chargePerp(NODE_PATH);
    const s = getState();

    const mat = materialize(s, FIXED_NOW + CHARGE_TIME + 1);
    expect(mat.state.nodes_charging).toHaveLength(0);
    expect(mat.state.nodes_collect).toHaveLength(1);
    expect(mat.state.nodes_collect[0].path).toBe(NODE_PATH);
  });

  it('materializer emits no event before charge_end', async () => {
    await chargePerp(NODE_PATH);
    const s = getState();

    const mat = materialize(s, FIXED_NOW + CHARGE_TIME - 1);
    expect(mat.events).toHaveLength(0);
    expect(mat.state.nodes_charging).toHaveLength(1);
  });

  it('charge + advance O(1) triggers ready cycle without setTimeout', async () => {
    await chargePerp(NODE_PATH);
    const s = getState();

    // Jump forward an entire day — no setTimeout involved.
    const oneDayMs = 86_400_000;
    const mat = materialize(s, FIXED_NOW + oneDayMs);
    expect(mat.events).toHaveLength(1);
    expect(mat.state.nodes_collect).toHaveLength(1);
  });
});

// ── failure modes ─────────────────────────────────────────────────────────────

describe('chargePerp — failure: insufficient cash', () => {
  it('returns error 3 when cash_value < charge_cost', async () => {
    setOverride(FIXED_NOW);
    setState(mkState({ game_values: { cash_value: CHARGE_COST - 1, ap_snapshot: 3 } }));

    const { result } = await chargePerp(NODE_PATH);
    expect(result.error).toBe(3);
  });

  it('does not push onto nodes_charging on cash failure', async () => {
    setOverride(FIXED_NOW);
    setState(mkState({ game_values: { cash_value: 0, ap_snapshot: 3 } }));

    await chargePerp(NODE_PATH);
    expect(getState().nodes_charging).toHaveLength(0);
  });

  it('does not call sendDelta on cash failure', async () => {
    setOverride(FIXED_NOW);
    const captured = [];
    setSendDelta((d) => captured.push(d));
    setState(mkState({ game_values: { cash_value: 0, ap_snapshot: 3 } }));

    await chargePerp(NODE_PATH);
    expect(captured).toHaveLength(0);
  });
});

describe('chargePerp — failure: insufficient AP', () => {
  it('returns error 1 when ap_snapshot < 1', async () => {
    setOverride(FIXED_NOW);
    setState(mkState({ game_values: { cash_value: 500, ap_snapshot: 0 } }));

    const { result } = await chargePerp(NODE_PATH);
    expect(result.error).toBe(1);
  });

  it('does not push onto nodes_charging on AP failure', async () => {
    setOverride(FIXED_NOW);
    setState(mkState({ game_values: { cash_value: 500, ap_snapshot: 0 } }));

    await chargePerp(NODE_PATH);
    expect(getState().nodes_charging).toHaveLength(0);
  });

  // Regression: rejection must carry ap_snapshot so the client can resync.
  it('returns the authoritative ap_snapshot on AP failure', async () => {
    setOverride(FIXED_NOW);
    setState(mkState({ game_values: { cash_value: 500, ap_snapshot: 0 } }));

    const { result } = await chargePerp(NODE_PATH);
    expect(result.error).toBe(1);
    expect(result.ap_snapshot).toBe(0);
  });
});

describe('chargePerp — failure: perp already charging', () => {
  it('returns error: 2 when the perp is already in nodes_charging', async () => {
    setOverride(FIXED_NOW);
    setState(mkState());

    // First charge — should succeed.
    await chargePerp(NODE_PATH);
    expect(getState().nodes_charging).toHaveLength(1);

    // Second charge on the same perp — should fail.
    const { result } = await chargePerp(NODE_PATH);
    expect(result.error).toBe(2);
  });

  it('does not add a second entry to nodes_charging', async () => {
    setOverride(FIXED_NOW);
    setState(mkState());

    await chargePerp(NODE_PATH);
    await chargePerp(NODE_PATH);
    expect(getState().nodes_charging).toHaveLength(1);
  });
});

describe('chargePerp — failure: node not found', () => {
  it('returns error: 1 for an unknown path', async () => {
    setOverride(FIXED_NOW);
    setState(mkState());

    const { result } = await chargePerp('Imperium.NoSuchNode');
    expect(result.error).toBe(1);
  });
});

describe('chargePerp — failure: non-chargeable node (no charge_time)', () => {
  it('returns error: 1 for a node type without charge_time in ruleset', async () => {
    setOverride(FIXED_NOW);
    // Use a StoryPerp gestalt (no charge_time in type_data)
    var nonChargeable = Object.assign({}, _mkNode('StoryPerp', 'Imperium.story001'), {
      full_type: 'StoryPerp:13fee24f6edc8f796903e5b1fad001d3000',
      gestalt: '13fee24f6edc8f796903e5b1fad001d3000',
    });
    var s = mkState({ nodes: [nonChargeable] });
    setState(s);

    const { result } = await chargePerp('Imperium.story001');
    expect(result.error).toBe(1);
  });
});

// ── level-up: chargePerp's xp_inc crosses the threshold ─────────────────────
//
// Level 1 (de + en): xp_min=0,  xp_max=10, ap_max=6
// Level 2 (de + en): xp_min=11, xp_max=30, ap_max=8
// chargePerp on contact035 awards xp_inc=1, so xp=10 → 11 crosses to lvl 2.

describe('chargePerp — level-up refills AP and advances xp_level', () => {
  beforeEach(() => {
    setOverride(FIXED_NOW);
    setState(
      mkState({
        game_values: { xp_value: 10, xp_level: 1, ap_snapshot: 3, ap_max: 6 },
      })
    );
  });

  it('returns levelup=true when xp_inc crosses the level threshold', async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.levelup).toBe(true);
  });

  it('advances xp_level to the new level', async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.game_values.xp_level).toBe(2);
  });

  it("refills ap_snapshot to the new level's ap_max (not -1 from charging)", async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.game_values.ap_snapshot).toBe(8);
  });

  // Regression: without raising ap_max in game_values too, the next
  // materialize() pass clamps ap_snapshot back down to the previous
  // level's ceiling — so the player visibly loses the energy they were
  // just awarded for levelling up.
  it("raises ap_max to the new level's ceiling so the refill survives materialize", async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.game_values.ap_max).toBe(8);

    var mat = materialize(getState(), FIXED_NOW + 1);
    expect(mat.state.game_values.ap_snapshot).toBe(8);
  });
});

describe('chargePerp — no level-up keeps xp_level and decrements ap_snapshot', () => {
  it('xp gain inside the same level reports levelup=false and AP-1', async () => {
    setOverride(FIXED_NOW);
    setState(
      mkState({
        game_values: { xp_value: 5, xp_level: 1, ap_snapshot: 4, ap_max: 6 },
      })
    );
    const { result } = await chargePerp(NODE_PATH);
    expect(result.levelup).toBe(false);
    expect(result.game_values.xp_level).toBe(1);
    expect(result.game_values.ap_snapshot).toBe(3);
  });
});

// ── live-tick: setTimeout fires materialize at charge_end ──────────────────
//
// chargePerp schedules a one-shot setTimeout per charge so the perp
// transitions from nodes_charging → nodes_collect without requiring a page
// reload. loadGame re-arms the timer for charges still in flight after a
// cold start.

describe('chargePerp — live-tick setTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setOverride(FIXED_NOW);
    setState(mkState());
  });

  afterEach(() => {
    vi.useRealTimers();
    clearOverride();
    setEmitter(null);
  });

  it('schedules a setTimeout for charge_time ms at the host clock', async () => {
    const setTimeoutSpy = vi.spyOn(global, 'setTimeout');
    await chargePerp(NODE_PATH);
    // contact035 charge_time = 30000 ms.
    const matched = setTimeoutSpy.mock.calls.find(function (c) {
      return c[1] === CHARGE_TIME;
    });
    expect(matched).toBeDefined();
  });

  it('emits node_ready when fake timers advance past charge_end', async () => {
    var events = [];
    setEmitter(function (ev, payload) {
      events.push({ ev: ev, payload: payload });
    });

    await chargePerp(NODE_PATH);
    // Advance the host wall clock that setTimeout reads, AND the injectable
    // game clock that materialize() consults — both must cross charge_end.
    setOverride(FIXED_NOW + CHARGE_TIME + 1);
    vi.advanceTimersByTime(CHARGE_TIME + 1);

    expect(
      events.some(function (e) {
        return e.ev === 'node_ready';
      })
    ).toBe(true);
    const s = getState();
    expect(s.nodes_charging.length).toBe(0);
    expect(s.nodes_collect.length).toBe(1);
    expect(s.nodes_collect[0].path).toBe(NODE_PATH);
  });

  // Regression for the reported "actions stuck until I reload the app" bug.
  // Under canonical-async webxdc the chargePerp delta is SENT but the
  // messenger may not have echoed it back when the timer fires, so the live
  // state has no nodes_charging entry for this path. Pre-fix,
  // _scheduleChargeReady's `if (!stillCharging) return;` probe bailed here
  // and node_ready never fired — the perp stayed "charging" with no collect
  // icon until a reload replayed the log. The emit must now come from the
  // captured ChargingEntry, independent of echo-lagged global state.
  it('emits node_ready from the captured entry even when nodes_charging is empty at fire time', async () => {
    var events = [];
    setEmitter(function (ev, payload) {
      events.push({ ev: ev, payload: payload });
    });

    await chargePerp(NODE_PATH);
    // Simulate the echo never having been applied: replace live state with
    // one that has no in-flight charge. The timer closure still holds the
    // ChargingEntry it was armed with.
    setState(mkState());
    expect(getState().nodes_charging.length).toBe(0);

    setOverride(FIXED_NOW + CHARGE_TIME + 1);
    vi.advanceTimersByTime(CHARGE_TIME + 1);

    const ready = events.filter(function (e) {
      return e.ev === 'node_ready';
    });
    expect(ready.length).toBe(1);
    expect(ready[0].payload.path).toBe(NODE_PATH);
    expect(ready[0].payload.result).toBeDefined();
  });

  it('loadGame re-arms timers for charges still in flight', async () => {
    // Seed state with an active charge whose charge_end is 30s from now.
    setState(
      mkState({
        nodes_charging: [
          {
            path: NODE_PATH,
            result: { amount: 1100 },
            charge_start: FIXED_NOW,
            charge_end: FIXED_NOW + CHARGE_TIME,
            game_id: 'node_contact035',
            game_type: 'ContactPerp',
          },
        ],
      })
    );

    var events = [];
    setEmitter(function (ev, payload) {
      events.push({ ev: ev, payload: payload });
    });

    await loadGame();
    // Without rearm, advancing timers would not fire node_ready because no
    // setTimeout was scheduled in this test session.
    setOverride(FIXED_NOW + CHARGE_TIME + 1);
    vi.advanceTimersByTime(CHARGE_TIME + 1);

    expect(
      events.some(function (e) {
        return e.ev === 'node_ready';
      })
    ).toBe(true);
  });

  it('calling loadGame twice does not duplicate node_ready emits for one charge', async () => {
    setState(
      mkState({
        nodes_charging: [
          {
            path: NODE_PATH,
            result: { amount: 1100 },
            charge_start: FIXED_NOW,
            charge_end: FIXED_NOW + CHARGE_TIME,
            game_id: 'node_contact035',
            game_type: 'ContactPerp',
          },
        ],
      })
    );

    var events = [];
    setEmitter(function (ev, payload) {
      if (ev === 'node_ready') events.push(payload);
    });

    await loadGame();
    await loadGame();
    setOverride(FIXED_NOW + CHARGE_TIME + 1);
    vi.advanceTimersByTime(CHARGE_TIME + 1);

    // Without _clearAllChargeReady, two timers would queue and fire twice.
    expect(events.length).toBe(1);
  });
});

// ── AP regen visibility ─────────────────────────────────────────────────────
//
// Without materialize-on-entry, state.ap_snapshot stays at the last
// handler's value while the UI's APTicker shows a higher number, and
// chargePerp refuses despite the visible AP bar.

describe('chargePerp — sees AP regen since the last materialize', () => {
  beforeEach(() => {
    setOverride(FIXED_NOW);
    setState(
      mkState({
        // ap_snapshot=0, ap_update set 2 minutes ago → one full tick ready.
        game_values: Object.assign({}, BASE_GV, {
          ap_snapshot: 0,
          ap_update: FIXED_NOW - 120_000,
          ap_inc_value: 1,
          ap_inc_interval: 120_000,
          ap_max: 6,
        }),
      })
    );
  });

  afterEach(() => {
    clearOverride();
    setSendDelta(null);
    setEmitter(null);
  });

  it('charges successfully because materialize regenerates the queued AP tick', async () => {
    const { result } = await chargePerp(NODE_PATH);
    expect(result.error).toBeUndefined();
    expect(result.duration).toBe(CHARGE_TIME);
  });
});

// ── ClientPerp income payout end-to-end ─────────────────────────────────────
//
// chargePerp on a ClientPerp must base chargeResult.amount on income_base
// when typeData has no collect_amount. Without this, cr.amount stays 0 and
// collectPerp's ClientPerp branch adds zero cash — the car company appears
// to do nothing.

describe('chargePerp — ClientPerp uses income_base when collect_amount is missing', () => {
  const CAR_PATH = 'Imperium.City.Pusher0.client007';

  beforeEach(() => {
    setOverride(FIXED_NOW);
    setState(
      Object.assign({}, freshState('test@local'), {
        nodes: [
          {
            game_id: 'node_client007',
            game_type: 'ClientPerp',
            full_type: 'ClientPerp:client007',
            gestalt: 'client007',
            full_path: CAR_PATH,
            instance_data: {},
          },
        ],
        game_values: Object.assign({}, BASE_GV, { cash_value: 300, ap_snapshot: 6 }),
      })
    );
  });

  afterEach(() => {
    clearOverride();
    setSendDelta(null);
    setEmitter(null);
  });

  it('chargeEntry.result.amount is roughly income_base (584 ± 5%)', async () => {
    await chargePerp(CAR_PATH);
    const charging = getState().nodes_charging;
    expect(charging).toHaveLength(1);
    const amount = charging[0].result.amount;
    // ±5% variation, round() can nudge boundary by 1.
    expect(amount).toBeGreaterThanOrEqual(553);
    expect(amount).toBeLessThanOrEqual(614);
  });
});

// ── clock catch-up: app closed for days/weeks ─────────────────────────────────
//
// When the player reopens after a long idle gap the materializer must catch up
// all completed charges and regenerate AP to the cap — no setTimeout trickery,
// just a pure-function call.

describe('chargePerp — clock catch-up: app closed for 7 days', () => {
  beforeEach(() => {
    setOverride(FIXED_NOW);
    setState(mkState());
  });

  afterEach(() => {
    clearOverride();
    setSendDelta(null);
    setEmitter(null);
  });

  it('materialize after 7-day idle completes the charge and emits node_ready', async () => {
    await chargePerp(NODE_PATH);
    const s = getState();

    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const mat = materialize(s, FIXED_NOW + sevenDaysMs);
    expect(mat.events).toHaveLength(1);
    expect(mat.events[0].ev).toBe('node_ready');
    expect(mat.events[0].pl.path).toBe(NODE_PATH);
    expect(mat.state.nodes_collect).toHaveLength(1);
    expect(mat.state.nodes_charging).toHaveLength(0);
  });

  it('AP regen is capped at ap_max after 7 days of accumulation', async () => {
    await chargePerp(NODE_PATH);
    const s = getState();

    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const mat = materialize(s, FIXED_NOW + sevenDaysMs);
    expect(mat.state.game_values.ap_snapshot).toBe(BASE_GV.ap_max);
  });

  it('ap_snapshot > ap_max invariant: materializer clamps snapshot to cap even when it starts above', () => {
    // Simulate a state where a prior bug or race left ap_snapshot above the
    // current ap_max (e.g. old save loaded after ap_max was lowered or a
    // replay-order anomaly).  The materializer must enforce ap_snapshot ≤ ap_max.
    const s = mkState({
      game_values: {
        ap_snapshot: 20,
        ap_max: 6,
        ap_update: FIXED_NOW,
        ap_inc_value: 1,
        ap_inc_interval: 120_000,
      },
    });
    const mat = materialize(s, FIXED_NOW); // no elapsed time → 0 ticks
    expect(mat.state.game_values.ap_snapshot).toBe(6);
  });
});

// ── 100+ simultaneous completed charges in a single materialize() call ────────
//
// Regression guard: the de-dup-by-path logic and event ordering must scale
// to bulk completions without losing, duplicating, or reordering entries.

describe('chargePerp — 100+ simultaneous completed charges in one materialize() call', () => {
  it('all 100 charges move to nodes_collect with no duplicates', () => {
    var NUM_CHARGES = 100;
    var charges = [];
    for (var i = 0; i < NUM_CHARGES; i++) {
      charges.push({
        path: 'Imperium.CityVienna.Agent0.contact' + i,
        result: { amount: 1000 + i },
        charge_start: FIXED_NOW,
        charge_end: FIXED_NOW + CHARGE_TIME,
        game_id: 'node-' + i,
        game_type: 'ContactPerp',
      });
    }
    const s = mkState({ nodes_charging: charges });
    const mat = materialize(s, FIXED_NOW + CHARGE_TIME + 1);

    expect(mat.state.nodes_charging).toHaveLength(0);
    expect(mat.state.nodes_collect).toHaveLength(NUM_CHARGES);
    expect(mat.events).toHaveLength(NUM_CHARGES);
    var paths = mat.state.nodes_collect.map(function (e) {
      return e.path;
    });
    expect(new Set(paths).size).toBe(NUM_CHARGES);
  });

  it('repeated materialize() at same timestamp on 100 completed charges emits no duplicate events', () => {
    var NUM_CHARGES = 100;
    var charges = [];
    for (var i = 0; i < NUM_CHARGES; i++) {
      charges.push({
        path: 'Imperium.CityVienna.Agent0.contact' + i,
        result: { amount: 1000 + i },
        charge_start: FIXED_NOW,
        charge_end: FIXED_NOW + CHARGE_TIME,
        game_id: 'node-' + i,
        game_type: 'ContactPerp',
      });
    }
    const s = mkState({ nodes_charging: charges });
    const tNow = FIXED_NOW + CHARGE_TIME + 1;
    const r1 = materialize(s, tNow);
    const r2 = materialize(r1.state, tNow);

    expect(r2.events).toHaveLength(0);
    expect(r2.state.nodes_collect).toHaveLength(NUM_CHARGES);
    expect(r2.state.nodes_charging).toHaveLength(0);
  });
});

// ── materializer ordering: mixed-duration charges in one tick ─────────────────
//
// Two charges with different charge_end values both complete in the same
// materialize() call; the emitted node_ready events must be in ascending
// charge_end order.

describe('chargePerp — mixed-duration charges: events in ascending charge_end order', () => {
  it('shorter charge_end fires first when both charges complete in the same tick', () => {
    const SHORT_END = FIXED_NOW + 5_000;
    const LONG_END = FIXED_NOW + 10_000;

    // Insert entries out of order (longer first) to verify the sort.
    const s = mkState({
      nodes_charging: [
        {
          path: 'Imperium.long',
          result: { amount: 1000 },
          charge_start: FIXED_NOW,
          charge_end: LONG_END,
          game_id: 'node-long',
          game_type: 'ContactPerp',
        },
        {
          path: 'Imperium.short',
          result: { amount: 500 },
          charge_start: FIXED_NOW,
          charge_end: SHORT_END,
          game_id: 'node-short',
          game_type: 'ContactPerp',
        },
      ],
    });

    const mat = materialize(s, FIXED_NOW + 15_000);
    expect(mat.events).toHaveLength(2);
    expect(mat.events[0].pl.path).toBe('Imperium.short');
    expect(mat.events[1].pl.path).toBe('Imperium.long');
  });

  it('nodes_collect preserves arrival order (pre-existing first, then by charge_end)', () => {
    const SHORT_END = FIXED_NOW + 5_000;
    const LONG_END = FIXED_NOW + 10_000;

    const preExisting = { path: 'Imperium.existing', result: { amount: 0 } };
    const s = mkState({
      nodes_collect: [preExisting],
      nodes_charging: [
        {
          path: 'Imperium.long',
          result: { amount: 1000 },
          charge_start: FIXED_NOW,
          charge_end: LONG_END,
          game_id: 'node-long',
          game_type: 'ContactPerp',
        },
        {
          path: 'Imperium.short',
          result: { amount: 500 },
          charge_start: FIXED_NOW,
          charge_end: SHORT_END,
          game_id: 'node-short',
          game_type: 'ContactPerp',
        },
      ],
    });

    const mat = materialize(s, FIXED_NOW + 15_000);
    expect(mat.state.nodes_collect).toHaveLength(3);
    expect(mat.state.nodes_collect[0].path).toBe('Imperium.existing');
    expect(mat.state.nodes_collect[1].path).toBe('Imperium.short');
    expect(mat.state.nodes_collect[2].path).toBe('Imperium.long');
  });
});

// ── charge_perp mission-goal progression (end-to-end) ────────────────────────
//
// This guards the bug class found in PR #149: mission003 has a charge_perp
// goal targeting client007, but the goals_texts display string for
// 'charge_perp' was missing.  The test below verifies the full path:
// chargePerp(client007 path) → _advanceChargePerpMissions → goal.complete.

describe('chargePerp — mission003 charge_perp goal completion (end-to-end)', () => {
  const CLIENT_PATH = 'Imperium.city002.pusher004.client007';

  beforeEach(() => setOverride(FIXED_NOW));

  it('charging client007 completes the mission003 charge_perp goal', async () => {
    setState(
      mkState({
        nodes: [_mkNode('ContactPerp', NODE_PATH), _mkNode('ClientPerp', CLIENT_PATH)],
        active_missions: ['mission003'],
        mission_goals: [
          {
            mission: 'mission003',
            workflow: 'charge_perp',
            target: 'client007',
            amount: null,
            position: 1,
            current_amount: 0,
            complete: false,
          },
        ],
      })
    );

    const { result } = await chargePerp(CLIENT_PATH);

    expect(result.error).toBeUndefined();
    expect(result.missions).toBeDefined();
    expect(result.missions.complete_missions).toContain('mission003');

    const goal = getState().mission_goals.find(function (g) {
      return g.mission === 'mission003';
    });
    expect(goal).toBeDefined();
    expect(goal.complete).toBe(true);
  });

  it('charging a different perp does NOT complete the mission003 goal', async () => {
    setState(
      mkState({
        nodes: [_mkNode('ContactPerp', NODE_PATH)], // contact035, not client007
        active_missions: ['mission003'],
        mission_goals: [
          {
            mission: 'mission003',
            workflow: 'charge_perp',
            target: 'client007',
            amount: null,
            position: 1,
            current_amount: 0,
            complete: false,
          },
        ],
      })
    );

    const { result } = await chargePerp(NODE_PATH); // charges contact035

    expect(result.error).toBeUndefined();
    // No mission completion — wrong target.
    const missions = result.missions;
    expect(
      !missions || !missions.complete_missions || missions.complete_missions.length === 0
    ).toBe(true);

    const goal = getState().mission_goals.find(function (g) {
      return g.mission === 'mission003';
    });
    expect(goal.complete).toBe(false);
  });
});

// ── ClientPerp income: database coverage, DB fill and karma ─────────────────
//
// The client popup shows income as dd_app's CollectableClient formula:
//   karma × round(income_base + (Σ db[token]·amount/10000 × dbFill)^0.6
//                               × income_base × income_factor/1000)
// with dbFill = Σ over owned cities (origin token share × profiles_value /
// city profiles_max).  The engine used to pay income_base ±5% regardless,
// so better data never paid more and the popup number was not what you got.
// client002: income_base 1050, income_factor 143, consumes token053 ×100.

describe('chargePerp — ClientPerp pays the income the popup shows', () => {
  const PATH = 'Imperium.city002.pusher004.client002';
  const tokenNode = (gestalt, amount) =>
    _mkNode('TokenPerp', `Database.${gestalt}`, { amount: amount });

  function setup({ karma = 0, tokens = [], cities = [], profiles = 0 }) {
    setOverride(FIXED_NOW);
    setState(
      Object.assign({}, freshState('test@local'), {
        nodes: [
          _mkNode('ClientPerp', PATH),
          ...cities.map((c) => _mkNode('CityPerp', `Imperium.${c}`)),
          ...tokens.map(([g, a]) => tokenNode(g, a)),
        ],
        game_values: Object.assign({}, BASE_GV, {
          cash_value: 300,
          ap_snapshot: 6,
          karma_value: karma,
          profiles_value: profiles,
        }),
      })
    );
  }
  const charged = async () => {
    await chargePerp(PATH);
    return getState().nodes_charging[0].result.amount;
  };

  afterEach(() => {
    clearOverride();
  });

  it('pays exactly income_base with an empty database and neutral karma', async () => {
    setup({});
    expect(await charged()).toBe(1050);
  });

  it('halves the payout at karma -100', async () => {
    setup({ karma: -100 });
    expect(await charged()).toBe(525);
  });

  it('pays more for consumed data, scaled by the city fill', async () => {
    // token053 at 50 %, origin001 (city002's origin token) at 80 % of
    // 1 000 000 profiles.  Expected value computed independently:
    // (0.5 × (0.8e6 / 2915918))^0.6 → round(1050 + a·1050·0.143) = 1096.
    setup({
      cities: ['city002'],
      tokens: [
        ['token053', 50],
        ['origin001', 80],
      ],
      profiles: 1_000_000,
    });
    expect(await charged()).toBe(1096);
  });

  it('applies the karma factor to the data bonus too', async () => {
    setup({
      karma: -50,
      cities: ['city002'],
      tokens: [
        ['token053', 50],
        ['origin001', 80],
      ],
      profiles: 1_000_000,
    });
    expect(await charged()).toBe(822);
  });

  it('ignores the origin share of a city the player does not own', async () => {
    setup({
      tokens: [
        ['token053', 50],
        ['origin001', 80],
      ],
      profiles: 1_000_000,
    });
    expect(await charged()).toBe(1050);
  });
});
