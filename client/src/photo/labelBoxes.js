/**
 * Pure label-box validation, unit normalization, and display formatting helpers
 * for meal photo screens. Kept free of JSX/CSS so Node tests can import directly.
 */

import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { stepItemPortion } from "../lib/nutrition.js";
import {
  CUP_GRAMS,
  GLASS_GRAMS,
  KATORI_GRAMS,
  TBSP_GRAMS,
  classifyPortionType,
  formatFractionNumber,
  getPortionStepGrams
} from "../lib/portions.js";

export const LABEL_MIN_PCT = 5;
export const LABEL_MAX_PCT = 95;

const NON_KATORI_WRAPPER_RE =
  /\b(pakor[ae]|pakod[ae]|parath?a|parotta|roll|wrap|sandwich|burger|cutlet|tikki|kachori|samosa|vada|wada|bhalla|naan|kulcha|dosa|idli|uttapam|uthappam|chilla|cheela|pattice|patties|momo|momos|puff|toast|slice|bread|roti|chapati|phulka|puri|poori|bhakri|thepla|biscuit|cookie|papad|papadum)\b/i;

const KATORI_FORCE_RE =
  /\b(kadhi|curry|gravy|sab[zj]i|bhaji|dal|daal|dhal|sambh?ar|rasam|rajma|rajmah|chole|chhole|curd|dahi|raita|rice|chawal|pulao|pulav|biryani|khichdi|masala|makhani|korma|kurma|bhurji|do\s+pyaza|kofta|palak|saag|matar|mutter|chana|lobia|yogh?urt|paneer\s+butter|kadai\s+paneer|shahi\s+paneer|chilli\s+paneer|chili\s+paneer|plain\s+paneer|mix(?:ed)?\s+veg|baingan|bhindi|gobh?i|dum\s+aloo|aloo\s+jeera|lauki|turai|tori|tinda|karela|kootu|gatte|mushroom|soya)\b/i;

const DEVANAGARI_RE = /[\u0900-\u097F]/;

const DEVANAGARI_KATORI_RE =
  /(दाल|पनीर|चावल|दही|रायता|सब्जी|सब्ज़ी|राजमा|छोले|कढ़ी|सांभर|सांबर|रसम|खिचड़ी|खिचडी|पुलाव|बिरयानी|करी|ग्रेवी|मटर|पालक|चना)/;

const DEVANAGARI_NON_KATORI_RE =
  /(टिक्का|पराठा|पकोड़ा|पकौड़ा|पकौड़े|पकोड़े|रोटी|नान|कुलचा|समोसा|कचौरी|कचौड़ी|वड़ा|इडली|डोसा|रोल|सैंडविच)/;

const PANEER_TIKKA_DRY_RE = /\bpaneer\s+tikka\b/i;
const GRAVY_WORD_RE = /\b(curry|gravy|masala|makhani|sab[zj]i)\b/i;

function cleanPhotoDishName(name) {
  if (typeof name !== "string") return "";
  return name
    .toLowerCase()
    .replace(/[()[\].,'"-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Returns true if the dish is a spoonable dish that MUST always use unit "katori"
 * in photo screens (never "pieces"): curry, dal, sabzi, curd, raita, sambar, kadhi,
 * rasam, rajma, chole, gravy, paneer dish (non-pakora/paratha/tikka), or
 * rice/pulao/biryani/khichdi.
 * @param {unknown} name
 * @returns {boolean}
 */
export function isKatoriDishName(name) {
  const clean = cleanPhotoDishName(name);
  if (!clean) return false;
  if (/\bkadhi\b/i.test(clean) || /कढ़ी/.test(clean)) return true;
  if (DEVANAGARI_NON_KATORI_RE.test(clean)) return false;
  if (DEVANAGARI_KATORI_RE.test(clean)) return true;
  if (PANEER_TIKKA_DRY_RE.test(clean) && !GRAVY_WORD_RE.test(clean)) return false;
  if (NON_KATORI_WRAPPER_RE.test(clean)) return false;
  if (KATORI_FORCE_RE.test(clean)) return true;
  if (/\bpaneer\b/i.test(clean)) return true;
  return false;
}

/**
 * Resolves the portion type for an item shown in photo screens.
 * Spoonable dishes always resolve to "katori" even if a stale/bad payload had
 * count > 1, unit: "pieces", or portionType: "countable".
 * @param {object} item
 * @returns {"countable" | "katori" | "cup" | "glass" | "tbsp" | "grams" | "custom"}
 */
export function resolvePhotoPortionType(item) {
  if (!item || typeof item !== "object") return "grams";
  const name = item.item || item.dish || item.name || "";
  if (isKatoriDishName(name)) {
    return "katori";
  }
  return classifyPortionType(item);
}

/**
 * Returns a display-safe normalized item for photo screens.
 * Preserves grams, low, high, per100g, kcal, protein, carbs, and fat while
 * forcing katori unit/portionType and count: 1 for spoonable dishes.
 * @param {object} item
 * @returns {object}
 */
export function normalizePhotoItemForDisplay(item) {
  if (!item || typeof item !== "object") return item;
  const name = item.item || item.dish || item.name || "";
  if (!isKatoriDishName(name)) {
    return item;
  }
  return {
    ...item,
    count: 1,
    unit: "katori",
    portionType: "katori",
    gramsPerPiece: null
  };
}

/**
 * Steps a photo item's portion up (+1) or down (-1), ensuring spoonable dishes
 * always step by half a katori (75 g), never by piece.
 * @param {object} item
 * @param {1 | -1} direction
 * @returns {object}
 */
export function stepPhotoItemPortion(item, direction) {
  if (!item || typeof item !== "object") return item;
  const normalized = normalizePhotoItemForDisplay(item);
  return stepItemPortion(normalized, direction);
}

/**
 * Formats a positive numeric value rounded to the nearest quarter using Unicode ¼, ½, ¾.
 * @param {number} value
 * @returns {string}
 */
export function formatQuarterFraction(value) {
  if (!Number.isFinite(value) || value <= 0) return "0";
  const snapped = Math.round(value * 4) / 4;
  if (snapped <= 0) return "0";
  const whole = Math.floor(snapped + 1e-9);
  const rem = Math.round((snapped - whole) * 4);
  if (rem === 0) return String(whole);
  const frac = rem === 1 ? "¼" : rem === 2 ? "½" : "¾";
  return whole > 0 ? `${whole}${frac}` : frac;
}

/**
 * Formats an item's portion string for ResultScreen and FixScreen using non-breaking
 * spaces between number and unit, and always using "katori" for spoonable dishes.
 * @param {object} item
 * @returns {string}
 */
export function formatPhotoPortion(item) {
  if (!item || typeof item !== "object") return "";
  const type = resolvePhotoPortionType(item);

  if (type === "custom") {
    return item.manualAmountText || "Custom";
  }

  let qty =
    typeof item.quantity === "number" && Number.isFinite(item.quantity) && type !== "katori"
      ? item.quantity
      : null;

  if (qty === null) {
    if (
      type === "countable" &&
      typeof item.count === "number" &&
      Number.isFinite(item.count)
    ) {
      qty = item.count;
    } else if (typeof item.grams === "number" && Number.isFinite(item.grams)) {
      const denom =
        type === "katori"
          ? KATORI_GRAMS
          : type === "cup"
            ? CUP_GRAMS
            : type === "glass"
              ? GLASS_GRAMS
              : type === "tbsp"
                ? TBSP_GRAMS
                : getPortionStepGrams(item) || KATORI_GRAMS;
      qty = denom > 0 ? item.grams / denom : 1;
    } else if (typeof item.quantity === "number" && Number.isFinite(item.quantity)) {
      qty = item.quantity;
    } else {
      qty =
        type !== "katori" && typeof item.count === "number" && Number.isFinite(item.count)
          ? item.count
          : 1;
    }
  }

  if (item.asTake === true) {
    return formatNumberUnit("take", formatFractionNumber(qty));
  }

  if (type === "countable") {
    return String(Math.max(0, Math.round(qty)));
  }

  if (type === "grams") {
    const grams =
      typeof item.grams === "number" && Number.isFinite(item.grams) ? item.grams : qty;
    return formatNumberUnit(Math.round(Math.max(0, grams)), "g");
  }

  if (type === "katori") {
    return formatNumberUnit(formatFractionNumber(qty), "katori");
  }

  if (type === "cup") {
    const frac = formatFractionNumber(qty);
    return formatNumberUnit(frac, qty <= 1 ? "cup" : "cups");
  }

  if (type === "glass") {
    const frac = formatFractionNumber(qty);
    return formatNumberUnit(frac, qty <= 1 ? "glass" : "glasses");
  }

  if (type === "tbsp") {
    return formatNumberUnit(formatFractionNumber(qty), "tbsp");
  }

  return formatNumberUnit(formatFractionNumber(qty), "katori");
}

/**
 * Formats the "Likely …" range note on FixScreen using non-breaking spaces
 * between numbers and units. Spoonable dishes ALWAYS use "katori" (never "pieces").
 * @param {object} item
 * @param {string} sourceLabel
 * @returns {string}
 */
export function formatPhotoLikelyRangeText(item, sourceLabel = "Typical value") {
  const safeSource = String(sourceLabel || "Typical value").trim();
  const low = item?.low;
  const high = item?.high;

  if (
    typeof low !== "number" ||
    typeof high !== "number" ||
    !Number.isFinite(low) ||
    !Number.isFinite(high) ||
    high <= 0
  ) {
    return `${safeSource}.`;
  }

  const normalized = normalizePhotoItemForDisplay(item);
  const type = resolvePhotoPortionType(normalized);

  if (type === "grams" || type === "custom") {
    const lowR = Math.round(Math.max(0, low));
    const highR = Math.round(Math.max(lowR, high));
    if (lowR === highR) {
      return `About ${formatNumberUnit(lowR, "g")}. ${safeSource}.`;
    }
    return `Likely ${lowR} to ${formatNumberUnit(highR, "g")}. ${safeSource}.`;
  }

  const unitGrams =
    type === "katori"
      ? KATORI_GRAMS
      : type === "cup"
        ? CUP_GRAMS
        : type === "glass"
          ? GLASS_GRAMS
          : type === "tbsp"
            ? TBSP_GRAMS
            : getPortionStepGrams(normalized) || 40;

  const lowUnits = Math.max(0, low / unitGrams);
  const highUnits = Math.max(lowUnits, high / unitGrams);
  const fmt = type === "katori" ? formatQuarterFraction : formatFractionNumber;
  const lowText = fmt(lowUnits);
  const highText = fmt(highUnits);

  let unitWord = "katori";
  if (type === "countable") {
    unitWord = highUnits <= 1 ? "piece" : "pieces";
  } else if (type === "cup") {
    unitWord = highUnits <= 1 ? "cup" : "cups";
  } else if (type === "glass") {
    unitWord = highUnits <= 1 ? "glass" : "glasses";
  } else if (type === "tbsp") {
    unitWord = "tbsp";
  }

  if (lowText === highText) {
    return `About ${formatNumberUnit(lowText, unitWord)}. ${safeSource}.`;
  }
  return `Likely ${lowText} to ${formatNumberUnit(highText, unitWord)}. ${safeSource}.`;
}

/**
 * Returns true if an item carries a finite labelPos coordinate within [5, 95] percent.
 * @param {unknown} item
 * @returns {boolean}
 */
export function hasValidLabelBox(item) {
  if (!item || typeof item !== "object") return false;
  const pos = item.labelPos;
  if (!pos || typeof pos !== "object") return false;
  const { x, y } = pos;
  return (
    typeof x === "number" &&
    typeof y === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= LABEL_MIN_PCT &&
    x <= LABEL_MAX_PCT &&
    y >= LABEL_MIN_PCT &&
    y <= LABEL_MAX_PCT
  );
}

/**
 * Keeps only items with valid labelPos boxes inside [5, 95] percent.
 * Drops missing, NaN, Infinity, non-numeric, or out-of-range coordinates.
 * @param {Array<object>} items
 * @returns {Array<object>}
 */
export function filterValidLabelBoxes(items) {
  if (!Array.isArray(items)) return [];
  return items.filter(hasValidLabelBox);
}

/**
 * Format a label string shown on the photo overlay.
 * - Sentence-cases English dish names via formatDishName; Hindi/Devanagari untouched.
 * - Never shows piece counts on katori dishes.
 * - Uses non-breaking space via formatNumberUnit between count and dish name.
 * @param {object} item
 * @param {{ showCount?: boolean, isCountable?: boolean }} [options]
 * @returns {string}
 */
export function formatPhotoLabelText(item, { showCount = true, isCountable = false } = {}) {
  const rawName = String(item?.item || item?.dish || item?.name || "Item").trim();
  const baseName = formatDishName(rawName) || "Item";
  const isUncertain = item?.confidence === "low";
  const count = Number(item?.count);
  const canShowCount =
    showCount && isCountable && !isKatoriDishName(rawName) && Number.isFinite(count) && count > 1;

  let label = baseName;
  if (canShowCount) {
    const roundedCount = Math.round(count);
    const countedName = DEVANAGARI_RE.test(baseName)
      ? baseName
      : baseName.charAt(0).toLowerCase() + baseName.slice(1);
    label = formatNumberUnit(roundedCount, countedName);
  }

  if (isUncertain && !label.endsWith("?")) {
    label = `${label}?`;
  }

  return label;
}

/**
 * Capitalize a mealType for headings (e.g. "dinner" -> "Dinner").
 * @param {string} mealType
 * @returns {string}
 */
export function formatMealTypeLabel(mealType) {
  const raw = String(mealType || "meal").trim().toLowerCase();
  if (!raw) return "Meal";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}
