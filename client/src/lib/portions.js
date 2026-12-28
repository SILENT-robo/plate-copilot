const VALID_PORTION_TYPES = new Set([
  "countable",
  "katori",
  "glass",
  "tbsp",
  "grams",
  "custom"
]);

const CURRY_OR_BOWL_RE =
  /\b(rice|pulao|biryani|khichdi|dal|daal|sambh?ar|rasam|kadhi|curry|gravy|sab[zj]i|bhaji|masala|korma|makhani|bhurji|chole|chana|rajma|lobia|paneer|kofta|palak|gobh?i|bhindi|baingan|aloo|matar|curd|dahi|raita|yogh?urt|kheer|halwa|payasam|upma|poha|porridge|butter\s+chicken)\b/i;

const EXPLICIT_CURRY_END_RE = /\b(curry|gravy|sab[zj]i|masala)\b/i;

const COUNTABLE_SNACK_OR_BREAD_RE =
  /\b(chapat+i|roti|phulka|fulka|parath?a|thepla|bhakri|poori|puri|bhatur[ae]|naan|kulcha|idli|vada|dosa|uttapam|samosa|kachori|pakor[ae]|bhajji|bonda|cutlet|tikki|pattice|patties|roll|frankie|sandwich|momo|momos|papad|papadum|pav|bun|toast|slice|biscuit|cookie|omelet+e?|gulab\s+jamun|rasgulla|jalebi|lad+oo|laddu|barfi|peda)s?\b/i;

const DRINK_RE =
  /\b(tea|chai|coffee|milk|lassi|chaas|chhaas|buttermilk|juice|shake|milkshake|smoothie|sharbat|lemonade|nimbu\s+pani|soda|cola|drink|beverage)s?\b/i;

const EXPLICIT_CONDIMENT_RE =
  /\b(chutney|pickle|achaa?r|jam|sauce|ketchup|honey|mayo|mayonnaise|spread|dip|podi|murabba)s?\b/i;

const FAT_CONDIMENT_RE = /\b(butter|ghee)\b/i;

const SINGLE_COUNTABLE_RE =
  /\b(eggs?|bananas?|apples?|oranges?|mangoe?s?|guavas?|pears?|bread)\b/i;

export const KATORI_GRAMS = 150;
export const KATORI_STEP_GRAMS = 75;
export const GLASS_GRAMS = 200;
export const GLASS_STEP_GRAMS = 100;
export const TBSP_GRAMS = 15;
export const TBSP_STEP_GRAMS = 7.5;
export const DEFAULT_STEP_GRAMS = 25;

/**
 * Round a finite number to 1 decimal place.
 * @param {number} value
 * @returns {number}
 */
export function round1(value) {
  return Math.round(value * 10) / 10;
}

/**
 * Classify an item into its natural portion unit category.
 * @param {object} item
 * @returns {"countable" | "katori" | "glass" | "tbsp" | "grams" | "custom"}
 */
export function classifyPortionType(item) {
  if (!item || typeof item !== "object") return "grams";
  if (VALID_PORTION_TYPES.has(item.portionType)) return item.portionType;
  if (item.nutritionSource === "user-entry" && typeof item.grams !== "number") {
    return "custom";
  }

  const name = typeof item.item === "string" ? item.item.trim() : "";

  if (Number(item.count) > 1) {
    return "countable";
  }

  if (COUNTABLE_SNACK_OR_BREAD_RE.test(name) && !EXPLICIT_CURRY_END_RE.test(name)) {
    return "countable";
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
  switch (type) {
    case "countable": {
      if (typeof item.gramsPerPiece === "number" && item.gramsPerPiece > 0) {
        return item.gramsPerPiece;
      }
      if (typeof item.count === "number" && item.count > 0 && typeof item.grams === "number" && item.grams > 0) {
        return round1(item.grams / item.count);
      }
      return 30;
    }
    case "katori":
      return KATORI_STEP_GRAMS;
    case "glass":
      return GLASS_STEP_GRAMS;
    case "tbsp":
      return TBSP_STEP_GRAMS;
    case "grams":
      return DEFAULT_STEP_GRAMS;
    case "custom":
    default:
      return 0;
  }
}

/**
 * Format a numeric ratio using Unicode fractions when close to halves/quarters.
 * @param {number} value
 * @returns {string}
 */
export function formatFractionNumber(value) {
  if (!Number.isFinite(value) || value <= 0) return "0";

  const nearestHalf = Math.round(value * 2) / 2;
  let snapped = value;
  if (Math.abs(value - nearestHalf) < 0.08) {
    snapped = nearestHalf;
  } else {
    const nearestQuarter = Math.round(value * 4) / 4;
    if (Math.abs(value - nearestQuarter) < 0.05) {
      snapped = nearestQuarter;
    }
  }

  const whole = Math.floor(snapped + 1e-9);
  const frac = snapped - whole;

  let fracSymbol = "";
  if (Math.abs(frac - 0.5) < 0.01) fracSymbol = "½";
  else if (Math.abs(frac - 0.25) < 0.01) fracSymbol = "¼";
  else if (Math.abs(frac - 0.75) < 0.01) fracSymbol = "¾";

  if (fracSymbol) {
    return whole > 0 ? `${whole}${fracSymbol}` : fracSymbol;
  }

  const rounded = round1(snapped);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Format grams cleanly (integer when whole, 1 decimal place otherwise).
 * @param {number} grams
 * @returns {string}
 */
export function formatGrams(grams) {
  if (typeof grams !== "number" || !Number.isFinite(grams)) return "";
  const rounded = round1(Math.max(0, grams));
  return Number.isInteger(rounded) ? `${rounded} g` : `${rounded.toFixed(1)} g`;
}

/**
 * Format an item's amount in natural units (e.g. "2 pieces", "1½ katori").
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
      const count = grams === 0 ? 0 : step > 0 ? Math.round(grams / step) : Math.round(item.count || 0);
      return `${count} ${count === 1 ? "piece" : "pieces"}`;
    }
    case "katori": {
      const ratio = grams / KATORI_GRAMS;
      return `${formatFractionNumber(ratio)} katori`;
    }
    case "glass": {
      const ratio = grams / GLASS_GRAMS;
      const unit = ratio > 0 && ratio <= 1 ? "glass" : "glasses";
      return `${formatFractionNumber(ratio)} ${unit}`;
    }
    case "tbsp": {
      const ratio = grams / TBSP_GRAMS;
      return `${formatFractionNumber(ratio)} tbsp`;
    }
    case "grams":
    default:
      return formatGrams(grams);
  }
}
