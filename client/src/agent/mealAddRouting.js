import {
  getDefaultMealType,
  inferLateNightFoodMealType,
  MEAL_TYPES,
  shiftDayKey
} from "../lib/dayBoundary.js";
import { resolveDayFromUserText } from "../lib/dayTextParser.js";
import { getMealsForLogicalDay } from "../lib/storage.js";
import { resolveDayToken } from "./actionValidator.js";

const SHAAM_NASHTA_RE = /(?:shaam\s+k[aei]\s+nasht[ae]|शाम\s+क[ेा]\s+नाश्त[ाे])/i;
const MEAL_NAME_BREAKFAST_RE = /(?:\b(?:breakfast|nashta|nashte|nasta|subah(?:\s+k[aei])?)\b|नाश्त[ाे]|सुबह|ब्रेकफास्ट)/i;
const MEAL_NAME_LUNCH_RE = /(?:\b(?:lunch|dopahar(?:\s+k[aei])?|dopeher(?:\s+k[aei])?|afternoon\s+meal)\b|दोपहर|लंच)/i;
const MEAL_NAME_SNACKS_RE = /(?:\b(?:snacks?|shaam(?:\s+k[aei])?|sham(?:\s+k[aei])?|evening(?:\s+snack)?|teatime|tea\s+time)\b|शाम|स्नैक|चाय\s+के\s+समय)/i;
const MEAL_NAME_DINNER_RE = /(?:\b(?:dinner|raat(?:\s+k[aei])?|supper|tonight)\b|रात|डिनर|रात्रि)/i;

const ADD_EN_VERB_RE = /\b(?:add|adding|added|plus|extra|another)\b/i;
const ADD_EN_MORE_RE = /\b(?:one|two|three|four|five|\d+)\s+more\b/i;
const ADD_EN_PUT_RE = /\bput\b.+\b(?:in|into|to|on)\b/i;
const ADD_EN_ALSO_RE = /\balso\s+(?:add|put|include)\b/i;

const ADD_HI_LATN_VERB_RE = /\b(?:jod|jodo|jodna|jod\s+do|joddo|daal\s+do|dal\s+do|daalo|dalo|laga\s+do|lagao|shamil)\b/i;
const ADD_HI_LATN_AUR_END_RE = /\baur\s*(?:kar\s*do|kardo|karo|do|de\s*do|dedo|chahiye|laga\s*do|daal\s+do|dal\s+do|jod\s*do|jodo|add(?:\s+karo|\s+kar\s*do|\s+kardo)?)?[.!?]*$/i;
const ADD_HI_LATN_AUR_START_RE = /^(?:please\s+)?aur\s+(?:\d+|ek|do|teen|char|paanch|a|an|one|two|three)\b/i;
const ADD_HI_LATN_BHI_RE = /\bbhi\b/i;

const ADD_HI_DEV_VERB_RE = /जोड़|जोड|एड|ऐड|डाल\s*दो|डालो|लगा\s*दो|शामिल/;
const ADD_HI_DEV_AUR_END_RE = /और\s*(?:कर\s*दो|करो|दो|दे\s*दो|जोड़ो|जोड़\s*दो|जोडो|डाल\s*दो|डालो|लगा\s*दो|ऐड\s*करो|एड\s*करो|चाहिए)?[।.!?]*$/;
const ADD_HI_DEV_AUR_START_RE = /^और\s+(?:[0-9०-९]+|एक|दो|तीन|चार|पांच|पाँच|थोड़ा|थोड़ी|आधा|आधी)/;
const ADD_HI_DEV_BHI_RE = /(?:^|[\s,।.!?])भी(?=$|[\s,।.!?])/;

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

/**
 * Detect an explicit meal slot name in English, Hinglish, or Hindi Devanagari.
 * Handles "shaam ka nashta" / "शाम का नाश्ता" as snacks before breakfast,
 * and avoids treating bare "चाय" as naming snacks.
 * @param {string} transcript
 * @returns {"breakfast" | "lunch" | "snacks" | "dinner" | null}
 */
export function detectExplicitMealName(transcript) {
  const s = String(transcript || "").trim();
  if (!s) return null;
  if (SHAAM_NASHTA_RE.test(s)) return "snacks";
  if (MEAL_NAME_BREAKFAST_RE.test(s)) return "breakfast";
  if (MEAL_NAME_LUNCH_RE.test(s)) return "lunch";
  if (MEAL_NAME_SNACKS_RE.test(s)) return "snacks";
  if (MEAL_NAME_DINNER_RE.test(s)) return "dinner";
  return null;
}

/**
 * Return true if the user's words express adding food (English, Hinglish, or Hindi Devanagari).
 * Must return false for fresh meal logs like "had 2 egg and 3 chapati", "do roti aur dal",
 * or edits/removals/renames like "make that 3 roti", "remove the curd", "that's not dal, it's rajma".
 * @param {string} transcript
 * @returns {boolean}
 */
export function isAddFoodUtterance(transcript) {
  const s = String(transcript || "").trim();
  if (!s) return false;
  return (
    ADD_EN_VERB_RE.test(s) ||
    ADD_EN_MORE_RE.test(s) ||
    ADD_EN_PUT_RE.test(s) ||
    ADD_EN_ALSO_RE.test(s) ||
    ADD_HI_LATN_VERB_RE.test(s) ||
    ADD_HI_LATN_AUR_END_RE.test(s) ||
    ADD_HI_LATN_AUR_START_RE.test(s) ||
    ADD_HI_LATN_BHI_RE.test(s) ||
    ADD_HI_DEV_VERB_RE.test(s) ||
    ADD_HI_DEV_AUR_END_RE.test(s) ||
    ADD_HI_DEV_AUR_START_RE.test(s) ||
    ADD_HI_DEV_BHI_RE.test(s)
  );
}

/**
 * Extract normalized item array from any food action (log_meal, add_item_to_logged_meal,
 * draft_add_item, or edit_logged_item).
 * @param {object} action
 * @returns {Array<object>}
 */
export function extractItemsFromFoodAction(action) {
  if (!action || typeof action !== "object") return [];
  if (Array.isArray(action.nutrition?.items) && action.nutrition.items.length > 0) {
    return action.nutrition.items
      .filter((it) => it && typeof it === "object" && String(it.item || it.dish || it.name || "").trim())
      .map((it) => ({ ...it }));
  }
  const args = action.args && typeof action.args === "object" ? action.args : {};
  if (Array.isArray(args.items) && args.items.length > 0) {
    return args.items
      .filter((it) => it && typeof it === "object" && String(it.item || it.dish || it.name || "").trim())
      .map((it) => ({ ...it }));
  }
  const singleName = String(args.dish || args.item || "").trim();
  if (!singleName) return [];
  const entry = {
    item: singleName,
    dish: singleName,
    quantity: args.quantity ?? args.count ?? 1
  };
  if (args.count !== undefined) entry.count = args.count;
  if (args.unit !== undefined) entry.unit = args.unit;
  if (args.grams !== undefined) entry.grams = args.grams;
  if (action.nutrition && !Array.isArray(action.nutrition.items) && typeof action.nutrition.kcal === "number") {
    for (const key of ["kcal", "protein", "carbs", "fat", "per100g", "grams", "unit", "nutritionSource"]) {
      if (action.nutrition[key] !== undefined) entry[key] = action.nutrition[key];
    }
  }
  for (const key of PRODUCT_META_KEYS) {
    if (args[key] !== undefined) entry[key] = args[key];
  }
  return [entry];
}

function dayKeyToToken(dk, todayKey) {
  if (dk === todayKey) return "today";
  if (dk === shiftDayKey(todayKey, 1)) return "tomorrow";
  if (dk === shiftDayKey(todayKey, -1)) return "yesterday";
  return dk;
}

/**
 * Phone-side routing rule for food-add actions:
 * - Words name a meal -> that meal. If not logged, open check screen for it with this food.
 * - No meal named, and the meal on screen is logged -> add to it.
 * - No meal named, and the meal on screen isn't logged -> open check screen for it with this food.
 * - A draft is open -> add to the draft.
 * - Future day (e.g. tomorrow) -> offer a plan change (`add_dish_to_plan`).
 *
 * Never errors with "No logged meal found" and never adds to another meal by surprise.
 */
export function resolveFoodAddActions(
  actions = [],
  {
    transcript = "",
    todayKey = "",
    screenDayKey = "",
    activeMealType = "",
    mealPickedByUser = false,
    meals = [],
    mealDraft = null,
    now = new Date()
  } = {}
) {
  const list = Array.isArray(actions) ? actions : [];
  if (list.length === 0) return [];

  const cleanTranscript = String(transcript || "").trim();
  const hasOpenDraft = Boolean(
    mealDraft && Array.isArray(mealDraft.items) && mealDraft.items.length > 0
  );
  const draftDayKey = mealDraft?.dayKey || todayKey;
  const addUtterance = isAddFoodUtterance(cleanTranscript);
  const namedMeal = detectExplicitMealName(cleanTranscript);
  const lateNightSlot = namedMeal ? null : inferLateNightFoodMealType(cleanTranscript, now);
  const effectiveScreenDayKey = screenDayKey || todayKey;
  const out = [];

  for (let i = 0; i < list.length; i += 1) {
    const action = list[i];
    if (!action || typeof action !== "object") {
      out.push(action);
      continue;
    }

    const type = action.type || "";
    const args = action.args && typeof action.args === "object" ? action.args : {};

    let resolvedDayKey;
    if (cleanTranscript && !action.fromFollowUp) {
      resolvedDayKey = resolveDayFromUserText({
        text: cleanTranscript,
        todayKey,
        screenDayKey: effectiveScreenDayKey
      }).dayKey;
    } else if (args.resolvedDayKey || args.day) {
      resolvedDayKey = resolveDayToken(args.resolvedDayKey || args.day, todayKey) || effectiveScreenDayKey;
    } else {
      resolvedDayKey = effectiveScreenDayKey;
    }

    const isDraftForResolvedDay = Boolean(
      hasOpenDraft && resolvedDayKey && draftDayKey === resolvedDayKey
    );
    const isFutureDay = Boolean(todayKey && resolvedDayKey > todayKey);
    const isFoodAdd =
      type === "add_item_to_logged_meal" ||
      type === "draft_add_item" ||
      (type === "log_meal" && (isDraftForResolvedDay || addUtterance || isFutureDay)) ||
      (type === "edit_logged_item" && (addUtterance || args.op === "add") && args.replaceMeal !== true);

    if (!isFoodAdd) {
      out.push(action);
      continue;
    }

    const items = extractItemsFromFoodAction(action);
    if (items.length === 0) {
      out.push(action);
      continue;
    }

    const dayToken = dayKeyToToken(resolvedDayKey, todayKey);
    const rawActiveSlot = MEAL_TYPES.includes(activeMealType) ? activeMealType : null;
    const rawArgSlot = MEAL_TYPES.includes(args.mealType) ? args.mealType : null;
    const allowLateNightOverride =
      !mealPickedByUser && (!rawActiveSlot || rawActiveSlot === "snacks" || rawActiveSlot === "dinner");
    const targetMeal =
      namedMeal ||
      (allowLateNightOverride ? lateNightSlot : null) ||
      rawActiveSlot ||
      rawArgSlot ||
      getDefaultMealType(now);
    const baseId = action.id || `add-${i}`;

    // 1. Draft open for THIS day -> add directly to the open draft
    if (isDraftForResolvedDay) {
      items.forEach((it, idx) => {
        const name = String(it.item || it.dish || it.name || "").trim();
        const qty = it.quantity ?? it.count ?? 1;
        out.push({
          ...action,
          id: items.length > 1 ? `${baseId}-d${idx}` : baseId,
          type: "draft_add_item",
          tier: "do",
          transcript: action.transcript || cleanTranscript,
          args: {
            dish: name,
            item: name,
            quantity: Number(qty) || 1,
            ...(it.count !== undefined ? { count: it.count } : {}),
            ...(it.unit ? { unit: it.unit } : {}),
            ...(it.grams !== undefined ? { grams: it.grams } : {})
          },
          nutrition: { ...(action.nutrition || {}), items: [it] }
        });
      });
      continue;
    }

    // 2. Tomorrow / future day -> offer a plan change confirmation
    if (isFutureDay) {
      items.forEach((it, idx) => {
        const name = String(it.item || it.dish || it.name || "").trim();
        const qty = Number(it.quantity ?? it.count ?? 1) || 1;
        out.push({
          ...action,
          id: items.length > 1 ? `${baseId}-p${idx}` : baseId,
          type: "add_dish_to_plan",
          tier: "confirm",
          transcript: action.transcript || cleanTranscript,
          args: {
            dish: name,
            quantity: qty,
            ...(it.unit ? { unit: it.unit } : {}),
            mealType: targetMeal,
            day: dayToken,
            resolvedDayKey
          }
        });
      });
      continue;
    }

    // 3. Today or past day -> add if target meal is logged (unless a model sent draft_add_item
    //    for a different day without an explicit add utterance), else open check screen draft
    const dayMeals = getMealsForLogicalDay(meals, resolvedDayKey);
    const isTargetLogged = dayMeals.some((m) => m.mealType === targetMeal);
    const forceOwnCheckScreen = type === "draft_add_item" && !isDraftForResolvedDay && !addUtterance;

    if (isTargetLogged && !forceOwnCheckScreen) {
      const primary = items[0];
      const primaryName = String(primary.item || primary.dish || primary.name || "").trim();
      const primaryQty = Number(primary.quantity ?? primary.count ?? 1) || 1;
      out.push({
        ...action,
        id: baseId,
        type: "add_item_to_logged_meal",
        tier: "do",
        transcript: action.transcript || cleanTranscript,
        args: {
          dish: primaryName,
          item: primaryName,
          quantity: primaryQty,
          ...(primary.count !== undefined ? { count: primary.count } : {}),
          ...(primary.unit ? { unit: primary.unit } : {}),
          ...(primary.grams !== undefined ? { grams: primary.grams } : {}),
          mealType: targetMeal,
          day: dayToken,
          resolvedDayKey,
          items
        },
        nutrition: { ...(action.nutrition || {}), items }
      });
    } else {
      out.push({
        ...action,
        id: baseId,
        type: "log_meal",
        tier: "do",
        transcript: action.transcript || cleanTranscript,
        args: {
          mealType: targetMeal,
          day: dayToken,
          resolvedDayKey,
          items
        },
        nutrition: { ...(action.nutrition || {}), items }
      });
    }
  }

  return out;
}
