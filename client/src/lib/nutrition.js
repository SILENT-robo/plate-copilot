import { classifyPortionType, getPortionStepGrams, round1 } from "./portions.js";

/**
 * Normalize an analyzed item from /api/analyze so it preserves base values
 * for deterministic gram stepping (including down to 0 and back up).
 * @param {object} rawItem
 * @param {string} [id]
 * @returns {object}
 */
export function normalizeAnalyzedItem(rawItem, id) {
  const portionType = classifyPortionType(rawItem);
  const grams = typeof rawItem.grams === "number" && Number.isFinite(rawItem.grams) ? rawItem.grams : 0;
  const count = typeof rawItem.count === "number" && Number.isFinite(rawItem.count) ? rawItem.count : 1;
  const gramsPerPiece =
    portionType === "countable"
      ? count > 0 && grams > 0
        ? round1(grams / count)
        : 30
      : null;

  return {
    id: id || rawItem.id,
    item: String(rawItem.item || "Food item").trim(),
    count,
    grams,
    low: typeof rawItem.low === "number" ? rawItem.low : grams,
    high: typeof rawItem.high === "number" ? rawItem.high : grams,
    baseGrams: grams,
    baseLow: typeof rawItem.low === "number" ? rawItem.low : grams,
    baseHigh: typeof rawItem.high === "number" ? rawItem.high : grams,
    kcal: typeof rawItem.kcal === "number" ? rawItem.kcal : null,
    protein: typeof rawItem.protein === "number" ? rawItem.protein : null,
    carbs: typeof rawItem.carbs === "number" ? rawItem.carbs : null,
    fat: typeof rawItem.fat === "number" ? rawItem.fat : null,
    per100g: rawItem.per100g ? { ...rawItem.per100g } : null,
    confidence: rawItem.confidence || "medium",
    nutritionSource: rawItem.nutritionSource || "gemini-estimate",
    portionType,
    gramsPerPiece
  };
}

/**
 * Create a manually added item. Blank kcal/protein strictly remain null.
 * @param {{ id?: string, name: string, amountText: string, kcal: number | null, protein: number | null }} input
 * @returns {object}
 */
export function createManualItem({ id, name, amountText, kcal, protein }) {
  return {
    id,
    item: String(name || "").trim(),
    manualAmountText: String(amountText || "").trim() || "1 serving",
    count: 1,
    grams: null,
    low: null,
    high: null,
    kcal: typeof kcal === "number" && Number.isFinite(kcal) ? Math.round(kcal) : null,
    protein: typeof protein === "number" && Number.isFinite(protein) ? round1(protein) : null,
    carbs: null,
    fat: null,
    per100g: null,
    confidence: "high",
    nutritionSource: "user-entry",
    portionType: "custom",
    gramsPerPiece: null
  };
}

/**
 * Recalculate item nutrition and bounds for a new gram value.
 * Never allows grams below 0.
 * @param {object} item
 * @param {number} nextGrams
 * @returns {object}
 */
export function recalculateItemFromGrams(item, nextGrams) {
  const grams = Math.max(0, round1(nextGrams));
  const portionType = classifyPortionType(item);
  const step = getPortionStepGrams(item);

  const count =
    portionType === "countable" && step > 0
      ? Math.max(0, Math.round(grams / step))
      : item.count;

  const baseGrams = typeof item.baseGrams === "number" && item.baseGrams > 0 ? item.baseGrams : item.grams;
  const baseLow = typeof item.baseLow === "number" ? item.baseLow : item.low;
  const baseHigh = typeof item.baseHigh === "number" ? item.baseHigh : item.high;

  let low = grams;
  let high = grams;
  if (grams === 0) {
    low = 0;
    high = 0;
  } else if (typeof baseGrams === "number" && baseGrams > 0 && typeof baseLow === "number" && typeof baseHigh === "number") {
    const scale = grams / baseGrams;
    low = Math.min(Math.round(grams), Math.round(baseLow * scale));
    high = Math.max(Math.round(grams), Math.round(baseHigh * scale));
  }

  const per100g = item.per100g;
  if (!per100g) {
    return { ...item, grams, count, low, high };
  }

  return {
    ...item,
    grams,
    count,
    low,
    high,
    kcal: typeof per100g.kcal === "number" ? Math.round((grams * per100g.kcal) / 100) : item.kcal,
    protein: typeof per100g.protein === "number" ? round1((grams * per100g.protein) / 100) : item.protein,
    carbs: typeof per100g.carbs === "number" ? round1((grams * per100g.carbs) / 100) : item.carbs,
    fat: typeof per100g.fat === "number" ? round1((grams * per100g.fat) / 100) : item.fat
  };
}

/**
 * Step an item's portion up (+1) or down (-1) by its natural unit step.
 * @param {object} item
 * @param {1 | -1} direction
 * @returns {object}
 */
export function stepItemPortion(item, direction) {
  if (!item || typeof item.grams !== "number") return item;
  const step = getPortionStepGrams(item);
  if (step <= 0) return item;
  const nextGrams = Math.max(0, round1(item.grams + direction * step));
  return recalculateItemFromGrams(item, nextGrams);
}

/**
 * Deterministically compute meal totals.
 * Items with null kcal or protein are never invented/coerced to 0;
 * instead they are tracked in uncountedCount.
 * @param {Array<object>} items
 * @returns {{ kcal: number, protein: number, carbs: number, fat: number, uncountedCount: number }}
 */
export function calculateMealTotals(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return { kcal: 0, protein: 0, carbs: 0, fat: 0, uncountedCount: 0 };
  }

  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  let uncountedCount = 0;

  for (const item of items) {
    if (!item || typeof item !== "object") continue;

    const hasKcal = typeof item.kcal === "number" && Number.isFinite(item.kcal);
    const hasProtein = typeof item.protein === "number" && Number.isFinite(item.protein);
    const hasCarbs = typeof item.carbs === "number" && Number.isFinite(item.carbs);
    const hasFat = typeof item.fat === "number" && Number.isFinite(item.fat);

    if (hasKcal) kcal += item.kcal;
    if (hasProtein) protein += item.protein;
    if (hasCarbs) carbs += item.carbs;
    if (hasFat) fat += item.fat;

    if (!hasKcal || !hasProtein) {
      uncountedCount += 1;
    }
  }

  return {
    kcal: Math.round(kcal),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat),
    uncountedCount
  };
}

/**
 * Format the uncounted items notice, or empty string when all items are counted.
 * @param {number} uncountedCount
 * @returns {string}
 */
export function formatUncountedNotice(uncountedCount) {
  if (!Number.isFinite(uncountedCount) || uncountedCount <= 0) return "";
  return uncountedCount === 1 ? "1 item not counted" : `${uncountedCount} items not counted`;
}
