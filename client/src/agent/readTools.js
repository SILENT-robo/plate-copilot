import {
  cleanDishName,
  getDishAllergenInfo,
  isDishAllowedForPreferences,
  matchesUserDislike
} from "../lib/allergens.js";
import {
  getLogicalDayKey,
  getWeekdayName,
  MEAL_TYPES,
  parseDayKey,
  shiftDayKey
} from "../lib/dayBoundary.js";
import { extractDayMentionsFromText } from "../lib/dayTextParser.js";
import { formatDishName } from "../lib/dishFormat.js";
import { calculateMealTotals, computeMacroSummary } from "../lib/nutrition.js";
import { computeDishNutrition, formatPortionAmount, lookupDishPortion, round1 } from "../lib/portions.js";
import { formatWaterTotal, getWaterForDay, getWaterGoalForDay, WATER_GLASS_ML } from "../lib/water.js";
import { findDishSpec } from "../../../data/dishesTable.js";
import { matchDish } from "../../../data/dishMatch.js";
import { DISH_ROWS } from "../../../data/dishesTable.js";

/**
 * Private user fields that phone-local read tools must NEVER expose to the model.
 * Asking for any of these returns `{ blocked: true, openPage: 'you' | 'allergies' }`.
 */
export const BLOCKED_PRIVATE_FIELDS = Object.freeze(
  new Set([
    "weight",
    "weightkg",
    "height",
    "heightcm",
    "age",
    "sex",
    "gender",
    "bmi",
    "name",
    "displayname",
    "email",
    "phone",
    "password",
    "token",
    "apikey",
    "allergy",
    "allergies"
  ])
);

const ALLERGY_FIELD_RE = /\b(allerg(?:y|ies|ic)|intoleran)/i;
const ONION_RE = /\b(onion|onions|pyaz|pyaaz|pyaaza|do\s+pyaza|kanda|shallot)\b|प्याज|प्याज़/i;
const GARLIC_RE = /\b(garlic|lahsun|lehsun|lasoon)\b|लहसुन/i;
const NONVEG_RE = /\b(chicken|murgh|mutton|lamb|goat|pork|beef|meat|keema|fish|machli|machhli|macchi|prawn|prawns|shrimp|crab|lobster|jhinga|shellfish|seafood)\b/i;

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MAX_RETURN_DISHES = 20;

export function resolveReadDayKey(rawDay, todayKey) {
  const fallback = todayKey || getLogicalDayKey(new Date());
  if (!rawDay) return fallback;
  const s = String(rawDay).trim().toLowerCase();
  if (!s || s === "today" || s === "tonight" || s === "aaj" || s === "aaj raat" || s === "आज" || s === "आज रात") return fallback;
  if (s === "tomorrow" || s === "kal" || s === "कल") return shiftDayKey(fallback, 1);
  if (s === "yesterday" || s === "beeta kal" || s === "बीता कल") return shiftDayKey(fallback, -1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && parseDayKey(s)) return s;

  const wdMatch = /(?:(last|next|this)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(s);
  if (wdMatch) {
    const mod = wdMatch[1] || "";
    const targetIdx = WEEKDAYS.indexOf(wdMatch[2]);
    const todayIdx = WEEKDAYS.indexOf(getWeekdayName(fallback));
    if (targetIdx !== -1 && todayIdx !== -1) {
      let delta = targetIdx - todayIdx;
      if (mod === "last") {
        if (delta >= 0) delta -= 7;
      } else if (mod === "next") {
        if (delta <= 0) delta += 7;
      } else if (delta < 0) {
        delta += 7;
      }
      return shiftDayKey(fallback, delta);
    }
  }
  return fallback;
}

function resolveEffectiveReadDayKey(args = {}, options = {}, appState = {}) {
  const todayKey = options.todayKey || appState?.todayKey || getLogicalDayKey(options.now || new Date());
  const transcript = typeof options.transcript === "string" ? options.transcript.trim() : "";
  if (transcript) {
    const screenDayKey = options.screenDayKey || appState?.screenDayKey || todayKey;
    const mentions = extractDayMentionsFromText(transcript, todayKey);
    if (mentions.length === 0) return screenDayKey;
    if (mentions.length === 1) return mentions[0].dayKey;
    const modelKey = args.day || args.dayKey ? resolveReadDayKey(args.day || args.dayKey, todayKey) : null;
    if (modelKey && mentions.some((m) => m.dayKey === modelKey)) return modelKey;
    return mentions[0].dayKey;
  }
  return resolveReadDayKey(args.day || args.dayKey, todayKey);
}

function getMealDayKey(meal) {
  if (!meal || typeof meal !== "object") return "";
  if (typeof meal.dayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(meal.dayKey.trim())) {
    return meal.dayKey.trim();
  }
  if (typeof meal.timestamp === "number" && Number.isFinite(meal.timestamp)) {
    return getLogicalDayKey(meal.timestamp);
  }
  return "";
}

function getPrefsFromState(appState = {}) {
  const prefs = appState?.preferences && typeof appState.preferences === "object" ? appState.preferences : {};
  const profile = appState?.profile && typeof appState.profile === "object" ? appState.profile : {};
  const allergies = Array.isArray(prefs.allergies)
    ? prefs.allergies
    : Array.isArray(appState?.allergies)
      ? appState.allergies
      : [];
  const dislikes = Array.isArray(prefs.dislikes)
    ? prefs.dislikes
    : Array.isArray(appState?.dislikes)
      ? appState.dislikes
      : [];
  const diet = profile.diet || appState?.diet || "nonveg";
  return { allergies, dislikes, diet };
}

function matchesExtraExclude(dishName, extraExcludes = []) {
  if (!Array.isArray(extraExcludes) || extraExcludes.length === 0) return false;
  const cleaned = cleanDishName(dishName);
  if (!cleaned) return false;
  for (const rawExcl of extraExcludes) {
    const token = cleanDishName(String(rawExcl || ""));
    if (!token) continue;
    if (token === "onion" || token === "pyaz" || token === "pyaaz") {
      if (ONION_RE.test(dishName) || /\b(do\s+pyaza|bhindi\s+do\s+pyaza|paneer\s+do\s+pyaza|chole|rajma|pav\s+bhaji|bhel|sambar|kadai)\b/i.test(cleaned)) {
        // Explicit onion dish or common onion-base gravy; keep plain foods like steamed rice, curd, fruit, roti safe
        if (ONION_RE.test(dishName) || /\b(chole|rajma|kadai|do\s+pyaza)\b/i.test(cleaned)) {
          return true;
        }
      }
      continue;
    }
    if (token === "garlic" || token === "lahsun" || token === "lehsun") {
      if (GARLIC_RE.test(dishName)) return true;
      continue;
    }
    if (cleaned === token || cleaned.includes(token)) return true;
  }
  return false;
}

/**
 * Post-filter any offered/suggested food items against local allergies, dislikes,
 * strict diet (`egg` NEVER allows chicken/nonveg; `veg` blocks egg & nonveg),
 * and any extra request exclusions (e.g. `["onion", "garlic"]`, `["paneer"]`).
 */
export function filterFoodItemsForUser(items = [], appState = {}, extraExcludes = []) {
  if (!Array.isArray(items)) return { items: [], filteredOutCount: 0 };
  const { allergies, dislikes, diet } = getPrefsFromState(appState);
  const menu = appState?.menu || null;
  const canteen = appState?.canteen || appState?.canteenItems || null;
  const kept = [];
  let filteredOutCount = 0;

  for (const entry of items) {
    const rawName = typeof entry === "string" ? entry : entry?.dish || entry?.name || entry?.item || "";
    const dishType = typeof entry === "object" && entry ? entry.type : undefined;
    if (!rawName) continue;

    // Unified diet + dislike check (also handles mislabeled types and egg vs chicken/nonveg)
    if (!isDishAllowedForPreferences(rawName, { diet, allergies: [], dislikes, dishType })) {
      filteredOutCount += 1;
      continue;
    }
    if (diet === "egg" && NONVEG_RE.test(rawName)) {
      filteredOutCount += 1;
      continue;
    }
    if (Array.isArray(allergies) && allergies.length > 0) {
      const info = getDishAllergenInfo(rawName, allergies);
      if (info.matchedAllergens.length > 0) {
        filteredOutCount += 1;
        continue;
      }
      if (info.isUnknownIngredients) {
        const spec = findDishSpec(rawName);
        if (!spec || spec.allergensKnown === false) {
          filteredOutCount += 1;
          continue;
        }
        const specAllergens = Array.isArray(spec.allergens) ? spec.allergens : [];
        if (allergies.some((a) => specAllergens.includes(String(a || "").toLowerCase()))) {
          filteredOutCount += 1;
          continue;
        }
      }
    }
    if (matchesExtraExclude(rawName, extraExcludes)) {
      filteredOutCount += 1;
      continue;
    }
    kept.push(entry);
  }

  return { items: kept, filteredOutCount };
}

function findMenuDayEntry(menu, dayKey) {
  if (!menu || !Array.isArray(menu.days) || !dayKey) return null;
  const weekday = getWeekdayName(dayKey);
  const exact = menu.days.find((d) => String(d?.day || d?.weekday || d?.name || "").trim().toLowerCase() === weekday || d?.dateKey === dayKey);
  if (exact) return exact;
  return menu.days.find((d) => String(d?.day || "").trim().toLowerCase() === "any") || null;
}

function summarizeMealsForDay(allMeals, dayKey) {
  const dayMeals = (Array.isArray(allMeals) ? allMeals : []).filter(
    (m) => m && typeof m === "object" && getMealDayKey(m) === dayKey
  );
  const allItems = dayMeals.flatMap((m) => (Array.isArray(m.items) ? m.items : []));
  const mt = calculateMealTotals(allItems);
  return {
    dayMeals,
    totals: {
      kcal: mt.kcal,
      protein: mt.protein,
      carbs: mt.carbs,
      fat: mt.fat,
      missingCarbsCount: mt.missingCarbsCount,
      missingFatCount: mt.missingFatCount,
      missingCarbsAndFatCount: mt.missingCarbsAndFatCount,
      missingMacrosNotice: mt.missingMacrosNotice
    }
  };
}

function summarizeWeekWindow(allMeals, waterByDate, endDayKey) {
  const days = [];
  let loggedDaysCount = 0;
  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;
  let waterDaysCount = 0;
  let totalWaterMl = 0;

  for (let offset = 6; offset >= 0; offset -= 1) {
    const dk = shiftDayKey(endDayKey, -offset);
    const { dayMeals, totals } = summarizeMealsForDay(allMeals, dk);
    const waterMl = getWaterForDay(waterByDate, dk);
    const hasLogs = dayMeals.length > 0;
    if (hasLogs) {
      loggedDaysCount += 1;
      totalKcal += totals.kcal;
      totalProtein += totals.protein;
      totalCarbs += totals.carbs;
      totalFat += totals.fat;
    }
    if (waterMl > 0) {
      waterDaysCount += 1;
      totalWaterMl += waterMl;
    }
    days.push({
      dayKey: dk,
      weekday: getWeekdayName(dk),
      hasLogs,
      mealCount: dayMeals.length,
      kcal: totals.kcal,
      protein: totals.protein,
      carbs: totals.carbs,
      fat: totals.fat,
      waterMl,
      ...(totals.missingMacrosNotice ? { missingMacrosNotice: totals.missingMacrosNotice } : {})
    });
  }

  return {
    startKey: shiftDayKey(endDayKey, -6),
    endKey: endDayKey,
    loggedDaysCount,
    totalKcal: Math.round(totalKcal),
    totalProtein: Math.round(totalProtein),
    totalCarbs: Math.round(totalCarbs),
    totalFat: Math.round(totalFat),
    avgKcal: loggedDaysCount > 0 ? Math.round(totalKcal / loggedDaysCount) : 0,
    avgProtein: loggedDaysCount > 0 ? Math.round(totalProtein / loggedDaysCount) : 0,
    avgCarbs: loggedDaysCount > 0 ? Math.round(totalCarbs / loggedDaysCount) : 0,
    avgFat: loggedDaysCount > 0 ? Math.round(totalFat / loggedDaysCount) : 0,
    avgWaterMl: waterDaysCount > 0 ? Math.round(totalWaterMl / waterDaysCount) : 0,
    days
  };
}

function checkPrivateFieldRequest(name, args) {
  const loweredName = String(name || "").trim().toLowerCase().replace(/^get_/, "");
  if (BLOCKED_PRIVATE_FIELDS.has(loweredName) || ALLERGY_FIELD_RE.test(loweredName)) {
    return {
      blocked: true,
      openPage: ALLERGY_FIELD_RE.test(loweredName) ? "allergies" : "you"
    };
  }
  const rawField = String(args?.field || args?.topic || args?.metric || "").trim().toLowerCase();
  if (rawField) {
    const cleanField = rawField.replace(/[^a-z]/g, "");
    if (BLOCKED_PRIVATE_FIELDS.has(cleanField) || ALLERGY_FIELD_RE.test(rawField)) {
      return {
        blocked: true,
        openPage: ALLERGY_FIELD_RE.test(rawField) ? "allergies" : "you"
      };
    }
  }
  return null;
}

export const READ_TOOL_EXECUTORS = Object.freeze({
  get_day_meals(args = {}, appState = {}, options = {}) {
    const dayKey = resolveEffectiveReadDayKey(args, options, appState);
    const { dayMeals, totals } = summarizeMealsForDay(appState?.meals || [], dayKey);
    const mealTypeFilter = args.mealType ? String(args.mealType).trim().toLowerCase() : null;
    const filtered = mealTypeFilter
      ? dayMeals.filter((m) => m.mealType === mealTypeFilter)
      : dayMeals;
    const skippedMeals = appState?.skippedMealsByDate?.[dayKey] || {};

    return {
      dayKey,
      mealCount: filtered.length,
      meals: filtered.slice(0, 12).map((m) => {
        const items = Array.isArray(m.items) ? m.items : [];
        const mt = calculateMealTotals(items);
        return {
          id: m.id || "",
          mealType: m.mealType || "meal",
          itemCount: items.length,
          kcal: mt.kcal,
          protein: mt.protein,
          carbs: mt.carbs,
          fat: mt.fat,
          items: items.slice(0, 12).map((it) => ({
            dish: formatDishName(it.dish || it.item || it.name || ""),
            portion: formatPortionAmount(it),
            kcal: Math.round(Number(it.kcal) || 0),
            protein: round1(Number(it.protein) || 0),
            carbs: it.carbs !== null && it.carbs !== undefined ? round1(Number(it.carbs) || 0) : null,
            fat: it.fat !== null && it.fat !== undefined ? round1(Number(it.fat) || 0) : null
          }))
        };
      }),
      totals,
      skippedMeals: Object.keys(skippedMeals)
    };
  },

  get_week_totals(args = {}, appState = {}, options = {}) {
    const todayKey = options.todayKey || appState?.todayKey || getLogicalDayKey(options.now || new Date());
    const weekOffset = Number.isInteger(args.weekOffset) ? Math.max(-4, Math.min(0, args.weekOffset)) : 0;
    const endKey = shiftDayKey(todayKey, weekOffset * 7);
    const waterByDate = appState?.waterByDate || {};
    const current = summarizeWeekWindow(appState?.meals || [], waterByDate, endKey);

    if (args.includePreviousWeek || args.compareWithPrevious || args.compare) {
      const prevEndKey = shiftDayKey(endKey, -7);
      const previous = summarizeWeekWindow(appState?.meals || [], waterByDate, prevEndKey);
      return {
        todayKey,
        weekOffset,
        ...current,
        previousWeek: previous,
        delta: {
          avgKcal: current.avgKcal - previous.avgKcal,
          avgProtein: current.avgProtein - previous.avgProtein,
          avgCarbs: current.avgCarbs - previous.avgCarbs,
          avgFat: current.avgFat - previous.avgFat,
          avgWaterMl: current.avgWaterMl - previous.avgWaterMl,
          loggedDays: current.loggedDaysCount - previous.loggedDaysCount
        }
      };
    }

    return {
      todayKey,
      weekOffset,
      ...current
    };
  },

  get_day_plan(args = {}, appState = {}, options = {}) {
    const dayKey = resolveEffectiveReadDayKey(args, options, appState);
    const plan = appState?.plansByDate?.[dayKey] || null;
    const skippedMeals = appState?.skippedMealsByDate?.[dayKey] || {};
    const extraExcludes = Array.isArray(args.excludeDishes) ? args.excludeDishes : [];

    if (!plan || !plan.meals) {
      return {
        dayKey,
        hasPlan: false,
        meals: { breakfast: [], lunch: [], snacks: [], dinner: [] },
        totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
        skippedMeals: Object.keys(skippedMeals)
      };
    }

    const outMeals = {};
    let filteredOutCount = 0;
    const allKeptItems = [];

    for (const slot of MEAL_TYPES) {
      const rawList = Array.isArray(plan.meals[slot]) ? plan.meals[slot] : [];
      const res = filterFoodItemsForUser(rawList, appState, extraExcludes);
      filteredOutCount += res.filteredOutCount;
      const sliced = res.items.slice(0, 10);
      allKeptItems.push(...sliced);
      outMeals[slot] = sliced.map((it) => ({
        dish: formatDishName(it.dish || it.name || ""),
        quantity: it.quantity ?? 1,
        unit: it.unit || "katori",
        kcal: Math.round(Number(it.kcal) || 0),
        protein: round1(Number(it.protein) || 0),
        carbs: it.carbs !== null && it.carbs !== undefined ? round1(Number(it.carbs) || 0) : null,
        fat: it.fat !== null && it.fat !== undefined ? round1(Number(it.fat) || 0) : null
      }));
    }

    const planTotals = calculateMealTotals(allKeptItems);
    return {
      dayKey,
      hasPlan: true,
      meals: outMeals,
      totals: {
        kcal: planTotals.kcal,
        protein: planTotals.protein,
        carbs: planTotals.carbs,
        fat: planTotals.fat
      },
      filteredOutCount,
      skippedMeals: Object.keys(skippedMeals)
    };
  },

  get_day_menu(args = {}, appState = {}, options = {}) {
    const dayKey = resolveEffectiveReadDayKey(args, options, appState);
    const weekday = getWeekdayName(dayKey);
    const menuDay = findMenuDayEntry(appState?.menu, dayKey);
    const extraExcludes = Array.isArray(args.excludeDishes) ? args.excludeDishes : [];

    if (!menuDay || !menuDay.meals) {
      return {
        dayKey,
        weekday,
        hasMenu: false,
        meals: { breakfast: [], lunch: [], snacks: [], dinner: [] },
        filteredOutCount: 0
      };
    }

    const outMeals = {};
    let filteredOutCount = 0;
    for (const slot of MEAL_TYPES) {
      const rawList = Array.isArray(menuDay.meals[slot]) ? menuDay.meals[slot] : [];
      const res = filterFoodItemsForUser(rawList, appState, extraExcludes);
      filteredOutCount += res.filteredOutCount;
      outMeals[slot] = res.items
        .slice(0, MAX_RETURN_DISHES)
        .map((entry) => formatDishName(typeof entry === "string" ? entry : entry?.dish || entry?.name || ""));
    }

    return {
      dayKey,
      weekday,
      hasMenu: true,
      meals: outMeals,
      filteredOutCount
    };
  },

  get_favourites(args = {}, appState = {}) {
    const rawFavs = Array.isArray(appState?.favourites) ? appState.favourites : [];
    const mealTypeFilter = args.mealType ? String(args.mealType).trim().toLowerCase() : null;
    const onlySafe = args.onlySafe === true;
    const { allergies, dislikes, diet } = getPrefsFromState(appState);

    const out = [];
    for (const fav of rawFavs) {
      if (!fav || typeof fav !== "object") continue;
      if (mealTypeFilter && fav.mealType && fav.mealType !== mealTypeFilter) continue;
      const items = Array.isArray(fav.items) ? fav.items : [];
      const totals = calculateMealTotals(items);
      const safeCheck = filterFoodItemsForUser(items, { ...appState, preferences: { allergies, dislikes }, profile: { diet } });
      const hasConflict = safeCheck.filteredOutCount > 0;
      if (onlySafe && hasConflict) continue;
      out.push({
        id: fav.id || "",
        name: String(fav.name || "").trim(),
        mealType: fav.mealType || null,
        kcal: totals.kcal,
        protein: totals.protein,
        carbs: totals.carbs,
        fat: totals.fat,
        items: items.slice(0, 8).map((it) => formatDishName(it.dish || it.item || it.name || "")),
        ...(hasConflict ? { conflictsWithPreferences: true } : {})
      });
      if (out.length >= 20) break;
    }

    return {
      count: out.length,
      favourites: out
    };
  },

  get_water(args = {}, appState = {}, options = {}) {
    const dayKey = resolveEffectiveReadDayKey(args, options, appState);
    const waterByDate = appState?.waterByDate || {};
    const ml = getWaterForDay(waterByDate, dayKey);
    const goalMl = getWaterGoalForDay(waterByDate, dayKey);
    return {
      dayKey,
      ml,
      goalMl,
      formatted: formatWaterTotal(ml),
      glasses: Math.round((ml / WATER_GLASS_ML) * 10) / 10
    };
  },

  get_canteen_items(args = {}, appState = {}) {
    const rawItems = Array.isArray(appState?.canteen)
      ? appState.canteen
      : Array.isArray(appState?.canteen?.items)
        ? appState.canteen.items
        : Array.isArray(appState?.canteenItems)
          ? appState.canteenItems
          : [];
    const maxPrice =
      typeof args.maxPrice === "number" && Number.isFinite(args.maxPrice)
        ? args.maxPrice
        : typeof args.budgetRupees === "number" && Number.isFinite(args.budgetRupees)
          ? args.budgetRupees
          : null;
    const extraExcludes = Array.isArray(args.excludeDishes) ? args.excludeDishes : [];

    const filtered = filterFoodItemsForUser(rawItems, appState, extraExcludes);
    const items = filtered.items
      .filter((it) => {
        if (maxPrice === null) return true;
        return typeof it.priceRupees === "number" && Number.isFinite(it.priceRupees) && it.priceRupees <= maxPrice;
      })
      .sort((a, b) => (Number(a.priceRupees) || 9999) - (Number(b.priceRupees) || 9999))
      .slice(0, MAX_RETURN_DISHES)
      .map((it) => ({
        name: formatDishName(it.name || it.dish || ""),
        priceRupees: typeof it.priceRupees === "number" ? Math.round(it.priceRupees) : null,
        type: it.type || "unknown"
      }));

    return {
      count: items.length,
      items,
      filteredOutCount: filtered.filteredOutCount
    };
  },

  get_targets_left(args = {}, appState = {}, options = {}) {
    const dayKey = resolveEffectiveReadDayKey(args, options, appState);
    const targets = appState?.targets || options.targets || null;
    const { dayMeals } = summarizeMealsForDay(appState?.meals || [], dayKey);
    const summary = computeMacroSummary({ meals: dayMeals, targets });

    // Strictly target/eaten/remaining — NEVER weight, height, age, sex, or BMI
    // Uses shared computeMacroSummary so Home, Bar, Progress, Check, Report agree!
    return {
      dayKey,
      hasTargets: summary.hasTargets,
      targetKcal: summary.target.kcal ?? 0,
      targetProtein: summary.target.protein ?? 0,
      targetCarbs: summary.target.carbs ?? 0,
      targetFat: summary.target.fat ?? 0,
      eatenKcal: summary.eaten.kcal,
      eatenProtein: summary.eaten.protein,
      eatenCarbs: summary.eaten.carbs,
      eatenFat: summary.eaten.fat,
      leftKcal: summary.left.kcal ?? 0,
      leftProtein: summary.left.protein ?? 0,
      leftCarbs: summary.left.carbs ?? 0,
      leftFat: summary.left.fat ?? 0,
      proteinLeft: summary.left.protein ?? 0,
      carbsLeft: summary.left.carbs ?? 0,
      fatLeft: summary.left.fat ?? 0,
      over: summary.over,
      missingMacrosNotice: summary.missingMacrosNotice
    };
  },

  get_dish_nutrition(args = {}, appState = {}) {
    const rawName = String(args.dish || args.name || args.query || "").trim();
    if (!rawName) {
      return { found: false, dish: "", isEstimate: true };
    }
    const spec = findDishSpec(rawName) || matchDish(rawName, DISH_ROWS);
    const portionSpec = spec || lookupDishPortion(rawName);
    const qty =
      typeof args.quantity === "number" && Number.isFinite(args.quantity) && args.quantity > 0
        ? Math.min(20, args.quantity)
        : 1;
    const unit = args.unit ? String(args.unit).trim().toLowerCase() : portionSpec?.unit || "katori";

    if (!portionSpec) {
      return {
        found: false,
        dish: formatDishName(rawName),
        quantity: qty,
        unit,
        isEstimate: true
      };
    }

    const allergensKnown = portionSpec.allergensKnown !== false;
    const displayDish = allergensKnown ? (portionSpec.dish || rawName) : rawName;
    const computed = computeDishNutrition(portionSpec.dish || rawName, qty, unit, portionSpec.per100g || null);
    const { allergies, dislikes, diet } = getPrefsFromState(appState);
    const allowedForDiet = isDishAllowedForPreferences(rawName, {
      diet,
      allergies: [],
      dislikes: []
    });
    const allergenInfo = getDishAllergenInfo(rawName, allergies);
    const disliked = matchesUserDislike(rawName, dislikes);

    return {
      found: true,
      dish: formatDishName(displayDish),
      quantity: qty,
      unit,
      grams: Math.round(computed.grams || portionSpec.gramsPerUnit || 150),
      kcal: Math.round(computed.kcal || 0),
      protein: round1(computed.protein || 0),
      carbs: round1(computed.carbs || 0),
      fat: round1(computed.fat || 0),
      per100g: portionSpec.per100g ? { ...portionSpec.per100g } : null,
      allergens: allergensKnown ? [...(portionSpec.allergens || [])] : [],
      allergensKnown,
      allowedForDiet,
      conflictsWithPreferences:
        !allowedForDiet ||
        disliked ||
        allergenInfo.matchedAllergens.length > 0 ||
        allergenInfo.isUnknownIngredients,
      isEstimate: true
    };
  },

  get_saved_products(args = {}, appState = {}) {
    const rawList = Array.isArray(appState?.rememberedProducts)
      ? appState.rememberedProducts
      : Array.isArray(appState?.savedProducts)
        ? appState.savedProducts
        : [];
    const query = String(args?.query || "").trim().toLowerCase();
    const out = [];
    for (const p of rawList) {
      if (!p || typeof p !== "object") continue;
      const name = String(p.displayName || p.name || "").trim();
      const brand = String(p.brand || "").trim();
      const category = String(p.category || "").trim();
      if (!name && !brand) continue;
      if (query) {
        const hay = `${name} ${brand} ${category}`.toLowerCase();
        if (!hay.includes(query)) continue;
      }
      out.push({
        id: String(p.id || "").trim(),
        name: name || brand,
        ...(brand ? { brand } : {}),
        ...(p.unit ? { unit: String(p.unit).trim() } : {}),
        ...(Number.isFinite(p.gramsPerUnit) ? { gramsPerUnit: Number(p.gramsPerUnit) } : {}),
        ...(Number.isFinite(p.packGrams) ? { packGrams: Number(p.packGrams) } : {}),
        ...(Array.isArray(p.packSizesG) ? { packSizesG: p.packSizesG.filter((n) => Number.isFinite(n)).slice(0, 6) } : {}),
        ...(category ? { category } : {}),
        ...(p.nutritionSource ? { nutritionSource: String(p.nutritionSource).trim() } : {}),
        allergensKnown: p.allergensKnown !== false
      });
      if (out.length >= MAX_RETURN_DISHES) break;
    }
    return {
      count: out.length,
      products: out
    };
  }
});

/**
 * Execute a phone-local read tool safely.
 * Strictly blocks any attempt to read weight, height, age, sex, name, email, or allergies.
 *
 * @param {string} name
 * @param {object} [args]
 * @param {object} [appState]
 * @param {{ todayKey?: string, now?: Date | number | string, targets?: object | null }} [options]
 */
export function executeReadTool(nameOrCall, args = {}, appState = {}, options = {}) {
  let name = nameOrCall;
  let actualArgs = args;
  let actualState = appState;
  let actualOptions = options;
  if (nameOrCall && typeof nameOrCall === "object" && typeof nameOrCall.name === "string") {
    name = nameOrCall.name;
    actualArgs = nameOrCall.args || {};
    actualState = args || {};
    actualOptions = appState || {};
    const out = executeReadTool(name, actualArgs, actualState, actualOptions);
    return { name, result: out };
  }
  const blocked = checkPrivateFieldRequest(name, actualArgs);
  if (blocked) {
    return blocked;
  }

  const key = String(name || "").trim();
  const executor = Object.hasOwn(READ_TOOL_EXECUTORS, key) ? READ_TOOL_EXECUTORS[key] : null;
  if (!executor) {
    return {
      error: `Unknown read tool "${key}".`
    };
  }

  return executor(actualArgs && typeof actualArgs === "object" ? actualArgs : {}, actualState || {}, actualOptions || {});
}
