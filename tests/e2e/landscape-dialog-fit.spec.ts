/**
 * Dialogs on a phone held sideways.
 *
 * A current phone in landscape is wider than the 768 px phone breakpoint but
 * only 360–430 px tall (iPhone 13: 844 × 390, Pro Max: 932 × 430).  The
 * desktop dialog layout is ~560–600 px tall, so without the phone fit rules
 * the dialog runs off the top and bottom of the screen: the close X sits
 * above the viewport and the action button below it.
 *
 * Each test opens one dialog and asserts that the controls needed to use and
 * to leave it are inside the viewport and not covered.  The last test pins
 * the desktop layout so the short-viewport rules can't leak into it.
 */

import { type Page, expect, test } from '@playwright/test';
import { bootGame } from './_helpers';

const LANDSCAPE_PHONES = [
  { name: 'iPhone 13 landscape', width: 844, height: 390 },
  { name: 'iPhone Pro Max landscape', width: 932, height: 430 },
  // Common Android size; also close to what is left of an iPhone screen
  // once the chat app's title bar is taken off.
  { name: 'Android landscape', width: 800, height: 360 },
];
const DESKTOP = { width: 1280, height: 800 };

/** Buy the free starter contact and open its popup (header + token grid +
 *  cash / button / timer row — the tallest perp popup shape). */
async function openContactPopup(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const eng = await new Promise<any>((res, rej) =>
      (window as any).require(['LocalEngine'], res, rej)
    );
    const r = await eng.buyPerp('Imperium', 'contact035');
    if (r?.result?.error !== undefined) throw new Error(`buyPerp failed: ${JSON.stringify(r)}`);
  });
  await page.reload();
  await bootGame(page);
  await page.evaluate(() => {
    const groot = (window as any).__dd._app.game;
    const gnode = groot.getById('contact035');
    // Give the popup its token grid (as a map tap would after the engine's
    // provided-data lookup), so a token tile can be opened.
    const tokens = (gnode.data.tokens ?? []).map((t: { gestalt?: string }) => ({
      ...t,
      data: t.gestalt ? groot.getTypeData(t.gestalt) : undefined,
    }));
    gnode.data.ProfileSet = { tokens_set: tokens };
    gnode.openPopup();
  });
  await expect(page.locator('[data-testid="dd-charge-button"]').first()).toBeVisible({
    timeout: 5_000,
  });
  // Open-scale animation + flex reflow.
  await page.waitForTimeout(400);
}

async function openMissionBriefing(page: Page, gestalt: string): Promise<void> {
  await page.evaluate((g) => {
    const groot = (window as any).__dd._app.game;
    if (groot.raw_data?.mission_briefings_seen) delete groot.raw_data.mission_briefings_seen[g];
    groot.makeNotifications({ mission_active: g });
  }, gestalt);
  await expect(page.locator('.PopupBody.MissionBody').first()).toBeVisible({ timeout: 8_000 });
  await page.waitForTimeout(400);
}

/** The "New contact!" card shown when a level-up unlocks something.  Same
 *  forcing as dialog-lifecycle.spec.ts: lift the level gate and make the
 *  always-present database the unlocked perp's parent. */
async function openNewItemsNotification(page: Page): Promise<void> {
  await page.evaluate(() => {
    const groot = (window as any).__dd._app.game;
    groot.notification_level = 0;
    groot.xp_level = Object.assign({}, groot.xp_level || {}, { number: 99 });
    const realGetParentTypes = groot.getParentTypes?.bind(groot);
    groot.getParentTypes = (_g: string) => [
      { gestalt: 'database001', type_data: { title: 'Database' } },
    ];
    try {
      groot.makeNotifications({ perps: ['contact035'] });
    } finally {
      if (realGetParentTypes) groot.getParentTypes = realGetParentTypes;
    }
  });
  await expect(page.locator('.PopupContainer.lockOn.NewItems')).toBeVisible({ timeout: 5_000 });
  await page.waitForTimeout(400);
}

/** True when the element's box is inside the viewport and a tap on its
 *  centre would land on it (not on something covering it). */
async function reachable(page: Page, selector: string): Promise<{ ok: boolean; why: string }> {
  return page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) return { ok: false, why: `${sel}: not in the DOM` };
    const r = el.getBoundingClientRect();
    const box = `[${[r.left, r.top, r.right, r.bottom].map(Math.round).join(', ')}] in ${innerWidth}×${innerHeight}`;
    if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) {
      return { ok: false, why: `${sel}: outside the viewport ${box}` };
    }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !(hit === el || el.contains(hit))) {
      return { ok: false, why: `${sel}: covered by ${hit?.className ?? 'nothing'} ${box}` };
    }
    return { ok: true, why: box };
  }, selector);
}

for (const vp of LANDSCAPE_PHONES) {
  test.describe(`${vp.name} (${vp.width}×${vp.height})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true });

    test('contact popup: close X, title and action button are on screen', async ({ page }) => {
      await bootGame(page);
      await openContactPopup(page);
      for (const sel of [
        '.PopupContainer.lockOn .PopupClose',
        '.PopupContainer.lockOn .PopupTitle',
        '.PopupContainer.lockOn [data-testid="dd-charge-button"]',
      ]) {
        const r = await reachable(page, sel);
        expect(r.ok, r.why).toBe(true);
      }
    });

    test('token detail opens as its own dialog and fits the screen', async ({ page }) => {
      await bootGame(page);
      await openContactPopup(page);
      await page.locator('.PopupContainer.lockOn .PopupToken').first().tap();
      // Phone behaviour: the detail card is a second dialog on top of the
      // popup.  (The desktop one opens inline over the token grid, which on
      // a 390 px tall screen is only a strip.)
      await expect(page.locator('.PopupContainer.lockOn')).toHaveCount(2, { timeout: 5_000 });
      await page.waitForTimeout(400);
      await page.evaluate(() => {
        const all = document.querySelectorAll('.PopupContainer.lockOn');
        all[all.length - 1]?.setAttribute('data-test-top-dialog', '1');
      });
      for (const sel of [
        '[data-test-top-dialog] .PopupClose',
        '[data-test-top-dialog] .PopupTitle',
        '[data-test-top-dialog] .PopupButtons .Button',
      ]) {
        const r = await reachable(page, sel);
        expect(r.ok, r.why).toBe(true);
      }
    });

    test('mission briefing: close X and OK button are on screen, banner not cut off', async ({
      page,
    }) => {
      await bootGame(page);
      await openMissionBriefing(page, 'mission006');
      for (const sel of [
        '.PopupContainer.lockOn .PopupClose',
        '.PopupContainer.lockOn .PopupButtons .Button',
      ]) {
        const r = await reachable(page, sel);
        expect(r.ok, r.why).toBe(true);
      }
      const bannerTop = await page.evaluate(
        () =>
          document
            .querySelector('.PopupContainer.lockOn .MissionDecorator')
            ?.getBoundingClientRect().top ?? null
      );
      expect(bannerTop, '"New mission!" banner top edge').not.toBeNull();
      expect(bannerTop as number).toBeGreaterThanOrEqual(0);
    });

    test('"new item" card: close X and OK button are on screen, banner not cut off', async ({
      page,
    }) => {
      await bootGame(page);
      await openNewItemsNotification(page);
      for (const sel of [
        '.PopupContainer.lockOn .PopupClose',
        '.PopupContainer.lockOn .NotificationButtons .Button',
      ]) {
        const r = await reachable(page, sel);
        expect(r.ok, r.why).toBe(true);
      }
      const m = await page.evaluate(() => {
        const c = document.querySelector('.PopupContainer.lockOn') as HTMLElement;
        const title = c.querySelector('.NotificationTitle') as HTMLElement;
        const body = c.querySelector('.NotificationBody') as HTMLElement;
        const ok = c.querySelector('.NotificationButtons .Button') as HTMLElement;
        return {
          titleTop: title.getBoundingClientRect().top,
          bodyBottom: body.getBoundingClientRect().bottom,
          okBottom: ok.getBoundingClientRect().bottom,
        };
      });
      expect(m.titleTop, 'banner top edge').toBeGreaterThanOrEqual(0);
      // The OK button sits inside the white card, not hanging out below it.
      expect(m.okBottom).toBeLessThanOrEqual(m.bodyBottom + 1);
    });
  });
}

test.describe('desktop is unchanged', () => {
  test.use({ viewport: DESKTOP });

  test('contact popup keeps the desktop layout (600 px box, 180 px logo, centred)', async ({
    page,
  }) => {
    await bootGame(page);
    await openContactPopup(page);
    const m = await page.evaluate(() => {
      const c = document.querySelector('.PopupContainer.lockOn') as HTMLElement;
      const body = c.querySelector('.PopupBody') as HTMLElement;
      const logo = c.querySelector('.PopupLogo') as HTMLElement;
      const b = body.getBoundingClientRect();
      return {
        bodyWidth: Math.round(b.width),
        logo: `${logo.offsetWidth}×${logo.offsetHeight}`,
        logoPosition: getComputedStyle(logo).position,
        centreOffset: Math.round((b.top + b.bottom) / 2 - innerHeight / 2),
      };
    });
    expect(m.bodyWidth).toBe(600);
    expect(m.logo).toBe('180×180');
    expect(m.logoPosition).toBe('absolute');
    // Vertically centred (phones dock the dialog to the bottom edge instead).
    expect(Math.abs(m.centreOffset)).toBeLessThanOrEqual(40);
  });
});
