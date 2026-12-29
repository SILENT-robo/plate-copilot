import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { ApiError } from '@google/genai';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import {
  BACKUP_KEY_BILLING_RETRY_MS,
  CAREFUL_PHOTO_PURPOSE,
  createFailoverGenAIClient,
  createGeminiAnalyzer,
  createGenAIClient,
  isBackupKeyBillingError,
  isBackupKeyDeadError,
  isKeyRateLimitError,
  VERTEX_CAREFUL_BYPASS_MS,
} from '../src/gemini.js';
import { getNextMidnightPacificMs, isRateLimitError } from '../src/geminiLimits.js';

const TINY_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010101004800480000ffc0000b080001000101011100ffda0008010100003f00ffd9',
  'hex'
);

const VALID_FIND_JSON = JSON.stringify({
  scan: { trayCompartments: 'yellow dal', besideTheTray: 'none' },
  items: [{ appearance: 'yellow lentil soup', item: 'Yellow Dal', count: 1, confidence: 'high' }],
});

const VALID_PORTION_JSON = JSON.stringify({
  items: [
    {
      appearance: 'yellow lentil soup',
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
  scan: { trayCompartments: 'yellow dal', besideTheTray: 'none' },
  items: [
    {
      appearance: 'yellow lentil soup',
      item: 'Yellow Dal',
      count: 1,
      grams: 160,
      low: 130,
      high: 190,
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
    breakfast: [{ dish: 'Poha', quantity: 2, unit: 'katori', grams: 300, kcalPer100g: 140, proteinPer100g: 3, carbsPer100g: 25, fatPer100g: 3.2 }],
    lunch: [{ dish: 'Yellow Dal', quantity: 1, unit: 'katori', grams: 150, kcalPer100g: 110, proteinPer100g: 6, carbsPer100g: 15, fatPer100g: 3 }],
    snacks: [{ dish: 'Tea', quantity: 1, unit: 'cup', grams: 150, kcalPer100g: 55, proteinPer100g: 1.8, carbsPer100g: 7.5, fatPer100g: 2 }],
    dinner: [{ dish: 'Chapati', quantity: 3, unit: 'pieces', grams: 120, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53.3, fatPer100g: 4.4 }],
  },
  canteenAddOns: [],
});

async function startServer(t, appOptions = {}) {
  const app = createApp(appOptions);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

function makePhotoForm(bytes = TINY_JPEG) {
  const fd = new FormData();
  fd.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'plate.jpg');
  return fd;
}

function makeRateLimitError({ status = 429, kind = 'minute', retryDelay, retryAfterHeader, message = 'RESOURCE_EXHAUSTED' } = {}) {
  const err = new Error(message);
  if (status !== undefined) err.status = status;
  if (kind === 'day') {
    err.details = [
      {
        violations: [
          {
            quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
            quotaMetric: 'generativelanguage.googleapis.com/generate_requests_per_model_per_day',
          },
        ],
      },
    ];
  } else {
    err.details = [
      {
        violations: [
          {
            quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
            quotaMetric: 'generativelanguage.googleapis.com/generate_requests_per_model_per_minute',
          },
        ],
      },
    ];
  }
  if (retryDelay !== undefined) {
    err.details.push({ retryDelay });
  }
  if (retryAfterHeader !== undefined) {
    err.headers = { 'retry-after': String(retryAfterHeader) };
  }
  return err;
}

test('createGenAIClient loads GEMINI_SPARE_API_KEY and strips purpose flag before sending to every SDK client', async () => {
  const instances = [];
  const seenRequests = [];

  class FakeGenAI {
    constructor(opts) {
      this.opts = opts;
      this.models = {
        async generateContent(req) {
          seenRequests.push({ role: opts.vertexai ? 'vertex' : opts.apiKey, hasPurpose: 'purpose' in req, req });
          if (opts.vertexai) {
            throw new ApiError({ status: 429, message: 'vertex hydrogen refused' });
          }
          if (opts.apiKey === 'fake-backup-key-1') {
            const err = new Error('API_KEY_INVALID');
            err.status = 400;
            throw err;
          }
          return { text: '{"ok":true}' };
        },
      };
      instances.push(opts);
    }
  }

  const cfg = loadConfig({
    GOOGLE_GENAI_USE_VERTEXAI: 'true',
    GOOGLE_CLOUD_PROJECT: 'demo-proj',
    GEMINI_BACKUP_API_KEY: 'fake-backup-key-1',
    GEMINI_SPARE_API_KEY: 'fake-spare-key-2',
  });
  assert.equal(cfg.spareApiKey, 'fake-spare-key-2');

  const client = createGenAIClient(cfg, FakeGenAI);
  assert.deepEqual(instances, [
    { vertexai: true, project: 'demo-proj', location: 'global' },
    { vertexai: false, apiKey: 'fake-backup-key-1' },
    { vertexai: false, apiKey: 'fake-spare-key-2' },
  ]);

  const out = await client.models.generateContent({
    model: 'gemini-4-hydrogen',
    purpose: CAREFUL_PHOTO_PURPOSE,
    contents: [],
  });
  assert.deepEqual(out, { text: '{"ok":true}' });
  assert.equal(seenRequests.length, 3);
  for (const entry of seenRequests) {
    assert.equal(entry.hasPurpose, false, `purpose leaked to ${entry.role}`);
  }
});

test('Rule 1: Flash-Lite calls and bar Hydrogen escalations stay on Vertex; only careful photo uses backup key', async (t) => {
  let vertexCalls = [];
  let backupCalls = [];
  const backupSecret = 'FAKE_BACKUP_KEY_NEVER_LOG_111';

  const failoverClient = createFailoverGenAIClient({
    primaryClient: {
      models: {
        async generateContent(req) {
          vertexCalls.push(req.model);
          // Vertex refuses hydrogen AND fails flash-lite with 429 on plan
          if (req.model === 'gemini-4-hydrogen') {
            throw new ApiError({ status: 429, message: 'vertex hydrogen refused' });
          }
          const prompt = JSON.stringify(req.contents || []);
          if (prompt.includes('untrusted_menu_data_json')) {
            throw makeRateLimitError({ kind: 'minute', message: 'vertex flash 429' });
          }
          if (prompt.includes('untrusted_user_command_json')) {
            return { candidates: [{ content: { parts: [] } }] }; // triggers command strong escalation
          }
          if (prompt.includes('untrusted_candidate_items_json')) {
            return { text: VALID_PORTION_JSON };
          }
          return { text: VALID_FIND_JSON };
        },
      },
    },
    backupClient: {
      models: {
        async generateContent(req) {
          backupCalls.push(req.model);
          return { text: VALID_CAREFUL_JSON };
        },
      },
    },
    secrets: [backupSecret],
  });

  const baseUrl = await startServer(t, {
    config: loadConfig({
      GOOGLE_GENAI_USE_VERTEXAI: 'true',
      GOOGLE_CLOUD_PROJECT: 'demo-proj',
      GEMINI_BACKUP_API_KEY: backupSecret,
    }),
    aiClient: failoverClient,
    sleep: async () => {},
  });

  // 1) /api/plan (Flash-Lite 429 on Vertex) -> MUST stay on Vertex, NEVER hit backup
  const planRes = await fetch(`${baseUrl}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
    body: JSON.stringify({
      targets: { kcal: 2000, protein: 80, carbs: 260, fat: 65 },
      mealMinKcal: { breakfast: 250, lunch: 350, snacks: 100, dinner: 350 },
      meals: { breakfast: ['Poha'], lunch: ['Yellow Dal'], snacks: ['Tea'], dinner: ['Chapati'] },
      canteenItems: [],
    }),
  });
  assert.equal(planRes.status, 429);
  assert.equal(backupCalls.length, 0);

  // 2) /api/command strong Hydrogen escalation -> MUST stay on Vertex, NEVER hit backup
  const cmdRes = await fetch(`${baseUrl}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    body: JSON.stringify({ text: 'hello there' }),
  });
  assert.equal(cmdRes.status, 200);
  assert.equal(backupCalls.length, 0);

  // 3) /api/analyze careful photo -> Vertex refuses Hydrogen, backup key handles it, checkedByHydrogen: true
  const analyzeRes = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'X-Device-Id': 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
    body: makePhotoForm(),
  });
  assert.equal(analyzeRes.status, 200);
  const body = await analyzeRes.json();
  assert.equal(body.checkedByHydrogen, true);
  assert.equal(body.checked, true);
  assert.deepEqual(backupCalls, ['gemini-4-hydrogen']);

  // Repeat 3 failures on Flash-Lite -> still NEVER routes Flash-Lite to backup key
  const plainAnalyzer = createGeminiAnalyzer({
    aiClient: failoverClient,
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-4-hydrogen',
  });
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(() =>
      plainAnalyzer.generateDayPlan({
        planInput: {
          targets: { kcal: 2000, protein: 80, carbs: 260, fat: 65 },
          mealMinKcal: { breakfast: 250, lunch: 350, snacks: 100, dinner: 350 },
          meals: { breakfast: ['Poha'], lunch: ['Yellow Dal'], snacks: ['Tea'], dinner: ['Chapati'] },
          canteenItems: [],
        },
      })
    );
  }
  assert.equal(backupCalls.length, 1);
  assert.ok(vertexCalls.length >= 6);
  assert.equal(VALID_PLAN_JSON.length > 0, true);
});

test('Rule 1 exception: backup-only mode (no Vertex, no GEMINI_API_KEY) routes all calls through backup key', async () => {
  const seenModels = [];
  class FakeGenAI {
    constructor(opts) {
      assert.equal(opts.vertexai, false);
      assert.equal(opts.apiKey, 'only-backup-secret');
      this.models = {
        async generateContent(req) {
          seenModels.push(req.model);
          assert.equal('purpose' in req, false);
          return { text: '{"ok":true}' };
        },
      };
    }
  }
  const client = createGenAIClient(loadConfig({ GEMINI_BACKUP_API_KEY: 'only-backup-secret' }), FakeGenAI);
  assert.equal(client.getActiveMode(), 'key');
  assert.equal(client.getCarefulMode(), 'key');
  await client.models.generateContent({ model: 'gemini-3.1-flash-lite' });
  await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE });
  assert.deepEqual(seenModels, ['gemini-3.1-flash-lite', 'gemini-4-hydrogen']);
});

test('Rule 2: 2-minute Vertex refusal memory goes straight to key then retries Vertex once after 2 minutes', async () => {
  let fakeNow = Date.parse('2026-06-01T12:00:00Z');
  let vertexCalls = 0;
  let backupCalls = 0;
  let vertexRefuses = true;

  const client = createFailoverGenAIClient({
    now: () => fakeNow,
    primaryClient: {
      models: {
        async generateContent() {
          vertexCalls += 1;
          if (vertexRefuses) {
            throw new ApiError({ status: 429, message: 'vertex hydrogen refused' });
          }
          return { text: '{"from":"vertex"}' };
        },
      },
    },
    backupClient: {
      models: {
        async generateContent() {
          backupCalls += 1;
          return { text: '{"from":"backup"}' };
        },
      },
    },
  });

  // Initial refusal -> Vertex called once, backup called once
  assert.deepEqual(
    await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
    { text: '{"from":"backup"}' }
  );
  assert.equal(vertexCalls, 1);
  assert.equal(backupCalls, 1);
  assert.equal(client.getCarefulMode(), 'key');

  // Inside 2-minute window -> straight to backup (0 new Vertex calls)
  fakeNow += VERTEX_CAREFUL_BYPASS_MS - 1;
  assert.deepEqual(
    await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
    { text: '{"from":"backup"}' }
  );
  assert.equal(vertexCalls, 1);
  assert.equal(backupCalls, 2);

  // At 2 minutes -> tries Vertex again; refused again -> re-bypasses for another 2 minutes
  fakeNow += 1;
  assert.deepEqual(
    await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
    { text: '{"from":"backup"}' }
  );
  assert.equal(vertexCalls, 2);
  assert.equal(backupCalls, 3);

  fakeNow += 30_000;
  await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE });
  assert.equal(vertexCalls, 2);
  assert.equal(backupCalls, 4);

  // After next 2 minutes -> Vertex succeeds and mode returns to 'vertex'
  fakeNow += VERTEX_CAREFUL_BYPASS_MS;
  vertexRefuses = false;
  assert.deepEqual(
    await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
    { text: '{"from":"vertex"}' }
  );
  assert.equal(vertexCalls, 3);
  assert.equal(backupCalls, 4);
  assert.equal(client.getCarefulMode(), 'vertex');
});

test('Rule 3: per-minute limit skips key for retry time (or 60s default); per-day skips until Los Angeles midnight (DST-aware); analyze keeps quick reading silently', async (t) => {
  // Verify DST transitions for America/Los_Angeles midnight
  // Spring forward: 2026-03-08 clocks jump 02:00 PST -> 03:00 PDT
  // At 2026-03-08T12:00:00Z (05:00 PDT), next midnight PT is 2026-03-09T07:00:00Z (PDT = UTC-7)
  assert.equal(
    new Date(getNextMidnightPacificMs(Date.parse('2026-03-08T12:00:00Z'))).toISOString(),
    '2026-03-09T07:00:00.000Z'
  );
  // Before spring forward at 2026-03-08T05:00:00Z (2026-03-07 21:00 PST), next midnight PT is 2026-03-08T08:00:00Z (PST = UTC-8)
  assert.equal(
    new Date(getNextMidnightPacificMs(Date.parse('2026-03-08T05:00:00Z'))).toISOString(),
    '2026-03-08T08:00:00.000Z'
  );
  // Fall back: 2026-11-01 clocks fall back 02:00 PDT -> 01:00 PST
  // At 2026-11-01T15:00:00Z (07:00 PST), next midnight PT is 2026-11-02T08:00:00Z (PST = UTC-8)
  assert.equal(
    new Date(getNextMidnightPacificMs(Date.parse('2026-11-01T15:00:00Z'))).toISOString(),
    '2026-11-02T08:00:00.000Z'
  );

  // RESOURCE_EXHAUSTED without numeric status is still detected as rate limit
  const gRpcErr = Object.assign(new Error('RESOURCE_EXHAUSTED: daily quota reached'), { code: 'RESOURCE_EXHAUSTED' });
  assert.equal(isRateLimitError(gRpcErr), true);
  assert.equal(isKeyRateLimitError(gRpcErr), true);

  // Per-minute default 60s skip when no retry delay given
  {
    let fakeNow = Date.parse('2026-01-15T18:00:00Z');
    let backupCalls = 0;
    let should429 = true;
    const client = createFailoverGenAIClient({
      now: () => fakeNow,
      primaryClient: {
        models: { async generateContent() { throw new ApiError({ status: 429, message: 'vertex refused' }); } },
      },
      backupClient: {
        models: {
          async generateContent() {
            backupCalls += 1;
            if (should429) throw makeRateLimitError({ kind: 'minute' });
            return { text: '{"ok":true}' };
          },
        },
      },
    });

    await assert.rejects(
      () => client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
      (err) => err.code === 'CAREFUL_PAUSED'
    );
    assert.equal(backupCalls, 1);
    assert.equal(client.getCarefulMode(), 'paused');

    // 59s later -> still skipped immediately with 0 calls
    fakeNow += 59_000;
    should429 = false;
    await assert.rejects(
      () => client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
      (err) => err.code === 'CAREFUL_PAUSED'
    );
    assert.equal(backupCalls, 1);

    // 60s later -> resumes
    fakeNow += 1_000;
    assert.deepEqual(
      await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
      { text: '{"ok":true}' }
    );
    assert.equal(backupCalls, 2);
  }

  // Per-minute with explicit retryDelay (12s)
  {
    let fakeNow = Date.parse('2026-01-15T18:00:00Z');
    let backupCalls = 0;
    let should429 = true;
    const client = createFailoverGenAIClient({
      now: () => fakeNow,
      primaryClient: {
        models: { async generateContent() { throw new ApiError({ status: 429, message: 'vertex refused' }); } },
      },
      backupClient: {
        models: {
          async generateContent() {
            backupCalls += 1;
            if (should429) throw makeRateLimitError({ kind: 'minute', retryDelay: '12s' });
            return { text: '{"ok":true}' };
          },
        },
      },
    });

    await assert.rejects(() =>
      client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE })
    );
    fakeNow += 11_999;
    should429 = false;
    await assert.rejects(() =>
      client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE })
    );
    assert.equal(backupCalls, 1);
    fakeNow += 1;
    await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE });
    assert.equal(backupCalls, 2);
  }

  // Per-day limit (text says daily, no quotaId) -> skips until LA midnight, /api/analyze returns quick reading cleanly
  {
    let fakeNow = Date.parse('2026-07-15T18:00:00Z'); // PDT (UTC-7) -> midnight is 2026-07-16T07:00:00Z
    let backupCalls = 0;
    let dayLimited = true;
    const client = createFailoverGenAIClient({
      now: () => fakeNow,
      primaryClient: {
        models: {
          async generateContent(req) {
            if (req.model === 'gemini-4-hydrogen') {
              throw new ApiError({ status: 429, message: 'vertex refused hydrogen' });
            }
            const prompt = JSON.stringify(req.contents || []);
            if (prompt.includes('untrusted_candidate_items_json')) return { text: VALID_PORTION_JSON };
            return { text: VALID_FIND_JSON };
          },
        },
      },
      backupClient: {
        models: {
          async generateContent() {
            backupCalls += 1;
            if (dayLimited) {
              throw Object.assign(new Error('RESOURCE_EXHAUSTED: You exceeded your daily limit'), {
                code: 'RESOURCE_EXHAUSTED',
              });
            }
            return { text: VALID_CAREFUL_JSON };
          },
        },
      },
    });

    const baseUrl = await startServer(t, {
      config: loadConfig({
        GOOGLE_GENAI_USE_VERTEXAI: 'true',
        GOOGLE_CLOUD_PROJECT: 'demo-proj',
        GEMINI_BACKUP_API_KEY: 'fake-backup-key',
        GEMINI_FALLBACK_MODEL: 'none',
      }),
      aiClient: client,
      now: () => fakeNow,
      sleep: async () => {},
    });

    // 1st photo: backup hits daily limit -> HTTP 200 quick reading, checkedByHydrogen: false, no limit text
    const r1 = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'X-Device-Id': '11111111-1111-4111-8111-111111111111' },
      body: makePhotoForm(Buffer.concat([TINY_JPEG, Buffer.from([1])])),
    });
    assert.equal(r1.status, 200);
    const t1 = await r1.text();
    const b1 = JSON.parse(t1);
    assert.equal(b1.checkedByHydrogen, false);
    assert.equal(b1.checked, false);
    assert.equal(b1.items.length, 1);
    assert.equal(/limit|quota|exhausted/i.test(t1), false);
    assert.equal(backupCalls, 1);

    // Health reports careful: 'paused' without key or limit details
    const h1 = await (await fetch(`${baseUrl}/api/health`)).json();
    assert.equal(h1.backupConfigured, true);
    assert.equal(h1.careful, 'paused');
    assert.equal(h1.limitActive, false);

    // 2nd photo 1 second before midnight PDT -> backup NOT called at all
    fakeNow = Date.parse('2026-07-16T06:59:59Z');
    dayLimited = false;
    const r2 = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'X-Device-Id': '11111111-1111-4111-8111-111111111111' },
      body: makePhotoForm(Buffer.concat([TINY_JPEG, Buffer.from([2])])),
    });
    assert.equal(r2.status, 200);
    const b2 = await r2.json();
    assert.equal(b2.checkedByHydrogen, false);
    assert.equal(backupCalls, 1);

    // After midnight PDT -> backup resumes and checks photo!
    fakeNow = Date.parse('2026-07-16T07:00:01Z');
    const r3 = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'X-Device-Id': '11111111-1111-4111-8111-111111111111' },
      body: makePhotoForm(Buffer.concat([TINY_JPEG, Buffer.from([3])])),
    });
    assert.equal(r3.status, 200);
    const b3 = await r3.json();
    assert.equal(b3.checkedByHydrogen, true);
    assert.equal(backupCalls, 2);
  }
});

test('Rule 4: spare key takes over permanently on invalid/revoked/expired/disabled key, NEVER on rate limits', async () => {
  const backupSecret = 'FAKE_BACKUP_SECRET_KEY_AAA';
  const spareSecret = 'FAKE_SPARE_SECRET_KEY_BBB';

  const deadErrors = [
    Object.assign(new Error('API_KEY_INVALID: API key not valid.'), { status: 400 }),
    Object.assign(new Error('Unauthorized'), { status: 401 }),
    Object.assign(new Error('PERMISSION_DENIED: caller does not have permission'), { status: 403 }),
    Object.assign(new Error('SERVICE_DISABLED: Generative Language API has not been used'), { status: 403 }),
  ];

  for (const deadErr of deadErrors) {
    assert.equal(isBackupKeyDeadError(deadErr), true, `Expected dead error: ${deadErr.message}`);
    let backupCalls = 0;
    let spareCalls = 0;
    const client = createFailoverGenAIClient({
      primaryClient: {
        models: { async generateContent() { throw new ApiError({ status: 429, message: 'vertex refused' }); } },
      },
      backupClient: {
        models: {
          async generateContent() {
            backupCalls += 1;
            throw deadErr;
          },
        },
      },
      spareClient: {
        models: {
          async generateContent() {
            spareCalls += 1;
            return { text: '{"from":"spare"}' };
          },
        },
      },
      secrets: [backupSecret, spareSecret],
    });

    // First call hits backup -> dead -> switches permanently to spare and succeeds
    const r1 = await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE });
    assert.deepEqual(r1, { text: '{"from":"spare"}' });
    assert.equal(backupCalls, 1);
    assert.equal(spareCalls, 1);

    // Second call goes straight to spare (backup NEVER called again)
    const r2 = await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE });
    assert.deepEqual(r2, { text: '{"from":"spare"}' });
    assert.equal(backupCalls, 1);
    assert.equal(spareCalls, 2);
  }

  // Rate/quota errors, plain 400, and 503 MUST NEVER trigger spare key
  const nonSwitchErrors = [
    makeRateLimitError({ kind: 'minute', retryDelay: '30s' }),
    makeRateLimitError({ kind: 'day' }),
    Object.assign(new Error('RESOURCE_EXHAUSTED: quota exceeded'), { code: 'RESOURCE_EXHAUSTED' }),
    Object.assign(new Error('PERMISSION_DENIED: quota exceeded for PerDay'), { status: 403 }),
    new ApiError({ status: 400, message: 'Invalid JSON schema' }),
    new ApiError({ status: 503, message: 'Temporarily unavailable' }),
  ];

  for (const err of nonSwitchErrors) {
    assert.equal(isBackupKeyDeadError(err), false, `Must NOT switch to spare for: ${err.message}`);
    let spareCalls = 0;
    const client = createFailoverGenAIClient({
      primaryClient: {
        models: { async generateContent() { throw new ApiError({ status: 429, message: 'vertex refused' }); } },
      },
      backupClient: {
        models: {
          async generateContent() {
            throw err;
          },
        },
      },
      spareClient: {
        models: {
          async generateContent() {
            spareCalls += 1;
            return { text: '{"from":"spare"}' };
          },
        },
      },
      secrets: [backupSecret, spareSecret],
    });
    await assert.rejects(() =>
      client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE })
    );
    assert.equal(spareCalls, 0, `Spare key was illegally called for: ${err.message}`);
  }

  // Neither secret ever leaks when both backup and spare fail
  {
    const client = createFailoverGenAIClient({
      primaryClient: null,
      backupClient: {
        models: {
          async generateContent() {
            throw Object.assign(new Error(`API_KEY_INVALID key=${backupSecret}`), { status: 400 });
          },
        },
      },
      spareClient: {
        models: {
          async generateContent() {
            throw Object.assign(new Error(`bad spare key=${spareSecret}`), { status: 503 });
          },
        },
      },
      secrets: [backupSecret, spareSecret],
    });
    await assert.rejects(
      () => client.models.generateContent({ model: 'gemini-3.1-flash-lite' }),
      (err) => !err.message.includes(backupSecret) && !err.message.includes(spareSecret)
    );
  }
});

test('Rule 5: prepaid credit depletion or billing off fails over to free spare key and retries paid first key after 1 hour; plain rate/daily limits never switch', async (t) => {
  const billingErrors = [
    Object.assign(new Error('Payment required'), { status: 402 }),
    Object.assign(new Error('BILLING_DISABLED: Billing must be enabled'), { status: 400 }),
    Object.assign(new Error('Prepaid credits depleted for account'), { status: 403 }),
    Object.assign(new Error('Prepayment balance exhausted'), { status: 429 }),
    Object.assign(new Error('Your credits have been exhausted'), { status: 429 }),
    Object.assign(new Error('Payment required to continue'), { status: 403 }),
    Object.assign(new Error('BILLING_NOT_ACTIVE'), { status: 400 }),
  ];

  for (const bErr of billingErrors) {
    assert.equal(isBackupKeyBillingError(bErr), true, `Expected billing error: ${bErr.message}`);
    assert.equal(isBackupKeyDeadError(bErr), false, `Billing error must NOT mark key permanently dead: ${bErr.message}`);
  }

  // Plain rate/daily limits, plain 400/403/503, and abort must NOT be treated as billing errors
  const nonBillingErrors = [
    makeRateLimitError({ kind: 'minute', retryDelay: '30s' }),
    makeRateLimitError({ kind: 'day' }),
    Object.assign(new Error('RESOURCE_EXHAUSTED: quota exceeded'), { code: 'RESOURCE_EXHAUSTED' }),
    Object.assign(new Error('Invalid JSON schema'), { status: 400 }),
    Object.assign(new Error('PERMISSION_DENIED: caller lacks role'), { status: 403 }),
    Object.assign(new Error('Service unavailable'), { status: 503 }),
    Object.assign(new Error('aborted'), { name: 'AbortError' }),
  ];

  for (const err of nonBillingErrors) {
    assert.equal(isBackupKeyBillingError(err), false, `Must NOT treat as billing error: ${err.message}`);
  }

  // 1-hour bypass window + recovery + independent spare rate-limit pause
  {
    let fakeNow = Date.parse('2026-08-01T10:00:00Z');
    let backupCalls = 0;
    let spareCalls = 0;
    let backupOutOfCredits = true;
    let spareRateLimited = false;

    const client = createFailoverGenAIClient({
      now: () => fakeNow,
      primaryClient: {
        models: { async generateContent() { throw new ApiError({ status: 429, message: 'vertex refused' }); } },
      },
      backupClient: {
        models: {
          async generateContent() {
            backupCalls += 1;
            if (backupOutOfCredits) {
              throw Object.assign(new Error('Prepaid credits depleted'), { status: 402 });
            }
            return { text: '{"from":"paid-backup"}' };
          },
        },
      },
      spareClient: {
        models: {
          async generateContent() {
            spareCalls += 1;
            if (spareRateLimited) {
              throw makeRateLimitError({ kind: 'day' });
            }
            return { text: '{"from":"free-spare"}' };
          },
        },
      },
    });

    // 1. Paid first key returns 402 -> immediately fails over to free spare key
    assert.deepEqual(
      await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
      { text: '{"from":"free-spare"}' }
    );
    assert.equal(backupCalls, 1);
    assert.equal(spareCalls, 1);

    // 2. Inside 1-hour window -> goes straight to spare without calling paid first key
    fakeNow += BACKUP_KEY_BILLING_RETRY_MS - 1;
    assert.deepEqual(
      await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
      { text: '{"from":"free-spare"}' }
    );
    assert.equal(backupCalls, 1);
    assert.equal(spareCalls, 2);

    // 3. After 1 hour -> tries paid first key again; still depleted -> bypasses for another 1 hour
    fakeNow += 1;
    assert.deepEqual(
      await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
      { text: '{"from":"free-spare"}' }
    );
    assert.equal(backupCalls, 2);
    assert.equal(spareCalls, 3);

    // 4. Spare hits daily limit -> paused inside the 1-hour window, does NOT block retrying paid key after 1 hour
    spareRateLimited = true;
    await assert.rejects(
      () => client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
      (err) => err.code === 'CAREFUL_PAUSED'
    );
    assert.equal(backupCalls, 2);
    assert.equal(spareCalls, 4);

    // 5. After another 1 hour -> paid first key is tried again and succeeds even while spare is paused
    fakeNow += BACKUP_KEY_BILLING_RETRY_MS;
    backupOutOfCredits = false;
    assert.deepEqual(
      await client.models.generateContent({ model: 'gemini-4-hydrogen', purpose: CAREFUL_PHOTO_PURPOSE }),
      { text: '{"from":"paid-backup"}' }
    );
    assert.equal(backupCalls, 3);
    assert.equal(spareCalls, 4);
  }

  // When neither key works, /api/analyze keeps the quick reading silently with no secret leak
  {
    const paidSecret = 'FAKE_PAID_KEY_999';
    const freeSecret = 'FAKE_FREE_KEY_888';
    const client = createFailoverGenAIClient({
      primaryClient: {
        models: {
          async generateContent(req) {
            if (req.model === 'gemini-4-hydrogen') {
              throw new ApiError({ status: 429, message: 'vertex refused hydrogen' });
            }
            const prompt = JSON.stringify(req.contents || []);
            if (prompt.includes('untrusted_candidate_items_json')) return { text: VALID_PORTION_JSON };
            return { text: VALID_FIND_JSON };
          },
        },
      },
      backupClient: {
        models: {
          async generateContent() {
            throw Object.assign(new Error(`Billing disabled key=${paidSecret}`), { status: 402 });
          },
        },
      },
      spareClient: {
        models: {
          async generateContent() {
            throw Object.assign(new Error(`Service down key=${freeSecret}`), { status: 503 });
          },
        },
      },
      secrets: [paidSecret, freeSecret],
    });

    const baseUrl = await startServer(t, {
      config: loadConfig({
        GOOGLE_GENAI_USE_VERTEXAI: 'true',
        GOOGLE_CLOUD_PROJECT: 'demo-proj',
        GEMINI_BACKUP_API_KEY: paidSecret,
        GEMINI_SPARE_API_KEY: freeSecret,
        GEMINI_FALLBACK_MODEL: 'none',
      }),
      aiClient: client,
      sleep: async () => {},
    });

    const res = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'X-Device-Id': '44444444-4444-4444-8444-444444444444' },
      body: makePhotoForm(Buffer.concat([TINY_JPEG, Buffer.from([9])])),
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    const parsed = JSON.parse(raw);
    assert.equal(parsed.checked, false);
    assert.equal(parsed.checkedByHydrogen, false);
    assert.equal(parsed.items.length, 1);
    assert.equal(raw.includes(paidSecret), false);
    assert.equal(raw.includes(freeSecret), false);
  }
});

test('Rule 6: /api/health reports freeGeminiConfigured and lastResort accurately across key combinations', async (t) => {
  const cases = [
    { env: {}, expectedBackup: false, expectedFree: false, expectedLastResort: false },
    { env: { GEMINI_BACKUP_API_KEY: 'paid-key' }, expectedBackup: true, expectedFree: false, expectedLastResort: false },
    { env: { GEMINI_BACKUP_API_KEY: 'paid-key', GEMINI_SPARE_API_KEY: 'free-spare' }, expectedBackup: true, expectedFree: true, expectedLastResort: false },
    { env: { GEMINI_BACKUP_API_KEY: 'free-first', GEMINI_BACKUP_KEY_IS_FREE: 'true' }, expectedBackup: true, expectedFree: true, expectedLastResort: false },
    { env: { GEMINI_LAST_RESORT_API_KEY: 'free-last-resort' }, expectedBackup: false, expectedFree: true, expectedLastResort: true },
  ];

  for (const tc of cases) {
    const baseUrl = await startServer(t, { config: loadConfig(tc.env) });
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.backupConfigured, tc.expectedBackup);
    assert.equal(body.freeGeminiConfigured, tc.expectedFree);
    assert.equal(body.lastResort, tc.expectedLastResort);
  }
});
