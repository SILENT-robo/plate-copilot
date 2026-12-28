/**
 * Deterministic nutrition calculation module.
 * Plain code computes kcal, macros, totals, and final confidence.
 */

export const NUTRITION_SOURCE = 'gemini-estimate';

const CONFIDENCE_RANK = {
  low: 0,
  medium: 1,
  high: 2,
};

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
 * Single seam for resolving an item's per-100g nutrition values.
 * Phase 2 can plug a curated Indian mess nutrition table lookup here.
 * @param {{
 *   item: string,
 *   kcalPer100g: number,
 *   proteinPer100g: number,
 *   carbsPer100g: number,
 *   fatPer100g: number
 * }} portionItem
 */
export function resolvePer100g(portionItem) {
  return {
    per100g: {
      kcal: Math.round(portionItem.kcalPer100g),
      protein: round1(portionItem.proteinPer100g),
      carbs: round1(portionItem.carbsPer100g),
      fat: round1(portionItem.fatPer100g),
    },
    nutritionSource: NUTRITION_SOURCE,
  };
}

/**
 * Calculates final nutrition fields for a single validated portion item.
 * @param {object} portionItem
 * @param {'high' | 'medium' | 'low' | undefined} findConfidence
 */
export function calculateItemNutrition(portionItem, findConfidence) {
  const { per100g, nutritionSource } = resolvePer100g(portionItem);
  const factor = portionItem.grams / 100;

  return {
    item: portionItem.item,
    count: portionItem.count,
    grams: portionItem.grams,
    low: portionItem.low,
    high: portionItem.high,
    kcal: Math.round(factor * per100g.kcal),
    protein: round1(factor * per100g.protein),
    carbs: round1(factor * per100g.carbs),
    fat: round1(factor * per100g.fat),
    per100g,
    confidence: combineConfidence(findConfidence, portionItem.confidence),
    nutritionSource,
  };
}

/**
 * Calculates item-level nutrition and meal totals from validated PORTION items
 * and FIND items (used to take the lower confidence of both stages).
 * @param {Array<object>} portionItems
 * @param {Array<{ item: string, count: number, confidence: 'high' | 'medium' | 'low' }>} findItems
 */
export function calculateMealNutrition(portionItems, findItems = []) {
  const findConfidenceByName = new Map();
  for (const found of findItems) {
    const key = found.item.trim().toLowerCase();
    const existing = findConfidenceByName.get(key);
    findConfidenceByName.set(key, combineConfidence(existing, found.confidence));
  }

  const items = portionItems.map((portionItem) => {
    const key = portionItem.item.trim().toLowerCase();
    const findConfidence = findConfidenceByName.get(key);
    return calculateItemNutrition(portionItem, findConfidence);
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
