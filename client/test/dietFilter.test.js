import test from "node:test";
import assert from "node:assert/strict";
import { filterMenuForDiet, formatMenuDate, isMenuStale } from "../src/lib/dietFilter.js";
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
