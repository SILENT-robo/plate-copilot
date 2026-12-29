import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { ApiError, MediaResolution, ThinkingLevel } from '@google/genai';
import { analyzeTrayPhoto } from '../src/analyze.js';
import { createApp } from '../src/app.js';
import {
  DEFAULT_FALLBACK_MODEL,
  DEFAULT_FALLBACK_PHOTOS_PER_DAY,
  DEFAULT_FALLBACK_REQUESTS_PER_DAY,
  loadConfig,
} from '../src/config.js';
import {
  CAREFUL_PHOTO_PURPOSE,
  CAREFUL_PHOTO_SCHEMA,
  createFailoverGenAIClient,
  createGeminiAnalyzer,
  FALLBACK_COMMAND_MAX_OUTPUT_TOKENS,
  FALLBACK_PHOTO_MAX_OUTPUT_TOKENS,
  HYDROGEN_AFTER_FALLBACK_GRACE_MS,
} from '../src/gemini.js';
import { createAbortableSleep, createFallbackBudget, getNextMidnightPacificMs } from '../src/geminiLimits.js';

const TINY_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010101004800480000ffc0000b080001000101011100ffda0008010100003f00ffd9',
  'hex'
);

const VALID_FIND_JSON = JSON.stringify({
  scan: { trayCompartments: 'dal', besideTheTray: 'none' },
  items: [{ appearance: 'yellow dal', item: 'Yellow Dal', count: 1, confidence: 'medium' }],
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
      confidence: 'medium',
    },
  ],
});

function makeCarefulJson(name, grams = 150) {
  return JSON.stringify({
    scan: { trayCompartments: name, besideTheTray: 'none' },
    items: [
      {
        appearance: name,
        item: name,
        count: 1,
        grams,
        low: Math.max(0, grams - 20),
        high: grams + 20,
        kcalPer100g: 110,
        proteinPer100g: 6,
        carbsPer100g: 15,
        fatPer100g: 3,
        confidence: 'high',
      },
    ],
  });
}

function createFakeClock(startMs = Date.parse('2026-06-15T12:00:00Z')) {
  let currentMs = startMs;
  let nextId = 1;
  const tasks = new Map();

  function setTimer(fn, delayMs = 0) {
    const id = nextId++;
    const safeDelay = Math.max(0, Number(delayMs) || 0);
    tasks.set(id, { id, at: currentMs + safeDelay, fn });
    return id;
  }

  function clearTimer(id) {
    tasks.delete(id);
  }

  async function flushMicrotasks(rounds = 12) {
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

  function scheduleResponse(delayMs, resolver, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason || new DOMException('Aborted', 'AbortError'));
        return;
      }
      let id = null;
      const onAbort = () => {
        if (id !== null) clearTimer(id);
        reject(signal.reason || new DOMException('Aborted', 'AbortError'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      id = setTimer(() => {
        id = null;
        if (signal) signal.removeEventListener('abort', onAbort);
        try {
          resolve(resolver());
        } catch (err) {
          reject(err);
        }
      }, delayMs);
    });
  }

  return {
    now: () => currentMs,
    setTimer,
    clearTimer,
    sleep: createAbortableSleep(setTimer, clearTimer),
    advance,
    flushMicrotasks,
    scheduleResponse,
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

function makePhotoForm(bytes = TINY_JPEG) {
  const fd = new FormData();
  fd.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'plate.jpg');
  return fd;
}

test('config parses GEMINI_FALLBACK_MODEL, FALLBACK_PHOTOS_PER_DAY, and FALLBACK_REQUESTS_PER_DAY', () => {
  const defaults = loadConfig({});
  assert.equal(defaults.fallbackModel, DEFAULT_FALLBACK_MODEL);
  assert.equal(defaults.fallbackModel, 'gemini-3.5-flash');
  assert.equal(defaults.fallbackPhotosPerDay, DEFAULT_FALLBACK_PHOTOS_PER_DAY);
  assert.equal(defaults.fallbackPhotosPerDay, 80);
  assert.equal(defaults.fallbackRequestsPerDay, DEFAULT_FALLBACK_REQUESTS_PER_DAY);
  assert.equal(defaults.fallbackRequestsPerDay, 300);

  const disabled = loadConfig({ GEMINI_FALLBACK_MODEL: '  NONE ' });
  assert.equal(disabled.fallbackModel, null);

  const custom = loadConfig({
    GEMINI_FALLBACK_MODEL: 'gemini-3.5-flash-custom',
    FALLBACK_PHOTOS_PER_DAY: '12',
    FALLBACK_REQUESTS_PER_DAY: '0',
  });
  assert.equal(custom.fallbackModel, 'gemini-3.5-flash-custom');
  assert.equal(custom.fallbackPhotosPerDay, 12);
  assert.equal(custom.fallbackRequestsPerDay, 0);
});

test('refused always: Hydrogen gets 3 tries in first 4s, fallback starts on first refusal, returns immediately at 5s with checkedBy and 1 content-free log line', async (t) => {
  const clock = createFakeClock();
  const logs = [];
  const hydrogenCallTimes = [];
  const fallbackCallReqs = [];
  const startTime = clock.now();

  const analyzer = createGeminiAnalyzer({
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-4-hydrogen',
    fallbackModel: 'gemini-3.5-flash',
    fallbackBudget: createFallbackBudget({ photosPerDay: 80, requestsPerDay: 300, now: clock.now }),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    sleep: clock.sleep,
    random: () => 0.5,
    logCareful: (line) => logs.push(line),
    aiClient: {
      models: {
        generateContent(req) {
          if (req.model === 'gemini-4-hydrogen') {
            hydrogenCallTimes.push(clock.now() - startTime);
            return clock.scheduleResponse(300, () => {
              throw new ApiError({ status: 429, message: 'RESOURCE_EXHAUSTED' });
            }, req.config.abortSignal);
          }
          if (req.model === 'gemini-3.5-flash') {
            fallbackCallReqs.push({ at: clock.now() - startTime, req });
            return clock.scheduleResponse(4700, () => ({
              text: makeCarefulJson('Beetroot sabzi', 135),
            }), req.config.abortSignal);
          }
          const prompt = JSON.stringify(req.contents || []);
          if (prompt.includes('untrusted_candidate_items_json')) {
            return Promise.resolve({ text: VALID_PORTION_JSON });
          }
          return Promise.resolve({ text: VALID_FIND_JSON });
        },
      },
    },
  });

  let settled = false;
  let result = null;
  const p = analyzeTrayPhoto({
    imageBuffer: TINY_JPEG,
    mimeType: 'image/jpeg',
    analyzer,
    totalTimeoutMs: 25_000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  }).then((res) => {
    settled = true;
    result = res;
  });

  // After 300ms: Hydrogen try 1 failed -> fallback starts immediately!
  await clock.advance(300);
  assert.equal(hydrogenCallTimes.length, 1);
  assert.equal(fallbackCallReqs.length, 1);
  assert.equal(fallbackCallReqs[0].at, 300);
  assert.equal(fallbackCallReqs[0].req.config.thinkingConfig.thinkingLevel, ThinkingLevel.LOW);
  assert.equal(fallbackCallReqs[0].req.config.maxOutputTokens, FALLBACK_PHOTO_MAX_OUTPUT_TOKENS);
  assert.equal(fallbackCallReqs[0].req.config.mediaResolution, MediaResolution.MEDIA_RESOLUTION_HIGH);
  assert.equal(fallbackCallReqs[0].req.config.responseSchema, CAREFUL_PHOTO_SCHEMA);
  assert.equal('purpose' in fallbackCallReqs[0].req, false);

  // Advance to 4999ms: Hydrogen did 3 tries within 4s, fallback still running
  await clock.advance(4699);
  assert.equal(hydrogenCallTimes.length, 3);
  assert.ok(hydrogenCallTimes.every((ms) => ms < 4000), `All tries must start < 4s: ${hydrogenCallTimes}`);
  assert.equal(settled, false);

  // At 5000ms: fallback finishes and resolves immediately (does NOT wait 12s)
  await clock.advance(1);
  await p;
  assert.equal(settled, true);
  assert.equal(result.checked, true);
  assert.equal(result.checkedByHydrogen, false);
  assert.equal(result.checkedBy, 'gemini-3.5-flash');
  assert.equal(result.items[0].item, 'Beetroot sabzi');

  // Exactly 1 content-free log line with model, tries, ms
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^\[careful\] model=gemini-3\.5-flash tries=3 ms=5000$/);
  assert.equal(logs[0].includes('Beetroot'), false);

  // Health reports careful: 'fallback'
  const baseUrl = await startServer(t, {
    config: loadConfig({ GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'demo-proj' }),
    analyzer,
    aiClient: { getCarefulMode: () => 'vertex', getActiveMode: () => 'vertex', models: { async generateContent() { return { text: '{}' }; } } },
  });
  const health = await (await fetch(`${baseUrl}/api/health`)).json();
  assert.equal(health.careful, 'fallback');

  // Second photo tries Hydrogen again (NOT skipped for minutes)
  const p2 = analyzeTrayPhoto({
    imageBuffer: TINY_JPEG,
    mimeType: 'image/jpeg',
    analyzer,
    totalTimeoutMs: 25_000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  await clock.advance(5_000);
  await p2;
  assert.equal(hydrogenCallTimes.length, 6);
});

test('refused then answered: Hydrogen wins both before fallback and within 12s after fallback', async () => {
  // Subcase A: Hydrogen try 2 answers before fallback -> fallback aborted, Hydrogen used
  {
    const clock = createFakeClock();
    let hCount = 0;
    let fallbackAborted = false;
    const logs = [];
    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.5-flash',
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      sleep: clock.sleep,
      random: () => 0.5,
      logCareful: (l) => logs.push(l),
      aiClient: {
        models: {
          generateContent(req) {
            if (req.model === 'gemini-4-hydrogen') {
              hCount += 1;
              if (hCount === 1) {
                return clock.scheduleResponse(200, () => {
                  throw new ApiError({ status: 429, message: '429' });
                }, req.config.abortSignal);
              }
              return clock.scheduleResponse(1000, () => ({ text: makeCarefulJson('Paneer bhurji', 140) }), req.config.abortSignal);
            }
            if (req.model === 'gemini-3.5-flash') {
              req.config.abortSignal.addEventListener('abort', () => { fallbackAborted = true; });
              return clock.scheduleResponse(5000, () => ({ text: makeCarefulJson('Wrong fallback', 100) }), req.config.abortSignal);
            }
            const prompt = JSON.stringify(req.contents || []);
            return Promise.resolve({ text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON });
          },
        },
      },
    });

    const p = analyzeTrayPhoto({
      imageBuffer: TINY_JPEG,
      mimeType: 'image/jpeg',
      analyzer,
      totalTimeoutMs: 25_000,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    await clock.advance(2000);
    const res = await p;
    assert.equal(res.checked, true);
    assert.equal(res.checkedByHydrogen, true);
    assert.equal(res.checkedBy, 'gemini-4-hydrogen');
    assert.equal(res.items[0].item, 'Paneer bhurji');
    assert.equal(fallbackAborted, true);
    assert.match(logs[0], /^\[careful\] model=gemini-4-hydrogen tries=2 ms=/);
  }

  // Subcase B: fallback answers at 5s, Hydrogen try 2 answers at 15s (10s <= 12s after fallback) -> Hydrogen wins
  {
    const clock = createFakeClock();
    let hCount = 0;
    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.5-flash',
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      sleep: clock.sleep,
      random: () => 0.5,
      logCareful: () => {},
      aiClient: {
        models: {
          generateContent(req) {
            if (req.model === 'gemini-4-hydrogen') {
              hCount += 1;
              if (hCount === 1) {
                return clock.scheduleResponse(200, () => {
                  throw new ApiError({ status: 429, message: '429' });
                }, req.config.abortSignal);
              }
              // Try 2 starts at 800ms, finishes at 15000ms (10s after fallback at 5000ms)
              return clock.scheduleResponse(14_200, () => ({ text: makeCarefulJson('Aloo gobhi', 140) }), req.config.abortSignal);
            }
            if (req.model === 'gemini-3.5-flash') {
              return clock.scheduleResponse(4800, () => ({ text: makeCarefulJson('Fallback gobhi', 120) }), req.config.abortSignal);
            }
            const prompt = JSON.stringify(req.contents || []);
            return Promise.resolve({ text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON });
          },
        },
      },
    });

    let settled = false;
    const p = analyzeTrayPhoto({
      imageBuffer: TINY_JPEG,
      mimeType: 'image/jpeg',
      analyzer,
      totalTimeoutMs: 25_000,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    }).then((r) => { settled = true; return r; });

    await clock.advance(14_999);
    assert.equal(settled, false);
    await clock.advance(1);
    const res = await p;
    assert.equal(settled, true);
    assert.equal(res.checked, true);
    assert.equal(res.checkedByHydrogen, true);
    assert.equal(res.checkedBy, 'gemini-4-hydrogen');
    assert.equal(res.items[0].item, 'Aloo gobhi');
  }
});

test('slow Hydrogen: aborts Hydrogen 12s after fallback and enforces 25s hard total cap', async () => {
  // Case 1: fallback finishes at 5s, Hydrogen try 2 hangs past 17s -> fallback used at 17s
  {
    const clock = createFakeClock();
    let hCount = 0;
    let hydrogenAborted = false;
    const startMs = clock.now();
    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.5-flash',
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      sleep: clock.sleep,
      random: () => 0.5,
      logCareful: () => {},
      aiClient: {
        models: {
          generateContent(req) {
            if (req.model === 'gemini-4-hydrogen') {
              hCount += 1;
              if (hCount === 1) {
                return clock.scheduleResponse(200, () => {
                  throw new ApiError({ status: 429, message: '429' });
                }, req.config.abortSignal);
              }
              req.config.abortSignal.addEventListener('abort', () => { hydrogenAborted = true; });
              return new Promise(() => {}); // hangs forever
            }
            if (req.model === 'gemini-3.5-flash') {
              return clock.scheduleResponse(4800, () => ({ text: makeCarefulJson('Rajma', 160) }), req.config.abortSignal);
            }
            const prompt = JSON.stringify(req.contents || []);
            return Promise.resolve({ text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON });
          },
        },
      },
    });

    let settled = false;
    const p = analyzeTrayPhoto({
      imageBuffer: TINY_JPEG,
      mimeType: 'image/jpeg',
      analyzer,
      totalTimeoutMs: 25_000,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    }).then((r) => { settled = true; return r; });

    await clock.advance(5000 + HYDROGEN_AFTER_FALLBACK_GRACE_MS - 1);
    assert.equal(settled, false);
    await clock.advance(1);
    const res = await p;
    assert.equal(settled, true);
    assert.equal(clock.now() - startMs, 17_000);
    assert.equal(hydrogenAborted, true);
    assert.equal(res.checked, true);
    assert.equal(res.checkedByHydrogen, false);
    assert.equal(res.checkedBy, 'gemini-3.5-flash');
    assert.equal(res.items[0].item, 'Rajma');
  }

  // Case 2: fallback finishes at 18s, Hydrogen hangs -> caps at 25s total (NOT 30s)
  {
    const clock = createFakeClock();
    let hCount = 0;
    const startMs = clock.now();
    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.5-flash',
      carefulPhotoTimeoutMs: 25_000,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      sleep: clock.sleep,
      random: () => 0.5,
      logCareful: () => {},
      aiClient: {
        models: {
          generateContent(req) {
            if (req.model === 'gemini-4-hydrogen') {
              hCount += 1;
              if (hCount === 1) {
                return clock.scheduleResponse(200, () => {
                  throw new ApiError({ status: 429, message: '429' });
                }, req.config.abortSignal);
              }
              return new Promise(() => {});
            }
            if (req.model === 'gemini-3.5-flash') {
              return clock.scheduleResponse(17_800, () => ({ text: makeCarefulJson('Chole', 150) }), req.config.abortSignal);
            }
            const prompt = JSON.stringify(req.contents || []);
            return Promise.resolve({ text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON });
          },
        },
      },
    });

    let settled = false;
    const p = analyzeTrayPhoto({
      imageBuffer: TINY_JPEG,
      mimeType: 'image/jpeg',
      analyzer,
      totalTimeoutMs: 25_000,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    }).then((r) => { settled = true; return r; });

    await clock.advance(24_999);
    assert.equal(settled, false);
    await clock.advance(1);
    const res = await p;
    assert.equal(settled, true);
    assert.equal(clock.now() - startMs, 25_000);
    assert.equal(res.checked, true);
    assert.equal(res.checkedByHydrogen, false);
    assert.equal(res.checkedBy, 'gemini-3.5-flash');
  }
});

test('both fail: returns quick reading silently with checked=false, checkedByHydrogen=false, checkedBy=null', async () => {
  const clock = createFakeClock();
  const logs = [];
  const analyzer = createGeminiAnalyzer({
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-4-hydrogen',
    fallbackModel: 'gemini-3.5-flash',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    sleep: clock.sleep,
    random: () => 0.5,
    logCareful: (l) => logs.push(l),
    aiClient: {
      models: {
        generateContent(req) {
          if (req.model === 'gemini-4-hydrogen') {
            return clock.scheduleResponse(200, () => {
              throw new ApiError({ status: 429, message: '429' });
            }, req.config.abortSignal);
          }
          if (req.model === 'gemini-3.5-flash') {
            return clock.scheduleResponse(500, () => {
              throw new ApiError({ status: 503, message: '503' });
            }, req.config.abortSignal);
          }
          const prompt = JSON.stringify(req.contents || []);
          return Promise.resolve({ text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON });
        },
      },
    },
  });

  const p = analyzeTrayPhoto({
    imageBuffer: TINY_JPEG,
    mimeType: 'image/jpeg',
    analyzer,
    totalTimeoutMs: 25_000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  await clock.advance(10_000);
  const res = await p;
  assert.equal(res.checked, false);
  assert.equal(res.checkedByHydrogen, false);
  assert.equal(res.checkedBy, null);
  assert.equal(res.items[0].item, 'Yellow Dal');
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^\[careful\] model=none tries=3 ms=/);
});

test('cap reached and LA midnight reset: over cap returns quick reading silently, resets at midnight Los Angeles, none disables fallback', async (t) => {
  const startMs = Date.parse('2026-07-15T18:00:00Z'); // PDT -> midnight PT is 2026-07-16T07:00:00Z
  const clock = createFakeClock(startMs);
  let fallbackCalls = 0;

  const fallbackBudget = createFallbackBudget({ photosPerDay: 2, requestsPerDay: 3, now: clock.now });
  const analyzer = createGeminiAnalyzer({
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-4-hydrogen',
    fallbackModel: 'gemini-3.5-flash',
    fallbackBudget,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    sleep: clock.sleep,
    random: () => 0.5,
    logCareful: () => {},
    aiClient: {
      models: {
        generateContent(req) {
          if (req.model === 'gemini-4-hydrogen') {
            return clock.scheduleResponse(100, () => {
              throw new ApiError({ status: 429, message: '429' });
            }, req.config.abortSignal);
          }
          if (req.model === 'gemini-3.5-flash') {
            fallbackCalls += 1;
            return clock.scheduleResponse(200, () => ({ text: makeCarefulJson('Dal tadka', 150) }), req.config.abortSignal);
          }
          const prompt = JSON.stringify(req.contents || []);
          return Promise.resolve({ text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON });
        },
      },
    },
  });

  const baseUrl = await startServer(t, {
    config: loadConfig({
      GOOGLE_GENAI_USE_VERTEXAI: 'true',
      GOOGLE_CLOUD_PROJECT: 'demo-proj',
      FALLBACK_PHOTOS_PER_DAY: '2',
      FALLBACK_REQUESTS_PER_DAY: '3',
    }),
    analyzer,
    fallbackBudget,
    aiClient: { getCarefulMode: () => 'vertex', getActiveMode: () => 'vertex', models: { async generateContent() { return { text: '{}' }; } } },
  });

  // Photos 1 & 2 use fallback
  for (let i = 0; i < 2; i += 1) {
    const p = analyzeTrayPhoto({ imageBuffer: TINY_JPEG, mimeType: 'image/jpeg', analyzer, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    await clock.advance(5_000);
    const r = await p;
    assert.equal(r.checked, true);
    assert.equal(r.checkedByHydrogen, false);
    assert.equal(r.checkedBy, 'gemini-3.5-flash');
  }
  assert.equal(fallbackCalls, 2);

  // Photo 3 over cap: quick reading only, no error, fallback NOT called
  const p3 = analyzeTrayPhoto({ imageBuffer: TINY_JPEG, mimeType: 'image/jpeg', analyzer, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  await clock.advance(5_000);
  const r3 = await p3;
  assert.equal(r3.checked, false);
  assert.equal(r3.checkedByHydrogen, false);
  assert.equal(r3.checkedBy, null);
  assert.equal(fallbackCalls, 2);

  const healthAtCap = await (await fetch(`${baseUrl}/api/health`)).json();
  assert.equal(healthAtCap.careful, 'paused');

  // Advance past midnight PT -> resets!
  const midnightPt = getNextMidnightPacificMs(startMs);
  await clock.advance(midnightPt - clock.now() + 1000);
  const p4 = analyzeTrayPhoto({ imageBuffer: TINY_JPEG, mimeType: 'image/jpeg', analyzer, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  await clock.advance(5_000);
  const r4 = await p4;
  assert.equal(r4.checked, true);
  assert.equal(r4.checkedBy, 'gemini-3.5-flash');
  assert.equal(fallbackCalls, 3);

  // GEMINI_FALLBACK_MODEL=none disables fallback entirely
  let noneFallbackCalls = 0;
  const noFallbackAnalyzer = createGeminiAnalyzer({
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-4-hydrogen',
    fallbackModel: null,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    sleep: clock.sleep,
    logCareful: () => {},
    aiClient: {
      models: {
        generateContent(req) {
          if (req.model === 'gemini-4-hydrogen') {
            return Promise.reject(new ApiError({ status: 429, message: '429' }));
          }
          if (req.model === 'gemini-3.5-flash') {
            noneFallbackCalls += 1;
            return Promise.resolve({ text: makeCarefulJson('No', 100) });
          }
          const prompt = JSON.stringify(req.contents || []);
          return Promise.resolve({ text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON });
        },
      },
    },
  });
  const pNone = analyzeTrayPhoto({ imageBuffer: TINY_JPEG, mimeType: 'image/jpeg', analyzer: noFallbackAnalyzer, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  await clock.advance(5_000);
  const rNone = await pNone;
  assert.equal(rNone.checked, false);
  assert.equal(rNone.checkedBy, null);
  assert.equal(noneFallbackCalls, 0);
});

test('photo order with backup key: Vertex Hydrogen -> backup key -> fallback on Vertex (never backup)', async () => {
  const callOrder = [];
  const failoverClient = createFailoverGenAIClient({
    primaryClient: {
      models: {
        async generateContent(req) {
          callOrder.push(`vertex:${req.model}`);
          if (req.model === 'gemini-4-hydrogen') {
            throw new ApiError({ status: 429, message: 'vertex 429' });
          }
          if (req.model === 'gemini-3.5-flash') {
            return { text: makeCarefulJson('Curd rice', 180) };
          }
          const prompt = JSON.stringify(req.contents || []);
          return { text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON };
        },
      },
    },
    backupClient: {
      models: {
        async generateContent(req) {
          callOrder.push(`backup:${req.model}`);
          throw new ApiError({ status: 503, message: 'backup unavailable' });
        },
      },
    },
  });

  const analyzer = createGeminiAnalyzer({
    aiClient: failoverClient,
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-4-hydrogen',
    fallbackModel: 'gemini-3.5-flash',
    sleep: async () => {},
    logCareful: () => {},
  });

  const res = await analyzeTrayPhoto({
    imageBuffer: TINY_JPEG,
    mimeType: 'image/jpeg',
    analyzer,
  });
  assert.equal(res.checked, true);
  assert.equal(res.checkedByHydrogen, false);
  assert.equal(res.checkedBy, 'gemini-3.5-flash');
  assert.ok(callOrder.includes('vertex:gemini-4-hydrogen'));
  assert.ok(callOrder.includes('backup:gemini-4-hydrogen'));
  assert.ok(callOrder.includes('vertex:gemini-3.5-flash'));
  assert.equal(callOrder.includes('backup:gemini-3.5-flash'), false);
  assert.ok(callOrder.indexOf('vertex:gemini-4-hydrogen') < callOrder.indexOf('backup:gemini-4-hydrogen'));
  assert.ok(callOrder.indexOf('backup:gemini-4-hydrogen') < callOrder.indexOf('vertex:gemini-3.5-flash'));
});

test('bar request "3 oreo": first model gives up, Hydrogen tried once and refused, fallback answers on Vertex with LOW thinking & maxOutputTokens', async (t) => {
  const calls = [];
  const fakeClock = createFakeClock();

  const baseUrl = await startServer(t, {
    config: loadConfig({
      GOOGLE_GENAI_USE_VERTEXAI: 'true',
      GOOGLE_CLOUD_PROJECT: 'demo-proj',
      GEMINI_FALLBACK_MODEL: 'gemini-3.5-flash',
      FALLBACK_REQUESTS_PER_DAY: '1',
    }),
    now: fakeClock.now,
    setTimer: fakeClock.setTimer,
    clearTimer: fakeClock.clearTimer,
    sleep: fakeClock.sleep,
    aiClient: {
      getActiveMode: () => 'vertex',
      getCarefulMode: () => 'vertex',
      models: {
        async generateContent(req) {
          calls.push({
            model: req.model,
            thinkingLevel: req.config?.thinkingConfig?.thinkingLevel,
            maxOutputTokens: req.config?.maxOutputTokens,
            hasPurpose: 'purpose' in req,
          });
          if (req.model === 'gemini-3.1-flash-lite') {
            return { functionCalls: [{ name: 'cant_do', args: { category: 'unsupported' } }] };
          }
          if (req.model === 'gemini-4-hydrogen') {
            throw new ApiError({ status: 429, message: 'vertex hydrogen refused' });
          }
          if (req.model === 'gemini-3.5-flash') {
            return {
              functionCalls: [
                {
                  name: 'log_meal',
                  args: {
                    day: 'today',
                    mealType: 'snacks',
                    items: [
                      {
                        item: 'Oreo',
                        brand: 'Oreo',
                        count: 3,
                        quantity: 3,
                        unit: 'pieces',
                        grams: 33,
                        low: 30,
                        high: 36,
                        kcalPer100g: 480,
                        proteinPer100g: 5,
                        carbsPer100g: 70,
                        fatPer100g: 20,
                        confidence: 'high',
                        isPackaged: true,
                      },
                    ],
                  },
                },
              ],
            };
          }
          throw new Error(`unexpected model ${req.model}`);
        },
      },
    },
  });

  // 1st request: Flash-Lite gives up -> Hydrogen tried once (429) -> Fallback answers!
  const r1 = await fetch(`${baseUrl}/api/command`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Device-Id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
    body: JSON.stringify({ text: '3 oreo' }),
  });
  assert.equal(r1.status, 200);
  const b1 = await r1.json();
  assert.equal(b1.status, 'done');
  assert.equal(b1.modelUsed, 'gemini-3.5-flash');
  assert.equal(b1.intent, 'log_meal');
  assert.equal(b1.actions[0].type, 'log_meal');
  assert.equal(b1.items.length, 1);
  assert.equal(b1.items[0].count, 3);
  assert.ok(b1.totals.kcal > 0);
  assert.deepEqual(calls, [
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, maxOutputTokens: undefined, hasPurpose: false },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, maxOutputTokens: undefined, hasPurpose: false },
    { model: 'gemini-3.5-flash', thinkingLevel: ThinkingLevel.LOW, maxOutputTokens: FALLBACK_COMMAND_MAX_OUTPUT_TOKENS, hasPurpose: false },
  ]);

  // 2nd request: Hydrogen MUST be tried again (not skipped!), and cap of 1 stops fallback gracefully with no error
  calls.length = 0;
  const r2 = await fetch(`${baseUrl}/api/command`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Device-Id': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    body: JSON.stringify({ text: '3 oreo' }),
  });
  assert.equal(r2.status, 200);
  const b2 = await r2.json();
  assert.equal(b2.status, 'done');
  assert.equal(b2.modelUsed, 'gemini-3.1-flash-lite');
  assert.ok(b2.cantDo);
  assert.deepEqual(
    calls.map((c) => c.model),
    ['gemini-3.1-flash-lite', 'gemini-4-hydrogen']
  );
});
