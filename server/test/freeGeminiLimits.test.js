import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { CAREFUL_PHOTO_PURPOSE, createFailoverGenAIClient } from '../src/gemini.js';
import {
  createGeminiLimitTracker,
  FLASH_LITE_DAILY_MESSAGE,
  FLASH_LITE_MINUTE_MESSAGE,
  getNextMidnightPacificMs,
  parseGemini429,
} from '../src/geminiLimits.js';

const TINY_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010101004800480000ffc0000b080001000101011100ffda0008010100003f00ffd9',
  'hex'
);

const VALID_FIND_JSON = JSON.stringify({
  scan: { trayCompartments: 'dal in bowl', besideTheTray: 'none' },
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

const VALID_CAREFUL_JSON = JSON.stringify({
  scan: { trayCompartments: 'dal in bowl', besideTheTray: 'none' },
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

const VALID_PLAN_JSON = JSON.stringify({
  meals: {
    breakfast: [
      {
        dish: 'Poha',
        quantity: 2,
        unit: 'katori',
        grams: 300,
        kcalPer100g: 140,
        proteinPer100g: 3,
        carbsPer100g: 25,
        fatPer100g: 3.2,
      },
    ],
    lunch: [
      {
        dish: 'Yellow Dal',
        quantity: 1,
        unit: 'katori',
        grams: 150,
        kcalPer100g: 110,
        proteinPer100g: 6,
        carbsPer100g: 15,
        fatPer100g: 3,
      },
    ],
    snacks: [
      {
        dish: 'Tea',
        quantity: 1,
        unit: 'cup',
        grams: 150,
        kcalPer100g: 55,
        proteinPer100g: 1.8,
        carbsPer100g: 7.5,
        fatPer100g: 2,
      },
    ],
    dinner: [
      {
        dish: 'Chapati',
        quantity: 3,
        unit: 'pieces',
        grams: 120,
        kcalPer100g: 300,
        proteinPer100g: 10,
        carbsPer100g: 53.3,
        fatPer100g: 4.4,
      },
    ],
  },
  canteenAddOns: [],
});

function make429Error({
  kind = 'minute',
  retryDelay = undefined,
  retryAfterHeader = undefined,
  resetTime = undefined,
  message = 'Resource exhausted',
} = {}) {
  const err = new Error(message);
  err.status = 429;
  const details = [];
  if (kind === 'day') {
    details.push({
      '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
      violations: [
        {
          quotaMetric: 'generativelanguage.googleapis.com/generate_requests_per_model_per_day',
          quotaId: 'GenerateRequestsPerDayPerProjectPerModel',
          ...(resetTime ? { metadata: { quota_reset_time: resetTime } } : {}),
        },
      ],
    });
  } else {
    details.push({
      '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
      violations: [
        {
          quotaMetric: 'generativelanguage.googleapis.com/generate_requests_per_model_per_minute',
          quotaId: 'GenerateRequestsPerMinutePerProjectPerModel',
        },
      ],
    });
  }
  if (retryDelay !== undefined) {
    details.push({
      '@type': 'type.googleapis.com/google.rpc.RetryInfo',
      retryDelay,
    });
  }
  err.details = details;
  if (retryAfterHeader !== undefined) {
    err.headers = { 'retry-after': String(retryAfterHeader) };
  }
  return err;
}

async function startServer(t, appOptions = {}) {
  const app = createApp(appOptions);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

function makePhotoForm(bytes = TINY_JPEG, hints = []) {
  const fd = new FormData();
  fd.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'plate.jpg');
  if (hints.length > 0) {
    fd.append('hints', JSON.stringify(hints));
  }
  return fd;
}

test('parseGemini429 and getNextMidnightPacificMs handle PST, PDT, RetryInfo, Retry-After, and reset timestamps', () => {
  // Winter (PST = UTC-8): 2026-01-15T18:00:00Z -> next midnight PT is 2026-01-16T08:00:00Z
  const winterNow = Date.parse('2026-01-15T18:00:00Z');
  assert.equal(new Date(getNextMidnightPacificMs(winterNow)).toISOString(), '2026-01-16T08:00:00.000Z');

  // Summer (PDT = UTC-7): 2026-07-15T18:00:00Z -> next midnight PT is 2026-07-16T07:00:00Z
  const summerNow = Date.parse('2026-07-15T18:00:00Z');
  assert.equal(new Date(getNextMidnightPacificMs(summerNow)).toISOString(), '2026-07-16T07:00:00.000Z');

  // Day 429 without explicit reset time falls back to next midnight Pacific
  const dayNoReset = parseGemini429(make429Error({ kind: 'day' }), winterNow);
  assert.equal(dayNoReset.is429, true);
  assert.equal(dayNoReset.kind, 'day');
  assert.equal(new Date(dayNoReset.resetAtMs).toISOString(), '2026-01-16T08:00:00.000Z');

  // Day 429 with explicit reset timestamp uses it
  const explicitIso = '2026-01-16T05:30:00.000Z';
  const dayWithReset = parseGemini429(make429Error({ kind: 'day', resetTime: explicitIso }), winterNow);
  assert.equal(new Date(dayWithReset.resetAtMs).toISOString(), explicitIso);

  // Minute 429 with RetryInfo retryDelay string
  const minDelay = parseGemini429(make429Error({ kind: 'minute', retryDelay: '4s' }), winterNow);
  assert.equal(minDelay.kind, 'minute');
  assert.equal(minDelay.retryAfterMs, 4000);
  assert.equal(minDelay.resetAtMs, winterNow + 4000);

  // Minute 429 with Retry-After header
  const minHeader = parseGemini429(make429Error({ kind: 'minute', retryAfterHeader: 12 }), winterNow);
  assert.equal(minHeader.retryAfterMs, 12000);
  assert.equal(minHeader.resetAtMs, winterNow + 12000);
});

test('Hydrogen day 429 is NOT skipped across photo and command bar; fallback handles it cleanly when enabled', async (t) => {
  let fakeNow = Date.parse('2026-01-15T18:00:00Z');
  let hydrogenCalls = 0;
  let flashCalls = 0;
  const limitTracker = createGeminiLimitTracker({ now: () => fakeNow });

  const aiClient = {
    getActiveMode: () => 'key',
    models: {
      async generateContent(req) {
        if (req.model === 'gemini-4-hydrogen') {
          hydrogenCalls += 1;
          if (fakeNow < Date.parse('2026-01-16T08:00:00Z')) {
            throw make429Error({ kind: 'day' });
          }
          return { text: VALID_CAREFUL_JSON };
        }
        flashCalls += 1;
        const prompt = JSON.stringify(req.contents || []);
        if (prompt.includes('untrusted_user_command_json')) {
          return {
            candidates: [
              {
                content: {
                  parts: [], // empty -> triggers strong-model escalation
                },
              },
            ],
          };
        }
        if (prompt.includes('untrusted_candidate_items_json')) {
          return { text: VALID_PORTION_JSON };
        }
        return { text: VALID_FIND_JSON };
      },
    },
  };

  const baseUrl = await startServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'fake-key-for-test-only', GEMINI_FALLBACK_MODEL: 'none' }),
    aiClient,
    limitTracker,
    now: () => fakeNow,
    sleep: async () => {},
  });

  // 1. First photo: Hydrogen tries up to 3 times on 429, Flash-Lite first reading stands with HTTP 200 and checked: false
  const res1 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'X-Device-Id': '11111111-1111-4111-8111-111111111111', 'X-Request-Id': 'req-1' },
    body: makePhotoForm(Buffer.concat([TINY_JPEG, Buffer.from([1])])),
  });
  assert.equal(res1.status, 200);
  const body1 = await res1.json();
  assert.equal(body1.checked, false);
  assert.equal(body1.checkedByHydrogen, false);
  assert.equal(body1.checkedBy, null);
  assert.equal(body1.items.length, 1);
  assert.equal(hydrogenCalls, 3);

  // 2. Second photo before midnight PT: Hydrogen is tried again (NOT skipped)
  const res2 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'X-Device-Id': '11111111-1111-4111-8111-111111111111', 'X-Request-Id': 'req-2' },
    body: makePhotoForm(Buffer.concat([TINY_JPEG, Buffer.from([2])])),
  });
  assert.equal(res2.status, 200);
  assert.equal((await res2.json()).checked, false);
  assert.equal(hydrogenCalls, 6);

  // 3. Command bar escalation also tries Hydrogen once (NOT skipped)
  const cmdRes = await fetch(`${baseUrl}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': '11111111-1111-4111-8111-111111111111' },
    body: JSON.stringify({ text: 'hello' }),
  });
  assert.equal(cmdRes.status, 200);
  assert.equal(hydrogenCalls, 7);

  // 4. Hydrogen 429 is not stored as a global Flash-Lite daily block
  const health = await (await fetch(`${baseUrl}/api/health`)).json();
  assert.equal(health.limitActive, false);

  // 5. After midnight Pacific: Hydrogen succeeds!
  fakeNow = Date.parse('2026-01-16T08:00:01Z');
  const res3 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'X-Device-Id': '11111111-1111-4111-8111-111111111111', 'X-Request-Id': 'req-3' },
    body: makePhotoForm(Buffer.concat([TINY_JPEG, Buffer.from([3])])),
  });
  assert.equal(res3.status, 200);
  const body3 = await res3.json();
  assert.equal(body3.checked, true);
  assert.equal(body3.checkedByHydrogen, true);
  assert.equal(body3.checkedBy, 'gemini-4-hydrogen');
  assert.equal(hydrogenCalls, 8);
  assert.ok(flashCalls >= 2);
});

test('Hydrogen minute 429 is retried on every photo (not skipped for minutes)', async (t) => {
  let fakeNow = Date.parse('2026-01-15T18:00:00Z');
  let hydrogenCalls = 0;
  let should429 = true;
  const limitTracker = createGeminiLimitTracker({ now: () => fakeNow });

  const aiClient = {
    getActiveMode: () => 'key',
    models: {
      async generateContent(req) {
        if (req.model === 'gemini-4-hydrogen') {
          hydrogenCalls += 1;
          if (should429) {
            throw make429Error({ kind: 'minute', retryDelay: '15s' });
          }
          return { text: VALID_CAREFUL_JSON };
        }
        const prompt = JSON.stringify(req.contents || []);
        if (prompt.includes('untrusted_candidate_items_json')) {
          return { text: VALID_PORTION_JSON };
        }
        return { text: VALID_FIND_JSON };
      },
    },
  };

  const baseUrl = await startServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'fake-key-for-test-only', GEMINI_FALLBACK_MODEL: 'none' }),
    aiClient,
    limitTracker,
    now: () => fakeNow,
    sleep: async () => {},
  });

  await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'X-Device-Id': '22222222-2222-4222-8222-222222222222' },
    body: makePhotoForm(Buffer.concat([TINY_JPEG, Buffer.from([10])])),
  });
  assert.equal(hydrogenCalls, 3);

  // Even 10s later (inside the 15s retryDelay), Hydrogen IS tried again and succeeds
  fakeNow += 10_000;
  should429 = false;
  const res2 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'X-Device-Id': '22222222-2222-4222-8222-222222222222' },
    body: makePhotoForm(Buffer.concat([TINY_JPEG, Buffer.from([11])])),
  });
  assert.equal(res2.status, 200);
  assert.equal((await res2.json()).checked, true);
  assert.equal(hydrogenCalls, 4);
});

test('Flash-Lite minute 429 waits and retries once when wait < 8s; fails cleanly when wait >= 8s or no wait', async (t) => {
  const sleptMs = [];
  let attempt = 0;

  const baseUrlShortWait = await startServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'fake-key' }),
    sleep: async (ms) => {
      sleptMs.push(ms);
    },
    aiClient: {
      getActiveMode: () => 'key',
      models: {
        async generateContent() {
          attempt += 1;
          if (attempt === 1) {
            throw make429Error({ kind: 'minute', retryDelay: '3s' });
          }
          return { text: VALID_PLAN_JSON };
        },
      },
    },
  });

  const planBody = {
    targets: { kcal: 2000, protein: 80, carbs: 260, fat: 65 },
    mealMinKcal: { breakfast: 250, lunch: 350, snacks: 100, dinner: 350 },
    meals: {
      breakfast: ['Poha'],
      lunch: ['Yellow Dal'],
      snacks: ['Tea'],
      dinner: ['Chapati'],
    },
    canteenItems: [],
  };

  const okRes = await fetch(`${baseUrlShortWait}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': '33333333-3333-4333-8333-333333333333' },
    body: JSON.stringify(planBody),
  });
  assert.equal(okRes.status, 200);
  assert.deepEqual(sleptMs, [3000]);
  assert.equal(attempt, 2);

  // Wait >= 8s: never sleeps, immediately returns minute message
  const longSleptMs = [];
  let longAttempts = 0;
  const baseUrlLongWait = await startServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'fake-key' }),
    sleep: async (ms) => {
      longSleptMs.push(ms);
    },
    aiClient: {
      getActiveMode: () => 'key',
      models: {
        async generateContent() {
          longAttempts += 1;
          throw make429Error({ kind: 'minute', retryDelay: '15s' });
        },
      },
    },
  });

  const longRes = await fetch(`${baseUrlLongWait}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': '44444444-4444-4444-8444-444444444444' },
    body: JSON.stringify(planBody),
  });
  assert.equal(longRes.status, 429);
  const longBody = await longRes.json();
  assert.equal(longBody.error.code, 'RATE_LIMIT_MINUTE');
  assert.equal(longBody.error.message, FLASH_LITE_MINUTE_MESSAGE);
  assert.deepEqual(longSleptMs, []);
  assert.equal(longAttempts, 1);

  // No wait given: never sleeps, immediately returns minute message
  let noWaitAttempts = 0;
  const baseUrlNoWait = await startServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'fake-key' }),
    sleep: async () => {
      assert.fail('should not sleep when no retryDelay is provided');
    },
    aiClient: {
      getActiveMode: () => 'key',
      models: {
        async generateContent() {
          noWaitAttempts += 1;
          throw make429Error({ kind: 'minute' });
        },
      },
    },
  });

  const noWaitRes = await fetch(`${baseUrlNoWait}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': '55555555-5555-4555-8555-555555555555' },
    body: JSON.stringify(planBody),
  });
  assert.equal(noWaitRes.status, 429);
  assert.equal((await noWaitRes.json()).error.message, FLASH_LITE_MINUTE_MESSAGE);
  assert.equal(noWaitAttempts, 1);
});

test('Flash-Lite day 429 returns daily message, short-circuits later calls, and leaves non-Gemini routes working', async (t) => {
  let fakeNow = Date.parse('2026-01-15T18:00:00Z');
  let geminiCalls = 0;
  const limitTracker = createGeminiLimitTracker({ now: () => fakeNow });

  const baseUrl = await startServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'fake-key' }),
    limitTracker,
    now: () => fakeNow,
    sleep: async () => {},
    aiClient: {
      getActiveMode: () => 'key',
      models: {
        async generateContent() {
          geminiCalls += 1;
          throw make429Error({ kind: 'day' });
        },
      },
    },
  });

  const planBody = {
    targets: { kcal: 2000, protein: 80, carbs: 260, fat: 65 },
    mealMinKcal: { breakfast: 250, lunch: 350, snacks: 100, dinner: 350 },
    meals: {
      breakfast: ['Poha'],
      lunch: ['Yellow Dal'],
      snacks: ['Tea'],
      dinner: ['Chapati'],
    },
    canteenItems: [],
  };

  // First call hits Gemini and gets day 429
  const res1 = await fetch(`${baseUrl}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': '66666666-6666-4666-8666-666666666666' },
    body: JSON.stringify(planBody),
  });
  assert.equal(res1.status, 429);
  const body1 = await res1.json();
  assert.equal(body1.error.code, 'RATE_LIMIT_DAILY');
  assert.equal(body1.error.message, FLASH_LITE_DAILY_MESSAGE);
  assert.equal(geminiCalls, 1);

  // Second call short-circuits without hitting Gemini
  const res2 = await fetch(`${baseUrl}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': '66666666-6666-4666-8666-666666666666' },
    body: JSON.stringify(planBody),
  });
  assert.equal(res2.status, 429);
  assert.equal((await res2.json()).error.message, FLASH_LITE_DAILY_MESSAGE);
  assert.equal(geminiCalls, 1);

  // Non-Gemini routes continue to return 200
  const foodsRes = await fetch(`${baseUrl}/api/foods?q=dosa`);
  assert.equal(foodsRes.status, 200);
  const resolveRes = await fetch(`${baseUrl}/api/foods/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ names: ['Yellow Dal'] }),
  });
  assert.equal(resolveRes.status, 200);
  const prodRes = await fetch(`${baseUrl}/api/products/search?q=oreo&remote=0`);
  assert.equal(prodRes.status, 200);
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.limitActive, true);
  assert.equal(health.activeLimits['gemini-3.1-flash-lite'].kind, 'day');
});

test('Session dedup avoids duplicate Gemini calls for same photo, plan, unknown food, and 3D shape', async (t) => {
  let photoCalls = 0;
  let planCalls = 0;
  let shapeCalls = 0;
  let estimateCalls = 0;

  const baseUrl = await startServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'fake-key' }),
    sleep: async () => {},
    aiClient: {
      getActiveMode: () => 'key',
      models: {
        async generateContent(req) {
          const prompt = JSON.stringify(req.contents || []);
          if (prompt.includes('untrusted_menu_data_json')) {
            planCalls += 1;
            return { text: VALID_PLAN_JSON };
          }
          if (prompt.includes('untrusted_food_json')) {
            shapeCalls += 1;
            await new Promise((r) => setTimeout(r, 25));
            return {
              text: JSON.stringify({
                baseShape: 'lump',
                sizeCm: { width: 8, height: 4, depth: 8 },
                colors: ['#D4A359'],
                surface: 'rough',
                toppings: [],
              }),
            };
          }
          if (prompt.includes('untrusted_food_query')) {
            estimateCalls += 1;
            return {
              text: JSON.stringify({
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
              }),
            };
          }
          photoCalls += 1;
          if (req.model === 'gemini-4-hydrogen') return { text: VALID_CAREFUL_JSON };
          if (prompt.includes('untrusted_candidate_items_json')) return { text: VALID_PORTION_JSON };
          return { text: VALID_FIND_JSON };
        },
      },
    },
  });

  // Same photo bytes + hints with DIFFERENT X-Request-Id -> 1 analysis run only
  const devId = '77777777-7777-4777-8777-777777777777';
  const p1 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'X-Device-Id': devId, 'X-Request-Id': 'diff-1' },
    body: makePhotoForm(TINY_JPEG, ['Yellow Dal']),
  });
  assert.equal(p1.status, 200);
  const callsAfterFirstPhoto = photoCalls;
  const p2 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'X-Device-Id': devId, 'X-Request-Id': 'diff-2' },
    body: makePhotoForm(TINY_JPEG, ['Yellow Dal']),
  });
  assert.equal(p2.status, 200);
  assert.equal(photoCalls, callsAfterFirstPhoto);

  // Same plan menu + targets -> 1 Gemini call
  const planBody = {
    targets: { kcal: 2000, protein: 80, carbs: 260, fat: 65 },
    mealMinKcal: { breakfast: 250, lunch: 350, snacks: 100, dinner: 350 },
    meals: {
      breakfast: ['Poha'],
      lunch: ['Yellow Dal'],
      snacks: ['Tea'],
      dinner: ['Chapati'],
    },
    canteenItems: [],
  };
  await fetch(`${baseUrl}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': devId },
    body: JSON.stringify(planBody),
  });
  await fetch(`${baseUrl}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': devId },
    body: JSON.stringify(planBody),
  });
  assert.equal(planCalls, 1);

  // Same unknown food resolve -> 1 Gemini estimate call
  await fetch(`${baseUrl}/api/products/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': devId },
    body: JSON.stringify({ query: 'litti chokha', includeShape: false }),
  });
  await fetch(`${baseUrl}/api/products/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': devId },
    body: JSON.stringify({ query: 'litti chokha', includeShape: false }),
  });
  assert.equal(estimateCalls, 1);

  // Concurrent + cached unknown food 3D shape -> 1 Gemini call
  const [s1, s2] = await Promise.all([
    fetch(`${baseUrl}/api/food-shape`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Id': devId },
      body: JSON.stringify({ name: 'Mystery Halwa Xyz' }),
    }),
    fetch(`${baseUrl}/api/food-shape`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Id': devId },
      body: JSON.stringify({ name: 'Mystery Halwa Xyz' }),
    }),
  ]);
  assert.equal(s1.status, 200);
  assert.equal(s2.status, 200);
  const s3 = await fetch(`${baseUrl}/api/food-shape`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': devId },
    body: JSON.stringify({ name: 'Mystery Halwa Xyz' }),
  });
  assert.equal(s3.status, 200);
  assert.equal(shapeCalls, 1);
});

test('/api/health reports vertex, key, careful mode, and active limit without ever leaking secrets', async (t) => {
  const secretKey = 'SECRET_API_KEY_NEVER_EXPOSE_12345';
  const backupSecret = 'BACKUP_KEY_NEVER_EXPOSE_67890';
  let fakeNow = Date.parse('2026-01-15T18:00:00Z');
  let backupShould429 = false;

  // 1. Unconfigured
  const unconfUrl = await startServer(t, { config: loadConfig({}) });
  const unconf = await (await fetch(`${unconfUrl}/api/health`)).json();
  assert.equal(unconf.geminiMode, null);
  assert.equal(unconf.careful, 'paused');
  assert.equal(unconf.limitActive, false);

  // 2. Key mode
  const keyUrl = await startServer(t, {
    config: loadConfig({ GEMINI_API_KEY: secretKey }),
    aiClient: { getActiveMode: () => 'key', models: { async generateContent() { return { text: '{}' }; } } },
  });
  const keyRaw = await (await fetch(`${keyUrl}/api/health`)).text();
  assert.equal(keyRaw.includes(secretKey), false);
  assert.equal(JSON.parse(keyRaw).geminiMode, 'key');
  assert.equal(JSON.parse(keyRaw).careful, 'key');

  // 3. Vertex mode with failover client switching careful mode vertex -> key -> paused
  const failoverClient = createFailoverGenAIClient({
    now: () => fakeNow,
    primaryClient: {
      models: {
        async generateContent() {
          const e = new Error('vertex refused');
          e.status = 429;
          throw e;
        },
      },
    },
    backupClient: {
      models: {
        async generateContent() {
          if (backupShould429) {
            throw make429Error({ kind: 'minute', retryDelay: '30s' });
          }
          return { text: '{"ok":true}' };
        },
      },
    },
    secrets: [backupSecret],
  });
  assert.equal(failoverClient.getActiveMode(), 'vertex');
  assert.equal(failoverClient.getCarefulMode(), 'vertex');
  const vertexUrl = await startServer(t, {
    config: loadConfig({
      GOOGLE_GENAI_USE_VERTEXAI: 'true',
      GOOGLE_CLOUD_PROJECT: 'demo-proj',
      GEMINI_BACKUP_API_KEY: backupSecret,
    }),
    aiClient: failoverClient,
    now: () => fakeNow,
  });
  const before = await (await fetch(`${vertexUrl}/api/health`)).text();
  assert.equal(JSON.parse(before).geminiMode, 'vertex');
  assert.equal(JSON.parse(before).careful, 'vertex');
  assert.equal(before.includes(backupSecret), false);

  // Trigger careful failover -> geminiMode stays 'vertex', careful becomes 'key'
  await failoverClient.models.generateContent({
    model: 'gemini-4-hydrogen',
    purpose: CAREFUL_PHOTO_PURPOSE,
    contents: [],
  });
  const afterFailover = await (await fetch(`${vertexUrl}/api/health`)).text();
  assert.equal(JSON.parse(afterFailover).geminiMode, 'vertex');
  assert.equal(JSON.parse(afterFailover).careful, 'key');
  assert.equal(afterFailover.includes(backupSecret), false);

  // Trigger backup key 429 -> careful becomes 'fallback' when fallback is configured
  backupShould429 = true;
  await assert.rejects(() =>
    failoverClient.models.generateContent({
      model: 'gemini-4-hydrogen',
      purpose: CAREFUL_PHOTO_PURPOSE,
      contents: [],
    })
  );
  const afterPause = await (await fetch(`${vertexUrl}/api/health`)).text();
  const parsedPause = JSON.parse(afterPause);
  assert.equal(parsedPause.geminiMode, 'vertex');
  assert.equal(parsedPause.careful, 'fallback');
  assert.equal(parsedPause.backupConfigured, true);
  assert.equal(afterPause.includes(backupSecret), false);

  // Without fallback model, paused backup key reports careful: 'paused'
  const noFallbackUrl = await startServer(t, {
    config: loadConfig({
      GOOGLE_GENAI_USE_VERTEXAI: 'true',
      GOOGLE_CLOUD_PROJECT: 'demo-proj',
      GEMINI_BACKUP_API_KEY: backupSecret,
      GEMINI_FALLBACK_MODEL: 'none',
    }),
    aiClient: failoverClient,
    now: () => fakeNow,
  });
  const afterNoFallback = await (await fetch(`${noFallbackUrl}/api/health`)).json();
  assert.equal(afterNoFallback.careful, 'paused');
});
