import test from "node:test";
import assert from "node:assert/strict";
import {
  adjustRemainingPlan,
  DEVIATION_THRESHOLD_KCAL,
  detectMealDeviation,
  formatCanteenAddonDetail,
  formatPlannedPortion,
  hasMealWindowPassed,
  MEAL_MIN_KCAL
} from "../src/lib/planAdjust.js";
import { buildPlanRequestBody, generateDayPlan } from "../src/lib/planClient.js";

function makeSamplePlan(overrides = {}) {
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
    offTarget: false,
    ...overrides
  };
}

function makeBriefScenarioPlan() {
  return {
    dateKey: "2026-12-28",
    createdAt: 1000,
    targets: { kcal: 2590, protein: 95, carbs: 340, fat: 75 },
    meals: {
      breakfast: [
        {
          dish: "Poha",
          quantity: 2,
          unit: "katori",
          grams: 300,
          kcal: 550,
          protein: 12,
          carbs: 90,
          fat: 14,
          per100g: { kcal: 183.3, protein: 4, carbs: 30, fat: 4.7 },
          nutritionSource: "typical-value"
        }
      ],
      lunch: [
        {
          dish: "Yellow Dal",
          quantity: 2,
          unit: "katori",
          grams: 300,
          kcal: 690,
          protein: 28,
          carbs: 100,
          fat: 14,
          per100g: { kcal: 230, protein: 9.3, carbs: 33.3, fat: 4.7 },
          nutritionSource: "typical-value"
        }
      ],
      snacks: [
        {
          dish: "Samosa",
          quantity: 1,
          unit: "pieces",
          grams: 110,
          kcal: 330,
          protein: 6,
          carbs: 38,
          fat: 16,
          per100g: { kcal: 300, protein: 5.5, carbs: 34.5, fat: 14.5 },
          nutritionSource: "typical-value"
        }
      ],
      dinner: [
        {
          dish: "Chapati",
          quantity: 4,
          unit: "pieces",
          grams: 120,
          kcal: 360,
          protein: 12,
          carbs: 64,
          fat: 5,
          per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.2 },
          nutritionSource: "typical-value"
        },
        {
          dish: "Paneer Butter Masala",
          quantity: 2,
          unit: "katori",
          grams: 300,
          kcal: 660,
          protein: 24,
          carbs: 24,
          fat: 50,
          per100g: { kcal: 220, protein: 8, carbs: 8, fat: 16.7 },
          nutritionSource: "typical-value"
        }
      ]
    },
    canteenAddOns: [],
    mealTotals: {
      breakfast: { kcal: 550, protein: 12, carbs: 90, fat: 14 },
      lunch: { kcal: 690, protein: 28, carbs: 100, fat: 14 },
      snacks: { kcal: 330, protein: 6, carbs: 38, fat: 16 },
      dinner: { kcal: 1020, protein: 36, carbs: 88, fat: 55 }
    },
    totals: { kcal: 2590, protein: 82, carbs: 316, fat: 99 },
    offTarget: false
  };
}

test("Fix 0.1 brief exact numbers: target 2590, no breakfast, 1245 lunch, 330 snacks, 1020 dinner does not offer adjust", () => {
  const plan = makeBriefScenarioPlan();
  const lunchTime = new Date(2026, 11, 28, 13, 30, 0); // 1:30 PM

  const todayMeals = [
    {
      id: "m-lunch",
      mealType: "lunch",
      timestamp: lunchTime.getTime(),
      items: [{ id: "i1", item: "Heavy mess lunch", kcal: 1245, protein: 42 }]
    }
  ];

  const result = detectMealDeviation(plan, todayMeals, lunchTime);
  assert.equal(DEVIATION_THRESHOLD_KCAL, 150);
  assert.equal(result.eatenKcal, 1245);
  assert.equal(result.stillToComeKcal, 1350); // 330 + 1020, breakfast excluded!
  assert.equal(result.projectedKcal, 2595);
  assert.equal(result.deviationKcal, 5);
  assert.deepEqual(result.stillToComeMealTypes, ["snacks", "dinner"]);
  assert.equal(result.shouldOffer, false);
});

test("Fix 0.1 offers only when |eaten + stillToCome - target| >= 150 and says projected vs target", () => {
  const plan = makeBriefScenarioPlan();
  const lunchTime = new Date(2026, 11, 28, 13, 30, 0);

  // 830 lunch + 330 snacks + 1020 dinner = 2180 of 2590 (-410 kcal -> shouldOffer true)
  const underResult = detectMealDeviation(
    plan,
    [
      {
        id: "m-lunch",
        mealType: "lunch",
        timestamp: lunchTime.getTime(),
        items: [{ id: "i1", item: "Light lunch", kcal: 830, protein: 25 }]
      }
    ],
    lunchTime
  );
  assert.equal(underResult.shouldOffer, true);
  assert.equal(underResult.projectedKcal, 2180);
  assert.equal(underResult.targetKcal, 2590);
  assert.equal(underResult.deviationKcal, -410);

  // Boundary: 1091 lunch + 1350 = 2441 (-149 -> < 150 -> false)
  const belowThreshold = detectMealDeviation(
    plan,
    [
      {
        id: "m-lunch",
        mealType: "lunch",
        timestamp: lunchTime.getTime(),
        items: [{ id: "i1", item: "Lunch", kcal: 1091, protein: 30 }]
      }
    ],
    lunchTime
  );
  assert.equal(belowThreshold.shouldOffer, false);

  // Boundary: 1090 lunch + 1350 = 2440 (-150 -> >= 150 -> true)
  const exactUnder = detectMealDeviation(
    plan,
    [
      {
        id: "m-lunch",
        mealType: "lunch",
        timestamp: lunchTime.getTime(),
        items: [{ id: "i1", item: "Lunch", kcal: 1090, protein: 30 }]
      }
    ],
    lunchTime
  );
  assert.equal(exactUnder.shouldOffer, true);
  assert.equal(exactUnder.deviationKcal, -150);

  // Boundary: 1390 lunch + 1350 = 2740 (+150 -> >= 150 -> true)
  const exactOver = detectMealDeviation(
    plan,
    [
      {
        id: "m-lunch",
        mealType: "lunch",
        timestamp: lunchTime.getTime(),
        items: [{ id: "i1", item: "Lunch", kcal: 1390, protein: 40 }]
      }
    ],
    lunchTime
  );
  assert.equal(exactOver.shouldOffer, true);
  assert.equal(exactOver.deviationKcal, 150);
});

test("Fix 0.1 logical day meal windows: breakfast 11, lunch 16, snacks 19, dinner 5 AM", () => {
  assert.equal(hasMealWindowPassed("breakfast", new Date(2026, 11, 28, 10, 59)), false);
  assert.equal(hasMealWindowPassed("breakfast", new Date(2026, 11, 28, 11, 0)), true);

  assert.equal(hasMealWindowPassed("lunch", new Date(2026, 11, 28, 15, 59)), false);
  assert.equal(hasMealWindowPassed("lunch", new Date(2026, 11, 28, 16, 0)), true);

  assert.equal(hasMealWindowPassed("snacks", new Date(2026, 11, 28, 18, 59)), false);
  assert.equal(hasMealWindowPassed("snacks", new Date(2026, 11, 28, 19, 0)), true);

  // Dinner stays open past midnight until 5 AM
  assert.equal(hasMealWindowPassed("dinner", new Date(2026, 11, 28, 23, 30)), false);
  assert.equal(hasMealWindowPassed("dinner", new Date(2026, 11, 29, 2, 0)), false);
  assert.equal(hasMealWindowPassed("dinner", new Date(2026, 11, 29, 4, 59)), false);

  // At 8 PM with lunch logged, snacks (ended 19) is NOT still to come, only dinner is
  const plan = makeBriefScenarioPlan();
  const eightPm = new Date(2026, 11, 28, 20, 0);
  const res = detectMealDeviation(
    plan,
    [
      {
        id: "m-lunch",
        mealType: "lunch",
        timestamp: eightPm.getTime(),
        items: [{ id: "i1", item: "Lunch", kcal: 800, protein: 25 }]
      }
    ],
    eightPm
  );
  assert.deepEqual(res.stillToComeMealTypes, ["dinner"]);
  assert.equal(res.stillToComeKcal, 1020);
  assert.equal(res.shouldOffer, true);

  // When dinner is also logged, nothing is still to come -> never offer
  const afterDinner = detectMealDeviation(
    plan,
    [
      {
        id: "m-lunch",
        mealType: "lunch",
        timestamp: eightPm.getTime(),
        items: [{ id: "i1", item: "Lunch", kcal: 800, protein: 25 }]
      },
      {
        id: "m-dinner",
        mealType: "dinner",
        timestamp: eightPm.getTime(),
        items: [{ id: "i2", item: "Dinner", kcal: 500, protein: 20 }]
      }
    ],
    eightPm
  );
  assert.deepEqual(afterDinner.stillToComeMealTypes, []);
  assert.equal(afterDinner.shouldOffer, false);
});

test("Fix 0.1 adjustRemainingPlan never changes past/earlier meals, can raise or lower portions, enforces minimums and 40g cap", () => {
  const plan = makeSamplePlan();
  const noon = new Date(2026, 11, 28, 12, 30);

  // Case A: huge lunch (1800 kcal), breakfast was skipped -> breakfast MUST NOT change; only snacks & dinner shrink
  const highMeals = [
    {
      id: "m-l",
      mealType: "lunch",
      timestamp: noon.getTime(),
      items: [{ id: "i2", item: "Feast lunch", kcal: 1800, protein: 60 }]
    }
  ];

  const downRes = adjustRemainingPlan(plan, highMeals, noon);
  assert.equal(downRes.adjusted, true);
  assert.ok(downRes.previousPlan);
  assert.equal(downRes.nextPlan.mealTotals.breakfast.kcal, plan.mealTotals.breakfast.kcal);
  assert.deepEqual(
    downRes.nextPlan.meals.breakfast,
    plan.meals.breakfast.map((i) => ({ ...i, baseQuantity: i.quantity }))
  );
  assert.ok(downRes.nextPlan.mealTotals.snacks.kcal >= MEAL_MIN_KCAL.snacks);
  assert.ok(downRes.nextPlan.mealTotals.dinner.kcal >= MEAL_MIN_KCAL.dinner);
  assert.ok(downRes.nextPlan.mealTotals.dinner.kcal < plan.mealTotals.dinner.kcal);
  assert.equal(detectMealDeviation(downRes.nextPlan, highMeals, noon).shouldOffer, false);

  // Case B: very small breakfast (150 kcal) at 9 AM -> remaining meals raise portions toward 2200
  // while respecting per-meal max_per_meal, MEAL_MAX_SHARE, and 40 g Peanut Butter cap.
  const morning = new Date(2026, 11, 28, 9, 0);
  const growablePlan = makeSamplePlan();
  growablePlan.meals.lunch = [
    {
      dish: "Yellow Dal",
      quantity: 1,
      unit: "katori",
      grams: 150,
      kcal: 165,
      protein: 9,
      carbs: 22.5,
      fat: 4.5,
      per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 },
      nutritionSource: "typical-value"
    },
    {
      dish: "Chapati",
      quantity: 2,
      unit: "pieces",
      grams: 80,
      kcal: 240,
      protein: 8,
      carbs: 42.6,
      fat: 3.5,
      per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 },
      nutritionSource: "typical-value"
    }
  ];
  growablePlan.meals.snacks = [
    {
      dish: "Samosa",
      quantity: 1,
      unit: "pieces",
      grams: 65,
      kcal: 179,
      protein: 2.9,
      carbs: 20.8,
      fat: 9.2,
      per100g: { kcal: 275, protein: 4.5, carbs: 32, fat: 14.2 },
      nutritionSource: "typical-value"
    },
    {
      dish: "Peanut Butter",
      quantity: 1,
      unit: "tablespoon",
      grams: 15,
      kcal: 89,
      protein: 3.8,
      carbs: 3,
      fat: 6.9,
      per100g: { kcal: 595, protein: 25, carbs: 20, fat: 46 },
      nutritionSource: "typical-value"
    }
  ];
  growablePlan.meals.dinner = [
    {
      dish: "Steamed Rice",
      quantity: 1,
      unit: "katori",
      grams: 150,
      kcal: 195,
      protein: 4.1,
      carbs: 42.3,
      fat: 0.5,
      per100g: { kcal: 130, protein: 2.7, carbs: 28.2, fat: 0.3 },
      nutritionSource: "typical-value"
    },
    {
      dish: "Paneer Butter Masala",
      quantity: 1,
      unit: "katori",
      grams: 150,
      kcal: 323,
      protein: 11.3,
      carbs: 12.3,
      fat: 25.5,
      per100g: { kcal: 215, protein: 7.5, carbs: 8.2, fat: 17 },
      nutritionSource: "typical-value"
    }
  ];
  const lowMeals = [
    {
      id: "m-b",
      mealType: "breakfast",
      timestamp: morning.getTime(),
      items: [{ id: "i1", item: "Tea", kcal: 150, protein: 3 }]
    }
  ];

  const upRes = adjustRemainingPlan(growablePlan, lowMeals, morning);
  assert.equal(upRes.adjusted, true);
  const remainingBefore = 165 + 240 + 179 + 89 + 195 + 323; // 1191
  const remainingAfter =
    upRes.nextPlan.mealTotals.lunch.kcal +
    upRes.nextPlan.mealTotals.snacks.kcal +
    upRes.nextPlan.mealTotals.dinner.kcal;
  assert.ok(remainingAfter > remainingBefore);
  assert.ok(Math.abs(150 + remainingAfter - 2200) < Math.abs(150 + remainingBefore - 2200));

  const peanutButter = upRes.nextPlan.meals.snacks.find((i) => i.dish === "Peanut Butter");
  assert.ok(peanutButter);
  assert.ok(peanutButter.grams <= 40, `Expected <= 40g, got ${peanutButter.grams}`);
  assert.ok(peanutButter.quantity <= 2, `Expected <= 2 tbsp, got ${peanutButter.quantity}`);
});

test("Fix 0.2 multiple logs of the same meal (two lunches) are summed together in loggedByType", () => {
  const plan = makeBriefScenarioPlan(); // target 2590, snacks 330, dinner 1020
  const afternoon = new Date(2026, 11, 28, 14, 30);

  // Two lunches: 600 + 645 = 1245 kcal -> projected 2595 -> within 150 of 2590 -> NO adjust
  const twoLunchesBalanced = [
    {
      id: "l1",
      mealType: "lunch",
      timestamp: afternoon.getTime(),
      items: [{ id: "i1", item: "Dal Rice", kcal: 600, protein: 20 }]
    },
    {
      id: "l2",
      mealType: "lunch",
      timestamp: afternoon.getTime() + 60000,
      items: [{ id: "i2", item: "Extra Paneer", kcal: 645, protein: 22 }]
    }
  ];

  const balancedRes = detectMealDeviation(plan, twoLunchesBalanced, afternoon);
  assert.equal(balancedRes.loggedByType.lunch, 1245);
  assert.equal(balancedRes.eatenKcal, 1245);
  assert.equal(balancedRes.shouldOffer, false);

  // Two lunches summing to 1600 kcal -> projected 2950 vs 2590 (+360 >= 150) -> offers adjust
  const twoLunchesOver = [
    {
      id: "l1",
      mealType: "lunch",
      timestamp: afternoon.getTime(),
      items: [{ id: "i1", item: "Lunch 1", kcal: 800, protein: 25 }]
    },
    {
      id: "l2",
      mealType: "lunch",
      timestamp: afternoon.getTime() + 60000,
      items: [{ id: "i2", item: "Lunch 2", kcal: 800, protein: 25 }]
    }
  ];

  const overRes = detectMealDeviation(plan, twoLunchesOver, afternoon);
  assert.equal(overRes.loggedByType.lunch, 1600);
  assert.equal(overRes.projectedKcal, 2950);
  assert.equal(overRes.deviationKcal, 360);
  assert.equal(overRes.shouldOffer, true);
});

test("Fix 0.3 canteen add-ons are formatted cleanly and excluded from plan totals and adjustment scaling", () => {
  assert.equal(
    formatCanteenAddonDetail({ kcal: 155, protein: 13, priceRupees: 20 }),
    "+ 155 kcal, 13 g protein, Rs 20"
  );
  assert.equal(
    formatCanteenAddonDetail({ kcal: 155, protein: 13, priceRupees: null }),
    "+ 155 kcal, 13 g protein"
  );

  const plan = makeBriefScenarioPlan();
  plan.canteenAddOns = [
    {
      name: "Boiled Egg",
      meal: "snacks",
      quantity: 2,
      unit: "pieces",
      grams: 100,
      kcal: 155,
      protein: 13,
      carbs: 1.1,
      fat: 10.6,
      priceRupees: 20
    }
  ];

  const lunchTime = new Date(2026, 11, 28, 13, 30);
  const lunchMeals = [
    {
      id: "l1",
      mealType: "lunch",
      timestamp: lunchTime.getTime(),
      items: [{ id: "i1", item: "Lunch", kcal: 1245, protein: 40 }]
    }
  ];

  // Canteen add-on (+155 kcal) must NOT push projectedKcal over 2595 -> should still be 2595
  const dev = detectMealDeviation(plan, lunchMeals, lunchTime);
  assert.equal(dev.stillToComeKcal, 1350);
  assert.equal(dev.projectedKcal, 2595);
  assert.equal(dev.shouldOffer, false);

  // When adjusting, canteenAddOns remain untouched and excluded from mealTotals and totals
  const overMeals = [
    {
      id: "l1",
      mealType: "lunch",
      timestamp: lunchTime.getTime(),
      items: [{ id: "i1", item: "Lunch", kcal: 1600, protein: 50 }]
    }
  ];
  const adj = adjustRemainingPlan(plan, overMeals, lunchTime);
  assert.equal(adj.adjusted, true);
  assert.equal(adj.nextPlan.canteenAddOns[0].kcal, 155);
  assert.equal(adj.nextPlan.canteenAddOns[0].quantity, 2);
  const messDinnerAndSnacks =
    adj.nextPlan.mealTotals.snacks.kcal + adj.nextPlan.mealTotals.dinner.kcal;
  assert.equal(adj.nextPlan.totals.kcal, 1600 + messDinnerAndSnacks);
  // 10% offTarget check on adjusted plan
  const expectedOffTarget =
    Math.abs(adj.nextPlan.totals.kcal - plan.targets.kcal) / plan.targets.kcal > 0.1;
  assert.equal(adj.nextPlan.offTarget, expectedOffTarget);
});

test("formatPlannedPortion formats halves with 'about' and whole pieces", () => {
  assert.equal(formatPlannedPortion({ quantity: 1.5, unit: "katori" }), "about 1½ katori");
  assert.equal(formatPlannedPortion({ quantity: 3, unit: "pieces" }), "3 pieces");
  assert.equal(formatPlannedPortion({ quantity: 1, unit: "glass" }), "about 1 glass");
});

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
    dateKey: "2026-12-28",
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
  const serialized = JSON.stringify(capturedBody);
  for (const forbidden of ["weight", "height", "age", "sex", "bmi"]) {
    assert.equal(serialized.toLowerCase().includes(forbidden), false);
  }

  assert.deepEqual(capturedBody.meals.breakfast, ["Poha"]);
  assert.deepEqual(capturedBody.meals.snacks, []);
  assert.deepEqual(capturedBody.meals.dinner, []);
  assert.deepEqual(capturedBody.canteenItems, []);
  assert.equal(plan.excludedUnknownCount, 1);
  assert.equal(plan.offTarget, true);

  const directBody = buildPlanRequestBody({
    targets: { kcal: 2000, protein: 80, carbs: 250, fat: 60, weightKg: 70, age: 21 },
    meals: { breakfast: ["Poha"], lunch: [], snacks: [], dinner: [] }
  });
  assert.equal("weightKg" in directBody.targets, false);
  assert.equal("age" in directBody.targets, false);
});

test("Point 2 guard: detectMealDeviation and adjustRemainingPlan filter allergies, unknown dishes, dislikes, and diet", () => {
  const plan = makeSamplePlan();
  const breakfastTime = new Date(2026, 11, 28, 9, 0, 0);
  const todayMeals = [
    {
      id: "m-bf",
      mealType: "breakfast",
      timestamp: breakfastTime.getTime(),
      items: [{ id: "i1", item: "Poha", kcal: 200, protein: 5 }]
    }
  ];

  const filterOpts = {
    allergies: ["milk"],
    dislikes: ["samosa"],
    diet: "veg"
  };

  const deviation = detectMealDeviation(plan, todayMeals, breakfastTime, filterOpts);
  // Lunch: Yellow Dal (330) + Chapati (360) = 690
  // Snacks: Samosa excluded (dislike), Peanut Butter (180) kept
  // Dinner: Steamed Rice (390) kept, Paneer Butter Masala excluded (milk)
  // stillToCome = 690 + 180 + 390 = 1260
  assert.equal(deviation.stillToComeKcal, 1260);
  assert.equal(deviation.projectedKcal, 1460);
  assert.equal(deviation.shouldOffer, true);

  const adjusted = adjustRemainingPlan(plan, todayMeals, breakfastTime, filterOpts);
  assert.equal(adjusted.adjusted, true);
  const dinnerDishes = adjusted.nextPlan.meals.dinner.map((d) => d.dish);
  assert.equal(dinnerDishes.includes("Paneer Butter Masala"), false);
  assert.deepEqual(dinnerDishes, ["Steamed Rice"]);
  const snacksDishes = adjusted.nextPlan.meals.snacks.map((d) => d.dish);
  assert.equal(snacksDishes.includes("Samosa"), false);
});

test("Round 1 real case: goal 3,220 kcal, no breakfast, 698 kcal lunch, 2:30 PM caps dishes and dinner, sums eaten + still to come only", () => {
  const plan = {
    dateKey: "2026-12-28",
    createdAt: 1000,
    targets: { kcal: 3220, protein: 120, carbs: 380, fat: 90 },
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
          per100g: { kcal: 140, protein: 3, carbs: 25, fat: 3.2 }
        }
      ],
      lunch: [
        {
          dish: "Steamed Rice",
          quantity: 2,
          unit: "katori",
          grams: 300,
          kcal: 390,
          protein: 8.1,
          carbs: 84.6,
          fat: 0.9,
          per100g: { kcal: 130, protein: 2.7, carbs: 28.2, fat: 0.3 }
        }
      ],
      snacks: [
        {
          dish: "Samosa",
          quantity: 1,
          unit: "pieces",
          grams: 65,
          kcal: 179,
          protein: 2.9,
          carbs: 20.8,
          fat: 9.2,
          per100g: { kcal: 275, protein: 4.5, carbs: 32, fat: 14.2 }
        },
        {
          dish: "Tea",
          quantity: 1,
          unit: "cup",
          grams: 150,
          kcal: 83,
          protein: 2.7,
          carbs: 11.3,
          fat: 3,
          per100g: { kcal: 55, protein: 1.8, carbs: 7.5, fat: 2 }
        }
      ],
      dinner: [
        {
          dish: "Chapati",
          quantity: 3,
          unit: "pieces",
          grams: 120,
          kcal: 360,
          protein: 12,
          carbs: 64,
          fat: 5.3,
          per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 }
        },
        {
          dish: "Egg Curry",
          quantity: 1.5,
          unit: "katori",
          grams: 225,
          kcal: 349,
          protein: 21.4,
          carbs: 14.6,
          fat: 22.5,
          per100g: { kcal: 155, protein: 9.5, carbs: 6.5, fat: 10 }
        },
        {
          dish: "Yellow Dal",
          quantity: 1,
          unit: "katori",
          grams: 150,
          kcal: 165,
          protein: 9,
          carbs: 22.5,
          fat: 4.5,
          per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 }
        }
      ]
    },
    canteenAddOns: [],
    mealTotals: {
      breakfast: { kcal: 420, protein: 9, carbs: 75, fat: 10 },
      lunch: { kcal: 390, protein: 8, carbs: 85, fat: 1 },
      snacks: { kcal: 262, protein: 6, carbs: 32, fat: 12 },
      dinner: { kcal: 874, protein: 42, carbs: 101, fat: 32 }
    },
    totals: { kcal: 1946, protein: 65, carbs: 293, fat: 55 },
    offTarget: true
  };

  const twoThirtyPm = new Date(2026, 11, 28, 14, 30, 0);
  const todayMeals = [
    {
      id: "lunch-1",
      mealType: "lunch",
      timestamp: twoThirtyPm.getTime(),
      items: [{ id: "i1", item: "Mess lunch", kcal: 698, protein: 28, carbs: 90, fat: 22 }]
    }
  ];

  const res = adjustRemainingPlan(plan, todayMeals, twoThirtyPm);
  assert.equal(res.adjusted, true);

  // Per-meal caps from MEAL_MAX_SHARE
  assert.equal(res.mealCaps.breakfast, 966);
  assert.equal(res.mealCaps.lunch, 1288);
  assert.equal(res.mealCaps.snacks, 644);
  assert.equal(res.mealCaps.dinner, 1288);
  assert.ok(res.nextPlan.mealTotals.dinner.kcal <= 1288, `Dinner was ${res.nextPlan.mealTotals.dinner.kcal}`);
  assert.ok(res.nextPlan.mealTotals.snacks.kcal <= 644, `Snacks was ${res.nextPlan.mealTotals.snacks.kcal}`);

  // No dish above its max_per_meal limit (never 3 servings of egg curry!)
  const eggCurry = res.nextPlan.meals.dinner.find((d) => d.dish === "Egg Curry");
  const chapati = res.nextPlan.meals.dinner.find((d) => d.dish === "Chapati");
  const dal = res.nextPlan.meals.dinner.find((d) => d.dish === "Yellow Dal");
  const samosa = res.nextPlan.meals.snacks.find((d) => d.dish === "Samosa");
  const tea = res.nextPlan.meals.snacks.find((d) => d.dish === "Tea");
  assert.ok(eggCurry.quantity <= 1.5, `Egg curry was ${eggCurry.quantity}`);
  assert.ok(chapati.quantity <= 4, `Chapati was ${chapati.quantity}`);
  assert.ok(dal.quantity <= 2, `Dal was ${dal.quantity}`);
  assert.ok(samosa.quantity <= 2, `Samosa was ${samosa.quantity}`);
  assert.ok(tea.quantity <= 2, `Tea was ${tea.quantity}`);

  // Total is STRICTLY eaten + still to come (excludes missed breakfast and planned lunch)
  const expectedTotal =
    698 + res.nextPlan.mealTotals.snacks.kcal + res.nextPlan.mealTotals.dinner.kcal;
  assert.equal(res.nextPlan.totals.kcal, expectedTotal);

  // Goal cannot be reached within healthy limits -> stop kindly
  assert.equal(res.reachedGoal, false);
  assert.equal(res.shortfallKcal, 3220 - expectedTotal);
  assert.ok(res.shortfallKcal > 0);
  assert.ok(typeof res.kindMessage === "string" && res.kindMessage.length > 0);
  assert.ok(typeof res.changesSummary === "string" && res.changesSummary.includes("Dinner:"));
  assert.ok(res.itemDiffs.dinner.length > 0);
});

test("adjustRemainingPlan trims high-fat low-protein items to stay within 115% of fat target when menu allows", () => {
  const plan = {
    dateKey: "2026-12-28",
    createdAt: 1000,
    targets: { kcal: 2000, protein: 80, carbs: 270, fat: 55 }, // 115% cap = 63.25 g
    meals: {
      breakfast: [],
      lunch: [],
      snacks: [],
      dinner: [
        {
          dish: "Paneer Butter Masala",
          quantity: 1.5,
          unit: "katori",
          grams: 225,
          kcal: 484,
          protein: 16.9,
          carbs: 18.5,
          fat: 38.3,
          per100g: { kcal: 215, protein: 7.5, carbs: 8.2, fat: 17 }
        },
        {
          dish: "Yellow Dal",
          quantity: 1,
          unit: "katori",
          grams: 150,
          kcal: 165,
          protein: 9,
          carbs: 22.5,
          fat: 4.5,
          per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 }
        },
        {
          dish: "Chapati",
          quantity: 3,
          unit: "pieces",
          grams: 120,
          kcal: 360,
          protein: 12,
          carbs: 64,
          fat: 5.3,
          per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 }
        }
      ]
    },
    canteenAddOns: []
  };

  const todayMeals = [
    {
      id: "l1",
      mealType: "lunch",
      timestamp: new Date(2026, 11, 28, 13, 0).getTime(),
      items: [{ id: "i1", item: "Heavy lunch", kcal: 990, protein: 35, carbs: 120, fat: 38 }]
    }
  ];

  const res = adjustRemainingPlan(plan, todayMeals, new Date(2026, 11, 28, 14, 0));
  assert.equal(res.adjusted, true);
  assert.ok(
    res.nextPlan.totals.fat <= 55 * 1.15 + 1,
    `Expected projected fat <= ~63g, got ${res.nextPlan.totals.fat}g`
  );
  // Ensure banned phrases never appear
  assert.doesNotMatch(res.kindMessage, /finishes today['’]s target|protein done for today/i);
  assert.doesNotMatch(res.changesSummary, /finishes today['’]s target|protein done for today/i);
});
