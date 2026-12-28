import { MEAL_TYPES } from "./dayBoundary.js";
import { calculateMealTotals, capitalizeFoodName } from "./nutrition.js";
import { formatFractionNumber, round1 } from "./portions.js";

export const DEVIATION_THRESHOLD_KCAL = 75;

export const MEAL_MIN_KCAL = {
  breakfast: 250,
  lunch: 350,
  snacks: 100,
  dinner: 350
};

const CONDIMENT_CAP_RE = /\b(butter|jam|pickle|achaa?r|peanut\s*butter)\b/i;
const MAX_CONDIMENT_GRAMS = 40;

function isWholeUnit(unit) {
  return unit === "pieces" || unit === "slice";
}

function getQuantityStep(unit) {
  return isWholeUnit(unit) ? 1 : 0.5;
}

function getMinQuantity(unit) {
  return isWholeUnit(unit) ? 1 : 0.5;
}

function getMaxQuantity(item) {
  const baseQty = typeof item.baseQuantity === "number" ? item.baseQuantity : item.quantity || 1;
  return Math.max(baseQty * 2.5, isWholeUnit(item.unit) ? 4 : 3);
}

/**
 * Format a planned item's portion cleanly (e.g. "about 1½ katori", "3 pieces").
 * @param {object} item
 * @returns {string}
 */
export function formatPlannedPortion(item) {
  if (!item || typeof item !== "object") return "";
  const qty = Number(item.quantity) || 0;
  const unit = String(item.unit || "serving");

  if (unit === "pieces") {
    const rounded = Math.round(qty);
    return `${rounded} ${rounded === 1 ? "piece" : "pieces"}`;
  }
  if (unit === "slice") {
    const rounded = Math.round(qty);
    return `${rounded} ${rounded === 1 ? "slice" : "slices"}`;
  }

  const frac = formatFractionNumber(qty);
  if (unit === "glass") {
    return `about ${frac} ${qty <= 1 ? "glass" : "glasses"}`;
  }
  if (unit === "cup") {
    return `about ${frac} ${qty <= 1 ? "cup" : "cups"}`;
  }
  if (unit === "tablespoon") {
    return `about ${frac} tbsp`;
  }
  if (unit === "serving") {
    return `about ${frac} ${qty <= 1 ? "serving" : "servings"}`;
  }
  return `about ${frac} ${unit}`;
}

function computePlannedMealTotals(mealItems, addOns) {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;

  for (const item of [...mealItems, ...addOns]) {
    if (!item) continue;
    kcal += Number(item.kcal) || 0;
    protein += Number(item.protein) || 0;
    carbs += Number(item.carbs) || 0;
    fat += Number(item.fat) || 0;
  }

  return {
    kcal: Math.round(kcal),
    protein: Math.round(protein),
    carbs: Math.round(carbs),
    fat: Math.round(fat)
  };
}

function getLoggedSignature(todayMeals) {
  return (todayMeals || [])
    .map((m) => {
      const totals = calculateMealTotals(m.items);
      return `${m.id}:${m.mealType}:${totals.kcal}`;
    })
    .sort()
    .join("|");
}

function scaleItemToQuantity(item, nextQty) {
  const oldQty = Number(item.quantity) || 1;
  const oldGrams = Number(item.grams) || 0;
  const gramsPerUnit = oldQty > 0 ? oldGrams / oldQty : 0;
  const grams = round1(Math.max(0, nextQty * gramsPerUnit));

  const per100g = item.per100g;
  if (per100g && typeof per100g.kcal === "number") {
    return {
      ...item,
      quantity: round1(nextQty),
      grams,
      kcal: Math.round((grams * per100g.kcal) / 100),
      protein: round1((grams * (per100g.protein || 0)) / 100),
      carbs: round1((grams * (per100g.carbs || 0)) / 100),
      fat: round1((grams * (per100g.fat || 0)) / 100)
    };
  }

  const factor = oldQty > 0 ? nextQty / oldQty : 1;
  return {
    ...item,
    quantity: round1(nextQty),
    grams,
    kcal: Math.round((Number(item.kcal) || 0) * factor),
    protein: round1((Number(item.protein) || 0) * factor),
    carbs: round1((Number(item.carbs) || 0) * factor),
    fat: round1((Number(item.fat) || 0) * factor)
  };
}

function isCondimentCapped(item, nextGrams) {
  const name = capitalizeFoodName(item.dish || item.name || "");
  return CONDIMENT_CAP_RE.test(name) && nextGrams > MAX_CONDIMENT_GRAMS;
}

/**
 * Inspect today's logged meals vs the saved plan to detect whether any logged meal
 * differs from its planned kcal by >= 75 kcal and uneaten planned meals exist.
 * @param {object | null} plan
 * @param {Array<object>} todayMeals
 * @returns {{
 *   shouldOffer: boolean,
 *   triggerMealType: string | null,
 *   deviationKcal: number,
 *   uneatenMealTypes: Array<string>,
 *   desiredRemainingKcal: number,
 *   currentRemainingKcal: number
 * }}
 */
export function detectMealDeviation(plan, todayMeals) {
  const empty = {
    shouldOffer: false,
    triggerMealType: null,
    deviationKcal: 0,
    uneatenMealTypes: [],
    desiredRemainingKcal: 0,
    currentRemainingKcal: 0
  };
  if (!plan || !plan.meals || !Array.isArray(todayMeals) || todayMeals.length === 0) {
    return empty;
  }

  const signature = getLoggedSignature(todayMeals);
  if (plan.adjustedLoggedSignature && plan.adjustedLoggedSignature === signature) {
    return empty;
  }

  const loggedByType = new Map();
  let totalLoggedKcal = 0;

  for (const meal of todayMeals) {
    if (!meal) continue;
    const totals = calculateMealTotals(meal.items);
    totalLoggedKcal += totals.kcal;
    loggedByType.set(meal.mealType, (loggedByType.get(meal.mealType) || 0) + totals.kcal);
  }

  const uneatenMealTypes = MEAL_TYPES.filter((type) => {
    if (loggedByType.has(type)) return false;
    const items = Array.isArray(plan.meals[type]) ? plan.meals[type] : [];
    const addOns = (plan.canteenAddOns || []).filter((a) => a.meal === type);
    return items.length > 0 || addOns.length > 0;
  });

  if (uneatenMealTypes.length === 0) {
    return empty;
  }

  let bestMealType = null;
  let maxAbsDiff = 0;
  let signedDiff = 0;

  for (const [mealType, loggedKcal] of loggedByType.entries()) {
    const items = Array.isArray(plan.meals[mealType]) ? plan.meals[mealType] : [];
    const addOns = (plan.canteenAddOns || []).filter((a) => a.meal === mealType);
    const plannedKcal =
      plan.mealTotals?.[mealType]?.kcal ?? computePlannedMealTotals(items, addOns).kcal;
    if (plannedKcal <= 0 && items.length === 0 && addOns.length === 0) continue;

    const diff = loggedKcal - plannedKcal;
    if (Math.abs(diff) >= DEVIATION_THRESHOLD_KCAL && Math.abs(diff) > maxAbsDiff) {
      maxAbsDiff = Math.abs(diff);
      signedDiff = diff;
      bestMealType = mealType;
    }
  }

  if (!bestMealType) {
    return empty;
  }

  const currentRemainingKcal = uneatenMealTypes.reduce((sum, type) => {
    const items = Array.isArray(plan.meals[type]) ? plan.meals[type] : [];
    const addOns = (plan.canteenAddOns || []).filter((a) => a.meal === type);
    return sum + computePlannedMealTotals(items, addOns).kcal;
  }, 0);

  const desiredRemainingKcal = Math.max(0, (plan.targets?.kcal || 0) - totalLoggedKcal);

  return {
    shouldOffer: true,
    triggerMealType: bestMealType,
    deviationKcal: signedDiff,
    uneatenMealTypes,
    desiredRemainingKcal,
    currentRemainingKcal
  };
}

/**
 * Adjust only uneaten meals in the day plan toward (targetKcal - loggedKcal),
 * never dropping any meal below its minimum (250/350/100/350 when target allows)
 * and never scaling butter/jam/pickle/peanut butter above 40 g.
 * @param {object} plan
 * @param {Array<object>} todayMeals
 * @returns {{ adjusted: boolean, nextPlan: object, previousPlan: object | null }}
 */
export function adjustRemainingPlan(plan, todayMeals) {
  if (!plan || !plan.meals) {
    return { adjusted: false, nextPlan: plan, previousPlan: null };
  }

  const loggedTypes = new Set((todayMeals || []).map((m) => m?.mealType).filter(Boolean));
  const totalLoggedKcal = (todayMeals || []).reduce(
    (sum, m) => sum + calculateMealTotals(m?.items).kcal,
    0
  );

  const uneatenTypes = MEAL_TYPES.filter((type) => {
    if (loggedTypes.has(type)) return false;
    const items = Array.isArray(plan.meals[type]) ? plan.meals[type] : [];
    const addOns = (plan.canteenAddOns || []).filter((a) => a.meal === type);
    return items.length > 0 || addOns.length > 0;
  });

  if (uneatenTypes.length === 0) {
    return { adjusted: false, nextPlan: plan, previousPlan: null };
  }

  const targetKcal = Number(plan.targets?.kcal) || 1500;
  const totalMinimumsSum = MEAL_TYPES.reduce((s, t) => s + MEAL_MIN_KCAL[t], 0);
  const enforceMinimums = targetKcal >= totalMinimumsSum;

  const previousPlan = structuredClone(plan);
  const nextMeals = {};
  for (const type of MEAL_TYPES) {
    nextMeals[type] = (plan.meals[type] || []).map((item) => ({
      ...item,
      baseQuantity: item.baseQuantity ?? item.quantity
    }));
  }
  const nextAddOns = (plan.canteenAddOns || []).map((a) => ({
    ...a,
    baseQuantity: a.baseQuantity ?? a.quantity
  }));

  const currentRemainingKcal = uneatenTypes.reduce((sum, type) => {
    const addOns = nextAddOns.filter((a) => a.meal === type);
    return sum + computePlannedMealTotals(nextMeals[type], addOns).kcal;
  }, 0);

  if (currentRemainingKcal <= 0) {
    return { adjusted: false, nextPlan: plan, previousPlan: null };
  }

  const desiredRemainingKcal = Math.max(0, targetKcal - totalLoggedKcal);
  const ratio = desiredRemainingKcal / currentRemainingKcal;

  for (const type of uneatenTypes) {
    const mealItems = nextMeals[type];
    const mealAddOns = nextAddOns.filter((a) => a.meal === type);
    const combined = [
      ...mealItems.map((item, idx) => ({ list: "meal", idx, item })),
      ...mealAddOns.map((item) => ({
        list: "addon",
        idx: nextAddOns.indexOf(item),
        item
      }))
    ];

    const initialKcal = computePlannedMealTotals(mealItems, mealAddOns).kcal;
    const minMealKcal = enforceMinimums ? Math.min(initialKcal, MEAL_MIN_KCAL[type]) : 0;
    const desiredMealKcal = Math.max(minMealKcal, Math.round(initialKcal * ratio));

    const getCurrentKcal = () =>
      combined.reduce((sum, entry) => sum + (Number(entry.item.kcal) || 0), 0);

    // Step down if current > desired
    let guard = 0;
    while (getCurrentKcal() > desiredMealKcal + 20 && guard < 40) {
      guard += 1;
      const current = getCurrentKcal();
      let bestCandidate = null;
      let bestError = Math.abs(current - desiredMealKcal);

      for (const entry of combined) {
        const step = getQuantityStep(entry.item.unit);
        const minQty = getMinQuantity(entry.item.unit);
        const nextQty = round1((entry.item.quantity || 0) - step);
        if (nextQty < minQty - 1e-4) continue;

        const scaled = scaleItemToQuantity(entry.item, nextQty);
        const candidateMealKcal = current - entry.item.kcal + scaled.kcal;
        if (candidateMealKcal < minMealKcal) continue;

        const err = Math.abs(candidateMealKcal - desiredMealKcal);
        if (err < bestError) {
          bestError = err;
          bestCandidate = { entry, scaled };
        }
      }

      if (!bestCandidate) break;
      bestCandidate.entry.item = bestCandidate.scaled;
    }

    // Step up if current < desired
    guard = 0;
    while (getCurrentKcal() < desiredMealKcal - 20 && guard < 40) {
      guard += 1;
      const current = getCurrentKcal();
      let bestCandidate = null;
      let bestError = Math.abs(current - desiredMealKcal);

      for (const entry of combined) {
        const step = getQuantityStep(entry.item.unit);
        const maxQty = getMaxQuantity(entry.item);
        const nextQty = round1((entry.item.quantity || 0) + step);
        if (nextQty > maxQty + 1e-4) continue;

        const scaled = scaleItemToQuantity(entry.item, nextQty);
        if (isCondimentCapped(scaled, scaled.grams)) continue;

        const candidateMealKcal = current - entry.item.kcal + scaled.kcal;
        const err = Math.abs(candidateMealKcal - desiredMealKcal);
        if (err < bestError) {
          bestError = err;
          bestCandidate = { entry, scaled };
        }
      }

      if (!bestCandidate) break;
      bestCandidate.entry.item = bestCandidate.scaled;
    }

    for (const entry of combined) {
      if (entry.list === "meal") {
        nextMeals[type][entry.idx] = entry.item;
      } else {
        nextAddOns[entry.idx] = entry.item;
      }
    }
  }

  const nextMealTotals = {};
  for (const type of MEAL_TYPES) {
    const addOns = nextAddOns.filter((a) => a.meal === type);
    nextMealTotals[type] = computePlannedMealTotals(nextMeals[type], addOns);
  }

  const totals = {
    kcal: MEAL_TYPES.reduce((s, t) => s + nextMealTotals[t].kcal, 0),
    protein: MEAL_TYPES.reduce((s, t) => s + nextMealTotals[t].protein, 0),
    carbs: MEAL_TYPES.reduce((s, t) => s + nextMealTotals[t].carbs, 0),
    fat: MEAL_TYPES.reduce((s, t) => s + nextMealTotals[t].fat, 0)
  };

  const nextPlan = {
    ...plan,
    meals: nextMeals,
    canteenAddOns: nextAddOns,
    mealTotals: nextMealTotals,
    totals,
    adjustedAt: Date.now(),
    adjustedLoggedSignature: getLoggedSignature(todayMeals)
  };

  return { adjusted: true, nextPlan, previousPlan };
}
