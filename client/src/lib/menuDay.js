import { getWeekdayName, MEAL_TYPES } from "./dayBoundary.js";

function hasAnyDishes(menuDay) {
  if (!menuDay?.meals) return false;
  return MEAL_TYPES.some(
    (type) => Array.isArray(menuDay.meals[type]) && menuDay.meals[type].length > 0
  );
}

/**
 * Find the menu day entry matching dayKey's weekday, falling back to "any".
 * @param {object | null} menu
 * @param {string} dayKey
 * @returns {object | null}
 */
export function findMenuDayForDate(menu, dayKey) {
  if (!menu || !Array.isArray(menu.days) || menu.days.length === 0) {
    return null;
  }
  const weekday = getWeekdayName(dayKey);
  const exact = menu.days.find((d) => d && d.day === weekday);
  if (exact && hasAnyDishes(exact)) return exact;
  const anyDay = menu.days.find((d) => d && d.day === "any");
  if (anyDay && hasAnyDishes(anyDay)) return anyDay;
  return exact || anyDay || null;
}

/**
 * Extract flat array of dish names for today (optionally filtered to a specific mealType).
 * @param {object | null} menu
 * @param {string} dayKey
 * @param {string} [mealType]
 * @returns {Array<string>}
 */
export function getMenuDishNames(menu, dayKey, mealType) {
  const menuDay = findMenuDayForDate(menu, dayKey);
  if (!menuDay?.meals) return [];

  const types = mealType && MEAL_TYPES.includes(mealType) ? [mealType] : MEAL_TYPES;
  const names = [];
  const seen = new Set();

  for (const type of types) {
    const list = Array.isArray(menuDay.meals[type]) ? menuDay.meals[type] : [];
    for (const entry of list) {
      const dish = typeof entry?.dish === "string" ? entry.dish.trim().slice(0, 80) : "";
      if (!dish) continue;
      const key = dish.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(dish);
      if (names.length >= 40) return names;
    }
  }
  return names;
}
