/**
 * Regression: the cable canvases and the charge-timer ring drew at one
 * backing pixel per CSS pixel, so they were blurry on HiDPI screens (most
 * phones).  Their backing store must scale with devicePixelRatio while the
 * CSS size stays the same.
 */
import { expect, test } from '@playwright/test';
import { bootGame, installSettle } from './_helpers';

test.use({ deviceScaleFactor: 2 });

test('cable and timer canvases render at devicePixelRatio', async ({ page }) => {
  await installSettle(page);
  await bootGame(page);
  await page.evaluate(async () => {
    const w = window as any;
    const boot = await new Promise<any>((res, rej) => w.require(['boot'], res, rej));
    const st = boot.getState();
    boot.setState({ ...st, game_values: { ...st.game_values, cash_value: 10_000 } });
    const eng = await new Promise<any>((res, rej) => w.require(['LocalEngine'], res, rej));
    await eng.buyPerp('Imperium', 'contact035');
    await w.__ddSettle((s: any) => s.nodes.some((n: any) => n.gestalt === 'contact035'));
    await eng.buyPerp('Imperium', 'agent002');
    await w.__ddSettle((s: any) => s.nodes.some((n: any) => n.gestalt === 'agent002'));
    const st2 = boot.getState();
    boot.setState({ ...st2, game_values: { ...st2.game_values, ap_snapshot: 5 } });
    await eng.chargePerp('Imperium.contact035');
    await w.__ddSettle((s: any) => (s.nodes_charging ?? []).length > 0);
  });
  await page.reload();
  await bootGame(page);

  // Connect two perps on the map with a cable.
  await page.evaluate(() => {
    const groot = (window as any).__dd._app.game;
    const from = groot.getById('agent002').renderNode;
    const to = groot.getById('contact035').renderNode;
    const cable = from.cableTo(to, { mode: 'out' });
    if (typeof cable === 'string') throw new Error(cable);
    cable.draw();
  });
  await page.waitForTimeout(300);

  const sizes = await page.evaluate(() => {
    const pick = (sel: string) =>
      [...document.querySelectorAll<HTMLCanvasElement>(sel)]
        .filter((c) => c.clientWidth > 0)
        .map((c) => ({ backing: c.width, css: c.clientWidth }));
    return { cables: pick('canvas.Cable'), timers: pick('canvas.DecoratorTimerCanvas') };
  });
  expect(sizes.cables.length).toBeGreaterThan(0);
  expect(sizes.timers.length).toBeGreaterThan(0);
  for (const s of [...sizes.cables, ...sizes.timers]) {
    expect(s.backing).toBe(Math.round(s.css * 2));
  }
});
