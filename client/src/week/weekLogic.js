import {
  formatShortDate,
  getLogicalDayKey,
  MEAL_LABELS,
  MEAL_TYPES,
  parseDayKey,
  shiftDayKey
} from "../lib/dayBoundary.js";
import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { computeMessReportCard } from "../lib/messReportCard.js";
import { calculateMealTotals, formatNumber } from "../lib/nutrition.js";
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
  "bestPlateItems"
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
 * Format a weight value cleanly ("68", "68.5").
 * @param {number | null | undefined} value
 * @returns {string}
 */
export function formatWeightKg(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Compute bar percentages and dashed target line position for WeekScreen.
 * @param {Array<{ dayKey: string, shortDay?: string, protein?: number, hasLogs?: boolean, hitTarget?: boolean }>} days
 * @param {number | null | undefined} proteinTargetG
 */
export function computeWeekBars(days = [], proteinTargetG = null) {
  const safeDays = Array.isArray(days) ? days : [];
  const rawTarget = Number(proteinTargetG);
  const hasTarget = Number.isFinite(rawTarget) && rawTarget > 0;
  const targetG = hasTarget ? Math.round(rawTarget) : 0;

  const maxProtein = safeDays.reduce((max, day) => {
    const val = Number(day?.protein);
    return Number.isFinite(val) && val > max ? val : max;
  }, 0);

  // Give slight headroom past the tallest bar or target so the dashed line is always visible
  const scaleMax = Math.max(targetG, maxProtein, hasTarget ? targetG : 40) * 1.15;
  const targetPct = hasTarget
    ? Math.min(98, Math.max(2, (targetG / scaleMax) * 100))
    : null;

  const rows = safeDays.map((day, idx) => {
    const rawProtein = Number(day?.protein);
    const protein = Number.isFinite(rawProtein) && rawProtein > 0 ? Math.round(rawProtein) : 0;
    const barPct =
      protein > 0 ? Math.min(100, Math.max(3, (protein / scaleMax) * 100)) : 0;
    const shortDay = day?.shortDay || day?.label || `D${idx + 1}`;
    return {
      dayKey: day?.dayKey || `${shortDay}-${idx}`,
      shortDay,
      protein,
      valueLabel: protein > 0 ? formatNumberUnit(protein, "g") : "—",
      barPct,
      hasLogs: Boolean(day?.hasLogs || protein > 0 || (day?.mealCount || 0) > 0),
      hitTarget: hasTarget ? protein >= targetG * 0.9 : false
    };
  });

  return {
    rows,
    hasTarget,
    targetG: hasTarget ? targetG : null,
    targetPct,
    scaleMax
  };
}

/**
 * Format an individual dish label for DayScreen (e.g. "2 chapati", "Dal", "Aloo gobi").
 * Uses formatDishName so English is sentence-cased and Hindi/Devanagari stays untouched.
 * @param {object} item
 * @param {number} index
 * @returns {string}
 */
export function formatDayDishLabel(item, index = 0) {
  const rawName = getItemRawName(item);
  if (!rawName) return "";
  const displayName = formatDishName(rawName);
  const lower = displayName.toLowerCase();
  const isHindi = /[\u0900-\u097F]/.test(displayName);
  const count =
    typeof item?.count === "number" && Number.isFinite(item.count) && item.count > 1
      ? Math.round(item.count)
      : null;
  const isCountable =
    item?.portionType === "countable" ||
    BREAD_PATTERNS.some((b) => b.re.test(rawName)) ||
    BANANA_RE.test(rawName) ||
    /\b(egg|eggs|samosa|kachori|vada|gulab\s+jamun|rasgulla)\b/i.test(rawName);

  if (count && isCountable) {
    const label = isHindi ? displayName : lower;
    return `${count}\u00A0${label}`;
  }
  if (index === 0) return displayName;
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
 * Build the 4 slot rows (Breakfast, Lunch, Snacks, Dinner) for DayScreen.
 * @param {Array<object>} meals
 * @param {string} dayKey
 */
export function buildDaySlots(meals = [], dayKey = "") {
  const safeMeals = Array.isArray(meals) ? meals : [];
  const filtered = dayKey
    ? safeMeals.filter((m) => getMealDayKey(m) === dayKey)
    : safeMeals;

  return MEAL_TYPES.map((slot) => {
    const slotMeals = filtered.filter((m) => m?.mealType === slot);
    const items = slotMeals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []));
    const totals = calculateMealTotals(items);
    const summaryText = formatDayMealSummary(items);

    return {
      mealType: slot,
      label: MEAL_LABELS[slot] || slot,
      meals: slotMeals,
      primaryMeal: slotMeals[0] || null,
      items,
      summaryText,
      protein: totals.protein,
      kcal: totals.kcal,
      hasMeals: slotMeals.length > 0 && items.length > 0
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

  const countedDays = Array.isArray(base?.days)
    ? base.days.filter(
        (d) =>
          Boolean(
            d?.hasLogs || (Number(d?.mealCount) || 0) > 0 || (Number(d?.protein) || 0) > 0
          )
      ).length
    : null;
  const rawLoggedDaysCount =
    typeof base?.loggedDaysCount === "number" && Number.isFinite(base.loggedDaysCount)
      ? base.loggedDaysCount
      : countedDays ?? 0;
  const loggedDaysCount = Math.max(
    0,
    countedDays !== null ? Math.min(rawLoggedDaysCount, countedDays) : rawLoggedDaysCount
  );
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
    bestPlateItems
  });
}

/**
 * Compute minimalist SVG weight chart points (flat line + dots, zero gradients/shadows).
 * @param {Array<object>} weightLog
 * @param {{ width?: number, height?: number, padTop?: number, padRight?: number, padBottom?: number, padLeft?: number }} [dims]
 */
export function computeWeightChartModel(weightLog = [], dims = {}) {
  const width = dims.width ?? 342;
  const height = dims.height ?? 148;
  const padTop = dims.padTop ?? 16;
  const padRight = dims.padRight ?? 14;
  const padBottom = dims.padBottom ?? 26;
  const padLeft = dims.padLeft ?? 42;
  const plotW = Math.max(1, width - padLeft - padRight);
  const plotH = Math.max(1, height - padTop - padBottom);

  const safeLog = Array.isArray(weightLog) ? weightLog : [];
  const entries = safeLog
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const val = typeof entry.weightKg === "number" ? entry.weightKg : entry.kg;
      const weightKg = typeof val === "number" && Number.isFinite(val) && val > 0 ? Math.round(val * 10) / 10 : null;
      const dateKey = typeof entry.dateKey === "string" ? entry.dateKey.trim() : "";
      if (weightKg === null || !dateKey) return null;
      return {
        id: entry.id || `${dateKey}-${weightKg}`,
        dateKey,
        weightKg
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    .slice(-14);

  if (entries.length === 0) {
    return {
      entries: [],
      latest: null,
      points: [],
      linePath: "",
      width,
      height,
      padLeft,
      padRight,
      padTop,
      padBottom,
      yMin: 0,
      yMax: 1,
      ySpan: 1,
      yTicks: [],
      firstLabel: "",
      lastLabel: ""
    };
  }

  const weights = entries.map((e) => e.weightKg);
  const rawMin = Math.min(...weights);
  const rawMax = Math.max(...weights);
  const span = rawMax - rawMin;
  const yMin = span < 1 ? Math.max(0, Math.floor(rawMin - 1)) : Math.floor(rawMin - 0.5);
  const yMax = span < 1 ? Math.ceil(rawMax + 1) : Math.ceil(rawMax + 0.5);
  const ySpan = Math.max(1, yMax - yMin);

  const points = entries.map((entry, idx) => {
    const x =
      entries.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (entries.length - 1)) * plotW;
    const y = padTop + plotH - ((entry.weightKg - yMin) / ySpan) * plotH;
    return {
      ...entry,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10
    };
  });

  const linePath = points
    .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");

  const yTicks = [0, 0.5, 1].map((frac) => ({
    frac,
    y: Math.round((padTop + plotH - frac * plotH) * 10) / 10,
    label: formatWeightKg(yMin + frac * ySpan)
  }));

  return {
    entries,
    latest: entries[entries.length - 1],
    points,
    linePath,
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    yMin,
    yMax,
    ySpan,
    yTicks,
    firstLabel: formatShortDate(entries[0].dateKey),
    lastLabel: formatShortDate(entries[entries.length - 1].dateKey)
  };
}

/**
 * Compute all figures for NumbersScreen, preserving every figure from legacy ProgressTab
 * while strictly omitting any water goal or streak.
 */
export function computeNumbersModel({
  meals = [],
  targets = null,
  waterByDate = {},
  weightLog = [],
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
    const left = goal !== null ? Math.round(goal - avg) : null;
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
  const weightChart = computeWeightChartModel(weightLog);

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
    foodGroups,
    weightChart
  };
}
