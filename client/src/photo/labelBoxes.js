/**
 * Pure label-box validation, unit normalization, and display formatting helpers
 * for meal photo screens. Kept free of JSX/CSS so Node tests can import directly.
 */

import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { recalculateItemFromGrams, stepItemPortion } from "../lib/nutrition.js";
import {
  CUP_GRAMS,
  GLASS_GRAMS,
  HANDFUL_GRAMS,
  KATORI_GRAMS,
  MAX_ITEM_GRAMS,
  PLATE_GRAMS,
  TBSP_GRAMS,
  TSP_GRAMS,
  classifyPortionType,
  formatFractionNumber,
  formatNaturalPortion,
  getPortionStepGrams,
  lookupDishPortion
} from "../lib/portions.js";
import { isCondimentDishName } from "../../../data/dishMatch.js";
import {
  getCanonicalDishUnit,
  isPlateUnitDish,
  normalizeItemUnitAndAmount
} from "../../../data/portionLimits.js";

export const LABEL_MIN_PCT = 5;
export const LABEL_MAX_PCT = 95;
export const BOX_2D_MIN = 0;
export const BOX_2D_MAX = 1000;
export const BOX_2D_MAX_AREA_RATIO = 0.8;
export const PHOTO_OBJECT_POSITION = Object.freeze({ x: 0.5, y: 0.4 });
export const LABEL_EDGE_PADDING_PX = 8;
export const LABEL_GAP_PX = 6;
export const LABEL_DEFAULT_HEIGHT_PX = 26;
export const LABEL_MAX_WIDTH_PX = 156;

const NON_KATORI_WRAPPER_RE =
  /\b(pakor[ae]|pakod[ae]|parath?a|parotta|roll|wrap|sandwich|burger|cutlet|tikki|kachori|samosa|vada|wada|bhalla|naan|kulcha|dosa|idli|uttapam|uthappam|chilla|cheela|pattice|patties|momo|momos|puff|toast|slice|bread|roti|chapati|phulka|puri|poori|bhakri|thepla|biscuit|cookie|papad|papadum|fryums?|maggi|maggie|yippee|noodles?|ramen|chips?|crisps?|kurkure|rings?|bhujia|namkeen|mixture|sev|popcorn|wafer|rusk|chocolate|bar|candy|kinder|bottle|can|drink|cola|coke|pepsi|sprite|thums?\s*up|maaza|frooti|juice|lassi|shake|smoothie|milkshake|soda|water|pizza|fruit|dragon\s*fruit|apple|banana|mango|orange|papaya|watermelon|grape|kiwi|guava|pomegranate|strawberry|melon|pear|peach|plum|chikoo|lychee|packet|pack|scoop|whey|cake|pastry|brownie|ice\s*cream|kulfi|cone)\b/i;

const KATORI_FORCE_RE =
  /\b(kadhi|curry|gravy|sab[zj]i|bhaji|dal|daal|dhal|sambh?ar|rasam|rajma|rajmah|chole|chhole|curd|dahi|raita|rice|chawal|pulao|pulav|biryani|khichdi|makhani|korma|kurma|bhurji|do\s+pyaza|kofta|palak|saag|matar|mutter|chana|lobia|yogh?urt|paneer\s+butter|kadai\s+paneer|shahi\s+paneer|chilli\s+paneer|chili\s+paneer|plain\s+paneer|mix(?:ed)?\s+veg|baingan|bhindi|gobh?i|dum\s+aloo|aloo\s+jeera|lauki|turai|tori|tinda|karela|kootu|gatte|mushroom|soya|(?:paneer|chicken|egg|chana|rajma|bhindi|tinda|mushroom|mutton|fish|aloo)\s+masala)\b/i;

const EXPLICIT_NON_KATORI_UNIT_SET = new Set([
  "packet",
  "small_packet",
  "full_packet",
  "bottle",
  "can",
  "bar",
  "scoop",
  "slice",
  "ml",
  "plate",
  "bowl",
  "glass",
  "cup",
  "grams",
  "gram",
  "g",
  "katori",
  "tablespoon",
  "teaspoon",
  "tbsp",
  "tsp",
  "handful",
]);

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
  if (isCondimentDishName(clean)) return false;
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
  if (isCondimentDishName(name)) {
    return "tbsp";
  }
  const explicitUnit = String(item.unit || "").trim().toLowerCase();
  if (explicitUnit === "plate" && !isPlateUnitDish(name)) {
    const normalized = normalizeItemUnitAndAmount(item, { isMealItem: true }).item;
    return classifyPortionType(normalized);
  }
  if (
    EXPLICIT_NON_KATORI_UNIT_SET.has(explicitUnit) ||
    item.isPackaged === true ||
    item.form === "packaged" ||
    item.form === "drink" ||
    item.form === "fruit" ||
    item.form === "restaurant_dish"
  ) {
    return classifyPortionType(item);
  }
  if (/\bfryums?\b/i.test(name) || item.unit === "handful" || item.portionType === "handful") {
    return "handful";
  }
  if (isKatoriDishName(name)) {
    return "katori";
  }
  return classifyPortionType(item);
}

/**
 * Returns a display-safe normalized item for photo screens.
 * Preserves grams, low, high, per100g, kcal, protein, carbs, and fat while
 * forcing tablespoon for condiments, handful for fryums, and katori unit/portionType
 * and count: 1 for spoonable mess dishes — NEVER for packaged/drink/fruit/restaurant items!
 * @param {object} item
 * @returns {object}
 */
export function normalizePhotoItemForDisplay(item) {
  if (!item || typeof item !== "object") return item;
  if (item.lookupStatus === "loading" || item.lookupStatus === "failed") {
    return item;
  }
  const name = item.item || item.dish || item.name || "";
  const explicitUnit = String(item.unit || "").trim().toLowerCase();
  if (item.customGrams === true && (explicitUnit === "grams" || explicitUnit === "ml")) {
    return item;
  }
  if (isCondimentDishName(name)) {
    return {
      ...item,
      count: 1,
      unit: "tablespoon",
      portionType: "tbsp",
      gramsPerPiece: null
    };
  }
  if (explicitUnit === "plate" && !isPlateUnitDish(name)) {
    return normalizeItemUnitAndAmount(item, { isMealItem: true }).item;
  }
  if (
    EXPLICIT_NON_KATORI_UNIT_SET.has(explicitUnit) ||
    item.isPackaged === true ||
    item.form === "packaged" ||
    item.form === "drink" ||
    item.form === "fruit" ||
    item.form === "restaurant_dish"
  ) {
    return item;
  }
  if (/\bfryums?\b/i.test(name) || item.unit === "handful" || item.portionType === "handful") {
    return {
      ...item,
      count: 1,
      unit: "handful",
      portionType: "handful",
      gramsPerPiece: null
    };
  }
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

const HALF_STEP_PHOTO_TYPES = new Set([
  "katori",
  "cup",
  "glass",
  "tbsp",
  "tsp",
  "bowl",
  "plate"
]);

const PACK_CONTAINER_PHOTO_TYPES = new Set([
  "packet",
  "small_packet",
  "bottle",
  "can",
  "bar",
  "scoop"
]);

/**
 * Computes the natural-unit quantity derived from the item's grams (the single
 * source of truth for both display text and + / - stepping).
 * @param {object} item
 * @returns {{ type: string, denom: number, qty: number }}
 */
export function getPhotoDisplayQuantity(item) {
  const type = resolvePhotoPortionType(item);
  const name = item?.item || item?.dish || item?.name || "";
  let denom = 0;
  if (type === "katori") denom = KATORI_GRAMS;
  else if (type === "cup") denom = CUP_GRAMS;
  else if (type === "glass") denom = GLASS_GRAMS;
  else if (type === "tbsp") denom = TBSP_GRAMS;
  else if (type === "tsp") denom = TSP_GRAMS;
  else if (type === "handful") denom = HANDFUL_GRAMS;
  else if (type === "bowl") denom = 180;
  else if (type === "plate") {
    const spec = lookupDishPortion(name);
    denom = spec?.unit === "plate" && spec.gramsPerUnit > 0 ? spec.gramsPerUnit : PLATE_GRAMS;
  } else if (type === "countable" || type === "slice") {
    denom = getPortionStepGrams(item) || 40;
  }

  const isPhotoLike = item?.fromPhoto === true || hasValidLabelBox(item);
  const hasExplicitNonOneQty =
    typeof item?.quantity === "number" &&
    Number.isFinite(item.quantity) &&
    item.quantity > 0 &&
    item.quantity !== 1;

  let qty;
  if (
    (isPhotoLike || !hasExplicitNonOneQty) &&
    typeof item?.grams === "number" &&
    Number.isFinite(item.grams) &&
    item.grams >= 0 &&
    denom > 0
  ) {
    qty = item.grams / denom;
  } else if (
    typeof item?.quantity === "number" &&
    Number.isFinite(item.quantity) &&
    item.quantity > 0
  ) {
    qty = item.quantity;
  } else if (
    type !== "katori" &&
    typeof item?.count === "number" &&
    Number.isFinite(item.count) &&
    item.count > 0
  ) {
    qty = item.count;
  } else {
    qty = 1;
  }

  return { type, denom, qty };
}

/**
 * Steps a photo item's portion up (+1) or down (-1), starting from the amount
 * currently shown on screen (derived from grams).
 * @param {object} item
 * @param {1 | -1} direction
 * @returns {object}
 */
export function stepPhotoItemPortion(item, direction) {
  if (!item || typeof item !== "object") return item;
  const normalized = normalizePhotoItemForDisplay(item);
  const type = resolvePhotoPortionType(normalized);
  const step = getPortionStepGrams(normalized);
  if (
    typeof normalized.grams !== "number" ||
    !Number.isFinite(normalized.grams) ||
    step <= 0
  ) {
    return normalized;
  }
  if (
    type === "grams" ||
    type === "ml" ||
    PACK_CONTAINER_PHOTO_TYPES.has(type)
  ) {
    return stepItemPortion(normalized, direction);
  }
  const { denom, qty } = getPhotoDisplayQuantity(normalized);
  if (HALF_STEP_PHOTO_TYPES.has(type) && denom > 0) {
    const shownQty = Math.max(0.5, Math.round(qty * 2) / 2);
    const nextQty = Math.max(0, Math.round((shownQty + direction * 0.5) * 10) / 10);
    const nextGrams = Math.min(MAX_ITEM_GRAMS, Math.max(0, Math.round(nextQty * denom * 10) / 10));
    return recalculateItemFromGrams(normalized, nextGrams);
  }
  if (type === "handful") {
    const shownCount = Math.max(1, Math.round(qty));
    const nextCount = Math.max(0, shownCount + direction);
    return recalculateItemFromGrams(
      normalized,
      Math.min(MAX_ITEM_GRAMS, Math.max(0, nextCount * step))
    );
  }
  if (type === "countable" || type === "slice") {
    const shownQty =
      qty > 0 && !Number.isInteger(qty)
        ? Math.max(0.5, Math.round(qty * 2) / 2)
        : Math.max(1, Math.round(qty));
    const nextCount = !Number.isInteger(shownQty)
      ? direction > 0
        ? Math.ceil(shownQty)
        : Math.floor(shownQty)
      : Math.max(0, shownQty + direction);
    return recalculateItemFromGrams(
      normalized,
      Math.min(MAX_ITEM_GRAMS, Math.max(0, nextCount * step))
    );
  }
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

  if (item.asTake !== true && type !== "katori" && type !== "cup" && type !== "glass" && type !== "tbsp" && type !== "handful") {
    const natural = formatNaturalPortion(item, { nbsp: true });
    if (natural) return natural;
  }

  const { qty } = getPhotoDisplayQuantity(item);

  if (item.asTake === true) {
    const safeTake = type === "countable" || type === "handful" ? Math.max(1, Math.round(qty)) : Math.max(0.5, qty);
    return formatNumberUnit("take", formatFractionNumber(safeTake));
  }

  if (type === "countable") {
    if (!Number.isInteger(qty) && qty > 0) {
      return formatFractionNumber(qty);
    }
    return String(Math.max(1, Math.round(qty)));
  }

  if (type === "handful") {
    const count = Math.max(1, Math.round(qty));
    return formatNumberUnit(count, count === 1 ? "handful" : "handfuls");
  }

  if (type === "grams") {
    const grams =
      typeof item.grams === "number" && Number.isFinite(item.grams) ? item.grams : qty;
    return formatNumberUnit(Math.max(1, Math.round(grams)), "g");
  }

  if (type === "katori") {
    return formatNumberUnit(formatFractionNumber(Math.max(0.5, qty)), "katori");
  }

  if (type === "cup") {
    const clamped = Math.max(0.5, qty);
    const frac = formatFractionNumber(clamped);
    return formatNumberUnit(frac, clamped <= 1 ? "cup" : "cups");
  }

  if (type === "glass") {
    const clamped = Math.max(0.5, qty);
    const frac = formatFractionNumber(clamped);
    return formatNumberUnit(frac, clamped <= 1 ? "glass" : "glasses");
  }

  if (type === "tbsp") {
    return formatNumberUnit(formatFractionNumber(Math.max(0.5, qty)), "tbsp");
  }

  if (type === "tsp") {
    return formatNumberUnit(formatFractionNumber(Math.max(0.5, qty)), "tsp");
  }

  return formatNumberUnit(formatFractionNumber(Math.max(0.5, qty)), "katori");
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
            : type === "handful"
              ? HANDFUL_GRAMS
              : getPortionStepGrams(normalized) || 40;

  const minUnits =
    type === "countable" || type === "handful"
      ? 1
      : type === "katori"
        ? 0.25
        : 0.5;
  const lowUnits = Math.max(minUnits, low / unitGrams);
  const highUnits = Math.max(lowUnits, high / unitGrams);
  const fmt =
    type === "katori"
      ? formatQuarterFraction
      : type === "handful" || type === "countable"
        ? (v) => String(Math.max(1, Math.round(v)))
        : formatFractionNumber;
  const lowText = fmt(lowUnits);
  const highText = fmt(highUnits);

  let unitWord = "katori";
  if (type === "countable") {
    unitWord = Math.round(highUnits) <= 1 ? "piece" : "pieces";
  } else if (type === "handful") {
    unitWord = Math.round(highUnits) <= 1 ? "handful" : "handfuls";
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
 * Validates a normalized bounding box `box_2d = [ymin, xmin, ymax, xmax]` in [0, 1000].
 * Rejects non-arrays, wrong lengths, non-finite/out-of-range coordinates,
 * ymin >= ymax, xmin >= xmax, and whole-picture boxes (area >= 80%).
 * @param {unknown} box
 * @returns {boolean}
 */
export function isValidBox2d(box) {
  if (!Array.isArray(box) || box.length !== 4) return false;
  for (const coord of box) {
    if (
      typeof coord !== "number" ||
      !Number.isFinite(coord) ||
      coord < BOX_2D_MIN ||
      coord > BOX_2D_MAX
    ) {
      return false;
    }
  }
  const [ymin, xmin, ymax, xmax] = box;
  if (ymin >= ymax || xmin >= xmax) return false;
  const areaRatio = ((xmax - xmin) * (ymax - ymin)) / (BOX_2D_MAX * BOX_2D_MAX);
  return areaRatio < BOX_2D_MAX_AREA_RATIO;
}

/**
 * Derives a `[5, 95]` percentage label anchor `{ x, y }` from a valid `box_2d`.
 * @param {[number, number, number, number]} box
 * @returns {{ x: number, y: number } | null}
 */
export function deriveLabelPosFromBox2d(box) {
  if (!isValidBox2d(box)) return null;
  const [ymin, xmin, ymax, xmax] = box;
  return {
    x: Math.round(Math.min(LABEL_MAX_PCT, Math.max(LABEL_MIN_PCT, (xmin + xmax) / 20)) * 10) / 10,
    y: Math.round(Math.min(LABEL_MAX_PCT, Math.max(LABEL_MIN_PCT, (ymin + ymax) / 20)) * 10) / 10
  };
}

function isValidLabelPos(pos) {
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
 * Returns true if an item carries a valid `box_2d` (or `boxes_2d`) OR a finite
 * `labelPos` (or `labelPositions`) within [5, 95] percent.
 * @param {unknown} item
 * @returns {boolean}
 */
export function hasValidLabelBox(item) {
  if (!item || typeof item !== "object") return false;
  if (Array.isArray(item.boxes_2d) && item.boxes_2d.some(isValidBox2d)) return true;
  if (isValidBox2d(item.box_2d)) return true;
  if (Array.isArray(item.labelPositions) && item.labelPositions.some(isValidLabelPos)) return true;
  return isValidLabelPos(item.labelPos);
}

/**
 * Keeps only items with valid `box_2d` or `labelPos` coordinates.
 * Drops missing, NaN, Infinity, non-numeric, whole-picture, or out-of-range boxes.
 * @param {Array<object>} items
 * @returns {Array<object>}
 */
export function filterValidLabelBoxes(items) {
  if (!Array.isArray(items)) return [];
  return items.filter(hasValidLabelBox);
}

/**
 * Projects a normalized image point `(nx, ny)` in `[0, 1]` through CSS
 * `object-fit: cover` with the given `objectPosition` into container pixels.
 * When natural image dimensions are missing/invalid, maps directly into container pixels.
 * @param {number} nx
 * @param {number} ny
 * @param {{
 *   containerWidth: number,
 *   containerHeight: number,
 *   naturalWidth?: number,
 *   naturalHeight?: number,
 *   objectPosition?: { x: number, y: number }
 * }} dims
 * @returns {{ x: number, y: number, renderedWidth: number, renderedHeight: number, offsetX: number, offsetY: number }}
 */
export function projectNormalizedPointToCover(
  nx,
  ny,
  {
    containerWidth,
    containerHeight,
    naturalWidth = 0,
    naturalHeight = 0,
    objectPosition = PHOTO_OBJECT_POSITION
  }
) {
  const cw = Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 0;
  const ch = Number.isFinite(containerHeight) && containerHeight > 0 ? containerHeight : 0;
  const posX = Number.isFinite(objectPosition?.x) ? objectPosition.x : PHOTO_OBJECT_POSITION.x;
  const posY = Number.isFinite(objectPosition?.y) ? objectPosition.y : PHOTO_OBJECT_POSITION.y;

  const hasNatural =
    Number.isFinite(naturalWidth) &&
    naturalWidth > 0 &&
    Number.isFinite(naturalHeight) &&
    naturalHeight > 0;

  if (!hasNatural || cw === 0 || ch === 0) {
    return {
      x: nx * cw,
      y: ny * ch,
      renderedWidth: cw,
      renderedHeight: ch,
      offsetX: 0,
      offsetY: 0
    };
  }

  const scale = Math.max(cw / naturalWidth, ch / naturalHeight);
  const renderedWidth = naturalWidth * scale;
  const renderedHeight = naturalHeight * scale;
  const offsetX = (cw - renderedWidth) * posX;
  const offsetY = (ch - renderedHeight) * posY;

  return {
    x: offsetX + nx * renderedWidth,
    y: offsetY + ny * renderedHeight,
    renderedWidth,
    renderedHeight,
    offsetX,
    offsetY
  };
}

/**
 * Projects a validated `box_2d = [ymin, xmin, ymax, xmax]` (0..1000) through
 * CSS `object-fit: cover` into container pixel coordinates and center.
 * @param {[number, number, number, number]} box2d
 * @param {{
 *   containerWidth: number,
 *   containerHeight: number,
 *   naturalWidth?: number,
 *   naturalHeight?: number,
 *   objectPosition?: { x: number, y: number }
 * }} dims
 */
export function projectBox2dToCover(box2d, dims) {
  if (!isValidBox2d(box2d)) return null;
  const [ymin, xmin, ymax, xmax] = box2d;
  const topLeft = projectNormalizedPointToCover(xmin / 1000, ymin / 1000, dims);
  const bottomRight = projectNormalizedPointToCover(xmax / 1000, ymax / 1000, dims);
  return {
    left: topLeft.x,
    top: topLeft.y,
    right: bottomRight.x,
    bottom: bottomRight.y,
    centerX: (topLeft.x + bottomRight.x) / 2,
    centerY: (topLeft.y + bottomRight.y) / 2,
    width: Math.max(0, bottomRight.x - topLeft.x),
    height: Math.max(0, bottomRight.y - topLeft.y)
  };
}

/**
 * Conservative pixel size estimate for a `.pc-photo-label` pill so non-overlap
 * layout works deterministically both before DOM measurement and in Node tests.
 * @param {string} text
 * @returns {{ width: number, height: number }}
 */
export function estimatePhotoLabelSize(text) {
  const len = String(text || "").length;
  const width = Math.min(LABEL_MAX_WIDTH_PX, Math.max(40, Math.round(len * 8.2 + 18)));
  return { width, height: LABEL_DEFAULT_HEIGHT_PX };
}

function clampLabelCenter(x, y, width, height, cw, ch, edgePadding) {
  const minX = Math.min(cw / 2, edgePadding + width / 2);
  const maxX = Math.max(cw / 2, cw - edgePadding - width / 2);
  const minY = Math.min(ch / 2, edgePadding + height / 2);
  const maxY = Math.max(ch / 2, ch - edgePadding - height / 2);
  const cx = Math.min(maxX, Math.max(minX, x));
  const cy = Math.min(maxY, Math.max(minY, y));
  return {
    x: cx,
    y: cy,
    clamped: Math.abs(cx - x) > 0.01 || Math.abs(cy - y) > 0.01
  };
}

function rectsOverlapWithGap(a, b, gap) {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  return dx < (a.width + b.width) / 2 + gap && dy < (a.height + b.height) / 2 + gap;
}

function overlapsAnyPlaced(candidate, placed, gap) {
  for (const other of placed) {
    if (rectsOverlapWithGap(candidate, other, gap)) return true;
  }
  return false;
}

/**
 * Projects valid dish labels through `object-fit: cover`, runs deterministic
 * non-overlap separation, and clamps every label strictly inside the picture.
 * @param {Array<object>} items
 * @param {{
 *   containerWidth: number,
 *   containerHeight: number,
 *   naturalWidth?: number,
 *   naturalHeight?: number,
 *   objectPosition?: { x: number, y: number },
 *   edgePadding?: number,
 *   gap?: number,
 *   getLabelText?: (item: object, index: number) => string,
 *   measureLabel?: (item: object, text: string, index: number) => { width: number, height: number } | null | undefined
 * }} options
 * @returns {Array<{
 *   item: object,
 *   idx: number,
 *   labelText: string,
 *   anchorX: number,
 *   anchorY: number,
 *   x: number,
 *   y: number,
 *   width: number,
 *   height: number,
 *   leftPx: number,
 *   topPx: number,
 *   leftPct: number,
 *   topPct: number,
 *   clamped: boolean
 * }>}
 */
export function layoutPhotoLabels(
  items,
  {
    containerWidth,
    containerHeight,
    naturalWidth = 0,
    naturalHeight = 0,
    objectPosition = PHOTO_OBJECT_POSITION,
    edgePadding = LABEL_EDGE_PADDING_PX,
    gap = LABEL_GAP_PX,
    getLabelText = (item) => formatPhotoLabelText(item),
    measureLabel = null
  } = {}
) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const cw = Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 390;
  const ch = Number.isFinite(containerHeight) && containerHeight > 0 ? containerHeight : 292;
  const dims = { containerWidth: cw, containerHeight: ch, naturalWidth, naturalHeight, objectPosition };

  const nodes = [];
  let orderCounter = 0;
  items.forEach((item, idx) => {
    if (!hasValidLabelBox(item)) return;

    const anchors = [];
    const validBoxes = Array.isArray(item.boxes_2d)
      ? item.boxes_2d.filter(isValidBox2d)
      : [];
    if (validBoxes.length > 0) {
      for (const box of validBoxes) {
        const projected = projectBox2dToCover(box, dims);
        anchors.push({ anchorX: projected.centerX, anchorY: projected.centerY });
      }
    } else if (isValidBox2d(item.box_2d)) {
      const projected = projectBox2dToCover(item.box_2d, dims);
      anchors.push({ anchorX: projected.centerX, anchorY: projected.centerY });
    } else {
      const validPositions = Array.isArray(item.labelPositions)
        ? item.labelPositions.filter(isValidLabelPos)
        : [];
      const positionsToUse = validPositions.length > 0
        ? validPositions
        : isValidLabelPos(item.labelPos)
          ? [item.labelPos]
          : [];
      for (const pos of positionsToUse) {
        const projected = projectNormalizedPointToCover(pos.x / 100, pos.y / 100, dims);
        anchors.push({ anchorX: projected.x, anchorY: projected.y });
      }
    }

    if (anchors.length === 0) return;

    const labelText = String(getLabelText(item, idx) || "");
    const measured = typeof measureLabel === "function" ? measureLabel(item, labelText, idx) : null;
    const est = estimatePhotoLabelSize(labelText);
    const width =
      measured && Number.isFinite(measured.width) && measured.width > 0
        ? Math.min(cw - edgePadding * 2 > 0 ? cw - edgePadding * 2 : measured.width, measured.width)
        : Math.min(cw - edgePadding * 2 > 0 ? cw - edgePadding * 2 : est.width, est.width);
    const height =
      measured && Number.isFinite(measured.height) && measured.height > 0
        ? Math.min(ch - edgePadding * 2 > 0 ? ch - edgePadding * 2 : measured.height, measured.height)
        : Math.min(ch - edgePadding * 2 > 0 ? ch - edgePadding * 2 : est.height, est.height);

    anchors.forEach(({ anchorX, anchorY }, boxIdx) => {
      const clamped = clampLabelCenter(anchorX, anchorY, width, height, cw, ch, edgePadding);
      nodes.push({
        item,
        idx,
        boxIdx,
        _order: orderCounter,
        labelText,
        anchorX,
        anchorY,
        x: clamped.x,
        y: clamped.y,
        width,
        height,
        clamped: clamped.clamped
      });
      orderCounter += 1;
    });
  });

  if (nodes.length <= 1) {
    return nodes.map(({ _order: _unused, ...n }) => ({
      ...n,
      x: Math.round(n.x * 10) / 10,
      y: Math.round(n.y * 10) / 10,
      leftPx: Math.round(n.x * 10) / 10,
      topPx: Math.round(n.y * 10) / 10,
      leftPct: Math.round((n.x / cw) * 1000) / 10,
      topPct: Math.round((n.y / ch) * 1000) / 10
    }));
  }

  // Deterministic order: top-to-bottom, left-to-right, original node order tie-break.
  nodes.sort((a, b) => a.anchorY - b.anchorY || a.anchorX - b.anchorX || a._order - b._order);

  // Pass 1: iterative minimum-penetration repulsion with boundary clamping.
  const maxIterations = 80;
  for (let iter = 0; iter < maxIterations; iter += 1) {
    let anyOverlap = false;
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = nodes[i];
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minW = (a.width + b.width) / 2 + gap;
        const minH = (a.height + b.height) / 2 + gap;
        if (Math.abs(dx) >= minW || Math.abs(dy) >= minH) continue;

        anyOverlap = true;
        const overlapX = minW - Math.abs(dx);
        const overlapY = minH - Math.abs(dy);

        if (overlapY <= overlapX) {
          const dirY = dy !== 0 ? Math.sign(dy) : 1;
          const shift = overlapY / 2 + 0.5;
          a.y -= dirY * shift;
          b.y += dirY * shift;
        } else {
          const dirX = dx !== 0 ? Math.sign(dx) : 1;
          const shift = overlapX / 2 + 0.5;
          a.x -= dirX * shift;
          b.x += dirX * shift;
        }

        const ca = clampLabelCenter(a.x, a.y, a.width, a.height, cw, ch, edgePadding);
        a.x = ca.x;
        a.y = ca.y;
        a.clamped = a.clamped || ca.clamped;

        const cb = clampLabelCenter(b.x, b.y, b.width, b.height, cw, ch, edgePadding);
        b.x = cb.x;
        b.y = cb.y;
        b.clamped = b.clamped || cb.clamped;
      }
    }
    if (!anyOverlap) break;
  }

  // Verify whether repulsion resolved every overlap.
  let hasRemainingOverlap = false;
  for (let i = 0; i < nodes.length && !hasRemainingOverlap; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      if (rectsOverlapWithGap(nodes[i], nodes[j], gap)) {
        hasRemainingOverlap = true;
        break;
      }
    }
  }

  // Pass 2: deterministic candidate search fallback for tightly crowded corners.
  if (hasRemainingOverlap) {
    const placed = [];
    for (const node of nodes) {
      const start = clampLabelCenter(
        node.anchorX,
        node.anchorY,
        node.width,
        node.height,
        cw,
        ch,
        edgePadding
      );
      const stepY = node.height + gap;
      const stepX = 24;
      let best = null;
      let bestDistSq = Number.POSITIVE_INFINITY;

      const consider = (cx, cy) => {
        const clamped = clampLabelCenter(cx, cy, node.width, node.height, cw, ch, edgePadding);
        const candidate = { x: clamped.x, y: clamped.y, width: node.width, height: node.height };
        if (overlapsAnyPlaced(candidate, placed, gap)) return;
        const distSq = (clamped.x - node.anchorX) ** 2 + (clamped.y - node.anchorY) ** 2;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          best = clamped;
        }
      };

      consider(start.x, start.y);
      if (!best) {
        // Local ring search around anchor
        for (let r = 1; r <= 12; r += 1) {
          const dy = r * stepY;
          consider(start.x, start.y - dy);
          consider(start.x, start.y + dy);
          for (let rx = -r; rx <= r; rx += 1) {
            consider(start.x + rx * stepX, start.y - dy);
            consider(start.x + rx * stepX, start.y + dy);
          }
          consider(start.x - r * stepX, start.y);
          consider(start.x + r * stepX, start.y);
          if (best) break;
        }
      }

      if (!best) {
        // Full grid sweep inside safe bounds
        const minX = Math.min(cw / 2, edgePadding + node.width / 2);
        const maxX = Math.max(cw / 2, cw - edgePadding - node.width / 2);
        const minY = Math.min(ch / 2, edgePadding + node.height / 2);
        const maxY = Math.max(ch / 2, ch - edgePadding - node.height / 2);
        for (let gy = minY; gy <= maxY; gy += stepY) {
          for (let gx = minX; gx <= maxX; gx += stepX) {
            consider(gx, gy);
          }
        }
      }

      if (best) {
        node.x = best.x;
        node.y = best.y;
        node.clamped = node.clamped || best.clamped;
      }
      placed.push(node);
    }
  }

  // Restore original item + box order for stable React keys / tab order.
  nodes.sort((a, b) => a._order - b._order);

  return nodes.map(({ _order: _unused, ...n }) => ({
    ...n,
    x: Math.round(n.x * 10) / 10,
    y: Math.round(n.y * 10) / 10,
    leftPx: Math.round(n.x * 10) / 10,
    topPx: Math.round(n.y * 10) / 10,
    leftPct: Math.round((n.x / cw) * 1000) / 10,
    topPct: Math.round((n.y / ch) * 1000) / 10
  }));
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
