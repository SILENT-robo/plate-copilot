import assert from "node:assert/strict";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { generateAndSavePlanTask } from "../src/app/deferredActions.js";
import { analyzePlatePhoto, clearAnalyzeSessionCache } from "../src/lib/analyzeClient.js";
import { DAILY_LIMIT_MESSAGE, MINUTE_LIMIT_MESSAGE, formatUserErrorMessage } from "../src/lib/errorMessages.js";
import { normalizeAnalyzedItem } from "../src/lib/nutrition.js";
import { clearPlanSessionCache, generateDayPlan } from "../src/lib/planClient.js";
import { clearProductsSessionCache, resolveProduct } from "../src/lib/productsClient.js";
import { buildAteAsPlannedMeal, findSameAsYesterdayCandidate } from "../src/lib/quickLog.js";
import { addWaterToDate } from "../src/lib/water.js";
import { searchDishes, stepCheckLogItem } from "../src/photo/checkLogLogic.js";
import { runParallelPhotoFlow } from "../src/photo/photoCheckMerge.js";
import { buildProgressModel } from "../src/week/progressLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

let vite;
let ReadingScreen;
let AgentFlow;
let HomeView;
let CheckLogScreen;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ ReadingScreen } = await vite.ssrLoadModule("/src/photo/ReadingScreen.jsx"));
  ({ AgentFlow } = await vite.ssrLoadModule("/src/agent/AgentFlow.jsx"));
  ({ HomeView } = await vite.ssrLoadModule("/src/home/HomeView.jsx"));
  ({ CheckLogScreen } = await vite.ssrLoadModule("/src/photo/CheckLogScreen.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

test("formatUserErrorMessage preserves exact daily and minute limit messages", () => {
  assert.equal(formatUserErrorMessage({ code: "RATE_LIMIT_DAILY", message: "other" }), DAILY_LIMIT_MESSAGE);
  assert.equal(formatUserErrorMessage({ code: "RATE_LIMIT_MINUTE", message: "other" }), MINUTE_LIMIT_MESSAGE);
});

test("runParallelPhotoFlow never leaves 'Checking the names…' hanging when Hydrogen 429s", async () => {
  let flowState = null;
  const result = await runParallelPhotoFlow({
    file: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }),
    requestId: "req-h429",
    draftId: "draft-h429",
    chosenMealType: "lunch",
    targetDayKey: "2026-12-28",
    returnToDayKey: null,
    hints: [],
    objectUrl: "blob:fake",
    deviceId: "11111111-1111-4111-8111-111111111111",
    signal: new AbortController().signal,
    preparePhotoForUpload: async (f) => ({ blob: f, filename: "plate.jpg" }),
    analyzePlatePhoto: async ({ onDraft }) => {
      onDraft({
        items: [{ item: "Yellow Dal", count: 1, grams: 150, kcal: 165, protein: 9, carbs: 22.5, fat: 4.5, per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 }, confidence: "high" }],
        totals: { kcal: 165, protein: 9, carbs: 22.5, fat: 4.5 }
      });
      return {
        items: [{ item: "Yellow Dal", count: 1, grams: 150, kcal: 165, protein: 9, carbs: 22.5, fat: 4.5, per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 }, confidence: "high" }],
        totals: { kcal: 165, protein: 9, carbs: 22.5, fat: 4.5 },
        checked: false
      };
    },
    normalizeAnalyzedItem,
    genId: () => "id-1",
    setStageMessage: () => {},
    setPhotoFlow: (updater) => {
      flowState = typeof updater === "function" ? updater(flowState) : updater;
    },
    getPhotoFlow: () => flowState,
    persistMealDraft: () => {},
    getPendingLog: () => null,
    clearPendingLog: () => {},
    getEdits: () => null,
    shownNameDiffRequestIds: new Set(),
    setPhotoNameCorrection: () => {},
    scheduleClearChecked: () => {}
  });
  assert.equal(result.handled, true);
  assert.equal(flowState.mode, "check");
  assert.equal(flowState.checkingStatus, "");
  assert.equal(flowState.items.length, 1);
});

test("SSR: ReadingScreen, AgentFlow, HomeView, and CheckLogScreen show nothing extra normally and show Search food on daily limit", () => {
  // Normal state: zero daily-limit UI
  const readingNormal = renderToStaticMarkup(
    React.createElement(ReadingScreen, {
      photoUrl: "",
      foundItems: [],
      errorMessage: "",
      onCancel: () => {},
      onOpenFoodSearch: () => {}
    })
  );
  assert.equal(readingNormal.includes("Search food"), false);
  assert.equal(readingNormal.includes(DAILY_LIMIT_MESSAGE), false);

  // Daily limit on ReadingScreen
  const readingDaily = renderToStaticMarkup(
    React.createElement(ReadingScreen, {
      photoUrl: "",
      foundItems: [],
      errorMessage: DAILY_LIMIT_MESSAGE,
      onCancel: () => {},
      onOpenFoodSearch: () => {}
    })
  );
  assert.equal(readingDaily.includes(DAILY_LIMIT_MESSAGE), true);
  assert.equal(readingDaily.includes("Search food"), true);

  // Minute limit on ReadingScreen
  const readingMinute = renderToStaticMarkup(
    React.createElement(ReadingScreen, {
      photoUrl: "",
      foundItems: [],
      errorMessage: MINUTE_LIMIT_MESSAGE,
      onCancel: () => {},
      onOpenFoodSearch: () => {}
    })
  );
  assert.equal(readingMinute.includes(MINUTE_LIMIT_MESSAGE), true);
  assert.equal(readingMinute.includes("Search food"), false);

  // AgentFlow Ask: normal vs daily limit
  const askNormal = renderToStaticMarkup(
    React.createElement(AgentFlow, {
      mode: "ask",
      resultData: null,
      onClose: () => {},
      onOpenFoodSearch: () => {}
    })
  );
  assert.equal(askNormal.includes("Search food"), false);

  const askDaily = renderToStaticMarkup(
    React.createElement(AgentFlow, {
      mode: "ask",
      resultData: { error: DAILY_LIMIT_MESSAGE },
      onClose: () => {},
      onOpenFoodSearch: () => {}
    })
  );
  assert.equal(askDaily.includes(DAILY_LIMIT_MESSAGE), true);
  assert.equal(askDaily.includes("Search food"), true);

  // HomeView: normal vs daily limit plan error
  const homeNormal = renderToStaticMarkup(
    React.createElement(HomeView, {
      selectedDayKey: "2026-12-28",
      todayKey: "2026-12-28",
      tomorrowKey: "2026-12-29",
      hasMenu: true,
      hasTargets: true,
      planError: "",
      onOpenFoodSearch: () => {}
    })
  );
  assert.equal(homeNormal.includes("Search food"), false);

  const homeDaily = renderToStaticMarkup(
    React.createElement(HomeView, {
      selectedDayKey: "2026-12-28",
      todayKey: "2026-12-28",
      tomorrowKey: "2026-12-29",
      hasMenu: true,
      hasTargets: true,
      planError: DAILY_LIMIT_MESSAGE,
      onOpenFoodSearch: () => {}
    })
  );
  assert.equal(homeDaily.includes(DAILY_LIMIT_MESSAGE), true);
  assert.equal(homeDaily.includes("Search food"), true);

  // CheckLogScreen opened with initialAddOpen: true shows food search input right away
  const checkSearch = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: "draft",
      source: "search",
      mealType: "lunch",
      items: [],
      initialAddOpen: true
    })
  );
  assert.equal(checkSearch.includes("Search"), true);
});

test("Client session caches deduplicate identical photo, plan, and unknown food calls", async () => {
  clearAnalyzeSessionCache();
  clearPlanSessionCache();
  clearProductsSessionCache();

  // Photo session cache
  let analyzeFetches = 0;
  const mockAnalyzeFetch = async () => {
    analyzeFetches += 1;
    return {
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () => ({
        items: [{ item: "Yellow Dal", count: 1, grams: 150, kcal: 165 }],
        totals: { kcal: 165, protein: 9, carbs: 22.5, fat: 4.5 }
      })
    };
  };
  const photoBlob = new Blob([new Uint8Array([10, 20, 30])], { type: "image/jpeg" });
  await analyzePlatePhoto({ blob: photoBlob, filename: "p.jpg", deviceId: "d1", hints: ["Dal"], fetchImpl: mockAnalyzeFetch });
  await analyzePlatePhoto({ blob: photoBlob, filename: "p.jpg", deviceId: "d1", hints: ["Dal"], fetchImpl: mockAnalyzeFetch });
  assert.equal(analyzeFetches, 1);

  // Plan session cache
  let planFetches = 0;
  const mockPlanFetch = async () => {
    planFetches += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        meals: { breakfast: [], lunch: [], snacks: [], dinner: [] },
        canteenAddOns: [],
        totals: { kcal: 2000, protein: 80, carbs: 260, fat: 65 },
        mealTotals: { breakfast: {}, lunch: {}, snacks: {}, dinner: {} },
        offTarget: false
      })
    };
  };
  const planArgs = {
    dateKey: "2026-12-28",
    targets: { kcal: 2000, protein: 80, carbs: 260, fat: 65 },
    menu: { days: [{ day: "any", meals: { breakfast: [{ dish: "Poha", type: "veg" }], lunch: [], snacks: [], dinner: [] } }] },
    canteen: { items: [] },
    diet: "veg",
    fetchImpl: mockPlanFetch
  };
  await generateDayPlan(planArgs);
  await generateDayPlan({ ...planArgs, dateKey: "2026-12-29" });
  assert.equal(planFetches, 1);

  // Product resolve session cache
  let prodFetches = 0;
  const mockProdFetch = async () => {
    prodFetches += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        product: { id: "g:1", name: "Litti Chokha" },
        item: { item: "Litti Chokha", grams: 160 },
        nutritionSource: "gemini-estimate",
        candidates: [],
        needsBrandChoice: false
      })
    };
  };
  await resolveProduct({ query: "litti chokha", fetchImpl: mockProdFetch });
  await resolveProduct({ query: "litti chokha", fetchImpl: mockProdFetch });
  assert.equal(prodFetches, 1);
});

test("generateAndSavePlanTask returns existing valid saved plan without calling server", async () => {
  const savedPlan = {
    dateKey: "2026-12-28",
    outOfDate: false,
    targetsOutOfDate: false,
    targets: { kcal: 2000, protein: 80, carbs: 260, fat: 65 },
    meals: { breakfast: [{ dish: "Poha" }], lunch: [], snacks: [], dinner: [] }
  };
  let setGeneratingCalled = false;
  const result = await generateAndSavePlanTask({
    stateRef: {
      current: {
        profile: { age: 20, sex: "male", heightCm: 175, weightKg: 70, activity: "moderate", goal: "maintain", diet: "veg" },
        menu: { days: [{ day: "any", meals: { breakfast: [{ dish: "Poha", type: "veg" }], lunch: [], snacks: [], dinner: [] } }] },
        plansByDate: { "2026-12-28": savedPlan }
      }
    },
    dateKey: "2026-12-28",
    targetsOverride: { valid: true, kcal: 2000, protein: 80, carbs: 260, fat: 65 },
    abortRef: { current: null },
    setGenerating: () => { setGeneratingCalled = true; },
    setError: () => {},
    missingMenuMessage: "No menu",
    fallbackErrorMessage: "Failed",
    isOffline: false,
    handleSavePlanForDate: () => {
      assert.fail("should not save/refetch when valid plan already exists");
    }
  });
  assert.equal(result, savedPlan);
  assert.equal(setGeneratingCalled, false);
});

test("Non-Gemini client flows (search, I ate this, water, Same as yesterday, edit, progress) work purely locally", () => {
  const matches = searchDishes("dosa");
  assert.ok(matches.length > 0);

  const plan = {
    meals: { breakfast: [{ dish: "Plain Dosa", quantity: 1, unit: "pieces", grams: 100, kcal: 215, protein: 5, carbs: 36, fat: 5.5 }] },
    canteenAddOns: []
  };
  const ateMeal = buildAteAsPlannedMeal(plan, [], "breakfast", new Date("2026-12-28T08:00:00Z"));
  assert.ok(ateMeal && ateMeal.items.length === 1);

  const water = addWaterToDate({}, "2026-12-28", 250);
  assert.equal(water["2026-12-28"].ml, 250);

  const same = findSameAsYesterdayCandidate(
    [{ id: "y-1", dayKey: "2026-12-27", mealType: "breakfast", timestamp: Date.parse("2026-12-27T08:00:00Z"), items: ateMeal.items }],
    "breakfast",
    "2026-12-28"
  );
  assert.ok(same?.meal);

  const edited = stepCheckLogItem(ateMeal.items, 0, 1);
  assert.ok(edited.items[0].grams > ateMeal.items[0].grams);

  const progress = buildProgressModel({ meals: [ateMeal], todayKey: "2026-12-28" });
  assert.ok(progress?.today);
});
