import test from "node:test";
import assert from "node:assert/strict";
import { findDishSpec } from "../../data/dishesTable.js";
import { createStorage, STORAGE_KEY, STORAGE_VERSION } from "../src/lib/storage.js";
import { enforcePlanLimits, formatDiffPortion } from "../src/home/homeLogic.js";
import { rebalanceMealWithAddedDish } from "../src/home/homeSwap.js";
import { formatCleanPortion, resolvePlanSwap } from "../src/lib/commandRouter.js";
import { buildMealFromPlan, cloneMealForDay } from "../src/lib/quickLog.js";
import { validateProposedAction } from "../src/agent/actionValidator.js";
import { formatPhotoPortion, normalizePhotoItemForDisplay } from "../src/photo/labelBoxes.js";
import { formatCheckLogPortion } from "../src/photo/checkLogLogic.js";
import { formatStoryPortion } from "../src/lib/portions.js";

function round1(value) {
  return Math.round(value * 10) / 10;
}

function makeMemoryBackend(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    }
  };
}

function makeSavedStateWithPlatePlan() {
  return {
    version: STORAGE_VERSION,
    ageConfirmed: true,
    setupDismissed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    profile: null,
    menu: null,
    canteen: null,
    plansByDate: {
      "2026-12-28": {
        dateKey: "2026-12-28",
        meals: {
          breakfast: [
            { dish: "Chole Bhature", unit: "plate", quantity: 1, grams: 350, kcal: 945, protein: 24.5, carbs: 119, fat: 40.3, per100g: findDishSpec("Chole Bhature").per100g },
            { dish: "French Fries", unit: "plate", quantity: 1, grams: 100, kcal: 295, protein: 3.5, carbs: 38, fat: 14.5, per100g: findDishSpec("French Fries").per100g }
          ],
          lunch: [
            { dish: "Jeera Rice", unit: "plate", quantity: 0.5, grams: 125, kcal: 206, protein: 4, carbs: 36.3, fat: 5, per100g: findDishSpec("Jeera Rice").per100g },
            { dish: "Rajma", unit: "plate", quantity: 0.5, grams: 125, kcal: 169, protein: 8.1, carbs: 23.1, fat: 4.8, per100g: findDishSpec("Rajma").per100g },
            { dish: "Yellow Dal", unit: "plate", quantity: 1, grams: 250, kcal: 275, protein: 15, carbs: 37.5, fat: 7.5, per100g: findDishSpec("Yellow Dal").per100g },
            { dish: "Curd", unit: "plate", quantity: 0.5, grams: 75, kcal: 45, protein: 2.6, carbs: 3.5, fat: 2.3, per100g: findDishSpec("Curd").per100g },
            { dish: "Chapati", unit: "plate", quantity: 0.5, grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3, per100g: findDishSpec("Chapati").per100g },
            { dish: "Malabar Veg Curry", unit: "plate", quantity: 0.5, grams: 125, kcal: 175, protein: 6.3, carbs: 15, fat: 10, per100g: { kcal: 140, protein: 5, carbs: 12, fat: 8 } }
          ],
          snacks: [],
          dinner: []
        },
        canteenAddOns: [],
        mealTotals: { breakfast: { kcal: 1240, protein: 28, carbs: 157, fat: 54.8 }, lunch: { kcal: 1230, protein: 48, carbs: 179.4, fat: 34.9 }, snacks: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, dinner: { kcal: 0, protein: 0, carbs: 0, fat: 0 } },
        totals: { kcal: 2470, protein: 76, carbs: 336.4, fat: 89.7 }
      }
    },
    waterByDate: {},
    skippedMealsByDate: {},
    preferences: { allergies: [], dislikes: [] },
    favourites: [],
    meals: []
  };
}

test("storage.loadState repairs saved plans using plate for non-plate dishes and keeps Chole Bhature/French Fries as plate", () => {
  const backend = makeMemoryBackend({ [STORAGE_KEY]: JSON.stringify(makeSavedStateWithPlatePlan()) });
  const { state } = createStorage(backend).loadState();
  const plan = state.plansByDate["2026-12-28"];

  const [cb, fries] = plan.meals.breakfast;
  assert.equal(cb.unit, "plate");
  assert.equal(cb.quantity, 1);
  assert.equal(cb.grams, 350);
  assert.equal(fries.unit, "plate");
  assert.equal(fries.quantity, 1);
  assert.equal(fries.grams, 100);

  const [rice, rajma, dal, curd, chapati, curry] = plan.meals.lunch;
  assert.deepEqual(
    { unit: rice.unit, quantity: rice.quantity, grams: rice.grams, kcal: rice.kcal, protein: rice.protein, carbs: rice.carbs, fat: rice.fat },
    { unit: "katori", quantity: 1, grams: 150, kcal: 248, protein: 4.8, carbs: 43.5, fat: 6 }
  );
  assert.deepEqual(
    { unit: rajma.unit, quantity: rajma.quantity, grams: rajma.grams, kcal: rajma.kcal, protein: rajma.protein, carbs: rajma.carbs, fat: rajma.fat },
    { unit: "katori", quantity: 1, grams: 150, kcal: 203, protein: 9.8, carbs: 27.8, fat: 5.7 }
  );
  assert.deepEqual(
    { unit: dal.unit, quantity: dal.quantity, grams: dal.grams, kcal: dal.kcal, protein: dal.protein, carbs: dal.carbs, fat: dal.fat },
    { unit: "katori", quantity: 1.5, grams: 225, kcal: 248, protein: 13.5, carbs: 33.8, fat: 6.8 }
  );
  assert.deepEqual(
    { unit: curd.unit, quantity: curd.quantity, grams: curd.grams, kcal: curd.kcal, protein: curd.protein, carbs: curd.carbs, fat: curd.fat },
    { unit: "katori", quantity: 0.5, grams: 75, kcal: 45, protein: 2.6, carbs: 3.5, fat: 2.3 }
  );
  assert.deepEqual(
    { unit: chapati.unit, quantity: chapati.quantity, grams: chapati.grams, kcal: chapati.kcal, protein: chapati.protein, carbs: chapati.carbs, fat: chapati.fat },
    { unit: "pieces", quantity: 3, grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3 }
  );
  assert.deepEqual(
    { unit: curry.unit, quantity: curry.quantity, grams: curry.grams, kcal: curry.kcal, protein: curry.protein, carbs: curry.carbs, fat: curry.fat },
    { unit: "katori", quantity: 1, grams: 150, kcal: 210, protein: 7.5, carbs: 18, fat: 12 }
  );

  // mealTotals & totals match exact sums across all 4 values
  const lunchSum = {
    kcal: Math.round(plan.meals.lunch.reduce((s, it) => s + it.kcal, 0)),
    protein: round1(plan.meals.lunch.reduce((s, it) => s + it.protein, 0)),
    carbs: round1(plan.meals.lunch.reduce((s, it) => s + it.carbs, 0)),
    fat: round1(plan.meals.lunch.reduce((s, it) => s + it.fat, 0))
  };
  assert.deepEqual(plan.mealTotals.lunch, lunchSum);
  assert.equal(plan.totals.kcal, plan.mealTotals.breakfast.kcal + plan.mealTotals.lunch.kcal);
  assert.equal(plan.totals.protein, round1(plan.mealTotals.breakfast.protein + plan.mealTotals.lunch.protein));
  assert.equal(plan.totals.carbs, round1(plan.mealTotals.breakfast.carbs + plan.mealTotals.lunch.carbs));
  assert.equal(plan.totals.fat, round1(plan.mealTotals.breakfast.fat + plan.mealTotals.lunch.fat));

  // enforcePlanLimits also repairs raw plans directly
  const enforced = enforcePlanLimits(makeSavedStateWithPlatePlan().plansByDate["2026-12-28"], 2600);
  assert.equal(enforced.changed, true);
  assert.equal(enforced.plan.meals.lunch[0].unit, "katori");
  assert.equal(enforced.plan.meals.lunch[4].unit, "pieces");
});

test("resolvePlanSwap and rebalanceMealWithAddedDish never keep plate unit on non-plate dishes", () => {
  const plansByDate = {
    "2026-12-28": {
      dateKey: "2026-12-28",
      meals: {
        breakfast: [],
        lunch: [
          { dish: "Chole Bhature", unit: "plate", quantity: 1, grams: 350, kcal: 945, protein: 24.5, carbs: 119, fat: 40.3, per100g: findDishSpec("Chole Bhature").per100g }
        ],
        snacks: [],
        dinner: []
      },
      canteenAddOns: []
    }
  };

  // Swap Chole Bhature (1 plate, 350 g) -> Rajma -> 1.5 katori, 225 g (clamped to Rajma maxPerMeal 1.5)
  const swapRajma = resolvePlanSwap({
    plansByDate,
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29",
    fromDish: "Chole Bhature",
    toDish: "Rajma",
    day: "today",
    mealType: "lunch",
    requireMenuMatch: false
  });
  assert.equal(swapRajma.ok, true);
  assert.equal(swapRajma.newItem.unit, "katori");
  assert.equal(swapRajma.newItem.quantity, 1.5);
  assert.equal(swapRajma.newItem.grams, 225);
  assert.equal(swapRajma.newItem.kcal, Math.round(findDishSpec("Rajma").per100g.kcal * 2.25));

  // Swap Chole Bhature (1 plate, 350 g) -> Chapati -> 4 pieces, 160 g (clamped to Chapati maxPerMeal 4)
  const swapChapati = resolvePlanSwap({
    plansByDate,
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29",
    fromDish: "Chole Bhature",
    toDish: "Chapati",
    day: "today",
    mealType: "lunch",
    requireMenuMatch: false
  });
  assert.equal(swapChapati.ok, true);
  assert.equal(swapChapati.newItem.unit, "pieces");
  assert.equal(swapChapati.newItem.quantity, 4);
  assert.equal(swapChapati.newItem.grams, 160);

  // Swap stale plate item -> Malabar Veg Curry -> katori
  const swapUnknown = resolvePlanSwap({
    plansByDate: {
      "2026-12-28": {
        dateKey: "2026-12-28",
        meals: {
          breakfast: [],
          lunch: [{ dish: "Rajma", unit: "plate", quantity: 0.5, grams: 125, kcal: 169, protein: 8.1, carbs: 23.1, fat: 4.8 }],
          snacks: [],
          dinner: []
        },
        canteenAddOns: []
      }
    },
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29",
    fromDish: "Rajma",
    toDish: "Malabar Veg Curry",
    day: "today",
    mealType: "lunch",
    requireMenuMatch: false
  });
  assert.equal(swapUnknown.ok, true);
  assert.equal(swapUnknown.newItem.unit, "katori");

  // rebalanceMealWithAddedDish normalizes stale plate items
  const rebalanced = rebalanceMealWithAddedDish({
    currentItems: [{ dish: "Jeera Rice", unit: "plate", quantity: 0.5, grams: 125, kcal: 206, protein: 4, carbs: 36.3, fat: 5 }],
    addedDish: "Curd",
    mealType: "lunch",
    dailyTargetKcal: 2400
  });
  const riceItem = rebalanced.items.find((it) => it.dish === "Jeera Rice");
  assert.equal(riceItem.unit, "katori");
});

test("cloneMealForDay and buildMealFromPlan repair plate on non-plate dishes", () => {
  const repeated = cloneMealForDay(
    {
      id: "m1",
      mealType: "lunch",
      timestamp: Date.now(),
      dayKey: "2026-12-27",
      items: [
        { id: "i1", item: "Jeera Rice", unit: "plate", quantity: 0.5, count: 1, grams: 125, kcal: 206, protein: 4, carbs: 36.3, fat: 5, per100g: findDishSpec("Jeera Rice").per100g },
        { id: "i2", item: "Chole Bhature", unit: "plate", quantity: 1, count: 1, grams: 350, kcal: 945, protein: 24.5, carbs: 119, fat: 40.3, per100g: findDishSpec("Chole Bhature").per100g }
      ]
    },
    "lunch",
    new Date("2026-12-28T13:00:00")
  );
  assert.equal(repeated.items[0].unit, "katori");
  assert.equal(repeated.items[0].quantity, 1);
  assert.equal(repeated.items[0].grams, 150);
  assert.equal(repeated.items[0].kcal, 248);
  assert.equal(repeated.items[1].unit, "plate");

  const logged = buildMealFromPlan(
    {
      meals: {
        lunch: [
          { dish: "Jeera Rice", unit: "plate", quantity: 0.5, grams: 125, kcal: 206, protein: 4, carbs: 36.3, fat: 5, per100g: findDishSpec("Jeera Rice").per100g },
          { dish: "Chapati", unit: "plate", quantity: 0.5, grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3, per100g: findDishSpec("Chapati").per100g }
        ]
      }
    },
    "lunch",
    new Date("2026-12-28T13:00:00")
  );
  assert.equal(logged.items[0].unit, "katori");
  assert.equal(logged.items[1].unit, "pieces");
});

test("client bar validation and display formatters never show plate for non-plate dishes", () => {
  const pohaAction = validateProposedAction(
    {
      id: "a1",
      type: "log_meal",
      tier: "do",
      args: {
        items: [{ item: "Poha", unit: "plate", quantity: 1, grams: 250 }]
      }
    },
    { todayKey: "2026-12-28", screenDayKey: "2026-12-28", transcript: "1 plate poha" }
  );
  assert.equal(pohaAction.ok, true);
  assert.equal(pohaAction.action.args.items[0].unit, "katori");
  assert.equal(pohaAction.action.args.items[0].quantity, 1.5);
  assert.equal(pohaAction.action.args.items[0].grams, 225);

  const riceNoPlateTyped = validateProposedAction(
    {
      id: "a2",
      type: "log_meal",
      tier: "do",
      args: {
        items: [{ item: "Jeera Rice", unit: "plate", quantity: 0.5, grams: 125 }]
      }
    },
    { todayKey: "2026-12-28", screenDayKey: "2026-12-28", transcript: "had jeera rice" }
  );
  assert.equal(riceNoPlateTyped.ok, true);
  assert.equal(riceNoPlateTyped.action.args.items[0].unit, "katori");

  const addPlan = validateProposedAction(
    {
      id: "a3",
      type: "add_dish_to_plan",
      tier: "confirm",
      args: { dish: "Jeera Rice", mealType: "lunch", quantity: 0.5, unit: "plate" }
    },
    { todayKey: "2026-12-28", screenDayKey: "2026-12-28", transcript: "" }
  );
  assert.equal(addPlan.ok, true);
  assert.equal(addPlan.action.args.unit, "katori");

  const nonPlateItems = [
    { item: "Jeera Rice", unit: "plate", quantity: 0.5, grams: 125 },
    { item: "Rajma", unit: "plate", quantity: 0.5, grams: 125 },
    { item: "Yellow Dal", unit: "plate", quantity: 0.5, grams: 125 },
    { item: "Curd", unit: "plate", quantity: 0.5, grams: 75 },
    { item: "Chapati", unit: "plate", quantity: 0.5, grams: 120 },
    { item: "Malabar Veg Curry", unit: "plate", quantity: 0.5, grams: 125 }
  ];
  for (const it of nonPlateItems) {
    assert.notEqual(normalizePhotoItemForDisplay(it).unit, "plate", `normalizePhotoItemForDisplay ${it.item}`);
    assert.doesNotMatch(formatCheckLogPortion(it), /plate/i, `formatCheckLogPortion ${it.item}`);
    assert.doesNotMatch(formatPhotoPortion(it), /plate/i, `formatPhotoPortion ${it.item}`);
    assert.doesNotMatch(formatDiffPortion(it), /plate/i, `formatDiffPortion ${it.item}`);
    assert.doesNotMatch(formatCleanPortion(it), /plate/i, `formatCleanPortion ${it.item}`);
    assert.doesNotMatch(formatStoryPortion(it), /plate/i, `formatStoryPortion ${it.item}`);
  }

  for (const name of ["Chole Bhature", "French Fries"]) {
    const it = { item: name, unit: "plate", quantity: 1, grams: findDishSpec(name).gramsPerUnit };
    assert.equal(normalizePhotoItemForDisplay(it).unit, "plate");
    assert.match(formatCheckLogPortion(it), /plate/i, `formatCheckLogPortion ${name}`);
    assert.match(formatDiffPortion(it), /plate/i, `formatDiffPortion ${name}`);
    assert.match(formatCleanPortion(it), /plate/i, `formatCleanPortion ${name}`);
    assert.match(formatStoryPortion(it), /plate/i, `formatStoryPortion ${name}`);
  }
});
