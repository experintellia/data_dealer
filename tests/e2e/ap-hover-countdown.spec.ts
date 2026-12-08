/**
 * Regression: hovering the energy (AP) bar starts a once-a-second "More
 * energy in …" countdown.  It wrote to the .StatusRemain element found at
 * hover time, but every status-bar re-render replaces that element, so
 * after the next render the countdown updated a detached node and the
 * visible one stayed empty.
 */
import { expect, test } from '@playwright/test';
import { bootGame } from './_helpers';

test('AP hover countdown keeps updating after the status bar re-renders', async ({ page }) => {
  await bootGame(page);
  await page.evaluate(() => {
    const groot = (window as any).__dd._app.game;
    // Below max, above 0 (at 0 the countdown shows without hover).
    groot.ap_value = 1;
    groot.renderStatusbar.AP_val = 1;
    groot.renderStatusbar.render();
  });
  const apItem = page.locator('.StatusItem.AP').first();
  // Synthetic hover (jQuery's delegated mouseenter listens for mouseover):
  // a real pointer would make Chromium re-fire mouseover on the new element
  // after the re-render, which hides the bug in Chromium but not in every
  // webview.
  await apItem.dispatchEvent('mouseover', { bubbles: true });
  // A status update re-renders the bar while the pointer is still on it.
  await page.evaluate(() => (window as any).__dd._app.game.renderStatusbar.render());
  await page.waitForTimeout(1_200);

  const remain = page.locator('.StatusItem.AP .StatusRemain').first();
  await expect(remain).toBeVisible();
  await expect(remain).not.toHaveText('');
});
