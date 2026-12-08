/**
 * Regression: pressing on a perp starts a 350 ms "long press → drag" timer.
 * Only the perp's own mouseup cleared it, so releasing the button anywhere
 * else (the window-level mouseup ends the drag) let the timer fire later and
 * attach the perp to the drag handler: the perp then followed the cursor
 * with no button held.
 */
import { expect, test } from '@playwright/test';
import { bootGame } from './_helpers';

test('releasing outside the perp before 350 ms does not leave it in drag mode', async ({
  page,
}) => {
  await bootGame(page);
  await page.evaluate(async () => {
    const w = window as any;
    const eng = await new Promise<any>((res, rej) => w.require(['LocalEngine'], res, rej));
    await eng.buyPerp('Imperium', 'contact035');
  });
  await page.reload();
  await bootGame(page);

  await page.evaluate(() => {
    const $ = (window as any).jQuery;
    const rn = (window as any).__dd._app.game.getById('contact035').renderNode;
    if (!rn?.draggable) throw new Error('contact035 is not draggable');
    rn.jdomelem.trigger($.Event('mousedown', { pageX: 100, pageY: 100 }));
    // Released elsewhere: only the window sees the mouseup.
    $(window).trigger($.Event('mouseup', { pageX: 400, pageY: 300 }));
  });
  await page.waitForTimeout(500);

  const state = await page.evaluate(() => {
    const rn = (window as any).__dd._app.game.getById('contact035').renderNode;
    const h = rn.useDragHandler;
    return { listening: h.listeners.includes(rn), dragging: !!rn.dragging };
  });
  expect(state).toEqual({ listening: false, dragging: false });
});
