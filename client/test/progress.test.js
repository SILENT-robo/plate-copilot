import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_PROGRESS_WATER_GOAL_ML,
  buildProgressModel,
  buildTodayWorkouts,
  computeTodayBar,
  formatTodayBarLabel
} from "../src/week/progressLogic.js";

describe("computeTodayBar and formatTodayBarLabel", () => {
  it("computes bar percentage and dashed target position accurately with targets", () => {
    const kcal = computeTodayBar(1240, 2680, 2000);
    assert.equal(kcal.hasTarget, true);
    assert.equal(kcal.value, 1240);
    assert.equal(kcal.target, 2680);
    assert.ok(kcal.barPct > 0 && kcal.barPct < kcal.targetPct);
    assert.ok(kcal.targetPct > 80 && kcal.targetPct < 98);
    assert.ok(Math.abs(kcal.barPct / kcal.targetPct - 1240 / 2680) < 0.01);

    const overProtein = computeTodayBar(107, 82, 60);
    assert.equal(overProtein.hasTarget, true);
    assert.ok(overProtein.barPct > overProtein.targetPct);
    assert.ok(overProtein.barPct <= 100);
  });

  it("handles zero values and missing targets without NaN", () => {
    const zero = computeTodayBar(0, 2680, 2000);
    assert.equal(zero.barPct, 0);
    assert.equal(zero.hasTarget, true);
    assert.ok(zero.targetPct > 0);

    const noTarget = computeTodayBar(56, null, 60);
    assert.equal(noTarget.hasTarget, false);
    assert.equal(noTarget.target, null);
    assert.equal(noTarget.targetPct, null);
    assert.ok(noTarget.barPct > 0 && noTarget.barPct <= 100);
  });

  it("formats Today bar labels with and without targets", () => {
    assert.equal(formatTodayBarLabel("kcal", 1240, 2680), "1,240 of 2,680\u00A0kcal");
    assert.equal(formatTodayBarLabel("kcal", 1240, null), "1,240\u00A0kcal");
    assert.equal(formatTodayBarLabel("protein", 56, 82), "56 of 82\u00A0g protein");
    assert.equal(formatTodayBarLabel("protein", 56, null), "56\u00A0g protein");
    assert.equal(formatTodayBarLabel("kcal", 0, 2680), "0 of 2,680\u00A0kcal");
  });
});

describe("buildTodayWorkouts", () => {
  it("returns today's workouts with duration in minutes and estimated kcal", () => {
    const workoutLogs = [
      {
        id: "w1",
        dateKey: "2026-12-28",
        timestamp: 2000,
        name: "Push day",
        durationSeconds: 2700,
        estimatedKcalBurned: 280
      },
      {
        id: "w2",
        dateKey: "2026-12-28",
        timestamp: 1000,
        name: "Evening run",
        durationSeconds: 1200,
        estimatedKcalBurned: 0,
        exercises: [{ name: "Running", met: 8, sets: 1 }]
      },
      {
        id: "w-old",
        dateKey: "2026-12-27",
        timestamp: 500,
        name: "Yesterday leg day",
        durationSeconds: 3600,
        estimatedKcalBurned: 340
      }
    ];

    const list = buildTodayWorkouts(workoutLogs, "2026-12-28", { weightKg: 70 });
    assert.equal(list.length, 2);
    assert.equal(list[0].id, "w1");
    assert.equal(list[0].name, "Push day");
    assert.equal(list[0].durationMinutes, 45);
    assert.equal(list[0].estimatedKcal, 280);
    assert.equal(list[0].metaLabel, "45\u00A0min · 280\u00A0kcal");

    // w2 computes burn deterministically via MET when estimatedKcalBurned is 0
    assert.equal(list[1].id, "w2");
    assert.equal(list[1].durationMinutes, 20);
    assert.ok(list[1].estimatedKcal > 0);
    assert.ok(list[1].metaLabel.includes("20\u00A0min"));
    assert.ok(list[1].metaLabel.includes("kcal"));
  });

  it("returns empty array when no workouts exist for today", () => {
    assert.deepEqual(buildTodayWorkouts([], "2026-12-28"), []);
  });
});

describe("buildProgressModel", () => {
  it("detects empty state when nothing is logged in the last 7 days", () => {
    const model = buildProgressModel({
      meals: [
        // Meal from > 7 days ago should not count as active 7-day data
        {
          id: "old",
          dayKey: "2026-12-10",
          mealType: "lunch",
          items: [{ item: "Dal", kcal: 200, protein: 10, carbs: 28, fat: 4 }]
        }
      ],
      waterByDate: { "2026-12-10": { ml: 1500, goalMl: 2500 } },
      workoutLogs: [
        { id: "old-w", dateKey: "2026-12-10", name: "Old workout", durationSeconds: 1800 }
      ],
      targets: { kcal: 2680, protein: 82, carbs: 408, fat: 80 },
      todayKey: "2026-12-28"
    });

    assert.equal(model.isEmpty, true);
    assert.equal(model.today.totals.kcal, 0);
    assert.equal(model.today.totals.protein, 0);
    assert.equal(model.today.waterMl, 0);
    assert.equal(model.today.waterGoalMl, DEFAULT_PROGRESS_WATER_GOAL_ML);
    assert.equal(model.today.workouts.length, 0);
  });

  it("treats water-only or workout-only logs in the last 7 days as non-empty", () => {
    const waterOnly = buildProgressModel({
      meals: [],
      waterByDate: { "2026-12-28": { ml: 750, goalMl: 2500 } },
      workoutLogs: [],
      todayKey: "2026-12-28"
    });
    assert.equal(waterOnly.isEmpty, false);
    assert.equal(waterOnly.today.waterMl, 750);
    assert.equal(waterOnly.week.water.daysCount, 1);
    assert.equal(waterOnly.week.averages.loggedDaysCount, 0);
    assert.equal(waterOnly.week.averages.rows[0].valueText, "—");

    const workoutOnly = buildProgressModel({
      meals: [],
      waterByDate: {},
      workoutLogs: [
        {
          id: "w-today",
          dateKey: "2026-12-28",
          name: "Upper body",
          durationSeconds: 2400,
          estimatedKcalBurned: 220
        }
      ],
      todayKey: "2026-12-28"
    });
    assert.equal(workoutOnly.isEmpty, false);
    assert.equal(workoutOnly.today.workouts.length, 1);
  });

  it("builds complete Today and This week sections from 7-day data", () => {
    const meals = [
      {
        id: "m-d1",
        dayKey: "2026-12-26",
        mealType: "lunch",
        items: [
          { item: "Aloo Gobi", kcal: 240, protein: 6, carbs: 32, fat: 9 },
          { item: "Yellow Dal", kcal: 260, protein: 16, carbs: 34, fat: 5 },
          { item: "Chapati", count: 3, portionType: "countable", kcal: 300, protein: 9, carbs: 60, fat: 3 }
        ]
      },
      {
        id: "m-d2",
        dayKey: "2026-12-27",
        mealType: "dinner",
        items: [
          { item: "Paneer Bhurji", kcal: 380, protein: 24, carbs: 10, fat: 26 },
          { item: "Chapati", count: 3, portionType: "countable", kcal: 300, protein: 9, carbs: 60, fat: 3 },
          { item: "Banana", count: 1, portionType: "countable", kcal: 100, protein: 1, carbs: 26, fat: 0 }
        ]
      },
      {
        id: "m-today-bf",
        dayKey: "2026-12-28",
        mealType: "breakfast",
        items: [
          { item: "Poha", kcal: 340, protein: 8, carbs: 56, fat: 9 },
          { item: "Boiled Egg", count: 2, portionType: "countable", kcal: 150, protein: 13, carbs: 1, fat: 10 }
        ]
      },
      {
        id: "m-today-lunch",
        dayKey: "2026-12-28",
        mealType: "lunch",
        items: [
          { item: "Rajma", kcal: 350, protein: 18, carbs: 52, fat: 6 },
          { item: "Bhindi Sabzi", kcal: 150, protein: 4, carbs: 16, fat: 7 },
          { item: "Jeera Rice", kcal: 250, protein: 13, carbs: 46, fat: 3 }
        ]
      }
    ];

    const model = buildProgressModel({
      meals,
      targets: { kcal: 2680, protein: 82, carbs: 408, fat: 80 },
      profile: { weightKg: 68, diet: "nonveg" },
      waterByDate: {
        "2026-12-26": { ml: 1500, goalMl: 2500 },
        "2026-12-28": { ml: 2100, goalMl: 3000 }
      },
      workoutLogs: [
        {
          id: "w1",
          dateKey: "2026-12-28",
          name: "Pull day",
          durationSeconds: 3000,
          estimatedKcalBurned: 310
        }
      ],
      todayKey: "2026-12-28"
    });

    assert.equal(model.isEmpty, false);

    // Today bars: 490 + 750 = 1240 kcal; 21 + 35 = 56 g protein
    assert.equal(model.today.totals.kcal, 1240);
    assert.equal(model.today.totals.protein, 56);
    assert.equal(model.today.kcalBar.label, "1,240 of 2,680\u00A0kcal");
    assert.equal(model.today.proteinBar.label, "56 of 82\u00A0g protein");
    assert.equal(model.today.kcalBar.hasTarget, true);
    assert.equal(model.today.proteinBar.hasTarget, true);

    // Today meals slots
    assert.equal(model.today.slots.length, 4);
    assert.equal(model.today.slots[0].hasMeals, true);
    assert.equal(model.today.slots[0].primaryMeal.id, "m-today-bf");
    assert.equal(model.today.slots[1].hasMeals, true);
    assert.equal(model.today.slots[1].primaryMeal.id, "m-today-lunch");
    assert.equal(model.today.slots[2].hasMeals, false);
    assert.equal(model.today.slots[3].hasMeals, false);

    // Today water & workouts
    assert.equal(model.today.waterMl, 2100);
    assert.equal(model.today.waterGoalMl, 3000);
    assert.equal(model.today.workouts.length, 1);
    assert.equal(model.today.workouts[0].name, "Pull day");
    assert.equal(model.today.workouts[0].metaLabel, "50\u00A0min · 310\u00A0kcal");

    // This week bars & pattern (>= 3 logged days unlocks weekHeadline + shortfallInsight)
    assert.equal(model.week.loggedDaysCount, 3);
    assert.equal(model.week.bars.rows.length, 7);
    assert.equal(model.week.bars.hasTarget, true);
    assert.equal(model.week.bars.targetG, 82);
    assert.ok(model.week.heading.includes("of 7 days"));
    assert.ok(model.week.insight.length > 0);

    // Zero-protein days keep "—" label
    const unloggedDay = model.week.bars.rows.find((r) => r.dayKey === "2026-12-22");
    assert.equal(unloggedDay.valueLabel, "—");

    // Averages over logged days only (3 days: 800, 780, 1240 -> avg 940 kcal)
    assert.equal(model.week.averages.loggedDaysCount, 3);
    assert.equal(model.week.averages.avgKcal, 940);
    assert.equal(model.week.averagesSubtitle, "Averages over the 3 days you logged.");
    assert.deepEqual(
      model.week.averages.rows.map((r) => r.key),
      ["kcal", "protein", "carbs", "fat"]
    );

    // Vegetables (Dec 26 Aloo Gobi + Dec 28 Bhindi Sabzi = 2 days) & Fruit (Dec 27 Banana = 1 day)
    assert.equal(model.week.vegDaysCount, 2);
    assert.equal(model.week.vegDaysText, "2 of 7\u00A0days");
    assert.equal(model.week.fruitDaysCount, 1);
    assert.equal(model.week.fruitDaysText, "1 of 7\u00A0days");

    // Weekly water summary (avg over 2 logged days: (1500+2100)/2 = 1800 ml = 1.8 litres a day)
    assert.equal(model.week.water.daysCount, 2);
    assert.equal(model.week.water.avgMl, 1800);
    assert.equal(model.week.water.valueText, "1.8\u00A0litres a day");
  });

  it("omits dashed target line and uses plain labels when targets are null", () => {
    const model = buildProgressModel({
      meals: [
        {
          id: "m1",
          dayKey: "2026-12-28",
          mealType: "lunch",
          items: [{ item: "Dal", kcal: 300, protein: 14, carbs: 40, fat: 6 }]
        }
      ],
      targets: null,
      todayKey: "2026-12-28"
    });

    assert.equal(model.isEmpty, false);
    assert.equal(model.today.kcalBar.hasTarget, false);
    assert.equal(model.today.kcalBar.label, "300\u00A0kcal");
    assert.equal(model.today.proteinBar.hasTarget, false);
    assert.equal(model.today.proteinBar.label, "14\u00A0g protein");
    assert.equal(model.week.bars.hasTarget, false);
    assert.equal(model.week.averages.rows[0].valueText, "300\u00A0kcal");
  });
});

describe("ProgressScreen / WeekScreen source contract & safety", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const weekDir = path.resolve(__dirname, "../src/week");

  it("exports ProgressScreen alongside WeekScreen and renders WaterGlass3D with zero water health claims", () => {
    const src = readFileSync(path.join(weekDir, "WeekScreen.jsx"), "utf8");
    const logicSrc = readFileSync(path.join(weekDir, "progressLogic.js"), "utf8");

    assert.match(src, /export const ProgressScreen = WeekScreen/);
    assert.match(src, /title="Your progress"/);
    assert.match(src, /id="progress-today"/);
    assert.match(src, /id="progress-week"/);
    assert.match(src, /WaterGlass3D/);
    assert.match(src, /Log your first meal/);
    assert.match(src, /Report card/);
    assert.match(src, /More numbers/);
    assert.match(src, /<Disclaimer\s*\/>/);

    // Zero health claims about water
    const combined = `${src}\n${logicSrc}`.toLowerCase();
    assert.doesNotMatch(combined, /\b(hydrat|dehydrat|kidney|skin|detox|energy boost|headache|fatigue|stay hydrated)\b/);
  });
});
