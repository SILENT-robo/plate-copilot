import { getLogicalDayKey, parseDayKey } from "../lib/dayBoundary.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { calculateMealTotals, formatMacroLine, formatNumber } from "../lib/nutrition.js";
import { formatWaterTotal, getWaterForDay } from "../lib/water.js";
import { formatTodayBarLabel } from "./progressLogic.js";
import {
  WEEK_MACRO_OPTIONS,
  buildDaySlots,
  normalizeWeekMacro
} from "./weekLogic.js";

export const MONTH_NAMES = Object.freeze([
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
]);

export const WEEKDAY_NAMES_FULL = Object.freeze([
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday"
]);

export const WEEKDAY_LETTERS_MON_FIRST = Object.freeze([
  "M",
  "T",
  "W",
  "T",
  "F",
  "S",
  "S"
]);

const MONTH_CHART_FALLBACK_MAX = Object.freeze({
  kcal: 2000,
  protein: 60,
  carbs: 250,
  fat: 60
});

const MONTH_RETURN_STORAGE_KEY = "plate_copilot_month_return_state";
let inMemoryReturnState = null;

function getPositiveInt(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

/**
 * Resolve a meal's logical dayKey (5 AM to 5 AM).
 * Prefers a valid stored dayKey string; otherwise computes dynamically from timestamp.
 * @param {object} meal
 * @returns {string}
 */
export function getMealDayKey(meal) {
  if (!meal || typeof meal !== "object") return "";
  if (typeof meal.dayKey === "string") {
    const trimmed = meal.dayKey.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  }
  if (typeof meal.timestamp === "number" && Number.isFinite(meal.timestamp)) {
    return getLogicalDayKey(meal.timestamp);
  }
  return "";
}

/**
 * Parse a YYYY-MM monthKey into { year, month } (month 1..12) or null.
 * @param {string} monthKey
 * @returns {{ year: number, month: number } | null}
 */
export function parseMonthKey(monthKey) {
  if (typeof monthKey !== "string") return null;
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return { year, month };
}

/**
 * Extract YYYY-MM from a YYYY-MM-DD dayKey.
 * @param {string} dayKey
 * @returns {string}
 */
export function getMonthKeyFromDayKey(dayKey) {
  if (typeof dayKey === "string") {
    const trimmed = dayKey.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed.slice(0, 7);
    }
  }
  const fallback = getLogicalDayKey(new Date());
  return fallback.slice(0, 7);
}

/**
 * Shift a YYYY-MM monthKey by deltaMonths using pure integer calendar arithmetic.
 * @param {string} monthKey
 * @param {number} deltaMonths
 * @returns {string}
 */
export function shiftMonthKey(monthKey, deltaMonths) {
  const parsed = parseMonthKey(monthKey) || parseMonthKey(getMonthKeyFromDayKey(""));
  const delta = Number.isInteger(deltaMonths) ? deltaMonths : Math.trunc(Number(deltaMonths) || 0);
  const totalMonths = parsed.year * 12 + (parsed.month - 1) + delta;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = ((totalMonths % 12) + 12) % 12 + 1;
  return `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}`;
}

/**
 * Number of calendar days in a given year and 1-indexed month (accurate for leap years).
 * @param {number} year
 * @param {number} month 1..12
 * @returns {number}
 */
export function getDaysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

/**
 * 0-indexed weekday of the 1st of the month where Monday = 0 and Sunday = 6.
 * @param {number} year
 * @param {number} month 1..12
 * @returns {number}
 */
export function getMonthFirstWeekdayMonFirst(year, month) {
  const date = new Date(year, month - 1, 1, 12, 0, 0, 0);
  return (date.getDay() + 6) % 7;
}

/**
 * Format YYYY-MM as "December 2026".
 * @param {string} monthKey
 * @returns {string}
 */
export function formatMonthTitle(monthKey) {
  const parsed = parseMonthKey(monthKey);
  if (!parsed) return "";
  return `${MONTH_NAMES[parsed.month - 1]} ${parsed.year}`;
}

/**
 * Format YYYY-MM as "December".
 * @param {string} monthKey
 * @returns {string}
 */
export function formatMonthNameOnly(monthKey) {
  const parsed = parseMonthKey(monthKey);
  if (!parsed) return "";
  return MONTH_NAMES[parsed.month - 1];
}

/**
 * Format YYYY-MM-DD as "Monday 28 December".
 * @param {string} dayKey
 * @returns {string}
 */
export function formatFullDayHeading(dayKey) {
  const date = parseDayKey(dayKey);
  if (!date) return "";
  return `${WEEKDAY_NAMES_FULL[date.getDay()]} ${date.getDate()} ${MONTH_NAMES[date.getMonth()]}`;
}

function makeDayKey(year, month, dayNum) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
}

/**
 * Compute height percentage (0..100) for a calendar day's yellow fill mark.
 * Full (100%) when kcal >= targetKcal.
 * @param {object} day
 * @param {number | null | undefined} targetKcal
 * @param {number} monthMaxKcal
 * @returns {number}
 */
export function computeMonthCalendarFillPct(day, targetKcal, monthMaxKcal = 0) {
  if (!day || !day.hasLogs || day.isFuture) return 0;
  const kcal = Number(day.kcal) || 0;
  const safeTarget = getPositiveInt(targetKcal);
  if (safeTarget !== null) {
    if (kcal >= safeTarget) return 100;
    if (kcal <= 0) return 15;
    return Math.min(100, Math.max(15, Math.round((kcal / safeTarget) * 100)));
  }
  const maxRef = Math.max(Number(monthMaxKcal) || 0, 2000);
  if (kcal <= 0) return 15;
  return Math.min(100, Math.max(15, Math.round((kcal / maxRef) * 100)));
}

function normalizeScrollTop(value) {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
}

/**
 * Save Month view return state before navigating to DayScreen so Back restores
 * the exact same month, selected day, and scroll position.
 * @param {{ period?: string, monthKey?: string, selectedDayKey?: string | null, scrollTop?: number | null }} state
 */
export function saveMonthViewReturnState(state) {
  const next = state && typeof state === "object"
    ? {
        period: state.period === "month" ? "month" : "week",
        monthKey: typeof state.monthKey === "string" ? state.monthKey : "",
        selectedDayKey: typeof state.selectedDayKey === "string" ? state.selectedDayKey : null,
        scrollTop: normalizeScrollTop(state.scrollTop)
      }
    : null;
  inMemoryReturnState = next;
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      if (next) {
        window.sessionStorage.setItem(MONTH_RETURN_STORAGE_KEY, JSON.stringify(next));
      } else {
        window.sessionStorage.removeItem(MONTH_RETURN_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Consume (read once and clear) saved Month view return state.
 * @returns {{ period: string, monthKey: string, selectedDayKey: string | null, scrollTop: number | null } | null}
 */
export function consumeMonthViewReturnState() {
  let result = inMemoryReturnState;
  inMemoryReturnState = null;
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(MONTH_RETURN_STORAGE_KEY);
      window.sessionStorage.removeItem(MONTH_RETURN_STORAGE_KEY);
      if (!result && raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && parsed.period === "month") {
          result = {
            period: "month",
            monthKey: typeof parsed.monthKey === "string" ? parsed.monthKey : "",
            selectedDayKey: typeof parsed.selectedDayKey === "string" ? parsed.selectedDayKey : null,
            scrollTop: normalizeScrollTop(parsed.scrollTop)
          };
        }
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return result;
}

/**
 * Restore saved scrollTop on the progress scroll container, or fall back to
 * scrolling the Week/Month switch (or week section) to the top.
 * @param {{ scrollContainer?: HTMLElement | null, periodSwitchEl?: HTMLElement | null, weekSectionEl?: HTMLElement | null, scrollTop?: number | null }} params
 * @returns {"restored" | "fallback" | "none"}
 */
export function restoreMonthReturnScroll({
  scrollContainer = null,
  periodSwitchEl = null,
  weekSectionEl = null,
  scrollTop = null
} = {}) {
  const saved = normalizeScrollTop(scrollTop);
  if (scrollContainer && saved !== null && saved > 0) {
    const scrollHeight = Number(scrollContainer.scrollHeight);
    const clientHeight = Number(scrollContainer.clientHeight);
    const hasMetrics =
      Number.isFinite(scrollHeight) &&
      scrollHeight > 0 &&
      Number.isFinite(clientHeight) &&
      clientHeight > 0;
    const maxScroll = hasMetrics ? Math.max(0, scrollHeight - clientHeight) : null;
    if (maxScroll === null || maxScroll > 0) {
      scrollContainer.scrollTop = maxScroll !== null ? Math.min(saved, maxScroll) : saved;
      if (!hasMetrics || Number(scrollContainer.scrollTop) > 0) {
        return "restored";
      }
    }
  }
  const fallbackEl = periodSwitchEl || weekSectionEl;
  if (fallbackEl && typeof fallbackEl.scrollIntoView === "function") {
    fallbackEl.scrollIntoView({ behavior: "auto", block: "start" });
    return "fallback";
  }
  return "none";
}

/**
 * Clear any pending Month view return state (e.g. when jumping back to Today).
 */
export function clearMonthViewReturnState() {
  inMemoryReturnState = null;
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      window.sessionStorage.removeItem(MONTH_RETURN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Fast single-pass month day aggregation. Uses `calculateMealTotals` and `getWaterForDay`
 * so numbers agree identically with Home, Today, Week, and Day screens.
 */
export function buildMonthDaysModel({
  meals = [],
  waterByDate = {},
  monthKey = "",
  todayKey = getLogicalDayKey(new Date())
} = {}) {
  const safeTodayKey =
    typeof todayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(todayKey.trim())
      ? todayKey.trim()
      : getLogicalDayKey(new Date());
  const currentMonthKey = getMonthKeyFromDayKey(safeTodayKey);
  const parsedRequested = parseMonthKey(monthKey);
  const safeMonthKey = parsedRequested
    ? `${String(parsedRequested.year).padStart(4, "0")}-${String(parsedRequested.month).padStart(2, "0")}`
    : currentMonthKey;
  const { year, month } = parseMonthKey(safeMonthKey);
  const monthPrefix = `${safeMonthKey}-`;
  const monthName = MONTH_NAMES[month - 1];
  const monthTitle = `${monthName} ${year}`;
  const daysInMonth = getDaysInMonth(year, month);
  const leadingBlanks = getMonthFirstWeekdayMonFirst(year, month);
  const safeWater = waterByDate && typeof waterByDate === "object" ? waterByDate : {};

  let earliestMealDayKey = "";
  const mealsByDay = new Map();
  const safeMeals = Array.isArray(meals) ? meals : [];

  for (let i = 0; i < safeMeals.length; i += 1) {
    const meal = safeMeals[i];
    if (!meal || typeof meal !== "object") continue;
    const key = getMealDayKey(meal);
    if (!key) continue;
    const hasItems = Array.isArray(meal.items) && meal.items.length > 0;
    if (hasItems && key <= safeTodayKey) {
      if (!earliestMealDayKey || key < earliestMealDayKey) {
        earliestMealDayKey = key;
      }
    }
    if (key.startsWith(monthPrefix)) {
      let bucket = mealsByDay.get(key);
      if (!bucket) {
        bucket = [];
        mealsByDay.set(key, bucket);
      }
      bucket.push(meal);
    }
  }

  const oneMonthBack = shiftMonthKey(currentMonthKey, -1);
  const earliestMonthKey = earliestMealDayKey ? earliestMealDayKey.slice(0, 7) : "";
  const minMonthKey =
    earliestMonthKey && earliestMonthKey < oneMonthBack ? earliestMonthKey : oneMonthBack;

  const prevMonthKey = shiftMonthKey(safeMonthKey, -1);
  const nextMonthKey = shiftMonthKey(safeMonthKey, 1);
  const canGoPrev = safeMonthKey > minMonthKey;
  const canGoNext = safeMonthKey < currentMonthKey;

  const days = [];
  const daysByKey = new Map();
  let loggedDaysCount = 0;
  let lastLoggedDayKey = null;
  let monthMaxKcal = 0;

  for (let dayNum = 1; dayNum <= daysInMonth; dayNum += 1) {
    const dayKey = makeDayKey(year, month, dayNum);
    const isToday = dayKey === safeTodayKey;
    const isFuture = dayKey > safeTodayKey;
    const dayMeals = mealsByDay.get(dayKey) || [];
    const allItems = [];
    for (let j = 0; j < dayMeals.length; j += 1) {
      const items = dayMeals[j]?.items;
      if (Array.isArray(items)) {
        for (let k = 0; k < items.length; k += 1) {
          if (items[k] && typeof items[k] === "object") {
            allItems.push(items[k]);
          }
        }
      }
    }
    const totals = calculateMealTotals(allItems);
    const mealCount = dayMeals.length;
    const hasLogs = mealCount > 0 && allItems.length > 0;
    const waterMl = getWaterForDay(safeWater, dayKey);

    if (hasLogs && !isFuture) {
      loggedDaysCount += 1;
      lastLoggedDayKey = dayKey;
      if (totals.kcal > monthMaxKcal) monthMaxKcal = totals.kcal;
    }

    const mealWord = mealCount === 1 ? "meal" : "meals";
    const ariaLabel = hasLogs
      ? `${dayNum} ${monthName}, ${formatNumber(totals.kcal)} kcal, ${mealCount} ${mealWord}`
      : `${dayNum} ${monthName}, nothing logged`;

    const dayObj = {
      dayKey,
      dayNum,
      isToday,
      isFuture,
      hasLogs,
      mealCount,
      kcal: totals.kcal,
      protein: totals.protein,
      carbs: totals.carbs,
      fat: totals.fat,
      waterMl,
      totals,
      meals: dayMeals,
      ariaLabel
    };
    days.push(dayObj);
    daysByKey.set(dayKey, dayObj);
  }

  let defaultSelectedDayKey = null;
  if (safeMonthKey === currentMonthKey) {
    defaultSelectedDayKey = safeTodayKey;
  } else if (lastLoggedDayKey) {
    defaultSelectedDayKey = lastLoggedDayKey;
  }

  return {
    todayKey: safeTodayKey,
    currentMonthKey,
    monthKey: safeMonthKey,
    year,
    month,
    monthName,
    monthTitle,
    daysInMonth,
    leadingBlanks,
    minMonthKey,
    prevMonthKey,
    nextMonthKey,
    prevMonthLabel: formatMonthTitle(prevMonthKey),
    nextMonthLabel: formatMonthTitle(nextMonthKey),
    canGoPrev,
    canGoNext,
    days,
    daysByKey,
    loggedDaysCount,
    lastLoggedDayKey,
    monthMaxKcal,
    defaultSelectedDayKey
  };
}

/**
 * Build the month vertical-bar chart model for the selected macro tab.
 */
export function buildMonthChartModel(monthDaysModel, { macro = "protein", targets = null } = {}) {
  const selectedMacro = normalizeWeekMacro(macro);
  const option =
    WEEK_MACRO_OPTIONS.find((o) => o.key === selectedMacro) || WEEK_MACRO_OPTIONS[1];
  const days = Array.isArray(monthDaysModel?.days) ? monthDaysModel.days : [];
  const daysInMonth = Number(monthDaysModel?.daysInMonth) || days.length || 30;
  const monthName = monthDaysModel?.monthName || "";
  const monthTitle = monthDaysModel?.monthTitle || "";

  const targetValue =
    targets && typeof targets === "object" && targets.valid !== false
      ? getPositiveInt(targets[selectedMacro])
      : null;
  const hasTarget = targetValue !== null;

  let loggedCount = 0;
  let sum = 0;
  let maxDayValue = 0;
  let onTargetDaysCount = 0;
  let peakDay = null;

  for (let i = 0; i < days.length; i += 1) {
    const day = days[i];
    if (!day || !day.hasLogs || day.isFuture) continue;
    const rawVal = Number(day[selectedMacro]);
    const val = Number.isFinite(rawVal) && rawVal > 0 ? Math.round(rawVal) : 0;
    loggedCount += 1;
    sum += val;
    if (val > maxDayValue) {
      maxDayValue = val;
      peakDay = day;
    }
    if (hasTarget) {
      const isHit =
        selectedMacro === "protein"
          ? val >= targetValue * 0.9
          : val >= targetValue * 0.9 && val <= targetValue * 1.1;
      if (isHit) onTargetDaysCount += 1;
    }
  }

  const average = loggedCount > 0 ? Math.round(sum / loggedCount) : 0;
  const fallbackMax = MONTH_CHART_FALLBACK_MAX[selectedMacro] || 60;
  const scaleMax = Math.max(targetValue || 0, maxDayValue, hasTarget ? targetValue : fallbackMax) * 1.15;
  const targetPct = hasTarget
    ? Math.min(94, Math.max(6, (targetValue / scaleMax) * 100))
    : null;
  const targetLabel = hasTarget
    ? selectedMacro === "kcal"
      ? `Target ${formatNumberUnit(formatNumber(targetValue), "kcal")}`
      : `Target ${formatNumberUnit(formatNumber(targetValue), "g")}`
    : null;

  const avgText =
    selectedMacro === "kcal"
      ? formatNumberUnit(formatNumber(average), "kcal")
      : formatNumberUnit(formatNumber(average), "g");
  const loggedDayWord = loggedCount === 1 ? "day" : "days";
  const onTargetDayWord = onTargetDaysCount === 1 ? "day" : "days";

  const summaryLine =
    loggedCount > 0
      ? hasTarget
        ? `Average ${avgText} a day over ${loggedCount} ${loggedDayWord} logged. On target on ${onTargetDaysCount} ${onTargetDayWord}.`
        : `Average ${avgText} a day over ${loggedCount} ${loggedDayWord} logged.`
      : "";

  const sparseNote =
    loggedCount === 1 || loggedCount === 2 ? "Your month fills up as you log." : "";
  const emptyMessage = `Nothing logged in ${monthName}.`;

  const bars = days.map((day) => {
    const rawVal = Number(day[selectedMacro]);
    const value = Number.isFinite(rawVal) && rawVal > 0 ? Math.round(rawVal) : 0;
    const barPct =
      day.hasLogs && !day.isFuture && value > 0
        ? Math.min(100, Math.max(4, (value / scaleMax) * 100))
        : 0;
    const valueText =
      selectedMacro === "kcal"
        ? formatNumberUnit(formatNumber(value), "kcal")
        : formatNumberUnit(formatNumber(value), "g");
    const ariaLabel = day.hasLogs && !day.isFuture
      ? `${day.dayNum} ${monthName}: ${valueText}`
      : `${day.dayNum} ${monthName}: nothing logged`;
    return {
      dayKey: day.dayKey,
      dayNum: day.dayNum,
      value,
      barPct,
      hasLogs: day.hasLogs && !day.isFuture,
      isFuture: day.isFuture,
      ariaLabel
    };
  });

  const ticks = [1, 8, 15, 22, 29]
    .filter((n) => n <= daysInMonth)
    .map((dayNum) => ({
      dayNum,
      leftPct: ((dayNum - 0.5) / daysInMonth) * 100
    }));

  const unitPlain = selectedMacro === "kcal" ? "kcal" : "g";
  const srParts = [
    `${monthTitle} daily ${option.word} chart.`,
    summaryLine.replace(/\u00A0/g, " ")
  ];
  if (hasTarget) {
    srParts.push(`Target is ${formatNumber(targetValue)} ${unitPlain}.`);
  }
  if (peakDay) {
    srParts.push(
      `Highest logged day was ${peakDay.dayNum} ${monthName} with ${formatNumber(maxDayValue)} ${unitPlain}.`
    );
  }

  return {
    macro: selectedMacro,
    option,
    macroOptions: WEEK_MACRO_OPTIONS,
    loggedDaysCount: loggedCount,
    average,
    onTargetDaysCount,
    hasTarget,
    targetValue,
    targetLabel,
    targetPct,
    scaleMax,
    summaryLine,
    sparseNote,
    emptyMessage,
    bars,
    ticks,
    srDescription: srParts.filter(Boolean).join(" ")
  };
}

/**
 * Build the inline detail panel data for the currently selected calendar day.
 */
export function buildSelectedDayDetail(
  monthDaysModel,
  {
    selectedDayKey = null,
    targets = null,
    skippedMealsByDate = {}
  } = {}
) {
  if (!selectedDayKey || !monthDaysModel?.daysByKey) return null;
  const day = monthDaysModel.daysByKey.get(selectedDayKey);
  if (!day) return null;

  const safeSkipped =
    skippedMealsByDate && typeof skippedMealsByDate === "object"
      ? skippedMealsByDate[selectedDayKey] || null
      : null;
  const allSlots = buildDaySlots(day.meals, selectedDayKey, safeSkipped);
  const visibleSlots = allSlots.filter((s) => s.hasMeals || s.isSkipped);
  const hasMeals = visibleSlots.some((s) => s.hasMeals);
  const totals = day.totals;

  const validTargets =
    targets && typeof targets === "object" && targets.valid !== false ? targets : null;
  const kcalTarget = validTargets ? getPositiveInt(validTargets.kcal) : null;
  const proteinTarget = validTargets ? getPositiveInt(validTargets.protein) : null;
  const carbsTarget = validTargets ? getPositiveInt(validTargets.carbs) : null;
  const fatTarget = validTargets ? getPositiveInt(validTargets.fat) : null;

  const kcalLine = formatTodayBarLabel("kcal", totals.kcal, kcalTarget);
  const macrosLine =
    proteinTarget !== null || carbsTarget !== null || fatTarget !== null
      ? [
          `${formatTodayBarLabel("protein", totals.protein, proteinTarget)} protein`,
          `${formatTodayBarLabel("carbs", totals.carbs, carbsTarget)} carbs`,
          `${formatTodayBarLabel("fat", totals.fat, fatTarget)} fat`
        ].join(", ")
      : formatMacroLine(totals);
  const waterLine = day.waterMl > 0 ? `Water: ${formatWaterTotal(day.waterMl)}` : "";

  return {
    dayKey: selectedDayKey,
    heading: formatFullDayHeading(selectedDayKey),
    hasMeals,
    isFuture: day.isFuture,
    canAddMeal: !day.isFuture,
    totals,
    kcalLine,
    macrosLine,
    waterLine,
    missingMacrosNotice: totals.missingMacrosNotice || "",
    slots: visibleSlots
  };
}
