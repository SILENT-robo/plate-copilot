import {
  cleanDishName,
  getAllergenLabel,
  getDishAllergenInfo,
  normalizeAllergies
} from "../lib/allergens.js";
import { getDefaultMealType, getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import {
  formatAllergenDishesLabel,
  formatAllergenModifier,
  formatDishName,
  formatNumberUnit
} from "../lib/dishFormat.js";
import { formatNumber } from "../lib/nutrition.js";
import {
  computeDishNutrition,
  CUP_GRAMS,
  formatFractionNumber,
  formatStoryPortion,
  getMaxPerMeal,
  GLASS_GRAMS,
  HANDFUL_GRAMS,
  KATORI_GRAMS,
  lookupDishPortion,
  MEAL_MAX_SHARE,
  round1,
  TBSP_GRAMS
} from "../lib/portions.js";
import { isCondimentDishName, repairPlanJoinedDishes } from "../../../data/dishMatch.js";

const STAPLE_CARB_RE = /\b(chapati|roti|phulka|fulka|puri|poori|paratha|naan|kulcha|bhakri|bhatura|rice|chawal|pulao|biryani|khichdi|bread|toast|pav)\b/i;
const PROTEIN_CORE_RE = /\b(paneer|egg|anda|omelette|chicken|murgh|fish|machli|soya|nutrela|dal|daal|rajma|chole|chana|curd|dahi|raita|milk|lassi|sprouts|besan)\b/i;

function getDishName(entry) {
  if (!entry) return "";
  if (typeof entry === "string") return entry.trim();
  return String(entry.dish || entry.item || entry.name || "").trim();
}

const DEVANAGARI_RE = /[\u0900-\u097F]/;

function applyNbspToUnits(text) {
  if (typeof text !== "string" || !text) return "";
  return text.replace(
    /(\d|[½¼¾])\s+(katori|cups?|glass(?:es)?|tbsp|tablespoons?|handfuls?|g|kcal|litres?|ml|pieces?|slices?)\b/gi,
    "$1\u00A0$2"
  );
}

function formatAllergenNameForList(rawName, isFirst) {
  const formatted = formatDishName(rawName);
  if (isFirst || DEVANAGARI_RE.test(formatted)) return formatted;
  return formatted.toLowerCase();
}

function getNumericQuantity(item) {
  if (!item || typeof item !== "object") return 1;
  if (typeof item.quantity === "number" && Number.isFinite(item.quantity)) {
    return item.quantity;
  }
  const unit = normalizeUnit(item.unit || lookupDishPortion(getDishName(item))?.unit);
  if ((unit === "pieces" || unit === "slice") && typeof item.count === "number" && Number.isFinite(item.count)) {
    return item.count;
  }
  if (typeof item.grams === "number" && Number.isFinite(item.grams)) {
    const spec = lookupDishPortion(getDishName(item));
    const denom =
      unit === "katori"
        ? KATORI_GRAMS
        : unit === "cup"
          ? CUP_GRAMS
          : unit === "glass"
            ? GLASS_GRAMS
            : unit === "tablespoon"
              ? TBSP_GRAMS
              : unit === "handful"
                ? HANDFUL_GRAMS
                : spec?.gramsPerUnit || KATORI_GRAMS;
    if (denom > 0) return round1(item.grams / denom);
  }
  return typeof item.count === "number" && Number.isFinite(item.count) ? item.count : 1;
}

function normalizeUnit(rawUnit) {
  const u = String(rawUnit || "").trim().toLowerCase();
  if (u === "piece") return "pieces";
  if (u === "slices") return "slice";
  if (u === "cups") return "cup";
  if (u === "glasses") return "glass";
  if (u === "tbsp" || u === "tablespoons") return "tablespoon";
  if (u === "handfuls") return "handful";
  return u || "katori";
}

function isWholeUnit(unit) {
  return unit === "pieces" || unit === "slice" || unit === "handful";
}

function getMinUnit(unit) {
  return isWholeUnit(unit) ? 1 : 0.5;
}

function getStepUnit(unit) {
  return isWholeUnit(unit) ? 1 : 0.5;
}

function scalePlanItem(item, nextQty) {
  const name = getDishName(item);
  const unit = normalizeUnit(item.unit || lookupDishPortion(name)?.unit);
  const safeQty = round1(Math.max(0, nextQty));
  const computed = computeDishNutrition(name, safeQty, unit, item.per100g || null);

  return {
    ...item,
    dish: item.dish || name,
    item: item.item || name,
    unit: computed.unit,
    quantity: computed.quantity,
    count: isWholeUnit(computed.unit) ? Math.round(computed.quantity) : 1,
    grams: computed.grams,
    kcal: computed.kcal,
    protein: computed.protein,
    carbs: computed.carbs,
    fat: computed.fat,
    per100g: computed.per100g || item.per100g || null,
    nutritionSource: item.nutritionSource || computed.nutritionSource
  };
}

function sumMealTotals(items = []) {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.kcal === "number" && Number.isFinite(item.kcal)) kcal += item.kcal;
    if (typeof item.protein === "number" && Number.isFinite(item.protein)) protein += item.protein;
    if (typeof item.carbs === "number" && Number.isFinite(item.carbs)) carbs += item.carbs;
    if (typeof item.fat === "number" && Number.isFinite(item.fat)) fat += item.fat;
  }
  return {
    kcal: Math.round(kcal),
    protein: Math.round(protein),
    carbs: Math.round(carbs),
    fat: Math.round(fat)
  };
}

function selectOverCapReducerIndex(items) {
  let bestIdx = -1;
  let bestScore = -Infinity;

  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    const name = getDishName(it);
    const unit = normalizeUnit(it.unit || lookupDishPortion(name)?.unit);
    const qty = getNumericQuantity(it);
    const minQty = getMinUnit(unit);
    const step = getStepUnit(unit);
    if (round1(qty - step) < minQty - 1e-4) continue;

    const isStaple = STAPLE_CARB_RE.test(name);
    const isProtein = PROTEIN_CORE_RE.test(name);
    const kcal = Number(it.kcal) || 0;
    const protein = Number(it.protein) || 0;
    const density = kcal > 0 ? protein / kcal : 0;

    let score = 0;
    if (isStaple) score += 60;
    if (!isProtein) score += 30;
    score -= density * 100;
    score += kcal * 0.05;
    score += qty * 5;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

/**
 * Validate and clamp a saved plan against per-dish `max_per_meal` and per-meal
 * `MEAL_MAX_SHARE[mealType] * dailyTargetKcal` caps.
 *
 * Example: rice saved at 2.5 katori -> clamped cleanly to 2 katori with
 * recomputed grams, nutrition, mealTotals, and totals.
 *
 * @param {object | null | undefined} plan
 * @param {number} [dailyTargetKcal=0]
 * @returns {{ plan: object | null, changed: boolean, needsRegenerate: boolean }}
 */
export function enforcePlanLimits(plan, dailyTargetKcal = 0) {
  if (!plan || typeof plan !== "object" || !plan.meals || typeof plan.meals !== "object") {
    return { plan: plan ?? null, changed: false, needsRegenerate: false };
  }

  const repairedPlan = repairPlanJoinedDishes(plan);
  let changed = repairedPlan !== plan;
  const workingPlan = repairedPlan || plan;

  const hasTargetCap = typeof dailyTargetKcal === "number" && Number.isFinite(dailyTargetKcal) && dailyTargetKcal > 0;
  let needsRegenerate = false;
  const nextMeals = { ...workingPlan.meals };
  const nextMealTotals = { ...(workingPlan.mealTotals && typeof workingPlan.mealTotals === "object" ? workingPlan.mealTotals : {}) };

  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;

  for (const mealType of MEAL_TYPES) {
    const rawList = Array.isArray(workingPlan.meals[mealType]) ? workingPlan.meals[mealType] : [];
    const working = rawList.map((item) => {
      if (!item || typeof item !== "object") return item;
      const name = getDishName(item);
      if (!name) return item;
      const rawUnit = normalizeUnit(item.unit || lookupDishPortion(name)?.unit);
      const unit = isCondimentDishName(name) ? "tablespoon" : rawUnit;
      const qty = getNumericQuantity(item);
      const minQty = getMinUnit(unit);
      const maxQty = getMaxPerMeal({ dish: name, unit });

      if (unit !== rawUnit) {
        changed = true;
        const clampedCondimentQty = Math.max(minQty, Math.min(maxQty, qty > 0 ? qty : 1));
        return scalePlanItem({ ...item, unit }, clampedCondimentQty);
      }

      if (qty < minQty - 0.001) {
        changed = true;
        return scalePlanItem(item, minQty);
      }

      if (qty > maxQty + 0.001) {
        changed = true;
        return scalePlanItem(item, maxQty);
      }
      return item;
    });

    if (hasTargetCap && working.length > 0) {
      const share = MEAL_MAX_SHARE[mealType] ?? 0.40;
      const mealCap = Math.round(dailyTargetKcal * share);
      let guard = 0;

      while (sumMealTotals(working).kcal > mealCap && guard < 24) {
        guard += 1;
        const idx = selectOverCapReducerIndex(working);
        if (idx < 0) break;
        const target = working[idx];
        const name = getDishName(target);
        const unit = normalizeUnit(target.unit || lookupDishPortion(name)?.unit);
        const qty = getNumericQuantity(target);
        const step = getStepUnit(unit);
        working[idx] = scalePlanItem(target, round1(qty - step));
        changed = true;
      }

      if (sumMealTotals(working).kcal > mealCap) {
        needsRegenerate = true;
      }
    }

    nextMeals[mealType] = working;
    const mTotals = sumMealTotals(working);
    nextMealTotals[mealType] = mTotals;
    totalKcal += mTotals.kcal;
    totalProtein += mTotals.protein;
    totalCarbs += mTotals.carbs;
    totalFat += mTotals.fat;
  }

  if (!changed) {
    return { plan, changed: false, needsRegenerate: false };
  }

  return {
    plan: {
      ...workingPlan,
      meals: nextMeals,
      mealTotals: nextMealTotals,
      totals: {
        kcal: Math.round(totalKcal),
        protein: Math.round(totalProtein),
        carbs: Math.round(totalCarbs),
        fat: Math.round(totalFat)
      }
    },
    changed: true,
    needsRegenerate
  };
}

/**
 * Pick the initial meal tab for Home:
 * - Next unlogged meal starting from the logical meal for `now` (wrapping around if needed)
 * - If all 4 meals are logged, returns "breakfast"
 * @param {Array<object>} [dayMeals]
 * @param {Date | number | string} [now]
 * @returns {"breakfast" | "lunch" | "snacks" | "dinner"}
 */
export function pickInitialMealType(dayMeals = [], now = new Date()) {
  const logged = new Set();
  for (const meal of dayMeals || []) {
    if (meal?.mealType && MEAL_TYPES.includes(meal.mealType)) {
      logged.add(meal.mealType);
    }
  }

  if (logged.size >= MEAL_TYPES.length) {
    return "breakfast";
  }

  const defaultMeal = getDefaultMealType(now);
  const startIdx = Math.max(0, MEAL_TYPES.indexOf(defaultMeal));

  for (let offset = 0; offset < MEAL_TYPES.length; offset += 1) {
    const candidate = MEAL_TYPES[(startIdx + offset) % MEAL_TYPES.length];
    if (!logged.has(candidate)) {
      return candidate;
    }
  }

  return "breakfast";
}

/**
 * Sort dishes best protein first while preserving relative order on ties.
 * @param {Array<object>} items
 * @returns {Array<object>}
 */
export function sortDishesProteinFirst(items = []) {
  return [...items]
    .map((item, idx) => ({ item, idx, protein: Number(item?.protein) || 0 }))
    .sort((a, b) => {
      if (Math.abs(b.protein - a.protein) > 0.05) {
        return b.protein - a.protein;
      }
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

/**
 * Build one plain deterministic sentence for the Home screen.
 * No guilt, nothing about bodies, never from Gemini.
 * @param {{
 *   mealType?: string,
 *   isLogged?: boolean,
 *   mealItems?: Array<object>,
 *   dayTotals?: { kcal?: number, protein?: number },
 *   targets?: { kcal?: number, protein?: number } | null,
 *   activeAdjust?: { kindMessage?: string } | null,
 *   isTomorrow?: boolean,
 *   hasMenu?: boolean,
 *   tomorrowTotals?: { kcal?: number, protein?: number } | null
 * }} params
 * @returns {string}
 */
export function buildMealSentence({
  mealType = "dinner",
  isLogged = false,
  mealItems = [],
  dayTotals = { kcal: 0, protein: 0 },
  targets = null,
  activeAdjust = null,
  isTomorrow = false,
  hasMenu = true,
  tomorrowTotals = null
} = {}) {
  if (activeAdjust && typeof activeAdjust.kindMessage === "string" && activeAdjust.kindMessage.trim()) {
    return activeAdjust.kindMessage.trim();
  }

  const mealTotals = sumMealTotals(mealItems);

  if (isTomorrow) {
    const tKcal = Math.round(Number(tomorrowTotals?.kcal ?? mealTotals.kcal) || 0);
    const tProtein = Math.round(Number(tomorrowTotals?.protein ?? mealTotals.protein) || 0);
    if (tKcal > 0 || tProtein > 0) {
      return `Tomorrow comes to ${formatNumberUnit(formatNumber(tKcal), "kcal")} and ${formatNumberUnit(formatNumber(tProtein), "g")} protein.`;
    }
    return "Plan tomorrow when you are ready.";
  }

  if (!hasMenu) {
    return "Add your mess menu to see what to take.";
  }

  const mealProtein = Math.round(mealTotals.protein);
  const mealKcal = Math.round(mealTotals.kcal);
  const targetProtein = Math.round(Number(targets?.protein) || 0);
  const loggedProtein = Math.round(Number(dayTotals?.protein) || 0);

  if (isLogged) {
    if (targetProtein > 0) {
      const remaining = Math.max(0, targetProtein - loggedProtein);
      if (remaining === 0) {
        return `${formatNumberUnit(formatNumber(mealProtein), "g")} protein here. ${formatNumber(loggedProtein)} of ${formatNumberUnit(formatNumber(targetProtein), "g")} today.`;
      }
      return `${formatNumberUnit(formatNumber(mealProtein), "g")} protein logged. ${formatNumberUnit(formatNumber(remaining), "g")} left for today.`;
    }
    return `${formatNumberUnit(formatNumber(mealProtein), "g")} protein, ${formatNumberUnit(formatNumber(mealKcal), "kcal")} logged.`;
  }

  if (targetProtein > 0) {
    const remainingBefore = Math.max(0, targetProtein - loggedProtein);
    const remainingAfter = Math.max(0, remainingBefore - mealProtein);
    if (remainingBefore === 0) {
      return `${formatNumberUnit(formatNumber(mealProtein), "g")} protein here. ${formatNumber(loggedProtein)} of ${formatNumberUnit(formatNumber(targetProtein), "g")} today.`;
    }
    if (remainingBefore > 0 && remainingAfter === 0) {
      return `${formatNumberUnit(formatNumber(mealProtein), "g")} protein. That finishes today’s target.`;
    }
    if (remainingAfter > 0) {
      return `${formatNumberUnit(formatNumber(mealProtein), "g")} protein. ${formatNumberUnit(formatNumber(remainingAfter), "g")} left for today.`;
    }
  }

  if (mealKcal > 0) {
    return `${formatNumberUnit(formatNumber(mealProtein), "g")} protein, ${formatNumberUnit(formatNumber(mealKcal), "kcal")}.`;
  }
  return `${getMealLabel(mealType)} is ready when you are.`;
}

/**
 * Plain Done-screen summary sentence (no guilt, nothing about bodies).
 * @param {{ dayTotals?: { kcal?: number, protein?: number }, targets?: { kcal?: number, protein?: number } | null }} params
 * @returns {string}
 */
export function buildDoneSummary({ dayTotals = { kcal: 0, protein: 0 }, targets = null } = {}) {
  const protein = Math.round(Number(dayTotals?.protein) || 0);
  const kcal = Math.round(Number(dayTotals?.kcal) || 0);
  const targetProtein = Math.round(Number(targets?.protein) || 0);
  const targetKcal = Math.round(Number(targets?.kcal) || 0);

  let proteinPart = `${formatNumberUnit(formatNumber(protein), "g")} protein`;
  if (targetProtein > 0) {
    if (protein >= targetProtein) {
      proteinPart = `${formatNumberUnit(formatNumber(protein), "g")} protein, over your ${formatNumber(targetProtein)}`;
    } else {
      proteinPart = `${formatNumberUnit(formatNumber(protein), "g")} protein of ${formatNumber(targetProtein)}`;
    }
  }

  if (targetKcal <= 0) {
    return `${proteinPart}, ${formatNumberUnit(formatNumber(kcal), "kcal")} logged.`;
  }

  const diff = kcal - targetKcal;
  if (diff > 50) {
    return `${proteinPart}. Calories went ${formatNumber(diff)} over, which doesn’t matter for one day.`;
  }
  if (diff < -50) {
    return `${proteinPart}. Calories ended ${formatNumber(Math.abs(diff))} under, which doesn’t matter for one day.`;
  }
  return `${proteinPart}. Right around your calories for the day.`;
}

function getShortLowerDish(name) {
  const raw = String(name || "").trim();
  if (!raw) return "it";
  if (DEVANAGARI_RE.test(raw)) return raw;
  const cleaned = raw.toLowerCase();
  if (cleaned === "steamed rice" || cleaned === "plain rice" || cleaned === "white rice" || cleaned === "boiled rice") {
    return "rice";
  }
  if (cleaned === "yellow dal" || cleaned === "dal tadka" || cleaned === "dal fry") {
    return "dal";
  }
  return cleaned;
}

function buildSwapExplanation(addedName, addedUnit, addedQty, reductions) {
  const addedShort = getShortLowerDish(addedName);
  if (reductions.length === 0) {
    const qtyText = isWholeUnit(addedUnit)
      ? `${Math.round(addedQty)}`
      : formatNumberUnit(formatFractionNumber(addedQty), addedUnit);
    return `Added ${qtyText} of ${addedShort}.`;
  }

  const first = reductions[0];
  const rName = getShortLowerDish(first.dish);
  const delta = round1(first.oldQty - first.newQty);

  if (isWholeUnit(first.unit) && delta === 1) {
    return `One ${rName} off to make room for ${addedShort}.`;
  }
  if (isWholeUnit(first.unit)) {
    return `${Math.round(delta)} ${rName} off to make room for ${addedShort}.`;
  }
  const frac = formatFractionNumber(delta);
  const unitWord = delta === 0.5 ? `half a ${first.unit}` : formatNumberUnit(frac, first.unit);
  const text = `${unitWord} of ${rName} off to make room for ${addedShort}.`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Add a dish from "Also on the menu" and rebalance the meal strictly inside
 * `max_per_meal` and `MEAL_MAX_SHARE`.
 * @param {{
 *   currentItems?: Array<object>,
 *   addedDish: string | object,
 *   mealType?: string,
 *   dailyTargetKcal?: number,
 *   diet?: string,
 *   allergies?: string[],
 *   dislikes?: string[]
 * }} params
 */
export function rebalanceMealWithAddedDish({
  currentItems = [],
  addedDish,
  mealType = "dinner",
  dailyTargetKcal = 0
} = {}) {
  const safeCurrent = Array.isArray(currentItems) ? currentItems : [];
  const addedNameRaw = getDishName(addedDish);
  const addedName = formatDishName(addedNameRaw || "Dish");
  const addedClean = cleanDishName(addedName);

  const oldQuantities = {};
  const working = safeCurrent.map((item) => {
    const name = getDishName(item);
    const clean = cleanDishName(name);
    const unit = normalizeUnit(item.unit || lookupDishPortion(name)?.unit);
    const rawQty = getNumericQuantity(item);
    const maxQty = getMaxPerMeal({ dish: name, unit });
    const clampedQty = Math.min(rawQty, maxQty);
    oldQuantities[clean] = round1(rawQty);
    return scalePlanItem(item, clampedQty);
  });

  const oldMealKcal = sumMealTotals(working).kcal;
  const share = MEAL_MAX_SHARE[mealType] ?? 0.40;
  const mealCap = dailyTargetKcal > 0 ? Math.round(dailyTargetKcal * share) : Infinity;

  const existingIdx = working.findIndex((it) => cleanDishName(getDishName(it)) === addedClean);
  let addedItem;
  let addedUnit;
  let addedQty;

  if (existingIdx >= 0) {
    const existing = working[existingIdx];
    addedUnit = normalizeUnit(existing.unit);
    const step = getStepUnit(addedUnit);
    const maxQty = getMaxPerMeal({ dish: getDishName(existing), unit: addedUnit });
    addedQty = Math.min(maxQty, round1(existing.quantity + step));
    working[existingIdx] = scalePlanItem(existing, addedQty);
    addedItem = working[existingIdx];
  } else {
    const spec = lookupDishPortion(addedName);
    addedUnit = normalizeUnit(spec?.unit || "katori");
    const defaultStartQty = addedUnit === "katori" ? 0.5 : 1;
    const maxQty = getMaxPerMeal({ dish: addedName, unit: addedUnit });
    addedQty = Math.min(maxQty, defaultStartQty);
    const computed = computeDishNutrition(addedName, addedQty, addedUnit);
    addedItem = {
      dish: addedName,
      item: addedName,
      unit: computed.unit,
      quantity: computed.quantity,
      count: isWholeUnit(computed.unit) ? Math.round(computed.quantity) : 1,
      grams: computed.grams,
      kcal: computed.kcal,
      protein: computed.protein,
      carbs: computed.carbs,
      fat: computed.fat,
      per100g: computed.per100g,
      nutritionSource: computed.nutritionSource,
      _isAdded: true
    };
    working.push(addedItem);
  }

  const getCurrentKcal = () => sumMealTotals(working).kcal;
  const addedIsCarb = STAPLE_CARB_RE.test(addedName);

  // Target ceiling: keep within MEAL_MAX_SHARE, and when adding a dish try to
  // stay close to the original meal calories by trimming a staple first.
  const desiredCeiling = Number.isFinite(mealCap)
    ? Math.min(mealCap, Math.max(oldMealKcal, 0) > 0 ? oldMealKcal + 20 : mealCap)
    : oldMealKcal > 0
      ? oldMealKcal + 20
      : Infinity;

  const findBestReducerIndex = () => {
    let bestIdx = -1;
    let bestScore = -Infinity;

    for (let i = 0; i < working.length; i += 1) {
      const it = working[i];
      const name = getDishName(it);
      if (cleanDishName(name) === addedClean) continue;
      const unit = normalizeUnit(it.unit);
      const minQty = getMinUnit(unit);
      const step = getStepUnit(unit);
      if (round1(it.quantity - step) < minQty - 1e-4) continue;

      const isStaple = STAPLE_CARB_RE.test(name);
      const isProtein = PROTEIN_CORE_RE.test(name);
      const density = (Number(it.kcal) || 1) > 0 ? (Number(it.protein) || 0) / (Number(it.kcal) || 1) : 0;

      // Prefer reducing staple carbs (e.g. chapati) before protein dishes.
      let score = 0;
      if (isStaple && addedIsCarb) score += 100;
      else if (isStaple) score += 60;
      if (!isProtein) score += 30;
      score -= density * 100;
      score += (Number(it.quantity) || 0) * 5;

      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    return bestIdx;
  };

  let guard = 0;
  while (getCurrentKcal() > desiredCeiling && guard < 12) {
    guard += 1;
    const reducerIdx = findBestReducerIndex();
    if (reducerIdx < 0) break;
    const target = working[reducerIdx];
    const unit = normalizeUnit(target.unit);
    const step = getStepUnit(unit);
    working[reducerIdx] = scalePlanItem(target, round1(target.quantity - step));
  }

  // Hard guard: if still above MEAL_MAX_SHARE, reduce non-added items down to min, then added item if needed.
  guard = 0;
  while (getCurrentKcal() > mealCap && guard < 20) {
    guard += 1;
    const reducerIdx = findBestReducerIndex();
    if (reducerIdx >= 0) {
      const target = working[reducerIdx];
      const unit = normalizeUnit(target.unit);
      const step = getStepUnit(unit);
      working[reducerIdx] = scalePlanItem(target, round1(target.quantity - step));
    } else {
      const addedIdx = working.findIndex((it) => cleanDishName(getDishName(it)) === addedClean);
      if (addedIdx < 0) break;
      const target = working[addedIdx];
      const unit = normalizeUnit(target.unit);
      const step = getStepUnit(unit);
      const minQty = getMinUnit(unit);
      if (round1(target.quantity - step) < minQty - 1e-4) break;
      working[addedIdx] = scalePlanItem(target, round1(target.quantity - step));
      addedQty = working[addedIdx].quantity;
    }
  }

  const reductions = [];
  for (const it of working) {
    const clean = cleanDishName(getDishName(it));
    if (clean === addedClean) continue;
    const oldQty = oldQuantities[clean];
    if (typeof oldQty === "number" && it.quantity < oldQty - 0.01) {
      reductions.push({
        dish: getDishName(it),
        unit: normalizeUnit(it.unit),
        oldQty,
        newQty: it.quantity
      });
    }
  }

  const sentence = buildSwapExplanation(addedName, addedUnit, addedQty, reductions);
  const changedSummary = reductions.length > 0
    ? `${reductions.map((r) => `${formatDishName(r.dish)} ${formatFractionNumber(r.newQty)}, was ${formatFractionNumber(r.oldQty)}`).join("; ")}; ${addedName} ${applyNbspToUnits(formatStoryPortion(addedItem))}`
    : `${addedName} ${applyNbspToUnits(formatStoryPortion(addedItem))} added`;

  return {
    items: working,
    sentence,
    changedSummary,
    oldQuantities
  };
}

/**
 * Format a dish row's right-side portion label for Main, Swap, Adjust, Add.
 * @param {object} item
 * @param {{ oldQty?: number, isAdded?: boolean, asTake?: boolean }} [opts]
 * @returns {string}
 */
export function formatDiffPortion(item, { oldQty, isAdded = false, asTake = false } = {}) {
  if (!item || typeof item !== "object") return "";
  if (asTake) {
    return formatStoryPortion({ ...item, asTake: true });
  }
  const unit = normalizeUnit(item.unit || lookupDishPortion(getDishName(item))?.unit);
  const newQty = getNumericQuantity(item);

  if (isAdded) {
    return `${applyNbspToUnits(formatStoryPortion({ ...item, unit, quantity: newQty }))}, added`;
  }

  if (typeof oldQty === "number" && Number.isFinite(oldQty) && Math.abs(oldQty - newQty) > 0.01) {
    if (isWholeUnit(unit)) {
      return `${Math.round(newQty)}, was ${Math.round(oldQty)}`;
    }
    return `${formatFractionNumber(newQty)}, was ${formatFractionNumber(oldQty)}`;
  }

  return applyNbspToUnits(formatStoryPortion({ ...item, unit, quantity: newQty }));
}

/**
 * Group menu dishes excluded due to user allergies for Allergy.html.
 * @param {Array<string | object>} menuDishes
 * @param {Array<object>} plannedItems
 * @param {Array<string>} allergies
 * @returns {{ containsRows: Array<{ label: string, reason: string }>, unknownRows: Array<{ label: string, reason: string }> }}
 */
export function classifyAllergyMenuDishes(menuDishes = [], plannedItems = [], allergies = []) {
  const normalizedAllergies = normalizeAllergies(allergies);
  if (normalizedAllergies.length === 0) {
    return { containsRows: [], unknownRows: [] };
  }

  const plannedSet = new Set(plannedItems.map((it) => cleanDishName(getDishName(it))));
  const containsByAllergen = new Map();
  const unknownNames = [];
  const seen = new Set();

  for (const raw of menuDishes) {
    const name = getDishName(raw);
    const clean = cleanDishName(name);
    if (!clean || seen.has(clean) || plannedSet.has(clean)) continue;
    seen.add(clean);

    const info = getDishAllergenInfo(name, normalizedAllergies);
    if (info.matchedAllergens.length > 0) {
      const key = info.matchedAllergens.join(",");
      if (!containsByAllergen.has(key)) {
        containsByAllergen.set(key, {
          allergens: info.matchedAllergens,
          names: []
        });
      }
      containsByAllergen.get(key).names.push(name);
    } else if (info.isUnknownIngredients) {
      unknownNames.push(name);
    }
  }

  const containsRows = [];
  for (const group of containsByAllergen.values()) {
    const names = group.names;
    const label = names
      .map((n, i) => formatAllergenNameForList(n, i === 0))
      .join(", ");
    const allergenWords = group.allergens
      .map((id) => formatAllergenModifier(id || getAllergenLabel(id)).toLowerCase())
      .join(", ");
    const verb = names.length > 1 ? "Contain" : "Contains";
    containsRows.push({
      label,
      reason: `${verb} ${allergenWords}`,
      dishesLabel: formatAllergenDishesLabel(group.allergens[0])
    });
  }

  const unknownRows = [];
  if (unknownNames.length > 0) {
    const label = unknownNames
      .map((n, i) => formatAllergenNameForList(n, i === 0))
      .join(", ");
    unknownRows.push({
      label,
      reason: "Not sure what’s in it"
    });
  }

  return { containsRows, unknownRows };
}

/**
 * Format inline dark water toast message matching Water.html:
 * "1 litre added. 2 litres today."
 * @param {{ addedMl?: number, totalMl?: number, text?: string } | null} waterToast
 * @returns {string}
 */
export function formatWaterToast(waterToast) {
  if (!waterToast || typeof waterToast !== "object") return "";
  if (typeof waterToast.text === "string" && waterToast.text.trim()) {
    return waterToast.text.trim();
  }
  const formatLitres = (ml) => {
    const litres = Math.round((Number(ml) || 0) / 100) / 10;
    return formatNumberUnit(litres, litres === 1 ? "litre" : "litres");
  };
  const added = Number(waterToast.addedMl) || 0;
  const total = Number(waterToast.totalMl) || 0;
  if (added > 0 && total > 0) {
    return `${formatLitres(added)} added. ${formatLitres(total)} today.`;
  }
  if (total > 0) {
    return `${formatLitres(total)} today.`;
  }
  return "Water added.";
}

/**
 * Build concise Add-screen primary button label matching Add.html:
 * "Boiled egg" -> "I took the eggs", "Yellow dal" -> "I took the dal".
 * @param {string} dish
 * @returns {string}
 */
export function getShortDishButtonLabel(dish) {
  const clean = String(dish || "").trim().toLowerCase();
  if (!clean) return "I took it";
  if (clean.includes("egg")) return "I took the eggs";
  const words = clean.split(/\s+/);
  if (words.length === 1) return `I took the ${words[0]}`;
  return `I took the ${words[words.length - 1]}`;
}

export const LONG_ADD_LIST_THRESHOLD = 3;

/**
 * Put the protein suggestion first on the Add screen when there are many
 * logged dishes so it is always visible above the fold and never hidden under
 * the action buttons. Short lists (<= 3 logged dishes) match Add.html order.
 * @param {Array<object>} loggedItems
 * @returns {boolean}
 */
export function shouldLeadWithAddSuggestion(loggedItems = []) {
  return Array.isArray(loggedItems) && loggedItems.length > LONG_ADD_LIST_THRESHOLD;
}
