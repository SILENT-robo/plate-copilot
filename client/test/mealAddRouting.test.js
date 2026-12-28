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
  confirmAgentCommandAction,
  submitAgentCommand
} from "../src/app/agentController.js";
import { getLogicalDayKey, shiftDayKey } from "../src/lib/dayBoundary.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

const NOW = new Date(2026, 11, 28, 17, 30); // Monday 5:30 PM -> snacks
const TODAY_KEY = getLogicalDayKey(NOW); // "2026-12-28"
const TOMORROW_KEY = shiftDayKey(TODAY_KEY, 1); // "2026-12-29"
const PAST_KEY = shiftDayKey(TODAY_KEY, -2); // "2026-12-26"

let vite;
let AgentFlow;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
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

function makeItem(item, qty, unit, grams, kcal, protein) {
  return {
    id: `${item.toLowerCase().replace(/\s+/g, "-")}-${Math.random().toString(36).slice(2, 6)}`,
    item,
    quantity: qty,
    count: unit === "pieces" || unit === "slice" ? Math.max(1, Math.round(qty)) : 1,
    unit,
    grams,
    kcal,
    protein,
    carbs: Math.round(kcal * 0.1),
    fat: Math.round(kcal * 0.03)
  };
}

function makeMeal(id, dayKey, mealType, items, hour = 13) {
  return {
    id,
    dayKey,
    mealType,
    timestamp: Date.parse(`${dayKey}T${String(hour).padStart(2, "0")}:00:00`),
    items: items.map((it) => ({ ...it }))
  };
}

function makeHarness({
  screenDayKey = TODAY_KEY,
  activeMealType = "snacks",
  meals = [],
  mealDraft = null,
  plansByDate = {}
} = {}) {
  const menu = {
    uploadedAt: NOW.getTime(),
    days: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((day) => ({
      day,
      meals: {
        breakfast: [{ id: `b-${day}`, dish: "Poha", type: "veg" }],
        lunch: [{ id: `l-${day}`, dish: "Yellow Dal", type: "veg" }, { id: `lr-${day}`, dish: "Chapati", type: "veg" }],
        snacks: [{ id: `s-${day}`, dish: "Tea", type: "veg" }],
        dinner: [{ id: `d-${day}`, dish: "Curd", type: "veg" }, { id: `dc-${day}`, dish: "Chapati", type: "veg" }]
      }
    }))
  };

  const stateRef = {
    current: {
      deviceId: "dev-meal-add",
      profile: { age: 21, sex: "male", heightCm: 175, weightKg: 70, activity: "walking", goal: "maintain", diet: "nonveg" },
      preferences: { allergies: [], dislikes: [] },
      meals: meals.map((m) => ({ ...m, items: m.items.map((it) => ({ ...it })) })),
      plansByDate: structuredClone(plansByDate),
      waterByDate: {},
      favourites: [],
      skippedMealsByDate: {},
      mealDraft: mealDraft ? structuredClone(mealDraft) : null,
      canteen: { uploadedAt: NOW.getTime(), items: [] },
      menu
    }
  };

  let activeFlow = null;
  let openedDraft = null;
  let currentMealType = activeMealType;
  let currentSelectedDay = screenDayKey;
  const lock = createActionLock();
  const lastActionUndoRef = { current: null };

  const persistState = (updater) => {
    stateRef.current = typeof updater === "function" ? updater(stateRef.current) : updater;
  };

  const handlers = createAgentHandlers({
    stateRef,
    todayKey: TODAY_KEY,
    tomorrowKey: TOMORROW_KEY,
    screenDayKey,
    activeMealType: currentMealType,
    lastActionUndoRef,
    appendMealWithNotice: (meal) => {
      persistState((prev) => ({ ...prev, meals: [meal, ...prev.meals] }));
    },
    persistState,
    setActiveMealType: (slot) => { currentMealType = slot; },
    setSelectedDayKey: (dk) => { currentSelectedDay = dk; },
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
    handleSavePlanForDate: (dk, plan) => {
      persistState((prev) => ({ ...prev, plansByDate: { ...(prev.plansByDate || {}), [dk]: plan } }));
    },
    handleGenerateTomorrowPlan: async () => null,
    handleGenerateTodayPlan: async () => null,
    handleGeneratePlanForDate: async () => null,
    handleSaveProfileFromYou: () => {},
    handleUpdatePreferences: () => {},
    handleRemoveFavourite: () => {},
    handleUpdatePlanMealItems: (dk, slot, items) => {
      persistState((prev) => {
        const existing = prev.plansByDate?.[dk] || { dateKey: dk, meals: { breakfast: [], lunch: [], snacks: [], dinner: [] } };
        return {
          ...prev,
          plansByDate: {
            ...(prev.plansByDate || {}),
            [dk]: { ...existing, meals: { ...(existing.meals || {}), [slot]: items } }
          }
        };
      });
    },
    handleUpdateMenu: () => {},
    handleDeleteMeals: (ids) => {
      const rm = new Set(ids);
      persistState((prev) => ({ ...prev, meals: prev.meals.filter((m) => !rm.has(m.id)) }));
    },
    handleSetWaterMl: () => {},
    handleSkipMeal: () => {},
    handleSkipDay: () => {},
    handleUndoLastAction: () => false,
    handleUpdateCanteen: () => {},
    onOpenMealDraft: (draft) => {
      const saved = { id: draft.draftId || "draft-opened-1", ...draft, createdAt: NOW.getTime() };
      openedDraft = saved;
      persistState((prev) => ({ ...prev, mealDraft: saved }));
    },
    onCancelDraftOpen: () => {
      openedDraft = null;
    }
  });

  function renderAgent(flowOverride = activeFlow) {
    if (!flowOverride) return "";
    return renderToStaticMarkup(
      React.createElement(AgentFlow, {
        mode: flowOverride.mode,
        initialText: flowOverride.initialText || "",
        transcript: flowOverride.transcript || "",
        resultData: flowOverride.resultData || null,
        appContext: {
          meals: stateRef.current.meals,
          plansByDate: stateRef.current.plansByDate,
          menu: stateRef.current.menu,
          canteen: stateRef.current.canteen,
          todayKey: TODAY_KEY,
          tomorrowKey: TOMORROW_KEY,
          screenDayKey,
          profile: stateRef.current.profile,
          preferences: stateRef.current.preferences,
          activeMealType: currentMealType
        },
        onClose: () => {},
        onSubmitText: () => {},
        onConfirmAction: () => {},
        onDeclineAction: () => {},
        onOpenPage: () => {}
      })
    );
  }

  return {
    stateRef,
    handlers,
    lock,
    getActiveFlow: () => activeFlow,
    getOpenedDraft: () => openedDraft,
    getActiveMealType: () => currentMealType,
    getSelectedDayKey: () => currentSelectedDay,
    renderAgent,
    async submit(text, sendCommand) {
      const context = buildCommandContextForState({
        latestState: stateRef.current,
        todayKey: TODAY_KEY,
        activeMealType: currentMealType,
        currentPage: screenDayKey < TODAY_KEY ? "day" : "home",
        selectedDayKey: screenDayKey,
        hasDraft: Boolean(stateRef.current.mealDraft),
        draftMealType: stateRef.current.mealDraft?.mealType || "",
        now: NOW
      });
      return submitAgentCommand({
        text,
        context,
        appState: { ...stateRef.current, todayKey: TODAY_KEY, screenDayKey },
        now: NOW,
        sendCommand,
        stateRef,
        todayKey: TODAY_KEY,
        tomorrowKey: TOMORROW_KEY,
        screenDayKey,
        activeMealType: currentMealType,
        handlers,
        lock,
        onSetAgentFlow: (f) => { activeFlow = f; }
      });
    },
    async confirm(action) {
      return confirmAgentCommandAction({
        action,
        agentFlow: activeFlow,
        handlers,
        lock,
        onSetAgentFlow: (f) => { activeFlow = f; }
      });
    }
  };
}

function buildFakeAction(actionKind, row, wrongMealType = "breakfast") {
  if (actionKind === "log_meal") {
    return {
      id: `fake-log-${row.id}`,
      type: "log_meal",
      tier: "do",
      args: {
        mealType: wrongMealType,
        day: "today",
        items: [{ item: row.food, quantity: row.qty, count: row.qty, unit: row.unit, grams: row.grams }]
      },
      nutrition: {
        items: [{ item: row.food, quantity: row.qty, count: row.qty, unit: row.unit, grams: row.grams }]
      }
    };
  }
  if (actionKind === "edit_logged_item") {
    return {
      id: `fake-edit-${row.id}`,
      type: "edit_logged_item",
      tier: "do",
      args: {
        dish: row.food,
        item: row.food,
        quantity: row.qty,
        count: row.qty,
        unit: row.unit,
        mealType: wrongMealType,
        day: "today"
      }
    };
  }
  return {
    id: `fake-add-${row.id}`,
    type: "add_item_to_logged_meal",
    tier: "do",
    args: {
      dish: row.food,
      item: row.food,
      quantity: row.qty,
      count: row.qty,
      unit: row.unit,
      mealType: wrongMealType,
      day: "today"
    }
  };
}

const SAYINGS_12 = [
  // English (4)
  { id: 1, lang: "EN", text: "add 2 roti", food: "Chapati", matchRe: /chapati|roti/i, qty: 2, unit: "pieces", grams: 80, namedMeal: null },
  { id: 2, lang: "EN", text: "add an egg", food: "Boiled Egg", matchRe: /egg/i, qty: 1, unit: "pieces", grams: 50, namedMeal: null },
  { id: 3, lang: "EN", text: "add curd to my dinner", food: "Curd", matchRe: /curd|dahi/i, qty: 1, unit: "katori", grams: 150, namedMeal: "dinner" },
  { id: 4, lang: "EN", text: "add 1 katori dal to lunch", food: "Yellow Dal", matchRe: /dal/i, qty: 1, unit: "katori", grams: 150, namedMeal: "lunch" },
  // Hinglish (4)
  { id: 5, lang: "HI-Latn", text: "2 roti aur add karo", food: "Chapati", matchRe: /chapati|roti/i, qty: 2, unit: "pieces", grams: 80, namedMeal: null },
  { id: 6, lang: "HI-Latn", text: "ek anda aur", food: "Boiled Egg", matchRe: /egg|anda/i, qty: 1, unit: "pieces", grams: 50, namedMeal: null },
  { id: 7, lang: "HI-Latn", text: "dinner mein dahi jodo", food: "Curd", matchRe: /curd|dahi/i, qty: 1, unit: "katori", grams: 150, namedMeal: "dinner" },
  { id: 8, lang: "HI-Latn", text: "lunch mein 2 roti aur add karo", food: "Chapati", matchRe: /chapati|roti/i, qty: 2, unit: "pieces", grams: 80, namedMeal: "lunch" },
  // Hindi Devanagari (4)
  { id: 9, lang: "HI", text: "2 रोटी जोड़ो", food: "Chapati", matchRe: /chapati|roti/i, qty: 2, unit: "pieces", grams: 80, namedMeal: null },
  { id: 10, lang: "HI", text: "एक अंडा और जोड़ दो", food: "Boiled Egg", matchRe: /egg|anda/i, qty: 1, unit: "pieces", grams: 50, namedMeal: null },
  { id: 11, lang: "HI", text: "डिनर में दही जोड़ो", food: "Curd", matchRe: /curd|dahi/i, qty: 1, unit: "katori", grams: 150, namedMeal: "dinner" },
  { id: 12, lang: "HI", text: "लंच में 2 रोटी और जोड़ो", food: "Chapati", matchRe: /chapati|roti/i, qty: 2, unit: "pieces", grams: 80, namedMeal: "lunch" }
];

const MODEL_FAKE_KINDS = ["log_meal", "edit_logged_item", "add_item_to_logged_meal"];
const STATES = ["logged", "not_logged", "draft"];

test("Table test: 12 sayings (EN/Hinglish/Hindi) x 3 states (logged/not_logged/draft) x 3 model fakes = 108 cases", async () => {
  assert.equal(SAYINGS_12.length, 12);
  let ran = 0;

  for (const row of SAYINGS_12) {
    const expectedTargetMeal = row.namedMeal || "snacks";
    // Intentionally send a WRONG mealType from the fake model to verify phone-side rule!
    const wrongMealType = expectedTargetMeal === "breakfast" ? "lunch" : "breakfast";

    for (const stateKind of STATES) {
      for (const actionKind of MODEL_FAKE_KINDS) {
        ran += 1;
        const label = `[#${row.id} ${row.lang} "${row.text}" | ${stateKind} | fake:${actionKind}]`;

        const breakfastMeal = makeMeal("bf-1", TODAY_KEY, "breakfast", [makeItem("Poha", 1, "katori", 150, 210, 4.5)], 9);
        const existingTargetItems =
          row.food === "Chapati"
            ? [makeItem("Chapati", 3, "pieces", 120, 360, 12)]
            : [makeItem("Steamed Rice", 1, "katori", 150, 195, 4)];
        const loggedTargetMeal = makeMeal("tgt-1", TODAY_KEY, expectedTargetMeal, existingTargetItems, 18);

        const meals = stateKind === "logged" ? [loggedTargetMeal, breakfastMeal] : [breakfastMeal];
        const mealDraft =
          stateKind === "draft"
            ? {
                id: "open-draft-1",
                mealType: "snacks",
                dayKey: TODAY_KEY,
                source: "text",
                createdAt: NOW.getTime(),
                items: [makeItem("Yellow Dal", 1, "katori", 150, 165, 9)]
              }
            : null;

        const h = makeHarness({
          screenDayKey: TODAY_KEY,
          activeMealType: "snacks",
          meals,
          mealDraft
        });

        const res = await h.submit(row.text, async () => ({
          status: "done",
          transcript: row.text,
          actions: [buildFakeAction(actionKind, row, wrongMealType)]
        }));

        const rejected = res?.outcome?.rejectedActions || [];
        assert.equal(rejected.length, 0, `${label}: unexpected rejection: ${JSON.stringify(rejected)}`);

        const rendered = stripTags(h.renderAgent());
        assert.equal(/No logged meal found/i.test(rendered), false, `${label}: must not say No logged meal found`);
        assert.equal(/Nothing to edit/i.test(rendered), false, `${label}: must not say Nothing to edit`);

        if (stateKind === "logged") {
          assert.equal(h.getActiveFlow()?.mode, "logged", `${label}: expected logged screen`);
          const updatedTarget = h.stateRef.current.meals.find((m) => m.id === "tgt-1");
          const hit = updatedTarget.items.find((it) => row.matchRe.test(it.item));
          assert.ok(hit, `${label}: expected ${row.food} in logged ${expectedTargetMeal}`);
          const expectedQty = row.food === "Chapati" ? 3 + row.qty : row.qty;
          assert.equal(hit.quantity, expectedQty, `${label}: expected quantity ${expectedQty}, got ${hit.quantity}`);
          // Breakfast must remain untouched
          const bfAfter = h.stateRef.current.meals.find((m) => m.id === "bf-1");
          assert.equal(bfAfter.items.length, 1, `${label}: breakfast must be untouched`);
        } else if (stateKind === "not_logged") {
          const draft = h.getOpenedDraft();
          assert.ok(draft, `${label}: expected check screen draft to open`);
          assert.equal(draft.mealType, expectedTargetMeal, `${label}: draft.mealType must be ${expectedTargetMeal}`);
          assert.equal(draft.dayKey, TODAY_KEY, `${label}: draft.dayKey must be ${TODAY_KEY}`);
          const hit = draft.items.find((it) => row.matchRe.test(it.item));
          assert.ok(hit, `${label}: expected ${row.food} in opened draft`);
          assert.equal(hit.quantity, row.qty, `${label}: expected quantity ${row.qty}, got ${hit.quantity}`);
          // Breakfast must NEVER be modified by surprise
          const bfAfter = h.stateRef.current.meals.find((m) => m.id === "bf-1");
          assert.equal(bfAfter.items.length, 1, `${label}: breakfast must NEVER be touched`);
          assert.equal(bfAfter.items[0].item, "Poha", `${label}: breakfast must stay Poha`);
        } else if (stateKind === "draft") {
          const draftAfter = h.stateRef.current.mealDraft;
          assert.ok(draftAfter, `${label}: mealDraft must remain open`);
          const hit = draftAfter.items.find((it) => row.matchRe.test(it.item));
          assert.ok(hit, `${label}: expected ${row.food} added to draft, got ${JSON.stringify(draftAfter.items)}`);
          const expectedQty = row.food === "Yellow Dal" ? 1 + row.qty : row.qty;
          assert.equal(hit.quantity, expectedQty, `${label}: expected draft quantity ${expectedQty}, got ${hit.quantity}`);
          // Logged breakfast must remain untouched
          const bfAfter = h.stateRef.current.meals.find((m) => m.id === "bf-1");
          assert.equal(bfAfter.items.length, 1, `${label}: logged meal must be untouched`);
        }
      }
    }
  }

  assert.equal(ran, 108);
});

test("Photo page (applyDraftCommand): add sayings merge onto draft regardless of fake action type", async () => {
  const photoSayings = [
    "add 2 roti",
    "2 roti aur add karo",
    "2 रोटी जोड़ो"
  ];
  const fakeTypes = ["log_meal", "edit_logged_item", "add_item_to_logged_meal", "draft_add_item"];

  for (const text of photoSayings) {
    for (const fakeType of fakeTypes) {
      const startItems = [makeItem("Yellow Dal", 1, "katori", 150, 165, 9)];
      const action =
        fakeType === "log_meal"
          ? { type: "log_meal", tier: "do", args: { mealType: "breakfast", items: [{ item: "Chapati", quantity: 2, unit: "pieces", grams: 80 }] } }
          : fakeType === "edit_logged_item"
            ? { type: "edit_logged_item", tier: "do", args: { dish: "Chapati", quantity: 2, unit: "pieces" } }
            : fakeType === "add_item_to_logged_meal"
              ? { type: "add_item_to_logged_meal", tier: "do", args: { dish: "Chapati", quantity: 2, unit: "pieces" } }
              : { type: "draft_add_item", tier: "do", args: { dish: "Chapati", quantity: 2, unit: "pieces" } };

      const res = await applyDraftCommand({
        text,
        draftMealType: "dinner",
        draftItems: startItems,
        draftDayKey: TODAY_KEY,
        draftSource: "photo",
        sendCommand: async () => ({ status: "done", transcript: text, actions: [{ id: `ph-${fakeType}`, ...action }] })
      });

      assert.equal(res.ok, true, `photo "${text}" (${fakeType})`);
      assert.equal(res.nextItems.length, 2, `photo "${text}" (${fakeType}) must keep Dal and add Chapati`);
      assert.ok(res.nextItems.some((it) => /yellow dal/i.test(it.item)));
      const chapati = res.nextItems.find((it) => /chapati/i.test(it.item));
      assert.ok(chapati, `photo "${text}" (${fakeType}) must contain Chapati`);
      assert.equal(chapati.quantity, 2);
      assert.equal(res.nextMealType, "dinner", "must not switch photo draft mealType");
    }
  }
});

test("Past day: unlogged opens check screen for past day; logged adds to past day meal without touching other meals or today", async () => {
  const row = SAYINGS_12[0]; // "add 2 roti"
  for (const actionKind of MODEL_FAKE_KINDS) {
    // Unlogged snacks on PAST_KEY (lunch logged on PAST_KEY, snacks logged on TODAY_KEY)
    const hUnlogged = makeHarness({
      screenDayKey: PAST_KEY,
      activeMealType: "snacks",
      meals: [
        makeMeal("past-lun", PAST_KEY, "lunch", [makeItem("Rajma", 1, "katori", 150, 203, 9.8)], 13),
        makeMeal("today-snk", TODAY_KEY, "snacks", [makeItem("Tea", 1, "cup", 150, 83, 2.7)], 17)
      ]
    });
    const res1 = await hUnlogged.submit(row.text, async () => ({
      status: "done",
      transcript: row.text,
      actions: [buildFakeAction(actionKind, row, "lunch")]
    }));
    assert.equal(res1?.outcome?.rejectedActions?.length || 0, 0);
    const draft = hUnlogged.getOpenedDraft();
    assert.ok(draft, `past unlogged (${actionKind}) must open draft`);
    assert.equal(draft.dayKey, PAST_KEY);
    assert.equal(draft.mealType, "snacks");
    assert.equal(draft.items[0].quantity, 2);
    assert.equal(hUnlogged.stateRef.current.meals.find((m) => m.id === "past-lun").items.length, 1);
    assert.equal(hUnlogged.stateRef.current.meals.find((m) => m.id === "today-snk").items.length, 1);

    // Logged snacks on PAST_KEY
    const hLogged = makeHarness({
      screenDayKey: PAST_KEY,
      activeMealType: "snacks",
      meals: [
        makeMeal("past-snk", PAST_KEY, "snacks", [makeItem("Tea", 1, "cup", 150, 83, 2.7)], 17),
        makeMeal("today-snk", TODAY_KEY, "snacks", [makeItem("Tea", 1, "cup", 150, 83, 2.7)], 17)
      ]
    });
    const res2 = await hLogged.submit(row.text, async () => ({
      status: "done",
      transcript: row.text,
      actions: [buildFakeAction(actionKind, row, "breakfast")]
    }));
    assert.equal(res2?.outcome?.rejectedActions?.length || 0, 0);
    const pastSnack = hLogged.stateRef.current.meals.find((m) => m.id === "past-snk");
    assert.ok(pastSnack.items.some((it) => /chapati/i.test(it.item) && it.quantity === 2));
    assert.equal(hLogged.stateRef.current.meals.find((m) => m.id === "today-snk").items.length, 1);
  }
});

test("Tomorrow page: add sayings offer add_dish_to_plan change screen and confirm updates tomorrow plan", async () => {
  const tomorrowSayings = [
    SAYINGS_12[0], // "add 2 roti" -> snacks
    SAYINGS_12[4], // "2 roti aur add karo" -> snacks
    SAYINGS_12[2], // "add curd to my dinner" -> dinner
    SAYINGS_12[8]  // "2 रोटी जोड़ो" -> snacks
  ];

  for (const row of tomorrowSayings) {
    const expectedSlot = row.namedMeal || "snacks";
    for (const actionKind of MODEL_FAKE_KINDS) {
      const h = makeHarness({
        screenDayKey: TOMORROW_KEY,
        activeMealType: "snacks",
        plansByDate: {
          [TOMORROW_KEY]: {
            dateKey: TOMORROW_KEY,
            meals: { breakfast: [], lunch: [], snacks: [], dinner: [] }
          }
        }
      });

      await h.submit(row.text, async () => ({
        status: "done",
        transcript: row.text,
        actions: [buildFakeAction(actionKind, row, "breakfast")]
      }));

      assert.equal(h.getActiveFlow()?.mode, "change", `tomorrow "${row.text}" (${actionKind})`);
      const pending = h.getActiveFlow()?.resultData?.pendingAction;
      assert.equal(pending?.type, "add_dish_to_plan");
      assert.equal(pending?.args?.resolvedDayKey, TOMORROW_KEY);
      assert.equal(pending?.args?.mealType, expectedSlot);
      assert.match(stripTags(h.renderAgent()), /Add to plan/i);

      await h.confirm(pending);
      const slotItems = h.stateRef.current.plansByDate?.[TOMORROW_KEY]?.meals?.[expectedSlot] || [];
      assert.ok(slotItems.some((it) => row.matchRe.test(it.dish)), `tomorrow "${row.text}" (${actionKind}) should add to plan`);
    }
  }
});

test("Edit/remove/rename target last logged meal when logged; prompt 'Nothing is logged yet. Want to add it?' with Add when none logged", async () => {
  const cases = [
    {
      text: "make that 3 roti",
      action: { type: "edit_logged_item", tier: "do", args: { dish: "Chapati", quantity: 3, unit: "pieces", mealType: "snacks" } },
      loggedCheck: (meal) => meal.items.find((it) => /chapati/i.test(it.item))?.quantity === 3,
      emptyActionType: "open_draft_add",
      emptyFoodRe: /chapati/i
    },
    {
      text: "remove the curd",
      action: { type: "remove_item_from_logged_meal", tier: "do", args: { dish: "Curd", mealType: "snacks" } },
      loggedCheck: (meal) => !meal.items.some((it) => /curd/i.test(it.item)),
      emptyActionType: "open_camera",
      emptyFoodRe: null
    },
    {
      text: "that's not dal, it's rajma",
      action: { type: "rename_logged_item", tier: "do", args: { oldItem: "Yellow Dal", newItem: "Rajma", mealType: "snacks" } },
      loggedCheck: (meal) => meal.items.some((it) => /rajma/i.test(it.item)) && !meal.items.some((it) => /dal/i.test(it.item)),
      emptyActionType: "open_draft_add",
      emptyFoodRe: /rajma/i
    }
  ];

  for (const tc of cases) {
    // 1. Lunch IS logged while activeMealType is unlogged "snacks" -> edits last logged meal (lunch)
    const hLogged = makeHarness({
      screenDayKey: TODAY_KEY,
      activeMealType: "snacks",
      meals: [
        makeMeal("lun-1", TODAY_KEY, "lunch", [
          makeItem("Chapati", 2, "pieces", 80, 240, 8),
          makeItem("Curd", 1, "katori", 150, 90, 4.5),
          makeItem("Yellow Dal", 1, "katori", 150, 165, 9)
        ], 13)
      ]
    });
    await hLogged.submit(tc.text, async () => ({
      status: "done",
      transcript: tc.text,
      actions: [{ id: `ed-${tc.text}`, ...tc.action }]
    }));
    assert.equal(tc.loggedCheck(hLogged.stateRef.current.meals[0]), true, `logged "${tc.text}" must update lunch`);

    // 2. Nothing logged today -> "Nothing is logged yet. Want to add it?" with Add button
    for (const dayKey of [TODAY_KEY, PAST_KEY]) {
      const hEmpty = makeHarness({ screenDayKey: dayKey, activeMealType: "snacks", meals: [] });
      await hEmpty.submit(tc.text, async () => ({
        status: "done",
        transcript: tc.text,
        actions: [{ id: `em-${tc.text}-${dayKey}`, ...tc.action }]
      }));
      assert.equal(hEmpty.getActiveFlow()?.mode, "advice", `empty "${tc.text}" on ${dayKey}`);
      const rendered = stripTags(hEmpty.renderAgent());
      assert.match(rendered, /Nothing is logged yet\./);
      assert.match(rendered, /Want to add it\?/);
      assert.match(rendered, /\bAdd\b/);
      const primary = hEmpty.getActiveFlow()?.resultData?.answerData?.primaryButton;
      assert.equal(primary?.label, "Add");
      assert.equal(primary?.actionType, tc.emptyActionType);

      if (tc.emptyActionType === "open_draft_add") {
        await hEmpty.confirm({ id: "advice-add-draft", type: "open_draft_check", args: primary.draftArgs });
        const draft = hEmpty.getOpenedDraft();
        assert.ok(draft, `empty "${tc.text}" Add must open check screen draft`);
        assert.equal(draft.dayKey, dayKey);
        assert.ok(tc.emptyFoodRe.test(draft.items[0].item), `expected ${tc.emptyFoodRe} in ${draft.items[0].item}`);
      }
    }
  }
});

test("Late-evening rule only applies when the app chose the meal, never when the person opened a meal themselves", async () => {
  const { resolveFoodAddActions } = await import("../src/agent/mealAddRouting.js");
  const { validateProposedAction } = await import("../src/agent/actionValidator.js");
  const { validateSingleToolCall } = await import("../../server/src/commandValidate.js");

  const lateTimes = [
    new Date(2026, 11, 28, 21, 30), // 9:30 PM
    new Date(2026, 11, 28, 22, 30), // 10:30 PM
    new Date(2026, 11, 29, 1, 0)    // 1:00 AM
  ];

  for (const now of lateTimes) {
    const dayKey = getLogicalDayKey(now);
    const dinnerLogged = [
      makeMeal("din-late", dayKey, "dinner", [makeItem("Yellow Dal", 1, "katori", 150, 165, 9)], 20)
    ];

    // 1. User tapped/opened Snacks themselves -> "add 2 roti" stays on Snacks (dinner untouched!)
    const routedUserSnacks = resolveFoodAddActions(
      [{
        id: "late-u1",
        type: "add_item_to_logged_meal",
        tier: "do",
        args: { dish: "Chapati", quantity: 2, unit: "pieces", mealType: "dinner" }
      }],
      {
        transcript: "add 2 roti",
        todayKey: dayKey,
        screenDayKey: dayKey,
        activeMealType: "snacks",
        mealPickedByUser: true,
        meals: dinnerLogged,
        now
      }
    );
    assert.equal(routedUserSnacks.length, 1);
    assert.equal(routedUserSnacks[0].args.mealType, "snacks", `${now.toISOString()} user-picked snacks must stay on snacks`);
    assert.equal(routedUserSnacks[0].type, "log_meal", "unlogged snacks opens Snacks check screen instead of mutating dinner");

    // 2. App chose Snacks automatically (mealPickedByUser: false) -> late-evening rule routes roti to dinner
    const routedAppSnacks = resolveFoodAddActions(
      [{
        id: "late-a1",
        type: "add_item_to_logged_meal",
        tier: "do",
        args: { dish: "Chapati", quantity: 2, unit: "pieces", mealType: "snacks" }
      }],
      {
        transcript: "add 2 roti",
        todayKey: dayKey,
        screenDayKey: dayKey,
        activeMealType: "snacks",
        mealPickedByUser: false,
        meals: dinnerLogged,
        now
      }
    );
    assert.equal(routedAppSnacks[0].args.mealType, "dinner", `${now.toISOString()} app-chosen snacks routes roti to dinner`);
    assert.equal(routedAppSnacks[0].type, "add_item_to_logged_meal");

    // 3. User tapped/opened Dinner themselves -> "had biscuits" stays on Dinner
    const clientValUserDinner = validateProposedAction(
      {
        id: "late-ud",
        type: "log_meal",
        tier: "do",
        args: { mealType: "snacks", items: [{ item: "Biscuit", count: 2, unit: "pieces" }] }
      },
      {
        todayKey: dayKey,
        screenDayKey: dayKey,
        activeMealType: "dinner",
        mealPickedByUser: true,
        transcript: "had biscuits",
        now
      }
    );
    assert.equal(clientValUserDinner.action.args.mealType, "dinner");

    // 4. Server validateSingleToolCall respects mealPickedByUser: true
    const serverTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const serverUserSnacks = validateSingleToolCall(
      "log_meal",
      {
        mealType: "dinner",
        items: [{ item: "Chapati", count: 2, grams: 80, low: 70, high: 90, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53.3, fatPer100g: 4.4, confidence: "high" }]
      },
      { transcript: "add 2 roti", activeMealType: "snacks", mealPickedByUser: true, localTime: serverTime }
    );
    assert.equal(serverUserSnacks.args.mealType, "snacks");

    const serverAppSnacks = validateSingleToolCall(
      "log_meal",
      {
        mealType: "snacks",
        items: [{ item: "Chapati", count: 2, grams: 80, low: 70, high: 90, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53.3, fatPer100g: 4.4, confidence: "high" }]
      },
      { transcript: "add 2 roti", activeMealType: "snacks", mealPickedByUser: false, localTime: serverTime }
    );
    assert.equal(serverAppSnacks.args.mealType, "dinner");
  }
});
