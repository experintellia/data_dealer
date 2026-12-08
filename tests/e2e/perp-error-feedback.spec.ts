/**
 * Regressions in how perps react to engine errors:
 *  - ClientPerp.collect showed the generic error FX for engine error 4
 *    ("no AP"), where every other perp shows the no-AP FX.
 *  - TokenPerp.Charge and TokenPerp.collect error branches skipped
 *    groot.reconcileAP, so the energy bar kept showing AP the engine had
 *    already refused to spend.
 * The engine replies are stubbed on app.remote so each branch is hit
 * directly.
 */
import { type Page, expect, test } from '@playwright/test';
import { bootGame, installSettle } from './_helpers';

/** Replace one app.remote call with a canned jQuery-Deferred-like reply. */
async function stubRemote(page: Page, name: string, reply: unknown): Promise<void> {
  await page.evaluate(
    ({ name, reply }) => {
      const remote = (window as any).require('app').getApplication().remote;
      remote[name] = () => ({
        done(cb: (d: unknown) => void) {
          cb(reply);
          return this;
        },
        fail() {
          return this;
        },
      });
    },
    { name, reply }
  );
}

test('ClientPerp: collect refused for no AP (error 4) shows the no-AP FX', async ({ page }) => {
  await bootGame(page);
  await page.evaluate(async () => {
    const w = window as any;
    const eng = await new Promise<any>((res, rej) => w.require(['LocalEngine'], res, rej));
    await eng.buyPerp('Imperium', 'client016');
  });
  await page.reload();
  await bootGame(page);
  await stubRemote(page, 'collectPerp', { result: { error: 4, ap_snapshot: 0 } });

  const out = await page.evaluate(() => {
    const groot = (window as any).__dd._app.game;
    const client = groot.getById('client016');
    client.markReady();
    const deco = client.renderReady;
    const fx: string[] = [];
    deco.FXNoAP = () => fx.push('noAP');
    deco.FXError = () => fx.push('error');
    groot.ap_value = 3; // the UI thinks there is AP; the engine says no
    client.collect();
    return { fx, ap: groot.ap_value };
  });
  expect(out.fx).toEqual(['noAP']);
  expect(out.ap).toBe(0);
});

test('TokenPerp: refused charge and collect resync the AP bar', async ({ page }) => {
  await installSettle(page);
  await bootGame(page);
  // Seed one Database token through a crafted queue entry + integrate.
  await page.evaluate(async () => {
    const w = window as any;
    const boot = await new Promise<any>((res, rej) => w.require(['boot'], res, rej));
    const eng = await new Promise<any>((res, rej) => w.require(['LocalEngine'], res, rej));
    const st = boot.getState();
    boot.setState({
      ...st,
      game_values: { ...st.game_values, ap_snapshot: 10 },
      db_queue: [
        {
          origin: 'Imperium.test.contactA',
          collect_id: 'cq_err_fx',
          profile_set: { profiles_value: 200, tokens_map: { token008: { amount: 100 } } },
        },
      ],
      integrated_ids: {},
    });
    await eng.integrateCollected('cq_err_fx');
    await w.__ddSettle((s: any) => !!s.integrated_ids?.cq_err_fx);
  });
  await page.reload();
  await bootGame(page);

  const tokenId = await page.evaluate(async () => {
    const w = window as any;
    const boot = await new Promise<any>((res, rej) => w.require(['boot'], res, rej));
    const n = boot.getState().nodes.find((x: any) => x.gestalt === 'token008');
    return n?.game_id as string;
  });
  expect(tokenId).toBeTruthy();

  await stubRemote(page, 'chargePerp', { result: { error: 1, ap_snapshot: 0 } });
  const afterCharge = await page.evaluate((id) => {
    const groot = (window as any).__dd._app.game;
    const token = groot.getById(id);
    token.setState('idle', true);
    token.setState('chargeRunning', false);
    token.setState('zeroresult', false);
    groot.ap_value = 3;
    token.Charge();
    return groot.ap_value;
  }, tokenId);
  expect(afterCharge).toBe(0);

  await stubRemote(page, 'collectPerp', { result: { error: 4, ap_snapshot: 0 } });
  const afterCollect = await page.evaluate((id) => {
    const groot = (window as any).__dd._app.game;
    const token = groot.getById(id);
    token.markReady();
    groot.ap_value = 3;
    token.collect();
    return groot.ap_value;
  }, tokenId);
  expect(afterCollect).toBe(0);
});
