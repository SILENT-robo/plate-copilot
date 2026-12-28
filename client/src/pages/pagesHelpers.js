import { getAllergenLabel, normalizeAllergies, normalizeDislikes } from "../lib/allergens.js";
import { getLogicalDayKey, getMealLabel, MEAL_TYPES, shiftDayKey } from "../lib/dayBoundary.js";
import { formatMenuDate } from "../lib/dietFilter.js";
import { formatAllergenModifier, formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { calculateMealTotals, formatNumber } from "../lib/nutrition.js";
import { generateUuidV4 } from "../lib/uuid.js";

export const WEEKDAY_KEYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday"
];

export const WEEKDAY_SHORT_LABELS = {
  monday: "Mon",
  tuesday: "Tue",
  wednesday: "Wed",
  thursday: "Thu",
  friday: "Fri",
  saturday: "Sat",
  sunday: "Sun",
  any: "Daily"
};

export const WEEKDAY_FULL_LABELS = {
  monday: "Monday",
  tuesday: "Tuesday",
  wednesday: "Wednesday",
  thursday: "Thursday",
  friday: "Friday",
  saturday: "Saturday",
  sunday: "Sunday",
  any: "Every day"
};

export const DISH_TYPE_OPTIONS = [
  { value: "veg", label: "Veg" },
  { value: "egg", label: "Egg" },
  { value: "nonveg", label: "Non-veg" },
  { value: "unknown", label: "Unclear" }
];

export const DISH_TYPE_LABELS = {
  veg: "Veg",
  egg: "Egg",
  nonveg: "Non-veg",
  unknown: "Unclear"
};

export const MAX_DISLIKE_ITEMS = 30;
export const MAX_DISLIKE_LENGTH = 50;

/**
 * Format "Mess menu" row value for MoreScreen (e.g. "From 28 Dec" or "Not added").
 */
export function formatMenuRowValue(menu) {
  const days = Array.isArray(menu?.days) ? menu.days : [];
  if (days.length === 0) return "Not added";
  const dateText = formatMenuDate(menu?.uploadedAt);
  return dateText ? `From ${dateText}` : "Added";
}

/**
 * Format "You and your targets" row value for MoreScreen (e.g. "2,680\u00A0kcal" or "Not set").
 */
export function formatTargetsRowValue(targetsOrResult) {
  const kcal = Number(targetsOrResult?.kcal);
  if (
    targetsOrResult?.valid === false ||
    !Number.isFinite(kcal) ||
    kcal <= 0
  ) {
    return "Not set";
  }
  return formatNumberUnit(formatNumber(kcal), "kcal");
}

/**
 * Format "Allergies and dislikes" row value for MoreScreen (e.g. "None" or "Milk, peanut").
 */
export function formatAllergiesRowValue(allergies = [], dislikes = []) {
  const normAllergies = normalizeAllergies(allergies);
  const safeDislikes = normalizeDislikes(dislikes);

  if (normAllergies.length === 0 && safeDislikes.length === 0) {
    return "None";
  }

  const labels = normAllergies.map((id) => formatAllergenModifier(id) || getAllergenLabel(id));
  if (labels.length > 0) {
    const shown = labels.slice(0, 2);
    const formatted = shown.map((label, idx) =>
      idx === 0 ? label : label.toLowerCase()
    );
    const extra = labels.length - shown.length;
    if (extra > 0) return `${formatted.join(", ")} +${extra}`;
    if (safeDislikes.length > 0) return `${formatted.join(", ")} +${safeDislikes.length}`;
    return formatted.join(", ");
  }

  return `${safeDislikes.length} ${safeDislikes.length === 1 ? "dislike" : "dislikes"}`;
}

/**
 * Format "Favourites" row value for MoreScreen (count string).
 */
export function formatFavouritesRowValue(favourites = []) {
  const count = Array.isArray(favourites) ? favourites.length : 0;
  return String(count);
}

/**
 * Count workouts logged in the last 7 logical days (including today).
 */
export function countWorkoutsThisWeek(workouts = [], now = new Date()) {
  if (!Array.isArray(workouts) || workouts.length === 0) return 0;
  const todayKey = getLogicalDayKey(now);
  const weekStartKey = shiftDayKey(todayKey, -6);

  let count = 0;
  for (const w of workouts) {
    if (!w || typeof w !== "object") continue;
    let wKey = typeof w.dayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(w.dayKey)
      ? w.dayKey
      : "";
    if (!wKey && (typeof w.timestamp === "number" || typeof w.createdAt === "number")) {
      wKey = getLogicalDayKey(w.timestamp ?? w.createdAt);
    } else if (!wKey && typeof w.date === "string") {
      wKey = /^\d{4}-\d{2}-\d{2}$/.test(w.date) ? w.date : getLogicalDayKey(w.date);
    }
    if (!wKey) continue;
    if (wKey >= weekStartKey && wKey <= todayKey) {
      count += 1;
    }
  }
  return count;
}

/**
 * Format "Gym" row value for MoreScreen (e.g. "2 this week").
 */
export function formatGymRowValue(workouts = [], now = new Date()) {
  const count = countWorkoutsThisWeek(workouts, now);
  return `${count} this week`;
}

/**
 * Format "Weight" row value for MoreScreen (e.g. "68\u00A0kg" or "Not added").
 */
export function formatWeightRowValue(weightLogs = [], profile = null) {
  const logs = Array.isArray(weightLogs) ? weightLogs : [];
  let latestWeight = null;
  let latestTime = -Infinity;

  for (const entry of logs) {
    if (!entry || typeof entry !== "object") continue;
    const rawW = Number(entry.weightKg ?? entry.kg ?? entry.weight);
    if (!Number.isFinite(rawW) || rawW <= 0) continue;
    const rawT =
      typeof entry.timestamp === "number"
        ? entry.timestamp
        : typeof entry.date === "string"
          ? Date.parse(entry.date)
          : 0;
    const t = Number.isFinite(rawT) ? rawT : 0;
    if (t >= latestTime) {
      latestTime = t;
      latestWeight = rawW;
    }
  }

  if (latestWeight === null) {
    const profileWeight = Number(profile?.weightKg);
    if (Number.isFinite(profileWeight) && profileWeight > 0) {
      latestWeight = profileWeight;
    }
  }

  if (latestWeight === null) return "Not added";
  const displayNum = Number.isInteger(latestWeight)
    ? String(latestWeight)
    : latestWeight.toFixed(1).replace(/\.0$/, "");
  return formatNumberUnit(displayNum, "kg");
}

/**
 * Format "Account and backup" row value for MoreScreen ("Off", "Synced", or email).
 */
export function formatAccountRowValue(user = null, syncStatus = "idle") {
  if (!user) return "Off";
  if (syncStatus === "syncing") return "Syncing…";
  if (syncStatus === "error") return "Error";
  if (syncStatus === "synced") return "Synced";
  return user.email || "On";
}

/**
 * Return weekday key ("monday".."sunday") for a Date/timestamp.
 */
export function getTodayWeekdayKey(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const map = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  return map[Number.isNaN(d.getTime()) ? 1 : d.getDay()] || "monday";
}

/**
 * Choose initial active day tab for MessMenuScreen.
 */
export function pickInitialMenuDay(menu, now = new Date()) {
  const days = Array.isArray(menu?.days) ? menu.days : [];
  const today = getTodayWeekdayKey(now);
  if (days.length === 0) return today;
  if (days.some((d) => d?.day === today)) return today;
  if (days.some((d) => d?.day === "any")) return today;
  return WEEKDAY_KEYS.includes(days[0]?.day) ? days[0].day : today;
}

/**
 * Look up a day entry for the selected weekday tab (falling back to "any").
 */
export function getMenuDayEntry(menu, dayKey) {
  const days = Array.isArray(menu?.days) ? menu.days : [];
  return days.find((d) => d?.day === dayKey) || days.find((d) => d?.day === "any") || null;
}

/**
 * Format a single dish name cleanly (sentence-case English, Hindi untouched).
 */
export function formatMenuDishLabel(name) {
  return formatDishName(name);
}

/**
 * Join a list of dish entries for display ("Poha, boiled egg, banana, tea").
 */
export function formatMealDishSummary(dishes = []) {
  if (!Array.isArray(dishes) || dishes.length === 0) return "";
  return dishes
    .map((entry, idx) => {
      const formatted = formatDishName(typeof entry === "string" ? entry : entry?.dish || "");
      if (!formatted) return "";
      if (idx === 0) return formatted;
      // Preserve Devanagari/Hindi untouched, lowercase leading ASCII letter after the first item
      if (/[\u0900-\u097F]/.test(formatted)) return formatted;
      return formatted.charAt(0).toLowerCase() + formatted.slice(1);
    })
    .filter(Boolean)
    .join(", ");
}

/**
 * Format a dish name inside a meal's comma-separated list (first capital, subsequent lowercase English).
 */
export function formatDishInSentenceList(name, index = 0) {
  const formatted = formatDishName(name);
  if (!formatted) return "";
  if (index === 0) return formatted;
  if (/[\u0900-\u097F]/.test(formatted)) return formatted;
  return formatted.charAt(0).toLowerCase() + formatted.slice(1);
}

function normalizeDishType(type) {
  if (type === "veg" || type === "egg" || type === "nonveg" || type === "unknown") {
    return type;
  }
  return "unknown";
}

/**
 * Pure helper: rename / re-type a dish inside a stored menu object.
 */
export function updateMenuDish(menu, dayKey, mealType, dishId, patch = {}) {
  if (!menu || !Array.isArray(menu.days) || !MEAL_TYPES.includes(mealType)) return menu;
  const cleanName = patch.dish !== undefined ? formatDishName(patch.dish).slice(0, 80) : undefined;
  if (cleanName !== undefined && !cleanName) return menu;

  const nextDays = menu.days.map((dayEntry) => {
    if (dayEntry?.day !== dayKey) return dayEntry;
    const current = Array.isArray(dayEntry.meals?.[mealType]) ? dayEntry.meals[mealType] : [];
    const nextList = current.map((item) => {
      if (item?.id !== dishId) return item;
      return {
        ...item,
        dish: cleanName !== undefined ? cleanName : item.dish,
        type: patch.type !== undefined ? normalizeDishType(patch.type) : normalizeDishType(item.type)
      };
    });
    return {
      ...dayEntry,
      meals: {
        ...dayEntry.meals,
        [mealType]: nextList
      }
    };
  });

  return { ...menu, days: nextDays };
}

/**
 * Pure helper: remove a dish by ID from a stored menu object.
 */
export function removeMenuDish(menu, dayKey, mealType, dishId) {
  if (!menu || !Array.isArray(menu.days) || !MEAL_TYPES.includes(mealType)) return menu;
  const nextDays = menu.days.map((dayEntry) => {
    if (dayEntry?.day !== dayKey) return dayEntry;
    const current = Array.isArray(dayEntry.meals?.[mealType]) ? dayEntry.meals[mealType] : [];
    return {
      ...dayEntry,
      meals: {
        ...dayEntry.meals,
        [mealType]: current.filter((item) => item?.id !== dishId)
      }
    };
  });
  return { ...menu, days: nextDays };
}

/**
 * Pure helper: add a dish to a day/meal slot (creates the day entry if missing).
 */
export function addMenuDish(menu, dayKey, mealType, input = {}, idGen = generateUuidV4) {
  if (!MEAL_TYPES.includes(mealType)) return menu;
  const cleanName = formatDishName(input.dish || "").slice(0, 80);
  if (!cleanName) return menu;

  const newItem = {
    id: input.id || idGen(),
    dish: cleanName,
    type: normalizeDishType(input.type || "veg")
  };

  const baseDays = Array.isArray(menu?.days) ? menu.days : [];
  const hasDay = baseDays.some((d) => d?.day === dayKey);

  const nextDays = hasDay
    ? baseDays.map((dayEntry) => {
        if (dayEntry?.day !== dayKey) return dayEntry;
        const current = Array.isArray(dayEntry.meals?.[mealType]) ? dayEntry.meals[mealType] : [];
        return {
          ...dayEntry,
          meals: {
            ...dayEntry.meals,
            [mealType]: [...current, newItem]
          }
        };
      })
    : [
        ...baseDays,
        {
          day: dayKey,
          meals: {
            breakfast: [],
            lunch: [],
            snacks: [],
            dinner: [],
            [mealType]: [newItem]
          }
        }
      ];

  return {
    uploadedAt: menu?.uploadedAt ?? Date.now(),
    ...menu,
    days: nextDays
  };
}

/**
 * Format canteen item price with ₹ symbol (returns "" when missing).
 */
export function formatCanteenPrice(priceRupees) {
  if (typeof priceRupees !== "number" || !Number.isFinite(priceRupees) || priceRupees < 0) {
    return "";
  }
  return `₹${Math.round(priceRupees)}`;
}

/**
 * Parse price text input into a non-negative integer or null.
 */
export function parseCanteenPrice(rawText) {
  const trimmed = String(rawText ?? "").trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed);
}

/**
 * Pure helper: add a canteen item.
 */
export function addCanteenItem(canteen, input = {}, idGen = generateUuidV4) {
  const cleanName = formatDishName(input.name || "").slice(0, 80);
  if (!cleanName) return canteen;
  const priceRupees =
    input.priceRupees !== undefined
      ? typeof input.priceRupees === "number" && Number.isFinite(input.priceRupees) && input.priceRupees >= 0
        ? Math.round(input.priceRupees)
        : null
      : parseCanteenPrice(input.priceText);

  const newItem = {
    id: input.id || idGen(),
    name: cleanName,
    priceRupees,
    type: normalizeDishType(input.type || "veg")
  };

  const existing = Array.isArray(canteen?.items) ? canteen.items : [];
  return {
    uploadedAt: canteen?.uploadedAt ?? Date.now(),
    ...canteen,
    items: [...existing, newItem]
  };
}

/**
 * Pure helper: update an existing canteen item.
 */
export function updateCanteenItem(canteen, itemId, patch = {}) {
  const existing = Array.isArray(canteen?.items) ? canteen.items : [];
  const cleanName = patch.name !== undefined ? formatDishName(patch.name).slice(0, 80) : undefined;
  if (cleanName !== undefined && !cleanName) return canteen;

  const nextItems = existing.map((item) => {
    if (item?.id !== itemId) return item;
    const nextPrice =
      patch.priceRupees !== undefined
        ? patch.priceRupees
        : patch.priceText !== undefined
          ? parseCanteenPrice(patch.priceText)
          : item.priceRupees;
    return {
      ...item,
      name: cleanName !== undefined ? cleanName : item.name,
      priceRupees:
        typeof nextPrice === "number" && Number.isFinite(nextPrice) && nextPrice >= 0
          ? Math.round(nextPrice)
          : null,
      type: patch.type !== undefined ? normalizeDishType(patch.type) : normalizeDishType(item.type)
    };
  });

  return { ...canteen, items: nextItems };
}

/**
 * Pure helper: remove a canteen item by ID.
 */
export function removeCanteenItem(canteen, itemId) {
  const existing = Array.isArray(canteen?.items) ? canteen.items : [];
  return {
    ...canteen,
    items: existing.filter((item) => item?.id !== itemId)
  };
}

/**
 * Validate and append a custom dislike.
 */
export function addCustomDislike(dislikes = [], rawInput = "") {
  const list = Array.isArray(dislikes) ? dislikes : [];
  const trimmed = String(rawInput || "").trim().slice(0, MAX_DISLIKE_LENGTH);
  if (!trimmed) {
    return { ok: false, dislikes: list, error: "Type a dish or ingredient to avoid." };
  }
  const existingKeys = new Set(list.map((d) => String(d || "").trim().toLowerCase()));
  if (existingKeys.has(trimmed.toLowerCase())) {
    return { ok: true, dislikes: list, error: "" };
  }
  if (list.length >= MAX_DISLIKE_ITEMS) {
    return {
      ok: false,
      dislikes: list,
      error: `You can list up to ${MAX_DISLIKE_ITEMS} items to avoid.`
    };
  }
  return { ok: true, dislikes: [...list, trimmed], error: "" };
}

/**
 * Remove a custom dislike by index.
 */
export function removeCustomDislike(dislikes = [], indexToRemove) {
  const list = Array.isArray(dislikes) ? dislikes : [];
  return list.filter((_, idx) => idx !== indexToRemove);
}

/**
 * Build display metadata for a saved favourite.
 */
export function formatFavouriteSummary(fav) {
  const items = Array.isArray(fav?.items) ? fav.items : [];
  const totals = calculateMealTotals(items);
  const mealLabel = getMealLabel(fav?.mealType);
  const dishesText = items
    .map((it) => formatDishName(it?.item || it?.dish || it?.name || ""))
    .filter(Boolean)
    .join(", ");
  return {
    name: fav?.name ? formatDishName(fav.name) : `${mealLabel} favourite`,
    mealLabel,
    kcalText: formatNumberUnit(formatNumber(totals.kcal), "kcal"),
    proteinText: `${formatNumberUnit(Math.round(totals.protein), "g")} protein`,
    itemCountText: `${items.length} ${items.length === 1 ? "item" : "items"}`,
    dishesText,
    totals
  };
}

/**
 * Compute real counts and storyboard sentence for WipeScreen.
 * Example: "That’s 46 meals, your menu, plans, weight, workouts and favourites. It can’t be undone."
 */
export function computeWipeSummary({
  meals = [],
  menu = null,
  plansByDate = null,
  plans = null,
  weightLogs = [],
  workouts = [],
  favourites = [],
  canteen = null,
  notes = null
} = {}) {
  const mealCount = Array.isArray(meals) ? meals.length : 0;
  const hasMenu = Array.isArray(menu?.days) && menu.days.length > 0;
  const planObj = plansByDate || plans;
  const planCount =
    planObj && typeof planObj === "object"
      ? Array.isArray(planObj)
        ? planObj.length
        : Object.keys(planObj).filter((k) => planObj[k]).length
      : 0;
  const weightCount = Array.isArray(weightLogs) ? weightLogs.length : 0;
  const workoutCount = Array.isArray(workouts) ? workouts.length : 0;
  const favouriteCount = Array.isArray(favourites) ? favourites.length : 0;
  const canteenCount = Array.isArray(canteen?.items) ? canteen.items.length : 0;
  const noteCount =
    notes && typeof notes === "object"
      ? Array.isArray(notes)
        ? notes.length
        : Object.values(notes).filter((v) => typeof v === "string" && v.trim()).length
      : 0;

  const parts = [];
  parts.push(
    mealCount === 1
      ? `${formatNumber(mealCount)} meal`
      : `${formatNumber(mealCount)} meals`
  );
  if (hasMenu) parts.push("your menu");
  if (planCount > 0) parts.push("plans");
  if (weightCount > 0) parts.push("weight");
  if (workoutCount > 0) parts.push("workouts");
  if (favouriteCount > 0) parts.push("favourites");
  if (canteenCount > 0) parts.push("canteen prices");
  if (noteCount > 0) parts.push("notes");

  let joined;
  if (parts.length === 1) {
    joined = parts[0];
  } else {
    joined = `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  }

  const sentence = `That’s ${joined}. It can’t be undone.`;

  return {
    mealCount,
    hasMenu,
    planCount,
    weightCount,
    workoutCount,
    favouriteCount,
    canteenCount,
    noteCount,
    sentence
  };
}

/**
 * Format last-synced timestamp for AccountScreen.
 */
export function formatLastSyncedText(lastSyncedAt) {
  if (!lastSyncedAt) return "Not synced yet";
  const date = lastSyncedAt instanceof Date ? lastSyncedAt : new Date(lastSyncedAt);
  if (Number.isNaN(date.getTime())) return "Not synced yet";
  try {
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    });
  } catch {
    return date.toLocaleTimeString();
  }
}

/**
 * Map sync status string to readable label.
 */
export function getSyncStatusText(syncStatus) {
  switch (syncStatus) {
    case "synced":
      return "Synced";
    case "syncing":
      return "Syncing…";
    case "error":
      return "Sync error";
    default:
      return "Idle";
  }
}

/**
 * Validate account email/password form inputs.
 */
export function validateAccountForm({ email = "", password = "", mode = "login" } = {}) {
  const cleanEmail = String(email || "").trim();
  if (!cleanEmail) return "Enter your email address.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return "Enter a valid email address.";
  }
  if (!password) return "Enter your password.";
  if (mode === "signup" && password.length < 8) {
    return "Password must be at least 8 characters.";
  }
  return "";
}

/**
 * Friendly error text for auth errors returned by accountClient.
 */
export function getFriendlyAccountError(err, mode = "login") {
  const code = err?.code || "";
  if (code === "EMAIL_TAKEN" || code === "USER_EXISTS" || err?.status === 409) {
    return "An account with this email already exists. Try signing in instead.";
  }
  if (code === "INVALID_CREDENTIALS" || err?.status === 401) {
    return "Incorrect email or password. Check and try again.";
  }
  if (code === "NETWORK_ERROR") {
    return "Could not reach the server. Check your connection and try again.";
  }
  if (typeof err?.message === "string" && err.message.trim()) {
    return err.message.trim();
  }
  return mode === "signup"
    ? "Could not create your account. Try again."
    : "Could not sign in. Try again.";
}
