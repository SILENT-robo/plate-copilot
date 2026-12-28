/**
 * Deterministic nutrition calculation module.
 * Plain code computes kcal, macros, totals, meal shares, minimums, scaling, and confidence.
 */

import {
  findDishSpec,
  KATORI_GRAMS,
  MEAL_MAX_SHARE,
  TBSP_GRAMS,
} from '../../data/dishesTable.js';
import { isCondimentDishName, matchDish } from '../../data/dishMatch.js';
import {
  clampItemToMealLimit,
  convertGramsToUnitQty,
  getCanonicalDishUnit,
  getGramsPerUnit,
  getMaxMealGrams,
  getMinUnitQty,
  getUnitStep as getSharedUnitStep,
  isWholeStepUnit as isSharedWholeStepUnit,
  normalizePortionUnit,
} from '../../data/portionLimits.js';
import { cleanDishName, getDefaultDishCatalog } from './dishes.js';
import {
  isCappedSpreadOrPickle,
  isKatoriDishName,
  MAX_GRAMS,
  MAX_SPREAD_GRAMS,
  MEAL_TYPES,
  validateBox2d,
  deriveLabelPosFromBox2d,
} from './validate.js';

export { MEAL_MAX_SHARE };

export const NUTRITION_SOURCE = 'gemini-estimate';
export const TYPICAL_NUTRITION_SOURCE = 'typical-value';

export const MEAL_SHARES = {
  breakfast: 0.25,
  lunch: 0.32,
  snacks: 0.13,
  dinner: 0.3,
};

const CONFIDENCE_RANK = {
  low: 0,
  medium: 1,
  high: 2,
};

function isCountableUnit(unit) {
  return unit === 'pieces' || unit === 'slice';
}

function isWholeStepUnit(unit) {
  return unit === 'pieces' || unit === 'slice' || unit === 'handful';
}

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
 * Resolves an item's per-100g nutrition values from dishes.csv exact cleaned-name match first,
 * falling back to Gemini's per-100g estimate.
 * @param {{
 *   item?: string,
 *   dish?: string,
 *   name?: string,
 *   kcalPer100g: number,
 *   proteinPer100g: number,
 *   carbsPer100g: number,
 *   fatPer100g: number
 * }} itemData
 * @param {ReturnType<typeof getDefaultDishCatalog>} [dishCatalog]
 */
export function resolvePer100g(itemData, dishCatalog = getDefaultDishCatalog()) {
  const itemName = itemData.item ?? itemData.dish ?? itemData.name ?? '';
  const match = dishCatalog?.findExact(itemName);
  if (match) {
    return {
      per100g: { ...match.per100g },
      nutritionSource: TYPICAL_NUTRITION_SOURCE,
    };
  }

  return {
    per100g: {
      kcal: Math.round(itemData.kcalPer100g),
      protein: round1(itemData.proteinPer100g),
      carbs: round1(itemData.carbsPer100g),
      fat: round1(itemData.fatPer100g),
    },
    nutritionSource: NUTRITION_SOURCE,
  };
}

function lookupDishPortionSpec(name, dishCatalog = getDefaultDishCatalog()) {
  return dishCatalog?.findExact(name) ?? matchDish(name) ?? findDishSpec(name);
}

function scaleBoundsForGrams(low, high, oldGrams, nextGrams) {
  if (oldGrams > 0) {
    const scale = nextGrams / oldGrams;
    return {
      low: Math.min(nextGrams, Math.max(0, Math.round((low ?? oldGrams) * scale))),
      high: Math.max(nextGrams, Math.round((high ?? oldGrams) * scale)),
    };
  }
  return { low: nextGrams, high: nextGrams };
}

const SMALL_PIECE_EXCLUDED_RE =
  /\b(bread\s+pakor[ae]|kadhi|pav\s+bhaji|puri\s+bhaji|shake|milkshake|juice|salad|custard|halwa|jam|chutney)\b/i;
const SMALL_PAKORA_OR_BHAJI_RE = /\b(pakor[ae]|pakod[ae]|bhajiy[ae]|bhajj?i|bajji)\b/i;
const SMALL_NUGGET_RE = /\bnuggets?\b/i;
const SMALL_CUT_FRUIT_RE =
  /\b(cut\s+fruit|fruit\s+(?:pieces?|cubes?|slices?|chunks?)|watermelon|papaya|muskmelon|cantaloupe|pineapple|honeydew|melon\s+(?:pieces?|cubes?|slices?)|(?:apple|mango|guava|pear|orange)\s+(?:slices?|pieces?|cubes?|wedges?))\b/i;

function inferSmallPieceGrams(itemName) {
  const cleaned = cleanDishName(itemName);
  if (!cleaned || SMALL_PIECE_EXCLUDED_RE.test(cleaned)) {
    return 0;
  }
  if (SMALL_PAKORA_OR_BHAJI_RE.test(cleaned)) {
    return 20;
  }
  if (SMALL_NUGGET_RE.test(cleaned)) {
    return 20;
  }
  if (SMALL_CUT_FRUIT_RE.test(cleaned)) {
    return 25;
  }
  return 0;
}

/**
 * Checks grams against count * grams_per_unit both ways for countable foods
 * (and small piece groups like pakora, bhaji, nuggets, and cut fruit).
 * - If grams is far above count * unitGrams (e.g. count=1 on a 120 g pile of 20 g pakoras),
 *   infers piece count from grams and caps confidence at 'medium'.
 * - If count > 1 and grams is far below count * unitGrams (e.g. single-piece weight given),
 *   scales grams to count * unitGrams and caps confidence at 'medium'.
 * - Normal small variations on table-backed countable items snap grams to count * unitGrams.
 */
export function reconcileCountAndGrams(portionItem, spec = null) {
  let count = portionItem.count;
  let grams = portionItem.grams;
  let low = portionItem.low;
  let high = portionItem.high;
  let confidence = portionItem.confidence;

  let unitGrams = 0;
  let fromSpec = false;

  if (
    spec &&
    isCountableUnit(spec.unit) &&
    Number.isFinite(spec.gramsPerUnit) &&
    spec.gramsPerUnit > 0
  ) {
    unitGrams = spec.gramsPerUnit;
    fromSpec = true;
  } else if (!spec && !isKatoriDishName(portionItem.item) && !isCondimentDishName(portionItem.item)) {
    unitGrams = inferSmallPieceGrams(portionItem.item);
  }

  if (!unitGrams || !Number.isFinite(count) || count <= 0 || !Number.isFinite(grams) || grams <= 0) {
    return { count, grams, low, high, confidence };
  }

  const hasAuthoritativePieceBoxes =
    (Number.isInteger(portionItem.pieceBoxCount) && portionItem.pieceBoxCount > 0) ||
    (Number.isInteger(portionItem.edgesSeen) && portionItem.edgesSeen > 0);

  const expected = Math.round(count * unitGrams);
  const impliedCount = Math.round(grams / unitGrams);

  if (!hasAuthoritativePieceBoxes && grams >= expected * 1.5 && impliedCount > count) {
    const nextCount = Math.max(count + 1, impliedCount);
    const nextGrams = fromSpec ? Math.round(nextCount * unitGrams) : grams;
    if (nextGrams !== grams) {
      ({ low, high } = scaleBoundsForGrams(low, high, grams, nextGrams));
    }
    count = nextCount;
    grams = nextGrams;
    confidence = combineConfidence(confidence, 'medium');
  } else if (hasAuthoritativePieceBoxes && fromSpec && expected !== grams) {
    ({ low, high } = scaleBoundsForGrams(low, high, grams, expected));
    grams = expected;
  } else if (count > 1 && grams <= expected * 0.5) {
    if (expected !== grams) {
      ({ low, high } = scaleBoundsForGrams(low, high, grams, expected));
      grams = expected;
    }
    confidence = combineConfidence(confidence, 'medium');
  } else if (fromSpec && expected !== grams) {
    ({ low, high } = scaleBoundsForGrams(low, high, grams, expected));
    grams = expected;
  }

  return { count, grams, low, high, confidence };
}

/**
 * Calculates final nutrition fields for a single validated portion item.
 * For countable foods in the table (`pieces` / `slice`), reconciles `count` and `grams` both ways.
 * For curry, dal, curd, rice, drinks, condiments, and unknown non-piece items, preserves Gemini's grams.
 * @param {object} portionItem
 * @param {'high' | 'medium' | 'low' | undefined} findConfidence
 * @param {ReturnType<typeof getDefaultDishCatalog>} [dishCatalog]
 * @param {{ x: number, y: number }} [labelPos]
 * @param {[number, number, number, number]} [box2d]
 */
export function calculateItemNutrition(
  portionItem,
  findConfidence,
  dishCatalog = getDefaultDishCatalog(),
  labelPos = undefined,
  box2d = undefined
) {
  const { per100g, nutritionSource } = resolvePer100g(portionItem, dishCatalog);
  const spec = lookupDishPortionSpec(portionItem.item, dishCatalog);

  const reconciled = reconcileCountAndGrams(portionItem, spec);
  const { count, grams, low, high } = reconciled;

  const factor = grams / 100;

  const result = {
    item: portionItem.item,
    count,
    grams,
    low,
    high,
    kcal: Math.round(factor * per100g.kcal),
    protein: round1(factor * per100g.protein),
    carbs: round1(factor * per100g.carbs),
    fat: round1(factor * per100g.fat),
    per100g,
    confidence: combineConfidence(findConfidence, reconciled.confidence),
    nutritionSource,
  };
  const validBox = validateBox2d(box2d ?? portionItem.box_2d);
  if (validBox) {
    result.box_2d = validBox;
    result.labelPos = labelPos ?? deriveLabelPosFromBox2d(validBox);
  } else if (labelPos) {
    result.labelPos = labelPos;
  } else if (portionItem.labelPos) {
    result.labelPos = portionItem.labelPos;
  }
  if (Array.isArray(portionItem.alternatives) && portionItem.alternatives.length > 0) {
    result.alternatives = portionItem.alternatives.slice(0, 3);
  }
  if (typeof portionItem.appearance === 'string' && portionItem.appearance.trim()) {
    result.appearance = portionItem.appearance.trim();
  }
  if (portionItem.twoCallsDisagree === true) {
    result.twoCallsDisagree = true;
  }
  if (typeof portionItem.otherCallName === 'string' && portionItem.otherCallName.trim()) {
    result.otherCallName = portionItem.otherCallName.trim();
  }
  if (portionItem.menuDisagrees === true) {
    result.menuDisagrees = true;
  }
  if (typeof portionItem.menuCandidate === 'string' && portionItem.menuCandidate.trim()) {
    result.menuCandidate = portionItem.menuCandidate.trim();
  }
  if (Number.isInteger(portionItem.pieceBoxCount) && portionItem.pieceBoxCount > 0) {
    result.pieceBoxCount = portionItem.pieceBoxCount;
    result.hasSeparatePieceBoxes = portionItem.pieceBoxCount >= count;
    if (portionItem.stackHidesMore === true) {
      result.stackHidesMore = true;
    }
  }
  if (Number.isInteger(portionItem.edgesSeen) && portionItem.edgesSeen > 0) {
    result.edgesSeen = portionItem.edgesSeen;
  }
  return result;
}

function getDishMergeKey(name, dishCatalog = null) {
  const matched = dishCatalog?.findExact(name);
  if (matched?.dish) {
    return cleanDishName(matched.dish);
  }
  return cleanDishName(name) || String(name || '').trim().toLowerCase();
}

function boxesEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== 4 || b.length !== 4) {
    return false;
  }
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function labelPosEqual(a, b) {
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y;
}

function appendUniqueBox(list, box) {
  if (!box) return;
  if (!list.some((existing) => boxesEqual(existing, box))) {
    list.push(box);
  }
}

function appendUniqueLabelPos(list, pos) {
  if (!pos) return;
  if (!list.some((existing) => labelPosEqual(existing, pos))) {
    list.push(pos);
  }
}

/**
 * Deduplicates validated FIND items by matched/cleaned dish name.
 * Keeps lower confidence, preserves ALL valid `box_2d` / `labelPos` entries
 * (in `boxes_2d` / `labelPositions` when > 1), keeps primary `box_2d` / `labelPos`,
 * preserves multi-bowl count in `bowls` for katori dishes, and keeps count=1 for katori dishes.
 * @param {Array<{ item: string, count: number, confidence: 'high' | 'medium' | 'low', box_2d?: [number, number, number, number], labelPos?: { x: number, y: number } }>} findItems
 * @param {ReturnType<typeof getDefaultDishCatalog>} [dishCatalog]
 */
export function dedupeFindItems(findItems, dishCatalog = getDefaultDishCatalog()) {
  if (!Array.isArray(findItems) || findItems.length === 0) {
    return [];
  }
  const byKey = new Map();
  const order = [];

  for (const found of findItems) {
    if (!found || typeof found !== 'object' || typeof found.item !== 'string') {
      continue;
    }
    const key = getDishMergeKey(found.item, dishCatalog);
    const existing = byKey.get(key);
    const validBox = validateBox2d(found.box_2d);
    const labelPos = validBox
      ? deriveLabelPosFromBox2d(validBox)
      : found.labelPos
        ? { ...found.labelPos }
        : undefined;
    const isKatori = isKatoriDishName(found.item);

    if (!existing) {
      const entry = {
        item: found.item,
        count: isKatori ? 1 : found.count,
        confidence: found.confidence,
      };
      if (typeof found.appearance === 'string' && found.appearance.trim()) {
        entry.appearance = found.appearance.trim();
      }
      if (validBox) {
        entry.box_2d = validBox;
      }
      if (labelPos) {
        entry.labelPos = labelPos;
      }
      byKey.set(key, {
        entry,
        boxes: validBox ? [validBox] : [],
        positions: labelPos ? [labelPos] : [],
        bowls: isKatori ? 1 : 0,
      });
      order.push(key);
      continue;
    }

    existing.entry.confidence = combineConfidence(existing.entry.confidence, found.confidence);
    if (!isKatoriDishName(existing.entry.item)) {
      existing.entry.count = existing.entry.count + found.count;
    } else {
      existing.entry.count = 1;
      existing.bowls += 1;
    }
    if (validBox) {
      appendUniqueBox(existing.boxes, validBox);
      if (!existing.entry.box_2d) {
        existing.entry.box_2d = validBox;
        existing.entry.labelPos = labelPos;
      }
    }
    if (labelPos) {
      appendUniqueLabelPos(existing.positions, labelPos);
      if (!existing.entry.labelPos) {
        existing.entry.labelPos = labelPos;
      }
    }
  }

  return order.map((key) => {
    const rec = byKey.get(key);
    if (rec.boxes.length > 1) {
      rec.entry.boxes_2d = rec.boxes;
    }
    if (rec.positions.length > 1) {
      rec.entry.labelPositions = rec.positions;
    }
    if (rec.bowls > 1) {
      rec.entry.bowls = rec.bowls;
    }
    return rec.entry;
  });
}

function mergeCalculatedItems(existing, next, dishCatalog) {
  const isKatori = isKatoriDishName(existing.item);
  const spec = lookupDishPortionSpec(existing.item, dishCatalog);
  const isCountable = !isKatori && Boolean(spec && isCountableUnit(spec.unit));

  const grams = existing.grams + next.grams;
  const low = existing.low + next.low;
  const high = existing.high + next.high;
  const count = isKatori
    ? 1
    : isCountable
      ? existing.count + next.count
      : existing.count > 1 || next.count > 1
        ? existing.count + next.count
        : 1;

  const samePer100g =
    existing.per100g.kcal === next.per100g.kcal &&
    existing.per100g.protein === next.per100g.protein &&
    existing.per100g.carbs === next.per100g.carbs &&
    existing.per100g.fat === next.per100g.fat;

  let per100g;
  let kcal;
  let protein;
  let carbs;
  let fat;
  let nutritionSource;

  if (samePer100g) {
    per100g = { ...existing.per100g };
    const factor = grams / 100;
    kcal = Math.round(factor * per100g.kcal);
    protein = round1(factor * per100g.protein);
    carbs = round1(factor * per100g.carbs);
    fat = round1(factor * per100g.fat);
    nutritionSource =
      existing.nutritionSource === TYPICAL_NUTRITION_SOURCE &&
      next.nutritionSource === TYPICAL_NUTRITION_SOURCE
        ? TYPICAL_NUTRITION_SOURCE
        : NUTRITION_SOURCE;
  } else {
    kcal = Math.round(existing.kcal + next.kcal);
    protein = round1(existing.protein + next.protein);
    carbs = round1(existing.carbs + next.carbs);
    fat = round1(existing.fat + next.fat);
    per100g =
      grams > 0
        ? {
            kcal: Math.round((kcal / grams) * 100),
            protein: round1((protein / grams) * 100),
            carbs: round1((carbs / grams) * 100),
            fat: round1((fat / grams) * 100),
          }
        : { ...existing.per100g };
    nutritionSource = NUTRITION_SOURCE;
  }

  const merged = {
    item: existing.item,
    count,
    grams,
    low,
    high,
    kcal,
    protein,
    carbs,
    fat,
    per100g,
    confidence: combineConfidence(existing.confidence, next.confidence),
    nutritionSource,
  };

  if (existing.box_2d) {
    merged.box_2d = existing.box_2d;
    merged.labelPos = existing.labelPos ?? deriveLabelPosFromBox2d(existing.box_2d);
  } else if (next.box_2d) {
    merged.box_2d = next.box_2d;
    merged.labelPos = next.labelPos ?? deriveLabelPosFromBox2d(next.box_2d);
  } else if (existing.labelPos) {
    merged.labelPos = existing.labelPos;
  } else if (next.labelPos) {
    merged.labelPos = next.labelPos;
  }

  const mergedBoxes = [];
  for (const b of existing.boxes_2d ?? (existing.box_2d ? [existing.box_2d] : [])) {
    appendUniqueBox(mergedBoxes, b);
  }
  for (const b of next.boxes_2d ?? (next.box_2d ? [next.box_2d] : [])) {
    appendUniqueBox(mergedBoxes, b);
  }
  if (mergedBoxes.length > 1) {
    merged.boxes_2d = mergedBoxes;
  }

  const mergedPositions = [];
  for (const p of existing.labelPositions ?? (existing.labelPos ? [existing.labelPos] : [])) {
    appendUniqueLabelPos(mergedPositions, p);
  }
  for (const p of next.labelPositions ?? (next.labelPos ? [next.labelPos] : [])) {
    appendUniqueLabelPos(mergedPositions, p);
  }
  if (mergedPositions.length > 1) {
    merged.labelPositions = mergedPositions;
  }

  const mergedAlts = [];
  const seenAlt = new Set([cleanDishName(existing.item)]);
  for (const rawAlt of [...(existing.alternatives ?? []), ...(next.alternatives ?? [])]) {
    if (typeof rawAlt !== 'string' || !rawAlt.trim()) continue;
    const key = cleanDishName(rawAlt);
    if (!key || seenAlt.has(key)) continue;
    seenAlt.add(key);
    mergedAlts.push(rawAlt.trim());
    if (mergedAlts.length >= 3) break;
  }
  if (mergedAlts.length > 0) {
    merged.alternatives = mergedAlts;
  }
  if (existing.appearance || next.appearance) {
    merged.appearance = next.appearance || existing.appearance;
  }
  if (existing.twoCallsDisagree || next.twoCallsDisagree) {
    merged.twoCallsDisagree = true;
  }
  if (existing.otherCallName || next.otherCallName) {
    merged.otherCallName = next.otherCallName || existing.otherCallName;
  }
  if (existing.menuDisagrees || next.menuDisagrees) {
    merged.menuDisagrees = true;
  }
  if (existing.menuCandidate || next.menuCandidate) {
    merged.menuCandidate = next.menuCandidate || existing.menuCandidate;
  }

  return merged;
}

/**
 * Calculates item-level nutrition and meal totals from validated PORTION items
 * and FIND items (used to take the lower confidence of both stages and carry box_2d/labelPos,
 * including multi-bowl boxes_2d/labelPositions and combined katori amounts).
 * Duplicate dishes (same matched/cleaned name) are merged deterministically into one line.
 * @param {Array<object>} portionItems
 * @param {Array<{ item: string, count: number, confidence: 'high' | 'medium' | 'low', bowls?: number, box_2d?: [number, number, number, number], boxes_2d?: Array<[number, number, number, number]>, labelPos?: { x: number, y: number }, labelPositions?: Array<{ x: number, y: number }> }>} findItems
 * @param {{ dishCatalog?: ReturnType<typeof getDefaultDishCatalog> }} [options]
 */
export function calculateMealNutrition(portionItems, findItems = [], options = {}) {
  const dishCatalog = options.dishCatalog ?? getDefaultDishCatalog();
  const findConfidenceByName = new Map();
  const findLabelPosByName = new Map();
  const findBoxByName = new Map();
  const findBoxesByName = new Map();
  const findLabelPositionsByName = new Map();
  const findBowlsByName = new Map();

  for (const found of findItems) {
    const key = getDishMergeKey(found.item, dishCatalog);
    const existing = findConfidenceByName.get(key);
    findConfidenceByName.set(key, combineConfidence(existing, found.confidence));

    const boxes = findBoxesByName.get(key) ?? [];
    const positions = findLabelPositionsByName.get(key) ?? [];

    const candidateBoxes = Array.isArray(found.boxes_2d) && found.boxes_2d.length > 0
      ? found.boxes_2d
      : found.box_2d
        ? [found.box_2d]
        : [];
    for (const rawBox of candidateBoxes) {
      const validBox = validateBox2d(rawBox);
      if (validBox) {
        appendUniqueBox(boxes, validBox);
        appendUniqueLabelPos(positions, deriveLabelPosFromBox2d(validBox));
        if (!findBoxByName.has(key)) {
          findBoxByName.set(key, validBox);
          findLabelPosByName.set(key, deriveLabelPosFromBox2d(validBox));
        }
      }
    }

    if (candidateBoxes.length === 0) {
      const candidatePositions = Array.isArray(found.labelPositions) && found.labelPositions.length > 0
        ? found.labelPositions
        : found.labelPos
          ? [found.labelPos]
          : [];
      for (const pos of candidatePositions) {
        if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
          appendUniqueLabelPos(positions, { x: pos.x, y: pos.y });
          if (!findLabelPosByName.has(key)) {
            findLabelPosByName.set(key, { x: pos.x, y: pos.y });
          }
        }
      }
    }

    findBoxesByName.set(key, boxes);
    findLabelPositionsByName.set(key, positions);

    if (isKatoriDishName(found.item)) {
      const inc = Number.isInteger(found.bowls) && found.bowls > 1 ? found.bowls : 1;
      findBowlsByName.set(key, (findBowlsByName.get(key) ?? 0) + inc);
    }
  }

  const portionCountByKey = new Map();
  for (const portionItem of portionItems) {
    const key = getDishMergeKey(portionItem.item, dishCatalog);
    portionCountByKey.set(key, (portionCountByKey.get(key) ?? 0) + 1);
  }

  const mergedByKey = new Map();
  const order = [];
  for (const portionItem of portionItems) {
    const key = getDishMergeKey(portionItem.item, dishCatalog);
    const findConfidence = findConfidenceByName.get(key);
    const labelPos = findLabelPosByName.get(key);
    const box2d = findBoxByName.get(key);

    // If FIND detected N > 1 separate bowls of a katori dish (e.g. 2 bowls of dal)
    // and PORTION returned a single entry at roughly 1 bowl (<= 1.25 katori), scale by N.
    let adjustedPortion = portionItem;
    const findBowls = findBowlsByName.get(key) ?? 0;
    const portionCount = portionCountByKey.get(key) ?? 1;
    if (
      findBowls > 1 &&
      portionCount === 1 &&
      isKatoriDishName(portionItem.item) &&
      portionItem.grams <= Math.round(KATORI_GRAMS * 1.25)
    ) {
      adjustedPortion = {
        ...portionItem,
        grams: Math.min(MAX_GRAMS, Math.round(portionItem.grams * findBowls)),
        low: Math.min(MAX_GRAMS, Math.round(portionItem.low * findBowls)),
        high: Math.min(MAX_GRAMS, Math.round(portionItem.high * findBowls)),
      };
    }

    const boxes = findBoxesByName.get(key) ?? [];
    const portionBox = validateBox2d(portionItem.box_2d);
    const chosenBox = boxes.length > 1 ? box2d : (portionBox ?? box2d);
    const chosenLabelPos = boxes.length > 1
      ? labelPos
      : portionBox
        ? deriveLabelPosFromBox2d(portionBox)
        : labelPos;

    const calculated = calculateItemNutrition(
      adjustedPortion,
      findConfidence,
      dishCatalog,
      chosenLabelPos,
      chosenBox
    );

    if (boxes.length > 1) {
      calculated.boxes_2d = boxes;
    }
    const positions = findLabelPositionsByName.get(key) ?? [];
    if (positions.length > 1) {
      calculated.labelPositions = positions;
    }

    const existing = mergedByKey.get(key);
    if (!existing) {
      mergedByKey.set(key, calculated);
      order.push(key);
    } else {
      mergedByKey.set(key, mergeCalculatedItems(existing, calculated, dishCatalog));
    }
  }

  const items = order.map((key) => mergedByKey.get(key));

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

function getUnitStep(unit) {
  return getSharedUnitStep(unit);
}

function getMinQuantity(unit) {
  return getMinUnitQty(unit);
}

function recomputePlanItem(entry) {
  const factor = entry.grams / 100;
  entry.kcal = Math.round(factor * entry.per100g.kcal);
  entry.protein = round1(factor * entry.per100g.protein);
  entry.carbs = round1(factor * entry.per100g.carbs);
  entry.fat = round1(factor * entry.per100g.fat);
}

function sumMealKcal(mealItems) {
  let sum = 0;
  for (const item of mealItems) {
    sum += item.kcal;
  }
  return sum;
}

function stepItemQuantity(entry, direction) {
  const unit = normalizePortionUnit(entry.unit);
  const step = getUnitStep(unit);
  const minQty = getMinQuantity(unit);
  const maxGrams = getMaxMealGrams(entry.dish ?? entry.name);
  const gramsPerUnit =
    unit === 'grams' || unit === 'ml'
      ? 1
      : entry.quantity > 0 && entry.grams > 0
        ? entry.grams / entry.quantity
        : getGramsPerUnit(entry.dish ?? entry.name, unit);

  const nextQty =
    unit === 'grams' || unit === 'ml'
      ? Math.round(entry.quantity + direction * step)
      : Math.round((entry.quantity + direction * step) * 10) / 10;
  if (nextQty < minQty) {
    return false;
  }

  const nextGrams = Math.round(nextQty * gramsPerUnit);
  if (nextGrams < 1 || nextGrams > 600 || (direction > 0 && nextGrams > maxGrams + 0.001)) {
    return false;
  }

  if (direction > 0 && entry.isCappedSpread && nextGrams > MAX_SPREAD_GRAMS) {
    return false;
  }

  entry.quantity = nextQty;
  entry.grams = nextGrams;
  recomputePlanItem(entry);
  return true;
}

/**
 * Computes deterministic nutrition for a validated day plan, checks per-meal minimums,
 * per-dish max_per_meal limits, and MEAL_MAX_SHARE caps, scales mess-only portions in
 * sensible steps (never scaling butter/jam/pickle/peanut butter > 40 g), leaves optional
 * canteenAddOns out of mealTotals/totals/scaling/offTarget, and flags offTarget (> 10%).
 * @param {ReturnType<import('./validate.js').validatePlanOutput>} validatedPlan
 * @param {ReturnType<import('./validate.js').validatePlanRequest>} requestPayload
 * @param {{ dishCatalog?: ReturnType<typeof getDefaultDishCatalog> }} [options]
 */
export function calculateDayPlan(validatedPlan, requestPayload, options = {}) {
  const dishCatalog = options.dishCatalog ?? getDefaultDishCatalog();

  const meals = {};
  for (const mealType of MEAL_TYPES) {
    meals[mealType] = validatedPlan.meals[mealType].map((rawItem) => {
      const { per100g, nutritionSource } = resolvePer100g(rawItem, dishCatalog);
      const spec = lookupDishPortionSpec(rawItem.dish, dishCatalog);
      const rawUnit = normalizePortionUnit(rawItem.unit || spec?.unit || 'katori');
      const unit = getCanonicalDishUnit(rawItem.dish, rawUnit, { allowUserUnit: false, dishCatalog });
      const isWeightUnit = unit === 'grams' || unit === 'ml';
      const minQty = getMinQuantity(unit);
      let quantity;
      let grams;
      if (isWeightUnit) {
        grams = Math.max(minQty, Math.round(rawItem.grams > 0 ? rawItem.grams : rawItem.quantity));
        quantity = grams;
      } else if (unit !== rawUnit) {
        const sourceGrams =
          rawItem.grams > 0
            ? rawItem.grams
            : Math.round(rawItem.quantity * getGramsPerUnit(rawItem.dish, rawUnit));
        const cappedSource = isCappedSpreadOrPickle(rawItem.dish)
          ? Math.min(MAX_SPREAD_GRAMS, sourceGrams)
          : sourceGrams;
        const converted = convertGramsToUnitQty(rawItem.dish, cappedSource, unit);
        quantity = converted.quantity;
        grams = converted.grams;
      } else {
        quantity = Math.max(minQty, rawItem.quantity);
        if (spec && (isSharedWholeStepUnit(spec.unit) || spec.unit === 'plate') && unit === spec.unit) {
          grams = Math.round(quantity * spec.gramsPerUnit);
        } else {
          grams = Math.round(rawItem.grams > 0 ? rawItem.grams : quantity * getGramsPerUnit(rawItem.dish, unit));
        }
      }

      const clamped = clampItemToMealLimit({
        dish: rawItem.dish,
        quantity: isWeightUnit ? grams : quantity,
        unit,
        grams,
        kcal: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        per100g,
        nutritionSource,
        isCappedSpread: isCappedSpreadOrPickle(rawItem.dish),
      }).item;
      recomputePlanItem(clamped);
      return clamped;
    });
  }

  const canteenAddOns = validatedPlan.canteenAddOns.map((rawAddon) => {
    const { per100g, nutritionSource } = resolvePer100g(rawAddon, dishCatalog);
    const spec = lookupDishPortionSpec(rawAddon.name, dishCatalog);
    const rawUnit = normalizePortionUnit(rawAddon.unit || spec?.unit || 'katori');
    const unit = getCanonicalDishUnit(rawAddon.name, rawUnit, { allowUserUnit: false, dishCatalog });
    const isWeightUnit = unit === 'grams' || unit === 'ml';
    let quantity;
    let grams;
    if (isWeightUnit) {
      grams = Math.round(rawAddon.grams > 0 ? rawAddon.grams : rawAddon.quantity);
      quantity = grams;
    } else if (unit !== rawUnit) {
      const sourceGrams =
        rawAddon.grams > 0
          ? rawAddon.grams
          : Math.round(rawAddon.quantity * getGramsPerUnit(rawAddon.name, rawUnit));
      const cappedSource = isCappedSpreadOrPickle(rawAddon.name)
        ? Math.min(MAX_SPREAD_GRAMS, sourceGrams)
        : sourceGrams;
      const converted = convertGramsToUnitQty(rawAddon.name, cappedSource, unit);
      quantity = converted.quantity;
      grams = converted.grams;
    } else {
      quantity = rawAddon.quantity;
      grams = Math.round(rawAddon.quantity * getGramsPerUnit(rawAddon.name, unit));
    }
    const entry = {
      name: rawAddon.name,
      meal: rawAddon.meal,
      quantity: isWeightUnit ? grams : quantity,
      unit,
      grams,
      kcal: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      per100g,
      priceRupees: rawAddon.priceRupees,
      nutritionSource,
      isCappedSpread: isCappedSpreadOrPickle(rawAddon.name),
    };
    recomputePlanItem(entry);
    return entry;
  });

  // Determine which mess meals have items (canteenAddOns are optional and excluded from targets/scaling).
  const activeMeals = MEAL_TYPES.filter((m) => meals[m].length > 0);
  const rawMinSum = activeMeals.reduce((acc, m) => acc + requestPayload.mealMinKcal[m], 0);
  const minScale =
    rawMinSum > requestPayload.targets.kcal && rawMinSum > 0
      ? requestPayload.targets.kcal / rawMinSum
      : 1;

  const effectiveMin = {};
  const mealCap = {};
  const mealTarget = {};
  const activeShareSum = activeMeals.reduce((acc, m) => acc + MEAL_SHARES[m], 0) || 1;
  for (const mealType of MEAL_TYPES) {
    mealCap[mealType] = Math.round(requestPayload.targets.kcal * MEAL_MAX_SHARE[mealType]);
    if (!activeMeals.includes(mealType)) {
      effectiveMin[mealType] = 0;
      mealTarget[mealType] = 0;
    } else {
      effectiveMin[mealType] = Math.min(
        mealCap[mealType],
        Math.floor(requestPayload.mealMinKcal[mealType] * minScale)
      );
      const normalizedShare = MEAL_SHARES[mealType] / activeShareSum;
      mealTarget[mealType] = Math.min(
        mealCap[mealType],
        Math.max(
          effectiveMin[mealType],
          Math.round(requestPayload.targets.kcal * normalizedShare)
        )
      );
    }
  }

  // Step 1: Ensure every active mess meal meets its minimum kcal whenever possible (without exceeding mealCap or max_per_meal).
  for (const mealType of activeMeals) {
    const candidates = meals[mealType].filter(
      (item) => !item.isCappedSpread && item.per100g.kcal > 0
    );

    for (let iter = 0; iter < 24; iter += 1) {
      if (sumMealKcal(meals[mealType]) >= effectiveMin[mealType]) {
        break;
      }
      let scaled = false;
      const sorted = [...candidates].sort((a, b) => b.per100g.kcal - a.per100g.kcal);
      for (const candidate of sorted) {
        const prevQty = candidate.quantity;
        const prevGrams = candidate.grams;
        if (!stepItemQuantity(candidate, 1, dishCatalog)) {
          continue;
        }
        if (sumMealKcal(meals[mealType]) > mealCap[mealType]) {
          candidate.quantity = prevQty;
          candidate.grams = prevGrams;
          recomputePlanItem(candidate);
          continue;
        }
        scaled = true;
        break;
      }
      if (!scaled) {
        break;
      }
    }
  }

  // Step 2: Balance mess-only calories toward targets.kcal while respecting meal minimums, mealCap, max_per_meal, and 40 g spread caps.
  const currentTotalKcal = () =>
    MEAL_TYPES.reduce((sum, m) => sum + sumMealKcal(meals[m]), 0);

  // First trim any meal exceeding its MEAL_MAX_SHARE cap.
  for (const mealType of activeMeals) {
    for (let iter = 0; iter < 24; iter += 1) {
      if (sumMealKcal(meals[mealType]) <= mealCap[mealType]) {
        break;
      }
      let trimmed = false;
      const candidates = meals[mealType]
        .filter((item) => item.per100g.kcal > 0)
        .sort((a, b) => b.kcal - a.kcal);
      for (const candidate of candidates) {
        if (stepItemQuantity(candidate, -1, dishCatalog)) {
          trimmed = true;
          break;
        }
      }
      if (!trimmed) {
        break;
      }
    }
  }

  for (let iter = 0; iter < 48; iter += 1) {
    const total = currentTotalKcal();
    const diff = total - requestPayload.targets.kcal;
    const diffRatio = diff / requestPayload.targets.kcal;
    if (Math.abs(diffRatio) <= 0.08) {
      break;
    }

    const currentAbsError = Math.abs(diff);
    let changed = false;

    if (diff < 0) {
      // Scale up the active meal most below its mealTarget without exceeding mealCap.
      const orderedMeals = [...activeMeals].sort((a, b) => {
        const deficitA = mealTarget[a] - sumMealKcal(meals[a]);
        const deficitB = mealTarget[b] - sumMealKcal(meals[b]);
        return deficitB - deficitA;
      });
      for (const mealType of orderedMeals) {
        if (sumMealKcal(meals[mealType]) >= mealCap[mealType]) {
          continue;
        }
        const candidates = meals[mealType]
          .filter((item) => !item.isCappedSpread && item.per100g.kcal > 0)
          .sort((a, b) => b.per100g.kcal - a.per100g.kcal);
        for (const candidate of candidates) {
          const prevQty = candidate.quantity;
          const prevGrams = candidate.grams;
          if (!stepItemQuantity(candidate, 1, dishCatalog)) {
            continue;
          }
          const nextMealKcal = sumMealKcal(meals[mealType]);
          const nextAbsError = Math.abs(currentTotalKcal() - requestPayload.targets.kcal);
          if (nextMealKcal > mealCap[mealType] || nextAbsError >= currentAbsError) {
            candidate.quantity = prevQty;
            candidate.grams = prevGrams;
            recomputePlanItem(candidate);
            continue;
          }
          changed = true;
          break;
        }
        if (changed) {
          break;
        }
      }
    } else {
      // Scale down the active meal most above its mealTarget without dropping below effectiveMin.
      const orderedMeals = [...activeMeals].sort((a, b) => {
        const surplusA = sumMealKcal(meals[a]) - mealTarget[a];
        const surplusB = sumMealKcal(meals[b]) - mealTarget[b];
        return surplusB - surplusA;
      });
      for (const mealType of orderedMeals) {
        const mealKcal = sumMealKcal(meals[mealType]);
        if (mealKcal <= effectiveMin[mealType]) {
          continue;
        }
        const candidates = meals[mealType]
          .filter((item) => item.per100g.kcal > 0)
          .sort((a, b) => b.kcal - a.kcal);
        for (const candidate of candidates) {
          const prevQty = candidate.quantity;
          const prevGrams = candidate.grams;
          if (!stepItemQuantity(candidate, -1, dishCatalog)) {
            continue;
          }
          const nextMealKcal = sumMealKcal(meals[mealType]);
          const nextAbsError = Math.abs(currentTotalKcal() - requestPayload.targets.kcal);
          if (nextMealKcal < effectiveMin[mealType] || nextAbsError >= currentAbsError) {
            candidate.quantity = prevQty;
            candidate.grams = prevGrams;
            recomputePlanItem(candidate);
            continue;
          }
          changed = true;
          break;
        }
        if (changed) {
          break;
        }
      }
    }

    if (!changed) {
      break;
    }
  }

  // Step 3: Fat-aware rebalance — avoid going over targets.fat by > 15% when menu allows,
  // scaling down high-fat/low-protein-density items and compensating with lower-fat options
  // while respecting meal minimums, mealCap, max_per_meal, and 40 g spread caps.
  const targetFat = Number(requestPayload.targets.fat) || 0;
  const currentTotalFat = () =>
    MEAL_TYPES.reduce((sum, m) => sum + meals[m].reduce((s, it) => s + (Number(it.fat) || 0), 0), 0);

  if (targetFat > 0 && currentTotalFat() > targetFat * 1.15) {
    const maxFat = targetFat * 1.15;
    for (let iter = 0; iter < 48 && currentTotalFat() > maxFat; iter += 1) {
      const candidates = [];
      for (const mealType of activeMeals) {
        const mealKcal = sumMealKcal(meals[mealType]);
        for (const item of meals[mealType]) {
          if (item.fat <= 0) continue;
          const prevQty = item.quantity;
          const prevGrams = item.grams;
          const prevKcal = item.kcal;
          const prevFat = item.fat;
          const prevProtein = item.protein;
          if (!stepItemQuantity(item, -1, dishCatalog)) continue;
          const nextMealKcal = sumMealKcal(meals[mealType]);
          const fatSaved = prevFat - item.fat;
          // Revert snapshot while ranking
          item.quantity = prevQty;
          item.grams = prevGrams;
          recomputePlanItem(item);
          if (nextMealKcal < effectiveMin[mealType] || fatSaved <= 0.1) continue;
          const density = prevFat / Math.max(0.5, prevProtein);
          candidates.push({ item, fatSaved, density, mealKcal, prevKcal });
        }
      }
      if (candidates.length === 0) break;
      candidates.sort((a, b) => b.density - a.density || b.fatSaved - a.fatSaved);
      stepItemQuantity(candidates[0].item, -1, dishCatalog);
    }

    // Compensate calories using lower-fat protein/carb options without exceeding maxFat.
    for (let iter = 0; iter < 48; iter += 1) {
      const curKcal = currentTotalKcal();
      if (curKcal >= requestPayload.targets.kcal * 0.92) break;
      const curFat = currentTotalFat();
      const curAbsErr = Math.abs(curKcal - requestPayload.targets.kcal);
      const candidates = [];
      for (const mealType of activeMeals) {
        if (sumMealKcal(meals[mealType]) >= mealCap[mealType]) continue;
        for (const item of meals[mealType]) {
          if (item.isCappedSpread || item.per100g.kcal <= 0) continue;
          const prevQty = item.quantity;
          const prevGrams = item.grams;
          const prevKcal = item.kcal;
          const prevFat = item.fat;
          const prevProtein = item.protein;
          if (!stepItemQuantity(item, 1, dishCatalog)) continue;
          const nextMealKcal = sumMealKcal(meals[mealType]);
          const addedKcal = item.kcal - prevKcal;
          const addedFat = item.fat - prevFat;
          const addedProtein = item.protein - prevProtein;
          const nextAbsErr = Math.abs(curKcal + addedKcal - requestPayload.targets.kcal);
          // Revert snapshot while ranking
          item.quantity = prevQty;
          item.grams = prevGrams;
          recomputePlanItem(item);
          if (
            addedKcal <= 0 ||
            nextMealKcal > mealCap[mealType] ||
            curFat + addedFat > maxFat ||
            nextAbsErr >= curAbsErr
          ) {
            continue;
          }
          const fatRatio = addedFat / Math.max(1, addedKcal);
          candidates.push({ item, fatRatio, addedProtein });
        }
      }
      if (candidates.length === 0) break;
      candidates.sort((a, b) => a.fatRatio - b.fatRatio || b.addedProtein - a.addedProtein);
      stepItemQuantity(candidates[0].item, 1, dishCatalog);
    }
  }

  // Strip internal helper flag and compute final mess-only mealTotals + totals.
  const finalMeals = {};
  const mealTotals = {};
  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;

  for (const mealType of MEAL_TYPES) {
    finalMeals[mealType] = meals[mealType].map(({ isCappedSpread: _flag, ...rest }) => rest);

    let mKcal = 0;
    let mProtein = 0;
    let mCarbs = 0;
    let mFat = 0;

    for (const item of finalMeals[mealType]) {
      mKcal += item.kcal;
      mProtein += item.protein;
      mCarbs += item.carbs;
      mFat += item.fat;
    }

    mealTotals[mealType] = {
      kcal: Math.round(mKcal),
      protein: round1(mProtein),
      carbs: round1(mCarbs),
      fat: round1(mFat),
    };

    totalKcal += mealTotals[mealType].kcal;
    totalProtein += mealTotals[mealType].protein;
    totalCarbs += mealTotals[mealType].carbs;
    totalFat += mealTotals[mealType].fat;
  }

  const finalAddOns = canteenAddOns.map(({ isCappedSpread: _flag, ...rest }) => rest);
  const totals = {
    kcal: Math.round(totalKcal),
    protein: round1(totalProtein),
    carbs: round1(totalCarbs),
    fat: round1(totalFat),
  };
  const offTarget =
    Math.abs(totals.kcal - requestPayload.targets.kcal) / requestPayload.targets.kcal > 0.1;

  return {
    meals: finalMeals,
    canteenAddOns: finalAddOns,
    totals,
    mealTotals,
    offTarget,
  };
}
