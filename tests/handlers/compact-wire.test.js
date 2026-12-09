// @ts-nocheck — plain-JS test like the rest of tests/
/**
 * What integrateCollected and chargePerp put on the wire.
 *
 * The reducers in scripts/state.ts rebuild everything else (see
 * tests/state/compact-deltas.test.js); these tests pin that the handlers
 * stop sending it, and that the live state still matches what the old,
 * verbose shapes produced.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chargePerp, integrateCollected, setEmitter } from '../../scripts/LocalEngine.js';
import { getState, setState } from '../../scripts/boot.js';
import { clearOverride, setOverride } from '../../scripts/clock.js';
import { FIXED_NOW, mkNode, mkState } from './_fixtures.js';
import { installWebxdc, sentDeltas, uninstallWebxdc } from './_webxdc-harness.js';

const TOKENS = ['token001', 'token002', 'token003', 'token004', 'token005'];

beforeEach(async () => {
  // chargePerp arms a charge-ready timer; keep it from firing after teardown.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await installWebxdc();
  setOverride(FIXED_NOW);
  setEmitter(() => {});
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  uninstallWebxdc();
  clearOverride();
  setEmitter(null);
});

function seedDatabase() {
  setState(
    mkState({
      nodes: TOKENS.map((g, i) =>
        mkNode('TokenPerp', `Database.${g}`, {
          amount: 10 + i,
          charge_start: FIXED_NOW - 1000,
          last_upgrade_values: {
            profiles_value: 500,
            token_map: Object.fromEntries(TOKENS.map((t) => [t, 10])),
          },
        })
      ),
      game_values: { profiles_value: 500, profiles_max: 10_000, ap_snapshot: 6 },
      db_queue: [
        {
          origin: 'Imperium.database001.city002',
          collect_id: 'cq_9',
          // token001 is in the set; token008 is new to the database.
          profile_set: {
            profiles_value: 100,
            tokens_map: { token001: { amount: 80 }, token008: { amount: 50 } },
          },
        },
      ],
    })
  );
}

describe('integrateCollected wire shape', () => {
  it('sends a share per changed token instead of whole token nodes', async () => {
    seedDatabase();
    await integrateCollected('cq_9');
    const d = sentDeltas().find((x) => x.op === 'integrateCollected');
    expect(d.result.nodes).toBeUndefined();
    const shares = d.result.shares;
    expect(Object.keys(shares).sort()).toEqual([...TOKENS, 'token008'].sort());
    for (const v of Object.values(shares)) expect(Number.isFinite(v)).toBe(true);
  });

  it('leaves the live tokens exactly as the merge computed them', async () => {
    seedDatabase();
    const { result } = await integrateCollected('cq_9');
    const live = Object.fromEntries(getState().nodes.map((n) => [n.full_path, n]));
    for (const n of result.result.nodes) {
      // The response still carries whole nodes for the UI…
      expect(live[n.full_path].instance_data.amount).toBe(n.instance_data.amount);
    }
    // …and fields the merge does not touch survive on existing tokens.
    expect(live['Database.token001'].instance_data.charge_start).toBe(FIXED_NOW - 1000);
    expect(live['Database.token001'].instance_data.last_upgrade_values.profiles_value).toBe(500);
    expect(live['Database.token008'].game_type).toBe('TokenPerp');
  });

  it('stays small however many tokens carry an upgrade snapshot', async () => {
    seedDatabase();
    await integrateCollected('cq_9');
    const d = sentDeltas().find((x) => x.op === 'integrateCollected');
    expect(JSON.stringify(d).length).toBeLessThan(800);
  });
});

describe('chargePerp wire shape', () => {
  it('does not send last_upgrade_data, cashDelta or xpInc for a token charge', async () => {
    seedDatabase();
    const { result } = await chargePerp('Database.token002');
    expect(result.error).toBeUndefined();
    const d = sentDeltas().find((x) => x.op === 'chargePerp');
    expect(d.result.chargeEntry.result.last_upgrade_data).toBeUndefined();
    expect(d.result.cashDelta).toBeUndefined();
    expect(d.result.xpInc).toBeUndefined();
  });

  it('still lands the upgrade snapshot on the node and on the charging entry', async () => {
    seedDatabase();
    await chargePerp('Database.token002');
    const node = getState().nodes.find((n) => n.full_path === 'Database.token002');
    const expected = {
      profiles_value: 500,
      token_map: Object.fromEntries(TOKENS.map((t, i) => [t, 10 + i])),
    };
    expect(node.instance_data.last_upgrade_values).toEqual(expected);
    // node_ready hands this entry's result to TokenPerp, which reads
    // last_upgrade_data off it.
    const entry = getState().nodes_charging.find((c) => c.path === 'Database.token002');
    expect(entry.result.last_upgrade_data).toEqual(expected);
  });
});
