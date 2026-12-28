import { getLogicalDayKey, MEAL_TYPES } from "./dayBoundary.js";
import { generateUuidV4, isValidUuidV4 } from "./uuid.js";

export const STORAGE_KEY = "plate_copilot_state";
export const STORAGE_VERSION = 1;

const FORBIDDEN_PHOTO_KEYS = new Set([
  "photo",
  "image",
  "imageUrl",
  "dataUrl",
  "previewUrl",
  "blob",
  "file"
]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidMealRecord(meal) {
  if (!isPlainObject(meal)) return false;
  if (typeof meal.id !== "string" || !meal.id) return false;
  if (!MEAL_TYPES.includes(meal.mealType)) return false;
  if (typeof meal.timestamp !== "number" || !Number.isFinite(meal.timestamp)) return false;
  if (!Array.isArray(meal.items)) return false;
  return true;
}

function sanitizeItem(item) {
  if (!isPlainObject(item)) return null;
  const clean = {};
  for (const [key, value] of Object.entries(item)) {
    if (FORBIDDEN_PHOTO_KEYS.has(key)) continue;
    if (typeof value === "string" && value.startsWith("data:image/")) continue;
    if (typeof value === "string" && value.startsWith("blob:")) continue;
    clean[key] = value;
  }
  if (typeof clean.item !== "string" || !clean.item.trim()) return null;
  return clean;
}

function sanitizeMeal(meal) {
  if (!isValidMealRecord(meal)) return null;
  const items = meal.items.map(sanitizeItem).filter(Boolean);
  return {
    id: meal.id,
    mealType: meal.mealType,
    timestamp: meal.timestamp,
    dayKey: typeof meal.dayKey === "string" ? meal.dayKey : getLogicalDayKey(meal.timestamp),
    items
  };
}

export function createDefaultState(deviceId) {
  return {
    version: STORAGE_VERSION,
    ageConfirmed: false,
    deviceId: isValidUuidV4(deviceId) ? deviceId : generateUuidV4(),
    meals: []
  };
}

export function sanitizeStateForStorage(state) {
  const safe = isPlainObject(state) ? state : {};
  const meals = Array.isArray(safe.meals) ? safe.meals.map(sanitizeMeal).filter(Boolean) : [];
  return {
    version: STORAGE_VERSION,
    ageConfirmed: Boolean(safe.ageConfirmed),
    deviceId: isValidUuidV4(safe.deviceId) ? safe.deviceId : generateUuidV4(),
    meals
  };
}

function resolveStorageBackend(customBackend) {
  if (customBackend) return customBackend;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/**
 * Create a versioned storage controller that never saves photos
 * and gracefully survives corrupt data or full storage.
 * @param {{ getItem: Function, setItem: Function }} [backend]
 */
export function createStorage(backend) {
  function loadState() {
    const store = resolveStorageBackend(backend);
    if (!store) {
      return { state: createDefaultState(), error: null };
    }

    let raw = null;
    try {
      raw = store.getItem(STORAGE_KEY);
    } catch {
      return {
        state: createDefaultState(),
        error: {
          code: "STORAGE_UNAVAILABLE",
          message: "Could not access browser storage. Changes will only last for this session."
        }
      };
    }

    if (raw === null || raw === undefined || raw === "") {
      const fresh = createDefaultState();
      saveState(fresh);
      return { state: fresh, error: null };
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      const fresh = createDefaultState();
      saveState(fresh);
      return {
        state: fresh,
        error: {
          code: "CORRUPT_DATA",
          message: "Saved meal data was unreadable and has been reset."
        }
      };
    }

    if (!isPlainObject(parsed) || parsed.version !== STORAGE_VERSION || !Array.isArray(parsed.meals)) {
      const preservedDeviceId = isPlainObject(parsed) && isValidUuidV4(parsed.deviceId) ? parsed.deviceId : undefined;
      const fresh = createDefaultState(preservedDeviceId);
      saveState(fresh);
      return {
        state: fresh,
        error: {
          code: "CORRUPT_DATA",
          message: "Saved meal data had an unexpected format and has been reset."
        }
      };
    }

    const sanitized = sanitizeStateForStorage(parsed);
    return { state: sanitized, error: null };
  }

  function saveState(state) {
    const clean = sanitizeStateForStorage(state);
    const store = resolveStorageBackend(backend);
    if (!store) {
      return {
        ok: false,
        state: clean,
        error: {
          code: "STORAGE_UNAVAILABLE",
          message: "Browser storage is unavailable. Changes will not persist after reload."
        }
      };
    }

    try {
      store.setItem(STORAGE_KEY, JSON.stringify(clean));
      return { ok: true, state: clean, error: null };
    } catch (err) {
      const isQuota =
        err?.name === "QuotaExceededError" ||
        err?.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
        err?.code === 22 ||
        err?.code === 1014;
      return {
        ok: false,
        state: clean,
        error: {
          code: isQuota ? "STORAGE_FULL" : "STORAGE_WRITE_FAILED",
          message: isQuota
            ? "Browser storage is full. Delete some logged meals to free up space."
            : "Could not save changes to browser storage."
        }
      };
    }
  }

  return {
    loadState,
    saveState
  };
}

/**
 * Filter meals belonging to a given logical day (5 AM - 5 AM), newest first.
 * @param {Array<object>} meals
 * @param {string} dayKey
 * @returns {Array<object>}
 */
export function getMealsForLogicalDay(meals, dayKey) {
  if (!Array.isArray(meals)) return [];
  return meals
    .filter((meal) => meal && getLogicalDayKey(meal.timestamp) === dayKey)
    .sort((a, b) => b.timestamp - a.timestamp);
}
