import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import {
  APP_ACTIONS,
  getBarActionIds,
  READ_TOOL_NAMES
} from "../../data/actionRegistry.js";
import {
  FUNCTION_DECLARATIONS,
  isReadTool
} from "../../server/src/commandTools.js";
import {
  validateReadToolCall,
  validateSingleToolCall
} from "../../server/src/commandValidate.js";
import { getDefaultDishCatalog } from "../../server/src/dishes.js";

import {
  createActionLock,
  sanitizeUserFacingMessage
} from "../src/agent/actionExecutor.js";
import { validateProposedAction } from "../src/agent/actionValidator.js";
import { executeReadTool } from "../src/agent/readTools.js";
import { createAgentHandlers, mergeMealItems } from "../src/app/agentHandlers.js";
import { formatCleanPortion } from "../src/lib/commandRouter.js";
import { normalizeAnalyzedItem } from "../src/lib/nutrition.js";
import { formatStoryPortion } from "../src/lib/portions.js";
import {
  applyDraftCommand,
  confirmAgentCommandAction,
  submitAgentCommand
} from "../src/app/agentController.js";
import { resolveAgentNavigation } from "../src/app/navigation.js";
import { shiftDayKey } from "../src/lib/dayBoundary.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

const TODAY_KEY = "2026-12-28"; // Monday
const TOMORROW_KEY = "2026-12-29"; // Tuesday
const WEDNESDAY_KEY = "2026-12-30"; // Wednesday
const YESTERDAY_KEY = "2026-12-27"; // Sunday

const DEVELOPER_WORDS = [
  "fromDish",
  "toDish",
  "oldItem",
  "newItem",
  "oldDish",
  "newDish",
  "fromItem",
  "toItem",
  "mealType",
  "fromMealType",
  "toMealType",
  "dayKey",
  "resolvedDayKey",
  "amountMl",
  "priceRupees",
  "excludeDishes",
  "targetLastMeal",
  "includePreviousWeek",
  "replaceMeal",
  "daysAhead",
  "No handler",
  "Invalid action",
  "Unknown action"
];

const ALL_TOOL_IDS = [...new Set([...Object.keys(APP_ACTIONS), ...READ_TOOL_NAMES])];

function assertNoDeveloperWords(text, label = "") {
  const s = String(text || "");
  for (const w of DEVELOPER_WORDS) {
    assert.equal(
      s.toLowerCase().includes(w.toLowerCase()),
      false,
      `${label}: leaked developer word "${w}" in: ${s}`
    );
  }
  for (const id of ALL_TOOL_IDS) {
    if (!id.includes("_")) continue;
    assert.equal(
      s.includes(id),
      false,
      `${label}: leaked tool id "${id}" in: ${s}`
    );
  }
}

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

let vite;
let AgentFlow;
let CheckLogScreen;
let HomeView;
let DayScreen;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ AgentFlow } = await vite.ssrLoadModule("/src/agent/AgentFlow.jsx"));
  ({ CheckLogScreen } = await vite.ssrLoadModule("/src/photo/CheckLogScreen.jsx"));
  ({ HomeView } = await vite.ssrLoadModule("/src/home/HomeView.jsx"));
  ({ DayScreen } = await vite.ssrLoadModule("/src/week/DayScreen.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

function createAppHarness(initialState = {}) {
  const defaultState = {
    profile: { age: 21, sex: "male", heightCm: 175, weightKg: 70, activity: "walking", goal: "maintain", diet: "nonveg" },
    preferences: { allergies: [], dislikes: [] },
    meals: [],
    plansByDate: {},
    waterByDate: {},
    favourites: [],
    skippedMealsByDate: {},
    canteen: { uploadedAt: Date.now(), items: [] },
    menu: {
      uploadedAt: Date.now(),
      days: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((day) => ({
        day,
        meals: {
          breakfast: [{ id: `b-${day}`, dish: "Idli", type: "veg" }, { id: `bs-${day}`, dish: "Sambar", type: "veg" }],
          lunch: [{ id: `l-${day}`, dish: "Rajma", type: "veg" }, { id: `lr-${day}`, dish: "Steamed Rice", type: "veg" }],
          snacks: [{ id: `s-${day}`, dish: "Samosa", type: "veg" }],
          dinner: [
            { id: `d-${day}-1`, dish: "Paneer Curry", type: "veg" },
            { id: `d-${day}-2`, dish: "Yellow Dal", type: "veg" },
            { id: `d-${day}-3`, dish: "Chapati", type: "veg" }
          ]
        }
      }))
    },
    mealDraft: null
  };

  const stateRef = { current: { ...defaultState, ...initialState } };
  let agentFlow = null;
  let activeMealType = initialState.activeMealType || "dinner";
  let selectedDayKey = initialState.selectedDayKey || TODAY_KEY;
  let navigated = null;
  let draftOpened = null;
  const generatedDays = [];
  const lastActionUndoRef = { current: null };
  const persistState = (updater) => {
    stateRef.current = typeof updater === "function" ? updater(stateRef.current) : updater;
  };
  const lock = createActionLock();

  const handlers = createAgentHandlers({
    stateRef,
    todayKey: TODAY_KEY,
    tomorrowKey: TOMORROW_KEY,
    activeMealType,
    lastActionUndoRef,
    appendMealWithNotice: (meal) => {
      persistState((prev) => ({ ...prev, meals: [meal, ...prev.meals] }));
    },
    persistState,
    setActiveMealType: (slot) => { activeMealType = slot; },
    setSelectedDayKey: (dk) => { selectedDayKey = dk; },
    setActiveAddBite: () => {},
    setWaterToast: () => {},
    handleAtePlannedHome: () => {},
    handleLogFavourite: () => {},
    handleSameAsLastTime: (slot, src, dk) => {
      if (!src) return;
      const copy = { ...src, id: `rep-${Date.now()}-${Math.random()}`, mealType: slot, dayKey: dk || TODAY_KEY };
      persistState((prev) => ({ ...prev, meals: [copy, ...prev.meals] }));
    },
    handleUpdateMeal: (meal) => {
      persistState((prev) => ({ ...prev, meals: prev.meals.map((m) => (m.id === meal.id ? meal : m)) }));
    },
    handleAddWater: (dk, ml) => {
      persistState((prev) => ({
        ...prev,
        waterByDate: {
          ...(prev.waterByDate || {}),
          [dk]: { ml: (prev.waterByDate?.[dk]?.ml || 0) + ml, goalMl: 2500 }
        }
      }));
    },
    handleUndoWater: () => {},
    handleSaveFavourite: () => {},
    navigateAgentPage: (page, extra = {}) => {
      const nav = resolveAgentNavigation(page, {
        selectedDayKey,
        todayKey: TODAY_KEY,
        tomorrowKey: TOMORROW_KEY,
        section: extra.section,
        dayKey: extra.dayKey,
        mealType: extra.mealType
      });
      if (nav.mealType) activeMealType = nav.mealType;
      if (nav.dayKey) selectedDayKey = nav.dayKey;
      navigated = nav;
    },
    handleSavePlanForDate: (dk, plan) => {
      persistState((prev) => ({ ...prev, plansByDate: { ...(prev.plansByDate || {}), [dk]: plan } }));
    },
    handleGenerateTomorrowPlan: async (opts) => {
      generatedDays.push({ dayKey: TOMORROW_KEY, dislikes: opts?.preferencesOverride?.dislikes || [] });
      const plan = {
        dateKey: TOMORROW_KEY,
        meals: {
          breakfast: [{ dish: "Idli", quantity: 2, unit: "pieces", grams: 120, kcal: 168, protein: 4.8 }],
          lunch: [{ dish: "Rajma", quantity: 1, unit: "katori", grams: 150, kcal: 203, protein: 9.8 }],
          snacks: [],
          dinner: [{ dish: "Yellow Dal", quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9 }]
        },
        totals: { kcal: 536, protein: 23.6, carbs: 80, fat: 10 }
      };
      persistState((prev) => ({ ...prev, plansByDate: { ...(prev.plansByDate || {}), [TOMORROW_KEY]: plan } }));
      return plan;
    },
    handleGenerateTodayPlan: async (opts) => {
      generatedDays.push({ dayKey: TODAY_KEY, dislikes: opts?.preferencesOverride?.dislikes || [] });
      const plan = {
        dateKey: TODAY_KEY,
        meals: {
          breakfast: [{ dish: "Idli", quantity: 2, unit: "pieces", grams: 120, kcal: 168, protein: 4.8 }],
          lunch: [{ dish: "Rajma", quantity: 1, unit: "katori", grams: 150, kcal: 203, protein: 9.8 }],
          snacks: [],
          dinner: [{ dish: "Yellow Dal", quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9 }]
        },
        totals: { kcal: 536, protein: 23.6, carbs: 80, fat: 10 }
      };
      persistState((prev) => ({ ...prev, plansByDate: { ...(prev.plansByDate || {}), [TODAY_KEY]: plan } }));
      return plan;
    },
    handleGeneratePlanForDate: async (dk, opts) => {
      generatedDays.push({ dayKey: dk, dislikes: opts?.preferencesOverride?.dislikes || [] });
      const plan = {
        dateKey: dk,
        meals: {
          breakfast: [{ dish: "Idli", quantity: 2, unit: "pieces", grams: 120, kcal: 168, protein: 4.8 }],
          lunch: [{ dish: "Rajma", quantity: 1, unit: "katori", grams: 150, kcal: 203, protein: 9.8 }],
          snacks: [],
          dinner: [{ dish: "Yellow Dal", quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9 }]
        },
        totals: { kcal: 536, protein: 23.6, carbs: 80, fat: 10 }
      };
      persistState((prev) => ({ ...prev, plansByDate: { ...(prev.plansByDate || {}), [dk]: plan } }));
      return plan;
    },
    handleSaveProfileFromYou: (p) => persistState((prev) => ({ ...prev, profile: p })),
    handleUpdatePreferences: (prefs) => persistState((prev) => ({ ...prev, preferences: prefs })),
    handleRemoveFavourite: () => {},
    handleUpdatePlanMealItems: () => {},
    handleUpdateMenu: (nextMenu) => persistState((prev) => ({ ...prev, menu: nextMenu })),
    handleDeleteMeals: (ids) => {
      const s = new Set(ids);
      persistState((prev) => ({ ...prev, meals: prev.meals.filter((m) => !s.has(m.id)) }));
    },
    handleSetWaterMl: (dk, ml) => {
      persistState((prev) => ({
        ...prev,
        waterByDate: { ...(prev.waterByDate || {}), [dk]: { ml, goalMl: 2500 } }
      }));
    },
    handleSkipMeal: (slot, dk, reason) => {
      persistState((prev) => ({
        ...prev,
        skippedMealsByDate: {
          ...(prev.skippedMealsByDate || {}),
          [dk]: { ...(prev.skippedMealsByDate?.[dk] || {}), [slot]: { reason, timestamp: Date.now() } }
        }
      }));
    },
    handleSkipDay: (dk, reason) => {
      persistState((prev) => ({
        ...prev,
        skippedMealsByDate: {
          ...(prev.skippedMealsByDate || {}),
          [dk]: {
            breakfast: { reason, timestamp: Date.now() },
            lunch: { reason, timestamp: Date.now() },
            snacks: { reason, timestamp: Date.now() },
            dinner: { reason, timestamp: Date.now() }
          }
        }
      }));
    },
    handleUndoLastAction: () => {
      if (typeof lastActionUndoRef.current === "function") {
        lastActionUndoRef.current();
        lastActionUndoRef.current = null;
        return true;
      }
      return false;
    },
    handleUpdateCanteen: (c) => persistState((prev) => ({ ...prev, canteen: c })),
    onOpenMealDraft: (draft) => {
      draftOpened = draft;
      persistState((prev) => ({ ...prev, mealDraft: draft }));
    },
    onFinishMealDraft: () => {},
    onDiscardMealDraft: () => persistState((prev) => ({ ...prev, mealDraft: null }))
  });

  function getAppContext() {
    return {
      meals: stateRef.current.meals,
      plansByDate: stateRef.current.plansByDate,
      menu: stateRef.current.menu,
      canteen: stateRef.current.canteen,
      todayKey: TODAY_KEY,
      tomorrowKey: TOMORROW_KEY,
      profile: stateRef.current.profile,
      preferences: stateRef.current.preferences,
      activeMealType
    };
  }

  function renderAgent(flowOverride = agentFlow) {
    if (!flowOverride) return "";
    const html = renderToStaticMarkup(
      React.createElement(AgentFlow, {
        mode: flowOverride.mode,
        initialText: flowOverride.initialText || "",
        transcript: flowOverride.transcript || "",
        resultData: flowOverride.resultData || null,
        appContext: getAppContext(),
        onClose: () => {},
        onSubmitText: () => {},
        onConfirmAction: () => {},
        onDeclineAction: () => {},
        onOpenPage: () => {}
      })
    );
    return html;
  }

  return {
    stateRef,
    handlers,
    lock,
    getAgentFlow: () => agentFlow,
    setAgentFlow: (f) => { agentFlow = f; },
    getActiveMealType: () => activeMealType,
    getSelectedDayKey: () => selectedDayKey,
    getNavigated: () => navigated,
    getDraftOpened: () => draftOpened,
    generatedDays,
    getAppContext,
    renderAgent,
    async submit(text, sendCommand) {
      return submitAgentCommand({
        text,
        appState: { ...stateRef.current, todayKey: TODAY_KEY },
        sendCommand,
        stateRef,
        todayKey: TODAY_KEY,
        tomorrowKey: TOMORROW_KEY,
        activeMealType,
        handlers,
        lock,
        onSetAgentFlow: (f) => { agentFlow = f; }
      });
    },
    async confirm(action, continueSendCommand) {
      return confirmAgentCommandAction({
        action,
        agentFlow,
        handlers,
        lock,
        onSetAgentFlow: (f) => { agentFlow = f; },
        onContinueText: (rem) => this.submit(rem, continueSendCommand)
      });
    }
  };
}

// ── Fault 1: Answer display, actions+answer, empty reply, cantDo-only ────────
test("Fault 1 E2E: answer-only reply renders Advice screen with Back and Ask something else, never can't-do", async () => {
  const h = createAppHarness();
  await h.submit("how much protein yesterday?", async () => ({
    status: "done",
    actions: [],
    cantDo: null,
    clarify: null,
    answer: {
      kind: "general_food",
      heading: "Food note",
      text: "You consumed 30g of protein yesterday.",
      isEstimate: true
    }
  }));

  assert.equal(h.getAgentFlow().mode, "advice");
  const html = h.renderAgent();
  const text = stripTags(html);
  assert.match(text, /You consumed 30g of protein yesterday\./);
  assert.match(text, /\bBack\b/);
  assert.match(html, /Ask something else/);
  assert.equal(/I can.t do that/i.test(text), false);
  assertNoDeveloperWords(text, "Fault 1 answer-only");
});

test("Fault 1 E2E: actions + answer together executes action AND shows Advice screen", async () => {
  const h = createAppHarness({ waterByDate: { [TODAY_KEY]: { ml: 1000, goalMl: 2500 } } });
  await h.submit("drink 2 glasses of water, how much total today?", async () => ({
    status: "done",
    actions: [{ id: "w-1", type: "add_water", tier: "do", args: { amountMl: 500 } }],
    cantDo: null,
    clarify: null,
    answer: { kind: "user_data", heading: "", text: "1.5 L of water today.", isEstimate: false }
  }));

  assert.equal(h.stateRef.current.waterByDate[TODAY_KEY].ml, 1500);
  assert.equal(h.getAgentFlow().mode, "advice");
  const html = h.renderAgent();
  const text = stripTags(html);
  assert.match(text, /1\.5 L of water today\./);
  assert.match(text, /\bBack\b/);
  assert.match(html, /Ask something else/);
  assert.equal(/Estimate only/i.test(text), false);
});

test("Fault 1 E2E: completely empty reply shows 'I didn't get that. Try saying it another way.'", async () => {
  const h = createAppHarness();
  await h.submit("blablabla", async () => ({
    status: "done",
    actions: [],
    cantDo: null,
    clarify: null,
    answer: null
  }));

  assert.equal(h.getAgentFlow().mode, "advice");
  const text = stripTags(h.renderAgent());
  assert.match(text, /I didn't get that\. Try saying it another way\./);
  assert.equal(/I can.t do that/i.test(text), false);
});

test("Fault 1 E2E: cantDo screen appears ONLY when cantDo is set", async () => {
  const h = createAppHarness();
  await h.submit("order a pizza on swiggy", async () => ({
    status: "done",
    actions: [],
    cantDo: { category: "order_food" },
    clarify: null
  }));

  assert.equal(h.getAgentFlow().mode, "cantdo");
  assert.match(stripTags(h.renderAgent()), /order food/i);
});

// ── Fault 2: Own-data answers are not general_food or estimates ──────────────
test("Fault 2 E2E: user_data answer renders concise text with NO 'Estimate only.' and NO 'Food note'", async () => {
  const h = createAppHarness();
  await h.submit("how much protein yesterday?", async () => ({
    status: "done",
    actions: [],
    cantDo: null,
    clarify: null,
    answer: {
      kind: "user_data",
      heading: "",
      text: "30 g of protein yesterday.",
      isEstimate: false
    }
  }));

  const text = stripTags(h.renderAgent());
  assert.match(text, /30 g of protein yesterday\./);
  assert.equal(/Estimate only/i.test(text), false);
  assert.equal(/Food note/i.test(text), false);
});

// ── Fault 3: Merge same dish + render post-batch meal state ──────────────────
test("Fault 3 E2E: 'add 2 roti to my dinner, remove the curd and drink 2 glasses of water' merges Chapati to 5 and removes Curd", async () => {
  const h = createAppHarness({
    activeMealType: "dinner",
    meals: [
      {
        id: "din-1",
        dayKey: TODAY_KEY,
        mealType: "dinner",
        timestamp: Date.parse(`${TODAY_KEY}T20:00:00`),
        items: [
          { id: "i1", item: "Chapati", count: 3, quantity: 3, unit: "pieces", grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3 },
          { id: "i2", item: "Yellow Dal", count: 1, quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9, carbs: 22.5, fat: 4.5 },
          { id: "i3", item: "Curd", count: 1, quantity: 1, unit: "katori", grams: 150, kcal: 90, protein: 4.5, carbs: 7, fat: 4.5 }
        ]
      }
    ],
    waterByDate: { [TODAY_KEY]: { ml: 500, goalMl: 2500 } }
  });

  await h.submit("add 2 roti to my dinner, remove the curd and drink 2 glasses of water", async () => ({
    status: "done",
    actions: [
      { id: "a1", type: "add_item_to_logged_meal", tier: "do", args: { item: "Chapati", count: 2, unit: "pieces", mealType: "dinner", day: "today" } },
      { id: "a2", type: "remove_item_from_logged_meal", tier: "do", args: { item: "Curd", mealType: "dinner", day: "today" } },
      { id: "a3", type: "add_water", tier: "do", args: { amountMl: 500 } }
    ],
    cantDo: null,
    clarify: null
  }));

  const updatedDinner = h.stateRef.current.meals.find((m) => m.id === "din-1");
  assert.equal(updatedDinner.items.length, 2);
  const chapati = updatedDinner.items.find((it) => /chapati/i.test(it.item));
  assert.equal(chapati.count, 5);
  assert.equal(chapati.quantity, 5);
  assert.equal(updatedDinner.items.some((it) => /curd/i.test(it.item)), false);
  assert.equal(h.stateRef.current.waterByDate[TODAY_KEY].ml, 1000);

  assert.equal(h.getAgentFlow().mode, "logged");
  const html = h.renderAgent();
  const chapatiMatches = html.match(/pc-agent-logged-name[^>]*>Chapati</g) || [];
  assert.equal(chapatiMatches.length, 1, "Chapati must appear ONCE with count 5");
  assert.match(stripTags(html), /Chapati\s+5\b/);
  assert.equal(/pc-agent-logged-name[^>]*>Curd</i.test(html), false, "Curd must NOT remain in the meal list");
  assertNoDeveloperWords(stripTags(html), "Fault 3 logged");
});

// ── Fault 4: rename_logged_item {oldItem, newItem} + whole-registry contract ──
test("Fault 4 E2E: 'that's not dal makhani, it's rajma' with server {oldItem,newItem} renames cleanly without tool words", async () => {
  const h = createAppHarness({
    activeMealType: "dinner",
    meals: [
      {
        id: "din-dm",
        dayKey: TODAY_KEY,
        mealType: "dinner",
        timestamp: Date.parse(`${TODAY_KEY}T20:00:00`),
        items: [
          { id: "dm1", item: "Dal Makhani", count: 1, quantity: 1, unit: "katori", grams: 150, kcal: 230, protein: 9, carbs: 24, fat: 10 }
        ]
      }
    ]
  });

  await h.submit("that's not dal makhani, it's rajma", async () => ({
    status: "done",
    actions: [
      { id: "r1", type: "rename_logged_item", tier: "do", args: { oldItem: "Dal Makhani", newItem: "Rajma" } }
    ],
    cantDo: null,
    clarify: null
  }));

  const updated = h.stateRef.current.meals.find((m) => m.id === "din-dm");
  assert.match(updated.items[0].item, /rajma/i);
  const text = stripTags(h.renderAgent());
  assert.match(text, /Rajma/i);
  assertNoDeveloperWords(text, "Fault 4 rename");
});

function buildSampleArgsForDeclaration(decl) {
  const name = decl.name;
  const props = decl.parameters?.properties || {};
  const required = new Set(decl.parameters?.required || []);
  const out = {};

  for (const [key, schema] of Object.entries(props)) {
    if (!required.has(key) && key !== "priceRupees" && key !== "days" && key !== "mealType" && key !== "day") {
      continue;
    }
    if (key === "items") {
      out.items = [
        {
          item: "Chapati",
          count: 2,
          unit: "pieces",
          quantity: 2,
          grams: 80,
          low: 70,
          high: 90,
          kcalPer100g: 300,
          proteinPer100g: 10,
          carbsPer100g: 50,
          fatPer100g: 4,
          confidence: "high"
        }
      ];
    } else if (key === "options") {
      out.options = ["Lunch", "Dinner"];
    } else if (key === "excludeDishes") {
      out.excludeDishes = ["paneer"];
    } else if (Array.isArray(schema.enum) && schema.enum.length > 0) {
      out[key] = schema.enum[0];
    } else if (schema.type === "INTEGER" || schema.type === "NUMBER") {
      if (key === "amountMl") out[key] = 500;
      else if (key === "kcal") out[key] = 2200;
      else if (key === "protein") out[key] = 90;
      else if (key === "priceRupees") out[key] = 20;
      else if (key === "days" || key === "daysAhead") out[key] = 2;
      else if (key === "grams") out[key] = 100;
      else if (key === "quantity" || key === "count") out[key] = 2;
      else out[key] = 1;
    } else if (schema.type === "BOOLEAN") {
      out[key] = true;
    } else if (key === "day" || key === "sourceDay" || key === "targetDay" || key === "fromDay") {
      out[key] = key === "sourceDay" ? "yesterday" : "today";
    } else if (key === "oldItem" || key === "oldDish" || key === "fromDish" || key === "item" || key === "dish") {
      out[key] = "Chapati";
    } else if (key === "newItem" || key === "newDish" || key === "toDish") {
      out[key] = "Rajma";
    } else if (key === "oldName") {
      out[key] = "Hostel lunch";
    } else if (key === "newName") {
      out[key] = "Monday lunch";
    } else if (key === "name") {
      out[key] = "Boiled eggs";
    } else if (key === "text") {
      out[key] = "30 g of protein yesterday.";
    } else if (key === "question") {
      out[key] = "Which meal?";
    } else {
      out[key] = "sample";
    }
  }

  // Ensure tools with "at least one field" validate cleanly
  if (name === "draft_step_item") out.op = "up";
  if (name === "edit_logged_item") out.count = 2;
  if (name === "set_goal") out.goalType = "gain";
  if (name === "open_page") out.page = "week";
  if (name === "open_sensitive_page") out.page = "account";
  if (name === "cant_do") out.category = "order_food";

  return out;
}

test("Fault 4 whole-registry contract: EVERY server declaration matches client validator, executor, and emits zero dev words", () => {
  const dishCatalog = getDefaultDishCatalog();
  const h = createAppHarness();

  for (const decl of FUNCTION_DECLARATIONS) {
    const sampleArgs = buildSampleArgsForDeclaration(decl);

    if (isReadTool(decl.name)) {
      const serverRead = validateReadToolCall(decl.name, sampleArgs, `r-${decl.name}`);
      assert.ok(serverRead, `Server rejected read tool "${decl.name}"`);
      const res = executeReadTool(serverRead.name, serverRead.args, h.stateRef.current, { todayKey: TODAY_KEY });
      assert.equal(Boolean(res?.error), false, `Client read tool "${decl.name}" errored: ${res?.error}`);
      continue;
    }

    const serverCall = validateSingleToolCall(decl.name, sampleArgs, {
      dishCatalog,
      transcript: ""
    });
    assert.ok(serverCall, `Server rejected action tool "${decl.name}" with args ${JSON.stringify(sampleArgs)}`);

    const clientCheck = validateProposedAction(
      {
        id: `c-${decl.name}`,
        type: serverCall.type,
        tier: serverCall.tier,
        args: serverCall.args,
        ...(serverCall.nutrition ? { nutrition: serverCall.nutrition } : {})
      },
      { todayKey: TODAY_KEY }
    );
    assert.equal(
      clientCheck.ok,
      true,
      `Client validator rejected "${decl.name}" using server args ${JSON.stringify(serverCall.args)}: ${clientCheck.reason}`
    );

    // Invalid empty args must produce plain English with NO tool names or developer words
    const emptyCheck = validateProposedAction(
      { id: `bad-${decl.name}`, type: decl.name, tier: serverCall.tier, args: {} },
      { todayKey: TODAY_KEY }
    );
    if (!emptyCheck.ok) {
      assertNoDeveloperWords(emptyCheck.reason, `Empty rejection for ${decl.name}`);
    }
  }

  // Confirm sanitizer catches injected tool words
  assert.equal(
    sanitizeUserFacingMessage("rename_logged_item requires fromDish and toDish."),
    "Couldn't do that. Try saying it another way."
  );
});

// ── Fault 5: Multi-day plan_day offers and executes ALL days ─────────────────
test("Fault 5 E2E: 'plan dinners without paneer for the next 3 days' offers and plans Monday, Tuesday, and Wednesday", async () => {
  const h = createAppHarness();
  await h.submit("plan dinners without paneer for the next 3 days", async () => ({
    status: "done",
    actions: [
      { id: "p-3", type: "plan_day", tier: "confirm", args: { days: 3, mealType: "dinner", excludeDishes: ["paneer"] } }
    ],
    cantDo: null,
    clarify: null
  }));

  assert.equal(h.getAgentFlow().mode, "change");
  const changeText = stripTags(h.renderAgent());
  assert.match(changeText, /3 days/i);
  assert.match(changeText, /Monday/);
  assert.match(changeText, /Tuesday/);
  assert.match(changeText, /Wednesday/);
  assert.match(changeText, /paneer/i);

  // Confirm and verify all 3 dayKeys were generated with paneer excluded
  await h.confirm(h.getAgentFlow().resultData.pendingAction);
  assert.deepEqual(
    h.generatedDays.map((g) => g.dayKey),
    [TODAY_KEY, TOMORROW_KEY, WEDNESDAY_KEY]
  );
  for (const g of h.generatedDays) {
    assert.ok(g.dislikes.includes("paneer"), `Missing paneer exclude on ${g.dayKey}`);
  }
  const doneText = stripTags(h.renderAgent());
  assert.match(doneText, /Monday/);
  assert.match(doneText, /Tuesday/);
  assert.match(doneText, /Wednesday/);
});

// ── Fault 6: Every confirm screen names exactly what will change ─────────────
test("Fault 6 E2E: 'add poha to tomorrow's breakfast menu' AND every confirm tool say exactly what changes", async () => {
  const h = createAppHarness();
  await h.submit("add poha to tomorrow's breakfast menu", async () => ({
    status: "done",
    actions: [
      { id: "m-1", type: "add_menu_dish", tier: "confirm", args: { dish: "Poha", day: "tomorrow", mealType: "breakfast" } }
    ],
    cantDo: null,
    clarify: null
  }));

  assert.equal(h.getAgentFlow().mode, "change");
  const pohaText = stripTags(h.renderAgent());
  assert.match(pohaText, /Add poha to Tuesday.s breakfast menu\?/i);
  assert.equal(/Apply this change\?/i.test(pohaText), false);

  // Check ALL 14 confirm tools in APP_ACTIONS
  const confirmIds = getBarActionIds().filter((id) => APP_ACTIONS[id].tier === "confirm");
  assert.equal(confirmIds.length, 14);
  for (const id of confirmIds) {
    const decl = FUNCTION_DECLARATIONS.find((d) => d.name === id);
    const args = buildSampleArgsForDeclaration(decl);
    const flow = {
      mode: "change",
      initialText: "change this",
      transcript: "change this",
      resultData: {
        pendingAction: { id: `cf-${id}`, type: id, tier: "confirm", args }
      }
    };
    const text = stripTags(h.renderAgent(flow));
    assert.equal(/Apply this change\?/i.test(text), false, `Generic confirm text for "${id}"`);
    assertNoDeveloperWords(text, `Confirm screen for ${id}`);
  }
});

// ── Fault 7: Future day opens menu/plan on Home; past day opens DayScreen ────
test("Fault 7 E2E: 'lunch on Wednesday' (future) opens Home plan/menu for Wednesday; past day opens DayScreen log", async () => {
  const h = createAppHarness();
  await h.submit("lunch on Wednesday", async () => ({
    status: "done",
    actions: [{ id: "op-w", type: "open_page", tier: "do", args: { page: "day", day: "wednesday", mealType: "lunch" } }],
    cantDo: null,
    clarify: null
  }));

  assert.equal(h.getNavigated().page, "home");
  assert.equal(h.getSelectedDayKey(), WEDNESDAY_KEY);
  assert.equal(h.getActiveMealType(), "lunch");

  const homeHtml = renderToStaticMarkup(
    React.createElement(HomeView, {
      selectedDayKey: WEDNESDAY_KEY,
      todayKey: TODAY_KEY,
      tomorrowKey: TOMORROW_KEY,
      activeMealType: "lunch",
      hasMenu: true,
      hasTargets: true,
      menuDay: h.stateRef.current.menu.days.find((d) => d.day === "wednesday"),
      dayMeals: [],
      activePlan: null
    })
  );
  const homeText = stripTags(homeHtml);
  assert.equal(/No meals were logged on this day/i.test(homeText), false);
  assert.match(homeText, /Rajma|Wednesday/i);

  // Past day -> opens DayScreen log
  const hPast = createAppHarness({
    meals: [
      {
        id: "y-1",
        dayKey: YESTERDAY_KEY,
        mealType: "lunch",
        timestamp: Date.parse(`${YESTERDAY_KEY}T13:00:00`),
        items: [{ item: "Rajma", count: 1, quantity: 1, unit: "katori", grams: 150, kcal: 203, protein: 9.8 }]
      }
    ]
  });
  await hPast.submit("lunch yesterday", async () => ({
    status: "done",
    actions: [{ id: "op-y", type: "open_page", tier: "do", args: { page: "day", day: "yesterday", mealType: "lunch" } }],
    cantDo: null,
    clarify: null
  }));
  assert.equal(hPast.getNavigated().page, "day");
  assert.equal(hPast.getNavigated().params.dayKey, YESTERDAY_KEY);
  const dayHtml = renderToStaticMarkup(
    React.createElement(DayScreen, {
      dayKey: YESTERDAY_KEY,
      meals: hPast.stateRef.current.meals
    })
  );
  assert.match(stripTags(dayHtml), /Rajma/i);
});

// ── Fault 8: Compound privacy asks allergy FIRST, never sends allergy part ───
test("Fault 8 E2E: 'allergic to peanuts, also had 2 bananas' asks about peanuts FIRST, then sends only bananas", async () => {
  const h = createAppHarness();
  const sentTexts = [];
  const fakeSend = async (params) => {
    sentTexts.push(params.text);
    return {
      status: "done",
      transcript: params.text,
      actions: [
        {
          id: "log-b",
          type: "log_meal",
          tier: "do",
          args: { mealType: "snacks", day: "today" },
          nutrition: {
            items: [{ item: "Banana", count: 2, quantity: 2, unit: "pieces", grams: 220, kcal: 196, protein: 2.4 }],
            totals: { kcal: 196, protein: 2.4, carbs: 50, fat: 0.6 }
          }
        }
      ]
    };
  };

  await h.submit("allergic to peanuts, also had 2 bananas", fakeSend);
  // Step 1: Must ask about peanuts on the phone and send NOTHING to the server yet
  assert.equal(sentTexts.length, 0);
  assert.equal(h.getAgentFlow().mode, "private");
  assert.match(stripTags(h.renderAgent()), /Add peanuts to your allergies\?/i);

  // Step 2: Confirm allergy -> saves peanut locally, THEN sends ONLY bananas
  const privAct = h.getAgentFlow().resultData.privateChange.actions[0];
  await h.confirm(
    {
      id: "priv-peanut",
      type: privAct.type,
      tier: "confirm",
      source: "local_privacy",
      value: privAct.value,
      label: privAct.label,
      args: privAct
    },
    fakeSend
  );

  assert.ok(h.stateRef.current.preferences.allergies.includes("peanut"));
  assert.equal(sentTexts.length, 1);
  assert.equal(/peanut|allerg/i.test(sentTexts[0]), false, `Leaked allergy to server: ${sentTexts[0]}`);
  assert.match(sentTexts[0], /banana/i);
  assert.ok(h.getDraftOpened()?.items?.some((it) => /banana/i.test(it.item)));
});

// ── Fault 9: CheckLogScreen has command bar applying to draft ────────────────
test("Fault 9 E2E: CheckLogScreen renders command bar under the list; 'no, dinner' and 'make it 3' update the draft", async () => {
  let slot = "snacks";
  let items = [
    { id: "s1", item: "Samosa", count: 2, quantity: 2, unit: "pieces", portionType: "countable", grams: 120, gramsPerPiece: 60, kcal: 312, protein: 6 }
  ];

  const initialHtml = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: "draft",
      source: "text",
      mealType: slot,
      items,
      onSubmitCommand: () => {}
    })
  );
  assert.match(initialHtml, /pc-command-bar-input/, "CheckLogScreen must render the CommandBar input");
  assert.match(stripTags(initialHtml), /Snacks/);

  const res1 = await applyDraftCommand({
    text: "no, dinner",
    draftMealType: slot,
    draftItems: items,
    draftDayKey: TODAY_KEY,
    sendCommand: async () => { throw new Error("should handle locally"); }
  });
  slot = res1.nextMealType;
  items = res1.nextItems;
  assert.equal(slot, "dinner");

  const res2 = await applyDraftCommand({
    text: "make it 3",
    draftMealType: slot,
    draftItems: items,
    draftDayKey: TODAY_KEY,
    sendCommand: async () => { throw new Error("should handle locally"); }
  });
  slot = res2.nextMealType;
  items = res2.nextItems;
  assert.equal(items[0].count, 3);
  assert.equal(items[0].quantity, 3);

  const updatedHtml = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: "draft",
      source: "text",
      mealType: slot,
      items,
      onSubmitCommand: () => {}
    })
  );
  const updatedText = stripTags(updatedHtml);
  assert.match(updatedText, /Dinner/);
  assert.match(updatedText, /3\s*pieces|3\b/);
});

// ── Fault 10: Capitalized named day for skip_day & plain other_topic ─────────
test("Fault 10 E2E: 'mess is closed tomorrow' capitalizes and names day; 'who won the cricket match?' has one plain line", async () => {
  const h = createAppHarness();
  await h.submit("mess is closed tomorrow", async () => ({
    status: "done",
    actions: [{ id: "sd-1", type: "skip_day", tier: "do", args: { day: "tomorrow", reason: "mess closed" } }],
    cantDo: null,
    clarify: null
  }));
  const skipText = stripTags(h.renderAgent());
  assert.match(skipText, /Tomorrow \(Tuesday\) marked as mess closed\./);
  assert.equal(/tomorrow marked as mess closed/.test(skipText), false);

  const h2 = createAppHarness();
  await h2.submit("who won the cricket match?", async () => ({
    status: "done",
    actions: [],
    cantDo: null,
    clarify: null,
    answer: {
      kind: "other",
      heading: "Cricket Match Info",
      text: "I cannot check live cricket scores."
    }
  }));
  const otherText = stripTags(h2.renderAgent());
  assert.equal(/Cricket Match Info/i.test(otherText), false);
  assert.match(otherText, /I can help with your meals, water, mess menu, and daily targets\./);
});

// ── Job 2: Merged meal lines always keep the dish-table unit ─────────────────
test("Job 2 E2E: 'add 2 roti to my dinner' says 'Chapati 5' (never '5 katori') even when existing item lacked unit or had stale katori", async () => {
  const existingNormalized = normalizeAnalyzedItem(
    { item: "Chapati", count: 3, grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3 },
    "ch-norm"
  );
  assert.equal(existingNormalized.unit, "pieces");

  for (const existingChapati of [
    existingNormalized,
    { id: "ch-no-unit", item: "Chapati", count: 3, grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3 },
    { id: "ch-stale-katori", item: "Chapati", count: 3, quantity: 3, unit: "katori", grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3 }
  ]) {
    const h = createAppHarness({
      activeMealType: "dinner",
      meals: [
        {
          id: "din-roti",
          dayKey: TODAY_KEY,
          mealType: "dinner",
          timestamp: Date.parse(`${TODAY_KEY}T20:00:00`),
          items: [existingChapati]
        }
      ]
    });

    await h.submit("add 2 roti to my dinner", async () => ({
      status: "done",
      actions: [
        { id: "a-roti", type: "add_item_to_logged_meal", tier: "do", args: { item: "roti", count: 2, unit: "pieces", mealType: "dinner", day: "today" } }
      ],
      cantDo: null,
      clarify: null
    }));

    const dinner = h.stateRef.current.meals.find((m) => m.id === "din-roti");
    assert.equal(dinner.items.length, 1);
    const merged = dinner.items[0];
    assert.equal(merged.unit, "pieces");
    assert.equal(merged.quantity, 5);
    assert.equal(merged.count, 5);
    assert.equal(merged.grams, 200);
    assert.equal(formatCleanPortion(merged), "5");
    assert.equal(formatStoryPortion(merged), "5");

    const text = stripTags(h.renderAgent());
    assert.match(text, /Chapati\s+5\b/);
    assert.equal(/Chapati\s+5\s*katori/i.test(text), false, `Got katori on ${existingChapati.id}: ${text}`);
  }
});

test("Job 2 unit coverage: mergeMealItems keeps dish-table unit for every unit (pieces, slice, katori, cup, glass, tablespoon, handful) and unknown dishes", () => {
  const cases = [
    {
      label: "pieces",
      existing: { item: "Chapati", count: 3, grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3 },
      staleUnit: "katori",
      incoming: { item: "roti", quantity: 2, count: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8, carbs: 42.6, fat: 3.5 },
      expectedUnit: "pieces",
      expectedQty: 5,
      expectedCount: 5,
      expectedGrams: 200,
      expectedClean: "5",
      expectedStory: "5"
    },
    {
      label: "slice",
      existing: { item: "Bread Slice", count: 2, grams: 70, kcal: 186, protein: 6, carbs: 34.3, fat: 2.5 },
      staleUnit: "katori",
      incoming: { item: "toast", quantity: 1, count: 1, unit: "slice", grams: 35, kcal: 93, protein: 3, carbs: 17.2, fat: 1.2 },
      expectedUnit: "slice",
      expectedQty: 3,
      expectedCount: 3,
      expectedGrams: 105,
      expectedClean: "3",
      expectedStory: "3"
    },
    {
      label: "katori",
      existing: { item: "Yellow Dal", count: 1, grams: 150, kcal: 165, protein: 9, carbs: 22.5, fat: 4.5 },
      staleUnit: "pieces",
      incoming: { item: "dal tadka", quantity: 0.5, count: 1, unit: "katori", grams: 75, kcal: 83, protein: 4.5, carbs: 11.3, fat: 2.3 },
      expectedUnit: "katori",
      expectedQty: 1.5,
      expectedCount: 1,
      expectedGrams: 225,
      expectedClean: "1½\u00A0katori",
      expectedStory: "1½ katori"
    },
    {
      label: "cup",
      existing: { item: "Tea", count: 1, grams: 150, kcal: 83, protein: 2.7, carbs: 11.3, fat: 3 },
      staleUnit: "katori",
      incoming: { item: "chai", quantity: 1, count: 1, unit: "cup", grams: 150, kcal: 83, protein: 2.7, carbs: 11.3, fat: 3 },
      expectedUnit: "cup",
      expectedQty: 2,
      expectedCount: 1,
      expectedGrams: 300,
      expectedClean: "2\u00A0cups",
      expectedStory: "2 cups"
    },
    {
      label: "glass",
      existing: { item: "Sweet Lassi", count: 1, grams: 200, kcal: 190, protein: 6, carbs: 27, fat: 6.4 },
      staleUnit: "katori",
      incoming: { item: "lassi", quantity: 0.5, count: 1, unit: "glass", grams: 100, kcal: 95, protein: 3, carbs: 13.5, fat: 3.2 },
      expectedUnit: "glass",
      expectedQty: 1.5,
      expectedCount: 1,
      expectedGrams: 300,
      expectedClean: "1½\u00A0glasses",
      expectedStory: "1½ glasses"
    },
    {
      label: "tablespoon",
      existing: { item: "Green Chutney", count: 1, grams: 15, kcal: 8, protein: 0.3, carbs: 1.1, fat: 0.3 },
      staleUnit: "katori",
      incoming: { item: "mint chutney", quantity: 2, count: 1, unit: "tablespoon", grams: 30, kcal: 17, protein: 0.6, carbs: 2.3, fat: 0.6 },
      expectedUnit: "tablespoon",
      expectedQty: 3,
      expectedCount: 1,
      expectedGrams: 45,
      expectedClean: "3\u00A0tbsp",
      expectedStory: "3 tbsp"
    },
    {
      label: "handful",
      existing: { item: "Fryums", count: 1, grams: 15, kcal: 72, protein: 0.7, carbs: 9.8, fat: 3.3 },
      staleUnit: "katori",
      incoming: { item: "papad curls", quantity: 1, count: 1, unit: "handful", grams: 15, kcal: 72, protein: 0.7, carbs: 9.8, fat: 3.3 },
      expectedUnit: "handful",
      expectedQty: 2,
      expectedCount: 1,
      expectedGrams: 30,
      expectedClean: "2\u00A0handfuls",
      expectedStory: "2 handfuls"
    }
  ];

  for (const tc of cases) {
    for (const existingVariant of [tc.existing, { ...tc.existing, unit: tc.staleUnit }]) {
      const mergedList = mergeMealItems([existingVariant], [tc.incoming]);
      assert.equal(mergedList.length, 1, `${tc.label}: should merge into 1 line`);
      const m = mergedList[0];
      assert.equal(m.unit, tc.expectedUnit, `${tc.label} unit`);
      assert.equal(m.quantity, tc.expectedQty, `${tc.label} quantity`);
      assert.equal(m.count, tc.expectedCount, `${tc.label} count`);
      assert.equal(m.grams, tc.expectedGrams, `${tc.label} grams`);
      assert.equal(formatCleanPortion(m), tc.expectedClean, `${tc.label} formatCleanPortion`);
      assert.equal(formatStoryPortion(m), tc.expectedStory, `${tc.label} formatStoryPortion`);
    }
  }

  // Unknown dish (not in dish table) preserves existing/incoming unit
  const unknownMerged = mergeMealItems(
    [{ item: "Hostel Special Mystery Stew", quantity: 1, unit: "serving", grams: 180, kcal: 200, protein: 6, carbs: 22, fat: 9 }],
    [{ item: "Hostel Special Mystery Stew", quantity: 0.5, unit: "serving", grams: 90, kcal: 100, protein: 3, carbs: 11, fat: 4.5 }]
  );
  assert.equal(unknownMerged[0].unit, "serving");
  assert.equal(unknownMerged[0].quantity, 1.5);
  assert.equal(unknownMerged[0].grams, 270);
});
