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
  CAREFUL_PHOTO_SCHEMA,
  CAREFUL_PHOTO_TIMEOUT_MS,
  createGeminiAnalyzer,
} from '../src/gemini.js';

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

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('2a: CAREFUL runs independently on gemini-4-hydrogen LOW HIGH-res with 25s timeout and alternatives/menuMatch/box_2d schema', async () => {
  assert.equal(CAREFUL_PHOTO_TIMEOUT_MS, 25_000);
  assert.ok(CAREFUL_PHOTO_SCHEMA?.properties?.scan);
  assert.ok(CAREFUL_PHOTO_SCHEMA?.properties?.items?.items?.properties?.alternatives);
  assert.equal(CAREFUL_PHOTO_SCHEMA.properties.items.items.properties.alternatives.maxItems, '3');
  assert.equal(CAREFUL_PHOTO_SCHEMA.properties.items.items.properties.menuMatch.nullable, true);
  assert.ok(CAREFUL_PHOTO_SCHEMA.properties.items.items.properties.box_2d);

  const captured = [];
  const analyzer = createGeminiAnalyzer({
    findModel: DEFAULT_FIND_MODEL,
    portionModel: DEFAULT_PORTION_MODEL,
    aiClient: {
      models: {
        async generateContent(req) {
          captured.push(req);
          if (req.model === 'gemini-4-hydrogen') {
            return {
              text: JSON.stringify({
                scan: { trayCompartments: 'beetroot sabzi, chapati', besideTheTray: 'none' },
                items: [
                  {
                    appearance: 'bright magenta-red diced dry vegetable',
                    item: 'Beetroot sabzi',
                    menuMatch: null,
                    alternatives: ['Carrot sabzi', 'Tomato chutney', 'Red cabbage fry', 'Extra ignored'],
                    count: 1,
                    grams: 120,
                    low: 90,
                    high: 150,
                    kcalPer100g: 95,
                    proteinPer100g: 2.2,
                    carbsPer100g: 12,
                    fatPer100g: 4.5,
                    confidence: 'high',
                    box_2d: [120, 120, 320, 340],
                  },
                ],
              }),
            };
          }
          return {
            text: JSON.stringify({
              scan: { trayCompartments: 'lobia, chapati', besideTheTray: 'none' },
              items: [{ appearance: 'reddish sabzi', item: 'Lobia', count: 1, confidence: 'medium' }],
            }),
          };
        },
      },
    },
  });

  // FAST estimatePortions runs on gemini-3.1-flash-lite MINIMAL
  await analyzer.estimatePortions({
    imageBase64: TINY_JPEG.toString('base64'),
    mimeType: 'image/jpeg',
    findItems: [{ item: 'Lobia', count: 1, confidence: 'medium' }],
    hints: ['Lobia dry subzi'],
  });
  assert.equal(captured[0].model, 'gemini-3.1-flash-lite');
  assert.equal(captured[0].config.thinkingConfig.thinkingLevel, ThinkingLevel.MINIMAL);

  // CAREFUL readPhotoCareful runs on gemini-4-hydrogen LOW with HIGH resolution & 25s timeout, without any fast list
  await analyzer.readPhotoCareful({
    imageBase64: TINY_JPEG.toString('base64'),
    mimeType: 'image/jpeg',
    hints: ['Lobia dry subzi', 'Beetroot poriyal'],
  });
  const carefulReq = captured[1];
  assert.equal(carefulReq.model, 'gemini-4-hydrogen');
  assert.equal(carefulReq.config.thinkingConfig.thinkingLevel, ThinkingLevel.LOW);
  assert.equal(carefulReq.config.mediaResolution, MediaResolution.MEDIA_RESOLUTION_HIGH);
  assert.equal(carefulReq.config.httpOptions.timeout, 25_000);
  assert.equal(carefulReq.config.responseSchema, CAREFUL_PHOTO_SCHEMA);
  const carefulPrompt = carefulReq.contents[0].parts[1].text;
  assert.equal(carefulPrompt.includes('untrusted_candidate_items_json'), false);
  assert.equal(carefulPrompt.includes('untrusted_menu_hints_json'), true);
});

test('2a+2b: parallel start, streamed order finding -> estimating -> draft -> result (checked: true)', async (t) => {
  const findGate = deferred();
  const portionGate = deferred();
  const carefulGate = deferred();
  const started = [];

  const baseUrl = await startTestServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'test-key' }),
    analyzer: {
      findFood() {
        started.push('find');
        return findGate.promise;
      },
      estimatePortions() {
        started.push('portion');
        return portionGate.promise;
      },
      readPhotoCareful() {
        started.push('careful');
        return carefulGate.promise;
      },
    },
  });

  const fetchPromise = fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { Accept: 'application/x-ndjson', 'X-Device-Id': crypto.randomUUID() },
    body: buildPhotoForm(TINY_JPEG, 'plate.jpg', ['Lobia dry subzi', 'Beetroot poriyal']),
  });

  // Wait until both FAST find and CAREFUL start at the same time (before either resolves)
  for (let i = 0; i < 40 && started.length < 2; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(started.includes('find'), 'FAST find must start immediately');
  assert.ok(started.includes('careful'), 'CAREFUL must start immediately in parallel with FAST');

  findGate.resolve(
    JSON.stringify({
      scan: { trayCompartments: 'sabzi', besideTheTray: 'none' },
      items: [{ appearance: 'reddish sabzi', item: 'Lobia', count: 1, confidence: 'medium', box_2d: [100, 100, 300, 300] }],
    })
  );
  for (let i = 0; i < 40 && !started.includes('portion'); i += 1) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(started.includes('portion'), 'FAST portion runs right after FIND without waiting for CAREFUL');

  portionGate.resolve(
    JSON.stringify({
      items: [
        {
          item: 'Lobia',
          count: 1,
          grams: 120,
          low: 90,
          high: 150,
          kcalPer100g: 130,
          proteinPer100g: 7,
          carbsPer100g: 18,
          fatPer100g: 3,
          confidence: 'medium',
          box_2d: [100, 100, 300, 300],
        },
      ],
    })
  );

  // Give server a moment to flush draft before CAREFUL finishes
  await new Promise((r) => setTimeout(r, 25));

  carefulGate.resolve(
    JSON.stringify({
      scan: { trayCompartments: 'beetroot sabzi', besideTheTray: 'none' },
      items: [
        {
          appearance: 'bright magenta-red diced dry vegetable',
          item: 'Beetroot sabzi',
          menuMatch: 'Lobia dry subzi',
          alternatives: ['Carrot sabzi', 'Red cabbage fry', 'Tomato sabzi', 'Extra fourth'],
          count: 1,
          grams: 130,
          low: 100,
          high: 160,
          kcalPer100g: 95,
          proteinPer100g: 2.2,
          carbsPer100g: 12,
          fatPer100g: 4.5,
          confidence: 'high',
          box_2d: [105, 105, 295, 295],
        },
      ],
    })
  );

  const res = await fetchPromise;
  assert.equal(res.status, 200);
  const events = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(
    events.map((e) => e.type),
    ['stage', 'stage', 'draft', 'result']
  );
  assert.equal(events[0].stage, 'finding');
  assert.equal(events[1].stage, 'estimating');
  assert.equal(events[2].data.items[0].item, 'Lobia');
  assert.equal(events[3].data.checked, true);
  // 2d: contradicting menuMatch "Lobia dry subzi" was rejected in code!
  assert.equal(events[3].data.items[0].item, 'Beetroot sabzi');
  assert.equal(events[3].data.items[0].alternatives.length, 3);
  assert.deepEqual(events[3].data.items[0].alternatives, ['Carrot sabzi', 'Red cabbage fry', 'Tomato sabzi']);
});

test('2b: CAREFUL fails -> result equals fast with checked: false; FAST fails -> waits for CAREFUL; both fail -> error', async () => {
  // CAREFUL fails -> returns fast marked checked: false
  const events1 = [];
  const drafts1 = [];
  const res1 = await analyzeTrayPhoto({
    imageBuffer: TINY_JPEG,
    mimeType: 'image/jpeg',
    analyzer: {
      async findFood() {
        return JSON.stringify({ items: [{ item: 'Chapati', count: 2, confidence: 'high' }] });
      },
      async estimatePortions() {
        return JSON.stringify({
          items: [{ item: 'Chapati', count: 2, grams: 80, low: 70, high: 90, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53.3, fatPer100g: 4.4, confidence: 'high' }],
        });
      },
      async readPhotoCareful() {
        throw new Error('hydrogen down');
      },
    },
    onStage: (e) => events1.push(e),
    onDraft: (d) => drafts1.push(d),
  });
  assert.equal(drafts1.length, 1);
  assert.equal(res1.checked, false);
  assert.equal(res1.items[0].item, 'Chapati');

  // FAST fails -> waits for CAREFUL, no draft emitted, returns careful checked: true
  const carefulGate = deferred();
  const drafts2 = [];
  const p2 = analyzeTrayPhoto({
    imageBuffer: TINY_JPEG,
    mimeType: 'image/jpeg',
    analyzer: {
      async findFood() {
        throw new Error('fast failed');
      },
      async estimatePortions() {
        throw new Error('should not run');
      },
      readPhotoCareful() {
        return carefulGate.promise;
      },
    },
    onDraft: (d) => drafts2.push(d),
  });
  await new Promise((r) => setTimeout(r, 20));
  carefulGate.resolve(
    JSON.stringify({
      scan: { trayCompartments: 'dal', besideTheTray: 'none' },
      items: [{ appearance: 'yellow lentil soup', item: 'Yellow dal', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 110, proteinPer100g: 6, carbsPer100g: 15, fatPer100g: 3, confidence: 'high' }],
    })
  );
  const res2 = await p2;
  assert.equal(drafts2.length, 0);
  assert.equal(res2.checked, true);
  assert.equal(res2.items[0].item, 'Yellow dal');

  // Both fail -> throws
  await assert.rejects(() =>
    analyzeTrayPhoto({
      imageBuffer: TINY_JPEG,
      mimeType: 'image/jpeg',
      analyzer: {
        async findFood() { throw new Error('fast failed'); },
        async estimatePortions() { throw new Error('fast failed'); },
        async readPhotoCareful() { throw new Error('careful failed'); },
      },
    })
  );
});

test('2b: CAREFUL 3-failure / 5-minute cooldown skips Hydrogen then recovers after 5 minutes', async () => {
  let fakeNow = 5_000_000;
  let hydrogenCalls = 0;
  let mode = 'err';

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
            if (mode === 'err') throw new Error('503');
            if (mode === 'empty') return { text: '' };
            if (mode === 'timeout') return new Promise(() => {});
            return { text: '{"scan":{"trayCompartments":"ok","besideTheTray":"none"},"items":[]}' };
          }
          return { text: '{"items":[]}' };
        },
      },
    },
  });

  // 3 consecutive failures (err, empty, timeout) trip cooldown
  mode = 'err';
  await assert.rejects(() => analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }));
  mode = 'empty';
  await assert.rejects(() => analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }));
  mode = 'timeout';
  await assert.rejects(() => analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }));
  assert.equal(hydrogenCalls, 3);

  // Within 5 minutes: Hydrogen skipped immediately with CAREFUL_COOLDOWN
  mode = 'ok';
  fakeNow += 5 * 60 * 1000 - 1_000;
  await assert.rejects(
    () => analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' }),
    (err) => err.code === 'CAREFUL_COOLDOWN'
  );
  assert.equal(hydrogenCalls, 3);

  // After 5 minutes: Hydrogen called again and recovers
  fakeNow += 1_001;
  const out = await analyzer.readPhotoCareful({ imageBase64: 'AA==', mimeType: 'image/jpeg' });
  assert.match(out, /"items":\[\]/);
  assert.equal(hydrogenCalls, 4);
});

test('2b: result before draft aborts FAST and emits result immediately without draft', async (t) => {
  const findGate = deferred();
  let fastAborted = false;

  const baseUrl = await startTestServer(t, {
    config: loadConfig({ GEMINI_API_KEY: 'test-key' }),
    analyzer: {
      findFood({ signal }) {
        signal?.addEventListener('abort', () => {
          fastAborted = true;
          findGate.reject(new DOMException('aborted', 'AbortError'));
        });
        return findGate.promise;
      },
      async estimatePortions() {
        throw new Error('FAST portion must not run after CAREFUL wins');
      },
      async readPhotoCareful() {
        return JSON.stringify({
          scan: { trayCompartments: 'idli', besideTheTray: 'none' },
          items: [
            {
              appearance: 'white steamed rice cakes',
              item: 'Idli',
              count: 3,
              grams: 120,
              low: 100,
              high: 140,
              kcalPer100g: 145,
              proteinPer100g: 4.5,
              carbsPer100g: 29,
              fatPer100g: 1.2,
              confidence: 'high',
            },
          ],
        });
      },
    },
  });

  const res = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { Accept: 'application/x-ndjson', 'X-Device-Id': crypto.randomUUID() },
    body: buildPhotoForm(),
  });
  assert.equal(res.status, 200);
  const events = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(events.some((e) => e.type === 'draft'), false);
  const resultEvt = events.find((e) => e.type === 'result');
  assert.ok(resultEvt);
  assert.equal(resultEvt.data.checked, true);
  assert.equal(resultEvt.data.items[0].item, 'Idli');
  assert.equal(fastAborted, true);
});

test('2b: non-streaming returns final result only; request-id cache covers in-flight CAREFUL and finished result', async (t) => {
  let fakeNow = 20_000_000;
  let findCalls = 0;
  let portionCalls = 0;
  let carefulCalls = 0;
  const carefulGate = deferred();

  const baseUrl = await startTestServer(t, {
    config: loadConfig({
      GEMINI_API_KEY: 'test-key',
      RATE_LIMIT_DEVICE_PER_MIN: '1',
      RATE_LIMIT_DEVICE_PER_DAY: '5',
    }),
    now: () => fakeNow,
    analyzer: {
      async findFood() {
        findCalls += 1;
        return JSON.stringify({ items: [{ item: 'Lobia', count: 1, confidence: 'medium' }] });
      },
      async estimatePortions() {
        portionCalls += 1;
        return JSON.stringify({
          items: [{ item: 'Lobia', count: 1, grams: 120, low: 90, high: 150, kcalPer100g: 130, proteinPer100g: 7, carbsPer100g: 18, fatPer100g: 3, confidence: 'medium' }],
        });
      },
      readPhotoCareful() {
        carefulCalls += 1;
        return carefulGate.promise;
      },
    },
  });

  const deviceA = crypto.randomUUID();
  const deviceB = crypto.randomUUID();
  const reqId = `req-${crypto.randomUUID()}`;

  // Start streamed request (draft finishes immediately, CAREFUL waits on carefulGate)
  const streamController = new AbortController();
  const streamRes = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { Accept: 'application/x-ndjson', 'X-Device-Id': deviceA, 'X-Request-Id': reqId },
    body: buildPhotoForm(),
    signal: streamController.signal,
  });
  const reader = streamRes.body.getReader();
  const decoder = new TextDecoder();
  let seenDraft = false;
  let buf = '';
  while (!seenDraft) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    if (buf.includes('"type":"draft"')) seenDraft = true;
  }
  assert.equal(seenDraft, true);
  // Simulate dropped stream right after draft!
  streamController.abort();
  reader.cancel().catch(() => {});

  // Non-streaming retry with SAME deviceA + reqId joins in-flight CAREFUL (0 new calls, skips rate limit)
  const retryPromise = fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'X-Device-Id': deviceA, 'X-Request-Id': reqId },
    body: buildPhotoForm(),
  });

  await new Promise((r) => setTimeout(r, 25));
  carefulGate.resolve(
    JSON.stringify({
      scan: { trayCompartments: 'beetroot sabzi', besideTheTray: 'none' },
      items: [
        {
          appearance: 'magenta-red diced sabzi',
          item: 'Beetroot sabzi',
          count: 1,
          grams: 120,
          low: 90,
          high: 150,
          kcalPer100g: 95,
          proteinPer100g: 2.2,
          carbsPer100g: 12,
          fatPer100g: 4.5,
          confidence: 'high',
        },
      ],
    })
  );

  const retryRes = await retryPromise;
  assert.equal(retryRes.status, 200);
  assert.match(retryRes.headers.get('content-type'), /application\/json/);
  const retryBody = await retryRes.json();
  assert.equal(retryBody.checked, true);
  assert.equal(retryBody.items[0].item, 'Beetroot sabzi');
  assert.equal(findCalls, 1);
  assert.equal(portionCalls, 1);
  assert.equal(carefulCalls, 1);

  // Subsequent non-streaming call hits finished cache (0 new calls)
  const cachedRes = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'X-Device-Id': deviceA, 'X-Request-Id': reqId },
    body: buildPhotoForm(),
  });
  assert.equal(cachedRes.status, 200);
  assert.deepEqual(await cachedRes.json(), retryBody);
  assert.equal(carefulCalls, 1);

  // Different device with same reqId does NOT share deviceA's cache
  const otherRes = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'X-Device-Id': deviceB, 'X-Request-Id': reqId },
    body: buildPhotoForm(),
  });
  assert.equal(otherRes.status, 200);
  assert.equal(carefulCalls, 2);
});
