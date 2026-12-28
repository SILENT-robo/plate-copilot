import { getCurrentMealType } from "../lib/dayBoundary.js";

/**
 * Time-of-day and menu-aware command suggestions for the Ask screen.
 * Always grounded in real dishes from the user's menu when available.
 */

function pickDishesFromSlot(menuDay, mealType, count = 2) {
  const list = menuDay?.meals?.[mealType];
  if (!Array.isArray(list) || list.length === 0) return [];
  const names = [];
  const seen = new Set();
  for (const entry of list) {
    const raw = typeof entry === "string" ? entry : entry?.dish || entry?.name || "";
    const trimmed = String(raw).trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(trimmed);
    if (names.length >= count) break;
  }
  return names;
}

function pickSwapPair(menuDay, mealType) {
  const dishes = pickDishesFromSlot(menuDay, mealType, 4);
  const nonStaple = dishes.filter(
    (d) => !/\b(chapati|roti|phulka|rice|chawal|tea|chai|coffee|water|pickle|chutney|papad|salad)\b/i.test(d)
  );
  if (nonStaple.length >= 2) {
    return [nonStaple[0], nonStaple[1]];
  }
  if (dishes.length >= 2) {
    return [dishes[0], dishes[1]];
  }
  return null;
}

function resolveMealSlotByHour(hour) {
  if (hour < 11) return "breakfast";
  if (hour < 16) return "lunch";
  if (hour < 19) return "snacks";
  return "dinner";
}

function formatLogExample(slotDishes, slot) {
  if (slotDishes.length >= 2) {
    return `had ${slotDishes[0].toLowerCase()} and ${slotDishes[1].toLowerCase()}`;
  }
  if (slotDishes.length === 1) {
    return `had ${slotDishes[0].toLowerCase()}`;
  }
  if (slot === "breakfast") return "had poha and tea";
  if (slot === "lunch") return "do roti, dal aur thoda dahi";
  if (slot === "snacks") return "had a banana and tea";
  return "had 2 chapati and dal";
}

/**
 * Build 5 concise, time-aware, menu-aware command suggestions for Ask.
 *
 * @param {object | null | undefined} menuDay
 * @param {Date | number | string} [now]
 * @returns {string[]}
 */
export function buildTimeAwareSuggestions(menuDayOrOpts = null, now = new Date(), dayMeals = []) {
  let menuDay = menuDayOrOpts;
  let refNow = now;
  let refDayMeals = dayMeals;
  if (
    menuDayOrOpts &&
    typeof menuDayOrOpts === "object" &&
    !menuDayOrOpts.meals &&
    ("now" in menuDayOrOpts || "dayMeals" in menuDayOrOpts || "menuDay" in menuDayOrOpts)
  ) {
    menuDay = menuDayOrOpts.menuDay || null;
    refNow = menuDayOrOpts.now ?? new Date();
    refDayMeals = Array.isArray(menuDayOrOpts.dayMeals) ? menuDayOrOpts.dayMeals : [];
  }
  const dateObj = refNow instanceof Date ? refNow : new Date(refNow ?? Date.now());
  const validDate = Number.isNaN(dateObj.getTime()) ? new Date() : dateObj;
  const currentSlot = getCurrentMealType(refDayMeals, validDate);
  const currentDishes = pickDishesFromSlot(menuDay, currentSlot, 3);

  // Pick a sensible swap suggestion from the next upcoming meal on the menu
  const nextSlot =
    currentSlot === "breakfast"
      ? "lunch"
      : currentSlot === "lunch"
        ? "dinner"
        : currentSlot === "snacks"
          ? "dinner"
          : "breakfast";
  const swapPair = pickSwapPair(menuDay, nextSlot) || pickSwapPair(menuDay, currentSlot);
  const swapLine = swapPair
    ? nextSlot === "breakfast" && currentSlot === "dinner"
      ? `swap ${swapPair[0].toLowerCase()} for ${swapPair[1].toLowerCase()} tomorrow`
      : `swap ${swapPair[0].toLowerCase()} for ${swapPair[1].toLowerCase()}`
    : currentSlot === "dinner"
      ? "plan a light breakfast tomorrow"
      : "plan a light dinner";

  const adviceLine =
    currentSlot === "breakfast"
      ? "what should I eat for breakfast?"
      : currentSlot === "lunch"
        ? "how much protein is left today?"
        : currentSlot === "snacks"
          ? "gym at 6, what should I eat?"
          : "₹60 and I missed dinner";

  const deleteLine =
    currentSlot === "breakfast"
      ? "delete today\u2019s breakfast"
      : currentSlot === "snacks"
        ? "delete today\u2019s snacks"
        : currentSlot === "dinner"
          ? "delete today\u2019s dinner"
          : "delete today\u2019s lunch";

  const suggestions = [
    formatLogExample(currentDishes, currentSlot),
    adviceLine,
    swapLine,
    "drank a bottle of water",
    deleteLine
  ];

  // Guarantee unique non-empty strings, max 5
  const out = [];
  const seen = new Set();
  for (const s of suggestions) {
    const clean = String(s || "").trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
  }
  return out.slice(0, 5);
}
