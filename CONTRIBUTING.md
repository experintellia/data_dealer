# Contributing to Data Dealer (webxdc port)

## Prerequisites

- [pnpm](https://pnpm.io/) 10
- Node.js 22.12+ or 24+ (required by Vite 8 and vite-plugin-static-copy; CI uses Node 22)

`pnpm install` also installs the [lefthook](https://lefthook.dev/) git hooks:
`biome check` on staged JS/TS/CSS files before each commit, `pnpm typecheck` and
`pnpm test` before each push.

## Scripts

| Command | What it does |
|---|---|
| `pnpm dev` | Vite dev server on http://localhost:3000 with a mock `webxdc.js` (`pnpm dev:debug` also loads `preact/debug`) |
| `pnpm build:all` | Both bundles: `data-dealer-hq.xdc` and `data-dealer-casual.xdc` (`build:hq` / `build:casual` build one) |
| `pnpm build:pages` | Standalone browser build in `dist-pages/` (what GitHub Pages serves) |
| `pnpm quantize-assets` | Regenerate `img-casual/` and `icon-casual.png` from `img/` and `icon.png` (needs `pngquant` and `oxipng`) |
| `pnpm test` / `pnpm test:coverage` | Unit tests (vitest), optionally with coverage in `coverage/` |
| `pnpm test:e2e` | Playwright end-to-end tests (Chromium) against the dev server, or against a built `.xdc` with `E2E_XDC=data-dealer-hq.xdc` |
| `pnpm typecheck` | `tsc --noEmit` for `scripts/`, `tests/` and `types/`, then for the config files and `tools/` |
| `pnpm lint` / `pnpm lint:fix` | Biome lint + format check / auto-fix |

See the README for what the two bundle variants are.

## Tests

Unit tests are the `*.test.*` / `*.spec.*` files under `tests/` (outside
`tests/e2e/`) and run in plain Node.
`tests/build/build.test.js` runs `pnpm build:all` before checking both
`.xdc` files (delete stale `data-dealer-*.xdc` at the repo root if in doubt).

Playwright specs live in `tests/e2e/`; `pnpm test:e2e` starts `pnpm dev` itself
(reusing a server already on port 3000 outside CI). Install the browser once with
`pnpm exec playwright install chromium`. Set `BUILD_VARIANT=casual` to run
them against the casual assets. With `E2E_XDC=<file.xdc>` the suite runs
against that bundle instead: `tools/serve-xdc.mjs` unpacks it and serves it
with the mock `webxdc.js` (`pnpm build && E2E_XDC=data-dealer-hq.xdc pnpm test:e2e`).

### Screenshot baselines

`tests/e2e/dialog-screenshots.spec.ts` compares dialogs against PNGs rendered
in the `mcr.microsoft.com/playwright` image that CI's e2e job runs in. On
another machine they can differ by anti-aliasing, so a local failure of that
spec alone is not conclusive. After a deliberate visual change, run
**Actions → Update screenshot baselines → Run workflow** on your branch: it
re-renders them in that image and commits the changed files. With Docker you
can do the same locally on Linux:

```sh
pnpm build
docker run --rm --ipc=host -v "$PWD":"$PWD" -w "$PWD" -e E2E_XDC=data-dealer-hq.xdc \
  mcr.microsoft.com/playwright:v1.56.1-noble \
  npx playwright test tests/e2e/dialog-screenshots.spec.ts --update-snapshots
```

When upgrading `@playwright/test`, change the image tag in both workflows to
match (`tests/toolchain.test.js` checks this) and re-render the baselines.

## CI

`.github/workflows/test.yml` runs on pull requests and on pushes to `master`:
Biome, typecheck and unit tests with coverage in one job; both `.xdc` builds
plus `tests/build/build.test.js` against them (with a 1.9 MB ceiling on
`scripts/esm-bundle.js` and a PR comment linking the artifacts); and the
Playwright suite against the HQ `.xdc`, in the Playwright image. Pushing a `v*` tag also attaches both
`.xdc` files to a GitHub Release (see `docs/releasing.md`).
`.github/workflows/pages.yml` deploys `pnpm build:pages` to GitHub Pages on
every push to `master`.
