import ruleset from '../../data/ruleset_base.json';
// @ts-nocheck — test helper, plain JS like the other tests/ helpers
/**
 * Seeded random-session driver for wire-format / replay tests.
 *
 * Unlike tests/handlers/_webxdc-harness.js, this fake messenger
 * JSON-serialises every update the way a real messenger does before it
 * reaches any listener (own echo, cold-start replay, other peers).  So a
 * handler that puts `undefined`, `NaN`, `Infinity`, a Date, a Map or a
 * shared mutable reference into a delta behaves here the way it would in
 * Delta Chat, not the way it does in memory.
 *
 * Several players can share one update log (= one chat group): each
 * `startPlayer` call boots the engine as that player, replaying the whole
 * log first, exactly like opening the app in that chat.
 */
import {
  buyKarma,
  buyPerp,
  buyPowerup,
  buySlots,
  chargePerp,
  collectPerp,
  dismissMissionBriefing,
  getPowerups,
  getProvidedPerps,
  integrateCollected,
  loadGame,
  markTokenSeen,
  recheckMissions,
  sellPowerup,
  setDisplayName,
  setEmitter,
  setPerpCoordinates,
  setSendAchievement,
} from '../../scripts/LocalEngine.js';
import { __resetBootForTest, boot, getState } from '../../scripts/boot.js';
import { advance } from '../../scripts/clock.js';

/** mulberry32 — tiny, seedable, good enough to pick actions. */
export function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n) => Math.floor(next() * n),
    pick: (arr) => (arr.length ? arr[Math.floor(next() * arr.length)] : undefined),
  };
}

/**
 * One chat group's update history.  `updates` holds what the messenger
 * stores: `{ serial, max_serial, payload }` with the payload already parsed
 * back from its JSON wire form.
 */
export function makeChat() {
  return { updates: [], wire: [], sentFiles: [], filesToImport: [] };
}

function makeMessenger(chat, addr, name) {
  let listener = null;
  return {
    selfAddr: addr,
    selfName: name,
    sendUpdate(update, _descr) {
      const text = JSON.stringify(update);
      // Keep the sender's in-memory payload next to what the wire carried,
      // so tests can spot values JSON silently changes (NaN, Infinity,
      // undefined in arrays, Dates, Maps…).
      chat.wire.push({ sent: structuredClone(update.payload), text });
      const serial = chat.updates.length + 1;
      const entry = { ...JSON.parse(text), serial, max_serial: serial };
      chat.updates.push(entry);
      if (listener) listener(entry);
    },
    setUpdateListener(cb, serial) {
      chat.listener = cb;
      const after = typeof serial === 'number' ? serial : 0;
      const max = chat.updates.length;
      for (const u of chat.updates) {
        if (u.serial > after) cb({ ...u, max_serial: max });
      }
      listener = cb;
      return Promise.resolve();
    },
    sendToChat(msg) {
      if (msg && msg.file) chat.sentFiles.push(msg.file);
      return Promise.resolve();
    },
    importFiles() {
      return Promise.resolve(
        chat.filesToImport.map((f) => ({ name: f.name, text: () => Promise.resolve(f.plainText) }))
      );
    },
  };
}

/**
 * Deliver one update to the device running on `chat` right now, as if it had
 * just come in from the network (live, after boot's replay).  The update is
 * stored like any other, so a later cold start replays it in this position.
 */
export function deliver(chat, payload) {
  const serial = chat.updates.length + 1;
  const entry = { payload: JSON.parse(JSON.stringify(payload)), serial, max_serial: serial };
  chat.updates.push(entry);
  if (chat.listener) chat.listener(entry);
}

/** A chat whose history holds these payloads in this order (serials renumbered). */
export function chatOf(payloads) {
  const chat = makeChat();
  chat.updates = payloads.map((payload, i) => ({ payload, serial: i + 1, max_serial: i + 1 }));
  return chat;
}

/**
 * Boot the engine as `addr` in `chat` (replaying its whole history) and
 * return the booted state.  Replaces any previously active player.
 */
export async function startPlayer(chat, addr, name = addr.split('@')[0]) {
  globalThis.webxdc = makeMessenger(chat, addr, name);
  __resetBootForTest();
  setEmitter(null);
  setSendAchievement(null);
  return boot({ selfAddr: addr });
}

export function stopPlayer() {
  __resetBootForTest();
  setEmitter(null);
  setSendAchievement(null);
  delete globalThis.webxdc;
}

const KARMALAUTERS = (ruleset.karmalauters || []).map((k) => k.type_data.gestalt);
const PERP_GESTALTS = Object.keys(ruleset.perps);
const TOKEN_GESTALTS = Object.keys(ruleset.tokens || {});

/**
 * The actions a player can take, each picking its own arguments from the
 * current state.  Most picks are valid moves; some are deliberately not
 * (wrong parent, unaffordable, unknown id) because rejected moves must not
 * emit anything that breaks replay either.
 */
const ACTIONS = [
  // Buying is the main way the tree grows, so weight it up.
  ['buyPerp', 6, buyRandomPerp],
  ['chargePerp', 8, async (rng, s) => chargePerp(pickPath(rng, s))],
  [
    'collectPerp',
    6,
    async (rng, s) => {
      const ready = (s.nodes_collect || []).map((c) => c.path);
      return collectPerp(rng.pick(ready) || pickPath(rng, s));
    },
  ],
  [
    'integrateCollected',
    5,
    async (rng, s) => {
      const q = (s.db_queue || []).map((e) => e.collect_id);
      return integrateCollected(rng.next() < 0.9 && q.length ? rng.pick(q) : 'no-such-id');
    },
  ],
  ['buyKarma', 1, async (rng) => buyKarma(rng.pick(KARMALAUTERS))],
  [
    'buyPowerup',
    2,
    async (rng, s) => {
      const projects = s.nodes.filter((n) => n.game_type === 'ProjectPerp');
      const p = rng.pick(projects) || rng.pick(s.nodes);
      if (!p) return null;
      const list = (await getPowerups(p.gestalt)).result || [];
      const g = (rng.pick(list) || {}).game_gestalt || 'ad001';
      return buyPowerup(p.full_path, rng.int(4), g);
    },
  ],
  [
    'sellPowerup',
    1,
    async (rng, s) => {
      const p = rng.pick(s.nodes);
      if (!p) return null;
      const owned = (p.instance_data && p.instance_data.powerups) || [];
      const pu = rng.pick(owned) || { slot: rng.int(4), gestalt: 'ad001' };
      return sellPowerup(p.full_path, pu.slot, pu.gestalt);
    },
  ],
  [
    'buySlots',
    1,
    async (rng, s) =>
      buySlots(
        pickPath(rng, s),
        rng.pick(['upgrade', 'ad', 'teammember', 'bogus']),
        1 + rng.int(2)
      ),
  ],
  [
    'setPerpCoordinates',
    1,
    async (rng, s) => {
      const p = rng.pick(s.nodes);
      if (!p) return null;
      return setPerpCoordinates([[p.full_path, { x: rng.int(2000), y: rng.int(2000) }]]);
    },
  ],
  ['setDisplayName', 1, async (rng) => setDisplayName(`Player ${rng.int(100)} <i>ü</i>`)],
  ['markTokenSeen', 1, async (rng) => markTokenSeen(rng.pick(TOKEN_GESTALTS))],
  [
    'dismissMissionBriefing',
    1,
    async (rng, s) => dismissMissionBriefing(rng.pick(s.active_missions || []) || 'mission001'),
  ],
  ['recheckMissions', 1, async () => recheckMissions()],
  // Idle time: from a few seconds to a few hours, so charges finish and AP refills.
  ['wait', 6, async (rng) => advance(rng.pick([5_000, 60_000, 600_000, 3_600_000, 4 * 3_600_000]))],
];

const TOTAL_WEIGHT = ACTIONS.reduce((n, a) => n + a[1], 0);

function pickPath(rng, s) {
  const n = rng.pick(s.nodes || []);
  return n ? n.full_path : 'Imperium';
}

async function buyRandomPerp(rng, s) {
  // Parent: the Imperium root or any owned node; child: something that
  // parent provides (getProvidedPerps), else any gestalt in the ruleset.
  const parents = ['Imperium', ...(s.nodes || []).map((n) => n.full_path)];
  const parent = rng.pick(parents);
  let options = [];
  if (parent !== 'Imperium') {
    const r = (await getProvidedPerps(parent)).result;
    options = (r && r.buyable) || [];
  }
  if (!options.length || rng.next() < 0.15) options = [...PERP_GESTALTS, ...TOKEN_GESTALTS];
  return buyPerp(parent, rng.pick(options));
}

/**
 * Play `steps` random actions as the active player.  Returns the action log
 * (name + whether the handler reported an error) for failure messages.
 */
export async function playRandom(rng, steps, { afterStep } = {}) {
  await loadGame();
  const log = [];
  for (let i = 0; i < steps; i++) {
    let r = rng.next() * TOTAL_WEIGHT;
    let action = ACTIONS[0];
    for (const a of ACTIONS) {
      r -= a[1];
      if (r < 0) {
        action = a;
        break;
      }
    }
    const out = await action[2](rng, getState());
    const res = out && out.result;
    log.push(`${action[0]}${res && typeof res === 'object' && 'error' in res ? '!' : ''}`);
    if (afterStep) afterStep(getState(), log);
  }
  return log;
}

/** The parts of LocalState a cold start must reproduce exactly. */
export function persistentView(s) {
  const { last_seen_ts: _ts, ...rest } = s;
  return JSON.parse(JSON.stringify(rest));
}
