export const DAY_START_HOUR = 5;

export const MEAL_TYPES = ["breakfast", "lunch", "snacks", "dinner"];

export const MEAL_LABELS = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  snacks: "Snacks",
  dinner: "Dinner"
};

const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS_LONG = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday"
];
const MONTHS_SHORT = [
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

function toValidDate(input) {
  const date = input instanceof Date ? new Date(input.getTime()) : new Date(input ?? Date.now());
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

/**
 * Parse a YYYY-MM-DD dayKey into a local noon Date to avoid DST / UTC shift bugs.
 * @param {string} dayKey
 * @returns {Date | null}
 */
export function parseDayKey(dayKey) {
  if (typeof dayKey !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

/**
 * Compute the logical day key (YYYY-MM-DD) where a day runs 5:00 AM to 4:59:59 AM.
 * Always computes dynamically from local time.
 * @param {Date | number | string} [input]
 * @returns {string}
 */
export function getLogicalDayKey(input = new Date()) {
  const d = toValidDate(input);
  if (d.getHours() < DAY_START_HOUR) {
    d.setDate(d.getDate() - 1);
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Shift a YYYY-MM-DD dayKey by deltaDays.
 * @param {string} dayKey
 * @param {number} deltaDays
 * @returns {string}
 */
export function shiftDayKey(dayKey, deltaDays) {
  const d = parseDayKey(dayKey) || new Date();
  d.setDate(d.getDate() + deltaDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Format a dayKey (YYYY-MM-DD) or Date as "Mon 28 Dec", never "2026-12-28".
 * @param {string | Date | number} input
 * @returns {string}
 */
export function formatDayKey(input) {
  const d = typeof input === "string" ? parseDayKey(input) || toValidDate(input) : toValidDate(input);
  const weekday = WEEKDAYS_SHORT[d.getDay()];
  const day = d.getDate();
  const month = MONTHS_SHORT[d.getMonth()];
  return `${weekday} ${day} ${month}`;
}

/**
 * Format a Date or timestamp as "28 Dec".
 * @param {string | Date | number} input
 * @returns {string}
 */
export function formatShortDate(input) {
  const d = typeof input === "string" ? parseDayKey(input) || toValidDate(input) : toValidDate(input);
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
}

/**
 * Get lowercase weekday name ("monday".."sunday") for a dayKey or Date.
 * @param {string | Date | number} [input]
 * @returns {"sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday"}
 */
export function getWeekdayName(input = new Date()) {
  const d = typeof input === "string" ? parseDayKey(input) || toValidDate(input) : toValidDate(input);
  return WEEKDAYS_LONG[d.getDay()];
}

/**
 * Determine default meal type from local hour:
 * breakfast < 11, lunch < 16, snacks < 19, else dinner.
 * @param {Date | number | string} [input]
 * @returns {"breakfast" | "lunch" | "snacks" | "dinner"}
 */
export function getDefaultMealType(input = new Date()) {
  const d = toValidDate(input);
  const hour = d.getHours();
  if (hour < 11) return "breakfast";
  if (hour < 16) return "lunch";
  if (hour < 19) return "snacks";
  return "dinner";
}

/**
 * Human-readable label for a meal type.
 * @param {string} mealType
 * @returns {string}
 */
export function getMealLabel(mealType) {
  return MEAL_LABELS[mealType] || "Meal";
}

/**
 * Format a timestamp into a short local time string (e.g. "8:15 PM").
 * @param {number | string | Date} timestamp
 * @returns {string}
 */
export function formatMealTime(timestamp) {
  const d = toValidDate(timestamp);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
