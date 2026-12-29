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
  CAREFUL_PHOTO_SCHEMA,
  createFailoverGenAIClient,
  createGeminiAnalyzer,
  FALLBACK_COMMAND_MAX_OUTPUT_TOKENS,
  FALLBACK_PHOTO_MAX_OUTPUT_TOKENS,
  HYDROGEN_AFTER_FALLBACK_GRACE_MS,
  HYDROGEN_FALLBACK_START_MS,
  HYDROGEN_PHOTO_MAX_TRIES,
  HYDROGEN_PHOTO_RETRY_WINDOW_MS,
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

function makeOreoLogReply(count = 3) {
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
              count,
              quantity: count,
              unit: 'pieces',
              grams: count * 11,
              low: count * 10,
              high: count * 12,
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

test('config and timing constants match non-blocking Hydrogen spec', () => {
  const defaults = loadConfig({});
  assert.equal(defaults.fallbackModel, DEFAULT_FALLBACK_MODEL);
  assert.equal(defaults.fallbackModel, 'gemini-3.5-flash');
  assert.equal(defaults.fallbackPhotosPerDay, DEFAULT_FALLBACK_PHOTOS_PER_DAY);
  assert.equal(defaults.fallbackPhotosPerDay, 80);
  assert.equal(defaults.fallbackRequestsPerDay, DEFAULT_FALLBACK_REQUESTS_PER_DAY);
  assert.equal(defaults.fallbackRequestsPerDay, 300);

  assert.equal(HYDROGEN_PHOTO_MAX_TRIES, 2);
  assert.equal(HYDROGEN_PHOTO_RETRY_WINDOW_MS, 1_500);
  assert.equal(HYDROGEN_FALLBACK_START_MS, 1_500);
  assert.equal(HYDROGEN_AFTER_FALLBACK_GRACE_MS, 1_000);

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

test('photo Hydrogen refuses always: max 2 tries within 1.5s, fallback starts on first refusal (300ms), resolves immediately at 5s', async (t) => {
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
    random: () => 0.5, // delay = 450ms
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
          return Promise.resolve({
            text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON,
          });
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

  // At 300ms: Hydrogen try 1 refused -> fallback starts immediately at 300ms!
  await clock.advance(300);
  assert.equal(hydrogenCallTimes.length, 1);
  assert.equal(fallbackCallReqs.length, 1);
  assert.equal(fallbackCallReqs[0].at, 300);
  assert.equal(fallbackCallReqs[0].req.config.thinkingConfig.thinkingLevel, ThinkingLevel.LOW);
  assert.equal(fallbackCallReqs[0].req.config.maxOutputTokens, FALLBACK_PHOTO_MAX_OUTPUT_TOKENS);
  assert.equal(fallbackCallReqs[0].req.config.mediaResolution, MediaResolution.MEDIA_RESOLUTION_HIGH);
  assert.equal(fallbackCallReqs[0].req.config.responseSchema, CAREFUL_PHOTO_SCHEMA);
  assert.equal('purpose' in fallbackCallReqs[0].req, false);

  // At 4999ms: Hydrogen did at most 2 tries, both starting < 1500ms; fallback still running
  await clock.advance(4699);
  assert.deepEqual(hydrogenCallTimes, [0, 750]);
  assert.equal(settled, false);

  // At 5000ms: fallback finishes and resolves immediately (no extra 1s wait since Hydrogen is done)
  await clock.advance(1);
  await p;
  assert.equal(settled, true);
  assert.equal(clock.now() - startTime, 5000);
  assert.equal(result.checked, true);
  assert.equal(result.checkedByHydrogen, false);
  assert.equal(result.checkedBy, 'gemini-3.5-flash');
  assert.equal(result.items[0].item, 'Beetroot sabzi');

  // Exactly 1 content-free log line
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^\[careful\] model=gemini-3\.5-flash tries=2 ms=5000$/);

  // Health reports careful: 'fallback'
  const baseUrl = await startServer(t, {
    config: loadConfig({ GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'demo-proj' }),
    analyzer,
    aiClient: { getCarefulMode: () => 'vertex', getActiveMode: () => 'vertex', models: { async generateContent() { return { text: '{}' }; } } },
  });
  const health = await (await fetch(`${baseUrl}/api/health`)).json();
  assert.equal(health.careful, 'fallback');
});

test('photo Hydrogen hangs for 60s: fallback starts at exactly 1500ms, answers at 4500ms, resolves at 5500ms (1.5s + fallback + 1s) and aborts Hydrogen', async () => {
  const clock = createFakeClock();
  const startMs = clock.now();
  let hydrogenAbortedAt = null;
  let fallbackStartedAt = null;

  const analyzer = createGeminiAnalyzer({
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-4-hydrogen',
    fallbackModel: 'gemini-3.5-flash',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    sleep: clock.sleep,
    logCareful: () => {},
    aiClient: {
      models: {
        generateContent(req) {
          if (req.model === 'gemini-4-hydrogen') {
            req.config.abortSignal.addEventListener('abort', () => {
              hydrogenAbortedAt = clock.now() - startMs;
            });
            return clock.scheduleResponse(60_000, () => ({ text: makeCarefulJson('Too late Hydrogen', 150) }), req.config.abortSignal);
          }
          if (req.model === 'gemini-3.5-flash') {
            fallbackStartedAt = clock.now() - startMs;
            return clock.scheduleResponse(3_000, () => ({ text: makeCarefulJson('Rajma', 160) }), req.config.abortSignal);
          }
          const prompt = JSON.stringify(req.contents || []);
          return Promise.resolve({
            text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON,
          });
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
  }).then((res) => { settled = true; return res; });

  // At 1499ms: fallback has NOT started yet
  await clock.advance(1499);
  assert.equal(fallbackStartedAt, null);
  assert.equal(settled, false);

  // At 1500ms: fallback starts!
  await clock.advance(1);
  assert.equal(fallbackStartedAt, 1500);
  assert.equal(settled, false);

  // At 4500ms: fallback finishes, waits up to 1s grace for Hydrogen
  await clock.advance(3000);
  assert.equal(settled, false);
  assert.equal(hydrogenAbortedAt, null);

  // At 5499ms: still waiting inside the 1s grace
  await clock.advance(999);
  assert.equal(settled, false);

  // At 5500ms (1500 + 3000 + 1000): fallback wins and Hydrogen is aborted!
  await clock.advance(1);
  const res = await p;
  assert.equal(settled, true);
  assert.equal(clock.now() - startMs, 5500);
  assert.equal(hydrogenAbortedAt, 5500);
  assert.equal(res.checked, true);
  assert.equal(res.checkedByHydrogen, false);
  assert.equal(res.checkedBy, 'gemini-3.5-flash');
  assert.equal(res.items[0].item, 'Rajma');
});

test('photo Hydrogen answers late: wins if within 1s after fallback, loses & aborted if past 1s', async () => {
  // Subcase A: fallback at 4500ms, Hydrogen at 5200ms (700ms <= 1000ms) -> Hydrogen wins
  {
    const clock = createFakeClock();
    const startMs = clock.now();
    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.5-flash',
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      sleep: clock.sleep,
      logCareful: () => {},
      aiClient: {
        models: {
          generateContent(req) {
            if (req.model === 'gemini-4-hydrogen') {
              return clock.scheduleResponse(5200, () => ({ text: makeCarefulJson('Aloo gobhi', 140) }), req.config.abortSignal);
            }
            if (req.model === 'gemini-3.5-flash') {
              return clock.scheduleResponse(3000, () => ({ text: makeCarefulJson('Fallback gobhi', 120) }), req.config.abortSignal);
            }
            const prompt = JSON.stringify(req.contents || []);
            return Promise.resolve({
              text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON,
            });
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

    await clock.advance(5199);
    assert.equal(settled, false);
    await clock.advance(1);
    const res = await p;
    assert.equal(settled, true);
    assert.equal(clock.now() - startMs, 5200);
    assert.equal(res.checked, true);
    assert.equal(res.checkedByHydrogen, true);
    assert.equal(res.checkedBy, 'gemini-4-hydrogen');
    assert.equal(res.items[0].item, 'Aloo gobhi');
  }

  // Subcase B: fallback at 4500ms, Hydrogen at 6000ms (1500ms > 1000ms) -> fallback wins at 5500ms & aborts Hydrogen
  {
    const clock = createFakeClock();
    const startMs = clock.now();
    let hydrogenAbortedAt = null;
    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.5-flash',
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      sleep: clock.sleep,
      logCareful: () => {},
      aiClient: {
        models: {
          generateContent(req) {
            if (req.model === 'gemini-4-hydrogen') {
              req.config.abortSignal.addEventListener('abort', () => {
                hydrogenAbortedAt = clock.now() - startMs;
              });
              return clock.scheduleResponse(6000, () => ({ text: makeCarefulJson('Late Hydrogen', 140) }), req.config.abortSignal);
            }
            if (req.model === 'gemini-3.5-flash') {
              return clock.scheduleResponse(3000, () => ({ text: makeCarefulJson('Fallback won', 120) }), req.config.abortSignal);
            }
            const prompt = JSON.stringify(req.contents || []);
            return Promise.resolve({
              text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON,
            });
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

    await clock.advance(5500);
    const res = await p;
    assert.equal(clock.now() - startMs, 5500);
    assert.equal(hydrogenAbortedAt, 5500);
    assert.equal(res.checked, true);
    assert.equal(res.checkedByHydrogen, false);
    assert.equal(res.checkedBy, 'gemini-3.5-flash');
    assert.equal(res.items[0].item, 'Fallback won');
  }
});

test('photo Hydrogen answers first: before 1.5s skips fallback completely; after 1.5s aborts fallback', async () => {
  // Subcase A: Hydrogen answers at 800ms -> fallback never starts, budget untouched
  {
    const clock = createFakeClock();
    const startMs = clock.now();
    const budget = createFallbackBudget({ photosPerDay: 80, requestsPerDay: 300, now: clock.now });
    let fallbackCalls = 0;

    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.5-flash',
      fallbackBudget: budget,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      sleep: clock.sleep,
      logCareful: () => {},
      aiClient: {
        models: {
          generateContent(req) {
            if (req.model === 'gemini-4-hydrogen') {
              return clock.scheduleResponse(800, () => ({ text: makeCarefulJson('Fast Hydrogen', 150) }), req.config.abortSignal);
            }
            if (req.model === 'gemini-3.5-flash') {
              fallbackCalls += 1;
              return clock.scheduleResponse(3000, () => ({ text: makeCarefulJson('Never', 150) }), req.config.abortSignal);
            }
            const prompt = JSON.stringify(req.contents || []);
            return Promise.resolve({
              text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON,
            });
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
    await clock.advance(800);
    const res = await p;
    assert.equal(clock.now() - startMs, 800);
    assert.equal(res.checkedByHydrogen, true);
    assert.equal(res.checkedBy, 'gemini-4-hydrogen');
    assert.equal(fallbackCalls, 0);
    assert.equal(budget.getStatus().photosUsed, 0);

    await clock.advance(5000);
    assert.equal(fallbackCalls, 0);
  }

  // Subcase B: fallback starts at 1500ms, Hydrogen answers at 2200ms -> Hydrogen wins and fallback is aborted
  {
    const clock = createFakeClock();
    const startMs = clock.now();
    let fallbackStartedAt = null;
    let fallbackAbortedAt = null;

    const analyzer = createGeminiAnalyzer({
      findModel: 'gemini-3.1-flash-lite',
      portionModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.5-flash',
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      sleep: clock.sleep,
      logCareful: () => {},
      aiClient: {
        models: {
          generateContent(req) {
            if (req.model === 'gemini-4-hydrogen') {
              return clock.scheduleResponse(2200, () => ({ text: makeCarefulJson('Hydrogen Beat Fallback', 150) }), req.config.abortSignal);
            }
            if (req.model === 'gemini-3.5-flash') {
              fallbackStartedAt = clock.now() - startMs;
              req.config.abortSignal.addEventListener('abort', () => {
                fallbackAbortedAt = clock.now() - startMs;
              });
              return clock.scheduleResponse(3000, () => ({ text: makeCarefulJson('Slow Fallback', 150) }), req.config.abortSignal);
            }
            const prompt = JSON.stringify(req.contents || []);
            return Promise.resolve({
              text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON,
            });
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
    await clock.advance(2200);
    const res = await p;
    assert.equal(fallbackStartedAt, 1500);
    assert.equal(fallbackAbortedAt, 2200);
    assert.equal(res.checkedByHydrogen, true);
    assert.equal(res.checkedBy, 'gemini-4-hydrogen');
    assert.equal(res.items[0].item, 'Hydrogen Beat Fallback');
  }
});

test('photo Hydrogen answers rubbish: fallback starts on first rubbish reply, max 2 tries within 1.5s, fallback wins', async () => {
  const rubbishReplies = ['not json at all', '{"items":"bad-schema"}', '   '];
  for (const rubbish of rubbishReplies) {
    const clock = createFakeClock();
    const startMs = clock.now();
    const hydrogenAt = [];
    let fallbackStartedAt = null;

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
              hydrogenAt.push(clock.now() - startMs);
              return clock.scheduleResponse(200, () => ({ text: rubbish }), req.config.abortSignal);
            }
            if (req.model === 'gemini-3.5-flash') {
              fallbackStartedAt = clock.now() - startMs;
              return clock.scheduleResponse(2000, () => ({ text: makeCarefulJson('Clean fallback', 140) }), req.config.abortSignal);
            }
            const prompt = JSON.stringify(req.contents || []);
            return Promise.resolve({
              text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON,
            });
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

    await clock.advance(2200);
    const res = await p;
    assert.equal(fallbackStartedAt, 200);
    assert.equal(hydrogenAt.length, 2);
    assert.ok(hydrogenAt.every((ms) => ms < 1500), `Expected tries within 1.5s, got ${hydrogenAt}`);
    assert.equal(res.checked, true);
    assert.equal(res.checkedByHydrogen, false);
    assert.equal(res.checkedBy, 'gemini-3.5-flash');
    assert.equal(res.items[0].item, 'Clean fallback');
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
          return Promise.resolve({
            text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON,
          });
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
  assert.match(logs[0], /^\[careful\] model=none tries=2 ms=/);
});

test('cap reached and LA midnight reset: over cap returns quick reading silently, resets at midnight Los Angeles, none disables fallback', async (t) => {
  const startMs = Date.parse('2026-07-15T18:00:00Z');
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
          return Promise.resolve({
            text: prompt.includes('untrusted_candidate_items_json') ? VALID_PORTION_JSON : VALID_FIND_JSON,
          });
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

  for (let i = 0; i < 2; i += 1) {
    const p = analyzeTrayPhoto({ imageBuffer: TINY_JPEG, mimeType: 'image/jpeg', analyzer, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    await clock.advance(5_000);
    const r = await p;
    assert.equal(r.checked, true);
    assert.equal(r.checkedByHydrogen, false);
    assert.equal(r.checkedBy, 'gemini-3.5-flash');
  }
  assert.equal(fallbackCalls, 2);

  const p3 = analyzeTrayPhoto({ imageBuffer: TINY_JPEG, mimeType: 'image/jpeg', analyzer, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  await clock.advance(5_000);
  const r3 = await p3;
  assert.equal(r3.checked, false);
  assert.equal(r3.checkedByHydrogen, false);
  assert.equal(r3.checkedBy, null);
  assert.equal(fallbackCalls, 2);

  const healthAtCap = await (await fetch(`${baseUrl}/api/health`)).json();
  assert.equal(healthAtCap.careful, 'paused');

  const midnightPt = getNextMidnightPacificMs(startMs);
  await clock.advance(midnightPt - clock.now() + 1000);
  const p4 = analyzeTrayPhoto({ imageBuffer: TINY_JPEG, mimeType: 'image/jpeg', analyzer, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  await clock.advance(5_000);
  const r4 = await p4;
  assert.equal(r4.checked, true);
  assert.equal(r4.checkedBy, 'gemini-3.5-flash');
  assert.equal(fallbackCalls, 3);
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
});

test('bar request Hydrogen race: refuses, hangs 60s, answers late, answers first, answers rubbish with exact fake-clock times', async (t) => {
  // Helper to run one /api/command scenario against a fake clock
  async function runBarCase({ hydrogenHandler, fallbackHandler, fallbackRequestsPerDay = 10, onAdvance }) {
    const clock = createFakeClock();
    const startMs = clock.now();
    const calls = [];
    let settled = false;
    let body = null;

    const baseUrl = await startServer(t, {
      config: loadConfig({
        GOOGLE_GENAI_USE_VERTEXAI: 'true',
        GOOGLE_CLOUD_PROJECT: 'demo-proj',
        GEMINI_FALLBACK_MODEL: 'gemini-3.5-flash',
        FALLBACK_REQUESTS_PER_DAY: String(fallbackRequestsPerDay),
      }),
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      sleep: clock.sleep,
      random: () => 0.5,
      aiClient: {
        getActiveMode: () => 'vertex',
        getCarefulMode: () => 'vertex',
        models: {
          generateContent(req) {
            calls.push({
              at: clock.now() - startMs,
              model: req.model,
              thinkingLevel: req.config?.thinkingConfig?.thinkingLevel,
              maxOutputTokens: req.config?.maxOutputTokens,
              hasPurpose: 'purpose' in req,
            });
            if (req.model === 'gemini-3.1-flash-lite') {
              return Promise.resolve({ functionCalls: [{ name: 'cant_do', args: { category: 'unsupported' } }] });
            }
            if (req.model === 'gemini-4-hydrogen') {
              return hydrogenHandler(req, clock, startMs);
            }
            if (req.model === 'gemini-3.5-flash') {
              return fallbackHandler(req, clock, startMs);
            }
            throw new Error(`unexpected model ${req.model}`);
          },
        },
      },
    });

    const fetchPromise = fetch(`${baseUrl}/api/command`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Device-Id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      body: JSON.stringify({ text: '3 oreo' }),
    }).then(async (res) => {
      assert.equal(res.status, 200);
      body = await res.json();
      settled = true;
    });

    // Wait briefly for the local HTTP request to enter the route handler
    for (let i = 0; i < 40 && calls.length < 2; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }

    await onAdvance({ clock, startMs, calls, isSettled: () => settled });
    await fetchPromise;
    return { body, calls, elapsedMs: clock.now() - startMs };
  }

  // 1) Refuses: max 2 tries within 1.5s, fallback starts on first refusal, resolves immediately
  {
    const { body, calls, elapsedMs } = await runBarCase({
      hydrogenHandler: (req, clock) =>
        clock.scheduleResponse(200, () => {
          throw new ApiError({ status: 429, message: 'refused' });
        }, req.config.abortSignal),
      fallbackHandler: (req, clock) =>
        clock.scheduleResponse(2000, () => makeOreoLogReply(3), req.config.abortSignal),
      onAdvance: async ({ clock, calls: c, isSettled }) => {
        await clock.advance(200);
        const fb = c.find((x) => x.model === 'gemini-3.5-flash');
        assert.ok(fb);
        assert.equal(fb.at, 200);
        assert.equal(fb.thinkingLevel, ThinkingLevel.LOW);
        assert.equal(fb.maxOutputTokens, FALLBACK_COMMAND_MAX_OUTPUT_TOKENS);
        assert.equal(fb.hasPurpose, false);
        assert.equal(isSettled(), false);
        await clock.advance(2000);
      },
    });
    assert.equal(elapsedMs, 2200);
    assert.equal(body.modelUsed, 'gemini-3.5-flash');
    assert.equal(body.items[0].count, 3);
    assert.equal(calls.filter((x) => x.model === 'gemini-4-hydrogen').length, 2);
  }

  // 2) Hangs 60s: fallback starts at 1500ms, answers at 4500ms, resolves at 5500ms, Hydrogen aborted
  {
    let hydrogenAbortedAt = null;
    const { body, calls, elapsedMs } = await runBarCase({
      hydrogenHandler: (req, clock, startMs) => {
        req.config.abortSignal.addEventListener('abort', () => {
          hydrogenAbortedAt = clock.now() - startMs;
        });
        return clock.scheduleResponse(60_000, () => makeOreoLogReply(1), req.config.abortSignal);
      },
      fallbackHandler: (req, clock) =>
        clock.scheduleResponse(3000, () => makeOreoLogReply(3), req.config.abortSignal),
      onAdvance: async ({ clock, calls: c, isSettled }) => {
        await clock.advance(1499);
        assert.equal(c.some((x) => x.model === 'gemini-3.5-flash'), false);
        await clock.advance(1);
        assert.equal(c.find((x) => x.model === 'gemini-3.5-flash').at, 1500);
        await clock.advance(3999);
        assert.equal(isSettled(), false);
        await clock.advance(1);
      },
    });
    assert.equal(elapsedMs, 5500);
    assert.equal(hydrogenAbortedAt, 5500);
    assert.equal(body.modelUsed, 'gemini-3.5-flash');
  }

  // 3) Answers late (past 1s grace): fallback wins at 5500ms, Hydrogen aborted
  {
    let hydrogenAbortedAt = null;
    const { body, elapsedMs } = await runBarCase({
      hydrogenHandler: (req, clock, startMs) => {
        req.config.abortSignal.addEventListener('abort', () => {
          hydrogenAbortedAt = clock.now() - startMs;
        });
        return clock.scheduleResponse(6000, () => makeOreoLogReply(2), req.config.abortSignal);
      },
      fallbackHandler: (req, clock) =>
        clock.scheduleResponse(3000, () => makeOreoLogReply(3), req.config.abortSignal),
      onAdvance: async ({ clock }) => {
        await clock.advance(5500);
      },
    });
    assert.equal(elapsedMs, 5500);
    assert.equal(hydrogenAbortedAt, 5500);
    assert.equal(body.modelUsed, 'gemini-3.5-flash');
  }

  // 4) Answers first (800ms): Hydrogen wins, fallback never starts
  {
    const { body, calls, elapsedMs } = await runBarCase({
      hydrogenHandler: (req, clock) =>
        clock.scheduleResponse(800, () => makeOreoLogReply(3), req.config.abortSignal),
      fallbackHandler: (req, clock) =>
        clock.scheduleResponse(3000, () => makeOreoLogReply(1), req.config.abortSignal),
      onAdvance: async ({ clock }) => {
        await clock.advance(800);
      },
    });
    assert.equal(elapsedMs, 800);
    assert.equal(body.modelUsed, 'gemini-4-hydrogen');
    assert.equal(calls.some((x) => x.model === 'gemini-3.5-flash'), false);
  }

  // 5) Answers rubbish (empty response): fallback starts immediately on first rubbish reply
  {
    const { body, calls, elapsedMs } = await runBarCase({
      hydrogenHandler: (req, clock) =>
        clock.scheduleResponse(150, () => ({ candidates: [{ content: { parts: [] } }] }), req.config.abortSignal),
      fallbackHandler: (req, clock) =>
        clock.scheduleResponse(1000, () => makeOreoLogReply(3), req.config.abortSignal),
      onAdvance: async ({ clock, calls: c }) => {
        await clock.advance(150);
        assert.equal(c.find((x) => x.model === 'gemini-3.5-flash').at, 150);
        await clock.advance(1000);
      },
    });
    assert.equal(elapsedMs, 1150);
    assert.equal(body.modelUsed, 'gemini-3.5-flash');
    assert.equal(calls.filter((x) => x.model === 'gemini-4-hydrogen').length, 2);
  }
});
