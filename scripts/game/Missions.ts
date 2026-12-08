// Missions — leaderboard view-tab parent for the missions list.  Holds
// one Mission child per active/completed mission gestalt.  Extracted from
// scripts/Game.js's IIFE in PR 7 of issue #147.

import appModule from '../app.js';
import i18n from '../i18n.js';
import type { MissionGoal } from '../state.js';
import { GameNode, type GameNodeConfig, getByFirstId, getFirstId } from './GameNode.js';
import { Mission } from './Mission.js';
import { OrderedSet } from './OrderedSet.js';

interface RawMissionsData {
  missions: Array<{ gestalt?: string; type_data?: { gestalt?: string; [key: string]: unknown } }>;
  active_missions: string[];
  mission_goals?: Array<Record<string, unknown>>;
}

/** Result payload for `app.remote.recheckMissions()`.  Exported so
 *  `AppRemote`'s typed method signature in `scripts/app.ts` can pull
 *  the shape via `import type` without circular runtime deps. */
export interface RecheckMissionsResult {
  repaired?: boolean;
  game_values?: Record<string, unknown>;
  levelup?: boolean;
  missions?: {
    complete_missions?: string[];
    mission_data?: { mission_goals?: Array<Record<string, unknown>> };
  };
}

export class Missions extends GameNode {
  override renderType = 'ViewTab';
  // Each child added in initMissions() is a Mission.
  declare children: OrderedSet<Mission>;
  /** Per-gestalt registry of mission instances; lookup target for getMission(). */
  Missions: Record<string, Mission> = {};
  ViewMap?: Missions;

  constructor(config?: GameNodeConfig) {
    super(config);
    this.ViewMap = this;
  }

  override extendRender(): void {
    this.GameRoot.renderMenu?.addButton?.(i18n.gettext('Missions'), this.id, this.states);
  }

  override extendEventHandlers(): void {
    const mroot = this;
    const groot = this.GameRoot;

    mroot.on('states_active', function (_e: unknown, params: unknown) {
      const remote = appModule.getApplication().remote;
      if (!params || !remote || !remote.recheckMissions) {
        return;
      }
      const call = remote.recheckMissions();
      call.done(function (data) {
        const r = data.result;
        if (!r || !r.repaired) return;
        if (r.missions && r.missions.complete_missions && r.missions.complete_missions.length) {
          // Not silent: a freshly-completed mission should play the reward FX
          // and, when its XP reward crossed a level threshold, the level-up popup.
          groot.updateGameValues(r.game_values || {}, r.levelup === true, r.missions);
        } else {
          // Goal flipped without finishing the mission — refresh rows only,
          // skipping the reward/levelup popup machinery.
          mroot.updateMissionGoals(r.missions?.mission_data?.mission_goals);
        }
      });
    });
  }

  getMission(gestalt: string): Mission | Record<string, never> {
    return this.Missions[gestalt] || ({} as Record<string, never>);
  }

  initMissions(raw_data: RawMissionsData): void {
    const groot = this.GameRoot;
    if (!this.Missions) {
      this.Missions = {};
    }

    const active_missions = raw_data.active_missions || [];

    raw_data.missions.reverse();

    raw_data.missions.forEach((m) => {
      const td = m.type_data;
      if (td && td.gestalt) groot.addType(td.gestalt, m);
    });
    raw_data.missions.forEach((mission) => {
      const td = mission.type_data;
      const g = (td && td.gestalt) || mission.gestalt;
      if (typeof g !== 'string') return;
      const cfg: GameNodeConfig = {
        id: g,
        gestalt: g,
        states: { complete: false, active: false },
        renderNodeParent: getFirstId('Missions'),
        ViewMap: getByFirstId('Missions'),
        gameType: 'Mission',
      };
      const mtd = groot.getTypeData(g);
      if (mtd) cfg.data = mtd;
      const inst = new Mission(cfg);
      this.Missions[g] = inst;
      this.addChild(inst);
    });
    if (raw_data.mission_goals) {
      this.updateMissionGoals(raw_data.mission_goals);
    }
    // Walk active_missions when the server handed us a non-empty list:
    // mark each active and its required-mission ancestors complete.
    // Pre-fix, a falsy/empty `active_missions` hit an unguarded
    // else-branch that flagged *every* loaded mission complete (even
    // ones never started), re-firing spurious mission_complete events
    // on every reload.
    if (Array.isArray(raw_data.active_missions) && active_missions.length) {
      active_missions.forEach((gestalt) => {
        const active_mission = this.getMission(gestalt);
        if (active_mission instanceof Mission) {
          active_mission.setState('active', true);
          active_mission.getBranch().forEach((m) => {
            m.setState('complete', true);
            m.setState('active', false);
          });
        }
      });
    }
    // Derive `complete` from goal state, independent of active_missions.
    // When the player has finished every available mission the producer
    // emits `active_missions: []`, so the walk above sets nothing and
    // getVisibleMissions() (active || complete) would render an EMPTY
    // mission tab on reload. Goal-derived completion is the correct
    // source of truth and never touches a never-started mission, so it
    // doesn't reintroduce the spurious-event bug #272 removed.
    const allGoalsDone = new Map<string, boolean>();
    for (const g of (raw_data.mission_goals as MissionGoal[] | undefined) || []) {
      if (typeof g.mission !== 'string') continue;
      const prev = allGoalsDone.get(g.mission);
      const done = g.complete === true;
      allGoalsDone.set(g.mission, prev === undefined ? done : prev && done);
    }
    for (const mission of Object.values(this.Missions)) {
      if (
        mission.gestalt &&
        allGoalsDone.get(mission.gestalt) === true &&
        !mission.states.complete
      ) {
        mission.setState('complete', true);
        mission.setState('active', false);
      }
    }
    this.checkProjectGoals();
  }

  getActiveMissions(): Mission[] {
    return Object.values(this.Missions).filter(
      (m) => m.states.active === true && m.states.complete === false
    );
  }

  getVisibleMissions(): Mission[] {
    return Object.values(this.Missions).filter(
      (m) => m.states.active === true || m.states.complete === true
    );
  }

  getNextMissions(): Mission[] {
    const next_missions: Record<string, Mission> = {};
    this.getActiveMissions().forEach((mission) => {
      const next = mission.getNext();
      if (next && next.gestalt) {
        next_missions[next.gestalt] = next;
      }
    });
    return Object.values(next_missions);
  }

  checkProjectGoals(): void {
    const groot = this.GameRoot;
    const fetch_project_data: Record<string, Mission> = {};
    let update_missions: Mission[] = [];

    const checkMission = (mission: Mission) => {
      const goals = (mission.data && mission.data.goals) || [];
      goals.forEach((goal) => {
        if (goal.project) {
          fetch_project_data[goal.project as string] = mission;
          update_missions.push(mission);
        }
      });
    };

    this.getVisibleMissions().forEach(checkMission);
    this.getNextMissions().forEach(checkMission);

    Object.entries(fetch_project_data).forEach(([gestalt, mission]) => {
      groot.fetchProjectPowerupData(gestalt, function () {
        // FIXME: gotta update all missions with the project in the goals,
        // make this more light weight... best with deferred done callback?
        update_missions.forEach((m) => {
          m.updateRender();
        });
        update_missions = update_missions.filter((m) => m !== mission);
      });
    });
  }

  updateMissions(missions: {
    complete_missions?: string[];
    mission_data?: {
      active_missions?: string[];
      mission_goals?: Array<Record<string, unknown>>;
    };
    rewards?: {
      profile_sets?: Array<{ profile_set: unknown; origin: string; collect_id: string }>;
    };
  }): void {
    const groot = this.GameRoot;

    // mission_goals is a full snapshot: play the FX only for goals that flip
    // to complete in this update, not on every later progress tick.  Decide
    // before complete_missions runs: completing a mission marks all of its
    // goals complete locally (local_states_complete).
    const justCompleted = (missions.mission_data?.mission_goals ?? []).some((goal) => {
      const g = goal as { mission?: unknown; position?: unknown; complete?: boolean };
      if (!g.complete || typeof g.mission !== 'string') return false;
      const known = (this.Missions[g.mission]?.data?.goals ?? []).find(
        (own) => own.position === g.position
      );
      return !known?.complete;
    });

    if (missions.complete_missions) {
      missions.complete_missions.forEach((gestalt) => {
        const m = this.getMission(gestalt);
        if (m instanceof Mission) {
          m.setState('active', false);
          m.setState('complete', true);
        }
      });
    }
    this.updateMissionGoals();
    if (missions.mission_data && missions.mission_data.mission_goals) {
      if (justCompleted) groot.renderNode?.FXMissionGoalComplete?.();
      this.updateMissionGoals(missions.mission_data.mission_goals);
    }
    if (missions.mission_data && missions.mission_data.active_missions) {
      missions.mission_data.active_missions.forEach((gestalt) => {
        const m = this.getMission(gestalt);
        if (m instanceof Mission) m.setState('active', true);
      });
    }

    if (missions.rewards && missions.rewards.profile_sets) {
      missions.rewards.profile_sets.forEach((ps) => {
        groot.getDatabase()?.cue(ps.profile_set, ps.origin, ps.collect_id);
      });
    }

    this.checkProjectGoals();
  }

  updateMissionGoals(goals?: Array<Record<string, unknown>>): void {
    if (goals) {
      goals.forEach((goal) => {
        const missionKey = (goal as { mission?: unknown }).mission;
        if (typeof missionKey !== 'string') return;
        const mission = this.Missions[missionKey];
        if (mission) {
          mission.updateGoal(goal as Parameters<Mission['updateGoal']>[0]);
        }
      });
    } else {
      Object.values(this.Missions).forEach((mission) => {
        const own = (mission.data && mission.data.goals) || [];
        own.forEach((goal) => {
          mission.updateGoal(goal);
        });
      });
    }
  }
}
