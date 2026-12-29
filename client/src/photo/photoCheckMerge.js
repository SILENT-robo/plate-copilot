/**
 * Pure line-matching and merge helpers for side-by-side FAST draft + CAREFUL result
 * photo analysis. Free of JSX/CSS so Node tests can import directly and App.jsx can
 * lazy-load it without inflating the first-screen bundle.
 */

import { cleanDishName, findDishSpec } from "../../../data/dishesTable.js";
import { isVagueDishName, normalizeDishPhoneticKey } from "../../../data/dishMatch.js";
import {
  isEggDishName,
  isNonVegDishName,
  matchIngredientWords,
  normalizeAllergies
} from "../lib/allergens.js";
import { formatDishName } from "../lib/dishFormat.js";
import { recalculateItemFromGrams } from "../lib/nutrition.js";
import { isValidBox2d, resolvePhotoPortionType } from "./labelBoxes.js";

export const BOX_MATCH_MIN_IOU = 0.25;
export const POST_LOG_KCAL_DIFF_THRESHOLD = 0.25;

const DEVANAGARI_RE = /[\u0900-\u097F]/;

function getItemRawName(item) {
  if (!item || typeof item !== "object") return "";
  return String(item.item || item.dish || item.name || "").trim();
}

function getItemBoxes(item) {
  if (!item || typeof item !== "object") return [];
  const boxes = [];
  if (Array.isArray(item.boxes_2d)) {
    for (const b of item.boxes_2d) {
      if (isValidBox2d(b)) boxes.push(b);
    }
  }
  if (boxes.length === 0 && isValidBox2d(item.box_2d)) {
    boxes.push(item.box_2d);
  }
  return boxes;
}

/**
 * Compute intersection-over-union (IoU) between two [ymin, xmin, ymax, xmax] boxes.
 * @param {[number, number, number, number]} boxA
 * @param {[number, number, number, number]} boxB
 * @returns {number}
 */
export function computeBoxIoU(boxA, boxB) {
  if (!isValidBox2d(boxA) || !isValidBox2d(boxB)) return 0;
  const [ay1, ax1, ay2, ax2] = boxA;
  const [by1, bx1, by2, bx2] = boxB;
  const interY = Math.max(0, Math.min(ay2, by2) - Math.max(ay1, by1));
  const interX = Math.max(0, Math.min(ax2, bx2) - Math.max(ax1, bx1));
  const interArea = interX * interY;
  if (interArea <= 0) return 0;
  const areaA = (ay2 - ay1) * (ax2 - ax1);
  const areaB = (by2 - by1) * (bx2 - bx1);
  const unionArea = areaA + areaB - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

/**
 * Return the maximum pairwise box IoU between two photo items.
 * @param {object} itemA
 * @param {object} itemB
 * @returns {number}
 */
export function computeItemBoxIoU(itemA, itemB) {
  const boxesA = getItemBoxes(itemA);
  const boxesB = getItemBoxes(itemB);
  if (boxesA.length === 0 || boxesB.length === 0) return 0;
  let best = 0;
  for (const a of boxesA) {
    for (const b of boxesB) {
      const iou = computeBoxIoU(a, b);
      if (iou > best) best = iou;
    }
  }
  return best;
}

function getCanonicalDishKey(name) {
  const spec = findDishSpec(name);
  if (spec?.dish) return cleanDishName(spec.dish);
  return cleanDishName(name);
}

function nameMatchScore(nameA, nameB) {
  const cleanA = cleanDishName(nameA);
  const cleanB = cleanDishName(nameB);
  if (!cleanA || !cleanB) return 0;
  if (cleanA === cleanB) return 1.0;

  const phonA = normalizeDishPhoneticKey(nameA);
  const phonB = normalizeDishPhoneticKey(nameB);
  if (phonA && phonB && phonA === phonB) return 0.95;

  const canonA = getCanonicalDishKey(nameA);
  const canonB = getCanonicalDishKey(nameB);
  if (canonA && canonB && canonA === canonB) return 0.92;

  const tokensA = new Set(cleanA.split(" ").filter((t) => t.length >= 3));
  const tokensB = new Set(cleanB.split(" ").filter((t) => t.length >= 3));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let shared = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) shared += 1;
  }
  if (shared === 0) return 0;
  return 0.5 * (shared / Math.max(tokensA.size, tokensB.size));
}

function areNamesEquivalent(nameA, nameB) {
  const cleanA = cleanDishName(nameA);
  const cleanB = cleanDishName(nameB);
  if (!cleanA || !cleanB) return false;
  if (cleanA === cleanB) return true;
  const phonA = normalizeDishPhoneticKey(nameA);
  const phonB = normalizeDishPhoneticKey(nameB);
  return Boolean(phonA && phonB && phonA === phonB);
}

const MEAT_ONLY_RE =
  /\b(chicken|murgh|mutton|lamb|goat|pork|beef|meat|bacon|ham|sausage|salami|pepperoni|turkey|duck|nonveg|non veg)\b/;
const KEEMA_RE = /\b(keema|kheema)\b/;
const PLANT_KEEMA_RE = /\b(veg|soya|soy|nutrela|mock|plant|paneer|mushroom)\s+(keema|kheema)\b/;

function isTokenSubset(tokensA, tokensB) {
  const setA = tokensA instanceof Set ? tokensA : new Set(tokensA || []);
  const setB = tokensB instanceof Set ? tokensB : new Set(tokensB || []);
  if (setA.size === 0 || setB.size === 0) return false;
  let aInB = true;
  for (const tok of setA) {
    if (!setB.has(tok)) {
      aInB = false;
      break;
    }
  }
  if (aInB) return true;
  for (const tok of setB) {
    if (!setA.has(tok)) return false;
  }
  return true;
}

function isWordSubset(nameA, nameB) {
  const cleanA = cleanDishName(nameA);
  const cleanB = cleanDishName(nameB);
  if (!cleanA || !cleanB) return false;
  if (isTokenSubset(cleanA.split(" ").filter(Boolean), cleanB.split(" ").filter(Boolean))) {
    return true;
  }
  const phonA = normalizeDishPhoneticKey(nameA);
  const phonB = normalizeDishPhoneticKey(nameB);
  if (!phonA || !phonB) return false;
  return isTokenSubset(phonA.split(" ").filter(Boolean), phonB.split(" ").filter(Boolean));
}

function areNamesSameDishOrRefinement(nameA, nameB) {
  const cleanA = cleanDishName(nameA);
  const cleanB = cleanDishName(nameB);
  if (!cleanA || !cleanB) return false;
  if (cleanA === cleanB) return true;
  const phonA = normalizeDishPhoneticKey(nameA);
  const phonB = normalizeDishPhoneticKey(nameB);
  if (phonA && phonB && phonA === phonB) return true;

  const specA = findDishSpec(nameA);
  const specB = findDishSpec(nameB);
  if (specA?.dish && specB?.dish && cleanDishName(specA.dish) === cleanDishName(specB.dish)) {
    return true;
  }
  if (isWordSubset(nameA, nameB)) return true;
  if (specA?.dish && !isVagueDishName(nameA) && isWordSubset(specA.dish, nameB)) return true;
  if (specB?.dish && !isVagueDishName(nameB) && isWordSubset(nameA, specB.dish)) return true;
  return false;
}

function extractDietAndAllergens(item) {
  const name = getItemRawName(item);
  const clean = cleanDishName(name);
  const spec = findDishSpec(name);
  const allergenSet = new Set();

  for (const id of matchIngredientWords(name)) allergenSet.add(id);
  if (spec && spec.allergensKnown !== false && Array.isArray(spec.allergens)) {
    for (const id of spec.allergens) allergenSet.add(id);
  }
  if (item && item.allergensKnown !== false && Array.isArray(item.allergens)) {
    for (const id of item.allergens) allergenSet.add(id);
  }
  if (/\bnuts?\b/.test(clean)) allergenSet.add("tree_nuts");
  if (!/\beggless\b/.test(clean) && /\b(omelet|omlet|amlet)\b/.test(clean)) {
    allergenSet.add("egg");
  }

  const egg = isEggDishName(name) || allergenSet.has("egg");
  const fish = allergenSet.has("fish") || allergenSet.has("shellfish");
  const meat =
    MEAT_ONLY_RE.test(clean) ||
    (KEEMA_RE.test(clean) && !PLANT_KEEMA_RE.test(clean)) ||
    (isNonVegDishName(name) && !fish);

  return { egg, meat, fish, allergenSet };
}

function normalizeWatchedAllergies(allergies = []) {
  const out = new Set(normalizeAllergies(allergies));
  if (Array.isArray(allergies)) {
    for (const raw of allergies) {
      if (typeof raw !== "string") continue;
      const key = raw.trim().toLowerCase();
      if (key === "nut" || key === "nuts") {
        out.add("peanut");
        out.add("tree_nuts");
      }
    }
  }
  return [...out];
}

function hasDietOrAllergyChange(loggedItem, carefulItem, allergies = []) {
  const oldInfo = extractDietAndAllergens(loggedItem);
  const newInfo = extractDietAndAllergens(carefulItem);
  if (oldInfo.egg !== newInfo.egg || oldInfo.meat !== newInfo.meat || oldInfo.fish !== newInfo.fish) {
    return true;
  }
  for (const id of normalizeWatchedAllergies(allergies)) {
    if (oldInfo.allergenSet.has(id) !== newInfo.allergenSet.has(id)) {
      return true;
    }
  }
  return false;
}

function isFiniteNonNeg(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isFinitePos(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function getExplicitKcalPer100g(item) {
  if (isFiniteNonNeg(item?.per100g?.kcal)) return item.per100g.kcal;
  if (isFiniteNonNeg(item?.kcal) && isFinitePos(item?.grams)) {
    return (item.kcal * 100) / item.grams;
  }
  return null;
}

function exceedsKcalThreshold(oldVal, newVal) {
  if (oldVal === 0) return newVal > 0;
  return Math.abs(newVal - oldVal) > oldVal * POST_LOG_KCAL_DIFF_THRESHOLD;
}

function hasSignificantCalorieChange(loggedItem, carefulItem) {
  const oldExp = getExplicitKcalPer100g(loggedItem);
  const newExp = getExplicitKcalPer100g(carefulItem);
  if (oldExp !== null && newExp !== null) {
    return exceedsKcalThreshold(oldExp, newExp);
  }
  if (isFiniteNonNeg(loggedItem?.kcal) && isFiniteNonNeg(carefulItem?.kcal)) {
    return exceedsKcalThreshold(loggedItem.kcal, carefulItem.kcal);
  }
  const oldVal = oldExp ?? (isFiniteNonNeg(findDishSpec(getItemRawName(loggedItem))?.per100g?.kcal)
    ? findDishSpec(getItemRawName(loggedItem)).per100g.kcal
    : null);
  const newVal = newExp ?? (isFiniteNonNeg(findDishSpec(getItemRawName(carefulItem))?.per100g?.kcal)
    ? findDishSpec(getItemRawName(carefulItem)).per100g.kcal
    : null);
  if (oldVal !== null && newVal !== null) {
    return exceedsKcalThreshold(oldVal, newVal);
  }
  return false;
}

/**
 * Decide whether the post-log careful reading should prompt to change a logged item's name.
 * Suppresses prompts when one name is just a more/less exact form or known spelling/synonym
 * of the other, unless diet or a watched allergy changes or calories change by more than 25%.
 */
export function shouldAskPostLogNameDiff(loggedItem, carefulItem, { allergies = [] } = {}) {
  const oldName = getItemRawName(loggedItem);
  const newName = getItemRawName(carefulItem);
  if (!oldName || !newName) return false;
  if (cleanDishName(oldName) === cleanDishName(newName)) return false;
  if (!areNamesSameDishOrRefinement(oldName, newName)) return true;
  return (
    hasDietOrAllergyChange(loggedItem, carefulItem, allergies) ||
    hasSignificantCalorieChange(loggedItem, carefulItem)
  );
}

/**
 * Match lines between an old list (draft/logged) and a new list (careful result)
 * by bounding-box IoU overlap first, then by dish name.
 * @param {Array<object>} oldItems
 * @param {Array<object>} newItems
 * @returns {{
 *   pairs: Array<{ oldIndex: number, newIndex: number, matchedBy: "box" | "name" }>,
 *   unmatchedOldIndices: number[],
 *   unmatchedNewIndices: number[]
 * }}
 */
export function matchPhotoLines(oldItems = [], newItems = []) {
  const safeOld = Array.isArray(oldItems) ? oldItems : [];
  const safeNew = Array.isArray(newItems) ? newItems : [];
  const usedOld = new Set();
  const usedNew = new Set();
  const pairs = [];

  // Pass 1: match by box IoU overlap (>= BOX_MATCH_MIN_IOU)
  const boxCandidates = [];
  for (let i = 0; i < safeOld.length; i += 1) {
    for (let j = 0; j < safeNew.length; j += 1) {
      const iou = computeItemBoxIoU(safeOld[i], safeNew[j]);
      if (iou >= BOX_MATCH_MIN_IOU) {
        boxCandidates.push({ oldIndex: i, newIndex: j, iou });
      }
    }
  }
  boxCandidates.sort((a, b) => b.iou - a.iou || a.oldIndex - b.oldIndex || a.newIndex - b.newIndex);
  for (const cand of boxCandidates) {
    if (usedOld.has(cand.oldIndex) || usedNew.has(cand.newIndex)) continue;
    usedOld.add(cand.oldIndex);
    usedNew.add(cand.newIndex);
    pairs.push({ oldIndex: cand.oldIndex, newIndex: cand.newIndex, matchedBy: "box" });
  }

  // Pass 2: match remaining by dish name
  const nameCandidates = [];
  for (let i = 0; i < safeOld.length; i += 1) {
    if (usedOld.has(i)) continue;
    for (let j = 0; j < safeNew.length; j += 1) {
      if (usedNew.has(j)) continue;
      const score = nameMatchScore(getItemRawName(safeOld[i]), getItemRawName(safeNew[j]));
      if (score >= 0.45) {
        nameCandidates.push({ oldIndex: i, newIndex: j, score });
      }
    }
  }
  nameCandidates.sort((a, b) => b.score - a.score || a.oldIndex - b.oldIndex || a.newIndex - b.newIndex);
  for (const cand of nameCandidates) {
    if (usedOld.has(cand.oldIndex) || usedNew.has(cand.newIndex)) continue;
    usedOld.add(cand.oldIndex);
    usedNew.add(cand.newIndex);
    pairs.push({ oldIndex: cand.oldIndex, newIndex: cand.newIndex, matchedBy: "name" });
  }

  pairs.sort((a, b) => a.oldIndex - b.oldIndex);

  const unmatchedOldIndices = [];
  for (let i = 0; i < safeOld.length; i += 1) {
    if (!usedOld.has(i)) unmatchedOldIndices.push(i);
  }
  const unmatchedNewIndices = [];
  for (let j = 0; j < safeNew.length; j += 1) {
    if (!usedNew.has(j)) unmatchedNewIndices.push(j);
  }

  return { pairs, unmatchedOldIndices, unmatchedNewIndices };
}

function defaultNormalize(raw, id) {
  return id ? { ...raw, id } : { ...raw };
}

/**
 * Merge CAREFUL result items into the live Check screen draft in place:
 * - Untouched lines are updated in place (name, amount, nutrition, alternatives, boxes/labels)
 *   while preserving each line's stable `id`.
 * - Untouched phantom lines not in CAREFUL are removed.
 * - Lines the user changed (amount or rename) stay untouched.
 * - Lines the user added stay untouched (and avoid duplicating a CAREFUL match by name).
 * - Lines the user removed stay removed even if CAREFUL returns that food (even renamed at same box).
 * - Newly found CAREFUL items are appended.
 */
export function mergeCarefulResultIntoDraft({
  currentItems = [],
  carefulItems = [],
  changedIds = new Set(),
  addedIds = new Set(),
  removedItems = [],
  normalizeItem = defaultNormalize
} = {}) {
  const safeCurrent = Array.isArray(currentItems) ? currentItems : [];
  const safeCareful = Array.isArray(carefulItems) ? carefulItems : [];
  const safeRemoved = Array.isArray(removedItems) ? removedItems : [];
  const changedSet = changedIds instanceof Set ? changedIds : new Set(changedIds || []);
  const addedSet = addedIds instanceof Set ? addedIds : new Set(addedIds || []);

  const matchPool = [];
  const poolMeta = [];

  safeCurrent.forEach((item, idx) => {
    if (!item || addedSet.has(item.id)) return;
    matchPool.push(item);
    poolMeta.push({ kind: "current", currentIndex: idx, item });
  });
  safeRemoved.forEach((item) => {
    if (!item) return;
    matchPool.push(item);
    poolMeta.push({ kind: "removed", currentIndex: -1, item });
  });

  const { pairs, unmatchedNewIndices } = matchPhotoLines(matchPool, safeCareful);
  const carefulByCurrentIndex = new Map();

  for (const pair of pairs) {
    const meta = poolMeta[pair.oldIndex];
    if (meta?.kind === "current") {
      carefulByCurrentIndex.set(meta.currentIndex, safeCareful[pair.newIndex]);
    }
  }

  const nextItems = [];
  let changed = false;

  for (let i = 0; i < safeCurrent.length; i += 1) {
    const current = safeCurrent[i];
    if (!current) continue;

    if (addedSet.has(current.id) || changedSet.has(current.id)) {
      nextItems.push(current);
      continue;
    }

    const matchedCareful = carefulByCurrentIndex.get(i);
    if (!matchedCareful) {
      changed = true;
      continue;
    }

    const updatedBase = normalizeItem(matchedCareful, current.id);
    const callsDisagree = !areNamesEquivalent(current.item, updatedBase.item);
    let reconciled = updatedBase;

    // When quick and careful disagree on a countable food's count, use the lower one
    // unless careful has separate piece boxes for each piece it claims.
    const currentIsCountable =
      resolvePhotoPortionType(current) === "countable" &&
      Number.isInteger(current.count) &&
      current.count >= 1;
    const carefulIsCountable =
      resolvePhotoPortionType(updatedBase) === "countable" &&
      Number.isInteger(updatedBase.count) &&
      updatedBase.count >= 1;
    const carefulHasBoxes =
      (Number.isInteger(updatedBase.pieceBoxCount) && updatedBase.pieceBoxCount >= updatedBase.count) ||
      (Number.isInteger(updatedBase.edgesSeen) && updatedBase.edgesSeen >= updatedBase.count) ||
      updatedBase.hasSeparatePieceBoxes === true;
    if (
      currentIsCountable &&
      carefulIsCountable &&
      updatedBase.count > current.count &&
      !carefulHasBoxes
    ) {
      const ratio = current.count / updatedBase.count;
      const nextGrams =
        updatedBase.grams > 0
          ? Math.max(1, Math.round(updatedBase.grams * ratio))
          : current.grams;
      const nextLow = Math.min(nextGrams, Math.max(0, Math.round((Number(updatedBase.low) || nextGrams) * ratio)));
      const nextHigh = Math.max(nextGrams, Math.round((Number(updatedBase.high) || nextGrams) * ratio));
      const gramsPerPiece = Math.round((nextGrams / current.count) * 10) / 10;
      const recalced = recalculateItemFromGrams(
        {
          ...updatedBase,
          count: current.count,
          quantity: current.count,
          gramsPerPiece,
          low: nextLow,
          high: nextHigh,
        },
        nextGrams
      );
      reconciled = {
        ...recalced,
        count: current.count,
        quantity: current.count,
        gramsPerPiece,
      };
    }

    const updated = callsDisagree
      ? { ...reconciled, twoCallsDisagree: true, otherCallName: current.item }
      : reconciled;
    nextItems.push(updated);
    if (
      callsDisagree ||
      current.grams !== updated.grams ||
      current.count !== updated.count ||
      current.confidence !== updated.confidence
    ) {
      changed = true;
    }
  }

  const addedItems = safeCurrent.filter((it) => it && addedSet.has(it.id));
  for (const newIdx of unmatchedNewIndices) {
    const candidate = safeCareful[newIdx];
    if (!candidate) continue;
    const dupOfUserAdded = addedItems.some(
      (added) => nameMatchScore(getItemRawName(added), getItemRawName(candidate)) >= 0.85
    );
    if (dupOfUserAdded) continue;
    nextItems.push(normalizeItem(candidate));
    changed = true;
  }

  return { items: nextItems, changed };
}

/**
 * Format the one-time Home correction prompt: e.g. "Beetroot sabzi, not lobia?"
 * @param {string} carefulName
 * @param {string} loggedName
 * @returns {string}
 */
export function formatNameCorrectionPrompt(carefulName, loggedName) {
  const cleanNew = formatDishName(String(carefulName || "").trim()) || String(carefulName || "").trim();
  const cleanOldRaw = formatDishName(String(loggedName || "").trim()) || String(loggedName || "").trim();
  const cleanOld = DEVANAGARI_RE.test(cleanOldRaw) ? cleanOldRaw : cleanOldRaw.toLowerCase();
  return `${cleanNew}, not ${cleanOld}?`;
}

/**
 * Compare a logged meal (logged while CAREFUL was still running) against the
 * CAREFUL result, matching by box overlap first, then name.
 * Returns the first differing name that the user did not manually rename, or null.
 */
export function findPostLogNameDiff(loggedItems = [], carefulItems = [], { renamedIds = new Set(), allergies = [] } = {}) {
  const safeLogged = Array.isArray(loggedItems) ? loggedItems : [];
  const safeCareful = Array.isArray(carefulItems) ? carefulItems : [];
  const renamedSet = renamedIds instanceof Set ? renamedIds : new Set(renamedIds || []);

  const { pairs } = matchPhotoLines(safeLogged, safeCareful);
  for (const pair of pairs) {
    const loggedItem = safeLogged[pair.oldIndex];
    const carefulItem = safeCareful[pair.newIndex];
    if (!loggedItem || !carefulItem) continue;
    if (loggedItem.id && renamedSet.has(loggedItem.id)) continue;
    const oldName = getItemRawName(loggedItem);
    const newName = getItemRawName(carefulItem);
    if (!oldName || !newName) continue;
    if (shouldAskPostLogNameDiff(loggedItem, carefulItem, { allergies })) {
      return {
        itemId: loggedItem.id || null,
        loggedIndex: pair.oldIndex,
        oldName,
        newName,
        carefulItem,
        promptText: formatNameCorrectionPrompt(newName, oldName)
      };
    }
  }
  return null;
}

/**
 * Apply a user-confirmed post-log name correction to a meal without mutating the original.
 * Preserves the user's logged grams/portion and updates name + nutrition from CAREFUL.
 */
export function applyPostLogNameCorrection(meal, correction) {
  if (!meal || !Array.isArray(meal.items) || !correction) return meal;
  const targetIdx =
    correction.itemId
      ? meal.items.findIndex((it) => it && it.id === correction.itemId)
      : correction.loggedIndex;
  if (typeof targetIdx !== "number" || targetIdx < 0 || targetIdx >= meal.items.length) {
    return meal;
  }

  const current = meal.items[targetIdx];
  const careful = correction.carefulItem || {};
  const nextName = formatDishName(correction.newName || careful.item || current.item);
  const per100g = careful.per100g ? { ...careful.per100g } : current.per100g;

  const baseUpdated = {
    ...current,
    item: nextName,
    ...(per100g ? { per100g } : {}),
    ...(careful.nutritionSource ? { nutritionSource: careful.nutritionSource } : {}),
    ...(Array.isArray(careful.alternatives) && careful.alternatives.length > 0
      ? { alternatives: careful.alternatives.slice(0, 3) }
      : {}),
    confidence: careful.confidence || current.confidence
  };

  const finalItem =
    typeof current.grams === "number" && Number.isFinite(current.grams) && current.grams > 0 && per100g
      ? recalculateItemFromGrams(baseUpdated, current.grams)
      : baseUpdated;

  return {
    ...meal,
    items: meal.items.map((it, idx) => (idx === targetIdx ? finalItem : it))
  };
}

export function createDraftEditTracker(requestId = "") {
  return {
    requestId,
    changedIds: new Set(),
    renamedIds: new Set(),
    addedIds: new Set(),
    removedItems: []
  };
}

export function recordDraftEdit(tracker, requestId, edit) {
  if (!tracker || !edit || !requestId || tracker.requestId !== requestId) return;
  if (edit.type === "change" && edit.itemId) {
    tracker.changedIds.add(edit.itemId);
    if (edit.renamed) tracker.renamedIds.add(edit.itemId);
  } else if (edit.type === "add" && Array.isArray(edit.itemIds)) {
    for (const addedId of edit.itemIds) {
      if (addedId) tracker.addedIds.add(addedId);
    }
  } else if (edit.type === "remove" && edit.item) {
    tracker.removedItems.push(edit.item);
    if (edit.itemId) tracker.changedIds.delete(edit.itemId);
  } else if (edit.type === "undo_remove" && edit.itemId) {
    tracker.removedItems = tracker.removedItems.filter((it) => it?.id !== edit.itemId);
  }
}

export function buildDraftRecord({ id, requestId, mealType, dayKey, items, createdAt }) {
  return {
    id,
    requestId,
    mealType,
    dayKey,
    source: "photo",
    items,
    createdAt: createdAt || Date.now()
  };
}

export function buildPhotoCheckFlowState({
  requestId,
  mealType,
  dayKey,
  targetDayKey,
  returnToDayKey,
  draftId,
  photoUrl,
  foundItems,
  items,
  checkingStatus
}) {
  return {
    mode: "check",
    checkMode: "draft",
    source: "photo",
    checkingStatus: checkingStatus || "",
    requestId,
    mealType,
    dayKey,
    targetDayKey,
    returnToDayKey,
    noFoodFound: false,
    isWrongFile: false,
    draftId,
    photoUrl,
    foundItems,
    items,
    loggedMeal: null,
    initialSelectedIndex: 0
  };
}

function didCarefulCheckRun(result) {
  if (typeof result?.checkedBy === "string" && result.checkedBy.trim().length > 0) {
    return true;
  }
  if (result?.checkedBy === null) {
    return false;
  }
  if (typeof result?.checkedByHydrogen === "boolean") {
    return result.checkedByHydrogen;
  }
  return result?.checked === true;
}

export function resolveParallelPhotoResult({
  requestId,
  result,
  openedFromDraft,
  pfNow,
  pendingLog,
  edits,
  shownNameDiffRequestIds,
  normalizeItem,
  allergies = []
}) {
  const rawItems = Array.isArray(result?.items) ? result.items : [];
  const carefulChecked = didCarefulCheckRun(result);
  if (pendingLog && pendingLog.requestId === requestId) {
    if (carefulChecked && rawItems.length > 0 && !shownNameDiffRequestIds.has(requestId)) {
      const diff = findPostLogNameDiff(pendingLog.loggedItems, rawItems, {
        renamedIds: pendingLog.renamedIds,
        allergies
      });
      if (diff) {
        shownNameDiffRequestIds.add(requestId);
        return { kind: "post_log_diff", correction: { requestId, mealId: pendingLog.mealId, ...diff } };
      }
    }
    return { kind: "post_log_noop" };
  }
  if (openedFromDraft && pfNow && pfNow.mode === "check" && pfNow.requestId === requestId) {
    if (!carefulChecked) {
      return { kind: "draft_unchecked" };
    }
    const merged = mergeCarefulResultIntoDraft({
      currentItems: pfNow.items || [],
      carefulItems: rawItems,
      changedIds: edits?.changedIds || new Set(),
      addedIds: edits?.addedIds || new Set(),
      removedItems: edits?.removedItems || [],
      normalizeItem
    });
    return { kind: "draft_merged", items: merged.items };
  }
  if (rawItems.length === 0) {
    return { kind: "empty" };
  }
  return { kind: "open_checked", rawItems, items: rawItems.map((it) => normalizeItem(it)) };
}

export function normalizeRawPhotoItemWith(raw, normalizeAnalyzedItem, id) {
  const norm = normalizeAnalyzedItem(raw, id);
  const extra = { fromPhoto: true };
  if (raw?.labelPos) extra.labelPos = raw.labelPos;
  if (Array.isArray(raw?.labelPositions)) extra.labelPositions = raw.labelPositions;
  if (Array.isArray(raw?.box_2d)) extra.box_2d = raw.box_2d;
  if (Array.isArray(raw?.boxes_2d)) extra.boxes_2d = raw.boxes_2d;
  if (Number.isInteger(raw?.pieceBoxCount)) extra.pieceBoxCount = raw.pieceBoxCount;
  if (Number.isInteger(raw?.edgesSeen)) extra.edgesSeen = raw.edgesSeen;
  if (typeof raw?.hasSeparatePieceBoxes === "boolean") extra.hasSeparatePieceBoxes = raw.hasSeparatePieceBoxes;
  if (typeof raw?.stackHidesMore === "boolean") extra.stackHidesMore = raw.stackHidesMore;
  // Preserve packet handoff metadata when main camera auto-hands off to packet reader.
  const packetKeys = [
    "brand",
    "productId",
    "barcode",
    "unit",
    "quantity",
    "packGrams",
    "packSizesG",
    "allergens",
    "allergensKnown",
    "nutritionSource",
    "shapeRecipe",
    "needsConfirm",
    "plausibilityWarning",
    "needsBrandChoice",
    "brandMismatch",
    "brandCandidates",
    "brandResolved",
    "questionPrompt",
    "photoActionLabel",
  ];
  for (const key of packetKeys) {
    if (raw && raw[key] !== undefined) {
      extra[key] = raw[key];
    }
  }
  return { ...norm, ...extra };
}

export function makePendingPostLogCheck(pf, newMeal, tracker) {
  if (pf?.checkingStatus !== "checking" || !pf?.requestId) return null;
  return {
    requestId: pf.requestId,
    mealId: newMeal.id,
    loggedItems: newMeal.items,
    renamedIds: new Set(tracker?.renamedIds || [])
  };
}

export async function runParallelPhotoFlow({
  file,
  requestId,
  draftId,
  chosenMealType,
  targetDayKey,
  returnToDayKey,
  hints,
  objectUrl,
  deviceId,
  signal,
  preparePhotoForUpload,
  analyzePlatePhoto,
  normalizeAnalyzedItem,
  genId,
  setStageMessage,
  setPhotoFlow,
  getPhotoFlow,
  persistMealDraft,
  getPendingLog,
  clearPendingLog,
  getEdits,
  getAllergies,
  allergies,
  shownNameDiffRequestIds,
  setPhotoNameCorrection,
  scheduleClearChecked
}) {
  let openedFromDraft = false;
  let resultApplied = false;
  const normItem = (raw, id) => normalizeRawPhotoItemWith(raw, normalizeAnalyzedItem, id || genId());

  try {
    const prepared = await preparePhotoForUpload(file);
    if (signal.aborted) return { handled: true };
    const result = await analyzePlatePhoto({
      blob: prepared.blob,
      filename: prepared.filename,
      deviceId,
      requestId,
      hints,
      signal,
      onStage: (evt) => {
        if (evt?.message) setStageMessage(evt.message);
        if (Array.isArray(evt?.foundItems)) {
          setPhotoFlow((prev) =>
            prev && prev.mode === "reading" ? { ...prev, foundItems: evt.foundItems } : prev
          );
        }
      },
      onDraft: (draftData) => {
        if (signal.aborted || resultApplied) return;
        const rawDraftItems = Array.isArray(draftData?.items) ? draftData.items : [];
        if (rawDraftItems.length === 0) return;
        const draftItems = rawDraftItems.map((it) => normItem(it));
        openedFromDraft = true;
        persistMealDraft(
          buildDraftRecord({
            id: draftId,
            requestId,
            mealType: chosenMealType,
            dayKey: targetDayKey,
            items: draftItems
          })
        );
        setPhotoFlow(
          buildPhotoCheckFlowState({
            requestId,
            mealType: chosenMealType,
            dayKey: targetDayKey,
            targetDayKey,
            returnToDayKey,
            draftId,
            photoUrl: objectUrl,
            foundItems: rawDraftItems,
            items: draftItems,
            checkingStatus: "checking"
          })
        );
      }
    });
    if (signal.aborted) return { handled: true };
    resultApplied = true;
    const pfNow = getPhotoFlow();
    const outcome = resolveParallelPhotoResult({
      requestId,
      result,
      openedFromDraft,
      pfNow,
      pendingLog: getPendingLog(),
      edits: getEdits(),
      shownNameDiffRequestIds,
      normalizeItem: normItem,
      allergies: typeof getAllergies === "function" ? getAllergies() : allergies || []
    });
    if (outcome.kind === "post_log_diff" || outcome.kind === "post_log_noop") {
      clearPendingLog();
      if (outcome.correction) setPhotoNameCorrection(outcome.correction);
    } else if (outcome.kind === "draft_unchecked") {
      setPhotoFlow((prev) =>
        prev && prev.requestId === requestId ? { ...prev, checkingStatus: "" } : prev
      );
    } else if (outcome.kind === "draft_merged") {
      setPhotoFlow((prev) =>
        prev && prev.mode === "check" && prev.requestId === requestId
          ? { ...prev, items: outcome.items, checkingStatus: "checked" }
          : prev
      );
      persistMealDraft(
        outcome.items.length > 0
          ? (prevDraft) =>
              buildDraftRecord({
                id: pfNow.draftId || draftId,
                requestId,
                mealType: pfNow.mealType || chosenMealType,
                dayKey: targetDayKey,
                items: outcome.items,
                createdAt: prevDraft?.createdAt
              })
          : null
      );
      scheduleClearChecked(requestId);
    } else if (outcome.kind === "empty") {
      setPhotoFlow({
        mode: "reading",
        requestId,
        checkingStatus: "",
        mealType: chosenMealType,
        dayKey: targetDayKey,
        targetDayKey,
        returnToDayKey,
        noFoodFound: true,
        isWrongFile: false,
        photoUrl: objectUrl,
        foundItems: [],
        loggedMeal: null,
        initialSelectedIndex: 0
      });
    } else {
      persistMealDraft(
        buildDraftRecord({
          id: draftId,
          requestId,
          mealType: chosenMealType,
          dayKey: targetDayKey,
          items: outcome.items
        })
      );
      setPhotoFlow(
        buildPhotoCheckFlowState({
          requestId,
          mealType: chosenMealType,
          dayKey: targetDayKey,
          targetDayKey,
          returnToDayKey,
          draftId,
          photoUrl: objectUrl,
          foundItems: outcome.rawItems,
          items: outcome.items,
          checkingStatus: ""
        })
      );
    }
    return { handled: true, clearFile: true };
  } catch (err) {
    if (err?.name === "AbortError" || signal.aborted) return { handled: true };
    if (getPendingLog()?.requestId === requestId) {
      clearPendingLog();
      return { handled: true };
    }
    if (openedFromDraft && getPhotoFlow()?.requestId === requestId && getPhotoFlow()?.mode === "check") {
      setPhotoFlow((prev) =>
        prev && prev.requestId === requestId ? { ...prev, checkingStatus: "" } : prev
      );
      return { handled: true };
    }
    return { handled: false, error: err };
  }
}



