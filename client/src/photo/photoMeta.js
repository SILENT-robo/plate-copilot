/**
 * Tiny pure metadata helpers extracted from photo/checkLogLogic.js so App.jsx
 * can stay free of heavy PhotoFlow/dishesTable imports on first load.
 */

import { cleanDishName } from "../lib/allergens.js";

const WRONG_FILE_ERROR_RE =
  /not a photo|wrong file|invalid file|choose a photo|unsupported|image file|damaged|jpeg|png|webp|heic|gif|svg|file type/i;

/**
 * Return true when an error object or message indicates the user picked a non-photo,
 * invalid, or damaged file.
 * @param {string | { code?: string, message?: string } | null | undefined} errorOrMessage
 * @returns {boolean}
 */
export function isWrongFileError(errorOrMessage) {
  if (!errorOrMessage) return false;
  if (typeof errorOrMessage === "object") {
    if (errorOrMessage.code === "DAMAGED_IMAGE" || errorOrMessage.code === "INVALID_FILE") {
      return true;
    }
    const msg = typeof errorOrMessage.message === "string" ? errorOrMessage.message : "";
    return msg.trim().length > 0 && WRONG_FILE_ERROR_RE.test(msg);
  }
  if (typeof errorOrMessage !== "string" || !errorOrMessage.trim()) return false;
  return WRONG_FILE_ERROR_RE.test(errorOrMessage);
}

/**
 * Build a stable deduplication signature for a favourite meal using mealType + sorted dish names.
 * @param {string} mealType
 * @param {Array<object | string>} items
 * @returns {string}
 */
export function buildFavouriteSignature(mealType, items = []) {
  const slot = String(mealType || "").trim().toLowerCase() || "meal";
  const names = (Array.isArray(items) ? items : [])
    .map((entry) => {
      if (typeof entry === "string") return cleanDishName(entry);
      if (entry && typeof entry === "object") {
        return cleanDishName(entry.item || entry.dish || entry.name || "");
      }
      return "";
    })
    .filter(Boolean)
    .sort();
  return `${slot}::${names.join("|")}`;
}

/**
 * Return true if `favourites` already contains a favourite with the same mealType and dish names.
 * @param {Array<object>} favourites
 * @param {{ mealType?: string, items?: Array<object | string> } | null} meal
 * @returns {boolean}
 */
export function isFavouriteDuplicate(favourites, meal) {
  if (!Array.isArray(favourites) || favourites.length === 0 || !meal) return false;
  const sig = buildFavouriteSignature(meal.mealType, meal.items);
  if (sig.endsWith("::")) return false;
  return favourites.some((fav) => fav && buildFavouriteSignature(fav.mealType, fav.items) === sig);
}

/**
 * Normalize `menuDishes` prop (strings or `{ dish | item | name }` objects) into
 * a deduplicated array of clean dish names.
 * @param {Array<string | object>} menuDishes
 * @returns {string[]}
 */
export function normalizeMenuDishes(menuDishes) {
  if (!Array.isArray(menuDishes)) return [];
  const seen = new Set();
  const result = [];
  for (const entry of menuDishes) {
    const raw =
      typeof entry === "string"
        ? entry
        : entry && typeof entry === "object"
          ? entry.dish || entry.item || entry.name || ""
          : "";
    const trimmed = String(raw || "").trim();
    if (!trimmed) continue;
    const key = cleanDishName(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/**
 * Claim a photo requestId/draftId once so duplicate submissions can never log a meal twice.
 * @param {Set<string>} loggedSet
 * @param {string} key
 * @returns {boolean}
 */
export function claimPhotoLogOnce(loggedSet, key) {
  if (!loggedSet || typeof loggedSet.has !== "function" || typeof loggedSet.add !== "function") {
    return true;
  }
  const clean = typeof key === "string" ? key.trim() : "";
  if (!clean) return true;
  if (loggedSet.has(clean)) return false;
  loggedSet.add(clean);
  return true;
}

/**
 * Extract the dishes for a specific meal slot from `menuDay` (item 36).
 * @param {object | null} menuDay
 * @param {string} mealType
 * @param {Array<string | object>} [fallbackMenuDishes]
 * @returns {string[]}
 */
export function getMealMenuDishesForSlot(menuDay, mealType, fallbackMenuDishes = []) {
  const slotRaw = Array.isArray(menuDay?.meals?.[mealType]) ? menuDay.meals[mealType] : [];
  if (slotRaw.length > 0) {
    return normalizeMenuDishes(slotRaw);
  }
  return normalizeMenuDishes(fallbackMenuDishes);
}
