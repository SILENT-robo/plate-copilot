import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateMealTotals,
  createManualItem,
  formatUncountedNotice,
  normalizeAnalyzedItem,
  stepItemPortion
} from "../src/lib/nutrition.js";

test("stepItemPortion recalculates kcal, macros, and likely range deterministically", () => {
  const dal = normalizeAnalyzedItem({
    id: "dal-1",
    item: "Yellow dal",
    count: 1,
    grams: 150,
    low: 120,
    high: 180,
    kcal: 180,
    protein: 9,
    carbs: 27,
    fat: 4.5,
    per100g: { kcal: 120, protein: 6, carbs: 18, fat: 3 },
    confidence: "high",
    nutritionSource: "gemini-estimate"
  });

  const larger = stepItemPortion(dal, 1); // +75 g -> 225 g
  assert.equal(larger.grams, 225);
  assert.equal(larger.kcal, 270);
  assert.equal(larger.protein, 13.5);
  assert.equal(larger.carbs, 40.5);
  assert.equal(larger.fat, 6.8);
  assert.equal(larger.low, 180);
  assert.equal(larger.high, 270);
});

test("manual items with blank kcal/protein stay null and are flagged as not counted", () => {
  const analyzed = normalizeAnalyzedItem({
    id: "1",
    item: "Chapati",
    count: 2,
    grams: 60,
    kcal: 180,
    protein: 6,
    carbs: 32,
    fat: 2.4
  });

  const unknownBoth = createManualItem({
    id: "2",
    name: "Hostel halwa",
    amountText: "1 small bowl",
    kcal: null,
    protein: null
  });
  assert.equal(unknownBoth.kcal, null);
  assert.equal(unknownBoth.protein, null);
  assert.equal(unknownBoth.nutritionSource, "user-entry");

  const unknownProtein = createManualItem({
    id: "3",
    name: "Tea with sugar",
    amountText: "1 cup",
    kcal: 80,
    protein: null
  });

  const oneMissing = calculateMealTotals([analyzed, unknownBoth]);
  assert.equal(oneMissing.kcal, 180);
  assert.equal(oneMissing.protein, 6);
  assert.equal(oneMissing.uncountedCount, 1);
  assert.equal(formatUncountedNotice(oneMissing.uncountedCount), "1 item not counted");

  const twoMissing = calculateMealTotals([analyzed, unknownBoth, unknownProtein]);
  assert.equal(twoMissing.kcal, 260);
  assert.equal(twoMissing.protein, 6);
  assert.equal(twoMissing.uncountedCount, 2);
  assert.equal(formatUncountedNotice(twoMissing.uncountedCount), "2 items not counted");
  assert.equal(formatUncountedNotice(0), "");
});
