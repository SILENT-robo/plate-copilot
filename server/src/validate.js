/**
 * Strict validation and sanitization for Gemini outputs and Phase 2 API requests.
 */

import { cleanDishName } from './dishes.js';
import { findDishSpec, HANDFUL_GRAMS, KATORI_GRAMS, PLATE_GRAMS, TBSP_GRAMS } from '../../data/dishesTable.js';
import {
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  MAX_ITEM_GRAMS,
  MIN_ITEM_GRAMS,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
} from '../../data/limits.js';
import { isCondimentDishName, splitMultiDishLine } from '../../data/dishMatch.js';
import { getCanonicalDishUnit, isPlateUnitDish } from '../../data/portionLimits.js';
import { AppError } from './errors.js';
import { isNonDishMenuLine } from './menuLinkExtract.js';

export {
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
};

export const MAX_ITEMS = 30;
export const MAX_NAME_LENGTH = 80;
export const MAX_HINTS = 40;
export const MAX_FOOD_RESOLVE_NAMES = 40;
export const MAX_TEXT_LOG_LENGTH = 500;
export const MAX_COMMAND_TRANSCRIPT_LENGTH = 500;
export const VALID_COMMAND_INTENTS = new Set(['log_meal', 'swap_plan', 'delete_meal']);
export const VALID_COMMAND_DAYS = new Set(['today', 'tomorrow']);
export const MAX_MENU_DISHES_PER_MEAL = 40;
export const MAX_CANTEEN_ITEMS = 60;
export const MAX_CANTEEN_ADDONS = 3;
export const MAX_SPREAD_GRAMS = 40;
export const MIN_GRAMS = MIN_ITEM_GRAMS;
export const MAX_GRAMS = MAX_ITEM_GRAMS;
export const MAX_KCAL_PER_100G = 900;
export const MAX_MACRO_PER_100G = 100;
export const BOX_2D_MIN = 0;
export const BOX_2D_MAX = 1000;
export const BOX_2D_MAX_AREA_RATIO = 0.8;

export const MEAL_TYPES = ['breakfast', 'lunch', 'snacks', 'dinner'];
export const VALID_MENU_DAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'any',
];
export const VALID_DIET_TYPES = new Set(['veg', 'egg', 'nonveg', 'unknown']);
export const ALLOWED_PLAN_UNITS = new Set([
  'pieces',
  'katori',
  'cup',
  'glass',
  'slice',
  'plate',
  'tablespoon',
  'handful',
  'serving',
]);

const VALID_CONFIDENCES = new Set(['high', 'medium', 'low']);
const VALID_MENU_DAY_SET = new Set(VALID_MENU_DAYS);
const MEAL_TYPE_SET = new Set(MEAL_TYPES);

const NON_KATORI_WRAPPER_RE =
  /\b(pakor[ae]|pakod[ae]|parath?a|parotta|roll|wrap|sandwich|burger|cutlet|tikki|kachori|samosa|vada|wada|bhalla|naan|kulcha|dosa|idli|uttapam|uthappam|chilla|cheela|pattice|patties|momo|momos|puff|toast|slice|bread|roti|chapati|phulka|puri|poori|bhatur[ae]|dhokla|fish\s+fry|french\s+fries|bhakri|thepla|biscuit|cookie|papad|papadum|fryums?)\b/i;

const KATORI_FORCE_RE =
  /\b(kadhi|curry|gravy|sab[zj]i|bhaji|dal|daal|dhal|sambh?ar|rasam|rajma|rajmah|chole|chhole|curd|dahi|raita|rice|chawal|pulao|pulav|biryani|khichdi|masala|makhani|korma|kurma|bhurji|do\s+pyaza|kofta|palak|saag|matar|mutter|chana|lobia|yogh?urt|paneer\s+butter|kadai\s+paneer|shahi\s+paneer|chilli\s+paneer|chili\s+paneer|plain\s+paneer|mix(?:ed)?\s+veg|baingan|bhindi|gobh?i|dum\s+aloo|aloo\s+jeera|lauki|turai|tori|tinda|karela|kootu|gatte|mushroom|soya)\b/i;

const DEVANAGARI_KATORI_RE =
  /(दाल|पनीर|चावल|दही|रायता|सब्जी|सब्ज़ी|राजमा|छोले|कढ़ी|सांभर|सांबर|रसम|खिचड़ी|खिचडी|पुलाव|बिरयानी|करी|ग्रेवी|मटर|पालक|चना)/;

const DEVANAGARI_NON_KATORI_RE =
  /(टिक्का|पराठा|पकोड़ा|पकौड़ा|पकौड़े|पकोड़े|रोटी|नान|कुलचा|समोसा|कचौरी|कचौड़ी|वड़ा|इडली|डोसा|रोल|सैंडविच)/;

const PANEER_TIKKA_DRY_RE = /\b(?:paneer|chicken)\s+tikka\b/i;
const GRAVY_WORD_RE = /\b(curry|gravy|masala|makhani|sab[zj]i)\b/i;

/**
 * Returns true if the dish is a spoonable dish that MUST always use unit "katori"
 * in photo results (never "pieces"): curry, dal, sabzi, curd, raita, sambar, kadhi,
 * rasam, rajma, chole, gravy, paneer dish (non-pakora/paratha/tikka), or
 * rice/pulao/biryani/khichdi.
 * @param {unknown} name
 * @returns {boolean}
 */
export function isKatoriDishName(name) {
  const clean = cleanDishName(name);
  if (!clean) {
    return false;
  }
  if (isCondimentDishName(clean)) {
    return false;
  }
  if (/\bkadhi\b/i.test(clean) || /कढ़ी/.test(clean)) {
    return true;
  }
  if (DEVANAGARI_NON_KATORI_RE.test(clean)) {
    return false;
  }
  if (DEVANAGARI_KATORI_RE.test(clean)) {
    return true;
  }
  if (PANEER_TIKKA_DRY_RE.test(clean) && !GRAVY_WORD_RE.test(clean)) {
    return false;
  }
  if (NON_KATORI_WRAPPER_RE.test(clean)) {
    return false;
  }
  if (KATORI_FORCE_RE.test(clean)) {
    return true;
  }
  if (/\bpaneer\b/i.test(clean)) {
    return true;
  }
  return false;
}

/**
 * Normalizes a photo item's unit. Spoonable dishes always return "katori" (never "pieces").
 * @param {unknown} itemName
 * @param {unknown} [rawUnit]
 * @returns {string | null}
 */
export function normalizePhotoUnit(itemName, rawUnit = null, dishCatalog = null) {
  if (isCondimentDishName(itemName)) {
    return 'tablespoon';
  }
  if (/\bfryums?\b/i.test(cleanDishName(itemName))) {
    return 'handful';
  }
  if (isKatoriDishName(itemName)) {
    return 'katori';
  }
  const spec = dishCatalog?.findExact?.(itemName) ?? findDishSpec(itemName);
  if (spec?.unit) {
    return spec.unit;
  }
  if (typeof rawUnit === 'string') {
    const trimmed = rawUnit.trim().toLowerCase();
    if (trimmed) {
      return getCanonicalDishUnit(itemName, trimmed, { allowUserUnit: false, dishCatalog });
    }
  }
  return null;
}

/**
 * Formats a positive numeric value rounded to the nearest quarter using Unicode ¼, ½, ¾.
 * @param {number} value
 * @returns {string}
 */
export function formatQuarterFraction(value) {
  if (!Number.isFinite(value) || value <= 0) {
    return '0';
  }
  const snapped = Math.round(value * 4) / 4;
  if (snapped <= 0) {
    return '0';
  }
  const whole = Math.floor(snapped + 1e-9);
  const rem = Math.round((snapped - whole) * 4);
  if (rem === 0) {
    return String(whole);
  }
  const frac = rem === 1 ? '¼' : rem === 2 ? '½' : '¾';
  return whole > 0 ? `${whole}${frac}` : frac;
}

/**
 * Generates a "Likely …" range string for a photo item using non-breaking spaces
 * between numbers and units. Spoonable dishes always use "katori".
 * @param {{ item?: string, dish?: string, name?: string, unit?: string, low?: number, high?: number }} item
 * @returns {string}
 */
export function formatPhotoLikelyRange(item) {
  if (!isPlainObject(item)) {
    return '';
  }
  const name = item.item ?? item.dish ?? item.name ?? '';
  const low = item.low;
  const high = item.high;
  if (!isFiniteNumber(low) || !isFiniteNumber(high) || high <= 0) {
    return '';
  }

  const unit = normalizePhotoUnit(name, item.unit);
  if (unit === 'katori') {
    const lowUnits = Math.max(0.25, low / KATORI_GRAMS);
    const highUnits = Math.max(lowUnits, high / KATORI_GRAMS);
    const lowText = formatQuarterFraction(lowUnits);
    const highText = formatQuarterFraction(highUnits);
    if (lowText === highText) {
      return `About ${lowText}\u00A0katori`;
    }
    return `Likely ${lowText} to ${highText}\u00A0katori`;
  }

  if (unit === 'tablespoon') {
    const lowUnits = Math.max(0.5, Math.round((low / TBSP_GRAMS) * 2) / 2);
    const highUnits = Math.max(lowUnits, Math.round((high / TBSP_GRAMS) * 2) / 2);
    const lowText = formatQuarterFraction(lowUnits);
    const highText = formatQuarterFraction(highUnits);
    if (lowText === highText) {
      return `About ${lowText}\u00A0tbsp`;
    }
    return `Likely ${lowText} to ${highText}\u00A0tbsp`;
  }

  if (unit === 'plate') {
    const spec = findDishSpec(name);
    const perPlate = spec?.unit === 'plate' && spec.gramsPerUnit > 0 ? spec.gramsPerUnit : PLATE_GRAMS;
    const lowUnits = Math.max(0.5, Math.round((low / perPlate) * 2) / 2);
    const highUnits = Math.max(lowUnits, Math.round((high / perPlate) * 2) / 2);
    const lowText = formatQuarterFraction(lowUnits);
    const highText = formatQuarterFraction(highUnits);
    const word = highUnits <= 1 ? 'plate' : 'plates';
    if (lowText === highText) {
      return `About ${lowText}\u00A0${word}`;
    }
    return `Likely ${lowText} to ${highText}\u00A0${word}`;
  }

  if (unit === 'handful') {
    const lowUnits = Math.max(1, Math.round(low / HANDFUL_GRAMS));
    const highUnits = Math.max(lowUnits, Math.round(high / HANDFUL_GRAMS));
    const word = highUnits <= 1 ? 'handful' : 'handfuls';
    if (lowUnits === highUnits) {
      return `About ${lowUnits}\u00A0${word}`;
    }
    return `Likely ${lowUnits} to ${highUnits}\u00A0${word}`;
  }

  const lowR = Math.round(Math.max(0, low));
  const highR = Math.round(Math.max(lowR, high));
  if (lowR === highR) {
    return `About ${lowR}\u00A0g`;
  }
  return `Likely ${lowR} to ${highR}\u00A0g`;
}

function unreadableError(message = 'Could not read the food estimate clearly. Please try again.') {
  return new AppError('UNREADABLE_REPLY', 502, message);
}

function invalidRequestError(message) {
  return new AppError('INVALID_REQUEST', 400, message);
}

/**
 * Parses model JSON text safely.
 * @param {string | undefined | null} rawText
 * @returns {unknown}
 */
export function parseModelJson(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw unreadableError();
  }
  try {
    return JSON.parse(rawText);
  } catch {
    throw unreadableError();
  }
}

function sanitizeName(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim().slice(0, MAX_NAME_LENGTH).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function capitalizeDishName(value) {
  const sanitized = sanitizeName(value);
  if (!sanitized) {
    return null;
  }
  return sanitized.charAt(0).toUpperCase() + sanitized.slice(1);
}

function sanitizeConfidence(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return VALID_CONFIDENCES.has(normalized) ? normalized : null;
}

function sanitizeDietType(value) {
  if (typeof value !== 'string') {
    return 'unknown';
  }
  const normalized = value.trim().toLowerCase();
  return VALID_DIET_TYPES.has(normalized) ? normalized : 'unknown';
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteInteger(value) {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Validates a normalized bounding box `box_2d = [ymin, xmin, ymax, xmax]` in [0, 1000].
 * Rejects non-arrays, wrong lengths, non-finite/out-of-range values, ymin >= ymax,
 * xmin >= xmax, and whole-picture boxes (area >= 80% of the frame).
 * Returns rounded `[ymin, xmin, ymax, xmax]` or `null` if invalid.
 * @param {unknown} rawBox
 * @returns {[number, number, number, number] | null}
 */
export function validateBox2d(rawBox) {
  if (!Array.isArray(rawBox) || rawBox.length !== 4) {
    return null;
  }
  for (const coord of rawBox) {
    if (!isFiniteNumber(coord) || coord < BOX_2D_MIN || coord > BOX_2D_MAX) {
      return null;
    }
  }
  const [rawYmin, rawXmin, rawYmax, rawXmax] = rawBox;
  if (rawYmin >= rawYmax || rawXmin >= rawXmax) {
    return null;
  }
  const width = rawXmax - rawXmin;
  const height = rawYmax - rawYmin;
  const areaRatio = (width * height) / (BOX_2D_MAX * BOX_2D_MAX);
  if (areaRatio >= BOX_2D_MAX_AREA_RATIO) {
    return null;
  }

  const ymin = Math.round(rawYmin * 10) / 10;
  const xmin = Math.round(rawXmin * 10) / 10;
  const ymax = Math.round(rawYmax * 10) / 10;
  const xmax = Math.round(rawXmax * 10) / 10;
  if (ymin >= ymax || xmin >= xmax) {
    return null;
  }
  return [ymin, xmin, ymax, xmax];
}

/**
 * Derives a `[5, 95]` percentage label anchor `{ x, y }` from a validated `box_2d`.
 * @param {[number, number, number, number]} box2d
 * @returns {{ x: number, y: number }}
 */
export function deriveLabelPosFromBox2d(box2d) {
  const [ymin, xmin, ymax, xmax] = box2d;
  const rawX = (xmin + xmax) / 20;
  const rawY = (ymin + ymax) / 20;
  return {
    x: Math.round(Math.min(95, Math.max(5, rawX)) * 10) / 10,
    y: Math.round(Math.min(95, Math.max(5, rawY)) * 10) / 10,
  };
}

export const PIECE_BOX_OVERLAP_THRESHOLD = 0.6;
export const MAX_PIECE_BOXES = 20;
export const MAX_FLATBREAD_EDGES_SEEN = 6;

const FLATBREAD_EDGES_EXCLUDE_RE =
  /\b(?:parath?a|parotta|bhatur[ae]|bhatoora|pani\s*puri|bhel\s*puri|sev\s*puri|dahi\s*puri|puri\s*bhaji|poori\s*bhaji)\b|(?:पराठा|पराठे|भटूरा|भटूरे|पानी\s*पूरी)/i;
const FLATBREAD_EDGES_INCLUDE_RE =
  /\b(?:roti|rotti|chapat+i|chappathi|phulka|fulka|puri|poori|pooree|naan|kulcha)\b|(?:रोटी|रोटियां|रोटियाँ|चपाती|फुलका|फुल्का|पूरी|पूड़ी|नान|कुलचा)/i;

/**
 * Returns true ONLY for flat breads eligible for `edgesSeen` stack/fan counting:
 * roti, chapati, phulka, puri, naan, and kulcha (never paratha, dosa, idli, vada, pakora, samosa, etc.).
 * @param {unknown} name
 * @returns {boolean}
 */
export function isFlatbreadForEdgesSeen(name) {
  const clean = cleanDishName(name);
  if (!clean) return false;
  if (FLATBREAD_EDGES_EXCLUDE_RE.test(clean)) return false;
  return FLATBREAD_EDGES_INCLUDE_RE.test(clean);
}

/**
 * Validates and deduplicates per-piece bounding boxes for counted foods.
 * Drops invalid boxes, boxes lying inside another box, and boxes overlapping
 * a kept box by more than 60% of the smaller box's area.
 * @param {unknown} rawPieces
 * @returns {Array<[number, number, number, number]>}
 */
export function dedupePieceBoxes(rawPieces) {
  if (!Array.isArray(rawPieces) || rawPieces.length === 0) {
    return [];
  }
  const validEntries = [];
  for (let i = 0; i < rawPieces.length && i < MAX_PIECE_BOXES; i += 1) {
    const box = validateBox2d(rawPieces[i]);
    if (!box) continue;
    const area = (box[2] - box[0]) * (box[3] - box[1]);
    if (area > 0) {
      validEntries.push({ box, area, index: i });
    }
  }
  // Larger boxes first (tie-break original order)
  validEntries.sort((a, b) => b.area - a.area || a.index - b.index);

  const kept = [];
  for (const cand of validEntries) {
    const [ay1, ax1, ay2, ax2] = cand.box;
    let duplicate = false;
    for (const prev of kept) {
      const [by1, bx1, by2, bx2] = prev.box;
      const candInsidePrev = ay1 >= by1 && ax1 >= bx1 && ay2 <= by2 && ax2 <= bx2;
      const prevInsideCand = by1 >= ay1 && bx1 >= ax1 && by2 <= ay2 && bx2 <= ax2;
      if (candInsidePrev || prevInsideCand) {
        duplicate = true;
        break;
      }
      const interY = Math.max(0, Math.min(ay2, by2) - Math.max(ay1, by1));
      const interX = Math.max(0, Math.min(ax2, bx2) - Math.max(ax1, bx1));
      const interArea = interX * interY;
      const minArea = Math.min(cand.area, prev.area);
      if (minArea > 0 && interArea / minArea > PIECE_BOX_OVERLAP_THRESHOLD) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) {
      kept.push(cand);
    }
  }

  return kept.map((entry) => entry.box);
}

/**
 * Parses optional multipart `hints` field safely for POST /api/analyze.
 * Trims, truncates each to 80 chars, deduplicates, and caps at 40 entries.
 * @param {unknown} rawHints
 * @returns {string[]}
 */
export function parseAnalyzeHints(rawHints) {
  if (rawHints === undefined || rawHints === null || rawHints === '') {
    return [];
  }

  let list = rawHints;
  if (typeof rawHints === 'string') {
    try {
      list = JSON.parse(rawHints);
    } catch {
      return [];
    }
  }

  if (!Array.isArray(list)) {
    return [];
  }

  const seen = new Set();
  const result = [];
  for (const entry of list) {
    const clean = sanitizeName(entry);
    if (!clean) {
      continue;
    }
    const key = clean.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(clean);
    if (result.length >= MAX_HINTS) {
      break;
    }
  }

  return result;
}

function sanitizeLooksLikeMenuDish(value) {
  if (value === true) {
    return 'true';
  }
  if (value === false) {
    return 'false';
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') {
      return 'true';
    }
    if (normalized === 'false') {
      return 'false';
    }
  }
  return 'unsure';
}

function sanitizeMenuMatch(value) {
  const clean = sanitizeName(value);
  if (!clean) {
    return null;
  }
  if (/^(none|null|n\/a|na|no\s*match|-)$/i.test(clean)) {
    return null;
  }
  return clean;
}

function sanitizeAlternatives(rawAlternatives, itemName) {
  if (!Array.isArray(rawAlternatives) || rawAlternatives.length === 0) {
    return [];
  }
  const seen = new Set();
  const baseClean = cleanDishName(itemName);
  if (baseClean) {
    seen.add(baseClean);
  }
  const out = [];
  for (const raw of rawAlternatives) {
    const clean = sanitizeName(raw);
    if (!clean) continue;
    const key = cleanDishName(clean);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * Validates stage 1 (FIND) model output.
 * Empty `items: []` returns `[]` so stage 2 can be skipped.
 * Non-empty `items` where all entries fail validation throws `UNREADABLE_REPLY`.
 * FIND never sees the menu and never adopts `menuMatch`.
 * @param {unknown} parsed
 */
export function validateFindOutput(parsed) {
  if (!isPlainObject(parsed) || !Array.isArray(parsed.items)) {
    throw unreadableError();
  }

  if (parsed.items.length === 0) {
    return [];
  }

  const valid = [];
  for (const raw of parsed.items) {
    if (!isPlainObject(raw)) {
      continue;
    }
    const seenAs = sanitizeName(raw.seenAs);
    const appearance = sanitizeName(raw.appearance);
    const directItem = sanitizeName(raw.item);
    const item = seenAs || directItem;
    const confidence = sanitizeConfidence(raw.confidence);
    if (!item || !confidence) {
      continue;
    }
    if (!isFiniteInteger(raw.count) || raw.count < 1) {
      continue;
    }
    const entry = {
      item,
      count: isKatoriDishName(item) ? 1 : raw.count,
      confidence,
    };
    if (appearance) {
      entry.appearance = appearance;
    }
    const validBox = validateBox2d(raw.box_2d);
    if (validBox) {
      entry.box_2d = validBox;
      entry.labelPos = deriveLabelPosFromBox2d(validBox);
    } else if (
      isFiniteNumber(raw.labelX) &&
      isFiniteNumber(raw.labelY) &&
      raw.labelX >= 5 &&
      raw.labelX <= 95 &&
      raw.labelY >= 5 &&
      raw.labelY <= 95
    ) {
      entry.labelPos = {
        x: Math.round(raw.labelX * 10) / 10,
        y: Math.round(raw.labelY * 10) / 10,
      };
    }
    valid.push(entry);
    if (valid.length >= MAX_ITEMS) {
      break;
    }
  }

  if (valid.length === 0) {
    throw unreadableError();
  }

  return valid;
}

/**
 * Validates stage 2 (PORTION) model output.
 * Empty `items: []` returns `[]`.
 * Non-empty `items` where all entries fail validation throws `UNREADABLE_REPLY`.
 * @param {unknown} parsed
 */
export function validatePortionOutput(parsed) {
  if (!isPlainObject(parsed) || !Array.isArray(parsed.items)) {
    throw unreadableError();
  }

  if (parsed.items.length === 0) {
    return [];
  }

  const valid = [];
  for (const raw of parsed.items) {
    if (!isPlainObject(raw)) {
      continue;
    }
    const item = sanitizeName(raw.item);
    const confidence = sanitizeConfidence(raw.confidence);
    if (!item || !confidence) {
      continue;
    }
    if (!isFiniteInteger(raw.count) || raw.count < 1) {
      continue;
    }
    if (
      !isFiniteInteger(raw.grams) ||
      !isFiniteInteger(raw.low) ||
      !isFiniteInteger(raw.high)
    ) {
      continue;
    }
    if (raw.grams < MIN_GRAMS || raw.grams > MAX_GRAMS) {
      continue;
    }
    if (raw.low < 0 || raw.low > raw.grams || raw.grams > raw.high) {
      continue;
    }
    if (
      !isFiniteInteger(raw.kcalPer100g) ||
      raw.kcalPer100g < 0 ||
      raw.kcalPer100g > MAX_KCAL_PER_100G
    ) {
      continue;
    }
    if (
      !isFiniteNumber(raw.proteinPer100g) ||
      raw.proteinPer100g < 0 ||
      raw.proteinPer100g > MAX_MACRO_PER_100G
    ) {
      continue;
    }
    if (
      !isFiniteNumber(raw.carbsPer100g) ||
      raw.carbsPer100g < 0 ||
      raw.carbsPer100g > MAX_MACRO_PER_100G
    ) {
      continue;
    }
    if (
      !isFiniteNumber(raw.fatPer100g) ||
      raw.fatPer100g < 0 ||
      raw.fatPer100g > MAX_MACRO_PER_100G
    ) {
      continue;
    }

    const menuMatch = sanitizeMenuMatch(raw.menuMatch);
    const appearance = sanitizeName(raw.appearance);
    const alternatives = sanitizeAlternatives(raw.alternatives, item);
    const validBox = validateBox2d(raw.box_2d);
    const isNonCounted =
      isKatoriDishName(item) ||
      isCondimentDishName(item) ||
      /\bfryums?\b/i.test(cleanDishName(item));

    let finalCount = isKatoriDishName(item) ? 1 : raw.count;
    let finalGrams = raw.grams;
    let finalLow = raw.low;
    let finalHigh = raw.high;
    let finalConfidence = confidence;
    let pieceBoxes = null;
    let pieceBoxCount = 0;
    let stackHidesMore = false;
    let edgesSeen = null;

    const isFlatbread = !isNonCounted && isFlatbreadForEdgesSeen(item);
    const rawEdgesSeen =
      isFlatbread && isFiniteInteger(raw.edgesSeen) && raw.edgesSeen >= 1
        ? Math.min(MAX_FLATBREAD_EDGES_SEEN, raw.edgesSeen)
        : null;

    if (!isNonCounted && Array.isArray(raw.pieces)) {
      const deduped = dedupePieceBoxes(raw.pieces);
      if (deduped.length > 0) {
        pieceBoxes = deduped;
        pieceBoxCount = deduped.length;
        stackHidesMore = raw.stackHidesMore === true;
        if (rawEdgesSeen !== null) {
          edgesSeen = rawEdgesSeen;
          finalCount = Math.min(MAX_FLATBREAD_EDGES_SEEN, Math.max(pieceBoxCount, rawEdgesSeen));
          if (pieceBoxCount !== rawEdgesSeen) {
            finalConfidence = confidence === 'low' ? 'low' : 'medium';
          }
        } else if (stackHidesMore && raw.count > pieceBoxCount) {
          finalCount = pieceBoxCount + 1;
          finalConfidence = confidence === 'low' ? 'low' : 'medium';
        } else {
          finalCount = pieceBoxCount;
        }
        if (finalCount !== raw.count && raw.count > 0) {
          const ratio = finalCount / raw.count;
          finalGrams = Math.min(MAX_GRAMS, Math.max(MIN_GRAMS, Math.round(raw.grams * ratio)));
          finalLow = Math.min(finalGrams, Math.max(0, Math.round(raw.low * ratio)));
          finalHigh = Math.max(finalGrams, Math.round(raw.high * ratio));
        }
      }
    }

    if (rawEdgesSeen !== null && edgesSeen === null) {
      edgesSeen = rawEdgesSeen;
      finalCount = Math.min(MAX_FLATBREAD_EDGES_SEEN, rawEdgesSeen);
      if (finalCount !== raw.count) {
        finalConfidence = confidence === 'low' ? 'low' : 'medium';
        if (raw.count > 0) {
          const ratio = finalCount / raw.count;
          finalGrams = Math.min(MAX_GRAMS, Math.max(MIN_GRAMS, Math.round(raw.grams * ratio)));
          finalLow = Math.min(finalGrams, Math.max(0, Math.round(raw.low * ratio)));
          finalHigh = Math.max(finalGrams, Math.round(raw.high * ratio));
        }
      }
    }

    const portionEntry = {
      item,
      count: finalCount,
      grams: finalGrams,
      low: finalLow,
      high: finalHigh,
      kcalPer100g: raw.kcalPer100g,
      proteinPer100g: raw.proteinPer100g,
      carbsPer100g: raw.carbsPer100g,
      fatPer100g: raw.fatPer100g,
      confidence: finalConfidence,
    };
    if (typeof raw.unit === 'string' && raw.unit.trim()) {
      const normalizedUnit = normalizePhotoUnit(item, raw.unit);
      if (normalizedUnit) {
        portionEntry.unit = normalizedUnit;
      }
    }
    if (menuMatch) {
      portionEntry.menuMatch = menuMatch;
    }
    if (appearance) {
      portionEntry.appearance = appearance;
    }
    if (alternatives.length > 0) {
      portionEntry.alternatives = alternatives;
    }
    if (validBox) {
      portionEntry.box_2d = validBox;
      portionEntry.labelPos = deriveLabelPosFromBox2d(validBox);
    }
    if (pieceBoxes && pieceBoxCount > 0) {
      portionEntry.pieceBoxes = pieceBoxes;
      portionEntry.pieceBoxCount = pieceBoxCount;
      portionEntry.stackHidesMore = stackHidesMore;
    }
    if (edgesSeen !== null) {
      portionEntry.edgesSeen = edgesSeen;
    }
    valid.push(portionEntry);

    if (valid.length >= MAX_ITEMS) {
      break;
    }
  }

  if (valid.length === 0) {
    throw unreadableError();
  }

  return valid;
}

/**
 * Validates Gemini menu extraction output for POST /api/menu.
 * @param {unknown} parsed
 */
export function validateMenuOutput(parsed) {
  if (!isPlainObject(parsed) || !Array.isArray(parsed.days)) {
    throw unreadableError('Could not read the menu clearly. Please try again.');
  }

  if (parsed.isMenu === false || parsed.days.length === 0) {
    return {
      days: [],
      message: "That didn't look like a mess menu. Try a clearer photo or PDF of the weekly menu.",
    };
  }

  const dayMap = new Map();
  let totalDishCount = 0;

  for (const rawDay of parsed.days) {
    if (!isPlainObject(rawDay) || !isPlainObject(rawDay.meals)) {
      continue;
    }
    const day = typeof rawDay.day === 'string' ? rawDay.day.trim().toLowerCase() : '';
    if (!VALID_MENU_DAY_SET.has(day)) {
      continue;
    }

    let dayEntry = dayMap.get(day);
    if (!dayEntry) {
      dayEntry = {
        day,
        meals: Object.fromEntries(MEAL_TYPES.map((mt) => [mt, []])),
        seenByMeal: Object.fromEntries(MEAL_TYPES.map((mt) => [mt, new Set()])),
      };
      dayMap.set(day, dayEntry);
    }

    for (const mealType of MEAL_TYPES) {
      const rawList = Array.isArray(rawDay.meals[mealType]) ? rawDay.meals[mealType] : [];
      const seen = dayEntry.seenByMeal[mealType];
      const dishes = dayEntry.meals[mealType];

      for (const rawEntry of rawList) {
        if (dishes.length >= MAX_MENU_DISHES_PER_MEAL) {
          break;
        }
        if (!isPlainObject(rawEntry)) {
          continue;
        }
        // Check raw trimmed string BEFORE truncation so long instruction sentences are dropped.
        const rawOriginal = typeof rawEntry.dish === 'string' ? rawEntry.dish.trim() : '';
        if (!rawOriginal || isNonDishMenuLine(rawOriginal)) {
          continue;
        }
        const rawDish = sanitizeName(rawOriginal);
        if (!rawDish) {
          continue;
        }
        const splitNames = splitMultiDishLine(rawDish);
        const candidates = splitNames.length > 0 ? splitNames : [rawDish];
        const entryType = sanitizeDietType(rawEntry.type);

        for (const candidate of candidates) {
          if (isNonDishMenuLine(candidate)) {
            continue;
          }
          const dish = capitalizeDishName(candidate);
          if (!dish || isNonDishMenuLine(dish)) {
            continue;
          }
          const cleaned = cleanDishName(dish);
          if (!cleaned || seen.has(cleaned)) {
            continue;
          }
          seen.add(cleaned);
          dishes.push({
            dish,
            type: entryType,
          });
          totalDishCount += 1;
          if (dishes.length >= MAX_MENU_DISHES_PER_MEAL) {
            break;
          }
        }
      }
    }
  }

  const dayOrder = new Map(VALID_MENU_DAYS.map((d, idx) => [d, idx]));
  const validDays = [];
  for (const entry of dayMap.values()) {
    const dayDishCount = MEAL_TYPES.reduce((sum, mt) => sum + entry.meals[mt].length, 0);
    if (dayDishCount > 0) {
      validDays.push({ day: entry.day, meals: entry.meals });
    }
  }
  validDays.sort((a, b) => (dayOrder.get(a.day) ?? 99) - (dayOrder.get(b.day) ?? 99));

  if (dayMap.size === 0) {
    throw unreadableError('Could not read the menu clearly. Please try again.');
  }

  if (totalDishCount === 0 || validDays.length === 0) {
    return {
      days: [],
      message: "That didn't look like a mess menu. Try a clearer photo or PDF of the weekly menu.",
    };
  }

  return {
    days: validDays,
    message: null,
  };
}

/**
 * Validates Gemini canteen extraction output for POST /api/canteen.
 * @param {unknown} parsed
 */
export function validateCanteenOutput(parsed) {
  if (!isPlainObject(parsed) || !Array.isArray(parsed.items)) {
    throw unreadableError('Could not read the canteen list clearly. Please try again.');
  }

  if (parsed.isCanteenList === false || parsed.items.length === 0) {
    return {
      items: [],
      message: 'Could not find canteen items in that file. Try a clearer photo or PDF.',
    };
  }

  const seen = new Set();
  const valid = [];

  for (const raw of parsed.items) {
    if (!isPlainObject(raw)) {
      continue;
    }
    const name = capitalizeDishName(raw.name);
    if (!name) {
      continue;
    }
    const cleaned = cleanDishName(name);
    if (!cleaned || seen.has(cleaned)) {
      continue;
    }

    let priceRupees = null;
    if (raw.priceRupees !== null && raw.priceRupees !== undefined) {
      if (
        !isFiniteNumber(raw.priceRupees) ||
        raw.priceRupees < 0 ||
        raw.priceRupees > 10000
      ) {
        continue;
      }
      priceRupees = Math.round(raw.priceRupees * 100) / 100;
    }

    seen.add(cleaned);
    valid.push({
      name,
      priceRupees,
      type: sanitizeDietType(raw.type),
    });

    if (valid.length >= MAX_CANTEEN_ITEMS) {
      break;
    }
  }

  if (valid.length === 0) {
    throw unreadableError('Could not read the canteen list clearly. Please try again.');
  }

  return {
    items: valid,
    message: null,
  };
}

function assertExactKeys(obj, expectedKeys, label) {
  const expectedSet = new Set(expectedKeys);
  const actualKeys = Object.keys(obj);
  for (const key of actualKeys) {
    if (!expectedSet.has(key)) {
      throw invalidRequestError(`Unknown field "${key}" in ${label}.`);
    }
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(obj, key)) {
      throw invalidRequestError(`Missing required field "${key}" in ${label}.`);
    }
  }
}

/**
 * Validates optional profile body measurements against the shared app bounds
 * (weight 25-250 kg, height 100-250 cm, age 18-100).
 * @param {unknown} profile
 */
export function validateProfileBounds(profile) {
  if (profile === null || profile === undefined) {
    return;
  }
  if (!isPlainObject(profile)) {
    throw new AppError('INVALID_PROFILE', 400, 'Profile must be an object.');
  }
  if (profile.weightKg !== null && profile.weightKg !== undefined) {
    if (
      !isFiniteNumber(profile.weightKg) ||
      profile.weightKg < WEIGHT_MIN_KG ||
      profile.weightKg > WEIGHT_MAX_KG
    ) {
      throw new AppError(
        'INVALID_PROFILE',
        400,
        `Weight must be between ${WEIGHT_MIN_KG} kg and ${WEIGHT_MAX_KG} kg.`
      );
    }
  }
  if (profile.heightCm !== null && profile.heightCm !== undefined) {
    if (
      !isFiniteNumber(profile.heightCm) ||
      profile.heightCm < HEIGHT_MIN_CM ||
      profile.heightCm > HEIGHT_MAX_CM
    ) {
      throw new AppError(
        'INVALID_PROFILE',
        400,
        `Height must be between ${HEIGHT_MIN_CM} cm and ${HEIGHT_MAX_CM} cm.`
      );
    }
  }
  if (profile.age !== null && profile.age !== undefined) {
    if (!isFiniteInteger(profile.age) || profile.age < AGE_MIN || profile.age > AGE_MAX) {
      throw new AppError(
        'INVALID_PROFILE',
        400,
        `Age must be a whole number between ${AGE_MIN} and ${AGE_MAX}.`
      );
    }
  }
}

/**
 * Strictly validates POST /api/log-text JSON request body.
 * Allows ONLY `text` (required, trimmed length 1..500) and optional `hints` (array of strings).
 * Rejects any unknown field with 400 INVALID_REQUEST.
 * @param {unknown} body
 */
export function validateLogTextRequest(body) {
  if (!isPlainObject(body)) {
    throw invalidRequestError('Request body must be a JSON object.');
  }

  for (const key of Object.keys(body)) {
    if (key !== 'text' && key !== 'hints') {
      throw invalidRequestError(`Unknown field "${key}" in request.`);
    }
  }

  if (typeof body.text !== 'string') {
    throw invalidRequestError('text must be a non-empty string.');
  }
  const text = body.text.trim();
  if (text.length < 1 || text.length > MAX_TEXT_LOG_LENGTH) {
    throw invalidRequestError(`text must be between 1 and ${MAX_TEXT_LOG_LENGTH} characters.`);
  }

  let hints = [];
  if (Object.hasOwn(body, 'hints')) {
    if (!Array.isArray(body.hints)) {
      throw invalidRequestError('hints must be an array.');
    }
    hints = parseAnalyzeHints(body.hints);
  }

  return { text, hints };
}

/**
 * Strictly validates POST /api/foods/resolve JSON request body.
 * Requires `{ names: string[] }` with 1..40 items, each trimmed 1..80 characters.
 * Rejects any unknown field with 400 INVALID_REQUEST.
 * @param {unknown} body
 */
export function validateFoodsResolveRequest(body) {
  if (!isPlainObject(body)) {
    throw invalidRequestError('Request body must be a JSON object.');
  }

  assertExactKeys(body, ['names'], 'request');

  if (!Array.isArray(body.names)) {
    throw invalidRequestError('names must be an array of strings.');
  }
  if (body.names.length < 1 || body.names.length > MAX_FOOD_RESOLVE_NAMES) {
    throw invalidRequestError(`names must contain between 1 and ${MAX_FOOD_RESOLVE_NAMES} items.`);
  }

  const normalized = [];
  for (const raw of body.names) {
    if (typeof raw !== 'string') {
      throw invalidRequestError('Each entry in names must be a non-empty string.');
    }
    const trimmed = raw.trim();
    if (trimmed.length < 1 || trimmed.length > MAX_NAME_LENGTH) {
      throw invalidRequestError(`Each dish name must be between 1 and ${MAX_NAME_LENGTH} characters.`);
    }
    normalized.push(trimmed);
  }

  return { names: normalized };
}

/**
 * Strictly validates POST /api/plan JSON request body.
 * Rejects any unknown top-level or nested field, or missing required fields, with 400 INVALID_REQUEST.
 * @param {unknown} body
 */
export function validatePlanRequest(body) {
  if (!isPlainObject(body)) {
    throw invalidRequestError('Request body must be a JSON object.');
  }

  assertExactKeys(body, ['targets', 'mealMinKcal', 'meals', 'canteenItems'], 'request');

  if (!isPlainObject(body.targets)) {
    throw invalidRequestError('targets must be an object.');
  }
  assertExactKeys(body.targets, ['kcal', 'protein', 'carbs', 'fat'], 'targets');

  if (!isFiniteNumber(body.targets.kcal) || body.targets.kcal < 1500 || body.targets.kcal > 6000) {
    throw invalidRequestError('targets.kcal must be between 1500 and 6000.');
  }
  for (const macro of ['protein', 'carbs', 'fat']) {
    const val = body.targets[macro];
    if (!isFiniteNumber(val) || val < 0 || val > 1000) {
      throw invalidRequestError(`targets.${macro} must be between 0 and 1000.`);
    }
  }

  if (!isPlainObject(body.mealMinKcal)) {
    throw invalidRequestError('mealMinKcal must be an object.');
  }
  assertExactKeys(body.mealMinKcal, MEAL_TYPES, 'mealMinKcal');
  for (const mealType of MEAL_TYPES) {
    const minVal = body.mealMinKcal[mealType];
    if (!isFiniteNumber(minVal) || minVal < 0 || minVal > 3000) {
      throw invalidRequestError(`mealMinKcal.${mealType} must be between 0 and 3000.`);
    }
  }

  if (!isPlainObject(body.meals)) {
    throw invalidRequestError('meals must be an object.');
  }
  assertExactKeys(body.meals, MEAL_TYPES, 'meals');

  const normalizedMeals = {};
  let totalDishes = 0;
  for (const mealType of MEAL_TYPES) {
    const arr = body.meals[mealType];
    if (!Array.isArray(arr) || arr.length > MAX_MENU_DISHES_PER_MEAL) {
      throw invalidRequestError(`meals.${mealType} must be an array of up to ${MAX_MENU_DISHES_PER_MEAL} dishes.`);
    }
    const cleanList = [];
    for (const entry of arr) {
      if (typeof entry !== 'string') {
        throw invalidRequestError(`meals.${mealType} entries must be non-empty strings.`);
      }
      const trimmed = entry.trim();
      if (trimmed.length === 0 || trimmed.length > MAX_NAME_LENGTH) {
        throw invalidRequestError(`meals.${mealType} dish names must be 1 to ${MAX_NAME_LENGTH} characters.`);
      }
      cleanList.push(trimmed);
    }
    totalDishes += cleanList.length;
    normalizedMeals[mealType] = cleanList;
  }

  if (totalDishes === 0) {
    throw invalidRequestError('At least one meal must contain at least one dish.');
  }

  if (!Array.isArray(body.canteenItems) || body.canteenItems.length > MAX_CANTEEN_ITEMS) {
    throw invalidRequestError(`canteenItems must be an array of up to ${MAX_CANTEEN_ITEMS} items.`);
  }

  const normalizedCanteen = [];
  for (const item of body.canteenItems) {
    if (!isPlainObject(item)) {
      throw invalidRequestError('Each canteen item must be an object.');
    }
    assertExactKeys(item, ['name', 'priceRupees', 'type'], 'canteenItems[]');
    if (typeof item.name !== 'string') {
      throw invalidRequestError('canteenItems[].name must be a string.');
    }
    const name = item.name.trim();
    if (name.length === 0 || name.length > MAX_NAME_LENGTH) {
      throw invalidRequestError(`canteenItems[].name must be 1 to ${MAX_NAME_LENGTH} characters.`);
    }
    if (
      item.priceRupees !== null &&
      (!isFiniteNumber(item.priceRupees) || item.priceRupees < 0 || item.priceRupees > 10000)
    ) {
      throw invalidRequestError('canteenItems[].priceRupees must be null or a non-negative number.');
    }
    if (typeof item.type !== 'string' || !VALID_DIET_TYPES.has(item.type)) {
      throw invalidRequestError('canteenItems[].type must be veg, egg, nonveg, or unknown.');
    }
    normalizedCanteen.push({
      name,
      priceRupees: item.priceRupees === null ? null : Math.round(item.priceRupees * 100) / 100,
      type: item.type,
    });
  }

  return {
    targets: {
      kcal: body.targets.kcal,
      protein: body.targets.protein,
      carbs: body.targets.carbs,
      fat: body.targets.fat,
    },
    mealMinKcal: {
      breakfast: body.mealMinKcal.breakfast,
      lunch: body.mealMinKcal.lunch,
      snacks: body.mealMinKcal.snacks,
      dinner: body.mealMinKcal.dinner,
    },
    meals: normalizedMeals,
    canteenItems: normalizedCanteen,
  };
}

/**
 * Returns true if the food name refers to butter, jam, pickle, or peanut butter
 * (capped at 40 g per planned item), without falsely matching dishes like
 * "Paneer Butter Masala", "Butter Chicken", "Buttermilk", or "Gulab Jamun".
 * @param {unknown} name
 */
export function isCappedSpreadOrPickle(name) {
  const cleaned = cleanDishName(name);
  if (!cleaned) {
    return false;
  }
  if (/^(?:(?:table|amul|salted|unsalted|white|peanut|creamy peanut|crunchy peanut|almond)\s+)?butter$/.test(cleaned)) {
    return true;
  }
  if (/^(?:(?:fruit|mixed fruit|strawberry|mango|pineapple|berry)\s+)?jam$/.test(cleaned)) {
    return true;
  }
  if (/\b(?:pickle|achar|achaar)\b/.test(cleaned)) {
    return true;
  }
  return false;
}

function validatePlanItemBounds(raw) {
  const unit = typeof raw.unit === 'string' ? raw.unit.trim().toLowerCase() : '';
  if (!ALLOWED_PLAN_UNITS.has(unit)) {
    throw unreadableError('Could not build a valid meal plan. Please try again.');
  }
  if (!isFiniteNumber(raw.quantity) || raw.quantity <= 0 || raw.quantity > 20) {
    throw unreadableError('Could not build a valid meal plan. Please try again.');
  }
  if (!isFiniteInteger(raw.grams) || raw.grams < MIN_GRAMS || raw.grams > MAX_GRAMS) {
    throw unreadableError('Could not build a valid meal plan. Please try again.');
  }
  if (
    !isFiniteInteger(raw.kcalPer100g) ||
    raw.kcalPer100g < 0 ||
    raw.kcalPer100g > MAX_KCAL_PER_100G
  ) {
    throw unreadableError('Could not build a valid meal plan. Please try again.');
  }
  for (const field of ['proteinPer100g', 'carbsPer100g', 'fatPer100g']) {
    if (!isFiniteNumber(raw[field]) || raw[field] < 0 || raw[field] > MAX_MACRO_PER_100G) {
      throw unreadableError('Could not build a valid meal plan. Please try again.');
    }
  }
  return {
    unit,
    quantity: Math.round(raw.quantity * 100) / 100,
    grams: raw.grams,
    kcalPer100g: raw.kcalPer100g,
    proteinPer100g: raw.proteinPer100g,
    carbsPer100g: raw.carbsPer100g,
    fatPer100g: raw.fatPer100g,
  };
}

/**
 * Validates Gemini day-plan output against the sent meals & canteenItems allowlists
 * and spread/pickle 40 g limit. Any invented dish/addon or limit breach throws 502 UNREADABLE_REPLY.
 * @param {unknown} parsed
 * @param {ReturnType<typeof validatePlanRequest>} requestPayload
 */
export function validatePlanOutput(parsed, requestPayload) {
  if (!isPlainObject(parsed) || !isPlainObject(parsed.meals) || !Array.isArray(parsed.canteenAddOns)) {
    throw unreadableError('Could not build a valid meal plan. Please try again.');
  }

  const meals = {};
  let totalPlannedCount = 0;

  for (const mealType of MEAL_TYPES) {
    const rawMealItems = parsed.meals[mealType];
    if (!Array.isArray(rawMealItems)) {
      throw unreadableError('Could not build a valid meal plan. Please try again.');
    }

    const allowedByCleaned = new Map();
    for (const sentDish of requestPayload.meals[mealType]) {
      const cleaned = cleanDishName(sentDish);
      if (cleaned && !allowedByCleaned.has(cleaned)) {
        allowedByCleaned.set(cleaned, sentDish);
      }
    }

    const validatedItems = [];
    for (const rawItem of rawMealItems) {
      if (!isPlainObject(rawItem)) {
        throw unreadableError('Could not build a valid meal plan. Please try again.');
      }
      const cleanedDish = cleanDishName(rawItem.dish);
      const sentDishName = allowedByCleaned.get(cleanedDish);
      if (!sentDishName) {
        throw unreadableError('Could not build a valid meal plan. Please try again.');
      }

      const bounds = validatePlanItemBounds(rawItem);
      if (isCappedSpreadOrPickle(sentDishName) && bounds.grams > MAX_SPREAD_GRAMS) {
        throw unreadableError('Could not build a valid meal plan. Please try again.');
      }

      validatedItems.push({
        dish: sentDishName,
        ...bounds,
      });
    }

    totalPlannedCount += validatedItems.length;
    meals[mealType] = validatedItems;
  }

  const canteenByCleaned = new Map();
  for (const item of requestPayload.canteenItems) {
    const cleaned = cleanDishName(item.name);
    if (cleaned && !canteenByCleaned.has(cleaned)) {
      canteenByCleaned.set(cleaned, item);
    }
  }

  const canteenAddOns = [];
  for (const rawAddon of parsed.canteenAddOns) {
    if (!isPlainObject(rawAddon)) {
      throw unreadableError('Could not build a valid meal plan. Please try again.');
    }
    const cleanedName = cleanDishName(rawAddon.name);
    const sentAddon = canteenByCleaned.get(cleanedName);
    if (!sentAddon) {
      throw unreadableError('Could not build a valid meal plan. Please try again.');
    }
    const meal = typeof rawAddon.meal === 'string' ? rawAddon.meal.trim().toLowerCase() : '';
    if (!MEAL_TYPE_SET.has(meal)) {
      throw unreadableError('Could not build a valid meal plan. Please try again.');
    }

    const bounds = validatePlanItemBounds(rawAddon);
    if (isCappedSpreadOrPickle(sentAddon.name) && bounds.grams > MAX_SPREAD_GRAMS) {
      throw unreadableError('Could not build a valid meal plan. Please try again.');
    }

    canteenAddOns.push({
      name: sentAddon.name,
      meal,
      priceRupees: sentAddon.priceRupees,
      ...bounds,
    });
  }

  const cappedAddOns = canteenAddOns.slice(0, MAX_CANTEEN_ADDONS);
  if (totalPlannedCount + cappedAddOns.length === 0) {
    throw unreadableError('Could not build a valid meal plan. Please try again.');
  }

  return {
    meals,
    canteenAddOns: cappedAddOns,
  };
}

/**
 * Validates Gemini output for POST /api/command.
 * @param {unknown} parsed
 */
export function validateCommandOutput(parsed) {
  if (!isPlainObject(parsed)) {
    throw unreadableError('Could not read the command clearly. Please try again.');
  }

  const intent = typeof parsed.intent === 'string' ? parsed.intent.trim().toLowerCase() : '';
  if (!VALID_COMMAND_INTENTS.has(intent)) {
    throw unreadableError('Could not read the command clearly. Please try again.');
  }

  const transcript =
    typeof parsed.transcript === 'string'
      ? parsed.transcript.trim().slice(0, MAX_COMMAND_TRANSCRIPT_LENGTH).trim()
      : '';

  const rawDay = typeof parsed.day === 'string' ? parsed.day.trim().toLowerCase() : '';
  const day = VALID_COMMAND_DAYS.has(rawDay) ? rawDay : null;

  const rawMealType =
    typeof parsed.mealType === 'string' ? parsed.mealType.trim().toLowerCase() : '';
  const mealType = MEAL_TYPE_SET.has(rawMealType) ? rawMealType : null;

  const fromDish = sanitizeName(parsed.fromDish);
  const toDish = sanitizeName(parsed.toDish);

  if (intent === 'log_meal') {
    const items = validatePortionOutput({ items: parsed.items ?? [] });
    return {
      intent: 'log_meal',
      transcript,
      day,
      mealType,
      fromDish: null,
      toDish: null,
      items,
    };
  }

  if (intent === 'swap_plan') {
    return {
      intent: 'swap_plan',
      transcript,
      day,
      mealType,
      fromDish,
      toDish,
      items: [],
    };
  }

  return {
    intent: 'delete_meal',
    transcript,
    day,
    mealType,
    fromDish: null,
    toDish: null,
    items: [],
  };
}
