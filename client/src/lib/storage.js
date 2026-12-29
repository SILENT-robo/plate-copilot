import {
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG
} from "../../../data/limits.js";
import { getLogicalDayKey, MEAL_TYPES, shiftDayKey } from "./dayBoundary.js";
import {
  isPlateUnitDish,
  normalizeItemUnitAndAmount,
  normalizePortionUnit,
  repairImpossibleItemAmount,
  repairMealImpossibleAmounts,
  repairPlanImpossibleAmounts
} from "../../../data/portionLimits.js";
import { generateUuidV4, isValidUuidV4 } from "./uuid.js";

export const STORAGE_KEY = "plate_copilot_state";
export const STORAGE_VERSION = 4;

const DEFAULT_WATER_GOAL_ML = 2500;
const MIN_WATER_GOAL_ML = 500;
const MAX_WATER_GOAL_ML = 6000;
const MAX_WATER_ML = 10000;
const MAX_PREF_ITEMS = 30;
const MAX_PREF_ITEM_LENGTH = 50;
const MAX_FAVOURITES = 20;
const MAX_FAVOURITE_NAME_LENGTH = 80;
const MAX_REMEMBERED_PRODUCTS = 80;
const MAX_RECENT_OUTSIDE_FOODS = 20;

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

const VALID_DRAFT_SOURCES = new Set(["photo", "text", "voice", "edit"]);
const MAX_DRAFT_ITEMS = 40;
const VALID_SKIP_REASONS = new Set(["skipped", "mess_closed"]);
const VALID_WEEK_MACROS = new Set(["kcal", "protein", "carbs", "fat"]);

function sanitizeWeekMacro(value) {
  return VALID_WEEK_MACROS.has(value) ? value : "protein";
}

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

export const ARCHIVE_COMPACT_DAYS = 30;

const ARCHIVE_DROP_ITEM_KEYS = new Set([
  "box_2d",
  "boxes_2d",
  "labelPos",
  "label_pos",
  "labelBox",
  "label_box",
  "alternatives",
  "brandCandidates",
  "needsBrandChoice",
  "brandResolved",
  "appearance",
  "otherCallName",
  "menuCandidate",
  "twoCallsDisagree",
  "menuDisagrees",
  "notSure",
  "dishQuestionResolved",
  "prepResolved",
  "prepUnspecified",
  "prepUnresolved",
  "fromPhoto",
  "sourceTranscript",
  "lookupStatus",
  "lookupError",
  "lookupQuery",
  "lookupQuantity",
  "lookupUnit",
  "baseGrams",
  "baseLow",
  "baseHigh",
  "low",
  "high"
]);

const ARCHIVE_COUNTABLE_UNITS = new Set([
  "pieces",
  "slice",
  "packet",
  "small_packet",
  "bottle",
  "can",
  "bar",
  "scoop"
]);

const ARCHIVE_WHOLE_STEP_UNITS = new Set([
  "pieces",
  "slice",
  "packet",
  "small_packet",
  "bottle",
  "can",
  "bar",
  "scoop"
]);

const ARCHIVE_OPTIONAL_NULLABLE_KEYS = new Set([
  "gramsPerPiece",
  "packGrams",
  "barcode",
  "shapeRecipe"
]);

const ARCHIVE_OPTIONAL_EMPTY_STRING_KEYS = new Set([
  "brand",
  "category"
]);

const ARCHIVE_OPTIONAL_EMPTY_ARRAY_KEYS = new Set([
  "allergens",
  "packSizesG",
  "missingMacros"
]);

const ARCHIVE_MACRO_KEYS = ["kcal", "protein", "carbs", "fat"];

function hasFiniteArchiveMacro(item) {
  return ARCHIVE_MACRO_KEYS.some(
    (k) => typeof item[k] === "number" && Number.isFinite(item[k])
  );
}

/**
 * Drop photo-only / temporary / redundant default fields from a meal item older than 30 days.
 * Keeps every field needed to display the meal on any screen or edit it accurately.
 * @param {object} item
 * @returns {object}
 */
export function compactMealItemForArchive(item) {
  if (!isPlainObject(item)) return item;
  const out = {};
  const hasPositiveGrams =
    typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0;
  const hasUnit = typeof item.unit === "string" && item.unit.trim().length > 0;
  const unitLower = hasUnit ? item.unit.trim().toLowerCase() : "";
  const isPreserveNullMacroSource =
    item.nutritionSource === "from-packet" || item.nutritionSource === "user-entry";
  const canDropPer100g = hasPositiveGrams && hasFiniteArchiveMacro(item);

  for (const [k, v] of Object.entries(item)) {
    if (v === undefined) continue;
    if (ARCHIVE_DROP_ITEM_KEYS.has(k)) continue;
    if (k === "per100g" && canDropPer100g) continue;
    if (k === "confidence" && v !== "low") continue;
    if (k === "nutritionSource" && v === "gemini-estimate") continue;
    if (k === "portionType" && hasUnit) continue;
    if (k === "count" && v === 1 && !ARCHIVE_COUNTABLE_UNITS.has(unitLower)) continue;
    if (k === "quantity") {
      if (ARCHIVE_WHOLE_STEP_UNITS.has(unitLower) && v === item.count) continue;
      if ((unitLower === "grams" || unitLower === "ml") && v === item.grams) continue;
    }
    if (v === null && ARCHIVE_OPTIONAL_NULLABLE_KEYS.has(k)) continue;
    if (v === null && ARCHIVE_MACRO_KEYS.includes(k) && !isPreserveNullMacroSource) continue;
    if (v === "" && ARCHIVE_OPTIONAL_EMPTY_STRING_KEYS.has(k)) continue;
    if (Array.isArray(v) && v.length === 0 && ARCHIVE_OPTIONAL_EMPTY_ARRAY_KEYS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

/**
 * Compact a meal record ONLY if its logical day is strictly more than 30 days before `todayKey`.
 * Meals are NEVER deleted.
 * @param {object} meal
 * @param {string} [todayKey]
 * @returns {object}
 */
export function compactOldMeal(meal, todayKey = getLogicalDayKey(new Date())) {
  if (!isPlainObject(meal)) return meal;
  const mealDayKey =
    typeof meal.dayKey === "string" && meal.dayKey.trim()
      ? meal.dayKey.trim()
      : getLogicalDayKey(meal.timestamp);
  const cutoffKey = shiftDayKey(todayKey, -ARCHIVE_COMPACT_DAYS);
  if (!mealDayKey || mealDayKey >= cutoffKey) {
    return meal;
  }
  const items = Array.isArray(meal.items)
    ? meal.items.map(compactMealItemForArchive)
    : [];
  return {
    id: meal.id,
    mealType: meal.mealType,
    timestamp: meal.timestamp,
    dayKey: mealDayKey,
    items
  };
}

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
  return repairMealImpossibleAmounts({
    id: meal.id,
    mealType: meal.mealType,
    timestamp: meal.timestamp,
    dayKey: typeof meal.dayKey === "string" ? meal.dayKey : getLogicalDayKey(meal.timestamp),
    items
  });
}

function sanitizeProfile(profile) {
  if (!isPlainObject(profile)) return null;
  const { weightKg, heightCm, age, sex, activity, goal, diet } = profile;
  if (typeof weightKg !== "number" || !Number.isFinite(weightKg) || weightKg < WEIGHT_MIN_KG || weightKg > WEIGHT_MAX_KG) return null;
  if (typeof heightCm !== "number" || !Number.isFinite(heightCm) || heightCm < HEIGHT_MIN_CM || heightCm > HEIGHT_MAX_CM) return null;
  if (typeof age !== "number" || !Number.isFinite(age) || !Number.isInteger(age) || age < AGE_MIN || age > AGE_MAX) return null;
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
  const rawSourceUrl = typeof menu.sourceUrl === "string" ? menu.sourceUrl.trim() : "";
  const validSourceUrl =
    rawSourceUrl &&
    rawSourceUrl.length <= 2000 &&
    /^https?:\/\//i.test(rawSourceUrl) &&
    !containsForbiddenUri(rawSourceUrl)
      ? rawSourceUrl
      : "";
  const rawSourceHost =
    typeof menu.sourceHost === "string" && !containsForbiddenUri(menu.sourceHost)
      ? menu.sourceHost.trim().slice(0, 255)
      : "";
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
  return {
    uploadedAt,
    ...(validSourceUrl ? { sourceUrl: validSourceUrl } : {}),
    ...(validSourceUrl && rawSourceHost ? { sourceHost: rawSourceHost } : {}),
    days
  };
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
      cleanPlans[dateKey] = repairPlanImpossibleAmounts(cleaned);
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
    const items = Array.isArray(fav.items)
      ? fav.items
          .map(sanitizeItem)
          .filter(Boolean)
          .map((it) => {
            const repaired = repairImpossibleItemAmount(it, { isMealItem: true }).item;
            if (normalizePortionUnit(repaired.unit) === "plate" && !isPlateUnitDish(repaired.item)) {
              return normalizeItemUnitAndAmount(repaired, { isMealItem: true }).item;
            }
            return repaired;
          })
      : [];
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

function sanitizeMealDraft(draft) {
  if (!isPlainObject(draft)) return null;
  const rawItems = Array.isArray(draft.items) ? draft.items : [];
  const items = rawItems
    .slice(0, MAX_DRAFT_ITEMS)
    .map(sanitizeItem)
    .filter((it) => it && !(typeof it.grams === "number" && it.grams <= 0))
    .map((it) => {
      const repaired = repairImpossibleItemAmount(it, { isMealItem: true }).item;
      if (normalizePortionUnit(repaired.unit) === "plate" && !isPlateUnitDish(repaired.item)) {
        return normalizeItemUnitAndAmount(repaired, { isMealItem: true }).item;
      }
      return repaired;
    });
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

function sanitizeSkippedMealsByDate(skippedMealsByDate) {
  if (!isPlainObject(skippedMealsByDate)) return {};
  const clean = {};
  for (const [dayKey, dayEntry] of Object.entries(skippedMealsByDate)) {
    if (typeof dayKey !== "string" || !dayKey.trim() || !isPlainObject(dayEntry)) continue;
    const cleanDay = {};
    for (const mealType of MEAL_TYPES) {
      const entry = dayEntry[mealType];
      if (!isPlainObject(entry)) continue;
      const reason = VALID_SKIP_REASONS.has(entry.reason) ? entry.reason : "skipped";
      const timestamp =
        typeof entry.timestamp === "number" && Number.isFinite(entry.timestamp)
          ? entry.timestamp
          : Date.now();
      cleanDay[mealType] = { reason, timestamp };
    }
    if (Object.keys(cleanDay).length > 0) {
      clean[dayKey.trim()] = cleanDay;
    }
  }
  return clean;
}

function sanitizeRememberedProducts(products) {
  if (!Array.isArray(products)) return [];
  const seen = new Set();
  const clean = [];
  for (const raw of products) {
    if (!isPlainObject(raw)) continue;
    const cleaned = stripForbiddenFields(raw);
    if (!isPlainObject(cleaned)) continue;
    const name = typeof cleaned.name === "string" ? cleaned.name.trim().slice(0, 120) : "";
    const displayName = typeof cleaned.displayName === "string" ? cleaned.displayName.trim().slice(0, 80) : name;
    if (!name && !displayName) continue;
    const id = typeof cleaned.id === "string" && cleaned.id.trim()
      ? cleaned.id.trim().slice(0, 100)
      : `mem:${(displayName || name).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const p100 = isPlainObject(cleaned.per100g) ? cleaned.per100g : null;
    if (!p100 || !Number.isFinite(p100.kcal) || p100.kcal < 0 || p100.kcal > 950) continue;
    clean.push({
      id,
      name: name || displayName,
      displayName: displayName || name,
      brand: typeof cleaned.brand === "string" ? cleaned.brand.trim().slice(0, 60) : "",
      india: Boolean(cleaned.india),
      per100g: {
        kcal: Number(p100.kcal),
        protein: Number.isFinite(p100.protein) ? Number(p100.protein) : null,
        carbs: Number.isFinite(p100.carbs) ? Number(p100.carbs) : null,
        fat: Number.isFinite(p100.fat) ? Number(p100.fat) : null
      },
      ...(Array.isArray(cleaned.missingMacros)
        ? { missingMacros: cleaned.missingMacros.filter((m) => ["kcal", "protein", "carbs", "fat"].includes(m)) }
        : {}),
      unit: typeof cleaned.unit === "string" && cleaned.unit.trim() ? cleaned.unit.trim().slice(0, 24) : "pieces",
      gramsPerUnit: Number.isFinite(cleaned.gramsPerUnit) && cleaned.gramsPerUnit > 0 ? Number(cleaned.gramsPerUnit) : 10,
      packGrams: Number.isFinite(cleaned.packGrams) && cleaned.packGrams > 0 ? Number(cleaned.packGrams) : null,
      packSizesG: Array.isArray(cleaned.packSizesG)
        ? cleaned.packSizesG.filter((g) => Number.isFinite(g) && g > 0).slice(0, 8)
        : [],
      allergens: sanitizeStringList(cleaned.allergens),
      allergensKnown: Boolean(cleaned.allergensKnown),
      nutritionSource: typeof cleaned.nutritionSource === "string" ? cleaned.nutritionSource.slice(0, 32) : "open-food-facts",
      category: typeof cleaned.category === "string" ? cleaned.category.trim().slice(0, 60) : "",
      barcode: typeof cleaned.barcode === "string" && cleaned.barcode.trim() ? cleaned.barcode.trim().slice(0, 24) : null,
      shapeRecipe: isPlainObject(cleaned.shapeRecipe) ? cleaned.shapeRecipe : null,
      lastUsedAt: Number.isFinite(cleaned.lastUsedAt) ? cleaned.lastUsedAt : Date.now()
    });
    if (clean.length >= MAX_REMEMBERED_PRODUCTS) break;
  }
  return clean;
}

function sanitizeRecentOutsideFoods(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const clean = [];
  for (const raw of list) {
    const label = typeof raw === "string" ? raw.trim() : isPlainObject(raw) ? String(raw.label || raw.name || "").trim() : "";
    if (!label || containsForbiddenUri(label)) continue;
    const clipped = label.slice(0, 60);
    const key = clipped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(clipped);
    if (clean.length >= MAX_RECENT_OUTSIDE_FOODS) break;
  }
  return clean;
}

function sanitizeDishMemory(dm) {
  const out = { prep: {}, photoNames: {} };
  if (!isPlainObject(dm)) return out;
  const copy = (src, dest, keyField, limit, hasLabel) => {
    if (!isPlainObject(src)) return;
    for (const [k, v] of Object.entries(src).slice(0, limit)) {
      const val = isPlainObject(v) && typeof v[keyField] === "string" ? v[keyField].trim().slice(0, limit) : "";
      if (!val || containsForbiddenUri(val)) continue;
      dest[k.slice(0, limit)] = {
        [keyField]: val,
        ...(hasLabel ? { label: typeof v.label === "string" ? v.label.trim().slice(0, 60) : "" } : {}),
        count: Number.isFinite(v.count) && v.count >= 1 ? Math.min(20, Math.round(v.count)) : 1,
        lastUsedAt: Number.isFinite(v.lastUsedAt) ? v.lastUsedAt : Date.now()
      };
    }
  };
  copy(dm.prep, out.prep, "choiceId", 40, true);
  copy(dm.photoNames, out.photoNames, "chosenName", 80, false);
  return out;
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
    skippedMealsByDate: {},
    preferences: { allergies: [], dislikes: [] },
    favourites: [],
    rememberedProducts: [],
    recentOutsideFoods: [],
    dishMemory: { prep: {}, photoNames: {} },
    weekMacro: "protein",
    mealDraft: null,
    meals: []
  };
}

export function sanitizeStateForStorage(state, options = {}) {
  const safe = isPlainObject(state) ? state : {};
  const todayKey =
    typeof options.todayKey === "string" && options.todayKey.trim()
      ? options.todayKey.trim()
      : getLogicalDayKey(new Date());
  const meals = Array.isArray(safe.meals)
    ? safe.meals
        .map(sanitizeMeal)
        .filter(Boolean)
        .map((meal) => compactOldMeal(meal, todayKey))
    : [];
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
    skippedMealsByDate: sanitizeSkippedMealsByDate(safe.skippedMealsByDate),
    preferences: sanitizePreferences(safe.preferences),
    favourites: sanitizeFavourites(safe.favourites),
    rememberedProducts: sanitizeRememberedProducts(safe.rememberedProducts),
    recentOutsideFoods: sanitizeRecentOutsideFoods(safe.recentOutsideFoods),
    dishMemory: sanitizeDishMemory(safe.dishMemory),
    weekMacro: sanitizeWeekMacro(safe.weekMacro),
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
    skippedMealsByDate: {},
    preferences: { allergies: [], dislikes: [] },
    favourites: [],
    meals: Array.isArray(v1State?.meals) ? v1State.meals : []
  });
}

/**
 * Migrate a v2 state object cleanly into current v4 without losing any food/water fields.
 * Removed legacy fields (weightLog, notesByDate, gymEquipment, workoutRoutines, workoutLogs) are silently dropped.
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
    skippedMealsByDate: isPlainObject(v2State?.skippedMealsByDate) ? v2State.skippedMealsByDate : {},
    preferences: isPlainObject(v2State?.preferences) ? v2State.preferences : { allergies: [], dislikes: [] },
    favourites: Array.isArray(v2State?.favourites) ? v2State.favourites : [],
    mealDraft: v2State?.mealDraft ?? null,
    meals: Array.isArray(v2State?.meals) ? v2State.meals : []
  });
}

/**
 * Migrate a v3 state object cleanly into v4 without losing any food/water fields.
 * Removed legacy fields (weightLog, notesByDate, gymEquipment, workoutRoutines, workoutLogs) are silently dropped.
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
    skippedMealsByDate: isPlainObject(v3State?.skippedMealsByDate) ? v3State.skippedMealsByDate : {},
    preferences: isPlainObject(v3State?.preferences) ? v3State.preferences : { allergies: [], dislikes: [] },
    favourites: Array.isArray(v3State?.favourites) ? v3State.favourites : [],
    mealDraft: v3State?.mealDraft ?? null,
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
 * Filter meals belonging to a given logical day (preferring meal.dayKey, falling back to timestamp), newest first.
 * @param {Array<object>} meals
 * @param {string} dayKey
 * @returns {Array<object>}
 */
export function getMealsForLogicalDay(meals, dayKey) {
  if (!Array.isArray(meals)) return [];
  const target = typeof dayKey === "string" ? dayKey.trim() : "";
  return meals
    .filter((meal) => {
      if (!meal) return false;
      const mealKey =
        typeof meal.dayKey === "string" && meal.dayKey.trim()
          ? meal.dayKey.trim()
          : getLogicalDayKey(meal.timestamp);
      return mealKey === target;
    })
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

/**
 * Return the skipped meal entry ({ reason, timestamp }) for a day/mealType, or null.
 * @param {object} state
 * @param {string} dayKey
 * @param {string} mealType
 * @returns {{ reason: "skipped" | "mess_closed", timestamp: number } | null}
 */
export function getSkippedMealForDay(state, dayKey, mealType) {
  if (!isPlainObject(state) || !isPlainObject(state.skippedMealsByDate)) return null;
  if (typeof dayKey !== "string" || !dayKey.trim()) return null;
  if (!MEAL_TYPES.includes(mealType)) return null;
  const dayEntry = state.skippedMealsByDate[dayKey.trim()];
  if (!isPlainObject(dayEntry)) return null;
  const entry = dayEntry[mealType];
  if (!isPlainObject(entry)) return null;
  return {
    reason: VALID_SKIP_REASONS.has(entry.reason) ? entry.reason : "skipped",
    timestamp:
      typeof entry.timestamp === "number" && Number.isFinite(entry.timestamp)
        ? entry.timestamp
        : 0
  };
}

/**
 * Return true if the given meal slot on dayKey is marked skipped or mess_closed.
 * @param {object} state
 * @param {string} dayKey
 * @param {string} mealType
 * @returns {boolean}
 */
export function isMealSkippedForDay(state, dayKey, mealType) {
  return Boolean(getSkippedMealForDay(state, dayKey, mealType));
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
