import test from "node:test";
import assert from "node:assert/strict";
import { filterMenuForDiet, formatMenuDate, isMenuStale } from "../src/lib/dietFilter.js";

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
