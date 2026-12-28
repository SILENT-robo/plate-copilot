/**
 * Deterministic nutrition calculation module.
 * Plain code computes kcal, macros, totals, meal shares, minimums, scaling, and confidence.
 */

import {
  findDishSpec,
  MEAL_MAX_SHARE,
} from '../../data/dishesTable.js';
import { getDefaultDishCatalog } from './dishes.js';
import { isCappedSpreadOrPickle, MAX_SPREAD_GRAMS, MEAL_TYPES } from './validate.js';

export { MEAL_MAX_SHARE };

export const NUTRITION_SOURCE = 'gemini-estimate';
export const TYPICAL_NUTRITION_SOURCE = 'typical-value';

export const MEAL_SHARES = {
  breakfast: 0.25,
  lunch: 0.32,
  snacks: 0.13,
  dinner: 0.3,
};

const CONFIDENCE_RANK = {
  low: 0,
  medium: 1,
  high: 2,
};

function isCountableUnit(unit) {
  return unit === 'pieces' || unit === 'slice';
}

/**
 * Rounds a number to 1 decimal place (returning an integer when exact).
 * @param {number} value
 * @returns {number}
 */
export function round1(value) {
  return Math.round(value * 10) / 10;
}

/**
 * Returns the lower of two confidence levels.
 * If findConfidence is absent (item added during PORTION), returns portionConfidence.
 * @param {'high' | 'medium' | 'low' | undefined} findConfidence
 * @param {'high' | 'medium' | 'low'} portionConfidence
 * @returns {'high' | 'medium' | 'low'}
 */
export function combineConfidence(findConfidence, portionConfidence) {
  if (!findConfidence) {
    return portionConfidence;
  }
  return CONFIDENCE_RANK[findConfidence] <= CONFIDENCE_RANK[portionConfidence]
    ? findConfidence
    : portionConfidence;
}

/**
 * Resolves an item's per-100g nutrition values from dishes.csv exact cleaned-name match first,
 * falling back to Gemini's per-100g estimate.
 * @param {{
 *   item?: string,
 *   dish?: string,
 *   name?: string,
 *   kcalPer100g: number,
 *   proteinPer100g: number,
 *   carbsPer100g: number,
 *   fatPer100g: number
 * }} itemData
 * @param {ReturnType<typeof getDefaultDishCatalog>} [dishCatalog]
 */
export function resolvePer100g(itemData, dishCatalog = getDefaultDishCatalog()) {
  const itemName = itemData.item ?? itemData.dish ?? itemData.name ?? '';
  const match = dishCatalog?.findExact(itemName);
  if (match) {
    return {
      per100g: { ...match.per100g },
      nutritionSource: TYPICAL_NUTRITION_SOURCE,
    };
  }

  return {
    per100g: {
      kcal: Math.round(itemData.kcalPer100g),
      protein: round1(itemData.proteinPer100g),
      carbs: round1(itemData.carbsPer100g),
      fat: round1(itemData.fatPer100g),
    },
    nutritionSource: NUTRITION_SOURCE,
  };
}

function lookupDishPortionSpec(name, dishCatalog = getDefaultDishCatalog()) {
  return dishCatalog?.findExact(name) ?? findDishSpec(name);
}

/**
 * Calculates final nutrition fields for a single validated portion item.
 * For countable foods in the table (`pieces` / `slice`), uses `count * gramsPerUnit`.
 * For curry, dal, curd, rice, drinks, condiments, and unknown items, preserves Gemini's grams.
 * @param {object} portionItem
 * @param {'high' | 'medium' | 'low' | undefined} findConfidence
 * @param {ReturnType<typeof getDefaultDishCatalog>} [dishCatalog]
 * @param {{ x: number, y: number }} [labelPos]
 */
export function calculateItemNutrition(
  portionItem,
  findConfidence,
  dishCatalog = getDefaultDishCatalog(),
  labelPos = undefined
) {
  const { per100g, nutritionSource } = resolvePer100g(portionItem, dishCatalog);
  const spec = lookupDishPortionSpec(portionItem.item, dishCatalog);

  let grams = portionItem.grams;
  let low = portionItem.low;
  let high = portionItem.high;

  if (
    spec &&
    isCountableUnit(spec.unit) &&
    Number.isFinite(spec.gramsPerUnit) &&
    spec.gramsPerUnit > 0 &&
    Number.isFinite(portionItem.count) &&
    portionItem.count > 0
  ) {
    const canonicalGrams = Math.round(portionItem.count * spec.gramsPerUnit);
    if (canonicalGrams !== grams) {
      if (grams > 0) {
        const scale = canonicalGrams / grams;
        low = Math.min(canonicalGrams, Math.max(0, Math.round((low ?? grams) * scale)));
        high = Math.max(canonicalGrams, Math.round((high ?? grams) * scale));
      } else {
        low = canonicalGrams;
        high = canonicalGrams;
      }
      grams = canonicalGrams;
    }
  }

  const factor = grams / 100;

  const result = {
    item: portionItem.item,
    count: portionItem.count,
    grams,
    low,
    high,
    kcal: Math.round(factor * per100g.kcal),
    protein: round1(factor * per100g.protein),
    carbs: round1(factor * per100g.carbs),
    fat: round1(factor * per100g.fat),
    per100g,
    confidence: combineConfidence(findConfidence, portionItem.confidence),
    nutritionSource,
  };
  if (labelPos) {
    result.labelPos = labelPos;
  }
  return result;
}

/**
 * Calculates item-level nutrition and meal totals from validated PORTION items
 * and FIND items (used to take the lower confidence of both stages).
 * @param {Array<object>} portionItems
 * @param {Array<{ item: string, count: number, confidence: 'high' | 'medium' | 'low' }>} findItems
 * @param {{ dishCatalog?: ReturnType<typeof getDefaultDishCatalog> }} [options]
 */
export function calculateMealNutrition(portionItems, findItems = [], options = {}) {
  const dishCatalog = options.dishCatalog ?? getDefaultDishCatalog();
  const findConfidenceByName = new Map();
  const findLabelPosByName = new Map();
  for (const found of findItems) {
    const key = found.item.trim().toLowerCase();
    const existing = findConfidenceByName.get(key);
    findConfidenceByName.set(key, combineConfidence(existing, found.confidence));
    if (found.labelPos && !findLabelPosByName.has(key)) {
      findLabelPosByName.set(key, found.labelPos);
    }
  }

  const items = portionItems.map((portionItem) => {
    const key = portionItem.item.trim().toLowerCase();
    const findConfidence = findConfidenceByName.get(key);
    const labelPos = findLabelPosByName.get(key);
    return calculateItemNutrition(portionItem, findConfidence, dishCatalog, labelPos);
  });

  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;

  for (const entry of items) {
    totalKcal += entry.kcal;
    totalProtein += entry.protein;
    totalCarbs += entry.carbs;
    totalFat += entry.fat;
  }

  return {
    items,
    totals: {
      kcal: Math.round(totalKcal),
      protein: round1(totalProtein),
      carbs: round1(totalCarbs),
      fat: round1(totalFat),
    },
  };
}

function getUnitStep(unit) {
  if (isCountableUnit(unit)) {
    return 1;
  }
  return 0.5;
}

function getMinQuantity(unit) {
  if (isCountableUnit(unit)) {
    return 1;
  }
  return 0.5;
}

function getMaxQuantityForDish(dishName, unit, dishCatalog) {
  const spec = lookupDishPortionSpec(dishName, dishCatalog);
  if (spec && Number.isFinite(spec.maxPerMeal) && spec.maxPerMeal > 0) {
    return spec.maxPerMeal;
  }
  if (isCountableUnit(unit)) {
    return 4;
  }
  if (unit === 'tablespoon') {
    return 2;
  }
  return 2;
}

function recomputePlanItem(entry) {
  const factor = entry.grams / 100;
  entry.kcal = Math.round(factor * entry.per100g.kcal);
  entry.protein = round1(factor * entry.per100g.protein);
  entry.carbs = round1(factor * entry.per100g.carbs);
  entry.fat = round1(factor * entry.per100g.fat);
}

function sumMealKcal(mealItems) {
  let sum = 0;
  for (const item of mealItems) {
    sum += item.kcal;
  }
  return sum;
}

function stepItemQuantity(entry, direction, dishCatalog) {
  const step = getUnitStep(entry.unit);
  const minQty = getMinQuantity(entry.unit);
  const maxQty = getMaxQuantityForDish(entry.dish ?? entry.name, entry.unit, dishCatalog);
  const gramsPerUnit = entry.grams / entry.quantity;

  const nextQty = Math.round((entry.quantity + direction * step) * 10) / 10;
  if (nextQty < minQty || nextQty > maxQty) {
    return false;
  }

  const nextGrams = Math.round(nextQty * gramsPerUnit);
  if (nextGrams < 1 || nextGrams > 600) {
    return false;
  }

  if (direction > 0 && entry.isCappedSpread && nextGrams > MAX_SPREAD_GRAMS) {
    return false;
  }

  entry.quantity = nextQty;
  entry.grams = nextGrams;
  recomputePlanItem(entry);
  return true;
}

/**
 * Computes deterministic nutrition for a validated day plan, checks per-meal minimums,
 * per-dish max_per_meal limits, and MEAL_MAX_SHARE caps, scales mess-only portions in
 * sensible steps (never scaling butter/jam/pickle/peanut butter > 40 g), leaves optional
 * canteenAddOns out of mealTotals/totals/scaling/offTarget, and flags offTarget (> 10%).
 * @param {ReturnType<import('./validate.js').validatePlanOutput>} validatedPlan
 * @param {ReturnType<import('./validate.js').validatePlanRequest>} requestPayload
 * @param {{ dishCatalog?: ReturnType<typeof getDefaultDishCatalog> }} [options]
 */
export function calculateDayPlan(validatedPlan, requestPayload, options = {}) {
  const dishCatalog = options.dishCatalog ?? getDefaultDishCatalog();

  const meals = {};
  for (const mealType of MEAL_TYPES) {
    meals[mealType] = validatedPlan.meals[mealType].map((rawItem) => {
      const { per100g, nutritionSource } = resolvePer100g(rawItem, dishCatalog);
      const spec = lookupDishPortionSpec(rawItem.dish, dishCatalog);
      const maxQty = getMaxQuantityForDish(rawItem.dish, rawItem.unit, dishCatalog);
      const quantity = Math.min(rawItem.quantity, maxQty);
      const grams =
        spec && isCountableUnit(spec.unit) && rawItem.unit === spec.unit
          ? Math.round(quantity * spec.gramsPerUnit)
          : quantity !== rawItem.quantity && rawItem.quantity > 0
            ? Math.round((rawItem.grams / rawItem.quantity) * quantity)
            : rawItem.grams;

      const entry = {
        dish: rawItem.dish,
        quantity,
        unit: rawItem.unit,
        grams,
        kcal: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        per100g,
        nutritionSource,
        isCappedSpread: isCappedSpreadOrPickle(rawItem.dish),
      };
      recomputePlanItem(entry);
      return entry;
    });
  }

  const canteenAddOns = validatedPlan.canteenAddOns.map((rawAddon) => {
    const { per100g, nutritionSource } = resolvePer100g(rawAddon, dishCatalog);
    const spec = lookupDishPortionSpec(rawAddon.name, dishCatalog);
    const grams =
      spec && isCountableUnit(spec.unit) && rawAddon.unit === spec.unit
        ? Math.round(rawAddon.quantity * spec.gramsPerUnit)
        : rawAddon.grams;
    const entry = {
      name: rawAddon.name,
      meal: rawAddon.meal,
      quantity: rawAddon.quantity,
      unit: rawAddon.unit,
      grams,
      kcal: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      per100g,
      priceRupees: rawAddon.priceRupees,
      nutritionSource,
      isCappedSpread: isCappedSpreadOrPickle(rawAddon.name),
    };
    recomputePlanItem(entry);
    return entry;
  });

  // Determine which mess meals have items (canteenAddOns are optional and excluded from targets/scaling).
  const activeMeals = MEAL_TYPES.filter((m) => meals[m].length > 0);
  const rawMinSum = activeMeals.reduce((acc, m) => acc + requestPayload.mealMinKcal[m], 0);
  const minScale =
    rawMinSum > requestPayload.targets.kcal && rawMinSum > 0
      ? requestPayload.targets.kcal / rawMinSum
      : 1;

  const effectiveMin = {};
  const mealCap = {};
  const mealTarget = {};
  const activeShareSum = activeMeals.reduce((acc, m) => acc + MEAL_SHARES[m], 0) || 1;
  for (const mealType of MEAL_TYPES) {
    mealCap[mealType] = Math.round(requestPayload.targets.kcal * MEAL_MAX_SHARE[mealType]);
    if (!activeMeals.includes(mealType)) {
      effectiveMin[mealType] = 0;
      mealTarget[mealType] = 0;
    } else {
      effectiveMin[mealType] = Math.min(
        mealCap[mealType],
        Math.floor(requestPayload.mealMinKcal[mealType] * minScale)
      );
      const normalizedShare = MEAL_SHARES[mealType] / activeShareSum;
      mealTarget[mealType] = Math.min(
        mealCap[mealType],
        Math.max(
          effectiveMin[mealType],
          Math.round(requestPayload.targets.kcal * normalizedShare)
        )
      );
    }
  }

  // Step 1: Ensure every active mess meal meets its minimum kcal whenever possible (without exceeding mealCap or max_per_meal).
  for (const mealType of activeMeals) {
    const candidates = meals[mealType].filter(
      (item) => !item.isCappedSpread && item.per100g.kcal > 0
    );

    for (let iter = 0; iter < 24; iter += 1) {
      if (sumMealKcal(meals[mealType]) >= effectiveMin[mealType]) {
        break;
      }
      let scaled = false;
      const sorted = [...candidates].sort((a, b) => b.per100g.kcal - a.per100g.kcal);
      for (const candidate of sorted) {
        const prevQty = candidate.quantity;
        const prevGrams = candidate.grams;
        if (!stepItemQuantity(candidate, 1, dishCatalog)) {
          continue;
        }
        if (sumMealKcal(meals[mealType]) > mealCap[mealType]) {
          candidate.quantity = prevQty;
          candidate.grams = prevGrams;
          recomputePlanItem(candidate);
          continue;
        }
        scaled = true;
        break;
      }
      if (!scaled) {
        break;
      }
    }
  }

  // Step 2: Balance mess-only calories toward targets.kcal while respecting meal minimums, mealCap, max_per_meal, and 40 g spread caps.
  const currentTotalKcal = () =>
    MEAL_TYPES.reduce((sum, m) => sum + sumMealKcal(meals[m]), 0);

  // First trim any meal exceeding its MEAL_MAX_SHARE cap.
  for (const mealType of activeMeals) {
    for (let iter = 0; iter < 24; iter += 1) {
      if (sumMealKcal(meals[mealType]) <= mealCap[mealType]) {
        break;
      }
      let trimmed = false;
      const candidates = meals[mealType]
        .filter((item) => item.per100g.kcal > 0)
        .sort((a, b) => b.kcal - a.kcal);
      for (const candidate of candidates) {
        if (stepItemQuantity(candidate, -1, dishCatalog)) {
          trimmed = true;
          break;
        }
      }
      if (!trimmed) {
        break;
      }
    }
  }

  for (let iter = 0; iter < 48; iter += 1) {
    const total = currentTotalKcal();
    const diff = total - requestPayload.targets.kcal;
    const diffRatio = diff / requestPayload.targets.kcal;
    if (Math.abs(diffRatio) <= 0.08) {
      break;
    }

    const currentAbsError = Math.abs(diff);
    let changed = false;

    if (diff < 0) {
      // Scale up the active meal most below its mealTarget without exceeding mealCap.
      const orderedMeals = [...activeMeals].sort((a, b) => {
        const deficitA = mealTarget[a] - sumMealKcal(meals[a]);
        const deficitB = mealTarget[b] - sumMealKcal(meals[b]);
        return deficitB - deficitA;
      });
      for (const mealType of orderedMeals) {
        if (sumMealKcal(meals[mealType]) >= mealCap[mealType]) {
          continue;
        }
        const candidates = meals[mealType]
          .filter((item) => !item.isCappedSpread && item.per100g.kcal > 0)
          .sort((a, b) => b.per100g.kcal - a.per100g.kcal);
        for (const candidate of candidates) {
          const prevQty = candidate.quantity;
          const prevGrams = candidate.grams;
          if (!stepItemQuantity(candidate, 1, dishCatalog)) {
            continue;
          }
          const nextMealKcal = sumMealKcal(meals[mealType]);
          const nextAbsError = Math.abs(currentTotalKcal() - requestPayload.targets.kcal);
          if (nextMealKcal > mealCap[mealType] || nextAbsError >= currentAbsError) {
            candidate.quantity = prevQty;
            candidate.grams = prevGrams;
            recomputePlanItem(candidate);
            continue;
          }
          changed = true;
          break;
        }
        if (changed) {
          break;
        }
      }
    } else {
      // Scale down the active meal most above its mealTarget without dropping below effectiveMin.
      const orderedMeals = [...activeMeals].sort((a, b) => {
        const surplusA = sumMealKcal(meals[a]) - mealTarget[a];
        const surplusB = sumMealKcal(meals[b]) - mealTarget[b];
        return surplusB - surplusA;
      });
      for (const mealType of orderedMeals) {
        const mealKcal = sumMealKcal(meals[mealType]);
        if (mealKcal <= effectiveMin[mealType]) {
          continue;
        }
        const candidates = meals[mealType]
          .filter((item) => item.per100g.kcal > 0)
          .sort((a, b) => b.kcal - a.kcal);
        for (const candidate of candidates) {
          const prevQty = candidate.quantity;
          const prevGrams = candidate.grams;
          if (!stepItemQuantity(candidate, -1, dishCatalog)) {
            continue;
          }
          const nextMealKcal = sumMealKcal(meals[mealType]);
          const nextAbsError = Math.abs(currentTotalKcal() - requestPayload.targets.kcal);
          if (nextMealKcal < effectiveMin[mealType] || nextAbsError >= currentAbsError) {
            candidate.quantity = prevQty;
            candidate.grams = prevGrams;
            recomputePlanItem(candidate);
            continue;
          }
          changed = true;
          break;
        }
        if (changed) {
          break;
        }
      }
    }

    if (!changed) {
      break;
    }
  }

  // Strip internal helper flag and compute final mess-only mealTotals + totals.
  const finalMeals = {};
  const mealTotals = {};
  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;

  for (const mealType of MEAL_TYPES) {
    finalMeals[mealType] = meals[mealType].map(({ isCappedSpread: _flag, ...rest }) => rest);

    let mKcal = 0;
    let mProtein = 0;
    let mCarbs = 0;
    let mFat = 0;

    for (const item of finalMeals[mealType]) {
      mKcal += item.kcal;
      mProtein += item.protein;
      mCarbs += item.carbs;
      mFat += item.fat;
    }

    mealTotals[mealType] = {
      kcal: Math.round(mKcal),
      protein: round1(mProtein),
      carbs: round1(mCarbs),
      fat: round1(mFat),
    };

    totalKcal += mealTotals[mealType].kcal;
    totalProtein += mealTotals[mealType].protein;
    totalCarbs += mealTotals[mealType].carbs;
    totalFat += mealTotals[mealType].fat;
  }

  const finalAddOns = canteenAddOns.map(({ isCappedSpread: _flag, ...rest }) => rest);
  const totals = {
    kcal: Math.round(totalKcal),
    protein: round1(totalProtein),
    carbs: round1(totalCarbs),
    fat: round1(totalFat),
  };
  const offTarget =
    Math.abs(totals.kcal - requestPayload.targets.kcal) / requestPayload.targets.kcal > 0.1;

  return {
    meals: finalMeals,
    canteenAddOns: finalAddOns,
    totals,
    mealTotals,
    offTarget,
  };
}
