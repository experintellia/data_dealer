import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Smoke test: verifies the toolchain itself is wired up correctly.
// Real unit tests for state.js / materializer.js land in #45 / #10 / #11.
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('vendor files', () => {
  // The libs index.html `<script>`-loads, in dependency order.
  const required = [
    'jquery.js',
    'tweenjs.js',
    'sprintf.js',
    'zynga-animate.js',
    'zynga-scroller.js',
  ];
  for (const f of required) {
    it(`vendor/${f} exists`, () => {
      expect(existsSync(join(root, 'vendor', f))).toBe(true);
    });
  }
});

describe('esm entry', () => {
  it('imports cleanly', async () => {
    // The module performs side-effect imports (boot, devtools, bootstrap)
    // — in Node those imports run but the bootstrap UI hooks fail silently
    // (no DOM, no window.jQuery).  We only assert the import itself does
    // not throw at module-load time, which catches syntax errors and
    // unresolved import paths.
    await expect(import('../scripts/esm-entry.js')).resolves.toBeDefined();
  });
});

// vitest's `include` glob must keep picking up .ts test files. Read the
// config source directly so a regression that drops .ts from the glob
// surfaces as a loud failure rather than a silently-skipped test file.
describe('vitest TypeScript test discovery', () => {
  it('vitest.config.js include glob covers .ts/.tsx/.mts', () => {
    const cfgSrc = readFileSync(join(root, 'vitest.config.js'), 'utf8');
    const includeMatch = cfgSrc.match(/include\s*:\s*\[([^\]]+)\]/);
    expect(includeMatch, 'vitest.config.js must declare an include array').not.toBeNull();
    const includeBody = includeMatch[1];
    expect(includeBody).toMatch(/\bts\b/);
    expect(includeBody).toMatch(/\btsx\b/);
    expect(includeBody).toMatch(/\bmts\b/);
  });
});

// The e2e job and the baseline-update workflow run in the official Playwright
// image, which carries one Chromium build.  If its tag drifts from the
// installed @playwright/test, Playwright looks for a browser the image does
// not have, and baselines rendered by one image are compared in another.
describe('Playwright image matches @playwright/test', () => {
  const lock = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8');
  const locked = lock.match(/'@playwright\/test':\n\s+specifier: .+\n\s+version: (\S+)/)?.[1];
  for (const wf of ['test.yml', 'update-screenshots.yml']) {
    it(`.github/workflows/${wf}`, () => {
      expect(locked, 'pnpm-lock.yaml must pin @playwright/test').toBeTruthy();
      const src = readFileSync(join(root, '.github', 'workflows', wf), 'utf8');
      const tags = [...src.matchAll(/mcr\.microsoft\.com\/playwright:v([\d.]+)-/g)].map(
        (m) => m[1]
      );
      expect(tags.length).toBeGreaterThan(0);
      for (const tag of tags) expect(tag).toBe(locked);
    });
  }
});
