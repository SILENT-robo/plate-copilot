/**
 * Strict validator and response builder for Gemini command function calls (Round 5).
 * Never mutates state. Drops unknown/invalid calls, caps proposed actions at 8,
 * enforces authoritative TOOL_TIERS from data/actionRegistry.js, validates phone-local
 * readCalls separately, resolves log_meal nutrition deterministically via
 * calculateMealNutrition + dishCatalog, and keeps legacy response fields populated.
 */

import { findDishSpec } from '../../data/dishesTable.js';
import {
  convertGramsToUnitQty,
  getCanonicalDishUnit,
  getGramsPerUnit,
  getMaxMealGrams,
  isWholeStepUnit,
  normalizeItemUnitAndAmount,
} from '../../data/portionLimits.js';
import {
  applyParsedAmountToItem,
  parseAmountForFood,
  parseAmountsFromText,
} from '../../data/amountParser.js';
import { findHandmadeShapeRecipe } from '../../data/foodShapeRecipes.js';
import { calculateMealNutrition } from './calculate.js';
import { getDefaultDishCatalog } from './dishes.js';
import {
  ACTIVITY_ENUM,
  DIET_ENUM,
  DRAFT_STEP_OP_ENUM,
  EXPLAIN_TOPIC_ENUM,
  FOOD_FORM_ENUM,
  getHardcodedCantDo,
  GOAL_TYPE_ENUM,
  inferCantDoCategory,
  isReadTool,
  LEFT_MODE_ENUM,
  MACRO_METRIC_ENUM,
  MEAL_TYPE_ENUM,
  MEDICAL_REFUSAL_TEXT,
  MENU_ITEM_TYPE_ENUM,
  PLAN_STYLE_ENUM,
  PROGRESS_SECTION_ENUM,
  resolveCanonicalPage,
  SENSITIVE_PAGE_ENUM,
  SUPERLATIVE_ENUM,
  TOOL_TIERS,
  UNIT_ENUM,
  WEEK_METRIC_ENUM,
} from './commandTools.js';
import {
  hasKnownBrand,
} from '../../data/indianBrands.js';
import {
  inferFoodFormAndCategory,
} from './foodCatalogRules.js';
import {
  MAX_COMMAND_TRANSCRIPT_LENGTH,
  MAX_GRAMS,
  MAX_ITEMS,
  MAX_KCAL_PER_100G,
  MAX_MACRO_PER_100G,
  MAX_NAME_LENGTH,
  MIN_GRAMS,
} from './validate.js';

export const MAX_PROPOSED_ACTIONS = 8;
export const MAX_READ_CALLS = 6;
export const PLAIN_OTHER_TOPIC_LINE =
  'I can help with your meals, water, mess menu, and daily targets.';

const GENERIC_ANSWER_HEADINGS = new Set([
  'food note',
  'general food note',
  'answer',
  'data note',
  'nutrition note',
  'summary',
  'info',
]);

/**
 * Formats a user-data answer to be concise and readable:
 * - Inserts a space between digits and unit ("30g" -> "30 g", "1.5L" -> "1.5 L").
 * - Strips stiff prefixes like "You consumed " / "You ate " when followed by a number.
 * - Capitalizes the first ASCII letter.
 * @param {unknown} rawText
 * @returns {string}
 */
export function formatUserDataAnswerText(rawText) {
  let s = typeof rawText === 'string'
    ? rawText.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim()
    : '';
  if (!s) return '';
  // Strip accidental pseudo function-call wrappers emitted as plain text by flash-lite
  const pseudoCall = /^(?:call:\s*)?(?:data_answer|general_food_answer)\s*[\({]\s*(?:(?:heading\s*[:=]\s*["']?[^"',)}]*["']?\s*,\s*)?text\s*[:=]\s*)?["']?([\s\S]*?)["']?\s*[\)}]\s*$/i.exec(s);
  if (pseudoCall && pseudoCall[1]) {
    s = pseudoCall[1].trim();
  }
  s = s.replace(
    /^(?:you\s+(?:consumed|ate|had|drank|logged)\s+(?:a\s+total\s+of\s+)?|your\s+(?:total\s+)?(?:intake|consumption)\s+(?:was|is)\s+)(?=\d)/i,
    ''
  );
  s = s.replace(/(\d)(g|kg|ml|kcal)\b/gi, '$1 $2');
  s = s.replace(/(\d)(L)\b/g, '$1 L');
  s = s.replace(/(\d)\s+l\b/g, '$1 L');
  if (/^[a-z]/.test(s)) {
    s = s.charAt(0).toUpperCase() + s.slice(1);
  }
  return s;
}

function addNumberVariants(allowed, num) {
  if (typeof num !== 'number' || !Number.isFinite(num)) return;
  allowed.add(num);
  allowed.add(Math.abs(num));
  allowed.add(Math.round(num));
  allowed.add(Math.round(Math.abs(num)));
  allowed.add(Math.round(num * 10) / 10);
  allowed.add(Math.round(Math.abs(num) * 10) / 10);
  allowed.add(Math.round(num * 100) / 100);
  allowed.add(Math.round(Math.abs(num) * 100) / 100);
}

function collectNumbersFromValue(val, allowed, mlValues, keyName = '') {
  if (val === null || val === undefined) return;
  if (typeof val === 'number' && Number.isFinite(val)) {
    addNumberVariants(allowed, val);
    const lowerKey = keyName.toLowerCase();
    if (lowerKey === 'ml' || lowerKey === 'waterml' || lowerKey === 'goalml' || lowerKey === 'avgwaterml') {
      mlValues.push(val);
    }
    return;
  }
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
      const dayNum = Number(val.trim().slice(8, 10));
      if (Number.isFinite(dayNum)) addNumberVariants(allowed, dayNum);
      return;
    }
    const fracMatches = val.matchAll(/\b(\d+)\s*\/\s*(\d+)\b/g);
    for (const m of fracMatches) {
      const denom = Number(m[2]);
      if (denom > 0) addNumberVariants(allowed, Number(m[1]) / denom);
    }
    if (val.includes('½')) addNumberVariants(allowed, 0.5);
    const numMatches = val.matchAll(/\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?/g);
    for (const m of numMatches) {
      const parsed = Number(m[0].replace(/,/g, ''));
      if (Number.isFinite(parsed)) addNumberVariants(allowed, parsed);
    }
    return;
  }
  if (Array.isArray(val)) {
    addNumberVariants(allowed, val.length);
    for (const entry of val) {
      collectNumbersFromValue(entry, allowed, mlValues, keyName);
    }
    return;
  }
  if (typeof val === 'object') {
    for (const [k, v] of Object.entries(val)) {
      collectNumbersFromValue(v, allowed, mlValues, k);
    }
  }
}

function addDerivedMacroSums(obj, allowed) {
  if (!obj || typeof obj !== 'object') return;
  const macroKeys = ['kcal', 'protein', 'carbs', 'fat', 'waterMl'];
  for (const listKey of ['items', 'meals', 'days']) {
    const list = obj[listKey];
    if (!Array.isArray(list) || list.length === 0) continue;
    for (const mk of macroKeys) {
      let sum = 0;
      let count = 0;
      for (const entry of list) {
        if (entry && typeof entry[mk] === 'number' && Number.isFinite(entry[mk])) {
          sum += entry[mk];
          count += 1;
        }
      }
      if (count > 0) {
        addNumberVariants(allowed, sum);
        addNumberVariants(allowed, sum / count);
      }
    }
    if (listKey === 'days') {
      const logged = list.filter((d) => d && (d.hasLogs || (d.mealCount || 0) > 0 || (d.kcal || 0) > 0));
      addNumberVariants(allowed, logged.length);
      if (logged.length > 0) {
        for (const mk of macroKeys) {
          let sum = 0;
          let count = 0;
          for (const d of logged) {
            if (typeof d[mk] === 'number' && Number.isFinite(d[mk])) {
              sum += d[mk];
              count += 1;
            }
          }
          if (count > 0) {
            addNumberVariants(allowed, sum);
            addNumberVariants(allowed, sum / count);
          }
        }
      }
    }
  }
}

/**
 * Verifies every numeric value in an answer grounded on read tools actually appears
 * in the tool results or is a straightforward derivation (rounding, L/glasses conversion,
 * sum, difference, average, percentage).
 * @param {string} answerText
 * @param {Array<{ name: string, result: object }>} toolResults
 * @returns {{ ok: boolean, badNumbers: number[], foundNumbers: number[] }}
 */
export function verifyAnswerNumbersAgainstToolResults(answerText, toolResults = []) {
  const text = typeof answerText === 'string' ? answerText : '';
  // Strip ISO dates YYYY-MM-DD so date digits aren't flagged as nutrition claims
  const stripped = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');
  const foundMatches = [...stripped.matchAll(/\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?/g)];
  const foundNumbers = foundMatches
    .map((m) => Number(m[0].replace(/,/g, '')))
    .filter((n) => Number.isFinite(n));

  if (foundNumbers.length === 0) {
    return { ok: true, badNumbers: [], foundNumbers: [] };
  }

  const allowed = new Set();
  const mlValues = [];
  const list = Array.isArray(toolResults) ? toolResults : [];

  for (const tr of list) {
    const res = tr?.result;
    if (!res || typeof res !== 'object') continue;
    collectNumbersFromValue(res, allowed, mlValues, '');
    addDerivedMacroSums(res, allowed);
    if (Array.isArray(res.meals)) {
      for (const meal of res.meals) addDerivedMacroSums(meal, allowed);
    }
    if (res.previousWeek && typeof res.previousWeek === 'object') {
      addDerivedMacroSums(res.previousWeek, allowed);
      for (const k of ['avgKcal', 'avgProtein', 'avgWaterMl', 'totalKcal', 'totalProtein', 'loggedDaysCount']) {
        const a = res[k];
        const b = res.previousWeek[k];
        if (typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)) {
          addNumberVariants(allowed, a - b);
          if (b > 0) addNumberVariants(allowed, (a / b) * 100);
        }
      }
    }
    if (typeof res.targetKcal === 'number' && typeof res.eatenKcal === 'number') {
      addNumberVariants(allowed, res.targetKcal - res.eatenKcal);
      addNumberVariants(allowed, Math.round(res.targetKcal) - Math.round(res.eatenKcal));
      if (res.targetKcal > 0) addNumberVariants(allowed, (res.eatenKcal / res.targetKcal) * 100);
    }
    if (typeof res.targetProtein === 'number' && typeof res.eatenProtein === 'number') {
      addNumberVariants(allowed, res.targetProtein - res.eatenProtein);
      addNumberVariants(allowed, Math.round(res.targetProtein) - Math.round(res.eatenProtein));
      if (res.targetProtein > 0) addNumberVariants(allowed, (res.eatenProtein / res.targetProtein) * 100);
    }
    if (typeof res.targetCarbs === 'number' && typeof res.eatenCarbs === 'number') {
      addNumberVariants(allowed, res.targetCarbs - res.eatenCarbs);
      addNumberVariants(allowed, Math.round(res.targetCarbs) - Math.round(res.eatenCarbs));
      if (res.targetCarbs > 0) addNumberVariants(allowed, (res.eatenCarbs / res.targetCarbs) * 100);
    }
    if (typeof res.targetFat === 'number' && typeof res.eatenFat === 'number') {
      addNumberVariants(allowed, res.targetFat - res.eatenFat);
      addNumberVariants(allowed, Math.round(res.targetFat) - Math.round(res.eatenFat));
      if (res.targetFat > 0) addNumberVariants(allowed, (res.eatenFat / res.targetFat) * 100);
    }
    if (typeof res.ml === 'number' && typeof res.goalMl === 'number') {
      addNumberVariants(allowed, res.goalMl - res.ml);
      if (res.goalMl > 0) addNumberVariants(allowed, (res.ml / res.goalMl) * 100);
    }
  }

  for (const ml of mlValues) {
    addNumberVariants(allowed, ml / 1000);
    addNumberVariants(allowed, ml / 250);
  }

  const allowedArr = [...allowed];
  const badNumbers = [];
  for (const x of foundNumbers) {
    const matched = allowedArr.some((a) => Math.abs(x - a) <= 0.01);
    if (!matched) {
      badNumbers.push(x);
    }
  }

  return { ok: badNumbers.length === 0, badNumbers, foundNumbers };
}

export function normalizeMacroKey(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'all' || s === 'macros' || s === 'macro') return 'all';
  if (s === 'kcal' || s === 'cal' || s === 'cals' || s === 'calorie' || s === 'calories') return 'kcal';
  if (s === 'protein' || s === 'prot') return 'protein';
  if (s === 'carb' || s === 'carbs' || s === 'carbohydrate' || s === 'carbohydrates') return 'carbs';
  if (s === 'fat' || s === 'fats') return 'fat';
  return null;
}

export function inferMacroQuery(text) {
  const lower = String(text || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").trim();
  if (!lower) return null;
  const exMatch =
    /\b(?:which\s+day|what\s+day|kis\s+din)\b[\s\S]*?\b(most|highest|max|maximum|least|lowest|min|minimum|sabse\s+zyada|sabse\s+jyada|sabse\s+kam)\b[\s\S]*?\b(calories?|kcals?|cals?|protein|carbs?|carbohydrates?|fats?)\b/i.exec(
      lower
    );
  if (exMatch) {
    const metric = normalizeMacroKey(exMatch[2]);
    if (metric && metric !== 'all') {
      const superlative = /\b(least|lowest|min|minimum|kam)\b/i.test(exMatch[1]) ? 'least' : 'most';
      return { kind: 'extreme_day', metric, superlative };
    }
  }
  const day = /\byesterday\b/.test(lower) ? 'yesterday' : /\btomorrow\b/.test(lower) ? 'tomorrow' : 'today';
  if (/\bmacros?\b/.test(lower)) {
    const isLeft = /\b(left|remaining|bach[ae]|baki|baaki)\b/.test(lower);
    return { kind: isLeft ? 'left' : 'eaten', metric: 'all', metrics: ['kcal', 'protein', 'carbs', 'fat'], mode: isLeft ? 'left' : 'eaten', day };
  }
  const hasKcal = /\b(calories?|kcals?|cals?)\b/.test(lower);
  const hasProtein = /\b(protein|prot)\b/.test(lower);
  const hasCarbs = /\b(carbs?|carbohydrates?)\b/.test(lower);
  const hasFat = /\b(fats?)\b/.test(lower);
  const metrics = [];
  if (hasKcal) metrics.push('kcal');
  if (hasProtein) metrics.push('protein');
  if (hasCarbs) metrics.push('carbs');
  if (hasFat) metrics.push('fat');
  const count = metrics.length;
  const isLeft = /\b(left|remaining|bach[ae]|bachi|baki|baaki)\b/.test(lower);
  if (count === 0) {
    if (/\b(what(?:'s|\s+is|\s+are)?\s+left|how\s+much\s+(?:is\s+)?left|kitna\s+bach[ae]|kitna\s+baki)\b/.test(lower)) {
      return { kind: 'left', metric: 'all', metrics: ['kcal', 'protein', 'carbs', 'fat'], mode: 'left', day };
    }
    return null;
  }
  const metric = count === 1 ? metrics[0] : 'all';
  return { kind: isLeft ? 'left' : 'eaten', metric, metrics, mode: isLeft ? 'left' : 'eaten', day };
}

export function inferPlanStyleConstraint(text) {
  const lower = String(text || '').toLowerCase();
  if (!lower) return null;
  if (/\b(less\s+fat|low[\s-]+fat|lower[\s-]+fat|kam\s+fat|reduce\s+fat|light\s+on\s+fat|less\s+oil|kam\s+tel)\b/.test(lower)) {
    return 'low_fat';
  }
  if (/\b(high[\s-]+carbs?|more\s+carbs?|extra\s+carbs?|zyada\s+carbs?|jyada\s+carbs?|carb[\s-]+load|before\s+(?:my\s+|an?\s+)?exam)\b/.test(lower)) {
    return 'high_carb';
  }
  if (/\b(high[\s-]+protein|more\s+protein|extra\s+protein|zyada\s+protein|jyada\s+protein)\b/.test(lower)) {
    return 'high_protein';
  }
  if (/\b(low[\s-]+carbs?|less\s+carbs?|lower[\s-]+carbs?|kam\s+carbs?)\b/.test(lower)) {
    return 'low_carb';
  }
  return null;
}

function fmtNum(n) {
  return Math.round(Number(n) || 0).toLocaleString('en-US');
}

function fmtMacroVal(metric, val) {
  const n = Math.max(0, Math.round(Number(val) || 0));
  return metric === 'kcal' ? `${fmtNum(n)} kcal` : `${n} g ${metric}`;
}

/**
 * Deterministic plain-code fallback answer when the model fails number grounding twice.
 * @param {Array<{ name: string, result: object }>} toolResults
 * @param {{ transcript?: string }} [options]
 * @returns {{ kind: 'user_data', heading: string, text: string, isEstimate: boolean }}
 */
export function buildDeterministicDataFallback(toolResults = [], options = {}) {
  const list = Array.isArray(toolResults) ? toolResults : [];
  const hasPersonal = list.some((tr) => tr?.name && tr.name !== 'get_dish_nutrition');
  const query = inferMacroQuery(options?.transcript || '');

  const dayMeals = list.find((tr) => tr?.name === 'get_day_meals')?.result;
  if (dayMeals && typeof dayMeals === 'object') {
    if ((dayMeals.mealCount || 0) === 0) {
      return { kind: 'user_data', heading: '', text: 'Nothing logged for that day.', isEstimate: false };
    }
    if (query?.metrics && query.metrics.length >= 1 && query.metrics.length < 4) {
      const joined = query.metrics.map((m) => fmtMacroVal(m, dayMeals.totals?.[m])).join(' and ');
      return {
        kind: 'user_data',
        heading: '',
        text: `${joined} logged.`,
        isEstimate: false,
      };
    }
    const kcal = fmtNum(dayMeals.totals?.kcal);
    const protein = Math.round(Number(dayMeals.totals?.protein) || 0);
    const carbs = Math.round(Number(dayMeals.totals?.carbs) || 0);
    const fat = Math.round(Number(dayMeals.totals?.fat) || 0);
    return {
      kind: 'user_data',
      heading: '',
      text: `${kcal} kcal, ${protein} g protein, ${carbs} g carbs, ${fat} g fat logged.`,
      isEstimate: false,
    };
  }

  const water = list.find((tr) => tr?.name === 'get_water')?.result;
  if (water && typeof water === 'object') {
    const ml = Math.round(Number(water.ml ?? water.waterMl) || 0);
    const label = typeof water.formatted === 'string' && water.formatted.trim()
      ? water.formatted.trim()
      : `${ml} ml`;
    return { kind: 'user_data', heading: '', text: `${label} of water logged.`, isEstimate: false };
  }

  const left = list.find((tr) => tr?.name === 'get_targets_left')?.result;
  if (left && typeof left === 'object') {
    if (query?.metrics && query.metrics.length >= 1 && query.metrics.length < 4) {
      const toKey = (m) => (m === 'kcal' ? 'Kcal' : m.charAt(0).toUpperCase() + m.slice(1));
      if (query.mode === 'eaten' || !left.hasTargets) {
        const joined = query.metrics.map((m) => fmtMacroVal(m, left[`eaten${toKey(m)}`])).join(' and ');
        return {
          kind: 'user_data',
          heading: '',
          text: `${joined} logged.`,
          isEstimate: false,
        };
      }
      const joined = query.metrics.map((m) => fmtMacroVal(m, left[`left${toKey(m)}`])).join(' and ');
      return {
        kind: 'user_data',
        heading: '',
        text: `${joined} left.`,
        isEstimate: false,
      };
    }
    if (!left.hasTargets) {
      return {
        kind: 'user_data',
        heading: '',
        text: `${fmtNum(left.eatenKcal)} kcal, ${Math.round(Number(left.eatenProtein) || 0)} g protein, ${Math.round(Number(left.eatenCarbs) || 0)} g carbs, ${Math.round(Number(left.eatenFat) || 0)} g fat logged.`,
        isEstimate: false,
      };
    }
    return {
      kind: 'user_data',
      heading: '',
      text: `${fmtNum(left.leftKcal)} kcal, ${Math.round(Number(left.leftProtein) || 0)} g protein, ${Math.round(Number(left.leftCarbs) || 0)} g carbs, ${Math.round(Number(left.leftFat) || 0)} g fat left.`,
      isEstimate: false,
    };
  }

  const week = list.find((tr) => tr?.name === 'get_week_totals')?.result;
  if (week && typeof week === 'object') {
    const avgKcal = Math.round(Number(week.avgKcal) || 0);
    const avgProtein = Math.round((Number(week.avgProtein) || 0) * 10) / 10;
    return {
      kind: 'user_data',
      heading: '',
      text: `${avgKcal} kcal and ${avgProtein} g of protein a day on average.`,
      isEstimate: false,
    };
  }

  const dish = list.find((tr) => tr?.name === 'get_dish_nutrition')?.result;
  if (dish && typeof dish === 'object') {
    if (!dish.found) {
      return {
        kind: 'user_data',
        heading: '',
        text: `No nutrition entry found for ${dish.dish || 'that dish'}.`,
        isEstimate: true,
      };
    }
    return {
      kind: 'user_data',
      heading: '',
      text: `About ${Math.round(Number(dish.kcal) || 0)} kcal and ${Math.round((Number(dish.protein) || 0) * 10) / 10} g of protein in ${dish.dish}.`,
      isEstimate: true,
    };
  }

  return {
    kind: 'user_data',
    heading: '',
    text: hasPersonal ? 'Checked your saved data.' : 'Estimate not available.',
    isEstimate: !hasPersonal,
  };
}

const MEAL_TYPE_SET = new Set(MEAL_TYPE_ENUM);
const DIET_SET = new Set(DIET_ENUM);
const MENU_ITEM_TYPE_SET = new Set(MENU_ITEM_TYPE_ENUM);
const ACTIVITY_SET = new Set(ACTIVITY_ENUM);
const UNIT_SET = new Set(UNIT_ENUM);
const FOOD_FORM_SET = new Set(FOOD_FORM_ENUM);
const CONFIDENCE_SET = new Set(['high', 'medium', 'low']);
const GOAL_TYPE_SET = new Set(GOAL_TYPE_ENUM);
const PLAN_STYLE_SET = new Set(PLAN_STYLE_ENUM);
const SENSITIVE_PAGE_SET = new Set(SENSITIVE_PAGE_ENUM);
const EXPLAIN_TOPIC_SET = new Set(EXPLAIN_TOPIC_ENUM);
const WEEK_METRIC_SET = new Set(WEEK_METRIC_ENUM);
const MACRO_METRIC_SET = new Set(MACRO_METRIC_ENUM);
const LEFT_MODE_SET = new Set(LEFT_MODE_ENUM);
const SUPERLATIVE_SET = new Set(SUPERLATIVE_ENUM);
const PROGRESS_SECTION_SET = new Set(PROGRESS_SECTION_ENUM);
const DRAFT_STEP_OP_SET = new Set(DRAFT_STEP_OP_ENUM);

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const RELATIVE_DAY_SET = new Set(['today', 'tomorrow', 'yesterday', 'aaj', 'kal', 'parso']);
const WEEKDAY_SET = new Set([
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun',
]);
const SAFE_SOURCE_DAY_RE = /^[a-z0-9\s-]{2,32}$/i;

// Includes English, Hinglish, and Hindi/Devanagari meal names!
const EXPLICIT_MEAL_RE =
  /(?:\b(?:breakfast|nashta|nashte|nasta|subah\s+ka|morning|lunch|dopahar|afternoon\s+meal|snacks?|shaam\s+ka|evening(?:\s+snack)?|teatime|tea\s+time|dinner|tonight|raat\s+ka|supper)\b|नाश्ते|नाश्ता|नाशते|नाशता|सुबह|दोपहर|लंच|शाम|स्नैक|डिनर|रात)/i;

const CLAUSE_SPLIT_RE = /[,+&;]|\b(?:and|aur|with|plus|saath|sath)\b/i;
const HALF_AMOUNT_RE =
  /(?:^|[^\d.])(?:(?:thoda(?:\s+sa)?|thodi(?:\s+si)?|a\s+little(?:\s+bit)?(?:\s+of)?|a\s+bit(?:\s+of)?|half(?:\s+(?:a|an|of))?|aadha|aadhi|adha|adhi)\b|थोड़ा(?:\s+सा)?|थोड़ी(?:\s+सी)?|आधा|आधी|(?<![\d.\s])(?:0\.5|1\s*\/\s*2)(?![\d.])|(?<![\d.\s])½)/i;
const PRECEDING_WHOLE_NUMBER_RE = /(?:\b[1-9]\d*\b|\b(?:one|two|three|four|five|ek|do|teen|char|paanch)\b)\s*$/i;
const EXPLICIT_AMOUNT_TOKEN_RE =
  /(?:\b\d+(?:\.\d+)?(?:\s*\/\s*\d+)?\b|[½¼¾]|(?:\b(?:one|two|three|four|five|six|seven|eight|half|quarter|double|triple|ek|do|teen|char|paanch|aadha|aadhi|adha|adhi|dedh|dhai|thoda|thodi|a\s+little|a\s+bit|kam|jyada|zyada|extra|more|big|large|small|bada|chota|chhoti|badi|full)\b)|थोड़ा|थोड़ी|आधा|आधी)/i;

const DEFAULT_UNIT_GRAMS = Object.freeze({
  pieces: 40,
  packet: 70,
  small_packet: 35,
  bottle: 250,
  can: 300,
  scoop: 30,
  slice: 35,
  bar: 40,
  cup: 150,
  glass: 200,
  bowl: 200,
  plate: 250,
  katori: 150,
  tablespoon: 15,
  teaspoon: 5,
  handful: 30,
  grams: 1,
  ml: 1,
  serving: 150,
});

const PACKAGED_UNITS = new Set(['packet', 'small_packet', 'bottle', 'can', 'scoop', 'bar']);

const GENERIC_PACKAGED_RE =
  /\b(biscuits?|cookies?|cream\s+biscuits?|potato\s+chips|chips|crisps|wafers?|chocolates?|chocolate\s+bars?|namkeen|bhujia|mixture|cup\s+noodles|instant\s+noodles|cold\s+drinks?|soft\s+drinks?|sodas?|protein\s+bars?|whey(?:\s+shake|\s+protein)?|rusks?|cakes?|cake\s+slices?|ice\s+cream(?:\s+cup|\s+cone)?|chikki|energy\s+drinks?|packaged\s+milk|packet\s+milk|tetra\s+pack\s+milk|peanut\s+butter|cereal|cornflakes|muesli|oats|popcorn|candy|candies|juice|yogurt|yoghurt|bread)\b/i;

const EXPLICIT_BRAND_RE =
  /\b(parle[\s-]*g|parle|marie\s*gold|marie|good\s*day|oreo|bourbon|hide\s*(?:&|and)\s*seek|britannia|sunfeast|dark\s*fantasy|jim\s*jam|monaco|krackjack|50[\s-]*50|tiger\s*biscuit|maggi|yippee|top\s*ramen|knorr|nissin|wai\s*wai|ching'?s|lay'?s|kurkure|bingo|haldiram'?s?|bikano|bikaji|balaji|uncle\s*chipps?|too\s*yumm|pringles|doritos|cruncho|dairy\s*milk|cadbury|kit\s*kat|kitkat|snickers|5\s*star|five\s*star|perk|munch|milkybar|ferrero|kinder\s*joy|kinder|amul|mother\s*dairy|nandini|epigamia|milky\s*mist|coca[\s-]*cola|coke|pepsi|sprite|thum(?:s|bs)\s*up|fanta|mirinda|limca|maaza|frooti|tropicana|paper\s*boat|b\s*natural|minute\s*maid|appy\s*fizz|campa|sting|red\s*bull|monster|gatorade|muscleblaze|optimum\s*nutrition|myprotein|as[- ]it[- ]is|avvatar|nakpro|yogabar|yoga\s*bar|ritebite|max\s*protein|whole\s*truth|pintola|myfitness|alpino|sundrop|kissan|disano|kellogg'?s?|quaker|saffola|bagrry'?s?|act\s*ii|4700\s*bc|nescafe|bru|bournvita|horlicks|complan|milo|tang|gone\s*mad)\b/i;

const PACKAGED_ONLY_DISH_RE =
  /\b(biscuits?|cookies?|chips|kurkure|maggi|noodles|cup\s+noodles|chocolate|dairy\s*milk|oreo|parle[\s-]*g|good\s*day|bourbon|bhujia|namkeen|rusk|cold\s+drink|coke|pepsi|sprite|thum(?:s|bs)\s*up|protein\s+bar|whey|chikki|kinder\s*joy|amul\s*kool|peanut\s+butter|popcorn)\b/i;

const PRICE_SMALL_PACK_RE = /(?:₹|rs\.?)\s*(?:5|10)\b|\b(?:5|10)\s*(?:rupay|rupee|rupees)\b/i;

/**
 * Normalize unit aliases to canonical UNIT_ENUM tokens.
 * @param {unknown} rawUnit
 * @returns {string | null}
 */
export function normalizeNaturalUnit(rawUnit) {
  if (typeof rawUnit !== 'string') return null;
  const u = rawUnit.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!u) return null;
  if (u === 'piece') return 'pieces';
  if (u === 'pack' || u === 'packs' || u === 'packets' || u === 'pouch') return 'packet';
  if (u === 'small pack' || u === 'small packet' || u === 'mini pack') return 'small_packet';
  if (u === 'bottles') return 'bottle';
  if (u === 'cans') return 'can';
  if (u === 'scoops') return 'scoop';
  if (u === 'slices') return 'slice';
  if (u === 'bars') return 'bar';
  if (u === 'cups') return 'cup';
  if (u === 'glasses') return 'glass';
  if (u === 'bowls') return 'bowl';
  if (u === 'plates') return 'plate';
  if (u === 'tbsp' || u === 'tablespoons') return 'tablespoon';
  if (u === 'tsp' || u === 'teaspoon' || u === 'teaspoons') return 'teaspoon';
  if (u === 'handfuls') return 'handful';
  if (u === 'g' || u === 'gram') return 'grams';
  return UNIT_SET.has(u) ? u : null;
}

/**
 * Plain-code nutrition computation strictly from per100g and grams.
 * NEVER trusts calorie/macro totals returned by a model.
 * @param {{ kcal: number, protein: number, carbs: number, fat: number }} per100g
 * @param {number} grams
 */
export function computeItemFromPer100g(per100g, grams) {
  const safeGrams = Math.max(0, Math.round(Number(grams) || 0));
  const factor = safeGrams / 100;
  return {
    grams: safeGrams,
    kcal: Math.round(factor * (Number(per100g?.kcal) || 0)),
    protein: Math.round(factor * (Number(per100g?.protein) || 0) * 10) / 10,
    carbs: Math.round(factor * (Number(per100g?.carbs) || 0) * 10) / 10,
    fat: Math.round(factor * (Number(per100g?.fat) || 0) * 10) / 10,
  };
}

/**
 * Returns true if the food is a generic packaged category without an explicit brand.
 * @param {string} name
 * @param {string | null} [brand]
 */
export function isGenericPackagedFood(name, brand = null) {
  if (brand && String(brand).trim().length > 0) return false;
  const text = String(name || '').trim();
  if (!text) return false;
  if (EXPLICIT_BRAND_RE.test(text) || hasKnownBrand(text)) return false;
  return GENERIC_PACKAGED_RE.test(text);
}

/**
 * Returns true if an explicit packaged brand is present in name or brand.
 * @param {string} name
 * @param {string | null} [brand]
 */
export function hasExplicitBrand(name, brand = null) {
  if (brand && String(brand).trim().length > 0) return true;
  return EXPLICIT_BRAND_RE.test(String(name || '')) || hasKnownBrand(String(name || ''));
}

/**
 * Decide whether a food item should be resolved through productResolver
 * (packaged foods, branded items, drinks, fruits not in mess catalog, restaurant
 * dishes, or items missing from mess catalog).
 * Genuine mess dishes with no brand and no packaged unit stay on the fast mess table.
 * @param {object} item
 * @param {object} [dishCatalog]
 */
export function shouldResolveWithProducts(item, dishCatalog = null) {
  if (!item || typeof item !== 'object') return false;
  const name = String(item.item || item.dish || item.name || '').trim();
  if (!name) return false;
  const brand = typeof item.brand === 'string' && item.brand.trim() ? item.brand.trim() : null;
  const unit = normalizeNaturalUnit(item.unit);
  const form = String(item.form || '').toLowerCase();

  const catalogMatch = dishCatalog?.findExact?.(name);
  const specMatch = findDishSpec(name);

  if (
    item.isPackaged !== true &&
    (unit === 'tablespoon' || unit === 'teaspoon') &&
    !brand &&
    !hasKnownBrand(name) &&
    (catalogMatch || specMatch)
  ) {
    return false;
  }

  if (item.isPackaged === true) return true;
  if (form === 'packaged' || form === 'restaurant_dish') return true;
  if (brand) return true;
  if (unit && PACKAGED_UNITS.has(unit)) return true;
  if (EXPLICIT_BRAND_RE.test(name) || hasKnownBrand(name)) return true;
  if (GENERIC_PACKAGED_RE.test(name)) return true;
  if (PACKAGED_ONLY_DISH_RE.test(name)) return true;
  if (/\b(pizza|domino'?s?|kfc|zinger|whopper|burger\s*king|mcdonald'?s?|momos?|chole\s*kulche|pani\s*puri|dragon\s*fruit)\b/i.test(name)) {
    return true;
  }

  if (catalogMatch || specMatch) {
    return false;
  }
  return true;
}

/**
 * Attach a handmade 3D shape recipe when none is already set.
 * @param {object} item
 */
export function attachHandmadeShapeRecipe(item) {
  if (!item || typeof item !== 'object') return item;
  if (item.shapeRecipe) return item;
  const candidates = [item.brand, item.item || item.dish || item.name].filter(Boolean);
  for (const c of candidates) {
    const recipe = findHandmadeShapeRecipe(c);
    if (recipe) {
      return { ...item, shapeRecipe: recipe };
    }
  }
  return item;
}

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
  idli: ['इडली'],
  sambar: ['सांभर', 'सांबर'],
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

const LATE_NIGHT_DINNER_FOOD_RE =
  /(?:\b(?:rotis?|chapatis?|chappatis?|chappathis?|phulkas?|fulkas?|parathas?|paranthas?|paratas?|naans?|kulchas?|puris?|pooris?|bhaturas?|bhature|bhakri|thepla|bread|rice|chawal|pulao|pulav|biryani|khichdi|dals?|daals?|dhals?|rajma|chole|chhole|sambar|sambhar|rasam|kadhi|sabzis?|sabjis?|subzis?|subjis?|bhaji|bhindi|gobi|gobhi|baingan|palak|paneer|matar|aloo|lauki|karela|curry|gravy|masala|korma|makhani)\b|रोटी|रोटियां|रोटियाँ|चपाती|फुलका|पराठा|पराठे|नान|कुलचा|पूरी|पूड़ी|ब्रेड|चावल|पुलाव|बिरयानी|खिचड़ी|दाल|राजमा|छोले|सांभर|कढ़ी|सब्जी|सब्ज़ी|भिंडी|गोभी|पनीर|करी|ग्रेवी)/i;

const LATE_NIGHT_SNACK_FOOD_RE =
  /(?:\b(?:biscuits?|cookies?|biskut|biskit|parle|oreo|marie|good\s*day|bourbon|tea|chai|coffee|maggi|maggie|yippee|noodles?|ramen|chips?|crisps?|lay'?s|kurkure|bingo|balaji|namkeen|bhujia|wafers?|fruits?|bananas?|kela|apples?|seb|mangoe?s?|aam|oranges?|santra|papaya|guava|grapes?|watermelon|pomegranate|anar|kiwi|dragon\s*fruit|pear|chikoo|samosas?|pakoras?|pakodas?|kachoris?|vada\s*pav|bhel|chaat|chocolate)\b|बिस्कुट|बिस्किट|चाय|कॉफी|मैगी|नूडल्स|चिप्स|कुरकुरे|फल|केला|केले|सेब|आम|संतरा|समोसा|पकौड़ा|कचौड़ी)/i;

function parseHourFromLocalTime(localTime) {
  if (typeof localTime !== 'string') return null;
  const m = /^(\d{1,2}):\d{2}/.exec(localTime.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null;
}

function inferLateNightMealTypeServer(transcript, localTime) {
  const hour = parseHourFromLocalTime(localTime);
  if (hour === null || !(hour >= 21 || hour < 5)) return null;
  const s = String(transcript || '').trim();
  if (!s) return null;
  if (LATE_NIGHT_DINNER_FOOD_RE.test(s)) return 'dinner';
  if (LATE_NIGHT_SNACK_FOOD_RE.test(s)) return 'snacks';
  return null;
}

function normalizeDefaultSingleServing(entry, { transcript, dishCatalog, parsedAmount = null }) {
  const normalizedUnit = normalizeNaturalUnit(entry.unit);
  if (normalizedUnit) {
    entry.unit = normalizedUnit;
  }

  const cls = inferFoodFormAndCategory({
    query: entry.item || '',
    brand: entry.brand || '',
    unit: entry.unit || '',
    form: entry.form || '',
    category: entry.category || '',
    isPackaged: entry.isPackaged,
  });
  entry.form = cls.form;
  entry.category = cls.category;
  const isUnbrandedMessTbsp =
    entry.isPackaged !== true &&
    (entry.unit === 'tablespoon' || entry.unit === 'teaspoon') &&
    !entry.brand &&
    !hasKnownBrand(entry.item || '') &&
    Boolean(dishCatalog?.findExact?.(entry.item) ?? findDishSpec(entry.item));
  if (cls.isPackaged && !isUnbrandedMessTbsp) entry.isPackaged = true;

  delete entry._explicitAmount;

  // Authoritative amountParser: the person's own words ALWAYS win over model
  // count, quantity, grams, and category rules (category NEVER changes a count).
  if (typeof transcript === 'string' && transcript.trim()) {
    const applied = applyParsedAmountToItem(entry, parsedAmount, { dishCatalog, transcript });
    Object.assign(entry, applied);
    if (parsedAmount?.explicit) {
      entry._parsedExplicit = true;
    }
    return entry;
  }

  // Empty transcript fallback: keep safe momo/pizza NAME-only rules and default single serving.
  if (/\bpizza\b/i.test(entry.item || '')) {
    if (entry.unit !== 'slice') {
      const qty = typeof entry.quantity === 'number' && entry.quantity > 0 ? entry.quantity : 1;
      entry.unit = 'slice';
      entry.quantity = Math.round(qty * 8);
      entry.count = entry.quantity;
      entry.grams = entry.quantity * 100;
      entry.low = Math.round(entry.grams * 0.9);
      entry.high = Math.round(entry.grams * 1.1);
    }
    return entry;
  }

  if (/\bmomos?|dumplings?\b/i.test(entry.item || '')) {
    if (entry.unit === 'plate' || !entry.unit) {
      const plates = entry.unit === 'plate' && typeof entry.quantity === 'number' && entry.quantity > 0 ? entry.quantity : 1;
      entry.unit = 'pieces';
      entry.quantity = Math.round(plates * 6);
      entry.count = entry.quantity;
      entry.grams = entry.quantity * 25;
      entry.low = Math.round(entry.grams * 0.85);
      entry.high = Math.round(entry.grams * 1.15);
    }
    return entry;
  }

  if (entry.form === 'fruit' && (!entry.unit || entry.unit === 'katori' || entry.unit === 'grams')) {
    entry.unit = 'pieces';
    if (entry.quantity === undefined) entry.quantity = entry.count || 1;
    return entry;
  }

  if (entry.form === 'drink' && entry.isPackaged === true && (entry.unit === 'katori' || entry.unit === 'grams')) {
    entry.unit = 'bottle';
    if (entry.quantity === undefined) entry.quantity = 1;
    return entry;
  }

  const spec = dishCatalog?.findExact?.(entry.item) ?? findDishSpec(entry.item);
  if (entry.unit === undefined && spec?.unit) {
    entry.unit = spec.unit;
    if (entry.quantity === undefined) {
      entry.quantity = spec.unit === 'pieces' || spec.unit === 'slice' ? entry.count : 1;
    }
  } else if (entry.unit && entry.quantity === undefined) {
    entry.quantity = entry.unit === 'pieces' || entry.unit === 'slice' ? entry.count : 1;
  }

  const normalizedUnitRes = normalizeItemUnitAndAmount(entry, {
    isMealItem: true,
    dishCatalog,
    onlyIfHasUnit: true,
  });
  if (normalizedUnitRes.changed) {
    Object.assign(entry, normalizedUnitRes.item);
  }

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

function cleanStringArray(value, maxItems = 10, maxLen = MAX_NAME_LENGTH) {
  if (!Array.isArray(value)) return null;
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    const cleaned = cleanStr(raw, maxLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : null;
}

function cleanEnum(value, allowedSet) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return allowedSet.has(normalized) ? normalized : null;
}

export function cleanDay(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'aaj' || normalized === 'tonight' || normalized === 'aaj raat' || normalized === 'आज' || normalized === 'आज रात') return 'today';
  if (normalized === 'kal' || normalized === 'कल') return 'tomorrow';
  if (normalized === 'parso' || normalized === 'parson' || normalized === 'परसों' || normalized === 'परसो') return 'day after tomorrow';
  if (normalized === 'beeta kal' || normalized === 'बीता कल') return 'yesterday';
  if (RELATIVE_DAY_SET.has(normalized)) return normalized;
  if (WEEKDAY_SET.has(normalized)) {
    const fullMap = {
      mon: 'monday', tue: 'tuesday', wed: 'wednesday', thu: 'thursday',
      fri: 'friday', sat: 'saturday', sun: 'sunday',
    };
    return fullMap[normalized] || normalized;
  }
  if (ISO_DAY_RE.test(normalized)) return normalized;
  return null;
}

function cleanSourceDay(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (RELATIVE_DAY_SET.has(normalized) || WEEKDAY_SET.has(normalized) || ISO_DAY_RE.test(normalized)) {
    return cleanDay(normalized) || normalized;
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

    const unit = normalizeNaturalUnit(raw.unit);
    if (unit) entry.unit = unit;
    const maxQty = unit === 'grams' || unit === 'ml' ? 2000 : 20;
    const quantity = cleanNumInRange(raw.quantity, 0.1, maxQty, 2);
    if (quantity !== null) entry.quantity = quantity;
    const brand = cleanStr(raw.brand, 60);
    if (brand) entry.brand = brand;
    const form = cleanEnum(raw.form, FOOD_FORM_SET);
    if (form) entry.form = form;
    const category = cleanStr(raw.category, 40);
    if (category) entry.category = category.toLowerCase().replace(/[\s-]+/g, '_');
    if (typeof raw.isPackaged === 'boolean') entry.isPackaged = raw.isPackaged;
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
 * Validates a single phone-local READ tool call.
 * Returns `{ id, name, args }` or null if invalid.
 * @param {string} name
 * @param {unknown} rawArgs
 * @param {string} [id]
 */
export function validateReadToolCall(name, rawArgs, id = '') {
  if (!isReadTool(name)) return null;
  const argsIn = isPlainObject(rawArgs) ? rawArgs : {};
  const args = {};

  switch (name) {
    case 'get_day_meals':
    case 'get_day_plan':
    case 'get_day_menu':
    case 'get_water':
    case 'get_targets_left': {
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      break;
    }
    case 'get_week_totals': {
      if (typeof argsIn.includePreviousWeek === 'boolean') {
        args.includePreviousWeek = argsIn.includePreviousWeek;
      }
      break;
    }
    case 'get_favourites':
    case 'get_canteen_items': {
      break;
    }
    case 'get_dish_nutrition': {
      const dish = cleanStr(argsIn.dish ?? argsIn.item);
      if (!dish) return null;
      args.dish = dish;
      const rawUnit = normalizeNaturalUnit(argsIn.unit);
      const unit = rawUnit ? getCanonicalDishUnit(dish, rawUnit, { allowUserUnit: false }) : null;
      const maxQty = unit === 'grams' || unit === 'ml' ? 2000 : 20;
      const qty = cleanNumInRange(argsIn.quantity, 0.1, maxQty, 2);
      if (rawUnit && unit && unit !== rawUnit) {
        const srcGrams = (qty ?? 1) * getGramsPerUnit(dish, rawUnit);
        const conv = convertGramsToUnitQty(dish, srcGrams, unit);
        assignIfPresent(args, 'quantity', conv.quantity);
        assignIfPresent(args, 'unit', unit);
      } else {
        assignIfPresent(args, 'quantity', qty);
        assignIfPresent(args, 'unit', unit);
      }
      break;
    }
    case 'get_saved_products': {
      assignIfPresent(args, 'query', cleanStr(argsIn.query, 60));
      break;
    }
    default:
      return null;
  }

  return {
    id: cleanStr(id, 80) || '',
    name,
    args,
  };
}

/**
 * Validates a single action/meta function call and returns a normalized descriptor or null if invalid.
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
  const mealPickedByUser = Boolean(options.mealPickedByUser);
  const localTime = typeof options.localTime === 'string' ? options.localTime : null;
  const mealExplicitInText = hasExplicitMealInTranscript(transcript);

  function resolveMealTypeArg(rawMealType, { applyLateNight = false } = {}) {
    const cleaned = cleanEnum(rawMealType, MEAL_TYPE_SET);
    const allowLateNightOverride =
      !mealPickedByUser && (!activeMealType || activeMealType === 'snacks' || activeMealType === 'dinner');
    if (applyLateNight && !mealExplicitInText && allowLateNightOverride) {
      const lateNightSlot = inferLateNightMealTypeServer(transcript, localTime);
      if (lateNightSlot) return lateNightSlot;
    }
    if (activeMealType && !mealExplicitInText) {
      return activeMealType;
    }
    return cleaned ?? activeMealType;
  }

  switch (name) {
    // ── Draft check-screen actions (tier: do) ──
    case 'draft_step_item': {
      const item = cleanStr(argsIn.item);
      if (!item) return null;
      const args = { item };
      const unit = cleanEnum(argsIn.unit, UNIT_SET);
      const isWeightUnit = unit === 'grams' || unit === 'ml';
      assignIfPresent(args, 'op', cleanEnum(argsIn.op, DRAFT_STEP_OP_SET));
      assignIfPresent(args, 'step', cleanNumInRange(argsIn.step, 0.25, isWeightUnit ? 500 : 10, 2));
      assignIfPresent(args, 'quantity', cleanNumInRange(argsIn.quantity, 0.1, isWeightUnit ? 2000 : 20, 2));
      assignIfPresent(args, 'count', cleanIntInRange(argsIn.count, 1, 50));
      assignIfPresent(args, 'unit', unit);
      assignIfPresent(args, 'grams', cleanIntInRange(argsIn.grams, MIN_GRAMS, MAX_GRAMS));
      if (transcript && (args.op === 'set' || (!args.op && (args.quantity !== undefined || args.grams !== undefined)))) {
        const parsed = parseAmountForFood(transcript, item, { dishCatalog });
        if (parsed.explicit) {
          const applied = applyParsedAmountToItem({ item, unit: args.unit }, parsed, { dishCatalog, transcript });
          args.unit = applied.unit;
          args.quantity = applied.quantity;
          args.count = applied.count;
          args.grams = applied.grams;
        }
      }
      if (args.unit) {
        const canonical = getCanonicalDishUnit(item, args.unit, { allowUserUnit: false, dishCatalog });
        if (canonical !== args.unit) {
          const srcGrams = args.grams ?? (args.quantity ?? args.count ?? 1) * getGramsPerUnit(item, args.unit);
          const conv = convertGramsToUnitQty(item, srcGrams, canonical);
          args.unit = canonical;
          args.quantity = conv.quantity;
          if (args.grams !== undefined) args.grams = conv.grams;
          if (isWholeStepUnit(canonical)) args.count = Math.max(1, Math.round(conv.quantity));
        }
      }
      if (!args.op && args.quantity === undefined && args.count === undefined && args.grams === undefined) {
        return null;
      }
      return { type: name, tier, args };
    }

    case 'draft_add_item': {
      const item = cleanStr(argsIn.item);
      if (!item) return null;
      const unit = normalizeNaturalUnit(argsIn.unit);
      const spec =
        unit && PACKAGED_UNITS.has(unit)
          ? null
          : dishCatalog?.findExact?.(item) ?? findDishSpec(item);
      const maxQty = unit === 'grams' || unit === 'ml' ? 2000 : 20;
      const args = { item };
      assignIfPresent(args, 'brand', cleanStr(argsIn.brand, 60));
      assignIfPresent(args, 'form', cleanEnum(argsIn.form, FOOD_FORM_SET));
      assignIfPresent(args, 'category', cleanStr(argsIn.category, 40)?.toLowerCase().replace(/[\s-]+/g, '_'));
      if (typeof argsIn.isPackaged === 'boolean') args.isPackaged = argsIn.isPackaged;
      assignIfPresent(args, 'count', cleanIntInRange(argsIn.count, 1, 50));
      assignIfPresent(args, 'quantity', cleanNumInRange(argsIn.quantity, 0.1, maxQty, 2));
      assignIfPresent(args, 'unit', unit ?? spec?.unit);
      assignIfPresent(args, 'grams', cleanIntInRange(argsIn.grams, MIN_GRAMS, MAX_GRAMS));
      if (transcript) {
        const parsed = parseAmountForFood(transcript, item, { dishCatalog });
        const applied = applyParsedAmountToItem(args, parsed, { dishCatalog, transcript });
        args.unit = applied.unit;
        args.quantity = applied.quantity;
        args.count = applied.count;
        args.grams = applied.grams;
        if (parsed.explicit) args._parsedExplicit = true;
      } else if (args.unit) {
        const canonical = getCanonicalDishUnit(item, args.unit, { allowUserUnit: false, dishCatalog });
        if (canonical !== args.unit) {
          const srcGrams = args.grams ?? (args.quantity ?? args.count ?? 1) * getGramsPerUnit(item, args.unit);
          const conv = convertGramsToUnitQty(item, srcGrams, canonical);
          args.unit = canonical;
          args.quantity = conv.quantity;
          args.grams = conv.grams;
          args.count = isWholeStepUnit(canonical) ? Math.max(1, Math.round(conv.quantity)) : 1;
        }
      }
      return { type: name, tier, args };
    }

    case 'draft_remove_item': {
      const item = cleanStr(argsIn.item);
      if (!item) return null;
      return { type: name, tier, args: { item } };
    }

    case 'draft_rename_item': {
      const oldItem = cleanStr(argsIn.oldItem ?? argsIn.fromItem);
      const newItem = cleanStr(argsIn.newItem ?? argsIn.toItem);
      if (!oldItem || !newItem) return null;
      return { type: name, tier, args: { oldItem, newItem } };
    }

    case 'finish_draft': {
      const args = {};
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      return { type: name, tier, args };
    }

    case 'discard_draft':
    case 'save_meal_changes':
    case 'undo_last_action': {
      return { type: name, tier, args: {} };
    }

    // ── Meal logging & edits (tier: do) ──
    case 'log_meal': {
      const validItems = validateLogItems(argsIn.items);
      if (!validItems) return null;

      const parsedList = transcript
        ? parseAmountsFromText(transcript, validItems.map((it) => it.item), { dishCatalog })
        : validItems.map(() => null);

      const normalizedItems = validItems.map((entry, idx) =>
        normalizeDefaultSingleServing(
          { ...entry },
          { transcript, dishCatalog, parsedAmount: parsedList[idx] }
        )
      );

      const nutrition = calculateMealNutrition(normalizedItems, [], { dishCatalog });
      const enrichedItems = nutrition.items.map((item, idx) => {
        const src = normalizedItems[idx];
        const out = { ...item };
        if (src?.unit) out.unit = src.unit;
        if (typeof src?.quantity === 'number') out.quantity = src.quantity;
        if (typeof src?.count === 'number') out.count = src.count;
        if (src?.brand) out.brand = src.brand;
        if (src?.form) out.form = src.form;
        if (src?.category) out.category = src.category;
        if (typeof src?.isPackaged === 'boolean') out.isPackaged = src.isPackaged;
        if (src?._parsedExplicit === true) out._parsedExplicit = true;
        // Preserve authoritative grams from amountParser (handles fractional counts,
        // grams/ml units, and prevents reconcileCountAndGrams from snapping back to model count)
        if (typeof src?.grams === 'number' && src.grams > 0 && out.grams !== src.grams) {
          const factor = src.grams / 100;
          out.grams = src.grams;
          out.low = typeof src.low === 'number' ? src.low : src.grams;
          out.high = typeof src.high === 'number' ? src.high : src.grams;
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
      assignIfPresent(args, 'mealType', resolveMealTypeArg(argsIn.mealType, { applyLateNight: true }));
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
      assignIfPresent(args, 'targetMealType', cleanEnum(argsIn.targetMealType, MEAL_TYPE_SET));
      assignIfPresent(args, 'extraItem', cleanStr(argsIn.extraItem));
      assignIfPresent(args, 'extraCount', cleanIntInRange(argsIn.extraCount, 1, 20));
      if (args.extraItem && transcript) {
        const parsed = parseAmountForFood(transcript, args.extraItem, { dishCatalog });
        const applied = applyParsedAmountToItem({ item: args.extraItem }, parsed, { dishCatalog, transcript });
        if (parsed.explicit) {
          args.extraCount = Math.max(1, Math.min(20, Math.round(applied.count)));
        } else {
          args.extraCount = 1;
        }
      }
      return { type: name, tier, args };
    }

    case 'edit_logged_item': {
      const item = cleanStr(argsIn.item);
      if (!item) return null;
      const unit = normalizeNaturalUnit(argsIn.unit);
      const maxQty = unit === 'grams' || unit === 'ml' ? 2000 : 20;
      const args = { item };
      assignIfPresent(args, 'brand', cleanStr(argsIn.brand, 60));
      assignIfPresent(args, 'form', cleanEnum(argsIn.form, FOOD_FORM_SET));
      assignIfPresent(args, 'category', cleanStr(argsIn.category, 40)?.toLowerCase().replace(/[\s-]+/g, '_'));
      if (typeof argsIn.isPackaged === 'boolean') args.isPackaged = argsIn.isPackaged;
      assignIfPresent(args, 'count', cleanIntInRange(argsIn.count, 1, 50));
      assignIfPresent(args, 'quantity', cleanNumInRange(argsIn.quantity, 0.1, maxQty, 2));
      assignIfPresent(args, 'unit', unit);
      assignIfPresent(args, 'grams', cleanIntInRange(argsIn.grams, MIN_GRAMS, MAX_GRAMS));
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      const mealType = transcript && !mealExplicitInText ? null : cleanEnum(argsIn.mealType, MEAL_TYPE_SET);
      assignIfPresent(args, 'mealType', mealType);
      if (typeof argsIn.replaceMeal === 'boolean') {
        args.replaceMeal = argsIn.replaceMeal;
      }
      if (transcript) {
        const parsed = parseAmountForFood(transcript, item, { dishCatalog });
        if (parsed.explicit) {
          const applied = applyParsedAmountToItem(args, parsed, { dishCatalog, transcript });
          args.unit = applied.unit;
          args.quantity = applied.quantity;
          args.grams = applied.grams;
          if (applied.unit === 'pieces' || applied.unit === 'slice') {
            args.count = applied.count;
          } else {
            delete args.count;
          }
          args._parsedExplicit = true;
        }
      }
      if (args.unit) {
        const canonical = getCanonicalDishUnit(item, args.unit, { allowUserUnit: false, dishCatalog });
        if (canonical !== args.unit) {
          const srcGrams = args.grams ?? (args.quantity ?? args.count ?? 1) * getGramsPerUnit(item, args.unit);
          const conv = convertGramsToUnitQty(item, srcGrams, canonical);
          args.unit = canonical;
          args.quantity = conv.quantity;
          if (args.grams !== undefined) args.grams = conv.grams;
          if (isWholeStepUnit(canonical)) {
            args.count = Math.max(1, Math.round(conv.quantity));
          } else {
            delete args.count;
          }
        }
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

    case 'add_item_to_logged_meal': {
      const item = cleanStr(argsIn.item);
      if (!item) return null;
      const unit = normalizeNaturalUnit(argsIn.unit);
      const spec = dishCatalog?.findExact?.(item) ?? findDishSpec(item);
      const maxQty = unit === 'grams' || unit === 'ml' ? 2000 : 20;
      const args = { item };
      assignIfPresent(args, 'count', cleanIntInRange(argsIn.count, 1, 50));
      assignIfPresent(args, 'quantity', cleanNumInRange(argsIn.quantity, 0.1, maxQty, 2));
      assignIfPresent(args, 'unit', unit ?? spec?.unit);
      assignIfPresent(args, 'grams', cleanIntInRange(argsIn.grams, MIN_GRAMS, MAX_GRAMS));
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      if (transcript) {
        const parsed = parseAmountForFood(transcript, item, { dishCatalog });
        const applied = applyParsedAmountToItem(args, parsed, { dishCatalog, transcript });
        args.unit = applied.unit;
        args.quantity = applied.quantity;
        args.count = applied.count;
        args.grams = applied.grams;
        if (parsed.explicit) args._parsedExplicit = true;
      } else if (args.unit) {
        const canonical = getCanonicalDishUnit(item, args.unit, { allowUserUnit: false, dishCatalog });
        if (canonical !== args.unit) {
          const srcGrams = args.grams ?? (args.quantity ?? args.count ?? 1) * getGramsPerUnit(item, args.unit);
          const conv = convertGramsToUnitQty(item, srcGrams, canonical);
          args.unit = canonical;
          args.quantity = conv.quantity;
          args.grams = conv.grams;
          args.count = isWholeStepUnit(canonical) ? Math.max(1, Math.round(conv.quantity)) : 1;
        }
      }
      if (argsIn.targetLastMeal === true) {
        args.targetLastMeal = true;
      } else {
        assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      }
      return { type: name, tier, args };
    }

    case 'remove_item_from_logged_meal': {
      const item = cleanStr(argsIn.item);
      if (!item) return null;
      const args = { item };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      return { type: name, tier, args };
    }

    case 'rename_logged_item': {
      const oldItem = cleanStr(argsIn.oldItem ?? argsIn.fromItem);
      const newItem = cleanStr(argsIn.newItem ?? argsIn.toItem);
      if (!oldItem || !newItem) return null;
      const args = { oldItem, newItem };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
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

    case 'skip_meal': {
      const mealType = cleanEnum(argsIn.mealType, MEAL_TYPE_SET);
      if (!mealType) return null;
      const args = { mealType };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'reason', cleanStr(argsIn.reason, 80));
      return { type: name, tier, args };
    }

    case 'skip_day': {
      const day = cleanDay(argsIn.day);
      if (!day) return null;
      const args = { day };
      assignIfPresent(args, 'reason', cleanStr(argsIn.reason, 80));
      return { type: name, tier, args };
    }

    // ── Water (tier: do) ──
    case 'add_water': {
      const amountMl = cleanIntInRange(argsIn.amountMl, 50, 5000);
      if (amountMl === null) return null;
      const args = { amountMl };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      return { type: name, tier, args };
    }

    case 'remove_water': {
      const amountMl = argsIn.amountMl === undefined ? 250 : cleanIntInRange(argsIn.amountMl, 50, 5000);
      if (amountMl === null) return null;
      const args = { amountMl };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      return { type: name, tier, args };
    }

    case 'set_water': {
      const amountMl = cleanIntInRange(argsIn.amountMl, 0, 10000);
      if (amountMl === null) return null;
      const args = { amountMl };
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

    case 'open_page': {
      const rawPage = typeof argsIn.page === 'string' ? argsIn.page.trim().toLowerCase() : '';
      const page = resolveCanonicalPage(rawPage);
      if (!page) return null;
      const args = { page };
      assignIfPresent(args, 'section', cleanEnum(argsIn.section, PROGRESS_SECTION_SET));
      if (rawPage === 'progress' && !args.section) {
        args.section = 'week';
      }
      const rawDayKey = typeof argsIn.dayKey === 'string' ? argsIn.dayKey.trim() : '';
      if (ISO_DAY_RE.test(rawDayKey)) {
        args.dayKey = rawDayKey;
      }
      assignIfPresent(args, 'day', cleanDay(argsIn.day ?? (rawPage === 'tomorrow' ? 'tomorrow' : null)));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      return { type: name, tier, args };
    }

    // ── confirm ──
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
      args.unit = cleanEnum(argsIn.unit, UNIT_SET) ?? spec?.unit ?? 'katori';
      const isWeightUnit = args.unit === 'grams' || args.unit === 'ml';
      if (isWeightUnit) {
        const rawQty = cleanNumInRange(argsIn.quantity, 1, 2000, 0);
        const maxGrams = getMaxMealGrams(dish);
        args.quantity = rawQty !== null ? Math.min(rawQty, maxGrams) : Math.min(150, maxGrams);
      } else {
        args.quantity = cleanNumInRange(argsIn.quantity, 0.25, 10, 2) ?? 1;
      }
      if (transcript) {
        const parsed = parseAmountForFood(transcript, dish, { dishCatalog });
        if (parsed.explicit) {
          const applied = applyParsedAmountToItem({ item: dish, unit: args.unit }, parsed, { dishCatalog, transcript });
          args.quantity = applied.quantity;
          args.unit = applied.unit;
        }
      }
      if (args.unit) {
        const canonical = getCanonicalDishUnit(dish, args.unit, { allowUserUnit: false, dishCatalog });
        if (canonical !== args.unit) {
          const srcGrams = args.quantity * getGramsPerUnit(dish, args.unit);
          const conv = convertGramsToUnitQty(dish, srcGrams, canonical);
          args.unit = canonical;
          args.quantity = conv.quantity;
        }
      }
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
      const daysVal =
        cleanIntInRange(argsIn.days, 1, 7) ?? cleanIntInRange(argsIn.daysAhead, 1, 7);
      if (daysVal !== null) {
        args.days = daysVal;
      }
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      const rawStyle = cleanEnum(argsIn.style, PLAN_STYLE_SET);
      const inferredStyle = inferPlanStyleConstraint(transcript);
      const effectiveStyle =
        rawStyle && rawStyle !== 'balanced' && rawStyle !== 'normal'
          ? rawStyle
          : inferredStyle || rawStyle;
      assignIfPresent(args, 'style', effectiveStyle);
      assignIfPresent(args, 'excludeDishes', cleanStringArray(argsIn.excludeDishes, 10, 48));
      assignIfPresent(args, 'note', cleanStr(argsIn.note, 160));
      return { type: name, tier, args };
    }

    case 'add_canteen_item': {
      const itemName = cleanStr(argsIn.name ?? argsIn.item);
      if (!itemName) return null;
      const args = { name: itemName };
      assignIfPresent(args, 'priceRupees', cleanNumInRange(argsIn.priceRupees, 0, 5000, 2));
      assignIfPresent(args, 'type', cleanEnum(argsIn.type, MENU_ITEM_TYPE_SET));
      return { type: name, tier, args };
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

    case 'add_menu_dish': {
      const dish = cleanStr(argsIn.dish ?? argsIn.name);
      if (!dish) return null;
      const args = { dish };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
      assignIfPresent(args, 'type', cleanEnum(argsIn.type, MENU_ITEM_TYPE_SET));
      return { type: name, tier, args };
    }

    case 'remove_menu_dish': {
      const dish = cleanStr(argsIn.dish ?? argsIn.name);
      if (!dish) return null;
      const args = { dish };
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', cleanEnum(argsIn.mealType, MEAL_TYPE_SET));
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

    case 'rename_favourite': {
      const oldName = cleanStr(argsIn.oldName);
      const newName = cleanStr(argsIn.newName);
      if (!oldName || !newName) return null;
      return { type: name, tier, args: { oldName, newName } };
    }

    // ── delete (always tier "delete") ──
    case 'delete_meal': {
      const args = {};
      assignIfPresent(args, 'day', cleanDay(argsIn.day));
      assignIfPresent(args, 'mealType', resolveMealTypeArg(argsIn.mealType));
      assignIfPresent(args, 'item', cleanStr(argsIn.item));
      return { type: name, tier: 'delete', args };
    }

    case 'delete_favourite': {
      const favName = cleanStr(argsIn.name);
      if (!favName) return null;
      return { type: name, tier: 'delete', args: { name: favName } };
    }

    case 'clear_day': {
      const day = cleanDay(argsIn.day);
      if (!day) return null;
      return { type: name, tier: 'delete', args: { day } };
    }

    // ── answer ──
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
      const macroQ = inferMacroQuery(transcript);
      const rawMetric = cleanEnum(argsIn.metric, MACRO_METRIC_SET);
      const rawMetrics = Array.isArray(argsIn.metrics)
        ? [...new Set(argsIn.metrics.map((m) => normalizeMacroKey(m)).filter((m) => m && ['kcal', 'protein', 'carbs', 'fat'].includes(m)))]
        : [];
      const order = ['kcal', 'protein', 'carbs', 'fat'];
      const sortedRawMetrics = rawMetrics.length > 0
        ? order.filter((m) => rawMetrics.includes(m))
        : [];
      let resolvedMetrics = null;
      if (macroQ?.metrics && macroQ.metrics.length >= 2) {
        // Transcript named 2 or 3 macros — never let model collapse to 1!
        resolvedMetrics = macroQ.metrics;
      } else if (sortedRawMetrics.length >= 1) {
        resolvedMetrics = sortedRawMetrics;
      } else if (macroQ?.metrics && macroQ.metrics.length === 1) {
        resolvedMetrics = macroQ.metrics;
      }
      const resolvedMetric = resolvedMetrics
        ? (resolvedMetrics.length === 1 ? resolvedMetrics[0] : 'all')
        : (rawMetric ? normalizeMacroKey(rawMetric) || rawMetric : macroQ?.metric || null);
      const rawMode = cleanEnum(argsIn.mode, LEFT_MODE_SET);
      const resolvedMode = rawMode || macroQ?.mode || null;
      assignIfPresent(args, 'metric', resolvedMetric);
      if (resolvedMetrics && resolvedMetrics.length > 0) {
        args.metrics = resolvedMetrics;
      }
      assignIfPresent(args, 'mode', resolvedMode);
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

    case 'week_summary':
    case 'compare_weeks': {
      const args = {};
      const macroQ = inferMacroQuery(transcript);
      const rawMetric = cleanEnum(argsIn.metric, WEEK_METRIC_SET);
      const metricVal = (macroQ?.metrics && macroQ.metrics.length >= 2)
        ? 'all'
        : rawMetric || (macroQ?.metric && macroQ.metric !== 'all' ? macroQ.metric : macroQ?.metric === 'all' ? 'all' : null);
      assignIfPresent(args, 'metric', metricVal);
      if (macroQ?.metrics && macroQ.metrics.length >= 2) {
        args.metrics = macroQ.metrics;
      }
      if (name === 'week_summary') {
        assignIfPresent(args, 'day', cleanDay(argsIn.day));
        const rawSup = cleanEnum(argsIn.superlative, SUPERLATIVE_SET);
        assignIfPresent(args, 'superlative', rawSup || (macroQ?.kind === 'extreme_day' ? macroQ.superlative : null));
      }
      return { type: name, tier: 'answer', args };
    }

    case 'dish_nutrition': {
      const dish = cleanStr(argsIn.dish ?? argsIn.item);
      if (!dish) return null;
      const unit = normalizeNaturalUnit(argsIn.unit);
      const maxQty = unit === 'grams' || unit === 'ml' ? 2000 : 20;
      const args = { dish };
      assignIfPresent(args, 'brand', cleanStr(argsIn.brand, 60));
      assignIfPresent(args, 'form', cleanEnum(argsIn.form, FOOD_FORM_SET));
      assignIfPresent(args, 'category', cleanStr(argsIn.category, 40)?.toLowerCase().replace(/[\s-]+/g, '_'));
      assignIfPresent(args, 'quantity', cleanNumInRange(argsIn.quantity, 0.1, maxQty, 2));
      assignIfPresent(args, 'unit', unit);
      if (transcript) {
        const parsed = parseAmountForFood(transcript, dish, { dishCatalog });
        if (parsed.explicit) {
          const applied = applyParsedAmountToItem({ item: dish, unit: args.unit }, parsed, { dishCatalog, transcript });
          args.quantity = applied.quantity;
          args.unit = applied.unit;
        }
      }
      if (args.unit) {
        const canonical = getCanonicalDishUnit(dish, args.unit, { allowUserUnit: false, dishCatalog });
        if (canonical !== args.unit) {
          const srcGrams = (args.quantity ?? 1) * getGramsPerUnit(dish, args.unit);
          const conv = convertGramsToUnitQty(dish, srcGrams, canonical);
          args.unit = canonical;
          args.quantity = conv.quantity;
        }
      }
      return { type: name, tier: 'answer', args };
    }

    case 'data_answer': {
      const formatted = formatUserDataAnswerText(cleanStr(argsIn.text, 500));
      if (!formatted) return null;
      const rawHeading = cleanStr(argsIn.heading, 60) || '';
      const heading = GENERIC_ANSWER_HEADINGS.has(rawHeading.toLowerCase()) ? '' : rawHeading;
      return {
        type: name,
        tier: 'answer',
        args: { heading, text: formatted },
        answer: {
          kind: 'user_data',
          heading,
          text: formatted,
          isEstimate: false,
        },
      };
    }

    case 'general_food_answer': {
      const text = cleanStr(argsIn.text, 500);
      if (!text) return null;
      const heading = cleanStr(argsIn.heading, 60) || 'General food note';
      return {
        type: name,
        tier: 'answer',
        args: { heading, text },
        answer: {
          kind: 'general_food',
          heading,
          text,
          isEstimate: true,
        },
      };
    }

    case 'medical_refusal': {
      return {
        type: name,
        tier: 'answer',
        args: {},
        answer: {
          kind: 'medical',
          heading: 'Medical advice',
          text: MEDICAL_REFUSAL_TEXT,
          isEstimate: false,
        },
      };
    }

    case 'other_topic': {
      return {
        type: name,
        tier: 'answer',
        args: { heading: PLAIN_OTHER_TOPIC_LINE, text: '' },
        answer: {
          kind: 'other',
          heading: PLAIN_OTHER_TOPIC_LINE,
          text: '',
          isEstimate: false,
        },
      };
    }

    // ── open_sensitive_page (always tier "open_sensitive_page") ──
    case 'open_sensitive_page': {
      const page = cleanEnum(argsIn.page, SENSITIVE_PAGE_SET);
      if (!page) return null;
      return { type: name, tier: 'open_sensitive_page', args: { page } };
    }

    // ── meta ──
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
      const rawHint = `${cleanStr(argsIn.message, 220) || ''} ${transcript}`.trim();
      const rawCat = typeof argsIn.category === 'string' ? argsIn.category.trim().toLowerCase() : '';
      const category =
        rawCat === 'unsupported' && inferCantDoCategory(transcript) === 'calorie_floor'
          ? 'calorie_floor'
          : argsIn.category;
      const hardcoded = getHardcodedCantDo(category, rawHint);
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

const SUPPORTED_REQUEST_RE =
  /(?:\b(?:roti|chapati|dal|rice|chawal|curd|dahi|idli|dosa|sambar|poha|egg|eggs|paneer|chicken|samosa|chai|tea|coffee|milk|banana|bread|paratha|biryani|rajma|chole|bhindi|biscuits?|cookies?|parle[\s-]*g?|oreo|good\s*day|bourbon|marie|rusk|maggi|noodles|chips|lay'?s|kurkure|bhujia|namkeen|chocolate|dairy\s*milk|kit\s*kat|cold\s+drink|coke|pepsi|sprite|protein\s+bar|whey|scoop|packet|chikki|momos?|burger|pizza|vada\s+pav|roll|ice\s+cream|lassi|water|paani|pani|glass|bottle|can|skip|skipped|mess\s+closed|closed|plan|swap|replace|menu|canteen|rupees?|favourite|favorite|usual|repeat|again|yesterday|tomorrow|today|aaj|kal|monday|tuesday|wednesday|thursday|friday|saturday|sunday|protein|calories?|kcal|carbs?|fat|left|week|compare|undo|goal|diet|veg|nonveg|activity|dislike|onion|garlic|draft|finish|discard|open|show|progress|report|breakfast|lunch|snacks?|dinner|meal|eat|ate|had|khaya|piya|log|add|remove|change|rename|move|delete|clear|gym\s+at)\b|रोटी|दाल|चावल|दही|इडली|सांभर|पानी|खाया|पिया|नाश्ते|नाश्ता|दोपहर|रात|कल|आज|बिस्कुट|मैगी|चिप्स|चॉकलेट)/i;

/**
 * Heuristic check used by escalation trigger #3:
 * Returns true if the user text clearly fits a supported Plate Copilot tool
 * and does NOT match a genuinely unsupported category (order_food, medical_advice, workout_logging, etc.).
 * @param {string} text
 * @returns {boolean}
 */
export function looksLikeSupportedRequest(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  const cantDoCat = inferCantDoCategory(text);
  if (cantDoCat !== 'unsupported') {
    return false;
  }
  return SUPPORTED_REQUEST_RE.test(text);
}

/**
 * Heuristic check used by escalation trigger #4:
 * Returns true for multi-day or multi-step planning / comparison requests.
 * @param {string} text
 * @returns {boolean}
 */
export function needsMultiStepPlanning(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  const s = text.toLowerCase();
  if (/\b(next\s+[2-7]\s+days|for\s+[2-7]\s+days|this\s+week.*plan|plan.*(?:next|for)\s+\d+|without\s+paneer.*days|compare\s+with\s+last\s+week)\b/.test(s)) {
    return true;
  }
  return false;
}

const ZERO_TOTALS = Object.freeze({ kcal: 0, protein: 0, carbs: 0, fat: 0 });

/**
 * Splits raw Gemini function calls into validated readCalls, action/meta calls,
 * and counts how many calls failed validation (for strong-model escalation).
 */
export function partitionToolCalls(functionCalls = [], options = {}) {
  const readCalls = [];
  const actionCalls = [];
  let invalidCount = 0;

  if (!Array.isArray(functionCalls)) {
    return { readCalls, actionCalls, invalidCount };
  }

  for (let i = 0; i < functionCalls.length; i += 1) {
    const call = functionCalls[i];
    if (!call || typeof call !== 'object') {
      invalidCount += 1;
      continue;
    }
    const callName = typeof call.name === 'string' ? call.name : '';
    if (isReadTool(callName)) {
      const validRead = validateReadToolCall(callName, call.args, call.id || `read-${readCalls.length + 1}`);
      if (validRead) {
        if (readCalls.length < MAX_READ_CALLS) {
          readCalls.push(validRead);
        }
      } else {
        invalidCount += 1;
      }
      continue;
    }

    if (
      callName === 'set_goal' &&
      call.args &&
      typeof call.args.kcal === 'number' &&
      Number.isFinite(call.args.kcal) &&
      call.args.kcal > 0 &&
      call.args.kcal < 1500
    ) {
      actionCalls.push({
        type: 'cant_do',
        tier: 'meta',
        cantDo: getHardcodedCantDo('calorie_floor', options.transcript || ''),
      });
      continue;
    }

    const validated = validateSingleToolCall(callName, call.args, options);
    if (validated) {
      actionCalls.push(validated);
    } else {
      invalidCount += 1;
    }
  }

  return { readCalls, actionCalls, invalidCount };
}

/**
 * Validates an ordered list of raw Gemini FunctionCalls and builds the full
 * POST /api/command JSON response (including Round 5 `status`/`modelUsed`/`answer`
 * and legacy fields for backward compatibility).
 */
export function buildCommandResponse({
  functionCalls = [],
  transcript = '',
  dishCatalog = getDefaultDishCatalog(),
  activeMealType = null,
  mealPickedByUser = false,
  localTime = null,
  modelUsed = null,
  fallbackAnswer = null,
} = {}) {
  const safeTranscript =
    typeof transcript === 'string'
      ? transcript.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_COMMAND_TRANSCRIPT_LENGTH).trim()
      : '';

  const actions = [];
  let clarify = null;
  let cantDo = null;
  let answer = null;

  if (Array.isArray(functionCalls)) {
    for (const call of functionCalls) {
      if (!call || typeof call !== 'object') continue;
      if (isReadTool(call.name)) continue;

      if (
        call.name === 'set_goal' &&
        call.args &&
        typeof call.args.kcal === 'number' &&
        Number.isFinite(call.args.kcal) &&
        call.args.kcal > 0 &&
        call.args.kcal < 1500
      ) {
        if (!cantDo) {
          cantDo = getHardcodedCantDo('calorie_floor', safeTranscript);
        }
        continue;
      }

      const validated = validateSingleToolCall(call.name, call.args, {
        dishCatalog,
        transcript: safeTranscript,
        activeMealType,
        mealPickedByUser,
        localTime,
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

      if (validated.answer && !answer) {
        answer = validated.answer;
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

  if (!answer && fallbackAnswer && typeof fallbackAnswer === 'object') {
    answer = fallbackAnswer;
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

  const response = {
    status: 'done',
    transcript: safeTranscript,
    modelUsed: modelUsed || null,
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

  if (answer) {
    response.answer = answer;
  }

  return response;
}
