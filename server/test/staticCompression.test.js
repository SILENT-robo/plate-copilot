import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { compressDistDir, isCompressibleFile } from '../../scripts/compressDist.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import {
  getCacheControlForPath,
  getMimeType,
  parseAcceptEncoding,
  resolveSafeStaticPath,
} from '../src/staticAssets.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const SENTINEL_SECRET = 'TOP_SECRET_SENTINEL_DO_NOT_SERVE_12345';

async function startRawServer(t, appOptions = {}) {
  const app = createApp(appOptions);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const addr = server.address();
  return { host: '127.0.0.1', port: addr.port };
}

function rawHttpRequest({ host, port, method = 'GET', path: reqPath, headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host,
        port,
        method,
        path: reqPath,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function createSampleDist(t) {
  const parentDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plate-copilot-static-'));
  t.after(() => fs.rm(parentDir, { recursive: true, force: true }));

  const distDir = path.join(parentDir, 'dist');
  await fs.mkdir(path.join(distDir, 'assets'), { recursive: true });
  await fs.mkdir(path.join(distDir, 'tray'), { recursive: true });

  // Secret sentinel strictly outside distDir
  await fs.writeFile(path.join(parentDir, 'secret.txt'), SENTINEL_SECRET, 'utf8');

  const files = {
    'index.html': `<!doctype html><html><head><title>Plate Copilot</title></head><body>${'Plate Copilot shell '.repeat(40)}</body></html>`,
    'boot.js': `window.__pcMounted = false; ${'/* boot */ '.repeat(30)}`,
    'icon.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${'<circle cx="5" cy="5" r="4"/>'.repeat(20)}</svg>`,
    'manifest.webmanifest': JSON.stringify({
      name: 'Plate Copilot',
      short_name: 'Plate Copilot',
      display: 'standalone',
      description: 'Indian hostel mess meal planning and logging '.repeat(5),
    }),
    'assets/index-Ab12Cd34.js': `export const hello = ${JSON.stringify('hello world '.repeat(80))};`,
    'assets/index-Xy98Zw76.css': `.pc-boot { color: #17201c; background: #fff; } `.repeat(40),
  };

  for (const [rel, content] of Object.entries(files)) {
    await fs.writeFile(path.join(distDir, rel), content, 'utf8');
  }

  const fakeWebp = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0xaa, 0xbb]);
  const fakeWoff2 = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01, 0x00, 0x00, 0x11, 0x22, 0x33, 0x44]);
  await fs.writeFile(path.join(distDir, 'tray', 'empty.webp'), fakeWebp);
  await fs.writeFile(path.join(distDir, 'assets', 'font-1234abcd.woff2'), fakeWoff2);

  const summary = compressDistDir(distDir);
  return { parentDir, distDir, files, fakeWebp, fakeWoff2, summary };
}

test('compressDistDir compresses text files only and round-trips byte-for-byte', async (t) => {
  const { distDir, files, summary } = await createSampleDist(t);

  assert.equal(isCompressibleFile('index.html'), true);
  assert.equal(isCompressibleFile('assets/app-123456.js'), true);
  assert.equal(isCompressibleFile('assets/app-123456.css'), true);
  assert.equal(isCompressibleFile('icon.svg'), true);
  assert.equal(isCompressibleFile('manifest.webmanifest'), true);
  assert.equal(isCompressibleFile('tray/empty.webp'), false);
  assert.equal(isCompressibleFile('assets/font-1234abcd.woff2'), false);
  assert.equal(isCompressibleFile('assets/app-123456.js.br'), false);
  assert.equal(isCompressibleFile('assets/app-123456.js.gz'), false);

  assert.equal(summary.length, Object.keys(files).length);

  for (const [rel, original] of Object.entries(files)) {
    const brBuf = await fs.readFile(path.join(distDir, `${rel}.br`));
    const gzBuf = await fs.readFile(path.join(distDir, `${rel}.gz`));
    assert.equal(zlib.brotliDecompressSync(brBuf).toString('utf8'), original);
    assert.equal(zlib.gunzipSync(gzBuf).toString('utf8'), original);
    assert.ok(brBuf.length < Buffer.byteLength(original, 'utf8'));
    assert.ok(gzBuf.length < Buffer.byteLength(original, 'utf8'));
  }

  // Binary files must NOT get .br or .gz sidecars
  await assert.rejects(() => fs.stat(path.join(distDir, 'tray/empty.webp.br')));
  await assert.rejects(() => fs.stat(path.join(distDir, 'tray/empty.webp.gz')));
  await assert.rejects(() => fs.stat(path.join(distDir, 'assets/font-1234abcd.woff2.br')));
  await assert.rejects(() => fs.stat(path.join(distDir, 'assets/font-1234abcd.woff2.gz')));
});

test('parseAcceptEncoding respects q-values, ties, and rejections', () => {
  assert.deepEqual(parseAcceptEncoding(undefined), []);
  assert.deepEqual(parseAcceptEncoding(''), []);
  assert.deepEqual(parseAcceptEncoding('identity'), []);
  assert.deepEqual(parseAcceptEncoding('br, gzip'), ['br', 'gzip']);
  assert.deepEqual(parseAcceptEncoding('gzip, br'), ['br', 'gzip']);
  assert.deepEqual(parseAcceptEncoding('gzip'), ['gzip']);
  assert.deepEqual(parseAcceptEncoding('br;q=0, gzip;q=1'), ['gzip']);
  assert.deepEqual(parseAcceptEncoding('br;q=0, gzip;q=0'), []);
  assert.deepEqual(parseAcceptEncoding('gzip;q=1, br;q=0.5'), ['gzip', 'br']);
  assert.deepEqual(parseAcceptEncoding('br;q=0.8, gzip;q=0.8'), ['br', 'gzip']);
});

test('static middleware negotiates br/gzip/identity with exact Content-Type, Vary, and Cache-Control headers', async (t) => {
  const { distDir, files, fakeWebp, fakeWoff2 } = await createSampleDist(t);
  const srv = await startRawServer(t, { clientDistDir: distDir });

  // Brotli preferred
  const brRes = await rawHttpRequest({
    ...srv,
    path: '/assets/index-Ab12Cd34.js',
    headers: { 'Accept-Encoding': 'br, gzip' },
  });
  assert.equal(brRes.statusCode, 200);
  assert.equal(brRes.headers['content-encoding'], 'br');
  assert.match(String(brRes.headers['content-type']), /^text\/javascript;\s*charset=utf-8$/i);
  assert.match(String(brRes.headers.vary), /Accept-Encoding/i);
  assert.equal(brRes.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(zlib.brotliDecompressSync(brRes.body).toString('utf8'), files['assets/index-Ab12Cd34.js']);

  // Gzip only
  const gzRes = await rawHttpRequest({
    ...srv,
    path: '/assets/index-Xy98Zw76.css',
    headers: { 'Accept-Encoding': 'gzip' },
  });
  assert.equal(gzRes.statusCode, 200);
  assert.equal(gzRes.headers['content-encoding'], 'gzip');
  assert.match(String(gzRes.headers['content-type']), /^text\/css;\s*charset=utf-8$/i);
  assert.match(String(gzRes.headers.vary), /Accept-Encoding/i);
  assert.equal(gzRes.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(zlib.gunzipSync(gzRes.body).toString('utf8'), files['assets/index-Xy98Zw76.css']);

  // Identity / omitted Accept-Encoding
  const idRes = await rawHttpRequest({
    ...srv,
    path: '/assets/index-Ab12Cd34.js',
    headers: { 'Accept-Encoding': 'identity' },
  });
  assert.equal(idRes.statusCode, 200);
  assert.equal(idRes.headers['content-encoding'], undefined);
  assert.match(String(idRes.headers.vary), /Accept-Encoding/i);
  assert.equal(idRes.body.toString('utf8'), files['assets/index-Ab12Cd34.js']);

  // q-value negotiation
  const qGzipRes = await rawHttpRequest({
    ...srv,
    path: '/icon.svg',
    headers: { 'Accept-Encoding': 'br;q=0, gzip;q=1' },
  });
  assert.equal(qGzipRes.statusCode, 200);
  assert.equal(qGzipRes.headers['content-encoding'], 'gzip');
  assert.equal(qGzipRes.headers['content-type'], 'image/svg+xml');
  assert.equal(zlib.gunzipSync(qGzipRes.body).toString('utf8'), files['icon.svg']);

  const qNoneRes = await rawHttpRequest({
    ...srv,
    path: '/manifest.webmanifest',
    headers: { 'Accept-Encoding': 'br;q=0, gzip;q=0' },
  });
  assert.equal(qNoneRes.statusCode, 200);
  assert.equal(qNoneRes.headers['content-encoding'], undefined);
  assert.match(String(qNoneRes.headers['content-type']), /^application\/manifest\+json/i);
  assert.equal(qNoneRes.body.toString('utf8'), files['manifest.webmanifest']);

  const qPreferGz = await rawHttpRequest({
    ...srv,
    path: '/assets/index-Ab12Cd34.js',
    headers: { 'Accept-Encoding': 'gzip;q=1, br;q=0.5' },
  });
  assert.equal(qPreferGz.headers['content-encoding'], 'gzip');

  // HEAD request returns headers with empty body
  const headRes = await rawHttpRequest({
    ...srv,
    method: 'HEAD',
    path: '/assets/index-Ab12Cd34.js',
    headers: { 'Accept-Encoding': 'br, gzip' },
  });
  assert.equal(headRes.statusCode, 200);
  assert.equal(headRes.headers['content-encoding'], 'br');
  assert.equal(headRes.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(headRes.body.length, 0);

  // Binary files: never compressed, correct Content-Type & Cache-Control
  const webpRes = await rawHttpRequest({
    ...srv,
    path: '/tray/empty.webp',
    headers: { 'Accept-Encoding': 'br, gzip' },
  });
  assert.equal(webpRes.statusCode, 200);
  assert.equal(webpRes.headers['content-encoding'], undefined);
  assert.equal(webpRes.headers['content-type'], 'image/webp');
  assert.deepEqual(webpRes.body, fakeWebp);

  const woffRes = await rawHttpRequest({
    ...srv,
    path: '/assets/font-1234abcd.woff2',
    headers: { 'Accept-Encoding': 'br, gzip' },
  });
  assert.equal(woffRes.statusCode, 200);
  assert.equal(woffRes.headers['content-encoding'], undefined);
  assert.equal(woffRes.headers['content-type'], 'font/woff2');
  assert.equal(woffRes.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.deepEqual(woffRes.body, fakeWoff2);

  // index.html, /, boot.js, and SPA fallback get no-cache + compression
  for (const route of ['/', '/index.html', '/today']) {
    const htmlRes = await rawHttpRequest({
      ...srv,
      path: route,
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    assert.equal(htmlRes.statusCode, 200, `expected 200 for ${route}`);
    assert.equal(htmlRes.headers['cache-control'], 'no-cache', `expected no-cache for ${route}`);
    assert.equal(htmlRes.headers['content-encoding'], 'br');
    assert.match(String(htmlRes.headers['content-type']), /^text\/html;\s*charset=utf-8$/i);
    assert.match(String(htmlRes.headers.vary), /Accept-Encoding/i);
    assert.equal(zlib.brotliDecompressSync(htmlRes.body).toString('utf8'), files['index.html']);
  }

  const bootRes = await rawHttpRequest({
    ...srv,
    path: '/boot.js',
    headers: { 'Accept-Encoding': 'br, gzip' },
  });
  assert.equal(bootRes.statusCode, 200);
  assert.equal(bootRes.headers['cache-control'], 'no-cache');
  assert.equal(bootRes.headers['content-encoding'], 'br');

  // Missing hashed asset MUST return 404 (never 200 HTML)
  const missingAssetRes = await rawHttpRequest({
    ...srv,
    path: '/assets/old-chunk-DEAD1234.js',
    headers: { 'Accept-Encoding': 'br, gzip' },
  });
  assert.equal(missingAssetRes.statusCode, 404);
  assert.equal(missingAssetRes.headers['cache-control'], 'no-store');
  assert.equal(missingAssetRes.headers['content-encoding'], undefined);
  assert.equal(JSON.parse(missingAssetRes.body.toString('utf8')).error.code, 'NOT_FOUND');

  // Helper spot checks
  assert.equal(getMimeType('foo.webmanifest'), 'application/manifest+json; charset=utf-8');
  assert.equal(getCacheControlForPath('/assets/index-Ab12Cd34.js'), 'public, max-age=31536000, immutable');
  assert.equal(getCacheControlForPath('/index.html'), 'no-cache');
});

test('/api replies are never compressed or cached, and streaming NDJSON still streams', async (t) => {
  const { distDir } = await createSampleDist(t);
  let callIndex = 0;
  const srv = await startRawServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'dummy-test-key' }),
    clientDistDir: distDir,
    aiClient: {
      models: {
        async generateContent() {
          callIndex += 1;
          if (callIndex % 2 === 1) {
            return {
              text: JSON.stringify({
                items: [{ item: 'Chapati', count: 2, confidence: 'high' }],
              }),
            };
          }
          return {
            text: JSON.stringify({
              items: [
                {
                  item: 'Chapati',
                  count: 2,
                  grams: 60,
                  low: 50,
                  high: 70,
                  kcalPer100g: 300,
                  proteinPer100g: 10,
                  carbsPer100g: 50,
                  fatPer100g: 4,
                  confidence: 'high',
                },
              ],
            }),
          };
        },
      },
    },
  });

  // GET /api/health
  const healthRes = await rawHttpRequest({
    ...srv,
    path: '/api/health',
    headers: { 'Accept-Encoding': 'br, gzip' },
  });
  assert.equal(healthRes.statusCode, 200);
  assert.equal(healthRes.headers['cache-control'], 'no-store');
  assert.equal(healthRes.headers['content-encoding'], undefined);
  assert.equal(JSON.parse(healthRes.body.toString('utf8')).ok, true);

  // POST /api/analyze NDJSON streaming with Accept-Encoding: br, gzip
  const boundary = '----PlateCopilotTestBoundary';
  const bodyBuf = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="tray.png"\r\nContent-Type: image/png\r\n\r\n`
    ),
    TINY_PNG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const streamRes = await rawHttpRequest({
    ...srv,
    method: 'POST',
    path: '/api/analyze',
    headers: {
      Accept: 'application/x-ndjson',
      'Accept-Encoding': 'br, gzip',
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': String(bodyBuf.length),
    },
    body: bodyBuf,
  });

  assert.equal(streamRes.statusCode, 200);
  assert.equal(streamRes.headers['cache-control'], 'no-store');
  assert.equal(streamRes.headers['content-encoding'], undefined);
  assert.match(String(streamRes.headers['content-type']), /application\/x-ndjson/i);

  const lines = streamRes.body
    .toString('utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(lines.length, 3);
  assert.equal(lines[0].type, 'stage');
  assert.equal(lines[0].stage, 'finding');
  assert.equal(lines[1].type, 'stage');
  assert.equal(lines[1].stage, 'estimating');
  assert.equal(lines[2].type, 'result');
});

test('path traversal, encoded traversal, null bytes, bad percent-encoding, and symlinks are blocked', async (t) => {
  const { parentDir, distDir } = await createSampleDist(t);
  const srv = await startRawServer(t, { clientDistDir: distDir });

  // Unit checks for resolveSafeStaticPath
  assert.equal(resolveSafeStaticPath(distDir, '/../secret.txt').ok, false);
  assert.equal(resolveSafeStaticPath(distDir, '/%2e%2e/secret.txt').ok, false);
  assert.equal(resolveSafeStaticPath(distDir, '/assets/..%5c..%5csecret.txt').ok, false);
  assert.equal(resolveSafeStaticPath(distDir, '/%00index.html').ok, false);
  assert.equal(resolveSafeStaticPath(distDir, '/%E0%A4%A').ok, false);
  assert.equal(resolveSafeStaticPath(distDir, '/assets/index-Ab12Cd34.js').ok, true);

  const attacks = [
    '/../secret.txt',
    '/%2e%2e/secret.txt',
    '/%2e%2e%2fsecret.txt',
    '/assets/%2e%2e/%2e%2e/secret.txt',
    '/assets/..%5c..%5csecret.txt',
    '/%00index.html',
    '/%E0%A4%A',
  ];

  for (const attackPath of attacks) {
    const res = await rawHttpRequest({
      ...srv,
      path: attackPath,
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    assert.ok(
      [400, 403, 404].includes(res.statusCode),
      `expected 400/403/404 for ${attackPath}, got ${res.statusCode}`
    );
    assert.equal(res.body.toString('utf8').includes(SENTINEL_SECRET), false);
  }

  // Symlink escape check (skip cleanly on Windows when symlink privilege is unavailable)
  const linkPath = path.join(distDir, 'escape-link.txt');
  let symlinkCreated = false;
  try {
    await fs.symlink(path.join(parentDir, 'secret.txt'), linkPath);
    symlinkCreated = true;
  } catch (err) {
    if (err?.code !== 'EPERM' && err?.code !== 'EACCES') throw err;
  }

  if (symlinkCreated) {
    const symRes = await rawHttpRequest({
      ...srv,
      path: '/escape-link.txt',
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    assert.ok([403, 404].includes(symRes.statusCode));
    assert.equal(symRes.body.toString('utf8').includes(SENTINEL_SECRET), false);
  }
});
