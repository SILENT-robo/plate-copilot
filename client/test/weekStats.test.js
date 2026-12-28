import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyFoodGroups,
  computeLoggingStreak,
  computeSevenDayOverview,
  computeWeeklyFoodGroups,
  getWeekStripDays
} from "../src/lib/weekStats.js";

function mealAt(year, month1, day, hour, mealType, items) {
  return {
    id: `${year}-${month1}-${day}-${hour}-${mealType}`,
    mealType,
    timestamp: new Date(year, month1 - 1, day, hour, 0).getTime(),
    items
  };
}

test("getWeekStripDays returns Sunday through Saturday with accurate flags", () => {
  // 2026-12-28 is a Monday; Sunday is 2026-12-27, Saturday is 2027-01-02
  const meals = [
    mealAt(2026, 12, 27, 9, "breakfast", [{ item: "Poha", kcal: 250, protein: 6 }]),
    mealAt(2026, 12, 28, 13, "lunch", [{ item: "Dal", kcal: 200, protein: 10 }])
  ];
  const days = getWeekStripDays("2026-12-28", "2026-12-28", meals);

  assert.equal(days.length, 7);
  assert.deepEqual(
    days.map((d) => d.letter),
    ["S", "M", "T", "W", "T", "F", "S"]
  );
  assert.equal(days[0].dayKey, "2026-12-27");
  assert.equal(days[0].dayNum, 27);
  assert.equal(days[0].hasLogs, true);
  assert.equal(days[0].isToday, false);
  assert.equal(days[0].isSelected, false);
  assert.equal(days[0].isFuture, false);

  assert.equal(days[1].dayKey, "2026-12-28");
  assert.equal(days[1].hasLogs, true);
  assert.equal(days[1].isToday, true);
  assert.equal(days[1].isSelected, true);
  assert.equal(days[1].isFuture, false);

  assert.equal(days[2].dayKey, "2026-12-29");
  assert.equal(days[2].hasLogs, false);
  assert.equal(days[2].isFuture, true);
  assert.equal(days[6].dayKey, "2027-01-02");
});

test("computeLoggingStreak counts consecutive days ending today or yesterday", () => {
  const mealsWithToday = [
    mealAt(2026, 12, 28, 8, "breakfast", []),
    mealAt(2026, 12, 27, 13, "lunch", []),
    mealAt(2026, 12, 26, 20, "dinner", []),
    // gap on 25
    mealAt(2026, 12, 24, 13, "lunch", [])
  ];
  assert.equal(computeLoggingStreak(mealsWithToday, "2026-12-28"), 3);

  const mealsUntilYesterday = [
    mealAt(2026, 12, 27, 13, "lunch", []),
    mealAt(2026, 12, 26, 13, "lunch", [])
  ];
  assert.equal(computeLoggingStreak(mealsUntilYesterday, "2026-12-28"), 2);

  const brokenStreak = [mealAt(2026, 12, 26, 13, "lunch", [])];
  assert.equal(computeLoggingStreak(brokenStreak, "2026-12-28"), 0);
  assert.equal(computeLoggingStreak([], "2026-12-28"), 0);
});

test("computeSevenDayOverview computes averages, nutrientsTable, slot stats, and weakestMeal", () => {
  const meals = [
    mealAt(2026, 12, 27, 8, "breakfast", [{ item: "Poha", kcal: 300, protein: 6, carbs: 50, fat: 8 }]),
    mealAt(2026, 12, 27, 13, "lunch", [{ item: "Dal Rice", kcal: 600, protein: 20, carbs: 90, fat: 12 }]),
    mealAt(2026, 12, 28, 13, "lunch", [{ item: "Paneer Roti", kcal: 700, protein: 30, carbs: 70, fat: 26 }])
  ];
  const targets = { kcal: 2200, protein: 90, carbs: 280, fat: 65 };
  const waterByDate = {
    "2026-12-27": { ml: 2000, goalMl: 2500 },
    "2026-12-28": { ml: 1500, goalMl: 3000 }
  };

  const overview = computeSevenDayOverview(meals, targets, waterByDate, "2026-12-28");
  assert.equal(overview.days.length, 7);
  assert.equal(overview.days[0].dayKey, "2026-12-22");
  assert.equal(overview.days[6].dayKey, "2026-12-28");
  assert.equal(overview.loggedDaysCount, 2);

  // Day totals: Dec 27 = 900 kcal, 26 protein, 140 carbs, 20 fat; Dec 28 = 700, 30, 70, 26
  assert.equal(overview.avgKcal, 800);
  assert.equal(overview.avgProtein, 28);
  assert.equal(overview.avgCarbs, 105);
  assert.equal(overview.avgFat, 23);
  assert.equal(overview.avgWaterMl, 1750);

  assert.equal(overview.nutrientsTable.length, 5);
  assert.deepEqual(overview.nutrientsTable[0], {
    key: "kcal",
    label: "Calories",
    unit: "kcal",
    avg: 800,
    goal: 2200,
    left: 1400
  });
  assert.deepEqual(overview.nutrientsTable[4], {
    key: "water",
    label: "Water",
    unit: "ml",
    avg: 1750,
    goal: 3000,
    left: 1250
  });

  assert.equal(overview.mealSlotStats.lunch.daysLogged, 2);
  assert.equal(overview.mealSlotStats.lunch.avgKcal, 650);
  assert.equal(overview.mealSlotStats.lunch.avgProtein, 25);
  assert.equal(overview.mealSlotStats.breakfast.daysLogged, 1);
  assert.equal(overview.mealSlotStats.snacks.daysLogged, 0);
  assert.equal(overview.mealSlotStats.dinner.daysLogged, 0);
  assert.equal(overview.weakestMeal.mealType, "snacks");
  assert.match(overview.weakestMeal.reason, /no snacks/i);

  // No targets -> goal and left null except water default 2500
  const noTargetsOverview = computeSevenDayOverview([], null, {}, "2026-12-28");
  assert.equal(noTargetsOverview.nutrientsTable[0].goal, null);
  assert.equal(noTargetsOverview.nutrientsTable[0].left, null);
  assert.equal(noTargetsOverview.nutrientsTable[4].goal, 2500);
  assert.equal(noTargetsOverview.weakestMeal, null);
});

test("classifyFoodGroups and computeWeeklyFoodGroups handle Indian mess items deterministically", () => {
  assert.deepEqual(classifyFoodGroups("Palak Paneer"), ["vegetables", "protein"]);
  assert.deepEqual(classifyFoodGroups("Banana"), ["fruits"]);
  assert.deepEqual(classifyFoodGroups("Samosa"), ["treats"]);
  assert.deepEqual(classifyFoodGroups("Eggplant Bharta"), ["vegetables"]); // must not match egg!

  const meals = [
    mealAt(2026, 12, 22, 13, "lunch", [
      { item: "Palak Paneer", kcal: 250, protein: 12 },
      { item: "Steamed Rice", kcal: 200, protein: 4 }
    ]),
    mealAt(2026, 12, 28, 17, "snacks", [
      { item: "Banana", kcal: 95, protein: 1 },
      { item: "Samosa", kcal: 260, protein: 4 }
    ]),
    // outside 7-day window
    mealAt(2026, 12, 21, 13, "lunch", [{ item: "Gulab Jamun", kcal: 200, protein: 2 }])
  ];

  const groups = computeWeeklyFoodGroups(meals, "2026-12-28");
  assert.equal(groups.vegetables, 1);
  assert.equal(groups.protein, 1);
  assert.equal(groups.fruits, 1);
  assert.equal(groups.treats, 1);
  assert.equal(groups.totalItems, 4);
  assert.equal(groups.rangeLabel, "22 Dec – 28 Dec");
});
