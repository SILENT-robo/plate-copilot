import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { MediaResolution, ThinkingLevel } from '@google/genai';
import { analyzeTrayPhoto } from '../src/analyze.js';
import { createApp } from '../src/app.js';
import {
  DEFAULT_FIND_MODEL,
  DEFAULT_PORTION_MODEL,
  loadConfig,
} from '../src/config.js';
import {
  createGeminiAnalyzer,
  FIND_SCHEMA,
  PORTION_SCHEMA,
} from '../src/gemini.js';
import { validateSingleToolCall } from '../src/commandValidate.js';
import { getDefaultDishCatalog } from '../src/dishes.js';

const TINY_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010101004800480000ffc0000b080001000101011100ffda0008010100003f00ffd9',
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

function buildPhotoForm(buffer = TINY_JPEG, filename = 'tray.jpg', hints = null) {
  const form = new FormData();
  form.append('photo', new Blob([buffer], { type: 'image/jpeg' }), filename);
  if (hints) {
    form.append('hints', JSON.stringify(hints));
  }
  return form;
}

// ---------------------------------------------------------------------------
// Job 1: FIND on Flash-Lite HIGH + PORTION on Hydrogen LOW with 14s fallback
// ---------------------------------------------------------------------------

test('Job 1: DEFAULT_PORTION_MODEL is gemini-4-hydrogen and DEFAULT_FIND_MODEL is gemini-3.1-flash-lite', () => {
  assert.equal(DEFAULT_FIND_MODEL, 'gemini-3.1-flash-lite');
  assert.equal(DEFAULT_PORTION_MODEL, 'gemini-4-hydrogen');
  const cfg = loadConfig({});
  assert.equal(cfg.findModel, 'gemini-3.1-flash-lite');
  assert.equal(cfg.portionModel, 'gemini-4-hydrogen');
});

test('Job 1: findFood uses Flash-Lite HIGH without menu hints; estimatePortions uses Flash-Lite MINIMAL; readPhotoCareful uses Hydrogen LOW with 25s timeout and box_2d', async () => {
  const captured = [];
  const analyzer = createGeminiAnalyzer({
    findModel: DEFAULT_FIND_MODEL,
    portionModel: DEFAULT_PORTION_MODEL,
    aiClient: {
      models: {
        async generateContent(req) {
          captured.push(req);
          return { text: '{"scan":{"trayCompartments":"dal","besideTheTray":"none"},"items":[]}' };
        },
      },
    },
  });

  await analyzer.findFood({
    imageBase64: TINY_JPEG.toString('base64'),
    mimeType: 'image/jpeg',
    hints: ['Lobia dry subzi'],
  });

  const findReq = captured[0];
  assert.equal(findReq.model, 'gemini-3.1-flash-lite');
  assert.equal(findReq.config.thinkingConfig.thinkingLevel, ThinkingLevel.MINIMAL);
  assert.equal(findReq.config.mediaResolution, MediaResolution.MEDIA_RESOLUTION_HIGH);
  assert.equal(findReq.config.responseSchema, FIND_SCHEMA);
  assert.equal(findReq.contents[0].parts[1].text.includes('Lobia dry subzi'), false);

  await analyzer.estimatePortions({
    imageBase64: TINY_JPEG.toString('base64'),
    mimeType: 'image/jpeg',
    findItems: [{ item: 'Aloo sabzi', count: 1, confidence: 'medium' }],
    hints: ['Lobia dry subzi', 'Beetroot poriyal'],
  });

  const portionReq = captured[1];
  assert.equal(portionReq.model, 'gemini-3.1-flash-lite');
  assert.equal(portionReq.config.thinkingConfig.thinkingLevel, ThinkingLevel.MINIMAL);
  assert.equal(portionReq.config.responseSchema, PORTION_SCHEMA);

  const itemProps = PORTION_SCHEMA.properties.items.items.properties;
  assert.ok(itemProps.box_2d, 'PORTION_SCHEMA must include optional box_2d');
  assert.ok(itemProps.appearance, 'PORTION_SCHEMA must include optional appearance');
  assert.equal(PORTION_SCHEMA.properties.items.items.required.includes('box_2d'), false);
  assert.equal(PORTION_SCHEMA.properties.items.items.required.includes('appearance'), false);

  const sys = portionReq.config.systemInstruction;
  const promptText = portionReq.contents[0].parts[1].text;
  assert.match(sys, /look at the picture itself first/i);
  assert.match(sys, /not trust/i);
  assert.match(sys, /rename/i);
  assert.match(sys, /remove|omit/i);
  assert.match(sys, /beside the tray|drinks|fruit/i);
  assert.match(sys, /box_2d/i);
  assert.match(promptText, /look at the picture itself first/i);

  await analyzer.readPhotoCareful({
    imageBase64: TINY_JPEG.toString('base64'),
    mimeType: 'image/jpeg',
    hints: ['Lobia dry subzi', 'Beetroot poriyal'],
  });
  const carefulReq = captured[2];
  assert.equal(carefulReq.model, 'gemini-4-hydrogen');
  assert.equal(carefulReq.config.thinkingConfig.thinkingLevel, ThinkingLevel.LOW);
  assert.equal(carefulReq.config.mediaResolution, MediaResolution.MEDIA_RESOLUTION_HIGH);
  assert.equal(carefulReq.config.httpOptions.timeout, 25_000);
});

test('Job 1: analyzeTrayPhoto lets Hydrogen keep, rename, remove, add missed items with box_2d, and keeps menu-name code rule', async () => {
  const result = await analyzeTrayPhoto({
    imageBuffer: TINY_JPEG,
    mimeType: 'image/jpeg',
    hints: ['Lobia dry subzi', 'Beetroot poriyal', 'Chapati'],
    analyzer: {
      async findFood() {
        return JSON.stringify({
          items: [
            { item: 'Aloo sabzi', appearance: 'reddish sabzi', count: 1, confidence: 'medium', box_2d: [100, 100, 300, 300] },
            { item: 'Napkin bit', appearance: 'white paper', count: 1, confidence: 'low', box_2d: [700, 700, 800, 800] },
            { item: 'Puri', appearance: 'large oval puffed flatbread', count: 2, confidence: 'medium', box_2d: [300, 300, 600, 600] },
          ],
        });
      },
      async estimatePortions() {
        return JSON.stringify({
          items: [
            // Visually renamed Aloo sabzi -> Beetroot sabzi, tries bad menuMatch Lobia dry subzi -> REJECTED!
            {
              item: 'Beetroot sabzi',
              appearance: 'bright magenta-red diced dry vegetable',
              menuMatch: 'Lobia dry subzi',
              count: 1,
              grams: 120,
              low: 90,
              high: 150,
              kcalPer100g: 95,
              proteinPer100g: 2.2,
              carbsPer100g: 12,
              fatPer100g: 4.5,
              confidence: 'high',
              box_2d: [110, 110, 310, 310],
            },
            // Visually renamed Puri -> Bhatura
            {
              item: 'Bhatura',
              appearance: 'large oval puffed fried flatbread',
              count: 2,
              grams: 140,
              low: 120,
              high: 160,
              kcalPer100g: 320,
              proteinPer100g: 7,
              carbsPer100g: 45,
              fatPer100g: 12,
              confidence: 'high',
              box_2d: [305, 305, 595, 595],
            },
            // Missed drink beside tray added with box_2d
            {
              item: 'Tea',
              appearance: 'steel cup of milky tea beside tray',
              count: 1,
              grams: 150,
              low: 120,
              high: 180,
              kcalPer100g: 55,
              proteinPer100g: 2,
              carbsPer100g: 7,
              fatPer100g: 2,
              confidence: 'high',
              box_2d: [50, 750, 220, 920],
            },
            // Napkin bit intentionally omitted (removed)
          ],
        });
      },
    },
  });

  const names = result.items.map((i) => i.item);
  assert.deepEqual(names, ['Beetroot sabzi', 'Bhatura', 'Tea']);
  assert.equal(names.includes('Napkin bit'), false);
  assert.equal(names.includes('Lobia dry subzi'), false);
  assert.deepEqual(result.items[0].box_2d, [110, 110, 310, 310]);
  assert.deepEqual(result.items[2].box_2d, [50, 750, 220, 920]);
  assert.ok(result.items[2].labelPos);

  // Matching menu name (Beetroot sabzi -> Beetroot poriyal) IS still allowed
  const matchedResult = await analyzeTrayPhoto({
    imageBuffer: TINY_JPEG,
    mimeType: 'image/jpeg',
    hints: ['Beetroot poriyal'],
    analyzer: {
      async findFood() {
        return JSON.stringify({
          items: [{ item: 'Aloo sabzi', appearance: 'red vegetable', count: 1, confidence: 'medium' }],
        });
      },
      async estimatePortions() {
        return JSON.stringify({
          items: [
            {
              item: 'Beetroot sabzi',
              appearance: 'bright magenta-red grated dry vegetable',
              menuMatch: 'Beetroot poriyal',
              count: 1,
              grams: 110,
              low: 80,
              high: 140,
              kcalPer100g: 95,
              proteinPer100g: 2,
              carbsPer100g: 12,
              fatPer100g: 4,
              confidence: 'high',
            },
          ],
        });
      },
    },
  });
  assert.equal(matchedResult.items[0].item, 'Beetroot poriyal');
});

test('Job 1: Hydrogen CAREFUL cooldown skips Hydrogen for 5 minutes after 3 consecutive failures (error, quota, empty, timeout)', async () => {
  let fakeNow = 1_000_000;
  let hydrogenCalls = 0;
  let hydrogenMode = '503';

  const analyzer = createGeminiAnalyzer({
    findModel: DEFAULT_FIND_MODEL,
    portionModel: DEFAULT_PORTION_MODEL,
    now: () => fakeNow,
    carefulPhotoTimeoutMs: 40,
    aiClient: {
      models: {
        async generateContent(req) {
          if (req.model === 'gemini-4-hydrogen') {
            hydrogenCalls += 1;
            if (hydrogenMode === '503') {
              const err = new Error('overloaded');
              err.status = 503;
              throw err;
            }
            if (hydrogenMode === '429') {
              const err = new Error('quota exceeded');
              err.status = 429;
              throw err;
            }
            if (hydrogenMode === 'empty') {
              return { text: '' };
            }
            if (hydrogenMode === 'timeout') {
              return new Promise(() => {});
            }
            return { text: '{"items":[{"from":"hydrogen"}]}' };
          }
          assert.equal(req.model, 'gemini-3.1-flash-lite');
          assert.equal(req.config.thinkingConfig.thinkingLevel, ThinkingLevel.MINIMAL);
          return { text: '{"items":[{"from":"flash-lite"}]}' };
        },
      },
    },
  });

  // 1) 503 -> throws (1 fail)
  hydrogenMode = '503';
  await assert.rejects(() => analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }));
  assert.equal(hydrogenCalls, 1);

  // 2) 500 -> throws (2 fails)
  hydrogenMode = '503';
  await assert.rejects(() => analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }));
  assert.equal(hydrogenCalls, 2);

  // 3) Success resets streak!
  hydrogenMode = 'ok';
  assert.equal(await analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }), '{"items":[{"from":"hydrogen"}]}');
  assert.equal(hydrogenCalls, 3);

  // 4) 3 consecutive non-429 failures (empty, timeout, 503) trip breaker for 5 minutes
  hydrogenMode = 'empty';
  await assert.rejects(() => analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }));
  hydrogenMode = 'timeout';
  await assert.rejects(() => analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }));
  hydrogenMode = '503';
  await assert.rejects(() => analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }));
  assert.equal(hydrogenCalls, 6);

  // Within 5 minutes, Hydrogen is skipped completely
  hydrogenMode = 'ok';
  fakeNow += 5 * 60 * 1000 - 1_000;
  await assert.rejects(
    () => analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }),
    (err) => err.code === 'CAREFUL_COOLDOWN'
  );
  assert.equal(hydrogenCalls, 6);

  // After 5 minutes, Hydrogen is tried again and recovers
  fakeNow += 1_001;
  assert.equal(await analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }), '{"items":[{"from":"hydrogen"}]}');
  assert.equal(hydrogenCalls, 7);

  // Caller abort does NOT increment failure count or call Hydrogen
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () => analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg', signal: ac.signal }),
    (err) => err.name === 'AbortError'
  );
  assert.equal(hydrogenCalls, 7);
});

// ---------------------------------------------------------------------------
// Job 2: 2-minute in-memory analyze cache keyed by deviceId + requestId
// ---------------------------------------------------------------------------

test('Job 2: /api/analyze caches finished result for 2 minutes under deviceId + requestId and skips rate limit on retry', async (t) => {
  let fakeNow = 10_000_000;
  let geminiCalls = 0;
  let fastStep = 0;

  const baseUrl = await startTestServer(t, {
    config: loadConfig({
      GEMINI_API_KEY: 'test-key',
      RATE_LIMIT_DEVICE_PER_MIN: '1',
      RATE_LIMIT_DEVICE_PER_DAY: '5',
      RATE_LIMIT_IP_PER_MIN: '10',
      RATE_LIMIT_IP_PER_DAY: '50',
    }),
    now: () => fakeNow,
    aiClient: {
      models: {
        async generateContent(req) {
          geminiCalls += 1;
          if (req.model === 'gemini-4-hydrogen') {
            await new Promise((r) => setTimeout(r, 20));
            return {
              text: JSON.stringify({
                scan: { trayCompartments: 'chapati', besideTheTray: 'none' },
                items: [
                  {
                    appearance: 'round flatbreads',
                    item: 'Chapati',
                    count: 2,
                    grams: 80,
                    low: 70,
                    high: 90,
                    kcalPer100g: 300,
                    proteinPer100g: 10,
                    carbsPer100g: 53.3,
                    fatPer100g: 4.4,
                    confidence: 'high',
                  },
                ],
              }),
            };
          }
          fastStep += 1;
          if (fastStep % 2 === 1) {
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
                  grams: 80,
                  low: 70,
                  high: 90,
                  kcalPer100g: 300,
                  proteinPer100g: 10,
                  carbsPer100g: 53.3,
                  fatPer100g: 4.4,
                  confidence: 'high',
                },
              ],
            }),
          };
        },
      },
    },
  });

  const deviceA = crypto.randomUUID();
  const deviceB = crypto.randomUUID();
  const reqId = `req-${crypto.randomUUID()}`;

  // 1st call: streamed NDJSON runs FAST (2 calls) + CAREFUL (1 call) = 3 Gemini calls
  const r1 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: {
      Accept: 'application/x-ndjson',
      'X-Device-Id': deviceA,
      'X-Request-Id': reqId,
    },
    body: buildPhotoForm(),
  });
  assert.equal(r1.status, 200);
  const r1Lines = (await r1.text()).trim().split('\n').map((l) => JSON.parse(l));
  const r1Data = r1Lines.find((e) => e.type === 'result')?.data;
  const callsAfterFirst = geminiCalls;
  assert.equal(callsAfterFirst, 3);
  assert.equal(r1Data.items[0].item, 'Chapati');
  assert.equal(r1Data.checked, true);

  // 2nd call: non-streaming retry with SAME deviceA + reqId returns cached result with 0 new Gemini calls
  const r2 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'X-Device-Id': deviceA,
      'X-Request-Id': reqId,
    },
    body: buildPhotoForm(),
  });
  assert.equal(r2.status, 200);
  assert.deepEqual(await r2.json(), r1Data);
  assert.equal(geminiCalls, callsAfterFirst);

  // Different device with SAME reqId MUST NOT get deviceA's result
  const r3 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'X-Device-Id': deviceB,
      'X-Request-Id': reqId,
    },
    body: buildPhotoForm(),
  });
  assert.equal(r3.status, 200);
  assert.ok(geminiCalls > callsAfterFirst);
  const callsAfterOtherDevice = geminiCalls;

  // After 2 minutes, cache expires and Gemini is called again
  fakeNow += 2 * 60 * 1000 + 1;
  const r4 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'X-Device-Id': deviceA,
      'X-Request-Id': reqId,
    },
    body: buildPhotoForm(),
  });
  assert.equal(r4.status, 200);
  assert.ok(geminiCalls > callsAfterOtherDevice);
});

// ---------------------------------------------------------------------------
// Job 4: Server calorie floor refusal ("I can't go below 1,500 kcal a day.")
// ---------------------------------------------------------------------------

test('Job 4: /api/command returns calorie_floor cantDo for < 1,500 kcal target requests while keeping validateSingleToolCall strict', async (t) => {
  const dishCatalog = getDefaultDishCatalog();
  assert.equal(validateSingleToolCall('set_goal', { kcal: 900 }, { dishCatalog }), null);

  let nextResponse = null;
  const baseUrl = await startTestServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'test-key' }),
    aiClient: {
      models: {
        async generateContent() {
          return nextResponse;
        },
      },
    },
  });

  for (const response of [
    { functionCalls: [{ name: 'set_goal', args: { kcal: 800 } }] },
    { functionCalls: [{ name: 'cant_do', args: { category: 'calorie_floor' } }] },
    { functionCalls: [{ name: 'cant_do', args: { category: 'unsupported' } }] },
  ]) {
    nextResponse = response;
    const res = await fetch(`${baseUrl}/api/command`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'set my target to 800 kcal' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.cantDo?.category, 'calorie_floor');
    assert.equal(body.cantDo?.heading, "I can't go below 1,500 kcal a day.");
    assert.equal(body.cantDo?.nearest?.label, 'See your targets');
    assert.equal(body.cantDo?.nearest?.page, 'you');
  }
});
