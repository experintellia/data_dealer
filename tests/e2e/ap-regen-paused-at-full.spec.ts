/**
 * The energy regen clock is paused while energy is full (engine:
 * materializer.ts).  The status bar runs its own APTicker; it must restart a
 * whole interval when energy drops below max, or the bar shows a refill the
 * engine hasn't granted yet.
 */
import { expect, test } from '@playwright/test';
import { bootGame } from './_helpers';

test('spending from full restarts the energy countdown at a whole interval', async ({ page }) => {
  await bootGame(page);
  const out = await page.evaluate(async () => {
    const groot = (window as any).__dd._app.game;
    const apt = groot.APTicker;
    const max = groot.xp_level.ap_max;
    groot.setAP(max);
    // Let the free-running ticker get well into its interval.
    await new Promise((r) => setTimeout(r, 1_500));
    groot.setAP(max - 1);
    return { remaining: apt.getRemainingTime().getTime(), interval: apt.interval };
  });
  // A fresh interval: within a few hundred ms of the full length.
  expect(out.interval - out.remaining).toBeLessThan(500);
});
