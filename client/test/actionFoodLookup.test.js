import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { createActionLock } from "../src/agent/actionExecutor.js";
import { buildCommandContextForState, createAgentHandlers } from "../src/app/agentHandlers.js";
import {
  applyDraftCommand,
  submitAgentCommand
} from "../src/app/agentController.js";
import { getLogicalDayKey, shiftDayKey } from "../src/lib/dayBoundary.js";
import { hasUnresolvedLookupItems } from "../src/photo/checkLogLogic.js";
import {
  LOOKUP_FAILED_TEXT,
  LOOKUP_LOADING_TEXT,
  resolveActionItemViaProducts
} from "../src/agent/actionFoodLookup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

const NOW = new Date(2026, 11, 28, 17, 30); // Monday 5:30 PM -> snacks
const TODAY_KEY = getLogicalDayKey(NOW);
const TOMORROW_KEY = shiftDayKey(TODAY_KEY, 1);

let vite;
let CheckLogScreen;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ CheckLogScreen } = await vite.ssrLoadModule("/src/photo/CheckLogScreen.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

function stripTags(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t\r\n]+/g, " ")
    .trim();
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function extractPrimaryLogButtonDisabled(html) {
  const match = /<button\b([^>]*)>\s*Log\s+(?:breakfast|lunch|snacks|dinner|meal)\s*<\/button>/i.exec(html);
  assert.ok(match, `Expected primary Log button in HTML: ${html.slice(0, 500)}`);
  return /\bdisabled(?:\s|=|$)/i.test(match[1]);
}

function makeHarness({
  activeMealType = "lunch",
  meals = [],
  fetchImpl = null,
  isOffline = false
} = {}) {
  const stateRef = {
    current: {
      deviceId: "dev-lookup-test",
      profile: { age: 21, sex: "male", heightCm: 175, weightKg: 70, activity: "walking", goal: "maintain", diet: "nonveg" },
      preferences: { allergies: [], dislikes: [] },
      meals: meals.map((m) => ({ ...m, items: m.items.map((it) => ({ ...it })) })),
      plansByDate: {},
      waterByDate: {},
      favourites: [],
      skippedMealsByDate: {},
      mealDraft: null,
      dishMemory: { prep: {}, photoNames: {} },
      canteen: { uploadedAt: NOW.getTime(), items: [] },
      menu: { uploadedAt: NOW.getTime(), days: [] }
    }
  };

  let openedDraft = null;
  let currentMealType = activeMealType;
  const lock = createActionLock();
  const lastActionUndoRef = { current: null };

  const persistState = (updater) => {
    stateRef.current = typeof updater === "function" ? updater(stateRef.current) : updater;
  };

  const defaultFetch = async () => {
    throw new Error("Unexpected network call to /api/products/resolve");
  };

  const handlers = createAgentHandlers({
    stateRef,
    todayKey: TODAY_KEY,
    tomorrowKey: TOMORROW_KEY,
    screenDayKey: TODAY_KEY,
    activeMealType: currentMealType,
    lastActionUndoRef,
    fetchImpl: fetchImpl || defaultFetch,
    isOffline,
    appendMealWithNotice: (meal) => {
      persistState((prev) => ({ ...prev, meals: [meal, ...prev.meals] }));
    },
    persistState,
    setActiveMealType: (slot) => { currentMealType = slot; },
    setSelectedDayKey: () => {},
    setActiveAddBite: () => {},
    setWaterToast: () => {},
    handleAtePlannedHome: () => {},
    handleLogFavourite: () => {},
    handleSameAsLastTime: () => {},
    handleUpdateMeal: (nextMeal) => {
      persistState((prev) => ({
        ...prev,
        meals: prev.meals.map((m) => (m.id === nextMeal.id ? nextMeal : m))
      }));
    },
    handleAddWater: () => {},
    handleUndoWater: () => {},
    handleSaveFavourite: () => {},
    navigateAgentPage: () => {},
    handleSavePlanForDate: () => {},
    handleGenerateTomorrowPlan: async () => null,
    handleGenerateTodayPlan: async () => null,
    handleGeneratePlanForDate: async () => null,
    handleSaveProfileFromYou: () => {},
    handleUpdatePreferences: () => {},
    handleRemoveFavourite: () => {},
    handleUpdatePlanMealItems: () => {},
    handleUpdateMenu: () => {},
    handleDeleteMeals: () => {},
    handleSetWaterMl: () => {},
    handleSkipMeal: () => {},
    handleSkipDay: () => {},
    handleUndoLastAction: () => false,
    handleUpdateCanteen: () => {},
    onOpenMealDraft: (draft) => {
      const saved = { id: draft.draftId || "draft-lookup-1", ...draft, createdAt: NOW.getTime() };
      openedDraft = saved;
      persistState((prev) => ({ ...prev, mealDraft: saved }));
    },
    onUpdateMealDraftItem: (itemId, resolvedItem) => {
      if (openedDraft) {
        openedDraft = {
          ...openedDraft,
          items: (openedDraft.items || []).map((it) => (it?.id === itemId ? resolvedItem : it))
        };
      }
    },
    onCancelDraftOpen: () => {
      openedDraft = null;
    }
  });

  function renderCheckScreen(draftOverride = openedDraft) {
    assert.ok(draftOverride, "Expected CheckLogScreen draft to be open");
    return renderToStaticMarkup(
      React.createElement(CheckLogScreen, {
        mode: "draft",
        source: draftOverride.source || "text",
        mealType: draftOverride.mealType || currentMealType,
        targetDayKey: draftOverride.dayKey || TODAY_KEY,
        todayKey: TODAY_KEY,
        items: draftOverride.items || [],
        dayTotals: { kcal: 0, protein: 0 },
        targets: { kcal: 2200, protein: 80 },
        deviceId: "dev-lookup-test",
        isOffline,
        onSubmit: () => {},
        onSecondary: () => {},
        onBack: () => {}
      })
    );
  }

  return {
    stateRef,
    handlers,
    lock,
    getOpenedDraft: () => openedDraft,
    renderCheckScreen,
    async submit(text, sendCommand) {
      const context = buildCommandContextForState({
        latestState: stateRef.current,
        todayKey: TODAY_KEY,
        activeMealType: currentMealType,
        currentPage: "home",
        selectedDayKey: TODAY_KEY,
        hasDraft: Boolean(stateRef.current.mealDraft),
        draftMealType: stateRef.current.mealDraft?.mealType || "",
        now: NOW
      });
      return submitAgentCommand({
        text,
        context,
        appState: { ...stateRef.current, todayKey: TODAY_KEY, screenDayKey: TODAY_KEY },
        now: NOW,
        sendCommand,
        stateRef,
        todayKey: TODAY_KEY,
        tomorrowKey: TOMORROW_KEY,
        screenDayKey: TODAY_KEY,
        activeMealType: currentMealType,
        handlers,
        lock,
        onSetAgentFlow: () => {}
      });
    }
  };
}

test('1. "add 2 roti" edit action with no nutrition looks up Chapati in dish table (80 g, 240 kcal, Typical value)', async () => {
  const resolveCalls = [];
  const h = makeHarness({
    activeMealType: "lunch",
    meals: [],
    fetchImpl: async (url, opts) => {
      resolveCalls.push({ url, opts });
      throw new Error("Should not call /api/products/resolve for roti");
    }
  });

  const res = await h.submit("add 2 roti", async () => ({
    status: "done",
    transcript: "add 2 roti",
    actions: [
      {
        id: "e-roti-1",
        type: "edit_logged_item",
        tier: "do",
        args: { dish: "roti", count: 2, op: "add" }
      }
    ]
  }));

  assert.equal(resolveCalls.length, 0);
  assert.equal(res?.outcome?.rejectedActions?.length || 0, 0);
  const draft = h.getOpenedDraft();
  assert.ok(draft, "Check screen draft should open");
  assert.equal(draft.items.length, 1);

  const item = draft.items[0];
  assert.equal(item.item, "Chapati");
  assert.equal(item.quantity, 2);
  assert.equal(item.count, 2);
  assert.equal(item.unit, "pieces");
  assert.equal(item.gramsPerPiece, 40);
  assert.equal(item.grams, 80);
  assert.equal(item.kcal, 240);
  assert.equal(item.protein, 8);
  assert.equal(typeof item.carbs === "number" && item.carbs > 0, true);
  assert.equal(typeof item.fat === "number" && item.fat > 0, true);
  assert.equal(item.nutritionSource, "typical-value");
  assert.equal(item.lookupStatus, undefined);

  const html = h.renderCheckScreen();
  const text = stripTags(html);
  assert.match(text, /Typical value/);
  assert.match(text, /240\u00A0kcal/);
  assert.match(text, /8\u00A0g protein/);
  assert.match(text, /\d+\u00A0g carbs/);
  assert.match(text, /\d+\u00A0g fat/);
  assert.doesNotMatch(text, /Gemini estimate/i);
  assert.doesNotMatch(text, /not counted/i);
  assert.equal(extractPrimaryLogButtonDisabled(html), false);
});

test('2. "ek anda bhi" edit action (anda & egg) defaults to Boiled Egg from dish table', async () => {
  for (const dishArg of ["anda", "egg"]) {
    const resolveCalls = [];
    const h = makeHarness({
      activeMealType: "breakfast",
      meals: [],
      fetchImpl: async (url) => {
        resolveCalls.push(url);
        throw new Error(`Should not call /api/products/resolve for ${dishArg}`);
      }
    });

    const res = await h.submit("ek anda bhi", async () => ({
      status: "done",
      transcript: "ek anda bhi",
      actions: [
        {
          id: `e-egg-${dishArg}`,
          type: "edit_logged_item",
          tier: "do",
          args: { dish: dishArg, count: 1, op: "add" }
        }
      ]
    }));

    assert.equal(resolveCalls.length, 0, `No products call expected for ${dishArg}`);
    assert.equal(res?.outcome?.rejectedActions?.length || 0, 0);
    const draft = h.getOpenedDraft();
    assert.ok(draft);
    const item = draft.items[0];
    assert.equal(item.unit, "pieces");
    assert.equal(item.gramsPerPiece, 50);
    assert.equal(item.grams, 50);
    assert.equal(item.kcal, 78);
    assert.equal(item.protein, 6.5);
    assert.equal(item.nutritionSource, "typical-value");

    const html = h.renderCheckScreen();
    const text = stripTags(html);
    assert.match(text, /Typical value/);
    assert.match(text, /78\u00A0kcal/);
    assert.match(text, /Boiled/);
    assert.doesNotMatch(text, /Gemini estimate/i);
    assert.doesNotMatch(text, /not counted/i);
    assert.equal(extractPrimaryLogButtonDisabled(html), false);
  }
});

test('3. "add banana to breakfast" (count: 1 and unquantified) opens breakfast with 1 Banana from table', async () => {
  for (const tc of [
    { label: "explicit count 1", args: { dish: "banana", count: 1, op: "add", mealType: "breakfast" } },
    { label: "unquantified", args: { dish: "banana", op: "add", mealType: "breakfast" } }
  ]) {
    const resolveCalls = [];
    const h = makeHarness({
      activeMealType: "lunch",
      meals: [],
      fetchImpl: async (url) => {
        resolveCalls.push(url);
        throw new Error(`Should not call /api/products/resolve for banana (${tc.label})`);
      }
    });

    const res = await h.submit("add banana to breakfast", async () => ({
      status: "done",
      transcript: "add banana to breakfast",
      actions: [
        {
          id: `e-banana-${tc.label}`,
          type: "edit_logged_item",
          tier: "do",
          args: tc.args
        }
      ]
    }));

    assert.equal(resolveCalls.length, 0);
    assert.equal(res?.outcome?.rejectedActions?.length || 0, 0);
    const draft = h.getOpenedDraft();
    assert.ok(draft, `Draft should open for ${tc.label}`);
    assert.equal(draft.mealType, "breakfast");
    const item = draft.items[0];
    assert.equal(item.item, "Banana");
    assert.equal(item.unit, "pieces");
    assert.equal(item.gramsPerPiece, 110);
    assert.equal(item.grams, 110);
    assert.equal(item.kcal, 99);
    assert.equal(item.protein, 1.2);
    assert.equal(item.nutritionSource, "typical-value");

    const html = h.renderCheckScreen();
    const text = stripTags(html);
    assert.match(text, /Typical value/);
    assert.match(text, /99\u00A0kcal/);
    assert.doesNotMatch(text, /Gemini estimate/i);
    assert.doesNotMatch(text, /not counted/i);
    assert.equal(extractPrimaryLogButtonDisabled(html), false);
  }
});

test('4. "add 2 oreo" calls /api/products/resolve, shows "Looking it up…" while loading, then updates to Open Food Facts', async () => {
  const deferred = createDeferred();
  const requests = [];
  const h = makeHarness({
    activeMealType: "snacks",
    meals: [],
    fetchImpl: async (url, opts) => {
      requests.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
      return deferred.promise;
    }
  });

  const res = await h.submit("add 2 oreo", async () => ({
    status: "done",
    transcript: "add 2 oreo",
    actions: [
      {
        id: "e-oreo-1",
        type: "edit_logged_item",
        tier: "do",
        args: { dish: "oreo", count: 2, op: "add" }
      }
    ]
  }));

  const draftBefore = h.getOpenedDraft();
  assert.ok(draftBefore, "Draft should open immediately while lookup runs");
  assert.equal(draftBefore.items[0].lookupStatus, "loading");
  assert.equal(hasUnresolvedLookupItems(draftBefore.items), true);

  const htmlBefore = h.renderCheckScreen(draftBefore);
  const textBefore = stripTags(htmlBefore);
  assert.match(textBefore, new RegExp(LOOKUP_LOADING_TEXT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(textBefore, /not counted/i);
  assert.doesNotMatch(textBefore, /not known/i);
  assert.doesNotMatch(textBefore, /Gemini estimate/i);
  assert.equal(extractPrimaryLogButtonDisabled(htmlBefore), true);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/products/resolve");
  assert.equal(requests[0].body.query, "oreo");
  assert.equal(requests[0].body.quantity, 2);
  assert.notEqual(requests[0].body.unit, "katori");

  const lookupPromise = res?.outcome?.doneActions?.[0]?.result?.lookupPromise;
  assert.ok(lookupPromise, "Expected lookupPromise on draft result");

  deferred.resolve(
    new Response(
      JSON.stringify({
        product: {
          id: "off:oreo",
          name: "Oreo",
          displayName: "Oreo",
          brand: "Cadbury",
          unit: "pieces",
          gramsPerUnit: 9.5,
          per100g: { kcal: 486, protein: 4.9, carbs: 72.8, fat: 19.4 },
          allergens: ["wheat", "soya"],
          allergensKnown: true,
          nutritionSource: "open-food-facts"
        },
        nutritionSource: "open-food-facts"
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  );

  await lookupPromise;

  const draftAfter = h.getOpenedDraft();
  const item = draftAfter.items[0];
  assert.equal(item.grams, 19);
  assert.equal(item.kcal, 92);
  assert.equal(item.protein, 0.9);
  assert.equal(item.unit, "pieces");
  assert.equal(item.count, 2);
  assert.equal(item.nutritionSource, "open-food-facts");
  assert.equal(item.lookupStatus, undefined);
  assert.equal(hasUnresolvedLookupItems(draftAfter.items), false);

  const htmlAfter = h.renderCheckScreen(draftAfter);
  const textAfter = stripTags(htmlAfter);
  assert.match(textAfter, /Open Food Facts/);
  assert.match(textAfter, /92\u00A0kcal/);
  assert.doesNotMatch(textAfter, /Looking it up/i);
  assert.doesNotMatch(textAfter, /not counted/i);
  assert.equal(extractPrimaryLogButtonDisabled(htmlAfter), false);
});

test('5. Unknown food ("add 1 litti chokha") goes to /api/products/resolve and shows Gemini estimate after resolving', async () => {
  const deferred = createDeferred();
  const requests = [];
  const h = makeHarness({
    activeMealType: "dinner",
    meals: [],
    fetchImpl: async (url, opts) => {
      requests.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
      return deferred.promise;
    }
  });

  const res = await h.submit("add 1 litti chokha", async () => ({
    status: "done",
    transcript: "add 1 litti chokha",
    actions: [
      {
        id: "e-litti-1",
        type: "edit_logged_item",
        tier: "do",
        args: { dish: "litti chokha", count: 1, op: "add" }
      }
    ]
  }));

  const htmlBefore = h.renderCheckScreen();
  const textBefore = stripTags(htmlBefore);
  assert.match(textBefore, /Looking it up…/);
  assert.doesNotMatch(textBefore, /not counted/i);
  assert.doesNotMatch(textBefore, /not known/i);
  assert.equal(extractPrimaryLogButtonDisabled(htmlBefore), true);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/products/resolve");
  assert.equal(requests[0].body.query, "litti chokha");

  const lookupPromise = res?.outcome?.doneActions?.[0]?.result?.lookupPromise;
  assert.ok(lookupPromise);

  deferred.resolve(
    new Response(
      JSON.stringify({
        product: {
          id: "est:litti",
          name: "Litti chokha",
          displayName: "Litti chokha",
          unit: "pieces",
          gramsPerUnit: 120,
          per100g: { kcal: 240, protein: 7.5, carbs: 34, fat: 8 },
          allergens: [],
          allergensKnown: false,
          nutritionSource: "gemini-estimate"
        },
        nutritionSource: "gemini-estimate"
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  );

  await lookupPromise;

  const draftAfter = h.getOpenedDraft();
  const item = draftAfter.items[0];
  assert.equal(item.grams, 120);
  assert.equal(item.kcal, 288);
  assert.equal(item.protein, 9);
  assert.equal(item.nutritionSource, "gemini-estimate");
  assert.equal(item.lookupStatus, undefined);

  const htmlAfter = h.renderCheckScreen(draftAfter);
  const textAfter = stripTags(htmlAfter);
  assert.match(textAfter, /Gemini estimate/);
  assert.match(textAfter, /288\u00A0kcal/);
  assert.doesNotMatch(textAfter, /not counted/i);
  assert.equal(extractPrimaryLogButtonDisabled(htmlAfter), false);
});

test('6. Failed lookup shows "Couldn\'t look this up. Try again", disables Log, blocks finish command, and retries cleanly', async () => {
  const deferred = createDeferred();
  const h = makeHarness({
    activeMealType: "snacks",
    meals: [],
    fetchImpl: async () => deferred.promise
  });

  const res = await h.submit("add 1 mystery snack", async () => ({
    status: "done",
    transcript: "add 1 mystery snack",
    actions: [
      {
        id: "e-fail-1",
        type: "edit_logged_item",
        tier: "do",
        args: { dish: "mystery snack", count: 1, op: "add" }
      }
    ]
  }));

  const htmlLoading = h.renderCheckScreen();
  const textLoading = stripTags(htmlLoading);
  assert.match(textLoading, /Looking it up…/);
  assert.doesNotMatch(textLoading, /not counted/i);
  assert.doesNotMatch(textLoading, /not known/i);
  assert.equal(extractPrimaryLogButtonDisabled(htmlLoading), true);

  const lookupPromise = res?.outcome?.doneActions?.[0]?.result?.lookupPromise;
  assert.ok(lookupPromise);

  deferred.resolve(
    new Response(
      JSON.stringify({ error: { code: "UPSTREAM_ERROR", message: "Boom" } }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    )
  );

  await lookupPromise;

  const draftFailed = h.getOpenedDraft();
  const failedItem = draftFailed.items[0];
  assert.equal(failedItem.lookupStatus, "failed");
  assert.equal(failedItem.kcal, null);
  assert.equal(failedItem.protein, null);
  assert.equal(hasUnresolvedLookupItems(draftFailed.items), true);

  const htmlFailed = h.renderCheckScreen(draftFailed);
  const textFailed = stripTags(htmlFailed);
  assert.match(textFailed, /Couldn't look this up\. Try again/);
  assert.doesNotMatch(textFailed, /not counted/i);
  assert.doesNotMatch(textFailed, /not known/i);
  assert.doesNotMatch(textFailed, /Gemini estimate/i);
  assert.equal(extractPrimaryLogButtonDisabled(htmlFailed), true);

  // Voice/bar "finish" command must NOT log a failed lookup with 0 kcal in silence
  const finishRes = await applyDraftCommand({
    text: "finish",
    draftMealType: "snacks",
    draftItems: draftFailed.items,
    draftDayKey: TODAY_KEY,
    draftSource: "text"
  });
  assert.equal(finishRes.ok, false);
  assert.equal(finishRes.finished, false);
  assert.equal(finishRes.statusMessage, LOOKUP_FAILED_TEXT);

  // Retrying against a now-succeeding /api/products/resolve populates real nutrition and enables logging
  const retried = await resolveActionItemViaProducts(failedItem, {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          product: {
            id: "off:mystery",
            name: "Mystery snack",
            displayName: "Mystery snack",
            unit: "pieces",
            gramsPerUnit: 50,
            per100g: { kcal: 400, protein: 8, carbs: 50, fat: 18 },
            allergens: [],
            allergensKnown: false,
            nutritionSource: "open-food-facts"
          },
          nutritionSource: "open-food-facts"
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
  });

  assert.equal(retried.lookupStatus, undefined);
  assert.equal(retried.kcal, 200);
  assert.equal(retried.protein, 4);
  assert.equal(retried.nutritionSource, "open-food-facts");

  const draftRetried = { ...draftFailed, items: [retried] };
  assert.equal(hasUnresolvedLookupItems(draftRetried.items), false);
  const htmlRetried = h.renderCheckScreen(draftRetried);
  assert.equal(extractPrimaryLogButtonDisabled(htmlRetried), false);
  assert.match(stripTags(htmlRetried), /200\u00A0kcal/);
});
