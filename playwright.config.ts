import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// On this dev machine Chromium lives at a fixed path; in CI `playwright install`
// puts it wherever Playwright decides.  Only override when the path exists so
// the config works in both environments.
const LOCAL_CHROMIUM = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const chromiumExecutablePath = existsSync(LOCAL_CHROMIUM) ? LOCAL_CHROMIUM : undefined;

// Variant the dev server (and therefore the e2e run) builds against.
// Defaults to 'hq'; CI doesn't set BUILD_VARIANT, so it runs the suite once
// against HQ.  Set BUILD_VARIANT=casual locally to exercise the casual
// variant.  Validate early so a typo fails fast instead of being silently
// treated as 'hq' by vite.config.js.
const BUILD_VARIANT = process.env.BUILD_VARIANT ?? 'hq';
if (BUILD_VARIANT !== 'hq' && BUILD_VARIANT !== 'casual') {
  throw new Error(`BUILD_VARIANT must be 'hq' or 'casual', got '${BUILD_VARIANT}'`);
}

// E2E_XDC=<path to a built .xdc>: run the suite against that bundle, unpacked
// and served by tools/serve-xdc.mjs, instead of the dev server.  CI does this
// with the HQ build, so the tests cover what ships (static-copy targets,
// minified bundle) and not only the dev server's in-memory build.  The
// variant is whatever the .xdc was built as; BUILD_VARIANT is then unused.
const E2E_XDC = process.env.E2E_XDC;
if (E2E_XDC && !existsSync(E2E_XDC)) {
  throw new Error(`E2E_XDC=${E2E_XDC} does not exist; build it first (pnpm build)`);
}

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  retries: 0,
  forbidOnly: !!process.env.CI,
  // CI: `dot` for the log plus an HTML report in playwright-report/, which
  // the workflow uploads on failure.
  reporter: process.env.CI ? [['dot'], ['html', { open: 'never' }]] : 'list',

  // `toHaveScreenshot` defaults to a pixel-perfect match; tiny
  // anti-aliasing differences between local Chromium and CI's
  // (also-Chromium-but-rebuilt-from-source) flag the dialog-screenshot
  // baselines as diffs.  Allow up to 1% of pixels to differ before
  // failing — well below the threshold for an actual visual
  // regression (a missing icon, a moved chip, a clipped header).
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
    },
  },

  use: {
    baseURL: 'http://localhost:3000',
    // Traces and screenshots are captured on failure for CI artifact upload.
    // (`on-first-retry` would never fire: retries is 0.)
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    // Pre-seed the mock webxdc's localStorage with a setLocale:'en' delta so
    // locale_persisted is true from the very first navigation.  Without this,
    // the language chooser appears before render() on every fresh context and
    // tests that wait directly for [data-testid="game-container"] time out.
    storageState: 'tests/e2e/playwright-storage-state.json',
  },

  projects: [
    {
      // webxdc runtimes are Chromium-based — no need to run on other engines.
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          ...(chromiumExecutablePath ? { executablePath: chromiumExecutablePath } : {}),
        },
      },
    },
  ],

  // Start the Vite dev server (or the .xdc server) before the test suite.  In
  // CI the server is started fresh every run; locally an already-running
  // server is reused so we don't pay the cold-start cost on repeated runs.
  webServer: {
    command: E2E_XDC ? `node tools/serve-xdc.mjs ${JSON.stringify(E2E_XDC)} 3000` : 'pnpm dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI && !E2E_XDC,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
    // Propagate the variant so vite picks it up (vite.config.js reads
    // process.env.BUILD_VARIANT at config time).
    env: {
      BUILD_VARIANT,
    },
  },
});
