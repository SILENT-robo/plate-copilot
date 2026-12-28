import {
  formatShortDate,
  getLogicalDayKey,
  MEAL_LABELS,
  MEAL_TYPES,
  parseDayKey,
  shiftDayKey
} from "./dayBoundary.js";
import { calculateMealTotals } from "./nutrition.js";

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DEFAULT_WATER_GOAL_ML = 2500;

const FOOD_GROUP_PATTERNS = {
  vegetables: [
    /\bsabzi\b/,
    /\bsabji\b/,
    /\bgobi\b/,
    /\bcauliflower\b/,
    /\bbhindi\b/,
    /\bokra\b/,
    /\bpalak\b/,
    /\bspinach\b/,
    /\baloo\b/,
    /\bpotato\b/,
    /\bbeans\b/,
    /\bcarrot\b/,
    /\bgajar\b/,
    /\bpeas\b/,
    /\bmatar\b/,
    /\bcabbage\b/,
    /\bsalad\b/,
    /\bbaingan\b/,
    /\bbrinjal\b/,
    /\beggplant\b/,
    /\blauki\b/,
    /\btinda\b/,
    /\bcapsicum\b/,
    /\bmushroom\b/,
    /\bbroccoli\b/,
    /\bcorn\b/,
    /\bonion\b/,
    /\btomato\b/,
    /\bcucumber\b/,
    /\bkheera\b/,
    /\bmethi\b/,
    /\bmix\s*veg\b/,
    /\bmixed\s*veg\b/,
    /\bkoshambari\b/,
    /\bporiyal\b/,
    /\bavial\b/,
    /\bsambar\b/,
    /\bveg(?:etable)?\b/
  ],
  fruits: [
    /\bbanana\b/,
    /\bkela\b/,
    /\bapple\b/,
    /\bseb\b/,
    /\borange\b/,
    /\bmango\b/,
    /\baam\b/,
    /\bpapaya\b/,
    /\bguava\b/,
    /\bamrood\b/,
    /\bgrapes?\b/,
    /\bwatermelon\b/,
    /\bmelon\b/,
    /\bpomegranate\b/,
    /\banar\b/,
    /\bfruits?\b/,
    /\bpear\b/,
    /\bchikoo\b/,
    /\bpineapple\b/,
    /\bberr(?:y|ies)\b/,
    /\bkiwi\b/,
    /\bmosambi\b/
  ],
  protein: [
    /\bdal\b/,
    /\bdaal\b/,
    /\blentil\b/,
    /\brajma\b/,
    /\bchana\b/,
    /\bchole\b/,
    /\bchhole\b/,
    /\bpaneer\b/,
    /\beggs?\b/,
    /\bomelette\b/,
    /\bomelet\b/,
    /\bbhurji\b/,
    /\bchicken\b/,
    /\bfish\b/,
    /\bprawn\b/,
    /\bmutton\b/,
    /\bmeat\b/,
    /\bsoya\b/,
    /\bsoy\b/,
    /\btofu\b/,
    /\bcurd\b/,
    /\bdahi\b/,
    /\blassi\b/,
    /\bbuttermilk\b/,
    /\bchaas\b/,
    /\bmilk\b/,
    /\bsprouts?\b/,
    /\bmoong\b/,
    /\burad\b/,
    /\bmasoor\b/,
    /\bpeanuts?\b/,
    /\bbesan\b/,
    /\bchilla\b/,
    /\bcheela\b/,
    /\bkadhi\b/,
    /\braita\b/
  ],
  treats: [
    /\bsamosa\b/,
    /\bkachori\b/,
    /\bpakora\b/,
    /\bpakoda\b/,
    /\bbhajiya\b/,
    /\bbhaji\b/,
    /\bpuri\b/,
    /\bpoori\b/,
    /\bbhatura\b/,
    /\bjalebi\b/,
    /\bgulab\s*jamun\b/,
    /\brasgulla\b/,
    /\bladdu\b/,
    /\bladoo\b/,
    /\bhalwa\b/,
    /\bkheer\b/,
    /\bice\s*cream\b/,
    /\bcake\b/,
    /\bbiscuits?\b/,
    /\bcookies?\b/,
    /\bchocolate\b/,
    /\bpastr(?:y|ies)\b/,
    /\bchips?\b/,
    /\bnamkeen\b/,
    /\bfry\b/,
    /\bfried\b/,
    /\bfries\b/,
    /\bburger\b/,
    /\bpizza\b/,
    /\bmaggi\b/,
    /\bnoodles?\b/,
    /\bsoda\b/,
    /\bcola\b/,
    /\bcold\s*drink\b/,
    /\bsweets?\b/,
    /\bmithai\b/
  ]
};

function getMealDayKey(meal) {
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
    const key = getMealDayKey(meal);
    if (!key) continue;
    if (!map.has(key)) {
      map.set(key, []);
    }
    map.get(key).push(meal);
  }
  return map;
}

/**
 * Returns the 7 days (Sunday through Saturday) of the week containing selectedDayKey.
 * @param {string} selectedDayKey
 * @param {string} todayKey
 * @param {Array<object>} meals
 */
export function getWeekStripDays(selectedDayKey, todayKey, meals = []) {
  const anchor = parseDayKey(selectedDayKey) || parseDayKey(todayKey) || new Date();
  const anchorKey = selectedDayKey && parseDayKey(selectedDayKey) ? selectedDayKey : todayKey;
  const sundayKey = shiftDayKey(anchorKey, -anchor.getDay());
  const byDay = groupMealsByDayKey(meals);

  const days = [];
  for (let i = 0; i < 7; i += 1) {
    const dayKey = shiftDayKey(sundayKey, i);
    const parsed = parseDayKey(dayKey);
    const dayMeals = byDay.get(dayKey) || [];
    days.push({
      dayKey,
      letter: DAY_LETTERS[parsed ? parsed.getDay() : i],
      dayNum: parsed ? parsed.getDate() : i + 1,
      hasLogs: dayMeals.length > 0,
      isToday: dayKey === todayKey,
      isSelected: dayKey === selectedDayKey,
      isFuture: dayKey > todayKey
    });
  }
  return days;
}

/**
 * Count consecutive days with >= 1 logged meal ending at todayKey
 * (or yesterday if today has no logged meals yet).
 * @param {Array<object>} meals
 * @param {string} todayKey
 * @returns {number}
 */
export function computeLoggingStreak(meals, todayKey) {
  if (!Array.isArray(meals) || meals.length === 0 || !parseDayKey(todayKey)) {
    return 0;
  }
  const byDay = groupMealsByDayKey(meals);
  let cursor = byDay.has(todayKey) ? todayKey : shiftDayKey(todayKey, -1);
  if (!byDay.has(cursor)) return 0;

  let streak = 0;
  while (byDay.has(cursor)) {
    streak += 1;
    cursor = shiftDayKey(cursor, -1);
  }
  return streak;
}

/**
 * Compute deterministic 7-day trailing nutrition, hydration, and meal-slot overview ending at todayKey.
 * @param {Array<object>} meals
 * @param {object | null} targets
 * @param {Record<string, { ml: number, goalMl: number }>} waterByDate
 * @param {string} todayKey
 */
export function computeSevenDayOverview(meals, targets, waterByDate, todayKey) {
  const byDay = groupMealsByDayKey(meals);
  const safeWater = waterByDate && typeof waterByDate === "object" ? waterByDate : {};

  const days = [];
  let loggedDaysCount = 0;
  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;
  let totalWaterMl = 0;
  let waterDaysCount = 0;
  let totalMealsLogged = 0;

  const slotAccum = {};
  for (const type of MEAL_TYPES) {
    slotAccum[type] = { daysLogged: 0, totalKcal: 0, totalProtein: 0 };
  }

  for (let offset = 6; offset >= 0; offset -= 1) {
    const dayKey = shiftDayKey(todayKey, -offset);
    const parsed = parseDayKey(dayKey);
    const shortDay = parsed ? SHORT_WEEKDAYS[parsed.getDay()] : "";
    const dayMeals = byDay.get(dayKey) || [];
    const allItems = dayMeals.flatMap((m) => (Array.isArray(m.items) ? m.items : []));
    const totals = calculateMealTotals(allItems);
    const waterEntry = safeWater[dayKey];
    const waterMl =
      waterEntry && typeof waterEntry.ml === "number" && Number.isFinite(waterEntry.ml) && waterEntry.ml > 0
        ? Math.round(waterEntry.ml)
        : 0;

    days.push({
      dayKey,
      shortDay,
      kcal: totals.kcal,
      protein: totals.protein,
      carbs: totals.carbs,
      fat: totals.fat,
      waterMl,
      mealCount: dayMeals.length
    });

    totalMealsLogged += dayMeals.length;

    if (dayMeals.length > 0) {
      loggedDaysCount += 1;
      totalKcal += totals.kcal;
      totalProtein += totals.protein;
      totalCarbs += totals.carbs;
      totalFat += totals.fat;

      for (const type of MEAL_TYPES) {
        const slotMeals = dayMeals.filter((m) => m.mealType === type);
        if (slotMeals.length > 0) {
          const slotItems = slotMeals.flatMap((m) => (Array.isArray(m.items) ? m.items : []));
          const slotTotals = calculateMealTotals(slotItems);
          slotAccum[type].daysLogged += 1;
          slotAccum[type].totalKcal += slotTotals.kcal;
          slotAccum[type].totalProtein += slotTotals.protein;
        }
      }
    }

    if (waterMl > 0) {
      waterDaysCount += 1;
      totalWaterMl += waterMl;
    }
  }

  const avgKcal = loggedDaysCount > 0 ? Math.round(totalKcal / loggedDaysCount) : 0;
  const avgProtein = loggedDaysCount > 0 ? Math.round(totalProtein / loggedDaysCount) : 0;
  const avgCarbs = loggedDaysCount > 0 ? Math.round(totalCarbs / loggedDaysCount) : 0;
  const avgFat = loggedDaysCount > 0 ? Math.round(totalFat / loggedDaysCount) : 0;
  const avgWaterMl = waterDaysCount > 0 ? Math.round(totalWaterMl / waterDaysCount) : 0;

  const hasTargets = targets && typeof targets === "object" && Number.isFinite(targets.kcal) && targets.kcal > 0;
  const waterGoalRaw = safeWater[todayKey]?.goalMl;
  const waterGoal =
    typeof waterGoalRaw === "number" && Number.isFinite(waterGoalRaw) && waterGoalRaw >= 500
      ? Math.round(waterGoalRaw)
      : DEFAULT_WATER_GOAL_ML;

  const makeRow = (key, label, unit, avg, goalVal) => {
    const goal = typeof goalVal === "number" && Number.isFinite(goalVal) ? Math.round(goalVal) : null;
    return {
      key,
      label,
      unit,
      avg,
      goal,
      left: goal !== null ? Math.round(goal - avg) : null
    };
  };

  const nutrientsTable = [
    makeRow("kcal", "Calories", "kcal", avgKcal, hasTargets ? targets.kcal : null),
    makeRow("protein", "Protein", "g", avgProtein, hasTargets ? targets.protein : null),
    makeRow("carbs", "Carbs", "g", avgCarbs, hasTargets ? targets.carbs : null),
    makeRow("fat", "Fat", "g", avgFat, hasTargets ? targets.fat : null),
    makeRow("water", "Water", "ml", avgWaterMl, waterGoal)
  ];

  const mealSlotStats = {};
  for (const type of MEAL_TYPES) {
    const acc = slotAccum[type];
    mealSlotStats[type] = {
      daysLogged: acc.daysLogged,
      avgKcal: acc.daysLogged > 0 ? Math.round(acc.totalKcal / acc.daysLogged) : 0,
      avgProtein: acc.daysLogged > 0 ? Math.round(acc.totalProtein / acc.daysLogged) : 0
    };
  }

  let weakestMeal = null;
  if (totalMealsLogged > 0) {
    const ranked = [...MEAL_TYPES].sort((a, b) => {
      const sa = mealSlotStats[a];
      const sb = mealSlotStats[b];
      if (sa.daysLogged !== sb.daysLogged) {
        return sa.daysLogged - sb.daysLogged;
      }
      return sa.avgProtein - sb.avgProtein;
    });
    const pick = ranked[0];
    const stats = mealSlotStats[pick];
    const label = MEAL_LABELS[pick] || pick;
    const reason =
      stats.daysLogged === 0
        ? `No ${label.toLowerCase()} logged in the last 7 days`
        : stats.daysLogged <= 3
          ? `Logged on ${stats.daysLogged} of 7 days (avg ${stats.avgProtein} g protein)`
          : `Lowest avg protein (${stats.avgProtein} g) across ${stats.daysLogged} logged days`;
    weakestMeal = { mealType: pick, reason };
  }

  return {
    days,
    loggedDaysCount,
    avgKcal,
    avgProtein,
    avgCarbs,
    avgFat,
    avgWaterMl,
    nutrientsTable,
    mealSlotStats,
    weakestMeal
  };
}

/**
 * Deterministically classify a dish name into zero or more food groups.
 * @param {string} dishName
 * @returns {Array<"vegetables" | "fruits" | "protein" | "treats">}
 */
export function classifyFoodGroups(dishName) {
  const cleaned = String(dishName || "")
    .toLowerCase()
    .replace(/[()[\].,'"-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return [];

  const matched = [];
  for (const [group, patterns] of Object.entries(FOOD_GROUP_PATTERNS)) {
    if (patterns.some((re) => re.test(cleaned))) {
      matched.push(group);
    }
  }
  return matched;
}

/**
 * Count logged item occurrences per food group across the trailing 7 days ending at todayKey.
 * @param {Array<object>} meals
 * @param {string} todayKey
 * @returns {{ vegetables: number, fruits: number, protein: number, treats: number, totalItems: number, rangeLabel: string }}
 */
export function computeWeeklyFoodGroups(meals, todayKey) {
  const startKey = shiftDayKey(todayKey, -6);
  const rangeLabel = `${formatShortDate(startKey)} – ${formatShortDate(todayKey)}`;
  const byDay = groupMealsByDayKey(meals);

  let vegetables = 0;
  let fruits = 0;
  let protein = 0;
  let treats = 0;
  let totalItems = 0;

  for (let offset = 6; offset >= 0; offset -= 1) {
    const dayKey = shiftDayKey(todayKey, -offset);
    const dayMeals = byDay.get(dayKey) || [];
    for (const meal of dayMeals) {
      const items = Array.isArray(meal?.items) ? meal.items : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        totalItems += 1;
        const groups = classifyFoodGroups(item.item);
        if (groups.includes("vegetables")) vegetables += 1;
        if (groups.includes("fruits")) fruits += 1;
        if (groups.includes("protein")) protein += 1;
        if (groups.includes("treats")) treats += 1;
      }
    }
  }

  return {
    vegetables,
    fruits,
    protein,
    treats,
    totalItems,
    rangeLabel
  };
}
