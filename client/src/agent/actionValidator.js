import {
  applyParsedAmountToItem,
  parseAmountForFood,
} from "../../../data/amountParser.js";
import { APP_ACTIONS } from "../../../data/actionRegistry.js";
import { MAX_ITEM_GRAMS } from "../../../data/limits.js";
import {
  convertGramsToUnitQty,
  getCanonicalDishUnit,
  getGramsPerUnit,
  isWholeStepUnit
} from "../../../data/portionLimits.js";
import {
  hasExplicitMealType,
  hasHalfServingForItem,
  inferContextualMealType,
  normalizeMacroKey,
  normalizeUnquantifiedMealItems,
  parseMacroQuery,
  parsePlanStyleConstraint,
  resolveCanonicalPage
} from "../lib/commandRouter.js";
import {
  getLogicalDayKey,
  getWeekdayName,
  inferLateNightFoodMealType,
  MEAL_TYPES,
  parseDayKey,
  shiftDayKey
} from "../lib/dayBoundary.js";
import {
  extractDayMentionsFromText,
  extractExplicitDayFromText,
  resolveDayFromUserText
} from "../lib/dayTextParser.js";
import { lookupDishPortion } from "../lib/portions.js";

/**
 * Canonical allowlist of agent action names mapped to their required tier,
 * derived directly from the single source of truth `data/actionRegistry.js`.
 * Server responses can NEVER downgrade a tier or invoke local-only privacy tools.
 */
export const ACTION_TIERS = Object.freeze(
  Object.fromEntries(
    Object.values(APP_ACTIONS)
      .filter((spec) => !spec.localOnly)
      .map((spec) => [spec.id, spec.tier])
  )
);

export const LOCAL_PRIVACY_ACTION_TYPES = new Set([
  "add_allergy",
  "remove_allergy",
  "set_weight",
  "set_height",
  "set_age",
  "add_allergy_local",
  "remove_allergy_local",
  "set_weight_local",
  "set_height_local",
  "set_age_local"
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
const VALID_SENSITIVE_PAGES = new Set([
  "delete_all_data",
  "clear_menu",
  "account",
  "allergies",
  "body_details"
]);
const VALID_UNITS = new Set([
  "pieces",
  "piece",
  "packet",
  "packets",
  "pack",
  "packs",
  "small_packet",
  "bottle",
  "bottles",
  "can",
  "cans",
  "scoop",
  "scoops",
  "bar",
  "bars",
  "katori",
  "cup",
  "cups",
  "glass",
  "glasses",
  "slice",
  "slices",
  "tablespoon",
  "tbsp",
  "teaspoon",
  "tsp",
  "handful",
  "g",
  "grams",
  "ml",
  "serving",
  "servings",
  "plate",
  "bowl",
  "bowls"
]);

const PRODUCT_META_KEYS = [
  "nutritionSource",
  "productId",
  "brand",
  "packGrams",
  "packSizesG",
  "allergens",
  "allergensKnown",
  "needsBrandChoice",
  "brandCandidates",
  "shapeRecipe",
  "isPackaged"
];

function normalizeUnitAlias(rawUnit) {
  if (!rawUnit) return null;
  const u = cleanText(String(rawUnit), 24).toLowerCase();
  if (u === "packets" || u === "pack" || u === "packs") return "packet";
  if (u === "small pack" || u === "small packet") return "small_packet";
  if (u === "bottles") return "bottle";
  if (u === "cans") return "can";
  if (u === "scoops") return "scoop";
  if (u === "bars") return "bar";
  if (u === "bowls") return "bowl";
  if (u === "tsp" || u === "teaspoons") return "teaspoon";
  if (u === "g") return "grams";
  return u;
}

function copyProductMeta(src, target) {
  if (!src || typeof src !== "object" || !target || typeof target !== "object") return target;
  for (const key of PRODUCT_META_KEYS) {
    if (src[key] !== undefined) {
      target[key] = src[key];
    }
  }
  return target;
}
const WEEKDAY_LIST = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const PLAN_STYLES = new Set([
  "light",
  "high_protein",
  "low_protein",
  "low_carb",
  "high_carb",
  "low_fat",
  "high_fat",
  "balanced",
  "normal",
  "bigger",
  "rebalance",
  "veg",
  "simple",
  "custom"
]);
const VALID_PROGRESS_SECTIONS = new Set(["today", "week"]);
const VALID_STEP_DIRECTIONS = new Set(["up", "down", "set"]);

function cleanText(value, maxLen = 120) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function isFiniteInRange(val, min, max) {
  return typeof val === "number" && Number.isFinite(val) && val >= min && val <= max;
}

/**
 * Resolve a day token ("today", "tomorrow", "yesterday", "parso", "last monday",
 * "next wednesday", "wednesday", "YYYY-MM-DD", or Devanagari आज/कल) against todayKey.
 */
export function resolveDayToken(rawDay, todayKey = getLogicalDayKey(new Date())) {
  if (!rawDay) return todayKey;
  const s = String(rawDay).trim().toLowerCase();
  if (!s || s === "today" || s === "tonight" || s === "aaj" || s === "aaj raat" || s === "आज" || s === "आज रात") return todayKey;
  if (s === "tomorrow" || s === "kal" || s === "कल") return shiftDayKey(todayKey, 1);
  if (s === "day after tomorrow" || s === "day_after_tomorrow" || s === "parso" || s === "parson" || s === "परसों") {
    return shiftDayKey(todayKey, 2);
  }
  if (s === "yesterday" || s === "beeta kal" || s === "बीता कल") return shiftDayKey(todayKey, -1);

  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && parseDayKey(s)) {
    return s;
  }

  // "last monday" / "next wednesday" / "this friday" / "monday"
  const weekdayMatch = /(?:(last|next|this)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(s);
  if (weekdayMatch) {
    const mod = weekdayMatch[1] || "";
    const targetIdx = WEEKDAY_LIST.indexOf(weekdayMatch[2]);
    const todayName = getWeekdayName(todayKey);
    const todayIdx = WEEKDAY_LIST.indexOf(todayName);
    if (targetIdx !== -1 && todayIdx !== -1) {
      let delta = targetIdx - todayIdx;
      if (mod === "last") {
        if (delta >= 0) delta -= 7;
      } else if (mod === "next") {
        if (delta <= 0) delta += 7;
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
    const unit = raw.unit !== undefined && raw.unit !== null ? normalizeUnitAlias(raw.unit) : null;
    if (unit && !VALID_UNITS.has(unit)) return null;
    const maxQty = unit === "grams" || unit === "ml" ? MAX_ITEM_GRAMS : 20;
    const quantity = raw.quantity ?? raw.count;
    if (quantity !== undefined && !isFiniteInRange(Number(quantity), 0.25, maxQty)) return null;
    const grams = raw.grams;
    if (grams !== undefined && grams !== null && !isFiniteInRange(Number(grams), 1, MAX_ITEM_GRAMS)) return null;

    const entry = {
      ...raw,
      item: name,
      dish: name,
      quantity: quantity !== undefined ? Number(quantity) : 1,
      unit: unit || undefined,
      grams: grams !== undefined && grams !== null ? Number(grams) : undefined
    };
    copyProductMeta(raw, entry);
    out.push(entry);
  }
  return out;
}

function cleanExcludeList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of raw.slice(0, 12)) {
    const clean = cleanText(String(entry || ""), 40).toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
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
      return { ok: false, reason: "Private details stay on your phone and can only be changed there." };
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
    return { ok: false, reason: "I couldn't do that. Try saying it another way." };
  }

  // Prevent server from ever downgrading tier
  if (action.tier && action.tier !== expectedTier) {
    return {
      ok: false,
      reason: "That needs your confirmation first."
    };
  }

  const args = action.args && typeof action.args === "object" ? action.args : {};
  const todayKey = stateContext?.todayKey || getLogicalDayKey(new Date());
  const screenDayKey =
    typeof stateContext?.screenDayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(stateContext.screenDayKey.trim())
      ? stateContext.screenDayKey.trim()
      : todayKey;
  const transcript = cleanText(stateContext?.transcript || action.transcript || "", 500);
  const useUserTextDay = Boolean(transcript && !action.fromFollowUp);

  const dayKeyToToken = (dk) => {
    if (dk === todayKey) return "today";
    if (dk === shiftDayKey(todayKey, 1)) return "tomorrow";
    if (dk === shiftDayKey(todayKey, -1)) return "yesterday";
    return dk;
  };

  const resolveActionDay = (modelDay, { fallbackDayKey = screenDayKey } = {}) => {
    if (useUserTextDay) {
      const picked = resolveDayFromUserText({ text: transcript, todayKey, screenDayKey });
      return {
        explicit: picked.explicit,
        dayKey: picked.dayKey,
        dayToken: dayKeyToToken(picked.dayKey)
      };
    }
    if (modelDay !== undefined && modelDay !== null && String(modelDay).trim() !== "") {
      const dk = resolveDayToken(modelDay, todayKey);
      if (!dk) return { invalid: true, explicit: false, dayKey: null, dayToken: null };
      return { explicit: true, dayKey: dk, dayToken: cleanText(String(modelDay), 32) };
    }
    return { explicit: false, dayKey: fallbackDayKey, dayToken: dayKeyToToken(fallbackDayKey) };
  };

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
    // ── Draft actions ────────────────────────────────────────────────
    case "draft_step_item": {
      const dish = cleanText(args.dish || args.item || "", 80);
      if (!dish) return { ok: false, reason: "Say which dish you want to change." };
      const rawDir = args.op || args.direction ? cleanText(String(args.op || args.direction), 12).toLowerCase() : null;
      const qtyRaw = args.quantity ?? args.count;
      const direction =
        rawDir && VALID_STEP_DIRECTIONS.has(rawDir)
          ? rawDir
          : qtyRaw !== undefined || args.grams !== undefined
            ? "set"
            : "up";
      normalizedArgs.dish = dish;
      normalizedArgs.item = dish;
      normalizedArgs.direction = direction;
      normalizedArgs.op = direction;
      if (qtyRaw !== undefined) {
        const qty = Number(qtyRaw);
        if (!isFiniteInRange(qty, 0, 50)) return { ok: false, reason: "Choose an amount between 1 and 50." };
        normalizedArgs.quantity = qty;
        if (args.count !== undefined) normalizedArgs.count = Math.round(Number(args.count));
      }
      if (args.unit && VALID_UNITS.has(String(args.unit).trim().toLowerCase())) {
        normalizedArgs.unit = String(args.unit).trim().toLowerCase();
      }
      if (args.grams !== undefined) {
        const g = Number(args.grams);
        if (!isFiniteInRange(g, 0, MAX_ITEM_GRAMS)) return { ok: false, reason: "Choose an amount between 1 and 2,000 g." };
        normalizedArgs.grams = Math.round(g);
      }
      const stepRaw = args.step ?? args.delta;
      if (stepRaw !== undefined) {
        const d = Number(stepRaw);
        if (!isFiniteInRange(d, -10, 10)) return { ok: false, reason: "Choose a smaller change." };
        normalizedArgs.delta = d;
        normalizedArgs.step = Math.abs(d);
      }
      if (useUserTextDay && direction === "set") {
        const parsed = parseAmountForFood(transcript, dish);
        if (parsed.explicit) {
          const applied = applyParsedAmountToItem({ item: dish, unit: normalizedArgs.unit }, parsed, { transcript });
          normalizedArgs.unit = applied.unit;
          normalizedArgs.quantity = applied.quantity;
          normalizedArgs.count = applied.count;
          if (parsed.unit === "grams" || parsed.unit === "ml") {
            normalizedArgs.grams = applied.grams;
          } else {
            delete normalizedArgs.grams;
          }
        }
      } else if (normalizedArgs.unit) {
        const canonical = getCanonicalDishUnit(dish, normalizedArgs.unit, { allowUserUnit: false });
        if (canonical !== normalizedArgs.unit) {
          const srcGrams =
            normalizedArgs.grams ??
            (normalizedArgs.quantity ?? normalizedArgs.count ?? 1) * getGramsPerUnit(dish, normalizedArgs.unit);
          const conv = convertGramsToUnitQty(dish, srcGrams, canonical);
          normalizedArgs.unit = canonical;
          normalizedArgs.quantity = conv.quantity;
          if (normalizedArgs.grams !== undefined) normalizedArgs.grams = conv.grams;
          if (isWholeStepUnit(canonical)) normalizedArgs.count = Math.max(1, Math.round(conv.quantity));
        }
      }
      break;
    }

    case "draft_add_item": {
      const dish = cleanText(args.dish || args.item || "", 80);
      if (!dish) return { ok: false, reason: "Say which dish to add." };
      const spec = lookupDishPortion(dish);
      normalizedArgs.dish = dish;
      normalizedArgs.item = dish;
      const rawUnit = args.unit ? normalizeUnitAlias(args.unit) : spec?.unit || "";
      if (rawUnit && VALID_UNITS.has(rawUnit)) {
        normalizedArgs.unit = rawUnit;
      }
      const maxQty = normalizedArgs.unit === "grams" || normalizedArgs.unit === "ml" ? MAX_ITEM_GRAMS : 20;
      const qty = args.quantity ?? args.count;
      normalizedArgs.quantity = qty !== undefined && isFiniteInRange(Number(qty), 0.25, maxQty) ? Number(qty) : 1;
      if (args.count !== undefined && isFiniteInRange(Number(args.count), 1, 50)) {
        normalizedArgs.count = Math.round(Number(args.count));
      }
      if (args.grams !== undefined && isFiniteInRange(Number(args.grams), 1, MAX_ITEM_GRAMS)) {
        normalizedArgs.grams = Math.round(Number(args.grams));
      }
      copyProductMeta(args, normalizedArgs);
      if (useUserTextDay) {
        const parsed = parseAmountForFood(transcript, dish);
        const applied = applyParsedAmountToItem(normalizedArgs, parsed, { transcript });
        normalizedArgs.unit = applied.unit;
        normalizedArgs.quantity = applied.quantity;
        normalizedArgs.count = applied.count;
        normalizedArgs.grams = applied.grams;
      } else if (normalizedArgs.unit) {
        const canonical = getCanonicalDishUnit(dish, normalizedArgs.unit, { allowUserUnit: false });
        if (canonical !== normalizedArgs.unit) {
          const srcGrams =
            normalizedArgs.grams ??
            (normalizedArgs.quantity ?? normalizedArgs.count ?? 1) * getGramsPerUnit(dish, normalizedArgs.unit);
          const conv = convertGramsToUnitQty(dish, srcGrams, canonical);
          normalizedArgs.unit = canonical;
          normalizedArgs.quantity = conv.quantity;
          normalizedArgs.grams = conv.grams;
          normalizedArgs.count = isWholeStepUnit(canonical) ? Math.max(1, Math.round(conv.quantity)) : 1;
        }
      }
      break;
    }

    case "draft_remove_item": {
      const dish = cleanText(args.dish || args.item || "", 80);
      if (!dish) return { ok: false, reason: "Say which dish to remove." };
      normalizedArgs.dish = dish;
      normalizedArgs.item = dish;
      break;
    }

    case "draft_rename_item": {
      const fromDish = cleanText(args.oldItem || args.fromItem || args.fromDish || args.oldDish || args.dish || "", 80);
      const toDish = cleanText(args.newItem || args.toItem || args.toDish || args.newDish || "", 80);
      if (!fromDish || !toDish) {
        return { ok: false, reason: "Say both the old dish name and the new dish name." };
      }
      normalizedArgs.fromDish = fromDish;
      normalizedArgs.toDish = toDish;
      normalizedArgs.oldDish = fromDish;
      normalizedArgs.newDish = toDish;
      normalizedArgs.oldItem = fromDish;
      normalizedArgs.newItem = toDish;
      break;
    }

    case "finish_draft":
    case "discard_draft":
    case "save_meal_changes":
    case "undo_last_action": {
      if (args.mealType && VALID_MEAL_TYPES.has(String(args.mealType).trim().toLowerCase())) {
        normalizedArgs.mealType = String(args.mealType).trim().toLowerCase();
      }
      if (useUserTextDay || args.day) {
        const dr = resolveActionDay(args.day);
        if (!dr.invalid && dr.dayKey) {
          normalizedArgs.day = dr.dayToken;
          normalizedArgs.resolvedDayKey = dr.dayKey;
        }
      }
      break;
    }

    // ── Meal logging & edits ─────────────────────────────────────────
    case "log_meal": {
      const slotRes = resolveMealSlot(args.mealType);
      if (slotRes.invalid) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const dayRes = resolveActionDay(args.day);
      if (dayRes.invalid || !dayRes.dayKey) return { ok: false, reason: "I couldn't tell which day that was." };
      const rawValidatedItems = validateLogItems(args.items || action.nutrition?.items || action.items);
      if (!rawValidatedItems) return { ok: false, reason: "No food items were found to log." };
      const items = normalizeUnquantifiedMealItems(rawValidatedItems, transcript);
      let resolvedSlot = slotRes.value;
      const mealPickedByUser = Boolean(stateContext?.mealPickedByUser);
      const allowLateNightOverride =
        !mealPickedByUser && (!activeMealType || activeMealType === "snacks" || activeMealType === "dinner");
      if (!mealExplicitInText && transcript) {
        const lateNightSlot = allowLateNightOverride
          ? inferLateNightFoodMealType(transcript, stateContext?.now || new Date())
          : null;
        if (lateNightSlot) {
          resolvedSlot = lateNightSlot;
        } else if (!resolvedSlot) {
          resolvedSlot = inferContextualMealType(transcript, stateContext?.now || new Date());
        }
      } else if (!resolvedSlot && transcript) {
        resolvedSlot = inferContextualMealType(transcript, stateContext?.now || new Date());
      }
      normalizedArgs.mealType = resolvedSlot;
      normalizedArgs.day = dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.dayKey;
      normalizedArgs.items = items;
      break;
    }

    case "log_planned_meal":
    case "repeat_meal": {
      const slotRes = resolveMealSlot(args.mealType);
      if (slotRes.invalid) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      normalizedArgs.mealType = slotRes.value;
      if (type === "repeat_meal") {
        let sourceDayKey;
        let targetDayKey;
        if (useUserTextDay) {
          const mentions = extractDayMentionsFromText(transcript, todayKey);
          if (mentions.length >= 2) {
            sourceDayKey = mentions[0].dayKey;
            targetDayKey = mentions[mentions.length - 1].dayKey;
          } else if (mentions.length === 1) {
            const m0 = mentions[0];
            const beforeSlice = transcript.slice(0, m0.index).toLowerCase();
            const afterSlice = transcript.slice(m0.index + m0.length).toLowerCase();
            const isTargetPhrase =
              /\b(?:for|to|same|repeat\s+(?:that|it))\s*$/i.test(beforeSlice) ||
              /^\s*(?:ke\s+liye|ko)\b/i.test(afterSlice);
            if (isTargetPhrase) {
              sourceDayKey = shiftDayKey(todayKey, -1);
              targetDayKey = m0.dayKey;
            } else {
              sourceDayKey = m0.dayKey;
              targetDayKey = screenDayKey;
            }
          } else {
            sourceDayKey = shiftDayKey(todayKey, -1);
            targetDayKey = screenDayKey;
          }
          normalizedArgs.day = dayKeyToToken(sourceDayKey);
          normalizedArgs.resolvedDayKey = sourceDayKey;
          normalizedArgs.sourceDay = dayKeyToToken(sourceDayKey);
          normalizedArgs.targetDay = dayKeyToToken(targetDayKey);
          normalizedArgs.targetDayKey = targetDayKey;
        } else {
          const dayToken = args.sourceDay || args.day || "yesterday";
          const resolvedDayKey = resolveDayToken(dayToken, todayKey);
          if (!resolvedDayKey) return { ok: false, reason: "I couldn't tell which day that was." };
          normalizedArgs.day = cleanText(String(dayToken), 32);
          normalizedArgs.resolvedDayKey = resolvedDayKey;
          normalizedArgs.sourceDay = cleanText(String(dayToken), 32);
          normalizedArgs.targetDay = args.targetDay ? cleanText(String(args.targetDay), 32) : "today";
          normalizedArgs.targetDayKey = resolveDayToken(normalizedArgs.targetDay, todayKey) || screenDayKey;
        }
        normalizedArgs.sourceMealType = args.sourceMealType && VALID_MEAL_TYPES.has(String(args.sourceMealType).toLowerCase())
          ? String(args.sourceMealType).toLowerCase()
          : slotRes.value;
        if (args.targetMealType && VALID_MEAL_TYPES.has(String(args.targetMealType).toLowerCase())) {
          normalizedArgs.targetMealType = String(args.targetMealType).toLowerCase();
        }
        if (typeof args.sourceMealId === "string" && args.sourceMealId.trim()) {
          normalizedArgs.sourceMealId = cleanText(args.sourceMealId, 80);
        }
        if (typeof args.extraItem === "string" && args.extraItem.trim()) {
          normalizedArgs.extraItem = cleanText(args.extraItem, 80);
        }
        if (args.extraCount !== undefined && isFiniteInRange(Number(args.extraCount), 1, 20)) {
          normalizedArgs.extraCount = Math.round(Number(args.extraCount));
        }
        if (useUserTextDay && normalizedArgs.extraItem) {
          const parsedExtra = parseAmountForFood(transcript, normalizedArgs.extraItem);
          const appliedExtra = applyParsedAmountToItem({ item: normalizedArgs.extraItem }, parsedExtra, { transcript });
          normalizedArgs.extraCount = parsedExtra.explicit
            ? Math.max(1, Math.min(20, Math.round(appliedExtra.count)))
            : 1;
        }
      } else {
        const dayRes = resolveActionDay(args.day);
        if (dayRes.invalid || !dayRes.dayKey) return { ok: false, reason: "I couldn't tell which day that was." };
        normalizedArgs.day = dayRes.dayToken;
        normalizedArgs.resolvedDayKey = dayRes.dayKey;
      }
      break;
    }

    case "log_favourite": {
      const name = cleanText(args.name || args.favouriteName || "", 80) || "usual";
      const slotRes = resolveMealSlot(args.mealType);
      if (slotRes.invalid) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      normalizedArgs.name = name;
      normalizedArgs.mealType = slotRes.value;
      if (typeof args.favouriteId === "string" && args.favouriteId.trim()) {
        normalizedArgs.favouriteId = cleanText(args.favouriteId, 80);
      }
      const dayRes = resolveActionDay(args.day);
      if (!dayRes.invalid && dayRes.dayKey) {
        normalizedArgs.day = dayRes.dayToken;
        normalizedArgs.resolvedDayKey = dayRes.dayKey;
      }
      break;
    }

    case "edit_logged_item": {
      const dish = cleanText(args.dish || args.item || "", 80);
      if (!dish) return { ok: false, reason: "Say which dish you want to change." };
      const rawMealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (rawMealType && !VALID_MEAL_TYPES.has(rawMealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const mealType = transcript && !mealExplicitInText ? null : rawMealType;
      const rawQty = args.quantity ?? args.count;
      let qty = rawQty !== undefined ? Number(rawQty) : undefined;
      let grams = args.grams !== undefined ? Number(args.grams) : undefined;
      let unitAlias = args.unit ? normalizeUnitAlias(args.unit) : null;
      if (useUserTextDay) {
        const parsed = parseAmountForFood(transcript, dish);
        if (parsed.explicit) {
          const applied = applyParsedAmountToItem({ item: dish, unit: unitAlias }, parsed, { transcript });
          unitAlias = applied.unit;
          qty = applied.quantity;
          grams = parsed.unit === "grams" || parsed.unit === "ml" ? applied.grams : undefined;
        }
      } else if (hasHalfServingForItem(dish, transcript)) {
        qty = 0.5;
        grams = undefined;
      }
      if (unitAlias) {
        const canonical = getCanonicalDishUnit(dish, unitAlias, { allowUserUnit: false });
        if (canonical !== unitAlias) {
          const srcGrams = grams ?? (qty ?? 1) * getGramsPerUnit(dish, unitAlias);
          const conv = convertGramsToUnitQty(dish, srcGrams, canonical);
          unitAlias = canonical;
          qty = conv.quantity;
          if (grams !== undefined) grams = conv.grams;
        }
      }
      const maxEditQty = unitAlias === "grams" || unitAlias === "ml" ? 2000 : 50;
      if (qty !== undefined && !isFiniteInRange(qty, 0, maxEditQty)) {
        return { ok: false, reason: "Choose an amount between 1 and 50." };
      }
      if (grams !== undefined && !isFiniteInRange(grams, 0, MAX_ITEM_GRAMS)) {
        return { ok: false, reason: "Choose an amount between 1 and 2,000 g." };
      }
      if (qty === undefined && grams === undefined) {
        return { ok: false, reason: "Say the new amount you want." };
      }
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.dish = dish;
      normalizedArgs.item = dish;
      normalizedArgs.mealType = mealType;
      if (qty !== undefined) normalizedArgs.quantity = qty;
      if (grams !== undefined) normalizedArgs.grams = grams;
      if (unitAlias) normalizedArgs.unit = unitAlias;
      if (args.op === "add") normalizedArgs.op = "add";
      if (args.replaceMeal === true) normalizedArgs.replaceMeal = true;
      copyProductMeta(args, normalizedArgs);
      normalizedArgs.day = dayRes.invalid ? dayKeyToToken(screenDayKey) : dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      break;
    }

    case "add_item_to_logged_meal": {
      const dish = cleanText(args.dish || args.item || "", 80);
      if (!dish) return { ok: false, reason: "Say which dish to add." };
      const rawMealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (rawMealType && !VALID_MEAL_TYPES.has(rawMealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const spec = lookupDishPortion(dish);
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.dish = dish;
      normalizedArgs.item = dish;
      normalizedArgs.mealType = rawMealType || null;
      normalizedArgs.targetLastMeal = Boolean(args.targetLastMeal || args.mealType === "last" || !rawMealType);
      normalizedArgs.day = dayRes.invalid ? dayKeyToToken(screenDayKey) : dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      const rawUnit = args.unit ? normalizeUnitAlias(args.unit) : spec?.unit || "";
      if (rawUnit && VALID_UNITS.has(rawUnit)) {
        normalizedArgs.unit = rawUnit;
      }
      const maxQty = normalizedArgs.unit === "grams" || normalizedArgs.unit === "ml" ? MAX_ITEM_GRAMS : 20;
      const qty = args.quantity ?? args.count;
      normalizedArgs.quantity = qty !== undefined && isFiniteInRange(Number(qty), 0.25, maxQty) ? Number(qty) : 1;
      if (args.count !== undefined && isFiniteInRange(Number(args.count), 1, 50)) {
        normalizedArgs.count = Math.round(Number(args.count));
      }
      if (args.grams !== undefined && isFiniteInRange(Number(args.grams), 1, MAX_ITEM_GRAMS)) {
        normalizedArgs.grams = Math.round(Number(args.grams));
      }
      if (Array.isArray(args.items) && args.items.length > 0) {
        const validItems = validateLogItems(args.items);
        if (validItems) normalizedArgs.items = normalizeUnquantifiedMealItems(validItems, transcript);
      }
      if (useUserTextDay) {
        const parsed = parseAmountForFood(transcript, dish);
        const applied = applyParsedAmountToItem(normalizedArgs, parsed, { transcript });
        normalizedArgs.unit = applied.unit;
        normalizedArgs.quantity = applied.quantity;
        normalizedArgs.count = applied.count;
        normalizedArgs.grams = applied.grams;
      } else if (normalizedArgs.unit) {
        const canonical = getCanonicalDishUnit(dish, normalizedArgs.unit, { allowUserUnit: false });
        if (canonical !== normalizedArgs.unit) {
          const srcGrams =
            normalizedArgs.grams ??
            (normalizedArgs.quantity ?? normalizedArgs.count ?? 1) * getGramsPerUnit(dish, normalizedArgs.unit);
          const conv = convertGramsToUnitQty(dish, srcGrams, canonical);
          normalizedArgs.unit = canonical;
          normalizedArgs.quantity = conv.quantity;
          normalizedArgs.grams = conv.grams;
          normalizedArgs.count = isWholeStepUnit(canonical) ? Math.max(1, Math.round(conv.quantity)) : 1;
        }
      }
      const allowLateNightOverride = !activeMealType || activeMealType === "snacks" || activeMealType === "dinner";
      if (!mealExplicitInText && transcript && allowLateNightOverride) {
        const lateNightSlot = inferLateNightFoodMealType(transcript, stateContext?.now || new Date());
        if (lateNightSlot) {
          normalizedArgs.mealType = lateNightSlot;
          normalizedArgs.targetLastMeal = false;
        }
      }
      break;
    }

    case "remove_item_from_logged_meal": {
      const dish = cleanText(args.dish || args.item || "", 80);
      if (!dish) return { ok: false, reason: "Say which dish to remove." };
      const rawMealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (rawMealType && !VALID_MEAL_TYPES.has(rawMealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const mealType = transcript && !mealExplicitInText ? null : rawMealType;
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.dish = dish;
      normalizedArgs.item = dish;
      normalizedArgs.mealType = mealType || null;
      normalizedArgs.day = dayRes.invalid ? dayKeyToToken(screenDayKey) : dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      break;
    }

    case "rename_logged_item": {
      const fromDish = cleanText(args.oldItem || args.fromItem || args.fromDish || args.oldDish || args.dish || "", 80);
      const toDish = cleanText(args.newItem || args.toItem || args.toDish || args.newDish || "", 80);
      if (!fromDish || !toDish) {
        return { ok: false, reason: "Say both the old dish name and the new dish name." };
      }
      const rawMealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (rawMealType && !VALID_MEAL_TYPES.has(rawMealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const mealType = transcript && !mealExplicitInText ? null : rawMealType;
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.fromDish = fromDish;
      normalizedArgs.toDish = toDish;
      normalizedArgs.oldDish = fromDish;
      normalizedArgs.newDish = toDish;
      normalizedArgs.oldItem = fromDish;
      normalizedArgs.newItem = toDish;
      normalizedArgs.mealType = mealType || null;
      normalizedArgs.day = dayRes.invalid ? dayKeyToToken(screenDayKey) : dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      break;
    }

    case "move_meal": {
      const fromMealType = cleanText(String(args.fromMealType || ""), 20).toLowerCase();
      const toMealType = cleanText(String(args.toMealType || args.mealType || ""), 20).toLowerCase();
      if (!VALID_MEAL_TYPES.has(toMealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      if (fromMealType && !VALID_MEAL_TYPES.has(fromMealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.fromMealType = fromMealType || null;
      normalizedArgs.toMealType = toMealType;
      normalizedArgs.fromDay = args.fromDay ? cleanText(String(args.fromDay), 32) : null;
      normalizedArgs.day = dayRes.invalid ? dayKeyToToken(screenDayKey) : dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      break;
    }

    // ── Skip / mess closed ───────────────────────────────────────────
    case "skip_meal": {
      const slotRes = resolveMealSlot(args.mealType);
      if (slotRes.invalid || !slotRes.value) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const dayRes = resolveActionDay(args.day);
      if (dayRes.invalid || !dayRes.dayKey) return { ok: false, reason: "I couldn't tell which day that was." };
      normalizedArgs.mealType = slotRes.value;
      normalizedArgs.day = dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.dayKey;
      normalizedArgs.reason = /mess[\s_-]*closed/i.test(String(args.reason || "")) ? "mess_closed" : "skipped";
      break;
    }

    case "skip_day": {
      const dayRes = resolveActionDay(args.day);
      if (dayRes.invalid || !dayRes.dayKey) return { ok: false, reason: "I couldn't tell which day that was." };
      normalizedArgs.day = dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.dayKey;
      normalizedArgs.reason = args.reason === "skipped" ? "skipped" : "mess_closed";
      break;
    }

    // ── Water ────────────────────────────────────────────────────────
    case "add_water": {
      const rawMl = args.amountMl ?? args.ml;
      const amountMl = rawMl !== undefined ? Number(rawMl) : 250;
      if (!isFiniteInRange(amountMl, 50, 5000)) {
        return { ok: false, reason: "Enter a water amount between 50 and 5,000 ml." };
      }
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.amountMl = Math.round(amountMl);
      normalizedArgs.day = dayRes.invalid ? dayKeyToToken(screenDayKey) : dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      break;
    }

    case "remove_water": {
      const rawMl = args.amountMl ?? args.ml;
      const amountMl = rawMl !== undefined ? Number(rawMl) : 250;
      if (!isFiniteInRange(amountMl, 50, 5000)) {
        return { ok: false, reason: "Enter a water amount between 50 and 5,000 ml." };
      }
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.amountMl = Math.round(amountMl);
      normalizedArgs.day = dayRes.invalid ? dayKeyToToken(screenDayKey) : dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      break;
    }

    case "set_water": {
      const rawMl = args.amountMl ?? args.ml;
      const amountMl = rawMl !== undefined ? Number(rawMl) : NaN;
      if (!isFiniteInRange(amountMl, 0, 10000)) {
        return { ok: false, reason: "Enter a water amount between 0 and 10 L." };
      }
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.amountMl = Math.round(amountMl);
      normalizedArgs.day = dayRes.invalid ? dayKeyToToken(screenDayKey) : dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      break;
    }

    // ── Favourites & navigation ──────────────────────────────────────
    case "save_favourite": {
      const name = cleanText(args.name || "", 80);
      const mealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (!name) return { ok: false, reason: "Say a name for this favourite." };
      if (mealType && !VALID_MEAL_TYPES.has(mealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      normalizedArgs.name = name;
      normalizedArgs.mealType = mealType;
      const dayRes = resolveActionDay(args.day);
      if (!dayRes.invalid && dayRes.dayKey) {
        normalizedArgs.day = dayRes.dayToken;
        normalizedArgs.resolvedDayKey = dayRes.dayKey;
      }
      break;
    }

    case "open_page": {
      const rawPage = cleanText(String(args.page || ""), 40).toLowerCase();
      if (rawPage === "progress") {
        normalizedArgs.page = "week";
        const sec = args.section ? cleanText(String(args.section), 16).toLowerCase() : "";
        normalizedArgs.section = VALID_PROGRESS_SECTIONS.has(sec) ? sec : "week";
        break;
      }
      if (rawPage === "tomorrow") {
        if (useUserTextDay && !extractExplicitDayFromText(transcript, todayKey)) {
          normalizedArgs.page = "home";
          normalizedArgs.dayKey = screenDayKey;
          normalizedArgs.day = dayKeyToToken(screenDayKey);
        } else {
          normalizedArgs.page = "home";
          normalizedArgs.dayKey = shiftDayKey(todayKey, 1);
          normalizedArgs.day = "tomorrow";
        }
        if (args.mealType && VALID_MEAL_TYPES.has(String(args.mealType).toLowerCase())) {
          normalizedArgs.mealType = String(args.mealType).toLowerCase();
        }
        break;
      }
      const page = resolveCanonicalPage(rawPage);
      if (!page) {
        return { ok: false, reason: "I couldn't find that page." };
      }
      normalizedArgs.page = page;
      if (args.section && VALID_PROGRESS_SECTIONS.has(String(args.section).toLowerCase())) {
        normalizedArgs.section = String(args.section).toLowerCase();
      }
      if (rawPage === "day" || args.dayKey || args.day) {
        const dayRes = resolveActionDay(args.dayKey || args.day);
        if (!dayRes.invalid && dayRes.dayKey) {
          normalizedArgs.dayKey = dayRes.dayKey;
          normalizedArgs.day = dayRes.dayToken;
        }
      }
      if (args.mealType && VALID_MEAL_TYPES.has(String(args.mealType).toLowerCase())) {
        normalizedArgs.mealType = String(args.mealType).toLowerCase();
      }
      break;
    }

    // ── Confirm tier actions ─────────────────────────────────────────
    case "swap_dish": {
      const fromDish = cleanText(args.fromDish || "", 80);
      const toDish = cleanText(args.toDish || "", 80);
      if (!fromDish || !toDish) {
        return { ok: false, reason: "Say which dish to swap out and which to swap in." };
      }
      const rawMealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (rawMealType && !VALID_MEAL_TYPES.has(rawMealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const mealType = transcript && !mealExplicitInText ? null : rawMealType;
      const dayRes = resolveActionDay(args.day);
      if (dayRes.invalid || !dayRes.dayKey) return { ok: false, reason: "I couldn't tell which day that was." };
      normalizedArgs.fromDish = fromDish;
      normalizedArgs.toDish = toDish;
      normalizedArgs.mealType = mealType;
      normalizedArgs.day = dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.dayKey;
      break;
    }

    case "add_dish_to_plan":
    case "remove_dish_from_plan": {
      const dish = cleanText(args.dish || "", 80);
      if (!dish) return { ok: false, reason: "Say which dish to update." };
      const slotRes = resolveMealSlot(args.mealType);
      if (slotRes.invalid) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const dayRes = resolveActionDay(args.day);
      if (dayRes.invalid || !dayRes.dayKey) return { ok: false, reason: "I couldn't tell which day that was." };
      normalizedArgs.dish = dish;
      normalizedArgs.mealType = slotRes.value;
      normalizedArgs.day = dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.dayKey;
      if (type === "add_dish_to_plan") {
        const spec = lookupDishPortion(dish);
        const rawUnit = args.unit ? cleanText(String(args.unit), 20).toLowerCase() : spec?.unit || "katori";
        const maxQty = rawUnit === "grams" || rawUnit === "ml" ? MAX_ITEM_GRAMS : 20;
        if (args.quantity !== undefined) {
          const q = Number(args.quantity);
          if (!isFiniteInRange(q, 0.5, maxQty)) {
            return { ok: false, reason: "Choose an amount between ½ and 20." };
          }
          normalizedArgs.quantity = q;
        } else {
          normalizedArgs.quantity = 1;
        }
        normalizedArgs.unit = rawUnit;
        if (useUserTextDay) {
          const parsed = parseAmountForFood(transcript, dish);
          if (parsed.explicit) {
            const applied = applyParsedAmountToItem(
              { item: dish, unit: normalizedArgs.unit },
              parsed,
              { transcript }
            );
            normalizedArgs.unit = applied.unit;
            normalizedArgs.quantity = applied.quantity;
          }
        }
        const canonical = getCanonicalDishUnit(dish, normalizedArgs.unit, { allowUserUnit: false });
        if (canonical !== normalizedArgs.unit) {
          const srcGrams = normalizedArgs.quantity * getGramsPerUnit(dish, normalizedArgs.unit);
          const conv = convertGramsToUnitQty(dish, srcGrams, canonical);
          normalizedArgs.unit = canonical;
          normalizedArgs.quantity = conv.quantity;
        }
      }
      break;
    }

    case "plan_day": {
      const dayRes = resolveActionDay(args.day);
      if (dayRes.invalid || !dayRes.dayKey) return { ok: false, reason: "I couldn't tell which day that was." };
      const mealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (mealType && !VALID_MEAL_TYPES.has(mealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const styleRaw = args.style ? cleanText(String(args.style), 30).toLowerCase() : "";
      const inferredStyle = parsePlanStyleConstraint(transcript);
      const style =
        styleRaw && styleRaw !== "balanced" && styleRaw !== "normal" && PLAN_STYLES.has(styleRaw)
          ? styleRaw
          : inferredStyle && PLAN_STYLES.has(inferredStyle)
            ? inferredStyle
            : PLAN_STYLES.has(styleRaw)
              ? styleRaw
              : "balanced";
      const rawDays = args.days ?? args.daysAhead;
      const days = rawDays !== undefined && isFiniteInRange(Number(rawDays), 1, 7) ? Math.round(Number(rawDays)) : 1;
      normalizedArgs.day = dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.dayKey;
      normalizedArgs.mealType = mealType;
      normalizedArgs.style = style;
      normalizedArgs.days = days;
      normalizedArgs.excludeDishes = cleanExcludeList(args.excludeDishes || args.excludes);
      if (typeof args.note === "string" && args.note.trim()) {
        normalizedArgs.note = cleanText(args.note, 160);
      }
      break;
    }

    case "add_canteen_item": {
      const name = cleanText(args.name || args.dish || args.item || "", 80);
      const rawPrice = args.priceRupees ?? args.price;
      if (!name) return { ok: false, reason: "Say the canteen item name." };
      if (rawPrice !== undefined && rawPrice !== null) {
        const price = Number(rawPrice);
        if (!isFiniteInRange(price, 0, 5000)) {
          return { ok: false, reason: "Price must be between ₹0 and ₹5,000." };
        }
        normalizedArgs.priceRupees = Math.round(price);
      }
      normalizedArgs.name = name;
      if (["veg", "egg", "nonveg", "unknown"].includes(String(args.type || "").toLowerCase())) {
        normalizedArgs.type = String(args.type).toLowerCase();
      }
      break;
    }

    case "edit_menu_dish": {
      const fromDish = cleanText(args.oldDish || args.fromDish || args.dish || "", 80);
      const toDish = cleanText(args.newDish || args.toDish || "", 80);
      if (!fromDish || !toDish) {
        return { ok: false, reason: "Say both the old menu dish and the new dish name." };
      }
      const mealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (mealType && !VALID_MEAL_TYPES.has(mealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.fromDish = fromDish;
      normalizedArgs.toDish = toDish;
      normalizedArgs.oldDish = fromDish;
      normalizedArgs.newDish = toDish;
      normalizedArgs.mealType = mealType;
      normalizedArgs.day = dayRes.invalid ? "" : dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      break;
    }

    case "add_menu_dish":
    case "remove_menu_dish": {
      const dish = cleanText(args.dish || args.name || "", 80);
      if (!dish) return { ok: false, reason: "Say which menu dish to update." };
      const mealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (mealType && !VALID_MEAL_TYPES.has(mealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.dish = dish;
      normalizedArgs.mealType = mealType;
      normalizedArgs.day = dayRes.invalid ? "" : dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      if (type === "add_menu_dish" && ["veg", "egg", "nonveg", "unknown"].includes(String(args.type || "").toLowerCase())) {
        normalizedArgs.type = String(args.type).toLowerCase();
      }
      break;
    }

    case "set_goal": {
      const rawGoal = cleanText(String(args.goal || args.goalType || ""), 20).toLowerCase();
      if (rawGoal && !VALID_GOALS.has(rawGoal)) {
        return { ok: false, reason: "Pick lose, maintain, or gain." };
      }
      if (rawGoal) {
        normalizedArgs.goal =
          rawGoal === "cut" ? "lose" : rawGoal === "lean_bulk" ? "gain" : rawGoal === "recomp" ? "maintain" : rawGoal;
        normalizedArgs.goalType = rawGoal;
      }
      if (args.kcal !== undefined) {
        if (!isFiniteInRange(Number(args.kcal), 1500, 6000)) {
          return { ok: false, reason: "Calorie goal must be between 1,500 and 6,000 kcal." };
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
        return { ok: false, reason: "Say what goal you want to set." };
      }
      break;
    }

    case "set_diet": {
      const diet = cleanText(String(args.diet || ""), 20).toLowerCase();
      if (!VALID_DIETS.has(diet)) return { ok: false, reason: "Pick vegetarian, eggetarian, or non-vegetarian." };
      normalizedArgs.diet = diet;
      break;
    }

    case "set_activity": {
      const rawAct = cleanText(String(args.activity || ""), 20).toLowerCase();
      if (!VALID_ACTIVITIES.has(rawAct)) return { ok: false, reason: "Pick sitting, walking, or regular sport." };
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
      if (!item) return { ok: false, reason: "Say which food to update." };
      normalizedArgs.item = item;
      normalizedArgs.dish = item;
      break;
    }

    case "rename_favourite": {
      const fromName = cleanText(args.oldName || args.fromName || "", 80);
      const toName = cleanText(args.newName || args.toName || "", 80);
      if (!fromName || !toName) {
        return { ok: false, reason: "Say both the old and new favourite names." };
      }
      normalizedArgs.fromName = fromName;
      normalizedArgs.toName = toName;
      normalizedArgs.oldName = fromName;
      normalizedArgs.newName = toName;
      break;
    }

    // ── Destructive delete actions ───────────────────────────────────
    case "delete_meal": {
      const slotRes = resolveMealSlot(args.mealType);
      if (slotRes.invalid) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      const dayRes = resolveActionDay(args.day);
      if (dayRes.invalid || !dayRes.dayKey) return { ok: false, reason: "I couldn't tell which day that was." };
      normalizedArgs.mealType = slotRes.value;
      normalizedArgs.day = dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.dayKey;
      if (typeof args.item === "string" && args.item.trim()) {
        normalizedArgs.item = cleanText(args.item, 80);
      }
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

    case "delete_favourite": {
      const target = cleanText(args.name || args.id || "", 120);
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.name = target || null;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      break;
    }

    case "clear_day": {
      const dayRes = resolveActionDay(args.day);
      if (dayRes.invalid || !dayRes.dayKey) return { ok: false, reason: "I couldn't tell which day that was." };
      normalizedArgs.day = dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.dayKey;
      break;
    }

    // ── Read-only code-computed answer tools ─────────────────────────
    case "suggest_meal": {
      const mealType = args.mealType ? cleanText(String(args.mealType), 20).toLowerCase() : null;
      if (mealType && !VALID_MEAL_TYPES.has(mealType)) {
        return { ok: false, reason: "Pick breakfast, lunch, snacks, or dinner." };
      }
      normalizedArgs.mealType = mealType;
      normalizedArgs.contextHint = cleanText(
        String(args.constraint || args.contextHint || args.query || args.reason || ""),
        120
      );
      normalizedArgs.constraint = normalizedArgs.contextHint;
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
      if (args.day || args.resolvedDayKey) {
        const dayRes = resolveActionDay(args.resolvedDayKey || args.day);
        if (!dayRes.invalid && dayRes.dayKey) {
          normalizedArgs.day = dayRes.dayToken;
          normalizedArgs.resolvedDayKey = dayRes.dayKey;
        }
      }
      normalizedArgs.excludeDishes = cleanExcludeList(args.excludeDishes || args.excludes);
      break;
    }

    case "what_is_left":
    case "week_summary":
    case "compare_weeks": {
      const dayRes = resolveActionDay(args.day);
      normalizedArgs.day = dayRes.invalid ? dayKeyToToken(screenDayKey) : dayRes.dayToken;
      normalizedArgs.resolvedDayKey = dayRes.invalid ? screenDayKey : dayRes.dayKey;
      const parsedMacro = parseMacroQuery(transcript);
      const canonicalOrder = ["kcal", "protein", "carbs", "fat"];
      const argMetrics = Array.isArray(args.metrics)
        ? canonicalOrder.filter((m) => args.metrics.map((x) => cleanText(String(x), 16).toLowerCase()).includes(m))
        : [];
      if (parsedMacro?.metrics && parsedMacro.metrics.length >= 2) {
        normalizedArgs.metrics = parsedMacro.metrics;
        normalizedArgs.metric = "all";
      } else if (argMetrics.length >= 1) {
        normalizedArgs.metrics = argMetrics;
        normalizedArgs.metric = argMetrics.length === 1 ? argMetrics[0] : "all";
      } else if (args.metric) {
        normalizedArgs.metric = cleanText(String(args.metric), 32).toLowerCase();
      } else if (parsedMacro?.metric) {
        normalizedArgs.metric = parsedMacro.metric;
      }
      if (args.mode === "eaten" || args.mode === "left") {
        normalizedArgs.mode = args.mode;
      } else if (type === "what_is_left" && parsedMacro && (parsedMacro.kind === "eaten" || parsedMacro.kind === "left")) {
        normalizedArgs.mode = parsedMacro.kind;
      }
      const rawSup = args.superlative ? cleanText(String(args.superlative), 12).toLowerCase() : "";
      if (rawSup === "most" || rawSup === "max" || rawSup === "highest") {
        normalizedArgs.superlative = "most";
      } else if (rawSup === "least" || rawSup === "min" || rawSup === "lowest") {
        normalizedArgs.superlative = "least";
      } else if (parsedMacro?.kind === "extreme_day") {
        normalizedArgs.superlative = parsedMacro.direction === "min" ? "least" : "most";
        if (!normalizedArgs.metric && parsedMacro.metric) {
          normalizedArgs.metric = parsedMacro.metric;
        }
      }
      const normMetric = normalizeMacroKey(normalizedArgs.metric);
      if (normMetric && normalizedArgs.metric !== "water" && normalizedArgs.metric !== "consistency") {
        normalizedArgs.metric = normMetric;
      }
      break;
    }

    case "explain_number": {
      normalizedArgs.metric = cleanText(String(args.topic || args.metric || "target"), 40).toLowerCase();
      normalizedArgs.topic = normalizedArgs.metric;
      if (useUserTextDay || args.day) {
        const dayRes = resolveActionDay(args.day);
        if (!dayRes.invalid && dayRes.dayKey) {
          normalizedArgs.day = dayRes.dayToken;
          normalizedArgs.resolvedDayKey = dayRes.dayKey;
        }
      }
      if (args.mealType && VALID_MEAL_TYPES.has(String(args.mealType).toLowerCase())) {
        normalizedArgs.mealType = String(args.mealType).toLowerCase();
      }
      break;
    }

    case "canteen_options": {
      const rawBudget = args.budgetRupees ?? args.budget;
      const budget = rawBudget !== undefined ? Number(rawBudget) : 60;
      if (!isFiniteInRange(budget, 0, 5000)) {
        return { ok: false, reason: "Budget must be between ₹0 and ₹5,000." };
      }
      normalizedArgs.budgetRupees = Math.round(budget);
      if (args.mealType && VALID_MEAL_TYPES.has(String(args.mealType).toLowerCase())) {
        normalizedArgs.mealType = String(args.mealType).toLowerCase();
      }
      if (typeof args.goal === "string" && args.goal.trim()) {
        normalizedArgs.goal = cleanText(args.goal, 80);
      }
      normalizedArgs.excludeDishes = cleanExcludeList(args.excludeDishes || args.excludes);
      break;
    }

    case "dish_nutrition": {
      const dish = cleanText(args.dish || args.name || args.query || "", 80);
      if (!dish) return { ok: false, reason: "Say which dish to check." };
      normalizedArgs.dish = dish;
      const unitAlias = args.unit ? normalizeUnitAlias(args.unit) : null;
      const maxQty = unitAlias === "grams" || unitAlias === "ml" ? 2000 : 20;
      normalizedArgs.quantity =
        args.quantity !== undefined && isFiniteInRange(Number(args.quantity), 0.25, maxQty)
          ? Number(args.quantity)
          : 1;
      if (unitAlias && VALID_UNITS.has(unitAlias)) {
        normalizedArgs.unit = unitAlias;
      }
      if (args.brand) {
        normalizedArgs.brand = cleanText(String(args.brand), 60);
      }
      break;
    }

    case "data_answer": {
      normalizedArgs.heading = cleanText(String(args.heading || ""), 80);
      normalizedArgs.text = cleanText(String(args.text || args.answer || ""), 500);
      normalizedArgs.isEstimate = false;
      break;
    }

    case "general_food_answer": {
      normalizedArgs.heading = cleanText(String(args.heading || "Food estimate"), 80);
      normalizedArgs.text = cleanText(String(args.text || args.answer || ""), 400);
      normalizedArgs.isEstimate = true;
      break;
    }

    case "medical_refusal": {
      normalizedArgs.text = "I can't give medical advice. Please ask a doctor.";
      break;
    }

    case "other_topic": {
      normalizedArgs.heading = "";
      normalizedArgs.text = "I can help with your meals, water, mess menu, and daily targets.";
      break;
    }

    // ── Meta & sensitive pages ───────────────────────────────────────
    case "ask_clarification": {
      normalizedArgs.question = cleanText(String(args.question || "Which one?"), 120);
      normalizedArgs.options = Array.isArray(args.options)
        ? args.options.slice(0, 6).map((opt) =>
            typeof opt === "string"
              ? { label: cleanText(opt, 60), text: cleanText(opt, 80) }
              : {
                  label: cleanText(String(opt?.label || opt?.text || ""), 60),
                  text: cleanText(String(opt?.text || opt?.label || ""), 80)
                }
          ).filter((o) => o.label)
        : [];
      break;
    }

    case "cant_do": {
      normalizedArgs.category = cleanText(String(args.category || "unsupported"), 40).toLowerCase();
      break;
    }

    case "open_sensitive_page": {
      const page = cleanText(String(args.page || ""), 40).toLowerCase();
      if (!VALID_SENSITIVE_PAGES.has(page)) {
        return { ok: false, reason: "I couldn't find that page." };
      }
      normalizedArgs.page = page;
      break;
    }

    default:
      return { ok: false, reason: "I couldn't do that. Try saying it another way." };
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
