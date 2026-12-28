import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_REPORT_BREAD_STACK,
  assertReportCardPrivacySafe,
  buildDaySlots,
  buildReportCardViewModel,
  computeNumbersModel,
  computeWeekBars,
  computeWeightChartModel,
  findTopBreadAndBestPlate,
  formatDayDishLabel,
  formatDayMealSummary,
  formatWeightKg,
  sanitizeReportCardPublicData
} from "../src/week/weekLogic.js";

describe("computeWeekBars", () => {
  it("scales 7-day protein bars accurately relative to target and peak day", () => {
    const days = [
      { dayKey: "2026-12-22", shortDay: "Tue", protein: 74, hasLogs: true },
      { dayKey: "2026-12-23", shortDay: "Wed", protein: 91, hasLogs: true },
      { dayKey: "2026-12-24", shortDay: "Thu", protein: 66, hasLogs: true },
      { dayKey: "2026-12-25", shortDay: "Fri", protein: 88, hasLogs: true },
      { dayKey: "2026-12-26", shortDay: "Sat", protein: 59, hasLogs: true },
      { dayKey: "2026-12-27", shortDay: "Sun", protein: 95, hasLogs: true },
      { dayKey: "2026-12-28", shortDay: "Mon", protein: 107, hasLogs: true }
    ];

    const res = computeWeekBars(days, 82);
    assert.equal(res.hasTarget, true);
    assert.equal(res.targetG, 82);
    assert.ok(res.targetPct > 0 && res.targetPct < 100);
    assert.equal(res.rows.length, 7);

    // 74 g < 82 g target -> bar shorter than dashed line
    assert.ok(res.rows[0].barPct < res.targetPct);
    // 107 g > 82 g target -> bar extends past dashed line
    assert.ok(res.rows[6].barPct > res.targetPct);
    // Ratio matches protein / target
    assert.ok(Math.abs(res.rows[0].barPct / res.targetPct - 74 / 82) < 0.01);
  });

  it("hides dashed line gracefully when no target is set", () => {
    const days = [
      { dayKey: "2026-12-27", shortDay: "Sun", protein: 40, hasLogs: true },
      { dayKey: "2026-12-28", shortDay: "Mon", protein: 0, hasLogs: false }
    ];

    const res = computeWeekBars(days, null);
    assert.equal(res.hasTarget, false);
    assert.equal(res.targetG, null);
    assert.equal(res.targetPct, null);
    assert.ok(res.rows[0].barPct > 0);
    assert.equal(res.rows[1].barPct, 0);
    assert.equal(res.rows[1].hasLogs, false);
  });

  it("handles empty days array without NaN", () => {
    const res = computeWeekBars([], 80);
    assert.equal(res.rows.length, 0);
    assert.equal(Number.isFinite(res.scaleMax), true);
    assert.equal(Number.isFinite(res.targetPct), true);
  });
});

describe("buildDaySlots and dish formatting", () => {
  it("sentence-cases English dish names and leaves Hindi/Devanagari untouched", () => {
    assert.equal(formatDayDishLabel({ item: "Paneer Curry", count: 1 }, 0), "Paneer curry");
    assert.equal(formatDayDishLabel({ item: "पनीर टिक्का", count: 1 }, 0), "पनीर टिक्का");
    assert.equal(formatDayDishLabel({ item: "Chapati", count: 2, portionType: "countable" }, 0), "2\u00A0chapati");
    assert.equal(
      formatDayMealSummary([
        { item: "Chapati", count: 2, portionType: "countable" },
        { item: "Yellow Dal", count: 1 },
        { item: "Aloo Gobi", count: 1 }
      ]),
      "2\u00A0chapati, yellow dal, aloo gobi"
    );
  });

  it("builds all 4 meal slots and preserves primary meal for editing", () => {
    const meals = [
      {
        id: "m1",
        dayKey: "2026-12-26",
        mealType: "breakfast",
        items: [
          { item: "Upma", count: 1, protein: 6, kcal: 220 },
          { item: "Tea", count: 1, protein: 2, kcal: 60 }
        ]
      },
      {
        id: "m2",
        dayKey: "2026-12-26",
        mealType: "dinner",
        items: [
          { item: "पनीर करी", count: 1, protein: 14, kcal: 280 },
          { item: "Chapati", count: 3, protein: 9, kcal: 300, portionType: "countable" }
        ]
      },
      {
        id: "m-other-day",
        dayKey: "2026-12-25",
        mealType: "lunch",
        items: [{ item: "Rice", count: 1, protein: 4, kcal: 200 }]
      }
    ];

    const slots = buildDaySlots(meals, "2026-12-26");
    assert.equal(slots.length, 4);
    assert.deepEqual(
      slots.map((s) => s.mealType),
      ["breakfast", "lunch", "snacks", "dinner"]
    );
    assert.equal(slots[0].hasMeals, true);
    assert.equal(slots[0].protein, 8);
    assert.equal(slots[0].primaryMeal.id, "m1");
    assert.equal(slots[0].summaryText, "Upma, tea");

    assert.equal(slots[1].hasMeals, false);
    assert.equal(slots[1].primaryMeal, null);

    assert.equal(slots[3].hasMeals, true);
    assert.equal(slots[3].protein, 23);
    assert.ok(slots[3].summaryText.includes("पनीर करी"));
    assert.ok(slots[3].summaryText.includes("3\u00A0chapati"));
  });
});

describe("report card gate, bread stack cap, and privacy", () => {
  it("gates report card when fewer than 3 logged days exist", () => {
    const twoDaysMeals = [
      { id: "1", dayKey: "2026-12-27", mealType: "lunch", items: [{ item: "Chapati", count: 3, protein: 9, kcal: 300 }] },
      { id: "2", dayKey: "2026-12-28", mealType: "dinner", items: [{ item: "Dal", count: 1, protein: 8, kcal: 180 }] }
    ];

    const vm = buildReportCardViewModel({
      meals: twoDaysMeals,
      todayKey: "2026-12-28"
    });
    assert.equal(vm.needsMoreDays, true);
    assert.equal(vm.loggedDaysCount, 2);

    const zeroVm = buildReportCardViewModel({
      meals: [],
      todayKey: "2026-12-28"
    });
    assert.equal(zeroVm.needsMoreDays, true);
    assert.equal(zeroVm.loggedDaysCount, 0);
  });

  it("unlocks at >= 3 logged days and caps 3D bread stack at 20 while keeping real count in headline", () => {
    const meals = [
      {
        id: "1",
        dayKey: "2026-12-25",
        mealType: "lunch",
        items: [{ item: "Chapati", count: 8, grams: 320, gramsPerPiece: 40, protein: 24, kcal: 960 }]
      },
      {
        id: "2",
        dayKey: "2026-12-26",
        mealType: "dinner",
        items: [
          { item: "Chapati", count: 10, grams: 400, gramsPerPiece: 40, protein: 30, kcal: 1200 },
          { item: "Banana", count: 2, grams: 220, gramsPerPiece: 110, protein: 2, kcal: 190 }
        ]
      },
      {
        id: "3",
        dayKey: "2026-12-27",
        mealType: "lunch",
        items: [{ item: "Chapati", count: 7, grams: 280, gramsPerPiece: 40, protein: 21, kcal: 840 }]
      }
    ];

    const vm = buildReportCardViewModel({
      meals,
      targets: { kcal: 2680, protein: 82 },
      profile: { weightKg: 68, heightCm: 175, age: 21, sex: "male" },
      preferences: { allergies: ["peanut"], dislikes: ["lauki"] },
      todayKey: "2026-12-28"
    });

    assert.equal(vm.needsMoreDays, false);
    assert.equal(vm.loggedDaysCount, 3);
    assert.equal(vm.topBreadName, "Chapati");
    assert.equal(vm.topBreadCount, 25);
    assert.equal(vm.topBreadStackCount, MAX_REPORT_BREAD_STACK);
    assert.equal(vm.topBreadStackCount, 20);
    assert.equal(vm.cardHeadline[0], "25 chapati.");
    assert.equal(vm.cardHeadline[1], "2 bananas.");
    assert.equal(vm.cardHeadline[2], "One mess.");

    const privacy = assertReportCardPrivacySafe(vm);
    assert.equal(privacy.safe, true);
    assert.deepEqual(privacy.forbiddenKeys, []);
  });

  it("provides best plate items fallback when no bread was logged", () => {
    const meals = [
      { id: "1", dayKey: "2026-12-25", mealType: "lunch", items: [{ item: "Dal", count: 1, protein: 8, kcal: 150 }] },
      {
        id: "2",
        dayKey: "2026-12-26",
        mealType: "dinner",
        items: [
          { item: "Paneer Curry", count: 1, protein: 18, kcal: 300 },
          { item: "Jeera Rice", count: 1, protein: 5, kcal: 220 }
        ]
      },
      { id: "3", dayKey: "2026-12-27", mealType: "breakfast", items: [{ item: "Idli", count: 0, protein: 0, kcal: 0 }] }
    ];
    // Give breakfast a non-bread item so zero bread overall
    meals[2].items = [{ item: "Upma", count: 1, protein: 5, kcal: 180 }];

    const info = findTopBreadAndBestPlate(meals, "2026-12-28");
    assert.equal(info.topBreadCount, 0);
    assert.equal(info.topBreadStackCount, 0);
    assert.equal(info.bestPlateItems.length, 2);
    assert.equal(info.bestPlateItems[0].dish, "Paneer Curry");
  });

  it("strips and flags forbidden private keys from report card data", () => {
    const leaky = {
      bestPlate: "Monday dinner",
      mostEaten: "Dal, 9 times",
      weightKg: 68,
      targets: { kcal: 2680, protein: 82 },
      allergies: ["milk"],
      email: "user@example.com",
      notes: "Felt tired"
    };

    const checkBefore = assertReportCardPrivacySafe(leaky);
    assert.equal(checkBefore.safe, false);
    assert.ok(checkBefore.forbiddenKeys.includes("weightKg"));
    assert.ok(checkBefore.forbiddenKeys.includes("targets"));
    assert.ok(checkBefore.forbiddenKeys.includes("allergies"));
    assert.ok(checkBefore.forbiddenKeys.includes("email"));
    assert.ok(checkBefore.forbiddenKeys.includes("notes"));

    const sanitized = sanitizeReportCardPublicData(leaky);
    const checkAfter = assertReportCardPrivacySafe(sanitized);
    assert.equal(checkAfter.safe, true);
    assert.equal(sanitized.bestPlate, "Monday dinner");
    assert.equal("weightKg" in sanitized, false);
    assert.equal("targets" in sanitized, false);
    assert.equal("allergies" in sanitized, false);
    assert.equal("email" in sanitized, false);
    assert.equal("notes" in sanitized, false);
  });
});

describe("computeWeightChartModel", () => {
  it("handles empty, single, and multiple entries cleanly", () => {
    assert.equal(formatWeightKg(68), "68");
    assert.equal(formatWeightKg(68.46), "68.5");

    const empty = computeWeightChartModel([]);
    assert.equal(empty.entries.length, 0);
    assert.equal(empty.linePath, "");
    assert.equal(empty.latest, null);

    const single = computeWeightChartModel([{ dateKey: "2026-12-21", weightKg: 68 }]);
    assert.equal(single.points.length, 1);
    assert.equal(single.latest.weightKg, 68);
    assert.ok(single.linePath.startsWith("M"));

    const multi = computeWeightChartModel([
      { dateKey: "2026-12-28", weightKg: 69 },
      { dateKey: "2026-12-20", weightKg: 67.5 },
      { dateKey: "2026-12-24", weightKg: 68.2 }
    ]);
    // Sorted chronologically
    assert.deepEqual(
      multi.entries.map((e) => e.dateKey),
      ["2026-12-20", "2026-12-24", "2026-12-28"]
    );
    assert.equal(multi.latest.weightKg, 69);
    // Higher weight sits higher on screen (smaller y coordinate)
    assert.ok(multi.points[2].y < multi.points[0].y);
    // Left-to-right monotonic x coordinates
    assert.ok(multi.points[0].x < multi.points[1].x && multi.points[1].x < multi.points[2].x);
    assert.ok(multi.linePath.includes("L"));
  });
});

describe("computeNumbersModel", () => {
  it("computes averages over logged days only, includes veg/fruit days, and has NO water goal", () => {
    const meals = [
      {
        id: "1",
        dayKey: "2026-12-26",
        mealType: "lunch",
        items: [
          { item: "Aloo Gobi", kcal: 200, protein: 5, carbs: 30, fat: 8 },
          { item: "Yellow Dal", kcal: 200, protein: 12, carbs: 30, fat: 4 }
        ]
      },
      {
        id: "2",
        dayKey: "2026-12-28",
        mealType: "breakfast",
        items: [
          { item: "Banana", kcal: 100, protein: 1, carbs: 26, fat: 0 },
          { item: "Paneer Paratha", kcal: 500, protein: 21, carbs: 54, fat: 20 }
        ]
      }
    ];

    const model = computeNumbersModel({
      meals,
      targets: { kcal: 2680, protein: 82, carbs: 408, fat: 80 },
      waterByDate: {
        "2026-12-26": { ml: 1500, goalMl: 2500 },
        "2026-12-28": { ml: 2100, goalMl: 2500 }
      },
      weightLog: [{ dateKey: "2026-12-21", weightKg: 68 }],
      todayKey: "2026-12-28"
    });

    assert.equal(model.loggedDaysCount, 2);
    // (400 + 600) / 2 = 500
    assert.equal(model.avgKcal, 500);
    // (17 + 22) / 2 = 19.5 -> rounded 20
    assert.equal(model.avgProtein, 20);
    // Water avg: (1500 + 2100) / 2 = 1800 ml = 1.8 litres
    assert.equal(model.avgWaterLitres, "1.8");
    assert.equal(model.waterValueText, "1.8\u00A0litres a day");
    // Strictly NO water row in nutrientsTable (so no water goal is ever displayed)
    assert.equal(
      model.nutrientsTable.some((row) => row.key === "water"),
      false
    );
    assert.deepEqual(
      model.nutrientsTable.map((r) => r.key),
      ["kcal", "protein", "carbs", "fat"]
    );
    assert.equal(model.vegDaysCount, 1);
    assert.equal(model.fruitDaysCount, 1);
    assert.equal(model.foodGroups.vegetables, 1);
    assert.equal(model.foodGroups.fruits, 1);
    assert.equal(model.weightChart.latest.weightKg, 68);
  });
});
