import { matchesUserAllergyOrDislike } from "./allergens.js";
import {
  isPlateUnitDish,
  normalizeItemUnitAndAmount,
  normalizePortionUnit
} from "../../../data/portionLimits.js";
import {
  getDefaultMealType,
  getLogicalDayKey,
  getMealLabel,
  getWeekdayName,
  MEAL_TYPES,
  shiftDayKey
} from "./dayBoundary.js";
import { filterMenuForDiet, filterPlanForPreferences } from "./dietFilter.js";
import {
  calculateMealTotals,
  capitalizeFoodName,
  createManualItem,
  normalizeAnalyzedItem
} from "./nutrition.js";
import { generateUuidV4 } from "./uuid.js";

export const MAX_FAVOURITES = 20;
export const MAX_FAVOURITE_NAME_LENGTH = 80;

export const COMMON_ALLERGENS = [
  { id: "dairy", label: "Dairy" },
  { id: "gluten", label: "Gluten / Wheat" },
  { id: "egg", label: "Egg" },
  { id: "peanuts", label: "Peanuts" },
  { id: "soy", label: "Soy" },
  { id: "nuts", label: "Tree nuts" },
  { id: "fish", label: "Fish / Seafood" }
];

export const ALLERGY_SAFETY_NOTICE =
  "Mess menus may not list every ingredient, so Plate Copilot cannot guarantee a dish is safe.";

const ALLERGEN_ALIASES = {
  dairy: {
    label: "Dairy",
    patterns: [
      /\bmilk\b/,
      /\bpaneer\b/,
      /\bcurd\b/,
      /\bdahi\b/,
      /\braita\b/,
      /\blassi\b/,
      /\bbuttermilk\b/,
      /\bchaas\b/,
      /\bghee\b/,
      /\bbutter\b/,
      /\bcheese\b/,
      /\bcream\b/,
      /\bmalai\b/,
      /\bkhoya\b/,
      /\bmawa\b/,
      /\bshrikhand\b/,
      /\bkheer\b/,
      /\bpayasam\b/,
      /\bkadhi\b/,
      /\bmakhani\b/,
      /\bice\s*cream\b/,
      /\bdairy\b/,
      /\bwhey\b/
    ]
  },
  gluten: {
    label: "Gluten / Wheat",
    patterns: [
      /\bwheat\b/,
      /\bgluten\b/,
      /\batta\b/,
      /\bmaida\b/,
      /\bchapati\b/,
      /\broti\b/,
      /\bparatha\b/,
      /\bnaan\b/,
      /\bkulcha\b/,
      /\bbhatura\b/,
      /\bpuri\b/,
      /\bpoori\b/,
      /\bbread\b/,
      /\btoast\b/,
      /\bpasta\b/,
      /\bnoodles?\b/,
      /\bmaggi\b/,
      /\bbiscuits?\b/,
      /\bcake\b/,
      /\bpastr(?:y|ies)\b/,
      /\bsamosa\b/,
      /\bkachori\b/,
      /\bsewai\b/,
      /\bvermicelli\b/,
      /\bsooji\b/,
      /\bsuji\b/,
      /\brava\b/,
      /\bupma\b/,
      /\bhalwa\b/
    ]
  },
  egg: {
    label: "Egg",
    patterns: [
      /\beggs?\b/,
      /\banda\b/,
      /\bomelette\b/,
      /\bomelet\b/,
      /\bbhurji\b/
    ]
  },
  peanuts: {
    label: "Peanuts",
    patterns: [
      /\bpeanuts?\b/,
      /\bmoongfali\b/,
      /\bgroundnut\b/,
      /\bshengdana\b/,
      /\bpeanut\s*butter\b/
    ]
  },
  soy: {
    label: "Soy",
    patterns: [/\bsoy\b/, /\bsoya\b/, /\btofu\b/, /\bedamame\b/]
  },
  nuts: {
    label: "Tree nuts",
    patterns: [
      /\balmonds?\b/,
      /\bbadam\b/,
      /\bcashews?\b/,
      /\bkaju\b/,
      /\bwalnuts?\b/,
      /\bpistachio\b/,
      /\bpista\b/,
      /\bhazelnut\b/,
      /\bnuts?\b/
    ]
  },
  fish: {
    label: "Fish / Seafood",
    patterns: [
      /\bfish\b/,
      /\bmachli\b/,
      /\bprawns?\b/,
      /\bshrimp\b/,
      /\bcrab\b/,
      /\bseafood\b/,
      /\bseafish\b/
    ]
  }
};

function cleanDishText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[()[\].,'"-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function resolveAllergenRule(allergyTerm) {
  const cleaned = cleanDishText(allergyTerm);
  if (!cleaned) return null;

  if (ALLERGEN_ALIASES[cleaned]) {
    return ALLERGEN_ALIASES[cleaned];
  }

  for (const [id, info] of Object.entries(ALLERGEN_ALIASES)) {
    const labelClean = cleanDishText(info.label);
    if (cleaned === labelClean || (id === "nuts" && cleaned === "tree nuts") || (id === "fish" && cleaned === "seafood")) {
      return info;
    }
  }

  return {
    label: String(allergyTerm).trim(),
    patterns: [
      cleaned.length >= 2 ? new RegExp(escapeRegex(cleaned)) : new RegExp(`\\b${escapeRegex(cleaned)}\\b`)
    ]
  };
}

/**
 * Check a dish name against user allergies using Indian allergen aliases + custom term matching.
 * Returns deduplicated matched allergy labels.
 * @param {string} dishName
 * @param {Array<string>} allergies
 * @returns {Array<string>}
 */
export function checkAllergyMatches(dishName, allergies = []) {
  const cleanedDish = cleanDishText(dishName);
  if (!cleanedDish || !Array.isArray(allergies) || allergies.length === 0) {
    return [];
  }

  const matched = [];
  const seen = new Set();

  for (const rawAllergy of allergies) {
    if (typeof rawAllergy !== "string" || !rawAllergy.trim()) continue;
    const rule = resolveAllergenRule(rawAllergy);
    if (!rule) continue;
    if (rule.patterns.some((re) => re.test(cleanedDish))) {
      const key = rule.label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        matched.push(rule.label);
      }
    }
  }

  return matched;
}

function formatPortionText(quantity, unit, grams) {
  if (quantity && unit) {
    const qtyText = Number.isInteger(quantity) ? String(quantity) : String(Math.round(quantity * 10) / 10);
    return `${qtyText} ${unit}`;
  }
  if (typeof grams === "number" && Number.isFinite(grams) && grams > 0) {
    return `${Math.round(grams)} g`;
  }
  return "1 serving";
}

export function mapPlanEntryToItem(entry, id = generateUuidV4()) {
  const safeEntry = entry?.unit
    ? normalizeItemUnitAndAmount(entry, { isMealItem: false, onlyIfHasUnit: true }).item
    : entry;
  const name = typeof safeEntry?.dish === "string" ? safeEntry.dish : typeof safeEntry?.name === "string" ? safeEntry.name : typeof safeEntry?.item === "string" ? safeEntry.item : "";
  if (!name.trim()) return null;
  const grams = typeof safeEntry.grams === "number" && Number.isFinite(safeEntry.grams) ? safeEntry.grams : 0;
  const rawUnit = typeof safeEntry.unit === "string" && safeEntry.unit.trim() ? safeEntry.unit.trim().toLowerCase() : null;
  const rawQty = typeof safeEntry.quantity === "number" && Number.isFinite(safeEntry.quantity) && safeEntry.quantity > 0 ? safeEntry.quantity : null;
  const quantity = rawQty !== null ? rawQty : (rawUnit === "grams" || rawUnit === "ml") && grams > 0 ? grams : null;
  const isPieceUnit = rawUnit === "pieces" || rawUnit === "slice";
  const count = isPieceUnit && quantity !== null ? quantity : (rawUnit === null && typeof safeEntry.count === "number" && Number.isFinite(safeEntry.count) && safeEntry.count > 0 ? safeEntry.count : 1);
  return normalizeAnalyzedItem(
    {
      ...safeEntry,
      item: name.trim(),
      count,
      ...(rawUnit ? { unit: rawUnit } : {}),
      ...(quantity !== null ? { quantity } : {}),
      grams,
      low: grams,
      high: grams,
      kcal: typeof safeEntry.kcal === "number" && Number.isFinite(safeEntry.kcal) ? safeEntry.kcal : null,
      protein: typeof safeEntry.protein === "number" && Number.isFinite(safeEntry.protein) ? safeEntry.protein : null,
      carbs: typeof safeEntry.carbs === "number" && Number.isFinite(safeEntry.carbs) ? safeEntry.carbs : null,
      fat: typeof safeEntry.fat === "number" && Number.isFinite(safeEntry.fat) ? safeEntry.fat : null,
      per100g: safeEntry.per100g ? { ...safeEntry.per100g } : null,
      confidence: "high",
      nutritionSource: safeEntry.nutritionSource || "typical-value"
    },
    id
  );
}

/**
 * Build a ready-to-save meal record from a day plan's meal slot plus matching canteen add-ons.
 * Returns null if there are no items in that planned meal.
 * @param {object | null} plan
 * @param {"breakfast" | "lunch" | "snacks" | "dinner"} mealType
 * @param {Date | number} [now]
 * @returns {object | null}
 */
export function buildMealFromPlan(plan, mealType, now = new Date(), filterOptions = null) {
  const effectivePlan = filterOptions && plan ? filterPlanForPreferences(plan, filterOptions).plan : plan;
  if (!effectivePlan || !MEAL_TYPES.includes(mealType)) return null;

  const slotEntries = Array.isArray(effectivePlan.meals?.[mealType])
    ? effectivePlan.meals[mealType]
    : [];
  const addOns = Array.isArray(effectivePlan.canteenAddOns)
    ? effectivePlan.canteenAddOns.filter((addon) => addon && addon.meal === mealType)
    : [];

  const items = [...slotEntries, ...addOns].map(mapPlanEntryToItem).filter(Boolean);
  if (items.length === 0) return null;

  const timestamp = now instanceof Date ? now.getTime() : Number.isFinite(now) ? now : Date.now();
  return {
    id: generateUuidV4(),
    mealType,
    timestamp,
    dayKey: getLogicalDayKey(timestamp),
    items
  };
}

function getMealDayKeySafe(meal) {
  if (!meal || typeof meal !== "object") return "";
  if (typeof meal.timestamp === "number" && Number.isFinite(meal.timestamp)) {
    return getLogicalDayKey(meal.timestamp);
  }
  return typeof meal.dayKey === "string" ? meal.dayKey : "";
}

/**
 * Find the most recent logged meal matching mealType, preferring other days
 * (and matching the same weekday first when available).
 * @param {Array<object>} meals
 * @param {"breakfast" | "lunch" | "snacks" | "dinner"} mealType
 * @param {string} [excludeDayKey]
 * @returns {object | null}
 */
export function findLastLoggedMealOfType(meals, mealType, excludeDayKey) {
  if (!Array.isArray(meals) || meals.length === 0 || !MEAL_TYPES.includes(mealType)) {
    return null;
  }

  const matching = meals
    .filter((m) => m && m.mealType === mealType && Array.isArray(m.items) && m.items.length > 0)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  if (matching.length === 0) return null;

  if (excludeDayKey) {
    const otherDays = matching.filter((m) => getMealDayKeySafe(m) !== excludeDayKey);
    if (otherDays.length > 0) {
      const targetWeekday = getWeekdayName(excludeDayKey);
      const sameWeekday = otherDays.find(
        (m) => getWeekdayName(getMealDayKeySafe(m)) === targetWeekday
      );
      return sameWeekday || otherDays[0];
    }
  }

  return matching[0];
}

/**
 * Format up to the first two dish names in a meal (e.g. "Yellow dal, Steamed rice").
 * @param {Array<object>} items
 * @returns {string}
 */
export function formatFirstTwoDishes(items) {
  if (!Array.isArray(items) || items.length === 0) return "";
  const names = [];
  const seen = new Set();
  for (const entry of items) {
    const raw =
      typeof entry?.item === "string"
        ? entry.item
        : typeof entry?.dish === "string"
          ? entry.dish
          : typeof entry?.name === "string"
            ? entry.name
            : "";
    const formatted = capitalizeFoodName(raw);
    if (!formatted) continue;
    const key = formatted.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(formatted);
    if (names.length >= 2) break;
  }
  return names.join(", ");
}

/**
 * A.2 Same as last time: find the latest logged meal of `mealType` strictly from previous days,
 * preferring the same weekday first, and return `{ meal, label }` with its first two dishes.
 * @param {Array<object>} meals
 * @param {"breakfast" | "lunch" | "snacks" | "dinner"} mealType
 * @param {string} [dayKey]
 * @returns {{ meal: object, label: string } | null}
 */
export function findSameAsLastTimeCandidate(meals, mealType, dayKey = getLogicalDayKey(new Date())) {
  if (!Array.isArray(meals) || meals.length === 0 || !MEAL_TYPES.includes(mealType)) {
    return null;
  }

  const isIsoDayKey = typeof dayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dayKey);
  const previous = meals
    .filter((m) => {
      if (!m || m.mealType !== mealType || !Array.isArray(m.items) || m.items.length === 0) {
        return false;
      }
      const mKey = getMealDayKeySafe(m);
      if (!mKey) return false;
      return isIsoDayKey ? mKey < dayKey : mKey !== dayKey;
    })
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  if (previous.length === 0) return null;

  const targetWeekday = getWeekdayName(dayKey);
  const sameWeekday = previous.find(
    (m) => getWeekdayName(getMealDayKeySafe(m)) === targetWeekday
  );
  const chosen = sameWeekday || previous[0];
  const label = formatFirstTwoDishes(chosen.items) || getMealLabel(mealType);
  return { meal: chosen, label };
}

/**
 * Check whether a mealType is already logged on dayKey.
 * @param {Array<object>} meals
 * @param {string} mealType
 * @param {string} [dayKey]
 * @returns {boolean}
 */
export function isMealTypeLoggedOnDay(meals, mealType, dayKey = getLogicalDayKey(new Date())) {
  return countMealsOfTypeForDay(meals, mealType, dayKey) > 0;
}

/**
 * Return the next planned meal slot that has items/add-ons and is not yet logged today.
 * @param {object | null} plan
 * @param {Array<object>} [dayMeals]
 * @param {Date | number} [now]
 * @returns {{ mealType: string, items: Array<object>, addOns: Array<object> } | null}
 */
export function getNextPlannedMealForQuickLog(plan, dayMeals = [], now = new Date(), filterOptions = null) {
  const effectivePlan = filterOptions && plan ? filterPlanForPreferences(plan, filterOptions).plan : plan;
  if (!effectivePlan || !effectivePlan.meals) return null;
  const loggedSet = new Set((dayMeals || []).map((m) => m?.mealType).filter(Boolean));
  const currentMeal = getDefaultMealType(now);
  const startIdx = Math.max(0, MEAL_TYPES.indexOf(currentMeal));
  const ordered = [...MEAL_TYPES.slice(startIdx), ...MEAL_TYPES.slice(0, startIdx)];

  for (const type of ordered) {
    if (loggedSet.has(type)) continue;
    const items = Array.isArray(effectivePlan.meals[type]) ? effectivePlan.meals[type] : [];
    const addOns = Array.isArray(effectivePlan.canteenAddOns)
      ? effectivePlan.canteenAddOns.filter((a) => a && a.meal === type)
      : [];
    if (items.length > 0 || addOns.length > 0) {
      return { mealType: type, items, addOns };
    }
  }
  return null;
}

/**
 * A.1 Ate as planned: true only when the target (or next) planned meal has items
 * and is not yet logged today.
 * @param {object | null} plan
 * @param {Array<object>} [dayMeals]
 * @param {string} [mealType]
 * @param {Date | number} [now]
 * @param {object | null} [filterOptions]
 * @returns {boolean}
 */
export function canUseAteAsPlanned(plan, dayMeals = [], mealType, now = new Date(), filterOptions = null) {
  const effectivePlan = filterOptions && plan ? filterPlanForPreferences(plan, filterOptions).plan : plan;
  if (!effectivePlan || !effectivePlan.meals) return false;
  if (mealType) {
    if (!MEAL_TYPES.includes(mealType)) return false;
    const alreadyLogged = (dayMeals || []).some((m) => m && m.mealType === mealType);
    if (alreadyLogged) return false;
    const items = Array.isArray(effectivePlan.meals[mealType]) ? effectivePlan.meals[mealType] : [];
    const addOns = Array.isArray(effectivePlan.canteenAddOns)
      ? effectivePlan.canteenAddOns.filter((a) => a && a.meal === mealType)
      : [];
    return items.length > 0 || addOns.length > 0;
  }
  return Boolean(getNextPlannedMealForQuickLog(effectivePlan, dayMeals, now));
}

/**
 * A.1 Build a logged meal from the planned meal only if it is not yet logged today.
 * @param {object | null} plan
 * @param {Array<object>} [dayMeals]
 * @param {string} [mealType]
 * @param {Date | number} [now]
 * @param {object | null} [filterOptions]
 * @returns {object | null}
 */
export function buildAteAsPlannedMeal(plan, dayMeals = [], mealType, now = new Date(), filterOptions = null) {
  const effectivePlan = filterOptions && plan ? filterPlanForPreferences(plan, filterOptions).plan : plan;
  const targetType = mealType || getNextPlannedMealForQuickLog(effectivePlan, dayMeals, now)?.mealType;
  if (!targetType || !canUseAteAsPlanned(effectivePlan, dayMeals, targetType, now)) {
    return null;
  }
  return buildMealFromPlan(effectivePlan, targetType, now);
}

/**
 * Count how many entries of `mealType` exist on `dayKey`.
 * @param {Array<object>} meals
 * @param {string} mealType
 * @param {string} [dayKey]
 * @returns {number}
 */
export function countMealsOfTypeForDay(meals, mealType, dayKey = getLogicalDayKey(new Date())) {
  if (!Array.isArray(meals) || !MEAL_TYPES.includes(mealType)) return 0;
  let count = 0;
  for (const meal of meals) {
    if (!meal || meal.mealType !== mealType) continue;
    if (getMealDayKeySafe(meal) === dayKey) {
      count += 1;
    }
  }
  return count;
}

function formatOrdinal(n) {
  switch (n) {
    case 2:
      return "Second";
    case 3:
      return "Third";
    case 4:
      return "Fourth";
    case 5:
      return "Fifth";
    default: {
      const mod100 = n % 100;
      if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
      const mod10 = n % 10;
      if (mod10 === 1) return `${n}st`;
      if (mod10 === 2) return `${n}nd`;
      if (mod10 === 3) return `${n}rd`;
      return `${n}th`;
    }
  }
}

/**
 * Fix 0.5: Format a clear logged status message, e.g. "Lunch logged", "Second lunch logged", "Third lunch logged".
 * @param {string} mealType
 * @param {number} countAfterLog
 * @returns {string}
 */
export function formatMealLoggedStatus(mealType, countAfterLog = 1) {
  const label = getMealLabel(mealType);
  if (!Number.isFinite(countAfterLog) || countAfterLog <= 1) {
    return `${label} logged`;
  }
  return `${formatOrdinal(Math.round(countAfterLog))} ${label.toLowerCase()} logged`;
}

/**
 * Return the 1-based chronological occurrence number of `targetMeal` on its day for its mealType.
 * @param {Array<object>} meals
 * @param {object | null} targetMeal
 * @returns {number}
 */
export function getMealOccurrenceNumber(meals, targetMeal) {
  if (!Array.isArray(meals) || !targetMeal || !targetMeal.id) return 1;
  const targetDay = getMealDayKeySafe(targetMeal);
  const sameSlot = meals
    .filter(
      (m) =>
        m &&
        m.mealType === targetMeal.mealType &&
        getMealDayKeySafe(m) === targetDay
    )
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

  const idx = sameSlot.findIndex((m) => m.id === targetMeal.id);
  return idx >= 0 ? idx + 1 : 1;
}

/**
 * Default favourite name from a meal's first two dishes (or meal label fallback).
 * @param {object | null} meal
 * @returns {string}
 */
export function getDefaultFavouriteName(meal) {
  const twoDishes = formatFirstTwoDishes(meal?.items);
  if (twoDishes) return twoDishes.slice(0, MAX_FAVOURITE_NAME_LENGTH);
  return `${getMealLabel(meal?.mealType)} favourite`;
}

/**
 * C.2 Save a meal as a favourite (enforces max 20 favourites).
 * @param {object | null} meal
 * @param {string} name
 * @param {Array<object>} [existingFavourites]
 * @param {number} [now]
 * @returns {{ ok: boolean, error: string | null, favourite: object | null, favourites: Array<object> }}
 */
export function createFavouriteFromMeal(meal, name, existingFavourites = [], now = Date.now()) {
  const list = Array.isArray(existingFavourites) ? existingFavourites : [];
  if (list.length >= MAX_FAVOURITES) {
    return {
      ok: false,
      error: `You can save up to ${MAX_FAVOURITES} favourites. Remove one first to add another.`,
      favourite: null,
      favourites: list
    };
  }

  const rawItems = Array.isArray(meal?.items) ? meal.items.filter((it) => it && typeof it === "object" && typeof it.item === "string" && it.item.trim()) : [];
  if (rawItems.length === 0) {
    return {
      ok: false,
      error: "Add at least one dish before saving as a favourite.",
      favourite: null,
      favourites: list
    };
  }

  const trimmedName = (typeof name === "string" ? name.trim() : "") || getDefaultFavouriteName(meal);
  const finalName = trimmedName.slice(0, MAX_FAVOURITE_NAME_LENGTH);
  const mealType = MEAL_TYPES.includes(meal?.mealType) ? meal.mealType : "lunch";

  const favourite = {
    id: generateUuidV4(),
    name: finalName,
    mealType,
    items: rawItems.map((it) => ({
      ...it,
      per100g: it.per100g ? { ...it.per100g } : null,
      id: generateUuidV4()
    })),
    createdAt: Number.isFinite(now) ? now : Date.now()
  };

  return {
    ok: true,
    error: null,
    favourite,
    favourites: [favourite, ...list]
  };
}

/**
 * C.2 Rename an existing favourite.
 * @param {Array<object>} favourites
 * @param {string} favouriteId
 * @param {string} newName
 * @returns {{ ok: boolean, error: string | null, favourites: Array<object> }}
 */
export function renameFavourite(favourites, favouriteId, newName) {
  const list = Array.isArray(favourites) ? favourites : [];
  const trimmed = typeof newName === "string" ? newName.trim().slice(0, MAX_FAVOURITE_NAME_LENGTH) : "";
  if (!trimmed) {
    return { ok: false, error: "Enter a name for this favourite.", favourites: list };
  }
  let found = false;
  const next = list.map((fav) => {
    if (fav && fav.id === favouriteId) {
      found = true;
      return { ...fav, name: trimmed };
    }
    return fav;
  });
  if (!found) {
    return { ok: false, error: "Favourite not found.", favourites: list };
  }
  return { ok: true, error: null, favourites: next };
}

/**
 * C.2 Delete a favourite by ID.
 * @param {Array<object>} favourites
 * @param {string} favouriteId
 * @returns {{ ok: boolean, favourites: Array<object> }}
 */
export function deleteFavourite(favourites, favouriteId) {
  const list = Array.isArray(favourites) ? favourites : [];
  return {
    ok: true,
    favourites: list.filter((fav) => fav && fav.id !== favouriteId)
  };
}

/**
 * C.2 Convert a saved favourite into a ready-to-save logged meal record.
 * @param {object | null} favourite
 * @param {"breakfast" | "lunch" | "snacks" | "dinner"} [mealTypeOverride]
 * @param {Date | number} [now]
 * @returns {object | null}
 */
export function buildMealFromFavourite(favourite, mealTypeOverride, now = new Date()) {
  if (!favourite) return null;
  const mealType = MEAL_TYPES.includes(mealTypeOverride)
    ? mealTypeOverride
    : MEAL_TYPES.includes(favourite.mealType)
      ? favourite.mealType
      : getDefaultMealType(now);
  return cloneMealForDay(favourite, mealType, now);
}

/**
 * Double-tap / in-flight guard so rapid double taps never log twice.
 * @param {{ cooldownMs?: number, now?: () => number }} [options]
 */
export function createTapLock({ cooldownMs = 600, now = () => Date.now() } = {}) {
  let inFlight = false;
  let lastStartedAt = -Infinity;

  return {
    isLocked() {
      if (inFlight) return true;
      return cooldownMs > 0 && now() - lastStartedAt < cooldownMs;
    },
    run(fn) {
      const current = now();
      if (inFlight || (cooldownMs > 0 && current - lastStartedAt < cooldownMs)) {
        return { ran: false, value: undefined, promise: Promise.resolve(undefined) };
      }
      inFlight = true;
      lastStartedAt = current;
      try {
        const result = fn();
        if (result && typeof result.then === "function") {
          const promise = Promise.resolve(result).finally(() => {
            inFlight = false;
          });
          return { ran: true, value: undefined, promise };
        }
        inFlight = false;
        return { ran: true, value: result, promise: Promise.resolve(result) };
      } catch (err) {
        inFlight = false;
        throw err;
      }
    },
    reset() {
      inFlight = false;
      lastStartedAt = -Infinity;
    }
  };
}

/**
 * Clone a logged meal's items with fresh UUIDs and current timestamp / dayKey / mealType.
 * @param {object | null} sourceMeal
 * @param {"breakfast" | "lunch" | "snacks" | "dinner"} mealType
 * @param {Date | number} [now]
 * @returns {object | null}
 */
export function cloneMealForDay(sourceMeal, mealType, now = new Date()) {
  if (!sourceMeal || !Array.isArray(sourceMeal.items) || sourceMeal.items.length === 0) {
    return null;
  }
  const resolvedType = MEAL_TYPES.includes(mealType) ? mealType : sourceMeal.mealType || "lunch";
  const timestamp = now instanceof Date ? now.getTime() : Number.isFinite(now) ? now : Date.now();
  const clonedItems = sourceMeal.items
    .filter((it) => it && typeof it === "object")
    .map((it) => {
      const cloned = {
        ...it,
        per100g: it.per100g ? { ...it.per100g } : null,
        id: generateUuidV4()
      };
      if (
        normalizePortionUnit(cloned.unit) === "plate" &&
        !isPlateUnitDish(cloned.item || cloned.dish || cloned.name)
      ) {
        return normalizeItemUnitAndAmount(cloned, { isMealItem: true }).item;
      }
      return cloned;
    });

  if (clonedItems.length === 0) return null;

  return {
    id: generateUuidV4(),
    mealType: resolvedType,
    timestamp,
    dayKey: getLogicalDayKey(timestamp),
    items: clonedItems
  };
}

function isDislikedDish(dishName, dislikes) {
  if (!Array.isArray(dislikes) || dislikes.length === 0) return false;
  const cleaned = cleanDishText(dishName);
  if (!cleaned) return false;
  for (const raw of dislikes) {
    const term = cleanDishText(raw);
    if (!term) continue;
    if (term.length >= 2 ? cleaned.includes(term) : new RegExp(`\\b${escapeRegex(term)}\\b`).test(cleaned)) {
      return true;
    }
  }
  return false;
}

/**
 * Suggest the single best next bite based on remaining kcal/protein gap,
 * today's plan (prioritized with real nutrition), diet/dislike-filtered canteen items,
 * and remaining menu slots. Never invents nutrition for un-planned dishes.
 * @param {{
 *   todayPlan?: object | null,
 *   dayMeals?: Array<object>,
 *   menuDay?: object | null,
 *   canteenItems?: Array<object>,
 *   targets?: { kcal: number, protein: number } | null,
 *   diet?: "veg" | "egg" | "nonveg",
 *   preferences?: { allergies?: string[], dislikes?: string[] }
 * }} params
 */
export function computeNextBestBite({
  todayPlan = null,
  dayMeals = [],
  menuDay = null,
  canteenItems = [],
  targets = null,
  diet = "veg",
  preferences = {}
} = {}) {
  if (!targets || typeof targets.kcal !== "number" || !Number.isFinite(targets.kcal) || targets.kcal <= 0) {
    return null;
  }

  const safeMeals = Array.isArray(dayMeals) ? dayMeals : [];
  const eatenItems = safeMeals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []));
  const eatenTotals = calculateMealTotals(eatenItems);

  const kcalLeft = Math.round(targets.kcal - eatenTotals.kcal);
  const proteinTarget = typeof targets.protein === "number" && Number.isFinite(targets.protein) ? targets.protein : 0;
  const proteinLeft = Math.round(proteinTarget - eatenTotals.protein);

  if (kcalLeft < 80 && proteinLeft < 8) {
    return null;
  }

  const allergies = Array.isArray(preferences?.allergies) ? preferences.allergies : [];
  const dislikes = Array.isArray(preferences?.dislikes) ? preferences.dislikes : [];
  const eatenNames = new Set(eatenItems.map((it) => cleanDishText(it?.item)).filter(Boolean));
  const eatenMealTypes = new Set(safeMeals.map((m) => m?.mealType).filter(Boolean));

  const candidates = [];
  const seenKeys = new Set();

  // (a) Uneaten planned items from todayPlan (with known nutrition)
  if (todayPlan && typeof todayPlan === "object") {
    const planMeals = todayPlan.meals && typeof todayPlan.meals === "object" ? todayPlan.meals : {};
    for (const mealType of MEAL_TYPES) {
      const list = Array.isArray(planMeals[mealType]) ? planMeals[mealType] : [];
      for (const entry of list) {
        const dish = typeof entry?.dish === "string" ? entry.dish.trim() : "";
        if (!dish) continue;
        const key = cleanDishText(dish);
        if (!key || eatenNames.has(key) || isDislikedDish(dish, dislikes)) continue;
        if (matchesUserAllergyOrDislike(dish, allergies, dislikes)) continue;
        const allergyMatches = checkAllergyMatches(dish, allergies);
        if (allergyMatches.length > 0) continue;
        const uniqueKey = `plan:${mealType}:${key}`;
        if (seenKeys.has(uniqueKey)) continue;
        seenKeys.add(uniqueKey);

        const kcal = typeof entry.kcal === "number" && Number.isFinite(entry.kcal) ? Math.round(entry.kcal) : null;
        const protein = typeof entry.protein === "number" && Number.isFinite(entry.protein) ? Math.round(entry.protein) : null;
        const proteinPerKcal = kcal && kcal > 0 && protein !== null ? protein / kcal : 0;

        candidates.push({
          sourceRank: 3, // highest: has real plan nutrition
          dish,
          mealType,
          portionText: formatPortionText(entry.quantity, entry.unit, entry.grams),
          kcal,
          protein,
          isCanteen: false,
          priceRupees: null,
          allergyMatches: [],
          proteinPerKcal,
          isUneatenSlot: !eatenMealTypes.has(mealType),
          itemPayload: mapPlanEntryToItem(entry)
        });
      }
    }

    const addOns = Array.isArray(todayPlan.canteenAddOns) ? todayPlan.canteenAddOns : [];
    for (const addon of addOns) {
      const dish = typeof addon?.name === "string" ? addon.name.trim() : "";
      if (!dish) continue;
      const key = cleanDishText(dish);
      if (!key || eatenNames.has(key) || isDislikedDish(dish, dislikes)) continue;
      if (matchesUserAllergyOrDislike(dish, allergies, dislikes)) continue;
      const allergyMatches = checkAllergyMatches(dish, allergies);
      if (allergyMatches.length > 0) continue;
      const mealType = MEAL_TYPES.includes(addon.meal) ? addon.meal : "snacks";
      const uniqueKey = `plan-canteen:${mealType}:${key}`;
      if (seenKeys.has(uniqueKey)) continue;
      seenKeys.add(uniqueKey);

      const kcal = typeof addon.kcal === "number" && Number.isFinite(addon.kcal) ? Math.round(addon.kcal) : null;
      const protein = typeof addon.protein === "number" && Number.isFinite(addon.protein) ? Math.round(addon.protein) : null;
      const proteinPerKcal = kcal && kcal > 0 && protein !== null ? protein / kcal : 0;

      candidates.push({
        sourceRank: 3,
        dish,
        mealType,
        portionText: formatPortionText(addon.quantity, addon.unit, addon.grams),
        kcal,
        protein,
        isCanteen: true,
        priceRupees:
          typeof addon.priceRupees === "number" && Number.isFinite(addon.priceRupees) && addon.priceRupees >= 0
            ? addon.priceRupees
            : null,
        allergyMatches: [],
        proteinPerKcal,
        isUneatenSlot: !eatenMealTypes.has(mealType),
        itemPayload: mapPlanEntryToItem(addon)
      });
    }
  }

  // (b) & (c) Diet & dislike-filtered canteen items and menuDay dishes (no invented nutrition)
  const filtered = filterMenuForDiet(menuDay, canteenItems, diet, dislikes, allergies);

  for (const item of filtered.canteenItems) {
    const key = cleanDishText(item.name);
    if (!key || eatenNames.has(key)) continue;
    const allergyMatches = checkAllergyMatches(item.name, allergies);
    if (allergyMatches.length > 0) continue;
    const uniqueKey = `canteen:${key}`;
    if (seenKeys.has(uniqueKey)) continue;
    seenKeys.add(uniqueKey);

    candidates.push({
      sourceRank: 2,
      dish: item.name,
      mealType: "snacks",
      portionText: "1 serving",
      kcal: null,
      protein: null,
      isCanteen: true,
      priceRupees: item.priceRupees,
      allergyMatches: [],
      proteinPerKcal: 0,
      isUneatenSlot: !eatenMealTypes.has("snacks"),
      itemPayload: createManualItem({
        id: generateUuidV4(),
        name: item.name,
        amountText: "1 serving",
        kcal: null,
        protein: null
      })
    });
  }

  const menuSlotsOrder = [
    ...MEAL_TYPES.filter((t) => !eatenMealTypes.has(t)),
    ...MEAL_TYPES.filter((t) => eatenMealTypes.has(t))
  ];
  for (const mealType of menuSlotsOrder) {
    const dishes = Array.isArray(filtered.meals[mealType]) ? filtered.meals[mealType] : [];
    for (const dish of dishes) {
      const key = cleanDishText(dish);
      if (!key || eatenNames.has(key)) continue;
      const allergyMatches = checkAllergyMatches(dish, allergies);
      if (allergyMatches.length > 0) continue;
      const uniqueKey = `menu:${mealType}:${key}`;
      if (seenKeys.has(uniqueKey)) continue;
      seenKeys.add(uniqueKey);

      candidates.push({
        sourceRank: 1,
        dish,
        mealType,
        portionText: "1 serving",
        kcal: null,
        protein: null,
        isCanteen: false,
        priceRupees: null,
        allergyMatches: [],
        proteinPerKcal: 0,
        isUneatenSlot: !eatenMealTypes.has(mealType),
        itemPayload: createManualItem({
          id: generateUuidV4(),
          name: dish,
          amountText: "1 serving",
          kcal: null,
          protein: null
        })
      });
    }
  }

  if (candidates.length === 0) return null;

  const focusProtein = proteinLeft >= 8;

  candidates.sort((a, b) => {
    // 1. Always prefer allergy-safe options first
    const aSafe = a.allergyMatches.length === 0 ? 1 : 0;
    const bSafe = b.allergyMatches.length === 0 ? 1 : 0;
    if (aSafe !== bSafe) return bSafe - aSafe;

    // 2. Prefer planned items with real nutrition over unplanned items with null nutrition
    if (a.sourceRank !== b.sourceRank) return b.sourceRank - a.sourceRank;

    // 3. For planned items, prefer protein density when protein gap exists
    if (a.sourceRank === 3 && b.sourceRank === 3) {
      if (focusProtein && Math.abs(b.proteinPerKcal - a.proteinPerKcal) > 0.005) {
        return b.proteinPerKcal - a.proteinPerKcal;
      }
      // Prefer items that fit nicely within remaining kcal
      const aFits = a.kcal !== null && a.kcal <= Math.max(kcalLeft + 100, 200) ? 1 : 0;
      const bFits = b.kcal !== null && b.kcal <= Math.max(kcalLeft + 100, 200) ? 1 : 0;
      if (aFits !== bFits) return bFits - aFits;
    }

    // 4. Prefer uneaten meal slots
    if (a.isUneatenSlot !== b.isUneatenSlot) {
      return a.isUneatenSlot ? -1 : 1;
    }

    // 5. Higher protein wins tie when known
    return (b.protein || 0) - (a.protein || 0);
  });

  const best = candidates[0];
  let reason;
  if (best.kcal !== null && best.protein !== null) {
    if (proteinLeft >= 8 && best.protein >= 6) {
      reason = `Helps close your ${proteinLeft} g protein gap (${best.protein} g in this serving).`;
    } else if (kcalLeft >= 80) {
      reason = `Fits your remaining ${kcalLeft} kcal target from today's plan.`;
    } else {
      reason = "Suggested from today's meal plan.";
    }
  } else if (best.isCanteen) {
    reason =
      proteinLeft >= 8
        ? `Canteen option matching your diet for your ${proteinLeft} g protein gap.`
        : `Canteen option matching your diet for your ${kcalLeft} kcal left.`;
  } else {
    reason =
      proteinLeft >= 8
        ? `On today's menu — helps work toward your ${proteinLeft} g protein left.`
        : `On today's menu — helps work toward your ${kcalLeft} kcal left.`;
  }

  return {
    dish: best.dish,
    mealType: best.mealType,
    portionText: best.portionText,
    kcal: best.kcal,
    protein: best.protein,
    isCanteen: best.isCanteen,
    priceRupees: best.priceRupees,
    reason,
    allergyMatches: best.allergyMatches,
    itemPayload: best.itemPayload
  };
}

function getMealDayKeyPreferExplicit(meal) {
  if (!meal || typeof meal !== "object") return "";
  if (typeof meal.dayKey === "string" && meal.dayKey.trim()) return meal.dayKey.trim();
  if (typeof meal.timestamp === "number" && Number.isFinite(meal.timestamp)) {
    return getLogicalDayKey(meal.timestamp);
  }
  return "";
}

/**
 * Item 32: Find a repeat candidate for `mealType` before `targetDayKey` using `dayKey`.
 * Checks yesterday (-1) first -> `{ meal, sourceDayKey, label: "Same as yesterday" }`.
 * Otherwise scans -2..-7 -> `{ meal, sourceDayKey, label: "Same as <Weekday>" }`.
 * @param {Array<object>} meals
 * @param {"breakfast" | "lunch" | "snacks" | "dinner"} mealType
 * @param {string} [targetDayKey]
 * @returns {{ meal: object, sourceDayKey: string, label: string } | null}
 */
export function findSameAsYesterdayCandidate(
  meals,
  mealType,
  targetDayKey = getLogicalDayKey(new Date())
) {
  if (!Array.isArray(meals) || meals.length === 0 || !MEAL_TYPES.includes(mealType)) {
    return null;
  }
  const baseKey = typeof targetDayKey === "string" ? targetDayKey.trim() : "";
  if (!baseKey) return null;

  const valid = meals.filter(
    (m) => m && m.mealType === mealType && Array.isArray(m.items) && m.items.length > 0
  );
  if (valid.length === 0) return null;

  for (let offset = 1; offset <= 7; offset += 1) {
    const sourceDayKey = shiftDayKey(baseKey, -offset);
    const onDay = valid
      .filter((m) => getMealDayKeyPreferExplicit(m) === sourceDayKey)
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    if (onDay.length > 0) {
      if (offset === 1) {
        return { meal: onDay[0], sourceDayKey, label: "Same as yesterday" };
      }
      const weekday = getWeekdayName(sourceDayKey);
      const capitalized = weekday.charAt(0).toUpperCase() + weekday.slice(1);
      return { meal: onDay[0], sourceDayKey, label: `Same as ${capitalized}` };
    }
  }

  return null;
}

/**
 * Item 31: Human-readable label for a skipped meal entry.
 * @param {{ reason?: string } | null | undefined} skipEntry
 * @returns {"Mess closed" | "Skipped"}
 */
export function formatSkippedMealLabel(skipEntry) {
  if (skipEntry && skipEntry.reason === "mess_closed") return "Mess closed";
  return "Skipped";
}
