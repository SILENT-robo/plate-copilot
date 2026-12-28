/**
 * Strict validator and response builder for Gemini command function calls.
 * Never mutates state. Drops unknown/invalid calls, caps proposed actions at 3,
 * enforces authoritative TOOL_TIERS, resolves log_meal nutrition deterministically
 * via calculateMealNutrition + dishCatalog, and keeps legacy response fields populated.
 */

import { findDishSpec } from '../../data/dishesTable.js';
import { calculateMealNutrition } from './calculate.js';
import { getDefaultDishCatalog } from './dishes.js';
import {
  ACTIVITY_ENUM,
  DIET_ENUM,
  EXPLAIN_TOPIC_ENUM,
  getHardcodedCantDo,
  GOAL_TYPE_ENUM,
  MEAL_TYPE_ENUM,
  PLAN_STYLE_ENUM,
  resolveCanonicalPage,
  SENSITIVE_PAGE_ENUM,
  TOOL_TIERS,
  UNIT_ENUM,
  WEEK_METRIC_ENUM,
} from './commandTools.js';
import {
  MAX_COMMAND_TRANSCRIPT_LENGTH,
  MAX_GRAMS,
  MAX_ITEMS,
  MAX_KCAL_PER_100G,
  MAX_MACRO_PER_100G,
  MAX_NAME_LENGTH,
  MIN_GRAMS,
} from './validate.js';

export const MAX_PROPOSED_ACTIONS = 3;

const MEAL_TYPE_SET = new Set(MEAL_TYPE_ENUM);
const DIET_SET = new Set(DIET_ENUM);
const ACTIVITY_SET = new Set(ACTIVITY_ENUM);
const UNIT_SET = new Set(UNIT_ENUM);
const CONFIDENCE_SET = new Set(['high', 'medium', 'low']);
const GOAL_TYPE_SET = new Set(GOAL_TYPE_ENUM);
const PLAN_STYLE_SET = new Set(PLAN_STYLE_ENUM);
const SENSITIVE_PAGE_SET = new Set(SENSITIVE_PAGE_ENUM);
const EXPLAIN_TOPIC_SET = new Set(EXPLAIN_TOPIC_ENUM);
const WEEK_METRIC_SET = new Set(WEEK_METRIC_ENUM);
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const RELATIVE_DAY_SET = new Set(['today', 'tomorrow', 'yesterday']);
const SAFE_SOURCE_DAY_RE = /^[a-z0-9\s-]{2,32}$/i;

const EXPLICIT_MEAL_RE =
  /\b(breakfast|nashta|nashte|nasta|subah\s+ka|lunch|dopahar|afternoon\s+meal|snacks?|shaam\s+ka|evening\s+snack|teatime|tea\s+time|dinner|raat\s+ka|supper)\b/i;

const CLAUSE_SPLIT_RE = /[,+&;]|\b(?:and|aur|with|plus|saath|sath)\b/i;
const HALF_AMOUNT_RE =
  /(?:^|[^\d.])(?:(?:thoda(?:\s+sa)?|thodi(?:\s+si)?|a\s+little(?:\s+bit)?(?:\s+of)?|a\s+bit(?:\s+of)?|half(?:\s+(?:a|an|of))?|aadha|aadhi|adha|adhi)\b|थोड़ा(?:\s+सा)?|थोड़ी(?:\s+सी)?|आधा|आधी|(?<![\d.\s])(?:0\.5|1\s*\/\s*2)(?![\d.])|(?<![\d.\s])½)/i;
const PRECEDING_WHOLE_NUMBER_RE = /(?:\b[1-9]\d*\b|\b(?:one|two|three|four|five|ek|do|teen|char|paanch)\b)\s*$/i;
const EXPLICIT_AMOUNT_TOKEN_RE =
  /(?:\b\d+(?:\.\d+)?(?:\s*\/\s*\d+)?\b|[½¼¾]|(?:\b(?:one|two|three|four|five|six|seven|eight|half|quarter|double|triple|ek|do|teen|char|paanch|aadha|aadhi|adha|adhi|dedh|dhai|thoda|thodi|a\s+little|a\s+bit|kam|jyada|zyada|extra|more|big|large|small|bada|chota|chhoti|badi|full)\b)|थोड़ा|थोड़ी|आधा|आधी)/i;

const DEFAULT_UNIT_GRAMS = Object.freeze({
  pieces: 40,
  slice: 35,
  katori: 150,
  cup: 150,
  glass: 200,
  tablespoon: 15,
  serving: 150,
});

function hasExplicitMealInTranscript(transcript) {
  if (typeof transcript !== 'string' || !transcript.trim()) return false;
  return EXPLICIT_MEAL_RE.test(transcript);
}

const HINDI_DISH_ALIASES = Object.freeze({
  curd: ['दही', 'dahi'],
  chapati: ['रोटी', 'चपाती', 'roti', 'phulka'],
  'yellow dal': ['दाल', 'dal'],
  'steamed rice': ['चावल', 'chawal'],
  tea: ['चाय', 'chai'],
  milk: ['दूध', 'doodh'],
});

function getSearchTermsForDish(itemName, dishCatalog) {
  const lower = String(itemName || '').toLowerCase().trim();
  const terms = new Set();
  if (lower) {
    terms.add(lower);
    const words = lower.split(/\s+/).filter((w) => w.length >= 3);
    for (const w of words) terms.add(w);
  }
  const tableSpec = findDishSpec(itemName);
  const catalogSpec = dishCatalog?.findExact?.(itemName);
  for (const spec of [catalogSpec, tableSpec]) {
    if (!spec) continue;
    if (spec.dish) terms.add(spec.dish.toLowerCase());
    if (Array.isArray(spec.otherNames)) {
      for (const alias of spec.otherNames) {
        const a = String(alias || '').toLowerCase().trim();
        if (a.length >= 2) terms.add(a);
      }
    }
  }
  const canonicalKey = (tableSpec?.dish || catalogSpec?.dish || lower).toLowerCase();
  const hindiList = HINDI_DISH_ALIASES[canonicalKey];
  if (hindiList) {
    for (const h of hindiList) terms.add(h);
  }
  return [...terms].sort((a, b) => b.length - a.length);
}

function buildTermRegex(term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9\\u0900-\\u097F])(${escaped})(?=$|[^a-z0-9\\u0900-\\u097F])`, 'i');
}

function clauseMentionsTerm(clause, term) {
  return buildTermRegex(term).test(clause);
}

function getClauseAmountMatch(itemName, transcript, dishCatalog) {
  if (typeof transcript !== 'string' || !transcript.trim()) return null;
  const clauses = transcript
    .split(CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter(Boolean);
  const terms = getSearchTermsForDish(itemName, dishCatalog);
  if (terms.length === 0) return null;

  for (const clause of clauses) {
    const matchedTerm = terms.find((term) => clauseMentionsTerm(clause, term));
    if (!matchedTerm) continue;

    const match = buildTermRegex(matchedTerm).exec(clause);
    if (match) {
      const termStart = match.index + match[1].length;
      const termEnd = termStart + match[2].length;
      const beforeText = clause.slice(0, termStart).trim();
      const afterText = clause.slice(termEnd).trim();
      const beforeWords = beforeText ? beforeText.split(/\s+/) : [];
      const afterWords = afterText ? afterText.split(/\s+/) : [];

      const windowBefore = beforeWords.slice(-4).join(' ');
      const immediateBefore = beforeWords.slice(-3).join(' ');
      const immediateAfter = afterWords[0] || '';

      // Check for standalone half-serving phrase (e.g. "thoda dahi", "thoda sa dahi",
      // "a little curd", "half katori dal", "aadha dahi"), never matching "1.5" or "2 ½".
      const halfMatch = HALF_AMOUNT_RE.exec(windowBefore);
      if (halfMatch) {
        const prefixBeforeHalf = windowBefore.slice(0, halfMatch.index);
        if (!PRECEDING_WHOLE_NUMBER_RE.test(prefixBeforeHalf)) {
          return { explicit: true, isHalf: true };
        }
      }

      if (EXPLICIT_AMOUNT_TOKEN_RE.test(immediateBefore)) {
        return { explicit: true, isHalf: false };
      }

      if (/^(?:\d+(?:\.\d+)?|[½¼¾])$/.test(immediateAfter)) {
        return { explicit: true, isHalf: immediateAfter === '½' || immediateAfter === '0.5' };
      }

      return { explicit: false, isHalf: false };
    }
  }
  return null;
}

function hasHalfAmountForItem(itemName, transcript, dishCatalog) {
  return Boolean(getClauseAmountMatch(itemName, transcript, dishCatalog)?.isHalf);
}

function hasExplicitAmountForItem(itemName, transcript, dishCatalog) {
  const res = getClauseAmountMatch(itemName, transcript, dishCatalog);
  return res ? res.explicit : null;
}

function normalizeDefaultSingleServing(entry, { transcript, dishCatalog }) {
  const spec = dishCatalog?.findExact?.(entry.item) ?? findDishSpec(entry.item);
  const resolvedUnit = spec?.unit || entry.unit || 'katori';
  const isCountable = resolvedUnit === 'pieces' || resolvedUnit === 'slice';
  const unitGrams =
    spec && Number.isFinite(spec.gramsPerUnit) && spec.gramsPerUnit > 0
      ? Math.round(spec.gramsPerUnit)
      : DEFAULT_UNIT_GRAMS[resolvedUnit] ?? 150;

  const amountInfo = getClauseAmountMatch(entry.item, transcript, dishCatalog);

  // "thoda", "thoda sa", "thodi", "a little", "half", "aadha" -> strictly 0.5 serving
  if (amountInfo?.isHalf) {
    const halfGrams = Math.max(1, Math.round(unitGrams * 0.5));
    entry.unit = resolvedUnit;
    entry.quantity = 0.5;
    entry.count = 1;
    entry.grams = halfGrams;
    entry.low = Math.min(halfGrams, Math.max(0, Math.round(halfGrams * 0.85)));
    entry.high = Math.max(halfGrams, Math.round(halfGrams * 1.15));
    delete entry._explicitAmount;
    return entry;
  }

  const explicitFlag = entry._explicitAmount;
  const detectedExplicit =
    explicitFlag === false
      ? false
      : explicitFlag === true
        ? true
        : amountInfo
          ? amountInfo.explicit
          : null;

  if (detectedExplicit === false) {
    entry.unit = resolvedUnit;
    entry.quantity = 1;
    entry.count = 1;
    entry.grams = unitGrams;
    entry.low = Math.min(unitGrams, Math.max(0, Math.round(unitGrams * 0.85)));
    entry.high = Math.max(unitGrams, Math.round(unitGrams * 1.15));
  } else if (entry.unit === undefined && spec?.unit) {
    entry.unit = spec.unit;
    if (entry.quantity === undefined) {
      entry.quantity = isCountable ? entry.count : 1;
    }
  } else if (entry.unit && entry.quantity === undefined) {
    entry.quantity = isCountable ? entry.count : 1;
  }

  delete entry._explicitAmount;
  return entry;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanStr(value, maxLen = MAX_NAME_LENGTH) {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen).trim() || null;
}

function cleanEnum(value, allowedSet) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return allowedSet.has(normalized) ? normalized : null;
}

function cleanDay(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (RELATIVE_DAY_SET.has(normalized)) return normalized;
  if (ISO_DAY_RE.test(normalized)) return normalized;
  return null;
}

function cleanSourceDay(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (RELATIVE_DAY_SET.has(normalized) || ISO_DAY_RE.test(normalized)) {
    return normalized;
  }
  if (SAFE_SOURCE_DAY_RE.test(normalized)) {
    return normalized.replace(/\s+/g, ' ');
  }
  return null;
}

function cleanIntInRange(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return null;
  }
  if (value < min || value > max) return null;
  return value;
}

function cleanNumInRange(value, min, max, decimals = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  if (value < min || value > max) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function validateLogItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return null;
  const valid = [];

  for (const raw of rawItems) {
    if (!isPlainObject(raw)) continue;
    const item = cleanStr(raw.item, MAX_NAME_LENGTH);
    const confidence = cleanEnum(raw.confidence, CONFIDENCE_SET) ?? 'medium';
    const count = cleanIntInRange(raw.count, 1, 50);
    const grams = cleanIntInRange(raw.grams, MIN_GRAMS, MAX_GRAMS);
    const low = cleanIntInRange(raw.low, 0, MAX_GRAMS);
    const high = cleanIntInRange(raw.high, MIN_GRAMS, MAX_GRAMS * 2);
    const kcalPer100g = cleanIntInRange(raw.kcalPer100g, 0, MAX_KCAL_PER_100G);
    const proteinPer100g = cleanNumInRange(raw.proteinPer100g, 0, MAX_MACRO_PER_100G, 1);
    const carbsPer100g = cleanNumInRange(raw.carbsPer100g, 0, MAX_MACRO_PER_100G, 1);
    const fatPer100g = cleanNumInRange(raw.fatPer100g, 0, MAX_MACRO_PER_100G, 1);

    if (
      !item ||
      count === null ||
      grams === null ||
      low === null ||
      high === null ||
      low > grams ||
      grams > high ||
      kcalPer100g === null ||
      proteinPer100g === null ||
      carbsPer100g === null ||
      fatPer100g === null
    ) {
      continue;
    }

    const entry = {
      item,
      count,
      grams,
      low,
      high,
      kcalPer100g,
      proteinPer100g,
      carbsPer100g,
      fatPer100g,
      confidence,
    };

    const unit = cleanEnum(raw.unit, UNIT_SET);
    if (unit) entry.unit = unit;
    const quantity = cleanNumInRange(raw.quantity, 0.1, 20, 2);
    if (quantity !== null) entry.quantity = quantity;
    if (typeof raw.explicitAmount === 'boolean') {
      entry._explicitAmount = raw.explicitAmount;
    }

    valid.push(entry);
    if (valid.length >= MAX_ITEMS) break;
  }

  return valid.length > 0 ? valid : null;
}

function assignIfPresent(target, key, value) {
  if (value !== null && value !== undefined) {
    target[key] = value;
  }
}

/**
 * Validates a single function call and returns a normalized descriptor or null if invalid.
 * @param {string} name
 * @param {unknown} rawArgs
 * @param {{ dishCatalog?: ReturnType<typeof getDefaultDishCatalog> }} [options]
 */
export function validateSingleToolCall(name, rawArgs, options = {}) {
  if (typeof name !== 'string' || !Object.hasOwn(TOOL_TIERS, name)) {
    return null;
  }
  const tier = TOOL_TIERS[name];
  const argsIn = isPlainObject(rawArgs) ? rawArgs : {};
  const dishCatalog = options.dishCatalog ?? getDefaultDishCatalog();
  const transcript = typeof options.transcript === 'string' ? options.transcript : '';
  const activeMealType =
    typeof options.activeMealType === 'string' && MEAL_TYPE_SET.has(options.activeMealType.trim().toLowerCase())
      ? options.activeMealType.trim().toLowerCase()
      : null;
  const mealExplicitInText = hasExplicitMealInTranscript(transcript);

  function resolveMealTypeArg(rawMealType) {
    const cleaned = cleanEnum(rawMealType, MEAL_TYPE_SET);
    if (activeMealType && !mealExplicitInText) {
      return activeMealType;
    }
    return cleaned ?? activeMealType;
  }

  switch (name) {
    // --- do ---
    case 'log_meal': {
      const validItems = validateLogItems(argsIn.items);
      if (!validItems) return null;

      // Enforce default 1 normal serving for unquantified items (e.g. "2 roti and dal" -> 1 katori dal)
      const normalizedItems = validItems.map((entry) =>
        normalizeDefaultSingleServing({ ...entry }, { transcript, dishCatalog })
      );

      // Resolve nutrition deterministically using calculateMealNutrition + dishCatalog
      const nutrition = calculateMealNutrition(normalizedItems, [], { dishCatalog });
      const enrichedItems = nutrition.items.map((item, idx) => {
        const src = normalizedItems[idx];
        const out = { ...item };
        if (src?.unit) out.unit = src.unit;
        if (typeof src?.quantity === 'number') out.quantity = src.quantity;
        // Preserve exact half-serving grams for countable items (e.g. "aadhi roti" = 20 g)
        // because calculateMealNutrition multiplies integer count * gramsPerUnit.
        if (src?.quantity === 0.5 && typeof src.grams === 'number' && src.grams > 0 && out.grams !== src.grams) {
          const factor = src.grams / 100;
          out.grams = src.grams;
          out.low = src.low;
          out.high = src.high;
          if (out.per100g) {
            out.kcal = Math.round(factor * (out.per100g.kcal || 0));
            out.protein = Math.round(factor * (out.per100g.protein || 0) * 10) / 10;
            out.carbs = Math.round(factor * (out.per100g.carbs || 0) * 10) / 10;
            out.fat = Math.round(factor * (out.per100g.fat || 0) * 10) / 10;
          }
        }
        return out;
      });
      const totals = {
        kcal: Math.round(enrichedItems.reduce((s, it) => s + (Number(it.kcal) || 0), 0)),
        protein: Math.round(enrichedItems.reduce((s, it) => s + (Number(it.protein) || 0), 0) * 10) / 10,
        carbs: Math.round(enrichedItems.reduce((s, it) => s + (Number(it.carbs) || 0), 0) * 10) / 10,
        fat: Math.round(enrichedItems.reduce((s, it) => s + (Number(it.fat) || 0), 0) * 10) / 10,
      };
      const args = {};
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', resolveMealTypeArg(argsIn.mealType));
      return {
        type: name,
        tier,
        args,
        nutrition: {
          items: enrichedItems,
          totals,
        },
      };
    }

    case 'log_planned_meal': {
      const args = {};
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', resolveMealTypeArg(argsIn.mealType));
      return { type: name, tier, args };
    }

    case 'log_favourite': {
      const favName = cleanStr(argsIn.name) || 'usual';
      const args = { name: favName };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', resolveMealTypeArg(argsIn.mealType));
      return { type: name, tier, args };
    }

    case 'repeat_meal': {
      const sourceDay = cleanSourceDay(argsIn.sourceDay);
      if (!sourceDay) return null;
      const args = { sourceDay };
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      assignIfPresent(args, 'targetDay', cleanDay(argsIn.targetDay));
      return { type: name, tier, args };
    }

    case 'edit_logged_item': {
      const item = cleanStr(argsIn.item);
      if (!item) return null;
      const args = { item };
      assignIfPresent(args, 'count', cleanIntInRange(argsIn.count, 1, 50));
      assignIfPresent(args, 'quantity', cleanNumInRange(argsIn.quantity, 0.1, 20, 2));
      assignIfPresent(args, 'unit', cleanEnum(argsIn.unit, UNIT_SET));
      assignIfPresent(args, 'grams', cleanIntInRange(argsIn.grams, MIN_GRAMS, MAX_GRAMS));
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      const mealType = transcript && !mealExplicitInText ? null : cleanEnum(argsIn.mealType, MEAL_TYPE_SET);
      assignIfPresent(args, 'mealType', mealType);
      if (hasHalfAmountForItem(item, transcript, dishCatalog)) {
        const spec = dishCatalog?.findExact?.(item) ?? findDishSpec(item);
        const unit = args.unit || spec?.unit || 'katori';
        const unitGrams =
          spec && Number.isFinite(spec.gramsPerUnit) && spec.gramsPerUnit > 0
            ? spec.gramsPerUnit
            : DEFAULT_UNIT_GRAMS[unit] ?? 150;
        args.quantity = 0.5;
        args.unit = unit;
        args.grams = Math.max(1, Math.round(unitGrams * 0.5));
        delete args.count;
      }
      if (
        args.count === undefined &&
        args.quantity === undefined &&
        args.grams === undefined
      ) {
        return null;
      }
      return { type: name, tier, args };
    }

    case 'move_meal': {
      const toMealType = cleanEnum(argsIn.toMealType, MEAL_TYPE_SET);
      if (!toMealType) return null;
      const args = { toMealType };
      assignIfPresent(args, 'fromMealType', cleanEnum(argsIn.fromMealType, MEAL_TYPE_SET));
      assignIfPresent(args, 'fromDay', cleanDay(argsIn.fromDay));
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      return { type: name, tier, args };
    }

    case 'add_water': {
      const amountMl = cleanIntInRange(argsIn.amountMl, 50, 5000);
      if (amountMl === null) return null;
      return { type: name, tier, args: { amountMl } };
    }

    case 'log_workout': {
      const workoutName = cleanStr(argsIn.name, 80);
      if (!workoutName) return null;
      const args = { name: workoutName };
      assignIfPresent(args, 'durationMin', cleanIntInRange(argsIn.durationMin, 1, 360));
      assignIfPresent(args, 'kcalBurned', cleanIntInRange(argsIn.kcalBurned, 0, 3000));
      assignIfPresent(args, 'notes', cleanStr(argsIn.notes, 240));
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      return { type: name, tier, args };
    }

    case 'save_favourite': {
      const favName = cleanStr(argsIn.name);
      if (!favName) return null;
      const args = { name: favName };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      return { type: name, tier, args };
    }

    case 'add_note': {
      const text = cleanStr(argsIn.text, 240);
      if (!text) return null;
      const args = { text };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      return { type: name, tier, args };
    }

    case 'open_page': {
      const page = resolveCanonicalPage(argsIn.page);
      if (!page) return null;
      return { type: name, tier, args: { page } };
    }

    // --- confirm ---
    case 'swap_dish': {
      const fromDish = cleanStr(argsIn.fromDish);
      const toDish = cleanStr(argsIn.toDish);
      if (!fromDish || !toDish) return null;
      const args = { fromDish, toDish };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      const mealType = transcript && !mealExplicitInText ? null : cleanEnum(argsIn.mealType, MEAL_TYPE_SET);
      assignIfPresent(args, 'mealType', mealType);
      return { type: name, tier, args };
    }

    case 'add_dish_to_plan': {
      const dish = cleanStr(argsIn.dish);
      if (!dish) return null;
      const spec = dishCatalog?.findExact?.(dish) ?? findDishSpec(dish);
      const args = { dish };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', resolveMealTypeArg(argsIn.mealType));
      args.quantity = cleanNumInRange(argsIn.quantity, 0.25, 10, 2) ?? 1;
      args.unit = cleanEnum(argsIn.unit, UNIT_SET) ?? spec?.unit ?? 'katori';
      return { type: name, tier, args };
    }

    case 'remove_dish_from_plan': {
      const dish = cleanStr(argsIn.dish);
      if (!dish) return null;
      const args = { dish };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      return { type: name, tier, args };
    }

    case 'plan_day': {
      const args = {};
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      assignIfPresent(args, 'style', cleanEnum(argsIn.style, PLAN_STYLE_SET));
      assignIfPresent(args, 'note', cleanStr(argsIn.note, 160));
      return { type: name, tier, args };
    }

    case 'set_goal': {
      const args = {};
      assignIfPresent(args, 'kcal', cleanIntInRange(argsIn.kcal, 1500, 6000));
      assignIfPresent(args, 'protein', cleanIntInRange(argsIn.protein, 30, 350));
      assignIfPresent(args, 'goalType', cleanEnum(argsIn.goalType, GOAL_TYPE_SET));
      if (Object.keys(args).length === 0) return null;
      return { type: name, tier, args };
    }

    case 'set_diet': {
      const diet = cleanEnum(argsIn.diet, DIET_SET);
      if (!diet) return null;
      return { type: name, tier, args: { diet } };
    }

    case 'set_activity': {
      const activity = cleanEnum(argsIn.activity, ACTIVITY_SET);
      if (!activity) return null;
      return { type: name, tier, args: { activity } };
    }

    case 'add_dislike':
    case 'remove_dislike': {
      const dish = cleanStr(argsIn.dish);
      if (!dish) return null;
      return { type: name, tier, args: { dish } };
    }

    case 'edit_menu_dish': {
      const oldDish = cleanStr(argsIn.oldDish);
      const newDish = cleanStr(argsIn.newDish);
      if (!oldDish || !newDish) return null;
      const args = { oldDish, newDish };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      return { type: name, tier, args };
    }

    case 'rename_favourite': {
      const oldName = cleanStr(argsIn.oldName);
      const newName = cleanStr(argsIn.newName);
      if (!oldName || !newName) return null;
      return { type: name, tier, args: { oldName, newName } };
    }

    // --- delete (always tier "delete") ---
    case 'delete_meal': {
      const args = {};
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', resolveMealTypeArg(argsIn.mealType));
      assignIfPresent(args, 'item', cleanStr(argsIn.item));
      return { type: name, tier: 'delete', args };
    }

    case 'delete_workout': {
      const args = {};
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'name', cleanStr(argsIn.name));
      return { type: name, tier: 'delete', args };
    }

    case 'delete_favourite': {
      const favName = cleanStr(argsIn.name);
      if (!favName) return null;
      return { type: name, tier: 'delete', args: { name: favName } };
    }

    case 'delete_note': {
      const args = {};
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'noteId', cleanStr(argsIn.noteId, 64));
      assignIfPresent(args, 'matchText', cleanStr(argsIn.matchText, 120));
      return { type: name, tier: 'delete', args };
    }

    case 'clear_day': {
      const day = cleanDay(argsIn.day);
      if (!day) return null;
      return { type: name, tier: 'delete', args: { day } };
    }

    // --- answer ---
    case 'suggest_meal': {
      const args = {};
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      assignIfPresent(args, 'constraint', cleanStr(argsIn.constraint, 120));
      assignIfPresent(args, 'timeAvailableMin', cleanIntInRange(argsIn.timeAvailableMin, 0, 720));
      assignIfPresent(args, 'budgetRupees', cleanNumInRange(argsIn.budgetRupees, 0, 5000, 2));
      return { type: name, tier: 'answer', args };
    }

    case 'what_is_left': {
      const args = {};
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      return { type: name, tier: 'answer', args };
    }

    case 'explain_number': {
      const topic = cleanEnum(argsIn.topic, EXPLAIN_TOPIC_SET);
      if (!topic) return null;
      const args = { topic };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      return { type: name, tier: 'answer', args };
    }

    case 'canteen_options': {
      const args = {};
      assignIfPresent(args, 'budgetRupees', cleanNumInRange(argsIn.budgetRupees, 0, 5000, 2));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      assignIfPresent(args, 'goal', cleanStr(argsIn.goal, 80));
      return { type: name, tier: 'answer', args };
    }

    case 'week_summary': {
      const args = {};
      assignIfPresent(args, 'metric', cleanEnum(argsIn.metric, WEEK_METRIC_SET));
      return { type: name, tier: 'answer', args };
    }

    // --- open_sensitive_page (always tier "open_sensitive_page") ---
    case 'open_sensitive_page': {
      const page = cleanEnum(argsIn.page, SENSITIVE_PAGE_SET);
      if (!page) return null;
      return { type: name, tier: 'open_sensitive_page', args: { page } };
    }

    // --- meta ---
    case 'ask_clarification': {
      const question = cleanStr(argsIn.question, 160);
      if (!question || !Array.isArray(argsIn.options)) return null;
      const optionsList = [];
      const seen = new Set();
      for (const opt of argsIn.options) {
        const cleaned = cleanStr(opt, 64);
        if (!cleaned) continue;
        const key = cleaned.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        optionsList.push(cleaned);
        if (optionsList.length >= 5) break;
      }
      if (optionsList.length < 2) return null;
      return { type: name, tier: 'meta', clarify: { question, options: optionsList } };
    }

    case 'cant_do': {
      // ALWAYS use our own hardcoded plain-English templates — never Gemini-generated free text, never "sorry".
      const rawHint = `${cleanStr(argsIn.message, 220) || ''} ${transcript}`.trim();
      const hardcoded = getHardcodedCantDo(argsIn.category, rawHint);
      return {
        type: name,
        tier: 'meta',
        cantDo: hardcoded,
      };
    }

    default:
      return null;
  }
}

const ZERO_TOTALS = Object.freeze({ kcal: 0, protein: 0, carbs: 0, fat: 0 });

/**
 * Validates an ordered list of raw Gemini FunctionCalls and builds the full
 * POST /api/command JSON response (including legacy fields for backward compatibility).
 *
 * @param {{
 *   functionCalls?: Array<{ name?: string, args?: unknown }>,
 *   transcript?: string,
 *   dishCatalog?: ReturnType<typeof getDefaultDishCatalog>
 * }} params
 */
export function buildCommandResponse({
  functionCalls = [],
  transcript = '',
  dishCatalog = getDefaultDishCatalog(),
  activeMealType = null,
} = {}) {
  const safeTranscript =
    typeof transcript === 'string'
      ? transcript.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_COMMAND_TRANSCRIPT_LENGTH).trim()
      : '';

  const actions = [];
  let clarify = null;
  let cantDo = null;

  if (Array.isArray(functionCalls)) {
    for (const call of functionCalls) {
      if (!call || typeof call !== 'object') continue;
      const validated = validateSingleToolCall(call.name, call.args, {
        dishCatalog,
        transcript: safeTranscript,
        activeMealType,
      });
      if (!validated) continue;

      if (validated.tier === 'meta') {
        if (validated.clarify && !clarify) {
          clarify = validated.clarify;
        } else if (validated.cantDo && !cantDo) {
          cantDo = validated.cantDo;
        }
        continue;
      }

      if (actions.length >= MAX_PROPOSED_ACTIONS) {
        continue;
      }

      const actionObj = {
        id: `act-${actions.length + 1}`,
        type: validated.type,
        tier: validated.tier,
        args: validated.args,
      };
      if (validated.nutrition) {
        actionObj.nutrition = validated.nutrition;
      }
      actions.push(actionObj);
    }
  }

  // Legacy fields populated strictly from the primary action when matching
  let intent = 'agent';
  let items = [];
  let totals = { ...ZERO_TOTALS };
  let day = null;
  let mealType = null;
  let fromDish = null;
  let toDish = null;

  if (actions.length > 0) {
    const primary = actions[0];
    const pDay = primary.args?.day;
    day = pDay === 'today' || pDay === 'tomorrow' ? pDay : null;
    mealType = typeof primary.args?.mealType === 'string' ? primary.args.mealType : null;

    if (primary.type === 'log_meal') {
      intent = 'log_meal';
      items = primary.nutrition?.items ?? [];
      totals = primary.nutrition?.totals ? { ...primary.nutrition.totals } : { ...ZERO_TOTALS };
    } else if (primary.type === 'swap_dish') {
      intent = 'swap_plan';
      fromDish = primary.args?.fromDish ?? null;
      toDish = primary.args?.toDish ?? null;
    } else if (primary.type === 'delete_meal') {
      intent = 'delete_meal';
    }
  }

  return {
    transcript: safeTranscript,
    actions,
    clarify,
    cantDo,
    intent,
    items,
    totals,
    day,
    mealType,
    fromDish,
    toDish,
  };
}
