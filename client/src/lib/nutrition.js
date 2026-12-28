import {
  CUP_GRAMS,
  GLASS_GRAMS,
  HANDFUL_GRAMS,
  KATORI_GRAMS,
  MAX_ITEM_GRAMS,
  TBSP_GRAMS,
  classifyPortionType,
  getNextSteppedGrams,
  getPortionStepGrams,
  lookupDishPortion,
  normalizeUnitString,
  round1
} from "./portions.js";

function portionTypeToUnit(portionType) {
  switch (portionType) {
    case "katori":
      return "katori";
    case "cup":
      return "cup";
    case "glass":
      return "glass";
    case "tbsp":
      return "tablespoon";
    case "handful":
      return "handful";
    case "grams":
      return "grams";
    default:
      return "";
  }
}

/**
 * Ensure a food name starts with a capital letter.
 * @param {string} name
 * @returns {string}
 */
export function capitalizeFoodName(name) {
  const trimmed = String(name || "").trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Format an integer with comma thousands separators (e.g. 1,147).
 * @param {number} value
 * @returns {string}
 */
export function formatNumber(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0";
  return Math.round(value).toLocaleString("en-US");
}

/**
 * Map internal nutritionSource enum to human-readable label.
 * @param {string} nutritionSource
 * @returns {string}
 */
export function formatNutritionSource(nutritionSource) {
  switch (nutritionSource) {
    case "from-packet":
      return "From the packet";
    case "typical-value":
      return "Typical value";
    case "open-food-facts":
      return "Open Food Facts";
    case "user-entry":
      return "Added by you";
    case "gemini-estimate":
    default:
      return "Gemini estimate";
  }
}

/**
 * Normalize an analyzed item from /api/analyze so it preserves base values
 * for deterministic gram stepping (including down to 0 and back up).
 * @param {object} rawItem
 * @param {string} [id]
 * @returns {object}
 */
export function normalizeAnalyzedItem(rawItem, id) {
  const isPendingLookup = rawItem.lookupStatus === "loading" || rawItem.lookupStatus === "failed";
  const normalizedName = capitalizeFoodName(rawItem.item || "Food item");
  const normalizedInput = { ...rawItem, item: normalizedName };
  const explicitUnit = normalizeUnitString(rawItem.unit);
  const portionType = classifyPortionType({ ...normalizedInput, unit: explicitUnit || undefined });
  const spec = lookupDishPortion(normalizedName);
  // Preserve explicit unit (e.g. packet, bottle, ml, slice, pieces) instead of letting mess spec overwrite it!
  const resolvedUnit =
    explicitUnit || spec?.unit || portionTypeToUnit(portionType) || undefined;
  const grams = typeof rawItem.grams === "number" && Number.isFinite(rawItem.grams) ? rawItem.grams : isPendingLookup ? null : 0;
  const count = typeof rawItem.count === "number" && Number.isFinite(rawItem.count) ? rawItem.count : 1;
  const quantity =
    resolvedUnit === "grams" && grams > 0
      ? round1(grams)
      : typeof rawItem.quantity === "number" && Number.isFinite(rawItem.quantity) && rawItem.quantity > 0
        ? rawItem.quantity
        : undefined;
  const isStepUnit = ["countable", "packet", "small_packet", "bottle", "can", "bar", "scoop", "slice"].includes(portionType);
  const unitCount = quantity !== undefined ? quantity : count;
  const gramsPerPiece = isStepUnit
    ? typeof rawItem.gramsPerPiece === "number" && rawItem.gramsPerPiece > 0
      ? rawItem.gramsPerPiece
      : typeof rawItem.packGrams === "number" && rawItem.packGrams > 0 && ["packet", "small_packet", "bottle", "can", "bar"].includes(portionType)
        ? rawItem.packGrams
        : typeof rawItem.gramsPerUnit === "number" && rawItem.gramsPerUnit > 0
          ? rawItem.gramsPerUnit
          : unitCount > 0 && grams > 0
            ? round1(grams / unitCount)
            : 30
    : null;

  const followUp = {};
  for (const k of ["twoCallsDisagree", "menuDisagrees", "notSure", "dishQuestionResolved", "prepResolved", "prepUnspecified", "prepUnresolved", "fromPhoto"]) {
    if (typeof rawItem[k] === "boolean") followUp[k] = rawItem[k];
  }
  for (const k of ["appearance", "otherCallName", "menuCandidate", "prepGroup", "prepChoiceId"]) {
    if (typeof rawItem[k] === "string" && rawItem[k].trim()) followUp[k] = rawItem[k].trim();
  }

  return {
    id: id || rawItem.id,
    item: normalizedName,
    count,
    ...(resolvedUnit ? { unit: resolvedUnit } : {}),
    ...(quantity !== undefined ? { quantity } : {}),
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
    nutritionSource: rawItem.nutritionSource || (isPendingLookup ? null : "gemini-estimate"),
    portionType,
    gramsPerPiece,
    ...(isPendingLookup ? { lookupStatus: rawItem.lookupStatus } : {}),
    ...(typeof rawItem.lookupError === "string" && rawItem.lookupError ? { lookupError: rawItem.lookupError } : {}),
    ...(typeof rawItem.lookupQuery === "string" && rawItem.lookupQuery ? { lookupQuery: rawItem.lookupQuery } : {}),
    ...(typeof rawItem.lookupQuantity === "number" && Number.isFinite(rawItem.lookupQuantity) ? { lookupQuantity: rawItem.lookupQuantity } : {}),
    ...(typeof rawItem.lookupUnit === "string" && rawItem.lookupUnit ? { lookupUnit: rawItem.lookupUnit } : {}),
    ...(rawItem.productId ? { productId: rawItem.productId } : {}),
    ...(rawItem.brand ? { brand: rawItem.brand } : {}),
    ...(rawItem.form ? { form: rawItem.form } : {}),
    ...(rawItem.displayName ? { displayName: rawItem.displayName } : {}),
    ...(rawItem.category ? { category: rawItem.category } : {}),
    ...(rawItem.barcode ? { barcode: rawItem.barcode } : {}),
    ...(typeof rawItem.gramsPerUnit === "number" && Number.isFinite(rawItem.gramsPerUnit) ? { gramsPerUnit: rawItem.gramsPerUnit } : {}),
    ...(typeof rawItem.packGrams === "number" && Number.isFinite(rawItem.packGrams) ? { packGrams: rawItem.packGrams } : {}),
    ...(Array.isArray(rawItem.packSizesG) ? { packSizesG: [...rawItem.packSizesG] } : {}),
    ...(Array.isArray(rawItem.allergens) ? { allergens: [...rawItem.allergens] } : {}),
    ...(typeof rawItem.allergensKnown === "boolean" ? { allergensKnown: rawItem.allergensKnown } : {}),
    ...(typeof rawItem.isPackaged === "boolean" ? { isPackaged: rawItem.isPackaged } : {}),
    ...(typeof rawItem.needsBrandChoice === "boolean" ? { needsBrandChoice: rawItem.needsBrandChoice } : {}),
    ...(typeof rawItem.brandResolved === "boolean" ? { brandResolved: rawItem.brandResolved } : {}),
    ...(Array.isArray(rawItem.brandCandidates) ? { brandCandidates: rawItem.brandCandidates } : {}),
    ...(Array.isArray(rawItem.alternatives) && rawItem.alternatives.length > 0 ? { alternatives: rawItem.alternatives.slice(0, 3) } : {}),
    ...followUp,
    ...(rawItem.shapeRecipe && typeof rawItem.shapeRecipe === "object" ? { shapeRecipe: rawItem.shapeRecipe } : {})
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
    item: capitalizeFoodName(name),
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
 * Map a /api/foods search match to a logged item with deterministic typical-value nutrition.
 * @param {object} match
 * @param {string} [id]
 * @returns {object}
 */
export function createItemFromFoodMatch(match, id) {
  const dishName = capitalizeFoodName(match?.dish || "Food item");
  const grams = typeof match?.defaultGrams === "number" && match.defaultGrams > 0 ? match.defaultGrams : 100;
  const per100g = match?.per100g ? { ...match.per100g } : null;
  const portionType = classifyPortionType({ item: dishName, count: 1, grams });
  const gramsPerPiece = portionType === "countable" ? grams : null;

  return {
    id,
    item: dishName,
    count: 1,
    grams,
    low: grams,
    high: grams,
    baseGrams: grams,
    baseLow: grams,
    baseHigh: grams,
    kcal: per100g && typeof per100g.kcal === "number" ? Math.round((grams * per100g.kcal) / 100) : null,
    protein: per100g && typeof per100g.protein === "number" ? round1((grams * per100g.protein) / 100) : null,
    carbs: per100g && typeof per100g.carbs === "number" ? round1((grams * per100g.carbs) / 100) : null,
    fat: per100g && typeof per100g.fat === "number" ? round1((grams * per100g.fat) / 100) : null,
    per100g,
    confidence: "high",
    nutritionSource: "typical-value",
    portionType,
    gramsPerPiece
  };
}

/**
 * Update an existing meal item using a selected /api/foods match while keeping its current portion if known.
 * @param {object} item
 * @param {object} match
 * @returns {object}
 */
export function applyFoodMatchToItem(item, match) {
  const dishName = capitalizeFoodName(match?.dish || item?.item || "Food item");
  const per100g = match?.per100g ? { ...match.per100g } : null;
  const hasGrams = typeof item?.grams === "number" && Number.isFinite(item.grams) && item.grams > 0;
  const grams = hasGrams
    ? item.grams
    : typeof match?.defaultGrams === "number" && match.defaultGrams > 0
      ? match.defaultGrams
      : 100;
  const portionType = classifyPortionType({ item: dishName, count: item?.count || 1, grams });
  const gramsPerPiece =
    portionType === "countable"
      ? item?.gramsPerPiece || (typeof match?.defaultGrams === "number" && match.defaultGrams > 0 ? match.defaultGrams : 30)
      : null;

  const updated = {
    ...item,
    item: dishName,
    grams,
    low: hasGrams ? item.low : grams,
    high: hasGrams ? item.high : grams,
    baseGrams: hasGrams ? item.baseGrams || grams : grams,
    baseLow: hasGrams ? item.baseLow || grams : grams,
    baseHigh: hasGrams ? item.baseHigh || grams : grams,
    per100g,
    nutritionSource: "typical-value",
    portionType,
    gramsPerPiece
  };

  return recalculateItemFromGrams(updated, grams);
}

/**
 * Recalculate item nutrition and bounds for a new gram value.
 * Never allows grams below 0.
 * @param {object} item
 * @param {number} nextGrams
 * @returns {object}
 */
export function recalculateItemFromGrams(item, nextGrams) {
  const grams = Math.min(MAX_ITEM_GRAMS, Math.max(0, round1(nextGrams)));
  const portionType = classifyPortionType(item);
  const step = getPortionStepGrams(item);

  const isWholeStepType = ["countable", "packet", "small_packet", "bottle", "can", "bar", "scoop", "slice"].includes(portionType);
  const count =
    isWholeStepType && step > 0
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

  const normalizedUnit = normalizeUnitString(item.unit);
  const syncQty =
    typeof item.quantity === "number" ||
    normalizedUnit === "grams" ||
    portionType === "grams" ||
    portionType === "ml" ||
    (isWholeStepType && step > 0);
  const quantity = syncQty
    ? portionType === "grams" || normalizedUnit === "grams"
      ? grams
      : portionType === "ml"
        ? grams
        : isWholeStepType && step > 0
          ? count
          : portionType === "katori"
            ? round1(grams / KATORI_GRAMS)
            : portionType === "cup"
              ? round1(grams / CUP_GRAMS)
              : portionType === "glass"
                ? round1(grams / GLASS_GRAMS)
                : portionType === "tbsp"
                  ? round1(grams / TBSP_GRAMS)
                  : portionType === "handful"
                    ? Math.max(0, Math.round(grams / HANDFUL_GRAMS))
                    : step > 0
                      ? Math.max(0, Math.round((grams / (step * 2)) * 2) / 2)
                      : item.quantity
    : undefined;

  const per100g = item.per100g;
  if (!per100g) {
    return { ...item, grams, count, ...(quantity !== undefined ? { quantity } : {}), low, high };
  }

  return {
    ...item,
    grams,
    count,
    ...(quantity !== undefined ? { quantity } : {}),
    low,
    high,
    kcal: typeof per100g.kcal === "number" ? Math.round((grams * per100g.kcal) / 100) : item.kcal,
    protein: typeof per100g.protein === "number" ? round1((grams * per100g.protein) / 100) : item.protein,
    carbs: typeof per100g.carbs === "number" ? round1((grams * per100g.carbs) / 100) : item.carbs,
    fat: typeof per100g.fat === "number" ? round1((grams * per100g.fat) / 100) : item.fat
  };
}

/**
 * Step an item's portion up (+1) or down (-1), snapping to the next clean half or piece first.
 * @param {object} item
 * @param {1 | -1} direction
 * @returns {object}
 */
export function stepItemPortion(item, direction) {
  if (!item || typeof item.grams !== "number") return item;
  const step = getPortionStepGrams(item);
  if (step <= 0) return item;
  const nextGrams = getNextSteppedGrams(item, direction);
  return recalculateItemFromGrams(item, nextGrams);
}

/**
 * Deterministically compute meal totals.
 * Protein, carbs, and fat are rounded to whole grams in totals.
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
      if (item.lookupStatus !== "loading" && item.lookupStatus !== "failed") {
        uncountedCount += 1;
      }
    }
  }

  return {
    kcal: Math.round(kcal),
    protein: Math.round(protein),
    carbs: Math.round(carbs),
    fat: Math.round(fat),
    uncountedCount
  };
}

/**
 * Shared remaining-amount calculation: target minus the SHOWN (rounded) amount eaten.
 * Guarantees Home, Bar, Progress, Check screen, and Report card always show the exact same number.
 * @param {number} target
 * @param {number} eaten
 * @param {{ clampZero?: boolean }} [opts]
 * @returns {number}
 */
export function computeRemainingTarget(target, eaten, { clampZero = true } = {}) {
  const safeTarget = Number.isFinite(Number(target)) ? Math.round(Number(target)) : 0;
  const safeEaten = Number.isFinite(Number(eaten)) ? Math.round(Number(eaten)) : 0;
  const diff = safeTarget - safeEaten;
  return clampZero ? Math.max(0, diff) : diff;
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
