import { findDishSpec } from "../../../data/dishesTable.js";
import { PACK_CONTAINER_UNITS, syncItemGramsAndValues } from "../../../data/packagedSizes.js";
import {
  getCanonicalDishUnit,
  isPlateUnitDish,
  normalizeItemUnitAndAmount
} from "../../../data/portionLimits.js";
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
    case "tsp":
      return "teaspoon";
    case "handful":
      return "handful";
    case "grams":
      return "grams";
    case "ml":
      return "ml";
    case "plate":
      return "plate";
    case "bowl":
      return "bowl";
    case "packet":
      return "packet";
    case "small_packet":
      return "small_packet";
    case "bottle":
      return "bottle";
    case "can":
      return "can";
    case "bar":
      return "bar";
    case "scoop":
      return "scoop";
    case "slice":
      return "slice";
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
  let workingItem = { ...rawItem, item: normalizedName };
  if (
    !isPendingLookup &&
    normalizeUnitString(workingItem.unit) === "plate" &&
    !isPlateUnitDish(normalizedName)
  ) {
    workingItem = normalizeItemUnitAndAmount(workingItem, { isMealItem: true }).item;
  }
  const normalizedInput = workingItem;
  const explicitUnit = normalizeUnitString(workingItem.unit);
  const grams = typeof workingItem.grams === "number" && Number.isFinite(workingItem.grams) ? workingItem.grams : isPendingLookup ? null : 0;
  const rawCount = typeof workingItem.count === "number" && Number.isFinite(workingItem.count) ? workingItem.count : 1;
  const provisionalUnitCount =
    typeof workingItem.quantity === "number" && Number.isFinite(workingItem.quantity) && workingItem.quantity > 0
      ? workingItem.quantity
      : rawCount;
  let effectiveUnit = explicitUnit;
  if (effectiveUnit === "small_packet") {
    const perUnit =
      typeof workingItem.packGrams === "number" && Number.isFinite(workingItem.packGrams) && workingItem.packGrams > 0
        ? workingItem.packGrams
        : (grams && provisionalUnitCount > 0 ? grams / provisionalUnitCount : 0);
    if (perUnit >= 60) {
      effectiveUnit = "packet";
    }
  }
  const portionType = classifyPortionType({ ...normalizedInput, unit: effectiveUnit || undefined });
  const spec = lookupDishPortion(normalizedName);
  // Preserve explicit unit (e.g. packet, bottle, ml, slice, pieces) instead of letting mess spec overwrite it!
  const resolvedUnit =
    effectiveUnit || spec?.unit || portionTypeToUnit(portionType) || undefined;
  const isPieceResolved =
    resolvedUnit === "pieces" ||
    resolvedUnit === "slice" ||
    resolvedUnit === "packet" ||
    resolvedUnit === "small_packet" ||
    resolvedUnit === "bottle" ||
    resolvedUnit === "can" ||
    resolvedUnit === "bar" ||
    resolvedUnit === "scoop";
  const count = isPieceResolved || !resolvedUnit
    ? (typeof workingItem.quantity === "number" && Number.isFinite(workingItem.quantity) && workingItem.quantity > 0 && resolvedUnit !== "pieces" && resolvedUnit !== "slice"
        ? Math.max(1, Math.round(workingItem.quantity))
        : rawCount)
    : 1;
  const quantity =
    (resolvedUnit === "grams" || resolvedUnit === "ml") && grams > 0
      ? round1(grams)
      : typeof workingItem.quantity === "number" && Number.isFinite(workingItem.quantity) && workingItem.quantity > 0
        ? workingItem.quantity
        : undefined;
  const isStepUnit = ["countable", "packet", "small_packet", "bottle", "can", "bar", "scoop", "slice"].includes(portionType);
  const unitCount = quantity !== undefined ? quantity : count;
  const gramsPerPiece = isStepUnit
    ? typeof workingItem.gramsPerPiece === "number" && workingItem.gramsPerPiece > 0
      ? workingItem.gramsPerPiece
      : typeof workingItem.packGrams === "number" && workingItem.packGrams > 0 && ["packet", "small_packet", "bottle", "can", "bar"].includes(portionType)
        ? workingItem.packGrams
        : typeof workingItem.gramsPerUnit === "number" && workingItem.gramsPerUnit > 0
          ? workingItem.gramsPerUnit
          : spec && (spec.unit === "pieces" || spec.unit === "slice") && spec.gramsPerUnit > 0
            ? spec.gramsPerUnit
            : unitCount > 0 && grams > 0
              ? round1(grams / unitCount)
              : 30
    : null;

  const followUp = {};
  for (const k of ["twoCallsDisagree", "menuDisagrees", "notSure", "dishQuestionResolved", "prepResolved", "prepUnspecified", "prepUnresolved", "fromPhoto"]) {
    if (typeof workingItem[k] === "boolean") followUp[k] = workingItem[k];
  }
  for (const k of ["appearance", "otherCallName", "menuCandidate", "prepGroup", "prepChoiceId"]) {
    if (typeof workingItem[k] === "string" && workingItem[k].trim()) followUp[k] = workingItem[k].trim();
  }

  const baseNormalized = {
    id: id || workingItem.id,
    item: normalizedName,
    count,
    ...(resolvedUnit ? { unit: resolvedUnit } : {}),
    ...(quantity !== undefined ? { quantity } : {}),
    grams,
    low: typeof workingItem.low === "number" ? workingItem.low : grams,
    high: typeof workingItem.high === "number" ? workingItem.high : grams,
    baseGrams: grams,
    baseLow: typeof workingItem.low === "number" ? workingItem.low : grams,
    baseHigh: typeof workingItem.high === "number" ? workingItem.high : grams,
    kcal: typeof workingItem.kcal === "number" ? workingItem.kcal : null,
    protein: typeof workingItem.protein === "number" ? workingItem.protein : null,
    carbs: typeof workingItem.carbs === "number" ? workingItem.carbs : null,
    fat: typeof workingItem.fat === "number" ? workingItem.fat : null,
    per100g: workingItem.per100g ? { ...workingItem.per100g } : null,
    confidence: workingItem.confidence || "medium",
    nutritionSource: workingItem.nutritionSource || (isPendingLookup ? null : "gemini-estimate"),
    portionType,
    gramsPerPiece,
    ...(isPendingLookup ? { lookupStatus: workingItem.lookupStatus } : {}),
    ...(typeof workingItem.lookupError === "string" && workingItem.lookupError ? { lookupError: workingItem.lookupError } : {}),
    ...(typeof workingItem.lookupQuery === "string" && workingItem.lookupQuery ? { lookupQuery: workingItem.lookupQuery } : {}),
    ...(typeof workingItem.lookupQuantity === "number" && Number.isFinite(workingItem.lookupQuantity) ? { lookupQuantity: workingItem.lookupQuantity } : {}),
    ...(typeof workingItem.lookupUnit === "string" && workingItem.lookupUnit ? { lookupUnit: workingItem.lookupUnit } : {}),
    ...(typeof workingItem.sourceTranscript === "string" && workingItem.sourceTranscript.trim() ? { sourceTranscript: workingItem.sourceTranscript.trim().slice(0, 240) } : {}),
    ...(workingItem.productId ? { productId: workingItem.productId } : {}),
    ...(workingItem.brand ? { brand: workingItem.brand } : {}),
    ...(workingItem.form ? { form: workingItem.form } : {}),
    ...(workingItem.displayName ? { displayName: workingItem.displayName } : {}),
    ...(workingItem.category ? { category: workingItem.category } : {}),
    ...(workingItem.barcode ? { barcode: workingItem.barcode } : {}),
    ...(typeof workingItem.gramsPerUnit === "number" && Number.isFinite(workingItem.gramsPerUnit) ? { gramsPerUnit: workingItem.gramsPerUnit } : {}),
    ...(typeof workingItem.pieceGrams === "number" && Number.isFinite(workingItem.pieceGrams) && workingItem.pieceGrams > 0 ? { pieceGrams: workingItem.pieceGrams } : {}),
    ...(typeof workingItem.packGrams === "number" && Number.isFinite(workingItem.packGrams) ? { packGrams: workingItem.packGrams } : {}),
    ...(workingItem.customGrams === true ? { customGrams: true } : {}),
    ...(Array.isArray(workingItem.packSizesG) ? { packSizesG: [...workingItem.packSizesG] } : {}),
    ...(Array.isArray(workingItem.allergens) ? { allergens: [...workingItem.allergens] } : {}),
    ...(typeof workingItem.allergensKnown === "boolean" ? { allergensKnown: workingItem.allergensKnown } : {}),
    ...(Array.isArray(workingItem.missingMacros) ? { missingMacros: workingItem.missingMacros.filter((m) => ["kcal", "protein", "carbs", "fat"].includes(m)) } : {}),
    ...(typeof workingItem.isPackaged === "boolean" ? { isPackaged: workingItem.isPackaged } : {}),
    ...(typeof workingItem.needsBrandChoice === "boolean" ? { needsBrandChoice: workingItem.needsBrandChoice } : {}),
    ...(typeof workingItem.brandResolved === "boolean" ? { brandResolved: workingItem.brandResolved } : {}),
    ...(Array.isArray(workingItem.brandCandidates) ? { brandCandidates: workingItem.brandCandidates } : {}),
    ...(Array.isArray(workingItem.alternatives) && workingItem.alternatives.length > 0 ? { alternatives: workingItem.alternatives.slice(0, 3) } : {}),
    ...followUp,
    ...(workingItem.shapeRecipe && typeof workingItem.shapeRecipe === "object" ? { shapeRecipe: workingItem.shapeRecipe } : {})
  };

  // Single source of truth: reconcile packGrams, grams, and macros on packaged containers
  if (!isPendingLookup && resolvedUnit && PACK_CONTAINER_UNITS.has(resolvedUnit) && grams > 0) {
    return syncItemGramsAndValues(baseNormalized, {
      totalGrams: grams,
      count: unitCount > 0 ? unitCount : 1,
      unit: resolvedUnit
    });
  }
  return baseNormalized;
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

  let per100g = item.per100g;
  let derivedPer100g = null;
  if (!per100g && typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0) {
    const candidate = {};
    let hasAnyMacro = false;
    for (const k of ["kcal", "protein", "carbs", "fat"]) {
      if (typeof item[k] === "number" && Number.isFinite(item[k])) {
        candidate[k] = (item[k] * 100) / item.grams;
        hasAnyMacro = true;
      } else {
        candidate[k] = null;
      }
    }
    if (hasAnyMacro) {
      per100g = candidate;
      derivedPer100g = candidate;
    }
  }
  if (!per100g) {
    return { ...item, grams, count, ...(quantity !== undefined ? { quantity } : {}), low, high };
  }

  return {
    ...item,
    ...(derivedPer100g ? { per100g: derivedPer100g } : {}),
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

const MACRO_KEYS = ["kcal", "protein", "carbs", "fat"];
const MACRO_LABELS = { kcal: "calories", protein: "protein", carbs: "carbs", fat: "fat" };

function isFiniteMacroNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function posInt(value) {
  return isFiniteMacroNumber(value) && value > 0 ? Math.round(value) : 0;
}

function isPendingLookupItem(item) {
  return Boolean(item && (item.lookupStatus === "loading" || item.lookupStatus === "failed"));
}

function fillFromPer100g(vals, per100g, grams) {
  let filled = false;
  if (!per100g || typeof per100g !== "object" || !(grams > 0)) return false;
  for (const k of MACRO_KEYS) {
    if (vals[k] === null && isFiniteMacroNumber(per100g[k])) {
      vals[k] = (grams * per100g[k]) / 100;
      filled = true;
    }
  }
  return filled;
}

/**
 * Resolve all four macros for an item.
 * - For `nutritionSource === "from-packet"`, NEVER fabricate missing macros from the dish table; leave them null.
 * - Otherwise, backfill any missing macro from `item.per100g` (when `grams > 0`) or `findDishSpec`.
 * @param {object} item
 */
export function resolveItemMacros(item) {
  const vals = { kcal: null, protein: null, carbs: null, fat: null };
  let backfilled = false;
  if (item && typeof item === "object") {
    for (const k of MACRO_KEYS) {
      if (isFiniteMacroNumber(item[k])) vals[k] = item[k];
    }
    if (
      item.nutritionSource !== "from-packet" &&
      !isPendingLookupItem(item) &&
      MACRO_KEYS.some((k) => vals[k] === null)
    ) {
      const itemGrams = isFiniteMacroNumber(item.grams) && item.grams > 0 ? item.grams : 0;
      if (fillFromPer100g(vals, item.per100g, itemGrams)) backfilled = true;
      if (MACRO_KEYS.some((k) => vals[k] === null)) {
        const lookupName = item.item || item.dish || item.name;
        const spec = lookupName ? findDishSpec(lookupName) : null;
        if (spec?.per100g) {
          const qty = isFiniteMacroNumber(item.quantity) && item.quantity > 0
            ? item.quantity
            : isFiniteMacroNumber(item.count) && item.count > 0
              ? item.count
              : 1;
          const grams = itemGrams > 0
            ? itemGrams
            : isFiniteMacroNumber(spec.gramsPerUnit) && spec.gramsPerUnit > 0
              ? spec.gramsPerUnit * qty
              : 0;
          if (fillFromPer100g(vals, spec.per100g, grams)) backfilled = true;
        }
      }
    }
  }
  return {
    ...vals,
    missingKcal: vals.kcal === null,
    missingProtein: vals.protein === null,
    missingCarbs: vals.carbs === null,
    missingFat: vals.fat === null,
    backfilled
  };
}

/**
 * Format missing carbs/fat notice for legacy or unknown items.
 */
export function formatMissingMacrosNotice({ missingCarbsCount = 0, missingFatCount = 0, missingCarbsAndFatCount = 0 } = {}) {
  const c = posInt(missingCarbsCount);
  const f = posInt(missingFatCount);
  const both = posInt(missingCarbsAndFatCount);
  if (!c && !f) return "";
  const w = (n) => (n === 1 ? "1 food" : `${n} foods`);
  if (c && f && c === f && both === c) return `carbs and fat not known for ${w(c)}`;
  return [c ? `carbs not known for ${w(c)}` : "", f ? `fat not known for ${w(f)}` : ""].filter(Boolean).join(", ");
}

/**
 * Format note listing missing macros on a packet photo item (never invents them).
 */
export function formatPacketMissingMacroNote(item) {
  if (!item || typeof item !== "object" || item.nutritionSource !== "from-packet") return "";
  const missing = MACRO_KEYS.filter((k) => !isFiniteMacroNumber(item[k])).map((k) => MACRO_LABELS[k]);
  if (!missing.length) return "";
  const joined = missing.length === 1
    ? missing[0]
    : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
  return `${joined[0].toUpperCase()}${joined.slice(1)}: not on the packet`;
}

/**
 * Deterministically compute meal totals from resolved items, rounding ONCE at the end.
 */
export function calculateMealTotals(items) {
  const sum = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  let uncountedCount = 0;
  let missingCarbsCount = 0;
  let missingFatCount = 0;
  let missingCarbsAndFatCount = 0;
  if (Array.isArray(items)) {
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const pendingLookup = isPendingLookupItem(item);
      const r = resolveItemMacros(item);
      for (const k of MACRO_KEYS) if (r[k] !== null) sum[k] += r[k];
      if (!pendingLookup) {
        if (r.missingKcal || r.missingProtein) uncountedCount += 1;
        if (r.missingCarbs) missingCarbsCount += 1;
        if (r.missingFat) missingFatCount += 1;
        if (r.missingCarbs && r.missingFat) missingCarbsAndFatCount += 1;
      }
    }
  }
  return {
    kcal: Math.round(sum.kcal),
    protein: Math.round(sum.protein),
    carbs: Math.round(sum.carbs),
    fat: Math.round(sum.fat),
    uncountedCount,
    missingCarbsCount,
    missingFatCount,
    missingCarbsAndFatCount,
    missingMacrosNotice: formatMissingMacrosNotice({ missingCarbsCount, missingFatCount, missingCarbsAndFatCount })
  };
}

/**
 * Single source of truth for eaten, left, over, and target across all four macros.
 */
export function computeMacroSummary({ items, meals, totals, targets } = {}) {
  let base;
  if (Array.isArray(items)) {
    base = calculateMealTotals(items);
  } else if (Array.isArray(meals)) {
    base = calculateMealTotals(meals.flatMap((m) => (Array.isArray(m?.items) ? m.items : [])));
  } else if (totals && typeof totals === "object") {
    const counts = {
      missingCarbsCount: posInt(totals.missingCarbsCount),
      missingFatCount: posInt(totals.missingFatCount),
      missingCarbsAndFatCount: posInt(totals.missingCarbsAndFatCount)
    };
    base = {
      kcal: isFiniteMacroNumber(totals.kcal) ? Math.round(totals.kcal) : 0,
      protein: isFiniteMacroNumber(totals.protein) ? Math.round(totals.protein) : 0,
      carbs: isFiniteMacroNumber(totals.carbs) ? Math.round(totals.carbs) : 0,
      fat: isFiniteMacroNumber(totals.fat) ? Math.round(totals.fat) : 0,
      uncountedCount: posInt(totals.uncountedCount),
      ...counts,
      missingMacrosNotice: typeof totals.missingMacrosNotice === "string"
        ? totals.missingMacrosNotice
        : formatMissingMacrosNotice(counts)
    };
  } else {
    base = calculateMealTotals([]);
  }

  const eaten = { kcal: base.kcal, protein: base.protein, carbs: base.carbs, fat: base.fat };
  const target = {};
  const left = {};
  const over = {};
  for (const k of MACRO_KEYS) {
    const t = isFiniteMacroNumber(targets?.[k]) && targets[k] > 0 ? Math.round(targets[k]) : null;
    target[k] = t;
    left[k] = t !== null ? Math.max(0, t - eaten[k]) : null;
    over[k] = t !== null && eaten[k] > t;
  }
  const anyMacroOver = over.protein || over.carbs || over.fat;
  return {
    eaten,
    target,
    left,
    over,
    anyMacroOver,
    anyOver: over.kcal || anyMacroOver,
    hasTargets: MACRO_KEYS.some((k) => target[k] !== null),
    uncountedCount: base.uncountedCount,
    missingCarbsCount: base.missingCarbsCount,
    missingFatCount: base.missingFatCount,
    missingCarbsAndFatCount: base.missingCarbsAndFatCount,
    missingMacrosNotice: base.missingMacrosNotice
  };
}

export function formatMacroLine(macros, { compact = false, nbsp = true } = {}) {
  const sp = nbsp ? "\u00A0" : " ";
  const p = formatNumber(isFiniteMacroNumber(macros?.protein) ? macros.protein : 0);
  const c = formatNumber(isFiniteMacroNumber(macros?.carbs) ? macros.carbs : 0);
  const f = formatNumber(isFiniteMacroNumber(macros?.fat) ? macros.fat : 0);
  return compact ? `P ${p}${sp}g, C ${c}${sp}g, F ${f}${sp}g` : `${p}${sp}g protein, ${c}${sp}g carbs, ${f}${sp}g fat`;
}

export function formatAllFourMacrosLine(macros, { nbsp = true } = {}) {
  const sp = nbsp ? "\u00A0" : " ";
  const k = formatNumber(isFiniteMacroNumber(macros?.kcal) ? macros.kcal : 0);
  return `${k}${sp}kcal, ${formatMacroLine(macros, { nbsp })}`;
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
