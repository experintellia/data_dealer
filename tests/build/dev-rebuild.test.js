import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
// The dev server builds scripts/esm-bundle.js in memory (vite.config.js
// bundleEsmDev) and rebuilds it when a source changes.  The bundle also
// inlines views/*.html, i18n/*.json and data/*.json, so an edit there must
// trigger a rebuild too; otherwise `pnpm dev` (and the e2e suite run
// against it) keeps serving the old text.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Serve a copy of the sources, so the edits below never touch files that
// other test files read in parallel.
const root = mkdtempSync(join(tmpdir(), 'dev-rebuild-'));
for (const entry of [
  'scripts',
  'views',
  'i18n',
  'data',
  'vendor',
  'types',
  'index.html',
  'package.json',
  'tsconfig.json',
  'vite.config.js',
]) {
  cpSync(join(repo, entry), join(root, entry), { recursive: true });
}
symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'dir');

/** @type {import('vite').ViteDevServer} */
let server;
/** @type {string} */
let baseUrl;

async function fetchBundle() {
  const res = await fetch(`${baseUrl}/scripts/esm-bundle.js`);
  expect(res.status).toBe(200);
  return res.text();
}

// The middleware serves the previous bundle while a rebuild runs, so poll.
async function waitForBundleContaining(marker, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if ((await fetchBundle()).includes(marker)) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Rewrite `rel` (in the copy) with `edit`. */
function editFile(rel, edit) {
  const path = join(root, rel);
  writeFileSync(path, edit(readFileSync(path, 'utf-8')));
}

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: join(root, 'vite.config.js'),
    logLevel: 'silent',
    server: { port: 0, strictPort: false },
  });
  await server.listen();
  const addr = server.httpServer?.address();
  if (!addr || typeof addr === 'string') throw new Error('no dev server address');
  baseUrl = `http://localhost:${addr.port}`;
  await fetchBundle();
}, 120_000);

afterAll(async () => {
  await server?.close();
  rmSync(root, { recursive: true, force: true });
});

describe('dev server rebuilds esm-bundle.js', () => {
  it('after an i18n/*.json edit', async () => {
    const marker = `dev_rebuild_probe_${Date.now()}`;
    editFile('i18n/en_US.json', (src) => src.replace(/^\{/, `{"${marker}": "${marker}",`));
    expect(await waitForBundleContaining(marker, 30_000)).toBe(true);
  }, 60_000);

  it('after a views/*.html edit', async () => {
    const marker = `dev_rebuild_probe_${Date.now()}`;
    editFile('views/loader.html', (src) => `${src}<!-- ${marker} -->\n`);
    expect(await waitForBundleContaining(marker, 30_000)).toBe(true);
  }, 60_000);

  it('after a new views/*.html file appears', async () => {
    const marker = `dev_rebuild_probe_${Date.now()}`;
    writeFileSync(join(root, 'views', 'dev_rebuild_probe.html'), `<p>${marker}</p>\n`);
    expect(await waitForBundleContaining(marker, 30_000)).toBe(true);
  }, 60_000);
});
