import { getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { formatCleanPortion, findMealsToDelete } from "../lib/commandRouter.js";
import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { calculateMealTotals, formatNumber } from "../lib/nutrition.js";

const MEAL_PLURALS = {
  breakfast: "breakfasts",
  lunch: "lunches",
  snacks: "snacks",
  dinner: "dinners"
};

/**
 * Format a timestamp deterministically as "1:15 PM".
 * @param {number | string | Date | null | undefined} timestamp
 * @returns {string}
 */
export function formatMealTimeLabel(timestamp) {
  if (timestamp === null || timestamp === undefined || timestamp === "") return "";
  const d = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(d.getTime())) return "";
  const hours24 = d.getHours();
  const minutes = d.getMinutes();
  const period = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(minutes).padStart(2, "0")} ${period}`;
}

function getMealItems(meal) {
  return Array.isArray(meal?.items) ? meal.items : [];
}

function getMealTotalKcal(meal) {
  if (typeof meal?.totals?.kcal === "number" && Number.isFinite(meal.totals.kcal)) {
    return Math.round(meal.totals.kcal);
  }
  const totals = calculateMealTotals(getMealItems(meal));
  return Math.round(totals.kcal || 0);
}

function formatDeleteItems(items) {
  return (Array.isArray(items) ? items : []).map((it) => ({
    ...it,
    item: formatDishName(it?.item || it?.dish || it?.name || ""),
    portion: formatCleanPortion(it)
  }));
}

function summarizeMealDishes(items) {
  const names = (Array.isArray(items) ? items : [])
    .slice(0, 3)
    .map((it) => formatDishName(it?.item || it?.dish || it?.name || ""))
    .filter(Boolean);
  if (names.length === 0) return "Logged meal";
  const extra = items.length > 3 ? ` + ${items.length - 3} more` : "";
  return `${names.join(", ")}${extra}`;
}

function getNextMealLabel(mealType) {
  const idx = MEAL_TYPES.indexOf(mealType);
  if (idx === -1 || idx >= MEAL_TYPES.length - 1) return null;
  return getMealLabel(MEAL_TYPES[idx + 1]).toLowerCase();
}

function buildMealCountPlural(mealType, count) {
  if (count === 2) {
    return `Both ${MEAL_PLURALS[mealType] || `${mealType}s`}`;
  }
  return `All ${count} ${MEAL_PLURALS[mealType] || `${mealType}s`}`;
}

/**
 * Build a confirmation view for one or more selected meal records (matching Delete.html).
 * @param {Array<object>} selectedMeals
 * @param {{ mealType?: string, dayLabel?: string }} [options]
 */
export function buildDeleteMealsConfirm(selectedMeals, options = {}) {
  const list = (Array.isArray(selectedMeals) ? selectedMeals : []).filter(Boolean);
  if (list.length === 0) {
    return {
      kind: "missing",
      canDelete: false,
      mealIds: [],
      title: "Nothing to delete.",
      items: [],
      copy: "Could not find a logged meal matching that request.",
      cta: ""
    };
  }

  const first = list[0];
  const mealType = options.mealType || first.mealType || "meal";
  const mealLabel = getMealLabel(mealType).toLowerCase();
  const mealIds = list.map((m) => m.id).filter(Boolean);

  if (list.length === 1) {
    const items = formatDeleteItems(getMealItems(first));
    const timeLabel = formatMealTimeLabel(first.timestamp);
    const totalKcal = getMealTotalKcal(first);
    const nextMeal = getNextMealLabel(mealType);
    const kcalStr = formatNumberUnit(formatNumber(totalKcal), "kcal");
    const loggedPart = timeLabel
      ? `Logged at ${timeLabel}, ${kcalStr}.`
      : `${kcalStr}.`;
    const planPart = nextMeal
      ? `Your ${nextMeal} plan will be worked out again.`
      : "Your remaining plan will be worked out again.";

    return {
      kind: "single",
      canDelete: true,
      mealIds,
      mealType,
      timeLabel,
      totalKcal,
      title: `Delete this ${mealLabel}?`,
      items,
      copy: `${loggedPart} ${planPart}`,
      cta: `Delete ${mealLabel}`
    };
  }

  const totalKcal = list.reduce((sum, m) => sum + getMealTotalKcal(m), 0);
  const allItems = list.flatMap((m) => formatDeleteItems(getMealItems(m)));
  const times = list
    .map((m) => formatMealTimeLabel(m.timestamp))
    .filter(Boolean);
  const kcalStr = formatNumberUnit(formatNumber(totalKcal), "kcal");
  const nextMeal = getNextMealLabel(mealType);
  const pluralLabel = MEAL_PLURALS[mealType] || `${mealLabel}s`;
  const countLabel = list.length === 2 ? `both ${pluralLabel}` : `all ${list.length} ${pluralLabel}`;
  const loggedPart = times.length > 0
    ? `Logged at ${times.join(" and ")}, ${kcalStr} total.`
    : `${kcalStr} total.`;
  const planPart = nextMeal
    ? `Your ${nextMeal} plan will be worked out again.`
    : "Your remaining plan will be worked out again.";

  return {
    kind: "multi",
    canDelete: true,
    mealIds,
    mealType,
    totalKcal,
    title: `Delete ${countLabel}?`,
    items: allItems,
    copy: `${loggedPart} ${planPart}`,
    cta: `Delete ${countLabel}`
  };
}

/**
 * Build the delete screen preview for `delete_meal`.
 * Handles:
 * - pre-selected mealIds (from preview or confirmation state)
 * - 2+ matching meals of the same type on that day -> disambiguation prompt ("Which lunch should I delete?")
 * - 1 matching meal -> exact Delete.html confirmation showing every dish, amount, time, and kcal
 * - 0 matching meals -> honest missing state
 *
 * @param {{
 *   action?: object,
 *   meals?: Array<object>,
 *   todayKey?: string,
 *   activeMealType?: string,
 *   selectedMealIds?: Array<string> | null
 * }} params
 */
export function buildDeletePreview({
  action = null,
  meals = [],
  todayKey = "",
  activeMealType = null,
  selectedMealIds = null
} = {}) {
  const args = action?.args || {};
  const preview = action?.preview || {};

  // Candidate pool: explicit action preview candidates first, otherwise caller-supplied meals
  const explicitCandidates = Array.isArray(preview.candidates)
    ? preview.candidates
    : Array.isArray(preview.meals)
      ? preview.meals
      : null;

  const dayToken = args.resolvedDayKey || args.day || "today";
  const mealType = args.mealType || preview.mealType || activeMealType || null;

  let candidates = [];
  if (explicitCandidates) {
    candidates = explicitCandidates.filter(Boolean);
  } else if (Array.isArray(meals) && meals.length > 0 && todayKey) {
    candidates = findMealsToDelete({
      meals,
      todayKey,
      day: dayToken,
      mealType
    });
  } else if (Array.isArray(preview.items) && preview.items.length > 0) {
    // Fallback when caller supplied formatted items directly without full meal objects
    const fallbackMeal = {
      id: args.mealId || preview.mealId || (Array.isArray(preview.mealIds) ? preview.mealIds[0] : "meal-1"),
      mealType: mealType || "meal",
      timestamp: preview.timestamp ?? null,
      items: preview.items,
      totals: typeof preview.totalKcal === "number" ? { kcal: preview.totalKcal } : undefined
    };
    candidates = [fallbackMeal];
  }

  // If user already picked specific meal ID(s) on the disambiguation screen (or pre-selected)
  const chosenIds =
    Array.isArray(selectedMealIds) && selectedMealIds.length > 0
      ? selectedMealIds
      : Array.isArray(args.mealIds) && args.mealIds.length > 0
        ? args.mealIds
        : args.mealId
          ? [args.mealId]
          : null;

  if (chosenIds && candidates.length > 0) {
    const chosenSet = new Set(chosenIds);
    const chosenMeals = candidates.filter((m) => chosenSet.has(m.id));
    if (chosenMeals.length > 0) {
      return buildDeleteMealsConfirm(chosenMeals, { mealType: mealType || chosenMeals[0].mealType });
    }
  }

  // Check if 2+ meals of the same type exist on that day -> disambiguate!
  if (candidates.length >= 2) {
    const commonMealType = mealType || candidates[0].mealType || "meal";
    const mealLabel = getMealLabel(commonMealType).toLowerCase();
    const pluralLabel = MEAL_PLURALS[commonMealType] || `${mealLabel}s`;
    const totalAllKcal = candidates.reduce((sum, m) => sum + getMealTotalKcal(m), 0);

    const options = candidates.map((m) => {
      const timeLabel = formatMealTimeLabel(m.timestamp);
      const kcal = getMealTotalKcal(m);
      const dishesSummary = summarizeMealDishes(getMealItems(m));
      return {
        id: m.id,
        mealIds: [m.id],
        meal: m,
        timeLabel,
        totalKcal: kcal,
        dishesSummary,
        label: timeLabel
          ? `${timeLabel} \u2014 ${dishesSummary} (${formatNumberUnit(formatNumber(kcal), "kcal")})`
          : `${dishesSummary} (${formatNumberUnit(formatNumber(kcal), "kcal")})`
      };
    });

    const allIds = candidates.map((m) => m.id).filter(Boolean);
    const bothLabel = buildMealCountPlural(commonMealType, candidates.length);

    return {
      kind: "disambiguate",
      canDelete: false,
      mealType: commonMealType,
      mealPluralLabel: pluralLabel,
      title: `Which ${mealLabel} should I delete?`,
      note:
        candidates.length === 2
          ? `You logged two ${pluralLabel}. Tap one, or remove both.`
          : `You logged ${candidates.length} ${pluralLabel}. Tap one, or remove all.`,
      options,
      bothOption: {
        id: "__both__",
        mealIds: allIds,
        meals: candidates,
        totalKcal: totalAllKcal,
        label: `${bothLabel} (${formatNumberUnit(formatNumber(totalAllKcal), "kcal")})`,
        shortLabel: bothLabel
      },
      candidates
    };
  }

  if (candidates.length === 1) {
    return buildDeleteMealsConfirm(candidates, { mealType: mealType || candidates[0].mealType });
  }

  const label = mealType ? getMealLabel(mealType).toLowerCase() : "meal";
  return {
    kind: "missing",
    canDelete: false,
    mealIds: [],
    title: `No ${label} logged ${dayToken === "yesterday" ? "yesterday" : "today"}.`,
    items: [],
    copy: "Nothing was deleted.",
    cta: ""
  };
}
