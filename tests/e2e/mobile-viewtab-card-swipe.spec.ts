/**
 * Touch swipes that start on a Missions / Leaderboard card.
 *
 * The cards are clickable RenderNodes, and `setClickable` called
 * `preventDefault()` on every `touchstart`.  A cancelled touchstart
 * blocks native scrolling, so on a phone a swipe on a card only
 * highlighted it; the ViewTab scrolled only from the thin strip beside
 * the cards.  A swipe that starts on a card must scroll the tab and must
 * not open the card; a tap must still open it.
 *
 * Real touch input goes through CDP `Input.dispatchTouchEvent` so the
 * browser's own scroll handling runs.
 */

import { type Page, expect, test } from '@playwright/test';
import { bootGame } from './_helpers';

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

async function touchDrag(page: Page, x: number, y: number, dx: number, dy: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10 }],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** Open a ViewTab and pad it so it overflows a phone screen. */
async function openPaddedTab(page: Page, button: string, tab: string): Promise<void> {
  await page.locator(`.mm-tab[data-button-id="${button}"]`).dispatchEvent('click');
  await expect(page.locator(`#${tab}.ViewTab.active`)).toBeVisible();
  await page.evaluate((id) => {
    const pad = document.createElement('div');
    pad.style.height = '3000px';
    document.querySelector(`#${id} .ViewTabContainer`)?.appendChild(pad);
  }, tab);
}

const tabScrollTop = (page: Page, tab: string) =>
  page.evaluate((id) => document.querySelector(`#${id}`)?.scrollTop ?? 0, tab);

test('a swipe that starts on a mission card scrolls the Missions tab without opening it', async ({
  page,
}) => {
  await bootGame(page);
  await openPaddedTab(page, 'Missions', 'Missions');
  const card = page.locator('#Missions .MissionPerp:visible').first();
  const box = await card.boundingBox();
  if (!box) throw new Error('mission card has no box');
  expect(await tabScrollTop(page, 'Missions')).toBe(0);

  await touchDrag(page, box.x + box.width / 2, box.y + box.height / 2, 0, -300);

  await expect.poll(() => tabScrollTop(page, 'Missions')).toBeGreaterThan(100);
  await page.waitForTimeout(300);
  await expect(page.locator('.PopupBody.MissionBody')).toHaveCount(0);
});

test('a tap on a mission card still opens the mission', async ({ page }) => {
  await bootGame(page);
  await page.locator('.mm-tab[data-button-id="Missions"]').dispatchEvent('click');
  const card = page.locator('#Missions .MissionPerp:visible').first();
  await expect(card).toBeVisible();
  await card.tap();
  await expect(page.locator('.PopupBody.MissionBody')).toBeVisible({ timeout: 5_000 });
});

test('a swipe that starts on a leaderboard row scrolls the Leaderboard tab', async ({ page }) => {
  await bootGame(page);
  const btn = page
    .locator('.mm-tab')
    .filter({ hasText: /Leaderboard/ })
    .first();
  const id = await btn.getAttribute('data-button-id');
  const tab = await page.evaluate(
    (b) => document.querySelector('.ViewTab .TopscorePerp')?.closest('.ViewTab')?.id ?? b,
    id
  );
  await openPaddedTab(page, id ?? '', tab ?? '');
  const row = page.locator(`#${tab} .TopscorePerp`).first();
  await expect(row).toBeVisible({ timeout: 10_000 });
  const box = await row.boundingBox();
  if (!box) throw new Error('leaderboard row has no box');

  await touchDrag(page, box.x + box.width / 2, box.y + Math.min(box.height / 2, 40), 0, -300);

  await expect.poll(() => tabScrollTop(page, tab ?? '')).toBeGreaterThan(100);
});

// A still hold past the 1 s tap window is not a tap.  The card leaves its
// touchstart uncancelled, so the touchend must still cancel the browser's
// compatibility mouse events, or they would open the card after all.
test('a long press on a mission card does not open the mission', async ({ page }) => {
  await bootGame(page);
  await page.locator('.mm-tab[data-button-id="Missions"]').dispatchEvent('click');
  const card = page.locator('#Missions .MissionPerp:visible').first();
  await expect(card).toBeVisible();
  const box = await card.boundingBox();
  if (!box) throw new Error('mission card has no box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(1_200);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();

  await page.waitForTimeout(500);
  await expect(page.locator('.PopupBody.MissionBody')).toHaveCount(0);
});
