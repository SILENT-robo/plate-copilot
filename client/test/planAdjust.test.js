import test from "node:test";
import assert from "node:assert/strict";
import {
  adjustRemainingPlan,
  detectMealDeviation,
  formatPlannedPortion,
  MEAL_MIN_KCAL
} from "../src/lib/planAdjust.js";

function makeSamplePlan() {
  return {
    dateKey: "2026-12-28",
    createdAt: 1000,
    targets: { kcal: 2200, protein: 85, carbs: 290, fat: 65 },
    meals: {
      breakfast: [
        {
          dish: "Poha",
          quantity: 2,
          unit: "katori",
          grams: 300,
          kcal: 420,
          protein: 9,
          carbs: 75,
          fat: 9.6,
          per100g: { kcal: 140, protein: 3, carbs: 25, fat: 3.2 },
          nutritionSource: "typical-value"
        },
        {
          dish: "Butter",
          quantity: 1,
          unit: "tablespoon",
          grams: 15,
          kcal: 108,
          protein: 0.1,
          carbs: 0,
          fat: 12,
          per100g: { kcal: 720, protein: 0.8, carbs: 0.1, fat: 80 },
          nutritionSource: "typical-value"
        }
      ],
      lunch: [
        {
          dish: "Yellow Dal",
          quantity: 2,
          unit: "katori",
          grams: 300,
          kcal: 330,
          protein: 18,
          carbs: 48,
          fat: 6,
          per100g: { kcal: 110, protein: 6, carbs: 16, fat: 2 },
          nutritionSource: "typical-value"
        },
        {
          dish: "Chapati",
          quantity: 4,
          unit: "pieces",
          grams: 120,
          kcal: 360,
          protein: 12,
          carbs: 64,
          fat: 4.8,
          per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4 },
          nutritionSource: "typical-value"
        }
      ],
      snacks: [
        {
          dish: "Samosa",
          quantity: 1,
          unit: "pieces",
          grams: 90,
          kcal: 270,
          protein: 5,
          carbs: 32,
          fat: 14,
          per100g: { kcal: 300, protein: 5.5, carbs: 35.5, fat: 15.5 },
          nutritionSource: "typical-value"
        },
        {
          dish: "Peanut Butter",
          quantity: 2,
          unit: "tablespoon",
          grams: 30,
          kcal: 180,
          protein: 7.5,
          carbs: 6,
          fat: 15,
          per100g: { kcal: 600, protein: 25, carbs: 20, fat: 50 },
          nutritionSource: "typical-value"
        }
      ],
      dinner: [
        {
          dish: "Steamed Rice",
          quantity: 2,
          unit: "katori",
          grams: 300,
          kcal: 390,
          protein: 8.1,
          carbs: 84,
          fat: 0.9,
          per100g: { kcal: 130, protein: 2.7, carbs: 28, fat: 0.3 },
          nutritionSource: "typical-value"
        },
        {
          dish: "Paneer Butter Masala",
          quantity: 1.5,
          unit: "katori",
          grams: 225,
          kcal: 484,
          protein: 16.9,
          carbs: 18.5,
          fat: 38.3,
          per100g: { kcal: 215, protein: 7.5, carbs: 8.2, fat: 17 },
          nutritionSource: "typical-value"
        }
      ]
    },
    canteenAddOns: [],
    mealTotals: {
      breakfast: { kcal: 528, protein: 9, carbs: 75, fat: 22 },
      lunch: { kcal: 690, protein: 30, carbs: 112, fat: 11 },
      snacks: { kcal: 450, protein: 13, carbs: 38, fat: 29 },
      dinner: { kcal: 874, protein: 25, carbs: 103, fat: 39 }
    },
    totals: { kcal: 2542, protein: 77, carbs: 328, fat: 101 },
    offTarget: false
  };
}

test("detectMealDeviation triggers at >= 75 kcal and ignores < 75 kcal", () => {
  const plan = makeSamplePlan();

  // Breakfast planned 528 kcal; logged 580 kcal (+52 -> < 75)
  const smallDiff = detectMealDeviation(plan, [
    {
      id: "m1",
      mealType: "breakfast",
      timestamp: 100,
      items: [{ id: "i1", item: "Poha", kcal: 580, protein: 12 }]
    }
  ]);
  assert.equal(smallDiff.shouldOffer, false);

  // Breakfast logged 603 kcal (+75 -> >= 75)
  const exactThreshold = detectMealDeviation(plan, [
    {
      id: "m1",
      mealType: "breakfast",
      timestamp: 100,
      items: [{ id: "i1", item: "Poha", kcal: 603, protein: 12 }]
    }
  ]);
  assert.equal(exactThreshold.shouldOffer, true);
  assert.equal(exactThreshold.triggerMealType, "breakfast");
  assert.equal(exactThreshold.deviationKcal, 75);
});

test("adjustRemainingPlan changes only uneaten meals, enforces minimums, and supports Undo", () => {
  const plan = makeSamplePlan();

  // User ate a huge breakfast (1200 kcal instead of 528) and already ate lunch (690 kcal)
  const todayMeals = [
    {
      id: "m-b",
      mealType: "breakfast",
      timestamp: 100,
      items: [{ id: "i1", item: "Heavy breakfast", kcal: 1200, protein: 30 }]
    },
    {
      id: "m-l",
      mealType: "lunch",
      timestamp: 200,
      items: [{ id: "i2", item: "Dal roti", kcal: 690, protein: 30 }]
    }
  ];

  const { adjusted, nextPlan, previousPlan } = adjustRemainingPlan(plan, todayMeals);
  assert.equal(adjusted, true);
  assert.ok(previousPlan);

  // Already eaten meals (breakfast, lunch) must stay completely untouched
  assert.deepEqual(nextPlan.meals.breakfast[0].kcal, plan.meals.breakfast[0].kcal);
  assert.deepEqual(nextPlan.meals.lunch, plan.meals.lunch.map((i) => ({ ...i, baseQuantity: i.quantity })));

  // Uneaten meals (snacks, dinner) were reduced, but NEVER below minimums (100 / 350)
  assert.ok(nextPlan.mealTotals.snacks.kcal >= MEAL_MIN_KCAL.snacks);
  assert.ok(nextPlan.mealTotals.dinner.kcal >= MEAL_MIN_KCAL.dinner);
  assert.ok(nextPlan.mealTotals.dinner.kcal < plan.mealTotals.dinner.kcal);

  // After adjusting, detectMealDeviation does not immediately re-trigger for the same meals
  assert.equal(detectMealDeviation(nextPlan, todayMeals).shouldOffer, false);

  // Undo restores original plan
  assert.equal(previousPlan.mealTotals.dinner.kcal, 874);
});

test("adjustRemainingPlan never scales butter, jam, pickle, or peanut butter above 40 g", () => {
  const plan = makeSamplePlan();

  // User ate very little at breakfast (150 kcal vs 528), so remaining meals scale up
  const todayMeals = [
    {
      id: "m-b",
      mealType: "breakfast",
      timestamp: 100,
      items: [{ id: "i1", item: "Tea", kcal: 150, protein: 3 }]
    }
  ];

  const { adjusted, nextPlan } = adjustRemainingPlan(plan, todayMeals);
  assert.equal(adjusted, true);

  const peanutButter = nextPlan.meals.snacks.find((i) => i.dish === "Peanut Butter");
  assert.ok(peanutButter);
  assert.ok(peanutButter.grams <= 40, `Expected <= 40g, got ${peanutButter.grams}`);
});

test("formatPlannedPortion formats halves with 'about' and whole pieces", () => {
  assert.equal(formatPlannedPortion({ quantity: 1.5, unit: "katori" }), "about 1½ katori");
  assert.equal(formatPlannedPortion({ quantity: 3, unit: "pieces" }), "3 pieces");
  assert.equal(formatPlannedPortion({ quantity: 1, unit: "glass" }), "about 1 glass");
});

import { buildPlanRequestBody, generateDayPlan } from "../src/lib/planClient.js";

test("generateDayPlan sends strict payload with no weight, height, age, sex, or bmi", async () => {
  let capturedBody = null;
  let capturedHeaders = null;

  const menu = {
    uploadedAt: 1000,
    days: [
      {
        day: "monday",
        meals: {
          breakfast: [
            { id: "d1", dish: "Poha", type: "veg" },
            { id: "d2", dish: "Mystery curry", type: "unknown" }
          ],
          lunch: [{ id: "d3", dish: "Yellow dal", type: "veg" }],
          snacks: [{ id: "d4", dish: "Boiled egg", type: "egg" }],
          dinner: [{ id: "d5", dish: "Chicken curry", type: "nonveg" }]
        }
      }
    ]
  };

  const plan = await generateDayPlan({
    dateKey: "2026-12-28", // Monday
    targets: { kcal: 2100, protein: 80, carbs: 270, fat: 63 },
    menu,
    canteen: {
      uploadedAt: 1000,
      items: [{ id: "c1", name: "Boiled Egg", priceRupees: 15, type: "egg" }]
    },
    diet: "veg",
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    fetchImpl: async (_url, init) => {
      capturedHeaders = init.headers;
      capturedBody = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          meals: {
            breakfast: [{ dish: "Poha", quantity: 2, unit: "katori", grams: 300, kcal: 420, protein: 9, carbs: 75, fat: 9.6, nutritionSource: "typical-value" }],
            lunch: [{ dish: "Yellow dal", quantity: 2, unit: "katori", grams: 300, kcal: 330, protein: 18, carbs: 48, fat: 6, nutritionSource: "typical-value" }],
            snacks: [],
            dinner: []
          },
          canteenAddOns: [],
          mealTotals: {
            breakfast: { kcal: 420, protein: 9, carbs: 75, fat: 10 },
            lunch: { kcal: 330, protein: 18, carbs: 48, fat: 6 },
            snacks: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
            dinner: { kcal: 0, protein: 0, carbs: 0, fat: 0 }
          },
          totals: { kcal: 750, protein: 27, carbs: 123, fat: 16 },
          offTarget: true
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  });

  assert.equal(capturedHeaders["X-Device-Id"], "550e8400-e29b-41d4-a716-446655440000");
  assert.deepEqual(Object.keys(capturedBody).sort(), [
    "canteenItems",
    "mealMinKcal",
    "meals",
    "targets"
  ]);
  assert.deepEqual(Object.keys(capturedBody.targets).sort(), [
    "carbs",
    "fat",
    "kcal",
    "protein"
  ]);
  const serialized = JSON.stringify(capturedBody);
  for (const forbidden of ["weight", "height", "age", "sex", "bmi"]) {
    assert.equal(serialized.toLowerCase().includes(forbidden), false);
  }

  // Veg diet excludes egg, nonveg, and unknown dishes; excludedUnknownCount is 1
  assert.deepEqual(capturedBody.meals.breakfast, ["Poha"]);
  assert.deepEqual(capturedBody.meals.snacks, []);
  assert.deepEqual(capturedBody.meals.dinner, []);
  assert.deepEqual(capturedBody.canteenItems, []);
  assert.equal(plan.excludedUnknownCount, 1);
  assert.equal(plan.offTarget, true);

  // buildPlanRequestBody also enforces strict fields
  const directBody = buildPlanRequestBody({
    targets: { kcal: 2000, protein: 80, carbs: 250, fat: 60, weightKg: 70, age: 21 },
    meals: { breakfast: ["Poha"], lunch: [], snacks: [], dinner: [] }
  });
  assert.equal("weightKg" in directBody.targets, false);
  assert.equal("age" in directBody.targets, false);
});
