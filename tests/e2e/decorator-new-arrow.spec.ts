/**
 * Regression: the "New Items!" decorator (DecoratorNew with arrow: true)
 * appended its arrow once, in onAddInit.  RenderText re-measures a label
 * that was added while hidden (e.g. on an inactive view) by calling
 * updateText() again, which rewrites the element's HTML and wiped the arrow.
 */
import { expect, test } from '@playwright/test';
import { bootGame } from './_helpers';

test('"New Items!" keeps its arrow when the label is re-measured', async ({ page }) => {
  await bootGame(page);
  await page.evaluate(async () => {
    const w = window as any;
    const eng = await new Promise<any>((res, rej) => w.require(['LocalEngine'], res, rej));
    await eng.buyPerp('Imperium', 'contact035');
  });
  await page.reload();
  await bootGame(page);

  const arrows = await page.evaluate(() => {
    const perp = (window as any).__dd._app.game.getById('contact035');
    perp.markNewItems();
    const deco = perp.renderNode.DecoratorNew;
    if (!deco) throw new Error('no DecoratorNew');
    const count = () => deco.domelem.querySelectorAll('.DecoratorNewArrow').length;
    const before = count();
    deco.updateText(); // what the hidden-insert re-measure does
    deco.updateText();
    return { before, after: count() };
  });
  expect(arrows).toEqual({ before: 1, after: 1 });
});
