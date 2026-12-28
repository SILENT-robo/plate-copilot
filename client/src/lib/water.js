import { formatNumber } from "./nutrition.js";

export const WATER_GLASS_ML = 250;
export const WATER_BOTTLE_ML = 1000;
export const MAX_WATER_ML = 10000;
export const DEFAULT_WATER_GOAL_ML = 2500;

function formatLitersNumber(ml) {
  if (typeof ml !== "number" || !Number.isFinite(ml) || ml <= 0) {
    return "0";
  }
  const rounded = Math.round(ml);
  return String(Number((rounded / 1000).toFixed(2)));
}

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
 * Read the stored daily water goal in ml for a given dayKey,
 * falling back to DEFAULT_WATER_GOAL_ML (2500).
 * @param {Record<string, { ml?: number, goalMl?: number }> | null | undefined} waterByDate
 * @param {string} dayKey
 * @returns {number}
 */
export function getWaterGoalForDay(waterByDate, dayKey) {
  if (!waterByDate || typeof waterByDate !== "object" || !dayKey) {
    return DEFAULT_WATER_GOAL_ML;
  }
  const entry = waterByDate[dayKey];
  if (
    !entry ||
    typeof entry.goalMl !== "number" ||
    !Number.isFinite(entry.goalMl) ||
    entry.goalMl <= 0
  ) {
    return DEFAULT_WATER_GOAL_ML;
  }
  return Math.min(MAX_WATER_ML, Math.round(entry.goalMl));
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
  return `${formatLitersNumber(rounded)} L`;
}

/**
 * Format logged water against the daily goal:
 * "0 of 2.5 L", "0.25 of 2.5 L", "1.25 of 2.5 L", "2.5 of 2.5 L".
 * @param {number} ml
 * @param {number} [goalMl=DEFAULT_WATER_GOAL_ML]
 * @returns {string}
 */
export function formatWaterOfGoal(ml, goalMl = DEFAULT_WATER_GOAL_ML) {
  const safeMl =
    typeof ml === "number" && Number.isFinite(ml) && ml > 0
      ? Math.min(MAX_WATER_ML, Math.round(ml))
      : 0;
  const safeGoal =
    typeof goalMl === "number" && Number.isFinite(goalMl) && goalMl > 0
      ? Math.min(MAX_WATER_ML, Math.round(goalMl))
      : DEFAULT_WATER_GOAL_ML;
  return `${formatLitersNumber(safeMl)} of ${formatLitersNumber(safeGoal)} L`;
}

/**
 * Pure helper to set water (ml) for dayKey, clamping cleanly in [0, MAX_WATER_ML]
 * while preserving the stored goalMl.
 * @param {Record<string, { ml: number, goalMl?: number }>} waterByDate
 * @param {string} dayKey
 * @param {number} nextMl
 * @returns {Record<string, { ml: number, goalMl: number }>}
 */
export function setWaterForDay(waterByDate, dayKey, nextMl) {
  const safeMap = waterByDate && typeof waterByDate === "object" ? waterByDate : {};
  if (!dayKey || typeof nextMl !== "number" || !Number.isFinite(nextMl)) {
    return safeMap;
  }
  const goalMl = getWaterGoalForDay(safeMap, dayKey);
  const clampedMl = Math.min(MAX_WATER_ML, Math.max(0, Math.round(nextMl)));
  return {
    ...safeMap,
    [dayKey]: {
      ml: clampedMl,
      goalMl
    }
  };
}

/**
 * Pure helper to add water (ml) to waterByDate for dayKey.
 * Preserves goalMl for storage.js compatibility.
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
  return setWaterForDay(safeMap, dayKey, currentMl + amountMl);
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
  return setWaterForDay(safeMap, dayKey, Math.max(0, currentMl - delta));
}

/**
 * Pure helper to remove one 250 ml glass from waterByDate for dayKey, down to 0.
 * @param {Record<string, { ml: number, goalMl?: number }>} waterByDate
 * @param {string} dayKey
 * @returns {Record<string, { ml: number, goalMl: number }>}
 */
export function removeWaterGlassFromDate(waterByDate, dayKey) {
  return undoWaterFromDate(waterByDate, dayKey, WATER_GLASS_ML);
}
