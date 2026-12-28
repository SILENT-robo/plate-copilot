import {
  cleanDishName,
  getAllergenLabel,
  getDishAllergenInfo,
  matchesUserDislike,
  normalizeAllergies
} from "../lib/allergens.js";
import { getCurrentMealType, getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { isDishAllowedForDiet } from "../lib/dietFilter.js";
import {
  formatAllergenDishesLabel,
  formatAllergenModifier,
  formatDishName,
  formatNumberUnit
} from "../lib/dishFormat.js";
import {
  calculateMealTotals,
  computeMacroSummary,
  formatAllFourMacrosLine,
  formatMacroLine,
  formatNumber
} from "../lib/nutrition.js";
import {
  classifyPortionType,
  computeDishNutrition,
  CUP_GRAMS,
  formatFractionNumber,
  formatStoryPortion,
  getMaxPerMeal,
  GLASS_GRAMS,
  HANDFUL_GRAMS,
  KATORI_GRAMS,
  lookupDishPortion,
  MEAL_MAX_SHARE,
  normalizeUnitString,
  round1,
  TBSP_GRAMS
} from "../lib/portions.js";
import { isCondimentDishName, repairPlanJoinedDishes } from "../../../data/dishMatch.js";
import {
  clampItemToMealLimit,
  computeMacrosForGrams,
  getGramsPerUnit,
  getMaxMealGrams,
  getMinUnitQty,
  getUnitStep,
  isSmallAmountAllowedDish,
  isWholeStepUnit,
  normalizeItemUnitAndAmount,
  normalizePortionUnit,
  repairImpossibleItemAmount
} from "../../../data/portionLimits.js";

export const ATE_OUTSIDE_CHOICES = Object.freeze([
  "Maggi",
  "Egg roll",
  "Samosa",
  "Vada pav",
  "Dosa",
  "Biryani",
  "Momos",
  "Pizza slice",
  "Burger",
  "Chai and biscuits",
  "Cold drink",
  "Ice cream"
]);

/**
 * Return Ate Outside choices with user's recent outside items first,
 * followed by the 12 default choices (deduplicated case-insensitively).
 * Inlined here so Home does not pull brandFollowUp.js into the first-screen bundle.
 * @param {Array<string | { name?: string, label?: string, dish?: string, item?: string }>} [recentOutsideFoods]
 * @returns {string[]}
 */
export function getAteOutsideChoices(recentOutsideFoods = []) {
  const seen = new Set();
  const out = [];

  const push = (raw) => {
    const label =
      typeof raw === "string"
        ? raw.trim()
        : String(raw?.label || raw?.name || raw?.dish || raw?.item || "").trim();
    if (!label) return;
    const key = cleanDishName(label);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(label);
  };

  if (Array.isArray(recentOutsideFoods)) {
    for (const entry of recentOutsideFoods) push(entry);
  }
  for (const fallback of ATE_OUTSIDE_CHOICES) push(fallback);
  return out;
}

export const STAPLE_CARB_RE = /\b(chapati|roti|phulka|fulka|puri|poori|paratha|naan|kulcha|bhakri|bhatura|rice|chawal|pulao|biryani|khichdi|bread|toast|pav)\b/i;
export const PROTEIN_CORE_RE = /\b(paneer|egg|anda|omelette|chicken|murgh|fish|machli|soya|nutrela|dal|daal|rajma|chole|chana|curd|dahi|raita|milk|lassi|sprouts|besan)\b/i;

export function getDishName(entry) {
  if (!entry) return "";
  if (typeof entry === "string") return entry.trim();
  return String(entry.dish || entry.item || entry.name || "").trim();
}

export const DEVANAGARI_RE = /[\u0900-\u097F]/;

export function applyNbspToUnits(text) {
  if (typeof text !== "string" || !text) return "";
  return text.replace(
    /(\d|[½¼¾])\s+(katori|cups?|glass(?:es)?|tbsp|tablespoons?|tsp|teaspoons?|handfuls?|packets?|small\s+packets?|bottles?|cans?|bars?|scoops?|plates?|bowls?|g|kcal|litres?|ml|pieces?|slices?)\b/gi,
    "$1\u00A0$2"
  );
}

function formatAllergenNameForList(rawName, isFirst) {
  const formatted = formatDishName(rawName);
  if (isFirst || DEVANAGARI_RE.test(formatted)) return formatted;
  return formatted.toLowerCase();
}

export function getNumericQuantity(item) {
  if (!item || typeof item !== "object") return 1;
  const unit = normalizeUnit(
    item.unit ||
      lookupDishPortion(getDishName(item))?.unit ||
      (item.portionType === "grams" ? "grams" : "")
  );
  if (unit === "grams" || unit === "ml") {
    if (typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0) {
      return Math.round(item.grams);
    }
    if (typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0) {
      return Math.round(item.quantity);
    }
    return 1;
  }
  if (typeof item.quantity === "number" && Number.isFinite(item.quantity)) {
    return item.quantity;
  }
  if (isWholeUnit(unit) && typeof item.count === "number" && Number.isFinite(item.count)) {
    return item.count;
  }
  if (typeof item.grams === "number" && Number.isFinite(item.grams)) {
    const denom = getGramsPerUnit(getDishName(item), unit, item);
    if (denom > 0) return round1(item.grams / denom);
  }
  return typeof item.count === "number" && Number.isFinite(item.count) ? item.count : 1;
}

export function normalizeUnit(rawUnit) {
  return normalizePortionUnit(rawUnit) || normalizeUnitString(rawUnit) || "katori";
}

export function isWholeUnit(unit) {
  return isWholeStepUnit(unit);
}

export function getMinUnit(unit) {
  return getMinUnitQty(unit);
}

export function getStepUnit(unit) {
  return getUnitStep(unit);
}

export function scalePlanItem(item, nextQty) {
  const name = getDishName(item);
  const unit = normalizeUnit(item.unit || lookupDishPortion(name)?.unit);
  if (unit === "grams" || unit === "ml") {
    const nextGrams = Math.max(1, Math.round(nextQty));
    const macros = computeMacrosForGrams(item, nextGrams);
    return {
      ...item,
      dish: item.dish || name,
      item: item.item || name,
      unit,
      quantity: nextGrams,
      count: 1,
      grams: nextGrams,
      kcal: macros.kcal,
      protein: macros.protein,
      carbs: macros.carbs,
      fat: macros.fat,
      per100g: item.per100g || macros.per100g,
      nutritionSource: item.nutritionSource || (lookupDishPortion(name) ? "typical-value" : "gemini-estimate")
    };
  }
  const safeQty = round1(Math.max(0, nextQty));
  const computed = computeDishNutrition(name, safeQty, unit, item.per100g || null);

  return {
    ...item,
    dish: item.dish || name,
    item: item.item || name,
    unit: computed.unit,
    quantity: computed.quantity,
    count: isWholeUnit(computed.unit) ? Math.round(computed.quantity) : 1,
    grams: computed.grams,
    kcal: computed.kcal,
    protein: computed.protein,
    carbs: computed.carbs,
    fat: computed.fat,
    per100g: computed.per100g || item.per100g || null,
    nutritionSource: item.nutritionSource || computed.nutritionSource
  };
}

function sumMealTotals(items = []) {
  return calculateMealTotals(items);
}

function selectOverCapReducerIndex(items) {
  let bestIdx = -1;
  let bestScore = -Infinity;

  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    const name = getDishName(it);
    const unit = normalizeUnit(it.unit || lookupDishPortion(name)?.unit);
    const qty = getNumericQuantity(it);
    const minQty = getMinUnit(unit);
    const step = getStepUnit(unit);
    if (round1(qty - step) < minQty - 1e-4) continue;

    const isStaple = STAPLE_CARB_RE.test(name);
    const isProtein = PROTEIN_CORE_RE.test(name);
    const kcal = Number(it.kcal) || 0;
    const protein = Number(it.protein) || 0;
    const density = kcal > 0 ? protein / kcal : 0;

    let score = 0;
    if (isStaple) score += 60;
    if (!isProtein) score += 30;
    score -= density * 100;
    score += kcal * 0.05;
    score += qty * 5;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

/**
 * Validate and clamp a saved plan against per-dish `max_per_meal` and per-meal
 * `MEAL_MAX_SHARE[mealType] * dailyTargetKcal` caps.
 *
 * Example: rice saved at 2.5 katori -> clamped cleanly to 2 katori with
 * recomputed grams, nutrition, mealTotals, and totals.
 *
 * @param {object | null | undefined} plan
 * @param {number} [dailyTargetKcal=0]
 * @returns {{ plan: object | null, changed: boolean, needsRegenerate: boolean }}
 */
export function enforcePlanLimits(plan, dailyTargetKcal = 0) {
  if (!plan || typeof plan !== "object" || !plan.meals || typeof plan.meals !== "object") {
    return { plan: plan ?? null, changed: false, needsRegenerate: false };
  }

  const repairedPlan = repairPlanJoinedDishes(plan);
  let changed = repairedPlan !== plan;
  const workingPlan = repairedPlan || plan;

  const hasTargetCap = typeof dailyTargetKcal === "number" && Number.isFinite(dailyTargetKcal) && dailyTargetKcal > 0;
  let needsRegenerate = false;
  const nextMeals = { ...workingPlan.meals };
  const nextMealTotals = { ...(workingPlan.mealTotals && typeof workingPlan.mealTotals === "object" ? workingPlan.mealTotals : {}) };

  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;

  for (const mealType of MEAL_TYPES) {
    const rawList = Array.isArray(workingPlan.meals[mealType]) ? workingPlan.meals[mealType] : [];
    const working = rawList.map((rawItem) => {
      if (!rawItem || typeof rawItem !== "object") return rawItem;
      const name = getDishName(rawItem);
      if (!name) return rawItem;

      // Step 0: repair impossible < 5 g amounts on non-small dishes
      const repairRes = repairImpossibleItemAmount(rawItem, { isMealItem: false });
      let item = repairRes.item;
      if (repairRes.repaired) {
        changed = true;
      }

      const unitRes = normalizeItemUnitAndAmount(item, {
        isMealItem: false,
        onlyIfHasUnit: true
      });
      if (unitRes.changed) {
        changed = true;
        item = unitRes.item;
      }

      const rawUnit = normalizeUnit(item.unit || lookupDishPortion(name)?.unit);
      const isWeightUnit = rawUnit === "grams" || rawUnit === "ml";
      const isSmallAllowed = isSmallAmountAllowedDish(name);
      const unit = isCondimentDishName(name) && !isWeightUnit ? "tablespoon" : rawUnit;

      if (unit !== rawUnit) {
        changed = true;
        const qty = getNumericQuantity(item);
        const minQty = getMinUnit(unit);
        const maxGrams = getMaxMealGrams(name);
        const clamped = clampItemToMealLimit(scalePlanItem({ ...item, unit }, Math.max(minQty, qty > 0 ? qty : 1))).item;
        if (clamped.grams > maxGrams) return clampItemToMealLimit(clamped).item;
        return clamped;
      }

      // Step 1: compare grams with grams
      const clampedRes = clampItemToMealLimit(item, { isMealItem: false });
      if (clampedRes.changed) {
        changed = true;
        item = clampedRes.item;
      }

      if (!isSmallAllowed) {
        const qty = getNumericQuantity(item);
        const minQty = getMinUnit(unit);
        if (qty < minQty - 0.001) {
          changed = true;
          item = scalePlanItem(item, minQty);
        }
      }

      return item;
    });

    if (hasTargetCap && working.length > 0) {
      const share = MEAL_MAX_SHARE[mealType] ?? 0.40;
      const mealCap = Math.round(dailyTargetKcal * share);
      let guard = 0;

      while (sumMealTotals(working).kcal > mealCap && guard < 24) {
        guard += 1;
        const idx = selectOverCapReducerIndex(working);
        if (idx < 0) break;
        const target = working[idx];
        const name = getDishName(target);
        const unit = normalizeUnit(target.unit || lookupDishPortion(name)?.unit);
        const qty = getNumericQuantity(target);
        const step = getStepUnit(unit);
        working[idx] = scalePlanItem(target, round1(qty - step));
        changed = true;
      }

      if (sumMealTotals(working).kcal > mealCap) {
        needsRegenerate = true;
      }
    }

    nextMeals[mealType] = working;
    const mTotals = sumMealTotals(working);
    nextMealTotals[mealType] = mTotals;
    totalKcal += mTotals.kcal;
    totalProtein += mTotals.protein;
    totalCarbs += mTotals.carbs;
    totalFat += mTotals.fat;
  }

  if (!changed) {
    return { plan, changed: false, needsRegenerate: false };
  }

  return {
    plan: {
      ...workingPlan,
      meals: nextMeals,
      mealTotals: nextMealTotals,
      totals: {
        kcal: Math.round(totalKcal),
        protein: Math.round(totalProtein),
        carbs: Math.round(totalCarbs),
        fat: Math.round(totalFat)
      }
    },
    changed: true,
    needsRegenerate
  };
}

/**
 * Pick the initial meal tab for Home:
 * - Next unlogged meal starting from the logical meal for `now` (never wrapping back to breakfast once dinner is logged)
 * - If all 4 meals are logged or dinner is already logged, stays on "dinner"
 * @param {Array<object>} [dayMeals]
 * @param {Date | number | string} [now]
 * @returns {"breakfast" | "lunch" | "snacks" | "dinner"}
 */
export function pickInitialMealType(dayMeals = [], now = new Date()) {
  return getCurrentMealType(dayMeals, now);
}

const BREAKFAST_TEXT_RE = /\b(breakfast|nashta|naashta|subah|morning|idli|dosa|poha|upma|paratha|cornflakes|oats)\b|नाश्ते|नाश्ता|सुबह|इडली|डोसा|पोहा|उपमा/i;
const LUNCH_TEXT_RE = /\b(lunch|dopahar|afternoon)\b|दोपहर|लंच/i;
const SNACKS_TEXT_RE = /\b(snacks?|evening|shaam|sham|samosa|pakora|pakoda|chai|tea|coffee|biscuit|maggi|momos?|burger|sandwich|kachori|vada\s*pav|bhel|cutlet|fries)\b|शाम|चाय|समोसा|पकौड़ा|पकौड़ी|स्नैक्स/i;
const DINNER_TEXT_RE = /\b(dinner|raat|rat|night|supper)\b|रात|डिनर/i;

/**
 * Infer meal slot from meal words + clock (item 37).
 * Explicit meal/snack words win; otherwise uses clock hour — NEVER returns breakfast at 8 PM.
 * @param {string} text
 * @param {Date | number | string} [now]
 * @returns {"breakfast" | "lunch" | "snacks" | "dinner"}
 */
export function inferMealSlotFromTextAndClock(text = "", now = new Date(), dayMeals = []) {
  const s = String(text || "").trim();
  if (s) {
    if (BREAKFAST_TEXT_RE.test(s) && !DINNER_TEXT_RE.test(s) && !SNACKS_TEXT_RE.test(s)) {
      return "breakfast";
    }
    if (DINNER_TEXT_RE.test(s)) return "dinner";
    if (LUNCH_TEXT_RE.test(s)) return "lunch";
    if (SNACKS_TEXT_RE.test(s)) return "snacks";
  }
  return getCurrentMealType(dayMeals, now);
}

const UNACTIONABLE_KCAL_REASSURANCE_RE =
  /(?:you['’]ll\s+end\s+(?:about\s+)?)?(?:calories?\s+(?:went|ended)\s+)?[\d,]+\s*(?:kcal\s+)?(?:under|over)[^.]*?(?:that['’]s\s+fine|doesn['’]t\s+matter|no\s+worries|is\s+fine)[^.]*\.?/gi;

/**
 * Strip unactionable calorie-shortfall reassurance lines (item 25), e.g.
 * "1,308 kcal under, that's fine." or "You'll end about 730 kcal under, and that's fine for one day."
 * @param {string} text
 * @returns {string}
 */
export function stripUnactionableReassurance(text) {
  if (typeof text !== "string" || !text.trim()) return "";
  return text
    .replace(UNACTIONABLE_KCAL_REASSURANCE_RE, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Filter dishes (strings or objects) by diet, allergies (including unknown ingredients),
 * and dislikes (item 13). `diet: "egg"` never allows chicken/nonveg.
 * @param {Array<string | object>} items
 * @param {{ diet?: string, allergies?: string[], dislikes?: string[], menuDay?: object | null, menu?: object | null, canteen?: object | null }} [prefs]
 * @returns {Array<string | object>}
 */
export function filterDishesByPreferences(items = [], prefs = {}) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const diet = prefs.diet || "nonveg";
  const allergies = normalizeAllergies(prefs.allergies || []);
  const dislikes = Array.isArray(prefs.dislikes) ? prefs.dislikes : [];
  const sources = {
    menuDay: prefs.menuDay || null,
    menu: prefs.menu || null,
    canteen: prefs.canteen || null
  };

  return items.filter((entry) => {
    const name = getDishName(entry);
    if (!name) return false;
    if (entry && typeof entry === "object" && entry.type) {
      if (diet === "veg" && entry.type !== "veg") return false;
      if (diet === "egg" && entry.type !== "veg" && entry.type !== "egg") return false;
    }
    if (!isDishAllowedForDiet(name, diet, sources)) return false;
    if (matchesUserDislike(name, dislikes)) return false;
    if (allergies.length > 0) {
      const info = getDishAllergenInfo(name, allergies);
      if (info.matchedAllergens.length > 0 || info.isUnknownIngredients) return false;
    }
    return true;
  });
}

/**
 * Resolve canteen extras separately from mess meal items (item 12), filtered by prefs (item 13).
 * @param {object | null} activePlan
 * @param {string} mealType
 * @param {Array<object> | null} [explicitExtras]
 * @param {object} [prefs]
 * @returns {Array<object>}
 */
export function resolveCanteenExtrasForMeal(activePlan, mealType, explicitExtras = null, prefs = {}) {
  const rawList = Array.isArray(explicitExtras) && explicitExtras.length > 0
    ? explicitExtras
    : Array.isArray(activePlan?.canteenAddOns)
      ? activePlan.canteenAddOns.filter((addon) => addon && (!addon.meal || addon.meal === mealType))
      : [];
  const normalized = rawList
    .filter((entry) => entry && typeof entry === "object")
    .map((entry, idx) => {
      const name = getDishName(entry);
      const price =
        typeof entry.priceRupees === "number" && Number.isFinite(entry.priceRupees) && entry.priceRupees >= 0
          ? entry.priceRupees
          : null;
      return {
        ...entry,
        id: entry.id || `extra-${mealType}-${idx}-${cleanDishName(name)}`,
        name: name || "Canteen extra",
        dish: entry.dish || name || "Canteen extra",
        priceRupees: price
      };
    })
    .filter((entry) => Boolean(entry.name));
  return filterDishesByPreferences(normalized, prefs);
}

/**
 * Format label for a skipped meal entry (item 31).
 * @param {{ reason?: string } | boolean | null | undefined} skipEntry
 * @returns {string}
 */
export function formatSkipBadgeText(skipEntry) {
  if (skipEntry && typeof skipEntry === "object" && skipEntry.reason === "mess_closed") {
    return "Mess closed";
  }
  return "Skipped";
}

/**
 * Sort dishes best protein first while preserving relative order on ties.
 * @param {Array<object>} items
 * @returns {Array<object>}
 */
export function sortDishesProteinFirst(items = []) {
  return [...items]
    .map((item, idx) => ({ item, idx, protein: Number(item?.protein) || 0 }))
    .sort((a, b) => {
      if (Math.abs(b.protein - a.protein) > 0.05) {
        return b.protein - a.protein;
      }
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

const MACRO_ENTRIES = [["protein", "P"], ["carbs", "C"], ["fat", "F"]];

function formatTargetStatusLine(summary, over, compact = false, { shortPrefix = false } = {}) {
  const parts = [];
  for (const [key, abbr] of MACRO_ENTRIES) {
    const t = summary?.target?.[key] ?? null;
    if (t === null) continue;
    const val = Math.round(Number((over ? summary?.eaten : summary?.left)?.[key]) || 0);
    if (compact) {
      parts.push(`${abbr} ${over ? `${formatNumber(val)}/${formatNumber(t)}` : formatNumber(val)}\u00A0g`);
    } else {
      parts.push(
        over
          ? `${formatNumber(val)} of ${formatNumberUnit(formatNumber(t), "g")} ${key}`
          : `${formatNumberUnit(formatNumber(val), "g")} ${key}`
      );
    }
  }
  const prefix = over ? "Today" : (compact || shortPrefix ? "Left" : "Left today");
  return `${prefix}: ${parts.join(", ")}`;
}

const hasAnyMacroTarget = (s) => MACRO_ENTRIES.some(([k]) => (s?.target?.[k] ?? null) !== null);

const msgResult = (msg, extras = {}) => ({
  line1: msg,
  line1Compact: msg,
  line2: "",
  line2Short: "",
  line2Compact: "",
  missingMacrosNotice: "",
  isFuture: false,
  isOverTarget: false,
  isAdjustOrMessage: true,
  mealSummary: null,
  daySummary: null,
  ...extras
});

/**
 * Build the 2-line macro summary for Home using shared computeMacroSummary
 * (rounded once). Never uses praise or blame copy.
 */
export function buildMealMacroLines({
  mealType = "dinner",
  isLogged = false,
  mealItems = [],
  dayMeals = null,
  dayTotals = { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  targets = null,
  activeAdjust = null,
  isTomorrow = false,
  isFutureDay = false,
  futureDayLabel = "Tomorrow",
  hasMenu = true,
  tomorrowTotals = null
} = {}) {
  const cleanedAdj = activeAdjust?.kindMessage ? stripUnactionableReassurance(activeAdjust.kindMessage.trim()) : "";
  if (cleanedAdj) return msgResult(cleanedAdj);

  const mealSummary = computeMacroSummary({ items: mealItems });

  if (isTomorrow || isFutureDay) {
    const dayName = isTomorrow ? "Tomorrow" : futureDayLabel || "That day";
    const fs = tomorrowTotals ? computeMacroSummary({ totals: tomorrowTotals }) : mealSummary;
    const fe = fs.eaten;
    if (fe.kcal > 0 || fe.protein > 0 || fe.carbs > 0 || fe.fat > 0) {
      return {
        ...msgResult(formatAllFourMacrosLine(fe)),
        line1Compact: `${formatNumberUnit(formatNumber(fe.kcal), "kcal")}, ${formatMacroLine(fe, { compact: true })}`,
        missingMacrosNotice: fs.missingMacrosNotice || mealSummary.missingMacrosNotice || "",
        isFuture: true,
        isAdjustOrMessage: false,
        mealSummary: fs
      };
    }
    return msgResult(`Plan ${isTomorrow ? "tomorrow" : dayName} when you are ready.`, { isFuture: true, mealSummary: fs });
  }

  if (!hasMenu) return msgResult("Add your mess menu to see what to take.");
  if ((!Array.isArray(mealItems) || mealItems.length === 0) && !isLogged) {
    return msgResult(`${getMealLabel(mealType)} is ready when you are.`, { mealSummary });
  }

  const loggedSummary = Array.isArray(dayMeals)
    ? computeMacroSummary({ meals: dayMeals, targets })
    : computeMacroSummary({ totals: dayTotals, targets });

  // Line 2 ALWAYS reflects logged food only — identical to Your progress (buildProgressModel)
  const line2Summary = loggedSummary;
  const showLine2 = hasAnyMacroTarget(line2Summary);
  const isOverTarget = showLine2 && line2Summary.anyMacroOver;
  return {
    line1: formatMacroLine(mealSummary.eaten),
    line1Compact: formatMacroLine(mealSummary.eaten, { compact: true }),
    line2: showLine2 ? formatTargetStatusLine(line2Summary, isOverTarget, false) : "",
    line2Short: showLine2 && !isOverTarget ? formatTargetStatusLine(line2Summary, false, false, { shortPrefix: true }) : "",
    line2Compact: showLine2 ? formatTargetStatusLine(line2Summary, isOverTarget, true) : "",
    missingMacrosNotice: isLogged
      ? loggedSummary.missingMacrosNotice || mealSummary.missingMacrosNotice || ""
      : mealSummary.missingMacrosNotice || loggedSummary.missingMacrosNotice || "",
    isFuture: false,
    isOverTarget,
    isAdjustOrMessage: false,
    mealSummary,
    daySummary: line2Summary
  };
}

/**
 * Build one plain deterministic sentence for the Home screen.
 * No guilt, nothing about bodies, never from Gemini.
 */
export function buildMealSentence(params = {}) {
  const l = buildMealMacroLines(params);
  return l.line2 ? `${l.line1} ${l.line2}` : l.line1;
}

/**
 * Plain Done-screen summary sentence (actionable, all four macros, no guilt, no unactionable reassurance).
 */
export function buildDoneSummary({ dayTotals = { kcal: 0, protein: 0, carbs: 0, fat: 0 }, dayMeals = null, targets = null } = {}) {
  const summary = Array.isArray(dayMeals)
    ? computeMacroSummary({ meals: dayMeals, targets })
    : computeMacroSummary({ totals: dayTotals, targets });
  const baseLine = `${formatAllFourMacrosLine(summary.eaten)} logged.`;
  return hasAnyMacroTarget(summary)
    ? `${baseLine} ${formatTargetStatusLine(summary, summary.anyMacroOver)}.`
    : baseLine;
}

export { rebalanceMealWithAddedDish } from "./homeSwap.js";

/**
 * Format a dish row's right-side portion label for Main, Swap, Adjust, Add.
 * @param {object} item
 * @param {{ oldQty?: number, isAdded?: boolean, asTake?: boolean }} [opts]
 * @returns {string}
 */
export function formatDiffPortion(item, { oldQty, isAdded = false, asTake = false } = {}) {
  if (!item || typeof item !== "object") return "";
  if (asTake) {
    return formatStoryPortion({ ...item, asTake: true });
  }
  const explicitUnit = normalizeUnitString(item.unit);
  const specUnit = lookupDishPortion(getDishName(item))?.unit;
  const classifiedType = classifyPortionType(item);
  const fallbackUnit =
    classifiedType === "countable"
      ? "pieces"
      : classifiedType === "tbsp"
        ? "tablespoon"
        : classifiedType === "tsp"
          ? "teaspoon"
          : classifiedType === "grams"
            ? "grams"
            : classifiedType;
  const unit = normalizeUnit(explicitUnit || specUnit || fallbackUnit);
  const newQty =
    typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0
      ? item.quantity
      : unit === "grams" && typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0
        ? item.grams
        : getNumericQuantity({ ...item, unit });

  if (isAdded) {
    return `${applyNbspToUnits(formatStoryPortion({ ...item, unit, quantity: newQty }))}, added`;
  }

  if (typeof oldQty === "number" && Number.isFinite(oldQty) && Math.abs(oldQty - newQty) > 0.01) {
    if (unit === "grams") {
      return `${formatNumberUnit(Math.round(newQty), "g")}, was ${formatNumberUnit(Math.round(oldQty), "g")}`;
    }
    if (isWholeUnit(unit) && Number.isInteger(newQty) && Number.isInteger(oldQty)) {
      return `${Math.round(newQty)}, was ${Math.round(oldQty)}`;
    }
    return `${formatFractionNumber(newQty)}, was ${formatFractionNumber(oldQty)}`;
  }

  return applyNbspToUnits(formatStoryPortion({ ...item, unit, quantity: newQty }));
}

/**
 * Group menu dishes excluded due to user allergies for Allergy.html.
 * @param {Array<string | object>} menuDishes
 * @param {Array<object>} plannedItems
 * @param {Array<string>} allergies
 * @returns {{ containsRows: Array<{ label: string, reason: string }>, unknownRows: Array<{ label: string, reason: string }> }}
 */
export function classifyAllergyMenuDishes(menuDishes = [], plannedItems = [], allergies = []) {
  const normalizedAllergies = normalizeAllergies(allergies);
  if (normalizedAllergies.length === 0) {
    return { containsRows: [], unknownRows: [] };
  }

  const plannedSet = new Set(plannedItems.map((it) => cleanDishName(getDishName(it))));
  const containsByAllergen = new Map();
  const unknownNames = [];
  const seen = new Set();

  for (const raw of menuDishes) {
    const name = getDishName(raw);
    const clean = cleanDishName(name);
    if (!clean || seen.has(clean) || plannedSet.has(clean)) continue;
    seen.add(clean);

    const info = getDishAllergenInfo(name, normalizedAllergies);
    if (info.matchedAllergens.length > 0) {
      const key = info.matchedAllergens.join(",");
      if (!containsByAllergen.has(key)) {
        containsByAllergen.set(key, {
          allergens: info.matchedAllergens,
          names: []
        });
      }
      containsByAllergen.get(key).names.push(name);
    } else if (info.isUnknownIngredients) {
      unknownNames.push(name);
    }
  }

  const containsRows = [];
  for (const group of containsByAllergen.values()) {
    const names = group.names;
    const label = names
      .map((n, i) => formatAllergenNameForList(n, i === 0))
      .join(", ");
    const allergenWords = group.allergens
      .map((id) => formatAllergenModifier(id || getAllergenLabel(id)).toLowerCase())
      .join(", ");
    const verb = names.length > 1 ? "Contain" : "Contains";
    containsRows.push({
      label,
      reason: `${verb} ${allergenWords}`,
      dishesLabel: formatAllergenDishesLabel(group.allergens[0])
    });
  }

  const unknownRows = [];
  if (unknownNames.length > 0) {
    const label = unknownNames
      .map((n, i) => formatAllergenNameForList(n, i === 0))
      .join(", ");
    unknownRows.push({
      label,
      reason: "Not sure what’s in it"
    });
  }

  return { containsRows, unknownRows };
}

/**
 * Format inline dark water toast message matching Water.html:
 * "1 litre added. 2 litres today."
 * @param {{ addedMl?: number, totalMl?: number, text?: string } | null} waterToast
 * @returns {string}
 */
export function formatWaterToast(waterToast) {
  if (!waterToast || typeof waterToast !== "object") return "";
  if (typeof waterToast.text === "string" && waterToast.text.trim()) {
    return waterToast.text.trim();
  }
  const formatLitres = (ml) => {
    const litres = Math.round((Number(ml) || 0) / 100) / 10;
    return formatNumberUnit(litres, litres === 1 ? "litre" : "litres");
  };
  const added = Number(waterToast.addedMl) || 0;
  const total = Number(waterToast.totalMl) || 0;
  if (added > 0 && total > 0) {
    return `${formatLitres(added)} added. ${formatLitres(total)} today.`;
  }
  if (total > 0) {
    return `${formatLitres(total)} today.`;
  }
  return "Water added.";
}

/**
 * Build concise Add-screen primary button label matching Add.html:
 * "Boiled egg" -> "I took the eggs", "Yellow dal" -> "I took the dal".
 * @param {string} dish
 * @returns {string}
 */
export function getShortDishButtonLabel(dish) {
  const clean = String(dish || "").trim().toLowerCase();
  if (!clean) return "I took it";
  if (clean.includes("egg")) return "I took the eggs";
  const words = clean.split(/\s+/);
  if (words.length === 1) return `I took the ${words[0]}`;
  return `I took the ${words[words.length - 1]}`;
}

export const LONG_ADD_LIST_THRESHOLD = 3;

/**
 * Put the protein suggestion first on the Add screen when there are many
 * logged dishes so it is always visible above the fold and never hidden under
 * the action buttons. Short lists (<= 3 logged dishes) match Add.html order.
 * @param {Array<object>} loggedItems
 * @returns {boolean}
 */
export function shouldLeadWithAddSuggestion(loggedItems = []) {
  return Array.isArray(loggedItems) && loggedItems.length > LONG_ADD_LIST_THRESHOLD;
}

/**
 * Reorder `messItems` to match the exact displayed order of `displayedItems`
 * (matching dish names 1-to-1) so dishes with tied tray slot priorities remain
 * in the exact same wells before and after logging "I ate this".
 */
export function orderPlannedItemsForLogging(messItems = [], displayedItems = []) {
  const safeMess = Array.isArray(messItems) ? messItems.filter(Boolean) : [];
  const safeDisplayed = Array.isArray(displayedItems) ? displayedItems.filter(Boolean) : [];
  if (safeDisplayed.length === 0) {
    return sortDishesProteinFirst(safeMess);
  }
  const pool = [...safeMess];
  const ordered = [];
  for (const disp of safeDisplayed) {
    const key = cleanDishName(getDishName(disp));
    if (!key) continue;
    const matchIdx = pool.findIndex((it) => cleanDishName(getDishName(it)) === key);
    if (matchIdx >= 0) {
      ordered.push(pool.splice(matchIdx, 1)[0]);
    }
  }
  if (pool.length > 0) {
    ordered.push(...sortDishesProteinFirst(pool));
  }
  return ordered;
}
