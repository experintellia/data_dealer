/**
 * Regression: every popup open built new ProfileSet GameNodes and dropped
 * the old ones without `.remove()`, so they stayed in the GameNode registry
 * (and in memory) for the rest of the session.  Reopening a popup must
 * unregister the ProfileSets it replaces.
 */
import { type Page, expect, test } from '@playwright/test';
import { bootGame } from './_helpers';

async function buy(page: Page, gestalt: string): Promise<void> {
  await page.evaluate(async (g) => {
    const w = window as any;
    const boot = await new Promise<any>((res, rej) => w.require(['boot'], res, rej));
    const st = boot.getState();
    boot.setState({
      ...st,
      game_values: { ...st.game_values, cash_value: 100_000, xp_level: 10, xp_value: 2000 },
    });
    const eng = await new Promise<any>((res, rej) => w.require(['LocalEngine'], res, rej));
    const r = await eng.buyPerp('Imperium', g);
    if (r?.result?.error !== undefined) throw new Error(`buyPerp ${g}: ${r.result.error}`);
  }, gestalt);
}

for (const { gestalt, keys, build } of [
  { gestalt: 'contact035', keys: ['ProfileSet'] },
  { gestalt: 'client016', keys: ['ProfileSet', 'ConsumedProfileSet'] },
  // ProjectPerp builds its ProfileSet after an async powerup fetch; call the
  // builder directly.
  { gestalt: 'project001', keys: ['ProfileSet'], build: 'compileProfileSet' },
] as Array<{ gestalt: string; keys: string[]; build?: string }>) {
  test(`${gestalt}: reopening the popup unregisters the old ProfileSet nodes`, async ({ page }) => {
    await bootGame(page);
    await buy(page, gestalt);
    await page.reload();
    await bootGame(page);

    const leaked = await page.evaluate(
      ({ g, keys, build }) => {
        const groot = (window as any).__dd._app.game;
        const gnode = groot.getById(g);
        if (!gnode) throw new Error(`${g} not in the tree`);
        const open = () => {
          if (build) gnode[build]();
          else gnode.trigger('vclick');
          groot.renderPopup?.trigger('popup_close');
          gnode.renderPopup?.trigger('popup_close');
        };
        open();
        const first = keys.map((k: string) => gnode.data[k]);
        if (first.some((ps: any) => !ps?.id)) throw new Error('no ProfileSet built');
        open();
        return first.filter((ps: any) => groot.getById(ps.id) === ps).map((ps: any) => ps.id);
      },
      { g: gestalt, keys, build }
    );
    expect(leaked).toEqual([]);
  });
}
