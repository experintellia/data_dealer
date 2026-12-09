/**
 * Touch scrolling inside a perp popup's token grid (`.PopupTokens`).
 *
 * The grid used to be scrolled by a JS pointer drag (scrollDrag.ts) with
 * `touch-action: pan-x`, which blocked the browser's own vertical pan.
 * The JS drag moves the grid exactly as far as the finger and stops dead
 * on release, so on an iPhone every flick halted after a short distance.
 * A touch swipe must use the browser's native scrolling, momentum
 * included; mouse drag keeps the JS path (desktop has no touch pan).
 *
 * Input goes through CDP `Input.dispatchTouchEvent` with timestamps, so
 * Chromium runs its real touch-scroll and fling pipeline with a known
 * finger velocity (synthetic `TouchEvent`s don't scroll anything).
 */

import { type Page, expect, test } from '@playwright/test';
import { bootGame } from './_helpers';

test.use({
  viewport: { width: 375, height: 667 },
  hasTouch: true,
  isMobile: true,
});

async function openContactPopup(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const eng = await new Promise<any>((res, rej) =>
      (window as any).require(['LocalEngine'], res, rej)
    );
    const r = await eng.buyPerp('Imperium', 'contact035');
    if (r?.result?.error !== undefined) throw new Error(`buyPerp failed: ${JSON.stringify(r)}`);
  });
  await page.reload();
  await page.waitForFunction(() => !!(window as any).__dd?._app?.game);
  await bootGame(page);
  await page.evaluate(() => {
    const groot = (window as any).__dd?._app?.game;
    const gnode = groot.getById('contact035');
    const data = gnode.data as any;
    data.ProfileSet = {
      tokens_set: (data.tokens ?? []).map((t: { gestalt?: string }) => ({
        ...t,
        data: t.gestalt ? groot.getTypeData(t.gestalt) : undefined,
      })),
    };
    gnode.openPopup();
  });
  await expect(page.locator('.PopupContainer.lockOn .PopupTokens').first()).toBeVisible({
    timeout: 5_000,
  });
}

test('a touch flick on the contact popup token grid keeps scrolling after release', async ({
  page,
}) => {
  await bootGame(page);
  await openContactPopup(page);
  const grid = page.locator('.PopupContainer.lockOn .PopupTokens').first();
  const scrollTop = () => grid.evaluate((el) => el.scrollTop);
  expect(
    await grid.evaluate((el) => el.scrollHeight > el.clientHeight),
    'the token grid must overflow on a 375×667 phone'
  ).toBe(true);
  // Lengthen the grid so a fling has room to run past the finger.
  await grid.evaluate((el) => {
    const pad = document.createElement('div');
    pad.style.cssText = 'height:3000px;width:100%';
    el.appendChild(pad);
    el.scrollTop = 0;
  });
  const box = await grid.boundingBox();
  if (!box) throw new Error('grid has no box');

  // A quick upward flick: 8 moves of 12 px, 8 ms apart (~1500 px/s).
  const cdp = await page.context().newCDPSession(page);
  const x = box.x + box.width / 2;
  const y = box.y + box.height * 0.8;
  let ts = Date.now() / 1000;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y }],
    timestamp: ts,
  });
  for (let i = 1; i <= 8; i++) {
    ts += 0.008;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y - 12 * i }],
      timestamp: ts,
    });
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
    timestamp: ts + 0.008,
  });
  await cdp.detach();

  // The finger travelled 96 px.  The JS drag stopped exactly there; a
  // native fling carries the grid well past it.
  await expect.poll(scrollTop, { timeout: 3_000 }).toBeGreaterThan(200);
});
