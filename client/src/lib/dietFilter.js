const MEAL_KEYS = ["breakfast", "lunch", "snacks", "dinner"];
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
 * Filter a menu day and optional canteen items according to the user's diet.
 * Unknown types are excluded for vegetarian and eggetarian diets and counted
 * in excludedUnknownCount so the UI can inform the user.
 * @param {object | null | undefined} menuDay
 * @param {Array<object> | null | undefined} canteenItems
 * @param {"veg" | "egg" | "nonveg"} diet
 * @returns {{
 *   meals: { breakfast: string[], lunch: string[], snacks: string[], dinner: string[] },
 *   canteenItems: Array<{ name: string, priceRupees: number | null, type: string }>,
 *   excludedUnknownCount: number
 * }}
 */
export function filterMenuForDiet(menuDay, canteenItems, diet = "veg") {
  const normalizedDiet = ALLOWED_TYPES_BY_DIET[diet] ? diet : "veg";
  const allowedTypes = ALLOWED_TYPES_BY_DIET[normalizedDiet];
  const strictUnknownExclusion = isStrictDiet(normalizedDiet);

  const meals = {
    breakfast: [],
    lunch: [],
    snacks: [],
    dinner: []
  };

  let excludedUnknownCount = 0;
  const rawMeals = menuDay && typeof menuDay === "object" && menuDay.meals ? menuDay.meals : {};

  for (const mealKey of MEAL_KEYS) {
    const entries = Array.isArray(rawMeals[mealKey]) ? rawMeals[mealKey] : [];
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const dish = typeof entry.dish === "string" ? entry.dish.trim() : "";
      if (!dish) continue;

      const type = normalizeType(entry.type);
      if (allowedTypes.has(type)) {
        meals[mealKey].push(dish);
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
      const price =
        typeof item.priceRupees === "number" && Number.isFinite(item.priceRupees) && item.priceRupees >= 0
          ? item.priceRupees
          : null;
      filteredCanteen.push({
        name,
        priceRupees: price,
        type
      });
    } else if (strictUnknownExclusion && type === "unknown") {
      excludedUnknownCount += 1;
    }
  }

  return {
    meals,
    canteenItems: filteredCanteen,
    excludedUnknownCount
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
