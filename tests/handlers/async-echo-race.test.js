/**
 * Back-to-back actions before the messenger echoes (the stale-state race).
 *
 * Handlers only sendUpdate; state changes when the listener in boot.ts
 * applies the echo. A real messenger delivers that echo on a later task, so a
 * second action started before the first echo used to read pre-echo state
 * and its snapshot game_values overwrote the first action's: a lost cost, a
 * lost reward, or the same perp charged twice.
 *
 * The fix keeps the convention (state changes only on the echo): each handler
 * waits for its own echo before it resolves, and the next state-changing
 * handler only starts after that. These tests drive the harness in
 * async-echo mode so the echo arrives after sendUpdate returns, like in
 * Delta Chat.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ruleset from '../../data/ruleset_base.json';
import {
  buyKarma,
  chargePerp,
  getRanking,
  integrateCollected,
  setEmitter,
  setLocale,
} from '../../scripts/LocalEngine.js';
import { ECHO_TIMEOUT_MS, getState, setState } from '../../scripts/boot.js';
import { clearOverride, setOverride } from '../../scripts/clock.js';
import { FIXED_NOW, mkNode, mkState } from './_fixtures.js';
import {
  dropEchoes,
  flushEchoes,
  installWebxdc,
  sentDeltas,
  uninstallWebxdc,
} from './_webxdc-harness.js';

const PATH_A = 'Imperium.CityVienna.Agent0.contact035';
const PATH_B = 'Imperium.CityVienna.Agent0.contact001';

/** A charge's cash cost, from the ruleset (chargePerp deltas no longer carry it). */
function chargeCostOf(path) {
  const gestalt = path.split('.').pop();
  return ruleset.perps[gestalt].type_data.charge_cost || 0;
}

beforeEach(async () => {
  await installWebxdc({ asyncEcho: true });
  setOverride(FIXED_NOW);
});
afterEach(() => {
  clearOverride();
  setEmitter(null);
  uninstallWebxdc();
});

function seed(overrides) {
  setState(
    mkState(
      Object.assign(
        {
          nodes: [mkNode('ContactPerp', PATH_A), mkNode('ContactPerp', PATH_B)],
        },
        overrides
      )
    )
  );
}

describe('two actions before the first echo', () => {
  it('two charges on different perps both pay their cost and AP', async () => {
    seed({ game_values: { cash_value: 500, cash_spent: 0, ap_snapshot: 3 } });

    const [a, b] = await Promise.all([chargePerp(PATH_A), chargePerp(PATH_B)]);
    await flushEchoes();

    expect(a.result.error).toBeUndefined();
    expect(b.result.error).toBeUndefined();
    const costs = sentDeltas()
      .filter((d) => d.op === 'chargePerp')
      .map((d) => chargeCostOf(d.args[0]));
    expect(costs).toHaveLength(2);
    const gv = getState().game_values;
    expect(gv.cash_value).toBe(500 - costs[0] - costs[1]);
    expect(gv.cash_spent).toBe(costs[0] + costs[1]);
    expect(gv.ap_snapshot).toBe(1);
    expect(
      getState()
        .nodes_charging.map((c) => c.path)
        .sort()
    ).toEqual([PATH_B, PATH_A].sort());
  });

  it('charging the same perp twice is refused the second time', async () => {
    seed({ game_values: { cash_value: 500, ap_snapshot: 3 } });

    const [a, b] = await Promise.all([chargePerp(PATH_A), chargePerp(PATH_A)]);
    await flushEchoes();

    expect(a.result.error).toBeUndefined();
    expect(b.result.error).toBeDefined();
    expect(sentDeltas().filter((d) => d.op === 'chargePerp')).toHaveLength(1);
    expect(getState().game_values.ap_snapshot).toBe(2);
  });

  it('two integrations both add their profiles', async () => {
    seed({
      game_values: { profiles_value: 0, profiles_max: 10_000, ap_snapshot: 6 },
      db_queue: [
        {
          origin: PATH_A,
          collect_id: 'c1',
          profile_set: { profiles_value: 100, tokens_map: {} },
          collect_dt: FIXED_NOW,
        },
        {
          origin: PATH_B,
          collect_id: 'c2',
          profile_set: { profiles_value: 200, tokens_map: {} },
          collect_dt: FIXED_NOW,
        },
      ],
    });

    await Promise.all([integrateCollected('c1'), integrateCollected('c2')]);
    await flushEchoes();

    expect(getState().game_values.profiles_value).toBe(300);
    expect(getState().game_values.ap_snapshot).toBe(4);
    expect(getState().db_queue).toHaveLength(0);
  });

  it('a karma buy and a charge both keep their cost', async () => {
    seed({ game_values: { cash_value: 100_000, cash_spent: 0, karma_value: 0, ap_snapshot: 3 } });
    const karmaGestalt = 'karma004';

    const [k, c] = await Promise.all([buyKarma(karmaGestalt), chargePerp(PATH_A)]);
    await flushEchoes();

    expect(k.result.error).toBeUndefined();
    expect(c.result.error).toBeUndefined();
    const kd = sentDeltas().find((d) => d.op === 'buyKarma');
    const cd = sentDeltas().find((d) => d.op === 'chargePerp');
    const spentByKarma = 100_000 - kd.result.game_values.cash_value;
    expect(getState().game_values.cash_value).toBe(
      100_000 - spentByKarma - chargeCostOf(cd.args[0])
    );
    expect(getState().game_values.karma_value).toBe(kd.result.game_values.karma_value);
  });
});

describe('a handler resolves only after its echo', () => {
  it('state already shows the charge when chargePerp resolves', async () => {
    seed({ game_values: { cash_value: 500, ap_snapshot: 3 } });

    await chargePerp(PATH_A);

    expect(getState().game_values.ap_snapshot).toBe(2);
    expect(getState().nodes_charging.map((c) => c.path)).toEqual([PATH_A]);
  });

  it('read-only handlers do not wait for a pending echo', async () => {
    seed({ game_values: { cash_value: 500, ap_snapshot: 3 } });
    dropEchoes();

    const pending = chargePerp(PATH_A);
    const ranking = await getRanking();
    expect(ranking).toHaveProperty('result');
    dropEchoes(false);
    void pending;
  });
});

describe('an echo that never arrives', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('the handler resolves after the timeout and the next action runs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    seed({ game_values: { cash_value: 500, ap_snapshot: 3 } });
    dropEchoes();

    let firstDone = false;
    const first = chargePerp(PATH_A).then((r) => {
      firstDone = true;
      return r;
    });
    const second = chargePerp(PATH_B);
    await vi.advanceTimersByTimeAsync(ECHO_TIMEOUT_MS - 1);
    expect(firstDone).toBe(false);
    expect(sentDeltas().filter((d) => d.op === 'chargePerp')).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(ECHO_TIMEOUT_MS + 1);
    expect((await first).result.error).toBeUndefined();
    await second;
    expect(sentDeltas().filter((d) => d.op === 'chargePerp')).toHaveLength(2);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('setLocale', () => {
  it('resolves only after its update is applied, so the reload sees it', async () => {
    seed({});
    await setLocale('en');
    expect(getState().locale).toBe('en');
  });
});
