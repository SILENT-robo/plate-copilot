import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { analyzePlatePhoto, AnalyzeError } from "../src/lib/analyzeClient.js";
import { importWithReload } from "../src/lib/chunkReload.js";
import { claimPhotoLogOnce } from "../src/photo/photoMeta.js";
import { submitAgentCommand, processAgentCommandResponse } from "../src/app/agentController.js";
import { runAgentLoop } from "../src/agent/agentLoop.js";
import { sanitizeUserFacingMessage } from "../src/agent/actionExecutor.js";
import { buildCommandContext } from "../src/agent/privacyGuard.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

let vite;
let ReadingScreen;
let CheckLogScreen;
let AgentFlow;
let errorMessagesMod;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ ReadingScreen } = await vite.ssrLoadModule("/src/photo/ReadingScreen.jsx"));
  ({ CheckLogScreen } = await vite.ssrLoadModule("/src/photo/CheckLogScreen.jsx"));
  ({ AgentFlow } = await vite.ssrLoadModule("/src/agent/AgentFlow.jsx"));
  try {
    errorMessagesMod = await vite.ssrLoadModule("/src/lib/errorMessages.js");
  } catch {
    errorMessagesMod = null;
  }
});

after(async () => {
  if (vite) await vite.close();
});

// ---------------------------------------------------------------------------
// Job 1: ReadingScreen copy and quiet corrected name on CheckLogScreen
// ---------------------------------------------------------------------------

test("Job 1: ReadingScreen says 'This takes about 10 seconds.' and CheckLogScreen shows corrected name quietly", () => {
  const readingHtml = renderToStaticMarkup(
    React.createElement(ReadingScreen, {
      photoUrl: "blob:test-photo",
      foundItems: [{ item: "Aloo sabzi", count: 1, confidence: "medium" }]
    })
  );
  assert.match(readingHtml, /This takes about 10 seconds\./);
  assert.doesNotMatch(readingHtml, /4 to 8 seconds/);

  const checkHtml = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: "draft",
      source: "photo",
      mealType: "lunch",
      items: [
        {
          id: "b1",
          item: "Beetroot sabzi",
          count: 1,
          unit: "katori",
          portionType: "katori",
          grams: 120,
          low: 90,
          high: 150,
          kcal: 114,
          protein: 2.6,
          per100g: { kcal: 95, protein: 2.2, carbs: 12, fat: 4.5 },
          confidence: "high"
        }
      ]
    })
  );
  assert.match(checkHtml, /Beetroot sabzi/);
  assert.doesNotMatch(checkHtml, /renamed from|corrected from/i);
});

// ---------------------------------------------------------------------------
// Job 2: Dropped connection single non-streaming retry + duplicate-log guard
// ---------------------------------------------------------------------------

test("Job 2: analyzePlatePhoto sends X-Request-Id and silently retries once non-streaming on broken stream", async () => {
  const calls = [];
  const encoder = new TextEncoder();

  const brokenStream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode('{"type":"stage","stage":"estimating","message":"Estimating amounts"}\n')
      );
      controller.error(new TypeError("ERR_QUIC_PROTOCOL_ERROR"));
    }
  });

  const result = await analyzePlatePhoto({
    blob: new Blob(["fake"], { type: "image/jpeg" }),
    filename: "plate.jpg",
    deviceId: "dev-123",
    requestId: "req-abc-123",
    fetchImpl: async (_url, init) => {
      calls.push({ headers: init.headers });
      if (calls.length === 1) {
        return new Response(brokenStream, {
          status: 200,
          headers: { "Content-Type": "application/x-ndjson" }
        });
      }
      return new Response(
        JSON.stringify({ items: [{ item: "Chapati", count: 2, grams: 80 }], totals: { kcal: 240, protein: 8 } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers["Accept"], "application/x-ndjson");
  assert.equal(calls[0].headers["X-Request-Id"], "req-abc-123");
  assert.equal(calls[0].headers["X-Device-Id"], "dev-123");
  assert.equal(calls[1].headers["Accept"], "application/json");
  assert.equal(calls[1].headers["X-Request-Id"], "req-abc-123");
  assert.equal(calls[1].headers["X-Device-Id"], "dev-123");
  assert.equal(result.items[0].item, "Chapati");
});

test("Job 2: analyzePlatePhoto retries once on early stream end, stops after 2nd failure, and skips retry on NDJSON error", async () => {
  // Early stream end -> retries once and succeeds
  const encoder = new TextEncoder();
  let earlyCalls = 0;
  const earlyStream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('{"type":"stage","stage":"estimating","message":"Estimating amounts"}\n'));
      controller.close();
    }
  });
  const ok = await analyzePlatePhoto({
    blob: new Blob(["fake"], { type: "image/jpeg" }),
    filename: "plate.jpg",
    deviceId: "dev-1",
    fetchImpl: async () => {
      earlyCalls += 1;
      if (earlyCalls === 1) {
        return new Response(earlyStream, { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
      }
      return new Response(JSON.stringify({ items: [], totals: { kcal: 0, protein: 0 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
  });
  assert.equal(earlyCalls, 2);
  assert.deepEqual(ok.items, []);

  // Both stream and fallback fail -> max 2 calls total, rejects cleanly
  let bothCalls = 0;
  const brokenStream2 = new ReadableStream({
    start(controller) {
      controller.error(new TypeError("network error"));
    }
  });
  await assert.rejects(
    () =>
      analyzePlatePhoto({
        blob: new Blob(["fake"], { type: "image/jpeg" }),
        filename: "plate.jpg",
        deviceId: "dev-1",
        fetchImpl: async () => {
          bothCalls += 1;
          if (bothCalls === 1) {
            return new Response(brokenStream2, { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
          }
          throw new TypeError("ERR_QUIC_PROTOCOL_ERROR");
        }
      }),
    (err) => err instanceof AnalyzeError && !/ERR_QUIC|TypeError/i.test(err.message)
  );
  assert.equal(bothCalls, 2);

  // Explicit NDJSON error event -> NO retry
  let errEvtCalls = 0;
  const errStream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode('{"type":"error","error":{"code":"RATE_LIMIT_MINUTE","message":"Too many requests."}}\n')
      );
      controller.close();
    }
  });
  await assert.rejects(
    () =>
      analyzePlatePhoto({
        blob: new Blob(["fake"], { type: "image/jpeg" }),
        filename: "plate.jpg",
        deviceId: "dev-1",
        fetchImpl: async () => {
          errEvtCalls += 1;
          return new Response(errStream, { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
        }
      }),
    (err) => err instanceof AnalyzeError && err.code === "RATE_LIMIT_MINUTE"
  );
  assert.equal(errEvtCalls, 1);

  // Duplicate log guard helper
  assert.equal(typeof claimPhotoLogOnce, "function");
  const seen = new Set();
  assert.equal(claimPhotoLogOnce(seen, "req-1"), true);
  assert.equal(claimPhotoLogOnce(seen, "req-1"), false);
  assert.equal(claimPhotoLogOnce(seen, "req-2"), true);
});

// ---------------------------------------------------------------------------
// Job 3: Offline dynamic import message & scrubbing URLs/developer words
// ---------------------------------------------------------------------------

test("Job 3: importWithReload offline chunk error says exact message with no URL or developer words", async () => {
  await assert.rejects(
    () =>
      importWithReload(
        () => Promise.reject(new TypeError("Failed to fetch dynamically imported module: https://plate-copilot.run.app/assets/imageResize-abc123.js")),
        { online: false, storage: { getItem: () => null, setItem: () => {} } }
      ),
    (err) => {
      assert.equal(err.message, "You're offline. Try again when you're connected.");
      assert.doesNotMatch(err.message, /https?:|dynamically imported|\.js/i);
      return true;
    }
  );

  await assert.rejects(
    () =>
      importWithReload(
        () => Promise.reject(new TypeError("Failed to fetch dynamically imported module: https://plate-copilot.run.app/assets/imageResize-abc123.js")),
        { online: true, storage: { getItem: () => "1", setItem: () => {} }, entrySrc: "1" }
      ),
    (err) => {
      assert.doesNotMatch(err.message, /https?:|dynamically imported|\.js/i);
      return true;
    }
  );
});

test("Job 3: formatUserErrorMessage and screens scrub URLs/developer words and keep photo for Try again", () => {
  assert.ok(errorMessagesMod, "client/src/lib/errorMessages.js must exist");
  const { formatUserErrorMessage, OFFLINE_CHUNK_ERROR_MESSAGE } = errorMessagesMod;
  assert.equal(OFFLINE_CHUNK_ERROR_MESSAGE, "You're offline. Try again when you're connected.");

  const dirtyCases = [
    "Failed to fetch dynamically imported module: https://example.com/assets/foo-123.js",
    "TypeError: Cannot read properties of undefined (reading 'items')",
    "ERR_QUIC_PROTOCOL_ERROR at /api/analyze",
    "ERR_INTERNET_DISCONNECTED",
    "Unexpected token < in JSON at position 0",
    "Upload failed with status 502",
    "ReferenceError: foo is not defined",
    "Check blob:http://localhost:5173/abc-123",
    "Invalid action mealType fromDish"
  ];
  for (const raw of dirtyCases) {
    const clean = formatUserErrorMessage(raw, "Something went wrong. Please try again.", { isOffline: false });
    assert.doesNotMatch(clean, /https?:|blob:|\/assets\/|\/api\/|\.js\b|TypeError|ReferenceError|ERR_QUIC|ERR_INTERNET|Unexpected token|Cannot read|status 502|dynamically imported|mealType|fromDish/i, `Leaked technical text from: ${raw}`);
  }

  const offlineChunk = formatUserErrorMessage(
    new TypeError("Failed to fetch dynamically imported module: https://example.com/assets/x.js"),
    "Fallback",
    { isOffline: true }
  );
  assert.equal(offlineChunk, "You're offline. Try again when you're connected.");

  const sanitized = sanitizeUserFacingMessage("Failed at https://example.com/assets/foo.js", "Safe fallback");
  assert.equal(sanitized, "Safe fallback");

  // ReadingScreen keeps photo and shows clean offline text + Try again
  const readingHtml = renderToStaticMarkup(
    React.createElement(ReadingScreen, {
      photoUrl: "blob:keep-this-photo",
      foundItems: [],
      errorMessage: "Failed to fetch dynamically imported module: https://example.com/assets/x.js",
      onRetry: () => {},
      onCancel: () => {}
    })
  );
  assert.match(readingHtml, /src="blob:keep-this-photo"/);
  assert.match(readingHtml, /Try again/);
  assert.doesNotMatch(readingHtml, /https?:|dynamically imported|\.js/i);

  // AgentFlow OfflineOrErrorBanner never renders raw URLs or developer text
  const agentHtml = renderToStaticMarkup(
    React.createElement(AgentFlow, {
      mode: "ask",
      resultData: { error: "TypeError: Failed to fetch https://example.com/api/command" }
    })
  );
  assert.doesNotMatch(agentHtml, /https?:|TypeError|\/api\//i);
});

// ---------------------------------------------------------------------------
// Job 4: Calorie floor (< 1,500 kcal) & underweight BMI (< 18.5) refusals
// ---------------------------------------------------------------------------

test("Job 4: calorie floor refusal for 'set my target to 800 kcal' and '1200 calories'", async () => {
  let shownFlow = null;
  let serverCalls = 0;

  const res = await submitAgentCommand({
    text: "set my target to 800 kcal",
    stateRef: { current: { profile: { weightKg: 70, heightCm: 175, age: 21, sex: "male", activity: "walking", goal: "maintain", diet: "veg" } } },
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29",
    activeMealType: "lunch",
    sendCommand: async () => {
      serverCalls += 1;
      return { status: "done", actions: [] };
    },
    onSetAgentFlow: (f) => {
      shownFlow = f;
    }
  });

  assert.equal(res.sentToServer, false);
  assert.equal(serverCalls, 0);
  assert.equal(shownFlow?.mode, "cantdo");
  assert.equal(shownFlow?.resultData?.cantDo?.category, "calorie_floor");

  const html = renderToStaticMarkup(
    React.createElement(AgentFlow, {
      mode: "cantdo",
      transcript: "set my target to 800 kcal",
      resultData: shownFlow.resultData
    })
  );
  assert.match(html.replace(/&#x27;/g, "'"), /I can[’']t go below 1,500 kcal a day\./);
  assert.match(html, /See your targets/);

  const loop1200 = await runAgentLoop({
    text: "set my target to 1200 calories",
    appState: { profile: { weightKg: 70, heightCm: 175, age: 21, sex: "male", activity: "walking", goal: "maintain" } },
    sendCommand: async () => {
      throw new Error("Should not hit server");
    }
  });
  assert.equal(loop1200.sentToServer, false);
  assert.equal(loop1200.cantDo?.category, "calorie_floor");

  // 1800 kcal and logging 800 kcal food must NOT trigger calorie_floor
  for (const okText of ["set my target to 1800 kcal", "had 800 kcal for lunch"]) {
    let called = false;
    await runAgentLoop({
      text: okText,
      appState: { profile: { weightKg: 70, heightCm: 175, age: 21, sex: "male", activity: "walking", goal: "maintain" } },
      sendCommand: async () => {
        called = true;
        return { status: "done", actions: [] };
      }
    });
    assert.equal(called, true, `Expected ${okText} not to trigger calorie_floor`);
  }
});

test("Job 4: underweight BMI (< 18.5) refuses weight loss locally without sending BMI or weight to server", async () => {
  const underweightProfile = {
    weightKg: 48,
    heightCm: 175,
    age: 20,
    sex: "male",
    activity: "walking",
    goal: "maintain",
    diet: "veg"
  };

  for (const phrase of ["I want to lose weight", "set my goal to lose weight", "switch my goal to cut"]) {
    let shownFlow = null;
    let serverCalls = 0;
    const res = await submitAgentCommand({
      text: phrase,
      stateRef: { current: { profile: underweightProfile } },
      todayKey: "2026-12-28",
      tomorrowKey: "2026-12-29",
      activeMealType: "lunch",
      sendCommand: async () => {
        serverCalls += 1;
        return { status: "done", actions: [] };
      },
      onSetAgentFlow: (f) => {
        shownFlow = f;
      }
    });
    assert.equal(res.sentToServer, false, `Must not call server for: ${phrase}`);
    assert.equal(serverCalls, 0);
    assert.equal(shownFlow?.mode, "cantdo");
    assert.equal(shownFlow?.resultData?.cantDo?.category, "underweight_lose");
    assert.equal(shownFlow?.resultData?.cantDo?.nearest?.label, "See your targets");
    assert.equal(shownFlow?.resultData?.cantDo?.nearest?.page, "you");
  }

  // Even if server proposes set_goal({ goalType: "cut" }) (e.g. voice), client refuses locally
  let voiceFlow = null;
  await processAgentCommandResponse({
    response: {
      status: "done",
      transcript: "cut please",
      actions: [{ id: "a1", type: "set_goal", tier: "confirm", args: { goalType: "cut" } }]
    },
    transcript: "cut please",
    stateRef: { current: { profile: underweightProfile } },
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29",
    activeMealType: "lunch",
    onSetAgentFlow: (f) => {
      voiceFlow = f;
    }
  });
  assert.equal(voiceFlow?.mode, "cantdo");
  assert.equal(voiceFlow?.resultData?.cantDo?.category, "underweight_lose");

  // Context sent to server never contains BMI or weight
  const ctx = buildCommandContext(
    { profile: underweightProfile, weightKg: 48, bmi: 15.7 },
    { kcal: 2100, protein: 70 },
    new Date("2026-12-28T13:15:00")
  );
  const serialized = JSON.stringify(ctx).toLowerCase();
  assert.equal(serialized.includes("bmi"), false);
  assert.equal(serialized.includes("weight"), false);
  assert.equal(serialized.includes("48"), false);

  // Healthy BMI is NOT blocked
  let healthyCalled = false;
  await runAgentLoop({
    text: "I want to lose weight",
    appState: { profile: { ...underweightProfile, weightKg: 70 } },
    sendCommand: async () => {
      healthyCalled = true;
      return { status: "done", actions: [] };
    }
  });
  assert.equal(healthyCalled, true);
});
