import { formatNumber } from "./nutrition.js";

export const WATER_GLASS_ML = 250;
export const WATER_BOTTLE_ML = 1000;
export const MAX_WATER_ML = 10000;
const DEFAULT_GOAL_ML = 2500;

/**
 * Read logged water in ml for a given dayKey.
 * @param {Record<string, { ml?: number, goalMl?: number }> | null | undefined} waterByDate
 * @param {string} dayKey
 * @returns {number}
 */
export function getWaterForDay(waterByDate, dayKey) {
  if (!waterByDate || typeof waterByDate !== "object" || !dayKey) return 0;
  const entry = waterByDate[dayKey];
  if (!entry || typeof entry.ml !== "number" || !Number.isFinite(entry.ml) || entry.ml <= 0) {
    return 0;
  }
  return Math.min(MAX_WATER_ML, Math.round(entry.ml));
}

/**
 * Format water amount for display: "0 ml", "750 ml", "1 L", "1.25 L".
 * @param {number} ml
 * @returns {string}
 */
export function formatWaterTotal(ml) {
  if (typeof ml !== "number" || !Number.isFinite(ml) || ml <= 0) {
    return "0 ml";
  }
  const rounded = Math.round(ml);
  if (rounded < 1000) {
    return `${formatNumber(rounded)} ml`;
  }
  const liters = Number((rounded / 1000).toFixed(2));
  return `${liters} L`;
}

/**
 * Pure helper to add water (ml) to waterByDate for dayKey.
 * Preserves goalMl for storage.js compatibility without exposing any target in UI.
 * @param {Record<string, { ml: number, goalMl?: number }>} waterByDate
 * @param {string} dayKey
 * @param {number} amountMl
 * @returns {Record<string, { ml: number, goalMl: number }>}
 */
export function addWaterToDate(waterByDate, dayKey, amountMl) {
  const safeMap = waterByDate && typeof waterByDate === "object" ? waterByDate : {};
  if (!dayKey || typeof amountMl !== "number" || !Number.isFinite(amountMl) || amountMl <= 0) {
    return safeMap;
  }
  const currentMl = getWaterForDay(safeMap, dayKey);
  const goalMl =
    typeof safeMap[dayKey]?.goalMl === "number" && Number.isFinite(safeMap[dayKey].goalMl)
      ? safeMap[dayKey].goalMl
      : DEFAULT_GOAL_ML;
  const nextMl = Math.min(MAX_WATER_ML, Math.max(0, Math.round(currentMl + amountMl)));
  return {
    ...safeMap,
    [dayKey]: {
      ml: nextMl,
      goalMl
    }
  };
}

/**
 * Pure helper to subtract an undone water entry (ml) from waterByDate for dayKey.
 * @param {Record<string, { ml: number, goalMl?: number }>} waterByDate
 * @param {string} dayKey
 * @param {number} amountMl
 * @returns {Record<string, { ml: number, goalMl: number }>}
 */
export function undoWaterFromDate(waterByDate, dayKey, amountMl) {
  const safeMap = waterByDate && typeof waterByDate === "object" ? waterByDate : {};
  if (!dayKey) return safeMap;
  const currentMl = getWaterForDay(safeMap, dayKey);
  const delta =
    typeof amountMl === "number" && Number.isFinite(amountMl) && amountMl > 0
      ? Math.round(amountMl)
      : 0;
  const goalMl =
    typeof safeMap[dayKey]?.goalMl === "number" && Number.isFinite(safeMap[dayKey].goalMl)
      ? safeMap[dayKey].goalMl
      : DEFAULT_GOAL_ML;
  const nextMl = Math.max(0, currentMl - delta);
  return {
    ...safeMap,
    [dayKey]: {
      ml: nextMl,
      goalMl
    }
  };
}
