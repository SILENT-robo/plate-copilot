import test from "node:test";
import assert from "node:assert/strict";

import { buildCodeAnswer } from "../src/agent/answerBuilder.js";
import { validateProposedAction } from "../src/agent/actionValidator.js";
import { executeReadTool } from "../src/agent/readTools.js";
import { buildConfirmActionPreview } from "../src/agent/changePreview.js";
import { buildCommandContext, interceptPrivateCommand } from "../src/agent/privacyGuard.js";
import { parseMacroQuery, parsePlanStyleConstraint } from "../src/lib/commandRouter.js";
import { createAgentHandlers } from "../src/app/agentHandlers.js";
import { buildTimeAwareSuggestions } from "../src/agent/suggestions.js";

const TODAY = "2026-12-28"; // Monday
const YESTERDAY = "2026-12-27"; // Sunday
const TOMORROW = "2026-12-29"; // Tuesday

const BASE_TARGETS = { kcal: 2680, protein: 82, carbs: 408, fat: 80 };

function makeMeal(id, dayKey, mealType, items, hour = 13) {
  return {
    id,
    dayKey,
    mealType,
    timestamp: Date.parse(`${dayKey}T${String(hour).padStart(2, "0")}:00:00Z`),
    items
  };
}

function makeBaseContext(overrides = {}) {
  const meals = [
    makeMeal("t-bf", TODAY, "breakfast", [
      { item: "Poha", quantity: 1, unit: "katori", grams: 150, kcal: 210, protein: 4.5, carbs: 37.5, fat: 4.8 }
    ], 9),
    makeMeal("t-ln", TODAY, "lunch", [
      { item: "Chapati", quantity: 3, unit: "pieces", grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3 },
      { item: "Yellow Dal", quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9, carbs: 22.5, fat: 4.5 }
    ], 13),
    makeMeal("y-ln", YESTERDAY, "lunch", [
      { item: "Paneer Curry", quantity: 1, unit: "katori", grams: 150, kcal: 323, protein: 11.3, carbs: 12.3, fat: 25.5 }
    ], 13),
    makeMeal("y-dn", YESTERDAY, "dinner", [
      { item: "Chapati", quantity: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8, carbs: 42.6, fat: 3.5 }
    ], 20),
    makeMeal("w-sat", "2026-12-26", "dinner", [
      { item: "Paratha", quantity: 2, unit: "pieces", grams: 160, kcal: 520, protein: 11, carbs: 60, fat: 26 }
    ], 20),
    makeMeal("w-fri", "2026-12-25", "lunch", [
      { item: "Steamed Rice", quantity: 2, unit: "katori", grams: 300, kcal: 390, protein: 8.1, carbs: 84, fat: 0.9 }
    ], 13),
    makeMeal("w-thu", "2026-12-24", "lunch", [
      { item: "Paneer Curry", quantity: 2, unit: "katori", grams: 300, kcal: 646, protein: 22.6, carbs: 24.6, fat: 51 }
    ], 13)
  ];

  const todayMeals = meals.filter((m) => m.dayKey === TODAY);
  return {
    todayKey: TODAY,
    screenDayKey: TODAY,
    meals,
    dayMeals: todayMeals,
    targets: BASE_TARGETS,
    diet: "nonveg",
    allergies: [],
    dislikes: [],
    waterByDate: {},
    ...overrides
  };
}

function fullText(ans) {
  const secText = (ans.sections || [])
    .map((s) => `${s.title} ${(s.items || []).map((i) => `${i.name} ${i.right}`).join(" ")}`)
    .join(" ");
  return `${ans.heading || ""} ${secText} ${ans.copy || ""}`.trim();
}

test("parseMacroQuery and parsePlanStyleConstraint parse all required phrasings", () => {
  assert.deepEqual(parseMacroQuery("how much carbs left"), {
    kind: "left",
    metric: "carbs",
    dayToken: "today"
  });
  assert.deepEqual(parseMacroQuery("fat yesterday"), {
    kind: "eaten",
    metric: "fat",
    dayToken: "yesterday"
  });
  assert.deepEqual(parseMacroQuery("macros today"), {
    kind: "eaten",
    metric: "all",
    dayToken: "today"
  });
  assert.deepEqual(parseMacroQuery("aaj kitna carbs hua"), {
    kind: "eaten",
    metric: "carbs",
    dayToken: "today"
  });
  assert.deepEqual(parseMacroQuery("what's left"), {
    kind: "left",
    metric: "all",
    dayToken: "today"
  });
  assert.deepEqual(parseMacroQuery("which day had the most fat"), {
    kind: "extreme_day",
    metric: "fat",
    direction: "max"
  });
  assert.deepEqual(parseMacroQuery("which day had the least carbs"), {
    kind: "extreme_day",
    metric: "carbs",
    direction: "min"
  });
  assert.deepEqual(parseMacroQuery("which day had the most protein"), {
    kind: "extreme_day",
    metric: "protein",
    direction: "max"
  });
  assert.deepEqual(parseMacroQuery("which day had the most calories"), {
    kind: "extreme_day",
    metric: "kcal",
    direction: "max"
  });
  assert.equal(parsePlanStyleConstraint("plan dinner with less fat"), "low_fat");
  assert.equal(parsePlanStyleConstraint("high carb breakfast before exam"), "high_carb");
});

test("'how much carbs left' answers ONLY carbs left (rounded once)", () => {
  const ctx = makeBaseContext({ transcript: "how much carbs left" });
  // today carbs raw: 37.5 + 64 + 22.5 = 124 -> target 408 -> left 284
  const ans = buildCodeAnswer(
    { type: "what_is_left", args: { day: "today", metric: "carbs" } },
    ctx
  );
  const txt = fullText(ans);
  assert.match(txt, /284\s*g carbs left/i);
  assert.equal(/\bkcal\b|\bcalor/i.test(txt), false, `Must not mention kcal/calories: ${txt}`);
  assert.equal(/\bprotein\b/i.test(txt), false, `Must not mention protein: ${txt}`);
  assert.equal(/\bfat\b/i.test(txt), false, `Must not mention fat: ${txt}`);
});

test("'fat yesterday' answers ONLY yesterday's fat", () => {
  const ctx = makeBaseContext({ transcript: "fat yesterday" });
  // yesterday fat raw: 25.5 + 3.5 = 29
  const ans = buildCodeAnswer(
    { type: "week_summary", args: { day: "yesterday", resolvedDayKey: YESTERDAY, metric: "fat" } },
    ctx
  );
  const txt = fullText(ans);
  assert.match(txt, /29\s*g fat yesterday/i);
  assert.equal(/\bkcal\b|\bcalor/i.test(txt), false, `Must not mention kcal/calories: ${txt}`);
  assert.equal(/\bprotein\b/i.test(txt), false, `Must not mention protein: ${txt}`);
  assert.equal(/\bcarbs?\b/i.test(txt), false, `Must not mention carbs: ${txt}`);
});

test("'macros today' answers all four (kcal, protein, carbs, fat)", () => {
  const ctx = makeBaseContext({ transcript: "macros today" });
  // today raw: kcal 210+360+165=735, protein 4.5+12+9=25.5 -> 26, carbs 124, fat 4.8+5.3+4.5=14.6 -> 15
  const ans = buildCodeAnswer(
    { type: "what_is_left", args: { day: "today", metric: "all", mode: "eaten" } },
    ctx
  );
  const txt = fullText(ans);
  assert.match(txt, /735\s*kcal/i);
  assert.match(txt, /26\s*g protein/i);
  assert.match(txt, /124\s*g carbs/i);
  assert.match(txt, /15\s*g fat/i);
});

test("'aaj kitna carbs hua' answers ONLY today's carbs eaten", () => {
  const ctx = makeBaseContext({ transcript: "aaj kitna carbs hua" });
  const ans = buildCodeAnswer(
    { type: "what_is_left", args: { day: "today", metric: "carbs", mode: "eaten" } },
    ctx
  );
  const txt = fullText(ans);
  assert.match(txt, /124\s*g carbs/i);
  assert.equal(/\bkcal\b|\bcalor/i.test(txt), false, `Must not mention kcal/calories: ${txt}`);
  assert.equal(/\bprotein\b/i.test(txt), false, `Must not mention protein: ${txt}`);
  assert.equal(/\bfat\b/i.test(txt), false, `Must not mention fat: ${txt}`);
});

test("'which day had the most/least <macro>' answers ONLY that macro + winning day + value", () => {
  const ctx = makeBaseContext();

  // Fat max: Thursday (2026-12-24) = 51 g
  const fatMax = buildCodeAnswer(
    { type: "week_summary", args: { metric: "fat", superlative: "most" } },
    { ...ctx, transcript: "which day had the most fat" }
  );
  const fatMaxTxt = fullText(fatMax);
  assert.match(fatMaxTxt, /Thursday/i);
  assert.match(fatMaxTxt, /51\s*g/i);
  assert.match(fatMaxTxt, /fat/i);
  assert.equal(/\bkcal\b|\bcalor|\bprotein\b|\bcarbs?\b/i.test(fatMaxTxt), false, fatMaxTxt);

  // Fat min: Friday (2026-12-25) = 0.9 -> 1 g
  const fatMin = buildCodeAnswer(
    { type: "week_summary", args: { metric: "fat", superlative: "least" } },
    { ...ctx, transcript: "which day had the least fat" }
  );
  const fatMinTxt = fullText(fatMin);
  assert.match(fatMinTxt, /Friday/i);
  assert.match(fatMinTxt, /1\s*g/i);
  assert.equal(/\bkcal\b|\bcalor|\bprotein\b|\bcarbs?\b/i.test(fatMinTxt), false, fatMinTxt);

  // Carbs max: Monday (TODAY) = 124 g
  const carbsMax = buildCodeAnswer(
    { type: "week_summary", args: { metric: "carbs", superlative: "most" } },
    { ...ctx, transcript: "which day had the most carbs" }
  );
  const carbsMaxTxt = fullText(carbsMax);
  assert.match(carbsMaxTxt, /Monday/i);
  assert.match(carbsMaxTxt, /124\s*g/i);
  assert.equal(/\bkcal\b|\bcalor|\bprotein\b|\bfat\b/i.test(carbsMaxTxt), false, carbsMaxTxt);

  // Protein max: Monday = 26 g
  const protMax = buildCodeAnswer(
    { type: "week_summary", args: { metric: "protein", superlative: "most" } },
    { ...ctx, transcript: "which day had the most protein" }
  );
  const protMaxTxt = fullText(protMax);
  assert.match(protMaxTxt, /Monday/i);
  assert.match(protMaxTxt, /26\s*g/i);
  assert.equal(/\bkcal\b|\bcalor|\bcarbs?\b|\bfat\b/i.test(protMaxTxt), false, protMaxTxt);

  // Calories max: Monday = 735 kcal
  const kcalMax = buildCodeAnswer(
    { type: "week_summary", args: { metric: "calories", superlative: "most" } },
    { ...ctx, transcript: "which day had the most calories" }
  );
  const kcalMaxTxt = fullText(kcalMax);
  assert.match(kcalMaxTxt, /Monday/i);
  assert.match(kcalMaxTxt, /735\s*kcal/i);
  assert.equal(/\bprotein\b|\bcarbs?\b|\bfat\b/i.test(kcalMaxTxt), false, kcalMaxTxt);
});

test("'what's left' names all four (kcal, protein, carbs, fat)", () => {
  const ctx = makeBaseContext({ transcript: "what's left" });
  // left: kcal 2680-735=1945, protein 82-26=56, carbs 408-124=284, fat 80-15=65
  const ans = buildCodeAnswer({ type: "what_is_left", args: { day: "today" } }, ctx);
  const txt = fullText(ans);
  assert.match(txt, /1,945\s*kcal/i);
  assert.match(txt, /56\s*g protein/i);
  assert.match(txt, /284\s*g carbs/i);
  assert.match(txt, /65\s*g fat/i);
});

test("explain_number answers ONLY the asked macro when a single macro is requested", () => {
  const ctx = makeBaseContext();
  const carbs = buildCodeAnswer({ type: "explain_number", args: { topic: "carbs" } }, ctx);
  const carbsTxt = fullText(carbs);
  assert.match(carbsTxt, /408\s*g carbs/i);
  assert.equal(/\bkcal\b|\bcalor|\bprotein\b|\bfat\b/i.test(carbsTxt), false, carbsTxt);

  const fat = buildCodeAnswer({ type: "explain_number", args: { topic: "fat" } }, ctx);
  const fatTxt = fullText(fat);
  assert.match(fatTxt, /80\s*g fat/i);
  assert.equal(/\bkcal\b|\bcalor|\bprotein\b|\bcarbs?\b/i.test(fatTxt), false, fatTxt);
});

test("readTools return all four macros rounded once from calculateMealTotals", () => {
  const ctx = makeBaseContext();
  const left = executeReadTool("get_targets_left", { day: "today" }, ctx, { todayKey: TODAY });
  assert.equal(left.eatenKcal, 735);
  assert.equal(left.eatenProtein, 26);
  assert.equal(left.eatenCarbs, 124);
  assert.equal(left.eatenFat, 15);
  assert.equal(left.leftKcal, 1945);
  assert.equal(left.leftProtein, 56);
  assert.equal(left.leftCarbs, 284);
  assert.equal(left.leftFat, 65);

  const dayInfo = executeReadTool("get_day_meals", { day: "yesterday" }, ctx, { todayKey: TODAY });
  assert.equal(dayInfo.totals.fat, 29);
  assert.equal(dayInfo.totals.carbs, 55);
  assert.equal(dayInfo.totals.protein, 19);
  assert.equal(dayInfo.totals.kcal, 563);

  const weekInfo = executeReadTool("get_week_totals", {}, ctx, { todayKey: TODAY });
  const thu = weekInfo.days.find((d) => d.dayKey === "2026-12-24");
  assert.equal(thu.fat, 51);
  assert.equal(typeof weekInfo.avgCarbs, "number");
  assert.equal(typeof weekInfo.avgFat, "number");
});

test("tomorrow's plan summary says '2,772 kcal, 104 g protein, 380 g carbs, 82 g fat'", () => {
  const tomorrowPlan = {
    dateKey: TOMORROW,
    meals: {
      breakfast: [{ dish: "Poha", quantity: 2, unit: "katori", grams: 300, kcal: 600, protein: 20, carbs: 100, fat: 15 }],
      lunch: [{ dish: "Chapati", quantity: 4, unit: "pieces", grams: 160, kcal: 900, protein: 35, carbs: 120, fat: 25 }],
      snacks: [{ dish: "Banana", quantity: 2, unit: "pieces", grams: 220, kcal: 372, protein: 14, carbs: 60, fat: 12 }],
      dinner: [{ dish: "Yellow Dal", quantity: 2, unit: "katori", grams: 300, kcal: 900, protein: 35, carbs: 100, fat: 30 }]
    }
  };
  const ans = buildCodeAnswer(
    { type: "suggest_meal", args: { day: "tomorrow", mealType: null, constraint: "" } },
    {
      todayKey: TODAY,
      tomorrowKey: TOMORROW,
      tomorrowPlan,
      activePlan: tomorrowPlan,
      transcript: "what is tomorrow's plan?"
    }
  );
  const txt = fullText(ans);
  assert.match(txt, /2,772\s*kcal,\s*104\s*g protein,\s*380\s*g carbs,\s*82\s*g fat/);
});

test("'plan dinner with less fat' and 'high carb breakfast before exam' validate and apply constraints", async () => {
  const lowFatVal = validateProposedAction(
    { type: "plan_day", tier: "confirm", args: { day: "today", mealType: "dinner", style: "balanced" } },
    { todayKey: TODAY, transcript: "plan dinner with less fat" }
  );
  assert.equal(lowFatVal.ok, true);
  assert.equal(lowFatVal.action.args.style, "low_fat");

  const lowFatPreview = buildConfirmActionPreview(lowFatVal.action, { todayKey: TODAY });
  assert.match(lowFatPreview.title, /lower-fat dinner/i);

  const highCarbVal = validateProposedAction(
    { type: "plan_day", tier: "confirm", args: { day: "today", mealType: "breakfast" } },
    { todayKey: TODAY, transcript: "high carb breakfast before exam" }
  );
  assert.equal(highCarbVal.ok, true);
  assert.equal(highCarbVal.action.args.style, "high_carb");

  const highCarbPreview = buildConfirmActionPreview(highCarbVal.action, { todayKey: TODAY });
  assert.match(highCarbPreview.title, /high-carb breakfast/i);

  // Test suggest_meal for high carb breakfast before exam
  const examAns = buildCodeAnswer(
    { type: "suggest_meal", args: { mealType: "breakfast", constraint: "high carb breakfast before exam" } },
    {
      todayKey: TODAY,
      transcript: "high carb breakfast before exam",
      menuDay: {
        day: "monday",
        meals: {
          breakfast: [
            { dish: "Boiled Egg" },
            { dish: "Poha" },
            { dish: "Banana" },
            { dish: "Idli" }
          ]
        }
      }
    }
  );
  assert.match(examAns.heading, /carb/i);
  const topNames = examAns.sections[0].items.map((i) => i.name.toLowerCase());
  assert.equal(topNames[0] === "poha" || topNames[0] === "banana" || topNames[0] === "idli", true, `Expected high-carb dish first, got ${topNames}`);

  // Test agentHandlers.plan_day passes low_fat / high_carb overrides and trims fat for dinner
  const recordedCalls = [];
  const stateRef = {
    current: {
      profile: { age: 21, sex: "male", heightCm: 175, weightKg: 70, activity: "walking", goal: "maintain", diet: "nonveg" },
      preferences: { allergies: [], dislikes: [] },
      meals: [],
      menu: {
        days: [
          {
            day: "monday",
            meals: {
              breakfast: [{ dish: "Poha" }, { dish: "Boiled Egg" }],
              dinner: [{ dish: "Paneer Butter Masala" }, { dish: "Yellow Dal" }, { dish: "Chapati" }]
            }
          }
        ]
      },
      plansByDate: {
        [TODAY]: {
          dateKey: TODAY,
          meals: {
            breakfast: [{ dish: "Boiled Egg", quantity: 2, unit: "pieces", grams: 100, kcal: 155, protein: 13, carbs: 1, fat: 11 }],
            lunch: [],
            snacks: [],
            dinner: [
              { dish: "Paneer Butter Masala", quantity: 2, unit: "katori", grams: 300, kcal: 646, protein: 22.6, carbs: 24.6, fat: 51 },
              { dish: "Yellow Dal", quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9, carbs: 22.5, fat: 4.5 },
              { dish: "Chapati", quantity: 3, unit: "pieces", grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3 }
            ]
          }
        }
      }
    }
  };
  const handlers = createAgentHandlers({
    stateRef,
    todayKey: TODAY,
    tomorrowKey: TOMORROW,
    activeMealType: "dinner",
    lastActionUndoRef: { current: null },
    appendMealWithNotice: () => {},
    persistState: (u) => { stateRef.current = typeof u === "function" ? u(stateRef.current) : u; },
    setActiveMealType: () => {},
    setSelectedDayKey: () => {},
    setActiveAddBite: () => {},
    setWaterToast: () => {},
    handleAtePlannedHome: () => {},
    handleLogFavourite: () => {},
    handleSameAsLastTime: () => {},
    handleUpdateMeal: () => {},
    handleAddWater: () => {},
    handleUndoWater: () => {},
    handleSaveFavourite: () => {},
    navigateAgentPage: () => {},
    handleSavePlanForDate: (dk, plan) => {
      stateRef.current.plansByDate[dk] = plan;
    },
    handleGenerateTodayPlan: async (opts) => {
      recordedCalls.push(opts);
      return structuredClone(stateRef.current.plansByDate[TODAY]);
    },
    handleGenerateTomorrowPlan: async (opts) => {
      recordedCalls.push(opts);
      return structuredClone(stateRef.current.plansByDate[TODAY]);
    },
    handleSaveProfileFromYou: () => {},
    handleUpdatePreferences: () => {},
    handleRemoveFavourite: () => {},
    handleUpdatePlanMealItems: () => {},
    handleUpdateMenu: () => {},
    handleDeleteMeals: () => {}
  });

  const lowFatRes = await handlers.plan_day({
    type: "plan_day",
    args: { day: "today", mealType: "dinner", style: "low_fat", days: 1 }
  });
  assert.equal(lowFatRes.ok, true);
  assert.ok(recordedCalls[0].targetsOverride.fat < 80, "low_fat must lower fat target override");
  assert.equal(recordedCalls[0].style, "low_fat");
  const dinnerAfter = stateRef.current.plansByDate[TODAY].meals.dinner;
  const fatAfter = dinnerAfter.reduce((s, it) => s + (Number(it.fat) || 0), 0);
  assert.ok(fatAfter < 60.8, `Expected dinner fat to drop below 60.8 g, got ${fatAfter}`);
  assert.match(lowFatRes.message, /fat/i);

  const highCarbRes = await handlers.plan_day({
    type: "plan_day",
    args: { day: "today", mealType: "breakfast", style: "high_carb", days: 1 }
  });
  assert.equal(highCarbRes.ok, true);
  assert.ok(recordedCalls[1].targetsOverride.carbs > 408, "high_carb must raise carbs target override");
  assert.equal(recordedCalls[1].style, "high_carb");
  assert.match(highCarbRes.message, /carb/i);
});

test("privacyGuard never leaks body details or allergies to Gemini", () => {
  const priv = interceptPrivateCommand("weight is 72 kg, how much carbs left");
  assert.equal(priv.matched, true);
  assert.equal(priv.isCompound, true);
  assert.equal(/72|weight/i.test(priv.remainingText), false);

  const ctx = buildCommandContext(
    {
      weightKg: 72,
      heightCm: 175,
      age: 21,
      sex: "male",
      allergies: ["peanut", "milk"],
      todayMeals: [{ mealType: "lunch", kcal: 500, protein: 20, carbs: 70, fat: 15 }]
    },
    BASE_TARGETS,
    new Date(2026, 11, 28, 13, 0)
  );
  const str = JSON.stringify(ctx).toLowerCase();
  for (const banned of ["weight", "height", "age", "sex", "allerg", "peanut", "milk"]) {
    assert.equal(str.includes(banned), false, `Must not leak ${banned}`);
  }
});

test("suggestions never contain removed protein-done praise phrases", () => {
  const list = buildTimeAwareSuggestions(null, new Date(2026, 11, 28, 13, 0));
  for (const line of list) {
    assert.equal(/that finishes today.?s target|that.?s your protein done for today/i.test(line), false, line);
  }
});
