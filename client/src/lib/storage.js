import { getLogicalDayKey, MEAL_TYPES } from "./dayBoundary.js";
import { generateUuidV4, isValidUuidV4 } from "./uuid.js";

export const STORAGE_KEY = "plate_copilot_state";
export const STORAGE_VERSION = 2;

const VALID_SEX = new Set(["female", "male", "prefer_not_to_say"]);
const VALID_ACTIVITY = new Set(["sitting", "walking", "sport"]);
const VALID_GOAL = new Set(["lose", "maintain", "gain"]);
const VALID_DIET = new Set(["veg", "egg", "nonveg"]);
const VALID_DISH_TYPES = new Set(["veg", "egg", "nonveg", "unknown"]);
const VALID_DAYS = new Set([
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "any"
]);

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

function stripForbiddenFields(value) {
  if (Array.isArray(value)) {
    return value.map(stripForbiddenFields);
  }
  if (!isPlainObject(value)) {
    if (typeof value === "string" && (value.startsWith("data:image/") || value.startsWith("blob:"))) {
      return undefined;
    }
    return value;
  }
  const clean = {};
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_PHOTO_KEYS.has(k)) continue;
    const cleaned = stripForbiddenFields(v);
    if (cleaned !== undefined) {
      clean[k] = cleaned;
    }
  }
  return clean;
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
  const clean = stripForbiddenFields(item);
  if (!isPlainObject(clean) || typeof clean.item !== "string" || !clean.item.trim()) return null;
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

function sanitizeProfile(profile) {
  if (!isPlainObject(profile)) return null;
  const { weightKg, heightCm, age, sex, activity, goal, diet } = profile;
  if (typeof weightKg !== "number" || !Number.isFinite(weightKg) || weightKg <= 0) return null;
  if (typeof heightCm !== "number" || !Number.isFinite(heightCm) || heightCm <= 0) return null;
  if (typeof age !== "number" || !Number.isFinite(age) || age < 18) return null;
  if (!VALID_SEX.has(sex)) return null;
  if (!VALID_ACTIVITY.has(activity)) return null;
  if (!VALID_GOAL.has(goal)) return null;
  if (!VALID_DIET.has(diet)) return null;
  return { weightKg, heightCm, age, sex, activity, goal, diet };
}

function sanitizeMenu(menu) {
  if (!isPlainObject(menu) || !Array.isArray(menu.days)) return null;
  const uploadedAt =
    typeof menu.uploadedAt === "number" && Number.isFinite(menu.uploadedAt)
      ? menu.uploadedAt
      : Date.now();
  const days = [];
  for (const dayEntry of menu.days) {
    if (!isPlainObject(dayEntry) || !VALID_DAYS.has(dayEntry.day)) continue;
    const rawMeals = isPlainObject(dayEntry.meals) ? dayEntry.meals : {};
    const meals = {};
    for (const type of MEAL_TYPES) {
      const list = Array.isArray(rawMeals[type]) ? rawMeals[type] : [];
      meals[type] = list
        .filter((d) => isPlainObject(d) && typeof d.dish === "string" && d.dish.trim())
        .slice(0, 40)
        .map((d) => ({
          id: typeof d.id === "string" && d.id ? d.id : generateUuidV4(),
          dish: d.dish.trim().slice(0, 80),
          type: VALID_DISH_TYPES.has(d.type) ? d.type : "unknown"
        }));
    }
    days.push({ day: dayEntry.day, meals });
  }
  return { uploadedAt, days };
}

function sanitizeCanteen(canteen) {
  if (!isPlainObject(canteen) || !Array.isArray(canteen.items)) return null;
  const uploadedAt =
    typeof canteen.uploadedAt === "number" && Number.isFinite(canteen.uploadedAt)
      ? canteen.uploadedAt
      : Date.now();
  const items = canteen.items
    .filter((it) => isPlainObject(it) && typeof it.name === "string" && it.name.trim())
    .slice(0, 60)
    .map((it) => ({
      id: typeof it.id === "string" && it.id ? it.id : generateUuidV4(),
      name: it.name.trim().slice(0, 80),
      priceRupees:
        typeof it.priceRupees === "number" && Number.isFinite(it.priceRupees) && it.priceRupees >= 0
          ? it.priceRupees
          : null,
      type: VALID_DISH_TYPES.has(it.type) ? it.type : "unknown"
    }));
  return { uploadedAt, items };
}

function sanitizePlansByDate(plansByDate) {
  if (!isPlainObject(plansByDate)) return {};
  const cleanPlans = {};
  for (const [dateKey, plan] of Object.entries(plansByDate)) {
    if (typeof dateKey !== "string" || !dateKey || !isPlainObject(plan)) continue;
    const cleaned = stripForbiddenFields(plan);
    if (isPlainObject(cleaned)) {
      cleanPlans[dateKey] = cleaned;
    }
  }
  return cleanPlans;
}

export function createDefaultState(deviceId) {
  return {
    version: STORAGE_VERSION,
    ageConfirmed: false,
    setupDismissed: false,
    deviceId: isValidUuidV4(deviceId) ? deviceId : generateUuidV4(),
    profile: null,
    menu: null,
    canteen: null,
    plansByDate: {},
    meals: []
  };
}

export function sanitizeStateForStorage(state) {
  const safe = isPlainObject(state) ? state : {};
  const meals = Array.isArray(safe.meals) ? safe.meals.map(sanitizeMeal).filter(Boolean) : [];
  return {
    version: STORAGE_VERSION,
    ageConfirmed: Boolean(safe.ageConfirmed),
    setupDismissed: Boolean(safe.setupDismissed),
    deviceId: isValidUuidV4(safe.deviceId) ? safe.deviceId : generateUuidV4(),
    profile: sanitizeProfile(safe.profile),
    menu: sanitizeMenu(safe.menu),
    canteen: sanitizeCanteen(safe.canteen),
    plansByDate: sanitizePlansByDate(safe.plansByDate),
    meals
  };
}

/**
 * Migrate a v1 state object cleanly into v2 without losing ageConfirmed, deviceId, or meals.
 * @param {object} v1State
 * @returns {object}
 */
export function migrateV1ToV2(v1State) {
  return sanitizeStateForStorage({
    version: STORAGE_VERSION,
    ageConfirmed: Boolean(v1State?.ageConfirmed),
    setupDismissed: false,
    deviceId: v1State?.deviceId,
    profile: null,
    menu: null,
    canteen: null,
    plansByDate: {},
    meals: Array.isArray(v1State?.meals) ? v1State.meals : []
  });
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
 * Create a versioned storage controller that never saves photos,
 * migrates v1 -> v2 seamlessly, and gracefully survives corrupt data or full storage.
 * @param {{ getItem: Function, setItem: Function, removeItem?: Function }} [backend]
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

    if (isPlainObject(parsed) && parsed.version === 1 && Array.isArray(parsed.meals)) {
      const migrated = migrateV1ToV2(parsed);
      saveState(migrated);
      return { state: migrated, error: null };
    }

    if (!isPlainObject(parsed) || parsed.version !== STORAGE_VERSION || !Array.isArray(parsed.meals)) {
      const preservedDeviceId =
        isPlainObject(parsed) && isValidUuidV4(parsed.deviceId) ? parsed.deviceId : undefined;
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

  function clearState() {
    const store = resolveStorageBackend(backend);
    const fresh = createDefaultState();
    if (store) {
      try {
        if (typeof store.removeItem === "function") {
          store.removeItem(STORAGE_KEY);
        }
        store.setItem(STORAGE_KEY, JSON.stringify(fresh));
      } catch {
        // Ignore storage errors during reset
      }
    }
    return fresh;
  }

  return {
    loadState,
    saveState,
    clearState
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
