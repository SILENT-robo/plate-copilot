import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateMealTotals,
  computeMacroSummary,
  formatAllFourMacrosLine,
  formatMacroLine,
  formatMissingMacrosNotice,
  formatPacketMissingMacroNote,
  normalizeAnalyzedItem,
  resolveItemMacros
} from "../src/lib/nutrition.js";
import { computeNextBestBite } from "../src/lib/nextBestBite.js";
import { adjustRemainingPlan } from "../src/lib/planAdjust.js";

test("legacy meals backfill known dishes from dishesTable and surface missing notice for unknown dishes", () => {
  const legacyMeal = {
    id: "legacy-1",
    mealType: "lunch",
    dayKey: "2026-12-20",
    items: [
      { id: "i1", item: "Yellow Dal", grams: 150, kcal: 165, protein: 9 }, // known -> carbs 22.5, fat 4.5
      { id: "i2", item: "Chapati", count: 2, kcal: 240, protein: 8 }, // known via count*40g
      { id: "i3", item: "Hostel Mystery Bharta", grams: 150, kcal: 120, protein: 3 } // unknown -> missing both
    ]
  };

  const totals = calculateMealTotals(legacyMeal.items);
  assert.equal(totals.kcal, 525);
  assert.equal(totals.protein, 20);
  // carbs: 22.5 + 80*0.533 = 65.14 -> 65; fat: 4.5 + 80*0.044 = 8.02 -> 8
  assert.equal(totals.carbs, 65);
  assert.equal(totals.fat, 8);
  assert.equal(totals.missingCarbsCount, 1);
  assert.equal(totals.missingFatCount, 1);
  assert.equal(totals.missingCarbsAndFatCount, 1);
  assert.equal(totals.missingMacrosNotice, "carbs and fat not known for 1 food");

  const summary = computeMacroSummary({
    meals: [legacyMeal],
    targets: { kcal: 2000, protein: 80, carbs: 250, fat: 60 }
  });
  assert.deepEqual(summary.eaten, { kcal: 525, protein: 20, carbs: 65, fat: 8 });
  assert.deepEqual(summary.left, { kcal: 1475, protein: 60, carbs: 185, fat: 52 });
  assert.equal(summary.missingMacrosNotice, "carbs and fat not known for 1 food");
});

test("packet item missing carbs/fat never backfills from dish table and formats packet note", () => {
  const pkt = normalizeAnalyzedItem({
    id: "pkt-1",
    item: "Curd",
    grams: 100,
    kcal: 60,
    protein: 3.5,
    carbs: null,
    fat: 3,
    nutritionSource: "from-packet",
    missingMacros: ["carbs"]
  });
  assert.equal(pkt.carbs, null);
  assert.equal(pkt.fat, 3);
  assert.deepEqual(pkt.missingMacros, ["carbs"]);

  const resolved = resolveItemMacros(pkt);
  assert.equal(resolved.backfilled, false);
  assert.equal(resolved.carbs, null);
  assert.equal(resolved.missingCarbs, true);
  assert.equal(resolved.missingFat, false);
  assert.equal(formatPacketMissingMacroNote(pkt), "Carbs: not on the packet");

  const totals = calculateMealTotals([pkt]);
  assert.equal(totals.missingCarbsCount, 1);
  assert.equal(totals.missingFatCount, 0);
  assert.equal(totals.missingMacrosNotice, "carbs not known for 1 food");
});

test("single-source rounding consistency across computeMacroSummary and format helpers", () => {
  const items = [
    { id: "1", item: "A", kcal: 300.4, protein: 10.4, carbs: 40.4, fat: 8.4 },
    { id: "2", item: "B", kcal: 300.4, protein: 10.4, carbs: 40.4, fat: 8.4 }
  ];
  const summary = computeMacroSummary({
    items,
    targets: { kcal: 600, protein: 25, carbs: 80, fat: 20 }
  });
  assert.deepEqual(summary.eaten, { kcal: 601, protein: 21, carbs: 81, fat: 17 });
  assert.deepEqual(summary.left, { kcal: 0, protein: 4, carbs: 0, fat: 3 });
  assert.equal(summary.over.kcal, true);
  assert.equal(summary.over.protein, false);
  assert.equal(summary.over.carbs, true);
  assert.equal(summary.over.fat, false);
  assert.equal(summary.anyMacroOver, true);
  assert.equal(
    formatMissingMacrosNotice({ missingCarbsCount: 0, missingFatCount: 0, missingCarbsAndFatCount: 0 }),
    ""
  );
  assert.equal(
    formatMacroLine(summary.eaten, { compact: true, nbsp: false }),
    "P 21 g, C 81 g, F 17 g"
  );
  assert.equal(
    formatAllFourMacrosLine(summary.eaten, { nbsp: false }),
    "601 kcal, 21 g protein, 81 g carbs, 17 g fat"
  );
});

test("computeNextBestBite and adjustRemainingPlan respect fat target through full path", () => {
  const menu = {
    uploadedAt: 1000,
    days: [
      {
        day: "monday",
        meals: {
          breakfast: [],
          lunch: [
            { id: "l1", dish: "Paneer Butter Masala", type: "veg" }, // 11.3g P, 25.5g F
            { id: "l2", dish: "Yellow Dal", type: "veg" } // 9g P, 4.5g F
          ],
          snacks: [],
          dinner: []
        }
      }
    ]
  };
  const meal = {
    id: "m1",
    mealType: "lunch",
    dayKey: "2026-12-28",
    timestamp: new Date(2026, 11, 28, 13, 0).getTime(),
    items: [{ id: "i1", item: "Steamed Rice", kcal: 300, protein: 6, carbs: 65, fat: 50 }]
  };
  const pick = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2200, protein: 80, carbs: 280, fat: 60 },
    diet: "veg"
  });
  assert.ok(pick);
  assert.equal(pick.dish, "Yellow Dal");
  assert.ok(50 + pick.fat <= 60);

  const plan = {
    dateKey: "2026-12-28",
    targets: { kcal: 2000, protein: 80, carbs: 270, fat: 55 },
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
          quantity: 2,
          unit: "pieces",
          grams: 80,
          kcal: 240,
          protein: 8,
          carbs: 42.6,
          fat: 3.5,
          per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 }
        }
      ]
    },
    canteenAddOns: []
  };
  const adj = adjustRemainingPlan(
    plan,
    [{ id: "l-1", mealType: "lunch", items: [{ id: "li", item: "Lunch", kcal: 950, protein: 35, carbs: 120, fat: 38 }] }],
    new Date(2026, 11, 28, 14, 0)
  );
  assert.equal(adj.adjusted, true);
  assert.ok(adj.nextPlan.totals.fat <= Math.ceil(55 * 1.15), `Expected fat <= 64, got ${adj.nextPlan.totals.fat}`);
});
