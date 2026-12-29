import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ApiError } from '@google/genai';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { detectImageMimeType } from '../src/imageValidation.js';

const TINY_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010101004800480000ffc0000b080001000101011100ffda0008010100003f00ffd9',
  'hex'
);
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const TINY_WEBP = Buffer.from(
  '524946461c000000574542505650384c100000002f000000000000000000000000000000',
  'hex'
);

async function startTestServer(t, appOptions = {}) {
  const app = createApp(appOptions);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

function buildPhotoForm(buffer, filename = 'tray.jpg', mimeType = 'image/jpeg') {
  const form = new FormData();
  form.append('photo', new Blob([buffer], { type: mimeType }), filename);
  return form;
}

test('detectImageMimeType validates JPEG, PNG, and WebP by magic bytes only', () => {
  assert.equal(detectImageMimeType(TINY_JPEG), 'image/jpeg');
  assert.equal(detectImageMimeType(TINY_PNG), 'image/png');
  assert.equal(detectImageMimeType(TINY_WEBP), 'image/webp');
  assert.equal(detectImageMimeType(Buffer.from('not-an-image-bytes')), null);
  assert.equal(detectImageMimeType(Buffer.from([0xff, 0xd8])), null);
});

test('health, security headers, unknown /api 404, and static client SPA fallback', async (t) => {
  const tmpDist = await fs.mkdtemp(path.join(os.tmpdir(), 'plate-copilot-dist-'));
  t.after(() => fs.rm(tmpDist, { recursive: true, force: true }));
  await fs.writeFile(path.join(tmpDist, 'index.html'), '<!doctype html><html><body>ok</body></html>');

  const baseUrl = await startTestServer(t, {
    config: loadConfig({ MAX_UPLOAD_BYTES: '10485760' }),
    clientDistDir: tmpDist,
  });

  // Health endpoint
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(healthRes.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(healthRes.headers.get('permissions-policy'), 'camera=(self), microphone=(self)');
  assert.equal(healthRes.headers.get('cache-control'), 'no-store');
  assert.ok(healthRes.headers.get('content-security-policy')?.includes("default-src 'self'"));
  assert.deepEqual(await healthRes.json(), {
    ok: true,
    geminiConfigured: false,
    geminiMode: null,
    backupConfigured: false,
    freeGeminiConfigured: false,
    lastResort: false,
    careful: 'paused',
    limitActive: false,
    activeLimits: {},
    maxUploadBytes: 10485760,
  });

  // Unknown /api/* returns JSON 404
  const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist`);
  assert.equal(notFoundRes.status, 404);
  assert.equal(notFoundRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await notFoundRes.json(), {
    error: {
      code: 'NOT_FOUND',
      message: 'API endpoint not found.',
    },
  });

  // Static SPA fallback
  const spaRes = await fetch(`${baseUrl}/today`);
  assert.equal(spaRes.status, 200);
  assert.equal(spaRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(spaRes.headers.get('permissions-policy'), 'camera=(self), microphone=(self)');
  assert.match(await spaRes.text(), /<body>ok<\/body>/);
});

test('analyze rejects missing/bad files, oversized files, and unconfigured Gemini with exact error codes', async (t) => {
  const baseUrl = await startTestServer(t, {
    config: loadConfig({ MAX_UPLOAD_BYTES: '64' }),
  });

  // Missing photo field
  const emptyForm = new FormData();
  emptyForm.append('other', 'hello');
  const missingRes = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    body: emptyForm,
  });
  assert.equal(missingRes.status, 400);
  assert.equal((await missingRes.json()).error.code, 'INVALID_FILE');

  // Spoofed text file named photo.jpg
  const spoofedRes = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    body: buildPhotoForm(Buffer.from('<html>not a jpeg</html>'), 'photo.jpg', 'image/jpeg'),
  });
  assert.equal(spoofedRes.status, 400);
  assert.equal((await spoofedRes.json()).error.code, 'INVALID_FILE');

  // Oversized file (> 64 bytes)
  const bigBuf = Buffer.concat([TINY_PNG, Buffer.alloc(100)]);
  const bigRes = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    body: buildPhotoForm(bigBuf, 'big.png', 'image/png'),
  });
  assert.equal(bigRes.status, 413);
  assert.equal((await bigRes.json()).error.code, 'FILE_TOO_LARGE');

  // Valid image when unconfigured -> 503 NOT_CONFIGURED (even with NDJSON Accept header)
  const unconfRes = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { Accept: 'application/x-ndjson' },
    body: buildPhotoForm(TINY_WEBP, 'tray.webp', 'image/webp'),
  });
  assert.equal(unconfRes.status, 503);
  assert.equal((await unconfRes.json()).error.code, 'NOT_CONFIGURED');
});

test('analyze streams stages via NDJSON and returns plain JSON otherwise', async (t) => {
  let fastCallIndex = 0;
  const baseUrl = await startTestServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'AIzaSyFakeSecretKeyDoNotLeak' }),
    aiClient: {
      models: {
        async generateContent(req) {
          if (req.model === 'gemini-4-hydrogen') {
            await new Promise((r) => setTimeout(r, 25));
            return {
              text: JSON.stringify({
                scan: { trayCompartments: 'chapati, yellow dal', besideTheTray: 'none' },
                items: [
                  {
                    appearance: 'round flatbreads',
                    item: 'Chapati',
                    count: 3,
                    grams: 90,
                    low: 75,
                    high: 105,
                    kcalPer100g: 300,
                    proteinPer100g: 10,
                    carbsPer100g: 53.3,
                    fatPer100g: 4.4,
                    confidence: 'medium',
                  },
                  {
                    appearance: 'pale yellow lentil soup',
                    item: 'Yellow Dal',
                    count: 1,
                    grams: 150,
                    low: 120,
                    high: 180,
                    kcalPer100g: 110,
                    proteinPer100g: 6,
                    carbsPer100g: 15,
                    fatPer100g: 3,
                    confidence: 'low',
                  },
                ],
              }),
            };
          }
          fastCallIndex += 1;
          if (fastCallIndex % 2 === 1) {
            return {
              text: JSON.stringify({
                items: [
                  { item: 'Chapati', count: 3, confidence: 'high' },
                  { item: 'Yellow Dal', count: 1, confidence: 'low' },
                ],
              }),
            };
          }
          return {
            text: JSON.stringify({
              items: [
                {
                  item: 'Chapati',
                  count: 3,
                  grams: 90,
                  low: 75,
                  high: 105,
                  kcalPer100g: 300,
                  proteinPer100g: 10,
                  carbsPer100g: 53.3,
                  fatPer100g: 4.4,
                  confidence: 'medium',
                },
                {
                  item: 'Yellow Dal',
                  count: 1,
                  grams: 150,
                  low: 120,
                  high: 180,
                  kcalPer100g: 110,
                  proteinPer100g: 6,
                  carbsPer100g: 15,
                  fatPer100g: 3,
                  confidence: 'high',
                },
              ],
            }),
          };
        },
      },
    },
  });

  // Plain JSON
  const jsonRes = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    body: buildPhotoForm(TINY_JPEG, 'tray.jpg', 'image/jpeg'),
  });
  assert.equal(jsonRes.status, 200);
  assert.match(jsonRes.headers.get('content-type'), /application\/json/);
  const jsonBody = await jsonRes.json();
  assert.equal(jsonBody.items.length, 2);
  assert.equal(jsonBody.items[0].confidence, 'medium');
  assert.equal(jsonBody.items[1].confidence, 'low');
  assert.equal(jsonBody.totals.kcal, 525);
  assert.equal(jsonBody.checked, true);

  // Streaming NDJSON
  const ndjsonRes = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { Accept: 'application/x-ndjson' },
    body: buildPhotoForm(TINY_PNG, 'tray.png', 'image/png'),
  });
  assert.equal(ndjsonRes.status, 200);
  assert.match(ndjsonRes.headers.get('content-type'), /application\/x-ndjson/);
  const lines = (await ndjsonRes.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

  assert.equal(lines.length, 4);
  assert.deepEqual(lines[0], {
    type: 'stage',
    stage: 'finding',
    message: 'Finding the food',
  });
  assert.deepEqual(lines[1], {
    type: 'stage',
    stage: 'estimating',
    message: 'Estimating amounts',
    foundItems: [
      { item: 'Chapati', count: 3, confidence: 'high' },
      { item: 'Yellow Dal', count: 1, confidence: 'low' },
    ],
  });
  assert.equal(lines[2].type, 'draft');
  assert.equal(lines[2].data.totals.kcal, 525);
  assert.equal(lines[3].type, 'result');
  assert.equal(lines[3].data.totals.kcal, 525);
  assert.equal(lines[3].data.checked, true);
});

test('empty FIND result skips PORTION and omits estimating stage in NDJSON', async (t) => {
  let calls = 0;
  const baseUrl = await startTestServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'dummy-key' }),
    aiClient: {
      models: {
        async generateContent() {
          calls += 1;
          return { text: '{"items":[]}' };
        },
      },
    },
  });

  const res = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { Accept: 'application/x-ndjson' },
    body: buildPhotoForm(TINY_JPEG),
  });
  assert.equal(res.status, 200);
  const lines = (await res.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

  assert.ok(calls <= 2, `Expected at most 2 calls (FIND + parallel CAREFUL), got ${calls}`);
  assert.deepEqual(lines, [
    { type: 'stage', stage: 'finding', message: 'Finding the food' },
    {
      type: 'result',
      data: {
        items: [],
        totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
        checked: true,
        checkedByHydrogen: true,
        checkedBy: 'gemini-4-hydrogen',
      },
    },
  ]);
});

test('streaming errors emit NDJSON error event without leaking credentials or upstream text', async (t) => {
  const logs = [];
  const origError = console.error;
  const origLog = console.log;
  console.error = (...args) => logs.push(args.join(' '));
  console.log = (...args) => logs.push(args.join(' '));
  t.after(() => {
    console.error = origError;
    console.log = origLog;
  });

  const baseUrl = await startTestServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'AIzaSyTopSecretKey999' }),
    aiClient: {
      models: {
        async generateContent() {
          throw new ApiError({
            status: 403,
            message: 'Forbidden for key AIzaSyTopSecretKey999 at upstream host',
          });
        },
      },
    },
  });

  const res = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { Accept: 'application/x-ndjson' },
    body: buildPhotoForm(TINY_JPEG),
  });
  assert.equal(res.status, 200);
  const text = await res.text();
  const lines = text.trim().split('\n').map((l) => JSON.parse(l));

  assert.equal(lines[0].type, 'stage');
  assert.equal(lines[1].type, 'error');
  assert.equal(lines[1].error.code, 'ACCESS_DENIED');
  assert.equal(text.includes('AIzaSyTopSecretKey999'), false);
  assert.equal(logs.join('\n').includes('AIzaSyTopSecretKey999'), false);
});

test('trust proxy = 1 uses single proxy hop for IP rate limiting', async (t) => {
  const baseUrl = await startTestServer(t, {
    config: loadConfig({
      RATE_LIMIT_IP_PER_MIN: '1',
      RATE_LIMIT_IP_PER_DAY: '10',
      RATE_LIMIT_DEVICE_PER_MIN: '10',
      RATE_LIMIT_DEVICE_PER_DAY: '10',
    }),
  });

  // First request with spoofed leftmost IP + real 1-hop IP (198.51.100.2)
  const r1 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: {
      'X-Forwarded-For': '203.0.113.1, 198.51.100.2',
      'X-Device-Id': crypto.randomUUID(),
    },
    body: buildPhotoForm(TINY_JPEG),
  });
  assert.equal(r1.status, 503); // passed rate limit, hit NOT_CONFIGURED

  // Second request changes spoofed leftmost IP, keeps 198.51.100.2 -> rate limited!
  const r2 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: {
      'X-Forwarded-For': '203.0.113.99, 198.51.100.2',
      'X-Device-Id': crypto.randomUUID(),
    },
    body: buildPhotoForm(TINY_JPEG),
  });
  assert.equal(r2.status, 429);
  assert.equal((await r2.json()).error.code, 'RATE_LIMIT_MINUTE');
});

test('/api/health reports backupConfigured: true without exposing GEMINI_BACKUP_API_KEY', async (t) => {
  const backupSecret = 'AIzaSyHealthSecretMustNeverLeak';
  const baseUrl = await startTestServer(t, {
    config: loadConfig({
      GOOGLE_GENAI_USE_VERTEXAI: 'true',
      GOOGLE_CLOUD_PROJECT: 'my-proj',
      GEMINI_BACKUP_API_KEY: backupSecret,
      MAX_UPLOAD_BYTES: '10485760',
    }),
    aiClient: {
      models: { async generateContent() { return { text: '{}' }; } },
    },
  });

  const res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.equal(raw.includes(backupSecret), false);
  assert.deepEqual(JSON.parse(raw), {
    ok: true,
    geminiConfigured: true,
    geminiMode: 'vertex',
    backupConfigured: true,
    freeGeminiConfigured: false,
    lastResort: false,
    careful: 'vertex',
    limitActive: false,
    activeLimits: {},
    maxUploadBytes: 10485760,
  });
});
