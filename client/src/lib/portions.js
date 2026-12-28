import { MAX_ITEM_GRAMS } from "../../../data/limits.js";
import {
  CUP_GRAMS,
  GLASS_GRAMS,
  HANDFUL_GRAMS,
  KATORI_GRAMS,
  MEAL_MAX_SHARE,
  TBSP_GRAMS,
  findDishSpec
} from "../../../data/dishesTable.js";
import { isCondimentDishName, matchDish } from "../../../data/dishMatch.js";

export { CUP_GRAMS, GLASS_GRAMS, HANDFUL_GRAMS, KATORI_GRAMS, MAX_ITEM_GRAMS, MEAL_MAX_SHARE, TBSP_GRAMS };

/**
 * Return true when an item has reached or exceeded the shared maximum gram limit (2,000 g).
 * @param {object | null | undefined} item
 * @returns {boolean}
 */
export function isAtMaxItemGrams(item) {
  if (!item || typeof item.grams !== "number" || !Number.isFinite(item.grams)) return false;
  return item.grams >= MAX_ITEM_GRAMS;
}

const VALID_PORTION_TYPES = new Set([
  "countable",
  "katori",
  "cup",
  "glass",
  "tbsp",
  "handful",
  "grams",
  "custom"
]);

function lookupSpec(name) {
  return matchDish(name) ?? findDishSpec(name);
}

const CURRY_OR_BOWL_RE =
  /\b(rice|pulao|biryani|khichdi|dal|daal|sambh?ar|rasam|kadhi|curry|gravy|sab[zj]i|bhaji|masala|korma|makhani|bhurji|chole|chana|rajma|lobia|paneer|kofta|palak|gobh?i|bhindi|baingan|aloo|matar|curd|dahi|raita|yogh?urt|kheer|halwa|payasam|upma|poha|porridge|butter\s+chicken)\b/i;

const EXPLICIT_CURRY_END_RE = /\b(curry|gravy|sab[zj]i|masala)\b/i;

const COUNTABLE_SNACK_OR_BREAD_RE =
  /\b(chapat+i|roti|phulka|fulka|parath?a|thepla|bhakri|poori|puri|bhatur[ae]|naan|kulcha|idli|vada|dosa|uttapam|samosa|kachori|pakor[ae]|bhajji|bonda|cutlet|tikki|pattice|patties|roll|frankie|sandwich|momo|momos|papad|papadum|pav|bun|toast|slice|biscuit|cookie|omelet+e?|gulab\s+jamun|rasgulla|jalebi|lad+oo|laddu|barfi|peda)s?\b/i;

const CUP_DRINK_RE = /\b(tea|chai|coffee|milk)\b/i;

const DRINK_RE =
  /\b(tea|chai|coffee|milk|lassi|chaas|chhaas|buttermilk|juice|shake|milkshake|smoothie|sharbat|lemonade|nimbu\s+pani|soda|cola|drink|beverage)s?\b/i;

const EXPLICIT_CONDIMENT_RE =
  /\b(chutney|pickle|achaa?r|jam|sauce|ketchup|honey|mayo|mayonnaise|spread|dip|podi|murabba)s?\b/i;

const FAT_CONDIMENT_RE = /\b(butter|ghee)\b/i;

const SINGLE_COUNTABLE_RE =
  /\b(eggs?|bananas?|apples?|oranges?|mangoe?s?|guavas?|pears?|bread)\b/i;

export const KATORI_STEP_GRAMS = 75;
export const CUP_STEP_GRAMS = 75;
export const GLASS_STEP_GRAMS = 100;
export const TBSP_STEP_GRAMS = 7.5;
export const HANDFUL_STEP_GRAMS = 15;
export const DEFAULT_STEP_GRAMS = 25;
export const HALF_SERVING_MULTIPLIER = 0.5;

export const HALF_SERVING_RE =
  /(?:^|[^\d.])(?:(?:thoda(?:\s+sa)?|thodi(?:\s+si)?|a\s+little(?:\s+bit)?(?:\s+of)?|a\s+bit(?:\s+of)?|half(?:\s+(?:a|an|of))?|aadha|aadhi|adha|adhi)\b|थोड़ा(?:\s+सा)?|थोड़ी(?:\s+सी)?|आधा|आधी|(?<![\d.\s])(?:0\.5|1\s*\/\s*2)(?![\d.])|(?<![\d.\s])½)/i;

const PRECEDING_WHOLE_NUMBER_RE = /(?:\b[1-9]\d*\b|\b(?:one|two|three|four|five|ek|do|teen|char|paanch)\b)\s*$/i;

/**
 * Return true when a phrase expresses half a serving:
 * "thoda", "thoda sa", "thodi", "a little", "a bit", "half", "aadha", "aadhi" (and Hindi equivalents).
 * Never matches compound amounts like "1.5" or "2 ½".
 * @param {unknown} text
 * @returns {boolean}
 */
export function isHalfServingPhrase(text) {
  if (typeof text !== "string" || !text.trim()) return false;
  const match = HALF_SERVING_RE.exec(text);
  if (!match) return false;
  const prefix = text.slice(0, match.index);
  return !PRECEDING_WHOLE_NUMBER_RE.test(prefix);
}

/**
 * Return half a normal serving in grams for a dish name/object and optional unit.
 * E.g. "Curd" / "dahi" -> 75 g, "Tea" -> 75 g, "Sweet Lassi" -> 100 g, "Chapati" -> 20 g.
 * @param {object | string} itemOrName
 * @param {string} [unit]
 * @returns {number}
 */
export function getHalfServingGrams(itemOrName, unit = undefined) {
  const name =
    typeof itemOrName === "string"
      ? itemOrName
      : itemOrName?.dish || itemOrName?.item || itemOrName?.name || "";
  const spec = lookupSpec(name);
  const requested = normalizeUnitString(unit);
  const resolvedUnit = requested || (isCondimentDishName(name) ? "tablespoon" : spec?.unit) || "katori";
  let fullGrams = KATORI_GRAMS;
  if (resolvedUnit === "pieces" || resolvedUnit === "slice") {
    fullGrams =
      spec && (spec.unit === "pieces" || spec.unit === "slice")
        ? spec.gramsPerUnit
        : resolvedUnit === "slice"
          ? 35
          : 40;
  } else if (resolvedUnit === "cup") {
    fullGrams = CUP_GRAMS;
  } else if (resolvedUnit === "glass") {
    fullGrams = GLASS_GRAMS;
  } else if (resolvedUnit === "tablespoon") {
    fullGrams = TBSP_GRAMS;
  } else if (resolvedUnit === "handful") {
    fullGrams = spec?.unit === "handful" ? spec.gramsPerUnit : HANDFUL_GRAMS;
  } else if (resolvedUnit === "katori") {
    fullGrams = requested ? KATORI_GRAMS : spec?.gramsPerUnit ?? KATORI_GRAMS;
  } else if (spec?.gramsPerUnit) {
    fullGrams = spec.gramsPerUnit;
  }
  return round1(fullGrams * HALF_SERVING_MULTIPLIER);
}

/**
 * Round a finite number to 1 decimal place.
 * @param {number} value
 * @returns {number}
 */
export function round1(value) {
  return Math.round(value * 10) / 10;
}

function unitToPortionType(unit) {
  switch (unit) {
    case "pieces":
    case "slice":
      return "countable";
    case "katori":
      return "katori";
    case "cup":
      return "cup";
    case "glass":
      return "glass";
    case "tablespoon":
    case "tbsp":
      return "tbsp";
    case "handful":
      return "handful";
    case "grams":
    case "gram":
    case "g":
      return "grams";
    default:
      return null;
  }
}

/**
 * Look up a dish's canonical portion specification and typical nutrition
 * from the shared table (data/dishesTable.js) via the shared fuzzy matcher.
 * @param {string} name
 * @returns {{ dish: string, unit: string, gramsPerUnit: number, maxPerMeal: number, per100g: { kcal: number, protein: number, carbs: number, fat: number }, allergens: string[] } | null}
 */
export function lookupDishPortion(name) {
  const spec = lookupSpec(name);
  if (!spec) return null;
  return {
    dish: spec.dish,
    unit: spec.unit,
    gramsPerUnit: spec.gramsPerUnit,
    maxPerMeal: spec.maxPerMeal,
    per100g: { ...spec.per100g },
    allergens: [...spec.allergens]
  };
}

/**
 * Return the per-meal serving limit for a dish name or item object.
 * Falls back safely when a dish is not in the table.
 * @param {object | string} itemOrName
 * @returns {number}
 */
export function getMaxPerMeal(itemOrName) {
  const name =
    typeof itemOrName === "string"
      ? itemOrName
      : itemOrName?.dish || itemOrName?.item || itemOrName?.name || "";
  const spec = lookupSpec(name);
  if (spec && Number.isFinite(spec.maxPerMeal) && spec.maxPerMeal > 0) {
    return spec.maxPerMeal;
  }

  const unit =
    typeof itemOrName === "object" && itemOrName
      ? String(itemOrName.unit || "").trim().toLowerCase()
      : "";
  if (unit === "pieces" || unit === "slice") return 4;
  if (unit === "tablespoon" || unit === "tbsp") return 2;
  if (unit === "handful" || unit === "handfuls") return 2;
  if (unit === "cup" || unit === "glass") return 2;
  return 1.5;
}

/**
 * Compute deterministic nutrition values from per100g and grams.
 * @param {{ kcal: number, protein?: number, carbs?: number, fat?: number }} per100g
 * @param {number} grams
 * @returns {{ kcal: number, protein: number, carbs: number, fat: number }}
 */
export function computeNutritionFromGrams(per100g, grams) {
  const safeGrams = typeof grams === "number" && Number.isFinite(grams) ? Math.max(0, grams) : 0;
  const factor = safeGrams / 100;
  return {
    kcal: Math.round(factor * (Number(per100g?.kcal) || 0)),
    protein: round1(factor * (Number(per100g?.protein) || 0)),
    carbs: round1(factor * (Number(per100g?.carbs) || 0)),
    fat: round1(factor * (Number(per100g?.fat) || 0))
  };
}

function normalizeUnitString(rawUnit) {
  const u = typeof rawUnit === "string" ? rawUnit.trim().toLowerCase() : "";
  if (u === "piece") return "pieces";
  if (u === "slices") return "slice";
  if (u === "cups") return "cup";
  if (u === "glasses") return "glass";
  if (u === "tbsp" || u === "tablespoons") return "tablespoon";
  if (u === "handfuls") return "handful";
  if (u === "g" || u === "gram" || u === "grams") return "grams";
  return u;
}

/**
 * Compute canonical grams and nutrition for a dish + quantity + unit across
 * every route (text, voice, search, picker, plan, commands, nextBestBite).
 *
 * Rules:
 * - Countable foods use `quantity * spec.gramsPerUnit`.
 * - Explicitly requested `"katori"` uses `KATORI_GRAMS` (150 g).
 * - Explicitly requested `"cup"` uses `CUP_GRAMS` (150 g).
 * - Explicitly requested `"glass"` uses `GLASS_GRAMS` (200 g).
 * - Explicitly requested `"tablespoon"` uses `TBSP_GRAMS` (15 g).
 * - Explicitly requested `"handful"` uses `HANDFUL_GRAMS` (15 g).
 * - Condiments always default to `"tablespoon"`.
 * - When `unit` is omitted, uses the dish's table `unit` and `gramsPerUnit`.
 *
 * @param {string} name
 * @param {number} [quantity=1]
 * @param {string} [unit]
 * @param {{ kcal: number, protein?: number, carbs?: number, fat?: number } | null} [fallbackPer100g]
 */
export function computeDishNutrition(name, quantity = 1, unit = undefined, fallbackPer100g = null) {
  const spec = lookupSpec(name);
  const safeQty = typeof quantity === "number" && Number.isFinite(quantity) && quantity >= 0 ? quantity : 1;
  const requestedUnit = normalizeUnitString(unit);
  const resolvedUnit =
    isCondimentDishName(name) && (!requestedUnit || requestedUnit === "katori")
      ? "tablespoon"
      : requestedUnit || spec?.unit || "katori";

  let grams = 0;
  if (resolvedUnit === "grams") {
    grams = round1(safeQty);
  } else if (resolvedUnit === "pieces" || resolvedUnit === "slice") {
    const perUnit =
      spec && (spec.unit === "pieces" || spec.unit === "slice")
        ? spec.gramsPerUnit
        : resolvedUnit === "slice"
          ? 35
          : 40;
    grams = round1(safeQty * perUnit);
  } else if (resolvedUnit === "katori") {
    const perUnit = requestedUnit ? KATORI_GRAMS : spec?.gramsPerUnit ?? KATORI_GRAMS;
    grams = round1(safeQty * perUnit);
  } else if (resolvedUnit === "cup") {
    grams = round1(safeQty * CUP_GRAMS);
  } else if (resolvedUnit === "glass") {
    grams = round1(safeQty * GLASS_GRAMS);
  } else if (resolvedUnit === "tablespoon") {
    grams = round1(safeQty * TBSP_GRAMS);
  } else if (resolvedUnit === "handful") {
    const perUnit = spec?.unit === "handful" ? spec.gramsPerUnit : HANDFUL_GRAMS;
    grams = round1(safeQty * perUnit);
  } else if (spec) {
    grams = round1(safeQty * spec.gramsPerUnit);
  } else {
    grams = round1(safeQty * KATORI_GRAMS);
  }

  const per100g = spec
    ? { ...spec.per100g }
    : fallbackPer100g && typeof fallbackPer100g.kcal === "number"
      ? {
          kcal: Math.round(fallbackPer100g.kcal),
          protein: round1(fallbackPer100g.protein || 0),
          carbs: round1(fallbackPer100g.carbs || 0),
          fat: round1(fallbackPer100g.fat || 0)
        }
      : null;

  const macros = per100g
    ? computeNutritionFromGrams(per100g, grams)
    : { kcal: 0, protein: 0, carbs: 0, fat: 0 };

  return {
    grams,
    unit: resolvedUnit,
    quantity: round1(safeQty),
    per100g,
    kcal: macros.kcal,
    protein: macros.protein,
    carbs: macros.carbs,
    fat: macros.fat,
    maxPerMeal: spec ? spec.maxPerMeal : getMaxPerMeal({ name, unit: resolvedUnit }),
    nutritionSource: spec ? "typical-value" : "gemini-estimate"
  };
}

/**
 * Classify an item into its natural portion unit category.
 * Checks the shared portion table (data/dishesTable.js) first.
 * @param {object} item
 * @returns {"countable" | "katori" | "cup" | "glass" | "tbsp" | "grams" | "custom"}
 */
export function classifyPortionType(item) {
  if (!item || typeof item !== "object") return "grams";

  const name = typeof item.item === "string"
    ? item.item.trim()
    : typeof item.dish === "string"
      ? item.dish.trim()
      : typeof item.name === "string"
        ? item.name.trim()
        : "";

  // Condiments ALWAYS use tablespoons (never katori)
  if (isCondimentDishName(name)) {
    return "tbsp";
  }

  if (VALID_PORTION_TYPES.has(item.portionType)) return item.portionType;
  if (item.nutritionSource === "user-entry" && typeof item.grams !== "number") {
    return "custom";
  }

  const spec = lookupSpec(name);
  if (spec) {
    const mapped = unitToPortionType(spec.unit);
    if (mapped) return mapped;
  }

  if (/\bfryums?\b/i.test(name)) {
    return "handful";
  }

  if (normalizeUnitString(item.unit) === "grams") {
    return "grams";
  }

  if (Number(item.count) > 1) {
    return "countable";
  }

  if (COUNTABLE_SNACK_OR_BREAD_RE.test(name) && !EXPLICIT_CURRY_END_RE.test(name)) {
    return "countable";
  }
  if (CUP_DRINK_RE.test(name) && !/\b(cold\s+coffee|iced\s+coffee|shake|milkshake|lassi|buttermilk)\b/i.test(name)) {
    return "cup";
  }
  if (DRINK_RE.test(name)) {
    return "glass";
  }
  if (EXPLICIT_CONDIMENT_RE.test(name)) {
    return "tbsp";
  }
  if (CURRY_OR_BOWL_RE.test(name)) {
    return "katori";
  }
  if (FAT_CONDIMENT_RE.test(name)) {
    return "tbsp";
  }
  if (SINGLE_COUNTABLE_RE.test(name)) {
    return "countable";
  }

  return "grams";
}

/**
 * Determine the step size in grams for + / - adjustments.
 * @param {object} item
 * @returns {number}
 */
export function getPortionStepGrams(item) {
  const type = classifyPortionType(item);
  const name = item?.item || item?.dish || item?.name || "";
  switch (type) {
    case "countable": {
      const spec = lookupSpec(name);
      if (spec && (spec.unit === "pieces" || spec.unit === "slice") && spec.gramsPerUnit > 0) {
        return spec.gramsPerUnit;
      }
      if (typeof item?.gramsPerPiece === "number" && item.gramsPerPiece > 0) {
        return item.gramsPerPiece;
      }
      if (typeof item?.count === "number" && item.count > 0 && typeof item?.grams === "number" && item.grams > 0) {
        return round1(item.grams / item.count);
      }
      return 40;
    }
    case "katori":
      return KATORI_STEP_GRAMS;
    case "cup":
      return CUP_STEP_GRAMS;
    case "glass":
      return GLASS_STEP_GRAMS;
    case "tbsp":
      return TBSP_STEP_GRAMS;
    case "handful": {
      const spec = lookupSpec(name);
      return spec?.unit === "handful" && spec.gramsPerUnit > 0 ? spec.gramsPerUnit : HANDFUL_STEP_GRAMS;
    }
    case "grams":
      return DEFAULT_STEP_GRAMS;
    case "custom":
    default:
      return 0;
  }
}

/**
 * Format a numeric value snapped to the nearest half using Unicode ½.
 * @param {number} value
 * @returns {string}
 */
export function formatFractionNumber(value) {
  if (!Number.isFinite(value) || value <= 0) return "0";

  const snapped = Math.round(value * 2) / 2;
  if (snapped <= 0) return "0";

  const whole = Math.floor(snapped + 1e-9);
  const hasHalf = Math.abs(snapped - whole - 0.5) < 0.01;

  if (hasHalf) {
    return whole > 0 ? `${whole}½` : "½";
  }

  return String(whole);
}

/**
 * Format grams cleanly (integer when whole, 1 decimal place otherwise).
 * Used for exact gram readouts in the expanded item row.
 * @param {number} grams
 * @returns {string}
 */
export function formatGrams(grams) {
  if (typeof grams !== "number" || !Number.isFinite(grams)) return "";
  const rounded = round1(Math.max(0, grams));
  return Number.isInteger(rounded) ? `${rounded} g` : `${rounded.toFixed(1)} g`;
}

/**
 * Format an item's amount in natural approximate units:
 * - Nearest half with "about" ("about 1 katori", "about 1½ katori")
 * - Under half a unit -> "about <N> g" (e.g. "about 40 g")
 * - Countable pieces -> whole pieces (or "about <N> g" under half a piece)
 * @param {object} item
 * @returns {string}
 */
export function formatPortionAmount(item) {
  if (!item || typeof item !== "object") return "";
  const type = classifyPortionType(item);

  if (type === "custom" || typeof item.grams !== "number") {
    return item.manualAmountText || "Custom";
  }

  const grams = Math.max(0, item.grams);
  switch (type) {
    case "countable": {
      const step = getPortionStepGrams(item);
      if (grams === 0) return "0 pieces";
      if (step > 0 && grams < step * 0.5) {
        return `about ${Math.round(grams)} g`;
      }
      const count = step > 0 ? Math.max(1, Math.round(grams / step)) : Math.max(1, Math.round(item.count || 0));
      return `${count} ${count === 1 ? "piece" : "pieces"}`;
    }
    case "katori": {
      if (grams === 0) return "about ½ katori";
      if (grams < KATORI_STEP_GRAMS) {
        return `about ${Math.round(grams)} g`;
      }
      const ratio = Math.max(0.5, Math.round((grams / KATORI_GRAMS) * 2) / 2);
      return `about ${formatFractionNumber(ratio)} katori`;
    }
    case "cup": {
      if (grams === 0) return "about ½ cup";
      if (grams < CUP_STEP_GRAMS) {
        return `about ${Math.round(grams)} g`;
      }
      const ratio = Math.max(0.5, Math.round((grams / CUP_GRAMS) * 2) / 2);
      const unit = ratio <= 1 ? "cup" : "cups";
      return `about ${formatFractionNumber(ratio)} ${unit}`;
    }
    case "glass": {
      if (grams === 0) return "about ½ glass";
      if (grams < GLASS_STEP_GRAMS) {
        return `about ${Math.round(grams)} g`;
      }
      const ratio = Math.max(0.5, Math.round((grams / GLASS_GRAMS) * 2) / 2);
      const unit = ratio <= 1 ? "glass" : "glasses";
      return `about ${formatFractionNumber(ratio)} ${unit}`;
    }
    case "tbsp": {
      if (grams === 0) return "about ½ tbsp";
      if (grams < TBSP_STEP_GRAMS) {
        return `about ${Math.round(grams)} g`;
      }
      const ratio = Math.max(0.5, Math.round((grams / TBSP_GRAMS) * 2) / 2);
      return `about ${formatFractionNumber(ratio)} tbsp`;
    }
    case "handful": {
      const count = Math.max(1, Math.round(grams / HANDFUL_GRAMS));
      return `${count} ${count === 1 ? "handful" : "handfuls"}`;
    }
    case "grams":
    default:
      if (grams === 0) return "0 g";
      return `about ${Math.round(grams)} g`;
  }
}

/**
 * Storyboard concise portion label:
 * "3", "1 katori", "1½ katori", "½ katori", "1 cup", "1 glass", "1 tbsp", "1 handful", "take 2"
 * Never formats "0 katori" — clamps to the unit's smallest step.
 * @param {object} item
 * @returns {string}
 */
export function formatStoryPortion(item) {
  if (!item || typeof item !== "object") return "";
  const name = item.dish || item.item || item.name || "";
  const spec = lookupSpec(name);

  let unit = normalizeUnitString(item.unit);
  let qty = typeof item.quantity === "number" && Number.isFinite(item.quantity) ? item.quantity : null;

  if (isCondimentDishName(name)) {
    if (unit && unit !== "tablespoon" && unit !== "grams") {
      // Stale/wrong katori quantity on a condiment: re-derive from grams when available
      qty = null;
    }
    unit = "tablespoon";
  } else if (!unit && spec) {
    unit = spec.unit;
  }

  if (qty === null) {
    if (typeof item.count === "number" && Number.isFinite(item.count) && (unit === "pieces" || unit === "slice")) {
      qty = item.count;
    } else if (typeof item.grams === "number" && Number.isFinite(item.grams)) {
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
      qty = denom > 0 ? item.grams / denom : 1;
    } else {
      qty = typeof item.count === "number" && Number.isFinite(item.count) ? item.count : 1;
    }
  }

  if (item.asTake === true) {
    const safeTake = unit === "pieces" || unit === "slice" || unit === "handful" ? Math.max(1, Math.round(qty)) : Math.max(0.5, qty);
    return `take ${formatFractionNumber(safeTake)}`;
  }

  if (unit === "pieces" || unit === "slice") {
    return String(Math.max(1, Math.round(qty)));
  }

  if (unit === "handful") {
    const count = Math.max(1, Math.round(qty));
    return `${count} ${count === 1 ? "handful" : "handfuls"}`;
  }

  if (unit === "cup") {
    const clamped = Math.max(0.5, qty);
    const frac = formatFractionNumber(clamped);
    return `${frac} ${clamped <= 1 ? "cup" : "cups"}`;
  }

  if (unit === "glass") {
    const clamped = Math.max(0.5, qty);
    const frac = formatFractionNumber(clamped);
    return `${frac} ${clamped <= 1 ? "glass" : "glasses"}`;
  }

  if (unit === "tablespoon") {
    const clamped = Math.max(0.5, qty);
    const frac = formatFractionNumber(clamped);
    return `${frac} tbsp`;
  }

  if (unit === "katori") {
    const clamped = Math.max(0.5, qty);
    return `${formatFractionNumber(clamped)} katori`;
  }

  if (unit === "grams") {
    const gramVal =
      typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0
        ? item.grams
        : qty;
    return `${Math.max(1, Math.round(gramVal))} g`;
  }

  const type = classifyPortionType(item);
  if (type === "countable") return String(Math.max(1, Math.round(qty)));
  if (type === "handful") {
    const count = Math.max(1, Math.round(qty));
    return `${count} ${count === 1 ? "handful" : "handfuls"}`;
  }
  if (type === "cup") {
    const clamped = Math.max(0.5, qty);
    return `${formatFractionNumber(clamped)} ${clamped <= 1 ? "cup" : "cups"}`;
  }
  if (type === "glass") {
    const clamped = Math.max(0.5, qty);
    return `${formatFractionNumber(clamped)} ${clamped <= 1 ? "glass" : "glasses"}`;
  }
  if (type === "tbsp") {
    return `${formatFractionNumber(Math.max(0.5, qty))} tbsp`;
  }
  if (type === "grams") {
    const gramVal =
      typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0
        ? item.grams
        : qty;
    return `${Math.max(1, Math.round(gramVal))} g`;
  }
  return `${formatFractionNumber(Math.max(0.5, qty))} katori`;
}

/**
 * Compute next gram amount when tapping - (-1) or + (+1).
 * On the first tap from an off-grid gram estimate (e.g. 120 g -> 0.8 katori),
 * snaps to the next clean half unit (or whole piece), then steps evenly.
 * Never returns below 0.
 * @param {object} item
 * @param {1 | -1} direction
 * @returns {number}
 */
export function getNextSteppedGrams(item, direction) {
  if (!item || typeof item.grams !== "number") return 0;
  const step = getPortionStepGrams(item);
  const grams = Math.max(0, item.grams);
  if (step <= 0) return Math.min(MAX_ITEM_GRAMS, grams);
  if (direction > 0 && grams >= MAX_ITEM_GRAMS) return MAX_ITEM_GRAMS;

  const units = grams / step;
  const nearestInt = Math.round(units);
  const isClean = Math.abs(units - nearestInt) < 1e-4;

  let nextUnits;
  if (isClean) {
    nextUnits = nearestInt + direction;
  } else if (direction > 0) {
    nextUnits = Math.ceil(units - 1e-4);
  } else {
    nextUnits = Math.floor(units + 1e-4);
  }

  return Math.min(MAX_ITEM_GRAMS, Math.max(0, round1(nextUnits * step)));
}
