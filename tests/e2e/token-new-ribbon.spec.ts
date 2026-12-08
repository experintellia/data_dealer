/**
 * Regression: the "New!" ribbon on a data-point tile never cleared.  Nothing
 * fired `popup_token_seen`, so markTokenSeen never ran, and ProfileSet read
 * `tokens_seen` from the load-time `raw_data` snapshot, which the listener
 * never refreshes.  Opening a new tile must mark it seen, and the next
 * popup open must drop its ribbon.
 */
import { expect, test } from '@playwright/test';
import { bootGame, installSettle } from './_helpers';

test('opening a "New!" data point marks it seen and clears its ribbon', async ({ page }) => {
  await installSettle(page);
  await bootGame(page);
  await page.evaluate(async () => {
    const w = window as any;
    const eng = await new Promise<any>((res, rej) => w.require(['LocalEngine'], res, rej));
    await eng.buyPerp('Imperium', 'contact035');
  });
  await page.reload();
  await bootGame(page);

  const openPopup = () =>
    page.evaluate(() => (window as any).__dd._app.game.getById('contact035').trigger('vclick'));
  const closePopup = () =>
    page.evaluate(() =>
      (window as any).__dd._app.game.getById('contact035').renderPopup?.trigger('popup_close')
    );

  await openPopup();
  const newTile = page.locator('.PopupContainer.lockOn .PopupToken:has(.new)').first();
  await expect(newTile).toBeVisible();
  const subpopId = await newTile.getAttribute('data-subpop-id');
  const gestalt = (subpopId ?? '').replace(/^token/, '');
  expect(gestalt).not.toBe('');

  await newTile.click();
  await page.evaluate((g) => (window as any).__ddSettle((s: any) => !!s.tokens_seen?.[g]), gestalt);

  await closePopup();
  await expect(page.locator('.PopupContainer.lockOn')).toHaveCount(0);
  await openPopup();
  const sameTile = page.locator(
    `.PopupContainer.lockOn .PopupToken[data-subpop-id="token${gestalt}"]`
  );
  await expect(sameTile).toBeVisible();
  await expect(sameTile.locator('.new')).toHaveCount(0);
});
