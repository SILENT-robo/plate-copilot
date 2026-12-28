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
  executeAgentActions
} from "../src/agent/actionExecutor.js";
import { buildTimeAwareSuggestions } from "../src/agent/suggestions.js";
import { buildCodeAnswer } from "../src/agent/answerBuilder.js";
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
