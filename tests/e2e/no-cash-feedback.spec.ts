/**
 * Regression: the "not enough cash" cue landed on a popup that wasn't the
 * one the player clicked in.
 *  - DatabasePerp.BuyCity checked its own renderPopup, which is never set:
 *    city buys are clicked in a CityPerp's popup.
 *  - GameRoot.BuyKarma checked renderPopup only, but the karma-incident
 *    dialog lives in notificationPopup.
 * In both cases the cue fell back to an FX on the board, behind the popup.
 */
import { type Page, expect, test } from '@playwright/test';
import { bootGame } from './_helpers';

async function refuse(page: Page, name: string): Promise<void> {
  await page.evaluate((name) => {
    const remote = (window as any).require('app').getApplication().remote;
    remote[name] = () => ({
      done(cb: (d: unknown) => void) {
        cb({ result: { error: 2 } });
        return this;
      },
      fail() {
        return this;
      },
    });
  }, name);
}

test('BuyCity: no-cash cue goes to the city popup the buy was clicked in', async ({ page }) => {
  await bootGame(page);
  await page.evaluate(async () => {
    const w = window as any;
    const boot = await new Promise<any>((res, rej) => w.require(['boot'], res, rej));
    const st = boot.getState();
    boot.setState({ ...st, game_values: { ...st.game_values, cash_value: 100_000 } });
    const eng = await new Promise<any>((res, rej) => w.require(['LocalEngine'], res, rej));
    const r = await eng.buyPerp('Imperium', 'city002');
    if (r?.result?.error !== undefined) throw new Error(`buyPerp city002: ${r.result.error}`);
  });
  await page.reload();
  await bootGame(page);
  await refuse(page, 'buyPerp');

  const events = await page.evaluate(() => {
    const groot = (window as any).__dd._app.game;
    const city = groot.getById('city002');
    city.openPopup();
    const popup = city.renderPopup;
    if (!popup?.open) throw new Error('city popup did not open');
    const seen: string[] = [];
    const orig = popup.trigger.bind(popup);
    popup.trigger = (ev: string, args?: unknown[]) => {
      seen.push(ev);
      orig(ev, args);
    };
    popup.trigger('button_click.PerpBuyButton', ['city004']);
    return seen;
  });
  expect(events).toContain('no_cash');
});

test('BuyKarma: no-cash cue goes to the karma-incident notification', async ({ page }) => {
  await bootGame(page);
  await refuse(page, 'buyKarma');

  const events = await page.evaluate(() => {
    const groot = (window as any).__dd._app.game;
    const seen: string[] = [];
    delete groot.renderPopup;
    groot.notificationPopup = {
      open: true,
      trigger: (ev: string) => seen.push(ev),
    };
    try {
      groot.BuyKarma('karma001');
    } finally {
      delete groot.notificationPopup;
    }
    return seen;
  });
  expect(events).toEqual(['no_cash']);
});
