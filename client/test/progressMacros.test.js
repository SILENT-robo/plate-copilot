import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { computeMessReportCard } from "../src/lib/messReportCard.js";
import { computeWeeklySummary } from "../src/lib/weeklySummary.js";
import {
  WEEK_MACRO_OPTIONS,
  WEEK_MACRO_STORAGE_KEY,
  buildProgressModel,
  formatTodayBarLabel,
  normalizeWeekMacro
} from "../src/week/progressLogic.js";
import {
  REPORT_ALLOWED_KEYS,
  assertReportCardPrivacySafe,
  buildDaySlots,
  buildReportCardViewModel,
  computeWeekBars,
  sanitizeReportCardPublicData
} from "../src/week/weekLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const weekDir = path.resolve(__dirname, "../src/week");

const SAMPLE_MEALS = [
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
    id: "m-today-lunch",
    dayKey: "2026-12-28",
    mealType: "lunch",
    items: [
      { item: "Rajma", kcal: 420, protein: 20, carbs: 64, fat: 8 },
      { item: "Chapati", count: 3, portionType: "countable", kcal: 300, protein: 9, carbs: 60, fat: 3 },
      { item: "Curd", kcal: 146, protein: 10, carbs: 12, fat: 8 },
      { item: "Salad", kcal: 200, protein: 0, carbs: 24, fat: 11 }
    ]
  }
];

const TARGETS = { kcal: 2680, protein: 82, carbs: 408, fat: 80 };

describe("Item 3: Progress Today 4 bars + meal macro/kcal lines", () => {
  it("formats Today bar labels for all 4 macros with and without targets", () => {
    assert.equal(formatTodayBarLabel("kcal", 1240, 2680), "1,240 of 2,680\u00A0kcal");
    assert.equal(formatTodayBarLabel("protein", 56, 82), "56 of 82\u00A0g protein");
    assert.equal(formatTodayBarLabel("carbs", 160, 408), "160 of 408\u00A0g carbs");
    assert.equal(formatTodayBarLabel("fat", 30, 80), "30 of 80\u00A0g fat");
    assert.equal(formatTodayBarLabel("carbs", 160, null), "160\u00A0g carbs");
    assert.equal(formatTodayBarLabel("fat", 30, null), "30\u00A0g fat");
  });

  it("buildProgressModel returns all 4 Today bars and meal macro/kcal lines using shared summary", () => {
    const model = buildProgressModel({
      meals: SAMPLE_MEALS,
      targets: TARGETS,
      todayKey: "2026-12-28"
    });

    assert.equal(model.today.bars.length, 4);
    assert.deepEqual(
      model.today.bars.map((b) => b.key),
      ["kcal", "protein", "carbs", "fat"]
    );
    assert.equal(model.today.kcalBar.label, "1,066 of 2,680\u00A0kcal");
    assert.equal(model.today.proteinBar.label, "39 of 82\u00A0g protein");
    assert.equal(model.today.carbsBar.label, "160 of 408\u00A0g carbs");
    assert.equal(model.today.fatBar.label, "30 of 80\u00A0g fat");
    assert.equal(model.today.carbsBar.hasTarget, true);
    assert.equal(model.today.fatBar.hasTarget, true);

    assert.equal(model.today.macroSummary.eaten.kcal, 1066);
    assert.equal(model.today.macroSummary.eaten.protein, 39);
    assert.equal(model.today.macroSummary.eaten.carbs, 160);
    assert.equal(model.today.macroSummary.eaten.fat, 30);

    const lunchSlot = model.today.slots.find((s) => s.mealType === "lunch");
    assert.equal(lunchSlot.kcal, 1066);
    assert.equal(lunchSlot.kcalLabel, "1,066\u00A0kcal");
    assert.equal(
      lunchSlot.macroLine,
      "39\u00A0g protein, 160\u00A0g carbs, 30\u00A0g fat"
    );
  });

  it("WeekScreen renders 4 Today bars, meal macros under foods, kcal on right, and slimmer bar CSS", () => {
    const src = readFileSync(path.join(weekDir, "WeekScreen.jsx"), "utf8");
    const css = readFileSync(path.join(weekDir, "week.css"), "utf8");

    assert.match(src, /today\.bars\.map/);
    assert.match(src, /slot\.macroLine/);
    assert.match(src, /slot\.kcalLabel/);
    assert.match(src, /missingMacrosNotice/);

    // Slimmer Today bar height in week.css so first meal stays visible at 390x844
    const todayBarMatch = css.match(/\.pc-progress-bar-block\s+\.pc-week-bar-track[\s\S]*?height:\s*(\d+)px/);
    const todayFillMatch = css.match(/\.pc-progress-bar-block\s+\.pc-week-bar-fill[\s\S]*?height:\s*(\d+)px/);
    assert.ok(todayBarMatch, "Expected slimmer height rule for Today bar track");
    assert.ok(todayFillMatch, "Expected slimmer height rule for Today bar fill");
    assert.ok(Number(todayBarMatch[1]) <= 22, `Expected Today bar track <= 22px, got ${todayBarMatch[1]}px`);
    assert.ok(Number(todayFillMatch[1]) <= 22, `Expected Today bar fill <= 22px, got ${todayFillMatch[1]}px`);
  });
});

describe("Item 4: Progress Week macro tabs + Day screen all 4 macros", () => {
  it("exports macro tab options and localStorage fallback key with protein default", () => {
    assert.equal(WEEK_MACRO_STORAGE_KEY, "plate_copilot_week_macro");
    assert.deepEqual(
      WEEK_MACRO_OPTIONS.map((o) => o.label),
      ["Calories", "Protein", "Carbs", "Fat"]
    );
    assert.equal(normalizeWeekMacro(undefined), "protein");
    assert.equal(normalizeWeekMacro("invalid"), "protein");
    assert.equal(normalizeWeekMacro("kcal"), "kcal");
    assert.equal(normalizeWeekMacro("carbs"), "carbs");
    assert.equal(normalizeWeekMacro("fat"), "fat");
  });

  it("messReportCard days carry kcal, protein, carbs, and fat from calculateMealTotals", () => {
    const card = computeMessReportCard({
      meals: SAMPLE_MEALS,
      targets: TARGETS,
      todayKey: "2026-12-28"
    });
    const today = card.days.find((d) => d.dayKey === "2026-12-28");
    assert.equal(today.kcal, 1066);
    assert.equal(today.protein, 39);
    assert.equal(today.carbs, 160);
    assert.equal(today.fat, 30);

    const sat = card.days.find((d) => d.dayKey === "2026-12-26");
    assert.equal(sat.kcal, 800);
    assert.equal(sat.protein, 31);
    assert.equal(sat.carbs, 126);
    assert.equal(sat.fat, 17);
  });

  it("computeWeekBars and buildProgressModel follow selected macro for bars, target line, labels, and sentence", () => {
    const card = computeMessReportCard({
      meals: SAMPLE_MEALS,
      targets: TARGETS,
      todayKey: "2026-12-28"
    });

    const kcalBars = computeWeekBars(card.days, TARGETS.kcal, "kcal");
    assert.equal(kcalBars.macro, "kcal");
    assert.equal(kcalBars.targetValue, 2680);
    assert.equal(kcalBars.rows.find((r) => r.dayKey === "2026-12-28").valueLabel, "1,066");
    assert.equal(kcalBars.rows.find((r) => r.dayKey === "2026-12-22").valueLabel, "—");

    const carbsModel = buildProgressModel({
      meals: SAMPLE_MEALS,
      targets: TARGETS,
      weekMacro: "carbs",
      todayKey: "2026-12-28"
    });
    assert.equal(carbsModel.week.macro, "carbs");
    assert.equal(carbsModel.week.bars.targetValue, 408);
    assert.equal(
      carbsModel.week.bars.rows.find((r) => r.dayKey === "2026-12-28").valueLabel,
      "160\u00A0g"
    );
    assert.match(carbsModel.week.targetSentence, /408\u00A0g carbs/);
    assert.match(carbsModel.week.barsAriaLabel, /carbs/i);

    const fatModel = buildProgressModel({
      meals: SAMPLE_MEALS,
      targets: TARGETS,
      weekMacro: "fat",
      todayKey: "2026-12-28"
    });
    assert.equal(fatModel.week.macro, "fat");
    assert.equal(fatModel.week.bars.targetValue, 80);
    assert.equal(
      fatModel.week.bars.rows.find((r) => r.dayKey === "2026-12-28").valueLabel,
      "30\u00A0g"
    );
    assert.match(fatModel.week.targetSentence, /80\u00A0g fat/);
  });

  it("WeekScreen supports controlled weekMacro/onChangeWeekMacro and localStorage fallback", () => {
    const src = readFileSync(path.join(weekDir, "WeekScreen.jsx"), "utf8");
    assert.match(src, /weekMacro/);
    assert.match(src, /onChangeWeekMacro/);
    assert.match(src, /WEEK_MACRO_STORAGE_KEY/);
    assert.match(src, /role="tablist"/);
    assert.match(src, /role="tab"/);
    assert.match(src, /aria-selected/);
    assert.match(src, /week\.targetSentence/);
    assert.match(src, /week\.barsAriaLabel/);
  });

  it("DayScreen displays all 4 macros for the day and each meal (macros under foods, kcal at right)", () => {
    const slots = buildDaySlots(SAMPLE_MEALS, "2026-12-28");
    const lunch = slots.find((s) => s.mealType === "lunch");
    assert.equal(lunch.kcal, 1066);
    assert.equal(lunch.protein, 39);
    assert.equal(lunch.carbs, 160);
    assert.equal(lunch.fat, 30);
    assert.equal(lunch.macroLine, "39\u00A0g protein, 160\u00A0g carbs, 30\u00A0g fat");
    assert.equal(lunch.kcalLabel, "1,066\u00A0kcal");

    const daySrc = readFileSync(path.join(weekDir, "DayScreen.jsx"), "utf8");
    assert.match(daySrc, /formatAllFourMacrosLine/);
    assert.match(daySrc, /slot\.macroLine/);
    assert.match(daySrc, /slot\.kcalLabel/);
    assert.match(daySrc, /missingMacrosNotice/);
  });

  it("weeklySummary carries carbs and fat on days[] and averages", () => {
    const summary = computeWeeklySummary({
      meals: SAMPLE_MEALS,
      targets: TARGETS,
      todayKey: "2026-12-28"
    });
    assert.equal(summary.loggedDaysCount, 3);
    assert.equal(summary.avgCarbs, Math.round((126 + 96 + 160) / 3));
    assert.equal(summary.avgFat, Math.round((17 + 29 + 30) / 3));
    const today = summary.days.find((d) => d.dayKey === "2026-12-28");
    assert.equal(today.carbs, 160);
    assert.equal(today.fat, 30);
  });
});

describe("Item 5: Report card 4 daily averages + strict privacy", () => {
  it("includes dailyAverages in REPORT_ALLOWED_KEYS and computes averages over logged days only", () => {
    assert.ok(REPORT_ALLOWED_KEYS.includes("dailyAverages"));

    const vm = buildReportCardViewModel({
      meals: SAMPLE_MEALS,
      targets: TARGETS,
      profile: { weightKg: 68, heightCm: 175, age: 21, sex: "male" },
      preferences: { allergies: ["milk"], dislikes: ["lauki"] },
      todayKey: "2026-12-28"
    });

    // 3 logged days: kcal (800+780+1066)/3=882, protein (31+34+39)/3=35, carbs (126+96+160)/3=127, fat (17+29+30)/3=25
    assert.deepEqual(vm.dailyAverages, {
      kcal: 882,
      protein: 35,
      carbs: 127,
      fat: 25
    });

    const privacy = assertReportCardPrivacySafe(vm);
    assert.equal(privacy.safe, true);
    assert.deepEqual(privacy.forbiddenKeys, []);

    const sanitized = sanitizeReportCardPublicData({
      ...vm,
      weightKg: 68,
      targets: TARGETS,
      allergies: ["milk"]
    });
    assert.equal(assertReportCardPrivacySafe(sanitized).safe, true);
    assert.deepEqual(sanitized.dailyAverages, vm.dailyAverages);
  });

  it("ReportScreen and reportCanvas render the four daily averages small in the picture", () => {
    const reportSrc = readFileSync(path.join(weekDir, "ReportScreen.jsx"), "utf8");
    const canvasSrc = readFileSync(path.join(weekDir, "reportCanvas.js"), "utf8");
    assert.match(reportSrc, /dailyAverages/);
    assert.match(reportSrc, /formatAllFourMacrosLine/);
    assert.match(reportSrc, /No weight, targets or allergies in the picture\./);
    assert.match(canvasSrc, /dailyAverages/);
    assert.match(canvasSrc, /formatAllFourMacrosLine/);
    assert.match(canvasSrc, /No weight, targets or allergies in the picture\./);
  });
});

describe("Item 10 & Item 11: Legacy missing macros notice + protein copy audit", () => {
  it("surfaces missingMacrosNotice when an old meal has an unknown food without carbs/fat", () => {
    const legacyMeals = [
      {
        id: "old-1",
        dayKey: "2026-12-28",
        mealType: "lunch",
        items: [{ item: "Mystery hostel stew", kcal: 300, protein: 10 }]
      }
    ];

    const model = buildProgressModel({
      meals: legacyMeals,
      targets: TARGETS,
      todayKey: "2026-12-28"
    });
    assert.equal(model.today.missingMacrosNotice, "carbs and fat not known for 1 food");
    const lunch = model.today.slots.find((s) => s.mealType === "lunch");
    assert.equal(lunch.missingMacrosNotice, "carbs and fat not known for 1 food");
  });

  it("removes protein-only phrasing from empty state and zero-day insight", () => {
    const screenSrc = readFileSync(path.join(weekDir, "WeekScreen.jsx"), "utf8");
    const logicSrc = readFileSync(path.join(weekDir, "progressLogic.js"), "utf8");
    assert.doesNotMatch(screenSrc, /weekly protein bars/i);
    assert.doesNotMatch(logicSrc, /your protein bars/i);
    assert.doesNotMatch(screenSrc, /Today's calories and protein/i);
  });
});
