import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ApiError } from '@google/genai';
import { createApp } from '../src/app.js';
import { DEFAULT_LAST_RESORT_MODEL, isFreeGeminiServiceConfigured, isLastResortConfigured, loadConfig } from '../src/config.js';
import { createGeminiAnalyzer } from '../src/gemini.js';
import { createAbortableSleep, getNextMidnightPacificMs } from '../src/geminiLimits.js';
import {
  createLastResortController,
  isLastResortEligibleError,
  isSafetyBlockedResponse,
  isSafetyBlockError,
  LAST_RESORT_OTHER_TIMEOUT_MS,
  LAST_RESORT_PHOTO_MENU_TIMEOUT_MS,
} from '../src/lastResort.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const SECRET_KEY = 'AIzaSyLastResortSecretNeverLeak777';

const TINY_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010101004800480000ffc0000b080001000101011100ffda0008010100003f00ffd9',
  'hex'
);

const VALID_FIND_JSON = JSON.stringify({
  scan: { trayCompartments: 'dal', besideTheTray: 'none' },
  items: [{ appearance: 'yellow dal', item: 'Yellow Dal', count: 1, confidence: 'high' }],
});

const VALID_PORTION_JSON = JSON.stringify({
  items: [
    {
      appearance: 'yellow dal',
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
});

const VALID_MENU_JSON = JSON.stringify({
  isMenu: true,
  days: [
    {
      day: 'monday',
      meals: {
        breakfast: [{ dish: 'Poha', type: 'veg' }],
        lunch: [{ dish: 'Yellow Dal', type: 'veg' }],
        snacks: [{ dish: 'Tea', type: 'veg' }],
        dinner: [{ dish: 'Chapati', type: 'veg' }],
      },
    },
  ],
});

const VALID_PLAN_JSON = JSON.stringify({
  meals: {
    breakfast: [{ dish: 'Poha', quantity: 2, unit: 'katori', grams: 300, kcalPer100g: 140, proteinPer100g: 3, carbsPer100g: 25, fatPer100g: 3.2 }],
    lunch: [{ dish: 'Yellow Dal', quantity: 1, unit: 'katori', grams: 150, kcalPer100g: 110, proteinPer100g: 6, carbsPer100g: 15, fatPer100g: 3 }],
    snacks: [{ dish: 'Tea', quantity: 1, unit: 'cup', grams: 150, kcalPer100g: 55, proteinPer100g: 1.8, carbsPer100g: 7.5, fatPer100g: 2 }],
    dinner: [{ dish: 'Chapati', quantity: 3, unit: 'pieces', grams: 120, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53.3, fatPer100g: 4.4 }],
  },
  canteenAddOns: [],
});

const VALID_PACKET_JSON = JSON.stringify({
  name: 'Digestive Biscuit',
  brand: 'Britannia',
  category: 'biscuit',
  barcodeDigits: null,
  netQuantityText: '100 g',
  packGrams: 100,
  servingGrams: 20,
  nutritionBasis: 'per_100g',
  kcal: 470,
  protein: 7,
  carbs: 68,
  fat: 19,
  allergens: ['gluten'],
  allergensListed: true,
});

const VALID_ESTIMATE_JSON = JSON.stringify({
  edible: 'yes',
  name: 'Litti Chokha',
  brand: null,
  category: 'dish',
  kcalPer100g: 220,
  proteinPer100g: 7,
  carbsPer100g: 32,
  fatPer100g: 7,
  unit: 'pieces',
  gramsPerUnit: 80,
  packGrams: null,
});

const VALID_PLAN_BODY = {
  targets: { kcal: 2000, protein: 80, carbs: 260, fat: 65 },
  mealMinKcal: { breakfast: 250, lunch: 350, snacks: 100, dinner: 350 },
  meals: { breakfast: ['Poha'], lunch: ['Yellow Dal'], snacks: ['Tea'], dinner: ['Chapati'] },
  canteenItems: [],
};

function createFakeClock(startMs = Date.parse('2026-07-15T18:00:00Z')) {
  let currentMs = startMs;
  let nextId = 1;
  const tasks = new Map();

  function setTimer(fn, delayMs = 0) {
    const id = nextId++;
    tasks.set(id, { id, at: currentMs + Math.max(0, Number(delayMs) || 0), fn });
    return id;
  }

  function clearTimer(id) {
    tasks.delete(id);
  }

  async function flushMicrotasks(rounds = 16) {
    for (let i = 0; i < rounds; i += 1) {
      await Promise.resolve();
    }
  }

  async function advance(ms) {
    const target = currentMs + Math.max(0, ms);
    await flushMicrotasks();
    while (true) {
      let nextTask = null;
      for (const task of tasks.values()) {
        if (task.at <= target) {
          if (!nextTask || task.at < nextTask.at || (task.at === nextTask.at && task.id < nextTask.id)) {
            nextTask = task;
          }
        }
      }
      if (!nextTask) break;
      tasks.delete(nextTask.id);
      currentMs = nextTask.at;
      nextTask.fn();
      await flushMicrotasks();
    }
    currentMs = target;
    await flushMicrotasks();
  }

  return {
    now: () => currentMs,
    setTimer,
    clearTimer,
    sleep: createAbortableSleep(setTimer, clearTimer),
    advance,
  };
}

async function startServer(t, appOptions = {}) {
  const app = createApp(appOptions);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

function makeForm(field, bytes = TINY_JPEG, name = 'file.jpg', type = 'image/jpeg') {
  const fd = new FormData();
  fd.append(field, new Blob([bytes], { type }), name);
  return fd;
}

function make429({ kind = 'minute', retryDelay } = {}) {
  const err = new Error(`RESOURCE_EXHAUSTED key=${SECRET_KEY}`);
  err.status = 429;
  err.details = [
    {
      violations: [
        {
          quotaId: kind === 'day' ? 'GenerateRequestsPerDayPerProjectPerModel' : 'GenerateRequestsPerMinutePerProjectPerModel',
        },
      ],
    },
    ...(retryDelay ? [{ retryDelay }] : []),
  ];
  return err;
}

test('config and /api/health expose lastResort boolean and freeGeminiConfigured without leaking key', async (t) => {
  const offCfg = loadConfig({ GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'demo-proj' });
  assert.equal(isLastResortConfigured(offCfg), false);
  assert.equal(isFreeGeminiServiceConfigured(offCfg), false);
  assert.equal(offCfg.lastResortModel, DEFAULT_LAST_RESORT_MODEL);
  assert.equal(offCfg.lastResortModel, 'gemini-3.1-flash-lite');

  const onCfg = loadConfig({
    GOOGLE_GENAI_USE_VERTEXAI: 'true',
    GOOGLE_CLOUD_PROJECT: 'demo-proj',
    GEMINI_LAST_RESORT_API_KEY: SECRET_KEY,
    GEMINI_LAST_RESORT_MODEL: 'gemini-3.1-flash-lite-alt',
  });
  assert.equal(isLastResortConfigured(onCfg), true);
  assert.equal(isFreeGeminiServiceConfigured(onCfg), true);
  assert.equal(onCfg.lastResortModel, 'gemini-3.1-flash-lite-alt');

  const baseUrl = await startServer(t, {
    config: onCfg,
    aiClient: { getActiveMode: () => 'vertex', models: { async generateContent() { return { text: '{}' }; } } },
    lastResortClient: { models: { async generateContent() { return { text: '{}' }; } } },
  });
  const raw = await (await fetch(`${baseUrl}/api/health`)).text();
  assert.equal(raw.includes(SECRET_KEY), false);
  const health = JSON.parse(raw);
  assert.equal(health.lastResort, true);
  assert.equal(health.freeGeminiConfigured, true);
});

test('eligibility rules: allows 401/402/403/404/429/5xx/billing/disabled/no-creds; rejects plain 400, safety, cancel', () => {
  const eligible = [
    new ApiError({ status: 401, message: 'Unauthorized' }),
    new ApiError({ status: 402, message: 'Payment required' }),
    new ApiError({ status: 403, message: 'Permission denied' }),
    new ApiError({ status: 404, message: 'Model not found' }),
    new ApiError({ status: 429, message: 'Quota exceeded' }),
    new ApiError({ status: 500, message: 'Internal error' }),
    new ApiError({ status: 503, message: 'Unavailable' }),
    Object.assign(new Error('BILLING_DISABLED for project'), { status: 400 }),
    Object.assign(new Error('SERVICE_DISABLED: API has been disabled'), { status: 400 }),
    new Error('Could not load the default credentials'),
  ];
  for (const err of eligible) {
    assert.equal(isLastResortEligibleError(err), true, `Expected eligible: ${err.message}`);
  }

  const ineligible = [
    new ApiError({ status: 400, message: 'Invalid JSON schema field' }),
    new ApiError({ status: 400, message: 'Bad request argument' }),
    new ApiError({ status: 400, message: 'Request blocked due to SAFETY' }),
    new ApiError({ status: 500, message: 'PROHIBITED_CONTENT blocked' }),
    Object.assign(new Error('Cancelled'), { name: 'AbortError' }),
  ];
  for (const err of ineligible) {
    assert.equal(isLastResortEligibleError(err), false, `Expected ineligible: ${err.message}`);
  }

  const ac = new AbortController();
  ac.abort();
  assert.equal(isLastResortEligibleError(new ApiError({ status: 503, message: 'Down' }), { signal: ac.signal }), false);

  assert.equal(isSafetyBlockError(new Error('IMAGE_SAFETY triggered')), true);
  assert.equal(isSafetyBlockedResponse({ promptFeedback: { blockReason: 'SAFETY' } }), true);
  assert.equal(isSafetyBlockedResponse({ candidates: [{ finishReason: 'SAFETY' }] }), true);
  assert.equal(isSafetyBlockedResponse({ candidates: [{ finishReason: 'STOP' }] }), false);
});

test('all 7 main jobs fall back once to last resort after Vertex fails for good; second photo reading and food shape NEVER do', async (t) => {
  const logs = [];
  let vertexCalls = 0;
  let lastResortCalls = [];

  const vertexClient = {
    getActiveMode: () => 'vertex',
    getCarefulMode: () => 'vertex',
    models: {
      async generateContent(req) {
        vertexCalls += 1;
        throw new ApiError({ status: 503, message: `vertex down for ${req.model}` });
      },
    },
  };

  const lastResortClient = {
    models: {
      async generateContent(req) {
        lastResortCalls.push({ model: req.model, prompt: JSON.stringify(req.contents || []), hasTools: Boolean(req.config?.tools?.length) });
        const p = JSON.stringify(req.contents || []);
        if (p.includes('untrusted_candidate_items_json')) return { text: VALID_PORTION_JSON };
        if (p.includes('trayCompartments') && p.includes('besideTheTray')) return { text: VALID_FIND_JSON };
        if (p.includes('untrusted_menu_page_text')) return { text: VALID_MENU_JSON };
        if (p.includes('weekly mess menu')) return { text: VALID_MENU_JSON };
        if (p.includes('untrusted_menu_data_json')) return { text: VALID_PLAN_JSON };
        if (p.includes('untrusted_user_command_json')) {
          return {
            functionCalls: [
              {
                name: 'log_meal',
                args: {
                  day: 'today',
                  mealType: 'lunch',
                  items: [{ item: 'Chapati', count: 2, quantity: 2, unit: 'pieces', grams: 80, low: 70, high: 90, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53, fatPer100g: 4, confidence: 'high' }],
                },
              },
            ],
          };
        }
        if (p.includes('nutrition table')) return { text: VALID_PACKET_JSON };
        if (p.includes('untrusted_food_query')) return { text: VALID_ESTIMATE_JSON };
        return { text: '{}' };
      },
    },
  };

  const baseUrl = await startServer(t, {
    config: loadConfig({
      GOOGLE_GENAI_USE_VERTEXAI: 'true',
      GOOGLE_CLOUD_PROJECT: 'demo-proj',
      GEMINI_FALLBACK_MODEL: 'none',
      GEMINI_LAST_RESORT_API_KEY: SECRET_KEY,
    }),
    aiClient: vertexClient,
    lastResortClient,
    logLastResort: (line) => logs.push(line),
    logCareful: () => {},
    sleep: async () => {},
    safeFetchImpl: async () => ({
      kind: 'html',
      finalUrl: 'https://example.edu/menu',
      buffer: Buffer.from('<html><body><h1>Monday</h1><p>Breakfast: Poha</p><p>Lunch: Yellow Dal</p></body></html>'),
    }),
  });

  // 1. First photo reading (/api/analyze) — Vertex fails 503 x2 on find, Last Resort answers; careful reading NEVER hits Last Resort!
  const beforeAnalyze = lastResortCalls.length;
  const analyzeRes = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'X-Device-Id': '11111111-1111-4111-8111-111111111111' },
    body: makeForm('photo', TINY_JPEG, 'plate.jpg'),
  });
  assert.equal(analyzeRes.status, 200);
  const analyzeBody = await analyzeRes.json();
  assert.equal(analyzeBody.items[0].item, 'Yellow Dal');
  assert.equal(analyzeBody.checkedBy, null);
  assert.equal(analyzeBody.checkedByHydrogen, false);
  const analyzeLrCalls = lastResortCalls.slice(beforeAnalyze);
  assert.equal(analyzeLrCalls.length, 2); // findFood + estimatePortions ONLY (no careful!)
  assert.ok(analyzeLrCalls.every((c) => c.model === 'gemini-3.1-flash-lite'));

  // 2. Menu photo (/api/menu)
  const menuRes = await fetch(`${baseUrl}/api/menu`, {
    method: 'POST',
    headers: { 'X-Device-Id': '22222222-2222-4222-8222-222222222222' },
    body: makeForm('menu', TINY_JPEG, 'menu.jpg'),
  });
  assert.equal(menuRes.status, 200);
  assert.equal((await menuRes.json()).days.length, 1);

  // 3. Menu link (/api/menu-link)
  const linkRes = await fetch(`${baseUrl}/api/menu-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': '33333333-3333-4333-8333-333333333333' },
    body: JSON.stringify({ url: 'https://example.edu/menu' }),
  });
  assert.equal(linkRes.status, 200);
  assert.equal((await linkRes.json()).days.length, 1);

  // 4. Day plan (/api/plan)
  const planRes = await fetch(`${baseUrl}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': '44444444-4444-4444-8444-444444444444' },
    body: JSON.stringify(VALID_PLAN_BODY),
  });
  assert.equal(planRes.status, 200);
  assert.ok((await planRes.json()).meals.lunch.length > 0);

  // 5. Bar request (/api/command)
  const cmdRes = await fetch(`${baseUrl}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': '55555555-5555-4555-8555-555555555555' },
    body: JSON.stringify({ text: '2 chapati for lunch' }),
  });
  assert.equal(cmdRes.status, 200);
  const cmdBody = await cmdRes.json();
  assert.equal(cmdBody.intent, 'log_meal');
  assert.equal(cmdBody.items[0].item, 'Chapati');

  // 6. Packet and label reading (/api/products/packet-photo)
  const packetRes = await fetch(`${baseUrl}/api/products/packet-photo`, {
    method: 'POST',
    headers: { 'X-Device-Id': '66666666-6666-4666-8666-666666666666' },
    body: makeForm('photo', TINY_JPEG, 'packet.jpg'),
  });
  assert.equal(packetRes.status, 200);
  const packetBody = await packetRes.json();
  assert.equal(packetBody.product.name, 'Digestive Biscuit');

  // 7. Food estimate (/api/products/resolve)
  const estRes = await fetch(`${baseUrl}/api/products/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': '77777777-7777-4777-8777-777777777777' },
    body: JSON.stringify({ query: 'litti chokha', includeShape: false }),
  });
  assert.equal(estRes.status, 200);
  const estBody = await estRes.json();
  assert.equal(estBody.product.name, 'Litti Chokha');

  // Exclusion: Food shape (/api/food-shape) MUST NOT call Last Resort!
  const beforeShape = lastResortCalls.length;
  const shapeRes = await fetch(`${baseUrl}/api/food-shape`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': '88888888-8888-4888-8888-888888888888' },
    body: JSON.stringify({ name: 'Mystery Alien Sweet Zzz' }),
  });
  assert.equal(shapeRes.status, 200);
  assert.equal(lastResortCalls.length, beforeShape);

  // Content-free logs only, never leak secrets or dish names
  assert.ok(logs.length >= 8);
  for (const line of logs) {
    assert.match(line, /^\[last-resort\] job=[a-z_]+ outcome=ok ms=\d+$/);
    assert.equal(line.includes(SECRET_KEY), false);
    assert.equal(/dal|poha|chapati|litti|digestive|example\.edu/i.test(line), false);
  }
  assert.ok(vertexCalls >= 10);
});

test('failing or rubbish last resort preserves EXACT original Vertex friendly error, tries once, never leaks secret', async (t) => {
  const cases = [
    { vertexErr: new ApiError({ status: 403, message: 'denied' }), expectedStatus: 403, expectedCode: 'ACCESS_DENIED' },
    { vertexErr: new ApiError({ status: 402, message: 'billing off' }), expectedStatus: 402, expectedCode: 'BILLING_ERROR' },
    { vertexErr: new ApiError({ status: 503, message: 'down' }), expectedStatus: 502, expectedCode: 'UPSTREAM_ERROR' },
    { vertexErr: make429({ kind: 'minute' }), expectedStatus: 429, expectedCode: 'RATE_LIMIT_MINUTE' },
    { vertexErr: make429({ kind: 'day' }), expectedStatus: 429, expectedCode: 'RATE_LIMIT_DAILY' },
  ];

  for (const tc of cases) {
    const logs = [];
    let lrCalls = 0;
    const baseUrl = await startServer(t, {
      config: loadConfig({
        GOOGLE_GENAI_USE_VERTEXAI: 'true',
        GOOGLE_CLOUD_PROJECT: 'demo-proj',
        GEMINI_LAST_RESORT_API_KEY: SECRET_KEY,
      }),
      aiClient: {
        getActiveMode: () => 'vertex',
        models: {
          async generateContent() {
            throw tc.vertexErr;
          },
        },
      },
      lastResortClient: {
        models: {
          async generateContent() {
            lrCalls += 1;
            throw new ApiError({ status: 503, message: `last resort boom ${SECRET_KEY}` });
          },
        },
      },
      logLastResort: (line) => logs.push(line),
      sleep: async () => {},
    });

    const res = await fetch(`${baseUrl}/api/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Id': '99999999-9999-4999-8999-999999999999' },
      body: JSON.stringify(VALID_PLAN_BODY),
    });
    const raw = await res.text();
    assert.equal(res.status, tc.expectedStatus);
    assert.equal(JSON.parse(raw).error.code, tc.expectedCode);
    assert.equal(raw.includes(SECRET_KEY), false);
    assert.equal(lrCalls, 1);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /^\[last-resort\] job=plan outcome=error ms=\d+$/);
    assert.equal(logs[0].includes(SECRET_KEY), false);
  }
});

test('hanging last resort times out at exact 15s (photo/menu) and 8s (other jobs)', async () => {
  const clock = createFakeClock();
  const logs = [];
  const abortedAt = [];
  const startMs = clock.now();

  const lr = createLastResortController({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    secrets: [SECRET_KEY],
    log: (line) => logs.push(line),
    client: {
      models: {
        generateContent(req) {
          return new Promise((_, reject) => {
            req.config.abortSignal.addEventListener('abort', () => {
              abortedAt.push(clock.now() - startMs);
              reject(new DOMException('aborted', 'AbortError'));
            });
          });
        },
      },
    },
  });

  // Photo/menu: exact 15s timeout
  let p1Done = false;
  let r1 = null;
  const p1 = lr
    .tryOnce({ job: 'photo_find', timeoutMs: LAST_RESORT_PHOTO_MENU_TIMEOUT_MS, request: { contents: [] } })
    .then((r) => { p1Done = true; r1 = r; });

  await clock.advance(14_999);
  assert.equal(p1Done, false);
  await clock.advance(1);
  await p1;
  assert.equal(p1Done, true);
  assert.equal(r1.ok, false);
  assert.equal(abortedAt[0], 15_000);
  assert.equal(logs[0], '[last-resort] job=photo_find outcome=timeout ms=15000');

  // Other jobs: exact 8s timeout
  const otherStart = clock.now();
  let p2Done = false;
  let r2 = null;
  const p2 = lr
    .tryOnce({ job: 'plan', timeoutMs: LAST_RESORT_OTHER_TIMEOUT_MS, request: { contents: [] } })
    .then((r) => { p2Done = true; r2 = r; });

  await clock.advance(7_999);
  assert.equal(p2Done, false);
  await clock.advance(1);
  await p2;
  assert.equal(p2Done, true);
  assert.equal(r2.ok, false);
  assert.equal(clock.now() - otherStart, 8_000);
  assert.equal(logs[1], '[last-resort] job=plan outcome=timeout ms=8000');
});

test('last resort 429 skips for retry delay (60s default minute, 25s explicit, LA midnight day) and invalid key disables permanently', async () => {
  // Minute default 60s
  {
    const clock = createFakeClock();
    let calls = 0;
    const lr = createLastResortController({
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      log: () => {},
      client: {
        models: {
          async generateContent() {
            calls += 1;
            if (calls === 1) throw make429({ kind: 'minute' });
            return { text: '{"ok":true}' };
          },
        },
      },
    });
    assert.equal((await lr.tryOnce({ job: 'plan', request: {} })).ok, false);
    assert.equal(calls, 1);
    await clock.advance(59_999);
    assert.equal((await lr.tryOnce({ job: 'plan', request: {} })).skipped, true);
    assert.equal(calls, 1);
    await clock.advance(1);
    assert.equal((await lr.tryOnce({ job: 'plan', request: {} })).ok, true);
    assert.equal(calls, 2);
  }

  // Minute explicit retryDelay 25s
  {
    const clock = createFakeClock();
    let calls = 0;
    const lr = createLastResortController({
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      log: () => {},
      client: {
        models: {
          async generateContent() {
            calls += 1;
            if (calls === 1) throw make429({ kind: 'minute', retryDelay: '25s' });
            return { text: '{"ok":true}' };
          },
        },
      },
    });
    assert.equal((await lr.tryOnce({ job: 'plan', request: {} })).ok, false);
    await clock.advance(24_999);
    assert.equal((await lr.tryOnce({ job: 'plan', request: {} })).skipped, true);
    assert.equal(calls, 1);
    await clock.advance(1);
    assert.equal((await lr.tryOnce({ job: 'plan', request: {} })).ok, true);
    assert.equal(calls, 2);
  }

  // Day limit: skips until midnight America/Los_Angeles (DST-aware)
  {
    const startMs = Date.parse('2026-07-15T18:00:00Z');
    const midnightPt = getNextMidnightPacificMs(startMs);
    const clock = createFakeClock(startMs);
    let calls = 0;
    const lr = createLastResortController({
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      log: () => {},
      client: {
        models: {
          async generateContent() {
            calls += 1;
            if (calls === 1) throw make429({ kind: 'day' });
            return { text: '{"ok":true}' };
          },
        },
      },
    });
    assert.equal((await lr.tryOnce({ job: 'plan', request: {} })).ok, false);
    await clock.advance(midnightPt - startMs - 1);
    assert.equal((await lr.tryOnce({ job: 'plan', request: {} })).skipped, true);
    assert.equal(calls, 1);
    await clock.advance(1);
    assert.equal((await lr.tryOnce({ job: 'plan', request: {} })).ok, true);
    assert.equal(calls, 2);
  }

  // Invalid key disables last resort for subsequent calls
  {
    const logs = [];
    let calls = 0;
    const lr = createLastResortController({
      secrets: [SECRET_KEY],
      log: (l) => logs.push(l),
      client: {
        models: {
          async generateContent() {
            calls += 1;
            throw Object.assign(new Error(`API_KEY_INVALID key=${SECRET_KEY}`), { status: 400 });
          },
        },
      },
    });
    assert.equal((await lr.tryOnce({ job: 'plan', request: {} })).ok, false);
    assert.equal(calls, 1);
    assert.match(logs[0], /^\[last-resort\] job=plan outcome=invalid_key ms=\d+$/);
    assert.equal(logs[0].includes(SECRET_KEY), false);
    assert.equal((await lr.tryOnce({ job: 'plan', request: {} })).skipped, true);
    assert.equal(calls, 1);
  }
});

test('never calls last resort after 400 request error, safety block, caller cancel, or on second photo reading', async () => {
  let lrCalls = 0;
  const lr = createLastResortController({
    client: {
      models: {
        async generateContent() {
          lrCalls += 1;
          return { text: VALID_PLAN_JSON };
        },
      },
    },
    log: () => {},
  });

  // 1) Plain 400 error
  {
    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      lastResort: lr,
      aiClient: {
        models: {
          async generateContent() {
            throw new ApiError({ status: 400, message: 'Invalid argument' });
          },
        },
      },
    });
    await assert.rejects(() => analyzer.generateDayPlan({ planInput: VALID_PLAN_BODY }));
    assert.equal(lrCalls, 0);
  }

  // 2) Safety block (error-level and response-level)
  {
    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      lastResort: lr,
      aiClient: {
        models: {
          async generateContent() {
            throw new ApiError({ status: 500, message: 'Blocked by SAFETY policy' });
          },
        },
      },
    });
    await assert.rejects(() => analyzer.generateDayPlan({ planInput: VALID_PLAN_BODY }));
    assert.equal(lrCalls, 0);
  }
  {
    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      lastResort: lr,
      aiClient: {
        models: {
          async generateContent() {
            return { candidates: [{ finishReason: 'SAFETY' }], text: '' };
          },
        },
      },
    });
    const out = await analyzer.generateDayPlan({ planInput: VALID_PLAN_BODY });
    assert.equal(out, '');
    assert.equal(lrCalls, 0);
  }

  // 3) Caller cancel
  {
    const ac = new AbortController();
    ac.abort(new DOMException('User cancelled', 'AbortError'));
    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      lastResort: lr,
      aiClient: {
        models: {
          async generateContent() {
            throw new ApiError({ status: 503, message: 'Down' });
          },
        },
      },
    });
    await assert.rejects(
      () => analyzer.generateDayPlan({ planInput: VALID_PLAN_BODY, signal: ac.signal }),
      (err) => err.name === 'AbortError'
    );
    assert.equal(lrCalls, 0);
  }

  // 4) Second photo reading (readPhotoCarefulWithMeta)
  {
    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      fallbackModel: null,
      lastResort: lr,
      sleep: async () => {},
      logCareful: () => {},
      aiClient: {
        models: {
          async generateContent() {
            throw new ApiError({ status: 503, message: 'Down' });
          },
        },
      },
    });
    await assert.rejects(() => analyzer.readPhotoCarefulWithMeta({ imageBase64: 'AA==', mimeType: 'image/jpeg' }));
    assert.equal(lrCalls, 0);
  }
});

test('README does not name any AI assistant other than Gemini', () => {
  const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  assert.doesNotMatch(readme, /\b(claude|chatgpt|gpt-?\d|openai|anthropic|copilot\s+ai|cursor)\b/i);
  assert.match(readme, /GEMINI_LAST_RESORT_API_KEY/);
  assert.match(readme, /GEMINI_LAST_RESORT_MODEL/);
});
