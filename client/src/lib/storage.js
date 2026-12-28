import { getLogicalDayKey, MEAL_TYPES } from "./dayBoundary.js";
import { generateUuidV4, isValidUuidV4 } from "./uuid.js";

export const STORAGE_KEY = "plate_copilot_state";
export const STORAGE_VERSION = 4;

const DEFAULT_WATER_GOAL_ML = 2500;
const MIN_WATER_GOAL_ML = 500;
const MAX_WATER_GOAL_ML = 6000;
const MAX_WATER_ML = 10000;
const MAX_WEIGHT_LOG_ENTRIES = 365;
const MIN_WEIGHT_KG = 20;
const MAX_WEIGHT_KG = 300;
const MAX_NOTE_LENGTH = 500;
const MAX_PREF_ITEMS = 30;
const MAX_PREF_ITEM_LENGTH = 50;
const MAX_FAVOURITES = 20;
const MAX_FAVOURITE_NAME_LENGTH = 80;
const MAX_GYM_EQUIPMENT = 60;
const MAX_EQUIPMENT_NAME_LENGTH = 80;
const MAX_EQUIPMENT_NOTES_LENGTH = 120;
const MAX_WORKOUT_ROUTINES = 30;
const MAX_ROUTINE_NAME_LENGTH = 80;
const MAX_ROUTINE_FOCUS_LENGTH = 80;
const MIN_ROUTINE_MINUTES = 5;
const MAX_ROUTINE_MINUTES = 240;
const MAX_ROUTINE_EXERCISES = 20;
const MAX_WORKOUT_LOGS = 365;
const MAX_WORKOUT_NAME_LENGTH = 80;
const MAX_WORKOUT_DURATION_SECONDS = 18000;
const MAX_WORKOUT_KCAL_BURNED = 5000;
const MAX_WORKOUT_EXERCISES = 25;

const VALID_SEX = new Set(["female", "male", "prefer_not_to_say"]);
const VALID_ACTIVITY = new Set(["sitting", "walking", "sport"]);
const VALID_GOAL = new Set(["lose", "maintain", "gain"]);
const VALID_DIET = new Set(["veg", "egg", "nonveg"]);
const VALID_DISH_TYPES = new Set(["veg", "egg", "nonveg", "unknown"]);
const VALID_EQUIPMENT_CATEGORIES = new Set([
  "free_weights",
  "machines",
  "cables",
  "cardio",
  "bodyweight",
  "benches_racks",
  "accessories",
  "other"
]);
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

const VALID_DRAFT_SOURCES = new Set(["photo", "text", "voice", "edit"]);
const MAX_DRAFT_ITEMS = 40;

const FORBIDDEN_PHOTO_KEYS = new Set([
  "photo",
  "photoUrl",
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
    return value.map(stripForbiddenFields).filter((v) => v !== undefined);
  }
  if (!isPlainObject(value)) {
    if (typeof value === "string" && containsForbiddenUri(value)) {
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

function containsForbiddenUri(text) {
  const lower = text.toLowerCase();
  return lower.includes("data:image/") || lower.includes("blob:");
}

function sanitizeWaterByDate(waterByDate) {
  if (!isPlainObject(waterByDate)) return {};
  const clean = {};
  for (const [dayKey, entry] of Object.entries(waterByDate)) {
    if (typeof dayKey !== "string" || !dayKey.trim() || !isPlainObject(entry)) continue;
    const rawMl = typeof entry.ml === "number" && Number.isFinite(entry.ml) ? Math.round(entry.ml) : 0;
    const rawGoal =
      typeof entry.goalMl === "number" && Number.isFinite(entry.goalMl)
        ? Math.round(entry.goalMl)
        : DEFAULT_WATER_GOAL_ML;
    clean[dayKey] = {
      ml: Math.min(MAX_WATER_ML, Math.max(0, rawMl)),
      goalMl: Math.min(MAX_WATER_GOAL_ML, Math.max(MIN_WATER_GOAL_ML, rawGoal))
    };
  }
  return clean;
}

function sanitizeWeightLog(weightLog) {
  if (!Array.isArray(weightLog)) return [];
  const clean = [];
  for (const entry of weightLog) {
    if (!isPlainObject(entry)) continue;
    if (typeof entry.weightKg !== "number" || !Number.isFinite(entry.weightKg)) continue;
    if (entry.weightKg < MIN_WEIGHT_KG || entry.weightKg > MAX_WEIGHT_KG) continue;
    const timestamp =
      typeof entry.timestamp === "number" && Number.isFinite(entry.timestamp)
        ? entry.timestamp
        : Date.now();
    const dateKey =
      typeof entry.dateKey === "string" && entry.dateKey.trim()
        ? entry.dateKey.trim()
        : getLogicalDayKey(timestamp);
    clean.push({
      id: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : generateUuidV4(),
      dateKey,
      weightKg: Math.round(entry.weightKg * 10) / 10,
      timestamp
    });
    if (clean.length >= MAX_WEIGHT_LOG_ENTRIES) break;
  }
  return clean;
}

function sanitizeNotesByDate(notesByDate) {
  if (!isPlainObject(notesByDate)) return {};
  const clean = {};
  for (const [dayKey, note] of Object.entries(notesByDate)) {
    if (typeof dayKey !== "string" || !dayKey.trim() || typeof note !== "string") continue;
    if (containsForbiddenUri(note)) continue;
    const trimmed = note.trim().slice(0, MAX_NOTE_LENGTH);
    if (!trimmed) continue;
    clean[dayKey] = trimmed;
  }
  return clean;
}

function sanitizeStringList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const clean = [];
  for (const raw of list) {
    if (typeof raw !== "string") continue;
    if (containsForbiddenUri(raw)) continue;
    const trimmed = raw.trim().slice(0, MAX_PREF_ITEM_LENGTH);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(trimmed);
    if (clean.length >= MAX_PREF_ITEMS) break;
  }
  return clean;
}

function sanitizePreferences(preferences) {
  if (!isPlainObject(preferences)) {
    return { allergies: [], dislikes: [] };
  }
  return {
    allergies: sanitizeStringList(preferences.allergies),
    dislikes: sanitizeStringList(preferences.dislikes)
  };
}

function sanitizeFavourites(favourites) {
  if (!Array.isArray(favourites)) return [];
  const clean = [];
  for (const fav of favourites) {
    if (!isPlainObject(fav)) continue;
    const rawName = typeof fav.name === "string" ? fav.name.trim() : "";
    if (!rawName || containsForbiddenUri(rawName)) continue;
    const mealType = MEAL_TYPES.includes(fav.mealType) ? fav.mealType : "lunch";
    const items = Array.isArray(fav.items) ? fav.items.map(sanitizeItem).filter(Boolean) : [];
    if (items.length === 0) continue;
    const createdAt =
      typeof fav.createdAt === "number" && Number.isFinite(fav.createdAt)
        ? fav.createdAt
        : Date.now();
    clean.push({
      id: typeof fav.id === "string" && fav.id.trim() ? fav.id.trim() : generateUuidV4(),
      name: rawName.slice(0, MAX_FAVOURITE_NAME_LENGTH),
      mealType,
      items,
      createdAt
    });
    if (clean.length >= MAX_FAVOURITES) break;
  }
  return clean;
}

function sanitizeGymEquipment(list) {
  if (!Array.isArray(list)) return [];
  const clean = [];
  for (const entry of list) {
    if (!isPlainObject(entry)) continue;
    const rawName = typeof entry.name === "string" ? entry.name.trim() : "";
    if (!rawName || containsForbiddenUri(rawName)) continue;
    const category = VALID_EQUIPMENT_CATEGORIES.has(entry.category) ? entry.category : "other";
    const quantity =
      typeof entry.quantity === "number" &&
      Number.isFinite(entry.quantity) &&
      entry.quantity >= 1
        ? Math.round(entry.quantity)
        : null;
    const rawNotes = typeof entry.notes === "string" ? entry.notes.trim() : "";
    const notes = rawNotes && !containsForbiddenUri(rawNotes) ? rawNotes.slice(0, MAX_EQUIPMENT_NOTES_LENGTH) : "";
    clean.push({
      id: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : generateUuidV4(),
      name: rawName.slice(0, MAX_EQUIPMENT_NAME_LENGTH),
      category,
      quantity,
      notes
    });
    if (clean.length >= MAX_GYM_EQUIPMENT) break;
  }
  return clean;
}

function sanitizeWorkoutExercises(list, maxCount) {
  if (!Array.isArray(list)) return [];
  const clean = [];
  for (const entry of list) {
    if (!isPlainObject(entry)) continue;
    const stripped = stripForbiddenFields(entry);
    if (!isPlainObject(stripped) || Object.keys(stripped).length === 0) continue;
    clean.push(stripped);
    if (clean.length >= maxCount) break;
  }
  return clean;
}

function sanitizeWorkoutRoutines(list) {
  if (!Array.isArray(list)) return [];
  const clean = [];
  for (const entry of list) {
    if (!isPlainObject(entry)) continue;
    const rawName = typeof entry.name === "string" ? entry.name.trim() : "";
    if (!rawName || containsForbiddenUri(rawName)) continue;
    const rawFocus = typeof entry.focus === "string" ? entry.focus.trim() : "";
    const focus = rawFocus && !containsForbiddenUri(rawFocus) ? rawFocus.slice(0, MAX_ROUTINE_FOCUS_LENGTH) : "";
    const rawMinutes =
      typeof entry.estimatedMinutes === "number" && Number.isFinite(entry.estimatedMinutes)
        ? Math.round(entry.estimatedMinutes)
        : 45;
    const estimatedMinutes = Math.min(MAX_ROUTINE_MINUTES, Math.max(MIN_ROUTINE_MINUTES, rawMinutes));
    clean.push({
      id: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : generateUuidV4(),
      name: rawName.slice(0, MAX_ROUTINE_NAME_LENGTH),
      focus,
      estimatedMinutes,
      exercises: sanitizeWorkoutExercises(entry.exercises, MAX_ROUTINE_EXERCISES)
    });
    if (clean.length >= MAX_WORKOUT_ROUTINES) break;
  }
  return clean;
}

function sanitizeWorkoutLogs(list) {
  if (!Array.isArray(list)) return [];
  const clean = [];
  for (const entry of list) {
    if (!isPlainObject(entry)) continue;
    const rawName = typeof entry.name === "string" ? entry.name.trim() : "";
    if (!rawName || containsForbiddenUri(rawName)) continue;
    const timestamp =
      typeof entry.timestamp === "number" && Number.isFinite(entry.timestamp)
        ? entry.timestamp
        : Date.now();
    const dateKey =
      typeof entry.dateKey === "string" && entry.dateKey.trim() && !containsForbiddenUri(entry.dateKey)
        ? entry.dateKey.trim()
        : getLogicalDayKey(timestamp);
    const rawDuration =
      typeof entry.durationSeconds === "number" && Number.isFinite(entry.durationSeconds)
        ? Math.round(entry.durationSeconds)
        : 0;
    const durationSeconds = Math.min(MAX_WORKOUT_DURATION_SECONDS, Math.max(0, rawDuration));
    const rawBurn =
      typeof entry.estimatedKcalBurned === "number" && Number.isFinite(entry.estimatedKcalBurned)
        ? Math.round(entry.estimatedKcalBurned)
        : 0;
    const estimatedKcalBurned = Math.min(MAX_WORKOUT_KCAL_BURNED, Math.max(0, rawBurn));
    clean.push({
      id: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : generateUuidV4(),
      dateKey,
      timestamp,
      name: rawName.slice(0, MAX_WORKOUT_NAME_LENGTH),
      durationSeconds,
      estimatedKcalBurned,
      exercises: sanitizeWorkoutExercises(entry.exercises, MAX_WORKOUT_EXERCISES)
    });
    if (clean.length >= MAX_WORKOUT_LOGS) break;
  }
  return clean;
}

function sanitizeMealDraft(draft) {
  if (!isPlainObject(draft)) return null;
  const rawItems = Array.isArray(draft.items) ? draft.items : [];
  const items = rawItems
    .slice(0, MAX_DRAFT_ITEMS)
    .map(sanitizeItem)
    .filter((it) => it && !(typeof it.grams === "number" && it.grams <= 0));
  if (items.length === 0) return null;

  const createdAt =
    typeof draft.createdAt === "number" && Number.isFinite(draft.createdAt)
      ? draft.createdAt
      : Date.now();
  const rawDayKey = typeof draft.dayKey === "string" ? draft.dayKey.trim() : "";
  const dayKey =
    rawDayKey && !containsForbiddenUri(rawDayKey)
      ? rawDayKey
      : getLogicalDayKey(createdAt);
  const rawId = typeof draft.id === "string" ? draft.id.trim() : "";
  const id = rawId && !containsForbiddenUri(rawId) ? rawId : generateUuidV4();
  const mealType = MEAL_TYPES.includes(draft.mealType) ? draft.mealType : "dinner";
  const source = VALID_DRAFT_SOURCES.has(draft.source) ? draft.source : "photo";

  return {
    id,
    mealType,
    dayKey,
    source,
    items,
    createdAt
  };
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
    waterByDate: {},
    weightLog: [],
    notesByDate: {},
    preferences: { allergies: [], dislikes: [] },
    favourites: [],
    gymEquipment: [],
    workoutRoutines: [],
    workoutLogs: [],
    mealDraft: null,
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
    waterByDate: sanitizeWaterByDate(safe.waterByDate),
    weightLog: sanitizeWeightLog(safe.weightLog),
    notesByDate: sanitizeNotesByDate(safe.notesByDate),
    preferences: sanitizePreferences(safe.preferences),
    favourites: sanitizeFavourites(safe.favourites),
    gymEquipment: sanitizeGymEquipment(safe.gymEquipment),
    workoutRoutines: sanitizeWorkoutRoutines(safe.workoutRoutines),
    workoutLogs: sanitizeWorkoutLogs(safe.workoutLogs),
    mealDraft: sanitizeMealDraft(safe.mealDraft),
    meals
  };
}

/**
 * Migrate a v1 state object cleanly into current v4 sanitized shape without losing ageConfirmed, deviceId, or meals.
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
    waterByDate: {},
    weightLog: [],
    notesByDate: {},
    preferences: { allergies: [], dislikes: [] },
    favourites: [],
    gymEquipment: [],
    workoutRoutines: [],
    workoutLogs: [],
    meals: Array.isArray(v1State?.meals) ? v1State.meals : []
  });
}

/**
 * Migrate a v2 state object cleanly into current v4 without losing any existing fields.
 * @param {object} v2State
 * @returns {object}
 */
export function migrateV2ToV3(v2State) {
  return sanitizeStateForStorage({
    version: STORAGE_VERSION,
    ageConfirmed: Boolean(v2State?.ageConfirmed),
    setupDismissed: Boolean(v2State?.setupDismissed),
    deviceId: v2State?.deviceId,
    profile: v2State?.profile ?? null,
    menu: v2State?.menu ?? null,
    canteen: v2State?.canteen ?? null,
    plansByDate: isPlainObject(v2State?.plansByDate) ? v2State.plansByDate : {},
    waterByDate: isPlainObject(v2State?.waterByDate) ? v2State.waterByDate : {},
    weightLog: Array.isArray(v2State?.weightLog) ? v2State.weightLog : [],
    notesByDate: isPlainObject(v2State?.notesByDate) ? v2State.notesByDate : {},
    preferences: isPlainObject(v2State?.preferences) ? v2State.preferences : { allergies: [], dislikes: [] },
    favourites: Array.isArray(v2State?.favourites) ? v2State.favourites : [],
    gymEquipment: [],
    workoutRoutines: [],
    workoutLogs: [],
    meals: Array.isArray(v2State?.meals) ? v2State.meals : []
  });
}

/**
 * Migrate a v3 state object cleanly into v4 without losing any existing fields.
 * @param {object} v3State
 * @returns {object}
 */
export function migrateV3ToV4(v3State) {
  return sanitizeStateForStorage({
    version: STORAGE_VERSION,
    ageConfirmed: Boolean(v3State?.ageConfirmed),
    setupDismissed: Boolean(v3State?.setupDismissed),
    deviceId: v3State?.deviceId,
    profile: v3State?.profile ?? null,
    menu: v3State?.menu ?? null,
    canteen: v3State?.canteen ?? null,
    plansByDate: isPlainObject(v3State?.plansByDate) ? v3State.plansByDate : {},
    waterByDate: isPlainObject(v3State?.waterByDate) ? v3State.waterByDate : {},
    weightLog: Array.isArray(v3State?.weightLog) ? v3State.weightLog : [],
    notesByDate: isPlainObject(v3State?.notesByDate) ? v3State.notesByDate : {},
    preferences: isPlainObject(v3State?.preferences) ? v3State.preferences : { allergies: [], dislikes: [] },
    favourites: Array.isArray(v3State?.favourites) ? v3State.favourites : [],
    gymEquipment: Array.isArray(v3State?.gymEquipment) ? v3State.gymEquipment : [],
    workoutRoutines: Array.isArray(v3State?.workoutRoutines) ? v3State.workoutRoutines : [],
    workoutLogs: Array.isArray(v3State?.workoutLogs) ? v3State.workoutLogs : [],
    meals: Array.isArray(v3State?.meals) ? v3State.meals : []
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

    if (isPlainObject(parsed) && parsed.version === 2 && Array.isArray(parsed.meals)) {
      const migrated = migrateV2ToV3(parsed);
      saveState(migrated);
      return { state: migrated, error: null };
    }

    if (isPlainObject(parsed) && parsed.version === 3 && Array.isArray(parsed.meals)) {
      const migrated = migrateV3ToV4(parsed);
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

/**
 * Return the active meal draft ONLY if it belongs to `todayKey` (5 AM food day)
 * and still has at least one item. Drafts never count in totals, plans, or reports
 * and automatically end at the end of the logical food day.
 * @param {object} state
 * @param {string} todayKey
 * @returns {{ id: string, mealType: string, dayKey: string, source: string, items: Array<object>, createdAt: number } | null}
 */
export function getActiveMealDraft(state, todayKey) {
  if (!isPlainObject(state) || !isPlainObject(state.mealDraft)) return null;
  if (typeof todayKey !== "string" || !todayKey.trim()) return null;
  const draft = state.mealDraft;
  if (draft.dayKey !== todayKey.trim()) return null;
  if (!Array.isArray(draft.items) || draft.items.length === 0) return null;
  return draft;
}
