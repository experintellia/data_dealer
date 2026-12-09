/**
 * Regression: Missions.updateMissions played the "goal complete" FX for every
 * goal in the mission_goals snapshot that was complete, so each later
 * progress tick replayed it for goals finished long ago.  It must play only
 * for goals that flip to complete in this update.
 */
import { expect, test } from '@playwright/test';
import { bootGame } from './_helpers';

test('goal-complete FX plays once, not on every later progress tick', async ({ page }) => {
  await bootGame(page);

  const calls = await page.evaluate(() => {
    const groot = (window as any).__dd._app.game;
    const missions = groot.Missions;
    const mission = Object.values(missions.Missions as Record<string, any>).find(
      (m: any) => (m.data?.goals ?? []).length > 0
    ) as any;
    if (!mission) throw new Error('no mission with goals');
    const pos = mission.data.goals[0].position;
    // Start from "not complete" so the first update is a real flip.
    mission.data.goals[0] = { ...mission.data.goals[0], complete: false };

    let n = 0;
    const rn = groot.renderNode;
    const orig = rn.FXMissionGoalComplete;
    rn.FXMissionGoalComplete = () => {
      n++;
    };
    const tick = (complete: boolean) =>
      missions.updateMissions({
        mission_data: {
          mission_goals: [{ mission: mission.gestalt, position: pos, complete }],
        },
      });
    try {
      tick(true); // flips to complete → FX
      tick(true); // later tick, already complete → no FX
      tick(true);
    } finally {
      rn.FXMissionGoalComplete = orig;
    }
    return n;
  });
  expect(calls).toBe(1);
});

test('goal-complete FX still plays when the same update completes the mission', async ({
  page,
}) => {
  await bootGame(page);

  const calls = await page.evaluate(() => {
    const groot = (window as any).__dd._app.game;
    const missions = groot.Missions;
    const mission = Object.values(missions.Missions as Record<string, any>).find(
      (m: any) => (m.data?.goals ?? []).length > 0
    ) as any;
    mission.data.goals = mission.data.goals.map((g: any) => ({ ...g, complete: false }));
    const pos = mission.data.goals[0].position;

    let n = 0;
    const rn = groot.renderNode;
    const orig = rn.FXMissionGoalComplete;
    rn.FXMissionGoalComplete = () => {
      n++;
    };
    try {
      // complete_missions marks every goal complete locally before the
      // snapshot is read; the FX must still fire for the goal that flipped.
      missions.updateMissions({
        complete_missions: [mission.gestalt],
        mission_data: {
          mission_goals: [{ mission: mission.gestalt, position: pos, complete: true }],
        },
      });
    } finally {
      rn.FXMissionGoalComplete = orig;
    }
    return n;
  });
  expect(calls).toBe(1);
});
