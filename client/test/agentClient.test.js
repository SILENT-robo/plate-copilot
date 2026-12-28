import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCommandContext,
  interceptPrivateCommand,
  VOICE_PRIVACY_NOTICE
} from "../src/agent/privacyGuard.js";
import { validateProposedAction, resolveDayToken } from "../src/agent/actionValidator.js";
import {
  confirmPendingAction,
  createActionLock,
  executeAgentActions,
  isRealLoggedMealOutcome,
  needsPlanBeforeSwap,
  resolveAgentOutcomeScreen
} from "../src/agent/actionExecutor.js";
import { buildTimeAwareSuggestions } from "../src/agent/suggestions.js";
import {
  buildCodeAnswer,
  isFriedSnack,
  parseWorkoutTimeMinutes
} from "../src/agent/answerBuilder.js";
import { createAgentHandlers } from "../src/app/agentHandlers.js";
import { resolveCantDoTemplate, CANT_DO_TEMPLATES } from "../src/agent/cantDoTemplates.js";
import {
  buildProfileChangePreview,
  buildSwapPreview,
  formatProteinDelta
} from "../src/agent/changePreview.js";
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
  assert.equal(ctx.day, "2026-12-28");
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
    { type: "open_sensitive_page", tier: "open_sensitive_page", args: { page: "hevy_key" } },
    stateContext
  );
  assert.equal(sensitive.ok, true);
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

test("Round 2 (Point 4): client validateProposedAction accepts all 23 canonical Round 2 page IDs", () => {
  const canonical = [
    "home", "tray", "week", "day", "report", "numbers", "more",
    "menu", "menu-upload", "you", "allergies", "favourites", "canteen",
    "weight", "sources", "account", "wipe", "gym", "machine", "hevy",
    "workouts", "camera", "ask"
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
    notesByDate: {},
    workoutLogs: [],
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
      handleSaveWorkoutLog: (entry) => {
        persistState((prev) => ({ ...prev, workoutLogs: [entry, ...(prev.workoutLogs || [])] }));
      },
      handleDeleteWorkoutLog: (id) => {
        persistState((prev) => ({ ...prev, workoutLogs: (prev.workoutLogs || []).filter((w) => w.id !== id) }));
      },
      handleSaveFavourite: (fav) => {
        persistState((prev) => ({ ...prev, favourites: [fav, ...(prev.favourites || [])] }));
      },
      handleSaveNote: (dk, txt) => {
        persistState((prev) => ({ ...prev, notesByDate: { ...(prev.notesByDate || {}), [dk]: txt } }));
      },
      navigateAgentPage: (page) => navigated.push(page),
      handleSavePlanForDate: (dk, plan) => {
        persistState((prev) => ({ ...prev, plansByDate: { ...(prev.plansByDate || {}), [dk]: plan } }));
      },
      handleGenerateTomorrowPlan: async () => {},
      handleGenerateTodayPlan: async () => {},
      handleSaveProfileFromYou: (p) => persistState((prev) => ({ ...prev, profile: p })),
      handleUpdatePreferences: (prefs) => persistState((prev) => ({ ...prev, preferences: prefs })),
      handleSaveWeight: () => {},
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
      handleDeleteMeals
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
    preferences: { allergies: ["milk"], dislikes: ["karela"] },
    notesByDate: { "2026-12-28": "Felt strong today" },
    workoutLogs: [{ id: "w-1", dateKey: "2026-12-28", name: "Push day", durationSeconds: 2700, estimatedKcalBurned: 220 }]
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
    ["log_workout", { name: "Run", durationMin: 30 }, true, false, { name: "" }, null],
    ["save_favourite", { name: "My Fav", mealType: "dinner" }, true, false, { name: "My Fav" }, null],
    ["add_note", { text: "Slept well" }, true, false, { text: "" }, null],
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
    ["delete_workout", { name: "Push day" }, true, false, { name: "Push day" }, { name: "Swimming" }],
    ["delete_favourite", { name: "Hostel Dinner" }, true, false, { name: "Hostel Dinner" }, { name: "Ghost Fav" }],
    ["delete_note", { day: "today" }, true, false, { day: "today" }, null]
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
    const emptyState = { profile: null, preferences: { allergies: [], dislikes: [] }, meals: [], favourites: [], plansByDate: {}, menu: null, notesByDate: {}, workoutLogs: [] };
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

  // 4) "show my week", "open gym", "show the menu" -> dismiss bar with NO result screen
  for (const page of ["week", "gym", "menu"]) {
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

  // 6) Non-meal doneAction (log_workout) -> advice confirmation, NEVER "Snacks logged"
  const hWork = createHarness();
  const workOutcome = await executeAgentActions(
    [{ id: "w1", type: "log_workout", tier: "do", args: { name: "Push day", durationMin: 45 } }],
    hWork.makeHandlers(),
    { lock: createActionLock(), batchKey: "work-1", stateContext: { todayKey: "2026-12-28" } }
  );
  const workScreen = resolveAgentOutcomeScreen(workOutcome);
  assert.equal(workScreen.mode, "advice");
  assert.equal(workScreen.answerData.heading, "Workout logged");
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
