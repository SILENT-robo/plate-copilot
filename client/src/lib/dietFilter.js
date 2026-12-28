import { isDietUnknownForVagueDish } from "../../../data/dishMatch.js";
import { findDishSpec } from "../../../data/dishesTable.js";
import {
  cleanDishName,
  filterDishesForPreferences,
  getAllergenWarningForManualAdd,
  getDishAllergenInfo,
  isDishAllowedForPreferences,
  isEggDishName,
  isNonVegDishName,
  matchesUserDislike,
  normalizeAllergies,
  normalizeDietPreference,
  normalizeDislikes
} from "./allergens.js";
import { getLogicalDayKey, getWeekdayName, MEAL_TYPES, shiftDayKey } from "./dayBoundary.js";
import { computeNutritionFromGrams, round1 } from "./portions.js";

export {
  filterDishesForPreferences,
  getAllergenWarningForManualAdd,
  isDishAllowedForPreferences
};

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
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

      const nameViolatesDiet =
        strictUnknownExclusion &&
        (isNonVegDishName(dish) || (normalizedDiet === "veg" && isEggDishName(dish)));
      const vagueDietUnknown =
        strictUnknownExclusion && isDietUnknownForVagueDish(dish, normalizedDiet);
      const effectiveType = vagueDietUnknown ? "unknown" : normalizeType(entry.type);

      if (allowedTypes.has(effectiveType) && !nameViolatesDiet) {
        if (!shouldExcludeName(dish)) {
          meals[mealKey].push(dish);
        }
      } else if (strictUnknownExclusion && effectiveType === "unknown" && !nameViolatesDiet) {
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

    const nameViolatesDiet =
      strictUnknownExclusion &&
      (isNonVegDishName(name) || (normalizedDiet === "veg" && isEggDishName(name)));
    const vagueDietUnknown =
      strictUnknownExclusion && isDietUnknownForVagueDish(name, normalizedDiet);
    const effectiveType = vagueDietUnknown ? "unknown" : normalizeType(item.type);

    if (allowedTypes.has(effectiveType) && !nameViolatesDiet) {
      if (!shouldExcludeName(name)) {
        const price =
          typeof item.priceRupees === "number" && Number.isFinite(item.priceRupees) && item.priceRupees >= 0
            ? item.priceRupees
            : null;
        filteredCanteen.push({
          name,
          priceRupees: price,
          type: effectiveType
        });
      }
    } else if (strictUnknownExclusion && effectiveType === "unknown" && !nameViolatesDiet) {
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
  const normalizedDiet = normalizeDietPreference(diet);
  if (normalizedDiet === "nonveg") return true;

  const cleaned = cleanDishName(dishName);
  if (!cleaned) return true;

  // Name-based meat/fish/egg safety always applies even if menu entry was mislabeled
  if (isNonVegDishName(cleaned)) {
    return false;
  }
  if (normalizedDiet === "veg" && isEggDishName(cleaned)) {
    return false;
  }
  if (isDietUnknownForVagueDish(dishName, normalizedDiet)) {
    return false;
  }

  const menuType = findDishTypeInSources(cleaned, sources);
  if (menuType) {
    return ALLOWED_TYPES_BY_DIET[normalizedDiet].has(menuType);
  }

  return true;
}

function getCanonicalDishKey(name) {
  const spec = findDishSpec(name);
  return spec ? cleanDishName(spec.dish) : cleanDishName(name);
}

function buildPlanItemFromMenuEntry(entry, referenceItem = null) {
  const dishName = typeof entry?.dish === "string" ? entry.dish.trim() : "";
  if (!dishName) return null;

  const spec = findDishSpec(dishName);
  if (spec) {
    const unit = spec.unit || "katori";
    const gramsPerUnit = Number(spec.gramsPerUnit) || 150;
    const perUnitMacros = computeNutritionFromGrams(spec.per100g, gramsPerUnit);
    const quantity = 1;
    return {
      dish: dishName,
      quantity,
      unit,
      grams: round1(gramsPerUnit * quantity),
      kcal: perUnitMacros.kcal,
      protein: perUnitMacros.protein,
      carbs: perUnitMacros.carbs,
      fat: perUnitMacros.fat,
      per100g: { ...spec.per100g },
      nutritionSource: "typical-value"
    };
  }

  if (entry?.per100g && typeof entry.per100g.kcal === "number") {
    const unit = entry.defaultUnit || "katori";
    const grams =
      typeof entry.defaultGrams === "number" && entry.defaultGrams > 0
        ? entry.defaultGrams
        : 150;
    const macros = computeNutritionFromGrams(entry.per100g, grams);
    return {
      dish: dishName,
      quantity: 1,
      unit,
      grams,
      kcal: macros.kcal,
      protein: macros.protein,
      carbs: macros.carbs,
      fat: macros.fat,
      per100g: { ...entry.per100g },
      nutritionSource: entry.nutritionSource || "typical-value"
    };
  }

  // Fallback for unknown dish with no table nutrition when replacing an edited menu entry
  if (referenceItem) {
    return {
      dish: dishName,
      quantity: Number(referenceItem.quantity) || 1,
      unit: referenceItem.unit || "katori",
      grams: Number(referenceItem.grams) || 150,
      kcal: Number(referenceItem.kcal) || 0,
      protein: Number(referenceItem.protein) || 0,
      carbs: Number(referenceItem.carbs) || 0,
      fat: Number(referenceItem.fat) || 0,
      nutritionSource: "typical-value"
    };
  }

  return null;
}

function findSafeReplacementFromMenu(menuEntries, usedKeys, prefs, removedItem) {
  if (!Array.isArray(menuEntries) || menuEntries.length === 0) return null;
  const targetKcal = Number(removedItem?.kcal) || 0;
  const candidates = [];

  for (const entry of menuEntries) {
    const dishName = typeof entry?.dish === "string" ? entry.dish.trim() : "";
    if (!dishName) continue;
    const cleaned = cleanDishName(dishName);
    const canonical = getCanonicalDishKey(dishName);
    if (!cleaned || usedKeys.has(cleaned) || usedKeys.has(canonical)) continue;
    if (!isDishAllowedForPreferences(entry, { ...prefs, dishType: entry?.type })) continue;

    const built = buildPlanItemFromMenuEntry(entry, null);
    if (!built) continue;
    candidates.push({ entry, built, canonical, cleaned });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const diffA = Math.abs((Number(a.built.kcal) || 0) - targetKcal);
    const diffB = Math.abs((Number(b.built.kcal) || 0) - targetKcal);
    if (diffA !== diffB) return diffA - diffB;
    return (Number(b.built.protein) || 0) - (Number(a.built.protein) || 0);
  });

  return candidates[0];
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
      replacedDishes: [],
      removedForAllergy: false,
      removedForDislike: false,
      removedForDiet: false
    };
  }

  const normalizedAllergies = normalizeAllergies(allergies);
  const normalizedDislikes = normalizeDislikes(dislikes);
  const normalizedDiet = normalizeDietPreference(diet);
  const menuDay = findMenuDayInMenu(menu, plan.dateKey);
  const sources = { menuDay, menu, canteen };

  let removedCount = 0;
  let removedForAllergy = false;
  let removedForDislike = false;
  let removedForDiet = false;
  const replacedDishes = [];

  const isAllowed = (name, dishType = null) => {
    const allergyInfo = getDishAllergenInfo(name, normalizedAllergies);
    const allergyBlocked =
      allergyInfo.matchedAllergens.length > 0 || allergyInfo.isUnknownIngredients;
    const dislikeBlocked = matchesUserDislike(name, normalizedDislikes);
    const typeAllowed =
      dishType && normalizedDiet !== "nonveg"
        ? ALLOWED_TYPES_BY_DIET[normalizedDiet].has(normalizeType(dishType))
        : true;
    const dietBlocked = !typeAllowed || !isDishAllowedForDiet(name, normalizedDiet, sources);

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
    const kept = [];
    const removedItems = [];
    const usedKeys = new Set();

    for (const entry of rawList) {
      const name = typeof entry?.dish === "string" ? entry.dish : entry?.name || "";
      const explicitType = entry?.type || entry?.dishType || null;
      if (isAllowed(name, explicitType)) {
        kept.push(entry);
        const cleaned = cleanDishName(name);
        if (cleaned) usedKeys.add(cleaned);
        const canonical = getCanonicalDishKey(name);
        if (canonical) usedKeys.add(canonical);
      } else {
        removedItems.push(entry);
      }
    }

    // Attempt to replace each removed dish with a safe unused dish from the same meal's menu
    const menuEntries = Array.isArray(menuDay?.meals?.[type]) ? menuDay.meals[type] : [];
    if (removedItems.length > 0 && menuEntries.length > 0) {
      const prefs = {
        diet: normalizedDiet,
        allergies: normalizedAllergies,
        dislikes: normalizedDislikes
      };
      for (const removedEntry of removedItems) {
        const removedName =
          typeof removedEntry?.dish === "string"
            ? removedEntry.dish
            : removedEntry?.name || "";
        const replacement = findSafeReplacementFromMenu(
          menuEntries,
          usedKeys,
          prefs,
          removedEntry
        );
        if (replacement) {
          kept.push(replacement.built);
          usedKeys.add(replacement.cleaned);
          usedKeys.add(replacement.canonical);
          replacedDishes.push({
            mealType: type,
            removedDish: removedName,
            replacementDish: replacement.built.dish
          });
        }
      }
    }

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
    const explicitType = addon?.type || addon?.dishType || null;
    return isAllowed(name, explicitType);
  });

  const clearPreviousAllergyFlag =
    normalizedAllergies.length === 0 && Boolean(plan.removedBecauseOfAllergies);

  if (removedCount === 0 && !clearPreviousAllergyFlag) {
    return {
      plan,
      changed: false,
      removedCount: 0,
      replacedDishes: [],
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
    replacedDishes,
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

function serializeMenuDayDishes(menuDay) {
  if (!menuDay?.meals) return "";
  return MEAL_TYPES.map((type) => {
    const list = Array.isArray(menuDay.meals[type]) ? menuDay.meals[type] : [];
    const items = list
      .map((entry) => `${entry?.id || ""}:${cleanDishName(entry?.dish)}:${normalizeType(entry?.type)}`)
      .join(",");
    return `${type}=[${items}]`;
  }).join("|");
}

/**
 * Reconcile today's plan when the mess menu is edited, renamed, or replaced.
 * - If a planned dish in today's plan was renamed/edited (same ID), updates it automatically.
 * - If a planned dish was removed or its type became disallowed, replaces it with a safe
 *   dish from the same meal's menu when available (or removes it if none).
 * - If the menu changed without affecting any currently planned dish, leaves today's plan
 *   untouched and returns `shouldOfferPlanAgain: true`.
 * @param {{
 *   todayPlan: object | null,
 *   prevMenu?: object | null,
 *   nextMenu?: object | null,
 *   todayKey?: string,
 *   prefs?: { diet?: string, allergies?: string[], dislikes?: string[] },
 *   targets?: { kcal?: number } | null
 * }} params
 */
export function reconcileTodayPlanWithMenuChange({
  todayPlan = null,
  prevMenu = null,
  nextMenu = null,
  todayKey = getLogicalDayKey(new Date()),
  prefs = {},
  targets = null
} = {}) {
  if (!todayPlan || typeof todayPlan !== "object" || !todayPlan.meals) {
    return {
      plan: todayPlan || null,
      changed: false,
      updatedDishes: [],
      shouldOfferPlanAgain: false
    };
  }

  const prevDay = findMenuDayInMenu(prevMenu, todayKey);
  const nextDay = findMenuDayInMenu(nextMenu, todayKey);
  const menuChanged = serializeMenuDayDishes(prevDay) !== serializeMenuDayDishes(nextDay);

  if (!nextDay?.meals) {
    return {
      plan: todayPlan,
      changed: false,
      updatedDishes: [],
      shouldOfferPlanAgain: menuChanged
    };
  }

  const safePrefs = {
    diet: normalizeDietPreference(prefs?.diet || "nonveg"),
    allergies: normalizeAllergies(prefs?.allergies || []),
    dislikes: normalizeDislikes(prefs?.dislikes || [])
  };

  const nextMeals = {};
  const nextMealTotals = {};
  const updatedDishes = [];
  let changed = false;
  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;

  for (const mealType of MEAL_TYPES) {
    const plannedItems = Array.isArray(todayPlan.meals?.[mealType])
      ? todayPlan.meals[mealType]
      : [];
    const prevEntries = Array.isArray(prevDay?.meals?.[mealType])
      ? prevDay.meals[mealType]
      : [];
    const nextEntries = Array.isArray(nextDay?.meals?.[mealType])
      ? nextDay.meals[mealType]
      : [];

    const prevByClean = new Map();
    for (const entry of prevEntries) {
      const c = cleanDishName(entry?.dish);
      if (c && !prevByClean.has(c)) prevByClean.set(c, entry);
    }
    const nextById = new Map();
    const nextByClean = new Map();
    for (const entry of nextEntries) {
      if (entry?.id) nextById.set(entry.id, entry);
      const c = cleanDishName(entry?.dish);
      if (c && !nextByClean.has(c)) nextByClean.set(c, entry);
    }

    const usedKeys = new Set();
    const kept = [];
    const pendingRemovals = [];

    for (const item of plannedItems) {
      const itemName =
        typeof item?.dish === "string" ? item.dish : item?.name || "";
      const itemClean = cleanDishName(itemName);
      if (!itemClean) continue;

      const stillPresent = nextByClean.get(itemClean);
      if (stillPresent) {
        const allowedNow = isDishAllowedForPreferences(stillPresent.dish || itemName, {
          ...safePrefs,
          dishType: stillPresent.type
        });
        if (allowedNow) {
          kept.push(item);
          usedKeys.add(itemClean);
          usedKeys.add(getCanonicalDishKey(itemName));
          continue;
        }
        // Dish type changed to disallowed
        pendingRemovals.push({ item, itemName });
        changed = true;
        continue;
      }

      // Check whether the dish was renamed in place (same ID)
      const prevMatch = prevByClean.get(itemClean);
      const renamedEntry = prevMatch?.id ? nextById.get(prevMatch.id) : null;
      if (renamedEntry && renamedEntry.dish) {
        const allowedRenamed = isDishAllowedForPreferences(renamedEntry.dish, {
          ...safePrefs,
          dishType: renamedEntry.type
        });
        if (allowedRenamed) {
          const rebuilt = buildPlanItemFromMenuEntry(renamedEntry, item);
          if (rebuilt) {
            kept.push(rebuilt);
            usedKeys.add(cleanDishName(rebuilt.dish));
            usedKeys.add(getCanonicalDishKey(rebuilt.dish));
            updatedDishes.push({
              mealType,
              kind: "renamed",
              from: itemName,
              to: rebuilt.dish
            });
            changed = true;
            continue;
          }
        }
        pendingRemovals.push({ item, itemName });
        changed = true;
        continue;
      }

      // Dish was removed from this meal's menu
      pendingRemovals.push({ item, itemName });
      changed = true;
    }

    for (const removed of pendingRemovals) {
      const replacement = findSafeReplacementFromMenu(
        nextEntries,
        usedKeys,
        safePrefs,
        removed.item
      );
      if (replacement) {
        kept.push(replacement.built);
        usedKeys.add(replacement.cleaned);
        usedKeys.add(replacement.canonical);
        updatedDishes.push({
          mealType,
          kind: "replaced",
          from: removed.itemName,
          to: replacement.built.dish
        });
      } else {
        updatedDishes.push({
          mealType,
          kind: "removed",
          from: removed.itemName,
          to: null
        });
      }
    }

    nextMeals[mealType] = kept;
    const slotTotals = computePlanSlotTotals(kept);
    nextMealTotals[mealType] = slotTotals;
    totalKcal += slotTotals.kcal;
    totalProtein += slotTotals.protein;
    totalCarbs += slotTotals.carbs;
    totalFat += slotTotals.fat;
  }

  if (!changed) {
    return {
      plan: todayPlan,
      changed: false,
      updatedDishes: [],
      shouldOfferPlanAgain: menuChanged
    };
  }

  const targetKcal = Number(targets?.kcal || todayPlan.targets?.kcal) || 0;
  const nextTotals = {
    kcal: Math.round(totalKcal),
    protein: round1(totalProtein),
    carbs: round1(totalCarbs),
    fat: round1(totalFat)
  };
  const offTarget =
    targetKcal > 0 ? Math.abs(nextTotals.kcal - targetKcal) / targetKcal > 0.1 : false;

  const nextPlan = {
    ...todayPlan,
    meals: nextMeals,
    mealTotals: nextMealTotals,
    totals: nextTotals,
    offTarget,
    updatedAt: Date.now()
  };

  return {
    plan: nextPlan,
    changed: true,
    updatedDishes,
    shouldOfferPlanAgain: false
  };
}
