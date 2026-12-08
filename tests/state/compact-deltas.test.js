// @ts-nocheck — plain-JS test like the rest of tests/
/**
 * Compact wire shapes for integrateCollected and chargePerp.
 *
 * A late-game integrateCollected used to re-send every token node whole
 * (up to ~68 KB per update, growing with the square of the token count), and
 * a token charge carried a copy of the whole database token map.  The compact
 * shapes send only absolute values the reducer cannot derive:
 *
 *   integrateCollected: result.shares = { <token gestalt>: <new share> }
 *   chargePerp:         no last_upgrade_data / cashDelta / xpInc; the reducer
 *                       rebuilds last_upgrade_data from the state it applies to.
 *
 * Every history already in a chat uses the old shapes, so the reducers must
 * keep replaying those too (the "legacy" cases below).
 */
import { describe, expect, it } from 'vitest';
import { applyDelta, freshState } from '../../scripts/state.js';

const ADDR = 'alice@example.org';
const T = 1_700_000_000_000;

function tokenNode(gestalt, instance_data) {
  return {
    game_id: gestalt,
    gestalt,
    game_type: 'TokenPerp',
    full_type: `TokenPerp:${gestalt}`,
    full_path: `Database.${gestalt}`,
    instance_data,
  };
}

function stateWith(nodes, gv) {
  const s = freshState(ADDR);
  return {
    ...s,
    nodes: [...s.nodes, ...nodes],
    game_values: { ...s.game_values, ...gv },
    db_queue: [{ origin: 'Imperium.x', collect_id: 'cq_1', profile_set: { profiles_value: 10 } }],
  };
}

const delta = (op, args, result, ts = T) => ({ kind: 'delta', addr: ADDR, op, args, result, ts });

describe('integrateCollected with result.shares', () => {
  const before = stateWith(
    [
      tokenNode('token001', {
        amount: 50,
        x: 10,
        y: 20,
        charge_start: T - 5,
        last_upgrade_values: { profiles_value: 1, token_map: { token001: 50 } },
      }),
      tokenNode('token002', { amount: 20 }),
    ],
    { profiles_value: 100 }
  );

  const d = delta('integrateCollected', ['cq_1'], {
    increment: 10,
    dup: 0,
    game_values: { profiles_value: 110 },
    shares: { token001: 46.5, token002: 18.25, token003: 9.0909 },
    missions: null,
  });

  it('sets the new share on each existing token node', () => {
    const s = applyDelta(before, d);
    const byPath = Object.fromEntries(s.nodes.map((n) => [n.full_path, n]));
    expect(byPath['Database.token001'].instance_data.amount).toBe(46.5);
    expect(byPath['Database.token002'].instance_data.amount).toBe(18.25);
  });

  it('keeps every other instance_data field of an existing token', () => {
    const s = applyDelta(before, d);
    const t1 = s.nodes.find((n) => n.full_path === 'Database.token001');
    expect(t1.instance_data).toEqual({
      amount: 46.5,
      x: 10,
      y: 20,
      charge_start: T - 5,
      last_upgrade_values: { profiles_value: 1, token_map: { token001: 50 } },
    });
  });

  it('creates a token node the database did not have yet', () => {
    const s = applyDelta(before, d);
    const t3 = s.nodes.find((n) => n.full_path === 'Database.token003');
    expect(t3).toEqual(tokenNode('token003', { amount: 9.0909 }));
  });

  it('dequeues the collect id, marks it integrated and merges game_values', () => {
    const s = applyDelta(before, d);
    expect(s.db_queue).toEqual([]);
    expect(s.integrated_ids.cq_1).toBe(true);
    expect(s.game_values.profiles_value).toBe(110);
  });

  it('is idempotent: applying the same delta twice equals applying it once', () => {
    const once = applyDelta(before, d);
    const twice = applyDelta(once, d);
    expect(twice.nodes).toEqual(once.nodes);
  });

  it('ignores share entries that are not finite numbers or unsafe keys', () => {
    const bad = delta('integrateCollected', ['cq_1'], {
      game_values: {},
      shares: JSON.parse(
        '{"token001":"50","token002":null,"__proto__":5,"constructor":7,"token009":1e999}'
      ),
    });
    const s = applyDelta(before, bad);
    expect(s.nodes.find((n) => n.full_path === 'Database.token001').instance_data.amount).toBe(50);
    expect(s.nodes.find((n) => n.full_path === 'Database.token002').instance_data.amount).toBe(20);
    expect(s.nodes.some((n) => /__proto__|constructor|token009/.test(n.full_path))).toBe(false);
  });

  it('still replays the legacy shape that sent whole token nodes', () => {
    const legacy = delta('integrateCollected', ['cq_1'], {
      increment: 10,
      dup: 0,
      game_values: { profiles_value: 110 },
      nodes: [tokenNode('token001', { amount: 46.5 }), tokenNode('token003', { amount: 9 })],
      missions: null,
    });
    const s = applyDelta(before, legacy);
    // Legacy semantics: instance_data replaced wholesale.
    expect(s.nodes.find((n) => n.full_path === 'Database.token001').instance_data).toEqual({
      amount: 46.5,
    });
    expect(s.nodes.find((n) => n.full_path === 'Database.token003').instance_data).toEqual({
      amount: 9,
    });
  });
});

describe('chargePerp on a token without last_upgrade_data', () => {
  const PATH = 'Database.token001';
  const before = stateWith(
    [tokenNode('token001', { amount: 60 }), tokenNode('token002', { amount: 40 })],
    { profiles_value: 1234, ap_snapshot: 3 }
  );
  const chargeEntry = {
    path: PATH,
    result: { amount: 0 },
    charge_start: T,
    charge_end: T + 60_000,
    game_id: 'token001',
    game_type: 'TokenPerp',
  };
  const d = delta('chargePerp', [PATH], {
    chargeEntry,
    game_values: { ap_snapshot: 2, xp_value: 3 },
    missions: null,
  });
  const expected = { profiles_value: 1234, token_map: { token001: 60, token002: 40 } };

  it('rebuilds last_upgrade_values on the node from the state it applies to', () => {
    const s = applyDelta(before, d);
    const node = s.nodes.find((n) => n.full_path === PATH);
    expect(node.instance_data.last_upgrade_values).toEqual(expected);
    expect(node.instance_data.charge_start).toBe(T);
  });

  it('puts the same snapshot on the nodes_charging entry', () => {
    const s = applyDelta(before, d);
    expect(s.nodes_charging).toHaveLength(1);
    expect(s.nodes_charging[0].result.last_upgrade_data).toEqual(expected);
    expect(s.nodes_charging[0].result.amount).toBe(0);
  });

  it('does not rebuild a snapshot for a non-token perp', () => {
    const client = {
      game_id: 'client007',
      gestalt: 'client007',
      game_type: 'ClientPerp',
      full_type: 'ClientPerp:client007',
      full_path: 'Imperium.c.client007',
      instance_data: {},
    };
    const s0 = stateWith([client], {});
    const s = applyDelta(
      s0,
      delta('chargePerp', [client.full_path], {
        chargeEntry: { ...chargeEntry, path: client.full_path, game_type: 'ClientPerp' },
        game_values: {},
      })
    );
    const node = s.nodes.find((n) => n.full_path === client.full_path);
    expect(node.instance_data.last_upgrade_values).toBeUndefined();
    expect(s.nodes_charging[0].result.last_upgrade_data).toBeUndefined();
  });

  it('leaves a legacy token charge without last_upgrade_data exactly as before', () => {
    // Legacy chargePerp deltas always carried cashDelta/xpInc.  One without a
    // snapshot replayed to "no snapshot" before; it must keep doing so.
    const s = applyDelta(
      before,
      delta('chargePerp', [PATH], {
        chargeEntry,
        cashDelta: 0,
        xpInc: 1,
        game_values: { ap_snapshot: 2 },
      })
    );
    const node = s.nodes.find((n) => n.full_path === PATH);
    expect(node.instance_data.last_upgrade_values).toBeUndefined();
    expect(s.nodes_charging[0].result.last_upgrade_data).toBeUndefined();
  });

  it('still uses last_upgrade_data when a legacy delta carries it', () => {
    const legacyData = { profiles_value: 1, token_map: { token001: 1 } };
    const s = applyDelta(
      before,
      delta('chargePerp', [PATH], {
        chargeEntry: { ...chargeEntry, result: { amount: 0, last_upgrade_data: legacyData } },
        cashDelta: 0,
        xpInc: 1,
        game_values: { ap_snapshot: 2 },
      })
    );
    const node = s.nodes.find((n) => n.full_path === PATH);
    expect(node.instance_data.last_upgrade_values).toEqual(legacyData);
  });
});
