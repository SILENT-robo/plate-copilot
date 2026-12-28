import test from "node:test";
import assert from "node:assert/strict";
import {
  detectDayToken,
  detectMealType,
  dishMatchesNeedle,
  findMealsToDelete,
  findMealToDelete,
  formatCleanPortion,
  hasExplicitAmountForItem,
  hasHalfServingForItem,
  inferContextualMealType,
  normalizeUnquantifiedMealItems,
  parseExclusionFilter,
  parseLocalCommand,
  resolveCanonicalPage,
  resolvePlanSwap,
  resolveWeekdayToDayKey
} from "../src/lib/commandRouter.js";

test("formatCleanPortion formats countable items concisely and supports isSuggestion", () => {
  assert.equal(formatCleanPortion({ item: "Chapati", grams: 120 }), "3");
  assert.equal(formatCleanPortion({ item: "Chapati", grams: 90, gramsPerPiece: 30 }), "3");
  assert.equal(formatCleanPortion({ item: "Boiled Egg", count: 2 }), "2");
  assert.equal(formatCleanPortion({ item: "Banana", count: 1 }), "1");
  assert.equal(formatCleanPortion({ item: "Idli", count: 2, isSuggestion: true }), "take 2");
  assert.equal(formatCleanPortion({ item: "Boiled Egg", count: 1, isSuggestion: true }), "take 1");
});

test("formatCleanPortion formats drinks as cup/glass and curries/staples as katori with non-breaking space", () => {
  assert.equal(formatCleanPortion({ item: "Tea", grams: 150 }), "1\u00A0cup");
  assert.equal(formatCleanPortion({ item: "Chai", grams: 225 }), "1½\u00A0cups");
  assert.equal(formatCleanPortion({ item: "Lassi", grams: 200 }), "1\u00A0glass");
  assert.equal(formatCleanPortion({ item: "Yellow Dal", grams: 150 }), "1\u00A0katori");
  assert.equal(formatCleanPortion({ item: "Curd", grams: 75 }), "½\u00A0katori");
  assert.equal(formatCleanPortion({ item: "Steamed Rice", grams: 225 }), "1½\u00A0katori");
  assert.equal(formatCleanPortion({ item: "Poha", grams: 300 }), "2\u00A0katori");
  assert.equal(formatCleanPortion({ item: "Mixed Nuts", grams: 40 }), "40\u00A0g");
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
  assert.equal(ok.newItem.dish, "Egg curry");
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
  assert.equal(missing.missing, "fromDish");
  assert.ok(Array.isArray(missing.planDishes));
});

test("Round 2 (0.5): unquantified food detection defaults dal to 1 katori in '2 roti and dal'", () => {
  assert.equal(hasExplicitAmountForItem("Chapati", "2 roti and dal"), true);
  assert.equal(hasExplicitAmountForItem("Yellow Dal", "2 roti and dal"), false);
  assert.equal(hasExplicitAmountForItem("Yellow Dal", "2 roti and 1.5 katori dal"), true);

  const normalized = normalizeUnquantifiedMealItems(
    [
      { item: "Chapati", count: 2, quantity: 2, unit: "pieces", grams: 80 },
      { item: "Yellow Dal", count: 1, quantity: 1.5, unit: "katori", grams: 225 }
    ],
    "2 roti and dal"
  );
  assert.equal(normalized[0].quantity, 2);
  assert.equal(normalized[1].quantity, 1);
  assert.equal(normalized[1].grams, 150);
  assert.equal(normalized[1].unit, "katori");
});

test("open_page resolves canonical page IDs and rejects removed gym/numbers/weight pages", () => {
  assert.equal(parseLocalCommand("Show my week").intent, "open_page");
  assert.equal(parseLocalCommand("Show my week").page, "week");
  assert.equal(parseLocalCommand("show my progress").page, "week");
  assert.equal(parseLocalCommand("open report card").page, "report");
  assert.equal(parseLocalCommand("open canteen prices").page, "canteen");
  assert.equal(parseLocalCommand("upload menu").page, "menu-upload");
  assert.equal(parseLocalCommand("open allergies").page, "allergies");
  assert.equal(parseLocalCommand("open favourites").page, "favourites");
  assert.equal(parseLocalCommand("open account").page, "account");
  assert.equal(parseLocalCommand("open wipe data page").page, "wipe");
  assert.equal(resolveCanonicalPage("report_card"), "report");
  assert.equal(resolveCanonicalPage("progress"), "week");
  assert.equal(resolveCanonicalPage("settings"), "more");
  assert.equal(resolveCanonicalPage("gym"), null);
  assert.equal(resolveCanonicalPage("numbers"), null);
  assert.equal(resolveCanonicalPage("weight"), null);
  assert.equal(resolveCanonicalPage("hevy"), null);
  assert.equal(resolveCanonicalPage("machine"), null);
  assert.equal(resolveCanonicalPage("workouts"), null);

  // Food questions must NOT trigger open_page
  assert.equal(parseLocalCommand("gym at 6, what should I eat?").intent, "log_meal");
  assert.equal(parseLocalCommand("do roti, dal aur thoda dahi").intent, "log_meal");
});

test("Round 2 (0.7): findMealsToDelete returns all matching lunches newest first", () => {
  const meals = [
    { id: "l1", dayKey: "2026-12-28", mealType: "lunch", timestamp: 100 },
    { id: "l2", dayKey: "2026-12-28", mealType: "lunch", timestamp: 300 },
    { id: "d1", dayKey: "2026-12-28", mealType: "dinner", timestamp: 500 }
  ];
  const found = findMealsToDelete({ meals, todayKey: "2026-12-28", day: "today", mealType: "lunch" });
  assert.deepEqual(found.map((m) => m.id), ["l2", "l1"]);
  assert.deepEqual(findMealsToDelete({ meals, todayKey: "2026-12-28", day: "tomorrow", mealType: "lunch" }), []);
});

test("Round 3 (A3): thoda/thoda sa/thodi/a little/half/aadha normalize to 0.5 serving in client router", () => {
  assert.equal(hasHalfServingForItem("Curd", "do roti, dal aur thoda dahi"), true);
  assert.equal(hasHalfServingForItem("Yellow Dal", "do roti, dal aur thoda dahi"), false);
  assert.equal(hasHalfServingForItem("Chapati", "do roti, dal aur thoda dahi"), false);
  assert.equal(hasHalfServingForItem("Curd", "thoda sa dahi"), true);
  assert.equal(hasHalfServingForItem("Tea", "thodi chai"), true);
  assert.equal(hasHalfServingForItem("Curd", "a little curd"), true);
  assert.equal(hasHalfServingForItem("Yellow Dal", "half dal"), true);
  assert.equal(hasHalfServingForItem("Curd", "aadha dahi"), true);
  assert.equal(hasHalfServingForItem("Yellow Dal", "1.5 katori dal"), false);

  const items = normalizeUnquantifiedMealItems(
    [
      { item: "Chapati", count: 2, quantity: 2, unit: "pieces", grams: 80 },
      { item: "Yellow Dal", quantity: 1.5, unit: "katori", grams: 225 },
      { item: "Curd", quantity: 1, unit: "katori", grams: 150 }
    ],
    "do roti, dal aur thoda dahi"
  );
  assert.equal(items[0].quantity, 2);
  assert.equal(items[0].grams, 80);
  assert.equal(items[1].quantity, 1);
  assert.equal(items[1].grams, 150);
  assert.equal(items[2].quantity, 0.5);
  assert.equal(items[2].grams, 75);
  assert.equal(formatCleanPortion(items[2]), "½\u00A0katori");
  assert.equal(formatCleanPortion({ item: "Chapati", unit: "pieces", quantity: 0.5, grams: 20 }), "½");
});

test("Round 3 (A2): resolvePlanSwap returns missing: 'plan' when tomorrow has no plan yet", () => {
  const res = resolvePlanSwap({
    plansByDate: {},
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29",
    fromDish: "paneer",
    toDish: "egg curry",
    day: "tomorrow"
  });
  assert.equal(res.ok, false);
  assert.equal(res.missing, "plan");
  assert.equal(res.targetDayKey, "2026-12-29");
});

test("Fault 1: dishMatchesNeedle and resolvePlanSwap search every meal when no meal is named", () => {
  assert.equal(dishMatchesNeedle("Paneer curry", "paneer"), true);
  assert.equal(dishMatchesNeedle("Paneer Butter Masala", "paneer"), true);
  assert.equal(dishMatchesNeedle("Chapati", "roti"), true);
  assert.equal(dishMatchesNeedle("Roti", "chapati"), true);
  assert.equal(dishMatchesNeedle("Chapati", "rotis"), true);

  const todayKey = "2026-12-28";
  const tomorrowKey = "2026-12-29";
  const singleMatchPlan = {
    dateKey: tomorrowKey,
    meals: {
      breakfast: [{ dish: "Poha", quantity: 1, unit: "katori", grams: 150, kcal: 210, protein: 4.5, carbs: 37.5, fat: 4.8 }],
      lunch: [{ dish: "Yellow Dal", quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9, carbs: 22.5, fat: 4.5 }],
      snacks: [{ dish: "Banana", quantity: 1, unit: "pieces", grams: 110, kcal: 99, protein: 1.2, carbs: 25.1, fat: 0.3 }],
      dinner: [{ dish: "Paneer curry", quantity: 1, unit: "katori", grams: 150, kcal: 323, protein: 11.3, carbs: 12.3, fat: 25.5 }]
    }
  };
  const todaySinglePlan = {
    ...singleMatchPlan,
    dateKey: todayKey
  };

  // Tomorrow: "paneer" finds "Paneer curry" in dinner even though lunch has no paneer
  const okTomorrow = resolvePlanSwap({
    plansByDate: { [tomorrowKey]: singleMatchPlan },
    todayKey,
    tomorrowKey,
    diet: "nonveg",
    fromDish: "paneer",
    toDish: "Egg Curry",
    day: "tomorrow",
    mealType: null,
    requireMenuMatch: false
  });
  assert.equal(okTomorrow.ok, true);
  assert.equal(okTomorrow.mealType, "dinner");
  assert.equal(okTomorrow.oldItem.dish, "Paneer curry");

  // Today: same rule
  const okToday = resolvePlanSwap({
    plansByDate: { [todayKey]: todaySinglePlan },
    todayKey,
    tomorrowKey,
    diet: "nonveg",
    fromDish: "paneer",
    toDish: "Egg Curry",
    day: "today",
    mealType: null,
    requireMenuMatch: false
  });
  assert.equal(okToday.ok, true);
  assert.equal(okToday.mealType, "dinner");
  assert.equal(okToday.oldItem.dish, "Paneer curry");

  // Two meals have paneer -> ask which
  const twoMealsPlan = {
    dateKey: tomorrowKey,
    meals: {
      breakfast: [{ dish: "Poha", quantity: 1, unit: "katori", grams: 150 }],
      lunch: [{ dish: "Paneer tikka", quantity: 1, unit: "katori", grams: 150 }],
      snacks: [],
      dinner: [{ dish: "Paneer curry", quantity: 1, unit: "katori", grams: 150 }]
    }
  };
  const ambigTomorrow = resolvePlanSwap({
    plansByDate: { [tomorrowKey]: twoMealsPlan },
    todayKey,
    tomorrowKey,
    diet: "nonveg",
    fromDish: "paneer",
    toDish: "Egg Curry",
    day: "tomorrow",
    mealType: null,
    requireMenuMatch: false
  });
  assert.equal(ambigTomorrow.ok, false);
  assert.equal(ambigTomorrow.ambiguous, "mealType");
  assert.deepEqual(
    ambigTomorrow.matchingMeals.map((m) => m.mealType),
    ["lunch", "dinner"]
  );

  const ambigToday = resolvePlanSwap({
    plansByDate: { [todayKey]: { ...twoMealsPlan, dateKey: todayKey } },
    todayKey,
    tomorrowKey,
    diet: "nonveg",
    fromDish: "paneer",
    toDish: "Egg Curry",
    day: "today",
    mealType: null,
    requireMenuMatch: false
  });
  assert.equal(ambigToday.ok, false);
  assert.equal(ambigToday.ambiguous, "mealType");
  assert.deepEqual(
    ambigToday.matchingMeals.map((m) => m.mealType),
    ["lunch", "dinner"]
  );

  // None has paneer -> say "Paneer isn't on tomorrow's plan." and list dishes from ALL meals
  const noPaneerPlan = {
    dateKey: tomorrowKey,
    meals: {
      breakfast: [{ dish: "Poha", quantity: 1, unit: "katori", grams: 150 }],
      lunch: [{ dish: "Yellow Dal", quantity: 1, unit: "katori", grams: 150 }],
      snacks: [{ dish: "Banana", quantity: 1, unit: "pieces", grams: 110 }],
      dinner: [{ dish: "Rajma", quantity: 1, unit: "katori", grams: 150 }]
    }
  };
  const missTomorrow = resolvePlanSwap({
    plansByDate: { [tomorrowKey]: noPaneerPlan },
    todayKey,
    tomorrowKey,
    diet: "nonveg",
    fromDish: "paneer",
    toDish: "Egg Curry",
    day: "tomorrow",
    mealType: null,
    requireMenuMatch: false
  });
  assert.equal(missTomorrow.ok, false);
  assert.equal(missTomorrow.missing, "fromDish");
  assert.equal(missTomorrow.mealType, null);
  assert.equal(missTomorrow.reason, "Paneer isn't on tomorrow's plan.");
  assert.deepEqual(missTomorrow.planDishes, ["Poha", "Yellow Dal", "Banana", "Rajma"]);
  assert.deepEqual(
    missTomorrow.planDishEntries,
    [
      { dish: "Poha", mealType: "breakfast" },
      { dish: "Yellow Dal", mealType: "lunch" },
      { dish: "Banana", mealType: "snacks" },
      { dish: "Rajma", mealType: "dinner" }
    ]
  );

  const missToday = resolvePlanSwap({
    plansByDate: { [todayKey]: { ...noPaneerPlan, dateKey: todayKey } },
    todayKey,
    tomorrowKey,
    diet: "nonveg",
    fromDish: "paneer",
    toDish: "Egg Curry",
    day: "today",
    mealType: null,
    requireMenuMatch: false
  });
  assert.equal(missToday.ok, false);
  assert.equal(missToday.missing, "fromDish");
  assert.equal(missToday.mealType, null);
  assert.equal(missToday.reason, "Paneer isn't on today's plan.");
  assert.deepEqual(missToday.planDishes, ["Poha", "Yellow Dal", "Banana", "Rajma"]);
});

test("Round 5: Devanagari meal/day detection, 8 PM contextual slot (item 37), exclusion filter, and weekday lookup", () => {
  assert.equal(detectMealType("मैंने नाश्ते में दो इडली और सांभर खाया"), "breakfast");
  assert.equal(detectMealType("दोपहर का खाना"), "lunch");
  assert.equal(detectMealType("रात का डिनर"), "dinner");
  assert.equal(detectDayToken("आज"), "today");
  assert.equal(detectDayToken("कल"), "tomorrow");
  assert.equal(detectDayToken("Wednesday"), "wednesday");

  // Item 37: NEVER file 8 PM or "samosa and chai" under breakfast
  const eightPm = new Date("2026-12-28T20:00:00");
  assert.equal(inferContextualMealType("samosa and chai", eightPm), "snacks");
  assert.equal(inferContextualMealType("2 chapati and dal", eightPm), "dinner");
  assert.equal(inferContextualMealType("मैंने नाश्ते में दो इडली और सांभर खाया", eightPm), "breakfast");

  // Exclusion parser
  assert.deepEqual(parseExclusionFilter("plan dinner without onion and garlic"), ["onion", "garlic"]);
  assert.deepEqual(parseExclusionFilter("bina pyaz aur lahsun"), ["onion", "garlic"]);
  assert.deepEqual(parseExclusionFilter("no paneer please"), ["paneer"]);

  // Weekday lookup ("lunch on Wednesday" from Mon 2026-12-28)
  assert.equal(resolveWeekdayToDayKey("wednesday", "2026-12-28"), "2026-12-30");
  assert.equal(resolveWeekdayToDayKey("wednesday", "2026-12-28", true), "2026-12-23");
  assert.equal(parseLocalCommand("lunch on Wednesday").intent, "open_page");
  assert.equal(parseLocalCommand("lunch on Wednesday").page, "day");
});
