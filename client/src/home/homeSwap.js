import { cleanDishName } from "../lib/allergens.js";
import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { calculateMealTotals } from "../lib/nutrition.js";
import {
  clampItemToMealLimit,
  getCanonicalDishUnit,
  getMaxMealGrams,
  normalizeItemUnitAndAmount,
  repairImpossibleItemAmount,
  resolveItemGrams
} from "../../../data/portionLimits.js";
import {
  computeDishNutrition,
  formatFractionNumber,
  formatStoryPortion,
  lookupDishPortion,
  MEAL_MAX_SHARE,
  round1
} from "../lib/portions.js";
import {
  DEVANAGARI_RE,
  PROTEIN_CORE_RE,
  STAPLE_CARB_RE,
  applyNbspToUnits,
  getDishName,
  getMinUnit,
  getNumericQuantity,
  getStepUnit,
  isWholeUnit,
  normalizeUnit,
  scalePlanItem
} from "./homeLogic.js";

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
  const working = safeCurrent.map((rawItem) => {
    const repaired = repairImpossibleItemAmount(rawItem).item;
    const unitNorm = normalizeItemUnitAndAmount(repaired, { isMealItem: false, onlyIfHasUnit: true }).item;
    const clamped = clampItemToMealLimit(unitNorm).item;
    const name = getDishName(clamped);
    const clean = cleanDishName(name);
    const rawQty = getNumericQuantity(repaired);
    oldQuantities[clean] = round1(rawQty);
    return clamped;
  });

  const oldMealKcal = calculateMealTotals(working).kcal;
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
    const stepped = scalePlanItem(existing, round1(getNumericQuantity(existing) + step));
    const maxGrams = getMaxMealGrams(getDishName(existing));
    addedItem = resolveItemGrams(stepped) > maxGrams ? clampItemToMealLimit(stepped).item : stepped;
    addedQty = getNumericQuantity(addedItem);
    working[existingIdx] = addedItem;
  } else {
    const spec = lookupDishPortion(addedName);
    addedUnit = normalizeUnit(getCanonicalDishUnit(addedName, spec?.unit || ""));
    const defaultStartQty = addedUnit === "grams" || addedUnit === "ml" ? 150 : addedUnit === "katori" ? 0.5 : 1;
    const computed = computeDishNutrition(addedName, defaultStartQty, addedUnit);
    addedItem = clampItemToMealLimit({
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
    }).item;
    addedUnit = normalizeUnit(addedItem.unit);
    addedQty = getNumericQuantity(addedItem);
    working.push(addedItem);
  }

  const getCurrentKcal = () => calculateMealTotals(working).kcal;
  const addedIsCarb = STAPLE_CARB_RE.test(addedName);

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
