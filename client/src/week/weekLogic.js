import {
  getLogicalDayKey,
  MEAL_LABELS,
  MEAL_TYPES,
  shiftDayKey
} from "../lib/dayBoundary.js";
import { formatDishName, formatItemDisplayName, formatNumberUnit } from "../lib/dishFormat.js";
import { computeMessReportCard } from "../lib/messReportCard.js";
import {
  calculateMealTotals,
  computeRemainingTarget,
  formatMacroLine,
  formatNumber
} from "../lib/nutrition.js";
import { formatNaturalPortion } from "../lib/portions.js";
import { formatSkippedMealLabel } from "../lib/quickLog.js";
import { getWaterForDay } from "../lib/water.js";
import { classifyFoodGroups, computeWeeklyFoodGroups } from "../lib/weekStats.js";

const BREAD_PATTERNS = [
  { key: "chapati", label: "Chapati", singular: "chapati", plural: "chapati", re: /\b(chapat+i|roti|phulka|fulka|tawa\s+roti|butter\s+chapat+i|tandoori\s+roti)\b/i },
  { key: "paratha", label: "Paratha", singular: "paratha", plural: "parathas", re: /\b(parath?a)\b/i },
  { key: "puri", label: "Puri", singular: "puri", plural: "puris", re: /\b(puri|poori)\b/i },
  { key: "naan", label: "Naan", singular: "naan", plural: "naan", re: /\b(naan|kulcha)\b/i },
  { key: "idli", label: "Idli", singular: "idli", plural: "idlis", re: /\b(idli)\b/i },
  { key: "dosa", label: "Dosa", singular: "dosa", plural: "dosas", re: /\b(dosa)\b/i },
  { key: "bhakri", label: "Bhakri", singular: "bhakri", plural: "bhakri", re: /\b(bhakri)\b/i }
];

const BANANA_RE = /\b(banana|bananas|kela)\b/i;

export const MAX_REPORT_BREAD_STACK = 20;

export const WEEK_MACRO_STORAGE_KEY = "plate_copilot_week_macro";

export const WEEK_MACROS = Object.freeze(["kcal", "protein", "carbs", "fat"]);

export const WEEK_MACRO_OPTIONS = Object.freeze([
  { key: "kcal", label: "Calories", unit: "kcal", word: "calories" },
  { key: "protein", label: "Protein", unit: "g", word: "protein" },
  { key: "carbs", label: "Carbs", unit: "g", word: "carbs" },
  { key: "fat", label: "Fat", unit: "g", word: "fat" }
]);

const WEEK_MACRO_FALLBACK_MAX = Object.freeze({
  kcal: 2000,
  protein: 40,
  carbs: 250,
  fat: 60
});

export function normalizeWeekMacro(value) {
  return WEEK_MACROS.includes(value) ? value : "protein";
}

export const REPORT_FORBIDDEN_KEYS = Object.freeze([
  "weight",
  "weightKg",
  "weightLog",
  "height",
  "heightCm",
  "age",
  "sex",
  "bmi",
  "targets",
  "proteinTargetG",
  "kcalTarget",
  "carbsTarget",
  "fatTarget",
  "allergies",
  "dislikes",
  "email",
  "notes",
  "dayNotes",
  "notesByDate",
  "profile",
  "hevyKey",
  "apiKey",
  "token"
]);

export const REPORT_ALLOWED_KEYS = Object.freeze([
  "rangeLabel",
  "loggedDaysCount",
  "needsMoreDays",
  "cardHeadline",
  "bestPlate",
  "mostEaten",
  "neverTouched",
  "friedSnackEvenings",
  "topBreadName",
  "topBreadCount",
  "topBreadStackCount",
  "totalBananaCount",
  "bestPlateItems",
  "dailyAverages"
]);

function getMealDayKey(meal) {
  if (!meal || typeof meal !== "object") return "";
  if (typeof meal.dayKey === "string" && meal.dayKey.trim()) return meal.dayKey.trim();
  if (typeof meal.timestamp === "number" && Number.isFinite(meal.timestamp)) {
    return getLogicalDayKey(meal.timestamp);
  }
  return "";
}

function getItemRawName(item) {
  if (!item || typeof item !== "object") return "";
  return String(item.item || item.dish || item.name || "").trim();
}

function getItemPieceCount(item, defaultGramsPerPiece = 40) {
  if (!item || typeof item !== "object") return 1;
  if (typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0) {
    return Math.max(1, Math.round(item.count));
  }
  if (typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0) {
    const unit = String(item.unit || "").toLowerCase();
    if (!unit || unit === "pieces" || unit === "piece" || unit === "slice" || unit === "slices") {
      return Math.max(1, Math.round(item.quantity));
    }
  }
  if (typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0) {
    if (
      typeof item.gramsPerPiece === "number" &&
      Number.isFinite(item.gramsPerPiece) &&
      item.gramsPerPiece > 0
    ) {
      return Math.max(1, Math.round(item.grams / item.gramsPerPiece));
    }
    return Math.max(1, Math.round(item.grams / defaultGramsPerPiece));
  }
  return 1;
}

/**
 * Compute bar percentages and dashed target line position for WeekScreen.
 * Supports all four macros ("kcal" | "protein" | "carbs" | "fat"), defaulting to "protein".
 * @param {Array<{ dayKey: string, shortDay?: string, kcal?: number, protein?: number, carbs?: number, fat?: number, hasLogs?: boolean, hitTarget?: boolean }>} days
 * @param {number | null | undefined} targetVal
 * @param {"kcal" | "protein" | "carbs" | "fat"} [macro="protein"]
 */
export function computeWeekBars(days = [], targetVal = null, macro = "protein") {
  const safeDays = Array.isArray(days) ? days : [];
  const selectedMacro = normalizeWeekMacro(macro);
  const rawTarget = Number(targetVal);
  const hasTarget = Number.isFinite(rawTarget) && rawTarget > 0;
  const targetValue = hasTarget ? Math.round(rawTarget) : 0;

  const maxValue = safeDays.reduce((max, day) => {
    const val = Number(day?.[selectedMacro]);
    return Number.isFinite(val) && val > max ? val : max;
  }, 0);

  const fallbackMax = WEEK_MACRO_FALLBACK_MAX[selectedMacro] || 40;
  // Give slight headroom past the tallest bar or target so the dashed line is always visible
  const scaleMax = Math.max(targetValue, maxValue, hasTarget ? targetValue : fallbackMax) * 1.15;
  const targetPct = hasTarget
    ? Math.min(98, Math.max(2, (targetValue / scaleMax) * 100))
    : null;

  const word =
    selectedMacro === "kcal"
      ? "calories"
      : `grams of ${selectedMacro}`;

  const rows = safeDays.map((day, idx) => {
    const rawVal = Number(day?.[selectedMacro]);
    const value = Number.isFinite(rawVal) && rawVal > 0 ? Math.round(rawVal) : 0;
    const rawProtein = Number(day?.protein);
    const protein = Number.isFinite(rawProtein) && rawProtein > 0 ? Math.round(rawProtein) : 0;
    const rawKcal = Number(day?.kcal);
    const kcal = Number.isFinite(rawKcal) && rawKcal > 0 ? Math.round(rawKcal) : 0;
    const rawCarbs = Number(day?.carbs);
    const carbs = Number.isFinite(rawCarbs) && rawCarbs > 0 ? Math.round(rawCarbs) : 0;
    const rawFat = Number(day?.fat);
    const fat = Number.isFinite(rawFat) && rawFat > 0 ? Math.round(rawFat) : 0;

    const barPct =
      value > 0 ? Math.min(100, Math.max(3, (value / scaleMax) * 100)) : 0;
    const shortDay = day?.shortDay || day?.label || `D${idx + 1}`;
    const hasLogs = Boolean(
      day?.hasLogs ||
        value > 0 ||
        kcal > 0 ||
        protein > 0 ||
        carbs > 0 ||
        fat > 0 ||
        (day?.mealCount || 0) > 0
    );
    const valueLabel = !hasLogs
      ? "Not logged"
      : selectedMacro === "kcal"
        ? formatNumber(value)
        : formatNumberUnit(formatNumber(value), "g");

    let hitTarget = false;
    if (hasTarget && hasLogs) {
      if (selectedMacro === "protein") {
        hitTarget = value >= targetValue * 0.9;
      } else if (selectedMacro === "fat") {
        hitTarget = value > 0 && value <= targetValue * 1.15;
      } else {
        hitTarget = value >= targetValue * 0.9 && value <= targetValue * 1.1;
      }
    }

    const ariaLabel = !hasLogs
      ? `${shortDay}: Not logged. Tap to open.`
      : hasTarget
        ? `${shortDay}: ${formatNumber(value)} ${word}, target ${formatNumber(targetValue)}. Tap to open.`
        : `${shortDay}: ${formatNumber(value)} ${word}. Tap to open.`;

    return {
      dayKey: day?.dayKey || `${shortDay}-${idx}`,
      shortDay,
      value,
      kcal,
      protein,
      carbs,
      fat,
      valueLabel,
      ariaLabel,
      barPct,
      hasLogs,
      hitTarget
    };
  });

  const targetLabel = hasTarget
    ? selectedMacro === "kcal"
      ? `Target ${formatNumberUnit(formatNumber(targetValue), "kcal")}`
      : `Target ${formatNumberUnit(formatNumber(targetValue), "g")}`
    : null;

  return {
    macro: selectedMacro,
    rows,
    hasTarget,
    targetG: hasTarget ? targetValue : null,
    targetValue: hasTarget ? targetValue : null,
    targetLabel,
    targetPct,
    scaleMax
  };
}

const NATURAL_DAY_UNITS = new Set([
  "packet",
  "small_packet",
  "bottle",
  "can",
  "bar",
  "scoop",
  "slice",
  "ml",
  "plate",
  "bowl"
]);

/**
 * Format an individual dish label for DayScreen (e.g. "2 chapati", "Dal", "Aloo gobi",
 * "Thums Up (1 bottle (250 ml))", "Maggi (1 packet)", "4 slices pizza").
 * Uses formatItemDisplayName so brand capitals stay intact and Hindi/Devanagari stays untouched.
 * @param {object} item
 * @param {number} index
 * @returns {string}
 */
export function formatDayDishLabel(item, index = 0) {
  const rawName = getItemRawName(item);
  if (!rawName) return "";
  const displayName = formatItemDisplayName(item);
  const lower = displayName.toLowerCase();
  const isHindi = /[\u0900-\u097F]/.test(displayName);
  const hasBrand =
    Boolean(item?.brand) ||
    Boolean(item?.productId) ||
    item?.isPackaged === true ||
    item?.form === "packaged" ||
    item?.form === "restaurant_dish";
  const rawUnit = String(item?.unit || "").trim().toLowerCase();

  if (
    NATURAL_DAY_UNITS.has(rawUnit) ||
    item?.isPackaged === true ||
    item?.form === "packaged" ||
    item?.form === "drink" ||
    item?.form === "fruit" ||
    item?.category === "pizza" ||
    item?.category === "momo"
  ) {
    const natural = formatNaturalPortion(item, { nbsp: true });
    if (natural && !/^\d+$/.test(natural)) {
      const label = index === 0 || hasBrand || isHindi ? displayName : lower;
      return natural.includes("(") ? `${label}, ${natural}` : `${label} (${natural})`;
    }
  }

  const rawCountNum =
    typeof item?.count === "number" && Number.isFinite(item.count) && item.count > 1
      ? item.count
      : null;
  const isExplicitPieceUnit = rawUnit === "pieces" || rawUnit === "piece";
  const isSpoonableOrGrams =
    rawUnit === "katori" ||
    rawUnit === "cup" ||
    rawUnit === "glass" ||
    rawUnit === "tablespoon" ||
    rawUnit === "teaspoon" ||
    rawUnit === "grams" ||
    rawUnit === "gram" ||
    rawUnit === "g" ||
    /\b(rajma|pulav|pulao|biryani|dal|daal|sambh?ar|rasam|kadhi|curry|gravy|sab[zj]i|masala|chole|chhole|curd|dahi|raita|khichdi|rice|kheer|halwa|handi)\b/i.test(rawName);
  const isCountable =
    !isSpoonableOrGrams &&
    (isExplicitPieceUnit ||
      item?.portionType === "countable" ||
      (!rawUnit &&
        (BREAD_PATTERNS.some((b) => b.re.test(rawName)) ||
          BANANA_RE.test(rawName) ||
          /\b(egg|eggs|samosa|kachori|vada|gulab\s+jamun|rasgulla)\b/i.test(rawName))));

  if (rawCountNum && isCountable && (isExplicitPieceUnit || Number.isInteger(rawCountNum))) {
    const label = isHindi || hasBrand ? displayName : lower;
    const countText = Number.isInteger(rawCountNum) ? String(rawCountNum) : String(rawCountNum);
    return `${countText}\u00A0${label}`;
  }
  const isGrams =
    rawUnit === "grams" ||
    rawUnit === "gram" ||
    rawUnit === "g" ||
    item?.portionType === "grams";
  if (isGrams) {
    const gramVal =
      typeof item?.grams === "number" && Number.isFinite(item.grams) && item.grams > 0
        ? item.grams
        : typeof item?.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0
          ? item.quantity
          : 0;
    if (gramVal > 0) {
      const base = index === 0 || hasBrand || isHindi ? displayName : lower;
      return `${base} ${formatNumberUnit(Math.round(gramVal), "g")}`;
    }
  }
  if (index === 0 || hasBrand) return displayName;
  return isHindi ? displayName : lower;
}

/**
 * Format a meal's dish list into a crisp storyboard line (e.g. "2 chapati, dal, aloo gobi").
 * @param {Array<object>} items
 * @returns {string}
 */
export function formatDayMealSummary(items = []) {
  if (!Array.isArray(items) || items.length === 0) return "";
  const parts = items
    .map((item, idx) => formatDayDishLabel(item, idx))
    .filter(Boolean);
  return parts.join(", ");
}

/**
 * Build the 4 slot rows (Breakfast, Lunch, Snacks, Dinner) for DayScreen / WeekScreen.
 * Accepts optional skippedMeals map so skipped/mess_closed meals never look forgotten.
 * @param {Array<object>} meals
 * @param {string} dayKey
 * @param {object | null} [skippedMeals]
 */
export function buildDaySlots(meals = [], dayKey = "", skippedMeals = null) {
  const safeMeals = Array.isArray(meals) ? meals : [];
  const filtered = dayKey
    ? safeMeals.filter((m) => getMealDayKey(m) === dayKey)
    : safeMeals;
  const safeSkipped = skippedMeals && typeof skippedMeals === "object" ? skippedMeals : {};

  return MEAL_TYPES.map((slot) => {
    const slotMeals = filtered.filter((m) => m?.mealType === slot);
    const items = slotMeals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []));
    const totals = calculateMealTotals(items);
    const summaryText = formatDayMealSummary(items);
    const hasMeals = slotMeals.length > 0 && items.length > 0;
    const rawSkip = !hasMeals && safeSkipped[slot] && typeof safeSkipped[slot] === "object"
      ? safeSkipped[slot]
      : null;
    const isSkipped = Boolean(rawSkip);

    return {
      mealType: slot,
      label: MEAL_LABELS[slot] || slot,
      meals: slotMeals,
      primaryMeal: slotMeals[0] || null,
      items,
      summaryText,
      totals,
      protein: totals.protein,
      kcal: totals.kcal,
      carbs: totals.carbs,
      fat: totals.fat,
      kcalLabel: formatNumberUnit(formatNumber(totals.kcal), "kcal"),
      macroLine: formatMacroLine(totals),
      missingMacrosNotice: totals.missingMacrosNotice || "",
      hasMeals,
      skipEntry: rawSkip,
      isSkipped,
      skippedLabel: isSkipped ? formatSkippedMealLabel(rawSkip) : ""
    };
  });
}

/**
 * Compute the top bread count and best-plate items from trailing 7 days of meals.
 * @param {Array<object>} meals
 * @param {string} todayKey
 */
export function findTopBreadAndBestPlate(meals = [], todayKey = getLogicalDayKey(new Date())) {
  const safeMeals = Array.isArray(meals) ? meals : [];
  const startKey = shiftDayKey(todayKey, -6);

  const breadCounts = new Map();
  let bestMeal = null;
  let bestMealProtein = -1;
  let totalBananaCount = 0;

  for (const meal of safeMeals) {
    const key = getMealDayKey(meal);
    if (!key || key < startKey || key > todayKey) continue;
    const items = Array.isArray(meal?.items) ? meal.items : [];
    const totals = calculateMealTotals(items);
    if (items.length > 0 && totals.protein > bestMealProtein) {
      bestMealProtein = totals.protein;
      bestMeal = meal;
    }

    for (const item of items) {
      const rawName = getItemRawName(item);
      if (!rawName) continue;
      if (BANANA_RE.test(rawName)) {
        totalBananaCount += getItemPieceCount(item, 110);
      }
      for (const pattern of BREAD_PATTERNS) {
        if (pattern.re.test(rawName)) {
          const prev = breadCounts.get(pattern.key) || {
            name: pattern.label,
            singular: pattern.singular,
            plural: pattern.plural,
            count: 0
          };
          prev.count += getItemPieceCount(item, 40);
          breadCounts.set(pattern.key, prev);
          break;
        }
      }
    }
  }

  let topBread = null;
  for (const entry of breadCounts.values()) {
    if (!topBread || entry.count > topBread.count) {
      topBread = entry;
    }
  }

  const bestPlateItems = Array.isArray(bestMeal?.items)
    ? bestMeal.items
        .map((it) => ({
          dish: getItemRawName(it),
          count:
            typeof it?.count === "number" && Number.isFinite(it.count) && it.count > 0
              ? it.count
              : 1,
          quantity:
            typeof it?.quantity === "number" && Number.isFinite(it.quantity) && it.quantity > 0
              ? it.quantity
              : undefined,
          unit: typeof it?.unit === "string" ? it.unit : undefined,
          grams:
            typeof it?.grams === "number" && Number.isFinite(it.grams) && it.grams > 0
              ? it.grams
              : undefined
        }))
        .filter((it) => Boolean(it.dish))
    : [];

  return {
    topBreadName: topBread ? topBread.name : null,
    topBreadSingular: topBread ? topBread.singular : null,
    topBreadPlural: topBread ? topBread.plural : null,
    topBreadCount: topBread ? topBread.count : 0,
    topBreadStackCount: topBread ? Math.min(MAX_REPORT_BREAD_STACK, Math.max(0, topBread.count)) : 0,
    totalBananaCount,
    bestPlateItems
  };
}

/**
 * Strip every non-allowlisted key so report card objects strictly contain NO PII.
 * @param {object} cardData
 */
export function sanitizeReportCardPublicData(cardData) {
  const safe = {};
  if (!cardData || typeof cardData !== "object") return safe;
  for (const key of REPORT_ALLOWED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(cardData, key) && cardData[key] !== undefined) {
      safe[key] = cardData[key];
    }
  }
  return safe;
}

/**
 * Verify a report card object contains zero private/forbidden fields.
 * @param {object} cardData
 * @returns {{ safe: boolean, forbiddenKeys: string[] }}
 */
export function assertReportCardPrivacySafe(cardData) {
  if (!cardData || typeof cardData !== "object") {
    return { safe: true, forbiddenKeys: [] };
  }
  const forbiddenSet = new Set(REPORT_FORBIDDEN_KEYS);
  const found = Object.keys(cardData).filter((k) => forbiddenSet.has(k));
  return {
    safe: found.length === 0,
    forbiddenKeys: found
  };
}

/**
 * Build the privacy-safe ReportScreen view model.
 * Gate: requires >= 3 logged days to display report stats; otherwise needsMoreDays: true.
 */
export function buildReportCardViewModel({
  reportCard = null,
  meals = [],
  menu = null,
  targets = null,
  profile = null,
  preferences = {},
  todayKey = getLogicalDayKey(new Date())
} = {}) {
  const base =
    reportCard && typeof reportCard === "object" && Array.isArray(reportCard.days)
      ? reportCard
      : computeMessReportCard({ meals, menu, targets, profile, preferences, todayKey });

  const loggedDays = Array.isArray(base?.days)
    ? base.days.filter(
        (d) =>
          Boolean(
            d?.hasLogs || (Number(d?.mealCount) || 0) > 0 || (Number(d?.protein) || 0) > 0
          )
      )
    : [];
  const countedDays = Array.isArray(base?.days) ? loggedDays.length : null;
  const rawLoggedDaysCount =
    typeof base?.loggedDaysCount === "number" && Number.isFinite(base.loggedDaysCount)
      ? base.loggedDaysCount
      : countedDays ?? 0;
  const loggedDaysCount = Math.max(
    0,
    countedDays !== null ? Math.min(rawLoggedDaysCount, countedDays) : rawLoggedDaysCount
  );
  const dailyAverages =
    loggedDays.length > 0
      ? {
          kcal: Math.round(
            loggedDays.reduce((sum, d) => sum + (Number(d?.kcal) || 0), 0) / loggedDays.length
          ),
          protein: Math.round(
            loggedDays.reduce((sum, d) => sum + (Number(d?.protein) || 0), 0) / loggedDays.length
          ),
          carbs: Math.round(
            loggedDays.reduce((sum, d) => sum + (Number(d?.carbs) || 0), 0) / loggedDays.length
          ),
          fat: Math.round(
            loggedDays.reduce((sum, d) => sum + (Number(d?.fat) || 0), 0) / loggedDays.length
          )
        }
      : { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  const needsMoreDays = loggedDaysCount < 3 || Boolean(base?.needsMoreDays);
  const {
    topBreadName,
    topBreadSingular,
    topBreadPlural,
    topBreadCount,
    topBreadStackCount,
    totalBananaCount,
    bestPlateItems
  } = findTopBreadAndBestPlate(meals, todayKey);

  // Use real top bread in headline when present, otherwise fall back to base headline
  let cardHeadline = Array.isArray(base?.cardHeadline) ? [...base.cardHeadline] : [];
  const totalMealsLogged = Array.isArray(base?.days)
    ? base.days.reduce((sum, d) => sum + (Number(d?.mealCount) || 0), 0)
    : 0;

  if (topBreadCount > 0 && topBreadSingular) {
    const breadWord = topBreadCount === 1 ? topBreadSingular : topBreadPlural || topBreadSingular;
    const secondLine =
      totalBananaCount > 0
        ? `${totalBananaCount} ${totalBananaCount === 1 ? "banana" : "bananas"}.`
        : `${totalMealsLogged} ${totalMealsLogged === 1 ? "meal" : "meals"}.`;
    cardHeadline = [`${topBreadCount} ${breadWord}.`, secondLine, "One mess."];
  } else if (cardHeadline.length === 0) {
    cardHeadline = [
      `${loggedDaysCount} ${loggedDaysCount === 1 ? "day" : "days"}.`,
      `${totalMealsLogged} ${totalMealsLogged === 1 ? "meal" : "meals"}.`,
      "One mess."
    ];
  }

  return sanitizeReportCardPublicData({
    rangeLabel: String(base?.rangeLabel || ""),
    loggedDaysCount,
    needsMoreDays,
    cardHeadline: cardHeadline.slice(0, 3),
    bestPlate: String(base?.bestPlate || "—"),
    mostEaten: String(base?.mostEaten || "—"),
    neverTouched: String(base?.neverTouched || "None"),
    friedSnackEvenings: String(base?.friedSnackEvenings || "0 of 7"),
    topBreadName,
    topBreadCount,
    topBreadStackCount,
    totalBananaCount: Number(base?.totalBananaCount ?? totalBananaCount) || 0,
    bestPlateItems,
    dailyAverages
  });
}

/**
 * Compute 7-day average & food group figures used by Your progress,
 * while strictly omitting any water goal or streak.
 */
export function computeNumbersModel({
  meals = [],
  targets = null,
  waterByDate = {},
  todayKey = getLogicalDayKey(new Date())
} = {}) {
  const safeMeals = Array.isArray(meals) ? meals : [];
  const safeWater = waterByDate && typeof waterByDate === "object" ? waterByDate : {};
  const byDay = new Map();
  for (const meal of safeMeals) {
    const key = getMealDayKey(meal);
    if (!key) continue;
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(meal);
  }

  let loggedDaysCount = 0;
  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;
  let waterDaysCount = 0;
  let totalWaterMl = 0;
  let vegDaysCount = 0;
  let fruitDaysCount = 0;
  let totalMealsLogged = 0;

  const slotAccum = {};
  for (const slot of MEAL_TYPES) {
    slotAccum[slot] = { daysLogged: 0, totalKcal: 0, totalProtein: 0 };
  }

  for (let offset = 6; offset >= 0; offset -= 1) {
    const dayKey = shiftDayKey(todayKey, -offset);
    const dayMeals = byDay.get(dayKey) || [];
    const dayItems = dayMeals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []));
    const totals = calculateMealTotals(dayItems);

    totalMealsLogged += dayMeals.length;

    if (dayMeals.length > 0) {
      loggedDaysCount += 1;
      totalKcal += totals.kcal;
      totalProtein += totals.protein;
      totalCarbs += totals.carbs;
      totalFat += totals.fat;

      let hasVeg = false;
      let hasFruit = false;
      for (const item of dayItems) {
        const groups = classifyFoodGroups(getItemRawName(item));
        if (groups.includes("vegetables")) hasVeg = true;
        if (groups.includes("fruits")) hasFruit = true;
      }
      if (hasVeg) vegDaysCount += 1;
      if (hasFruit) fruitDaysCount += 1;

      for (const slot of MEAL_TYPES) {
        const slotMeals = dayMeals.filter((m) => m?.mealType === slot);
        if (slotMeals.length > 0) {
          const slotItems = slotMeals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []));
          const slotTotals = calculateMealTotals(slotItems);
          slotAccum[slot].daysLogged += 1;
          slotAccum[slot].totalKcal += slotTotals.kcal;
          slotAccum[slot].totalProtein += slotTotals.protein;
        }
      }
    }

    const waterMl = getWaterForDay(safeWater, dayKey);
    if (waterMl > 0) {
      waterDaysCount += 1;
      totalWaterMl += waterMl;
    }
  }

  const avgKcal = loggedDaysCount > 0 ? Math.round(totalKcal / loggedDaysCount) : 0;
  const avgProtein = loggedDaysCount > 0 ? Math.round(totalProtein / loggedDaysCount) : 0;
  const avgCarbs = loggedDaysCount > 0 ? Math.round(totalCarbs / loggedDaysCount) : 0;
  const avgFat = loggedDaysCount > 0 ? Math.round(totalFat / loggedDaysCount) : 0;
  const avgWaterMl = waterDaysCount > 0 ? Math.round(totalWaterMl / waterDaysCount) : 0;
  const avgWaterLitres = waterDaysCount > 0 ? (avgWaterMl / 1000).toFixed(1) : null;

  const hasTargets =
    Boolean(targets) &&
    typeof targets === "object" &&
    Number.isFinite(Number(targets.kcal)) &&
    Number(targets.kcal) > 0;

  const makeRow = (key, label, unit, avg, goalVal) => {
    const goal =
      hasTargets && typeof goalVal === "number" && Number.isFinite(goalVal) && goalVal > 0
        ? Math.round(goalVal)
        : null;
    const left = goal !== null ? computeRemainingTarget(goal, avg, { clampZero: false }) : null;
    let valueText;
    if (loggedDaysCount === 0) {
      valueText = "—";
    } else if (goal !== null) {
      const avgStr = formatNumber(avg);
      const goalStr = formatNumber(goal);
      valueText = unit === "kcal" ? `${avgStr} of ${goalStr}` : `${avgStr} of ${formatNumberUnit(goalStr, unit)}`;
    } else {
      valueText = formatNumberUnit(formatNumber(avg), unit);
    }

    return { key, label, unit, avg, goal, left, valueText };
  };

  // Strictly NO water goal anywhere in nutrientsTable or summaryRows
  const nutrientsTable = [
    makeRow("kcal", "Calories", "kcal", avgKcal, targets?.kcal),
    makeRow("protein", "Protein", "g", avgProtein, targets?.protein),
    makeRow("carbs", "Carbs", "g", avgCarbs, targets?.carbs),
    makeRow("fat", "Fat", "g", avgFat, targets?.fat)
  ];

  const waterValueText =
    avgWaterLitres !== null ? `${formatNumberUnit(avgWaterLitres, "litres")} a day` : "Not logged";

  const mealSlotStats = {};
  for (const slot of MEAL_TYPES) {
    const acc = slotAccum[slot];
    mealSlotStats[slot] = {
      daysLogged: acc.daysLogged,
      avgKcal: acc.daysLogged > 0 ? Math.round(acc.totalKcal / acc.daysLogged) : 0,
      avgProtein: acc.daysLogged > 0 ? Math.round(acc.totalProtein / acc.daysLogged) : 0
    };
  }

  let weakestMeal = null;
  let weakestInsight = "";
  if (totalMealsLogged > 0) {
    const ranked = [...MEAL_TYPES].sort((a, b) => {
      const sa = mealSlotStats[a];
      const sb = mealSlotStats[b];
      if (sa.daysLogged !== sb.daysLogged) return sa.daysLogged - sb.daysLogged;
      return sa.avgProtein - sb.avgProtein;
    });
    const pick = ranked[0];
    const stats = mealSlotStats[pick];
    const label = MEAL_LABELS[pick] || pick;
    weakestMeal = pick;
    if (stats.daysLogged === 0) {
      weakestInsight = `${label} wasn't logged in the last 7 days — quickest win for hitting protein.`;
    } else if (stats.daysLogged <= 4) {
      weakestInsight = `${label} was logged on ${stats.daysLogged} of 7 days — quickest win for hitting protein.`;
    } else {
      weakestInsight = `${label} averaged ${formatNumberUnit(formatNumber(stats.avgProtein), "g")} protein across ${stats.daysLogged} days — an easy spot to boost protein.`;
    }
  }

  const foodGroups = computeWeeklyFoodGroups(safeMeals, todayKey);

  return {
    loggedDaysCount,
    hasTargets,
    avgKcal,
    avgProtein,
    avgCarbs,
    avgFat,
    avgWaterMl,
    avgWaterLitres,
    waterValueText,
    waterDaysCount,
    vegDaysCount,
    fruitDaysCount,
    nutrientsTable,
    mealSlotStats,
    weakestMeal,
    weakestInsight,
    foodGroups
  };
}
