import { getLogicalDayKey, shiftDayKey } from "../lib/dayBoundary.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { computeMessReportCard } from "../lib/messReportCard.js";
import { calculateMealTotals, formatNumber } from "../lib/nutrition.js";
import {
  DEFAULT_WATER_GOAL_ML,
  getWaterForDay,
  getWaterGoalForDay
} from "../lib/water.js";
import { computeSevenDayOverview } from "../lib/weekStats.js";
import {
  estimateWorkoutBurnKcal,
  getWorkoutsForDay
} from "../lib/calorieBalance.js";
import {
  buildDaySlots,
  computeNumbersModel,
  computeWeekBars
} from "./weekLogic.js";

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

/**
 * Compute Week-style yellow bar metrics for a single daily total (calories or protein).
 * @param {number} value
 * @param {number | null | undefined} target
 * @param {number} [fallbackMax=100]
 */
export function computeTodayBar(value, target, fallbackMax = 100) {
  const rawVal = Number(value);
  const safeValue = Number.isFinite(rawVal) && rawVal > 0 ? Math.round(rawVal) : 0;
  const safeTarget = getPositiveInt(target);
  const hasTarget = safeTarget !== null;
  const refMax = hasTarget ? safeTarget : Math.max(1, Number(fallbackMax) || 100);
  const scaleMax = Math.max(safeTarget || 0, safeValue, refMax) * 1.15;
  const targetPct = hasTarget
    ? Math.min(98, Math.max(2, (safeTarget / scaleMax) * 100))
    : null;
  const barPct =
    safeValue > 0 ? Math.min(100, Math.max(3, (safeValue / scaleMax) * 100)) : 0;

  return {
    value: safeValue,
    target: safeTarget,
    hasTarget,
    barPct,
    targetPct,
    scaleMax
  };
}

/**
 * Format Today's bar label cleanly:
 * - kcal with target: "1,240 of 2,680\u00A0kcal"
 * - kcal without target: "1,240\u00A0kcal"
 * - protein with target: "56 of 82\u00A0g protein"
 * - protein without target: "56\u00A0g protein"
 * @param {"kcal" | "protein"} kind
 * @param {number} value
 * @param {number | null | undefined} target
 * @returns {string}
 */
export function formatTodayBarLabel(kind, value, target) {
  const rawVal = Number(value);
  const safeValue = Number.isFinite(rawVal) && rawVal > 0 ? Math.round(rawVal) : 0;
  const safeTarget = getPositiveInt(target);
  const valStr = formatNumber(safeValue);

  if (kind === "kcal") {
    if (safeTarget !== null) {
      return `${valStr} of ${formatNumberUnit(formatNumber(safeTarget), "kcal")}`;
    }
    return formatNumberUnit(valStr, "kcal");
  }

  if (safeTarget !== null) {
    return `${valStr} of ${formatNumberUnit(formatNumber(safeTarget), "g")} protein`;
  }
  return `${formatNumberUnit(valStr, "g")} protein`;
}

/**
 * Format today's logged workouts with duration in minutes and estimated kcal burned.
 * @param {Array<object>} workoutLogs
 * @param {string} todayKey
 * @param {object | null} [profile]
 */
export function buildTodayWorkouts(workoutLogs = [], todayKey = "", profile = null) {
  const logs = getWorkoutsForDay(workoutLogs, todayKey);
  const weightKg =
    typeof profile?.weightKg === "number" &&
    Number.isFinite(profile.weightKg) &&
    profile.weightKg > 0
      ? profile.weightKg
      : undefined;

  return logs.map((log, idx) => {
    const name =
      typeof log.name === "string" && log.name.trim() ? log.name.trim() : "Workout";
    const durationMinutes =
      typeof log.durationSeconds === "number" &&
      Number.isFinite(log.durationSeconds) &&
      log.durationSeconds > 0
        ? Math.max(1, Math.round(log.durationSeconds / 60))
        : 0;
    const rawBurn =
      typeof log.estimatedKcalBurned === "number" &&
      Number.isFinite(log.estimatedKcalBurned) &&
      log.estimatedKcalBurned > 0
        ? Math.round(log.estimatedKcalBurned)
        : estimateWorkoutBurnKcal(log, weightKg);
    const estimatedKcal = rawBurn > 0 ? rawBurn : 0;

    const parts = [];
    if (durationMinutes > 0) {
      parts.push(formatNumberUnit(formatNumber(durationMinutes), "min"));
    }
    if (estimatedKcal > 0) {
      parts.push(formatNumberUnit(formatNumber(estimatedKcal), "kcal"));
    }

    return {
      id: log.id || `${name}-${log.timestamp || idx}`,
      name,
      durationMinutes,
      estimatedKcal,
      metaLabel: parts.join(" · ")
    };
  });
}

function buildAverageRows({ loggedDaysCount, avgKcal, avgProtein, avgCarbs, avgFat, targets }) {
  const hasTargets =
    Boolean(targets) &&
    typeof targets === "object" &&
    Number.isFinite(Number(targets.kcal)) &&
    Number(targets.kcal) > 0;

  const makeRow = (key, label, unit, avg, goalVal) => {
    const goal = hasTargets ? getPositiveInt(goalVal) : null;
    let valueText;
    if (loggedDaysCount === 0) {
      valueText = "—";
    } else if (goal !== null) {
      const avgStr = formatNumber(avg);
      const goalStr = formatNumber(goal);
      valueText =
        unit === "kcal"
          ? `${avgStr} of ${goalStr}`
          : `${avgStr} of ${formatNumberUnit(goalStr, unit)}`;
    } else {
      valueText = formatNumberUnit(formatNumber(avg), unit);
    }
    return { key, label, unit, avg, goal, valueText };
  };

  return [
    makeRow("kcal", "Calories", "kcal", avgKcal, targets?.kcal),
    makeRow("protein", "Protein", "g", avgProtein, targets?.protein),
    makeRow("carbs", "Carbs", "g", avgCarbs, targets?.carbs),
    makeRow("fat", "Fat", "g", avgFat, targets?.fat)
  ];
}

/**
 * Build the complete deterministic view model for the "Your progress" screen
 * (Today + This week + Empty state detection).
 * Reuses existing calculations from messReportCard, weekStats, weekLogic, water, and calorieBalance.
 */
export function buildProgressModel({
  reportCard = null,
  meals = [],
  menu = null,
  targets = null,
  profile = null,
  preferences = {},
  waterByDate = {},
  workoutLogs = [],
  todayKey = getLogicalDayKey(new Date())
} = {}) {
  const safeMeals = Array.isArray(meals) ? meals : [];
  const safeWater = waterByDate && typeof waterByDate === "object" ? waterByDate : {};
  const safeWorkouts = Array.isArray(workoutLogs) ? workoutLogs : [];
  const startKey = shiftDayKey(todayKey, -6);

  const computedReport =
    reportCard && typeof reportCard === "object" && Array.isArray(reportCard.days)
      ? reportCard
      : computeMessReportCard({
          meals: safeMeals,
          menu,
          targets,
          profile,
          preferences,
          todayKey
        });

  const overview = computeSevenDayOverview(safeMeals, targets, safeWater, todayKey);
  const numbers = computeNumbersModel({
    meals: safeMeals,
    targets,
    waterByDate: safeWater,
    weightLog: [],
    todayKey
  });

  // Check if anything at all was logged in the last 7 days (meals, water, or workouts)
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

  let hasWorkoutsInLast7Days = false;
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dayKey = shiftDayKey(todayKey, -offset);
    if (getWorkoutsForDay(safeWorkouts, dayKey).length > 0) {
      hasWorkoutsInLast7Days = true;
      break;
    }
  }

  const isEmpty = !hasMealsInLast7Days && !hasWaterInLast7Days && !hasWorkoutsInLast7Days;

  // ── Today section ──────────────────────────────────────────
  const todaySlots = buildDaySlots(safeMeals, todayKey);
  const todayItems = todaySlots.flatMap((slot) => slot.items);
  const todayTotals = calculateMealTotals(todayItems);

  const kcalTarget = getPositiveInt(targets?.kcal);
  const proteinTarget = getPositiveInt(targets?.protein) ?? getPositiveInt(computedReport?.proteinTargetG);

  const kcalBar = {
    ...computeTodayBar(todayTotals.kcal, kcalTarget, 2000),
    label: formatTodayBarLabel("kcal", todayTotals.kcal, kcalTarget)
  };
  const proteinBar = {
    ...computeTodayBar(todayTotals.protein, proteinTarget, 60),
    label: formatTodayBarLabel("protein", todayTotals.protein, proteinTarget)
  };

  const todayWaterMl = getWaterForDay(safeWater, todayKey);
  const todayWaterGoalMl = getWaterGoalForDay(safeWater, todayKey);
  const todayWorkouts = buildTodayWorkouts(safeWorkouts, todayKey, profile);

  // ── This week section ──────────────────────────────────────
  const weekBars = computeWeekBars(
    computedReport?.days || [],
    computedReport?.proteinTargetG ?? proteinTarget
  );

  const loggedDaysCount = Number(computedReport?.loggedDaysCount) || 0;
  let weekHeading;
  if (loggedDaysCount < 3) {
    weekHeading =
      loggedDaysCount === 0
        ? "Log 3 days to see your week."
        : `You logged ${loggedDaysCount} of 7 days.`;
  } else {
    weekHeading = computedReport?.weekHeadline || `You logged ${loggedDaysCount} of 7 days.`;
  }

  let weekInsight = "";
  if (loggedDaysCount < 3) {
    const remaining = 3 - loggedDaysCount;
    weekInsight =
      loggedDaysCount === 0
        ? "Once you log a few meals, your protein bars and patterns will show up here."
        : `Log ${remaining} more ${remaining === 1 ? "day" : "days"} to unlock your weekly pattern and report card.`;
  } else {
    weekInsight = computedReport?.shortfallInsight || "";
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
    targets
  });

  return {
    todayKey,
    isEmpty,
    today: {
      dayKey: todayKey,
      totals: todayTotals,
      kcalBar,
      proteinBar,
      slots: todaySlots,
      hasLoggedMeals: todaySlots.some((s) => s.hasMeals),
      waterMl: todayWaterMl,
      waterGoalMl: todayWaterGoalMl,
      workouts: todayWorkouts
    },
    week: {
      loggedDaysCount,
      heading: weekHeading,
      insight: weekInsight,
      bars: weekBars,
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
