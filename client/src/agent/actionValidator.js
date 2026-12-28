import {
  hasExplicitMealType,
  hasHalfServingForItem,
  normalizeUnquantifiedMealItems,
  resolveCanonicalPage
} from "../lib/commandRouter.js";
import { getLogicalDayKey, getWeekdayName, MEAL_TYPES, parseDayKey, shiftDayKey } from "../lib/dayBoundary.js";
import { lookupDishPortion } from "../lib/portions.js";

/**
 * Canonical allowlist of agent action names mapped to their required tier.
 * Server responses can NEVER downgrade a tier or invoke local-only privacy tools.
 */
export const ACTION_TIERS = {
  // do (runs immediately with Undo)
  log_meal: "do",
  log_planned_meal: "do",
  log_favourite: "do",
  repeat_meal: "do",
  edit_logged_item: "do",
  move_meal: "do",
  add_water: "do",
  log_workout: "do",
  save_favourite: "do",
  add_note: "do",
  open_page: "do",

  // confirm (shows change, waits for tap)
  swap_dish: "confirm",
  add_dish_to_plan: "confirm",
  remove_dish_from_plan: "confirm",
  plan_day: "confirm",
  set_goal: "confirm",
  set_diet: "confirm",
  set_activity: "confirm",
  add_dislike: "confirm",
  remove_dislike: "confirm",
  edit_menu_dish: "confirm",
  rename_favourite: "confirm",

  // delete (always asks, naming exactly what goes)
  delete_meal: "delete",
  delete_workout: "delete",
  delete_favourite: "delete",
  delete_note: "delete",
  clear_day: "delete",

  // answer (numbers computed strictly in plain app code)
  suggest_meal: "answer",
  what_is_left: "answer",
  explain_number: "answer",
  canteen_options: "answer",
  week_summary: "answer",

  // sensitive pages (opens page and stops)
  open_sensitive_page: "open_sensitive_page"
};

export const LOCAL_PRIVACY_ACTION_TYPES = new Set([
  "add_allergy",
  "remove_allergy",
  "set_weight",
  "set_height",
  "set_age"
]);

const VALID_MEAL_TYPES = new Set(MEAL_TYPES);
const VALID_GOALS = new Set(["lose", "maintain", "gain", "cut", "lean_bulk", "recomp"]);
const VALID_DIETS = new Set(["veg", "egg", "nonveg"]);
const VALID_ACTIVITIES = new Set([
  "sitting",
  "walking",
  "sport",
  "sedentary",
  "light",
  "moderate",
  "active",
  "very_active"
]);
const VALID_SENSITIVE_PAGES = new Set(["delete_all_data", "clear_menu", "account", "hevy_key"]);
const VALID_UNITS = new Set([
  "pieces",
  "piece",
  "katori",
  "cup",
  "cups",
  "glass",
  "glasses",
  "slice",
  "slices",
  "tablespoon",
  "tbsp",
  "g",
  "grams",
  "ml",
  "serving",
  "servings",
  "plate",
  "bowl"
]);
const WEEKDAY_LIST = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const PLAN_STYLES = new Set([
  "light",
  "high_protein",
  "low_carb",
  "balanced",
  "normal",
  "bigger",
  "rebalance",
  "veg",
  "simple",
  "custom"
]);

function cleanText(value, maxLen = 120) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function isFiniteInRange(val, min, max) {
  return typeof val === "number" && Number.isFinite(val) && val >= min && val <= max;
}

/**
 * Resolve a day token ("today", "tomorrow", "yesterday", "last monday", "YYYY-MM-DD")
 * against todayKey.
 */
export function resolveDayToken(rawDay, todayKey = getLogicalDayKey(new Date())) {
  if (!rawDay) return todayKey;
  const s = String(rawDay).trim().toLowerCase();
  if (!s || s === "today" || s === "aaj") return todayKey;
  if (s === "tomorrow" || s === "kal") return shiftDayKey(todayKey, 1);
  if (s === "yesterday" || s === "beeta kal") return shiftDayKey(todayKey, -1);

  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && parseDayKey(s)) {
    return s;
  }

  // "last monday" / "monday"
  const weekdayMatch = /(?:last\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(s);
  if (weekdayMatch) {
    const targetIdx = WEEKDAY_LIST.indexOf(weekdayMatch[1]);
    const todayName = getWeekdayName(todayKey);
    const todayIdx = WEEKDAY_LIST.indexOf(todayName);
    if (targetIdx !== -1 && todayIdx !== -1) {
      let delta = targetIdx - todayIdx;
      if (s.startsWith("last ")) {
        if (delta >= 0) delta -= 7;
      } else if (delta < 0) {
        delta += 7;
      }
      return shiftDayKey(todayKey, delta);
    }
  }

  return null;
}

function validateLogItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 20) return null;
  const out = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") return null;
    const name = cleanText(raw.item || raw.dish || raw.name || "", 80);
    if (!name) return null;
    const quantity = raw.quantity ?? raw.count;
    if (quantity !== undefined && !isFiniteInRange(Number(quantity), 0.25, 20)) return null;
    const grams = raw.grams;
    if (grams !== undefined && grams !== null && !isFiniteInRange(Number(grams), 1, 2000)) return null;
    const unit = raw.unit !== undefined && raw.unit !== null ? cleanText(String(raw.unit), 20).toLowerCase() : null;
    if (unit && !VALID_UNITS.has(unit)) return null;

    out.push({
      ...raw,
      item: name,
      dish: name,
      quantity: quantity !== undefined ? Number(quantity) : 1,
      unit: unit || undefined,
      grams: grams !== undefined && grams !== null ? Number(grams) : undefined
    });
  }
  return out;
}

/**
 * Strictly validate a proposed action's name, tier, arguments, bounds, and enums.
 * Also resolves day keys against real app state.
 *
 * @param {object} action
 * @param {object} [stateContext]
 * @returns {{ ok: true, action: object } | { ok: false, reason: string }}
 */
export function validateProposedAction(action, stateContext = {}) {
  if (!action || typeof action !== "object") {
    return { ok: false, reason: "Invalid action object." };
  }

  const type = cleanText(action.type || "", 48);
  if (!type) {
    return { ok: false, reason: "Missing action type." };
  }

  const source = action.source || "server";

  // Local-only privacy actions are NEVER allowed from server responses
  if (LOCAL_PRIVACY_ACTION_TYPES.has(type)) {
    if (source !== "local_privacy") {
      return { ok: false, reason: `Private action "${type}" cannot come from the server.` };
    }
    return {
      ok: true,
      action: {
        ...action,
        id: cleanText(action.id || `priv-${type}`, 64),
        type,
        tier: "confirm",
        source: "local_privacy"
      }
    };
  }

  const expectedTier = ACTION_TIERS[type];
  if (!expectedTier) {
    return { ok: false, reason: `Unknown action "${type}".` };
  }

  // Prevent server from ever downgrading tier
  if (action.tier && action.tier !== expectedTier) {
    return {
      ok: false,
      reason: `Action "${type}" requires tier "${expectedTier}", got "${action.tier}".`
    };
  }

  const args = action.args && typeof action.args === "object" ? action.args : {};
  const todayKey = stateContext?.todayKey || getLogicalDayKey(new Date());
  const transcript = cleanText(stateContext?.transcript || action.transcript || "", 500);
  const activeMealType =
    typeof stateContext?.activeMealType === "string" && VALID_MEAL_TYPES.has(stateContext.activeMealType.trim().toLowerCase())
      ? stateContext.activeMealType.trim().toLowerCase()
      : null;
  const mealExplicitInText = hasExplicitMealType(transcript);
  const resolveMealSlot = (rawSlot) => {
    const cleaned = rawSlot ? cleanText(String(rawSlot), 20).toLowerCase() : null;
    if (cleaned && !VALID_MEAL_TYPES.has(cleaned)) return { invalid: true, value: null };
    if (activeMealType && !mealExplicitInText) return { invalid: false, value: activeMealType };
    return { invalid: false, value: cleaned || activeMealType };
  };
  const normalizedArgs = {};

  switch (type) {
    case "log_meal": {
      const slotRes = resolveMealSlot(args.mealType);
      if (slotRes.invalid) {
        return { ok: false, reason: "Invalid mealType for log_meal." };
      }
      const resolvedDayKey = resolveDayToken(args.day, todayKey);
      if (!resolvedDayKey) return { ok: false, reason: "Invalid day for log_meal." };
      const rawValidatedItems = validateLogItems(args.items || action.nutrition?.items || action.items);
      if (!rawValidatedItems) return { ok: false, reason: "Invalid or empty items for log_meal." };
      const items = normalizeUnquantifiedMealItems(rawValidatedItems, transcript);
      normalizedArgs.mealType = slotRes.value;
      normalizedArgs.day = args.day ? cleanText(String(args.day), 32) : "today";
      normalizedArgs.resolvedDayKey = resolvedDayKey;
      normalizedArgs.items = items;
      break;
    }

    case "log_planned_meal":
    case "repeat_meal": {
      const slotRes = resolveMealSlot(args.mealType);
      if (slotRes.invalid) {
        return { ok: false, reason: `Invalid mealType for ${type}.` };
      }
      const dayToken =
        type === "repeat_meal"
          ? args.sourceDay || args.day || "yesterday"
          : args.day || "today";
      const resolvedDayKey = resolveDayToken(dayToken, todayKey);
      if (!resolvedDayKey) return { ok: false, reason: `Invalid day for ${type}.` };
      normalizedArgs.mealType = slotRes.value;
      normalizedArgs.day = cleanText(String(dayToken), 32);
      normalizedArgs.resolvedDayKey = resolvedDayKey;
      if (type === "repeat_meal") {
        normalizedArgs.sourceDay = cleanText(String(dayToken), 32);
        normalizedArgs.targetDay = args.targetDay ? cleanText(String(args.targetDay), 32) : "today";
        normalizedArgs.targetDayKey = resolveDayToken(normalizedArgs.targetDay, todayKey) || todayKey;
        if (typeof args.sourceMealId === "string" && args.sourceMealId.trim()) {
          normalizedArgs.sourceMealId = cleanText(args.sourceMealId, 80);
        }
      }
      break;
    }

    case "log_favourite": {
      const name = cleanText(args.name || args.favouriteName || "", 80) || "usual";
      const slotRes = resolveMealSlot(args.mealType);
      if (slotRes.invalid) {
        return { ok: false, reason: "Invalid mealType for log_favourite." };
      }
      normalizedArgs.name = name;
      normalizedArgs.mealType = slotRes.value;
      if (typeof args.favouriteId === "string" && args.favouriteId.trim()) {
        normalizedArgs.favouriteId = cleanText(args.favouriteId, 80);
      }
      if (args.day) {
        normalizedArgs.day = cleanText(String(args.day), 32);
        normalizedArgs.resolvedDayKey = resolveDayToken(args.day, todayKey) || todayKey;
      }
      break;
    }

    case "edit_logged_item": {
      const dish = cleanText(args.dish || args.item || "", 80);
      if (!dish) return { ok: false, reason: "Missing dish for edit_logged_item." };
      const rawMealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (rawMealType && !VALID_MEAL_TYPES.has(rawMealType)) {
        return { ok: false, reason: "Invalid mealType for edit_logged_item." };
      }
      const mealType = transcript && !mealExplicitInText ? null : rawMealType;
      const rawQty = args.quantity ?? args.count;
      let qty = rawQty !== undefined ? Number(rawQty) : undefined;
      let grams = args.grams !== undefined ? Number(args.grams) : undefined;
      if (hasHalfServingForItem(dish, transcript)) {
        qty = 0.5;
        grams = undefined;
      }
      if (qty !== undefined && !isFiniteInRange(qty, 0, 50)) {
        return { ok: false, reason: "Quantity out of range for edit_logged_item." };
      }
      if (grams !== undefined && !isFiniteInRange(grams, 0, 2000)) {
        return { ok: false, reason: "Grams out of range for edit_logged_item." };
      }
      if (qty === undefined && grams === undefined) {
        return { ok: false, reason: "Missing quantity or grams for edit_logged_item." };
      }
      normalizedArgs.dish = dish;
      normalizedArgs.item = dish;
      normalizedArgs.mealType = mealType;
      if (qty !== undefined) normalizedArgs.quantity = qty;
      if (grams !== undefined) normalizedArgs.grams = grams;
      if (args.unit) normalizedArgs.unit = cleanText(String(args.unit), 20).toLowerCase();
      normalizedArgs.resolvedDayKey = resolveDayToken(args.day, todayKey) || todayKey;
      break;
    }

    case "move_meal": {
      const fromMealType = cleanText(String(args.fromMealType || ""), 20).toLowerCase();
      const toMealType = cleanText(String(args.toMealType || args.mealType || ""), 20).toLowerCase();
      if (!VALID_MEAL_TYPES.has(toMealType)) {
        return { ok: false, reason: "Invalid target mealType for move_meal." };
      }
      if (fromMealType && !VALID_MEAL_TYPES.has(fromMealType)) {
        return { ok: false, reason: "Invalid source mealType for move_meal." };
      }
      normalizedArgs.fromMealType = fromMealType || null;
      normalizedArgs.toMealType = toMealType;
      normalizedArgs.fromDay = args.fromDay ? cleanText(String(args.fromDay), 32) : null;
      normalizedArgs.resolvedDayKey = resolveDayToken(args.day, todayKey) || todayKey;
      break;
    }

    case "add_water": {
      const rawMl = args.amountMl ?? args.ml;
      const amountMl = rawMl !== undefined ? Number(rawMl) : 250;
      if (!isFiniteInRange(amountMl, 50, 5000)) {
        return { ok: false, reason: "Water amount must be between 50 and 5000 ml." };
      }
      normalizedArgs.amountMl = Math.round(amountMl);
      normalizedArgs.resolvedDayKey = resolveDayToken(args.day, todayKey) || todayKey;
      break;
    }

    case "log_workout": {
      const name = cleanText(args.name || args.workoutName || "Workout", 80);
      const rawDuration = args.durationMin ?? args.durationMinutes;
      const durationMinutes = rawDuration !== undefined ? Number(rawDuration) : 45;
      if (!isFiniteInRange(durationMinutes, 1, 360)) {
        return { ok: false, reason: "Workout duration must be between 1 and 360 minutes." };
      }
      normalizedArgs.name = name || "Workout";
      normalizedArgs.durationMinutes = Math.round(durationMinutes);
      normalizedArgs.durationMin = Math.round(durationMinutes);
      if (args.kcalBurned !== undefined && isFiniteInRange(Number(args.kcalBurned), 0, 3000)) {
        normalizedArgs.kcalBurned = Math.round(Number(args.kcalBurned));
      }
      if (args.notes) normalizedArgs.notes = cleanText(String(args.notes), 240);
      normalizedArgs.resolvedDayKey = resolveDayToken(args.day, todayKey) || todayKey;
      break;
    }

    case "save_favourite": {
      const name = cleanText(args.name || "", 80);
      const mealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (!name) return { ok: false, reason: "Missing name for save_favourite." };
      if (mealType && !VALID_MEAL_TYPES.has(mealType)) {
        return { ok: false, reason: "Invalid mealType for save_favourite." };
      }
      normalizedArgs.name = name;
      normalizedArgs.mealType = mealType;
      break;
    }

    case "add_note": {
      const text = cleanText(args.text || args.note || "", 500);
      if (!text) return { ok: false, reason: "Missing text for add_note." };
      normalizedArgs.text = text;
      normalizedArgs.resolvedDayKey = resolveDayToken(args.day, todayKey) || todayKey;
      break;
    }

    case "open_page": {
      const rawPage = cleanText(String(args.page || ""), 40).toLowerCase();
      const page = resolveCanonicalPage(rawPage);
      if (!page) {
        return { ok: false, reason: `Unknown page "${rawPage}".` };
      }
      normalizedArgs.page = page;
      break;
    }

    case "swap_dish": {
      const fromDish = cleanText(args.fromDish || "", 80);
      const toDish = cleanText(args.toDish || "", 80);
      if (!fromDish || !toDish) {
        return { ok: false, reason: "swap_dish requires both fromDish and toDish." };
      }
      const rawMealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (rawMealType && !VALID_MEAL_TYPES.has(rawMealType)) {
        return { ok: false, reason: "Invalid mealType for swap_dish." };
      }
      const mealType = transcript && !mealExplicitInText ? null : rawMealType;
      const dayToken = args.day || "today";
      const resolvedDayKey = resolveDayToken(dayToken, todayKey);
      if (!resolvedDayKey) return { ok: false, reason: "Invalid day for swap_dish." };
      normalizedArgs.fromDish = fromDish;
      normalizedArgs.toDish = toDish;
      normalizedArgs.mealType = mealType;
      normalizedArgs.day = cleanText(String(dayToken), 32);
      normalizedArgs.resolvedDayKey = resolvedDayKey;
      break;
    }

    case "add_dish_to_plan":
    case "remove_dish_from_plan": {
      const dish = cleanText(args.dish || "", 80);
      if (!dish) return { ok: false, reason: `Missing dish for ${type}.` };
      const slotRes = resolveMealSlot(args.mealType);
      if (slotRes.invalid) {
        return { ok: false, reason: `Invalid mealType for ${type}.` };
      }
      const dayToken = args.day || "today";
      const resolvedDayKey = resolveDayToken(dayToken, todayKey);
      if (!resolvedDayKey) return { ok: false, reason: `Invalid day for ${type}.` };
      normalizedArgs.dish = dish;
      normalizedArgs.mealType = slotRes.value;
      normalizedArgs.day = cleanText(String(dayToken), 32);
      normalizedArgs.resolvedDayKey = resolvedDayKey;
      if (type === "add_dish_to_plan") {
        const spec = lookupDishPortion(dish);
        if (args.quantity !== undefined) {
          const q = Number(args.quantity);
          if (!isFiniteInRange(q, 0.5, 4)) {
            return { ok: false, reason: "Quantity out of range for add_dish_to_plan." };
          }
          normalizedArgs.quantity = q;
        } else {
          normalizedArgs.quantity = 1;
        }
        normalizedArgs.unit = args.unit ? cleanText(String(args.unit), 20).toLowerCase() : spec?.unit || "katori";
      }
      break;
    }

    case "plan_day": {
      const dayToken = args.day || "today";
      const resolvedDayKey = resolveDayToken(dayToken, todayKey);
      if (!resolvedDayKey) return { ok: false, reason: "Invalid day for plan_day." };
      const mealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (mealType && !VALID_MEAL_TYPES.has(mealType)) {
        return { ok: false, reason: "Invalid mealType for plan_day." };
      }
      const styleRaw = args.style ? cleanText(String(args.style), 30).toLowerCase() : "balanced";
      const style = PLAN_STYLES.has(styleRaw) ? styleRaw : "balanced";
      normalizedArgs.day = cleanText(String(dayToken), 32);
      normalizedArgs.resolvedDayKey = resolvedDayKey;
      normalizedArgs.mealType = mealType;
      normalizedArgs.style = style;
      break;
    }

    case "set_goal": {
      const rawGoal = cleanText(String(args.goal || args.goalType || ""), 20).toLowerCase();
      if (rawGoal && !VALID_GOALS.has(rawGoal)) {
        return { ok: false, reason: "Invalid goal value." };
      }
      if (rawGoal) {
        normalizedArgs.goal =
          rawGoal === "cut" ? "lose" : rawGoal === "lean_bulk" ? "gain" : rawGoal === "recomp" ? "maintain" : rawGoal;
        normalizedArgs.goalType = rawGoal;
      }
      if (args.kcal !== undefined) {
        if (!isFiniteInRange(Number(args.kcal), 1500, 6000)) {
          return { ok: false, reason: "Calorie goal must be between 1500 and 6000 kcal." };
        }
        normalizedArgs.kcal = Math.round(Number(args.kcal));
      }
      if (args.protein !== undefined) {
        if (!isFiniteInRange(Number(args.protein), 30, 350)) {
          return { ok: false, reason: "Protein goal must be between 30 and 350 g." };
        }
        normalizedArgs.protein = Math.round(Number(args.protein));
      }
      if (!normalizedArgs.goal && normalizedArgs.kcal === undefined && normalizedArgs.protein === undefined) {
        return { ok: false, reason: "Missing goal update values." };
      }
      break;
    }

    case "set_diet": {
      const diet = cleanText(String(args.diet || ""), 20).toLowerCase();
      if (!VALID_DIETS.has(diet)) return { ok: false, reason: "Invalid diet value." };
      normalizedArgs.diet = diet;
      break;
    }

    case "set_activity": {
      const rawAct = cleanText(String(args.activity || ""), 20).toLowerCase();
      if (!VALID_ACTIVITIES.has(rawAct)) return { ok: false, reason: "Invalid activity value." };
      const activityMap = {
        sedentary: "sitting",
        light: "walking",
        moderate: "walking",
        active: "sport",
        very_active: "sport"
      };
      normalizedArgs.activity = activityMap[rawAct] || rawAct;
      normalizedArgs.rawActivity = rawAct;
      break;
    }

    case "add_dislike":
    case "remove_dislike": {
      const item = cleanText(args.item || args.dish || "", 50);
      if (!item) return { ok: false, reason: `Missing item for ${type}.` };
      normalizedArgs.item = item;
      normalizedArgs.dish = item;
      break;
    }

    case "edit_menu_dish": {
      const fromDish = cleanText(args.oldDish || args.fromDish || args.dish || "", 80);
      const toDish = cleanText(args.newDish || args.toDish || "", 80);
      if (!fromDish || !toDish) {
        return { ok: false, reason: "edit_menu_dish requires oldDish and newDish." };
      }
      const mealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (mealType && !VALID_MEAL_TYPES.has(mealType)) {
        return { ok: false, reason: "Invalid mealType for edit_menu_dish." };
      }
      normalizedArgs.fromDish = fromDish;
      normalizedArgs.toDish = toDish;
      normalizedArgs.oldDish = fromDish;
      normalizedArgs.newDish = toDish;
      normalizedArgs.mealType = mealType;
      normalizedArgs.resolvedDayKey = resolveDayToken(args.day, todayKey) || todayKey;
      break;
    }

    case "rename_favourite": {
      const fromName = cleanText(args.oldName || args.fromName || "", 80);
      const toName = cleanText(args.newName || args.toName || "", 80);
      if (!fromName || !toName) {
        return { ok: false, reason: "rename_favourite requires oldName and newName." };
      }
      normalizedArgs.fromName = fromName;
      normalizedArgs.toName = toName;
      normalizedArgs.oldName = fromName;
      normalizedArgs.newName = toName;
      break;
    }

    case "delete_meal": {
      const slotRes = resolveMealSlot(args.mealType);
      if (slotRes.invalid) {
        return { ok: false, reason: "Invalid mealType for delete_meal." };
      }
      const dayToken = args.day || "today";
      const resolvedDayKey = resolveDayToken(dayToken, todayKey);
      if (!resolvedDayKey) return { ok: false, reason: "Invalid day for delete_meal." };
      normalizedArgs.mealType = slotRes.value;
      normalizedArgs.day = cleanText(String(dayToken), 32);
      normalizedArgs.resolvedDayKey = resolvedDayKey;
      if (typeof args.mealId === "string" && args.mealId.trim()) {
        normalizedArgs.mealId = cleanText(args.mealId, 80);
      }
      if (Array.isArray(args.mealIds)) {
        const ids = args.mealIds
          .map((id) => cleanText(String(id || ""), 80))
          .filter(Boolean)
          .slice(0, 10);
        if (ids.length > 0) {
          normalizedArgs.mealIds = ids;
        }
      }
      break;
    }

    case "delete_workout":
    case "delete_favourite":
    case "delete_note": {
      const target = cleanText(args.name || args.noteId || args.id || args.matchText || args.text || "", 120);
      normalizedArgs.name = target || null;
      if (args.noteId) normalizedArgs.noteId = cleanText(String(args.noteId), 64);
      if (args.matchText) normalizedArgs.matchText = cleanText(String(args.matchText), 120);
      normalizedArgs.resolvedDayKey = resolveDayToken(args.day, todayKey) || todayKey;
      break;
    }

    case "clear_day": {
      const dayToken = args.day || "today";
      const resolvedDayKey = resolveDayToken(dayToken, todayKey);
      if (!resolvedDayKey) return { ok: false, reason: "Invalid day for clear_day." };
      normalizedArgs.day = cleanText(String(dayToken), 32);
      normalizedArgs.resolvedDayKey = resolvedDayKey;
      break;
    }

    case "suggest_meal": {
      const mealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (mealType && !VALID_MEAL_TYPES.has(mealType)) {
        return { ok: false, reason: "Invalid mealType for suggest_meal." };
      }
      normalizedArgs.mealType = mealType;
      normalizedArgs.contextHint = cleanText(
        String(args.constraint || args.contextHint || args.query || args.reason || ""),
        120
      );
      normalizedArgs.eventHour =
        args.eventHour !== undefined && isFiniteInRange(Number(args.eventHour), 0, 23)
          ? Math.round(Number(args.eventHour))
          : null;
      if (args.timeAvailableMin !== undefined && isFiniteInRange(Number(args.timeAvailableMin), 0, 720)) {
        normalizedArgs.timeAvailableMin = Math.round(Number(args.timeAvailableMin));
      }
      if (args.budgetRupees !== undefined && isFiniteInRange(Number(args.budgetRupees), 0, 5000)) {
        normalizedArgs.budgetRupees = Math.round(Number(args.budgetRupees));
      }
      break;
    }

    case "what_is_left":
    case "week_summary": {
      normalizedArgs.resolvedDayKey = resolveDayToken(args.day, todayKey) || todayKey;
      if (type === "week_summary" && args.metric) {
        normalizedArgs.metric = cleanText(String(args.metric), 32).toLowerCase();
      }
      break;
    }

    case "explain_number": {
      normalizedArgs.metric = cleanText(String(args.topic || args.metric || "target"), 40).toLowerCase();
      normalizedArgs.topic = normalizedArgs.metric;
      break;
    }

    case "canteen_options": {
      const rawBudget = args.budgetRupees ?? args.budget;
      const budget = rawBudget !== undefined ? Number(rawBudget) : 60;
      if (!isFiniteInRange(budget, 0, 5000)) {
        return { ok: false, reason: "Budget must be between ₹0 and ₹5000." };
      }
      normalizedArgs.budgetRupees = Math.round(budget);
      break;
    }

    case "open_sensitive_page": {
      const page = cleanText(String(args.page || ""), 40).toLowerCase();
      if (!VALID_SENSITIVE_PAGES.has(page)) {
        return { ok: false, reason: `Invalid sensitive page "${page}".` };
      }
      normalizedArgs.page = page;
      break;
    }

    default:
      return { ok: false, reason: `Unsupported action "${type}".` };
  }

  return {
    ok: true,
    action: {
      ...action,
      id: cleanText(action.id || `act-${type}-${normalizedArgs.resolvedDayKey || "now"}`, 80),
      type,
      tier: expectedTier,
      args: normalizedArgs
    }
  };
}
