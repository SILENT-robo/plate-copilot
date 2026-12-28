/**
 * Pure logic helpers for CheckLogScreen (check-then-log draft, resumed draft,
 * typed/spoken meal check, and editing an already-logged meal).
 * Kept free of JSX/CSS so Node tests can import and verify deterministically.
 */

import { DISH_ROWS, cleanDishName, findDishSpec } from "../../../data/dishesTable.js";
import {
  getAllergenLabel,
  getDishAllergenInfo,
  matchesUserDislike,
  normalizeAllergies
} from "../lib/allergens.js";
import { getWeekdayName, MEAL_TYPES } from "../lib/dayBoundary.js";
import { isDishAllowedForDiet } from "../lib/dietFilter.js";
import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import {
  calculateMealTotals,
  formatMacroLine,
  formatMissingMacrosNotice,
  formatNumber,
  formatPacketMissingMacroNote,
  formatUncountedNotice,
  normalizeAnalyzedItem,
  recalculateItemFromGrams
} from "../lib/nutrition.js";
import {
  KATORI_GRAMS,
  classifyPortionType,
  computeNutritionFromGrams,
  getPortionStepGrams,
  isAtMaxItemGrams
} from "../lib/portions.js";
import { logMealFromText } from "../lib/textLogClient.js";
import {
  ATE_OUTSIDE_CHOICES,
  BRAND_ACTION_LABELS,
  MAGGI_PACKET_GRAMS,
  applyProductToItem,
  buildTypicalProductForFood,
  formatTrustSourceLabel,
  getAteOutsideChoices,
  getBrandAskKey,
  getBrandChoicesForFood,
  getPackSizeChoices,
  getProductAllergenInfo,
  shouldAskWhichBrand
} from "../lib/brandFollowUp.js";
import { generateUuidV4 } from "../lib/uuid.js";
import {
  formatPhotoPortion,
  isKatoriDishName,
  normalizePhotoItemForDisplay,
  resolvePhotoPortionType,
  stepPhotoItemPortion
} from "./labelBoxes.js";

const DEVANAGARI_RE = /[\u0900-\u097F]/;

export const MEAL_TYPE_OPTIONS = Object.freeze([...MEAL_TYPES]);

import {
  buildFavouriteSignature,
  getMealMenuDishesForSlot,
  isFavouriteDuplicate,
  isWrongFileError,
  normalizeMenuDishes
} from "./photoMeta.js";

export {
  ATE_OUTSIDE_CHOICES,
  BRAND_ACTION_LABELS,
  MAGGI_PACKET_GRAMS,
  applyProductToItem,
  buildFavouriteSignature,
  buildTypicalProductForFood,
  formatPacketMissingMacroNote,
  formatTrustSourceLabel,
  getAteOutsideChoices,
  getBrandAskKey,
  getBrandChoicesForFood,
  getMealMenuDishesForSlot,
  getPackSizeChoices,
  getProductAllergenInfo,
  isFavouriteDuplicate,
  isWrongFileError,
  normalizeMenuDishes,
  shouldAskWhichBrand
};

export const NO_FOOD_MESSAGE = "No food found. Try again closer.";

/**
 * Format the tappable meal heading with weekday name when logging to another day
 * (e.g. "Lunch" for today, "Lunch · Tuesday" for a past day).
 * @param {string} mealType
 * @param {string} [targetDayKey]
 * @param {string} [todayKey]
 * @returns {string}
 */
export function formatMealHeaderLabel(mealType, targetDayKey = "", todayKey = "") {
  const normalized = String(mealType || "").trim().toLowerCase();
  const base =
    normalized === "breakfast"
      ? "Breakfast"
      : normalized === "lunch"
        ? "Lunch"
        : normalized === "snacks"
          ? "Snacks"
          : normalized === "dinner"
            ? "Dinner"
            : "Meal";
  if (targetDayKey && todayKey && targetDayKey !== todayKey) {
    const weekday = getWeekdayName(targetDayKey);
    if (weekday) {
      const cap = weekday.charAt(0).toUpperCase() + weekday.slice(1);
      return `${base} · ${cap}`;
    }
  }
  return base;
}

/**
 * Check whether adding `dishOrProduct` manually triggers an allergen warning (item 13 / Round 6 item 11).
 * For packaged product objects with `!allergensKnown`, explicitly warns "Allergens unknown".
 * @param {string | object} dishOrProduct
 * @param {Array<string>} [allergies]
 * @returns {{ warn: boolean, isUnknown?: boolean, matchedLabels: string[], message: string }}
 */
export function getAllergenAddWarning(dishOrProduct, allergies = []) {
  const normalizedAllergies = normalizeAllergies(allergies);
  if (!dishOrProduct || normalizedAllergies.length === 0) {
    return { warn: false, isUnknown: false, matchedLabels: [], message: "" };
  }
  if (typeof dishOrProduct === "object") {
    const prodInfo = getProductAllergenInfo(dishOrProduct, normalizedAllergies);
    if (!prodInfo.warn) {
      return { warn: false, isUnknown: false, matchedLabels: [], message: "" };
    }
    return {
      warn: true,
      isUnknown: prodInfo.isUnknown,
      matchedLabels: prodInfo.matchedAllergens.map((id) => getAllergenLabel(id).toLowerCase()),
      message: prodInfo.message
    };
  }
  const info = getDishAllergenInfo(dishOrProduct, normalizedAllergies);
  if (info.matchedAllergens.length > 0) {
    const labels = info.matchedAllergens.map((id) => getAllergenLabel(id).toLowerCase());
    const verb = info.inTable ? "Contains" : "May contain";
    return {
      warn: true,
      isUnknown: !info.inTable,
      matchedLabels: labels,
      message: `${verb} ${labels.join(", ")}. Add anyway?`
    };
  }
  if (info.isUnknownIngredients) {
    return {
      warn: true,
      isUnknown: true,
      matchedLabels: [],
      message: "Ingredients not known. Add anyway?"
    };
  }
  return { warn: false, isUnknown: false, matchedLabels: [], message: "" };
}

/**
 * Filter a dish catalog by diet, dislikes, and optionally allergies (item 13).
 * @param {Array<object>} catalog
 * @param {{ allergies?: string[], dislikes?: string[], diet?: string, menuDay?: object | null, includeAllergens?: boolean }} [prefs]
 * @returns {Array<object>}
 */
export function filterCatalogForPreferences(catalog, prefs = {}) {
  if (!Array.isArray(catalog)) return [];
  const allergies = normalizeAllergies(prefs.allergies || []);
  const dislikes = Array.isArray(prefs.dislikes) ? prefs.dislikes : [];
  const diet = prefs.diet || "nonveg";
  const menuDay = prefs.menuDay || null;
  const includeAllergens = Boolean(prefs.includeAllergens);

  return catalog.filter((entry) => {
    const name = entry?.dish || entry?.displayName || "";
    if (!name) return false;
    if (!isDishAllowedForDiet(name, diet, { menuDay })) return false;
    if (matchesUserDislike(name, dislikes)) return false;
    if (!includeAllergens && allergies.length > 0) {
      const info = getDishAllergenInfo(name, allergies);
      if (info.matchedAllergens.length > 0 || info.isUnknownIngredients) return false;
    }
    return true;
  });
}

/**
 * Format the primary bottom button label ("Log dinner" / "Save changes").
 * @param {string} mealType
 * @param {"draft" | "edit"} [mode]
 * @returns {string}
 */
export function formatLogButtonLabel(mealType, mode = "draft") {
  if (mode === "edit") return "Save changes";
  const normalized = String(mealType || "").trim().toLowerCase();
  if (MEAL_TYPE_OPTIONS.includes(normalized)) {
    return `Log ${normalized}`;
  }
  return "Log meal";
}

/**
 * Format the secondary bottom button label ("Retake" for photo drafts, "Cancel" otherwise).
 * @param {string} [source]
 * @param {"draft" | "edit"} [mode]
 * @returns {string}
 */
export function formatSecondaryButtonLabel(source = "photo", mode = "draft") {
  if (mode === "edit") return "Cancel";
  return source === "photo" ? "Retake" : "Cancel";
}

/**
 * Build live structured summary parts for CheckLogScreen:
 * - kcalLine: "1,329 kcal" (shown in Sentence size="lg")
 * - macroLine: "36 g protein, 180 g carbs, 42 g fat" (shown right under it)
 * - missingMacrosNotice: "carbs and fat not known for 1 food" when applicable
 * - uncountedNotice: "1 item not counted" when applicable
 * Never includes praise or blame copy.
 */
export function buildCheckLogSummaryParts({
  items = [],
  mealTotals = null
} = {}) {
  const totals = mealTotals || calculateMealTotals(items);
  const mealKcal = Math.round(Number(totals?.kcal) || 0);
  const kcalLine = formatNumberUnit(formatNumber(mealKcal), "kcal");
  const macroLine = formatMacroLine({
    protein: totals?.protein,
    carbs: totals?.carbs,
    fat: totals?.fat
  });
  const missingMacrosNotice =
    typeof totals?.missingMacrosNotice === "string" && totals.missingMacrosNotice
      ? totals.missingMacrosNotice
      : formatMissingMacrosNotice(totals);
  const uncountedNotice = formatUncountedNotice(totals?.uncountedCount || 0);

  return {
    kcalLine,
    macroLine,
    missingMacrosNotice,
    uncountedNotice,
    totals
  };
}

/**
 * Build the live single-string summary for CheckLogScreen (backwards-compatible).
 * Uses shared calculateMealTotals and formatMacroLine. Never includes praise/blame.
 */
export function buildCheckLogSummary({
  items = [],
  mealTotals = null
} = {}) {
  const parts = buildCheckLogSummaryParts({ items, mealTotals });
  const out = [`${parts.kcalLine}.`, `${parts.macroLine}.`];
  if (parts.missingMacrosNotice) out.push(`${parts.missingMacrosNotice}.`);
  if (parts.uncountedNotice) out.push(`${parts.uncountedNotice}.`);
  return out.join(" ");
}

/**
 * Return true if any item is still waiting on a food lookup or failed lookup.
 * Prevents logging 0 kcal in silence while lookups run or after failure.
 * @param {Array<object>} items
 * @returns {boolean}
 */
export function hasUnresolvedLookupItems(items) {
  return Array.isArray(items) && items.some((it) => it && (it.lookupStatus === "loading" || it.lookupStatus === "failed"));
}

/**
 * Format an item's portion for CheckLogScreen, guaranteeing "0 katori" (or any
 * 0-unit portion) is never displayed.
 * @param {object} item
 * @returns {string}
 */
export function formatCheckLogPortion(item) {
  if (!item || typeof item !== "object") return "";
  if ((item.lookupStatus === "loading" || item.lookupStatus === "failed") && (item.grams === null || item.grams === undefined)) {
    if (item.unit) {
      const formattedPending = formatPhotoPortion(item);
      if (formattedPending && !/^0(?:\s|\u00A0|$)/.test(formattedPending)) {
        return formattedPending;
      }
    }
    return String(item.quantity || item.count || 1);
  }
  const normalized = normalizePhotoItemForDisplay(item);
  const formatted = formatPhotoPortion(normalized);
  if (formatted && !/^0(?:\s|\u00A0|$)/.test(formatted)) {
    return formatted;
  }
  const type = resolvePhotoPortionType(normalized);
  const minStep = getPortionStepGrams(normalized);
  if (minStep > 0) {
    const safeItem = {
      ...normalized,
      grams: minStep,
      count: type === "countable" ? 1 : normalized.count
    };
    return formatPhotoPortion(safeItem);
  }
  return type === "countable" ? "1" : formatNumberUnit("½", "katori");
}

/**
 * Sanitize items before submitting or persisting so "0 katori" / 0-gram items
 * are never saved.
 * @param {Array<object>} items
 * @returns {Array<object>}
 */
export function sanitizeCheckLogItems(items) {
  if (!Array.isArray(items)) return [];
  const clean = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const normalized = normalizePhotoItemForDisplay(raw);
    if (typeof normalized.grams === "number" && normalized.grams <= 0) {
      continue;
    }
    clean.push(normalized);
  }
  return clean;
}

/**
 * Step an item's portion up (+1) or down (-1) deterministically with ZERO model calls.
 * Stepping below the smallest amount removes the line and returns `removed` metadata
 * so the caller can show "Removed <dish>. Undo" and restore at the exact prior index.
 * @param {Array<object>} items
 * @param {number} index
 * @param {1 | -1} direction
 * @returns {{
 *   items: Array<object>,
 *   removed: { item: object, index: number, dishName: string } | null
 * }}
 */
export function stepCheckLogItem(items, index, direction) {
  if (!Array.isArray(items) || index < 0 || index >= items.length) {
    return { items: Array.isArray(items) ? items : [], removed: null };
  }

  const current = items[index];
  if (!current || typeof current !== "object") {
    return { items, removed: null };
  }

  const normalized = normalizePhotoItemForDisplay(current);
  const step = getPortionStepGrams(normalized);
  const type = resolvePhotoPortionType(normalized);

  if (direction < 0) {
    const hasSteppableGrams =
      typeof normalized.grams === "number" && Number.isFinite(normalized.grams) && step > 0;
    if (!hasSteppableGrams) {
      return {
        items: items.filter((_, i) => i !== index),
        removed: {
          item: current,
          index,
          dishName: formatDishName(current.item || current.dish || current.name || "Item") || "Item"
        }
      };
    }

    const stepped = stepPhotoItemPortion(normalized, -1);
    const hitZero =
      !stepped ||
      typeof stepped.grams !== "number" ||
      stepped.grams <= 0 ||
      normalized.grams <= step + 1e-4 ||
      (type === "countable" && Number(stepped.count) <= 0);

    if (hitZero) {
      return {
        items: items.filter((_, i) => i !== index),
        removed: {
          item: current,
          index,
          dishName: formatDishName(current.item || current.dish || current.name || "Item") || "Item"
        }
      };
    }

    return {
      items: items.map((entry, i) => (i === index ? stepped : entry)),
      removed: null
    };
  }

  if (direction > 0) {
    if (typeof normalized.grams !== "number" || !Number.isFinite(normalized.grams) || step <= 0) {
      return { items, removed: null };
    }
    if (isAtMaxItemGrams(normalized)) {
      return { items, removed: null };
    }
    const stepped = stepPhotoItemPortion(normalized, 1);
    return {
      items: items.map((entry, i) => (i === index ? stepped : entry)),
      removed: null
    };
  }

  return { items, removed: null };
}

/**
 * Restore a previously removed item back to its exact previous index and amount.
 * @param {Array<object>} items
 * @param {{ item: object, index: number } | null | undefined} removed
 * @returns {Array<object>}
 */
export function restoreRemovedItem(items, removed) {
  const list = Array.isArray(items) ? [...items] : [];
  if (!removed || !removed.item || typeof removed.item !== "object") {
    return list;
  }
  const targetIndex =
    typeof removed.index === "number" && Number.isFinite(removed.index)
      ? Math.min(list.length, Math.max(0, Math.round(removed.index)))
      : list.length;
  list.splice(targetIndex, 0, removed.item);
  return list;
}

/**
 * Format the inline undo notice text: "Removed curd." (paired with Undo button -> "Removed curd. Undo").
 * @param {{ dishName?: string, item?: object } | null | undefined} removed
 * @returns {string}
 */
export function formatRemovedNotice(removed) {
  if (!removed) return "";
  const raw =
    removed.dishName ||
    formatDishName(removed.item?.item || removed.item?.dish || removed.item?.name || "item") ||
    "item";
  const display = DEVANAGARI_RE.test(raw) ? raw : raw.toLowerCase();
  return `Removed ${display}.`;
}

/**
 * Build a combined deterministic dish catalog from today's menuDishes (prioritized)
 * and DISH_ROWS without duplicate entries.
 * @param {Array<string | object>} [menuDishes]
 * @param {Array<object>} [rows]
 * @returns {Array<{ key: string, dish: string, displayName: string, otherNames: string[], spec: object | null, fromMenu: boolean }>}
 */
export function buildDishCatalog(menuDishes = [], rows = DISH_ROWS) {
  const safeRows = Array.isArray(rows) ? rows : DISH_ROWS;
  const menuList = normalizeMenuDishes(menuDishes);
  const byKey = new Map();
  const ordered = [];

  for (const menuName of menuList) {
    const spec = findDishSpec(menuName);
    const canonicalName = spec ? spec.dish : menuName;
    const key = cleanDishName(canonicalName);
    if (!key || byKey.has(key)) continue;
    const entry = {
      key,
      dish: canonicalName,
      displayName: formatDishName(spec ? spec.dish : menuName) || canonicalName,
      otherNames: spec
        ? Array.from(new Set([...spec.otherNames, menuName].filter((s) => cleanDishName(s) !== key)))
        : [],
      spec: spec || null,
      fromMenu: true
    };
    byKey.set(key, entry);
    ordered.push(entry);
  }

  for (const row of safeRows) {
    if (!row || typeof row.dish !== "string") continue;
    const key = cleanDishName(row.dish);
    if (!key || byKey.has(key)) continue;
    const entry = {
      key,
      dish: row.dish,
      displayName: formatDishName(row.dish) || row.dish,
      otherNames: Array.isArray(row.otherNames) ? [...row.otherNames] : [],
      spec: row,
      fromMenu: false
    };
    byKey.set(key, entry);
    ordered.push(entry);
  }

  return ordered;
}

function normalizePhoneticForSearch(str) {
  return cleanDishName(str)
    .replace(/ph/g, "f")
    .replace(/bh/g, "b")
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/chh/g, "ch")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/aa/g, "a")
    .replace(/(.)\1+/g, "$1");
}

function boundedEditDistance(a, b, maxDist = 2) {
  if (a === b) return 0;
  if (!a || !b) return maxDist + 1;
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

function scoreCatalogEntry(entry, cleanQuery, phoneticQuery, queryTokens) {
  const candidates = [entry.dish, ...entry.otherNames];
  let best = 0;

  for (const rawCandidate of candidates) {
    const cleanCand = cleanDishName(rawCandidate);
    if (!cleanCand) continue;
    const isPrimary = rawCandidate === entry.dish;
    const primaryBonus = isPrimary ? 20 : 0;

    if (cleanCand === cleanQuery) {
      best = Math.max(best, 1000 + primaryBonus);
      continue;
    }
    if (cleanCand.startsWith(cleanQuery)) {
      best = Math.max(best, 750 + primaryBonus);
      continue;
    }
    const candTokens = cleanCand.split(" ").filter(Boolean);
    if (candTokens.some((t) => t.startsWith(cleanQuery))) {
      best = Math.max(best, 600 + primaryBonus);
      continue;
    }
    if (cleanCand.includes(cleanQuery)) {
      best = Math.max(best, 420 + primaryBonus);
      continue;
    }

    const phoneticCand = normalizePhoneticForSearch(cleanCand);
    if (phoneticQuery && phoneticCand === phoneticQuery) {
      best = Math.max(best, 880 + primaryBonus);
      continue;
    }
    if (phoneticQuery && phoneticCand.includes(phoneticQuery)) {
      best = Math.max(best, 380 + primaryBonus);
      continue;
    }

    // Multi-word token matching & gentle typo tolerance
    if (queryTokens.length > 0) {
      let matchedTokens = 0;
      for (const qt of queryTokens) {
        const pq = normalizePhoneticForSearch(qt);
        const hit = candTokens.some((ct) => {
          if (ct.startsWith(qt) || ct.includes(qt)) return true;
          const pc = normalizePhoneticForSearch(ct);
          if (pq.length >= 3 && (pc.startsWith(pq) || boundedEditDistance(pq, pc, 1) <= 1)) {
            return true;
          }
          return false;
        });
        if (hit) matchedTokens += 1;
      }
      if (matchedTokens === queryTokens.length) {
        best = Math.max(best, 500 + primaryBonus);
      } else if (matchedTokens > 0 && queryTokens.length > 1) {
        best = Math.max(best, 220 + matchedTokens * 60 + primaryBonus);
      }
    }

    if (cleanQuery.length >= 4 && boundedEditDistance(phoneticQuery, phoneticCand, 2) <= 2) {
      best = Math.max(best, 260 + primaryBonus);
    }
  }

  if (best === 0) return 0;
  return best + (entry.fromMenu ? 250 : 0);
}

/**
 * Search dishes deterministically over DISH_ROWS and menu dishes
 * (prioritizing `currentMealDishes` first, then `menuDishes`, then `DISH_ROWS`).
 * Zero model call.
 * @param {string} query
 * @param {Array<string | object>} [menuDishes]
 * @param {{ limit?: number, rows?: Array<object>, currentMealDishes?: Array<string | object>, preferences?: object | null }} [options]
 */
export function searchDishes(
  query,
  menuDishes = [],
  { limit = 10, rows = DISH_ROWS, currentMealDishes = [], preferences = null } = {}
) {
  const prioritizedMenu =
    Array.isArray(currentMealDishes) && currentMealDishes.length > 0
      ? currentMealDishes
      : menuDishes;
  const rawCatalog = buildDishCatalog(prioritizedMenu, rows);
  const cleanQuery = cleanDishName(query);
  const catalog = preferences
    ? filterCatalogForPreferences(rawCatalog, {
        ...preferences,
        includeAllergens: Boolean(cleanQuery)
      })
    : rawCatalog;

  if (!cleanQuery) {
    return catalog.slice(0, limit);
  }

  const phoneticQuery = normalizePhoneticForSearch(cleanQuery);
  const queryTokens = cleanQuery.split(" ").filter(Boolean);

  const scored = [];
  for (let i = 0; i < catalog.length; i += 1) {
    const entry = catalog[i];
    const score = scoreCatalogEntry(entry, cleanQuery, phoneticQuery, queryTokens);
    if (score > 0) {
      scored.push({ entry, score, order: i });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, limit).map((s) => s.entry);
}

/**
 * Find close matches for an existing item in the inline rename/match picker.
 * When `query` is non-empty, delegates to `searchDishes`.
 * When `query` is empty, surfaces token-related DISH_ROWS and today's menu dishes.
 * @param {string} itemName
 * @param {Array<string | object>} [menuDishes]
 * @param {{ query?: string, limit?: number, rows?: Array<object> }} [options]
 */
export function findCloseDishMatches(
  itemName,
  menuDishes = [],
  { query = "", limit = 8, rows = DISH_ROWS } = {}
) {
  const cleanQuery = cleanDishName(query);
  if (cleanQuery) {
    return searchDishes(query, menuDishes, { limit, rows });
  }

  const catalog = buildDishCatalog(menuDishes, rows);
  const cleanItem = cleanDishName(itemName);
  const phoneticItem = normalizePhoneticForSearch(cleanItem);
  const tokens = cleanItem.split(" ").filter((t) => t.length >= 2);
  const itemIsKatori = isKatoriDishName(itemName);

  const scored = [];
  for (let i = 0; i < catalog.length; i += 1) {
    const entry = catalog[i];
    let score = 0;

    if (cleanItem) {
      const matchScore = scoreCatalogEntry(entry, cleanItem, phoneticItem, tokens);
      if (matchScore > 0) {
        score += matchScore;
      }
    }

    if (entry.fromMenu) {
      score += 320;
    }

    if (entry.spec) {
      const entryIsKatori = entry.spec.unit === "katori";
      if (itemIsKatori && entryIsKatori && score > 0) {
        score += 40;
      }
    }

    if (score > 0) {
      scored.push({ entry, score, order: i });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  const picked = scored.slice(0, limit).map((s) => s.entry);
  if (picked.length < limit) {
    const pickedKeys = new Set(picked.map((p) => p.key));
    for (const entry of catalog) {
      if (pickedKeys.has(entry.key)) continue;
      picked.push(entry);
      pickedKeys.add(entry.key);
      if (picked.length >= limit) break;
    }
  }
  return picked;
}

function mapSpecUnitToPortionType(unit, dishName) {
  if (isKatoriDishName(dishName)) return "katori";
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
    default:
      return classifyPortionType({ item: dishName, unit });
  }
}

/**
 * Create a new meal item from a DISH_ROWS / menu catalog entry with ZERO model call.
 * @param {{ dish: string, spec?: object | null }} entry
 * @param {string} [id]
 * @returns {object}
 */
export function createItemFromCatalogEntry(entry, id = generateUuidV4()) {
  const entryLabel = String(entry?.displayName || entry?.dish || entry?.spec?.dish || "Item").trim();
  const spec = entry?.spec || findDishSpec(entryLabel);
  const allergensKnown = spec ? spec.allergensKnown !== false : false;
  const rawDish = spec && allergensKnown ? spec.dish : entryLabel || spec?.dish || "Item";
  const dishName = formatDishName(rawDish) || rawDish;

  if (spec) {
    const isChutney = /\bchutne(?:y|ys|ies)\b|चटनी/i.test(spec.dish || rawDish);
    const defaultQty = isChutney && spec.unit === "tablespoon" ? 2 : 1;
    const perUnitGrams =
      typeof spec.gramsPerUnit === "number" && spec.gramsPerUnit > 0
        ? spec.gramsPerUnit
        : KATORI_GRAMS;
    const grams = isChutney && spec.unit === "tablespoon" ? 30 : Math.round(perUnitGrams * defaultQty);
    const per100g = spec.per100g ? { ...spec.per100g } : null;
    const macros = per100g
      ? computeNutritionFromGrams(per100g, grams)
      : { kcal: null, protein: null, carbs: null, fat: null };
    const portionType = mapSpecUnitToPortionType(spec.unit, spec.dish);
    const gramsPerPiece = portionType === "countable" ? perUnitGrams : null;

    return normalizePhotoItemForDisplay({
      id,
      item: dishName,
      count: 1,
      quantity: defaultQty,
      unit: spec.unit,
      grams,
      low: grams,
      high: grams,
      baseGrams: grams,
      baseLow: grams,
      baseHigh: grams,
      kcal: macros.kcal,
      protein: macros.protein,
      carbs: macros.carbs,
      fat: macros.fat,
      per100g,
      allergens: allergensKnown ? [...(spec.allergens || [])] : [],
      allergensKnown,
      confidence: "high",
      nutritionSource: "typical-value",
      portionType,
      gramsPerPiece
    });
  }

  const portionType = classifyPortionType({ item: dishName, count: 1, grams: KATORI_GRAMS });
  const fallbackGrams = getPortionStepGrams({ item: dishName, portionType }) || KATORI_GRAMS;
  return normalizePhotoItemForDisplay({
    id,
    item: dishName,
    count: 1,
    grams: fallbackGrams,
    low: fallbackGrams,
    high: fallbackGrams,
    baseGrams: fallbackGrams,
    baseLow: fallbackGrams,
    baseHigh: fallbackGrams,
    kcal: null,
    protein: null,
    carbs: null,
    fat: null,
    per100g: null,
    confidence: "medium",
    nutritionSource: "user-entry",
    portionType,
    gramsPerPiece: portionType === "countable" ? fallbackGrams : null
  });
}

/**
 * Deterministically rename/rematch an existing item to a selected catalog entry
 * (ZERO model call). Preserves label positions/boxes and recalculates nutrition.
 * @param {object} existingItem
 * @param {{ dish: string, spec?: object | null }} entry
 * @returns {object}
 */
export function renameItemToCatalogEntry(existingItem, entry) {
  if (!existingItem || typeof existingItem !== "object") {
    return createItemFromCatalogEntry(entry);
  }
  const entryLabel = String(entry?.displayName || entry?.dish || entry?.spec?.dish || existingItem.item || "Item").trim();
  const spec = entry?.spec || findDishSpec(entryLabel);
  const allergensKnown = spec ? spec.allergensKnown !== false : false;
  const rawDish = spec && allergensKnown ? spec.dish : entryLabel || spec?.dish || existingItem.item || "Item";
  const dishName = formatDishName(rawDish) || rawDish;

  if (!spec) {
    return normalizePhotoItemForDisplay({
      ...existingItem,
      item: dishName,
      allergens: [],
      allergensKnown: false,
      confidence: "high"
    });
  }

  const oldType = resolvePhotoPortionType(existingItem);
  const newType = mapSpecUnitToPortionType(spec.unit, spec.dish);
  const unitGrams =
    typeof spec.gramsPerUnit === "number" && spec.gramsPerUnit > 0
      ? spec.gramsPerUnit
      : KATORI_GRAMS;

  let nextGrams;
  let nextCount = 1;
  if (oldType === newType && typeof existingItem.grams === "number" && existingItem.grams > 0) {
    if (newType === "countable") {
      nextCount = Math.max(1, Math.round(Number(existingItem.count) || 1));
      nextGrams = nextCount * unitGrams;
    } else {
      const minStep = getPortionStepGrams({ item: spec.dish, unit: spec.unit, portionType: newType }) || unitGrams;
      nextGrams = Math.max(minStep, existingItem.grams);
    }
  } else {
    nextGrams = unitGrams;
    nextCount = 1;
  }

  const per100g = spec.per100g ? { ...spec.per100g } : null;
  const gramsPerPiece = newType === "countable" ? unitGrams : null;

  const updatedBase = normalizePhotoItemForDisplay({
    ...existingItem,
    item: dishName,
    unit: spec.unit,
    portionType: newType,
    count: nextCount,
    grams: nextGrams,
    low: nextGrams,
    high: nextGrams,
    baseGrams: nextGrams,
    baseLow: nextGrams,
    baseHigh: nextGrams,
    per100g,
    allergens: allergensKnown ? [...(spec.allergens || [])] : [],
    allergensKnown,
    gramsPerPiece,
    nutritionSource: "typical-value",
    confidence: "high"
  });

  return recalculateItemFromGrams(updatedBase, nextGrams);
}

function buildOfflineUnknownItem(text, id = generateUuidV4()) {
  const dishName = formatDishName(text) || String(text || "Item").trim();
  const portionType = classifyPortionType({ item: dishName, count: 1 });
  const defaultGrams =
    portionType === "countable"
      ? 40
      : portionType === "tbsp"
        ? 15
        : portionType === "glass"
          ? 200
          : KATORI_GRAMS;

  return normalizePhotoItemForDisplay({
    id,
    item: dishName,
    count: 1,
    grams: defaultGrams,
    low: defaultGrams,
    high: defaultGrams,
    baseGrams: defaultGrams,
    baseLow: defaultGrams,
    baseHigh: defaultGrams,
    kcal: null,
    protein: null,
    carbs: null,
    fat: null,
    per100g: null,
    confidence: "low",
    nutritionSource: "gemini-estimate",
    portionType,
    gramsPerPiece: portionType === "countable" ? defaultGrams : null
  });
}

/**
 * Resolve adding an item typed by the user that is not in DISH_ROWS.
 * - If it matches DISH_ROWS exactly, creates deterministically with ZERO model call.
 * - If offline, returns a clean fallback item with nutritionSource: "gemini-estimate" (zero network call).
 * - If online, calls logMealFromText passing ONLY { text, mealType, deviceId } (zero PII!),
 *   marking returned items nutritionSource: "gemini-estimate".
 * @param {{
 *   text: string,
 *   mealType?: string,
 *   deviceId?: string,
 *   isOffline?: boolean,
 *   logTextFn?: Function,
 *   signal?: AbortSignal
 * }} params
 * @returns {Promise<{ items: Array<object>, usedModel: boolean, offlineFallback: boolean }>}
 */
export async function resolveUnknownDishAddition({
  text,
  mealType = "dinner",
  deviceId = "",
  isOffline = false,
  logTextFn = logMealFromText,
  signal
}) {
  const trimmed = String(text || "").trim();
  if (!trimmed) {
    return { items: [], usedModel: false, offlineFallback: false };
  }

  const exactSpec = findDishSpec(trimmed);
  if (exactSpec) {
    const entryDish = exactSpec.allergensKnown === false ? trimmed : exactSpec.dish;
    return {
      items: [createItemFromCatalogEntry({ dish: entryDish, displayName: trimmed, spec: exactSpec })],
      usedModel: false,
      offlineFallback: false
    };
  }

  if (isOffline) {
    return {
      items: [buildOfflineUnknownItem(trimmed)],
      usedModel: false,
      offlineFallback: true
    };
  }

  try {
    const payload = { text: trimmed, mealType, deviceId };
    if (signal) payload.signal = signal;
    const response = await logTextFn(payload);
    if (response && (response.edible === "no" || response.edible === "cant_tell")) {
      return {
        items: [],
        usedModel: true,
        offlineFallback: false,
        rejected: {
          edible: response.edible,
          message: response.message || (response.edible === "no" ? `${trimmed} isn't a food I can log.` : `I don't know ${trimmed}. What is it?`),
          unknownTerm: response.unknownTerm || trimmed
        }
      };
    }
    const rawItems = Array.isArray(response?.items) ? response.items : [];
    if (rawItems.length === 0) {
      return {
        items: [buildOfflineUnknownItem(trimmed)],
        usedModel: true,
        offlineFallback: true
      };
    }

    const normalizedItems = rawItems
      .map((raw) => {
        const norm = normalizePhotoItemForDisplay(
          normalizeAnalyzedItem(
            {
              ...raw,
              nutritionSource: "gemini-estimate"
            },
            generateUuidV4()
          )
        );
        const minStep = getPortionStepGrams(norm);
        if (typeof norm.grams === "number" && norm.grams <= 0 && minStep > 0) {
          return recalculateItemFromGrams(norm, minStep);
        }
        return norm;
      })
      .filter(Boolean);

    return {
      items: normalizedItems.length > 0 ? normalizedItems : [buildOfflineUnknownItem(trimmed)],
      usedModel: true,
      offlineFallback: false
    };
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    return {
      items: [buildOfflineUnknownItem(trimmed)],
      usedModel: true,
      offlineFallback: true
    };
  }
}

/**
 * Create a new meal item from a packaged ProductResult (Open Food Facts, packet photo,
 * barcode lookup, remembered product, or preset) using plain-code calculation.
 * @param {object} product
 * @param {string} [id]
 * @param {{ packGrams?: number | null, unit?: string, quantity?: number }} [opts]
 * @returns {object}
 */
export function createItemFromProduct(product, id = generateUuidV4(), opts = {}) {
  const base = {
    id,
    item: product?.displayName || product?.name || "Packaged food",
    count: typeof opts.quantity === "number" && opts.quantity > 0 ? opts.quantity : 1,
    confidence: "high",
    nutritionSource: product?.nutritionSource || "open-food-facts"
  };
  return normalizePhotoItemForDisplay(applyProductToItem(base, product, opts));
}

/**
 * Build a candidate item from a `/api/products/packet-photo` response (including
 * printed nutrition table values when present) while preserving existing box/id/shapeRecipe.
 * @param {object} packetResult
 * @param {object | null} [existingItem]
 * @returns {object | null}
 */
export function buildPacketProductFromResponse(packetResult, existingItem = null) {
  if (!packetResult || typeof packetResult !== "object") return null;
  if (packetResult.product && typeof packetResult.product === "object") {
    return {
      ...packetResult.product,
      nutritionSource: packetResult.nutritionSource || packetResult.product.nutritionSource || "from-packet",
      barcode: packetResult.barcode || packetResult.product.barcode || null
    };
  }
  const table = packetResult.nutritionTable;
  if (table && typeof table === "object") {
    const basis = table.basis === "per_serving" ? "per_serving" : "per_100g";
    const servingG = Number(table.servingGrams) > 0 ? Number(table.servingGrams) : 100;
    const scale = basis === "per_serving" ? 100 / servingG : 1;
    const scaleVal = (val, roundFn) => {
      if (val === null || val === undefined || val === "") return null;
      const num = Number(val);
      return Number.isFinite(num) ? roundFn(num * scale) : null;
    };
    const preservedGrams =
      Number(existingItem?.packGrams) > 0
        ? Number(existingItem.packGrams)
        : Number(existingItem?.gramsPerPiece) > 0
          ? Number(existingItem.gramsPerPiece)
          : Number(existingItem?.grams) > 0
            ? Number(existingItem.grams)
            : 30;
    return {
      id: packetResult.barcode ? `packet:${packetResult.barcode}` : `packet:${generateUuidV4()}`,
      name: table.productName || existingItem?.item || "Packet food",
      brand: table.brand || "",
      displayName: table.productName || existingItem?.item || "Packet food",
      india: true,
      per100g: {
        kcal: scaleVal(table.kcal, (n) => Math.round(n)),
        protein: scaleVal(table.protein, (n) => Math.round(n * 10) / 10),
        carbs: scaleVal(table.carbs, (n) => Math.round(n * 10) / 10),
        fat: scaleVal(table.fat, (n) => Math.round(n * 10) / 10)
      },
      unit: basis === "per_serving" ? "packet" : existingItem?.unit || "pieces",
      gramsPerUnit: basis === "per_serving" ? servingG : preservedGrams,
      packGrams: basis === "per_serving" ? servingG : (existingItem?.unit === "packet" ? preservedGrams : null),
      packSizesG: basis === "per_serving" ? [servingG] : [],
      allergens: Array.isArray(table.allergens) ? table.allergens : [],
      allergensKnown: Boolean(table.allergensKnown),
      nutritionSource: "from-packet",
      category: existingItem?.category || "",
      barcode: packetResult.barcode || null,
      shapeRecipe: existingItem?.shapeRecipe || null
    };
  }
  return null;
}

const PACKET_FAMILY_PATTERNS = [
  /\b(chips?|crisps?|wafers?|kurkure|bingo|balaji|uncle\s*chipps?|too\s*yumm|lay'?s|rings|puffs?|nachos?|doritos|pringles|cheetos)\b/i,
  /\b(biscuits?|cookies?|biskut|biskit|cracker|crackers)\b/i,
  /\b(noodles?|maggi|yippee|top\s*ramen|wai\s*wai|ramen)\b/i,
  /\b(cold\s*drink|soft\s*drink|soda|cola|coke|pepsi|thum(?:s|bs)\s*up|sprite|fanta|maaza|frooti|drink|juice)\b/i,
  /\b(chocolate|dairy\s*milk|kitkat|5\s*star|munch|perk|snickers)\b/i,
  /\b(namkeen|bhujia|mixture|sev|chivda|moong\s*dal|peanuts?)\b/i,
  /\b(protein\s*bar|energy\s*bar|whey|protein)\b/i,
  /\b(popcorn|rusk|toast|cake|wafer|bread|ice\s*cream|curd|dahi|milk|cereal|oats)\b/i
];

function getPacketFamilyIndex(text) {
  const s = String(text || "").trim();
  if (!s) return -1;
  for (let i = 0; i < PACKET_FAMILY_PATTERNS.length; i += 1) {
    if (PACKET_FAMILY_PATTERNS[i].test(s)) return i;
  }
  return -1;
}

/**
 * Brief Point 5: When photographing a packet for a line already in the draft,
 * find that existing line to replace (keeping its amount) instead of adding a duplicate.
 * @param {Array<object>} draftItems
 * @param {object} product
 * @param {number | null} [explicitTargetIndex]
 * @returns {number} index to replace, or -1 to add a new line
 */
export function findExistingLineToReplaceForPacket(draftItems = [], product = null, explicitTargetIndex = null) {
  if (!Array.isArray(draftItems) || draftItems.length === 0) return -1;
  if (
    typeof explicitTargetIndex === "number" &&
    explicitTargetIndex >= 0 &&
    explicitTargetIndex < draftItems.length
  ) {
    return explicitTargetIndex;
  }
  if (!product || typeof product !== "object") return -1;

  const prodText = `${product.category || ""} ${product.displayName || ""} ${product.name || ""} ${product.brand || ""}`;
  const prodFam = getPacketFamilyIndex(prodText);
  const prodCat = String(product.category || "").trim().toLowerCase();

  // 1. Prefer an unresolved line in the same food family/category (e.g. "Chips" -> "Cruncho Masala Rings")
  const unresolvedMatch = draftItems.findIndex((it) => {
    if (!it || typeof it !== "object" || it.brandResolved || it.nutritionSource === "from-packet") return false;
    const itemName = String(it.item || it.dish || it.name || "");
    const itemCat = String(it.category || "").trim().toLowerCase();
    if (prodCat && itemCat && prodCat === itemCat) return true;
    const itemFam = getPacketFamilyIndex(`${itemCat} ${itemName}`);
    return prodFam >= 0 && itemFam === prodFam;
  });
  if (unresolvedMatch >= 0) return unresolvedMatch;

  // 2. Fallback: single line explicitly waiting for brand choice
  const pendingBrandIndices = [];
  for (let i = 0; i < draftItems.length; i += 1) {
    const it = draftItems[i];
    if (it && it.needsBrandChoice && !it.brandResolved && it.nutritionSource !== "from-packet") {
      pendingBrandIndices.push(i);
    }
  }
  if (pendingBrandIndices.length === 1) return pendingBrandIndices[0];

  // 3. Fallback: non-packet-photo line in the same family
  const anyFamilyMatch = draftItems.findIndex((it) => {
    if (!it || typeof it !== "object" || it.nutritionSource === "from-packet") return false;
    const itemName = String(it.item || it.dish || it.name || "");
    const itemFam = getPacketFamilyIndex(`${it.category || ""} ${itemName}`);
    return prodFam >= 0 && itemFam === prodFam;
  });
  return anyFamilyMatch;
}
