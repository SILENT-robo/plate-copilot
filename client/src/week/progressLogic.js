import { getLogicalDayKey, MEAL_TYPES, shiftDayKey } from "../lib/dayBoundary.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { computeMessReportCard } from "../lib/messReportCard.js";
import { calculateMealTotals, computeMacroSummary, formatNumber } from "../lib/nutrition.js";
import { computeBmiStatus, computeTargets } from "../lib/targets.js";
import {
  DEFAULT_WATER_GOAL_ML,
  getWaterForDay,
  getWaterGoalForDay
} from "../lib/water.js";
import { computeSevenDayOverview } from "../lib/weekStats.js";
import {
  WEEK_MACROS,
  WEEK_MACRO_OPTIONS,
  WEEK_MACRO_STORAGE_KEY,
  buildDaySlots,
  computeNumbersModel,
  computeWeekBars,
  normalizeWeekMacro
} from "./weekLogic.js";

export {
  WEEK_MACROS,
  WEEK_MACRO_OPTIONS,
  WEEK_MACRO_STORAGE_KEY,
  normalizeWeekMacro
};

export const DEFAULT_PROGRESS_WATER_GOAL_ML = DEFAULT_WATER_GOAL_ML;

function getMealDayKey(meal) {
  if (!meal || typeof meal !== "object") return "";
  if (typeof meal.dayKey === "string" && meal.dayKey.trim()) return meal.dayKey.trim();
  if (typeof meal.timestamp === "number" && Number.isFinite(meal.timestamp)) {
    return getLogicalDayKey(meal.timestamp);
  }
  return "";
}

function getPositiveInt(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

function getValidTargets(targets) {
  if (!targets || typeof targets !== "object" || targets.valid === false) return null;
  return getPositiveInt(targets.kcal) !== null ? targets : null;
}

function formatWaterLitersNumber(ml, decimals = 2) {
  if (typeof ml !== "number" || !Number.isFinite(ml) || ml <= 0) return "0";
  return String(Number((Math.round(ml) / 1000).toFixed(decimals)));
}

function formatWaterLitersUnit(ml, decimals = 2) {
  return formatNumberUnit(formatWaterLitersNumber(ml, decimals), "L");
}

/**
 * Resolve the one-line goal summary shown under "Today".
 * Enforces the BMI < 18.5 rule: underweight profiles never display "lose weight".
 */
export function resolveProgressGoalSummary({ targets = null, profile = null } = {}) {
  const bmiStatus =
    profile && typeof profile === "object"
      ? computeBmiStatus(Number(profile.weightKg), Number(profile.heightCm))
      : { bmi: null, isUnderweight: false };
  const isUnderweight = Boolean(bmiStatus.isUnderweight || targets?.isUnderweight);
  const profileTargets =
    profile && typeof profile === "object" ? computeTargets(profile) : null;
  const validTargets = getValidTargets(targets);
  const kcalTarget = validTargets ? getPositiveInt(validTargets.kcal) : null;

  if (kcalTarget === null) {
    return {
      hasTarget: false,
      effectiveGoal: null,
      goalPhrase: null,
      kcalTarget: null,
      text: "Set your daily target to see how you're doing"
    };
  }

  let rawGoal =
    validTargets.effectiveGoal ||
    (profileTargets?.valid ? profileTargets.effectiveGoal : null) ||
    profile?.goal ||
    "maintain";
  if (rawGoal !== "lose" && rawGoal !== "gain" && rawGoal !== "maintain") {
    rawGoal = "maintain";
  }
  const effectiveGoal = isUnderweight && rawGoal === "lose" ? "maintain" : rawGoal;
  const goalPhrase =
    effectiveGoal === "lose"
      ? "lose weight"
      : effectiveGoal === "gain"
        ? "gain weight"
        : "stay the same";

  return {
    hasTarget: true,
    effectiveGoal,
    goalPhrase,
    kcalTarget,
    text: `Goal: ${goalPhrase}, about ${formatNumberUnit(formatNumber(kcalTarget), "kcal")} a day`
  };
}

/**
 * Compute progress bar metrics for a single daily total.
 * At or under target, the track's right end IS the target (no floating mark).
 * Over target, the bar fills to 100% with a small dashed mark at the target's place.
 * @param {number} value
 * @param {number | null | undefined} target
 * @param {number} [fallbackMax=100]
 */
export function computeTodayBar(value, target, fallbackMax = 100) {
  const rawVal = Number(value);
  const safeValue = Number.isFinite(rawVal) && rawVal > 0 ? Math.round(rawVal) : 0;
  const safeTarget = getPositiveInt(target);
  const hasTarget = safeTarget !== null;

  if (hasTarget && safeValue <= safeTarget) {
    const scaleMax = safeTarget;
    const barPct =
      safeValue > 0 ? Math.min(100, Math.max(2, (safeValue / safeTarget) * 100)) : 0;
    return {
      value: safeValue,
      target: safeTarget,
      hasTarget: true,
      isOver: false,
      showTargetMark: false,
      barPct,
      targetPct: null,
      scaleMax
    };
  }

  if (hasTarget && safeValue > safeTarget) {
    const scaleMax = safeValue;
    const targetPct = Math.min(94, Math.max(6, (safeTarget / safeValue) * 100));
    return {
      value: safeValue,
      target: safeTarget,
      hasTarget: true,
      isOver: true,
      showTargetMark: true,
      barPct: 100,
      targetPct,
      scaleMax
    };
  }

  const scaleMax = Math.max(safeValue, Math.max(1, Number(fallbackMax) || 100));
  const barPct =
    safeValue > 0 ? Math.min(100, Math.max(3, (safeValue / scaleMax) * 100)) : 0;

  return {
    value: safeValue,
    target: null,
    hasTarget: false,
    isOver: false,
    showTargetMark: false,
    barPct,
    targetPct: null,
    scaleMax
  };
}

/**
 * Format Today's right-side value label for any of the five tracked rows:
 * - kcal with target: "405 of 2,270\u00A0kcal"
 * - kcal without target: "405\u00A0kcal"
 * - protein/carbs/fat with target: "56 of 82\u00A0g"
 * - protein/carbs/fat without target: "56\u00A0g"
 * - water with target: "0.75 of 2.5\u00A0L"
 * - water without target: "0.75\u00A0L"
 * @param {"kcal" | "protein" | "carbs" | "fat" | "water"} kind
 * @param {number} value
 * @param {number | null | undefined} target
 * @returns {string}
 */
export function formatTodayBarLabel(kind, value, target) {
  const rawVal = Number(value);
  const safeValue = Number.isFinite(rawVal) && rawVal > 0 ? Math.round(rawVal) : 0;
  const safeTarget = getPositiveInt(target);

  if (kind === "water") {
    if (safeTarget !== null) {
      return `${formatWaterLitersNumber(safeValue, 2)} of ${formatWaterLitersUnit(safeTarget, 2)}`;
    }
    return formatWaterLitersUnit(safeValue, 2);
  }

  const valStr = formatNumber(safeValue);
  if (kind === "kcal") {
    if (safeTarget !== null) {
      return `${valStr} of ${formatNumberUnit(formatNumber(safeTarget), "kcal")}`;
    }
    return formatNumberUnit(valStr, "kcal");
  }

  if (safeTarget !== null) {
    return `${valStr} of ${formatNumberUnit(formatNumber(safeTarget), "g")}`;
  }
  return formatNumberUnit(valStr, "g");
}

/**
 * Neutral plain-words status line under each Today progress bar.
 * @param {"kcal" | "protein" | "carbs" | "fat" | "water"} kind
 * @param {number} value
 * @param {number | null | undefined} target
 * @returns {string}
 */
export function formatTodayBarStatus(kind, value, target) {
  const safeTarget = getPositiveInt(target);
  if (safeTarget === null) return "No target set";

  const rawVal = Number(value);
  const safeValue = Number.isFinite(rawVal) && rawVal > 0 ? Math.round(rawVal) : 0;
  if (safeValue === safeTarget) return "Target reached";

  const formatDelta = (diff) => {
    if (kind === "kcal") return formatNumberUnit(formatNumber(diff), "kcal");
    if (kind === "water") return formatWaterLitersUnit(diff, 2);
    return formatNumberUnit(formatNumber(diff), "g");
  };

  if (safeValue < safeTarget) {
    return `${formatDelta(safeTarget - safeValue)} left`;
  }
  return `${formatDelta(safeValue - safeTarget)} over`;
}

/**
 * Neutral plain-words status for a 7-day average row ("under", "On target" within 5%, "over").
 * @param {"kcal" | "protein" | "carbs" | "fat" | "water"} kind
 * @param {number} avg
 * @param {number | null | undefined} goal
 * @returns {string}
 */
export function formatAverageStatus(kind, avg, goal) {
  const safeGoal = getPositiveInt(goal);
  if (safeGoal === null) return "";

  const rawAvg = Number(avg);
  const safeAvg = Number.isFinite(rawAvg) && rawAvg > 0 ? Math.round(rawAvg) : 0;
  const diff = safeAvg - safeGoal;
  if (Math.abs(diff) <= safeGoal * 0.05) return "On target";

  if (diff < 0) {
    const under = safeGoal - safeAvg;
    if (kind === "kcal") return `${formatNumber(under)} under`;
    if (kind === "water") return `${formatWaterLitersUnit(under, 1)} under`;
    return `${formatNumberUnit(formatNumber(under), "g")} under`;
  }

  const over = safeAvg - safeGoal;
  if (kind === "kcal") return `${formatNumber(over)} over`;
  if (kind === "water") return `${formatWaterLitersUnit(over, 1)} over`;
  return `${formatNumberUnit(formatNumber(over), "g")} over`;
}

function buildAverageRows({
  loggedDaysCount,
  avgKcal,
  avgProtein,
  avgCarbs,
  avgFat,
  targets,
  waterDaysCount = 0,
  avgWaterMl = 0,
  waterGoalMl = DEFAULT_PROGRESS_WATER_GOAL_ML
}) {
  const validTargets = getValidTargets(targets);
  const hasTargets = validTargets !== null;

  const makeRow = (key, label, unit, avg, goalVal) => {
    const goal = hasTargets ? getPositiveInt(goalVal) : null;
    let valueText;
    let statusText = "";
    if (loggedDaysCount === 0) {
      valueText = "Not logged";
    } else if (goal !== null) {
      const avgStr = formatNumber(avg);
      const goalStr = formatNumber(goal);
      valueText =
        unit === "kcal"
          ? `${avgStr} of ${goalStr} a day`
          : `${avgStr} of ${formatNumberUnit(goalStr, unit)} a day`;
      statusText = formatAverageStatus(key, avg, goal);
    } else {
      valueText = `${formatNumberUnit(formatNumber(avg), unit)} a day`;
    }
    return { key, label, unit, avg, goal, valueText, statusText };
  };

  const rows = [
    makeRow("kcal", "Calories", "kcal", avgKcal, validTargets?.kcal),
    makeRow("protein", "Protein", "g", avgProtein, validTargets?.protein),
    makeRow("carbs", "Carbs", "g", avgCarbs, validTargets?.carbs),
    makeRow("fat", "Fat", "g", avgFat, validTargets?.fat)
  ];

  if (waterDaysCount > 0) {
    const safeWaterGoal = getPositiveInt(waterGoalMl) ?? DEFAULT_PROGRESS_WATER_GOAL_ML;
    rows.push({
      key: "water",
      label: "Water",
      unit: "L",
      avg: avgWaterMl,
      goal: safeWaterGoal,
      valueText: `${formatWaterLitersNumber(avgWaterMl, 1)} of ${formatWaterLitersUnit(safeWaterGoal, 2)} a day`,
      statusText: formatAverageStatus("water", avgWaterMl, safeWaterGoal)
    });
  }

  return rows;
}

function computeSlotStatsFromMeals(meals, startKey, todayKey) {
  const stats = {};
  for (const slot of MEAL_TYPES) {
    stats[slot] = { totalKcal: 0, totalProtein: 0, totalCarbs: 0, totalFat: 0 };
  }
  for (const meal of Array.isArray(meals) ? meals : []) {
    const key = getMealDayKey(meal);
    if (!key || key < startKey || key > todayKey) continue;
    const slot = meal?.mealType;
    if (!stats[slot]) continue;
    const totals = calculateMealTotals(Array.isArray(meal?.items) ? meal.items : []);
    stats[slot].totalKcal += totals.kcal;
    stats[slot].totalProtein += totals.protein;
    stats[slot].totalCarbs += totals.carbs;
    stats[slot].totalFat += totals.fat;
  }
  return stats;
}

/**
 * Plain factual insight for non-protein weekly macro tabs (carbs, fat, kcal).
 * Zero advice — strictly names the meal slot contributing the largest share.
 * @param {"carbs" | "fat" | "kcal"} macro
 * @param {Record<string, { totalKcal?: number, totalCarbs?: number, totalFat?: number }>} mealSlotStats
 * @returns {string}
 */
export function buildWeekMacroFact(macro, mealSlotStats) {
  if (!mealSlotStats || typeof mealSlotStats !== "object") return "";
  const cfg =
    macro === "carbs"
      ? { field: "totalCarbs", prefix: "Most carbs come from" }
      : macro === "fat"
        ? { field: "totalFat", prefix: "Most fat comes from" }
        : macro === "kcal"
          ? { field: "totalKcal", prefix: "Most calories come from" }
          : null;
  if (!cfg) return "";

  let topSlot = null;
  let topValue = 0;
  for (const slot of MEAL_TYPES) {
    const val = Number(mealSlotStats[slot]?.[cfg.field]) || 0;
    if (val > topValue) {
      topValue = val;
      topSlot = slot;
    }
  }
  if (!topSlot || topValue <= 0) return "";
  return `${cfg.prefix} ${topSlot}.`;
}

/**
 * Build the complete deterministic view model for the "Your progress" screen
 * (Today + This week + Empty state detection).
 * Reuses existing calculations from messReportCard, weekStats, weekLogic, and water.
 */
export function buildProgressModel({
  reportCard = null,
  meals = [],
  menu = null,
  targets = null,
  profile = null,
  preferences = {},
  waterByDate = {},
  skippedMealsByDate = {},
  weekMacro = "protein",
  todayKey = getLogicalDayKey(new Date())
} = {}) {
  const safeMeals = Array.isArray(meals) ? meals : [];
  const safeWater = waterByDate && typeof waterByDate === "object" ? waterByDate : {};
  const safeSkipped =
    skippedMealsByDate && typeof skippedMealsByDate === "object" ? skippedMealsByDate : {};
  const startKey = shiftDayKey(todayKey, -6);

  const validTargets = getValidTargets(targets);

  const computedReport =
    reportCard && typeof reportCard === "object" && Array.isArray(reportCard.days)
      ? reportCard
      : computeMessReportCard({
          meals: safeMeals,
          menu,
          targets: validTargets,
          profile,
          preferences,
          todayKey
        });

  const overview = computeSevenDayOverview(safeMeals, validTargets, safeWater, todayKey);
  const numbers = computeNumbersModel({
    meals: safeMeals,
    targets: validTargets,
    waterByDate: safeWater,
    todayKey
  });

  // Check if anything at all was logged in the last 7 days (meals or water)
  const hasMealsInLast7Days = safeMeals.some((meal) => {
    const key = getMealDayKey(meal);
    return (
      Boolean(key) &&
      key >= startKey &&
      key <= todayKey &&
      Array.isArray(meal?.items) &&
      meal.items.length > 0
    );
  });

  const hasWaterInLast7Days = numbers.waterDaysCount > 0;

  const hasSkippedInLast7Days = Object.entries(safeSkipped).some(([key, dayObj]) => {
    if (!key || key < startKey || key > todayKey) return false;
    return Boolean(dayObj && typeof dayObj === "object" && Object.keys(dayObj).length > 0);
  });

  const isEmpty = !hasMealsInLast7Days && !hasWaterInLast7Days && !hasSkippedInLast7Days;

  // ── Today section ──────────────────────────────────────────
  const todaySkipped = safeSkipped[todayKey] || null;
  const todaySlots = buildDaySlots(safeMeals, todayKey, todaySkipped);
  const todayItems = todaySlots.flatMap((slot) => slot.items);

  const todayGoal = resolveProgressGoalSummary({ targets, profile });

  const effectiveTargets = validTargets
    ? {
        ...validTargets,
        protein: getPositiveInt(validTargets.protein) ?? getPositiveInt(computedReport?.proteinTargetG)
      }
    : computedReport?.proteinTargetG && targets?.valid !== false
      ? { protein: getPositiveInt(computedReport.proteinTargetG) }
      : null;

  const macroSummary = computeMacroSummary({ items: todayItems, targets: effectiveTargets });
  const todayTotals = {
    kcal: macroSummary.eaten.kcal,
    protein: macroSummary.eaten.protein,
    carbs: macroSummary.eaten.carbs,
    fat: macroSummary.eaten.fat,
    uncountedCount: macroSummary.uncountedCount,
    missingCarbsCount: macroSummary.missingCarbsCount,
    missingFatCount: macroSummary.missingFatCount,
    missingCarbsAndFatCount: macroSummary.missingCarbsAndFatCount,
    missingMacrosNotice: macroSummary.missingMacrosNotice
  };

  const todayWaterMl = getWaterForDay(safeWater, todayKey);
  const todayWaterGoalMl = getWaterGoalForDay(safeWater, todayKey);

  const makeTodayBar = (key, name, value, target, fallbackMax) => {
    const metrics = computeTodayBar(value, target, fallbackMax);
    const label = formatTodayBarLabel(key, value, target);
    const status = formatTodayBarStatus(key, value, target);
    const ariaValueText = `${label}, ${status}`;
    return {
      key,
      name,
      ...metrics,
      label,
      status,
      ariaValueText,
      ariaLabel: `${name}: ${ariaValueText}`
    };
  };

  const kcalBar = makeTodayBar("kcal", "Calories", macroSummary.eaten.kcal, macroSummary.target.kcal, 2000);
  const proteinBar = makeTodayBar("protein", "Protein", macroSummary.eaten.protein, macroSummary.target.protein, 60);
  const carbsBar = makeTodayBar("carbs", "Carbs", macroSummary.eaten.carbs, macroSummary.target.carbs, 250);
  const fatBar = makeTodayBar("fat", "Fat", macroSummary.eaten.fat, macroSummary.target.fat, 60);
  const waterBar = makeTodayBar("water", "Water", todayWaterMl, todayWaterGoalMl, DEFAULT_PROGRESS_WATER_GOAL_ML);

  const todayRemaining = {
    kcal: macroSummary.left.kcal ?? 0,
    protein: macroSummary.left.protein ?? 0,
    carbs: macroSummary.left.carbs ?? 0,
    fat: macroSummary.left.fat ?? 0
  };

  // ── This week section ──────────────────────────────────────
  const selectedMacro = normalizeWeekMacro(weekMacro);
  const selectedOption =
    WEEK_MACRO_OPTIONS.find((o) => o.key === selectedMacro) || WEEK_MACRO_OPTIONS[1];
  const selectedTarget = macroSummary.target[selectedMacro] ?? null;

  const rawWeekBars = computeWeekBars(
    computedReport?.days || [],
    selectedTarget,
    selectedMacro
  );
  const weekBars = {
    ...rawWeekBars,
    rows: rawWeekBars.rows.map((row) => {
      const daySkipped = safeSkipped[row.dayKey];
      const skippedCount =
        daySkipped && typeof daySkipped === "object" ? Object.keys(daySkipped).length : 0;
      return {
        ...row,
        skippedCount,
        hasSkipped: skippedCount > 0
      };
    })
  };

  const loggedDaysCount = Number(computedReport?.loggedDaysCount) || 0;
  const hitCount = weekBars.rows.filter((r) => r.hitTarget).length;
  let weekHeading;
  if (loggedDaysCount < 3) {
    weekHeading =
      loggedDaysCount === 0
        ? "Log 3 days to see your week."
        : `You logged ${loggedDaysCount} of 7 days.`;
  } else if (weekBars.hasTarget) {
    if (selectedMacro === "protein") {
      weekHeading = `Protein was fine on ${hitCount} of 7 days.`;
    } else if (selectedMacro === "kcal") {
      weekHeading = `Calories were near target on ${hitCount} of 7 days.`;
    } else if (selectedMacro === "carbs") {
      weekHeading = `Carbs were near target on ${hitCount} of 7 days.`;
    } else {
      weekHeading = `Fat stayed near target on ${hitCount} of 7 days.`;
    }
  } else {
    weekHeading = `You logged ${loggedDaysCount} of 7 days.`;
  }

  const chartSubtitle = weekBars.hasTarget
    ? selectedMacro === "kcal"
      ? `Calories each day, against your ${formatNumberUnit(formatNumber(weekBars.targetValue), "kcal")} target`
      : `${selectedOption.label} each day, against your ${formatNumberUnit(formatNumber(weekBars.targetValue), "g")} target`
    : `${selectedOption.label} each day`;

  const macroWord = selectedMacro === "kcal" ? "calories" : selectedMacro;
  const barsAriaLabel = `Daily ${macroWord} for the last 7 days`;
  const targetSentence = "Tap a day to open it.";
  const emptyMessage =
    "Your days, averages and a report card to share show up here as you log.";

  let weekInsight = "";
  if (loggedDaysCount === 0) {
    weekInsight = isEmpty
      ? emptyMessage
      : "Log 3 more days to get your averages pattern and report card.";
  } else if (loggedDaysCount < 3) {
    const remaining = 3 - loggedDaysCount;
    weekInsight = `Log ${remaining} more ${remaining === 1 ? "day" : "days"} to get your averages pattern and report card.`;
  } else if (selectedMacro === "protein") {
    weekInsight = computedReport?.shortfallInsight || "";
  } else {
    const slotStats =
      computedReport?.mealSlotStats ||
      computeSlotStatsFromMeals(safeMeals, startKey, todayKey);
    weekInsight = buildWeekMacroFact(selectedMacro, slotStats);
  }

  const avgDaysCount = overview.loggedDaysCount;
  const averagesSubtitle =
    avgDaysCount > 0
      ? `Averages over the ${avgDaysCount} ${avgDaysCount === 1 ? "day" : "days"} you logged.`
      : "No meals logged in the last 7 days.";

  const averageRows = buildAverageRows({
    loggedDaysCount: avgDaysCount,
    avgKcal: overview.avgKcal,
    avgProtein: overview.avgProtein,
    avgCarbs: overview.avgCarbs,
    avgFat: overview.avgFat,
    targets: validTargets,
    waterDaysCount: numbers.waterDaysCount,
    avgWaterMl: numbers.avgWaterMl,
    waterGoalMl: todayWaterGoalMl
  });

  return {
    todayKey,
    isEmpty,
    today: {
      dayKey: todayKey,
      goal: todayGoal,
      totals: todayTotals,
      macroSummary,
      missingMacrosNotice: macroSummary.missingMacrosNotice || "",
      remaining: todayRemaining,
      kcalBar,
      proteinBar,
      carbsBar,
      fatBar,
      waterBar,
      bars: [kcalBar, proteinBar, carbsBar, fatBar, waterBar],
      slots: todaySlots,
      hasLoggedMeals: todaySlots.some((s) => s.hasMeals),
      waterMl: todayWaterMl,
      waterGoalMl: todayWaterGoalMl
    },
    week: {
      macro: selectedMacro,
      macroOptions: WEEK_MACRO_OPTIONS,
      loggedDaysCount,
      heading: weekHeading,
      chartSubtitle,
      emptyMessage,
      insight: weekInsight,
      bars: weekBars,
      barsAriaLabel,
      targetSentence,
      averagesSubtitle,
      averages: {
        loggedDaysCount: avgDaysCount,
        avgKcal: overview.avgKcal,
        avgProtein: overview.avgProtein,
        avgCarbs: overview.avgCarbs,
        avgFat: overview.avgFat,
        rows: averageRows
      },
      vegDaysCount: numbers.vegDaysCount,
      vegDaysText: `${numbers.vegDaysCount} of ${formatNumberUnit(7, "days")}`,
      fruitDaysCount: numbers.fruitDaysCount,
      fruitDaysText: `${numbers.fruitDaysCount} of ${formatNumberUnit(7, "days")}`,
      water: {
        daysCount: numbers.waterDaysCount,
        avgMl: numbers.avgWaterMl,
        avgLitres: numbers.avgWaterLitres,
        valueText: numbers.waterValueText
      }
    }
  };
}
