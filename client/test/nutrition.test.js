import test from "node:test";
import assert from "node:assert/strict";
import {
  applyFoodMatchToItem,
  calculateMealTotals,
  capitalizeFoodName,
  createItemFromFoodMatch,
  createManualItem,
  formatNumber,
  formatNutritionSource,
  formatUncountedNotice,
  normalizeAnalyzedItem,
  stepItemPortion
} from "../src/lib/nutrition.js";
import { formatDishName, formatNumberUnit } from "../src/lib/dishFormat.js";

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

test("capitalization, comma formatting, whole-gram totals, and source labels follow Phase 2 rules", () => {
  assert.equal(capitalizeFoodName("yellow dal"), "Yellow dal");
  assert.equal(formatNumber(1147), "1,147");
  assert.equal(formatNutritionSource("typical-value"), "Typical value");
  assert.equal(formatNutritionSource("gemini-estimate"), "Gemini estimate");
  assert.equal(formatNutritionSource("user-entry"), "Added by you");

  const itemA = normalizeAnalyzedItem({
    id: "a",
    item: "poha",
    count: 1,
    grams: 150,
    kcal: 210,
    protein: 4.6,
    carbs: 37.4,
    fat: 4.8
  });
  assert.equal(itemA.item, "Poha");

  const itemB = normalizeAnalyzedItem({
    id: "b",
    item: "curd",
    count: 1,
    grams: 100,
    kcal: 62,
    protein: 3.8,
    carbs: 4.4,
    fat: 3.1
  });

  const totals = calculateMealTotals([itemA, itemB]);
  assert.equal(totals.kcal, 272);
  assert.equal(totals.protein, 8);
  assert.equal(totals.carbs, 42);
  assert.equal(totals.fat, 8);
});

test("food search matches create typical-value items and replace existing item nutrition", () => {
  const match = {
    dish: "paneer butter masala",
    per100g: { kcal: 215, protein: 7.5, carbs: 8.2, fat: 17 },
    defaultGrams: 150,
    nutritionSource: "typical-value"
  };

  const created = createItemFromFoodMatch(match, "f1");
  assert.equal(created.item, "Paneer butter masala");
  assert.equal(created.nutritionSource, "typical-value");
  assert.equal(created.kcal, 323);
  assert.equal(created.protein, 11.3);

  const existing = normalizeAnalyzedItem({
    id: "f2",
    item: "Red curry",
    grams: 200,
    kcal: 280,
    protein: 6,
    carbs: 20,
    fat: 18,
    nutritionSource: "gemini-estimate"
  });
  const replaced = applyFoodMatchToItem(existing, match);
  assert.equal(replaced.item, "Paneer butter masala");
  assert.equal(replaced.grams, 200);
  assert.equal(replaced.kcal, 430);
  assert.equal(replaced.nutritionSource, "typical-value");
});

test("F12: formatted numbers, prices with ₹, prose, and Devanagari text have no punctuation gaps", () => {
  // Numbers with commas and units
  assert.equal(formatNumber(2680), "2,680");
  assert.equal(formatNumber(1200), "1,200");
  assert.equal(formatNumberUnit(formatNumber(2680), "kcal"), "2,680\u00A0kcal");
  assert.equal(formatNumberUnit("1.8", "litres"), "1.8\u00A0litres");
  assert.doesNotMatch(formatNumberUnit(formatNumber(2680), "kcal"), /\s+[,.]|[,.]\s+(?=\d)/);

  // Prices with ₹
  assert.equal(`₹${formatNumber(30)}`, "₹30");
  assert.equal(`₹${formatNumber(1200)}`, "₹1,200");
  assert.doesNotMatch(`₹${formatNumber(1200)}`, /\s+,|,\s+|₹\s+/);

  // Hindi/Devanagari dish names stay untouched with tight commas
  const hindiList = "दाल, पनीर, चावल, रोटी";
  assert.equal(formatDishName(hindiList), hindiList);
  assert.equal(formatDishName("पनीर करी"), "पनीर करी");
  assert.doesNotMatch(formatDishName(hindiList), /\s+,/);
});
