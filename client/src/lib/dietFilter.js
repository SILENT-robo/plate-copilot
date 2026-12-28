import {
  cleanDishName,
  DISH_ALLERGEN_MAP,
  getDishAllergenInfo,
  matchesUserDislike,
  normalizeAllergies,
  normalizeDislikes
} from "./allergens.js";
import { getLogicalDayKey, getWeekdayName, MEAL_TYPES, shiftDayKey } from "./dayBoundary.js";
import { round1 } from "./portions.js";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MEAT_OR_FISH_RE =
  /\b(chicken|murgh|mutton|lamb|goat|pork|beef|meat|keema|fish|machli|machhli|macchi|prawn|prawns|shrimp|shrimps|crab|crabs|lobster|jhinga|shellfish|seafood)\b/;
const EGG_RE = /\b(egg|eggs|anda|ande|omelette|omlette)\b/;
const EGGLESS_RE = /\beggless\b/;
const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec"
];

const ALLOWED_TYPES_BY_DIET = {
  veg: new Set(["veg"]),
  egg: new Set(["veg", "egg"]),
  nonveg: new Set(["veg", "egg", "nonveg", "unknown"])
};

function normalizeType(type) {
  if (type === "veg" || type === "egg" || type === "nonveg" || type === "unknown") {
    return type;
  }
  return "unknown";
}

function isStrictDiet(diet) {
  return diet === "veg" || diet === "egg";
}

/**
 * Filter a menu day and optional canteen items according to the user's diet,
 * disliked dish/ingredient terms, and allergies.
 * Unknown diet types are excluded for vegetarian and eggetarian diets and counted
 * in excludedUnknownCount. Dishes matching allergies or with unknown ingredients
 * (not in dishes.csv when user has any allergy) are excluded and counted.
 * @param {object | null | undefined} menuDay
 * @param {Array<object> | null | undefined} canteenItems
 * @param {"veg" | "egg" | "nonveg"} [diet]
 * @param {Array<string>} [dislikes]
 * @param {Array<string>} [allergies]
 * @returns {{
 *   meals: { breakfast: string[], lunch: string[], snacks: string[], dinner: string[] },
 *   canteenItems: Array<{ name: string, priceRupees: number | null, type: string }>,
 *   excludedUnknownCount: number,
 *   excludedDislikeCount: number,
 *   excludedAllergyCount: number,
 *   excludedUnknownIngredientCount: number
 * }}
 */
export function filterMenuForDiet(
  menuDay,
  canteenItems,
  diet = "veg",
  dislikes = [],
  allergies = []
) {
  const normalizedDiet = ALLOWED_TYPES_BY_DIET[diet] ? diet : "veg";
  const allowedTypes = ALLOWED_TYPES_BY_DIET[normalizedDiet];
  const strictUnknownExclusion = isStrictDiet(normalizedDiet);
  const normalizedAllergies = normalizeAllergies(allergies);

  const meals = {
    breakfast: [],
    lunch: [],
    snacks: [],
    dinner: []
  };

  let excludedUnknownCount = 0;
  let excludedDislikeCount = 0;
  let excludedAllergyCount = 0;
  let excludedUnknownIngredientCount = 0;
  const rawMeals = menuDay && typeof menuDay === "object" && menuDay.meals ? menuDay.meals : {};

  function shouldExcludeName(name) {
    const dislikeMatch = matchesUserDislike(name, dislikes);
    const allergyInfo = getDishAllergenInfo(name, normalizedAllergies);
    const allergyMatch = allergyInfo.matchedAllergens.length > 0;
    const unknownIngredients = allergyInfo.isUnknownIngredients;
    if (!dislikeMatch && !allergyMatch && !unknownIngredients) {
      return false;
    }
    if (dislikeMatch) excludedDislikeCount += 1;
    if (allergyMatch) {
      excludedAllergyCount += 1;
    } else if (unknownIngredients) {
      excludedUnknownIngredientCount += 1;
    }
    return true;
  }

  for (const mealKey of MEAL_TYPES) {
    const entries = Array.isArray(rawMeals[mealKey]) ? rawMeals[mealKey] : [];
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const dish = typeof entry.dish === "string" ? entry.dish.trim() : "";
      if (!dish) continue;

      const type = normalizeType(entry.type);
      if (allowedTypes.has(type)) {
        if (!shouldExcludeName(dish)) {
          meals[mealKey].push(dish);
        }
      } else if (strictUnknownExclusion && type === "unknown") {
        excludedUnknownCount += 1;
      }
    }
  }

  const filteredCanteen = [];
  const rawCanteen = Array.isArray(canteenItems) ? canteenItems : [];
  for (const item of rawCanteen) {
    if (!item || typeof item !== "object") continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name) continue;

    const type = normalizeType(item.type);
    if (allowedTypes.has(type)) {
      if (!shouldExcludeName(name)) {
        const price =
          typeof item.priceRupees === "number" && Number.isFinite(item.priceRupees) && item.priceRupees >= 0
            ? item.priceRupees
            : null;
        filteredCanteen.push({
          name,
          priceRupees: price,
          type
        });
      }
    } else if (strictUnknownExclusion && type === "unknown") {
      excludedUnknownCount += 1;
    }
  }

  return {
    meals,
    canteenItems: filteredCanteen,
    excludedUnknownCount,
    excludedDislikeCount,
    excludedAllergyCount,
    excludedUnknownIngredientCount
  };
}

/**
 * Return true when a saved menu is older than 7 days.
 * @param {{ uploadedAt?: number } | null | undefined} menu
 * @param {number} [nowMs]
 * @returns {boolean}
 */
export function isMenuStale(menu, nowMs = Date.now()) {
  if (!menu || typeof menu !== "object") return false;
  if (typeof menu.uploadedAt !== "number" || !Number.isFinite(menu.uploadedAt)) return false;
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) return false;
  return nowMs - menu.uploadedAt > SEVEN_DAYS_MS;
}

/**
 * Format a timestamp as "21 Dec" for menu date display.
 * @param {number | Date | null | undefined} timestamp
 * @returns {string}
 */
export function formatMenuDate(timestamp) {
  if (timestamp === null || timestamp === undefined) return "";
  const d = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`;
}

function findMenuDayInMenu(menu, dateKey) {
  if (!menu || !Array.isArray(menu.days) || menu.days.length === 0) return null;
  const weekday = dateKey ? getWeekdayName(dateKey) : null;
  if (weekday) {
    const exact = menu.days.find((d) => d && d.day === weekday);
    if (exact) return exact;
  }
  return menu.days.find((d) => d && d.day === "any") || null;
}

function findDishTypeInSources(cleanedName, { menuDay, menu, canteen }) {
  if (!cleanedName) return null;
  const checkMealObject = (dayObj) => {
    if (!dayObj?.meals) return null;
    for (const type of MEAL_TYPES) {
      const entries = Array.isArray(dayObj.meals[type]) ? dayObj.meals[type] : [];
      for (const entry of entries) {
        if (cleanDishName(entry?.dish) === cleanedName) {
          return normalizeType(entry.type);
        }
      }
    }
    return null;
  };

  const fromDay = checkMealObject(menuDay);
  if (fromDay) return fromDay;

  if (Array.isArray(canteen?.items)) {
    for (const item of canteen.items) {
      if (cleanDishName(item?.name) === cleanedName) {
        return normalizeType(item.type);
      }
    }
  }

  if (Array.isArray(menu?.days)) {
    for (const dayObj of menu.days) {
      const hit = checkMealObject(dayObj);
      if (hit) return hit;
    }
  }

  return null;
}

/**
 * Return true if `dishName` fits the user's diet ("veg", "egg", or "nonveg"),
 * checking menu/canteen type first and falling back to known table/ingredient cues.
 * @param {string} dishName
 * @param {"veg" | "egg" | "nonveg"} [diet]
 * @param {{ menuDay?: object | null, menu?: object | null, canteen?: object | null }} [sources]
 * @returns {boolean}
 */
export function isDishAllowedForDiet(dishName, diet = "nonveg", sources = {}) {
  const normalizedDiet = ALLOWED_TYPES_BY_DIET[diet] ? diet : "nonveg";
  if (normalizedDiet === "nonveg") return true;

  const cleaned = cleanDishName(dishName);
  if (!cleaned) return true;

  const menuType = findDishTypeInSources(cleaned, sources);
  if (menuType) {
    return ALLOWED_TYPES_BY_DIET[normalizedDiet].has(menuType);
  }

  const tableAllergens = Object.prototype.hasOwnProperty.call(DISH_ALLERGEN_MAP, cleaned)
    ? DISH_ALLERGEN_MAP[cleaned]
    : [];

  if (tableAllergens.includes("fish") || tableAllergens.includes("shellfish") || MEAT_OR_FISH_RE.test(cleaned)) {
    return false;
  }

  if (normalizedDiet === "veg") {
    if (tableAllergens.includes("egg")) return false;
    if (EGG_RE.test(cleaned) && !EGGLESS_RE.test(cleaned)) return false;
  }

  return true;
}

function computePlanSlotTotals(items) {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  for (const item of items || []) {
    if (!item) continue;
    kcal += Number(item.kcal) || 0;
    protein += Number(item.protein) || 0;
    carbs += Number(item.carbs) || 0;
    fat += Number(item.fat) || 0;
  }
  return {
    kcal: Math.round(kcal),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat)
  };
}

/**
 * Filter a saved day plan against the user's current allergies, dislikes, and diet.
 * Dishes containing an allergen, with unknown ingredients (when user has any allergy),
 * matching a dislike, or violating the diet are removed and totals are recalculated.
 * @param {object | null | undefined} plan
 * @param {{
 *   allergies?: string[],
 *   dislikes?: string[],
 *   diet?: "veg" | "egg" | "nonveg",
 *   menu?: object | null,
 *   canteen?: object | null
 * }} [options]
 */
export function filterPlanForPreferences(
  plan,
  { allergies = [], dislikes = [], diet = "nonveg", menu = null, canteen = null } = {}
) {
  if (!plan || typeof plan !== "object" || !plan.meals) {
    return {
      plan: null,
      changed: false,
      removedCount: 0,
      removedForAllergy: false,
      removedForDislike: false,
      removedForDiet: false
    };
  }

  const normalizedAllergies = normalizeAllergies(allergies);
  const normalizedDislikes = normalizeDislikes(dislikes);
  const menuDay = findMenuDayInMenu(menu, plan.dateKey);
  const sources = { menuDay, menu, canteen };

  let removedCount = 0;
  let removedForAllergy = false;
  let removedForDislike = false;
  let removedForDiet = false;

  const isAllowed = (name) => {
    const allergyInfo = getDishAllergenInfo(name, normalizedAllergies);
    const allergyBlocked =
      allergyInfo.matchedAllergens.length > 0 || allergyInfo.isUnknownIngredients;
    const dislikeBlocked = matchesUserDislike(name, normalizedDislikes);
    const dietBlocked = !isDishAllowedForDiet(name, diet, sources);

    if (!allergyBlocked && !dislikeBlocked && !dietBlocked) {
      return true;
    }
    removedCount += 1;
    if (allergyBlocked) removedForAllergy = true;
    if (dislikeBlocked) removedForDislike = true;
    if (dietBlocked) removedForDiet = true;
    return false;
  };

  const nextMeals = {};
  const nextMealTotals = {};
  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;

  for (const type of MEAL_TYPES) {
    const rawList = Array.isArray(plan.meals?.[type]) ? plan.meals[type] : [];
    const kept = rawList.filter((entry) => {
      const name = typeof entry?.dish === "string" ? entry.dish : entry?.name || "";
      return isAllowed(name);
    });
    nextMeals[type] = kept;
    const slotTotals = computePlanSlotTotals(kept);
    nextMealTotals[type] = slotTotals;
    totalKcal += slotTotals.kcal;
    totalProtein += slotTotals.protein;
    totalCarbs += slotTotals.carbs;
    totalFat += slotTotals.fat;
  }

  const rawAddOns = Array.isArray(plan.canteenAddOns) ? plan.canteenAddOns : [];
  const nextAddOns = rawAddOns.filter((addon) => {
    const name = typeof addon?.name === "string" ? addon.name : addon?.dish || "";
    return isAllowed(name);
  });

  const clearPreviousAllergyFlag =
    normalizedAllergies.length === 0 && Boolean(plan.removedBecauseOfAllergies);

  if (removedCount === 0 && !clearPreviousAllergyFlag) {
    return {
      plan,
      changed: false,
      removedCount: 0,
      removedForAllergy: false,
      removedForDislike: false,
      removedForDiet: false
    };
  }

  const targetKcal = Number(plan.targets?.kcal) || 0;
  const nextTotals = {
    kcal: Math.round(totalKcal),
    protein: round1(totalProtein),
    carbs: round1(totalCarbs),
    fat: round1(totalFat)
  };
  const offTarget =
    targetKcal > 0 ? Math.abs(nextTotals.kcal - targetKcal) / targetKcal > 0.1 : false;

  const nextPlan = {
    ...plan,
    meals: nextMeals,
    canteenAddOns: nextAddOns,
    mealTotals: nextMealTotals,
    totals: nextTotals,
    offTarget,
    outOfDate: Boolean(plan.outOfDate || removedCount > 0),
    removedBecauseOfAllergies:
      normalizedAllergies.length > 0
        ? Boolean(plan.removedBecauseOfAllergies || removedForAllergy)
        : false
  };

  return {
    plan: nextPlan,
    changed: true,
    removedCount,
    removedForAllergy,
    removedForDislike,
    removedForDiet
  };
}

/**
 * Reconcile all saved plans for today and later when allergies, dislikes, diet, or targets change.
 * Past plans (< todayKey) are never modified.
 * @param {Record<string, object>} plansByDate
 * @param {{
 *   todayKey?: string,
 *   tomorrowKey?: string,
 *   allergies?: string[],
 *   dislikes?: string[],
 *   diet?: "veg" | "egg" | "nonveg",
 *   menu?: object | null,
 *   canteen?: object | null,
 *   targetsChanged?: boolean
 * }} [options]
 */
export function reconcilePlansForPreferences(
  plansByDate = {},
  {
    todayKey = getLogicalDayKey(new Date()),
    tomorrowKey = shiftDayKey(todayKey, 1),
    allergies = [],
    dislikes = [],
    diet = "nonveg",
    menu = null,
    canteen = null,
    targetsChanged = false
  } = {}
) {
  const safePlans = plansByDate && typeof plansByDate === "object" ? plansByDate : {};
  const nextPlansByDate = { ...safePlans };
  let changed = false;
  let shouldRemakeToday = false;
  let shouldRemakeTomorrow = false;
  let removedTodayForAllergy = false;
  let removedTomorrowForAllergy = false;

  for (const [dateKey, plan] of Object.entries(safePlans)) {
    if (!dateKey || !plan || typeof plan !== "object") continue;
    if (dateKey < todayKey) continue;

    const filtered = filterPlanForPreferences(plan, {
      allergies,
      dislikes,
      diet,
      menu,
      canteen
    });

    let updatedPlan = filtered.plan || plan;
    if (filtered.changed) {
      nextPlansByDate[dateKey] = updatedPlan;
      changed = true;
    }

    const planOutOfDate = filtered.removedCount > 0 || Boolean(updatedPlan.outOfDate);
    if (dateKey === todayKey && planOutOfDate) {
      shouldRemakeToday = true;
      if (updatedPlan.removedBecauseOfAllergies) {
        removedTodayForAllergy = true;
      }
    }
    if (dateKey === tomorrowKey && planOutOfDate) {
      shouldRemakeTomorrow = true;
      if (updatedPlan.removedBecauseOfAllergies) {
        removedTomorrowForAllergy = true;
      }
    }

    if (targetsChanged && dateKey === todayKey) {
      shouldRemakeToday = true;
      if (!updatedPlan.targetsOutOfDate || !updatedPlan.outOfDate) {
        updatedPlan = {
          ...updatedPlan,
          outOfDate: true,
          targetsOutOfDate: true
        };
        nextPlansByDate[dateKey] = updatedPlan;
        changed = true;
      }
    }
  }

  return {
    plansByDate: nextPlansByDate,
    changed,
    shouldRemakeToday,
    shouldRemakeTomorrow,
    removedTodayForAllergy,
    removedTomorrowForAllergy
  };
}
