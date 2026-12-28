import {
  formatShortDate,
  getLogicalDayKey,
  MEAL_LABELS,
  MEAL_TYPES,
  parseDayKey,
  shiftDayKey
} from "./dayBoundary.js";
import { calculateMealTotals } from "./nutrition.js";
import { getWaterForDay } from "./water.js";

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const MEAL_PROTEIN_SHARE = {
  breakfast: 0.25,
  lunch: 0.32,
  snacks: 0.13,
  dinner: 0.3
};

function resolveMealDayKey(meal) {
  if (!meal || typeof meal !== "object") return "";
  if (typeof meal.timestamp === "number" && Number.isFinite(meal.timestamp)) {
    return getLogicalDayKey(meal.timestamp);
  }
  return typeof meal.dayKey === "string" ? meal.dayKey : "";
}

function groupMealsByDayKey(meals) {
  const map = new Map();
  if (!Array.isArray(meals)) return map;
  for (const meal of meals) {
    const key = resolveMealDayKey(meal);
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(meal);
  }
  return map;
}

/**
 * Compute deterministic 7-day summary ending at todayKey.
 * - Averages over logged days only (never divides by 7 when fewer days were logged).
 * - Water daily average is included ONLY when water was logged on >= 1 day.
 * - Identifies which meal most often falls short on protein.
 * - Produces one plain encouragement sentence without scores, streaks, or blame.
 * - If fewer than 3 logged days, marks needsMoreDays: true.
 *
 * @param {{
 *   meals?: Array<object>,
 *   targets?: { kcal: number, protein: number } | null,
 *   waterByDate?: Record<string, { ml?: number }>,
 *   todayKey?: string
 * }} params
 */
export function computeWeeklySummary({
  meals = [],
  targets = null,
  waterByDate = {},
  todayKey = getLogicalDayKey(new Date())
} = {}) {
  const byDay = groupMealsByDayKey(meals);
  const startKey = shiftDayKey(todayKey, -6);
  const rangeLabel = `${formatShortDate(startKey)} – ${formatShortDate(todayKey)}`;

  const hasTargets =
    Boolean(targets) &&
    typeof targets.kcal === "number" &&
    Number.isFinite(targets.kcal) &&
    targets.kcal > 0;
  const targetKcal = hasTargets ? Math.round(targets.kcal) : null;
  const targetProtein =
    hasTargets && typeof targets.protein === "number" && Number.isFinite(targets.protein) && targets.protein > 0
      ? Math.round(targets.protein)
      : null;

  const days = [];
  let loggedDaysCount = 0;
  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;
  let waterDaysCount = 0;
  let totalWaterMl = 0;

  const shortfallStats = {};
  for (const type of MEAL_TYPES) {
    shortfallStats[type] = {
      shortfallDays: 0,
      loggedSlotDays: 0,
      totalProtein: 0,
      totalShortfallGap: 0
    };
  }

  for (let offset = 6; offset >= 0; offset -= 1) {
    const dayKey = shiftDayKey(todayKey, -offset);
    const parsed = parseDayKey(dayKey);
    const shortDay = parsed ? SHORT_WEEKDAYS[parsed.getDay()] : "";
    const dayMeals = byDay.get(dayKey) || [];
    const allItems = dayMeals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []));
    const totals = calculateMealTotals(allItems);
    const hasLogs = dayMeals.length > 0;
    const waterMl = getWaterForDay(waterByDate, dayKey);

    const kcalPct =
      targetKcal && targetKcal > 0 ? Math.min(100, Math.round((totals.kcal / targetKcal) * 100)) : 0;
    const proteinPct =
      targetProtein && targetProtein > 0
        ? Math.min(100, Math.round((totals.protein / targetProtein) * 100))
        : 0;

    days.push({
      dayKey,
      shortDay,
      dateLabel: formatShortDate(dayKey),
      hasLogs,
      kcal: totals.kcal,
      protein: totals.protein,
      carbs: totals.carbs,
      fat: totals.fat,
      kcalPct,
      proteinPct,
      overKcalTarget: targetKcal ? totals.kcal > targetKcal : false,
      overProteinTarget: targetProtein ? totals.protein > targetProtein : false,
      waterMl,
      mealCount: dayMeals.length
    });

    if (hasLogs) {
      loggedDaysCount += 1;
      totalKcal += totals.kcal;
      totalProtein += totals.protein;
      totalCarbs += totals.carbs;
      totalFat += totals.fat;

      for (const type of MEAL_TYPES) {
        const slotMeals = dayMeals.filter((m) => m?.mealType === type);
        const slotItems = slotMeals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []));
        const slotTotals = calculateMealTotals(slotItems);
        const acc = shortfallStats[type];
        if (slotMeals.length > 0) {
          acc.loggedSlotDays += 1;
        }
        acc.totalProtein += slotTotals.protein;

        if (targetProtein !== null) {
          const mealProteinTarget = targetProtein * MEAL_PROTEIN_SHARE[type];
          if (slotTotals.protein < mealProteinTarget) {
            acc.shortfallDays += 1;
            acc.totalShortfallGap += mealProteinTarget - slotTotals.protein;
          }
        }
      }
    }

    if (waterMl > 0) {
      waterDaysCount += 1;
      totalWaterMl += waterMl;
    }
  }

  const needsMoreDays = loggedDaysCount < 3;
  const avgKcal = loggedDaysCount > 0 ? Math.round(totalKcal / loggedDaysCount) : null;
  const avgProtein = loggedDaysCount > 0 ? Math.round(totalProtein / loggedDaysCount) : null;
  const avgCarbs = loggedDaysCount > 0 ? Math.round(totalCarbs / loggedDaysCount) : null;
  const avgFat = loggedDaysCount > 0 ? Math.round(totalFat / loggedDaysCount) : null;
  const avgWaterMl = waterDaysCount > 0 ? Math.round(totalWaterMl / waterDaysCount) : null;

  let proteinShortfallMeal = null;
  if (!needsMoreDays && loggedDaysCount > 0) {
    if (targetProtein !== null) {
      const candidates = MEAL_TYPES.filter((t) => shortfallStats[t].shortfallDays > 0);
      if (candidates.length > 0) {
        candidates.sort((a, b) => {
          const sa = shortfallStats[a];
          const sb = shortfallStats[b];
          if (sb.shortfallDays !== sa.shortfallDays) {
            return sb.shortfallDays - sa.shortfallDays;
          }
          if (Math.abs(sb.totalShortfallGap - sa.totalShortfallGap) > 0.5) {
            return sb.totalShortfallGap - sa.totalShortfallGap;
          }
          return sa.totalProtein - sb.totalProtein;
        });
        const pick = candidates[0];
        proteinShortfallMeal = {
          mealType: pick,
          label: MEAL_LABELS[pick],
          shortfallDays: shortfallStats[pick].shortfallDays,
          avgProtein: Math.round(shortfallStats[pick].totalProtein / loggedDaysCount)
        };
      }
    } else {
      // No protein target set: pick the meal with lowest average protein across logged days
      const sorted = [...MEAL_TYPES].sort(
        (a, b) => shortfallStats[a].totalProtein - shortfallStats[b].totalProtein
      );
      const pick = sorted[0];
      proteinShortfallMeal = {
        mealType: pick,
        label: MEAL_LABELS[pick],
        shortfallDays: 0,
        avgProtein: Math.round(shortfallStats[pick].totalProtein / loggedDaysCount)
      };
    }
  }

  let encouragement;
  if (needsMoreDays) {
    encouragement =
      loggedDaysCount === 0
        ? "Log at least 3 days to see your weekly averages and patterns."
        : `You have logged ${loggedDaysCount} ${loggedDaysCount === 1 ? "day" : "days"} so far — log ${3 - loggedDaysCount} more ${3 - loggedDaysCount === 1 ? "day" : "days"} to see your weekly patterns.`;
  } else if (targetProtein !== null && avgProtein >= Math.round(targetProtein * 0.9)) {
    encouragement =
      "Your average protein is keeping up well across the days you logged this week.";
  } else if (proteinShortfallMeal) {
    encouragement = `Adding a little more protein at ${proteinShortfallMeal.label.toLowerCase()} is a simple way to round out your day.`;
  } else {
    encouragement =
      "Checking in on your week helps you spot which hostel meals work best for your routine.";
  }

  return {
    rangeLabel,
    days,
    loggedDaysCount,
    needsMoreDays,
    targetKcal,
    targetProtein,
    avgKcal,
    avgProtein,
    avgCarbs,
    avgFat,
    waterDaysCount,
    avgWaterMl,
    proteinShortfallMeal,
    encouragement
  };
}
