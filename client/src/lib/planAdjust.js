import { DAY_START_HOUR, MEAL_TYPES } from "./dayBoundary.js";
import { filterPlanForPreferences } from "./dietFilter.js";
import { calculateMealTotals, capitalizeFoodName, formatNumber } from "./nutrition.js";
import { formatFractionNumber, round1 } from "./portions.js";

export const DEVIATION_THRESHOLD_KCAL = 150;

export const MEAL_MIN_KCAL = {
  breakfast: 250,
  lunch: 350,
  snacks: 100,
  dinner: 350
};

/**
 * End hour (in logical-day hours 5..28) for each meal window:
 * breakfast ends 11, lunch ends 16, snacks ends 19, dinner ends 5 AM next day (29).
 */
export const MEAL_END_LOGICAL_HOUR = {
  breakfast: 11,
  lunch: 16,
  snacks: 19,
  dinner: 29
};

const CONDIMENT_CAP_RE = /\b(butter|jam|pickle|achaa?r|peanut\s*butter)\b/i;
const MAX_CONDIMENT_GRAMS = 40;

function toLogicalHour(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now ?? Date.now());
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const hour = valid.getHours();
  return hour < DAY_START_HOUR ? hour + 24 : hour;
}

/**
 * Return true if the meal's time window has passed at `now`.
 * @param {string} mealType
 * @param {Date | number | string} [now]
 * @returns {boolean}
 */
export function hasMealWindowPassed(mealType, now = new Date()) {
  const endHour = MEAL_END_LOGICAL_HOUR[mealType];
  if (typeof endHour !== "number") return true;
  return toLogicalHour(now) >= endHour;
}

/**
 * Format an optional canteen add-on's stats as:
 * "+ 155 kcal, 13 g protein, Rs 20" (omitting ", Rs ..." if priceRupees == null).
 * @param {object} addon
 * @returns {string}
 */
export function formatCanteenAddonDetail(addon) {
  if (!addon || typeof addon !== "object") return "";
  const kcal = formatNumber(Number(addon.kcal) || 0);
  const protein = formatNumber(Math.round(Number(addon.protein) || 0));
  const pricePart =
    typeof addon.priceRupees === "number" && Number.isFinite(addon.priceRupees)
      ? `, Rs ${formatNumber(addon.priceRupees)}`
      : "";
  return `+ ${kcal} kcal, ${protein} g protein${pricePart}`;
}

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

function computePlannedMealTotals(mealItems = []) {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;

  for (const item of mealItems) {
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
 * Return planned meal types that are genuinely still to come:
 * 1. NOT logged in todayMeals
 * 2. Strictly later than the latest logged meal (breakfast -> lunch -> snacks -> dinner)
 * 3. Time window has not passed at `now` (breakfast < 11, lunch < 16, snacks < 19, dinner < 5 AM)
 * 4. Has planned mess-menu items (optional canteen add-ons are excluded)
 * @param {object | null} plan
 * @param {Array<object>} todayMeals
 * @param {Date | number | string} [now]
 * @returns {{
 *   stillToComeMealTypes: Array<string>,
 *   loggedByType: Map<string, number>,
 *   totalLoggedKcal: number,
 *   latestLoggedIdx: number
 * }}
 */
export function getStillToComeMeals(plan, todayMeals, now = new Date()) {
  const loggedByType = new Map();
  let totalLoggedKcal = 0;
  let latestLoggedIdx = -1;

  for (const meal of todayMeals || []) {
    if (!meal) continue;
    const totals = calculateMealTotals(meal.items);
    totalLoggedKcal += totals.kcal;
    if (MEAL_TYPES.includes(meal.mealType)) {
      loggedByType.set(meal.mealType, (loggedByType.get(meal.mealType) || 0) + totals.kcal);
      const idx = MEAL_TYPES.indexOf(meal.mealType);
      if (idx > latestLoggedIdx) {
        latestLoggedIdx = idx;
      }
    }
  }

  const stillToComeMealTypes = MEAL_TYPES.filter((type, idx) => {
    if (loggedByType.has(type)) return false;
    if (idx <= latestLoggedIdx) return false;
    if (hasMealWindowPassed(type, now)) return false;
    const items = Array.isArray(plan?.meals?.[type]) ? plan.meals[type] : [];
    return items.length > 0;
  });

  return {
    stillToComeMealTypes,
    loggedByType,
    totalLoggedKcal,
    latestLoggedIdx
  };
}

/**
 * Inspect today's logged meals vs the saved plan to detect whether (eaten + stillToCome)
 * differs from the day's target (plan.targets.kcal) by >= 150 kcal.
 * Multiple logs of the same meal type are summed together in loggedByType.
 * Never offers if nothing is still to come or |eaten + stillToCome - target| < 150.
 *
 * @param {object | null} plan
 * @param {Array<object>} todayMeals
 * @param {Date | number | string} [now]
 * @returns {{
 *   shouldOffer: boolean,
 *   triggerMealType: string | null,
 *   deviationKcal: number,
 *   projectedKcal: number,
 *   targetKcal: number,
 *   eatenKcal: number,
 *   stillToComeKcal: number,
 *   stillToComeMealTypes: Array<string>,
 *   uneatenMealTypes: Array<string>,
 *   desiredRemainingKcal: number,
 *   currentRemainingKcal: number,
 *   loggedByType: Record<string, number>
 * }}
 */
export function detectMealDeviation(plan, todayMeals, now = new Date(), filterOptions = null) {
  const activePlan = filterOptions && plan ? filterPlanForPreferences(plan, filterOptions).plan : plan;
  const empty = {
    shouldOffer: false,
    triggerMealType: null,
    deviationKcal: 0,
    projectedKcal: 0,
    targetKcal: Number(activePlan?.targets?.kcal) || 0,
    eatenKcal: 0,
    stillToComeKcal: 0,
    stillToComeMealTypes: [],
    uneatenMealTypes: [],
    desiredRemainingKcal: 0,
    currentRemainingKcal: 0,
    loggedByType: {}
  };
  if (!activePlan || !activePlan.meals || !Array.isArray(todayMeals) || todayMeals.length === 0) {
    return empty;
  }

  const targetKcal = Number(activePlan.targets?.kcal) || 0;
  if (targetKcal <= 0) {
    return empty;
  }

  const signature = getLoggedSignature(todayMeals);
  if (activePlan.adjustedLoggedSignature && activePlan.adjustedLoggedSignature === signature) {
    return empty;
  }

  const {
    stillToComeMealTypes,
    loggedByType,
    totalLoggedKcal,
    latestLoggedIdx
  } = getStillToComeMeals(activePlan, todayMeals, now);

  if (stillToComeMealTypes.length === 0) {
    return {
      ...empty,
      eatenKcal: totalLoggedKcal,
      projectedKcal: totalLoggedKcal,
      loggedByType: Object.fromEntries(loggedByType)
    };
  }

  const stillToComeKcal = stillToComeMealTypes.reduce((sum, type) => {
    const items = Array.isArray(activePlan.meals[type]) ? activePlan.meals[type] : [];
    return sum + computePlannedMealTotals(items).kcal;
  }, 0);

  const projectedKcal = totalLoggedKcal + stillToComeKcal;
  const deviationKcal = projectedKcal - targetKcal;
  const desiredRemainingKcal = Math.max(0, targetKcal - totalLoggedKcal);
  const loggedByTypeObj = Object.fromEntries(loggedByType);

  if (Math.abs(deviationKcal) < DEVIATION_THRESHOLD_KCAL) {
    return {
      ...empty,
      eatenKcal: totalLoggedKcal,
      stillToComeKcal,
      projectedKcal,
      deviationKcal,
      stillToComeMealTypes,
      uneatenMealTypes: stillToComeMealTypes,
      desiredRemainingKcal,
      currentRemainingKcal: stillToComeKcal,
      loggedByType: loggedByTypeObj
    };
  }

  return {
    shouldOffer: true,
    triggerMealType: latestLoggedIdx >= 0 ? MEAL_TYPES[latestLoggedIdx] : null,
    deviationKcal,
    projectedKcal,
    targetKcal,
    eatenKcal: totalLoggedKcal,
    stillToComeKcal,
    stillToComeMealTypes,
    uneatenMealTypes: stillToComeMealTypes,
    desiredRemainingKcal,
    currentRemainingKcal: stillToComeKcal,
    loggedByType: loggedByTypeObj
  };
}

/**
 * Adjust only still-to-come meals in the day plan toward (targetKcal - loggedKcal),
 * never changing past or earlier meals, never dropping any meal below its minimum
 * (250/350/100/350 when target allows), never scaling butter/jam/pickle/peanut butter
 * above 40 g, and excluding optional canteen add-ons from plan totals.
 * May raise portions as well as lower them.
 *
 * @param {object} plan
 * @param {Array<object>} todayMeals
 * @param {Date | number | string} [now]
 * @returns {{ adjusted: boolean, nextPlan: object, previousPlan: object | null }}
 */
export function adjustRemainingPlan(plan, todayMeals, now = new Date(), filterOptions = null) {
  const activePlan = filterOptions && plan ? filterPlanForPreferences(plan, filterOptions).plan : plan;
  if (!activePlan || !activePlan.meals) {
    return { adjusted: false, nextPlan: plan, previousPlan: null };
  }

  const { stillToComeMealTypes, totalLoggedKcal } = getStillToComeMeals(activePlan, todayMeals, now);

  if (stillToComeMealTypes.length === 0) {
    return { adjusted: false, nextPlan: activePlan, previousPlan: null };
  }

  const targetKcal = Number(activePlan.targets?.kcal) || 1500;
  const totalMinimumsSum = MEAL_TYPES.reduce((s, t) => s + MEAL_MIN_KCAL[t], 0);
  const enforceMinimums = targetKcal >= totalMinimumsSum;

  const previousPlan = structuredClone(activePlan);
  const nextMeals = {};
  for (const type of MEAL_TYPES) {
    nextMeals[type] = (activePlan.meals[type] || []).map((item) => ({
      ...item,
      baseQuantity: item.baseQuantity ?? item.quantity
    }));
  }
  const nextAddOns = (activePlan.canteenAddOns || []).map((a) => ({ ...a }));

  const currentRemainingKcal = stillToComeMealTypes.reduce(
    (sum, type) => sum + computePlannedMealTotals(nextMeals[type]).kcal,
    0
  );

  if (currentRemainingKcal <= 0) {
    return { adjusted: false, nextPlan: activePlan, previousPlan: null };
  }

  const desiredRemainingKcal = Math.max(0, targetKcal - totalLoggedKcal);
  const ratio = desiredRemainingKcal / currentRemainingKcal;

  for (const type of stillToComeMealTypes) {
    const mealItems = nextMeals[type];
    const combined = mealItems.map((item, idx) => ({ idx, item }));

    const initialKcal = computePlannedMealTotals(mealItems).kcal;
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
      nextMeals[type][entry.idx] = entry.item;
    }
  }

  const nextMealTotals = {};
  for (const type of MEAL_TYPES) {
    nextMealTotals[type] = computePlannedMealTotals(nextMeals[type]);
  }

  const totals = {
    kcal: MEAL_TYPES.reduce((s, t) => s + nextMealTotals[t].kcal, 0),
    protein: MEAL_TYPES.reduce((s, t) => s + nextMealTotals[t].protein, 0),
    carbs: MEAL_TYPES.reduce((s, t) => s + nextMealTotals[t].carbs, 0),
    fat: MEAL_TYPES.reduce((s, t) => s + nextMealTotals[t].fat, 0)
  };

  const offTarget =
    targetKcal > 0 ? Math.abs(totals.kcal - targetKcal) / targetKcal > 0.1 : false;

  const nextPlan = {
    ...activePlan,
    meals: nextMeals,
    canteenAddOns: nextAddOns,
    mealTotals: nextMealTotals,
    totals,
    offTarget,
    adjustedAt: Date.now(),
    adjustedLoggedSignature: getLoggedSignature(todayMeals)
  };

  return { adjusted: true, nextPlan, previousPlan };
}
