import test from "node:test";
import assert from "node:assert/strict";
import {
  applyFoodMatchToItem,
  calculateMealTotals,
  capitalizeFoodName,
  computeMacroSummary,
  createItemFromFoodMatch,
  createManualItem,
  formatAllFourMacrosLine,
  formatMacroLine,
  formatMissingMacrosNotice,
  formatNumber,
  formatNutritionSource,
  formatPacketMissingMacroNote,
  formatUncountedNotice,
  normalizeAnalyzedItem,
  resolveItemMacros,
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

test("resolveItemMacros backfills missing carbs/fat from per100g or dish table, never from-packet", () => {
  // Known dish missing carbs and fat -> backfilled from dishesTable (Yellow Dal: 110/6/15/3 per 100g)
  const legacyDal = { id: "d1", item: "Yellow dal", grams: 150, kcal: 165, protein: 9 };
  const resolvedDal = resolveItemMacros(legacyDal);
  assert.equal(resolvedDal.backfilled, true);
  assert.equal(resolvedDal.carbs, 22.5);
  assert.equal(resolvedDal.fat, 4.5);
  assert.equal(resolvedDal.missingCarbs, false);
  assert.equal(resolvedDal.missingFat, false);

  // Known dish without grams uses spec.gramsPerUnit * count (Chapati: 40g/piece, 300/10/53.3/4.4)
  const legacyRoti = { id: "r1", item: "Chapati", count: 2, kcal: 240, protein: 8 };
  const resolvedRoti = resolveItemMacros(legacyRoti);
  assert.equal(resolvedRoti.backfilled, true);
  assert.ok(Math.abs(resolvedRoti.carbs - (80 * 53.3) / 100) < 0.01);
  assert.ok(Math.abs(resolvedRoti.fat - (80 * 4.4) / 100) < 0.01);

  // per100g takes precedence over dish table
  const withPer100 = {
    id: "p1",
    item: "Yellow dal",
    grams: 100,
    kcal: 120,
    protein: 6,
    per100g: { kcal: 120, protein: 6, carbs: 18, fat: 2.5 }
  };
  const resolvedPer100 = resolveItemMacros(withPer100);
  assert.equal(resolvedPer100.backfilled, true);
  assert.equal(resolvedPer100.carbs, 18);
  assert.equal(resolvedPer100.fat, 2.5);

  // Packet item MUST NEVER fabricate missing macros from dish table
  const packetPartial = {
    id: "pk1",
    item: "Curd",
    grams: 100,
    kcal: 60,
    protein: 3.5,
    carbs: null,
    fat: null,
    nutritionSource: "from-packet"
  };
  const resolvedPacket = resolveItemMacros(packetPartial);
  assert.equal(resolvedPacket.backfilled, false);
  assert.equal(resolvedPacket.carbs, null);
  assert.equal(resolvedPacket.fat, null);
  assert.equal(resolvedPacket.missingCarbs, true);
  assert.equal(resolvedPacket.missingFat, true);
  assert.equal(formatPacketMissingMacroNote(packetPartial), "Carbs and fat: not on the packet");
  assert.equal(formatPacketMissingMacroNote({ ...packetPartial, fat: 3 }), "Carbs: not on the packet");
  assert.equal(formatPacketMissingMacroNote({ ...packetPartial, carbs: 4.7 }), "Fat: not on the packet");
  assert.equal(formatPacketMissingMacroNote({ ...packetPartial, carbs: 4.7, fat: 3 }), "");
  assert.equal(formatPacketMissingMacroNote(legacyDal), "");
});

test("calculateMealTotals and computeMacroSummary handle missing notices, rounding once, and over-target flags", () => {
  const unknownItem = { id: "u1", item: "Mystery hostel sabzi", grams: 150, kcal: 140, protein: 4 };
  const totalsOne = calculateMealTotals([unknownItem]);
  assert.equal(totalsOne.missingCarbsCount, 1);
  assert.equal(totalsOne.missingFatCount, 1);
  assert.equal(totalsOne.missingCarbsAndFatCount, 1);
  assert.equal(totalsOne.missingMacrosNotice, "carbs and fat not known for 1 food");

  assert.equal(
    formatMissingMacrosNotice({ missingCarbsCount: 2, missingFatCount: 2, missingCarbsAndFatCount: 2 }),
    "carbs and fat not known for 2 foods"
  );
  assert.equal(
    formatMissingMacrosNotice({ missingCarbsCount: 1, missingFatCount: 0, missingCarbsAndFatCount: 0 }),
    "carbs not known for 1 food"
  );
  assert.equal(
    formatMissingMacrosNotice({ missingCarbsCount: 0, missingFatCount: 2, missingCarbsAndFatCount: 0 }),
    "fat not known for 2 foods"
  );
  assert.equal(
    formatMissingMacrosNotice({ missingCarbsCount: 2, missingFatCount: 1, missingCarbsAndFatCount: 1 }),
    "carbs not known for 2 foods, fat not known for 1 food"
  );
  assert.equal(
    formatMissingMacrosNotice({ missingCarbsCount: 0, missingFatCount: 0, missingCarbsAndFatCount: 0 }),
    ""
  );

  // Round once at end
  const summary = computeMacroSummary({
    meals: [
      { items: [{ id: "a", item: "A", kcal: 100.4, protein: 10.4, carbs: 20.4, fat: 5.4 }] },
      { items: [{ id: "b", item: "B", kcal: 100.4, protein: 10.4, carbs: 20.4, fat: 5.4 }] }
    ],
    targets: { kcal: 200, protein: 30, carbs: 40, fat: 15 }
  });
  assert.deepEqual(summary.eaten, { kcal: 201, protein: 21, carbs: 41, fat: 11 });
  assert.deepEqual(summary.target, { kcal: 200, protein: 30, carbs: 40, fat: 15 });
  assert.deepEqual(summary.left, { kcal: 0, protein: 9, carbs: 0, fat: 4 });
  assert.deepEqual(summary.over, { kcal: true, protein: false, carbs: true, fat: false });
  assert.equal(summary.anyMacroOver, true);
  assert.equal(summary.anyOver, true);
  assert.equal(summary.hasTargets, true);

  assert.equal(
    formatMacroLine({ protein: 34, carbs: 180, fat: 42 }),
    "34\u00A0g protein, 180\u00A0g carbs, 42\u00A0g fat"
  );
  assert.equal(
    formatMacroLine({ protein: 34, carbs: 180, fat: 42 }, { compact: true }),
    "P 34\u00A0g, C 180\u00A0g, F 42\u00A0g"
  );
  assert.equal(
    formatMacroLine({ protein: 34, carbs: 180, fat: 42 }, { nbsp: false }),
    "34 g protein, 180 g carbs, 42 g fat"
  );
  assert.equal(
    formatAllFourMacrosLine({ kcal: 2772, protein: 104, carbs: 380, fat: 82 }),
    "2,772\u00A0kcal, 104\u00A0g protein, 380\u00A0g carbs, 82\u00A0g fat"
  );
  assert.equal(
    formatAllFourMacrosLine({ kcal: 2772, protein: 104, carbs: 380, fat: 82 }, { nbsp: false }),
    "2,772 kcal, 104 g protein, 380 g carbs, 82 g fat"
  );
});
