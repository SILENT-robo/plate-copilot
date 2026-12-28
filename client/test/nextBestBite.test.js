import test from "node:test";
import assert from "node:assert/strict";
import { computeNextBestBite, formatNextBestBiteText, lookupTypicalDish } from "../src/lib/nextBestBite.js";

function makeMenu(lunchDishes) {
  return {
    uploadedAt: 1000,
    days: [
      {
        day: "monday",
        meals: {
          breakfast: [{ id: "b1", dish: "Poha", type: "veg" }],
          lunch: lunchDishes,
          snacks: [{ id: "s1", dish: "Tea", type: "veg" }],
          dinner: [{ id: "d1", dish: "Chapati", type: "veg" }]
        }
      }
    ]
  };
}

function makeMeal(items, overrides = {}) {
  return {
    id: "meal-1",
    mealType: "lunch",
    dayKey: "2026-12-28", // Monday
    timestamp: new Date(2026, 11, 28, 13, 0).getTime(),
    items,
    ...overrides
  };
}

test("computeNextBestBite suggests highest-protein menu dish not on plate and formats cleanly", () => {
  const menu = makeMenu([
    { id: "l1", dish: "Steamed Rice", type: "veg" },
    { id: "l2", dish: "Yellow Dal", type: "veg" },
    { id: "l3", dish: "Aloo Gobi", type: "veg" }
  ]);
  const meal = makeMeal([
    { id: "i1", item: "Steamed Rice", kcal: 260, protein: 5 }
  ]);

  const suggestion = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2200, protein: 80 },
    diet: "veg"
  });

  assert.ok(suggestion);
  assert.equal(suggestion.dish, "Yellow Dal");
  assert.equal(suggestion.unit, "katori");
  assert.equal(suggestion.kcal, 165);
  assert.equal(suggestion.protein, 9);
  assert.equal(
    suggestion.text,
    "Add 1 katori of Yellow Dal: about 9 g protein, 165 kcal"
  );
  assert.equal(suggestion.itemPayload.item, "Yellow Dal");
  assert.equal(suggestion.itemPayload.nutritionSource, "typical-value");

  assert.equal(
    formatNextBestBiteText({ dish: "dal", quantity: 1, unit: "katori", protein: 10, kcal: 165 }),
    "Add 1 katori of dal: about 10 g protein, 165 kcal"
  );
});

test("computeNextBestBite excludes dishes violating diet", () => {
  const menu = makeMenu([
    { id: "l1", dish: "Steamed Rice", type: "veg" },
    { id: "l2", dish: "Chicken Curry", type: "nonveg" },
    { id: "l3", dish: "Egg Curry", type: "egg" },
    { id: "l4", dish: "Mystery Curry", type: "unknown" },
    { id: "l5", dish: "Yellow Dal", type: "veg" }
  ]);
  const meal = makeMeal([{ id: "i1", item: "Steamed Rice", kcal: 260, protein: 5 }]);

  // Veg user skips nonveg, egg, and unknown -> picks Yellow Dal
  const vegPick = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2200, protein: 80 },
    diet: "veg"
  });
  assert.equal(vegPick.dish, "Yellow Dal");

  // Egg user skips nonveg & unknown, can get Egg Curry (14.3g protein vs 9g)
  const eggPick = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2200, protein: 80 },
    diet: "egg"
  });
  assert.equal(eggPick.dish, "Egg Curry");

  // Non-veg user can get Chicken Curry (22.5g protein)
  const nonVegPick = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2200, protein: 80 },
    diet: "nonveg"
  });
  assert.equal(nonVegPick.dish, "Chicken Curry");
});

test("computeNextBestBite excludes dishes matching user allergies", () => {
  const menu = makeMenu([
    { id: "l1", dish: "Steamed Rice", type: "veg" },
    { id: "l2", dish: "Paneer Tikka", type: "veg" }, // contains milk (19.5g protein)
    { id: "l3", dish: "Rajma", type: "veg" } // no milk (9.8g protein)
  ]);
  const meal = makeMeal([{ id: "i1", item: "Steamed Rice", kcal: 260, protein: 5 }]);

  const withMilkAllergy = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2200, protein: 80 },
    diet: "veg",
    preferences: { allergies: ["milk"], dislikes: [] }
  });

  assert.ok(withMilkAllergy);
  assert.equal(withMilkAllergy.dish, "Rajma");
});

test("computeNextBestBite excludes unknown dishes not in table when user has any allergy", () => {
  const menu = makeMenu([
    { id: "l1", dish: "Steamed Rice", type: "veg" },
    {
      id: "l2",
      dish: "Hostel Special Mystery Gravy",
      type: "veg",
      per100g: { kcal: 150, protein: 16, carbs: 10, fat: 5 },
      defaultUnit: "katori",
      defaultGrams: 150
    },
    { id: "l3", dish: "Yellow Dal", type: "veg" }
  ]);
  const meal = makeMeal([{ id: "i1", item: "Steamed Rice", kcal: 260, protein: 5 }]);

  // Without allergies, explicit per100g unknown dish could be picked
  const noAllergyPick = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2200, protein: 80 },
    diet: "veg",
    preferences: { allergies: [], dislikes: [] }
  });
  assert.equal(noAllergyPick.dish, "Hostel Special Mystery Gravy");

  // With ANY allergy (e.g. sesame), unknown dish is excluded -> falls back to Yellow Dal
  const withSesameAllergy = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2200, protein: 80 },
    diet: "veg",
    preferences: { allergies: ["sesame"], dislikes: [] }
  });
  assert.equal(withSesameAllergy.dish, "Yellow Dal");
});

test("computeNextBestBite excludes disliked dishes and dishes already on the plate", () => {
  const menu = makeMenu([
    { id: "l1", dish: "Yellow Dal", type: "veg" },
    { id: "l2", dish: "Soya Chunks Curry", type: "veg" },
    { id: "l3", dish: "Rajma", type: "veg" },
    { id: "l4", dish: "Curd", type: "veg" }
  ]);
  // "Dal Tadka" is an alias for Yellow Dal, so Yellow Dal is already on the plate!
  const meal = makeMeal([{ id: "i1", item: "Dal Tadka", kcal: 165, protein: 9 }]);

  const suggestion = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2200, protein: 80 },
    diet: "veg",
    preferences: { allergies: [], dislikes: ["soya", "rajma"] }
  });

  assert.ok(suggestion);
  assert.equal(suggestion.dish, "Curd");
});

test("computeNextBestBite respects remaining calorie cap and returns null when on/over target, dismissed, or missing menu", () => {
  const menu = makeMenu([
    { id: "l1", dish: "Steamed Rice", type: "veg" },
    { id: "l2", dish: "Paneer Butter Masala", type: "veg" }, // 323 kcal
    { id: "l3", dish: "Curd", type: "veg" } // 90 kcal
  ]);
  // Remaining kcal = 2000 - 1850 = 150 -> Paneer Butter Masala (323 kcal) exceeds cap, Curd (90 kcal) fits!
  const meal = makeMeal([{ id: "i1", item: "Steamed Rice", kcal: 1850, protein: 40 }]);

  const capped = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2000, protein: 80 },
    diet: "veg"
  });
  assert.equal(capped.dish, "Curd");

  // Remaining kcal = 50 -> nothing fits without passing calorie target
  const tooTight = computeNextBestBite({
    meal: makeMeal([{ id: "i1", item: "Steamed Rice", kcal: 1950, protein: 40 }]),
    menu,
    targets: { kcal: 2000, protein: 80 },
    diet: "veg"
  });
  assert.equal(tooTight, null);

  // Already on/over protein target -> null
  const proteinMet = computeNextBestBite({
    meal: makeMeal([{ id: "i1", item: "Steamed Rice", kcal: 1200, protein: 80 }]),
    menu,
    targets: { kcal: 2000, protein: 80 },
    diet: "veg"
  });
  assert.equal(proteinMet, null);

  // Dismissed ("Not now") for this meal -> null
  const dismissed = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2000, protein: 80 },
    diet: "veg",
    dismissedIds: ["meal-1"]
  });
  assert.equal(dismissed, null);

  // Missing menu -> null
  const noMenu = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu: null,
    targets: { kcal: 2000, protein: 80 },
    diet: "veg"
  });
  assert.equal(noMenu, null);
});

test("lookupTypicalDish reads canonical values directly from data/dishesTable.js", () => {
  const chapati = lookupTypicalDish("roti");
  assert.ok(chapati);
  assert.equal(chapati.dish, "Chapati");
  assert.equal(chapati.unit, "pieces");
  assert.equal(chapati.gramsPerUnit, 40);
  assert.equal(chapati.defaultGrams, 40);
  assert.equal(chapati.maxPerMeal, 4);

  const eggCurry = lookupTypicalDish("Egg Curry");
  assert.equal(eggCurry.maxPerMeal, 1.5);
  assert.equal(eggCurry.gramsPerUnit, 150);
});
