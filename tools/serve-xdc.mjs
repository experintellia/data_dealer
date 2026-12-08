// Serve a built .xdc the way a messenger would: unpack the archive and serve
// its files as they are, with the @webxdc/vite-plugins simulator at
// /webxdc.js (vite.config.js mockWebxdc).  The e2e suite runs against this
// when E2E_XDC is set (see playwright.config.ts), so it tests the shipped
// bundle rather than the dev server's in-memory build.
//
// Usage: node tools/serve-xdc.mjs data-dealer-hq.xdc [port]

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { preview } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Unpack a zip archive (stored or deflated entries, as buildXDC writes).
 * Node has no zip reader and the Playwright image has no `unzip`, so read
 * the central directory by hand.
 * @param {Buffer} zip
 * @param {string} outDir
 */
export function unzip(zip, outDir) {
  // End of central directory record: last 22 bytes, unless there is a comment.
  let eocd = zip.length - 22;
  while (eocd >= 0 && zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip archive');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.toString('utf-8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;

    const target = normalize(join(outDir, name));
    if (!target.startsWith(outDir + sep)) throw new Error(`entry escapes the archive: ${name}`);
    if (name.endsWith('/')) {
      mkdirSync(target, { recursive: true });
      continue;
    }
    const dataStart = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(dataStart, dataStart + size);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`unsupported compression method ${method} for ${name}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [xdc, port = '3000'] = process.argv.slice(2);
  if (!xdc) {
    console.error('usage: node tools/serve-xdc.mjs <file.xdc> [port]');
    process.exit(2);
  }
  const outDir = mkdtempSync(join(tmpdir(), 'xdc-'));
  const cleanUp = () => rmSync(outDir, { recursive: true, force: true });
  process.on('exit', cleanUp);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
  unzip(readFileSync(xdc), outDir);
  const server = await preview({
    root,
    configFile: join(root, 'vite.config.js'),
    // 'mpa': a file missing from the .xdc must 404, not fall back to
    // index.html with a 200 as the default 'spa' does.
    appType: 'mpa',
    build: { outDir },
    preview: { port: Number(port), strictPort: true },
  });
  server.printUrls();
}
