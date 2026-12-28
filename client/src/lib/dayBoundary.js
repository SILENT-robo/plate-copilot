export const DAY_START_HOUR = 5;

export const MEAL_TYPES = ["breakfast", "lunch", "snacks", "dinner"];

export const MEAL_LABELS = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  snacks: "Snacks",
  dinner: "Dinner"
};

function toValidDate(input) {
  const date = input instanceof Date ? new Date(input.getTime()) : new Date(input ?? Date.now());
  return Number.isNaN(date.getTime()) ? new Date() : date;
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
