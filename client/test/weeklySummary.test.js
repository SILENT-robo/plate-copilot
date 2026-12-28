import test from "node:test";
import assert from "node:assert/strict";
import { computeWeeklySummary } from "../src/lib/weeklySummary.js";

function makeDayMeal(dayKey, mealType, kcal, protein, id) {
  const [y, m, d] = dayKey.split("-").map(Number);
  return {
    id,
    mealType,
    dayKey,
    timestamp: new Date(y, m - 1, d, 13, 0).getTime(),
    items: [{ id: `${id}-item`, item: "Meal item", kcal, protein }]
  };
}

test("computeWeeklySummary with < 3 logged days averages over logged days only and says it needs more days", () => {
  const todayKey = "2026-12-28";
  const meals = [
    makeDayMeal("2026-12-28", "lunch", 800, 30, "m1"),
    makeDayMeal("2026-12-25", "dinner", 1000, 50, "m2")
  ];

  const summary = computeWeeklySummary({
    meals,
    targets: { kcal: 2000, protein: 80 },
    waterByDate: {},
    todayKey
  });

  assert.equal(summary.days.length, 7);
  assert.equal(summary.days[0].dayKey, "2026-12-22");
  assert.equal(summary.days[6].dayKey, "2026-12-28");
  assert.equal(summary.loggedDaysCount, 2);
  assert.equal(summary.needsMoreDays, true);
  // Averages over 2 logged days, NOT 7!
  assert.equal(summary.avgKcal, 900);
  assert.equal(summary.avgProtein, 40);
  // No water logged -> null
  assert.equal(summary.avgWaterMl, null);
  assert.equal(summary.waterDaysCount, 0);
  assert.match(summary.encouragement, /more|3 days/i);
  assert.doesNotMatch(summary.encouragement, /score|streak|fail|bad|poor/i);
});

test("computeWeeklySummary with >= 3 logged days and gaps computes bars, averages, protein shortfall meal, and optional water average", () => {
  const todayKey = "2026-12-28";
  // Targets: 2000 kcal, 80 g protein -> shares: breakfast 20g, lunch 25.6g, snacks 10.4g, dinner 24g
  // Log 4 days with gaps; breakfast consistently short (5g vs 20g); lunch split into two logs on one day (15 + 15 = 30g)
  const meals = [
    // Day 1: 2026-12-22
    makeDayMeal("2026-12-22", "breakfast", 300, 5, "d1-b"),
    makeDayMeal("2026-12-22", "lunch", 700, 28, "d1-l"),
    makeDayMeal("2026-12-22", "snacks", 250, 12, "d1-s"),
    makeDayMeal("2026-12-22", "dinner", 750, 28, "d1-d"),
    // Day 2 (gap 23): 2026-12-24
    makeDayMeal("2026-12-24", "breakfast", 300, 6, "d2-b"),
    makeDayMeal("2026-12-24", "lunch", 350, 15, "d2-l1"),
    makeDayMeal("2026-12-24", "lunch", 350, 15, "d2-l2"),
    makeDayMeal("2026-12-24", "snacks", 250, 11, "d2-s"),
    makeDayMeal("2026-12-24", "dinner", 750, 26, "d2-d"),
    // Day 3 (gap 25): 2026-12-26
    makeDayMeal("2026-12-26", "breakfast", 280, 4, "d3-b"),
    makeDayMeal("2026-12-26", "lunch", 680, 27, "d3-l"),
    makeDayMeal("2026-12-26", "snacks", 240, 11, "d3-s"),
    makeDayMeal("2026-12-26", "dinner", 700, 25, "d3-d"),
    // Day 4 (gap 27): 2026-12-28
    makeDayMeal("2026-12-28", "breakfast", 320, 5, "d4-b"),
    makeDayMeal("2026-12-28", "lunch", 720, 29, "d4-l"),
    makeDayMeal("2026-12-28", "snacks", 260, 12, "d4-s"),
    makeDayMeal("2026-12-28", "dinner", 800, 30, "d4-d")
  ];

  const waterByDate = {
    "2026-12-24": { ml: 500, goalMl: 2500 },
    "2026-12-28": { ml: 1250, goalMl: 2500 },
    "2026-12-25": { ml: 0, goalMl: 2500 } // 0 ml does not count as logged
  };

  const summary = computeWeeklySummary({
    meals,
    targets: { kcal: 2000, protein: 80 },
    waterByDate,
    todayKey
  });

  assert.equal(summary.loggedDaysCount, 4);
  assert.equal(summary.needsMoreDays, false);
  // Day totals: 2000, 2000, 1900, 2100 -> avg 2000
  assert.equal(summary.avgKcal, 2000);
  // Day proteins: 73, 73, 67, 76 -> 289 / 4 = 72.25 -> 72
  assert.equal(summary.avgProtein, 72);

  // Bars against target
  const dec28 = summary.days.find((d) => d.dayKey === "2026-12-28");
  assert.equal(dec28.kcalPct, 100);
  assert.equal(dec28.overKcalTarget, true);
  assert.equal(dec28.proteinPct, 95);

  const dec23 = summary.days.find((d) => d.dayKey === "2026-12-23");
  assert.equal(dec23.hasLogs, false);
  assert.equal(dec23.kcalPct, 0);

  // Breakfast most often short on protein
  assert.ok(summary.proteinShortfallMeal);
  assert.equal(summary.proteinShortfallMeal.mealType, "breakfast");
  assert.equal(summary.proteinShortfallMeal.shortfallDays, 4);

  // Water average over the 2 days where water > 0: (500 + 1250) / 2 = 875 ml
  assert.equal(summary.waterDaysCount, 2);
  assert.equal(summary.avgWaterMl, 875);

  // Plain encouragement without scores, streaks, or blame
  assert.ok(summary.encouragement.length > 10);
  assert.doesNotMatch(summary.encouragement, /score|streak|grade|fail|bad|poor|blame/i);
});
