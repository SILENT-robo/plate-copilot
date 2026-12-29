import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { shiftDayKey } from "../src/lib/dayBoundary.js";
import { computeMessReportCard } from "../src/lib/messReportCard.js";
import {
  calculateMealTotals,
  recalculateItemFromGrams,
  stepItemPortion
} from "../src/lib/nutrition.js";
import {
  ARCHIVE_COMPACT_DAYS,
  compactMealItemForArchive,
  compactOldMeal,
  sanitizeStateForStorage
} from "../src/lib/storage.js";
import { formatCheckLogPortion } from "../src/photo/checkLogLogic.js";
import {
  buildMonthChartModel,
  buildMonthDaysModel,
  buildSelectedDayDetail,
  clearMonthViewReturnState,
  computeMonthCalendarFillPct,
  consumeMonthViewReturnState,
  formatFullDayHeading,
  formatMonthTitle,
  getDaysInMonth,
  getMonthFirstWeekdayMonFirst,
  restoreMonthReturnScroll,
  saveMonthViewReturnState,
  shiftMonthKey
} from "../src/week/monthLogic.js";
import { buildProgressModel } from "../src/week/progressLogic.js";
import { buildDaySlots } from "../src/week/weekLogic.js";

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
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function collectElements(node, predicate, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  const children = node.props?.children;
  if (children !== undefined) collectElements(children, predicate, out);
  return out;
}

function makeUuid(idx) {
  const hex = idx.toString(16).padStart(12, "0");
  return `550e8400-e29b-41d4-a716-${hex}`;
}

describe("Month arithmetic, leap years, year changes, and 5 AM day boundary", () => {
  it("handles months of 28, 29 (leap year), 30, and 31 days and year changes by calendar date", () => {
    assert.equal(getDaysInMonth(2026, 2), 28);
    assert.equal(getDaysInMonth(2024, 2), 29);
    assert.equal(getDaysInMonth(2026, 11), 30);
    assert.equal(getDaysInMonth(2026, 12), 31);

    assert.equal(shiftMonthKey("2026-01", -1), "2025-12");
    assert.equal(shiftMonthKey("2025-12", 1), "2026-01");
    assert.equal(shiftMonthKey("2026-12", -12), "2025-12");
    assert.equal(shiftMonthKey("2026-12", 1), "2027-01");

    assert.equal(formatMonthTitle("2026-12"), "December 2026");
    assert.equal(formatMonthTitle("2025-12"), "December 2025");
    assert.equal(formatFullDayHeading("2026-12-28"), "Monday 28 December");

    // 2026-12-01 is Tuesday -> Mon=0, Tue=1
    assert.equal(getMonthFirstWeekdayMonFirst(2026, 12), 1);
    // 2026-06-01 is Monday -> 0
    assert.equal(getMonthFirstWeekdayMonFirst(2026, 6), 0);
    // 2026-11-01 is Sunday -> 6
    assert.equal(getMonthFirstWeekdayMonFirst(2026, 11), 6);
  });

  it("places 2 AM meals on the previous logical day and agrees with week sums", () => {
    const todayKey = "2026-12-28";
    const meals = [
      {
        id: "m-2am-nov",
        mealType: "dinner",
        timestamp: new Date(2026, 11, 1, 2, 15, 0, 0).getTime(),
        items: [{ item: "Maggi", kcal: 310, protein: 7, carbs: 46, fat: 11 }]
      },
      {
        id: "m-2am-dec27",
        mealType: "snacks",
        timestamp: new Date(2026, 11, 28, 2, 0, 0, 0).getTime(),
        items: [{ item: "Boiled egg", count: 2, kcal: 150, protein: 13, carbs: 1, fat: 10 }]
      },
      {
        id: "m-dec28",
        dayKey: "2026-12-28",
        mealType: "lunch",
        timestamp: new Date(2026, 11, 28, 13, 0, 0, 0).getTime(),
        items: [{ item: "Dal", kcal: 400, protein: 20, carbs: 55, fat: 10 }]
      }
    ];

    const novModel = buildMonthDaysModel({ meals, monthKey: "2026-11", todayKey });
    const nov30 = novModel.daysByKey.get("2026-11-30");
    assert.equal(nov30.hasLogs, true);
    assert.equal(nov30.kcal, 310);

    const decModel = buildMonthDaysModel({ meals, monthKey: "2026-12", todayKey });
    assert.equal(decModel.daysByKey.get("2026-12-01").hasLogs, false);
    assert.equal(decModel.daysByKey.get("2026-12-27").kcal, 150);
    assert.equal(decModel.daysByKey.get("2026-12-28").kcal, 400);

    // Must match computeMessReportCard & buildProgressModel sums exactly
    const reportCard = computeMessReportCard({ meals, todayKey });
    const progressModel = buildProgressModel({ meals, todayKey });
    assert.equal(
      decModel.daysByKey.get("2026-12-27").kcal,
      reportCard.days.find((d) => d.dayKey === "2026-12-27").kcal
    );
    assert.equal(
      decModel.daysByKey.get("2026-12-28").kcal,
      progressModel.today.totals.kcal
    );
    assert.equal(
      decModel.daysByKey.get("2026-12-28").protein,
      progressModel.today.totals.protein
    );
  });

  it("bounds previous month to earliest logged meal and at least one month back", () => {
    const todayKey = "2026-12-28";

    const noMeals = buildMonthDaysModel({ meals: [], monthKey: "2026-12", todayKey });
    assert.equal(noMeals.minMonthKey, "2026-11");
    assert.equal(noMeals.canGoPrev, true);
    assert.equal(noMeals.canGoNext, false);

    const atNovEmpty = buildMonthDaysModel({ meals: [], monthKey: "2026-11", todayKey });
    assert.equal(atNovEmpty.canGoPrev, false);
    assert.equal(atNovEmpty.canGoNext, true);

    const withOldMeal = buildMonthDaysModel({
      meals: [
        {
          id: "old",
          dayKey: "2025-12-10",
          mealType: "lunch",
          timestamp: Date.parse("2025-12-10T12:00:00Z"),
          items: [{ item: "Dal", kcal: 200, protein: 10, carbs: 28, fat: 4 }]
        }
      ],
      monthKey: "2026-01",
      todayKey
    });
    assert.equal(withOldMeal.minMonthKey, "2025-12");
    assert.equal(withOldMeal.prevMonthKey, "2025-12");
    assert.equal(withOldMeal.prevMonthLabel, "December 2025");
    assert.equal(withOldMeal.canGoPrev, true);
    assert.equal(withOldMeal.nextMonthLabel, "February 2026");

    const atDec2025 = buildMonthDaysModel({
      meals: [
        {
          id: "old",
          dayKey: "2025-12-10",
          mealType: "lunch",
          timestamp: Date.parse("2025-12-10T12:00:00Z"),
          items: [{ item: "Dal", kcal: 200, protein: 10, carbs: 28, fat: 4 }]
        }
      ],
      monthKey: "2025-12",
      todayKey
    });
    assert.equal(atDec2025.canGoPrev, false);
    assert.equal(atDec2025.nextMonthKey, "2026-01");
    assert.equal(atDec2025.nextMonthLabel, "January 2026");
  });

  it("scores on-target days (within 10%, protein also above) and caps calendar fill at 100%", () => {
    const todayKey = "2026-12-28";
    const meals = [
      // Below 90% of protein (82 * 0.9 = 73.8) -> NOT hit
      { id: "1", dayKey: "2026-12-01", mealType: "lunch", items: [{ item: "Meal", kcal: 1200, protein: 60, carbs: 180, fat: 40 }] },
      // Exactly 90% of protein (74 >= 73.8) -> hit
      { id: "2", dayKey: "2026-12-02", mealType: "lunch", items: [{ item: "Meal", kcal: 2270, protein: 74, carbs: 320, fat: 68 }] },
      // Over target protein (110 >= 73.8) -> hit! Over target kcal (2800 > 2497) -> NOT hit for kcal!
      { id: "3", dayKey: "2026-12-03", mealType: "lunch", items: [{ item: "Meal", kcal: 2800, protein: 110, carbs: 400, fat: 90 }] }
    ];
    const targets = { kcal: 2270, protein: 82, carbs: 320, fat: 68 };
    const model = buildMonthDaysModel({ meals, monthKey: "2026-12", todayKey });

    assert.equal(computeMonthCalendarFillPct(model.daysByKey.get("2026-12-01"), 2270), 53);
    assert.equal(computeMonthCalendarFillPct(model.daysByKey.get("2026-12-02"), 2270), 100);
    assert.equal(computeMonthCalendarFillPct(model.daysByKey.get("2026-12-03"), 2270), 100);

    const proteinChart = buildMonthChartModel(model, { macro: "protein", targets });
    assert.equal(proteinChart.onTargetDaysCount, 2);
    assert.equal(
      proteinChart.summaryLine.replace(/\u00A0/g, " "),
      "Average 81 g a day over 3 days logged. On target on 2 days."
    );

    const kcalChart = buildMonthChartModel(model, { macro: "kcal", targets });
    assert.equal(kcalChart.onTargetDaysCount, 1);
  });
});

describe("30-day meal compaction (< 1 MB for 1 year, identical display & editing)", () => {
  it("drops photo/temporary fields on meals > 30 days old, keeps recent untouched, keeps all 1,460 meals < 1 MB", () => {
    const todayKey = "2026-12-28";
    const meals = [];

    for (let dayOffset = 0; dayOffset < 365; dayOffset += 1) {
      const dk = shiftDayKey(todayKey, -dayOffset);
      const baseTs = Date.parse(`${dk}T12:00:00Z`);
      const slots = ["breakfast", "lunch", "snacks", "dinner"];
      for (let s = 0; s < slots.length; s += 1) {
        const mealIdx = dayOffset * 4 + s;
        meals.push({
          id: makeUuid(mealIdx),
          mealType: slots[s],
          timestamp: baseTs + s * 3600_000,
          dayKey: dk,
          loggedNotice: `${slots[s]} logged`,
          items: [
            {
              id: makeUuid(10000 + mealIdx * 3),
              item: "Chapati",
              count: 3,
              quantity: 3,
              unit: "pieces",
              grams: 120,
              low: 100,
              high: 140,
              baseGrams: 120,
              baseLow: 100,
              baseHigh: 140,
              kcal: 360,
              protein: 12,
              carbs: 64,
              fat: 5,
              per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 },
              confidence: "high",
              nutritionSource: "gemini-estimate",
              portionType: "countable",
              gramsPerPiece: 40,
              box_2d: [100, 120, 420, 480],
              boxes_2d: [[100, 120, 420, 480]],
              labelPos: { x: 30, y: 26 },
              alternatives: ["Paratha", "Phulka", "Tandoori roti"],
              brandCandidates: [],
              allergens: [],
              packSizesG: [],
              missingMacros: [],
              fromPhoto: true
            },
            {
              id: makeUuid(10000 + mealIdx * 3 + 1),
              item: "Yellow dal",
              count: 1,
              quantity: 1,
              unit: "katori",
              grams: 150,
              low: 120,
              high: 180,
              baseGrams: 150,
              kcal: 165,
              protein: 9,
              carbs: 22.5,
              fat: 4.5,
              per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 },
              confidence: "high",
              nutritionSource: "gemini-estimate",
              portionType: "katori",
              gramsPerPiece: null,
              box_2d: [300, 500, 620, 820],
              labelPos: { x: 66, y: 46 },
              alternatives: ["Dal tadka", "Dal fry"]
            },
            {
              id: makeUuid(10000 + mealIdx * 3 + 2),
              item: "Aloo gobi",
              count: 1,
              quantity: 1,
              unit: "katori",
              grams: 120,
              kcal: 120,
              protein: 3,
              carbs: 15,
              fat: 5.5,
              per100g: { kcal: 100, protein: 2.5, carbs: 12.5, fat: 4.6 },
              confidence: "high",
              nutritionSource: "gemini-estimate",
              portionType: "katori",
              gramsPerPiece: null,
              box_2d: [500, 200, 820, 480],
              labelPos: { x: 34, y: 66 },
              alternatives: ["Mixed veg", "Aloo matar"]
            }
          ]
        });
      }
    }

    const sanitized = sanitizeStateForStorage({ meals }, { todayKey });
    assert.equal(sanitized.meals.length, 1460, "Zero meals dropped (kept without time limit)");

    // Recent meal (<= 30 days) stays untouched with box_2d, labelPos, alternatives
    const recentMeal = sanitized.meals.find((m) => m.dayKey === shiftDayKey(todayKey, -5));
    assert.ok(Array.isArray(recentMeal.items[0].box_2d));
    assert.ok(recentMeal.items[0].labelPos);
    assert.ok(Array.isArray(recentMeal.items[0].alternatives));

    // Meal strictly older than 30 days drops photo-only fields
    const oldMeal = sanitized.meals.find((m) => m.dayKey === shiftDayKey(todayKey, -ARCHIVE_COMPACT_DAYS - 1));
    assert.equal("box_2d" in oldMeal.items[0], false);
    assert.equal("boxes_2d" in oldMeal.items[0], false);
    assert.equal("labelPos" in oldMeal.items[0], false);
    assert.equal("alternatives" in oldMeal.items[0], false);
    assert.equal("per100g" in oldMeal.items[0], false);

    // Total account backup JSON stays below 1 MB (1,048,576 bytes)
    const serialized = JSON.stringify({ state: sanitized, updatedAt: Date.now() });
    const bytes = Buffer.byteLength(serialized, "utf8");
    assert.ok(
      bytes < 1_048_576,
      `Expected 1 year of meals backup < 1,048,576 bytes, got ${bytes}`
    );

    // Display and totals are identical before and after compaction
    const rawOldMeal = meals.find((m) => m.dayKey === oldMeal.dayKey && m.mealType === oldMeal.mealType);
    assert.deepEqual(calculateMealTotals(oldMeal.items), calculateMealTotals(rawOldMeal.items));
    assert.equal(
      formatCheckLogPortion(oldMeal.items[0]),
      formatCheckLogPortion(rawOldMeal.items[0])
    );
    const slotsBefore = buildDaySlots([rawOldMeal], rawOldMeal.dayKey);
    const slotsAfter = buildDaySlots([oldMeal], oldMeal.dayKey);
    assert.equal(slotsAfter[0].summaryText, slotsBefore[0].summaryText);
    assert.equal(slotsAfter[0].kcalLabel, slotsBefore[0].kcalLabel);
    assert.equal(slotsAfter[0].macroLine, slotsBefore[0].macroLine);

    // Editing a compacted old item (step up, down to 0, back up) produces identical nutrition
    const rawUp = stepItemPortion(rawOldMeal.items[0], 1);
    const compUp = stepItemPortion(oldMeal.items[0], 1);
    assert.equal(compUp.grams, rawUp.grams);
    assert.equal(compUp.kcal, rawUp.kcal);
    assert.equal(compUp.protein, rawUp.protein);

    const compZero = recalculateItemFromGrams(oldMeal.items[0], 0);
    assert.equal(compZero.grams, 0);
    assert.equal(compZero.kcal, 0);
    const compBack = recalculateItemFromGrams(compZero, 120);
    assert.equal(compBack.kcal, rawOldMeal.items[0].kcal);
    assert.equal(compBack.protein, rawOldMeal.items[0].protein);

    // Explicit null macros on from-packet items survive compaction
    const packetItem = {
      id: "pk-1",
      item: "Chips",
      count: 1,
      unit: "packet",
      grams: 50,
      kcal: 260,
      protein: 3,
      carbs: null,
      fat: null,
      nutritionSource: "from-packet",
      box_2d: [0, 0, 100, 100]
    };
    const compactedPacket = compactMealItemForArchive(packetItem);
    assert.equal(compactedPacket.carbs, null);
    assert.equal(compactedPacket.fat, null);
    assert.equal(compactedPacket.nutritionSource, "from-packet");
    assert.equal("box_2d" in compactedPacket, false);

    // Month opening with a full year of 1,460 meals completes in under 100 ms
    const t0 = performance.now();
    const monthModel = buildMonthDaysModel({ meals: sanitized.meals, monthKey: "2026-12", todayKey });
    buildMonthChartModel(monthModel, { macro: "protein", targets: { kcal: 2270, protein: 82, carbs: 320, fat: 68 } });
    buildSelectedDayDetail(monthModel, { selectedDayKey: todayKey, targets: { kcal: 2270, protein: 82, carbs: 320, fat: 68 } });
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 100, `Expected Month computation < 100 ms, took ${elapsedMs.toFixed(1)} ms`);

    // Direct compactOldMeal smoke check
    assert.equal(compactOldMeal(recentMeal, todayKey), recentMeal);
  });
});

describe("Month view rendered screens (SSR + handlers) & layout/style guards", () => {
  let vite;
  let WeekScreen;
  let MonthSection;
  let DayScreen;
  let monthLogicSsr;
  const todayKey = "2026-12-28";
  const targets = {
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
    ({ MonthSection } = await vite.ssrLoadModule("/src/week/MonthSection.jsx"));
    ({ DayScreen } = await vite.ssrLoadModule("/src/week/DayScreen.jsx"));
    monthLogicSsr = await vite.ssrLoadModule("/src/week/monthLogic.js");
  });

  after(async () => {
    if (vite) await vite.close();
  });

  it("WeekScreen defaults to Week with two-way Week / Month switch", () => {
    const html = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: [],
        targets,
        todayKey
      })
    );
    assert.match(html, /role="tablist"[^>]*aria-label="Choose week or month"/);
    assert.match(html, /aria-selected="true"[^>]*>Week</);
    assert.match(html, /aria-selected="false"[^>]*>Month</);
    assert.ok(stripTags(html).includes("Goal: lose weight, about 2,270 kcal a day"));
  });

  it("full month renders header, Monday-first calendar, inline selected day, and graph with summary and ticks", () => {
    // 11 logged days in December 2026; average protein = 71 g; on target (>= 73.8 g) on 4 days
    const proteinSeq = [60, 62, 65, 68, 70, 64, 66, 74, 78, 82, 92];
    const meals = proteinSeq.map((protein, idx) => {
      const dayNum = idx + 18;
      const dayKey = `2026-12-${String(dayNum).padStart(2, "0")}`;
      return {
        id: `fm-${idx}`,
        dayKey,
        mealType: "lunch",
        timestamp: Date.parse(`${dayKey}T13:00:00Z`),
        items: [{ item: "Thali", kcal: dayNum === 28 ? 1200 : 1800, protein, carbs: 200, fat: 50 }]
      };
    });

    const html = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals,
        targets,
        waterByDate: { "2026-12-28": { ml: 1500, goalMl: 2500 } },
        todayKey,
        initialPeriod: "month",
        weekMacro: "protein",
        onSelectDay: () => {},
        onAddMeal: () => {}
      })
    );
    const text = stripTags(html);

    // Order: Month header -> Calendar -> Selected day -> Graph
    const headerIdx = html.indexOf("pc-month-header");
    const calIdx = html.indexOf("pc-month-calendar");
    const detailIdx = html.indexOf("pc-month-day-detail");
    const chartIdx = html.indexOf("pc-month-chart-section");
    assert.ok(headerIdx > -1 && headerIdx < calIdx && calIdx < detailIdx && detailIdx < chartIdx);

    // 2a. Header and aria-labels
    assert.ok(text.includes("December 2026"));
    assert.match(html, /aria-label="November 2026"/);
    assert.match(html, /aria-label="January 2027"[^>]*disabled=""/);

    // 2b. Calendar aria-labels, today outline, future days disabled
    assert.match(html, /aria-label="28 December, 1,200 kcal, 1 meal"/);
    assert.match(html, /aria-label="17 December, nothing logged"/);
    assert.match(html, /aria-current="date"/);
    assert.match(html, /disabled=""[^>]*aria-label="29 December, nothing logged"/);

    // 2c. Inline selected day detail
    assert.ok(text.includes("Monday 28 December"));
    assert.ok(text.includes("1,200 of 2,270 kcal"));
    assert.ok(text.includes("92 of 82 g protein"));
    assert.ok(text.includes("Water: 1.5 L"));
    assert.ok(text.includes("Open day"));

    // 2d. Graph tabs, summary line, target line, ticks, sr description
    assert.ok(text.includes("Average 71 g a day over 11 days logged. On target on 4 days."));
    assert.ok(text.includes("Target 82 g"));
    assert.match(html, /pc-month-axis-tick[^>]*>1</);
    assert.match(html, /pc-month-axis-tick[^>]*>8</);
    assert.match(html, /pc-month-axis-tick[^>]*>15</);
    assert.match(html, /pc-month-axis-tick[^>]*>22</);
    assert.match(html, /pc-month-axis-tick[^>]*>29</);
    assert.match(html, /aria-describedby="pc-month-chart-sr-2026-12-protein"/);
    assert.match(html, /pc-week-sr-only/);

    // Check Calories/Protein/Carbs/Fat tabs inside month chart
    const chartSlice = html.slice(chartIdx);
    for (const label of ["Calories", "Protein", "Carbs", "Fat"]) {
      assert.ok(chartSlice.includes(`>${label}</button>`));
    }
  });

  it("one meal / 2 days logged shows graph with 'Your month fills up as you log.'", () => {
    const oneMeal = [
      {
        id: "one-1",
        dayKey: "2026-12-28",
        mealType: "lunch",
        items: [{ item: "Dal", kcal: 400, protein: 20, carbs: 50, fat: 8 }]
      }
    ];
    const html = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals: oneMeal,
        targets,
        todayKey,
        initialPeriod: "month"
      })
    );
    const text = stripTags(html);
    assert.ok(text.includes("Average 20 g a day over 1 day logged."));
    assert.ok(text.includes("Your month fills up as you log."));
    assert.match(html, /pc-month-bar-fill/);
  });

  it("empty month keeps calendar, shows 'Nothing logged in November.' instead of graph, and offers Add a meal", () => {
    const html = renderToStaticMarkup(
      React.createElement(MonthSection, {
        meals: [],
        targets,
        todayKey,
        monthKey: "2026-11",
        selectedDayKey: "2026-11-15",
        onAddMeal: () => {}
      })
    );
    const text = stripTags(html);
    assert.ok(text.includes("November 2026"));
    assert.match(html, /pc-month-calendar/);
    assert.ok(text.includes("Nothing logged in November."));
    assert.doesNotMatch(html, /pc-month-bars/);
    assert.ok(text.includes("Nothing logged on this day."));
    assert.ok(text.includes("Add a meal"));
  });

  it("no target set omits Target line, On target clause, and 'of ...' totals", () => {
    const meals = [
      {
        id: "nt-1",
        dayKey: "2026-12-28",
        mealType: "lunch",
        items: [{ item: "Dal", kcal: 400, protein: 20, carbs: 50, fat: 8 }]
      }
    ];
    const html = renderToStaticMarkup(
      React.createElement(MonthSection, {
        meals,
        targets: null,
        todayKey,
        monthKey: "2026-12",
        activeMacro: "protein"
      })
    );
    const text = stripTags(html);
    assert.ok(text.includes("400 kcal"));
    assert.doesNotMatch(text, /of 2,270/);
    assert.doesNotMatch(text, /Target /);
    assert.doesNotMatch(text, /On target on/);
    assert.doesNotMatch(html, /pc-month-chart-target-line/);
  });

  it("handles interactive day tap, bar tap, prev/next across year change, Open day, and DayScreen Back return", () => {
    const meals = [
      {
        id: "dec25-m",
        dayKey: "2025-12-10",
        mealType: "dinner",
        timestamp: Date.parse("2025-12-10T20:00:00Z"),
        items: [{ item: "Rajma", kcal: 450, protein: 18, carbs: 64, fat: 9 }]
      },
      {
        id: "dec26-m",
        dayKey: "2026-12-28",
        mealType: "lunch",
        timestamp: Date.parse("2026-12-28T13:00:00Z"),
        items: [{ item: "Paneer", kcal: 500, protein: 30, carbs: 20, fat: 32 }]
      }
    ];

    let selectedKey = null;
    let changedMonth = null;
    let openedDay = null;
    let addedDay = null;
    let scrollCalled = 0;

    function renderTreeWithFakeHooks(Component, props) {
      const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const prevDispatcher = internals.H;
      const fakeRef = { current: { scrollIntoView: () => { scrollCalled += 1; } } };
      internals.H = {
        useMemo: (fn) => fn(),
        useRef: () => fakeRef,
        useState: (init) => [typeof init === "function" ? init() : init, () => {}],
        useEffect: () => {},
        useCallback: (fn) => fn
      };
      try {
        return Component(props);
      } finally {
        internals.H = prevDispatcher;
      }
    }

    const tree = renderTreeWithFakeHooks(MonthSection, {
      meals,
      targets,
      todayKey,
      monthKey: "2026-01",
      selectedDayKey: "2026-01-15",
      onChangeMonthKey: (mk) => { changedMonth = mk; },
      onSelectDayKey: (dk) => { selectedKey = dk; },
      onOpenDay: (dk) => { openedDay = dk; },
      onAddMeal: (dk) => { addedDay = dk; }
    });

    // Previous button crosses year change: January 2026 -> December 2025
    const prevBtn = collectElements(tree, (el) => el.props?.className === "pc-month-nav-btn" && el.props?.["aria-label"] === "December 2025")[0];
    assert.ok(prevBtn);
    prevBtn.props.onClick();
    assert.equal(changedMonth, "2025-12");

    // Day tap selects day without scrolling
    const dayBtn = collectElements(tree, (el) => typeof el.props?.className === "string" && el.props.className.includes("pc-month-cell") && el.props?.["aria-label"]?.startsWith("12 January"))[0];
    assert.ok(dayBtn);
    dayBtn.props.onClick();
    assert.equal(selectedKey, "2026-01-12");
    assert.equal(scrollCalled, 0, "Tapping a calendar day must NOT scroll the page");

    // Open day and Add a meal fire with exact dayKey
    const openDayBtn = collectElements(tree, (el) => el.props?.className === "pc-month-open-day")[0];
    openDayBtn.props.onClick();
    assert.equal(openedDay, "2026-01-15");

    const addMealBtn = collectElements(tree, (el) => el.props?.className === "pc-month-add-meal")[0];
    addMealBtn.props.onClick();
    assert.equal(addedDay, "2026-01-15");

    // Bar tap selects day AND scrolls selected day panel into view
    const loggedTree = renderTreeWithFakeHooks(MonthSection, {
      meals,
      targets,
      todayKey,
      monthKey: "2026-12",
      selectedDayKey: "2026-12-28",
      onSelectDayKey: (dk) => { selectedKey = dk; }
    });
    const barBtn = collectElements(loggedTree, (el) => typeof el.props?.className === "string" && el.props.className.includes("pc-month-bar-btn") && el.props?.["aria-label"]?.startsWith("20 December"))[0];
    assert.ok(barBtn);
    barBtn.props.onClick();
    assert.equal(selectedKey, "2026-12-20");
    assert.equal(scrollCalled, 1, "Tapping a graph bar scrolls the selected day into view");

    // Return-from-Day round trip preserves exact month & day
    monthLogicSsr.clearMonthViewReturnState();
    monthLogicSsr.saveMonthViewReturnState({
      period: "month",
      monthKey: "2025-12",
      selectedDayKey: "2025-12-10"
    });

    const dayHtml = renderToStaticMarkup(
      React.createElement(DayScreen, {
        dayKey: "2025-12-10",
        meals,
        onBack: () => {}
      })
    );
    assert.match(dayHtml, /aria-label="Back"/);
    assert.ok(stripTags(dayHtml).includes("Rajma"));

    const restoredHtml = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals,
        targets,
        todayKey
      })
    );
    const restoredText = stripTags(restoredHtml);
    assert.match(restoredHtml, /aria-selected="true"[^>]*>Month</);
    assert.ok(restoredText.includes("December 2025"));
    assert.ok(restoredText.includes("Wednesday 10 December"));
    assert.ok(restoredText.includes("Rajma"));

    // One-shot consume: next fresh visit defaults back to Week
    assert.equal(monthLogicSsr.consumeMonthViewReturnState(), null);
    const freshHtml = renderToStaticMarkup(
      React.createElement(WeekScreen, {
        meals,
        targets,
        todayKey
      })
    );
    assert.match(freshHtml, /aria-selected="true"[^>]*>Week</);
  });

  it("enforces layout & visual guards for 390/360/320 px, 200% text, no emojis/red/green/cards/praise", () => {
    const css = readFileSync(path.join(weekDir, "week.css"), "utf8");
    const monthJsx = readFileSync(path.join(weekDir, "MonthSection.jsx"), "utf8");
    const monthJs = readFileSync(path.join(weekDir, "monthLogic.js"), "utf8");

    assert.match(css, /\.pc-month-grid\s*\{[^}]*grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/s);
    assert.match(css, /\.pc-month-nav-btn\s*\{[^}]*min-width:\s*44px/s);
    assert.match(css, /\.pc-month-nav-btn\s*\{[^}]*min-height:\s*44px/s);
    assert.match(css, /\.pc-month-cell\s*\{[^}]*min-height:\s*max\(44px,\s*2\.5em\)/s);
    assert.match(css, /\.pc-month-day-head\s*\{[^}]*flex-wrap:\s*wrap/s);
    assert.match(css, /\.pc-day-topbar\s*\{[^}]*flex-wrap:\s*wrap/s);
    assert.match(css, /@media\s*\(max-width:\s*365px\)/);

    const monthCssSlice = css.slice(css.indexOf("/* ── Month view"));
    assert.doesNotMatch(monthCssSlice, /--danger|red|green|box-shadow|linear-gradient|radial-gradient/i);
    assert.doesNotMatch(monthJsx, /[\u{1F300}-\u{1FAFF}]/u);
    assert.doesNotMatch(monthJs, /[\u{1F300}-\u{1FAFF}]/u);
    assert.doesNotMatch(`${monthJsx}\n${monthJs}`, /\b(great job|awesome|well done|proud|oops|uh oh|bad day|failed|cheat|guilt|streak)\b/i);
  });

  it("aligns Month graph target line and label to exact bar height and keeps label inside plot at 390/360/320 px", () => {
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
    const toPx = (val) => Number.parseFloat(val);

    const plotHasTargetRule = extractRule(weekCss, ".pc-month-chart-plot--has-target");
    const barsAreaRule = extractRule(weekCss, ".pc-month-chart-bars-area");
    const lineRule = extractRule(weekCss, ".pc-month-chart-target-line");
    const labelRule = extractRule(weekCss, ".pc-month-chart-target-label");
    const bodyRule = extractRule(weekCss, ".pc-progress-body");
    const narrowBlockMatch = weekCss.match(/@media\s*\(max-width:\s*350px\)\s*\{([\s\S]*?)\n\}/);
    const narrowBodyRule = extractRule(narrowBlockMatch ? narrowBlockMatch[1] : "", ".pc-progress-body");
    const tokensNarrowMatch = tokensCss.match(/@media\s*\(max-width:\s*350px\)\s*\{([\s\S]*?)\n\}/);
    const tokensNarrow = tokensNarrowMatch ? tokensNarrowMatch[1] : "";

    const plotPadTop = toPx(getProp(plotHasTargetRule, "padding-top") || "0px");
    const barsAreaH = toPx(getProp(barsAreaRule, "height") || "0px");
    const barsAreaPad = toPx(getProp(barsAreaRule, "padding") || "0px");
    const labelBottomOffset = toPx(getProp(labelRule, "bottom") || "0px");
    const labelFontSize = toPx(getProp(labelRule, "font-size") || "12px");
    const labelLineHeight = Number.parseFloat(getProp(labelRule, "line-height") || "1.2");
    const labelH = labelFontSize * labelLineHeight;

    assert.equal(barsAreaPad, 0);
    assert.equal(getProp(lineRule, "height"), "0");
    assert.equal(getProp(lineRule, "transform"), "translateY(50%)");
    assert.equal(getProp(labelRule, "white-space"), "nowrap");
    assert.equal(getProp(labelRule, "right"), "0");

    const basePadX = toPx(getProp(tokensCss, "--pc-pad-x") || "24px");
    const narrowPadX = toPx(getProp(tokensNarrow, "--pc-pad-x") || "16px");
    const baseBodyPadR = toPx(getProp(bodyRule, "padding-right") || "10px");
    const narrowBodyPadR = toPx(getProp(narrowBodyRule, "padding-right") || "8px");

    const macros = [
      { key: "kcal", target: 2270 },
      { key: "protein", target: 82 },
      { key: "carbs", target: 320 },
      { key: "fat", target: 68 }
    ];
    const positions = [
      { name: "default", mult: 1 },
      { name: "mid", mult: 1.75 },
      { name: "low", mult: 10 },
      { name: "extreme-low", mult: 25 }
    ];

    for (const macro of macros) {
      for (const pos of positions) {
        const peak = Math.round(macro.target * pos.mult);
        const meals = [
          {
            id: `mo-${macro.key}-${pos.name}-1`,
            dayKey: "2026-12-27",
            mealType: "lunch",
            timestamp: Date.parse("2026-12-27T13:00:00Z"),
            items: [
              {
                item: "Exact",
                kcal: macro.key === "kcal" ? macro.target : 500,
                protein: macro.key === "protein" ? macro.target : 25,
                carbs: macro.key === "carbs" ? macro.target : 60,
                fat: macro.key === "fat" ? macro.target : 15
              }
            ]
          },
          {
            id: `mo-${macro.key}-${pos.name}-2`,
            dayKey: "2026-12-28",
            mealType: "lunch",
            timestamp: Date.parse("2026-12-28T13:00:00Z"),
            items: [
              {
                item: "Peak",
                kcal: macro.key === "kcal" ? peak : 500,
                protein: macro.key === "protein" ? peak : 25,
                carbs: macro.key === "carbs" ? peak : 60,
                fat: macro.key === "fat" ? peak : 15
              }
            ]
          }
        ];

        const html = renderToStaticMarkup(
          React.createElement(MonthSection, {
            meals,
            targets,
            todayKey,
            monthKey: "2026-12",
            activeMacro: macro.key
          })
        );

        assert.ok(html.includes("pc-month-chart-plot--has-target"));
        const lineMatch = html.match(/pc-month-chart-target-line" style="bottom:([0-9.]+)%"/);
        assert.ok(lineMatch, `Expected target line for ${macro.key}/${pos.name}`);
        const targetPct = Number(lineMatch[1]);

        const labelMatch = html.match(/pc-month-chart-target-label">([^<]+)</);
        assert.ok(labelMatch);
        const labelText = labelMatch[1].replace(/\u00A0/g, " ").replace(/&nbsp;/g, " ").trim();

        const exactBarMatch = html.match(/aria-label="27 December:[^"]*"[^>]*>[\s\S]*?pc-month-bar-fill" style="height:([0-9.]+)%"/);
        assert.ok(exactBarMatch, `Expected exact-target bar for ${macro.key}/${pos.name}`);
        const exactBarPct = Number(exactBarMatch[1]);

        // Computed vertical positions relative to plotRect (top = 0)
        const lineCenterY = plotPadTop + barsAreaH * (1 - targetPct / 100);
        const lineTopY = lineCenterY - 1;
        const exactBarTopY = plotPadTop + barsAreaH * (1 - exactBarPct / 100);

        // Label sits bottom: 6px above line's padding box (which sits 1px below lineCenterY after translateY(50%))
        const labelBottomY = lineCenterY + 1 - labelBottomOffset;
        const labelTopY = labelBottomY - labelH;

        if (pos.name !== "extreme-low") {
          assert.ok(
            Math.abs(lineCenterY - exactBarTopY) < 0.5,
            `Expected line Y (${lineCenterY}) to match exact-target bar top (${exactBarTopY}) for ${macro.key}/${pos.name}`
          );
        }
        assert.ok(
          labelTopY >= -0.001,
          `Expected label top (${labelTopY}) inside plot for ${macro.key}/${pos.name}`
        );
        assert.ok(
          labelBottomY <= lineTopY + 0.001,
          `Expected label bottom (${labelBottomY}) above line top (${lineTopY}) for ${macro.key}/${pos.name}`
        );

        for (const viewportW of [390, 360, 320]) {
          const isNarrow = viewportW <= 350;
          const padX = isNarrow ? narrowPadX : basePadX;
          const bodyPadR = isNarrow ? narrowBodyPadR : baseBodyPadR;
          const plotW = viewportW - padX * 2 - bodyPadR;
          const labelW = labelText.length * 7.2 + 4;
          const labelRect = { left: plotW - labelW, right: plotW };
          assert.ok(
            labelRect.left >= 0,
            `Month label clipped left (${labelRect.left}) for ${macro.key}/${pos.name} at ${viewportW}px`
          );
          assert.ok(
            labelRect.right <= plotW,
            `Month label clipped right (${labelRect.right} > ${plotW}) for ${macro.key}/${pos.name} at ${viewportW}px`
          );
        }
      }
    }
  });

  it("enforces DayScreen flex-no-shrink, scrolling, scrollbar clearance, and no extra dash on unlogged meals", () => {
    const weekCss = readFileSync(path.join(weekDir, "week.css"), "utf8");
    const uiCss = readFileSync(path.resolve(clientRoot, "src/ui/ui.css"), "utf8");

    const extractRule = (css, selector) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = css.match(new RegExp(`(?:^|\\r?\\n)${escaped}\\s*\\{([^}]*)\\}`));
      return match ? match[1] : "";
    };
    const extractIndentedRule = (css, selector) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
      return match ? match[1] : "";
    };
    const getProp = (block, prop) => {
      const match = block.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`));
      return match ? match[1].trim() : null;
    };

    // Real layout rules: DayScreen body scrolls and never shrinks children
    const uiBodyRule = extractRule(uiCss, ".pc-body");
    assert.equal(getProp(uiBodyRule, "overflow-y"), "auto");
    assert.equal(getProp(uiBodyRule, "min-height"), "0");

    const dayBodyRule = extractRule(weekCss, ".pc-day-body");
    assert.equal(getProp(dayBodyRule, "overflow-y"), "auto");
    assert.equal(getProp(dayBodyRule, "scrollbar-gutter"), "stable");
    assert.ok(Number.parseFloat(getProp(dayBodyRule, "padding-right")) >= 10);

    const dayBodyChildrenRule = extractRule(weekCss, ".pc-day-body > :not(.pc-spacer)");
    assert.equal(getProp(dayBodyChildrenRule, "flex"), "0 0 auto");

    const narrowBlockMatch = weekCss.match(/@media\s*\(max-width:\s*350px\)\s*\{([\s\S]*?)\n\}/);
    const narrowDayBodyRule = extractIndentedRule(narrowBlockMatch ? narrowBlockMatch[1] : "", ".pc-day-body");
    assert.ok(Number.parseFloat(getProp(narrowDayBodyRule, "padding-right")) >= 8);

    // Every meal row takes its full height with no shrink, no fixed height, and no overflow: hidden
    const slotRule = extractRule(weekCss, ".pc-day-slot");
    assert.match(getProp(slotRule, "flex") || "", /^0\s+0\s+auto$/);
    assert.equal(getProp(slotRule, "flex-shrink"), "0");
    assert.equal(getProp(slotRule, "height"), "auto");
    assert.doesNotMatch(slotRule, /overflow\s*:\s*hidden/i);
    assert.doesNotMatch(slotRule, /(?:^|;)\s*height\s*:\s*\d/i);

    const slotMainRule = extractRule(weekCss, ".pc-day-slot-main");
    assert.doesNotMatch(slotMainRule, /overflow\s*:\s*hidden/i);
    assert.doesNotMatch(slotMainRule, /(?:^|;)\s*height\s*:\s*\d/i);

    const dishesRule = extractRule(weekCss, ".pc-day-slot-dishes");
    assert.equal(getProp(dishesRule, "overflow-wrap"), "anywhere");

    const kcalRule = extractRule(weekCss, ".pc-day-slot-protein,\n.pc-day-slot-kcal");
    assert.equal(getProp(kcalRule, "flex"), "none");
    assert.equal(getProp(kcalRule, "white-space"), "nowrap");
    assert.equal(getProp(kcalRule, "padding-top"), "1.375em");

    // SSR checks for 1, 2, 3 (4 long dishes each + unlogged Dinner), and 4 meals
    const dayKey = "2026-12-12";
    const makeDishes = (prefix) => [
      { item: `${prefix} Whole Wheat Tandoori Butter Roti Chapati`, count: 3, portionType: "countable", kcal: 300, protein: 10, carbs: 54, fat: 6 },
      { item: `${prefix} Slow-Cooked Creamy Dal Makhani Masala`, count: 1, kcal: 240, protein: 11, carbs: 28, fat: 9 },
      { item: `${prefix} Stir-Fried Cauliflower Potato Aloo Gobi`, count: 1, kcal: 160, protein: 4, carbs: 20, fat: 7 },
      { item: `${prefix} Roasted Jeera Cucumber Curd Raita Bowl`, count: 1, kcal: 95, protein: 5, carbs: 8, fat: 4 }
    ];
    const allSlots = [
      { id: "d-b", dayKey, mealType: "breakfast", items: makeDishes("Morning") },
      { id: "d-l", dayKey, mealType: "lunch", items: makeDishes("Afternoon") },
      { id: "d-s", dayKey, mealType: "snacks", items: makeDishes("Evening") },
      { id: "d-d", dayKey, mealType: "dinner", items: makeDishes("Night") }
    ];

    for (const count of [1, 2, 3, 4]) {
      const subset = allSlots.slice(0, count);
      const html = renderToStaticMarkup(
        React.createElement(DayScreen, {
          dayKey,
          meals: subset,
          onBack: () => {},
          onOpenMeal: () => {},
          onAddMeal: () => {}
        })
      );
      const text = stripTags(html);

      // Tray container sits above meal slots, and note sits after meal slots
      const bodyIdx = html.indexOf("pc-day-body");
      const trayIdx = html.indexOf("pc-day-tray-wrap");
      const firstSlotIdx = html.indexOf("pc-day-slot");
      const noteIdx = html.indexOf("New meals added here log to");
      assert.ok(bodyIdx > -1 && bodyIdx < trayIdx && trayIdx < firstSlotIdx && firstSlotIdx < noteIdx);
      assert.ok(text.includes("New meals added here log to Sat 12 Dec."));

      // All logged meals render all dishes and kcal
      for (const m of subset) {
        assert.ok(text.includes("795 kcal"));
        assert.ok(text.includes(m.items[0].item.toLowerCase()) || text.includes(m.items[0].item));
      }

      // Unlogged slots say "Not logged" without the extra dash
      const expectedUnlogged = 4 - count;
      assert.equal((text.match(/Not logged/g) || []).length, expectedUnlogged);
      assert.equal(text.includes("—"), false, `Unexpected extra dash with ${count} logged meals`);
      assert.equal(html.includes("pc-spacer"), false);
    }
  });

  it("saves and restores Month scroll position on Back and phone popstate, with Week/Month switch fallback", () => {
    // 1. Round-trip scrollTop in memory
    clearMonthViewReturnState();
    saveMonthViewReturnState({
      period: "month",
      monthKey: "2026-12",
      selectedDayKey: "2026-12-12",
      scrollTop: 642.4
    });
    const memRestored = consumeMonthViewReturnState();
    assert.deepEqual(memRestored, {
      period: "month",
      monthKey: "2026-12",
      selectedDayKey: "2026-12-12",
      scrollTop: 642
    });

    // 2. Round-trip scrollTop via sessionStorage fallback
    const prevWindow = globalThis.window;
    const store = new Map();
    globalThis.window = {
      sessionStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
      }
    };
    try {
      saveMonthViewReturnState({
        period: "month",
        monthKey: "2026-11",
        selectedDayKey: "2026-11-20",
        scrollTop: 510
      });
      const raw = store.get("plate_copilot_month_return_state");
      assert.ok(raw);
      assert.equal(JSON.parse(raw).scrollTop, 510);
      assert.deepEqual(consumeMonthViewReturnState(), {
        period: "month",
        monthKey: "2026-11",
        selectedDayKey: "2026-11-20",
        scrollTop: 510
      });
    } finally {
      globalThis.window = prevWindow;
    }

    // 3. restoreMonthReturnScroll restores exact scrollTop
    let scrolledTo = null;
    const containerOk = { scrollTop: 0, scrollHeight: 1600, clientHeight: 700 };
    const switchEl = { scrollIntoView: (opts) => { scrolledTo = opts; } };
    assert.equal(
      restoreMonthReturnScroll({ scrollContainer: containerOk, periodSwitchEl: switchEl, scrollTop: 640 }),
      "restored"
    );
    assert.equal(containerOk.scrollTop, 640);
    assert.equal(scrolledTo, null);

    // 4. Clamps when content shrunk
    const containerShort = { scrollTop: 0, scrollHeight: 1000, clientHeight: 700 };
    assert.equal(
      restoreMonthReturnScroll({ scrollContainer: containerShort, periodSwitchEl: switchEl, scrollTop: 640 }),
      "restored"
    );
    assert.equal(containerShort.scrollTop, 300);

    // 5. Falls back to Week/Month switch when scrollTop is missing/0/unscrollable
    const containerZero = { scrollTop: 0, scrollHeight: 700, clientHeight: 700 };
    assert.equal(
      restoreMonthReturnScroll({ scrollContainer: containerZero, periodSwitchEl: switchEl, scrollTop: 400 }),
      "fallback"
    );
    assert.deepEqual(scrolledTo, { behavior: "auto", block: "start" });

    scrolledTo = null;
    assert.equal(
      restoreMonthReturnScroll({ scrollContainer: containerOk, periodSwitchEl: switchEl, scrollTop: null }),
      "fallback"
    );
    assert.deepEqual(scrolledTo, { behavior: "auto", block: "start" });

    // 6. Verify WeekScreen, ScreenFrame, and App.jsx phone popstate wiring
    const weekSrc = readFileSync(path.join(weekDir, "WeekScreen.jsx"), "utf8");
    const frameSrc = readFileSync(path.resolve(clientRoot, "src/ui/ScreenFrame.jsx"), "utf8");
    const appSrc = readFileSync(path.resolve(clientRoot, "src/App.jsx"), "utf8");
    assert.match(weekSrc, /ref=\{progressBodyRef\}/);
    assert.match(weekSrc, /ref=\{periodTabsRef\}/);
    assert.match(weekSrc, /resetScroll=\{!isReturningToMonth\}/);
    assert.match(weekSrc, /restoreMonthReturnScroll\(/);
    assert.match(weekSrc, /scrollTop[\s\S]*saveMonthViewReturnState\(/);
    assert.match(frameSrc, /resetScroll\s*=\s*true/);
    assert.match(appSrc, /window\.addEventListener\("popstate",\s*onPopState\)/);
    assert.match(appSrc, /popOne\(\);/);
  });
});
