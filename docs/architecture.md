# Architecture

## Build pipeline

`vite build` rolls every TypeScript module under `scripts/` (entry:
`scripts/esm-entry.ts`) into a single iife at `dist/scripts/esm-bundle.js`.
The legacy AMD layer is gone (#58); strict TS (#147) gives Rollup enough
ESM signal to tree-shake unused exports.

| Concern | Setting (`vite.config.js → build.*`) | Notes |
|---|---|---|
| Bundle shape | `rollupOptions.input = 'scripts/esm-entry.js'`, `output.format = 'iife'`, `output.name = '__DD'` | Single `<script defer>` in `index.html`. iife (not esm) so the .xdc loads without import-map plumbing. |
| Minification | `minify: 'esbuild'` (explicit) | Vite's default; pinned so a future Vite major can't silently flip it off. |
| Tree-shaking | Rollup default for ESM input | Verify after a bundle-affecting change: add an unused export to a small module, build, `unzip -p data-dealer-hq.xdc scripts/esm-bundle.js \| grep` — should be absent. |
| Sourcemaps | `sourcemap: !isRelease` | `BUILD_RELEASE=1` env var (set by CI on tag builds) strips `.map` from the .xdc. Default builds keep them so PR-attached .xdc artifacts are debuggable. |
| Asset inlining | `assetsInlineLimit: 4096` (explicit) | Files under 4 KB inline as base64; larger ones stay as separate dist files. |
| CSS | Loaded via 4 `<link>` tags in `index.html`; per-file minified by esbuild via `vite-plugin-static-copy` `transform` | Files stay separate (cascade order = `<link>` tag order in `index.html`) so neither index.html nor `esm-entry.ts` need rewiring. ~31% smaller per file. Bundling the four into one `style.[hash].css` would save another ~2 kB of file overhead but requires an index.html rewrite — out of scope. |
| Vendor libs | Bundled into `esm-bundle.js` via Rollup `output.banner` (#192) | Banner runs at global scope (before `'use strict'` + IIFE), so `this.createjs = …` and `global.Scroller = …` patterns bind to `window`. Game code reads them via `globalThis.$`, `globalThis.createjs`, etc. Order: jquery → sprintf → easeljs → tweenjs → soundjs → zynga-animate → zynga-scroller. No separate `<script>` tags or `vendor/` directory in the `.xdc`. |
| Static data | `data/`, `i18n/`, `img/`, fonts copied via `vite-plugin-static-copy`; JSON in `data/` and `i18n/` whitespace-stripped at `closeBundle` by the `minify-static-json` plugin | Source files stay pretty-printed for git diffs; the .xdc ships compacted (`JSON.parse` → `JSON.stringify` w/o indent, ~38% smaller raw). On-disk .xdc savings are smaller (zip already compresses whitespace well) but cold-start `JSON.parse` time scales with character count, not compressed bytes. |
| `.xdc` packaging | `@webxdc/vite-plugins` `buildXDC` (last plugin) | Zips `dist/` to `data-dealer-{hq,casual}.xdc`. |

CI (`.github/workflows/test.yml`) prints the post-build `scripts/esm-bundle.js`
byte count on every PR / dispatch run and surfaces it in the sticky
`xdc-artifact` comment alongside the .xdc downloads. Tag builds set
`BUILD_RELEASE=1` so the released .xdc has no sourcemap.

Implemented in #192. Sequenced after #58 (AMD → ESM) and #147 (strict TS)
made real bundling possible; landed before Phase 8 mobile (#80) and the
Preact dialog refactor so both have a clean bundle baseline to measure against.

## Key frontend modules

#### `scripts/app.js`
- Low-level API
- Registers templates and backend calls
- Handles template rendering

#### `scripts/bootstrap.js`
- Asset loading and boot sequence
- Token validation and session init

#### `scripts/Game.js`
- Game controller
- Game logic and workflows
- Tree-like node structure of controller nodes
- Invokes rendering and handles game-side events

#### `scripts/Render.js`
- Hybrid HTML/Canvas render engine
- DOM manipulation via jQuery/VanillaJS
- Transitions and FX with EaselJS/TweenJS
- UI-side event handling, feeding events back to Game

#### `scripts/LocalEngine.js`
- All game handler implementations (buyPerp, chargePerp, collectPerp, buyKarma, etc.)
- Ported from the original Python dd_app backend

#### `scripts/state.js`
- Immutable state model; rebuilt by replaying `webxdc.sendUpdate` history

#### `scripts/materializer.js`
- Idle-progression system: AP regeneration and charge completion as a pure function of (state, now)

#### `scripts/sequencer.ts`
- Orders the player's own updates by `seq` on receive (see "Update ordering")

## Update ordering

Every update carries `seq`, the sending player's own counter (1, 2, 3 …).
The device that sent an update always replays it in send order, so this only
matters for the same player's other device (one chat account on phone and
desktop) and for other players.

- **Own updates** go through `scripts/sequencer.ts` before `applyDelta`. An
  update that arrives early is held until the missing one arrives. Held
  updates are released in `seq` order after 15 s, or at the end of a cold-start
  replay, so a lost update never stalls the game. One that arrives after its
  slot was given up is still applied ("late").
- **Forks**: two different updates with the same `seq` mean the player acted
  on two devices before they synced. Both are applied, and the later
  `game_values` snapshot wins, so progress from one device can be lost. The
  game shows a one-line warning (`bootstrap.ts`); `boot.getSyncReport()` counts
  gaps, late updates and forks.
- **Other players' updates** are not held: the leaderboard keeps each row's
  highest `seq` (`_applyPeerDelta`).
- Updates carry absolute values wherever they can (full `game_values`, token
  shares, node data), so a lost or late update is corrected by the next one
  that touches the same value. What does not heal on another device: a lost
  perp purchase, a lost collect (the perp is collectable again there), a lost
  integration (it can be integrated again there) and a lost save import.

## Trust model

Every chat member runs the same reducers over the same `webxdc.sendUpdate` history. An update's `addr` is a field the sender writes, and webxdc does not sign it. So a member who knows another player's address can send an update as that player (an `importSave`, for example), and every device applies it to that player's state and leaderboard row. The engine only rejects updates that carry no `addr` at all.

This is accepted on purpose. The game runs in a private chat among people who know each other, so a forger can only annoy their friends in that chat: other chats and other players are out of reach. That low impact doesn't justify signed updates or trust-on-first-use. Revisit this if the game is ever played in large or open groups.

## Sprites and game data

Sprite files (`sprite-001.png`, `sprite-002.png`, …) for characters and game elements are in `img/`. Sprite-sheet coordinates are defined in the vendored `dd_rules` data under `data/`.
