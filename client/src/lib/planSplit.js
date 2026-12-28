/**
 * Lightweight helper extracted from planAdjust.js so App.jsx can split
 * mess items from canteen extras without pulling full plan-adjustment math
 * into the initial bundle.
 */

import { cleanDishName } from "./allergens.js";
import { formatNumber } from "./nutrition.js";

function round1(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

/**
 * Format an optional canteen add-on's stats as:
 * "+ 155 kcal, 13 g protein, Rs 20" (omitting ", Rs ..." if priceRupees == null).
 * @param {object} addon
 * @returns {string}
 */
export function formatCanteenAddonDetail(addon) {
  if (!addon || typeof addon !== "object") return "";
  const kcal = formatNumber(Number(addon.kcal) || 0);
  const protein = formatNumber(Math.round(Number(addon.protein) || 0));
  const pricePart =
    typeof addon.priceRupees === "number" && Number.isFinite(addon.priceRupees)
      ? `, Rs ${formatNumber(addon.priceRupees)}`
      : "";
  return `+ ${kcal} kcal, ${protein} g protein${pricePart}`;
}

function isTaggedCanteenExtra(entry) {
  if (!entry || typeof entry !== "object") return false;
  return Boolean(
    entry.source === "canteen" ||
      entry.isCanteenExtra === true ||
      entry.isAddon === true ||
      entry.fromCanteen === true
  );
}

function normalizeCanteenExtra(entry, mealType, index, canteenPriceByName) {
  const rawName =
    typeof entry?.name === "string" && entry.name.trim()
      ? entry.name.trim()
      : typeof entry?.dish === "string"
        ? entry.dish.trim()
        : "";
  const cleanKey = cleanDishName(rawName);
  const explicitPrice =
    typeof entry?.priceRupees === "number" && Number.isFinite(entry.priceRupees) && entry.priceRupees >= 0
      ? entry.priceRupees
      : null;
  const lookedUpPrice =
    explicitPrice !== null
      ? explicitPrice
      : cleanKey && canteenPriceByName.has(cleanKey)
        ? canteenPriceByName.get(cleanKey)
        : null;

  const extra = {
    id: entry?.id || `canteen-${mealType}-${cleanKey || "item"}-${index}`,
    name: rawName,
    dish: rawName,
    quantity: Number(entry?.quantity) || 1,
    unit: String(entry?.unit || "serving"),
    grams: Number(entry?.grams) || 0,
    kcal: Math.round(Number(entry?.kcal) || 0),
    protein: round1(Number(entry?.protein) || 0),
    carbs: round1(Number(entry?.carbs) || 0),
    fat: round1(Number(entry?.fat) || 0),
    priceRupees: lookedUpPrice
  };
  return {
    ...extra,
    detail: formatCanteenAddonDetail(extra)
  };
}

/**
 * Split a planned meal strictly into mess-menu items (logged by "I ate this") and
 * optional canteen extras (shown separately with price and only counted when explicitly taken).
 * @param {object | null | undefined} plan
 * @param {string} mealType
 * @param {{ items?: Array<{ name?: string, priceRupees?: number | null }> } | null | undefined} [canteen]
 * @returns {{
 *   messItems: Array<object>,
 *   canteenExtras: Array<{
 *     id: string,
 *     name: string,
 *     dish: string,
 *     quantity: number,
 *     unit: string,
 *     grams: number,
 *     kcal: number,
 *     protein: number,
 *     carbs: number,
 *     fat: number,
 *     priceRupees: number | null,
 *     detail: string
 *   }>
 * }}
 */
export function splitPlanMealAndExtras(plan, mealType, canteen = null) {
  if (!plan || typeof plan !== "object" || !mealType) {
    return { messItems: [], canteenExtras: [] };
  }

  const canteenPriceByName = new Map();
  const canteenList = Array.isArray(canteen?.items)
    ? canteen.items
    : Array.isArray(canteen)
      ? canteen
      : [];
  for (const cItem of canteenList) {
    const key = cleanDishName(cItem?.name || cItem?.dish || "");
    if (!key) continue;
    if (
      typeof cItem?.priceRupees === "number" &&
      Number.isFinite(cItem.priceRupees) &&
      cItem.priceRupees >= 0
    ) {
      canteenPriceByName.set(key, cItem.priceRupees);
    }
  }

  const rawMealItems = Array.isArray(plan.meals?.[mealType]) ? plan.meals[mealType] : [];
  const messItems = [];
  const canteenExtras = [];

  for (let i = 0; i < rawMealItems.length; i += 1) {
    const entry = rawMealItems[i];
    if (!entry || typeof entry !== "object") continue;
    if (isTaggedCanteenExtra(entry)) {
      canteenExtras.push(
        normalizeCanteenExtra(entry, mealType, canteenExtras.length, canteenPriceByName)
      );
    } else {
      messItems.push(entry);
    }
  }

  const rawAddOns = Array.isArray(plan.canteenAddOns) ? plan.canteenAddOns : [];
  for (let i = 0; i < rawAddOns.length; i += 1) {
    const addon = rawAddOns[i];
    if (!addon || typeof addon !== "object") continue;
    if (addon.meal !== mealType) continue;
    canteenExtras.push(
      normalizeCanteenExtra(addon, mealType, canteenExtras.length, canteenPriceByName)
    );
  }

  return { messItems, canteenExtras };
}
