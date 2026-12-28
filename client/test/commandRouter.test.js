import test from "node:test";
import assert from "node:assert/strict";
import {
  findMealToDelete,
  formatCleanPortion,
  parseLocalCommand,
  resolvePlanSwap
} from "../src/lib/commandRouter.js";

test("formatCleanPortion formats countable items concisely and supports isSuggestion", () => {
  assert.equal(formatCleanPortion({ item: "Chapati", grams: 120 }), "3");
  assert.equal(formatCleanPortion({ item: "Chapati", grams: 90, gramsPerPiece: 30 }), "3");
  assert.equal(formatCleanPortion({ item: "Boiled Egg", count: 2 }), "2");
  assert.equal(formatCleanPortion({ item: "Banana", count: 1 }), "1");
  assert.equal(formatCleanPortion({ item: "Idli", count: 2, isSuggestion: true }), "take 2");
  assert.equal(formatCleanPortion({ item: "Boiled Egg", count: 1, isSuggestion: true }), "take 1");
});

test("formatCleanPortion formats drinks as cup/glass and curries/staples as katori", () => {
  assert.equal(formatCleanPortion({ item: "Tea", grams: 150 }), "1 cup");
  assert.equal(formatCleanPortion({ item: "Chai", grams: 225 }), "1½ cups");
  assert.equal(formatCleanPortion({ item: "Lassi", grams: 200 }), "1 glass");
  assert.equal(formatCleanPortion({ item: "Yellow Dal", grams: 150 }), "1 katori");
  assert.equal(formatCleanPortion({ item: "Curd", grams: 75 }), "½ katori");
  assert.equal(formatCleanPortion({ item: "Steamed Rice", grams: 225 }), "1½ katori");
  assert.equal(formatCleanPortion({ item: "Poha", grams: 300 }), "2 katori");
  assert.equal(formatCleanPortion({ item: "Mixed Nuts", grams: 40 }), "40 g");
});

test("parseLocalCommand handles English and Hinglish delete intents", () => {
  assert.deepEqual(parseLocalCommand("delete today's lunch"), {
    intent: "delete_meal",
    day: "today",
    mealType: "lunch",
    fromDish: null,
    toDish: null,
    transcript: "delete today's lunch"
  });
  assert.equal(parseLocalCommand("remove breakfast").intent, "delete_meal");
  assert.equal(parseLocalCommand("remove breakfast").mealType, "breakfast");
  assert.equal(parseLocalCommand("cancel dinner").intent, "delete_meal");
  assert.equal(parseLocalCommand("cancel dinner").mealType, "dinner");
  assert.equal(parseLocalCommand("delete last lunch").intent, "delete_meal");
  assert.equal(parseLocalCommand("aaj ka lunch hata do").intent, "delete_meal");
  assert.equal(parseLocalCommand("aaj ka lunch hata do").day, "today");
  assert.equal(parseLocalCommand("aaj ka lunch hata do").mealType, "lunch");
  assert.equal(parseLocalCommand("lunch delete kar do").intent, "delete_meal");
  assert.equal(parseLocalCommand("dinner hatao").intent, "delete_meal");
  assert.equal(parseLocalCommand("dinner hatao").mealType, "dinner");
});

test("parseLocalCommand handles English and Hinglish swap intents", () => {
  const s1 = parseLocalCommand("swap paneer for egg curry tomorrow");
  assert.equal(s1.intent, "swap_plan");
  assert.equal(s1.fromDish, "paneer");
  assert.equal(s1.toDish, "egg curry");
  assert.equal(s1.day, "tomorrow");

  const s2 = parseLocalCommand("replace paneer curry with egg curry");
  assert.equal(s2.intent, "swap_plan");
  assert.equal(s2.fromDish, "paneer curry");
  assert.equal(s2.toDish, "egg curry");

  const s3 = parseLocalCommand("change dal to rajma in dinner");
  assert.equal(s3.intent, "swap_plan");
  assert.equal(s3.fromDish, "dal");
  assert.equal(s3.toDish, "rajma");
  assert.equal(s3.mealType, "dinner");

  const s4 = parseLocalCommand("paneer ki jagah egg curry");
  assert.equal(s4.intent, "swap_plan");
  assert.equal(s4.fromDish, "paneer");
  assert.equal(s4.toDish, "egg curry");

  const s5 = parseLocalCommand("kal dinner mein dal ki jagah rajma kar do");
  assert.equal(s5.intent, "swap_plan");
  assert.equal(s5.day, "tomorrow");
  assert.equal(s5.mealType, "dinner");
  assert.equal(s5.fromDish, "dal");
  assert.equal(s5.toDish, "rajma");
});

test("parseLocalCommand falls back to log_meal for food descriptions", () => {
  const res = parseLocalCommand("2 chapati and 1 katori dal");
  assert.equal(res.intent, "log_meal");
  assert.equal(res.fromDish, null);
  assert.equal(res.toDish, null);
});

test("findMealToDelete matches logical day, mealType, newest first, and blocks tomorrow", () => {
  const todayKey = "2026-12-28";
  const meals = [
    { id: "m1", dayKey: "2026-12-27", mealType: "lunch", timestamp: 100 },
    { id: "m2", dayKey: "2026-12-28", mealType: "lunch", timestamp: 200 },
    { id: "m3", dayKey: "2026-12-28", mealType: "lunch", timestamp: 350 },
    { id: "m4", dayKey: "2026-12-28", mealType: "dinner", timestamp: 500 }
  ];

  assert.equal(findMealToDelete({ meals, todayKey, day: "tomorrow", mealType: "lunch" }), null);
  assert.equal(findMealToDelete({ meals, todayKey, day: "today", mealType: "lunch" }).id, "m3");
  assert.equal(findMealToDelete({ meals, todayKey, day: "today", mealType: null }).id, "m4");
  assert.equal(findMealToDelete({ meals, todayKey, day: "yesterday", mealType: "lunch" }).id, "m1");
  assert.equal(findMealToDelete({ meals, todayKey, day: "today", mealType: "breakfast" }), null);
});

test("resolvePlanSwap swaps item immutably, recalculates deltas/totals, and enforces diet/allergy/dislike", () => {
  const todayKey = "2026-12-28";
  const tomorrowKey = "2026-12-29";
  const basePlan = {
    dateKey: tomorrowKey,
    meals: {
      breakfast: [{ dish: "Poha", quantity: 1, unit: "katori", grams: 150, kcal: 210, protein: 4.5, carbs: 37.5, fat: 4.8 }],
      lunch: [{ dish: "Chapati", quantity: 2, unit: "pieces", grams: 60, kcal: 180, protein: 6, carbs: 32, fat: 2.6 }],
      snacks: [],
      dinner: [{ dish: "Paneer Butter Masala", quantity: 1, unit: "katori", grams: 150, kcal: 323, protein: 11.3, carbs: 12.3, fat: 25.5 }]
    },
    mealTotals: {
      breakfast: { kcal: 210, protein: 4.5, carbs: 37.5, fat: 4.8 },
      lunch: { kcal: 180, protein: 6, carbs: 32, fat: 2.6 },
      snacks: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
      dinner: { kcal: 323, protein: 11.3, carbs: 12.3, fat: 25.5 }
    },
    totals: { kcal: 713, protein: 21.8, carbs: 81.8, fat: 32.9 }
  };
  const plansByDate = { [tomorrowKey]: basePlan };

  // Valid swap for nonveg user using resolvedFood
  const ok = resolvePlanSwap({
    plansByDate,
    todayKey,
    tomorrowKey,
    diet: "nonveg",
    fromDish: "paneer",
    toDish: "Egg Curry",
    day: "tomorrow",
    mealType: "dinner",
    resolvedFood: {
      dish: "Egg Curry",
      per100g: { kcal: 155, protein: 9.5, carbs: 6.5, fat: 10 },
      nutritionSource: "typical-value"
    }
  });

  assert.equal(ok.ok, true);
  assert.equal(ok.mealType, "dinner");
  assert.equal(ok.dayLabel, "tomorrow's");
  assert.equal(ok.newItem.dish, "Egg Curry");
  assert.equal(ok.newItem.kcal, 233);
  assert.equal(ok.newItem.protein, 14.3);
  assert.equal(ok.proteinDeltaG, 3);
  assert.equal(ok.kcalDelta, -90);
  assert.equal(ok.updatedPlan.mealTotals.dinner.kcal, 233);
  assert.equal(ok.updatedPlan.totals.kcal, 623);
  // Original plan not mutated
  assert.equal(basePlan.meals.dinner[0].dish, "Paneer Butter Masala");

  // Diet rejection: veg rejects egg curry
  const vegBlocked = resolvePlanSwap({
    plansByDate,
    todayKey,
    tomorrowKey,
    diet: "veg",
    fromDish: "paneer",
    toDish: "egg curry",
    day: "tomorrow"
  });
  assert.equal(vegBlocked.ok, false);

  // Diet rejection: egg diet rejects chicken curry
  const eggBlocked = resolvePlanSwap({
    plansByDate,
    todayKey,
    tomorrowKey,
    diet: "egg",
    fromDish: "paneer",
    toDish: "chicken curry",
    day: "tomorrow"
  });
  assert.equal(eggBlocked.ok, false);

  // Allergy rejection
  const allergyBlocked = resolvePlanSwap({
    plansByDate,
    todayKey,
    tomorrowKey,
    diet: "nonveg",
    allergies: ["egg"],
    fromDish: "paneer",
    toDish: "egg curry",
    day: "tomorrow"
  });
  assert.equal(allergyBlocked.ok, false);

  // Dislike rejection
  const dislikeBlocked = resolvePlanSwap({
    plansByDate,
    todayKey,
    tomorrowKey,
    diet: "nonveg",
    dislikes: ["rajma"],
    fromDish: "paneer",
    toDish: "Rajma",
    day: "tomorrow"
  });
  assert.equal(dislikeBlocked.ok, false);

  // Missing dish rejection
  const missing = resolvePlanSwap({
    plansByDate,
    todayKey,
    tomorrowKey,
    fromDish: "biryani",
    toDish: "rajma",
    day: "tomorrow"
  });
  assert.equal(missing.ok, false);
});
