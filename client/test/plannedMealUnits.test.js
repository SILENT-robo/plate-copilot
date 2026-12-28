import test from "node:test";
import assert from "node:assert/strict";
import { buildMealFromPlan } from "../src/lib/quickLog.js";
import { normalizeAnalyzedItem } from "../src/lib/nutrition.js";
import { classifyPortionType, formatStoryPortion } from "../src/lib/portions.js";
import { formatDiffPortion } from "../src/home/homeLogic.js";
import { formatCheckLogPortion } from "../src/photo/checkLogLogic.js";
import { formatPhotoPortion, normalizePhotoItemForDisplay } from "../src/photo/labelBoxes.js";
import { formatCleanPortion } from "../src/lib/commandRouter.js";
import { formatDayDishLabel } from "../src/week/weekLogic.js";
import { formatFavouriteSummary } from "../src/pages/pagesHelpers.js";

test("Item 6: buildMealFromPlan keeps exact unit, quantity, and grams for planned dishes not in dish table", () => {
  const plan = {
    meals: {
      lunch: [
        { dish: "Punjabi rajma masala", quantity: 1.5, unit: "katori", grams: 300, kcal: 390, protein: 21, carbs: 54, fat: 9, per100g: { kcal: 130, protein: 7, carbs: 18, fat: 3 } },
        { dish: "Dum peas pulav", quantity: 300, unit: "grams", grams: 300, kcal: 420, protein: 9, carbs: 72, fat: 10.5, per100g: { kcal: 140, protein: 3, carbs: 24, fat: 3.5 } },
        { dish: "Chef Special Veg Handi", quantity: 1.5, unit: "katori", grams: 225, kcal: 270, protein: 9, carbs: 24, fat: 15, per100g: { kcal: 120, protein: 4, carbs: 10.7, fat: 6.7 } }
      ]
    }
  };

  const meal = buildMealFromPlan(plan, "lunch", new Date("2026-12-28T13:00:00"));
  assert.ok(meal);
  assert.equal(meal.items.length, 3);

  const [rajma, pulav, handi] = meal.items;

  // Punjabi rajma masala: keeps 1.5 katori, 300 g (NEVER rounded to piece count "2")
  assert.equal(rajma.unit, "katori");
  assert.equal(rajma.quantity, 1.5);
  assert.equal(rajma.grams, 300);
  assert.equal(formatCheckLogPortion(rajma), "1½\u00A0katori");
  assert.equal(formatPhotoPortion(rajma), "1½\u00A0katori");
  assert.equal(formatDiffPortion(rajma), "1½\u00A0katori");
  assert.equal(formatCleanPortion(rajma), "1½\u00A0katori");
  assert.doesNotMatch(formatDayDishLabel(rajma, 0), /^2\b/);

  // Dum peas pulav: keeps 300 g (unit: "grams", NEVER overwritten to "katori" or "2")
  assert.equal(pulav.unit, "grams");
  assert.equal(pulav.quantity, 300);
  assert.equal(pulav.grams, 300);
  assert.equal(normalizePhotoItemForDisplay(pulav).unit, "grams");
  assert.equal(formatCheckLogPortion(pulav), "300\u00A0g");
  assert.equal(formatPhotoPortion(pulav), "300\u00A0g");
  assert.equal(formatDiffPortion(pulav), "300\u00A0g");
  assert.equal(formatCleanPortion(pulav), "300\u00A0g");
  assert.match(formatDayDishLabel(pulav, 1), /300(?:\s|\u00A0)g/);
  assert.doesNotMatch(formatDayDishLabel(pulav, 1), /^2\b/);

  // Unknown menu dish with 1.5 katori
  assert.equal(handi.unit, "katori");
  assert.equal(handi.quantity, 1.5);
  assert.equal(handi.grams, 225);
  assert.equal(formatDiffPortion(handi), "1½\u00A0katori");

  // Favourites summary never drops dishes or turns them into "2"
  const favSummary = formatFavouriteSummary({ name: "My Lunch", mealType: "lunch", items: meal.items });
  assert.doesNotMatch(favSummary.dishesText, /\b2\s+punjabi|\b2\s+dum/i);
});

test("Item 6: legacy already-saved lines with unit: null and non-whole counts never round into piece counts", () => {
  const legacyRajma = { item: "Punjabi rajma masala", count: 1.5, unit: null, grams: 300, kcal: 390, protein: 21 };
  const legacyPulav = { item: "Dum peas pulav", count: 1.5, unit: null, grams: 300, kcal: 420, protein: 9 };
  const legacyUnknown = { item: "Hostel Mystery Crunch", count: 1.5, unit: null, grams: 300, kcal: 350, protein: 8 };
  const halfChapati = { item: "Chapati", unit: "pieces", quantity: 1.5, count: 1.5, grams: 60, kcal: 180, protein: 6 };

  assert.notEqual(classifyPortionType(legacyRajma), "countable");
  assert.notEqual(classifyPortionType(legacyPulav), "countable");
  assert.equal(classifyPortionType(legacyUnknown), "grams");

  for (const [label, it] of [
    ["legacyRajma", legacyRajma],
    ["legacyPulav", legacyPulav],
    ["legacyUnknown", legacyUnknown]
  ]) {
    assert.notEqual(formatCheckLogPortion(it), "2", `${label} Check`);
    assert.notEqual(formatPhotoPortion(it), "2", `${label} Photo`);
    assert.notEqual(formatDiffPortion(it), "2", `${label} Home`);
    assert.notEqual(formatCleanPortion(it), "2", `${label} Bar`);
    assert.doesNotMatch(formatDayDishLabel(it, 0), /^2\b/, `${label} Day`);
  }

  assert.equal(formatDiffPortion(legacyUnknown), "300\u00A0g");
  assert.equal(formatCleanPortion(legacyUnknown), "300\u00A0g");
  assert.equal(formatCheckLogPortion(legacyUnknown), "300\u00A0g");

  // Non-whole countable count (1.5 chapati) never rounds to "2"
  assert.equal(formatDiffPortion(halfChapati), "1½");
  assert.equal(formatCleanPortion(halfChapati), "1½");
  assert.equal(formatCheckLogPortion(halfChapati), "1½");
  assert.equal(formatPhotoPortion(halfChapati), "1½");
  assert.equal(formatStoryPortion(halfChapati), "1½");
});

test("Item 6: every unit survives buildMealFromPlan round-trip cleanly", () => {
  const unitCases = [
    { dish: "Chapati", quantity: 2, unit: "pieces", grams: 80 },
    { dish: "Bread Slice", quantity: 2, unit: "slice", grams: 70 },
    { dish: "Punjabi rajma masala", quantity: 1.5, unit: "katori", grams: 300 },
    { dish: "Tea", quantity: 1, unit: "cup", grams: 150 },
    { dish: "Lassi", quantity: 1, unit: "glass", grams: 200 },
    { dish: "Mint chutney", quantity: 2, unit: "tablespoon", grams: 30 },
    { dish: "Ghee", quantity: 1, unit: "teaspoon", grams: 5 },
    { dish: "Fryums", quantity: 1, unit: "handful", grams: 15 },
    { dish: "Dum peas pulav", quantity: 300, unit: "grams", grams: 300 },
    { dish: "Toned milk", quantity: 250, unit: "ml", grams: 250 },
    { dish: "Chole kulche", quantity: 1, unit: "plate", grams: 300 },
    { dish: "Fruit chaat", quantity: 1, unit: "bowl", grams: 180 },
    { dish: "Maggi", quantity: 1, unit: "packet", grams: 70 },
    { dish: "Lays chips", quantity: 1, unit: "small_packet", grams: 30 },
    { dish: "Thums Up", quantity: 1, unit: "bottle", grams: 250 },
    { dish: "Sprite", quantity: 1, unit: "can", grams: 300 },
    { dish: "Dairy Milk", quantity: 1, unit: "bar", grams: 24 },
    { dish: "Whey protein", quantity: 1, unit: "scoop", grams: 30 }
  ];

  const meal = buildMealFromPlan({ meals: { lunch: unitCases } }, "lunch", new Date("2026-12-28T13:00:00"));
  assert.equal(meal.items.length, unitCases.length);
  for (let i = 0; i < unitCases.length; i += 1) {
    const exp = unitCases[i];
    const got = meal.items[i];
    assert.equal(got.unit, exp.unit, `unit lost for ${exp.dish}`);
    assert.equal(got.quantity, exp.quantity, `quantity lost for ${exp.dish}`);
    assert.equal(got.grams, exp.grams, `grams lost for ${exp.dish}`);
    // Ensure normalizeAnalyzedItem is idempotent on unit/quantity/grams
    const renorm = normalizeAnalyzedItem(got, got.id);
    assert.equal(renorm.unit, exp.unit, `unit drifted after normalize for ${exp.dish}`);
    assert.equal(renorm.quantity, exp.quantity, `quantity drifted after normalize for ${exp.dish}`);
    assert.equal(renorm.grams, exp.grams, `grams drifted after normalize for ${exp.dish}`);
  }
});
