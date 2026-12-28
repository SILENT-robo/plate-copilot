import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDoneSummary,
  buildMealMacroLines,
  buildMealSentence,
  classifyAllergyMenuDishes,
  enforcePlanLimits,
  formatDiffPortion,
  formatWaterToast,
  getShortDishButtonLabel,
  LONG_ADD_LIST_THRESHOLD,
  pickInitialMealType,
  rebalanceMealWithAddedDish,
  shouldLeadWithAddSuggestion,
  sortDishesProteinFirst
} from "../src/home/homeLogic.js";
import { getMaxPerMeal, MEAL_MAX_SHARE } from "../src/lib/portions.js";

const BANNED_GUILT_OR_BODY_RE =
  /\b(guilt|shame|cheat|bad|lazy|fail|failed|punish|burn off|weight|body|bodies|fat|skinny|thin|heavy|overweight|underweight|bmi|waist|stomach|belly|should not|shouldn't|must not|naughty|dirty|clean eating)\b/i;

test("pickInitialMealType picks next unlogged meal and returns breakfast when all 4 logged", () => {
  const morning = new Date("2026-12-28T08:30:00");
  const lunchTime = new Date("2026-12-28T13:00:00");
  const evening = new Date("2026-12-28T20:15:00");

  assert.equal(pickInitialMealType([], morning), "breakfast");
  assert.equal(pickInitialMealType([], lunchTime), "lunch");
  assert.equal(pickInitialMealType([], evening), "dinner");

  assert.equal(
    pickInitialMealType([{ mealType: "breakfast" }], morning),
    "lunch"
  );
  assert.equal(
    pickInitialMealType([{ mealType: "breakfast" }, { mealType: "lunch" }], lunchTime),
    "snacks"
  );
  assert.equal(
    pickInitialMealType(
      [{ mealType: "breakfast" }, { mealType: "lunch" }, { mealType: "snacks" }],
      morning
    ),
    "dinner"
  );

  // Dinner already logged at 8 PM stays on dinner (never wraps to breakfast)
  assert.equal(
    pickInitialMealType([{ mealType: "dinner" }], evening),
    "dinner"
  );

  // All 4 logged -> stays on dinner (NOT breakfast)
  assert.equal(
    pickInitialMealType(
      [
        { mealType: "breakfast" },
        { mealType: "lunch" },
        { mealType: "snacks" },
        { mealType: "dinner" }
      ],
      evening
    ),
    "dinner"
  );
});

test("buildMealSentence produces calm deterministic copy with zero guilt or body words", () => {
  const dinnerItems = [
    { dish: "Chapati", kcal: 360, protein: 12, carbs: 64, fat: 6 },
    { dish: "Paneer curry", kcal: 280, protein: 12, carbs: 10, fat: 18 },
    { dish: "Yellow dal", kcal: 165, protein: 9, carbs: 24, fat: 4 },
    { dish: "Curd", kcal: 90, protein: 5, carbs: 7, fat: 4 }
  ];

  const finishesTarget = buildMealSentence({
    mealType: "dinner",
    isLogged: false,
    mealItems: dinnerItems,
    dayTotals: { kcal: 1500, protein: 50, carbs: 200, fat: 30 },
    targets: { kcal: 2400, protein: 82, carbs: 350, fat: 70 },
    hasMenu: true
  });
  assert.equal(
    finishesTarget,
    "38\u00A0g protein, 105\u00A0g carbs, 32\u00A0g fat Left today: 32\u00A0g protein, 150\u00A0g carbs, 40\u00A0g fat"
  );
  assert.doesNotMatch(finishesTarget, /finishes today['’]s target|protein done for today/i);

  // Unlogged Snacks meal must NOT be added to "Today" when logged totals are 82/181/72
  const unloggedSnacks = buildMealMacroLines({
    mealType: "snacks",
    isLogged: false,
    mealItems: [{ dish: "Peanuts", kcal: 260, protein: 6, carbs: 32, fat: 12 }],
    dayMeals: [{ mealType: "lunch", items: [{ kcal: 1700, protein: 82, carbs: 181, fat: 72 }] }],
    targets: { kcal: 2600, protein: 82, carbs: 408, fat: 81 },
    hasMenu: true
  });
  assert.equal(unloggedSnacks.line1, "6\u00A0g protein, 32\u00A0g carbs, 12\u00A0g fat");
  assert.equal(unloggedSnacks.line2, "Left today: 0\u00A0g protein, 227\u00A0g carbs, 9\u00A0g fat");
  assert.equal(unloggedSnacks.line2Short, "Left: 0\u00A0g protein, 227\u00A0g carbs, 9\u00A0g fat");
  assert.equal(unloggedSnacks.daySummary.eaten.protein, 82);
  assert.equal(unloggedSnacks.daySummary.eaten.carbs, 181);
  assert.equal(unloggedSnacks.daySummary.eaten.fat, 72);

  // Over target counts logged food only
  const overTarget = buildMealMacroLines({
    mealType: "snacks",
    isLogged: false,
    mealItems: [{ dish: "Peanuts", kcal: 260, protein: 6, carbs: 32, fat: 12 }],
    dayMeals: [{ mealType: "lunch", items: [{ kcal: 2200, protein: 95, carbs: 310, fat: 70 }] }],
    targets: { kcal: 2600, protein: 82, carbs: 408, fat: 80 },
    hasMenu: true
  });
  assert.equal(overTarget.line2, "Today: 95 of 82\u00A0g protein, 310 of 408\u00A0g carbs, 70 of 80\u00A0g fat");

  const remaining = buildMealSentence({
    mealType: "lunch",
    isLogged: false,
    mealItems: [{ dish: "Yellow dal", kcal: 165, protein: 9, carbs: 24, fat: 4 }],
    dayTotals: { kcal: 400, protein: 15, carbs: 60, fat: 10 },
    targets: { kcal: 2200, protein: 80, carbs: 320, fat: 65 },
    hasMenu: true
  });
  assert.equal(
    remaining,
    "9\u00A0g protein, 24\u00A0g carbs, 4\u00A0g fat Left today: 65\u00A0g protein, 260\u00A0g carbs, 55\u00A0g fat"
  );

  const logged = buildMealSentence({
    mealType: "breakfast",
    isLogged: true,
    mealItems: [{ dish: "Poha", kcal: 280, protein: 6, carbs: 48, fat: 7 }],
    dayTotals: { kcal: 280, protein: 6, carbs: 48, fat: 7 },
    targets: { kcal: 2200, protein: 80, carbs: 320, fat: 65 },
    hasMenu: true
  });
  assert.equal(
    logged,
    "6\u00A0g protein, 48\u00A0g carbs, 7\u00A0g fat Left today: 74\u00A0g protein, 272\u00A0g carbs, 58\u00A0g fat"
  );

  const adjust = buildMealSentence({
    mealType: "dinner",
    isLogged: false,
    mealItems: dinnerItems,
    activeAdjust: {
      kindMessage: "Lunch was light, so dinner grew a little. You’ll end about 730 kcal under, and that’s fine for one day."
    },
    hasMenu: true
  });
  assert.equal(adjust, "Lunch was light, so dinner grew a little.");
  assert.doesNotMatch(adjust, /fine for one day|kcal under/i);
  assert.doesNotMatch(adjust, BANNED_GUILT_OR_BODY_RE);

  const tomorrow = buildMealSentence({
    isTomorrow: true,
    tomorrowTotals: { kcal: 2590, protein: 88, carbs: 360, fat: 76 },
    hasMenu: true
  });
  assert.equal(tomorrow, "2,590\u00A0kcal, 88\u00A0g protein, 360\u00A0g carbs, 76\u00A0g fat");

  const noMenu = buildMealSentence({ hasMenu: false });
  assert.equal(noMenu, "Add your mess menu to see what to take.");
  assert.doesNotMatch(noMenu, BANNED_GUILT_OR_BODY_RE);
});

test("buildDoneSummary is kind, actionable, and free of unactionable kcal reassurance or guilt/body words", () => {
  const over = buildDoneSummary({
    dayTotals: { kcal: 2620, protein: 107, carbs: 310, fat: 72 },
    targets: { kcal: 2400, protein: 82, carbs: 350, fat: 70 }
  });
  assert.equal(
    over,
    "2,620\u00A0kcal, 107\u00A0g protein, 310\u00A0g carbs, 72\u00A0g fat logged. Today: 107 of 82\u00A0g protein, 310 of 350\u00A0g carbs, 72 of 70\u00A0g fat."
  );
  assert.doesNotMatch(over, /doesn’t matter|that’s fine|under, that/i);

  const under = buildDoneSummary({
    dayTotals: { kcal: 1092, protein: 70, carbs: 140, fat: 28 },
    targets: { kcal: 2400, protein: 82, carbs: 350, fat: 70 }
  });
  assert.equal(
    under,
    "1,092\u00A0kcal, 70\u00A0g protein, 140\u00A0g carbs, 28\u00A0g fat logged. Left today: 12\u00A0g protein, 210\u00A0g carbs, 42\u00A0g fat."
  );
  assert.doesNotMatch(under, /doesn’t matter|that’s fine|kcal under/i);
});

test("rebalanceMealWithAddedDish swaps rice for one chapati cleanly", () => {
  const current = [
    { dish: "Chapati", unit: "pieces", quantity: 3, grams: 120, kcal: 360, protein: 12 },
    { dish: "Paneer Butter Masala", unit: "katori", quantity: 1, grams: 150, kcal: 323, protein: 11.3 },
    { dish: "Yellow Dal", unit: "katori", quantity: 1, grams: 150, kcal: 165, protein: 9 },
    { dish: "Curd", unit: "katori", quantity: 1, grams: 150, kcal: 90, protein: 5.3 }
  ];

  const result = rebalanceMealWithAddedDish({
    currentItems: current,
    addedDish: "Steamed Rice",
    mealType: "dinner",
    dailyTargetKcal: 2400
  });

  const chapati = result.items.find((i) => i.dish === "Chapati");
  const rice = result.items.find((i) => i.dish === "Steamed rice");
  assert.equal(chapati.quantity, 2);
  assert.equal(rice.quantity, 0.5);
  assert.equal(rice.unit, "katori");
  assert.equal(result.oldQuantities.chapati, 3);
  assert.equal(result.sentence, "One chapati off to make room for rice.");

  assert.equal(formatDiffPortion(chapati, { oldQty: result.oldQuantities.chapati }), "2, was 3");
  assert.equal(formatDiffPortion(rice, { isAdded: true }), "½\u00A0katori, added");

  const totalKcal = result.items.reduce((s, i) => s + i.kcal, 0);
  const cap = Math.round(2400 * MEAL_MAX_SHARE.dinner);
  assert.ok(totalKcal <= cap, `Expected ${totalKcal} <= ${cap}`);
});

test("rebalanceMealWithAddedDish enforces max_per_meal and MEAL_MAX_SHARE", () => {
  // Chapati starts above max_per_meal (6 > 4), Egg Curry starts above limit (3 > 1.5)
  const oversized = [
    { dish: "Chapati", unit: "pieces", quantity: 6, grams: 240, kcal: 720, protein: 24 },
    { dish: "Egg Curry", unit: "katori", quantity: 3, grams: 450, kcal: 698, protein: 42.8 }
  ];

  const result = rebalanceMealWithAddedDish({
    currentItems: oversized,
    addedDish: "Chapati",
    mealType: "snacks",
    dailyTargetKcal: 2000
  });

  for (const item of result.items) {
    const limit = getMaxPerMeal(item);
    assert.ok(
      item.quantity <= limit + 0.001,
      `Expected ${item.dish} qty ${item.quantity} <= limit ${limit}`
    );
  }

  // Verify snack cap (20% of 2000 = 400 kcal) is respected as far as minimums allow
  const snackCap = Math.round(2000 * MEAL_MAX_SHARE.snacks);
  const totalKcal = result.items.reduce((s, i) => s + i.kcal, 0);
  assert.ok(totalKcal <= snackCap, `Expected snacks total ${totalKcal} <= ${snackCap}`);
});

test("sortDishesProteinFirst, classifyAllergyMenuDishes, formatWaterToast, and labels work", () => {
  const sorted = sortDishesProteinFirst([
    { dish: "Curd", protein: 5 },
    { dish: "Paneer curry", protein: 12 },
    { dish: "Yellow dal", protein: 9 }
  ]);
  assert.deepEqual(
    sorted.map((d) => d.dish),
    ["Paneer curry", "Yellow dal", "Curd"]
  );

  const allergyGroups = classifyAllergyMenuDishes(
    ["Chapati", "Yellow dal", "Steamed rice", "Paneer Butter Masala", "Curd", "Mystery Gravy"],
    [{ dish: "Chapati" }, { dish: "Yellow dal" }, { dish: "Steamed rice" }],
    ["milk"]
  );
  assert.equal(allergyGroups.containsRows.length, 1);
  assert.equal(allergyGroups.containsRows[0].label, "Paneer butter masala, curd");
  assert.equal(allergyGroups.containsRows[0].reason, "Contain milk");
  assert.equal(allergyGroups.containsRows[0].dishesLabel, "Milk dishes");
  assert.equal(allergyGroups.unknownRows.length, 1);
  assert.equal(allergyGroups.unknownRows[0].label, "Mystery gravy");
  assert.equal(allergyGroups.unknownRows[0].reason, "Not sure what’s in it");

  // Peanut / Tree nut singular grammar + Hindi untouched
  const nutGroups = classifyAllergyMenuDishes(
    ["Poha", "पनीर करी", "Badam halwa"],
    [],
    ["peanut", "tree_nuts"]
  );
  const peanutRow = nutGroups.containsRows.find((r) => r.dishesLabel === "Peanut dishes");
  assert.ok(peanutRow);
  assert.equal(peanutRow.reason, "Contains peanut");
  assert.ok(nutGroups.unknownRows.some((r) => r.label.includes("पनीर करी")));

  assert.equal(
    formatWaterToast({ addedMl: 1000, totalMl: 2000 }),
    "1\u00A0litre added. 2\u00A0litres today."
  );
  assert.equal(formatDiffPortion({ dish: "Paneer curry", unit: "katori", quantity: 1.5 }, { oldQty: 1 }), "1½, was 1");
  assert.equal(formatDiffPortion({ dish: "Boiled egg", unit: "pieces", quantity: 2 }, { asTake: true }), "take 2");
  assert.equal(getShortDishButtonLabel("Boiled egg"), "I took the eggs");
  assert.equal(getShortDishButtonLabel("Yellow dal"), "I took the dal");
});

test("enforcePlanLimits clamps rice 2.5 katori to 2 katori and enforces per-dish and meal caps", () => {
  // Null / empty safety
  assert.deepEqual(enforcePlanLimits(null, 2400), {
    plan: null,
    changed: false,
    needsRegenerate: false
  });

  // Rice at 2.5 katori -> clamped to 2 katori, recomputed totals
  const oldPlan = {
    meals: {
      breakfast: [
        { dish: "Poha", unit: "katori", quantity: 1, grams: 150, kcal: 240, protein: 4.5, carbs: 42, fat: 6 }
      ],
      lunch: [
        { dish: "Steamed Rice", unit: "katori", quantity: 2.5, grams: 375, kcal: 488, protein: 10.1, carbs: 105, fat: 1.1 },
        { dish: "Yellow Dal", unit: "katori", quantity: 1, grams: 150, kcal: 165, protein: 9, carbs: 24, fat: 3.6 }
      ],
      snacks: [],
      dinner: [
        { dish: "Chapati", unit: "pieces", quantity: 6, grams: 240, kcal: 720, protein: 24, carbs: 120, fat: 12 },
        { dish: "Egg Curry", unit: "katori", quantity: 3, grams: 450, kcal: 698, protein: 42.8, carbs: 18, fat: 49.5 }
      ]
    }
  };

  const res = enforcePlanLimits(oldPlan, 2400);
  assert.equal(res.changed, true);

  const rice = res.plan.meals.lunch.find((i) => i.dish === "Steamed Rice");
  assert.equal(rice.quantity, 2);
  assert.equal(rice.grams, 300);

  const chapati = res.plan.meals.dinner.find((i) => i.dish === "Chapati");
  assert.ok(chapati.quantity <= getMaxPerMeal(chapati));

  const eggCurry = res.plan.meals.dinner.find((i) => i.dish === "Egg Curry");
  assert.ok(eggCurry.quantity <= getMaxPerMeal(eggCurry));

  // Verify dinner cap (40% of 2400 = 960 kcal)
  const dinnerCap = Math.round(2400 * MEAL_MAX_SHARE.dinner);
  assert.ok(res.plan.mealTotals.dinner.kcal <= dinnerCap, `expected ${res.plan.mealTotals.dinner.kcal} <= ${dinnerCap}`);

  // Verify overall totals equal sum of mealTotals
  const expectedKcal =
    res.plan.mealTotals.breakfast.kcal +
    res.plan.mealTotals.lunch.kcal +
    res.plan.mealTotals.snacks.kcal +
    res.plan.mealTotals.dinner.kcal;
  assert.equal(res.plan.totals.kcal, expectedKcal);
  assert.equal(res.needsRegenerate, false);

  // Re-running on already clamped plan returns changed: false
  const second = enforcePlanLimits(res.plan, 2400);
  assert.equal(second.changed, false);
  assert.equal(second.needsRegenerate, false);
});

test("enforcePlanLimits sets needsRegenerate when a meal cannot fit inside its calorie cap at minimums", () => {
  const impossible = {
    meals: {
      breakfast: [],
      lunch: [],
      snacks: [
        { dish: "Paneer Butter Masala", unit: "katori", quantity: 1, grams: 150, kcal: 323, protein: 11.3 },
        { dish: "Chapati", unit: "pieces", quantity: 2, grams: 80, kcal: 240, protein: 8 },
        { dish: "Curd", unit: "katori", quantity: 1, grams: 150, kcal: 90, protein: 5.3 }
      ],
      dinner: []
    }
  };
  // Snacks cap for 1500 kcal target = 300 kcal; even at minimum servings this exceeds 300
  const res = enforcePlanLimits(impossible, 1500);
  assert.equal(res.changed, true);
  assert.equal(res.needsRegenerate, true);
});

test("shouldLeadWithAddSuggestion puts suggestion first only when logged dish list is long", () => {
  assert.equal(LONG_ADD_LIST_THRESHOLD, 3);
  assert.equal(shouldLeadWithAddSuggestion(null), false);
  assert.equal(shouldLeadWithAddSuggestion([]), false);
  // Add.html has 2 logged dishes -> keep storyboard order (logged dishes then suggestion)
  assert.equal(shouldLeadWithAddSuggestion([{ dish: "Poha" }, { dish: "Tea" }]), false);
  assert.equal(
    shouldLeadWithAddSuggestion([{ dish: "Poha" }, { dish: "Tea" }, { dish: "Curd" }]),
    false
  );
  // 4+ logged dishes -> suggestion moves first so it is never hidden under action buttons
  assert.equal(
    shouldLeadWithAddSuggestion([
      { dish: "Chapati" },
      { dish: "Rice" },
      { dish: "Dal" },
      { dish: "Aloo Gobi" }
    ]),
    true
  );
  assert.equal(
    shouldLeadWithAddSuggestion([
      { dish: "Chapati" },
      { dish: "Rice" },
      { dish: "Dal" },
      { dish: "Aloo Gobi" },
      { dish: "Curd" },
      { dish: "Salad" }
    ]),
    true
  );
});

test("Round 4 (E21 & E17/E18): truthful macro sentence when day target is met/exceeded, and joined-dish/0-katori repair", () => {
  const loggedAfterDinner = buildMealSentence({
    mealType: "breakfast",
    isLogged: true,
    mealItems: [{ dish: "Boiled Egg", kcal: 210, protein: 15, carbs: 1, fat: 15 }],
    dayTotals: { kcal: 2300, protein: 107, carbs: 260, fat: 70 },
    targets: { kcal: 2400, protein: 82, carbs: 350, fat: 70 },
    hasMenu: true
  });
  assert.equal(
    loggedAfterDinner,
    "15\u00A0g protein, 1\u00A0g carbs, 15\u00A0g fat Today: 107 of 82\u00A0g protein, 260 of 350\u00A0g carbs, 70 of 70\u00A0g fat"
  );

  const exactAtTarget = buildMealSentence({
    mealType: "dinner",
    isLogged: true,
    mealItems: [{ dish: "Paneer curry", kcal: 300, protein: 20, carbs: 10, fat: 20 }],
    dayTotals: { kcal: 2200, protein: 82, carbs: 300, fat: 60 },
    targets: { kcal: 2400, protein: 82, carbs: 350, fat: 70 },
    hasMenu: true
  });
  assert.equal(
    exactAtTarget,
    "20\u00A0g protein, 10\u00A0g carbs, 20\u00A0g fat Left today: 0\u00A0g protein, 50\u00A0g carbs, 10\u00A0g fat"
  );

  const joinedPlan = {
    meals: {
      breakfast: [{ dish: "Butter & mix jam", unit: "katori", quantity: 0.1, grams: 15, kcal: 60, protein: 0.1 }],
      lunch: [{ dish: "Plain curd, imli & mint chutney", unit: "katori", quantity: 1, grams: 150, kcal: 100, protein: 3.5 }],
      snacks: [{ dish: "Fryums", unit: "handful", quantity: 1, grams: 15, kcal: 69, protein: 0.6 }],
      dinner: [{ dish: "Yellow Dal", unit: "katori", quantity: 0, grams: 0, kcal: 0, protein: 0 }]
    }
  };
  const repaired = enforcePlanLimits(joinedPlan, 2400);
  assert.equal(repaired.changed, true);
  assert.deepEqual(
    repaired.plan.meals.breakfast.map((i) => i.dish),
    ["Butter", "Mix jam"]
  );
  assert.equal(repaired.plan.meals.breakfast[0].unit, "tablespoon");
  assert.equal(repaired.plan.meals.breakfast[1].unit, "tablespoon");
  assert.deepEqual(
    repaired.plan.meals.lunch.map((i) => i.dish),
    ["Plain curd", "Imli chutney", "Mint chutney"]
  );
  assert.equal(repaired.plan.meals.dinner[0].quantity, 0.5);
  assert.equal(repaired.plan.meals.dinner[0].grams, 75);
});

test("Round 5: HomeView wiring, diet/allergy/dislike filtering, canteen extras, skips, draft replacement, tomorrow & past day", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const homeLogic = await import("../src/home/homeLogic.js");
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const homeViewSrc = fs.readFileSync(path.resolve(__dirname, "../src/home/HomeView.jsx"), "utf8");
  const homeCssSrc = fs.readFileSync(path.resolve(__dirname, "../src/home/home.css"), "utf8");

  // Item 1: line 2 stays 13px at 360px+ with no 12px/11px overrides (only <= 340px allowed)
  const subRulesWithout340 = homeCssSrc.replace(/@media\s*\(max-width:\s*340px\)\s*\{[\s\S]*?\n\}/g, "");
  assert.doesNotMatch(subRulesWithout340, /\.pc-home-macro-sub(?:--over)?\s*\{[^}]*font-size:\s*(?:11|12)(?:\.\d+)?px/);
  assert.match(homeViewSrc, /line2Short/);

  // Item 25: strip unactionable calorie reassurance lines
  assert.equal(typeof homeLogic.stripUnactionableReassurance, "function");
  assert.equal(homeLogic.stripUnactionableReassurance("1,308 kcal under, that's fine."), "");
  assert.equal(
    homeLogic.stripUnactionableReassurance("Lunch was light, so dinner grew a little. You’ll end about 730 kcal under, and that’s fine for one day."),
    "Lunch was light, so dinner grew a little."
  );

  // Item 37: infer meal slot from text and clock (never breakfast at 8 PM)
  assert.equal(typeof homeLogic.inferMealSlotFromTextAndClock, "function");
  const eightPm = new Date("2026-12-28T20:15:00");
  assert.equal(homeLogic.inferMealSlotFromTextAndClock("samosa and chai", eightPm), "snacks");
  assert.equal(homeLogic.inferMealSlotFromTextAndClock("dal roti", eightPm), "dinner");
  assert.equal(homeLogic.inferMealSlotFromTextAndClock("मैंने नाश्ते में दो इडली खाया", eightPm), "breakfast");

  // Item 13: egg diet NEVER shows chicken or nonveg
  assert.equal(typeof homeLogic.filterDishesByPreferences, "function");
  const menuDay = {
    meals: {
      dinner: [
        { dish: "Chicken Curry", type: "nonveg" },
        { dish: "Boiled Egg", type: "egg" },
        { dish: "Yellow Dal", type: "veg" },
        { dish: "Poha", type: "veg" },
        { dish: "Paneer Curry", type: "veg" },
        { dish: "Mystery Sabzi", type: "veg" }
      ]
    }
  };
  const filteredEgg = homeLogic.filterDishesByPreferences(
    ["Chicken Curry", "Boiled Egg", "Yellow Dal", "Poha", "Paneer Curry", "Mystery Sabzi"],
    { diet: "egg", allergies: ["milk"], dislikes: ["poha"], menuDay }
  );
  assert.deepEqual(filteredEgg, ["Boiled Egg", "Yellow Dal"]);

  // Item 12: canteen extras separated from "I ate this"
  assert.equal(typeof homeLogic.resolveCanteenExtrasForMeal, "function");
  const extras = homeLogic.resolveCanteenExtrasForMeal(
    {
      canteenAddOns: [
        { name: "Boiled egg", meal: "dinner", priceRupees: 15, quantity: 2, unit: "pieces" },
        { name: "Chicken Roll", meal: "dinner", priceRupees: 60, quantity: 1, unit: "pieces" },
        { name: "Curd", meal: "lunch", priceRupees: 20, quantity: 1, unit: "katori" }
      ]
    },
    "dinner",
    null,
    { diet: "egg", allergies: [], dislikes: [], menuDay }
  );
  assert.equal(extras.length, 1);
  assert.equal(extras[0].name, "Boiled egg");
  assert.equal(extras[0].priceRupees, 15);

  // Item 31: skip badge text
  assert.equal(typeof homeLogic.formatSkipBadgeText, "function");
  assert.equal(homeLogic.formatSkipBadgeText({ reason: "mess_closed" }), "Mess closed");
  assert.equal(homeLogic.formatSkipBadgeText({ reason: "skipped" }), "Skipped");

  // HomeView source checks for Round 5 props & UI requirements
  assert.match(homeViewSrc, /Change plan/);
  assert.match(homeViewSrc, /Back to today/);
  assert.match(homeViewSrc, /isPastDay/);
  assert.match(homeViewSrc, /onAddCanteenExtra/);
  assert.match(homeViewSrc, /menuPlanNeedsRefresh/);
  assert.match(homeViewSrc, /Plan again/);
  assert.match(homeViewSrc, /Set your daily target/);
  assert.match(homeViewSrc, /onOpenYou/);
  assert.match(homeViewSrc, /Didn’t eat/);
  assert.match(homeViewSrc, /skippedMeals/);
  assert.match(homeViewSrc, /onSkipMeal/);
  assert.match(homeViewSrc, /onUndoSkipMeal/);
  assert.match(homeViewSrc, /sameAsLastCandidate/);
  assert.match(homeViewSrc, /onRepeatLastMeal/);
  assert.match(homeViewSrc, /hasWaitingDraft/);
  assert.match(homeViewSrc, /!(?:isFutureDay|isTomorrow)\s*&&\s*!isPastDay\s*&&\s*onAddCanteenExtra/);

  // Item 25: wrapping for long dish names at 320px
  assert.match(homeCssSrc, /overflow-wrap:\s*anywhere/);
});

test("Round 6: HomeView Ate outside link, recent-first 12 defaults, and flat picker styles", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const homeLogic = await import("../src/home/homeLogic.js");
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const homeViewSrc = fs.readFileSync(path.resolve(__dirname, "../src/home/HomeView.jsx"), "utf8");
  const homeCssSrc = fs.readFileSync(path.resolve(__dirname, "../src/home/home.css"), "utf8");

  assert.equal(homeLogic.ATE_OUTSIDE_CHOICES.length, 12);
  const choices = homeLogic.getAteOutsideChoices(["Paneer roll", "Dosa"]);
  assert.equal(choices[0], "Paneer roll");
  assert.equal(choices[1], "Dosa");
  assert.equal(choices.filter((c) => c === "Dosa").length, 1);

  assert.match(homeViewSrc, /recentOutsideFoods = \[\]/);
  assert.match(homeViewSrc, /onStartOutsideLog/);
  assert.match(homeViewSrc, /Ate outside/);
  assert.match(homeViewSrc, /getAteOutsideChoices/);

  assert.match(homeCssSrc, /\.pc-home-outside-btn\s*\{/);
  assert.doesNotMatch(homeCssSrc, /linear-gradient|radial-gradient/i);
  assert.doesNotMatch(homeCssSrc, /box-shadow\s*:(?!\s*none)/i);
});
