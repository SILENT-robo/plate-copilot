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
const WEEKDAYS_CAP = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday"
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
  const d =
    typeof input === "string"
      ? parseDayKey(input) || parseDayKey(getLogicalDayKey(input)) || toValidDate(input)
      : parseDayKey(getLogicalDayKey(input)) || toValidDate(input);
  const weekday = WEEKDAYS_SHORT[d.getDay()];
  const day = d.getDate();
  const month = MONTHS_SHORT[d.getMonth()];
  return `${weekday} ${day} ${month}`;
}

/**
 * Format a Date or timestamp as "28 Dec" using the 5 AM logical day boundary.
 * @param {string | Date | number} input
 * @returns {string}
 */
export function formatShortDate(input) {
  const d =
    typeof input === "string"
      ? parseDayKey(input) || parseDayKey(getLogicalDayKey(input)) || toValidDate(input)
      : parseDayKey(getLogicalDayKey(input)) || toValidDate(input);
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
}

/**
 * Format a dayKey (YYYY-MM-DD) or Date as "Mon 28" for compact top bars.
 * @param {string | Date | number} input
 * @returns {string}
 */
export function formatCompactDayKey(input) {
  const d =
    typeof input === "string"
      ? parseDayKey(input) || parseDayKey(getLogicalDayKey(input)) || toValidDate(input)
      : parseDayKey(getLogicalDayKey(input)) || toValidDate(input);
  const weekday = WEEKDAYS_SHORT[d.getDay()];
  const day = d.getDate();
  return `${weekday} ${day}`;
}

/**
 * Format a dayKey, weekday name, or Date as the capitalized app day name ("Monday".."Sunday").
 * Never returns digits or a calendar date.
 * @param {string | Date | number} [input]
 * @returns {"Sunday" | "Monday" | "Tuesday" | "Wednesday" | "Thursday" | "Friday" | "Saturday"}
 */
export function formatAppDayName(input = new Date()) {
  if (typeof input === "string") {
    const trimmed = input.trim().toLowerCase();
    const idx = WEEKDAYS_LONG.indexOf(trimmed);
    if (idx !== -1) {
      return WEEKDAYS_CAP[idx];
    }
  }
  const d =
    typeof input === "string"
      ? parseDayKey(input) || parseDayKey(getLogicalDayKey(input)) || toValidDate(input)
      : parseDayKey(getLogicalDayKey(input)) || toValidDate(input);
  return WEEKDAYS_CAP[d.getDay()];
}

/**
 * Get lowercase weekday name ("monday".."sunday") for a dayKey or Date using 5 AM day boundary.
 * @param {string | Date | number} [input]
 * @returns {"sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday"}
 */
export function getWeekdayName(input = new Date()) {
  const d =
    typeof input === "string"
      ? parseDayKey(input) || parseDayKey(getLogicalDayKey(input)) || toValidDate(input)
      : parseDayKey(getLogicalDayKey(input)) || toValidDate(input);
  return WEEKDAYS_LONG[d.getDay()];
}

function getDaytimeClockSlot(hour) {
  if (hour >= DAY_START_HOUR && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "snacks";
  return "dinner";
}

/**
 * SINGLE canonical function for "which meal is it now" used across Home, Check,
 * Camera, suggestions, and agent context:
 * - After dinner time (22:00..23:59) and before 5 AM (00:00..04:59):
 *   returns "dinner" if dinner is not logged in `dayMeals`, otherwise "snacks" of the same day.
 * - During dinner time (19:00..21:59): returns "dinner".
 * - Earlier daytime hours (05:00..18:59): current clock slot if unlogged, else
 *   next unlogged forward slot, else "dinner".
 * @param {Array<object>} [dayMeals]
 * @param {Date | number | string} [now]
 * @returns {"breakfast" | "lunch" | "snacks" | "dinner"}
 */
export function getCurrentMealType(dayMeals = [], now = new Date()) {
  const d = toValidDate(now);
  const hour = d.getHours();
  const list = Array.isArray(dayMeals) ? dayMeals : [];
  const loggedSet = new Set();
  for (const meal of list) {
    if (meal && MEAL_TYPES.includes(meal.mealType)) {
      loggedSet.add(meal.mealType);
    }
  }

  // After dinner time and before 5 AM: dinner if not logged, else snacks of the same day.
  if (hour >= 22 || hour < DAY_START_HOUR) {
    return loggedSet.has("dinner") ? "snacks" : "dinner";
  }

  // During dinner time (19:00..21:59)
  if (hour >= 19) {
    return "dinner";
  }

  const clockSlot = getDaytimeClockSlot(hour);
  if (loggedSet.size === 0) return clockSlot;
  if (MEAL_TYPES.every((type) => loggedSet.has(type))) return "dinner";
  if (!loggedSet.has(clockSlot)) return clockSlot;

  const startIdx = Math.max(0, MEAL_TYPES.indexOf(clockSlot));
  for (let i = startIdx + 1; i < MEAL_TYPES.length; i += 1) {
    if (!loggedSet.has(MEAL_TYPES[i])) {
      return MEAL_TYPES[i];
    }
  }

  return "dinner";
}

/**
 * Determine default meal type via the unified `getCurrentMealType`.
 * @param {Date | number | string} [input]
 * @param {Array<object>} [dayMeals]
 * @returns {"breakfast" | "lunch" | "snacks" | "dinner"}
 */
export function getDefaultMealType(input = new Date(), dayMeals = []) {
  return getCurrentMealType(dayMeals, input);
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

const MEAL_KEYWORD_RULES = [
  // Explicit meal-slot words (Devanagari checked via substring, ASCII via word boundary)
  {
    mealType: "breakfast",
    devanagari: ["नाश्ते", "नाश्ता", "नास्ता", "ब्रेकफास्ट", "सुबह"],
    ascii: /\b(?:breakfast|nashta|nashte|nasta|subah|morning|bfast|brunch)\b/i
  },
  {
    mealType: "lunch",
    devanagari: ["दोपहर", "लंच"],
    ascii: /\b(?:lunch|dopahar|dopeher|afternoon)\b/i
  },
  {
    mealType: "dinner",
    devanagari: ["रात", "डिनर"],
    ascii: /\b(?:dinner|raat|tonight|night|supper)\b/i
  },
  {
    mealType: "snacks",
    devanagari: ["शाम", "स्नैक्स", "स्नैक"],
    ascii: /\b(?:snacks?|evening|shaam|sham|tea\s*time|teatime|tiffin)\b/i
  },
  // Snack food cues when no explicit meal slot word was given
  {
    mealType: "snacks",
    devanagari: ["समोसा", "चाय", "पकौड़ा", "पकोड़ा", "मैगी", "कचौड़ी", "कचौरी"],
    ascii: /\b(?:samosas?|chai|tea|pakoras?|pakodas?|kachoris?|biscuits?|maggi|vada\s*pav|bhel|chaat|namkeen)\b/i
  }
];

function getClockMealType(input = new Date()) {
  const hour = toValidDate(input).getHours();
  if (hour >= 5 && hour <= 10) return "breakfast";
  if (hour >= 11 && hour <= 15) return "lunch";
  if (hour >= 16 && hour <= 19) return "snacks";
  return "dinner";
}

const LATE_NIGHT_DINNER_FOOD_RE =
  /(?:\b(?:rotis?|chapatis?|chappatis?|chappathis?|phulkas?|fulkas?|parathas?|paranthas?|paratas?|naans?|kulchas?|puris?|pooris?|bhaturas?|bhature|bhakri|thepla|bread|rice|chawal|pulao|pulav|biryani|khichdi|dals?|daals?|dhals?|rajma|chole|chhole|sambar|sambhar|rasam|kadhi|sabzis?|sabjis?|subzis?|subjis?|bhaji|bhindi|gobi|gobhi|baingan|palak|paneer|matar|aloo|lauki|karela|curry|gravy|masala|korma|makhani)\b|रोटी|रोटियां|रोटियाँ|चपाती|फुलका|पराठा|पराठे|नान|कुलचा|पूरी|पूड़ी|ब्रेड|चावल|पुलाव|बिरयानी|खिचड़ी|दाल|राजमा|छोले|सांभर|कढ़ी|सब्जी|सब्ज़ी|भिंडी|गोभी|पनीर|करी|ग्रेवी)/i;

const LATE_NIGHT_SNACK_FOOD_RE =
  /(?:\b(?:biscuits?|cookies?|biskut|biskit|parle|oreo|marie|good\s*day|bourbon|tea|chai|coffee|maggi|maggie|yippee|noodles?|ramen|chips?|crisps?|lay'?s|kurkure|bingo|balaji|namkeen|bhujia|wafers?|fruits?|bananas?|kela|apples?|seb|mangoe?s?|aam|oranges?|santra|papaya|guava|grapes?|watermelon|pomegranate|anar|kiwi|dragon\s*fruit|pear|chikoo|samosas?|pakoras?|pakodas?|kachoris?|vada\s*pav|bhel|chaat|chocolate)\b|बिस्कुट|बिस्किट|चाय|कॉफी|मैगी|नूडल्स|चिप्स|कुरकुरे|फल|केला|केले|सेब|आम|संतरा|समोसा|पकौड़ा|कचौड़ी)/i;

/**
 * After 9 PM (21:00..23:59) and before 5 AM (00:00..04:59):
 * bread, rice, dal, sabzi, and curry go to "dinner" of the same logical day;
 * biscuits, tea, Maggi, chips, and fruit go to "snacks".
 * Returns null outside late-night hours or when no food cue matches.
 * @param {string} [text]
 * @param {Date | number | string} [now]
 * @returns {"dinner" | "snacks" | null}
 */
export function inferLateNightFoodMealType(text = "", now = new Date()) {
  const hour = toValidDate(now).getHours();
  if (!(hour >= 21 || hour < DAY_START_HOUR)) return null;
  const raw = typeof text === "string" ? text.trim() : "";
  if (!raw) return null;
  if (LATE_NIGHT_DINNER_FOOD_RE.test(raw)) return "dinner";
  if (LATE_NIGHT_SNACK_FOOD_RE.test(raw)) return "snacks";
  return null;
}

/**
 * Infer meal type from explicit English/Hinglish/Hindi meal words first,
 * then late-night food rules (9 PM..5 AM), then daytime snack cues,
 * otherwise from current meal-of-day logic.
 * Never returns breakfast at 8 PM or after midnight.
 * @param {string} [text]
 * @param {Date | number | string} [now]
 * @returns {"breakfast" | "lunch" | "snacks" | "dinner"}
 */
export function inferMealTypeFromClockAndText(text = "", now = new Date(), dayMeals = []) {
  const raw = typeof text === "string" ? text.trim() : "";
  if (raw) {
    const lower = raw.toLowerCase();
    // Explicit meal-slot rules (first 4 entries) always win over food cues.
    for (let i = 0; i < 4; i += 1) {
      const rule = MEAL_KEYWORD_RULES[i];
      if (rule.devanagari.some((word) => lower.includes(word))) {
        return rule.mealType;
      }
      if (rule.ascii.test(lower)) {
        return rule.mealType;
      }
    }
    const lateNight = inferLateNightFoodMealType(raw, now);
    if (lateNight) return lateNight;
    for (let i = 4; i < MEAL_KEYWORD_RULES.length; i += 1) {
      const rule = MEAL_KEYWORD_RULES[i];
      if (rule.devanagari.some((word) => lower.includes(word))) {
        return rule.mealType;
      }
      if (rule.ascii.test(lower)) {
        return rule.mealType;
      }
    }
  }
  return getCurrentMealType(dayMeals, now);
}

/**
 * Choose which meal tab should open when reopening the app (delegates to `getCurrentMealType`).
 * @param {Array<object>} [dayMeals]
 * @param {Date | number | string} [now]
 * @returns {"breakfast" | "lunch" | "snacks" | "dinner"}
 */
export function pickMealTypeOnReopen(dayMeals = [], now = new Date()) {
  return getCurrentMealType(dayMeals, now);
}

export {
  extractDayMentionsFromText,
  extractExplicitDayFromText,
  resolveDayFromUserText
} from "./dayTextParser.js";
