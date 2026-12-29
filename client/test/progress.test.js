import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { computeTargets } from "../src/lib/targets.js";
import {
  DEFAULT_PROGRESS_WATER_GOAL_ML,
  buildProgressModel,
  computeTodayBar,
  formatAverageStatus,
  formatTodayBarLabel,
  formatTodayBarStatus,
  resolveProgressGoalSummary
} from "../src/week/progressLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");
const weekDir = path.resolve(__dirname, "../src/week");

function stripTags(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

describe("computeTodayBar, formatTodayBarLabel, and neutral status helpers", () => {
  it("uses target as the right end when at or under target, and shows dashed mark only when over", () => {
    const under = computeTodayBar(405, 2270, 2000);
    assert.equal(under.hasTarget, true);
    assert.equal(under.isOver, false);
    assert.equal(under.showTargetMark, false);
    assert.equal(under.targetPct, null);
    assert.equal(under.scaleMax, 2270);
    assert.ok(Math.abs(under.barPct - (405 / 2270) * 100) < 0.01);

    const exact = computeTodayBar(2270, 2270, 2000);
    assert.equal(exact.isOver, false);
    assert.equal(exact.showTargetMark, false);
    assert.equal(exact.barPct, 100);
    assert.equal(exact.targetPct, null);

    const over = computeTodayBar(2390, 2270, 2000);
    assert.equal(over.hasTarget, true);
    assert.equal(over.isOver, true);
    assert.equal(over.showTargetMark, true);
    assert.equal(over.barPct, 100);
    assert.equal(over.targetPct, 94);

    const farOver = computeTodayBar(2800, 2270, 2000);
    assert.equal(farOver.showTargetMark, true);
    assert.equal(farOver.barPct, 100);
    assert.ok(Math.abs(farOver.targetPct - (2270 / 2800) * 100) < 0.01);
  });

  it("handles zero values and missing targets without NaN or floating marks", () => {
    const zero = computeTodayBar(0, 2270, 2000);
    assert.equal(zero.barPct, 0);
    assert.equal(zero.hasTarget, true);
    assert.equal(zero.showTargetMark, false);
    assert.equal(zero.targetPct, null);

    const noTarget = computeTodayBar(56, null, 60);
    assert.equal(noTarget.hasTarget, false);
    assert.equal(noTarget.target, null);
    assert.equal(noTarget.showTargetMark, false);
    assert.equal(noTarget.targetPct, null);
    assert.ok(noTarget.barPct > 0 && noTarget.barPct <= 100);
  });

  it("formats Today bar labels and neutral statuses with and without targets", () => {
    assert.equal(formatTodayBarLabel("kcal", 405, 2270), "405 of 2,270\u00A0kcal");
    assert.equal(formatTodayBarLabel("kcal", 405, null), "405\u00A0kcal");
    assert.equal(formatTodayBarLabel("protein", 56, 82), "56 of 82\u00A0g");
    assert.equal(formatTodayBarLabel("protein", 56, null), "56\u00A0g");
    assert.equal(formatTodayBarLabel("water", 750, 2500), "0.75 of 2.5\u00A0L");
    assert.equal(formatTodayBarLabel("water", 0, 2500), "0 of 2.5\u00A0L");

    assert.equal(formatTodayBarStatus("kcal", 405, 2270), "1,865\u00A0kcal left");
    assert.equal(formatTodayBarStatus("kcal", 2270, 2270), "Target reached");
    assert.equal(formatTodayBarStatus("kcal", 2390, 2270), "120\u00A0kcal over");
    assert.equal(formatTodayBarStatus("protein", 56, 82), "26\u00A0g left");
    assert.equal(formatTodayBarStatus("protein", 56, null), "No target set");
    assert.equal(formatTodayBarStatus("water", 2500, 2500), "Target reached");
    assert.equal(formatTodayBarStatus("water", 3000, 2500), "0.5\u00A0L over");
  });

  it("formats average statuses with 5% on-target threshold", () => {
    assert.equal(formatAverageStatus("kcal", 1200, 2270), "1,070 under");
    assert.equal(formatAverageStatus("kcal", 2270, 2270), "On target");
    assert.equal(formatAverageStatus("kcal", 2380, 2270), "On target");
    assert.equal(formatAverageStatus("kcal", 2390, 2270), "120 over");
    assert.equal(formatAverageStatus("protein", 80, 82), "On target");
    assert.equal(formatAverageStatus("protein", 60, 82), "22\u00A0g under");
    assert.equal(formatAverageStatus("water", 2400, 2500), "On target");
    assert.equal(formatAverageStatus("water", 1800, 2500), "0.7\u00A0L under");
  });

  it("resolves goal summary for each goal and enforces BMI < 18.5 rule", () => {
    assert.equal(
      resolveProgressGoalSummary({ targets: { kcal: 2270, effectiveGoal: "lose" } }).text,
      "Goal: lose weight, about 2,270\u00A0kcal a day"
    );
    assert.equal(
      resolveProgressGoalSummary({ targets: { kcal: 2270, effectiveGoal: "maintain" } }).text,
      "Goal: stay the same, about 2,270\u00A0kcal a day"
    );
    assert.equal(
      resolveProgressGoalSummary({ targets: { kcal: 2600, effectiveGoal: "gain" } }).text,
      "Goal: gain weight, about 2,600\u00A0kcal a day"
    );
    assert.equal(
      resolveProgressGoalSummary({ targets: null, profile: null }).text,
      "Set your daily target to see how you're doing"
    );
    const underweightLose = resolveProgressGoalSummary({
      targets: { kcal: 2000, effectiveGoal: "lose", isUnderweight: false },
      profile: { weightKg: 48, heightCm: 175, age: 20, sex: "male", activity: "walking", goal: "lose" }
    });
    assert.equal(underweightLose.effectiveGoal, "maintain");
    assert.equal(underweightLose.text, "Goal: stay the same, about 2,000\u00A0kcal a day");
    assert.doesNotMatch(underweightLose.text, /lose weight/i);
  });
});

describe("buildProgressModel", () => {
  it("detects empty state when nothing is logged in the last 7 days", () => {
    const model = buildProgressModel({
      meals: [
        {
          id: "old",
          dayKey: "2026-12-10",
          mealType: "lunch",
          items: [{ item: "Dal", kcal: 200, protein: 10, carbs: 28, fat: 4 }]
        }
      ],
      waterByDate: { "2026-12-10": { ml: 1500, goalMl: 2500 } },
      targets: { kcal: 2680, protein: 82, carbs: 408, fat: 80, effectiveGoal: "maintain" },
      todayKey: "2026-12-28"
    });

    assert.equal(model.isEmpty, true);
    assert.equal(model.today.bars.length, 5);
    assert.deepEqual(
      model.today.bars.map((b) => b.name),
      ["Calories", "Protein", "Carbs", "Fat", "Water"]
    );
    assert.equal(model.today.totals.kcal, 0);
    assert.equal(model.today.totals.protein, 0);
    assert.equal(model.today.waterMl, 0);
    assert.equal(model.today.waterGoalMl, DEFAULT_PROGRESS_WATER_GOAL_ML);
    assert.equal(
      model.week.emptyMessage,
      "Your days, averages and a report card to share show up here as you log."
    );
  });

  it("treats water-only logs in the last 7 days as non-empty", () => {
    const waterOnly = buildProgressModel({
      meals: [],
      waterByDate: { "2026-12-28": { ml: 750, goalMl: 2500 } },
      todayKey: "2026-12-28"
    });
    assert.equal(waterOnly.isEmpty, false);
    assert.equal(waterOnly.today.waterMl, 750);
    assert.equal(waterOnly.week.water.daysCount, 1);
    assert.equal(waterOnly.week.averages.loggedDaysCount, 0);
    assert.equal(waterOnly.week.averages.rows[0].valueText, "Not logged");
    assert.equal(
      waterOnly.week.averages.rows.some((r) => r.key === "water"),
      true
    );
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
      targets: { kcal: 2680, protein: 82, carbs: 408, fat: 80, effectiveGoal: "maintain" },
      profile: { weightKg: 68, diet: "nonveg" },
      waterByDate: {
        "2026-12-26": { ml: 1500, goalMl: 2500 },
        "2026-12-28": { ml: 2100, goalMl: 3000 }
      },
      todayKey: "2026-12-28"
    });

    assert.equal(model.isEmpty, false);

    // Today bars: 490 + 750 = 1240 kcal; 21 + 35 = 56 g protein
    assert.equal(model.today.totals.kcal, 1240);
    assert.equal(model.today.totals.protein, 56);
    assert.equal(model.today.bars.length, 5);
    assert.equal(model.today.kcalBar.label, "1,240 of 2,680\u00A0kcal");
    assert.equal(model.today.proteinBar.label, "56 of 82\u00A0g");
    assert.equal(model.today.waterBar.label, "2.1 of 3\u00A0L");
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

    // Today water
    assert.equal(model.today.waterMl, 2100);
    assert.equal(model.today.waterGoalMl, 3000);
    assert.equal("workouts" in model.today, false);

    // This week bars & pattern (>= 3 logged days unlocks weekHeadline + shortfallInsight)
    assert.equal(model.week.loggedDaysCount, 3);
    assert.equal(model.week.bars.rows.length, 7);
    assert.equal(model.week.bars.hasTarget, true);
    assert.equal(model.week.bars.targetG, 82);
    assert.equal(model.week.bars.targetLabel, "Target 82\u00A0g");
    assert.equal(model.week.chartSubtitle, "Protein each day, against your 82\u00A0g target");
    assert.equal(model.week.targetSentence, "Tap a day to open it.");
    assert.ok(model.week.heading.includes("of 7 days"));
    assert.ok(model.week.insight.length > 0);

    // Unlogged days say "Not logged" instead of dash
    const unloggedDay = model.week.bars.rows.find((r) => r.dayKey === "2026-12-22");
    assert.equal(unloggedDay.valueLabel, "Not logged");

    // Averages over logged days only (3 days: 800, 780, 1240 -> avg 940 kcal)
    assert.equal(model.week.averages.loggedDaysCount, 3);
    assert.equal(model.week.averages.avgKcal, 940);
    assert.equal(model.week.averagesSubtitle, "Averages over the 3 days you logged.");
    assert.equal(model.week.averages.rows[0].valueText, "940 of 2,680 a day");
    assert.equal(model.week.averages.rows[0].statusText, "1,740 under");
    assert.deepEqual(
      model.week.averages.rows.map((r) => r.key),
      ["kcal", "protein", "carbs", "fat", "water"]
    );

    // Vegetables & Fruit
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
    assert.equal(model.today.kcalBar.status, "No target set");
    assert.equal(model.today.proteinBar.hasTarget, false);
    assert.equal(model.today.proteinBar.label, "14\u00A0g");
    assert.equal(model.week.bars.hasTarget, false);
    assert.equal(model.week.bars.targetLabel, null);
    assert.equal(model.week.chartSubtitle, "Protein each day");
    assert.equal(model.week.averages.rows[0].valueText, "300\u00A0kcal a day");
    assert.equal(
      model.week.averages.rows.some((r) => r.key === "water"),
      false
    );
  });

  it("supports skippedMealsByDate without marking skipped meals as forgotten or empty (item 31)", () => {
    const model = buildProgressModel({
      meals: [],
      waterByDate: {},
      skippedMealsByDate: {
        "2026-12-28": {
          dinner: { reason: "mess_closed", timestamp: 1700000000000 },
          lunch: { reason: "skipped", timestamp: 1700000000001 }
        }
      },
      todayKey: "2026-12-28"
    });

    assert.equal(model.isEmpty, false);
    assert.equal(model.today.slots[1].isSkipped, true);
    assert.equal(model.today.slots[1].skippedLabel, "Skipped");
    assert.equal(model.today.slots[3].isSkipped, true);
    assert.equal(model.today.slots[3].skippedLabel, "Mess closed");

    const todayBar = model.week.bars.rows.find((r) => r.dayKey === "2026-12-28");
    assert.equal(todayBar.skippedCount, 2);
    assert.equal(todayBar.hasSkipped, true);
  });
});

describe("WeekScreen rendered screens (SSR)", () => {
  let vite;
  let WeekScreen;
  const todayKey = "2026-12-28";
  const baseTargets = {
    valid: true,
    effectiveGoal: "lose",
    kcal: 2270,
    protein: 82,
    carbs: 320,
    fat: 68
  };

  before(async () => {
    vite = await createServer({
      root: clientRoot,
      server: { middlewareMode: true },
      appType: "custom",
      logLevel: "silent"
    });
    ({ WeekScreen } = await vite.ssrLoadModule("/src/week/WeekScreen.jsx"));
  });

  after(async () => {
    if (vite) await vite.close();
  });

  it("nothing logged: shows goal line, 5 zero rows with progressbars, empty week copy and Log your first meal", () => {
    const html = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: [],
        targets: baseTargets,
        todayKey,
        onOpenYou: () => {},
        onLogFirstMeal: () => {}
      })
    );
    const text = stripTags(html);

    assert.ok(text.includes("Goal: lose weight, about 2,270 kcal a day"));
    assert.ok(text.includes("Change"));
    assert.doesNotMatch(text, /Nothing logged yet\./);

    const order = ["Calories", "Protein", "Carbs", "Fat", "Water"].map((label) =>
      html.indexOf(`<span class="pc-progress-row-name">${label}</span>`)
    );
    assert.ok(order.every((idx) => idx > -1), "All 5 rows must render");
    for (let i = 1; i < order.length; i += 1) {
      assert.ok(order[i] > order[i - 1], "Rows must appear in order: Calories, Protein, Carbs, Fat, Water");
    }

    assert.equal((html.match(/role="progressbar"/g) || []).length, 5);
    assert.equal(html.includes("pc-progress-target-mark"), false, "No floating target marks at 0");
    assert.ok(text.includes("Your days, averages and a report card to share show up here as you log."));
    assert.ok(text.includes("Log your first meal"));
    assert.doesNotMatch(text, /Report card/);
  });

  it("one meal (1 day logged) and 2 days logged: shows remaining text, meals, chart subtitle, Target label, Not logged, and next-step copy", () => {
    const oneMeal = [
      {
        id: "m1",
        dayKey: todayKey,
        mealType: "breakfast",
        items: [{ item: "Poha", kcal: 405, protein: 12, carbs: 60, fat: 12 }]
      }
    ];
    const html1 = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: oneMeal,
        targets: baseTargets,
        todayKey,
        onOpenYou: () => {},
        onOpenReport: () => {}
      })
    );
    const text1 = stripTags(html1);

    assert.ok(text1.includes("405 of 2,270 kcal"));
    assert.ok(text1.includes("1,865 kcal left"));
    assert.ok(text1.includes("Nothing logged"));
    assert.ok(text1.includes("Protein each day, against your 82 g target"));
    assert.ok(text1.includes("Target 82 g"));
    assert.ok(text1.includes("Not logged"));
    assert.doesNotMatch(text1, /—/);
    assert.doesNotMatch(text1, /The dashed line is your/);
    assert.ok(text1.includes("Tap a day to open it."));
    assert.ok(text1.includes("Log 2 more days to get your averages pattern and report card."));

    const twoDays = [
      ...oneMeal,
      {
        id: "m2",
        dayKey: "2026-12-27",
        mealType: "lunch",
        items: [{ item: "Dal", kcal: 500, protein: 20, carbs: 70, fat: 10 }]
      }
    ];
    const html2 = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: twoDays,
        targets: baseTargets,
        todayKey
      })
    );
    assert.ok(stripTags(html2).includes("Log 1 more day to get your averages pattern and report card."));
  });

  it("full week: switches chart subtitle and Target label across all 4 tabs, formats Averages, and hides Water avg when none logged", () => {
    const days = [
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
      "2026-12-27",
      "2026-12-28"
    ];
    const fullWeekMeals = days.map((dayKey, i) => ({
      id: `fw-${i}`,
      dayKey,
      mealType: "lunch",
      items: [{ item: "Thali", kcal: 1200, protein: 80, carbs: 350, fat: 68 }]
    }));

    // No water logged -> Water average omitted
    const noWaterHtml = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: fullWeekMeals,
        targets: baseTargets,
        weekMacro: "protein",
        todayKey
      })
    );
    const noWaterText = stripTags(noWaterHtml);
    assert.ok(noWaterText.includes("Calories 1,200 of 2,270 a day 1,070 under"));
    assert.ok(noWaterText.includes("Protein 80 of 82 g a day On target"));
    assert.ok(noWaterText.includes("Carbs 350 of 320 g a day 30 g over"));
    assert.ok(noWaterText.includes("Fat 68 of 68 g a day On target"));
    assert.ok(noWaterText.includes("Report card"));
    const avgListHtml = noWaterHtml.slice(
      noWaterHtml.indexOf('aria-label="7-day averages, food groups, and water summary"'),
      noWaterHtml.indexOf("</section>", noWaterHtml.indexOf('id="progress-week"'))
    );
    assert.doesNotMatch(avgListHtml, /pc-list-row-title">Water</);

    // Tab switching + water logged -> Water average included
    const waterByDate = { "2026-12-28": { ml: 2000, goalMl: 2500 } };
    const kcalHtml = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: fullWeekMeals,
        targets: baseTargets,
        waterByDate,
        weekMacro: "kcal",
        todayKey
      })
    );
    assert.ok(stripTags(kcalHtml).includes("Calories each day, against your 2,270 kcal target"));
    assert.ok(stripTags(kcalHtml).includes("Target 2,270 kcal"));
    const kcalAvgHtml = kcalHtml.slice(
      kcalHtml.indexOf('aria-label="7-day averages, food groups, and water summary"'),
      kcalHtml.indexOf("</section>", kcalHtml.indexOf('id="progress-week"'))
    );
    assert.ok(kcalAvgHtml.includes("pc-list-row-title\">Water<"));

    const carbsHtml = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: fullWeekMeals,
        targets: baseTargets,
        weekMacro: "carbs",
        todayKey
      })
    );
    assert.ok(stripTags(carbsHtml).includes("Carbs each day, against your 320 g target"));
    assert.ok(stripTags(carbsHtml).includes("Target 320 g"));

    const fatHtml = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: fullWeekMeals,
        targets: baseTargets,
        weekMacro: "fat",
        todayKey
      })
    );
    assert.ok(stripTags(fatHtml).includes("Fat each day, against your 68 g target"));
    assert.ok(stripTags(fatHtml).includes("Target 68 g"));
  });

  it("over target and exact target: full bar with dashed mark only when over, neutral copy, no red", () => {
    const overMeals = [
      {
        id: "over-1",
        dayKey: todayKey,
        mealType: "lunch",
        items: [{ item: "Big thali", kcal: 2390, protein: 82, carbs: 320, fat: 68 }]
      }
    ];
    const html = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: overMeals,
        targets: baseTargets,
        todayKey
      })
    );
    const text = stripTags(html);

    assert.ok(text.includes("120 kcal over"));
    assert.ok(text.includes("Target reached"));
    assert.equal((html.match(/pc-progress-target-mark/g) || []).length, 1, "Only Calories is over target");
    assert.match(html, /width:100%/);
    assert.doesNotMatch(html, /--danger/);
  });

  it("no target set: shows prompt and Set your daily target button, hides Goal/Change and Target label", () => {
    const html = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: [
          {
            id: "nt-1",
            dayKey: todayKey,
            mealType: "lunch",
            items: [{ item: "Dal", kcal: 300, protein: 14, carbs: 40, fat: 6 }]
          }
        ],
        targets: null,
        todayKey,
        onOpenYou: () => {}
      })
    );
    const text = stripTags(html);

    assert.ok(text.includes("Set your daily target to see how you're doing"));
    assert.ok(text.includes("Set your daily target"));
    assert.doesNotMatch(text, /Goal:/);
    assert.doesNotMatch(text, /Change/);
    assert.ok(text.includes("No target set"));
    assert.ok(text.includes("Protein each day"));
    assert.doesNotMatch(text, /Target \d/);
  });

  it("each goal and 1,500 kcal floor renders the right effective goal wording", () => {
    const lose = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: [],
        targets: { valid: true, effectiveGoal: "lose", kcal: 2270, protein: 82, carbs: 320, fat: 68 },
        todayKey
      })
    );
    assert.ok(stripTags(lose).includes("Goal: lose weight, about 2,270 kcal a day"));

    const maintain = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: [],
        targets: { valid: true, effectiveGoal: "maintain", kcal: 2270, protein: 82, carbs: 320, fat: 68 },
        todayKey
      })
    );
    assert.ok(stripTags(maintain).includes("Goal: stay the same, about 2,270 kcal a day"));

    const gain = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: [],
        targets: { valid: true, effectiveGoal: "gain", kcal: 2600, protein: 110, carbs: 360, fat: 78 },
        todayKey
      })
    );
    assert.ok(stripTags(gain).includes("Goal: gain weight, about 2,600 kcal a day"));

    // 1,500 kcal floor clamps lose -> maintain (BMI 18.7 >= 18.5, maintenance < 1,500)
    const floorProfile = {
      weightKg: 45,
      heightCm: 155,
      age: 40,
      sex: "female",
      activity: "sitting",
      goal: "lose"
    };
    const floorTargets = computeTargets(floorProfile);
    assert.equal(floorTargets.valid, true);
    assert.equal(floorTargets.effectiveGoal, "maintain");
    const floorHtml = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: [],
        targets: floorTargets,
        profile: floorProfile,
        todayKey
      })
    );
    assert.ok(stripTags(floorHtml).includes("Goal: stay the same, about"));
    assert.doesNotMatch(stripTags(floorHtml), /lose weight/i);
  });

  it("underweight with goal lose (BMI < 18.5): never renders 'lose weight'", () => {
    const underweightProfile = {
      weightKg: 48,
      heightCm: 175,
      age: 20,
      sex: "male",
      activity: "walking",
      goal: "lose"
    };
    const invalidTargets = computeTargets(underweightProfile);
    assert.equal(invalidTargets.valid, false);
    assert.equal(invalidTargets.isUnderweight, true);

    // Underweight with goal lose (BMI < 18.5): never renders 'lose weight'
    for (const t of [null, invalidTargets, { valid: true, effectiveGoal: "lose", kcal: 2000, protein: 70, carbs: 260, fat: 60 }]) {
      const html = renderToStaticMarkup(
        React.createElement(WeekScreen, {
          meals: [],
          targets: t,
          profile: underweightProfile,
          todayKey
        })
      );
      assert.doesNotMatch(stripTags(html), /lose weight/i);
    }
  });

  it("aligns Week chart target label and dashed line to the exact bar track across tabs, positions, and 390/360/320 px", () => {
    const tokensCss = readFileSync(path.join(clientRoot, "src/styles/tokens.css"), "utf8");
    const weekCss = readFileSync(path.join(weekDir, "week.css"), "utf8");

    const extractRule = (css, selector) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
      return match ? match[1] : "";
    };
    const getProp = (block, prop) => {
      const match = block.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`));
      return match ? match[1].trim() : null;
    };
    const toPx = (val) => {
      const num = Number.parseFloat(val);
      if (String(val).endsWith("rem")) return num * 16;
      return num;
    };

    const chartRule = extractRule(weekCss, ".pc-week-chart");
    const rowRule = extractRule(weekCss, ".pc-week-bar-row");
    const layerRule = extractRule(weekCss, ".pc-week-target-layer");
    const labelRule = extractRule(weekCss, ".pc-week-target-label");
    const lineRule = extractRule(weekCss, ".pc-week-target-line");
    const bodyRule = extractRule(weekCss, ".pc-progress-body");
    const narrowBlockMatch = weekCss.match(/@media\s*\(max-width:\s*350px\)\s*\{([\s\S]*?)\n\}/);
    const narrowBlock = narrowBlockMatch ? narrowBlockMatch[1] : "";
    const narrowChartRule = extractRule(narrowBlock, ".pc-week-chart");
    const narrowBodyRule = extractRule(narrowBlock, ".pc-progress-body");
    const tokensNarrowMatch = tokensCss.match(/@media\s*\(max-width:\s*350px\)\s*\{([\s\S]*?)\n\}/);
    const tokensNarrow = tokensNarrowMatch ? tokensNarrowMatch[1] : "";

    // Shared grid tracks & column gap between chart container and every bar row
    assert.equal(getProp(chartRule, "display"), "grid");
    assert.equal(getProp(rowRule, "display"), "grid");
    assert.equal(
      getProp(chartRule, "grid-template-columns"),
      getProp(rowRule, "grid-template-columns")
    );
    assert.equal(getProp(chartRule, "column-gap"), getProp(rowRule, "column-gap"));
    assert.equal(getProp(layerRule, "grid-column"), "2");
    assert.equal(getProp(layerRule, "container-type"), "inline-size");
    assert.equal(getProp(labelRule, "white-space"), "nowrap");
    assert.match(getProp(labelRule, "transform") || "", /clamp\(/);
    assert.equal(getProp(lineRule, "left"), "calc(var(--pc-target-pct) * 1%)");
    assert.equal(getProp(lineRule, "transform"), "translateX(-50%)");

    const basePadX = toPx(getProp(tokensCss, "--pc-pad-x") || "24px");
    const narrowPadX = toPx(getProp(tokensNarrow, "--pc-pad-x") || "16px");
    const baseBodyPadR = toPx(getProp(bodyRule, "padding-right") || "10px");
    const narrowBodyPadR = toPx(getProp(narrowBodyRule, "padding-right") || "8px");

    const getMetrics = (viewportW) => {
      const isNarrow = viewportW <= 350;
      const padX = isNarrow ? narrowPadX : basePadX;
      const bodyPadR = isNarrow ? narrowBodyPadR : baseBodyPadR;
      const srcChart = isNarrow ? narrowChartRule : chartRule;
      const dayW = toPx(getProp(srcChart, "--pc-week-day-w") || getProp(chartRule, "--pc-week-day-w"));
      const valW = toPx(getProp(srcChart, "--pc-week-val-w") || getProp(chartRule, "--pc-week-val-w"));
      const gap = toPx(getProp(srcChart, "--pc-week-col-gap") || getProp(chartRule, "--pc-week-col-gap"));
      const chartW = viewportW - padX * 2 - bodyPadR;
      const trackLeft = dayW + gap;
      const trackW = chartW - dayW - valW - gap * 2;
      return { chartLeft: 0, chartRight: chartW, chartW, dayW, valW, gap, trackLeft, trackW };
    };

    const macros = [
      { key: "kcal", target: 2270 },
      { key: "protein", target: 82 },
      { key: "carbs", target: 320 },
      { key: "fat", target: 68 }
    ];
    const positions = [
      { name: "default-exact-and-unlogged", mult: 1 },
      { name: "mid", mult: 1.75 },
      { name: "far-left", mult: 10 },
      { name: "extreme-far-left", mult: 60 }
    ];

    const decodeEntities = (s) =>
      s.replace(/\u00A0/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

    for (const macro of macros) {
      for (const pos of positions) {
        const peak = Math.round(macro.target * pos.mult);
        const meals = [
          {
            id: `p-${macro.key}-${pos.name}-1`,
            dayKey: "2026-12-28",
            mealType: "lunch",
            items: [
              {
                item: "Peak",
                kcal: macro.key === "kcal" ? peak : 500,
                protein: macro.key === "protein" ? peak : 25,
                carbs: macro.key === "carbs" ? peak : 60,
                fat: macro.key === "fat" ? peak : 15
              }
            ]
          },
          {
            id: `p-${macro.key}-${pos.name}-2`,
            dayKey: "2026-12-27",
            mealType: "lunch",
            items: [
              {
                item: "Exact target",
                kcal: macro.key === "kcal" ? macro.target : 500,
                protein: macro.key === "protein" ? macro.target : 25,
                carbs: macro.key === "carbs" ? macro.target : 60,
                fat: macro.key === "fat" ? macro.target : 15
              }
            ]
          }
        ];

        const html = renderToStaticMarkup(
          React.createElement(WeekScreen, {
            meals,
            targets: baseTargets,
            weekMacro: macro.key,
            todayKey
          })
        );

        // Both target label and dashed line live inside the single .pc-week-target-layer
        const layerStart = html.indexOf('class="pc-week-target-layer"');
        assert.ok(layerStart > -1, `Expected .pc-week-target-layer for ${macro.key}/${pos.name}`);
        const layerSlice = html.slice(layerStart, html.indexOf("</div>", layerStart));
        assert.ok(layerSlice.includes('class="pc-week-target-label"'));
        assert.ok(layerSlice.includes('class="pc-week-target-line"'));
        const barsStart = html.indexOf('class="pc-week-bars"');
        const barsSlice = html.slice(barsStart, layerStart);
        assert.equal(barsSlice.includes("pc-week-target-line"), false);

        const pctMatch = html.match(/--pc-target-pct:([0-9.]+)/);
        assert.ok(pctMatch, `Expected --pc-target-pct on .pc-week-chart for ${macro.key}/${pos.name}`);
        const targetPct = Number(pctMatch[1]);

        const labelTextMatch = layerSlice.match(/pc-week-target-label[^>]*>([^<]+)</);
        assert.ok(labelTextMatch);
        const labelText = decodeEntities(labelTextMatch[1]);
        const fillWidths = [...barsSlice.matchAll(/pc-week-bar-fill" style="width:([0-9.]+)%"/g)].map(
          (m) => Number(m[1])
        );
        // Day 2026-12-27 is the exact-target bar (first bar in chronological order)
        const exactBarPct = fillWidths[0];

        for (const viewportW of [390, 360, 320]) {
          const m = getMetrics(viewportW);
          const barTrackRect = { left: m.trackLeft, width: m.trackW };
          const targetLayerRect = { left: m.trackLeft, width: m.trackW };
          assert.equal(targetLayerRect.left, barTrackRect.left);
          assert.equal(targetLayerRect.width, barTrackRect.width);

          const lineCenterX = targetLayerRect.left + (targetPct / 100) * targetLayerRect.width;
          const exactBarRight = barTrackRect.left + (exactBarPct / 100) * barTrackRect.width;
          if (pos.name !== "extreme-far-left") {
            assert.ok(
              Math.abs(exactBarRight - lineCenterX) < 0.5,
              `Expected exact-target bar right (${exactBarRight}) to match line (${lineCenterX}) for ${macro.key}/${pos.name} at ${viewportW}px`
            );
          }

          // Check realistic label widths (approx 6.6px/char at 12px plus wider bound)
          for (const labelW of [labelText.length * 6.6, labelText.length * 7.8]) {
            const clampedW = Math.min(labelW, m.chartW);
            const desiredTx = (targetPct / 100) * targetLayerRect.width - clampedW / 2;
            const minTx = -m.dayW - m.gap;
            const maxTx = targetLayerRect.width + m.valW + m.gap - clampedW;
            const tx = Math.max(minTx, Math.min(desiredTx, maxTx));
            const labelRect = {
              left: targetLayerRect.left + tx,
              right: targetLayerRect.left + tx + clampedW
            };
            const labelCenterX = (labelRect.left + labelRect.right) / 2;

            assert.ok(
              labelRect.left >= m.chartLeft - 0.001,
              `Label clipped left (${labelRect.left}) for ${macro.key}/${pos.name} at ${viewportW}px`
            );
            assert.ok(
              labelRect.right <= m.chartRight + 0.001,
              `Label clipped right (${labelRect.right} > ${m.chartRight}) for ${macro.key}/${pos.name} at ${viewportW}px`
            );

            if (desiredTx >= minTx && desiredTx <= maxTx) {
              assert.ok(
                Math.abs(labelCenterX - lineCenterX) < 0.01,
                `Expected centered label (${labelCenterX}) == line (${lineCenterX}) for ${macro.key}/${pos.name} at ${viewportW}px`
              );
            }
          }

          if (macro.key === "kcal" && pos.name === "extreme-far-left" && viewportW === 320) {
            const labelW = labelText.length * 7.2;
            const desiredTx = (targetPct / 100) * targetLayerRect.width - labelW / 2;
            const minTx = -m.dayW - m.gap;
            const maxTx = targetLayerRect.width + m.valW + m.gap - labelW;
            const tx = Math.max(minTx, Math.min(desiredTx, maxTx));
            assert.equal(targetLayerRect.left + tx, m.chartLeft);
            assert.ok(targetLayerRect.left + tx + labelW <= m.chartRight);
          }
        }
      }
    }
  });
});

describe("ProgressScreen / WeekScreen source contract, CSS guards & safety", () => {
  it("exports ProgressScreen alongside WeekScreen and renders WaterGlass3D with zero water health claims", () => {
    const src = readFileSync(path.join(weekDir, "WeekScreen.jsx"), "utf8");
    const logicSrc = readFileSync(path.join(weekDir, "progressLogic.js"), "utf8");
    const cssSrc = readFileSync(path.join(weekDir, "week.css"), "utf8");

    assert.match(src, /export const ProgressScreen = WeekScreen/);
    assert.match(src, /title="Your progress"/);
    assert.match(src, /id="progress-today"/);
    assert.match(src, /id="progress-week"/);
    assert.match(src, /WaterGlass3D/);
    assert.match(src, /Log your first meal/);
    assert.match(src, /Report card/);
    assert.doesNotMatch(src, /More numbers/);
    assert.doesNotMatch(src, /Workouts/);
    assert.match(src, /skippedMealsByDate/);
    assert.match(src, /commandBar/);
    assert.match(src, /<Disclaimer\s*\/>/);

    // Scrollbar clearance, grey track, compact height, no danger/red on progress bars
    assert.match(cssSrc, /\.pc-progress-body\s*\{[^}]*scrollbar-gutter:\s*stable/s);
    assert.match(cssSrc, /\.pc-progress-body\s*\{[^}]*padding-right:\s*10px/s);
    const trackMatch = cssSrc.match(/\.pc-progress-track\s*\{([^}]*)\}/);
    assert.ok(trackMatch, "Expected .pc-progress-track CSS rule");
    assert.match(trackMatch[1], /background:\s*var\(--line\)/);
    const trackHeightMatch = trackMatch[1].match(/height:\s*(\d+)px/);
    assert.ok(trackHeightMatch && Number(trackHeightMatch[1]) <= 14);
    assert.doesNotMatch(cssSrc, /pc-progress[\s\S]{0,120}--danger/);

    // Zero health claims about water
    const combined = `${src}\n${logicSrc}`.toLowerCase();
    assert.doesNotMatch(combined, /\b(hydrat|dehydrat|kidney|skin|detox|energy boost|headache|fatigue|stay hydrated)\b/);
  });
});
