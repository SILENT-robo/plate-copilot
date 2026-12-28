import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import * as dayBoundary from "../src/lib/dayBoundary.js";
import { createActionLock, executeAgentActions } from "../src/agent/actionExecutor.js";
import * as actionExecutorMod from "../src/agent/actionExecutor.js";
import { runAgentLoop } from "../src/agent/agentLoop.js";
import { buildCommandContextForState, createAgentHandlers } from "../src/app/agentHandlers.js";
import * as agentControllerMod from "../src/app/agentController.js";
import { formatMealHeaderLabel } from "../src/photo/checkLogLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

const ISO_DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/;

let vite;
let HomeView;
let DayScreen;
let AgentFlow;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ HomeView } = await vite.ssrLoadModule("/src/home/HomeView.jsx"));
  ({ DayScreen } = await vite.ssrLoadModule("/src/week/DayScreen.jsx"));
  ({ AgentFlow } = await vite.ssrLoadModule("/src/agent/AgentFlow.jsx"));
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
    .replace(/\s+/g, " ")
    .trim();
}

function makeHarness({ now, screenDayKey = "", activeMealType = "dinner", meals = [], plansByDate = {}, waterByDate = {}, skippedMealsByDate = {} }) {
  const todayKey = dayBoundary.getLogicalDayKey(now);
  const tomorrowKey = dayBoundary.shiftDayKey(todayKey, 1);
  const resolvedScreenDayKey = screenDayKey || todayKey;
  const menu = {
    uploadedAt: now.getTime(),
    days: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((day) => ({
      day,
      meals: {
        breakfast: [{ id: `b-${day}`, dish: "Poha", type: "veg" }, { id: `bi-${day}`, dish: "Idli", type: "veg" }],
        lunch: [{ id: `l-${day}`, dish: "Rajma", type: "veg" }, { id: `lr-${day}`, dish: "Steamed Rice", type: "veg" }],
        snacks: [{ id: `s-${day}`, dish: "Tea", type: "veg" }, { id: `ss-${day}`, dish: "Samosa", type: "veg" }],
        dinner: [
          { id: `d-${day}`, dish: "Paneer Curry", type: "veg" },
          { id: `de-${day}`, dish: "Egg Curry", type: "egg" },
          { id: `dc-${day}`, dish: "Chapati", type: "veg" }
        ]
      }
    }))
  };

  const stateRef = {
    current: {
      deviceId: "dev-four-faults",
      profile: { age: 21, sex: "male", heightCm: 175, weightKg: 70, activity: "walking", goal: "maintain", diet: "nonveg" },
      preferences: { allergies: [], dislikes: [] },
      meals: meals.map((m) => ({ ...m, items: m.items.map((it) => ({ ...it })) })),
      plansByDate: { ...plansByDate },
      waterByDate: { ...waterByDate },
      favourites: [],
      skippedMealsByDate: { ...skippedMealsByDate },
      mealDraft: null,
      canteen: { uploadedAt: now.getTime(), items: [] },
      menu
    }
  };

  let activeFlow = null;
  let openedDraft = null;
  let currentActiveMealType = activeMealType;
  let currentSelectedDayKey = resolvedScreenDayKey;
  let batchUndo = null;
  const lock = createActionLock();

  const persistState = (updater) => {
    stateRef.current = typeof updater === "function" ? updater(stateRef.current) : updater;
  };

  const handleUpdateMeal = (nextMeal) => {
    persistState((prev) => ({
      ...prev,
      meals: prev.meals.map((m) => (m.id === nextMeal.id ? nextMeal : m))
    }));
  };

  const appendMealWithNotice = (meal) => {
    persistState((prev) => ({ ...prev, meals: [...prev.meals, meal] }));
  };

  const lastActionUndoRef = { current: null };

  const handlers = createAgentHandlers({
    stateRef,
    todayKey,
    tomorrowKey,
    screenDayKey: resolvedScreenDayKey,
    activeMealType: currentActiveMealType,
    lastActionUndoRef,
    appendMealWithNotice,
    persistState,
    setActiveMealType: (slot) => { currentActiveMealType = slot; },
    setSelectedDayKey: (dk) => { currentSelectedDayKey = dk; },
    setActiveAddBite: () => {},
    setWaterToast: () => {},
    handleAtePlannedHome: () => {},
    handleLogFavourite: () => {},
    handleSameAsLastTime: () => {},
    handleUpdateMeal,
    handleAddWater: (dk, ml) => {
      persistState((prev) => ({
        ...prev,
        waterByDate: {
          ...(prev.waterByDate || {}),
          [dk]: { ml: (prev.waterByDate?.[dk]?.ml || 0) + ml, goalMl: 2500 }
        }
      }));
    },
    handleUndoWater: (dk) => {
      persistState((prev) => ({
        ...prev,
        waterByDate: {
          ...(prev.waterByDate || {}),
          [dk]: { ml: Math.max(0, (prev.waterByDate?.[dk]?.ml || 0) - 250), goalMl: 2500 }
        }
      }));
    },
    handleSaveFavourite: () => {},
    navigateAgentPage: () => {},
    handleSavePlanForDate: (dk, plan) => {
      persistState((prev) => ({ ...prev, plansByDate: { ...(prev.plansByDate || {}), [dk]: plan } }));
    },
    handleGenerateTomorrowPlan: async () => null,
    handleGenerateTodayPlan: async () => null,
    handleGeneratePlanForDate: async () => null,
    handleSaveProfileFromYou: () => {},
    handleUpdatePreferences: () => {},
    handleRemoveFavourite: () => {},
    handleUpdatePlanMealItems: () => {},
    handleUpdateMenu: () => {},
    handleDeleteMeals: (ids) => {
      const rm = new Set(ids);
      persistState((prev) => ({ ...prev, meals: prev.meals.filter((m) => !rm.has(m.id)) }));
    },
    handleSetWaterMl: (dk, ml) => {
      persistState((prev) => ({
        ...prev,
        waterByDate: { ...(prev.waterByDate || {}), [dk]: { ml, goalMl: 2500 } }
      }));
    },
    handleSkipMeal: (mealType, dk, reason = "skipped") => {
      persistState((prev) => ({
        ...prev,
        skippedMealsByDate: {
          ...(prev.skippedMealsByDate || {}),
          [dk]: { ...(prev.skippedMealsByDate?.[dk] || {}), [mealType]: { reason, timestamp: now.getTime() } }
        }
      }));
    },
    handleSkipDay: (dk, reason = "mess_closed") => {
      persistState((prev) => ({
        ...prev,
        skippedMealsByDate: {
          ...(prev.skippedMealsByDate || {}),
          [dk]: {
            breakfast: { reason, timestamp: now.getTime() },
            lunch: { reason, timestamp: now.getTime() },
            snacks: { reason, timestamp: now.getTime() },
            dinner: { reason, timestamp: now.getTime() }
          }
        }
      }));
    },
    handleUndoLastAction: () => false,
    handleUpdateCanteen: () => {},
    onOpenMealDraft: (draft) => {
      const saved = { id: "draft-1", ...draft, createdAt: now.getTime() };
      openedDraft = saved;
      persistState((prev) => ({ ...prev, mealDraft: saved }));
    },
    onCancelDraftOpen: () => {
      openedDraft = null;
    }
  });

  return {
    stateRef,
    todayKey,
    tomorrowKey,
    screenDayKey: resolvedScreenDayKey,
    lock,
    handlers,
    getActiveFlow: () => activeFlow,
    getOpenedDraft: () => openedDraft,
    getBatchUndo: () => batchUndo,
    getCurrentSelectedDayKey: () => currentSelectedDayKey,
    setActiveFlow: (f) => { activeFlow = f; },
    submit: async ({ text, sendCommand, signal, isCancelled, onActionDone }) => {
      const context = buildCommandContextForState({
        latestState: stateRef.current,
        todayKey,
        activeMealType: currentActiveMealType,
        currentPage: resolvedScreenDayKey !== todayKey ? (resolvedScreenDayKey < todayKey ? "day" : "home") : "home",
        selectedDayKey: resolvedScreenDayKey,
        now
      });
      const res = await agentControllerMod.submitAgentCommand({
        text,
        context,
        appState: { ...stateRef.current, todayKey, screenDayKey: resolvedScreenDayKey },
        now,
        signal,
        isCancelled,
        onActionDone,
        sendCommand,
        stateRef,
        todayKey,
        tomorrowKey,
        screenDayKey: resolvedScreenDayKey,
        activeMealType: currentActiveMealType,
        handlers,
        lock,
        onStoreBatchUndo: (tok) => { batchUndo = tok; },
        onSetAgentFlow: (f) => { activeFlow = f; }
      });
      return { res, sentContext: context };
    }
  };
}

function makeBaseDinner(dayKey, chapatiCount = 3) {
  return {
    id: `din-${dayKey}`,
    dayKey,
    mealType: "dinner",
    timestamp: Date.parse(`${dayKey}T20:00:00`),
    items: [
      {
        id: `ch-${dayKey}`,
        item: "Chapati",
        quantity: chapatiCount,
        count: chapatiCount,
        unit: "pieces",
        grams: chapatiCount * 40,
        kcal: chapatiCount * 120,
        protein: chapatiCount * 4,
        carbs: chapatiCount * 21,
        fat: chapatiCount * 1.8
      }
    ]
  };
}

function makeBaseLunch(dayKey) {
  return {
    id: `lun-${dayKey}`,
    dayKey,
    mealType: "lunch",
    timestamp: Date.parse(`${dayKey}T13:00:00`),
    items: [
      { id: `rj-${dayKey}`, item: "Rajma", quantity: 1, count: 1, unit: "katori", grams: 150, kcal: 180, protein: 10, carbs: 26, fat: 4 },
      { id: `cd-${dayKey}`, item: "Curd", quantity: 1, count: 1, unit: "katori", grams: 150, kcal: 90, protein: 5, carbs: 7, fat: 4.5 }
    ]
  };
}

function makeBasePlan(dayKey) {
  return {
    dateKey: dayKey,
    meals: {
      breakfast: [{ dish: "Poha", quantity: 1, unit: "katori", kcal: 180, protein: 4 }],
      lunch: [{ dish: "Rajma", quantity: 1, unit: "katori", kcal: 180, protein: 10 }],
      snacks: [{ dish: "Tea", quantity: 1, unit: "cup", kcal: 80, protein: 2 }],
      dinner: [{ dish: "Paneer Curry", quantity: 1, unit: "katori", kcal: 280, protein: 14 }]
    }
  };
}

// ── FAULT 1: Unit checks on extractExplicitDayFromText ───────────────────────

test("Fault 1 unit: extractExplicitDayFromText handles English, Hinglish, Hindi, kal tense, parso, weekdays, and dates", () => {
  assert.equal(typeof dayBoundary.extractExplicitDayFromText, "function", "extractExplicitDayFromText must be exported");
  assert.equal(typeof dayBoundary.formatAppDayName, "function", "formatAppDayName must be exported");
  assert.equal(typeof dayBoundary.formatCompactDayKey, "function", "formatCompactDayKey must be exported");

  const todayKey = "2026-12-28"; // Monday
  assert.equal(dayBoundary.formatAppDayName("2026-12-28"), "Monday");
  assert.equal(dayBoundary.formatCompactDayKey("2026-12-28"), "Mon 28");

  assert.equal(dayBoundary.extractExplicitDayFromText("add 2 roti", todayKey), null);
  assert.equal(dayBoundary.extractExplicitDayFromText("had 2 egg and 3 chapati and tea", todayKey), null);
  assert.equal(dayBoundary.extractExplicitDayFromText("parso mess band hai", todayKey)?.dayKey, "2026-12-30");
  assert.equal(dayBoundary.extractExplicitDayFromText("day after tomorrow plan", todayKey)?.dayKey, "2026-12-30");
  assert.equal(dayBoundary.extractExplicitDayFromText("day before yesterday I ate poha", todayKey)?.dayKey, "2026-12-26");
  assert.equal(dayBoundary.extractExplicitDayFromText("beeta kal dinner", todayKey)?.dayKey, "2026-12-27");
  assert.equal(dayBoundary.extractExplicitDayFromText("had poha on Sunday", todayKey)?.dayKey, "2026-12-27");
  assert.equal(dayBoundary.extractExplicitDayFromText("plan Wednesday", todayKey)?.dayKey, "2026-12-30");
  assert.equal(dayBoundary.extractExplicitDayFromText("last Monday", todayKey)?.dayKey, "2026-12-21");
  assert.equal(dayBoundary.extractExplicitDayFromText("next Friday", todayKey)?.dayKey, "2027-01-01");
  assert.equal(dayBoundary.extractExplicitDayFromText("26 Dec dinner", todayKey)?.dayKey, "2026-12-26");
  assert.equal(dayBoundary.extractExplicitDayFromText("Dec 26 lunch", todayKey)?.dayKey, "2026-12-26");
  assert.equal(dayBoundary.extractExplicitDayFromText("2026-12-26 dinner", todayKey)?.dayKey, "2026-12-26");
  assert.equal(dayBoundary.extractExplicitDayFromText("26/12/2026 dinner", todayKey)?.dayKey, "2026-12-26");
  assert.equal(dayBoundary.extractExplicitDayFromText("सोमवार को 2 रोटी खाई", todayKey)?.dayKey, "2026-12-28");
  assert.equal(dayBoundary.extractExplicitDayFromText("26 दिसंबर को 2 रोटी खाई", todayKey)?.dayKey, "2026-12-26");
  assert.equal(dayBoundary.extractExplicitDayFromText("kal 2 roti khaya tha", todayKey)?.dayKey, "2026-12-27");
  assert.equal(dayBoundary.extractExplicitDayFromText("kal mess band rahega", todayKey)?.dayKey, "2026-12-29");
  assert.equal(dayBoundary.extractExplicitDayFromText("कल मैंने 2 अंडे खाए थे", todayKey)?.dayKey, "2026-12-27");
  assert.equal(dayBoundary.extractExplicitDayFromText("कल का प्लान बनाओ", todayKey)?.dayKey, "2026-12-29");
});

// ── FAULT 1: 30 sayings × 3 times = 90 end-to-end table tests ────────────────

const CLOCK_TIMES = [
  { label: "11:50 PM", now: new Date(2026, 11, 28, 23, 50), expectedTodayKey: "2026-12-28", expectedDayName: "Monday", wrongDay: "tomorrow", wrongIso: "2026-12-29" },
  { label: "12:25 AM", now: new Date(2026, 11, 29, 0, 25), expectedTodayKey: "2026-12-28", expectedDayName: "Monday", wrongDay: "tomorrow", wrongIso: "2026-12-29" },
  { label: "9:00 AM", now: new Date(2026, 11, 29, 9, 0), expectedTodayKey: "2026-12-29", expectedDayName: "Tuesday", wrongDay: "tomorrow", wrongIso: "2026-12-30" }
];

const SAYINGS_TABLE = [
  // 9 no-day sayings on Home
  { id: 1, text: "add 2 roti", screen: "home", action: (wrongDay) => ({ type: "add_item_to_logged_meal", tier: "do", args: { dish: "roti", count: 2, unit: "pieces", mealType: "dinner", day: wrongDay } }), expectedDay: (t) => t, check: "dinner_chapati_5" },
  { id: 2, text: "had 2 egg and 3 chapati and tea", screen: "home", action: (wrongDay, wrongIso) => ({ type: "log_meal", tier: "do", args: { day: wrongIso, mealType: "dinner", items: [{ item: "Boiled Egg", count: 2, unit: "pieces", grams: 100 }, { item: "Chapati", count: 3, unit: "pieces", grams: 120 }, { item: "Tea", quantity: 1, unit: "cup", grams: 150 }] } }), expectedDay: (t) => t, check: "draft_no_wrong_header" },
  { id: 3, text: "drank 2 glasses of water", screen: "home", action: (wrongDay) => ({ type: "add_water", tier: "do", args: { amountMl: 500, day: wrongDay } }), expectedDay: (t) => t, check: "water_500" },
  { id: 4, text: "remove curd from lunch", screen: "home", action: (wrongDay) => ({ type: "remove_item_from_logged_meal", tier: "do", args: { dish: "Curd", mealType: "lunch", day: wrongDay } }), expectedDay: (t) => t, check: "curd_removed" },
  { id: 5, text: "make chapati 4", screen: "home", action: (wrongDay) => ({ type: "edit_logged_item", tier: "do", args: { dish: "Chapati", count: 4, mealType: "dinner", day: wrongDay } }), expectedDay: (t) => t, check: "dinner_chapati_4" },
  { id: 6, text: "I skipped dinner", screen: "home", action: (wrongDay) => ({ type: "skip_meal", tier: "do", args: { mealType: "dinner", reason: "skipped", day: wrongDay } }), expectedDay: (t) => t, check: "skip_dinner" },
  { id: 7, text: "how much protein is left", screen: "home", multiRoundRead: "get_day_meals", action: (wrongDay) => ({ type: "what_is_left", tier: "answer", args: { day: wrongDay } }), expectedDay: (t) => t, check: "read_and_answer_day" },
  { id: 8, text: "do roti aur dal", screen: "home", action: (wrongDay) => ({ type: "log_meal", tier: "do", args: { day: wrongDay, mealType: "dinner", items: [{ item: "Chapati", count: 2, unit: "pieces", grams: 80 }, { item: "Yellow Dal", quantity: 1, unit: "katori", grams: 150 }] } }), expectedDay: (t) => t, check: "draft_day" },
  { id: 9, text: "दो अंडे और चाय", screen: "home", action: (wrongDay) => ({ type: "log_meal", tier: "do", args: { day: wrongDay, mealType: "dinner", items: [{ item: "Boiled Egg", count: 2, unit: "pieces", grams: 100 }, { item: "Tea", quantity: 1, unit: "cup", grams: 150 }] } }), expectedDay: (t) => t, check: "draft_day" },

  // 3 no-day sayings on a past day screen (todayKey - 2)
  { id: 10, text: "add 2 roti", screen: "past", action: () => ({ type: "add_item_to_logged_meal", tier: "do", args: { dish: "roti", count: 2, unit: "pieces", mealType: "dinner", day: "today" } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, -2), check: "dinner_chapati_5" },
  { id: 11, text: "had 2 egg and 3 chapati", screen: "past", action: () => ({ type: "log_meal", tier: "do", args: { day: "today", mealType: "dinner", items: [{ item: "Boiled Egg", count: 2, unit: "pieces", grams: 100 }, { item: "Chapati", count: 3, unit: "pieces", grams: 120 }] } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, -2), check: "draft_day" },
  { id: 12, text: "drank 1 glass of water", screen: "past", action: () => ({ type: "add_water", tier: "do", args: { amountMl: 250, day: "today" } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, -2), check: "water_250" },

  // 2 no-day sayings on Tomorrow's page (todayKey + 1)
  { id: 13, text: "swap paneer for egg curry", screen: "tomorrow", action: () => ({ type: "swap_dish", tier: "confirm", args: { fromDish: "Paneer Curry", toDish: "Egg Curry", mealType: "dinner", day: "today" } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, 1), check: "pending_day" },
  { id: 14, text: "mess is closed", screen: "tomorrow", action: () => ({ type: "skip_day", tier: "do", args: { reason: "mess_closed", day: "today" } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, 1), check: "skip_day" },

  // 5 explicit English relative days
  { id: 15, text: "had poha today", screen: "past", action: () => ({ type: "log_meal", tier: "do", args: { day: "yesterday", mealType: "breakfast", items: [{ item: "Poha", quantity: 1, unit: "katori", grams: 150 }] } }), expectedDay: (t) => t, check: "draft_day" },
  { id: 16, text: "add 2 roti tonight", screen: "home", action: () => ({ type: "add_item_to_logged_meal", tier: "do", args: { dish: "roti", count: 2, unit: "pieces", mealType: "dinner", day: "tomorrow" } }), expectedDay: (t) => t, check: "dinner_chapati_5" },
  { id: 17, text: "mess is closed tomorrow", screen: "home", action: () => ({ type: "skip_day", tier: "do", args: { reason: "mess_closed", day: "today" } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, 1), check: "skip_day" },
  { id: 18, text: "had 2 idli yesterday", screen: "home", action: () => ({ type: "log_meal", tier: "do", args: { day: "today", mealType: "breakfast", items: [{ item: "Idli", count: 2, unit: "pieces", grams: 100 }] } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, -1), check: "draft_day" },
  { id: 19, text: "skipped lunch yesterday", screen: "home", action: () => ({ type: "skip_meal", tier: "do", args: { mealType: "lunch", reason: "skipped", day: "tomorrow" } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, -1), check: "skip_lunch" },

  // 2 aaj / आज
  { id: 20, text: "aaj 2 roti aur dal khaya", screen: "home", action: () => ({ type: "log_meal", tier: "do", args: { day: "tomorrow", mealType: "dinner", items: [{ item: "Chapati", count: 2, unit: "pieces", grams: 80 }, { item: "Yellow Dal", quantity: 1, unit: "katori", grams: 150 }] } }), expectedDay: (t) => t, check: "draft_day" },
  { id: 21, text: "आज 2 रोटी खाई", screen: "home", action: () => ({ type: "log_meal", tier: "do", args: { day: "yesterday", mealType: "dinner", items: [{ item: "Chapati", count: 2, unit: "pieces", grams: 80 }] } }), expectedDay: (t) => t, check: "draft_day" },

  // 6 kal / कल with tense (3 past -> yesterday, 3 future -> tomorrow)
  { id: 22, text: "kal dinner mein 2 roti khaya tha", screen: "home", action: () => ({ type: "log_meal", tier: "do", args: { day: "tomorrow", mealType: "dinner", items: [{ item: "Chapati", count: 2, unit: "pieces", grams: 80 }] } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, -1), check: "draft_day" },
  { id: 23, text: "kal 2 glass paani piya", screen: "home", action: () => ({ type: "add_water", tier: "do", args: { amountMl: 500, day: "tomorrow" } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, -1), check: "water_500" },
  { id: 24, text: "कल मैंने 2 अंडे खाए थे", screen: "home", action: () => ({ type: "log_meal", tier: "do", args: { day: "tomorrow", mealType: "breakfast", items: [{ item: "Boiled Egg", count: 2, unit: "pieces", grams: 100 }] } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, -1), check: "draft_day" },
  { id: 25, text: "kal ka plan high protein bana do", screen: "home", action: () => ({ type: "plan_day", tier: "confirm", args: { day: "yesterday", style: "high_protein" } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, 1), check: "pending_day" },
  { id: 26, text: "kal mess band rahega", screen: "home", action: () => ({ type: "skip_day", tier: "do", args: { day: "yesterday", reason: "mess_closed" } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, 1), check: "skip_day" },
  { id: 27, text: "कल का प्लान बनाओ", screen: "home", action: () => ({ type: "plan_day", tier: "confirm", args: { day: "today", style: "balanced" } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, 1), check: "pending_day" },

  // 3 parso / weekday / date in Hindi
  { id: 28, text: "परसों मेस बंद है", screen: "home", action: () => ({ type: "skip_day", tier: "do", args: { day: "today", reason: "mess_closed" } }), expectedDay: (t) => dayBoundary.shiftDayKey(t, 2), check: "skip_day" },
  { id: 29, text: "शुक्रवार को 2 अंडे खाए थे", screen: "home", action: () => ({ type: "log_meal", tier: "do", args: { day: "tomorrow", mealType: "breakfast", items: [{ item: "Boiled Egg", count: 2, unit: "pieces", grams: 100 }] } }), expectedDay: () => "2026-12-25", check: "draft_day" },
  { id: 30, text: "26 दिसंबर को 2 रोटी खाई", screen: "home", action: () => ({ type: "log_meal", tier: "do", args: { day: "tomorrow", mealType: "dinner", items: [{ item: "Chapati", count: 2, unit: "pieces", grams: 80 }] } }), expectedDay: () => "2026-12-26", check: "draft_day" }
];

test("Fault 1 table: 30 sayings x 3 times (90 full-path runs) ignore wrong model day and send no calendar date", async () => {
  assert.equal(SAYINGS_TABLE.length, 30);
  assert.equal(CLOCK_TIMES.length, 3);

  for (const clock of CLOCK_TIMES) {
    const todayKey = clock.expectedTodayKey;
    const yesterdayKey = dayBoundary.shiftDayKey(todayKey, -1);
    const tomorrowKey = dayBoundary.shiftDayKey(todayKey, 1);
    const pastKey = dayBoundary.shiftDayKey(todayKey, -2);

    for (const row of SAYINGS_TABLE) {
      const label = `[${clock.label}] #${row.id} "${row.text}" (${row.screen})`;
      const screenDayKey =
        row.screen === "past" ? pastKey : row.screen === "tomorrow" ? tomorrowKey : todayKey;
      const expectedDayKey = row.expectedDay(todayKey);

      const h = makeHarness({
        now: clock.now,
        screenDayKey,
        activeMealType: "dinner",
        meals: [
          makeBaseDinner(todayKey, 3),
          makeBaseLunch(todayKey),
          makeBaseDinner(pastKey, 3),
          makeBaseDinner(yesterdayKey, 3)
        ],
        plansByDate: {
          [todayKey]: makeBasePlan(todayKey),
          [tomorrowKey]: makeBasePlan(tomorrowKey)
        }
      });

      const seenContexts = [];
      const seenReadDays = [];
      const sendCommand = async ({ context, round, toolResults }) => {
        seenContexts.push(context);
        if (row.multiRoundRead && round === 0) {
          return {
            status: "need_data",
            round: 1,
            readCalls: [{ id: "rc-1", name: row.multiRoundRead, args: { day: clock.wrongDay } }],
            transcript: row.text
          };
        }
        if (row.multiRoundRead && round === 1 && Array.isArray(toolResults) && toolResults[0]) {
          seenReadDays.push(toolResults[0].result?.dayKey);
        }
        return {
          status: "done",
          transcript: row.text,
          actions: [{ id: `a-${row.id}`, ...row.action(clock.wrongDay, clock.wrongIso) }],
          cantDo: null,
          clarify: null
        };
      };

      const { res } = await h.submit({ text: row.text, sendCommand });

      // Never send calendar date; always send app weekday name
      assert.ok(seenContexts.length > 0, `${label}: sendCommand should have been called`);
      for (const ctx of seenContexts) {
        assert.equal(ctx.day, clock.expectedDayName, `${label}: context.day must be app weekday name`);
        assert.equal(ISO_DATE_RE.test(JSON.stringify(ctx)), false, `${label}: context must never contain YYYY-MM-DD: ${JSON.stringify(ctx)}`);
      }

      if (row.check === "dinner_chapati_5") {
        const meal = h.stateRef.current.meals.find((m) => m.dayKey === expectedDayKey && m.mealType === "dinner");
        const ch = meal?.items?.find((it) => /chapati/i.test(it.item));
        assert.equal(ch?.quantity, 5, `${label}: expected 5 chapati on ${expectedDayKey}, got ${JSON.stringify(h.stateRef.current.meals)}`);
        assert.equal(res?.outcome?.rejectedActions?.length || 0, 0, `${label}: should not reject`);
      } else if (row.check === "dinner_chapati_4") {
        const meal = h.stateRef.current.meals.find((m) => m.dayKey === expectedDayKey && m.mealType === "dinner");
        const ch = meal?.items?.find((it) => /chapati/i.test(it.item));
        assert.equal(ch?.quantity, 4, `${label}: expected 4 chapati on ${expectedDayKey}`);
      } else if (row.check === "draft_no_wrong_header") {
        const draft = h.getOpenedDraft();
        assert.ok(draft, `${label}: expected draft opened`);
        assert.equal(draft.dayKey, expectedDayKey, `${label}: draft.dayKey must be ${expectedDayKey}`);
        const header = formatMealHeaderLabel(draft.mealType, draft.dayKey, todayKey);
        assert.equal(header, "Dinner", `${label}: header must be Dinner, got ${header}`);
      } else if (row.check === "draft_day") {
        const draft = h.getOpenedDraft();
        assert.ok(draft, `${label}: expected draft opened`);
        assert.equal(draft.dayKey, expectedDayKey, `${label}: draft.dayKey must be ${expectedDayKey}`);
      } else if (row.check === "water_500") {
        assert.equal(h.stateRef.current.waterByDate?.[expectedDayKey]?.ml, 500, `${label}: water on ${expectedDayKey}`);
      } else if (row.check === "water_250") {
        assert.equal(h.stateRef.current.waterByDate?.[expectedDayKey]?.ml, 250, `${label}: water on ${expectedDayKey}`);
      } else if (row.check === "curd_removed") {
        const lunch = h.stateRef.current.meals.find((m) => m.dayKey === expectedDayKey && m.mealType === "lunch");
        assert.equal(lunch.items.some((it) => /curd/i.test(it.item)), false, `${label}: curd should be removed`);
      } else if (row.check === "skip_dinner") {
        assert.ok(h.stateRef.current.skippedMealsByDate?.[expectedDayKey]?.dinner, `${label}: dinner should be skipped on ${expectedDayKey}`);
      } else if (row.check === "skip_lunch") {
        assert.ok(h.stateRef.current.skippedMealsByDate?.[expectedDayKey]?.lunch, `${label}: lunch should be skipped on ${expectedDayKey}`);
      } else if (row.check === "skip_day") {
        assert.ok(h.stateRef.current.skippedMealsByDate?.[expectedDayKey]?.breakfast, `${label}: day should be marked closed on ${expectedDayKey}`);
      } else if (row.check === "pending_day") {
        const pending = h.getActiveFlow()?.resultData?.pendingAction;
        assert.ok(pending, `${label}: expected pending confirmation action`);
        assert.equal(pending.args?.resolvedDayKey, expectedDayKey, `${label}: pendingAction resolvedDayKey must be ${expectedDayKey}`);
      } else if (row.check === "read_and_answer_day") {
        assert.deepEqual(seenReadDays, [expectedDayKey], `${label}: read tool must read ${expectedDayKey}`);
        assert.equal(h.getActiveFlow()?.mode, "advice", `${label}: should render advice`);
      }
    }
  }
});

// ── FAULT 2: Cancel checks & automatic undo ──────────────────────────────────

test("Fault 2: Cancel before, between, and after actions leaves nothing changed and says 'Cancelled. Nothing was changed.'", async () => {
  assert.equal(actionExecutorMod.CANCELLED_MESSAGE, "Cancelled. Nothing was changed.");
  assert.equal(typeof agentControllerMod.createCommandRunCancellation, "function", "createCommandRunCancellation must be exported");

  const now = new Date(2026, 11, 29, 0, 25); // 12:25 AM -> Monday 2026-12-28
  const todayKey = "2026-12-28";

  // Case A: Cancelled while request is in flight
  {
    const h = makeHarness({ now, meals: [makeBaseDinner(todayKey, 3)] });
    const run = agentControllerMod.createCommandRunCancellation();
    const pending = h.submit({
      text: "add 2 roti",
      signal: run.controller.signal,
      isCancelled: run.isCancelled,
      onActionDone: run.recordDone,
      sendCommand: async ({ signal }) => {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 100);
          signal.addEventListener("abort", () => { clearTimeout(t); const e = new Error("Request cancelled."); e.name = "AbortError"; reject(e); }, { once: true });
        });
        return { status: "done", actions: [{ id: "a1", type: "add_item_to_logged_meal", tier: "do", args: { dish: "roti", count: 2, unit: "pieces", mealType: "dinner" } }] };
      }
    });
    run.cancel();
    const { res } = await pending;
    assert.equal(res.cancelled, true);
    assert.equal(res.message, "Cancelled. Nothing was changed.");
    assert.equal(h.stateRef.current.meals[0].items[0].quantity, 3);
    const html = renderToStaticMarkup(React.createElement(AgentFlow, { mode: "ask", initialText: "add 2 roti", resultData: h.getActiveFlow()?.resultData }));
    assert.match(stripTags(html), /Cancelled\. Nothing was changed\./);
  }

  // Case B: Cancelled right BEFORE executeAgentActions runs
  {
    const h = makeHarness({ now, meals: [makeBaseDinner(todayKey, 3)] });
    const run = agentControllerMod.createCommandRunCancellation();
    let handlerRan = false;
    const orig = h.handlers.add_item_to_logged_meal;
    h.handlers.add_item_to_logged_meal = async (...args) => { handlerRan = true; return orig(...args); };

    const { res } = await h.submit({
      text: "add 2 roti",
      signal: run.controller.signal,
      isCancelled: run.isCancelled,
      onActionDone: run.recordDone,
      sendCommand: async () => {
        run.cancel();
        return { status: "done", transcript: "add 2 roti", actions: [{ id: "b1", type: "add_item_to_logged_meal", tier: "do", args: { dish: "roti", count: 2, unit: "pieces", mealType: "dinner" } }] };
      }
    });
    assert.equal(handlerRan, false, "Handler must NOT run once cancelled");
    assert.equal(res.cancelled, true);
    assert.equal(h.stateRef.current.meals[0].items[0].quantity, 3);
    assert.equal(h.getActiveFlow()?.resultData?.cancelledMessage, "Cancelled. Nothing was changed.");
  }

  // Case C: Cancelled BETWEEN action 1 (add 2 roti) and action 2 (add 500 ml water)
  {
    const h = makeHarness({ now, meals: [makeBaseDinner(todayKey, 3)] });
    const run = agentControllerMod.createCommandRunCancellation();
    let waterRan = false;
    const origAdd = h.handlers.add_item_to_logged_meal;
    h.handlers.add_item_to_logged_meal = async (...args) => {
      const out = await origAdd(...args);
      run.cancel(); // user taps Cancel right as action 1 finishes
      return out;
    };
    h.handlers.add_water = async () => { waterRan = true; return { ok: true }; };

    const { res } = await h.submit({
      text: "add 2 roti and 2 glasses of water",
      signal: run.controller.signal,
      isCancelled: run.isCancelled,
      onActionDone: run.recordDone,
      sendCommand: async () => ({
        status: "done",
        transcript: "add 2 roti and 2 glasses of water",
        actions: [
          { id: "c1", type: "add_item_to_logged_meal", tier: "do", args: { dish: "roti", count: 2, unit: "pieces", mealType: "dinner" } },
          { id: "c2", type: "add_water", tier: "do", args: { amountMl: 500 } }
        ]
      })
    });
    assert.equal(waterRan, false, "Action 2 must NOT run after Cancel");
    assert.equal(res.cancelled, true);
    assert.equal(h.stateRef.current.meals[0].items[0].quantity, 3, "Action 1 must be undone after Cancel");
    assert.equal(h.stateRef.current.waterByDate?.[todayKey]?.ml || 0, 0);
    assert.equal(h.getActiveFlow()?.resultData?.cancelledMessage, "Cancelled. Nothing was changed.");
  }

  // Case D: Cancelled right AFTER action 1 already ran (undo is idempotent)
  {
    const h = makeHarness({ now, meals: [makeBaseDinner(todayKey, 3)] });
    const run = agentControllerMod.createCommandRunCancellation();
    await h.submit({
      text: "add 2 roti",
      signal: run.controller.signal,
      isCancelled: run.isCancelled,
      onActionDone: run.recordDone,
      sendCommand: async () => ({
        status: "done",
        transcript: "add 2 roti",
        actions: [{ id: "d1", type: "add_item_to_logged_meal", tier: "do", args: { dish: "roti", count: 2, unit: "pieces", mealType: "dinner" } }]
      })
    });
    assert.equal(h.stateRef.current.meals[0].items[0].quantity, 5);
    const undone = run.cancel();
    assert.ok(undone >= 1);
    assert.equal(h.stateRef.current.meals[0].items[0].quantity, 3, "Cancel after completion must undo the 2 roti");
    assert.equal(run.cancel(), 0, "Second cancel must be idempotent");
    assert.equal(h.stateRef.current.meals[0].items[0].quantity, 3);
  }

  // Case E: Cancelled right AFTER log_meal opened a meal draft
  {
    const h = makeHarness({ now, meals: [makeBaseDinner(todayKey, 3)] });
    const run = agentControllerMod.createCommandRunCancellation();
    await h.submit({
      text: "had 2 egg and 3 chapati",
      signal: run.controller.signal,
      isCancelled: run.isCancelled,
      onActionDone: run.recordDone,
      sendCommand: async () => ({
        status: "done",
        transcript: "had 2 egg and 3 chapati",
        actions: [{ id: "e1", type: "log_meal", tier: "do", args: { mealType: "dinner", items: [{ item: "Boiled Egg", count: 2, unit: "pieces", grams: 100 }] } }]
      })
    });
    assert.ok(h.stateRef.current.mealDraft);
    run.cancel();
    assert.equal(h.stateRef.current.mealDraft, null);
    assert.equal(h.getOpenedDraft(), null);
  }
});

// ── FAULTS 3 & 4: Top bars on Home, Tomorrow, and Past day ───────────────────

function assertHeaderOrderAndA11y(html, expectedCompactDate, expectedFullDate, expectedToggleLabel) {
  const dateIdx = html.indexOf(`>${expectedCompactDate}</button>`);
  const ariaIdx = html.indexOf(`aria-label="${expectedFullDate}"`);
  const toggleIdx = html.indexOf(`>${expectedToggleLabel}</button>`);
  const fullProgIdx = html.indexOf("Track your progress");
  const shortProgIdx = html.indexOf("pc-home-progress-short");
  const menuIdx = html.indexOf('aria-label="Everything else"');

  assert.ok(dateIdx > -1, `Expected compact date "${expectedCompactDate}" in header`);
  assert.ok(ariaIdx > -1, `Expected aria-label="${expectedFullDate}" on date button`);
  assert.ok(toggleIdx > dateIdx, `Expected "${expectedToggleLabel}" after date`);
  assert.ok(fullProgIdx > toggleIdx, `Expected "Track your progress" after "${expectedToggleLabel}"`);
  assert.ok(shortProgIdx > fullProgIdx, "Expected short Progress span after full label");
  assert.ok(menuIdx > fullProgIdx, "Expected menu icon after Track your progress");
}

test("Faults 3 & 4: Home, Tomorrow, and Past day top bars show compact date, toggle, Track your progress, and menu icon on one line", () => {
  const homeHtml = renderToStaticMarkup(
    React.createElement(HomeView, {
      selectedDayKey: "2026-12-28",
      todayKey: "2026-12-28",
      tomorrowKey: "2026-12-29",
      activeMealType: "dinner",
      onSelectDayKey: () => {},
      onOpenWeek: () => {},
      onOpenProgress: () => {},
      onOpenMore: () => {}
    })
  );
  assertHeaderOrderAndA11y(homeHtml, "Mon 28", "Mon 28 Dec", "Tomorrow");

  const tomorrowHtml = renderToStaticMarkup(
    React.createElement(HomeView, {
      selectedDayKey: "2026-12-29",
      todayKey: "2026-12-28",
      tomorrowKey: "2026-12-29",
      activeMealType: "breakfast",
      onSelectDayKey: () => {},
      onOpenWeek: () => {},
      onOpenProgress: () => {},
      onOpenMore: () => {}
    })
  );
  assertHeaderOrderAndA11y(tomorrowHtml, "Tue 29", "Tue 29 Dec", "Today");

  const pastDayHtml = renderToStaticMarkup(
    React.createElement(DayScreen, {
      dayKey: "2026-12-26",
      meals: [],
      onBack: () => {},
      onBackToToday: () => {},
      onOpenWeek: () => {},
      onOpenProgress: () => {},
      onOpenMore: () => {}
    })
  );
  assertHeaderOrderAndA11y(pastDayHtml, "Sat 26", "Sat 26 Dec", "Today");

  const homeCss = fs.readFileSync(path.join(clientRoot, "src/home/home.css"), "utf8");
  assert.doesNotMatch(homeCss, /@media\s*\(max-width:\s*415px\)/, "Must NOT hide Track your progress at 415px");
  assert.match(homeCss, /@media\s*\(max-width:\s*359px\)/, "Must switch to Progress only below 360px");
  assert.match(homeCss, /\.pc-home-topbar\s*\{[^}]*flex-wrap:\s*nowrap/s, "Topbar must stay on one line");
  assert.match(homeCss, /@media\s*\(max-width:\s*399px\)/, "Compact 360-399px sizing rules needed so Track your progress fits without overlap");
});
