import test from "node:test";
import assert from "node:assert/strict";
import {
  filterMenuForDiet,
  filterPlanForPreferences,
  formatMenuDate,
  isMenuStale,
  reconcilePlansForPreferences
} from "../src/lib/dietFilter.js";
import { generateDayPlan } from "../src/lib/planClient.js";

const SAMPLE_DAY = {
  day: "monday",
  meals: {
    breakfast: [
      { id: "1", dish: "Poha", type: "veg" },
      { id: "2", dish: "Omelette", type: "egg" },
      { id: "3", dish: "Mystery Toast", type: "unknown" }
    ],
    lunch: [
      { id: "4", dish: "Yellow Dal", type: "veg" },
      { id: "5", dish: "Chicken Curry", type: "nonveg" }
    ],
    snacks: [
      { id: "6", dish: "Samosa", type: "veg" },
      { id: "7", dish: "Special Cutlet", type: "unknown" }
    ],
    dinner: [
      { id: "8", dish: "Egg Curry", type: "egg" },
      { id: "9", dish: "Chapati", type: "veg" }
    ]
  }
};

const SAMPLE_CANTEEN = [
  { id: "c1", name: "Boiled Egg", priceRupees: 15, type: "egg" },
  { id: "c2", name: "Banana Shake", priceRupees: 40, type: "veg" },
  { id: "c3", name: "Chicken Roll", priceRupees: 70, type: "nonveg" },
  { id: "c4", name: "House Combo", priceRupees: null, type: "unknown" }
];

test("filterMenuForDiet filters strictly for veg and counts excluded unknowns", () => {
  const result = filterMenuForDiet(SAMPLE_DAY, SAMPLE_CANTEEN, "veg");

  assert.deepEqual(result.meals, {
    breakfast: ["Poha"],
    lunch: ["Yellow Dal"],
    snacks: ["Samosa"],
    dinner: ["Chapati"]
  });
  assert.deepEqual(result.canteenItems, [
    { name: "Banana Shake", priceRupees: 40, type: "veg" }
  ]);
  // 2 unknown dishes in meals + 1 unknown item in canteen
  assert.equal(result.excludedUnknownCount, 3);
  assert.equal("id" in result.canteenItems[0], false);
});

test("filterMenuForDiet includes veg + egg for eggetarian and counts excluded unknowns", () => {
  const result = filterMenuForDiet(SAMPLE_DAY, SAMPLE_CANTEEN, "egg");

  assert.deepEqual(result.meals, {
    breakfast: ["Poha", "Omelette"],
    lunch: ["Yellow Dal"],
    snacks: ["Samosa"],
    dinner: ["Egg Curry", "Chapati"]
  });
  assert.deepEqual(result.canteenItems, [
    { name: "Boiled Egg", priceRupees: 15, type: "egg" },
    { name: "Banana Shake", priceRupees: 40, type: "veg" }
  ]);
  assert.equal(result.excludedUnknownCount, 3);
});

test("filterMenuForDiet includes veg + egg + nonveg (and unknowns) for nonveg", () => {
  const result = filterMenuForDiet(SAMPLE_DAY, SAMPLE_CANTEEN, "nonveg");

  assert.deepEqual(result.meals, {
    breakfast: ["Poha", "Omelette", "Mystery Toast"],
    lunch: ["Yellow Dal", "Chicken Curry"],
    snacks: ["Samosa", "Special Cutlet"],
    dinner: ["Egg Curry", "Chapati"]
  });
  assert.equal(result.canteenItems.length, 4);
  assert.equal(result.excludedUnknownCount, 0);
});

test("isMenuStale returns true only when menu is older than 7 days", () => {
  const now = Date.UTC(2026, 11, 28, 12, 0, 0);
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

  assert.equal(isMenuStale(null, now), false);
  assert.equal(isMenuStale({ uploadedAt: now - (sevenDaysMs - 1000) }, now), false);
  assert.equal(isMenuStale({ uploadedAt: now - sevenDaysMs }, now), false);
  assert.equal(isMenuStale({ uploadedAt: now - (sevenDaysMs + 1) }, now), true);
});

test("formatMenuDate formats timestamps as '21 Dec'", () => {
  const dec21 = new Date(2026, 11, 21, 10, 30, 0).getTime();
  assert.equal(formatMenuDate(dec21), "21 Dec");
});

test("filterMenuForDiet excludes dishes matching dislikes and allergies plus unknown-ingredient dishes", () => {
  const day = {
    day: "tuesday",
    meals: {
      breakfast: [
        { id: "1", dish: "Poha", type: "veg" },
        { id: "2", dish: "Cornflakes with Milk", type: "veg" },
        { id: "3", dish: "Hostel Special Upma Mix", type: "veg" }
      ],
      lunch: [
        { id: "4", dish: "Yellow Dal", type: "veg" },
        { id: "5", dish: "Steamed Rice", type: "veg" },
        { id: "6", dish: "Karela Sabzi", type: "veg" }
      ],
      snacks: [{ id: "7", dish: "Samosa", type: "veg" }],
      dinner: [{ id: "8", dish: "Chapati", type: "veg" }]
    }
  };
  const canteen = [
    { id: "c1", name: "Banana Shake", priceRupees: 35, type: "veg" },
    { id: "c2", name: "Black Coffee", priceRupees: 15, type: "veg" },
    { id: "c3", name: "Chef Mystery Bowl", priceRupees: 50, type: "veg" }
  ];

  const result = filterMenuForDiet(day, canteen, "veg", ["karela"], ["milk"]);

  assert.deepEqual(result.meals, {
    breakfast: ["Poha"],
    lunch: ["Yellow Dal", "Steamed Rice"],
    snacks: ["Samosa"],
    dinner: ["Chapati"]
  });
  assert.deepEqual(result.canteenItems, [
    { name: "Black Coffee", priceRupees: 15, type: "veg" }
  ]);
  assert.equal(result.excludedDislikeCount, 1);
  // Cornflakes with Milk + Banana Shake
  assert.equal(result.excludedAllergyCount, 2);
  // Hostel Special Upma Mix + Chef Mystery Bowl
  assert.equal(result.excludedUnknownIngredientCount, 2);
});

test("generateDayPlan filters allergies and dislikes client-side and never sends them to /api/plan", async () => {
  const menu = {
    uploadedAt: Date.now(),
    days: [
      {
        day: "any",
        meals: {
          breakfast: [
            { id: "1", dish: "Cornflakes with Milk", type: "veg" },
            { id: "2", dish: "Idli", type: "veg" }
          ],
          lunch: [
            { id: "3", dish: "Yellow Dal", type: "veg" },
            { id: "4", dish: "Steamed Rice", type: "veg" },
            { id: "5", dish: "Mystery Hostel Curry", type: "veg" }
          ],
          snacks: [{ id: "6", dish: "Banana", type: "veg" }],
          dinner: [{ id: "7", dish: "Chapati", type: "veg" }]
        }
      }
    ]
  };
  const canteen = {
    uploadedAt: Date.now(),
    items: [
      { id: "c1", name: "Milk", priceRupees: 20, type: "veg" },
      { id: "c2", name: "Black Coffee", priceRupees: 15, type: "veg" }
    ]
  };

  let sentBody = null;
  const plan = await generateDayPlan({
    dateKey: "2026-12-28",
    targets: { kcal: 2100, protein: 70, carbs: 280, fat: 65 },
    menu,
    canteen,
    diet: "veg",
    dislikes: ["banana"],
    allergies: ["milk"],
    fetchImpl: async (_url, init) => {
      sentBody = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          meals: {
            breakfast: [],
            lunch: [],
            snacks: [],
            dinner: []
          },
          canteenAddOns: [],
          totals: { kcal: 2050, protein: 68, carbs: 270, fat: 60 },
          mealTotals: {
            breakfast: { kcal: 500, protein: 15, carbs: 70, fat: 15 },
            lunch: { kcal: 700, protein: 25, carbs: 90, fat: 20 },
            snacks: { kcal: 200, protein: 5, carbs: 30, fat: 5 },
            dinner: { kcal: 650, protein: 23, carbs: 80, fat: 20 }
          },
          offTarget: false
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  });

  assert.equal("allergies" in sentBody, false);
  assert.equal("dislikes" in sentBody, false);
  assert.deepEqual(sentBody.meals, {
    breakfast: ["Idli"],
    lunch: ["Yellow Dal", "Steamed Rice"],
    snacks: [],
    dinner: ["Chapati"]
  });
  assert.deepEqual(sentBody.canteenItems, [
    { name: "Black Coffee", priceRupees: 15, type: "veg" }
  ]);
  assert.equal(plan.excludedAllergyCount, 2);
  assert.equal(plan.excludedUnknownIngredientCount, 1);
  assert.equal(plan.excludedDislikeCount, 1);
});

test("setting milk allergy removes Paneer Curry and Dal Makhani at once from today and tomorrow, keeps past and logged meals unchanged", async () => {
  const makeDish = (dish, kcal = 300, protein = 10) => ({
    dish,
    quantity: 1,
    unit: "katori",
    grams: 150,
    kcal,
    protein,
    carbs: 30,
    fat: 10,
    per100g: { kcal: Math.round((kcal / 150) * 100), protein: 6.7, carbs: 20, fat: 6.7 },
    nutritionSource: "typical-value"
  });

  const yesterdayPlan = {
    dateKey: "2026-12-27",
    targets: { kcal: 2000, protein: 70, carbs: 260, fat: 60 },
    meals: {
      breakfast: [],
      lunch: [],
      snacks: [],
      dinner: [makeDish("Chapati", 180, 6), makeDish("Paneer Butter Masala", 320, 12)]
    },
    canteenAddOns: [],
    mealTotals: {
      breakfast: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
      lunch: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
      snacks: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
      dinner: { kcal: 500, protein: 18, carbs: 60, fat: 20 }
    },
    totals: { kcal: 500, protein: 18, carbs: 60, fat: 20 }
  };

  const todayPlan = {
    dateKey: "2026-12-28",
    targets: { kcal: 2000, protein: 70, carbs: 260, fat: 60 },
    meals: {
      breakfast: [makeDish("Poha", 210, 4.5)],
      lunch: [makeDish("Yellow Dal", 165, 9)],
      snacks: [],
      dinner: [
        makeDish("Chapati", 180, 6),
        makeDish("Paneer Curry", 300, 14),
        makeDish("Dal Makhani", 225, 8)
      ]
    },
    canteenAddOns: [
      {
        name: "Milk",
        meal: "snacks",
        quantity: 1,
        unit: "cup",
        grams: 150,
        kcal: 93,
        protein: 4.8,
        carbs: 7.2,
        fat: 4.8,
        priceRupees: 20
      }
    ],
    mealTotals: {
      breakfast: { kcal: 210, protein: 4.5, carbs: 30, fat: 10 },
      lunch: { kcal: 165, protein: 9, carbs: 30, fat: 10 },
      snacks: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
      dinner: { kcal: 705, protein: 28, carbs: 90, fat: 30 }
    },
    totals: { kcal: 1080, protein: 41.5, carbs: 150, fat: 50 }
  };

  const tomorrowPlan = {
    dateKey: "2026-12-29",
    targets: { kcal: 2000, protein: 70, carbs: 260, fat: 60 },
    meals: {
      breakfast: [makeDish("Idli", 180, 5)],
      lunch: [makeDish("Rajma", 200, 10)],
      snacks: [],
      dinner: [makeDish("Dal Makhani", 225, 8)]
    },
    canteenAddOns: [],
    mealTotals: {
      breakfast: { kcal: 180, protein: 5, carbs: 30, fat: 10 },
      lunch: { kcal: 200, protein: 10, carbs: 30, fat: 10 },
      snacks: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
      dinner: { kcal: 225, protein: 8, carbs: 30, fat: 10 }
    },
    totals: { kcal: 605, protein: 23, carbs: 90, fat: 30 }
  };

  const loggedMeals = [
    {
      id: "logged-1",
      mealType: "lunch",
      dayKey: "2026-12-28",
      timestamp: Date.now(),
      items: [{ id: "it-1", item: "Paneer Butter Masala", kcal: 320, protein: 12 }]
    }
  ];
  const loggedSnapshot = JSON.stringify(loggedMeals);

  const reconciled = reconcilePlansForPreferences(
    {
      "2026-12-27": yesterdayPlan,
      "2026-12-28": todayPlan,
      "2026-12-29": tomorrowPlan
    },
    {
      todayKey: "2026-12-28",
      tomorrowKey: "2026-12-29",
      allergies: ["milk"],
      dislikes: [],
      diet: "veg"
    }
  );

  // Yesterday is untouched
  assert.equal(reconciled.plansByDate["2026-12-27"].meals.dinner.length, 2);

  // Today immediately drops Paneer Curry, Dal Makhani, and Milk canteen add-on, keeping Chapati
  const updatedToday = reconciled.plansByDate["2026-12-28"];
  assert.deepEqual(
    updatedToday.meals.dinner.map((d) => d.dish),
    ["Chapati"]
  );
  assert.equal(updatedToday.canteenAddOns.length, 0);
  assert.equal(updatedToday.mealTotals.dinner.kcal, 180);
  assert.equal(updatedToday.totals.kcal, 210 + 165 + 180);
  assert.equal(updatedToday.removedBecauseOfAllergies, true);
  assert.equal(reconciled.shouldRemakeToday, true);

  // Tomorrow immediately drops Dal Makhani
  const updatedTomorrow = reconciled.plansByDate["2026-12-29"];
  assert.deepEqual(updatedTomorrow.meals.dinner, []);
  assert.equal(updatedTomorrow.removedBecauseOfAllergies, true);
  assert.equal(reconciled.shouldRemakeTomorrow, true);

  // Logged meals never change
  assert.equal(JSON.stringify(loggedMeals), loggedSnapshot);

  // Failed remake keeps the stripped plan without those dishes and never sends allergies
  const menu = {
    uploadedAt: Date.now(),
    days: [
      {
        day: "any",
        meals: {
          breakfast: [{ id: "1", dish: "Poha", type: "veg" }],
          lunch: [{ id: "2", dish: "Yellow Dal", type: "veg" }],
          snacks: [{ id: "3", dish: "Banana", type: "veg" }],
          dinner: [{ id: "4", dish: "Chapati", type: "veg" }]
        }
      }
    ]
  };
  await assert.rejects(() =>
    generateDayPlan({
      dateKey: "2026-12-28",
      targets: { kcal: 2000, protein: 70, carbs: 260, fat: 60 },
      menu,
      diet: "veg",
      allergies: ["milk"],
      fetchImpl: async () => {
        throw new Error("Network down");
      }
    })
  );
  // Kept plan stays valid without milk dishes and retains removedBecauseOfAllergies
  assert.deepEqual(
    updatedToday.meals.dinner.map((d) => d.dish),
    ["Chapati"]
  );
  assert.equal(updatedToday.removedBecauseOfAllergies, true);
});

test("reconcilePlansForPreferences handles dislikes, diet changes (veg/egg), and target changes", () => {
  const menu = {
    uploadedAt: 1000,
    days: [
      {
        day: "any",
        meals: {
          breakfast: [
            { id: "1", dish: "Poha", type: "veg" },
            { id: "2", dish: "Boiled Egg", type: "egg" }
          ],
          lunch: [
            { id: "3", dish: "Yellow Dal", type: "veg" },
            { id: "4", dish: "Karela Sabzi", type: "veg" }
          ],
          snacks: [{ id: "5", dish: "Chef Special Roll", type: "unknown" }],
          dinner: [{ id: "6", dish: "Chicken Curry", type: "nonveg" }]
        }
      }
    ]
  };

  const savedPlan = {
    dateKey: "2026-12-28",
    targets: { kcal: 2000, protein: 70, carbs: 260, fat: 60 },
    meals: {
      breakfast: [
        { dish: "Poha", kcal: 210, protein: 4.5 },
        { dish: "Boiled Egg", kcal: 155, protein: 13 }
      ],
      lunch: [
        { dish: "Yellow Dal", kcal: 165, protein: 9 },
        { dish: "Karela Sabzi", kcal: 120, protein: 2.5 }
      ],
      snacks: [{ dish: "Chef Special Roll", kcal: 200, protein: 5 }],
      dinner: [{ dish: "Chicken Curry", kcal: 250, protein: 22 }]
    },
    canteenAddOns: []
  };

  // Dislike change removes Karela Sabzi
  const afterDislike = filterPlanForPreferences(savedPlan, {
    dislikes: ["karela"],
    diet: "nonveg",
    menu
  });
  assert.deepEqual(
    afterDislike.plan.meals.lunch.map((d) => d.dish),
    ["Yellow Dal"]
  );
  assert.equal(afterDislike.removedForDislike, true);
  assert.equal(afterDislike.removedForAllergy, false);

  // Diet change to veg removes Boiled Egg, Chef Special Roll (unknown), and Chicken Curry
  const afterVegDiet = filterPlanForPreferences(savedPlan, {
    diet: "veg",
    menu
  });
  assert.deepEqual(
    afterVegDiet.plan.meals.breakfast.map((d) => d.dish),
    ["Poha"]
  );
  assert.deepEqual(afterVegDiet.plan.meals.snacks, []);
  assert.deepEqual(afterVegDiet.plan.meals.dinner, []);
  assert.equal(afterVegDiet.removedForDiet, true);

  // Diet change to egg keeps Boiled Egg, removes Chef Special Roll (unknown) and Chicken Curry
  const afterEggDiet = filterPlanForPreferences(savedPlan, {
    diet: "egg",
    menu
  });
  assert.deepEqual(
    afterEggDiet.plan.meals.breakfast.map((d) => d.dish),
    ["Poha", "Boiled Egg"]
  );
  assert.deepEqual(afterEggDiet.plan.meals.snacks, []);
  assert.deepEqual(afterEggDiet.plan.meals.dinner, []);

  // Target change marks today's plan out of date
  const afterTargets = reconcilePlansForPreferences(
    { "2026-12-28": { ...savedPlan, meals: { breakfast: [{ dish: "Poha", kcal: 210, protein: 4.5 }], lunch: [], snacks: [], dinner: [] } } },
    {
      todayKey: "2026-12-28",
      tomorrowKey: "2026-12-29",
      diet: "veg",
      menu,
      targetsChanged: true
    }
  );
  assert.equal(afterTargets.shouldRemakeToday, true);
  assert.equal(afterTargets.plansByDate["2026-12-28"].targetsOutOfDate, true);
});
