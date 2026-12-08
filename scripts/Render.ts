// Render — the runtime publisher that stitches together every
// extracted Render* class / helper module under a single
// `getRender()` accessor.  This file is the residue of what used
// to be a ~5,300-LOC `@ts-nocheck` IIFE; the issue #147 wave
// extracted every class into its own typed module under
// `scripts/render/`, leaving only:
//
//   - vendor-globals binding (jQuery `$`, underscore `_`,
//     `Scroller`, `core`, CreateJS `Tween` / `Ticker` / `Ease`),
//   - one-time seam wirings for the modules that legitimately
//     can't pull these vendor globals on their own
//     (`applyRenderNodeFX`),
//   - the `registerTemplateHelpers({ RenderAmount, RenderSprite })`
//     hook into scripts/dd-helpers.ts (the legacy `_.mixin` that
//     used to attach these two template helpers onto vendor
//     underscore — no longer loaded),
//   - the publisher object that re-exports the Render* classes the
//     game layer uses under their legacy unprefixed names (`Perp` /
//     `ViewMap` / etc.).

import { registerTemplateHelpers } from './dd-helpers.js';
import {
  RenderDecoratorAmount,
  RenderDecoratorGear,
  RenderDecoratorLabel,
  RenderDecoratorNew,
  RenderDecoratorReady,
  RenderDecoratorTimer,
} from './render/RenderDecorators.js';
import type { RenderNode } from './render/RenderNode.js';
import { applyRenderNodeFX } from './render/RenderNodeFX.js';
import { RenderPerp } from './render/RenderPerp.js';
import {
  RenderDBQueue,
  RenderMissionPerp,
  RenderStatusbar,
  RenderTopscorePerp,
  renderAmountHtml,
} from './render/RenderTopLevelUI.js';
import { RenderMainMenu, RenderStage, RenderViewMap, RenderViewTab } from './render/RenderViews.js';
import { tickerSetFPS, tickerSetUseRAF } from './render/renderCreatejsTicker.js';
import { getNodeById } from './render/renderRegistry.js';
import { renderSpriteHtml } from './render/renderSpriteHelper.js';

// ── CreateJS vendor surface ────────────────────────────────────────────────
//
// Read off `globalThis.createjs` at factory-call time (TweenJS runs
// in the esm-bundle.js vendor banner, ahead of the IIFE game code).
// Typed locally since there's no `@types/createjs`.
// The CreateJS Ticker singleton + its legacy listener-array shim
// live in `./render/renderCreatejsTicker.js` — Render.ts only needs
// `Tween` / `Ease` for the FX seam now.

interface CreateJSGlobal {
  Ticker: unknown;
  Tween: unknown;
  Ease: unknown;
}

// ── publisher API surface ──────────────────────────────────────────────────
//
// Only the entries the game layer reads.  External consumers
// (game/*.ts) cast through their own structural surfaces since the
// wide class types here would couple their type graphs to ours.
// Perp, MissionPerp, TopscorePerp, ViewTab, ViewMap and Stage are
// looked up by name from GameNode.renderType (GameNode.render), so
// grep for the quoted name before dropping one.

export interface RenderApi {
  getById(id: string): RenderNode | undefined;
  Perp: typeof RenderPerp;
  DecoratorReady: typeof RenderDecoratorReady;
  DecoratorAmount: typeof RenderDecoratorAmount;
  DecoratorLabel: typeof RenderDecoratorLabel;
  DecoratorTimer: typeof RenderDecoratorTimer;
  DecoratorGear: typeof RenderDecoratorGear;
  DecoratorNew: typeof RenderDecoratorNew;
  MissionPerp: typeof RenderMissionPerp;
  TopscorePerp: typeof RenderTopscorePerp;
  ViewTab: typeof RenderViewTab;
  ViewMap: typeof RenderViewMap;
  MainMenu: typeof RenderMainMenu;
  Stage: typeof RenderStage;
  Statusbar: typeof RenderStatusbar;
  DBQueue: typeof RenderDBQueue;
}

// ── factory + singleton wrapper ────────────────────────────────────────────

function Render(): RenderApi {
  const cj = (globalThis as { createjs?: CreateJSGlobal }).createjs;
  if (!cj) {
    throw new Error('Render(): globalThis.createjs not loaded.');
  }
  const Tween = cj.Tween;
  const Ease = cj.Ease;

  // First call into renderCreatejsTicker installs the legacy
  // listener-array shim onto the CreateJS Ticker singleton, so
  // RenderNodeFX's `Ticker.addListener` calls find a function.
  tickerSetFPS(60);
  tickerSetUseRAF(true);

  // ── seam wirings ─────────────────────────────────────────────────────────
  //
  // RenderNodeFX needs Tween / Ease handed in since it can't read off
  // the createjs global at module load (createjs script tag may not
  // have parsed yet).  Ticker access lives in renderCreatejsTicker
  // and resolves the singleton lazily on first use.
  applyRenderNodeFX({
    Tween: Tween as Parameters<typeof applyRenderNodeFX>[0]['Tween'],
    Ease: Ease as Parameters<typeof applyRenderNodeFX>[0]['Ease'],
  });

  // ── template-helper registration ─────────────────────────────────────────

  registerTemplateHelpers({
    RenderAmount: renderAmountHtml,
    RenderSprite: renderSpriteHtml,
  });

  // ── publisher ────────────────────────────────────────────────────────────

  return {
    getById: getNodeById,
    Perp: RenderPerp,
    DecoratorReady: RenderDecoratorReady,
    DecoratorAmount: RenderDecoratorAmount,
    DecoratorLabel: RenderDecoratorLabel,
    DecoratorTimer: RenderDecoratorTimer,
    DecoratorGear: RenderDecoratorGear,
    DecoratorNew: RenderDecoratorNew,
    MissionPerp: RenderMissionPerp,
    TopscorePerp: RenderTopscorePerp,
    ViewTab: RenderViewTab,
    ViewMap: RenderViewMap,
    MainMenu: RenderMainMenu,
    Stage: RenderStage,
    Statusbar: RenderStatusbar,
    DBQueue: RenderDBQueue,
  };
}

let _render: RenderApi | undefined;

export function getRender(): RenderApi {
  if (!_render) {
    _render = Render();
  }
  return _render;
}

export default { getRender };
