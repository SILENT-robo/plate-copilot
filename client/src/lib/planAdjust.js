import { MEAL_MAX_SHARE, findDishSpec } from "../../../data/dishesTable.js";
import { cleanDishName } from "./allergens.js";
import { DAY_START_HOUR, MEAL_TYPES } from "./dayBoundary.js";
import { filterPlanForPreferences } from "./dietFilter.js";
import { calculateMealTotals, capitalizeFoodName, formatNumber } from "./nutrition.js";
import {
  computeNutritionFromGrams,
  formatFractionNumber,
  getMaxPerMeal,
  round1
} from "./portions.js";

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

const MEAL_LABELS = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  snacks: "Snacks",
  dinner: "Dinner"
};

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

function isTaggedCanteenExtra(entry) {
  if (!entry || typeof entry !== "object") return false;
  return Boolean(
    entry.source === "canteen" ||
      entry.isCanteenExtra === true ||
      entry.isAddon === true ||
      entry.fromCanteen === true
  );
}

function normalizeCanteenExtra(entry, mealType, index, canteenPriceByName) {
  const rawName =
    typeof entry?.name === "string" && entry.name.trim()
      ? entry.name.trim()
      : typeof entry?.dish === "string"
        ? entry.dish.trim()
        : "";
  const cleanKey = cleanDishName(rawName);
  const explicitPrice =
    typeof entry?.priceRupees === "number" && Number.isFinite(entry.priceRupees) && entry.priceRupees >= 0
      ? entry.priceRupees
      : null;
  const lookedUpPrice =
    explicitPrice !== null
      ? explicitPrice
      : cleanKey && canteenPriceByName.has(cleanKey)
        ? canteenPriceByName.get(cleanKey)
        : null;

  const extra = {
    id: entry?.id || `canteen-${mealType}-${cleanKey || "item"}-${index}`,
    name: rawName,
    dish: rawName,
    quantity: Number(entry?.quantity) || 1,
    unit: String(entry?.unit || "serving"),
    grams: Number(entry?.grams) || 0,
    kcal: Math.round(Number(entry?.kcal) || 0),
    protein: round1(Number(entry?.protein) || 0),
    carbs: round1(Number(entry?.carbs) || 0),
    fat: round1(Number(entry?.fat) || 0),
    priceRupees: lookedUpPrice
  };
  return {
    ...extra,
    detail: formatCanteenAddonDetail(extra)
  };
}

/**
 * Split a planned meal strictly into mess-menu items (logged by "I ate this") and
 * optional canteen extras (shown separately with price and only counted when explicitly taken).
 * @param {object | null | undefined} plan
 * @param {string} mealType
 * @param {{ items?: Array<{ name?: string, priceRupees?: number | null }> } | null | undefined} [canteen]
 * @returns {{
 *   messItems: Array<object>,
 *   canteenExtras: Array<{
 *     id: string,
 *     name: string,
 *     dish: string,
 *     quantity: number,
 *     unit: string,
 *     grams: number,
 *     kcal: number,
 *     protein: number,
 *     carbs: number,
 *     fat: number,
 *     priceRupees: number | null,
 *     detail: string
 *   }>
 * }}
 */
export function splitPlanMealAndExtras(plan, mealType, canteen = null) {
  if (!plan || typeof plan !== "object" || !mealType) {
    return { messItems: [], canteenExtras: [] };
  }

  const canteenPriceByName = new Map();
  const canteenList = Array.isArray(canteen?.items)
    ? canteen.items
    : Array.isArray(canteen)
      ? canteen
      : [];
  for (const cItem of canteenList) {
    const key = cleanDishName(cItem?.name || cItem?.dish || "");
    if (!key) continue;
    if (
      typeof cItem?.priceRupees === "number" &&
      Number.isFinite(cItem.priceRupees) &&
      cItem.priceRupees >= 0
    ) {
      canteenPriceByName.set(key, cItem.priceRupees);
    }
  }

  const rawMealItems = Array.isArray(plan.meals?.[mealType]) ? plan.meals[mealType] : [];
  const messItems = [];
  const canteenExtras = [];

  for (let i = 0; i < rawMealItems.length; i += 1) {
    const entry = rawMealItems[i];
    if (!entry || typeof entry !== "object") continue;
    if (isTaggedCanteenExtra(entry)) {
      canteenExtras.push(
        normalizeCanteenExtra(entry, mealType, canteenExtras.length, canteenPriceByName)
      );
    } else {
      messItems.push(entry);
    }
  }

  const rawAddOns = Array.isArray(plan.canteenAddOns) ? plan.canteenAddOns : [];
  for (let i = 0; i < rawAddOns.length; i += 1) {
    const addon = rawAddOns[i];
    if (!addon || typeof addon !== "object") continue;
    if (addon.meal !== mealType) continue;
    canteenExtras.push(
      normalizeCanteenExtra(addon, mealType, canteenExtras.length, canteenPriceByName)
    );
  }

  return { messItems, canteenExtras };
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
  return getMaxPerMeal(item);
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
  const spec = findDishSpec(item.dish || item.name || "");
  const isCanonicalCountable =
    spec && isWholeUnit(spec.unit) && item.unit === spec.unit;
  const gramsPerUnit = isCanonicalCountable
    ? spec.gramsPerUnit
    : oldQty > 0
      ? oldGrams / oldQty
      : spec?.gramsPerUnit || 0;
  const grams = round1(Math.max(0, nextQty * gramsPerUnit));

  const per100g = spec?.per100g || item.per100g;
  if (per100g && typeof per100g.kcal === "number") {
    const macros = computeNutritionFromGrams(per100g, grams);
    return {
      ...item,
      quantity: round1(nextQty),
      grams,
      kcal: macros.kcal,
      protein: macros.protein,
      carbs: macros.carbs,
      fat: macros.fat,
      per100g: { ...per100g }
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

function numberToWord(n) {
  const rounded = Math.round(n * 2) / 2;
  const words = {
    0.5: "half",
    1: "one",
    1.5: "one and a half",
    2: "two",
    2.5: "two and a half",
    3: "three",
    4: "four"
  };
  return words[rounded] || String(rounded);
}

function formatDiffPhrase(diff) {
  const delta = round1(diff.newQuantity - diff.oldQuantity);
  if (Math.abs(delta) < 0.01) return "";
  const absDelta = Math.abs(delta);
  const directionWord = delta > 0 ? "more" : isWholeUnit(diff.unit) ? "fewer" : "less";
  const dishLower = String(diff.dish || "").toLowerCase();

  if (isWholeUnit(diff.unit)) {
    const qtyWord = numberToWord(absDelta);
    if (diff.unit === "slice") {
      return `${qtyWord} ${directionWord} ${absDelta === 1 ? "slice" : "slices"} of ${dishLower}`;
    }
    return `${qtyWord} ${directionWord} ${dishLower}`;
  }

  const unitLabel =
    diff.unit === "tablespoon"
      ? "tbsp"
      : diff.unit === "cup"
        ? absDelta > 1 ? "cups" : "cup"
        : diff.unit === "glass"
          ? absDelta > 1 ? "glasses" : "glass"
          : diff.unit || "serving";
  const qtyWord =
    absDelta === 0.5 ? `half a ${unitLabel}` : `${numberToWord(absDelta)} ${unitLabel}`;
  return `${qtyWord} ${directionWord} ${dishLower}`;
}

function buildChangesSummary(itemDiffs, stillToComeMealTypes) {
  const sentences = [];
  for (const mealType of stillToComeMealTypes) {
    const diffs = itemDiffs[mealType] || [];
    const phrases = diffs.map(formatDiffPhrase).filter(Boolean);
    if (phrases.length === 0) continue;
    sentences.push(`${MEAL_LABELS[mealType] || mealType}: ${phrases.join(", ")}`);
  }
  return sentences.join(". ");
}

function buildKindMessage({ shortfallKcal, reachedGoal }) {
  if (reachedGoal) {
    return "";
  }

  if (shortfallKcal > 0) {
    return "Portions hit their usual meal limit. Add a snack or canteen extra if you want more.";
  }

  return "Remaining meals are at minimum portions. Skip an extra snack if you want less.";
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
 * @param {object | null} [filterOptions]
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
 * strictly enforcing:
 * 1. Per-dish `max_per_meal` from data/dishesTable.js (never 3 servings of egg curry).
 * 2. Per-meal share caps `MEAL_MAX_SHARE` (breakfast 30%, lunch 40%, snacks 20%, dinner 40%).
 * 3. Meal minimums (250/350/100/350 when target and caps allow).
 * 4. Spread/pickle 40 g cap.
 * 5. Day total = eaten + still to come ONLY (never missed or already-eaten planned meals).
 *
 * When the goal cannot be reached within these limits, stops kindly and reports
 * shortfallKcal, reachedGoal: false, kindMessage, changesSummary, itemDiffs, and mealCaps.
 *
 * @param {object} plan
 * @param {Array<object>} todayMeals
 * @param {Date | number | string} [now]
 * @param {object | null} [filterOptions]
 */
export function adjustRemainingPlan(plan, todayMeals, now = new Date(), filterOptions = null) {
  const activePlan = filterOptions && plan ? filterPlanForPreferences(plan, filterOptions).plan : plan;
  if (!activePlan || !activePlan.meals) {
    return {
      adjusted: false,
      nextPlan: plan,
      previousPlan: null,
      shortfallKcal: 0,
      reachedGoal: false,
      kindMessage: "",
      changesSummary: "",
      itemDiffs: {},
      mealCaps: {}
    };
  }

  const targetKcal = Number(activePlan.targets?.kcal) || 1500;
  const mealCaps = {};
  for (const type of MEAL_TYPES) {
    mealCaps[type] = Math.round(targetKcal * MEAL_MAX_SHARE[type]);
  }

  const { stillToComeMealTypes, totalLoggedKcal, latestLoggedIdx } = getStillToComeMeals(
    activePlan,
    todayMeals,
    now
  );

  if (stillToComeMealTypes.length === 0) {
    const shortfallKcal = Math.max(0, Math.round(targetKcal - totalLoggedKcal));
    const reachedGoal = Math.abs(totalLoggedKcal - targetKcal) < DEVIATION_THRESHOLD_KCAL;
    return {
      adjusted: false,
      nextPlan: activePlan,
      previousPlan: null,
      shortfallKcal,
      reachedGoal,
      kindMessage: "",
      changesSummary: "",
      itemDiffs: {},
      mealCaps
    };
  }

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
    const shortfallKcal = Math.max(0, Math.round(targetKcal - totalLoggedKcal));
    const reachedGoal = Math.abs(totalLoggedKcal - targetKcal) < DEVIATION_THRESHOLD_KCAL;
    return {
      adjusted: false,
      nextPlan: activePlan,
      previousPlan: null,
      shortfallKcal,
      reachedGoal,
      kindMessage: "",
      changesSummary: "",
      itemDiffs: {},
      mealCaps
    };
  }

  const desiredRemainingKcal = Math.max(0, targetKcal - totalLoggedKcal);
  const ratio = desiredRemainingKcal / currentRemainingKcal;
  const itemDiffs = {};

  for (const type of stillToComeMealTypes) {
    const originalItems = activePlan.meals[type] || [];
    const mealItems = nextMeals[type];
    const combined = mealItems.map((item, idx) => ({ idx, item }));

    // Normalize canonical countable dishes (e.g. legacy 30g chapati -> 40g) and
    // clamp any dish that started above its max_per_meal limit.
    for (const entry of combined) {
      const spec = findDishSpec(entry.item.dish || entry.item.name || "");
      const maxQty = getMaxQuantity(entry.item);
      const currentQty = Number(entry.item.quantity) || 0;
      const targetQty = currentQty > maxQty ? maxQty : currentQty;
      const needsCountableSync =
        spec &&
        isWholeUnit(spec.unit) &&
        entry.item.unit === spec.unit &&
        Math.abs((Number(entry.item.grams) || 0) - targetQty * spec.gramsPerUnit) > 0.5;
      if (targetQty !== currentQty || needsCountableSync) {
        entry.item = scaleItemToQuantity(entry.item, targetQty);
      }
    }

    const mealCap = mealCaps[type];
    const initialKcal = combined.reduce((sum, entry) => sum + (Number(entry.item.kcal) || 0), 0);
    const minMealKcal = enforceMinimums ? Math.min(initialKcal, MEAL_MIN_KCAL[type], mealCap) : 0;
    const rawDesiredMealKcal = Math.max(minMealKcal, Math.round(initialKcal * ratio));
    const desiredMealKcal = Math.min(mealCap, rawDesiredMealKcal);

    const getCurrentKcal = () =>
      combined.reduce((sum, entry) => sum + (Number(entry.item.kcal) || 0), 0);

    // First trim if meal exceeds its MEAL_MAX_SHARE cap.
    let guard = 0;
    while (getCurrentKcal() > mealCap && guard < 40) {
      guard += 1;
      let bestCandidate = null;
      for (const entry of combined) {
        const step = getQuantityStep(entry.item.unit);
        const minQty = getMinQuantity(entry.item.unit);
        const nextQty = round1((entry.item.quantity || 0) - step);
        if (nextQty < minQty - 1e-4) continue;
        const scaled = scaleItemToQuantity(entry.item, nextQty);
        if (!bestCandidate || scaled.kcal < bestCandidate.scaled.kcal) {
          bestCandidate = { entry, scaled };
        }
      }
      if (!bestCandidate) break;
      bestCandidate.entry.item = bestCandidate.scaled;
    }

    // Step down if current > desired
    guard = 0;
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

    // Step up if current < desired (strictly respecting max_per_meal, 40g condiment cap, and mealCap)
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
        if (candidateMealKcal > mealCap) continue;

        const err = Math.abs(candidateMealKcal - desiredMealKcal);
        if (err < bestError) {
          bestError = err;
          bestCandidate = { entry, scaled };
        }
      }

      if (!bestCandidate) break;
      bestCandidate.entry.item = bestCandidate.scaled;
    }

    const diffs = [];
    for (const entry of combined) {
      nextMeals[type][entry.idx] = entry.item;
      const orig = originalItems[entry.idx];
      const oldQty = round1(Number(orig?.quantity) || 0);
      const newQty = round1(Number(entry.item.quantity) || 0);
      if (Math.abs(newQty - oldQty) >= 0.01) {
        diffs.push({
          dish: entry.item.dish || entry.item.name || "",
          oldQuantity: oldQty,
          newQuantity: newQty,
          unit: entry.item.unit || "serving"
        });
      }
    }
    itemDiffs[type] = diffs;
  }

  const nextMealTotals = {};
  for (const type of MEAL_TYPES) {
    nextMealTotals[type] = computePlannedMealTotals(nextMeals[type]);
  }

  // Day total = eaten (actual logged meals) + still to come (planned remaining meals) ONLY.
  const eatenTotals = calculateMealTotals(
    (todayMeals || []).flatMap((m) => (Array.isArray(m?.items) ? m.items : []))
  );
  const totals = {
    kcal: Math.round(
      eatenTotals.kcal +
        stillToComeMealTypes.reduce((s, t) => s + nextMealTotals[t].kcal, 0)
    ),
    protein: Math.round(
      eatenTotals.protein +
        stillToComeMealTypes.reduce((s, t) => s + nextMealTotals[t].protein, 0)
    ),
    carbs: Math.round(
      eatenTotals.carbs +
        stillToComeMealTypes.reduce((s, t) => s + nextMealTotals[t].carbs, 0)
    ),
    fat: Math.round(
      eatenTotals.fat +
        stillToComeMealTypes.reduce((s, t) => s + nextMealTotals[t].fat, 0)
    )
  };

  const shortfallKcal = Math.max(0, Math.round(targetKcal - totals.kcal));
  const reachedGoal = Math.abs(totals.kcal - targetKcal) < DEVIATION_THRESHOLD_KCAL;
  const offTarget =
    targetKcal > 0 ? Math.abs(totals.kcal - targetKcal) / targetKcal > 0.1 : false;

  const triggerMealType = latestLoggedIdx >= 0 ? MEAL_TYPES[latestLoggedIdx] : null;
  const kindMessage = buildKindMessage({
    triggerMealType,
    totalsKcal: totals.kcal,
    targetKcal,
    shortfallKcal,
    reachedGoal
  });
  const changesSummary = buildChangesSummary(itemDiffs, stillToComeMealTypes);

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

  return {
    adjusted: true,
    nextPlan,
    previousPlan,
    shortfallKcal,
    reachedGoal,
    kindMessage,
    changesSummary,
    itemDiffs,
    mealCaps
  };
}
