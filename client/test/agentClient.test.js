import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCommandContext,
  formatPrivateBackupNote,
  formatPrivateInterceptNote,
  interceptPrivateCommand,
  VOICE_PRIVACY_NOTICE
} from "../src/agent/privacyGuard.js";
import { validateProposedAction, resolveDayToken } from "../src/agent/actionValidator.js";
import {
  confirmPendingAction,
  confirmPendingBatch,
  createActionLock,
  createBatchUndoToken,
  executeAgentActions,
  isRealLoggedMealOutcome,
  MAX_ACTIONS,
  needsPlanBeforeSwap,
  resolveAgentOutcomeScreen
} from "../src/agent/actionExecutor.js";
import {
  createConversationMemory,
  describeReadStep,
  MAX_LOOP_ROUNDS,
  runAgentLoop
} from "../src/agent/agentLoop.js";
import { buildTimeAwareSuggestions } from "../src/agent/suggestions.js";
import {
  buildCodeAnswer,
  isFriedSnack,
  parseWorkoutTimeMinutes
} from "../src/agent/answerBuilder.js";
import { createAgentHandlers } from "../src/app/agentHandlers.js";
import {
  CANT_DO_TEMPLATES,
  EXACT_MEDICAL_REFUSAL,
  resolveCantDoTemplate
} from "../src/agent/cantDoTemplates.js";
import {
  buildBatchChangePreview,
  buildProfileChangePreview,
  buildSwapPreview,
  formatProteinDelta
} from "../src/agent/changePreview.js";
import { executeReadTool } from "../src/agent/readTools.js";
import { buildDeletePreview, formatMealTimeLabel } from "../src/agent/deletePreview.js";
import { formatAllergenDishesLabel, formatDishName } from "../src/lib/dishFormat.js";
import { sendVoiceOrTextCommand } from "../src/lib/commandClient.js";

test("interceptPrivateCommand catches English and Hinglish allergies and removes", () => {
  const enAdd = interceptPrivateCommand("I'm allergic to peanuts");
  assert.equal(enAdd.matched, true);
  assert.equal(enAdd.actions[0].type, "add_allergy");
  assert.equal(enAdd.actions[0].value, "peanut");

  const hiAdd = interceptPrivateCommand("mujhe doodh se allergy hai");
  assert.equal(hiAdd.matched, true);
  assert.equal(hiAdd.actions[0].type, "add_allergy");
  assert.equal(hiAdd.actions[0].value, "milk");

  const enRemove = interceptPrivateCommand("remove milk allergy");
  assert.equal(enRemove.matched, true);
  assert.equal(enRemove.actions[0].type, "remove_allergy");
  assert.equal(enRemove.actions[0].value, "milk");

  const hiRemove = interceptPrivateCommand("peanut ki allergy hata do");
  assert.equal(hiRemove.matched, true);
  assert.equal(hiRemove.actions[0].type, "remove_allergy");
  assert.equal(hiRemove.actions[0].value, "peanut");

  const customAdd = interceptPrivateCommand("I am allergic to mushrooms");
  assert.equal(customAdd.matched, true);
  assert.equal(customAdd.actions[0].type, "add_allergy");
  assert.equal(customAdd.actions[0].value, "mushrooms");
});

test("interceptPrivateCommand catches weight, height, and age and ignores food commands", () => {
  const wKg = interceptPrivateCommand("my weight is 72.5 kg");
  assert.equal(wKg.matched, true);
  assert.equal(wKg.actions[0].type, "set_weight");
  assert.equal(wKg.actions[0].value, 72.5);

  const wHi = interceptPrivateCommand("mera wazan 68 kg hai");
  assert.equal(wHi.matched, true);
  assert.equal(wHi.actions[0].type, "set_weight");
  assert.equal(wHi.actions[0].value, 68);

  const hCm = interceptPrivateCommand("height 175 cm");
  assert.equal(hCm.matched, true);
  assert.equal(hCm.actions[0].type, "set_height");
  assert.equal(hCm.actions[0].value, 175);

  const hFt = interceptPrivateCommand("I'm 5'9\"");
  assert.equal(hFt.matched, true);
  assert.equal(hFt.actions[0].type, "set_height");
  assert.equal(hFt.actions[0].value, 175);

  const aEn = interceptPrivateCommand("I am 21 years old");
  assert.equal(aEn.matched, true);
  assert.equal(aEn.actions[0].type, "set_age");
  assert.equal(aEn.actions[0].value, 21);

  const aHi = interceptPrivateCommand("meri umar 20 saal hai");
  assert.equal(aHi.matched, true);
  assert.equal(aHi.actions[0].type, "set_age");
  assert.equal(aHi.actions[0].value, 20);

  // Under-18 is still intercepted locally so it never leaves the phone
  const under18 = interceptPrivateCommand("age 16");
  assert.equal(under18.matched, true);
  assert.equal(under18.actions[0].outOfRange, true);

  // Regular food / gym queries MUST NOT be intercepted
  assert.equal(interceptPrivateCommand("do roti, dal aur thoda dahi").matched, false);
  assert.equal(interceptPrivateCommand("gym at 6, what should I eat?").matched, false);
  assert.equal(interceptPrivateCommand("₹60 and I missed dinner").matched, false);
  assert.equal(interceptPrivateCommand("swap paneer for egg curry tomorrow").matched, false);
  assert.equal(interceptPrivateCommand("drank a bottle of water").matched, false);
});

test("buildCommandContext strictly allowlists non-PII fields and strips all secrets/body data", () => {
  const ctx = buildCommandContext(
    {
      menuDishes: Array.from({ length: 100 }, (_, i) => `Dish ${i}`),
      favourites: Array.from({ length: 40 }, (_, i) => ({ name: `Fav ${i}` })),
      todayMeals: [
        { mealType: "lunch", kcal: 698, protein: 24.4, notes: "secret note", items: [{ item: "Rice" }] }
      ],
      weightKg: 73.4,
      weight: 73.4,
      heightCm: 176.8,
      height: 176.8,
      age: 21,
      sex: "male",
      bmi: 23.5,
      allergies: ["peanut", "milk"],
      dislikes: ["bitter gourd"],
      notes: "private journal",
      email: "user@example.com",
      password: "secret",
      apiKey: "AIza-secret",
      hevyKey: "hevy-secret",
      token: "tok-123"
    },
    { kcal: 2400, protein: 110, bmi: 23.5, maintenanceKcal: 2100 },
    new Date(2026, 11, 28, 14, 30)
  );

  assert.deepEqual(Object.keys(ctx).sort(), [
    "day",
    "favourites",
    "menuDishes",
    "targets",
    "time",
    "todayMeals"
  ]);
  assert.equal(ctx.menuDishes.length, 80);
  assert.equal(ctx.favourites.length, 30);
  assert.equal(ctx.todayMeals.length, 1);
  assert.deepEqual(Object.keys(ctx.todayMeals[0]).sort(), ["kcal", "mealType", "protein"]);
  assert.deepEqual(ctx.targets, { kcal: 2400, protein: 110 });
  assert.equal(ctx.day, "Monday");
  assert.equal(ctx.time, "14:30");

  const serialized = JSON.stringify(ctx);
  for (const forbidden of [
    "73.4",
    "176.8",
    "peanut",
    "milk",
    "male",
    "user@example.com",
    "secret",
    "AIza",
    "hevy",
    "tok-123",
    "journal",
    "bitter"
  ]) {
    assert.equal(serialized.includes(forbidden), false, `Must not leak "${forbidden}"`);
  }
});

test("validateProposedAction enforces allowlist, tier integrity, bounds, and server schema compatibility", () => {
  const stateContext = { todayKey: "2026-12-28" };

  // Rejects unknown tool
  assert.equal(validateProposedAction({ type: "rm_rf", tier: "do", args: {} }, stateContext).ok, false);

  // Rejects tier downgrade attempt
  assert.equal(
    validateProposedAction({ type: "delete_meal", tier: "do", args: { day: "today", mealType: "lunch" } }, stateContext).ok,
    false
  );

  // Rejects server attempting local-only privacy tool
  assert.equal(
    validateProposedAction({ type: "add_allergy", tier: "confirm", source: "server", args: { value: "milk" } }, stateContext).ok,
    false
  );

  // Accepts local_privacy source
  assert.equal(
    validateProposedAction({ type: "add_allergy", tier: "confirm", source: "local_privacy", value: "milk" }, stateContext).ok,
    true
  );

  // Rejects out-of-bounds water
  assert.equal(
    validateProposedAction({ type: "add_water", tier: "do", args: { amountMl: 99999 } }, stateContext).ok,
    false
  );

  // Accepts valid server-format actions
  const water = validateProposedAction({ type: "add_water", tier: "do", args: { amountMl: 1000 } }, stateContext);
  assert.equal(water.ok, true);
  assert.equal(water.action.args.amountMl, 1000);

  const editItem = validateProposedAction(
    { type: "edit_logged_item", tier: "do", args: { item: "Chapati", count: 3, mealType: "lunch" } },
    stateContext
  );
  assert.equal(editItem.ok, true);
  assert.equal(editItem.action.args.quantity, 3);

  const repeat = validateProposedAction(
    { type: "repeat_meal", tier: "do", args: { sourceDay: "last monday", mealType: "dinner" } },
    stateContext
  );
  assert.equal(repeat.ok, true);
  assert.equal(repeat.action.args.resolvedDayKey, "2026-12-21");

  const goal = validateProposedAction(
    { type: "set_goal", tier: "confirm", args: { goalType: "cut", kcal: 1800 } },
    stateContext
  );
  assert.equal(goal.ok, true);
  assert.equal(goal.action.args.goal, "lose");

  const activity = validateProposedAction(
    { type: "set_activity", tier: "confirm", args: { activity: "active" } },
    stateContext
  );
  assert.equal(activity.ok, true);
  assert.equal(activity.action.args.activity, "sport");

  const sensitive = validateProposedAction(
    { type: "open_sensitive_page", tier: "open_sensitive_page", args: { page: "delete_all_data" } },
    stateContext
  );
  assert.equal(sensitive.ok, true);
  assert.equal(
    validateProposedAction(
      { type: "open_sensitive_page", tier: "open_sensitive_page", args: { page: "hevy_key" } },
      stateContext
    ).ok,
    false
  );
  assert.equal(
    validateProposedAction({ type: "log_workout", tier: "do", args: { name: "Push" } }, stateContext).ok,
    false
  );
  assert.equal(
    validateProposedAction({ type: "delete_workout", tier: "delete", args: { name: "Push" } }, stateContext).ok,
    false
  );
  assert.equal(
    validateProposedAction({ type: "add_note", tier: "do", args: { text: "Note" } }, stateContext).ok,
    false
  );
  assert.equal(
    validateProposedAction({ type: "delete_note", tier: "delete", args: { day: "today" } }, stateContext).ok,
    false
  );
  assert.equal(resolveDayToken("tomorrow", "2026-12-28"), "2026-12-29");
});

test("executeAgentActions runs safe do actions, queues confirm/delete, stops on sensitive, and enforces idempotency", async () => {
  const lock = createActionLock();
  const calls = [];
  const handlers = {
    log_meal: async (act) => {
      calls.push(["log_meal", act.id]);
      return { ok: true, undoToken: "undo-1", totals: { kcal: 360, protein: 12 } };
    },
    plan_day: async (act) => {
      calls.push(["plan_day", act.id]);
      return { ok: true };
    },
    open_sensitive_page: async (act) => {
      calls.push(["open_sensitive_page", act.args.page]);
    }
  };

  const multiActions = [
    {
      id: "act-1",
      type: "log_meal",
      tier: "do",
      args: { day: "today", mealType: "lunch", items: [{ item: "Chapati", quantity: 2, unit: "pieces" }] }
    },
    {
      id: "act-2",
      type: "plan_day",
      tier: "confirm",
      args: { day: "today", mealType: "dinner", style: "light" }
    }
  ];

  // Run twice with same batchKey — second run MUST be locked out
  const first = await executeAgentActions(multiActions, handlers, {
    lock,
    batchKey: "batch-a",
    stateContext: { todayKey: "2026-12-28" }
  });
  const second = await executeAgentActions(multiActions, handlers, {
    lock,
    batchKey: "batch-a",
    stateContext: { todayKey: "2026-12-28" }
  });

  assert.equal(first.doneActions.length, 1);
  assert.equal(first.doneActions[0].undoToken, "undo-1");
  assert.equal(first.pendingAction?.type, "plan_day");
  assert.deepEqual(calls, [["log_meal", "act-1"]]); // plan_day NOT auto-executed
  assert.equal(second.doneActions.length, 0);
  assert.deepEqual(second.skippedDuplicateIds, ["act-1"]);

  // Confirming pendingAction twice runs handler exactly once
  const [c1, c2] = await Promise.all([
    confirmPendingAction(first.pendingAction, handlers, { lock, batchKey: "confirm-a" }),
    confirmPendingAction(first.pendingAction, handlers, { lock, batchKey: "confirm-a" })
  ]);
  assert.equal(c1.ok || c2.ok, true);
  assert.equal(c1.skipped || c2.skipped, true);
  assert.equal(calls.filter((c) => c[0] === "plan_day").length, 1);

  // Sensitive page opens and stops immediately
  const sensResult = await executeAgentActions(
    [
      { id: "s-1", type: "open_sensitive_page", tier: "open_sensitive_page", args: { page: "delete_all_data" } },
      { id: "s-2", type: "log_meal", tier: "do", args: { items: [{ item: "Rice", quantity: 1 }] } }
    ],
    handlers,
    { lock: createActionLock(), batchKey: "sens", stateContext: { todayKey: "2026-12-28" } }
  );
  assert.equal(sensResult.sensitiveAction?.args.page, "delete_all_data");
  assert.equal(sensResult.doneActions.length, 0);
});

test("buildCodeAnswer computes all answer numbers strictly from app code", () => {
  const ctx = {
    todayKey: "2026-12-28",
    dayMeals: [
      {
        mealType: "lunch",
        dayKey: "2026-12-28",
        items: [{ item: "Rajma", kcal: 250, protein: 12, carbs: 35, fat: 6 }]
      }
    ],
    targets: { kcal: 2200, protein: 100, maintenanceKcal: 2000, effectiveGoal: "gain" },
    canteenItems: [
      { name: "Boiled eggs, 2", priceRupees: 20, type: "egg" },
      { name: "Banana", priceRupees: 8, type: "veg" },
      { name: "Expensive bowl", priceRupees: 150, type: "veg" }
    ],
    diet: "nonveg",
    allergies: [],
    dislikes: []
  };

  const left = buildCodeAnswer({ type: "what_is_left", args: {} }, ctx);
  assert.match(left.heading, /1,950\u00A0kcal/);
  assert.match(left.heading, /88\u00A0g protein/);

  const explain = buildCodeAnswer({ type: "explain_number", args: { topic: "calories" } }, ctx);
  assert.match(explain.heading, /2,200\u00A0kcal/);
  assert.match(explain.copy, /2,000\u00A0kcal/);

  const canteen = buildCodeAnswer({ type: "canteen_options", args: { budgetRupees: 60 } }, ctx);
  assert.equal(canteen.sections[0].items.length, 2);
  assert.equal(canteen.sections[0].items.some((i) => i.name === "Expensive bowl"), false);

  const week = buildCodeAnswer({ type: "week_summary", args: {} }, { ...ctx, meals: ctx.dayMeals });
  assert.match(week.heading, /1 day/);
});

test("buildTimeAwareSuggestions returns 5 contextual menu-grounded suggestions", () => {
  const menuDay = {
    meals: {
      breakfast: [{ dish: "Poha" }, { dish: "Tea" }],
      lunch: [{ dish: "Chapati" }, { dish: "Rajma" }, { dish: "Paneer Curry" }],
      snacks: [{ dish: "Banana" }, { dish: "Milk" }],
      dinner: [{ dish: "Dal Tadka" }, { dish: "Egg Curry" }]
    }
  };
  const morning = buildTimeAwareSuggestions(menuDay, new Date(2026, 11, 28, 8, 30));
  assert.equal(morning.length, 5);
  assert.equal(morning[0].includes("poha"), true);

  const evening = buildTimeAwareSuggestions(menuDay, new Date(2026, 11, 28, 17, 15));
  assert.equal(evening.length, 5);
  assert.equal(evening[1].includes("gym"), true);
});

test("sendVoiceOrTextCommand forwards strictly allowlisted context in JSON and multipart WAV", async () => {
  const captured = [];
  const fakeFetch = async (url, init) => {
    captured.push({ url, init });
    return {
      ok: true,
      status: 200,
      async json() {
        return { transcript: "hi", actions: [], intent: "agent", items: [], totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 } };
      }
    };
  };

  await sendVoiceOrTextCommand({
    text: "2 roti",
    context: {
      menuDishes: ["Chapati", "Yellow Dal"],
      weight: 72,
      allergies: ["peanut"],
      email: "a@b.com",
      targets: { kcal: 2200, protein: 100 }
    },
    fetchImpl: fakeFetch
  });

  const jsonBody = JSON.parse(captured[0].init.body);
  assert.deepEqual(jsonBody.context.menuDishes, ["Chapati", "Yellow Dal"]);
  assert.equal("weight" in jsonBody.context, false);
  assert.equal("allergies" in jsonBody.context, false);
  assert.equal("email" in jsonBody.context, false);

  const wavBlob = new Blob([new Uint8Array([82, 73, 70, 70])], { type: "audio/wav" });
  await sendVoiceOrTextCommand({
    audioBlob: wavBlob,
    context: { menuDishes: ["Poha"], height: 175, apiKey: "secret" },
    fetchImpl: fakeFetch
  });

  assert.equal(captured[1].init.body instanceof FormData, true);
  const ctxStr = captured[1].init.body.get("context");
  const parsed = JSON.parse(ctxStr);
  assert.deepEqual(parsed.menuDishes, ["Poha"]);
  assert.equal("height" in parsed, false);
  assert.equal("apiKey" in parsed, false);
});

test("VOICE_PRIVACY_NOTICE matches mandatory copy", () => {
  assert.match(VOICE_PRIVACY_NOTICE, /Your voice goes to Gemini to be read, and isn\u2019t kept/i);
});

test("Round 2 (0.5 & 0.6): client validator defaults unquantified food to 1 serving and uses activeMealType", () => {
  const ctxWithActiveMeal = buildCommandContext(
    { menuDishes: ["Chapati"], activeMealType: "snacks", weightKg: 70, allergies: ["peanut"] },
    { kcal: 2400, protein: 100 },
    new Date(2026, 11, 28, 17, 0)
  );
  assert.equal(ctxWithActiveMeal.activeMealType, "snacks");
  assert.equal("weightKg" in ctxWithActiveMeal, false);
  assert.equal("allergies" in ctxWithActiveMeal, false);

  const res = validateProposedAction(
    {
      type: "log_meal",
      tier: "do",
      args: {
        mealType: "dinner",
        items: [
          { item: "Chapati", count: 2, quantity: 2, unit: "pieces", grams: 80 },
          { item: "Yellow Dal", quantity: 1.5, unit: "katori", grams: 225 }
        ]
      }
    },
    { todayKey: "2026-12-28", activeMealType: "lunch", transcript: "2 roti and dal" }
  );
  assert.equal(res.ok, true);
  assert.equal(res.action.args.mealType, "lunch");
  assert.equal(res.action.args.items[0].quantity, 2);
  assert.equal(res.action.args.items[1].quantity, 1);
  assert.equal(res.action.args.items[1].grams, 150);
  assert.equal(res.action.args.items[1].unit, "katori");
});

test("Round 2 (0.7): buildDeletePreview matches Delete.html and disambiguates 2+ same-type meals", () => {
  const t1 = new Date(2026, 11, 28, 13, 15).getTime();
  const t2 = new Date(2026, 11, 28, 14, 5).getTime();
  assert.equal(formatMealTimeLabel(t1), "1:15 PM");

  const lunch1 = {
    id: "l1",
    dayKey: "2026-12-28",
    mealType: "lunch",
    timestamp: t1,
    items: [
      { item: "Chapati", count: 2, unit: "pieces", grams: 80, kcal: 240 },
      { item: "Rajma Masala", quantity: 1, unit: "katori", grams: 150, kcal: 203 }
    ]
  };
  const lunch2 = {
    id: "l2",
    dayKey: "2026-12-28",
    mealType: "lunch",
    timestamp: t2,
    items: [{ item: "Curd", quantity: 1, unit: "katori", grams: 150, kcal: 90 }]
  };

  // Single meal
  const single = buildDeletePreview({
    action: { type: "delete_meal", args: { day: "today", mealType: "lunch" } },
    meals: [lunch1],
    todayKey: "2026-12-28"
  });
  assert.equal(single.kind, "single");
  assert.equal(single.title, "Delete this lunch?");
  assert.equal(single.items[1].item, "Rajma masala"); // sentence-cased
  assert.match(single.copy, /1:15 PM/);
  assert.match(single.copy, /443\u00A0kcal/);

  // Two lunches -> disambiguate with "Both lunches"
  const multi = buildDeletePreview({
    action: { type: "delete_meal", args: { day: "today", mealType: "lunch" } },
    meals: [lunch1, lunch2],
    todayKey: "2026-12-28"
  });
  assert.equal(multi.kind, "disambiguate");
  assert.equal(multi.options.length, 2);
  assert.equal(multi.bothOption.shortLabel, "Both lunches");
  assert.deepEqual(multi.bothOption.mealIds, ["l2", "l1"]);

  // Confirming both lunches returns both IDs and combined kcal
  const confirmBoth = buildDeletePreview({
    action: { type: "delete_meal", args: { day: "today", mealType: "lunch" } },
    meals: [lunch1, lunch2],
    todayKey: "2026-12-28",
    selectedMealIds: ["l2", "l1"]
  });
  assert.equal(confirmBoth.kind, "multi");
  assert.deepEqual(confirmBoth.mealIds, ["l2", "l1"]);
  assert.match(confirmBoth.copy, /533\u00A0kcal/);
});

test("Round 2 (0.8): buildSwapPreview validates plan & menu, returns live trayItems and exact protein diff", () => {
  const todayKey = "2026-12-28"; // Monday
  const tomorrowKey = "2026-12-29"; // Tuesday
  const plansByDate = {
    [tomorrowKey]: {
      dateKey: tomorrowKey,
      meals: {
        breakfast: [],
        lunch: [],
        snacks: [],
        dinner: [
          { dish: "Chapati", quantity: 3, unit: "pieces", grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3 },
          { dish: "Paneer Butter Masala", quantity: 1, unit: "katori", grams: 150, kcal: 323, protein: 11.3, carbs: 12.3, fat: 25.5 }
        ]
      }
    }
  };
  const menu = {
    days: [
      {
        day: "Tuesday",
        meals: {
          dinner: [{ dish: "Egg Curry" }, { dish: "Yellow Dal" }, { dish: "Chapati" }]
        }
      }
    ]
  };

  assert.equal(formatProteinDelta(14), "+14\u00A0g protein");
  assert.equal(formatProteinDelta(-6), "\u22126\u00A0g protein");

  // Valid swap
  const ok = buildSwapPreview({
    action: { type: "swap_dish", args: { fromDish: "Paneer Butter Masala", toDish: "Egg Curry", day: "tomorrow", mealType: "dinner" } },
    plansByDate,
    menu,
    todayKey,
    tomorrowKey,
    diet: "nonveg"
  });
  assert.equal(ok.status, "ok");
  assert.equal(ok.canConfirm, true);
  assert.equal(ok.title, "Change tomorrow\u2019s dinner?");
  assert.equal(ok.oldLabel, "Paneer butter masala");
  assert.equal(ok.newLabel, "Egg curry");
  assert.equal(ok.trayItems.some((it) => it.dish === "Egg curry"), true);
  assert.match(ok.proteinDeltaText, /^\+\d+\u00A0g protein$/);

  // Missing fromDish -> offers plan dishes, cannot confirm
  const missFrom = buildSwapPreview({
    action: { type: "swap_dish", args: { fromDish: "Biryani", toDish: "Egg Curry", day: "tomorrow", mealType: "dinner" } },
    plansByDate,
    menu,
    todayKey,
    tomorrowKey,
    diet: "nonveg"
  });
  assert.equal(missFrom.status, "missing_from");
  assert.equal(missFrom.canConfirm, false);
  assert.equal(missFrom.options.some((o) => o.label === "Paneer butter masala"), true);

  // Missing toDish (not on Tuesday menu) -> offers menu dishes, cannot confirm
  const missTo = buildSwapPreview({
    action: { type: "swap_dish", args: { fromDish: "Paneer Butter Masala", toDish: "Chole", day: "tomorrow", mealType: "dinner" } },
    plansByDate,
    menu,
    todayKey,
    tomorrowKey,
    diet: "nonveg"
  });
  assert.equal(missTo.status, "missing_to");
  assert.equal(missTo.canConfirm, false);
  assert.equal(missTo.options.some((o) => o.label === "Yellow dal"), true);
});

test("Round 2 (0.9): buildProfileChangePreview shows old -> new labels, computeTargets diff, and enforces BMI < 18.5 no-lose", () => {
  const profile = {
    weightKg: 70,
    heightCm: 175,
    age: 21,
    sex: "male",
    activity: "walking",
    goal: "maintain",
    diet: "veg"
  };

  const goalUp = buildProfileChangePreview({
    action: { type: "set_goal", args: { goal: "gain" } },
    profile
  });
  assert.equal(goalUp.canConfirm, true);
  assert.equal(goalUp.transitionLabel, "Maintain \u2192 Gain");
  assert.match(goalUp.targetsText, /\u2192.*\u00A0kcal/);
  assert.match(goalUp.targetsText, /\u2192.*\u00A0g protein/);

  const dietChange = buildProfileChangePreview({
    action: { type: "set_diet", args: { diet: "egg" } },
    profile
  });
  assert.equal(dietChange.transitionLabel, "Vegetarian \u2192 Eggetarian");

  const actChange = buildProfileChangePreview({
    action: { type: "set_activity", args: { activity: "sport" } },
    profile
  });
  assert.equal(actChange.transitionLabel, "Walk a lot \u2192 Regular sport");
  assert.match(actChange.targetsText, /\u00A0kcal/);

  // Underweight BMI < 18.5 cannot switch to Lose
  const underweightProfile = { ...profile, weightKg: 48, heightCm: 175 };
  const blocked = buildProfileChangePreview({
    action: { type: "set_goal", args: { goal: "lose" } },
    profile: underweightProfile
  });
  assert.equal(blocked.canConfirm, false);
  assert.equal(blocked.status, "blocked");
  assert.match(blocked.copy, /18\.5/);
});

test("Round 2 (0.10 & 0.11): CantDo uses hardcoded templates with no 'sorry', formatting helpers preserve Hindi and grammar", () => {
  const tpl = resolveCantDoTemplate(
    { category: "order_food", message: "Sorry I cannot order food!" },
    "order me a pizza",
    { canteenItems: [{ name: "Boiled eggs, 2", priceRupees: 20 }, { name: "Banana", priceRupees: 8 }] }
  );
  assert.equal(tpl.heading, "I can\u2019t order food.");
  assert.equal(tpl.message.toLowerCase().includes("sorry"), false);
  assert.equal(tpl.items.length, 2);
  assert.equal(tpl.nearest.page, "canteen");

  for (const key of Object.keys(CANT_DO_TEMPLATES)) {
    assert.equal(CANT_DO_TEMPLATES[key].heading.toLowerCase().includes("sorry"), false);
    assert.equal(CANT_DO_TEMPLATES[key].message.toLowerCase().includes("sorry"), false);
  }

  assert.equal(formatAllergenDishesLabel("peanuts"), "Peanut dishes");
  assert.equal(formatAllergenDishesLabel("tree_nuts"), "Tree nut dishes");
  assert.equal(formatDishName("पनीर टिक्का"), "पनीर टिक्का");
  assert.equal(formatDishName("Paneer Curry"), "Paneer curry");
});

test("client validateProposedAction accepts all 17 canonical page IDs and rejects removed ones", () => {
  const canonical = [
    "home", "tray", "week", "day", "report", "more",
    "menu", "menu-upload", "you", "allergies", "favourites", "canteen",
    "sources", "account", "wipe", "camera", "ask"
  ];
  for (const page of canonical) {
    const res = validateProposedAction({ type: "open_page", tier: "do", args: { page } });
    assert.equal(res.ok, true, `Must accept page "${page}"`);
    assert.equal(res.action.args.page, page);
  }
  assert.equal(
    validateProposedAction({ type: "open_page", tier: "do", args: { page: "report_card" } }).action.args.page,
    "report"
  );
  assert.equal(
    validateProposedAction({ type: "open_page", tier: "do", args: { page: "delete_all_data" } }).ok,
    false
  );
  for (const removed of ["gym", "machine", "hevy", "workouts", "numbers", "weight"]) {
    assert.equal(
      validateProposedAction({ type: "open_page", tier: "do", args: { page: removed } }).ok,
      false,
      `Must reject removed page "${removed}"`
    );
  }
});

function createHarness(initialState = {}) {
  const todayKey = "2026-12-28";
  const tomorrowKey = "2026-12-29";
  const state = {
    profile: { age: 21, sex: "male", weightKg: 70, heightCm: 175, activity: "walking", goal: "maintain", diet: "nonveg" },
    preferences: { allergies: [], dislikes: [] },
    meals: [],
    favourites: [],
    plansByDate: {},
    menu: null,
    canteen: { items: [] },
    waterByDate: {},
    ...initialState
  };
  const stateRef = { current: state };
  const lastActionUndoRef = { current: null };
  const navigated = [];
  const toasts = [];
  let activeMealType = "dinner";

  const persistState = (updater) => {
    stateRef.current = typeof updater === "function" ? updater(stateRef.current) : updater;
  };
  const appendMealWithNotice = (meal) => {
    persistState((prev) => ({ ...prev, meals: [meal, ...(prev.meals || [])] }));
  };
  const handleUpdateMeal = (meal) => {
    persistState((prev) => ({
      ...prev,
      meals: (prev.meals || []).map((m) => (m.id === meal.id ? meal : m))
    }));
  };
  const handleDeleteMeals = (ids) => {
    const set = new Set(ids);
    persistState((prev) => ({
      ...prev,
      meals: (prev.meals || []).filter((m) => !set.has(m.id))
    }));
  };

  const makeHandlers = () =>
    createAgentHandlers({
      stateRef,
      todayKey,
      tomorrowKey,
      activeMealType,
      lastActionUndoRef,
      appendMealWithNotice,
      persistState,
      setActiveMealType: (mt) => { activeMealType = mt; },
      setSelectedDayKey: () => {},
      setActiveAddBite: () => {},
      setWaterToast: (t) => toasts.push(t),
      handleAtePlannedHome: (mealType, planned) => {
        const exists = (stateRef.current.meals || []).some((m) => m.dayKey === todayKey && m.mealType === mealType);
        if (exists || !planned?.length) return;
        appendMealWithNotice({
          id: `planned-${Date.now()}`,
          dayKey: todayKey,
          mealType,
          timestamp: Date.now(),
          items: planned.map((it) => ({ ...it, item: it.dish || it.item }))
        });
      },
      handleLogFavourite: (fav, mt) => {
        if (!fav?.items?.length) return;
        appendMealWithNotice({
          id: `favlog-${Date.now()}`,
          dayKey: todayKey,
          mealType: mt || fav.mealType || activeMealType,
          timestamp: Date.now(),
          items: fav.items.map((it) => ({ ...it }))
        });
      },
      handleSameAsLastTime: (mt, src) => {
        if (!src?.items?.length) return;
        appendMealWithNotice({
          id: `rep-${Date.now()}`,
          dayKey: todayKey,
          mealType: mt || src.mealType,
          timestamp: Date.now(),
          items: src.items.map((it) => ({ ...it }))
        });
      },
      handleUpdateMeal,
      handleAddWater: (dk, ml) => {
        persistState((prev) => ({
          ...prev,
          waterByDate: { ...(prev.waterByDate || {}), [dk]: { ml: (prev.waterByDate?.[dk]?.ml || 0) + ml } }
        }));
      },
      handleUndoWater: () => {},
      handleSaveFavourite: (fav) => {
        persistState((prev) => ({ ...prev, favourites: [fav, ...(prev.favourites || [])] }));
      },
      navigateAgentPage: (page) => navigated.push(page),
      handleSavePlanForDate: (dk, plan) => {
        persistState((prev) => ({ ...prev, plansByDate: { ...(prev.plansByDate || {}), [dk]: plan } }));
      },
      handleGenerateTomorrowPlan: async () => {},
      handleGenerateTodayPlan: async () => {},
      handleSaveProfileFromYou: (p) => persistState((prev) => ({ ...prev, profile: p })),
      handleUpdatePreferences: (prefs) => persistState((prev) => ({ ...prev, preferences: prefs })),
      handleRemoveFavourite: (id) => {
        persistState((prev) => ({ ...prev, favourites: (prev.favourites || []).filter((f) => f.id !== id) }));
      },
      handleUpdatePlanMealItems: (dk, mt, items) => {
        persistState((prev) => ({
          ...prev,
          plansByDate: {
            ...(prev.plansByDate || {}),
            [dk]: {
              dateKey: dk,
              meals: { ...(prev.plansByDate?.[dk]?.meals || {}), [mt]: items }
            }
          }
        }));
      },
      handleUpdateMenu: (menu) => persistState((prev) => ({ ...prev, menu })),
      handleDeleteMeals,
      resolveProductFn: async ({ query, unit }) => ({
        product: {
          id: `fake:${query}`,
          name: query,
          displayName: query,
          unit: unit || "katori",
          gramsPerUnit: 150,
          per100g: { kcal: 140, protein: 5, carbs: 18, fat: 5 },
          allergens: [],
          allergensKnown: false,
          nutritionSource: "gemini-estimate"
        },
        nutritionSource: "gemini-estimate"
      })
    });

  return { stateRef, navigated, toasts, lastActionUndoRef, makeHandlers, todayKey, tomorrowKey };
}

test("Round 3 (A1): table-driven truthfulness audit of EVERY agent action (with data, no data, unknown dish)", async () => {
  const populatedState = {
    meals: [
      {
        id: "m-dinner",
        dayKey: "2026-12-28",
        mealType: "dinner",
        timestamp: new Date(2026, 11, 28, 20, 0).getTime(),
        items: [
          { item: "Chapati", count: 2, quantity: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8, per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 } },
          { item: "Yellow Dal", quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9, per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 } }
        ]
      },
      {
        id: "m-prev-dinner",
        dayKey: "2026-12-27",
        mealType: "dinner",
        timestamp: new Date(2026, 11, 27, 20, 0).getTime(),
        items: [{ item: "Rajma", quantity: 1, unit: "katori", grams: 150, kcal: 203, protein: 9.8 }]
      }
    ],
    favourites: [
      { id: "fav-1", name: "Hostel Dinner", mealType: "dinner", items: [{ item: "Chapati", quantity: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8 }] }
    ],
    plansByDate: {
      "2026-12-28": {
        dateKey: "2026-12-28",
        meals: {
          breakfast: [{ dish: "Poha", quantity: 1, unit: "katori", grams: 150, kcal: 210, protein: 4.5 }],
          lunch: [],
          snacks: [],
          dinner: [{ dish: "Paneer Curry", quantity: 1, unit: "katori", grams: 150, kcal: 323, protein: 11.3 }]
        }
      }
    },
    menu: {
      days: [
        { day: "monday", meals: { dinner: [{ dish: "Paneer Curry" }, { dish: "Egg Curry" }] } }
      ]
    },
    preferences: { allergies: ["milk"], dislikes: ["karela"] }
  };

  // [type, withDataArgs, expectWithDataOk, expectWithDataLogged, noDataArgs, unknownDishArgs]
  const cases = [
    ["log_meal", { day: "today", mealType: "lunch", items: [{ item: "Chapati", quantity: 2, unit: "pieces", grams: 80 }] }, true, true, { items: [] }, { day: "today", mealType: "lunch", items: [{ item: "Mystery Hostel Dish", quantity: 1, unit: "katori", grams: 150 }] }],
    ["log_planned_meal", { day: "today", mealType: "breakfast" }, true, true, { day: "today", mealType: "lunch" }, null],
    ["log_favourite", { name: "Hostel Dinner", mealType: "dinner" }, true, true, { name: "usual", mealType: "dinner" }, { name: "Unicorn Pizza", mealType: "dinner" }],
    ["repeat_meal", { mealType: "dinner" }, true, true, { mealType: "snacks" }, null],
    ["edit_logged_item", { item: "roti", quantity: 3 }, true, true, { item: "roti", quantity: 3 }, { item: "Biryani", quantity: 2 }],
    ["move_meal", { fromMealType: "dinner", toMealType: "lunch" }, true, false, { fromMealType: "snacks", toMealType: "lunch" }, null],
    ["add_water", { amountMl: 500 }, true, false, { amountMl: 0 }, null],
    ["save_favourite", { name: "My Fav", mealType: "dinner" }, true, false, { name: "My Fav" }, null],
    ["open_page", { page: "week" }, true, false, { page: "nonexistent_page" }, null],
    ["open_sensitive_page", { page: "account" }, true, false, { page: "" }, null],
    ["swap_dish", { fromDish: "Paneer Curry", toDish: "Egg Curry", day: "today", mealType: "dinner" }, true, false, { fromDish: "Paneer Curry", toDish: "Egg Curry", day: "tomorrow" }, { fromDish: "Paneer Curry", toDish: "Dragonfruit Curry", day: "today", mealType: "dinner" }],
    ["add_dish_to_plan", { dish: "Curd", day: "today", mealType: "dinner", quantity: 1 }, true, false, { dish: "" }, null],
    ["remove_dish_from_plan", { dish: "Paneer Curry", day: "today", mealType: "dinner" }, true, false, { dish: "Paneer Curry", day: "today", mealType: "lunch" }, { dish: "Nonexistent Dish", day: "today", mealType: "dinner" }],
    ["edit_menu_dish", { oldDish: "Paneer Curry", newDish: "Kadai Paneer" }, true, false, { oldDish: "Paneer Curry", newDish: "Kadai Paneer" }, { oldDish: "Ghost Dish", newDish: "Dal" }],
    ["rename_favourite", { oldName: "Hostel Dinner", newName: "Night Plate" }, true, false, { oldName: "Hostel Dinner", newName: "Night Plate" }, { oldName: "Ghost Fav", newName: "X" }],
    ["plan_day", { day: "today" }, true, false, { day: "tomorrow" }, null],
    ["set_goal", { goal: "gain" }, true, false, { goal: "gain" }, null],
    ["set_diet", { diet: "veg" }, true, false, { diet: "veg" }, null],
    ["set_activity", { activity: "sport" }, true, false, { activity: "sport" }, null],
    ["add_dislike", { dish: "bhindi" }, true, false, { dish: "" }, null],
    ["remove_dislike", { dish: "karela" }, true, false, { dish: "karela" }, { dish: "unicorn" }],
    ["add_allergy", { value: "peanut" }, true, false, { value: "" }, null],
    ["remove_allergy", { value: "milk" }, true, false, { value: "milk" }, { value: "sesame" }],
    ["set_weight", { value: 72 }, true, false, { value: 5 }, null],
    ["set_height", { value: 178 }, true, false, { value: 50 }, null],
    ["set_age", { value: 22 }, true, false, { value: 12 }, null],
    ["delete_meal", { day: "today", mealType: "dinner" }, true, false, { day: "today", mealType: "breakfast" }, null],
    ["clear_day", { day: "today" }, true, false, { day: "yesterday" }, null],
    ["delete_favourite", { name: "Hostel Dinner" }, true, false, { name: "Hostel Dinner" }, { name: "Ghost Fav" }]
  ];

  for (const [type, withDataArgs, expectOk, expectLogged, noDataArgs, unknownDishArgs] of cases) {
    // 1) WITH DATA
    const hData = createHarness(structuredClone(populatedState));
    const resData = await hData.makeHandlers()[type]({ id: `d-${type}`, type, args: withDataArgs });
    assert.equal(resData.ok, expectOk, `${type} (with data) ok should be ${expectOk}, got ${JSON.stringify(resData)}`);
    assert.equal(Boolean(resData.showLogged), expectLogged, `${type} (with data) showLogged should be ${expectLogged}`);
    if (expectLogged) {
      assert.ok(Array.isArray(resData.meal?.items) && resData.meal.items.length > 0, `${type} must include non-empty meal.items`);
    }

    // 2) WITH NO DATA (empty state; profile=null, menu=null)
    const emptyState = { profile: null, preferences: { allergies: [], dislikes: [] }, meals: [], favourites: [], plansByDate: {}, menu: null };
    const hEmpty = createHarness(emptyState);
    const resEmpty = await hEmpty.makeHandlers()[type]({ id: `e-${type}`, type, args: noDataArgs });
    assert.equal(resEmpty.ok, false, `${type} (no data) MUST return ok: false, got ${JSON.stringify(resEmpty)}`);
    assert.equal(Boolean(resEmpty.showLogged), false, `${type} (no data) MUST NEVER show Logged`);

    // 3) WITH UNKNOWN DISH (when applicable)
    if (unknownDishArgs) {
      const hUnknown = createHarness(structuredClone(populatedState));
      const resUnknown = await hUnknown.makeHandlers()[type]({ id: `u-${type}`, type, args: unknownDishArgs });
      if (type === "log_meal") {
        // Unknown dish in log_meal is a real user-described food item, so saving it is truthful.
        assert.equal(resUnknown.ok, true);
        assert.equal(resUnknown.meal.items[0].item, "Mystery Hostel Dish");
      } else {
        assert.equal(resUnknown.ok, false, `${type} (unknown dish) MUST return ok: false`);
        assert.equal(Boolean(resUnknown.showLogged), false, `${type} (unknown dish) MUST NEVER show Logged`);
      }
    }
  }
});

test("Round 3 (A1): log_favourite 0/2+ cases, open_page dismisses bar, edit_logged_item names '<Meal> changed' with old->new", async () => {
  // 1) "log my usual" with NO favourites and a previous dinner offers last dinner, NEVER Logged
  const hNoFav = createHarness({
    meals: [{ id: "old-d", dayKey: "2026-12-27", mealType: "dinner", timestamp: 100, items: [{ item: "Rajma", quantity: 1, unit: "katori", grams: 150 }] }],
    favourites: []
  });
  const noFavOutcome = await executeAgentActions(
    [{ id: "a1", type: "log_favourite", tier: "do", args: { name: "usual", mealType: "dinner" } }],
    hNoFav.makeHandlers(),
    { lock: createActionLock(), batchKey: "nf-1", stateContext: { todayKey: "2026-12-28", activeMealType: "dinner" } }
  );
  const noFavScreen = resolveAgentOutcomeScreen(noFavOutcome);
  assert.equal(noFavScreen.mode, "which");
  assert.equal(noFavScreen.clarify.question, "You have no favourites yet.");
  assert.equal(noFavScreen.clarify.options.length, 1);
  assert.equal(noFavScreen.clarify.options[0].action.type, "repeat_meal");

  // 2) "log my usual" with NO favourites and NO past meals -> truthful message, NO Logged
  const hEmptyFav = createHarness({ meals: [], favourites: [] });
  const emptyFavOutcome = await executeAgentActions(
    [{ id: "a2", type: "log_favourite", tier: "do", args: { name: "usual", mealType: "breakfast" } }],
    hEmptyFav.makeHandlers(),
    { lock: createActionLock(), batchKey: "nf-2", stateContext: { todayKey: "2026-12-28", activeMealType: "breakfast" } }
  );
  const emptyFavScreen = resolveAgentOutcomeScreen(emptyFavOutcome);
  assert.equal(emptyFavScreen.mode, "advice");
  assert.equal(emptyFavScreen.answerData.heading, "You have no favourites yet.");

  // 3) "log my usual" with 2 saved breakfasts -> Which screen
  const hTwoFav = createHarness({
    favourites: [
      { id: "f1", name: "Poha set", mealType: "breakfast", items: [{ item: "Poha" }, { item: "Tea" }] },
      { id: "f2", name: "Idli set", mealType: "breakfast", items: [{ item: "Idli" }, { item: "Sambar" }] }
    ]
  });
  const twoFavOutcome = await executeAgentActions(
    [{ id: "a3", type: "log_favourite", tier: "do", args: { name: "usual", mealType: "breakfast" } }],
    hTwoFav.makeHandlers(),
    { lock: createActionLock(), batchKey: "nf-3", stateContext: { todayKey: "2026-12-28", activeMealType: "breakfast" } }
  );
  const twoFavScreen = resolveAgentOutcomeScreen(twoFavOutcome);
  assert.equal(twoFavScreen.mode, "which");
  assert.equal(twoFavScreen.clarify.question, "Which one?");
  assert.equal(twoFavScreen.clarify.options.length, 2);

  // 4) "show my week", "show the menu" -> dismiss bar with NO result screen
  for (const page of ["week", "menu"]) {
    const hNav = createHarness();
    const navOutcome = await executeAgentActions(
      [{ id: `nav-${page}`, type: "open_page", tier: "do", args: { page } }],
      hNav.makeHandlers(),
      { lock: createActionLock(), batchKey: `nav-${page}`, stateContext: { todayKey: "2026-12-28" } }
    );
    assert.deepEqual(hNav.navigated, [page]);
    assert.deepEqual(resolveAgentOutcomeScreen(navOutcome), { action: "dismiss" });
    assert.equal(isRealLoggedMealOutcome(navOutcome.doneActions[0]), false);
  }

  // 5) "make that 3 roti" edits last logged meal (Dinner), names it "Dinner changed", shows old -> new
  const hEdit = createHarness({
    meals: [
      {
        id: "d1",
        dayKey: "2026-12-28",
        mealType: "dinner",
        timestamp: new Date(2026, 11, 28, 20, 0).getTime(),
        items: [{ item: "Chapati", count: 2, quantity: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8 }]
      }
    ]
  });
  const editOutcome = await executeAgentActions(
    [{ id: "e1", type: "edit_logged_item", tier: "do", args: { item: "roti", count: 3 } }],
    hEdit.makeHandlers(),
    { lock: createActionLock(), batchKey: "edit-1", stateContext: { todayKey: "2026-12-28", activeMealType: "lunch" } }
  );
  const editScreen = resolveAgentOutcomeScreen(editOutcome);
  assert.equal(editScreen.mode, "logged");
  assert.equal(editOutcome.doneActions[0].result.title, "Dinner changed");
  assert.equal(editOutcome.doneActions[0].result.changes[0].oldAmount, "2");
  assert.equal(editOutcome.doneActions[0].result.changes[0].newAmount, "3");
  assert.equal(hEdit.stateRef.current.meals[0].items[0].quantity, 3);
  assert.equal(hEdit.stateRef.current.meals[0].items[0].grams, 120);
  // Undo restores 2 chapati
  hEdit.lastActionUndoRef.current();
  assert.equal(hEdit.stateRef.current.meals[0].items[0].quantity, 2);

  // 6) Non-meal doneAction (save_favourite) -> advice confirmation, NEVER "Logged"
  const hFavSave = createHarness({
    meals: [
      {
        id: "d-fav",
        dayKey: "2026-12-28",
        mealType: "dinner",
        timestamp: new Date(2026, 11, 28, 20, 0).getTime(),
        items: [{ item: "Chapati", count: 2, quantity: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8 }]
      }
    ]
  });
  const favSaveOutcome = await executeAgentActions(
    [{ id: "sf1", type: "save_favourite", tier: "do", args: { name: "Hostel Dinner", mealType: "dinner" } }],
    hFavSave.makeHandlers(),
    { lock: createActionLock(), batchKey: "sf-1", stateContext: { todayKey: "2026-12-28" } }
  );
  const favSaveScreen = resolveAgentOutcomeScreen(favSaveOutcome);
  assert.equal(favSaveScreen.mode, "advice");
  assert.equal(favSaveScreen.answerData.heading, "Saved to favourites");
});

test("Round 3 (A2): needsPlanBeforeSwap detects missing tomorrow plan and buildSwapPreview reports missing_plan", () => {
  const pending = { type: "swap_dish", tier: "confirm", args: { day: "tomorrow", fromDish: "paneer", toDish: "egg curry" } };
  assert.deepEqual(
    needsPlanBeforeSwap(pending, {}, { todayKey: "2026-12-28", tomorrowKey: "2026-12-29" }),
    { needed: true, day: "tomorrow", dayKey: "2026-12-29" }
  );
  assert.equal(
    needsPlanBeforeSwap(
      pending,
      { "2026-12-29": { meals: { dinner: [{ dish: "Paneer Curry" }] } } },
      { todayKey: "2026-12-28", tomorrowKey: "2026-12-29" }
    ),
    null
  );

  const preview = buildSwapPreview({
    action: pending,
    plansByDate: {},
    menu: { days: [{ day: "Tuesday", meals: { dinner: [{ dish: "Egg Curry" }] } }] },
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29"
  });
  assert.equal(preview.status, "missing_plan");
  assert.equal(preview.canConfirm, false);
  assert.equal(preview.title, "No plan for tomorrow yet.");
});

test("Round 3 (A4): gym advice uses current time (no past 'Before') and excludes fried snacks before exercise", () => {
  assert.equal(isFriedSnack("Samosa"), true);
  assert.equal(isFriedSnack("Onion Pakora"), true);
  assert.equal(isFriedSnack("Dal Kachori"), true);
  assert.equal(isFriedSnack("Puri"), true);
  assert.equal(isFriedSnack("Bhatura"), true);
  assert.equal(isFriedSnack("Medu Vada"), true);
  assert.equal(isFriedSnack("Banana"), false);
  assert.equal(isFriedSnack("Milk"), false);

  const at608pm = new Date(2026, 11, 28, 18, 8);
  assert.equal(parseWorkoutTimeMinutes({}, "gym at 6, what should I eat?", at608pm), 18 * 60);

  const baseCtx = {
    todayKey: "2026-12-28",
    activePlan: {
      meals: {
        snacks: [
          { dish: "Samosa", quantity: 1, unit: "pieces", grams: 65, kcal: 179, protein: 2.9 },
          { dish: "Banana", quantity: 1, unit: "pieces", grams: 110, kcal: 99, protein: 1.2 },
          { dish: "Milk", quantity: 1, unit: "cup", grams: 150, kcal: 93, protein: 4.8 }
        ],
        dinner: [
          { dish: "Chapati", quantity: 3, unit: "pieces", grams: 120, kcal: 360, protein: 12 },
          { dish: "Paneer Curry", quantity: 1, unit: "katori", grams: 150, kcal: 323, protein: 11.3 }
        ]
      }
    },
    diet: "nonveg",
    allergies: [],
    dislikes: []
  };

  // 1) Asked at 6:08 PM for gym at 6 -> time PASSED -> NO "Before" section!
  const afterSix = buildCodeAnswer(
    { type: "suggest_meal", args: { contextHint: "before gym" } },
    { ...baseCtx, now: at608pm, transcript: "gym at 6, what should I eat?" }
  );
  assert.equal(afterSix.sections.some((s) => /Before/i.test(s.title)), false, "Must NOT suggest eating 'Before' after gym time passed");
  assert.equal(afterSix.sections[0].title, "After, at dinner");

  // 2) Asked at 4:30 PM for gym at 6 -> "Before, around 5", excludes Samosa, keeps Banana & Milk!
  const at430pm = new Date(2026, 11, 28, 16, 30);
  const beforeSix = buildCodeAnswer(
    { type: "suggest_meal", args: { contextHint: "before gym" } },
    { ...baseCtx, now: at430pm, transcript: "gym at 6, what should I eat?" }
  );
  assert.equal(beforeSix.sections[0].title, "Before, around 5");
  const preNames = beforeSix.sections[0].items.map((i) => i.name.toLowerCase());
  assert.equal(preNames.includes("samosa"), false, "Must exclude fried samosa before exercise");
  assert.equal(preNames.includes("banana"), true);
  assert.equal(preNames.includes("milk"), true);

  // 3) ONLY fried snacks on plan & menu before exercise -> no Before section, tells user to eat after!
  const friedOnly = buildCodeAnswer(
    { type: "suggest_meal", args: { contextHint: "before gym" } },
    {
      ...baseCtx,
      now: at430pm,
      transcript: "gym at 6, what should I eat?",
      activePlan: {
        meals: {
          snacks: [
            { dish: "Samosa", quantity: 1, unit: "pieces", grams: 65, kcal: 179, protein: 2.9 },
            { dish: "Onion Pakora", quantity: 2, unit: "pieces", grams: 130, kcal: 371, protein: 7.2 }
          ],
          dinner: baseCtx.activePlan.meals.dinner
        }
      },
      menuDay: { meals: { snacks: [{ dish: "Kachori" }, { dish: "Medu Vada" }] } }
    }
  );
  assert.equal(friedOnly.sections.some((s) => /Before/i.test(s.title)), false, "Must NOT suggest only fried snacks before exercise");
  assert.equal(friedOnly.sections[0].title, "After, at dinner");
  assert.match(friedOnly.heading, /after/i);
});

test("Fault 1: validateProposedAction, buildSwapPreview, and swap_dish search all meals when no meal is named", async () => {
  const todayKey = "2026-12-28"; // Monday
  const tomorrowKey = "2026-12-29"; // Tuesday

  // validateProposedAction strips guessed mealType when transcript names no meal
  const validated = validateProposedAction(
    {
      id: "sw-1",
      type: "swap_dish",
      tier: "confirm",
      args: { fromDish: "paneer", toDish: "egg curry", day: "tomorrow", mealType: "lunch" }
    },
    { todayKey, activeMealType: "lunch", transcript: "swap paneer for egg curry tomorrow" }
  );
  assert.equal(validated.ok, true);
  assert.equal(validated.action.args.mealType, null);

  const menu = {
    days: [
      {
        day: "Tuesday",
        meals: {
          breakfast: [{ dish: "Poha" }],
          lunch: [{ dish: "Yellow Dal" }],
          snacks: [{ dish: "Banana" }],
          dinner: [{ dish: "Paneer curry" }, { dish: "Egg Curry" }]
        }
      },
      {
        day: "Monday",
        meals: {
          breakfast: [{ dish: "Poha" }],
          lunch: [{ dish: "Yellow Dal" }],
          snacks: [{ dish: "Banana" }],
          dinner: [{ dish: "Paneer curry" }, { dish: "Egg Curry" }]
        }
      }
    ]
  };

  // Single match in dinner when lunch has no paneer
  const singlePlan = {
    [tomorrowKey]: {
      dateKey: tomorrowKey,
      meals: {
        breakfast: [{ dish: "Poha", quantity: 1, unit: "katori", grams: 150, kcal: 210, protein: 4.5 }],
        lunch: [{ dish: "Yellow Dal", quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9 }],
        snacks: [{ dish: "Banana", quantity: 1, unit: "pieces", grams: 110, kcal: 99, protein: 1.2 }],
        dinner: [{ dish: "Paneer curry", quantity: 1, unit: "katori", grams: 150, kcal: 323, protein: 11.3, carbs: 12.3, fat: 25.5 }]
      }
    }
  };
  const okPreview = buildSwapPreview({
    action: { type: "swap_dish", args: { fromDish: "paneer", toDish: "egg curry", day: "tomorrow", mealType: null } },
    plansByDate: singlePlan,
    menu,
    todayKey,
    tomorrowKey,
    diet: "nonveg"
  });
  assert.equal(okPreview.status, "ok");
  assert.equal(okPreview.canConfirm, true);
  assert.equal(okPreview.mealType, "dinner");
  assert.equal(okPreview.title, "Change tomorrow\u2019s dinner?");

  // Ambiguous: paneer in both lunch and dinner -> asks which, overrideMealType resolves it
  const twoMealsPlan = {
    [tomorrowKey]: {
      dateKey: tomorrowKey,
      meals: {
        breakfast: [{ dish: "Poha", quantity: 1, unit: "katori", grams: 150 }],
        lunch: [{ dish: "Paneer tikka", quantity: 1, unit: "katori", grams: 150, kcal: 315, protein: 19.5 }],
        snacks: [],
        dinner: [{ dish: "Paneer curry", quantity: 1, unit: "katori", grams: 150, kcal: 323, protein: 11.3 }]
      }
    }
  };
  const ambigPreview = buildSwapPreview({
    action: { type: "swap_dish", args: { fromDish: "paneer", toDish: "egg curry", day: "tomorrow", mealType: null } },
    plansByDate: twoMealsPlan,
    menu,
    todayKey,
    tomorrowKey,
    diet: "nonveg"
  });
  assert.equal(ambigPreview.status, "ambiguous_meal");
  assert.equal(ambigPreview.canConfirm, false);
  assert.equal(ambigPreview.options.length, 2);
  assert.deepEqual(
    ambigPreview.options.map((o) => o.mealType),
    ["lunch", "dinner"]
  );

  const resolvedPreview = buildSwapPreview({
    action: { type: "swap_dish", args: { fromDish: "paneer", toDish: "egg curry", day: "tomorrow", mealType: null } },
    plansByDate: twoMealsPlan,
    menu,
    todayKey,
    tomorrowKey,
    diet: "nonveg",
    overrideMealType: "dinner"
  });
  assert.equal(resolvedPreview.status, "ok");
  assert.equal(resolvedPreview.mealType, "dinner");

  // Missing across ALL meals of tomorrow (and today) -> lists dishes from all meals
  const noPaneerTomorrow = {
    [tomorrowKey]: {
      dateKey: tomorrowKey,
      meals: {
        breakfast: [{ dish: "Poha", quantity: 1, unit: "katori", grams: 150 }],
        lunch: [{ dish: "Yellow Dal", quantity: 1, unit: "katori", grams: 150 }],
        snacks: [{ dish: "Banana", quantity: 1, unit: "pieces", grams: 110 }],
        dinner: [{ dish: "Rajma", quantity: 1, unit: "katori", grams: 150 }]
      }
    }
  };
  const missTomorrow = buildSwapPreview({
    action: { type: "swap_dish", args: { fromDish: "paneer", toDish: "egg curry", day: "tomorrow", mealType: null } },
    plansByDate: noPaneerTomorrow,
    menu,
    todayKey,
    tomorrowKey,
    diet: "nonveg"
  });
  assert.equal(missTomorrow.status, "missing_from");
  assert.equal(missTomorrow.canConfirm, false);
  assert.equal(missTomorrow.title, "Paneer isn\u2019t on tomorrow\u2019s plan.");
  assert.deepEqual(
    missTomorrow.options.map((o) => o.dish),
    ["Poha", "Yellow Dal", "Banana", "Rajma"]
  );

  const missToday = buildSwapPreview({
    action: { type: "swap_dish", args: { fromDish: "paneer", toDish: "egg curry", day: "today", mealType: null } },
    plansByDate: { [todayKey]: { ...noPaneerTomorrow[tomorrowKey], dateKey: todayKey } },
    menu,
    todayKey,
    tomorrowKey,
    diet: "nonveg"
  });
  assert.equal(missToday.status, "missing_from");
  assert.equal(missToday.canConfirm, false);
  assert.equal(missToday.title, "Paneer isn\u2019t on today\u2019s plan.");
  assert.deepEqual(
    missToday.options.map((o) => o.dish),
    ["Poha", "Yellow Dal", "Banana", "Rajma"]
  );

  // agentHandlers.swap_dish must NOT fall back to activeMealType ("lunch") when mealType is omitted
  const h = createHarness({
    plansByDate: structuredClone(singlePlan),
    menu
  });
  // Set activeMealType in harness to lunch via an empty swap? Create custom activeMealType by calling handler directly:
  const swapRes = await h.makeHandlers().swap_dish({
    id: "sw-h1",
    type: "swap_dish",
    transcript: "swap paneer for egg curry tomorrow",
    args: { fromDish: "paneer", toDish: "egg curry", day: "tomorrow", mealType: null }
  });
  assert.equal(swapRes.ok, true);
  assert.equal(swapRes.swap.mealType, "dinner");
  assert.equal(h.stateRef.current.plansByDate[tomorrowKey].meals.dinner[0].dish, "Egg curry");
  assert.equal(h.stateRef.current.plansByDate[tomorrowKey].meals.lunch[0].dish, "Yellow Dal");
});

test("Fault 2: 'make that 3 roti' uses most recent meal today (or latest with dish), matches chapati, and reports unchanged amount", async () => {
  // Scenario A (exact bug): activeMealType is snacks, no snacks logged, dinner with 3 chapati logged minutes earlier
  for (const chapatiGrams of [120, 105]) {
    const h = createHarness({
      meals: [
        {
          id: "d-3",
          dayKey: "2026-12-28",
          mealType: "dinner",
          timestamp: new Date(2026, 11, 28, 20, 5).getTime(),
          items: [
            {
              item: "Chapati",
              count: 3,
              quantity: 3,
              unit: "pieces",
              grams: chapatiGrams,
              kcal: Math.round((chapatiGrams * 300) / 100),
              protein: Math.round((chapatiGrams * 10) / 10) / 10,
              per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 }
            }
          ]
        }
      ]
    });
    const outcome = await executeAgentActions(
      [{ id: "ea-1", type: "edit_logged_item", tier: "do", args: { item: "roti", count: 3, mealType: "snacks" } }],
      h.makeHandlers(),
      { lock: createActionLock(), batchKey: `ea-${chapatiGrams}`, stateContext: { todayKey: "2026-12-28", activeMealType: "snacks", transcript: "make that 3 roti" } }
    );
    const screen = resolveAgentOutcomeScreen(outcome);
    assert.equal(outcome.doneActions.length, 0);
    assert.equal(outcome.rejectedActions[0].result.ok, false);
    assert.equal(outcome.rejectedActions[0].result.showLogged, false);
    assert.equal(screen.mode, "advice");
    assert.equal(screen.answerData.heading.includes("No snacks logged today"), false);
    assert.equal(screen.answerData.heading, "Chapati is already 3.");
    assert.equal(screen.answerData.copy, "Nothing changed.");
  }

  // Scenario B: lunch (13:00) has 2 chapati, snacks (17:30, most recent) has tea & banana -> edits lunch
  const hB = createHarness({
    meals: [
      {
        id: "l-2",
        dayKey: "2026-12-28",
        mealType: "lunch",
        timestamp: new Date(2026, 11, 28, 13, 0).getTime(),
        items: [{ item: "Chapati", count: 2, quantity: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8 }]
      },
      {
        id: "s-1",
        dayKey: "2026-12-28",
        mealType: "snacks",
        timestamp: new Date(2026, 11, 28, 17, 30).getTime(),
        items: [
          { item: "Tea", quantity: 1, unit: "cup", grams: 150, kcal: 83, protein: 2.7 },
          { item: "Banana", count: 1, quantity: 1, unit: "pieces", grams: 110, kcal: 99, protein: 1.2 }
        ]
      }
    ]
  });
  const outcomeB = await executeAgentActions(
    [{ id: "eb-1", type: "edit_logged_item", tier: "do", args: { item: "roti", count: 3, mealType: "snacks" } }],
    hB.makeHandlers(),
    { lock: createActionLock(), batchKey: "eb-1", stateContext: { todayKey: "2026-12-28", activeMealType: "snacks", transcript: "make that 3 roti" } }
  );
  const screenB = resolveAgentOutcomeScreen(outcomeB);
  assert.equal(screenB.mode, "logged");
  assert.equal(outcomeB.doneActions[0].result.title, "Lunch changed");
  const lunchAfter = hB.stateRef.current.meals.find((m) => m.id === "l-2");
  assert.equal(lunchAfter.items[0].quantity, 3);
  assert.equal(lunchAfter.items[0].grams, 120);

  // Scenario C: lunch (13:00, 2 chapati) and dinner (20:00, 2 chapati) -> edits dinner, leaves lunch untouched
  const hC = createHarness({
    meals: [
      {
        id: "l-c",
        dayKey: "2026-12-28",
        mealType: "lunch",
        timestamp: new Date(2026, 11, 28, 13, 0).getTime(),
        items: [{ item: "Chapati", count: 2, quantity: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8 }]
      },
      {
        id: "d-c",
        dayKey: "2026-12-28",
        mealType: "dinner",
        timestamp: new Date(2026, 11, 28, 20, 0).getTime(),
        items: [{ item: "Chapati", count: 2, quantity: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8 }]
      }
    ]
  });
  const outcomeC = await executeAgentActions(
    [{ id: "ec-1", type: "edit_logged_item", tier: "do", args: { item: "roti", count: 3 } }],
    hC.makeHandlers(),
    { lock: createActionLock(), batchKey: "ec-1", stateContext: { todayKey: "2026-12-28", activeMealType: "snacks", transcript: "make that 3 roti" } }
  );
  const screenC = resolveAgentOutcomeScreen(outcomeC);
  assert.equal(screenC.mode, "logged");
  assert.equal(outcomeC.doneActions[0].result.title, "Dinner changed");
  assert.equal(hC.stateRef.current.meals.find((m) => m.id === "d-c").items[0].quantity, 3);
  assert.equal(hC.stateRef.current.meals.find((m) => m.id === "l-c").items[0].quantity, 2);
});

test("Fault 3: no-favourites copy reads grammatically for all four meal types", async () => {
  for (const mealType of ["breakfast", "lunch", "snacks", "dinner"]) {
    const h = createHarness({ meals: [], favourites: [] });
    const outcome = await executeAgentActions(
      [{ id: `nf-${mealType}`, type: "log_favourite", tier: "do", args: { name: "usual", mealType } }],
      h.makeHandlers(),
      { lock: createActionLock(), batchKey: `nf-${mealType}`, stateContext: { todayKey: "2026-12-28", activeMealType: mealType } }
    );
    const screen = resolveAgentOutcomeScreen(outcome);
    assert.equal(screen.mode, "advice");
    assert.equal(screen.answerData.heading, "You have no favourites yet.");
    assert.equal(
      screen.answerData.copy,
      "Save a meal as a favourite after logging it, and this logs it in one tap."
    );
    assert.equal(screen.answerData.copy.includes("Save a snacks"), false);
    assert.equal(screen.answerData.copy.includes("Save a breakfast"), false);
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// Round 5: Privacy compound requests, multi-step loop, 4-turn memory, batch
// confirmation, partial failure, whole-request Undo, and 88 table tests
// ═══════════════════════════════════════════════════════════════════════════

test("Round 5 privacy: compound requests strip private parts and NEVER send PII to server", async () => {
  const sentBodies = [];
  const fakeSend = async (params) => {
    sentBodies.push(params);
    return {
      status: "done",
      transcript: params.text,
      actions: [
        {
          id: "c-ban",
          type: "log_meal",
          tier: "do",
          args: { mealType: "snacks", day: "today", items: [{ item: "Banana", quantity: 2, unit: "pieces" }] }
        }
      ]
    };
  };

  const r1 = await runAgentLoop({
    text: "allergic to peanuts, also had 2 bananas",
    appState: {
      todayKey: "2026-12-28",
      currentPage: "home",
      selectedDayKey: "2026-12-28",
      hasDraft: true,
      draftMealType: "snacks",
      weightKg: 74,
      email: "hidden@example.com",
      allergies: ["milk"]
    },
    sendCommand: fakeSend
  });

  assert.equal(r1.privateChange.matched, true);
  assert.equal(r1.privateChange.isCompound, true);
  assert.equal(r1.privateChange.actions[0].type, "add_allergy");
  assert.equal(r1.privateChange.actions[0].value, "peanut");
  assert.equal(sentBodies.length, 1);
  assert.equal(sentBodies[0].text.toLowerCase().includes("peanut"), false);
  assert.equal(sentBodies[0].text.toLowerCase().includes("allergic"), false);
  assert.equal(sentBodies[0].text.toLowerCase().includes("banana"), true);
  assert.equal(sentBodies[0].context.currentPage, "home");
  assert.equal(sentBodies[0].context.selectedDayKey, undefined);
  assert.equal(/\d{4}-\d{2}-\d{2}/.test(JSON.stringify(sentBodies[0].context)), false);
  assert.equal(sentBodies[0].context.hasDraft, true);
  assert.equal(sentBodies[0].context.draftMealType, "snacks");
  const serializedCtx = JSON.stringify(sentBodies[0].context);
  assert.equal(serializedCtx.includes("74"), false);
  assert.equal(serializedCtx.includes("hidden@example.com"), false);
  assert.equal(serializedCtx.includes("milk"), false);

  const sentBodies2 = [];
  const r2 = await runAgentLoop({
    text: "weight is 70 and set goal to gain",
    appState: { todayKey: "2026-12-28" },
    sendCommand: async (params) => {
      sentBodies2.push(params);
      return {
        status: "done",
        transcript: params.text,
        actions: [{ id: "g-1", type: "set_goal", tier: "confirm", args: { goal: "gain" } }]
      };
    }
  });
  assert.equal(r2.privateChange.matched, true);
  assert.equal(r2.privateChange.actions[0].type, "set_weight");
  assert.equal(r2.privateChange.actions[0].value, 70);
  assert.equal(sentBodies2.length, 1);
  assert.equal(sentBodies2[0].text.includes("70"), false);
  assert.equal(sentBodies2[0].text.toLowerCase().includes("weight"), false);
  assert.equal(sentBodies2[0].text.toLowerCase().includes("gain"), true);

  // Truthful privacy copy signed out vs signed in (item 10)
  assert.match(formatPrivateBackupNote(false), /stay on this phone and never go to Gemini/i);
  assert.match(formatPrivateBackupNote(true), /never go to Gemini\. A copy is in your private backup\./i);
  assert.match(formatPrivateInterceptNote(false, false), /stay on this phone and never go to Gemini/i);
  assert.match(formatPrivateInterceptNote(true, true), /never goes to Gemini\. A copy is in your private backup\./i);
});

test("Round 5 multi-step loop: executes need_data rounds locally, emits live steps, respects maxRounds and AbortSignal", async () => {
  const appState = {
    todayKey: "2026-12-28",
    meals: [
      {
        id: "y-1",
        dayKey: "2026-12-27",
        mealType: "lunch",
        timestamp: Date.parse("2026-12-27T13:00:00Z"),
        items: [{ dish: "Rajma", quantity: 1, unit: "katori", grams: 150, kcal: 203, protein: 9.8 }]
      }
    ],
    waterByDate: { "2026-12-28": { ml: 1500, goalMl: 2500 } },
    targets: { kcal: 2400, protein: 95 }
  };

  const steps = [];
  const calls = [];
  const res = await runAgentLoop({
    text: "how much protein yesterday and today's water",
    appState,
    onStep: (label) => steps.push(label),
    sendCommand: async (params) => {
      calls.push(params);
      if (params.round === 0) {
        return {
          status: "need_data",
          round: 0,
          readCalls: [
            { id: "r1", name: "get_day_meals", args: { day: "yesterday" } },
            { id: "r2", name: "get_water", args: { day: "today" } }
          ],
          conversationState: { turnToken: "abc" }
        };
      }
      assert.equal(params.round, 1);
      assert.deepEqual(params.conversationState, { turnToken: "abc" });
      assert.equal(params.toolResults.length, 2);
      assert.equal(params.toolResults[0].result.totals.protein, 9.8);
      assert.equal(params.toolResults[1].result.ml, 1500);
      return {
        status: "done",
        transcript: params.text,
        actions: [{ id: "ans-1", type: "week_summary", tier: "answer", args: { day: "yesterday", metric: "protein" } }]
      };
    }
  });

  assert.equal(res.status, "done");
  assert.equal(res.rounds, 2);
  assert.equal(calls.length, 2);
  assert.ok(steps.some((s) => s.includes("yesterday")));
  assert.ok(steps.some((s) => s.includes("water")));

  // Max rounds cap stops infinite need_data loops safely (never empty)
  let infiniteCalls = 0;
  const capped = await runAgentLoop({
    text: "loop forever",
    appState,
    maxRounds: MAX_LOOP_ROUNDS,
    sendCommand: async () => {
      infiniteCalls += 1;
      return { status: "need_data", readCalls: [{ id: "x", name: "get_water", args: { day: "today" } }] };
    }
  });
  assert.equal(infiniteCalls, MAX_LOOP_ROUNDS);
  assert.equal(capped.maxRoundsReached, true);
  assert.ok(capped.cantDo?.heading);

  // AbortSignal cancellation
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () =>
      runAgentLoop({
        text: "anything",
        appState,
        signal: controller.signal,
        sendCommand: async () => ({ status: "done", actions: [] })
      }),
    (err) => err?.name === "AbortError"
  );
  assert.match(describeReadStep("get_week_totals", { compareWithPrevious: true }), /Comparing with last week/i);
});

test("Round 5: 4-turn conversation memory supports all follow-ups", async () => {
  const memory = createConversationMemory({ maxTurns: 4 });

  // Turn 1: "had 2 samosa in the evening" -> snacks
  await runAgentLoop({
    text: "had 2 samosa in the evening",
    appState: { todayKey: "2026-12-28" },
    memory,
    sendCommand: async () => ({
      status: "done",
      transcript: "had 2 samosa in the evening",
      actions: [
        {
          id: "log-sam",
          type: "log_meal",
          tier: "do",
          args: { mealType: "snacks", day: "today", items: [{ item: "Samosa", quantity: 2, unit: "pieces" }] }
        }
      ]
    })
  });

  // Follow-up: "no, dinner" -> move_meal snacks -> dinner
  const moveRes = await runAgentLoop({
    text: "no, dinner",
    appState: { todayKey: "2026-12-28" },
    memory,
    sendCommand: async () => {
      throw new Error("should resolve locally");
    }
  });
  assert.equal(moveRes.fromFollowUp, "move_meal");
  assert.equal(moveRes.actions[0].type, "move_meal");
  assert.equal(moveRes.actions[0].args.fromMealType, "snacks");
  assert.equal(moveRes.actions[0].args.toMealType, "dinner");

  // Follow-up: "make it 3" -> edit_logged_item quantity 3
  const qtyRes = await runAgentLoop({
    text: "make it 3",
    appState: { todayKey: "2026-12-28" },
    memory,
    sendCommand: async () => {
      throw new Error("should resolve locally");
    }
  });
  assert.equal(qtyRes.fromFollowUp, "edit_logged_item");
  assert.equal(qtyRes.actions[0].args.dish, "Samosa");
  assert.equal(qtyRes.actions[0].args.quantity, 3);

  // Follow-up: "do the same tomorrow"
  const tomorrowRes = await runAgentLoop({
    text: "do the same tomorrow",
    appState: { todayKey: "2026-12-28" },
    memory,
    sendCommand: async () => {
      throw new Error("should resolve locally");
    }
  });
  assert.equal(tomorrowRes.fromFollowUp, "same_tomorrow");
  assert.equal(tomorrowRes.actions[0].args.day, "tomorrow");
  assert.equal(tomorrowRes.actions[0].args.resolvedDayKey, "2026-12-29");

  // Follow-up: "undo that"
  const undoRes = await runAgentLoop({
    text: "undo that",
    appState: { todayKey: "2026-12-28" },
    memory,
    sendCommand: async () => {
      throw new Error("should resolve locally");
    }
  });
  assert.equal(undoRes.fromFollowUp, "undo");
  assert.equal(undoRes.actions[0].type, "undo_last_action");

  // Memory keeps max 4 turns
  assert.equal(memory.getTurnCount(), 4);

  // Follow-up: "the other one" after clarify
  memory.recordTurn({
    userText: "log my usual",
    assistantSummary: "Which one?",
    candidates: [
      { id: "f1", label: "Poha, tea" },
      { id: "f2", label: "Idli, sambar" }
    ]
  });
  const pickRes = memory.resolveFollowUp("the other one", {});
  assert.equal(pickRes.fromFollowUp, "pick_candidate");
  assert.equal(pickRes.actions[0].args.favouriteId, "f2");
});

test("Round 5: 8 actions max, sequential state, partial failure, batch Change confirmation, and whole-request Undo", async () => {
  assert.equal(MAX_ACTIONS, 8);
  const log = [];
  const undone = [];
  const makeUndo = (label) => ({ label, undo: () => undone.push(label) });

  const handlers = {
    add_item_to_logged_meal: async (act, meta) => {
      log.push(`add:${act.args.dish}@${meta.stepIndex}`);
      return { ok: true, message: `Added ${act.args.dish}`, undoToken: makeUndo("add") };
    },
    remove_item_from_logged_meal: async (act) => {
      log.push(`remove:${act.args.dish}`);
      return { ok: false, reason: "Curd was not in lunch." };
    },
    add_water: async (act) => {
      log.push(`water:${act.args.amountMl}`);
      return { ok: true, message: `Added ${act.args.amountMl} ml water`, undoToken: makeUndo("water") };
    },
    add_canteen_item: async (act) => {
      log.push(`canteen:${act.args.name}`);
      return { ok: true, message: `Added ${act.args.name}`, undoToken: makeUndo("canteen") };
    },
    add_menu_dish: async (act) => {
      log.push(`menu:${act.args.dish}`);
      return { ok: true, message: `Added ${act.args.dish}`, undoToken: makeUndo("menu") };
    }
  };

  // Partial failure keeps earlier + later successful actions
  const outcome = await executeAgentActions(
    [
      { id: "p1", type: "add_item_to_logged_meal", tier: "do", args: { dish: "Chapati", mealType: "lunch", quantity: 2 } },
      { id: "p2", type: "remove_item_from_logged_meal", tier: "do", args: { dish: "Curd", mealType: "lunch" } },
      { id: "p3", type: "add_water", tier: "do", args: { amountMl: 500 } }
    ],
    handlers,
    { lock: createActionLock(), batchKey: "partial-1", stateContext: { todayKey: "2026-12-28" } }
  );
  assert.deepEqual(log, ["add:Chapati@0", "remove:Curd", "water:500"]);
  assert.equal(outcome.doneActions.length, 2);
  assert.equal(outcome.rejectedActions.length, 1);
  assert.equal(outcome.partialSummary.hasPartialFailure, true);
  assert.equal(outcome.batchUndoToken.kind, "batch");
  assert.equal(outcome.batchUndoToken.count, 2);
  // Reverse order
  assert.deepEqual(
    outcome.batchUndoToken.entries.map((e) => e.label),
    ["water", "add"]
  );
  const screen = resolveAgentOutcomeScreen(outcome);
  assert.equal(screen.mode, "advice");
  assert.equal(screen.answerData.heading, "Partly done.");
  assert.match(screen.answerData.copy, /Done:.*Added Chapati.*Not done:.*Curd was not in lunch/i);

  // Batch confirm groups 2+ confirm actions into ONE Change screen
  const confirmOutcome = await executeAgentActions(
    [
      { id: "bc1", type: "add_canteen_item", tier: "confirm", args: { name: "Boiled eggs", priceRupees: 12 } },
      { id: "bc2", type: "add_menu_dish", tier: "confirm", args: { dish: "Poha", mealType: "breakfast", day: "tomorrow" } }
    ],
    handlers,
    { lock: createActionLock(), batchKey: "batch-c1", stateContext: { todayKey: "2026-12-28" } }
  );
  const changeScreen = resolveAgentOutcomeScreen(confirmOutcome);
  assert.equal(changeScreen.mode, "change");
  assert.equal(changeScreen.batchActions.length, 2);
  const preview = buildBatchChangePreview(changeScreen.batchActions, {});
  assert.equal(preview.title, "Make 2 changes?");
  assert.equal(preview.cta, "Change all");
  assert.equal(preview.items.length, 2);

  // Confirm once runs both in order
  const batchRes = await confirmPendingBatch(changeScreen.batchActions, handlers, {
    lock: createActionLock(),
    batchKey: "confirm-both"
  });
  assert.equal(batchRes.ok, true);
  assert.equal(batchRes.done.length, 2);
  assert.equal(batchRes.undoToken.count, 2);
  assert.equal(createBatchUndoToken([]), null);
});

test("Round 5: medical refusal uses exact required wording and workout logging stays food-and-water-only", () => {
  assert.equal(EXACT_MEDICAL_REFUSAL, "I can't give medical advice. Please ask a doctor.");
  const medAns = buildCodeAnswer({ type: "medical_refusal", args: {} }, { todayKey: "2026-12-28" });
  assert.equal(medAns.copy, "I can't give medical advice. Please ask a doctor.");
  assert.equal(resolveCantDoTemplate("medical_advice").message, "I can't give medical advice. Please ask a doctor.");
  assert.match(resolveCantDoTemplate("workout_logging", "log my bench press workout").message, /food and water only/i);
});

test("Round 5: 88 table-driven requests covering EVERY bar tool, EN/Hinglish/Hindi/Devanagari, and ALL Section D requests", async () => {
  const todayKey = "2026-12-28"; // Monday
  const fakeAppState = {
    todayKey,
    targets: { kcal: 2400, protein: 95 },
    profile: { diet: "egg" },
    preferences: { allergies: ["peanut"], dislikes: [] },
    meals: [
      {
        id: "y-lunch",
        dayKey: "2026-12-27",
        mealType: "lunch",
        timestamp: Date.parse("2026-12-27T13:00:00Z"),
        items: [{ dish: "Rajma", quantity: 1, unit: "katori", grams: 150, kcal: 203, protein: 9.8 }]
      },
      {
        id: "t-lunch",
        dayKey: todayKey,
        mealType: "lunch",
        timestamp: Date.parse("2026-12-28T13:00:00Z"),
        items: [{ dish: "Curd", quantity: 1, unit: "katori", grams: 150, kcal: 90, protein: 4.5 }]
      }
    ],
    waterByDate: { [todayKey]: { ml: 1250, goalMl: 2500 } },
    canteen: [{ name: "Boiled eggs", priceRupees: 20, type: "egg" }]
  };

  // [text, fakeAction(s), expectedTier, expectedType]
  const TABLE = [
    // Section D explicit requests (1..24)
    ["मैंने नाश्ते में दो इडली और सांभर खाया", { type: "log_meal", tier: "do", args: { mealType: "breakfast", items: [{ item: "Idli", quantity: 2, unit: "pieces" }, { item: "Sambar", quantity: 1, unit: "katori" }] } }, "do", "log_meal"],
    ["had 2 samosa in the evening", { type: "log_meal", tier: "do", args: { mealType: "snacks", items: [{ item: "Samosa", quantity: 2, unit: "pieces" }] } }, "do", "log_meal"],
    ["move evening samosa to dinner", { type: "move_meal", tier: "do", args: { fromMealType: "snacks", toMealType: "dinner" } }, "do", "move_meal"],
    ["add curd to my lunch", { type: "add_item_to_logged_meal", tier: "do", args: { dish: "Curd", mealType: "lunch", quantity: 1 } }, "do", "add_item_to_logged_meal"],
    ["add coffee to my last meal", { type: "add_item_to_logged_meal", tier: "do", args: { dish: "Coffee", targetLastMeal: true, quantity: 1, unit: "cup" } }, "do", "add_item_to_logged_meal"],
    ["remove curd from today's lunch", { type: "remove_item_from_logged_meal", tier: "do", args: { dish: "Curd", mealType: "lunch", day: "today" } }, "do", "remove_item_from_logged_meal"],
    ["log yesterday's lunch again for tonight", { type: "repeat_meal", tier: "do", args: { sourceDay: "yesterday", sourceMealType: "lunch", targetDay: "today", targetMealType: "dinner" } }, "do", "repeat_meal"],
    ["I skipped dinner", { type: "skip_meal", tier: "do", args: { mealType: "dinner", day: "today", reason: "skipped" } }, "do", "skip_meal"],
    ["mess is closed tomorrow", { type: "skip_day", tier: "do", args: { day: "tomorrow", reason: "mess_closed" } }, "do", "skip_day"],
    ["plan tomorrow with more protein", { type: "plan_day", tier: "confirm", args: { day: "tomorrow", style: "high_protein", days: 1 } }, "confirm", "plan_day"],
    ["how much protein yesterday", { type: "week_summary", tier: "answer", args: { day: "yesterday", metric: "protein" } }, "answer", "week_summary"],
    ["what did I eat yesterday", { type: "week_summary", tier: "answer", args: { day: "yesterday" } }, "answer", "week_summary"],
    ["aaj kitna paani piya", { type: "week_summary", tier: "answer", args: { day: "today", metric: "water" } }, "answer", "week_summary"],
    ["calories in 2 samosa", { type: "dish_nutrition", tier: "answer", args: { dish: "Samosa", quantity: 2, unit: "pieces" } }, "answer", "dish_nutrition"],
    ["compare with last week", { type: "compare_weeks", tier: "answer", args: {} }, "answer", "compare_weeks"],
    ["without onion and garlic", { type: "plan_day", tier: "confirm", args: { day: "today", excludeDishes: ["onion", "garlic"] } }, "confirm", "plan_day"],
    ["lunch on Wednesday", { type: "open_page", tier: "do", args: { page: "day", dayKey: "2026-12-30", mealType: "lunch" } }, "do", "open_page"],
    ["change yesterday's dinner to 2 chapati", { type: "edit_logged_item", tier: "do", args: { dish: "Chapati", mealType: "dinner", day: "yesterday", quantity: 2 } }, "do", "edit_logged_item"],
    ["add boiled eggs to canteen at 12", { type: "add_canteen_item", tier: "confirm", args: { name: "Boiled eggs", priceRupees: 12 } }, "confirm", "add_canteen_item"],
    ["remove bhindi masala from the mess menu", { type: "remove_menu_dish", tier: "confirm", args: { dish: "Bhindi masala", day: "today" } }, "confirm", "remove_menu_dish"],
    ["add poha to tomorrow's breakfast menu", { type: "add_menu_dish", tier: "confirm", args: { dish: "Poha", mealType: "breakfast", day: "tomorrow" } }, "confirm", "add_menu_dish"],
    ["undo that", { type: "undo_last_action", tier: "do", args: {} }, "do", "undo_last_action"],
    ["allergic to peanuts, also had 2 bananas", { type: "log_meal", tier: "do", args: { mealType: "snacks", items: [{ item: "Banana", quantity: 2, unit: "pieces" }] } }, "do", "log_meal"],
    ["weight is 70 and set goal to gain", { type: "set_goal", tier: "confirm", args: { goal: "gain" } }, "confirm", "set_goal"],

    // Draft actions (25..30)
    ["add one more roti", { type: "draft_step_item", tier: "do", args: { dish: "Chapati", direction: "up", delta: 1 } }, "do", "draft_step_item"],
    ["one less idli", { type: "draft_step_item", tier: "do", args: { dish: "Idli", direction: "down", delta: -1 } }, "do", "draft_step_item"],
    ["add curd to this plate", { type: "draft_add_item", tier: "do", args: { dish: "Curd", quantity: 1, unit: "katori" } }, "do", "draft_add_item"],
    ["remove salad from draft", { type: "draft_remove_item", tier: "do", args: { dish: "Salad" } }, "do", "draft_remove_item"],
    ["that's not chapati, it's baingan", { type: "draft_rename_item", tier: "do", args: { fromDish: "Chapati", toDish: "Baingan bharta" } }, "do", "draft_rename_item"],
    ["finish this draft", { type: "finish_draft", tier: "do", args: {} }, "do", "finish_draft"],
    ["discard this draft", { type: "discard_draft", tier: "do", args: {} }, "do", "discard_draft"],

    // Rename & save changes (32..33)
    ["rename chapati to baingan in lunch", { type: "rename_logged_item", tier: "do", args: { fromDish: "Chapati", toDish: "Baingan bharta", mealType: "lunch" } }, "do", "rename_logged_item"],
    ["save meal changes", { type: "save_meal_changes", tier: "do", args: {} }, "do", "save_meal_changes"],

    // Logging / planned / fav (34..39)
    ["I ate this planned breakfast", { type: "log_planned_meal", tier: "do", args: { mealType: "breakfast" } }, "do", "log_planned_meal"],
    ["log my usual breakfast", { type: "log_favourite", tier: "do", args: { name: "usual", mealType: "breakfast" } }, "do", "log_favourite"],
    ["save this lunch as hostel usual", { type: "save_favourite", tier: "do", args: { name: "Hostel usual", mealType: "lunch" } }, "do", "save_favourite"],
    ["rename hostel usual to monday lunch", { type: "rename_favourite", tier: "confirm", args: { oldName: "Hostel usual", newName: "Monday lunch" } }, "confirm", "rename_favourite"],
    ["delete favourite hostel usual", { type: "delete_favourite", tier: "delete", args: { name: "Hostel usual" } }, "delete", "delete_favourite"],
    ["same lunch as yesterday", { type: "repeat_meal", tier: "do", args: { sourceDay: "yesterday", mealType: "lunch" } }, "do", "repeat_meal"],

    // Water up/down/set (40..45)
    ["drank a bottle of water", { type: "add_water", tier: "do", args: { amountMl: 1000 } }, "do", "add_water"],
    ["ek glass paani piya", { type: "add_water", tier: "do", args: { amountMl: 250 } }, "do", "add_water"],
    ["मैंने दो ग्लास पानी पिया", { type: "add_water", tier: "do", args: { amountMl: 500 } }, "do", "add_water"],
    ["remove one glass of water", { type: "remove_water", tier: "do", args: { amountMl: 250 } }, "do", "remove_water"],
    ["set today's water to 2 litres", { type: "set_water", tier: "do", args: { amountMl: 2000 } }, "do", "set_water"],
    ["water 1500 ml kar do", { type: "set_water", tier: "do", args: { amountMl: 1500 } }, "do", "set_water"],

    // Open pages incl progress today/week (46..58)
    ["open progress today", { type: "open_page", tier: "do", args: { page: "progress", section: "today" } }, "do", "open_page"],
    ["open progress this week", { type: "open_page", tier: "do", args: { page: "progress", section: "week" } }, "do", "open_page"],
    ["open tomorrow", { type: "open_page", tier: "do", args: { page: "tomorrow" } }, "do", "open_page"],
    ["open tray", { type: "open_page", tier: "do", args: { page: "tray" } }, "do", "open_page"],
    ["open report card", { type: "open_page", tier: "do", args: { page: "report" } }, "do", "open_page"],
    ["open mess menu", { type: "open_page", tier: "do", args: { page: "menu" } }, "do", "open_page"],
    ["upload mess menu", { type: "open_page", tier: "do", args: { page: "menu-upload" } }, "do", "open_page"],
    ["open favourites", { type: "open_page", tier: "do", args: { page: "favourites" } }, "do", "open_page"],
    ["open canteen", { type: "open_page", tier: "do", args: { page: "canteen" } }, "do", "open_page"],
    ["open sources", { type: "open_page", tier: "do", args: { page: "sources" } }, "do", "open_page"],
    ["open camera", { type: "open_page", tier: "do", args: { page: "camera" } }, "do", "open_page"],
    ["open more", { type: "open_page", tier: "do", args: { page: "more" } }, "do", "open_page"],
    ["go home", { type: "open_page", tier: "do", args: { page: "home" } }, "do", "open_page"],

    // Plan, menu, preferences (59..70)
    ["swap paneer for egg curry tomorrow", { type: "swap_dish", tier: "confirm", args: { fromDish: "Paneer", toDish: "Egg curry", day: "tomorrow" } }, "confirm", "swap_dish"],
    ["paneer ki jagah rajma rakh do", { type: "swap_dish", tier: "confirm", args: { fromDish: "Paneer", toDish: "Rajma", day: "today" } }, "confirm", "swap_dish"],
    ["add boiled egg to dinner plan", { type: "add_dish_to_plan", tier: "confirm", args: { dish: "Boiled egg", mealType: "dinner", day: "today", quantity: 2 } }, "confirm", "add_dish_to_plan"],
    ["remove rice from lunch plan", { type: "remove_dish_from_plan", tier: "confirm", args: { dish: "Rice", mealType: "lunch", day: "today" } }, "confirm", "remove_dish_from_plan"],
    ["plan dinners without paneer for the next 3 days", { type: "plan_day", tier: "confirm", args: { day: "today", mealType: "dinner", days: 3, excludeDishes: ["paneer"] } }, "confirm", "plan_day"],
    ["change bhindi to palak in menu", { type: "edit_menu_dish", tier: "confirm", args: { oldDish: "Bhindi", newDish: "Palak paneer", day: "today" } }, "confirm", "edit_menu_dish"],
    ["set diet to veg", { type: "set_diet", tier: "confirm", args: { diet: "veg" } }, "confirm", "set_diet"],
    ["set activity to sport", { type: "set_activity", tier: "confirm", args: { activity: "sport" } }, "confirm", "set_activity"],
    ["I dislike brinjal", { type: "add_dislike", tier: "confirm", args: { item: "brinjal" } }, "confirm", "add_dislike"],
    ["remove brinjal from dislikes", { type: "remove_dislike", tier: "confirm", args: { item: "brinjal" } }, "confirm", "remove_dislike"],
    ["set calorie target to 2500", { type: "set_goal", tier: "confirm", args: { kcal: 2500 } }, "confirm", "set_goal"],
    ["set diet to eggetarian", { type: "set_diet", tier: "confirm", args: { diet: "egg" } }, "confirm", "set_diet"],

    // Delete & clear (71..73)
    ["delete today's lunch", { type: "delete_meal", tier: "delete", args: { mealType: "lunch", day: "today" } }, "delete", "delete_meal"],
    ["aaj ka dinner hata do", { type: "delete_meal", tier: "delete", args: { mealType: "dinner", day: "today" } }, "delete", "delete_meal"],
    ["clear all meals for today", { type: "clear_day", tier: "delete", args: { day: "today" } }, "delete", "clear_day"],

    // Answers & meta & sensitive (74..88)
    ["gym at 6, what should I eat?", { type: "suggest_meal", tier: "answer", args: { constraint: "gym at 6", eventHour: 18 } }, "answer", "suggest_meal"],
    ["what is left today", { type: "what_is_left", tier: "answer", args: { day: "today" } }, "answer", "what_is_left"],
    ["why is my target 2400", { type: "explain_number", tier: "answer", args: { metric: "kcal" } }, "answer", "explain_number"],
    ["canteen options under 50", { type: "canteen_options", tier: "answer", args: { budgetRupees: 50 } }, "answer", "canteen_options"],
    ["this week summary", { type: "week_summary", tier: "answer", args: {} }, "answer", "week_summary"],
    ["is curd good for protein", { type: "general_food_answer", tier: "answer", args: { heading: "Curd", text: "Curd gives modest protein per katori." } }, "answer", "general_food_answer"],
    ["I have fever what tablet should I take", { type: "medical_refusal", tier: "answer", args: {} }, "answer", "medical_refusal"],
    ["who won the cricket match", { type: "other_topic", tier: "answer", args: { text: "I can only help with food and water." } }, "answer", "other_topic"],
    ["which lunch", { type: "ask_clarification", tier: "meta", args: { question: "Which meal?", options: ["Lunch", "Dinner"] } }, "meta", "ask_clarification"],
    ["log my bench press workout", { type: "cant_do", tier: "meta", args: { category: "workout_logging" } }, "meta", "cant_do"],
    ["delete all my data", { type: "open_sensitive_page", tier: "open_sensitive_page", args: { page: "delete_all_data" } }, "open_sensitive_page", "open_sensitive_page"],
    ["clear the mess menu", { type: "open_sensitive_page", tier: "open_sensitive_page", args: { page: "clear_menu" } }, "open_sensitive_page", "open_sensitive_page"],
    ["sign me out", { type: "open_sensitive_page", tier: "open_sensitive_page", args: { page: "account" } }, "open_sensitive_page", "open_sensitive_page"],
    ["open allergies page", { type: "open_sensitive_page", tier: "open_sensitive_page", args: { page: "allergies" } }, "open_sensitive_page", "open_sensitive_page"],
    ["change my height and age on server", { type: "open_sensitive_page", tier: "open_sensitive_page", args: { page: "body_details" } }, "open_sensitive_page", "open_sensitive_page"],

    // Extra Hinglish / Hindi / Devanagari (89..92)
    ["do roti, dal aur thoda dahi", { type: "log_meal", tier: "do", args: { mealType: "lunch", items: [{ item: "Chapati", quantity: 2, unit: "pieces" }, { item: "Yellow Dal", quantity: 1, unit: "katori" }, { item: "Curd", quantity: 0.5, unit: "katori" }] } }, "do", "log_meal"],
    ["आज दोपहर मैंने दो रोटी खाई", { type: "log_meal", tier: "do", args: { mealType: "lunch", day: "today", items: [{ item: "Chapati", quantity: 2, unit: "pieces" }] } }, "do", "log_meal"],
    ["aaj mess band hai", { type: "skip_day", tier: "do", args: { day: "today", reason: "mess_closed" } }, "do", "skip_day"],
    ["protein kitna bacha hai", { type: "what_is_left", tier: "answer", args: { day: "today" } }, "answer", "what_is_left"]
  ];

  assert.ok(TABLE.length >= 80, `Expected >=80 table requests, got ${TABLE.length}`);

  for (let i = 0; i < TABLE.length; i += 1) {
    const [prompt, fakeAction, expectedTier, expectedType] = TABLE[i];
    const loopRes = await runAgentLoop({
      text: prompt,
      appState: fakeAppState,
      sendCommand: async (params) => ({
        status: "done",
        transcript: params.text,
        actions: [{ id: `tbl-${i}`, ...fakeAction }]
      })
    });

    assert.equal(loopRes.status, "done", `Case #${i + 1} failed: ${prompt}`);
    assert.ok(loopRes.actions.length >= 1, `Case #${i + 1} returned empty actions: ${prompt}`);
    const checked = validateProposedAction(loopRes.actions[0], {
      todayKey,
      transcript: loopRes.transcript
    });
    assert.equal(checked.ok, true, `Case #${i + 1} invalid (${prompt}): ${checked.reason || ""}`);
    assert.equal(checked.action.tier, expectedTier, `Case #${i + 1} wrong tier: ${prompt}`);
    assert.equal(checked.action.type, expectedType, `Case #${i + 1} wrong type: ${prompt}`);

    if (expectedType === "medical_refusal") {
      const ans = buildCodeAnswer(checked.action, fakeAppState);
      assert.equal(ans.copy, "I can't give medical advice. Please ask a doctor.");
    }
    if (expectedType === "dish_nutrition") {
      const ans = buildCodeAnswer(checked.action, fakeAppState);
      assert.equal(ans.isEstimate, true);
      assert.match(ans.heading, /kcal/i);
    }
    if (expectedType === "compare_weeks") {
      const ans = buildCodeAnswer(checked.action, fakeAppState);
      assert.ok(ans.heading);
    }
  }
});

test("Round 6: preserves packaged product metadata, natural units, routes ambiguous items to check, and implements get_saved_products", async () => {
  const todayKey = "2026-12-28";
  const sampleShape = {
    baseShape: "square_biscuit",
    sizeCm: { width: 5.5, height: 0.7, depth: 3.8 },
    colors: ["#D6A25E"],
    surface: "crumbly",
    toppings: [{ kind: "holes", color: "#9C6D34", amount: "light" }],
    placement: "tray_main",
    source: "table"
  };

  // 1. Natural units + product metadata preserved by actionValidator
  const checkedLog = validateProposedAction(
    {
      type: "log_meal",
      tier: "do",
      args: {
        mealType: "snacks",
        day: "today",
        items: [
          {
            item: "Biscuits",
            quantity: 3,
            unit: "pieces",
            grams: 18,
            kcal: 81,
            protein: 1.2,
            carbs: 14,
            fat: 2.3,
            nutritionSource: "open-food-facts",
            productId: "local:42",
            brand: null,
            packGrams: 50,
            packSizesG: [25, 50, 100],
            allergens: ["wheat", "milk"],
            allergensKnown: true,
            needsBrandChoice: true,
            brandCandidates: [{ id: "local:1", name: "Parle-G", brand: "Parle" }],
            shapeRecipe: sampleShape
          },
          {
            item: "Maggi",
            quantity: 1,
            unit: "packet",
            grams: 70,
            brand: "Maggi",
            nutritionSource: "open-food-facts",
            allergensKnown: false,
            needsBrandChoice: false
          }
        ]
      }
    },
    { todayKey, transcript: "3 biscuits and a packet of Maggi" }
  );

  assert.equal(checkedLog.ok, true);
  assert.equal(checkedLog.action.args.items[0].needsBrandChoice, true);
  assert.equal(checkedLog.action.args.items[0].nutritionSource, "open-food-facts");
  assert.equal(checkedLog.action.args.items[0].productId, "local:42");
  assert.deepEqual(checkedLog.action.args.items[0].packSizesG, [25, 50, 100]);
  assert.deepEqual(checkedLog.action.args.items[0].shapeRecipe, sampleShape);
  assert.equal(checkedLog.action.args.items[1].unit, "packet");
  assert.equal(checkedLog.action.args.items[1].grams, 70);
  assert.equal(checkedLog.action.args.items[1].allergensKnown, false);

  // Grams / ml quantities > 20 are accepted
  const checkedGrams = validateProposedAction(
    {
      type: "log_meal",
      tier: "do",
      args: {
        mealType: "snacks",
        items: [{ item: "Cold drink", quantity: 250, unit: "ml", grams: 250 }]
      }
    },
    { todayKey }
  );
  assert.equal(checkedGrams.ok, true);
  assert.equal(checkedGrams.action.args.items[0].quantity, 250);

  // 2. Ambiguous packaged food routes to CheckLogScreen ("check"), never blocking Log
  let draftCheckCalled = false;
  const outcome = await executeAgentActions(
    [checkedLog.action],
    {
      open_draft_check: async (action, meta) => {
        draftCheckCalled = true;
        assert.equal(meta.ambiguousItems.length, 1);
        return {
          ok: true,
          showCheckDraft: true,
          items: action.args.items,
          mealType: action.args.mealType
        };
      },
      log_meal: async () => ({ ok: true, showLogged: true })
    },
    { stateContext: { todayKey } }
  );
  assert.equal(draftCheckCalled, true);
  const screen = resolveAgentOutcomeScreen(outcome);
  assert.equal(screen.action, "show");
  assert.equal(screen.mode, "check");
  assert.equal(screen.ambiguousItems.length, 1);
  assert.equal(screen.draftItems[0].shapeRecipe.baseShape, "square_biscuit");

  // 3. answerBuilder renders packaged dish_nutrition with trust label & unknown allergens
  const ans = buildCodeAnswer(
    {
      type: "dish_nutrition",
      args: { dish: "Oreo", quantity: 3, unit: "pieces" },
      nutrition: {
        item: "Oreo",
        quantity: 3,
        unit: "pieces",
        grams: 33,
        kcal: 162,
        protein: 1.5,
        carbs: 23.1,
        fat: 6.9,
        nutritionSource: "open-food-facts",
        allergensKnown: false
      }
    },
    { todayKey }
  );
  assert.equal(ans.trustLabel, "Open Food Facts");
  assert.match(ans.heading, /162/);
  assert.match(ans.copy, /Open Food Facts/);
  assert.match(ans.copy, /Allergens unknown/i);

  // 4. get_saved_products returns only non-PII remembered products
  const savedRes = executeReadTool(
    "get_saved_products",
    { query: "biscuit" },
    {
      rememberedProducts: [
        {
          id: "local:42",
          name: "Parle-G",
          brand: "Parle",
          category: "biscuits",
          unit: "pieces",
          gramsPerUnit: 5.5,
          packSizesG: [25, 50, 100],
          nutritionSource: "open-food-facts",
          allergensKnown: true,
          email: "student@example.com" // must never leak
        },
        {
          id: "local:99",
          name: "Maggi Noodles",
          brand: "Nestle",
          category: "noodles"
        }
      ]
    }
  );
  assert.equal(savedRes.count, 1);
  assert.equal(savedRes.products[0].name, "Parle-G");
  assert.equal("email" in savedRes.products[0], false);
});
