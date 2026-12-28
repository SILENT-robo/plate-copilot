import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDoneSummary,
  buildMealSentence,
  classifyAllergyMenuDishes,
  formatDiffPortion,
  formatWaterToast,
  getShortDishButtonLabel,
  pickInitialMealType,
  rebalanceMealWithAddedDish,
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

  // Dinner already logged at 8 PM wraps around to earliest unlogged meal
  assert.equal(
    pickInitialMealType([{ mealType: "dinner" }], evening),
    "breakfast"
  );

  // All 4 logged -> breakfast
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
    "breakfast"
  );
});

test("buildMealSentence produces calm deterministic copy with zero guilt or body words", () => {
  const dinnerItems = [
    { dish: "Chapati", kcal: 360, protein: 12 },
    { dish: "Paneer curry", kcal: 280, protein: 12 },
    { dish: "Yellow dal", kcal: 165, protein: 9 },
    { dish: "Curd", kcal: 90, protein: 5 }
  ];

  const finishesTarget = buildMealSentence({
    mealType: "dinner",
    isLogged: false,
    mealItems: dinnerItems,
    dayTotals: { kcal: 1500, protein: 50 },
    targets: { kcal: 2400, protein: 82 },
    hasMenu: true
  });
  assert.match(finishesTarget, /38 g protein\. That finishes today’s target\./);
  assert.doesNotMatch(finishesTarget, BANNED_GUILT_OR_BODY_RE);

  const remaining = buildMealSentence({
    mealType: "lunch",
    isLogged: false,
    mealItems: [{ dish: "Yellow dal", kcal: 165, protein: 9 }],
    dayTotals: { kcal: 400, protein: 15 },
    targets: { kcal: 2200, protein: 80 },
    hasMenu: true
  });
  assert.equal(remaining, "9 g protein. 56 g left for today.");
  assert.doesNotMatch(remaining, BANNED_GUILT_OR_BODY_RE);

  const logged = buildMealSentence({
    mealType: "breakfast",
    isLogged: true,
    mealItems: [{ dish: "Poha", kcal: 280, protein: 6 }],
    dayTotals: { kcal: 280, protein: 6 },
    targets: { kcal: 2200, protein: 80 },
    hasMenu: true
  });
  assert.equal(logged, "6 g protein logged. 74 g left for today.");
  assert.doesNotMatch(logged, BANNED_GUILT_OR_BODY_RE);

  const adjust = buildMealSentence({
    mealType: "dinner",
    isLogged: false,
    mealItems: dinnerItems,
    activeAdjust: {
      kindMessage: "Lunch was light, so dinner grew a little. You’ll end about 730 kcal under, and that’s fine for one day."
    },
    hasMenu: true
  });
  assert.match(adjust, /fine for one day/);
  assert.doesNotMatch(adjust, BANNED_GUILT_OR_BODY_RE);

  const tomorrow = buildMealSentence({
    isTomorrow: true,
    tomorrowTotals: { kcal: 2590, protein: 88 },
    hasMenu: true
  });
  assert.equal(tomorrow, "Tomorrow comes to 2,590 kcal and 88 g protein.");
  assert.doesNotMatch(tomorrow, BANNED_GUILT_OR_BODY_RE);

  const noMenu = buildMealSentence({ hasMenu: false });
  assert.equal(noMenu, "Add your mess menu to see what to take.");
  assert.doesNotMatch(noMenu, BANNED_GUILT_OR_BODY_RE);
});

test("buildDoneSummary is kind and free of guilt or body words", () => {
  const over = buildDoneSummary({
    dayTotals: { kcal: 2620, protein: 107 },
    targets: { kcal: 2400, protein: 82 }
  });
  assert.equal(
    over,
    "107 g protein, over your 82. Calories went 220 over, which doesn’t matter for one day."
  );
  assert.doesNotMatch(over, BANNED_GUILT_OR_BODY_RE);

  const under = buildDoneSummary({
    dayTotals: { kcal: 1900, protein: 70 },
    targets: { kcal: 2400, protein: 82 }
  });
  assert.equal(
    under,
    "70 g protein of 82. Calories ended 500 under, which doesn’t matter for one day."
  );
  assert.doesNotMatch(under, BANNED_GUILT_OR_BODY_RE);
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
  const rice = result.items.find((i) => i.dish === "Steamed Rice");
  assert.equal(chapati.quantity, 2);
  assert.equal(rice.quantity, 0.5);
  assert.equal(rice.unit, "katori");
  assert.equal(result.oldQuantities.chapati, 3);
  assert.equal(result.sentence, "One chapati off to make room for rice.");

  assert.equal(formatDiffPortion(chapati, { oldQty: result.oldQuantities.chapati }), "2, was 3");
  assert.equal(formatDiffPortion(rice, { isAdded: true }), "½ katori, added");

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
  assert.equal(allergyGroups.containsRows[0].label, "Paneer Butter Masala, curd");
  assert.equal(allergyGroups.containsRows[0].reason, "Contain milk");
  assert.equal(allergyGroups.unknownRows.length, 1);
  assert.equal(allergyGroups.unknownRows[0].label, "Mystery Gravy");
  assert.equal(allergyGroups.unknownRows[0].reason, "Not sure what’s in it");

  assert.equal(
    formatWaterToast({ addedMl: 1000, totalMl: 2000 }),
    "1 litre added. 2 litres today."
  );
  assert.equal(formatDiffPortion({ dish: "Paneer curry", unit: "katori", quantity: 1.5 }, { oldQty: 1 }), "1½, was 1");
  assert.equal(formatDiffPortion({ dish: "Boiled egg", unit: "pieces", quantity: 2 }, { asTake: true }), "take 2");
  assert.equal(getShortDishButtonLabel("Boiled egg"), "I took the eggs");
  assert.equal(getShortDishButtonLabel("Yellow dal"), "I took the dal");
});
