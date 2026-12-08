/**
 * Regression: FXSpark (the spark that flies a merged data point from its
 * Database queue item to its token) returned early when it could not find
 * the queue item, e.g. when the queue re-rendered mid-merge.  The early
 * return left the spark sprite in the scene and a new token hidden for good.
 */
import { expect, test } from '@playwright/test';
import { bootGame } from './_helpers';

test('FXSpark without an origin cleans up the spark and shows a new token', async ({ page }) => {
  await bootGame(page);
  await page.evaluate(async () => {
    const w = window as any;
    const eng = await new Promise<any>((res, rej) => w.require(['LocalEngine'], res, rej));
    await eng.buyPerp('Imperium', 'contact035');
  });
  await page.reload();
  await bootGame(page);

  const out = await page.evaluate(() => {
    const rn = (window as any).__dd._app.game.getById('contact035').renderNode;
    const parent = rn.parentNode;
    const before = parent.children.set.length;
    // A new token is hidden until its spark lands (TokenPerp merge flow).
    rn.hide();
    let called = 0;
    rn.FXSpark({ psid: 'no-such-queue-item', isnew: true }, () => {
      called++;
    });
    return {
      called,
      hidden: rn.hidden,
      leftover: parent.children.set.length - before,
    };
  });
  expect(out).toEqual({ called: 1, hidden: false, leftover: 0 });
});
