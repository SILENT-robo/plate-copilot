import {
  cleanDishName,
  getDishAllergenInfo,
  isDishAllowedForPreferences,
  matchesUserAllergyOrDislike,
  matchesUserDislike
} from "./allergens.js";
import {
  getCurrentMealType,
  getLogicalDayKey,
  getWeekdayName,
  inferLateNightFoodMealType,
  MEAL_TYPES,
  shiftDayKey
} from "./dayBoundary.js";
import { extractExplicitDayFromText } from "./dayTextParser.js";
import { isDishAllowedForDiet } from "./dietFilter.js";
import { formatAllergenDishesLabel, formatDishName, formatNumberUnit } from "./dishFormat.js";
import { lookupTypicalDish } from "./nextBestBite.js";
import {
  classifyPortionType,
  computeDishNutrition,
  CUP_GRAMS,
  formatFractionNumber,
  formatNaturalPortion,
  formatPortionAmount,
  getHalfServingGrams,
  GLASS_GRAMS,
  HALF_SERVING_MULTIPLIER,
  HALF_SERVING_RE,
  HANDFUL_GRAMS,
  isHalfServingPhrase,
  KATORI_GRAMS,
  lookupDishPortion,
  round1,
  TBSP_GRAMS
} from "./portions.js";
import {
  applyParsedAmountToItem,
  parseAmountForFood,
  parseAmountsFromText,
} from "../../../data/amountParser.js";
import { findDishSpec } from "../../../data/dishesTable.js";
import {
  clampItemToMealLimit,
  convertGramsToUnitQty,
  getCanonicalDishUnit,
  getGramsPerUnit,
  isPlateUnitDish,
  normalizeItemUnitAndAmount,
  normalizePortionUnit
} from "../../../data/portionLimits.js";

export const CANONICAL_PAGE_IDS = Object.freeze([
  "home",
  "tray",
  "week",
  "day",
  "report",
  "more",
  "menu",
  "menu-upload",
  "you",
  "allergies",
  "favourites",
  "canteen",
  "sources",
  "account",
  "wipe",
  "camera",
  "ask"
]);

const CANONICAL_PAGE_SET = new Set(CANONICAL_PAGE_IDS);

export const PAGE_ALIASES = Object.freeze({
  today: "home",
  tomorrow: "tomorrow",
  this_week: "week",
  "this-week": "week",
  report_card: "report",
  "report-card": "report",
  progress: "week",
  stats: "week",
  settings: "more",
  mess_menu: "menu",
  "mess-menu": "menu",
  menu_upload: "menu-upload",
  upload_menu: "menu-upload",
  scan_menu: "menu-upload",
  profile: "you",
  targets: "you",
  allergy: "allergies",
  dislikes: "allergies",
  favorites: "favourites",
  saved: "favourites",
  canteen_prices: "canteen",
  "canteen-prices": "canteen",
  where_numbers_come_from: "sources",
  how_it_works: "sources",
  sign_in: "account",
  login: "account",
  sync: "account",
  delete_all: "wipe",
  reset: "wipe",
  photo: "camera",
  command: "ask",
  bar: "ask"
});

/**
 * Resolve a raw page name or alias to a canonical Round 2 page ID.
 * Rejects sensitive-only tokens like delete_all_data and clear_menu.
 * @param {unknown} rawPage
 * @returns {string | null}
 */
export function resolveCanonicalPage(rawPage) {
  if (typeof rawPage !== "string") return null;
  const normalized = rawPage.trim().toLowerCase();
  if (!normalized) return null;
  if (CANONICAL_PAGE_SET.has(normalized)) return normalized;
  if (Object.hasOwn(PAGE_ALIASES, normalized)) return PAGE_ALIASES[normalized];
  return null;
}

const CLAUSE_SPLIT_RE = /[,+&;]|\b(?:and|aur|with|plus|saath|sath)\b/i;
const PRECEDING_WHOLE_NUMBER_RE = /(?:\b[1-9]\d*\b|\b(?:one|two|three|four|five|ek|do|teen|char|paanch)\b)\s*$/i;
const EXPLICIT_AMOUNT_TOKEN_RE =
  /(?:\b\d+(?:\.\d+)?(?:\s*\/\s*\d+)?\b|[½¼¾]|(?:\b(?:one|two|three|four|five|six|seven|eight|half|quarter|double|triple|ek|do|teen|char|paanch|aadha|aadhi|adha|adhi|dedh|dhai|thoda|thodi|a\s+little|a\s+bit|kam|jyada|zyada|extra|more|big|large|small|bada|chota|chhoti|badi|full)\b)|थोड़ा|थोड़ी|आधा|आधी)/i;
const GENERIC_USUAL_RE = /^(?:my\s+)?(?:usual|favou?rite|regular|saved\s+meal|same|default|normal)?$/i;

export function isGenericUsualName(name) {
  return GENERIC_USUAL_RE.test(String(name || "").trim());
}
const DEFAULT_UNIT_GRAMS = Object.freeze({
  pieces: 40,
  slice: 35,
  katori: KATORI_GRAMS,
  cup: CUP_GRAMS,
  glass: GLASS_GRAMS,
  tablespoon: 15,
  serving: KATORI_GRAMS
});

/**
 * Return true if a user utterance explicitly names a meal slot.
 * @param {string} text
 * @returns {boolean}
 */
export function hasExplicitMealType(text) {
  return Boolean(detectMealType(String(text || "")));
}

function stripPluralSuffix(s) {
  return s.length > 3 && s.endsWith("s") && !s.endsWith("ss") ? s.slice(0, -1) : s;
}

function buildForms(cleaned) {
  const singular = stripPluralSuffix(cleaned);
  return singular !== cleaned ? [cleaned, singular] : [cleaned];
}

function specTermsMatchForms(spec, forms) {
  if (!spec) return false;
  const terms = [spec.dish, ...(spec.otherNames || [])]
    .map((t) => cleanDishName(t))
    .filter(Boolean);
  for (const term of terms) {
    for (const f of forms) {
      if (term === f || (term.length >= 3 && f.includes(term)) || (f.length >= 3 && term.includes(f))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Shared dish matching used by plan swaps and logged-meal edits.
 * Matches cleaned names, simple plurals, substrings, and dishesTable aliases
 * (e.g. "paneer" -> "Paneer curry", "roti"/"rotis" -> "Chapati").
 * @param {string} itemName
 * @param {string} needle
 * @returns {boolean}
 */
export function dishMatchesNeedle(itemName, needle) {
  const cleanItem = cleanDishName(String(itemName || ""));
  const cleanNeedle = cleanDishName(String(needle || ""));
  if (!cleanItem || !cleanNeedle) return false;

  const itemForms = buildForms(cleanItem);
  const needleForms = buildForms(cleanNeedle);

  for (const it of itemForms) {
    for (const nd of needleForms) {
      if (it === nd || it.includes(nd) || (nd.length >= 3 && nd.includes(it))) {
        return true;
      }
    }
  }

  const needleSpec = findDishSpec(cleanNeedle) || findDishSpec(stripPluralSuffix(cleanNeedle));
  const itemSpec = findDishSpec(cleanItem) || findDishSpec(stripPluralSuffix(cleanItem));
  if (needleSpec && itemSpec && cleanDishName(needleSpec.dish) === cleanDishName(itemSpec.dish)) {
    return true;
  }
  if (specTermsMatchForms(needleSpec, itemForms)) return true;
  if (specTermsMatchForms(itemSpec, needleForms)) return true;
  return false;
}

function getSearchTermsForDish(itemName) {
  const lower = String(itemName || "").toLowerCase().trim();
  const terms = new Set();
  if (lower) {
    terms.add(lower);
    for (const w of lower.split(/\s+/)) {
      if (w.length >= 3) terms.add(w);
    }
  }
  const spec = findDishSpec(itemName);
  if (spec) {
    if (spec.dish) terms.add(spec.dish.toLowerCase());
    for (const alias of spec.otherNames || []) {
      const a = String(alias || "").toLowerCase().trim();
      if (a.length >= 2) terms.add(a);
    }
  }
  return [...terms].sort((a, b) => b.length - a.length);
}

function getClauseAmountMatch(itemName, transcript) {
  if (typeof transcript !== "string" || !transcript.trim()) return null;
  const clauses = transcript
    .split(CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter(Boolean);
  const terms = getSearchTermsForDish(itemName);
  if (terms.length === 0) return null;

  for (const clause of clauses) {
    const matchedTerm = terms.find((term) => {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(?:^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, "i").test(clause);
    });
    if (!matchedTerm) continue;

    const escaped = matchedTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`(^|[^a-z0-9])(${escaped})(?=$|[^a-z0-9])`, "i").exec(clause);
    if (match) {
      const termStart = match.index + match[1].length;
      const termEnd = termStart + match[2].length;
      const beforeWords = clause.slice(0, termStart).trim().split(/\s+/).filter(Boolean);
      const afterWords = clause.slice(termEnd).trim().split(/\s+/).filter(Boolean);
      const windowBefore = beforeWords.slice(-4).join(" ");
      const immediateBefore = beforeWords.slice(-3).join(" ");

      const halfMatch = HALF_SERVING_RE.exec(windowBefore);
      if (halfMatch) {
        const prefix = windowBefore.slice(0, halfMatch.index);
        if (!PRECEDING_WHOLE_NUMBER_RE.test(prefix)) {
          return { explicit: true, isHalf: true };
        }
      }
      if (EXPLICIT_AMOUNT_TOKEN_RE.test(immediateBefore)) {
        return { explicit: true, isHalf: false };
      }
      if (afterWords[0] && /^(?:\d+(?:\.\d+)?|[½¼¾])$/.test(afterWords[0])) {
        return { explicit: true, isHalf: afterWords[0] === "½" || afterWords[0] === "0.5" };
      }
      return { explicit: false, isHalf: false };
    }
  }
  return null;
}

/**
 * Return true if the clause mentioning `itemName` uses a half-serving modifier
 * ("thoda", "thoda sa", "thodi", "a little", "half", "aadha", "aadhi", etc.).
 */
export function hasHalfServingForItem(itemName, transcript) {
  const res = parseAmountForFood(String(transcript || ""), String(itemName || ""));
  return Boolean(res.explicit && res.amount === 0.5 && (!res.unit || res.unit !== "grams" && res.unit !== "ml"));
}

/**
 * Check whether the clause mentioning `itemName` in `transcript` includes
 * an explicit amount/count/size modifier. Returns null if dish is not found in transcript.
 * Example: in "2 roti and dal", Chapati -> true, Yellow Dal -> false.
 */
export function hasExplicitAmountForItem(itemName, transcript) {
  const res = parseAmountForFood(String(transcript || ""), String(itemName || ""));
  if (!res.found && !res.explicit) return null;
  return res.explicit;
}

const PRESERVED_NATURAL_UNITS = new Set([
  "packet",
  "small_packet",
  "bottle",
  "can",
  "ml",
  "slice",
  "bar",
  "scoop",
  "plate",
  "bowl"
]);

/**
 * Enforce portion rules using the shared pure `data/amountParser.js`:
 * - The person's typed number ALWAYS wins over model counts, quantities, grams, or category rules.
 * - "thoda", "thoda sa", "thodi", "a little", "half", "aadha" -> 0.5 serving.
 * - Any food mentioned without an explicit amount defaults to 1 normal serving in its table unit
 *   (or 6 pieces for momos when name says momo/dumpling).
 * - Model's `explicitAmount === false` is NEVER trusted to reset a typed number.
 */
export function normalizeUnquantifiedMealItems(items, transcript = "") {
  if (!Array.isArray(items)) return [];
  const hasTranscript = typeof transcript === "string" && transcript.trim().length > 0;
  const parsedList = hasTranscript
    ? parseAmountsFromText(
        transcript,
        items.map((raw) => String(raw?.item || raw?.dish || raw?.name || "").trim())
      )
    : items.map(() => null);

  return items.map((raw, idx) => {
    if (!raw || typeof raw !== "object") return raw;
    const name = String(raw.item || raw.dish || raw.name || "").trim();
    const parsed = parsedList[idx];

    if (hasTranscript && name) {
      const rawUnitLower = typeof raw.unit === "string" ? raw.unit.toLowerCase().trim() : "";
      if (
        rawUnitLower === "grams" &&
        typeof raw.grams === "number" &&
        Number.isFinite(raw.grams) &&
        raw.grams > 0 &&
        (!parsed || !parsed.explicit)
      ) {
        const roundedG = Math.round(raw.grams);
        const out = {
          ...raw,
          item: name,
          dish: name,
          unit: "grams",
          grams: roundedG,
          quantity: roundedG
        };
        delete out.explicitAmount;
        return out;
      }
      const applied = applyParsedAmountToItem(raw, parsed, { transcript });
      const out = {
        ...raw,
        ...applied,
        item: name,
        dish: name,
      };
      delete out.explicitAmount;
      const computeQty = out.unit === "grams" || out.unit === "ml" ? out.grams : out.quantity;
      const computed =
        out.unit === "grams" || out.unit === "ml"
          ? null
          : computeDishNutrition(name, computeQty, out.unit, raw.per100g || null);
      if (computed?.per100g) {
        out.kcal = computed.kcal;
        out.protein = computed.protein;
        out.carbs = computed.carbs;
        out.fat = computed.fat;
        out.per100g = computed.per100g;
      } else if (raw.per100g && typeof raw.per100g.kcal === "number" && typeof out.grams === "number" && out.grams > 0) {
        const factor = out.grams / 100;
        out.kcal = Math.round(factor * (Number(raw.per100g.kcal) || 0));
        out.protein = round1(factor * (Number(raw.per100g.protein) || 0));
        out.carbs = round1(factor * (Number(raw.per100g.carbs) || 0));
        out.fat = round1(factor * (Number(raw.per100g.fat) || 0));
      }
      return out;
    }

    const rawUnit = typeof raw.unit === "string" ? raw.unit.toLowerCase().trim() : "";
    const isProtectedNatural =
      (PRESERVED_NATURAL_UNITS.has(rawUnit) && (rawUnit !== "plate" || isPlateUnitDish(name))) ||
      (rawUnit === "pieces" && (raw.isPackaged || raw.form === "fruit" || raw.form === "packaged" || raw.form === "restaurant_dish"));
    if (isProtectedNatural) {
      const out = { ...raw };
      delete out.explicitAmount;
      if (out.quantity === undefined && out.count === undefined) {
        out.quantity = 1;
        out.count = 1;
      }
      return out;
    }
    if (rawUnit === "plate" && !isPlateUnitDish(name)) {
      const out = { ...normalizeItemUnitAndAmount(raw, { isMealItem: true }).item };
      delete out.explicitAmount;
      return out;
    }
    const spec = lookupDishPortion(name);
    const resolvedUnit = spec?.unit || rawUnit || "katori";
    const isCountable = resolvedUnit === "pieces" || resolvedUnit === "slice";
    const isHalf = isHalfServingPhrase(raw.amountText || "");

    if (isHalf) {
      const halfGrams = getHalfServingGrams(name, resolvedUnit);
      const computed = computeDishNutrition(name, HALF_SERVING_MULTIPLIER, resolvedUnit, raw.per100g || null);
      const out = {
        ...raw,
        item: name,
        dish: name,
        unit: resolvedUnit,
        quantity: HALF_SERVING_MULTIPLIER,
        count: 1,
        grams: Math.round(halfGrams)
      };
      delete out.explicitAmount;
      if (computed.per100g) {
        out.kcal = computed.kcal;
        out.protein = computed.protein;
        out.carbs = computed.carbs;
        out.fat = computed.fat;
        out.per100g = computed.per100g;
      }
      return out;
    }

    const out = { ...raw };
    delete out.explicitAmount;
    if (!out.unit && spec?.unit) {
      out.unit = spec.unit;
    }
    if (out.quantity === undefined && out.count === undefined) {
      if (resolvedUnit === "grams" && typeof raw.grams === "number" && Number.isFinite(raw.grams) && raw.grams > 0) {
        out.quantity = Math.round(raw.grams);
      } else {
        out.quantity = 1;
        if (isCountable) out.count = 1;
      }
    }
    return out;
  });
}

const OPEN_PAGE_PATTERNS = [
  { page: "week", re: /^(?:please\s+)?(?:show|open|view|see|go\s+to)\s+(?:my\s+|this\s+)?(?:week|progress|stats)\b|^my\s+week$|^this\s+week$|^week\s+view$|^your\s+progress$/i },
  { page: "report", re: /^(?:please\s+)?(?:show|open|view|see|go\s+to|share)\s+(?:my\s+)?(?:mess\s+)?report(?:\s+card)?\b|^report\s+card$/i },
  { page: "menu-upload", re: /^(?:please\s+)?(?:upload|replace|scan|add|new)\s+(?:the\s+|my\s+)?(?:mess\s+)?menu\b|^menu\s+upload$/i },
  { page: "menu", re: /^(?:please\s+)?(?:show|open|view|see|go\s+to)\s+(?:the\s+|my\s+)?(?:mess\s+)?menu\b|^mess\s+menu$/i },
  { page: "allergies", re: /^(?:please\s+)?(?:show|open|view|see|go\s+to)\s+(?:my\s+)?(?:allergies|dislikes)(?:\s+and\s+dislikes)?\b/i },
  { page: "favourites", re: /^(?:please\s+)?(?:show|open|view|see|go\s+to)\s+(?:my\s+)?(?:favourites|favorites|saved\s+meals)\b/i },
  { page: "canteen", re: /^(?:please\s+)?(?:show|open|view|see|go\s+to)\s+(?:the\s+|my\s+)?canteen(?:\s+prices|\s+menu|\s+board)?\b/i },
  { page: "sources", re: /^(?:please\s+)?(?:show|open|view|see)\s+(?:the\s+)?(?:sources|data\s+sources)\b|where\s+do\s+(?:the\s+)?numbers\s+come\s+from/i },
  { page: "account", re: /^(?:please\s+)?(?:show|open|view|see|go\s+to)\s+(?:my\s+)?account\b/i },
  { page: "wipe", re: /^(?:please\s+)?(?:open|show|go\s+to)\s+(?:the\s+)?wipe(?:\s+data)?\s+page\b/i },
  { page: "camera", re: /^(?:please\s+)?(?:open|launch|start)\s+(?:the\s+)?camera\b|^take\s+a\s+photo$|^scan\s+(?:my\s+)?plate$/i },
  { page: "tray", re: /^(?:please\s+)?(?:show|open|view)\s+(?:the\s+|my\s+)?(?:3d\s+)?tray\b/i },
  { page: "you", re: /^(?:please\s+)?(?:show|open|view|see|go\s+to)\s+(?:my\s+)?(?:profile|targets|you(?:\s+page)?)\b/i },
  { page: "more", re: /^(?:please\s+)?(?:show|open|view|see|go\s+to)\s+(?:the\s+)?(?:more|settings)(?:\s+page)?\b/i },
  { page: "day", re: /^(?:please\s+)?(?:show|open|view|see|go\s+to)\s+(?:this\s+|the\s+)?day(?:\s+view)?\b|^(?:breakfast|lunch|snacks?|dinner)\s+on\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/i },
  { page: "home", re: /^(?:please\s+)?(?:go\s+to|go|open|show|back\s+to)\s+(?:the\s+)?home(?:\s+page)?\b/i },
  { page: "ask", re: /^(?:please\s+)?(?:open|show)\s+(?:the\s+)?(?:ask|command(?:\s+bar)?)\b/i }
];

/**
 * Detect natural English navigation phrases and map to a canonical page ID.
 * Returns null if the sentence is not a page-navigation command.
 * @param {string} text
 * @returns {string | null}
 */
export function detectOpenPageIntent(text) {
  const cleaned = String(text || "").replace(/[.!?]+$/g, "").trim();
  if (!cleaned || cleaned.length > 64) return null;
  for (const entry of OPEN_PAGE_PATTERNS) {
    if (entry.re.test(cleaned)) {
      return entry.page;
    }
  }
  return null;
}

const CUP_DRINK_RE = /\b(tea|chai|coffee|milk|black\s+tea|black\s+coffee|filter\s+coffee)\b/i;
const GLASS_DRINK_RE = /\b(lassi|buttermilk|chaas|chaach|mattha|shake|milkshake|juice|lemonade|nimbu\s+pani|shikanji|cold\s+coffee|sharbat|smoothie|soda|cola)\b/i;
const KATORI_FOOD_RE =
  /\b(dal|daal|sambh?ar|rasam|kadhi|curry|gravy|sab[zj]i|bhaji|masala|korma|makhani|bhurji|chole|chhole|chana|rajma|lobia|paneer|kofta|palak|gobh?i|bhindi|baingan|aloo|matar|curd|dahi|raita|yogh?urt|kheer|halwa|payasam|rice|chawal|pulao|biryani|khichdi|poha|upma|daliya|dalia|porridge|sprouts|salad|custard)\b/i;
const COUNTABLE_ITEM_RE =
  /\b(chapat+i|roti|phulka|fulka|parath?a|thepla|bhakri|poori|puri|bhatur[ae]|naan|kulcha|idli|vada|dosa|uttapam|samosa|kachori|pakor[ae]|pakoda|bonda|cutlet|tikki|roll|sandwich|momo|momos|papad|pav|bun|toast|slice|biscuit|omelet+e?|eggs?|anda|bananas?|kela|apples?|seb|oranges?|gulab\s+jamun|rasgulla|jalebi|lad+oo|laddu|barfi|peda)s?\b/i;

const DELETE_VERB_RE =
  /\b(delete|remove|cancel|drop|clear|hata|hatao|hatado|hatana|nikal|nikalo|mita|mitao|delete\s+kar|delete\s+kardo|delete\s+karo)\b/i;
const SWAP_ENGLISH_RE =
  /\b(?:swap|replace|change|switch)\s+(.+?)\s+(?:for|with|to|by|instead\s+of)\s+(.+)$/i;
const SWAP_HINGLISH_RE =
  /^(.+?)\s+(?:ki\s+jagah|ke\s+badle|ke\s+jagah)\s+(.+)$/i;

function stripLeadingAbout(text) {
  return String(text || "").replace(/^about\s+/i, "").trim();
}

function getItemDisplayName(item) {
  if (!item || typeof item !== "object") return "";
  return String(item.item || item.dish || item.name || "").trim();
}

function getWholeCount(item) {
  const grams = typeof item.grams === "number" && Number.isFinite(item.grams) ? item.grams : null;
  const spec = !item.gramsPerPiece ? lookupDishPortion(getItemDisplayName(item)) : null;
  const gpp =
    typeof item.gramsPerPiece === "number" && Number.isFinite(item.gramsPerPiece) && item.gramsPerPiece > 0
      ? item.gramsPerPiece
      : spec?.gramsPerUnit > 0
        ? spec.gramsPerUnit
        : null;

  if (grams !== null && gpp !== null) {
    if (grams <= 0) return 0;
    return Math.max(1, Math.round(grams / gpp));
  }
  if (typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0) {
    return Math.round(item.count);
  }
  if (typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0) {
    return Math.max(1, Math.round(item.quantity));
  }
  return 1;
}

/**
 * Concise portion formatting matching the steel-thali UI:
 * - Countable items: "3", "2", "1" (or "take 2" / "take 1" when isSuggestion is true)
 * - Drinks: "1 cup", "1½ cups", "1 glass"
 * - Katori foods: "½ katori", "1 katori", "1½ katori", "2 katori"
 * - Fallback: formatPortionAmount(item) stripped of leading "about "
 * @param {object} item
 * @returns {string}
 */
export function formatCleanPortion(item) {
  if (!item || typeof item !== "object") return "";
  const name = getItemDisplayName(item);
  const isSuggestion = Boolean(item.isSuggestion);
  const prefix = isSuggestion ? "take " : "";
  const unit = typeof item.unit === "string" ? item.unit.toLowerCase() : "";
  const shouldUseNatural =
    (PRESERVED_NATURAL_UNITS.has(unit) && (unit !== "plate" || isPlateUnitDish(name))) ||
    item.isPackaged === true ||
    item.form === "packaged" ||
    item.form === "drink" ||
    item.form === "fruit" ||
    item.form === "restaurant_dish" ||
    item.category === "pizza" ||
    item.category === "momo";
  if (!isSuggestion && shouldUseNatural) {
    const natural = formatNaturalPortion(item, { nbsp: true });
    if (natural) return natural;
  }
  const qty =
    typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0
      ? item.quantity
      : null;
  const grams =
    typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams >= 0
      ? item.grams
      : null;

  const isExplicitCurry = /\b(curry|gravy|sab[zj]i|masala)\b/i.test(name);
  const isCountable =
    unit === "pieces" ||
    unit === "piece" ||
    unit === "slice" ||
    unit === "slices" ||
    (!unit &&
      ((COUNTABLE_ITEM_RE.test(name) && !isExplicitCurry) ||
        classifyPortionType({ ...item, item: name }) === "countable"));

  if (isCountable) {
    if (qty !== null && !Number.isInteger(qty) && qty > 0) {
      return `${prefix}${formatFractionNumber(qty)}`;
    }
    if (qty !== null && Math.abs(qty - 0.5) < 0.05) {
      return `${prefix}\u00BD`;
    }
    const count = getWholeCount(item);
    return `${prefix}${count}`;
  }

  // Drinks: distinguish cup vs glass
  if (unit === "cup" || unit === "cups" || (!unit && CUP_DRINK_RE.test(name) && !GLASS_DRINK_RE.test(name))) {
    const ratio =
      qty !== null
        ? Math.max(0.5, Math.round(qty * 2) / 2)
        : grams !== null && grams > 0
          ? Math.max(0.5, Math.round((grams / CUP_GRAMS) * 2) / 2)
          : 1;
    const label = formatNumberUnit(formatFractionNumber(ratio), ratio <= 1 ? "cup" : "cups");
    return `${prefix}${label}`;
  }

  if (unit === "glass" || unit === "glasses" || (!unit && GLASS_DRINK_RE.test(name))) {
    const ratio =
      qty !== null
        ? Math.max(0.5, Math.round(qty * 2) / 2)
        : grams !== null && grams > 0
          ? Math.max(0.5, Math.round((grams / GLASS_GRAMS) * 2) / 2)
          : 1;
    const label = formatNumberUnit(formatFractionNumber(ratio), ratio <= 1 ? "glass" : "glasses");
    return `${prefix}${label}`;
  }

  // Katori foods
  if (unit === "katori" || (!unit && (KATORI_FOOD_RE.test(name) || classifyPortionType({ ...item, item: name }) === "katori"))) {
    if (grams === 0 && qty === null) return formatNumberUnit(0, "katori");
    if (qty !== null) {
      const ratio = Math.max(0.5, Math.round(qty * 2) / 2);
      return `${prefix}${formatNumberUnit(formatFractionNumber(ratio), "katori")}`;
    }
    if (grams !== null && grams > 0) {
      const ratio = Math.max(0.5, Math.round((grams / KATORI_GRAMS) * 2) / 2);
      return `${prefix}${formatNumberUnit(formatFractionNumber(ratio), "katori")}`;
    }
    return `${prefix}${formatNumberUnit(1, "katori")}`;
  }

  // Condiments: tablespoons
  if (unit === "tablespoon" || unit === "tbsp" || unit === "tablespoons") {
    const ratio =
      qty !== null
        ? Math.max(0.5, Math.round(qty * 2) / 2)
        : grams !== null && grams > 0
          ? Math.max(0.5, Math.round((grams / TBSP_GRAMS) * 2) / 2)
          : 1;
    const label = formatNumberUnit(formatFractionNumber(ratio), "tbsp");
    return `${prefix}${label}`;
  }

  // Handful snacks (e.g. Fryums)
  if (unit === "handful" || unit === "handfuls") {
    const val =
      qty !== null
        ? qty
        : grams !== null && grams > 0
          ? grams / HANDFUL_GRAMS
          : 1;
    const count = Math.max(1, Math.round(val));
    const label = formatNumberUnit(count, count === 1 ? "handful" : "handfuls");
    return `${prefix}${label}`;
  }

  // Gram-measured foods (e.g. Salad 120 g, or unknown dish with unit: null and grams > 0)
  if (unit === "grams" || unit === "gram" || unit === "g" || (!unit && grams !== null && grams > 0 && classifyPortionType({ ...item, item: name }) === "grams")) {
    const gramVal = grams !== null && grams > 0 ? grams : qty !== null ? qty : 0;
    if (gramVal > 0) {
      return `${prefix}${formatNumberUnit(Math.max(1, Math.round(gramVal)), "g")}`;
    }
  }

  const rawFormatted = stripLeadingAbout(formatPortionAmount({ ...item, item: name }));
  return rawFormatted.replace(/(\d(?:[.,½¼¾\d]*))\s+(katori|cups?|glass(?:es)?|tbsp|tablespoons?|handfuls?|slices?|g|grams?|ml)\b/gi, "$1\u00A0$2");
}

export function detectMealType(text) {
  const raw = String(text || "");
  const lower = raw.toLowerCase();
  if (/(?:shaam\s+k[aei]\s+nasht[ae]|शाम\s+क[ेा]\s+नाश्त[ाे])/.test(lower)) return "snacks";
  if (/(?:\b(?:breakfast|nashta|nashte|nasta|subah\s+ka)\b|नाश्त[ाे]|सुबह|ब्रेकफास्ट)/.test(lower)) return "breakfast";
  if (/(?:\b(?:lunch|dopahar|dopahar\s+ka|afternoon\s+meal)\b|दोपहर|लंच)/.test(lower)) return "lunch";
  if (/(?:\b(?:snacks?|shaam\s+ka|evening\s+snack|evening|teatime|tea\s+time)\b|शाम|स्नैक|चाय\s+के\s+समय)/.test(lower)) return "snacks";
  if (/(?:\b(?:dinner|raat\s+ka|raat|supper|tonight)\b|रात|डिनर)/.test(lower)) return "dinner";
  return null;
}

const SNACK_FOOD_CUE_RE = /\b(samosa|kachori|pakor[ae]|pakoda|chai|tea|coffee|biscuit|puff|momo|momos|vada\s+pav|maggi|sandwich|bhel|chaat|banana|kela|chips|namkeen)\b|समोसा|चाय|बिस्किट/i;

/**
 * Infer meal slot from text first (English, Hinglish, Devanagari), then snack cues,
 * then clock hour (5–10 breakfast, 11–15 lunch, 16–19 snacks, 20–4 dinner).
 * NEVER files "samosa and chai" or an 8 PM meal under Breakfast (item 37).
 * @param {string} text
 * @param {Date | number | string} [now]
 * @returns {"breakfast" | "lunch" | "snacks" | "dinner"}
 */
export function inferContextualMealType(text, now = new Date(), dayMeals = []) {
  const explicit = detectMealType(text);
  if (explicit) return explicit;

  const lateNight = inferLateNightFoodMealType(text, now);
  if (lateNight) return lateNight;

  const d = now instanceof Date ? now : new Date(now ?? Date.now());
  const hour = Number.isNaN(d.getTime()) ? 12 : d.getHours();

  if (SNACK_FOOD_CUE_RE.test(String(text || "")) && hour >= 15 && hour <= 22) {
    return "snacks";
  }

  return getCurrentMealType(dayMeals, now);
}

/**
 * Parse exclusion phrases such as "without onion and garlic", "no paneer",
 * "bina pyaz aur lahsun" into normalized lowercase tokens.
 * @param {string} text
 * @returns {string[]}
 */
export function parseExclusionFilter(text) {
  const raw = String(text || "").toLowerCase();
  const out = [];
  const seen = new Set();
  const push = (token) => {
    const clean = String(token || "").trim().toLowerCase();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };

  if (/\b(?:without|no|bina|avoid|skip)\b[^.,;]*\b(?:onion|onions|pyaz|pyaaz)\b|बिना\s*प्याज/.test(raw)) {
    push("onion");
  }
  if (/\b(?:without|no|bina|avoid|skip)\b[^.,;]*\b(?:garlic|lahsun|lehsun)\b|बिना\s*लहसुन/.test(raw)) {
    push("garlic");
  }

  const re = /\b(?:without|no|bina|avoid)\s+([a-z]+)(?:\s+(?:and|aur)\s+([a-z]+))?/gi;
  let m;
  while ((m = re.exec(raw)) !== null) {
    const candidates = [m[1], m[2]].filter(Boolean);
    for (const c of candidates) {
      if (["onion", "onions", "pyaz", "pyaaz"].includes(c)) push("onion");
      else if (["garlic", "lahsun", "lehsun"].includes(c)) push("garlic");
      else if (!["the", "a", "an", "any", "my", "this", "that", "more", "food", "meal"].includes(c)) {
        push(c);
      }
    }
  }
  return out;
}

/**
 * Resolve a weekday name ("wednesday") against todayKey (YYYY-MM-DD).
 * Picks the most recent past occurrence (including today) when `preferPast` is true,
 * otherwise the upcoming occurrence (including today).
 * @param {string} weekdayName
 * @param {string} todayKey
 * @param {boolean} [preferPast=false]
 * @returns {string | null}
 */
export function resolveWeekdayToDayKey(weekdayName, todayKey, preferPast = false) {
  const idx = WEEKDAY_NAMES_LOWER.indexOf(String(weekdayName || "").trim().toLowerCase());
  if (idx === -1 || !todayKey) return null;
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayKey);
  if (!parts) return null;
  const dt = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), 12, 0, 0);
  const todayIdx = dt.getDay();
  let delta = idx - todayIdx;
  if (preferPast) {
    if (delta > 0) delta -= 7;
  } else if (delta < 0) {
    delta += 7;
  }
  return shiftDayKey(todayKey, delta);
}

export function detectDayToken(text) {
  return detectDay(String(text || ""));
}

export function detectDay(text, todayKey = getLogicalDayKey(new Date())) {
  const mention = extractExplicitDayFromText(String(text || ""), todayKey);
  return mention ? mention.token : null;
}

function cleanSwapFragment(raw) {
  let s = String(raw || "").trim();
  let prev;
  do {
    prev = s;
    // Remove leading polite, day, and meal-slot filler clauses
    s = s.replace(/^(?:please|pls|plz|hey|can you|could you)\s+/i, "");
    s = s.replace(/^(?:in|from|at|for|on)\s+(?:today'?s?|tomorrow'?s?|aaj\s+k[aei]|kal\s+k[aei]|aaj|kal)?\s*(?:breakfast|lunch|snacks?|dinner|plan|the\s+plan)?\s*/i, "");
    s = s.replace(/^(?:today'?s?|tomorrow'?s?|aaj\s+k[aei]|kal\s+k[aei]|aaj|kal)\s+/i, "");
    s = s.replace(/^(?:breakfast|lunch|snacks?|dinner|nashta|nashte|dopahar|raat\s+ka)\s+(?:mein|me|m|at|in|for|ko)?\s*/i, "");
    s = s.replace(/^(?:my|the)\s+(?:plan|meal)\s+/i, "");
    // Remove trailing day, meal-slot, and Hinglish/English polite verbs
    s = s.replace(/\s+(?:please|pls|plz|thanks|kar\s+do|kardo|kar\s+de|karo|rakh\s+do|rakho|de\s+do|dedo|chahiye|len[ae]|lena\s+hai)$/i, "");
    s = s.replace(/\s+(?:in|at|for|on|from)\s+(?:today'?s?|tomorrow'?s?|aaj\s+k[aei]|kal\s+k[aei]|aaj|kal)?\s*(?:breakfast|lunch|snacks?|dinner|plan|the\s+plan)$/i, "");
    s = s.replace(/\s+(?:today'?s?|tomorrow'?s?|aaj|kal)(?:\s+plan)?$/i, "");
    s = s.replace(/\s+(?:breakfast|lunch|snacks?|dinner)\s+(?:mein|me|m|ko)$/i, "");
    s = s.replace(/\s+(?:mein|me|ko)$/i, "");
    s = s.replace(/^[,.\s]+|[,.\s]+$/g, "");
  } while (s !== prev);
  return s.trim();
}

/**
 * Deterministic English + Hinglish voice/text command router.
 * @param {string} text
 * @returns {{
 *   intent: "delete_meal" | "swap_plan" | "log_meal",
 *   day: "today" | "tomorrow" | "yesterday" | null,
 *   mealType: "breakfast" | "lunch" | "snacks" | "dinner" | null,
 *   fromDish: string | null,
 *   toDish: string | null,
 *   transcript: string
 * }}
 */
export function parseLocalCommand(text) {
  const transcript = String(text || "").trim();
  const mealType = detectMealType(transcript);
  const day = detectDay(transcript);

  if (!transcript) {
    return {
      intent: "log_meal",
      day: null,
      mealType: null,
      fromDish: null,
      toDish: null,
      transcript: ""
    };
  }

  // Check swap first (Hinglish & English)
  const trimmedNoPunct = transcript.replace(/[.!?]+$/g, "").trim();
  const engSwap = SWAP_ENGLISH_RE.exec(trimmedNoPunct);
  if (engSwap) {
    const fromDish = cleanSwapFragment(engSwap[1]);
    const toDish = cleanSwapFragment(engSwap[2]);
    if (fromDish && toDish) {
      return {
        intent: "swap_plan",
        day,
        mealType,
        fromDish,
        toDish,
        transcript
      };
    }
  }

  const hinglishSwap = SWAP_HINGLISH_RE.exec(trimmedNoPunct);
  if (hinglishSwap) {
    const fromDish = cleanSwapFragment(hinglishSwap[1]);
    const toDish = cleanSwapFragment(hinglishSwap[2]);
    if (fromDish && toDish) {
      return {
        intent: "swap_plan",
        day,
        mealType,
        fromDish,
        toDish,
        transcript
      };
    }
  }

  // Check open_page navigation commands (e.g. "Show my week")
  const openPage = detectOpenPageIntent(trimmedNoPunct);
  if (openPage) {
    return {
      intent: "open_page",
      page: openPage,
      day: null,
      mealType: null,
      fromDish: null,
      toDish: null,
      transcript
    };
  }

  // Check delete intent (English + Hinglish)
  if (DELETE_VERB_RE.test(trimmedNoPunct)) {
    const looksLikeMealDelete =
      Boolean(mealType) ||
      Boolean(day) ||
      /\b(last|meal|entry|log|khana|plate)\b/i.test(trimmedNoPunct);
    if (looksLikeMealDelete) {
      return {
        intent: "delete_meal",
        day,
        mealType,
        fromDish: null,
        toDish: null,
        transcript
      };
    }
  }

  return {
    intent: "log_meal",
    day,
    mealType,
    fromDish: null,
    toDish: null,
    transcript
  };
}

/**
 * Normalize a macro word to canonical key ("kcal" | "protein" | "carbs" | "fat" | "all" | null).
 * @param {unknown} raw
 * @returns {"kcal" | "protein" | "carbs" | "fat" | "all" | null}
 */
export function normalizeMacroKey(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return null;
  if (s === "all" || s === "macros" || s === "macro" || s === "everything") return "all";
  if (s === "kcal" || s === "cal" || s === "cals" || s === "calorie" || s === "calories") return "kcal";
  if (s === "protein" || s === "prot") return "protein";
  if (s === "carb" || s === "carbs" || s === "carbohydrate" || s === "carbohydrates") return "carbs";
  if (s === "fat" || s === "fats") return "fat";
  return null;
}

/**
 * Parse natural English / Hinglish macro questions:
 * - "how much carbs left" -> { kind: "left", metric: "carbs", dayToken: "today" }
 * - "fat yesterday" -> { kind: "eaten", metric: "fat", dayToken: "yesterday" }
 * - "macros today" -> { kind: "eaten", metric: "all", dayToken: "today" }
 * - "aaj kitna carbs hua" -> { kind: "eaten", metric: "carbs", dayToken: "today" }
 * - "what's left" -> { kind: "left", metric: "all", dayToken: "today" }
 * - "which day had the most fat" -> { kind: "extreme_day", metric: "fat", direction: "max" }
 *
 * @param {string} text
 * @returns {object | null}
 */
export function parseMacroQuery(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const lower = raw.toLowerCase().replace(/[\u2018\u2019]/g, "'");

  // 1. Extreme day query: "which day had the most fat" / "least carbs" / "sabse zyada fat"
  const extremeRe =
    /\b(?:which\s+day|what\s+day|kis\s+din)\b[\s\S]*?\b(most|highest|max|maximum|least|lowest|min|minimum|sabse\s+zyada|sabse\s+jyada|sabse\s+kam)\b[\s\S]*?\b(calories?|kcals?|cals?|protein|carbs?|carbohydrates?|fats?)\b|\b(most|highest|least|lowest|sabse\s+zyada|sabse\s+jyada|sabse\s+kam)\s+(calories?|kcals?|cals?|protein|carbs?|carbohydrates?|fats?)\s+(?:day|kis\s+din)\b/i;
  const exMatch = extremeRe.exec(lower);
  if (exMatch) {
    const dirWord = (exMatch[1] || exMatch[3] || "").toLowerCase();
    const metricWord = (exMatch[2] || exMatch[4] || "").toLowerCase();
    const metric = normalizeMacroKey(metricWord);
    if (metric && metric !== "all") {
      const isMin = /\b(least|lowest|min|minimum|kam)\b/i.test(dirWord);
      return {
        kind: "extreme_day",
        metric,
        direction: isMin ? "min" : "max"
      };
    }
  }

  // Detect day token for day-scoped queries
  const dayToken =
    /\b(yesterday|beeta\s+kal)\b|बीता\s*कल/.test(lower)
      ? "yesterday"
      : /\b(tomorrow)\b/.test(lower)
        ? "tomorrow"
        : /\b(today|aaj|tonight)\b|आज/.test(lower)
          ? "today"
          : detectDayToken(raw) || "today";

  // 2. "macros today" / "today's macros" / "aaj ke macros" / "macros yesterday"
  if (/\bmacros?\b/.test(lower)) {
    const isLeft = /\b(left|remaining|bach[ae]|baki|baaki)\b/.test(lower);
    return {
      kind: isLeft ? "left" : "eaten",
      metric: "all",
      dayToken
    };
  }

  // 3. Detect explicit macro word(s) in canonical order
  const hasKcal = /\b(calories?|kcals?|cals?)\b/.test(lower);
  const hasProtein = /\b(protein|prot)\b/.test(lower);
  const hasCarbs = /\b(carbs?|carbohydrates?)\b/.test(lower);
  const hasFat = /\b(fats?)\b/.test(lower);
  const metrics = [];
  if (hasKcal) metrics.push("kcal");
  if (hasProtein) metrics.push("protein");
  if (hasCarbs) metrics.push("carbs");
  if (hasFat) metrics.push("fat");
  const count = metrics.length;

  const isLeft = /\b(left|remaining|bach[ae]|bachi|baki|baaki)\b/.test(lower);
  const isEaten = /\b(hua|hui|hue|had|ate|eaten|logged|khaya|khai|tha|thi|the|total|intake|consumed|kitn[aei])\b/.test(lower);

  if (count === 0) {
    if (/\b(what(?:'s|\s+is|\s+are)?\s+left|how\s+much\s+(?:is\s+)?left|kitna\s+bach[ae]|kitna\s+baki)\b/.test(lower)) {
      return { kind: "left", metric: "all", dayToken };
    }
    if (/\b(what(?:'s|\s+is)?\s+(?:my\s+)?total|how\s+much\s+(?:have\s+i|did\s+i)\s+(?:eaten|logged|had))\b/.test(lower)) {
      return { kind: "eaten", metric: "all", dayToken };
    }
    return null;
  }

  const metric = count === 1 ? metrics[0] : "all";
  const metricsExtra = count >= 2 && count <= 3 ? { metrics } : {};

  if (isLeft) {
    return { kind: "left", metric, ...metricsExtra, dayToken };
  }
  if (isEaten || dayToken === "yesterday" || dayToken === "today") {
    return { kind: "eaten", metric, ...metricsExtra, dayToken };
  }
  return null;
}

/**
 * Detect dietary/macro plan constraints from natural text:
 * - "plan dinner with less fat" -> "low_fat"
 * - "high carb breakfast before exam" -> "high_carb"
 * - "plan tomorrow with more protein" -> "high_protein"
 * - "low carb dinner" -> "low_carb"
 * - "light dinner" -> "light"
 * @param {string} text
 * @returns {"low_fat" | "high_carb" | "high_protein" | "low_carb" | "light" | null}
 */
export function parsePlanStyleConstraint(text) {
  const lower = String(text || "").toLowerCase();
  if (!lower) return null;
  if (/\b(less\s+fat|low[\s-]+fat|lower[\s-]+fat|kam\s+fat|reduce\s+fat|without\s+much\s+fat|light\s+on\s+fat|less\s+oil|less\s+oily|kam\s+tel)\b/.test(lower)) {
    return "low_fat";
  }
  if (/\b(high[\s-]+carbs?|more\s+carbs?|extra\s+carbs?|zyada\s+carbs?|jyada\s+carbs?|carb[\s-]+load|before\s+(?:my\s+|an?\s+)?exam)\b/.test(lower)) {
    return "high_carb";
  }
  if (/\b(high[\s-]+protein|more\s+protein|extra\s+protein|zyada\s+protein|jyada\s+protein)\b/.test(lower)) {
    return "high_protein";
  }
  if (/\b(low[\s-]+carbs?|less\s+carbs?|lower[\s-]+carbs?|kam\s+carbs?)\b/.test(lower)) {
    return "low_carb";
  }
  if (/\b(light|lighter|halka|halki)\b/.test(lower)) {
    return "light";
  }
  return null;
}

function getMealDayKey(meal) {
  if (!meal || typeof meal !== "object") return "";
  if (typeof meal.dayKey === "string" && meal.dayKey.trim()) return meal.dayKey.trim();
  if (typeof meal.timestamp === "number" && Number.isFinite(meal.timestamp)) {
    return getLogicalDayKey(meal.timestamp);
  }
  return "";
}

/**
 * Find ALL logged meals matching day and optional mealType, sorted newest first.
 * Returns empty array if day === "tomorrow" (cannot delete tomorrow's logged meal).
 * @param {{ meals?: Array<object>, todayKey: string, day?: string | null, mealType?: string | null }} params
 * @returns {Array<object>}
 */
export function findMealsToDelete({ meals = [], todayKey, day = "today", mealType = null } = {}) {
  if (day === "tomorrow") return [];
  if (!Array.isArray(meals) || meals.length === 0 || !todayKey) return [];

  const targetDayKey =
    typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)
      ? day
      : day === "yesterday"
        ? shiftDayKey(todayKey, -1)
        : todayKey;
  if (targetDayKey > todayKey) return [];

  const candidates = meals
    .map((meal, index) => ({ meal, index }))
    .filter(({ meal }) => {
      if (!meal || typeof meal !== "object") return false;
      if (getMealDayKey(meal) !== targetDayKey) return false;
      if (mealType && meal.mealType !== mealType) return false;
      return true;
    });

  candidates.sort((a, b) => {
    const ta = typeof a.meal.timestamp === "number" ? a.meal.timestamp : 0;
    const tb = typeof b.meal.timestamp === "number" ? b.meal.timestamp : 0;
    if (tb !== ta) return tb - ta;
    return b.index - a.index;
  });

  return candidates.map((c) => c.meal);
}

/**
 * Find the newest logged meal matching day and optional mealType.
 * Returns null if day === "tomorrow" (cannot delete tomorrow's logged meal).
 * @param {{ meals?: Array<object>, todayKey: string, day?: string | null, mealType?: string | null }} params
 * @returns {object | null}
 */
export function findMealToDelete({ meals = [], todayKey, day = "today", mealType = null } = {}) {
  const matches = findMealsToDelete({ meals, todayKey, day, mealType });
  return matches.length > 0 ? matches[0] : null;
}

function computePlanSlotTotals(items) {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  for (const item of items || []) {
    if (!item) continue;
    kcal += Number(item.kcal) || 0;
    protein += Number(item.protein) || 0;
    carbs += Number(item.carbs) || 0;
    fat += Number(item.fat) || 0;
  }
  return {
    kcal: Math.round(kcal),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat)
  };
}

function capitalizeDishLabel(name) {
  return formatDishName(name);
}

const WEEKDAY_NAMES_LOWER = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function getMenuDishesForDayKey(menu, dayKey, { diet = "nonveg", allergies = [], dislikes = [], canteen = null } = {}) {
  if (!menu || !Array.isArray(menu.days) || !dayKey) return null;
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!parts) return null;
  const dt = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), 12, 0, 0);
  const weekday = WEEKDAY_NAMES_LOWER[dt.getDay()];
  const dayEntry = menu.days.find((d) => {
    const dName = String(d?.day || d?.weekday || d?.name || "").trim().toLowerCase();
    return dName === weekday || d?.dateKey === dayKey;
  });
  if (!dayEntry || !dayEntry.meals) return null;

  const allDishes = [];
  const allowedDishes = [];
  const seenAll = new Set();
  const seenAllowed = new Set();

  for (const slot of MEAL_TYPES) {
    const entries = Array.isArray(dayEntry.meals[slot]) ? dayEntry.meals[slot] : [];
    for (const entry of entries) {
      const rawName = typeof entry === "string" ? entry : entry?.dish || entry?.name || "";
      const clean = cleanDishName(rawName);
      if (!rawName || !clean) continue;
      if (!seenAll.has(clean)) {
        seenAll.add(clean);
        allDishes.push(rawName.trim());
      }
      const entryType = typeof entry === "object" && entry ? entry.type : null;
      if (
        !seenAllowed.has(clean) &&
        isDishAllowedForPreferences(rawName, { diet, allergies, dislikes, dishType: entryType }) &&
        isDishAllowedForDiet(rawName, diet, { menu, canteen })
      ) {
        seenAllowed.add(clean);
        allowedDishes.push(rawName.trim());
      }
    }
  }

  return allDishes.length > 0 ? { allDishes, allowedDishes } : null;
}

/**
 * Resolve a plan swap deterministically, enforcing menu membership (when menu is provided),
 * allergy, dislike, and diet filters. Never mutates the input plansByDate or plan object.
 */
export function resolvePlanSwap({
  plansByDate = {},
  todayKey,
  tomorrowKey,
  menu = null,
  canteen = null,
  diet = "nonveg",
  allergies = [],
  dislikes = [],
  fromDish,
  toDish,
  day = "tomorrow",
  mealType = null,
  resolvedFood = null,
  requireMenuMatch = true
} = {}) {
  const safeFrom = String(fromDish || "").trim();
  const safeTo = String(toDish || "").trim();
  if (!safeFrom || !safeTo) {
    return { ok: false, reason: "Tell me which dish to swap and what to swap it for." };
  }

  const targetDayKey =
    typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)
      ? day
      : day === "today"
        ? todayKey
        : tomorrowKey || (todayKey ? shiftDayKey(todayKey, 1) : "");
  const dayLabel =
    targetDayKey === todayKey
      ? "today's"
      : targetDayKey === (tomorrowKey || (todayKey ? shiftDayKey(todayKey, 1) : ""))
        ? "tomorrow's"
        : targetDayKey
          ? `${getWeekdayName(targetDayKey).charAt(0).toUpperCase()}${getWeekdayName(targetDayKey).slice(1)}'s`
          : "tomorrow's";

  const plan = plansByDate && targetDayKey ? plansByDate[targetDayKey] : null;
  if (!plan || !plan.meals) {
    return {
      ok: false,
      missing: "plan",
      targetDayKey,
      dayLabel,
      reason: `No plan saved for ${dayLabel.replace(/'s$/, "")} yet.`
    };
  }

  const cleanedFrom = cleanDishName(safeFrom);
  if (!cleanedFrom) {
    return { ok: false, reason: `Couldn't understand "${safeFrom}".` };
  }

  const findMatchIndex = (list) => {
    const exactIdx = list.findIndex((item) => {
      const name = cleanDishName(item?.dish || item?.name || "");
      return name === cleanedFrom;
    });
    if (exactIdx !== -1) return exactIdx;
    return list.findIndex((item) => dishMatchesNeedle(item?.dish || item?.name || "", safeFrom));
  };

  let foundSlot = null;
  let foundIndex = -1;

  if (mealType && MEAL_TYPES.includes(mealType)) {
    const list = Array.isArray(plan.meals[mealType]) ? plan.meals[mealType] : [];
    const idx = findMatchIndex(list);
    if (idx !== -1) {
      foundSlot = mealType;
      foundIndex = idx;
    } else {
      const planDishes = list
        .map((it) => String(it?.dish || it?.name || "").trim())
        .filter(Boolean);
      return {
        ok: false,
        missing: "fromDish",
        mealType,
        planDishes,
        reason: `${formatDishName(safeFrom)} isn't in ${dayLabel} ${mealType} plan.`
      };
    }
  } else {
    const matches = [];
    for (const slot of MEAL_TYPES) {
      const list = Array.isArray(plan.meals[slot]) ? plan.meals[slot] : [];
      const idx = findMatchIndex(list);
      if (idx !== -1) {
        matches.push({ slot, index: idx, item: list[idx] });
      }
    }

    if (matches.length === 1) {
      foundSlot = matches[0].slot;
      foundIndex = matches[0].index;
    } else if (matches.length >= 2) {
      return {
        ok: false,
        ambiguous: "mealType",
        targetDayKey,
        dayLabel,
        matchingMeals: matches.map((m) => ({
          mealType: m.slot,
          dish: String(m.item?.dish || m.item?.name || "").trim()
        })),
        reason: `${formatDishName(safeFrom)} is in more than one meal on ${dayLabel} plan. Which meal?`
      };
    } else {
      const planDishEntries = [];
      const planDishes = [];
      const seen = new Set();
      for (const slot of MEAL_TYPES) {
        const list = Array.isArray(plan.meals[slot]) ? plan.meals[slot] : [];
        for (const it of list) {
          const dish = String(it?.dish || it?.name || "").trim();
          if (!dish) continue;
          planDishEntries.push({ dish, mealType: slot });
          const key = cleanDishName(dish);
          if (key && !seen.has(key)) {
            seen.add(key);
            planDishes.push(dish);
          }
        }
      }
      return {
        ok: false,
        missing: "fromDish",
        mealType: null,
        targetDayKey,
        dayLabel,
        planDishes,
        planDishEntries,
        reason: `${formatDishName(safeFrom)} isn't on ${dayLabel} plan.`
      };
    }
  }

  // Enforce day menu membership when menu is provided and has dishes for that day
  const resolvedIsVague = resolvedFood?.allergensKnown === false;
  const candidateName = resolvedIsVague ? safeTo : (resolvedFood?.dish || safeTo);
  if (requireMenuMatch && menu) {
    const dayMenu = getMenuDishesForDayKey(menu, targetDayKey, { diet, allergies, dislikes, canteen });
    if (dayMenu) {
      const onMenu = dayMenu.allDishes.some(
        (dishName) => dishMatchesNeedle(dishName, candidateName) || dishMatchesNeedle(dishName, safeTo)
      );
      if (!onMenu) {
        return {
          ok: false,
          missing: "toDish",
          mealType: foundSlot,
          menuDishes: dayMenu.allowedDishes.slice(0, 6),
          reason: `${formatDishName(safeTo)} isn't on ${dayLabel} menu.`
        };
      }
    }
  }

  // Enforce dislikes and allergies (check both safeTo and candidateName so vagueness is never erased)
  if (matchesUserDislike(candidateName, dislikes) || matchesUserDislike(safeTo, dislikes)) {
    return { ok: false, reason: `${capitalizeDishLabel(safeTo)} is on your dislike list.` };
  }

  const rawAllergenInfo = getDishAllergenInfo(safeTo, allergies);
  const candidateAllergenInfo = getDishAllergenInfo(candidateName, allergies);
  const hasAllergies = Array.isArray(allergies) && allergies.length > 0;
  const allergenInfo =
    rawAllergenInfo.matchedAllergens.length > 0 || rawAllergenInfo.isUnknownIngredients
      ? rawAllergenInfo
      : candidateAllergenInfo;
  if (
    matchesUserAllergyOrDislike(safeTo, allergies, dislikes) ||
    matchesUserAllergyOrDislike(candidateName, allergies, dislikes) ||
    (hasAllergies && resolvedIsVague) ||
    (hasAllergies &&
      Array.isArray(resolvedFood?.allergens) &&
      resolvedFood.allergens.some((a) => allergies.includes(a)))
  ) {
    const matched = allergenInfo.matchedAllergens?.[0];
    const reason = matched
      ? `${formatAllergenDishesLabel(matched)} are on your allergy list.`
      : allergenInfo.badgeText
        ? `${capitalizeDishLabel(safeTo)}: ${allergenInfo.badgeText}.`
        : hasAllergies && resolvedIsVague
          ? `${capitalizeDishLabel(safeTo)}: Ingredients not known.`
          : `${capitalizeDishLabel(safeTo)} conflicts with your saved allergies.`;
    return { ok: false, reason };
  }

  // Enforce diet (veg rejects meat/fish/egg and vague meat/egg names; egg rejects meat/fish and vague meat/egg names)
  if (
    !isDishAllowedForDiet(safeTo, diet, { menu, canteen }) ||
    !isDishAllowedForDiet(candidateName, diet, { menu, canteen })
  ) {
    const dietLabel = diet === "veg" ? "vegetarian" : diet === "egg" ? "eggetarian" : diet;
    return {
      ok: false,
      reason: `${capitalizeDishLabel(safeTo)} does not fit your ${dietLabel} diet.`
    };
  }

  const oldItem = plan.meals[foundSlot][foundIndex];
  const oldUnit = normalizePortionUnit(oldItem.unit || "");
  const oldQty =
    typeof oldItem.quantity === "number" && Number.isFinite(oldItem.quantity) && oldItem.quantity > 0
      ? oldItem.quantity
      : 1;
  const spec = lookupDishPortion(candidateName) || lookupDishPortion(safeTo);
  const localFallback = lookupTypicalDish(candidateName) || lookupTypicalDish(safeTo);
  const fallbackPer100g =
    resolvedFood?.per100g && typeof resolvedFood.per100g.kcal === "number"
      ? { ...resolvedFood.per100g }
      : spec?.per100g
        ? { ...spec.per100g }
        : localFallback?.per100g
          ? { ...localFallback.per100g }
          : null;

  const unit = getCanonicalDishUnit(candidateName, oldUnit, { allowUserUnit: false });
  let quantity;
  let grams;
  if (unit !== oldUnit) {
    const sourceGrams =
      typeof oldItem.grams === "number" && Number.isFinite(oldItem.grams) && oldItem.grams > 0
        ? oldItem.grams
        : Math.round(oldQty * getGramsPerUnit(oldItem.dish || "", oldUnit || "katori"));
    const converted = convertGramsToUnitQty(candidateName, sourceGrams, unit);
    quantity = converted.quantity;
    grams = converted.grams;
  } else {
    quantity = oldQty;
    const computed = computeDishNutrition(candidateName, quantity, unit, fallbackPer100g);
    grams =
      typeof oldItem.grams === "number" && Number.isFinite(oldItem.grams) && oldItem.grams > 0
        ? oldItem.grams
        : computed.grams || (unit === "katori" ? round1(quantity * KATORI_GRAMS) : KATORI_GRAMS);
  }

  const per100g = fallbackPer100g || computeDishNutrition(candidateName, quantity, unit, fallbackPer100g).per100g || null;
  const specIsVague = spec?.allergensKnown === false || localFallback?.allergensKnown === false;
  const displayName = capitalizeDishLabel(
    resolvedIsVague || specIsVague
      ? safeTo
      : (resolvedFood?.dish || spec?.dish || localFallback?.dish || safeTo)
  );

  let newItem = {
    ...oldItem,
    dish: displayName,
    name: oldItem.name !== undefined ? displayName : undefined,
    quantity,
    unit,
    grams,
    per100g,
    kcal: per100g && typeof per100g.kcal === "number" ? Math.round((grams * per100g.kcal) / 100) : null,
    protein: per100g && typeof per100g.protein === "number" ? round1((grams * per100g.protein) / 100) : null,
    carbs: per100g && typeof per100g.carbs === "number" ? round1((grams * per100g.carbs) / 100) : null,
    fat: per100g && typeof per100g.fat === "number" ? round1((grams * per100g.fat) / 100) : null,
    nutritionSource: resolvedFood?.per100g
      ? resolvedFood.nutritionSource || "typical-value"
      : spec || localFallback
        ? "typical-value"
        : "unknown"
  };

  if (unit !== oldUnit) {
    newItem = clampItemToMealLimit(newItem, { isMealItem: false }).item;
  }

  if (newItem.name === undefined) {
    delete newItem.name;
  }

  const proteinDeltaG = round1((Number(newItem.protein) || 0) - (Number(oldItem.protein) || 0));
  const kcalDelta = Math.round((Number(newItem.kcal) || 0) - (Number(oldItem.kcal) || 0));

  const nextSlotItems = plan.meals[foundSlot].map((item, idx) =>
    idx === foundIndex ? newItem : item
  );
  const nextMeals = {
    ...plan.meals,
    [foundSlot]: nextSlotItems
  };
  const nextMealTotals = {
    ...(plan.mealTotals || {})
  };
  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;

  for (const slot of MEAL_TYPES) {
    const slotTotals = computePlanSlotTotals(nextMeals[slot]);
    nextMealTotals[slot] = slotTotals;
    totalKcal += slotTotals.kcal;
    totalProtein += slotTotals.protein;
    totalCarbs += slotTotals.carbs;
    totalFat += slotTotals.fat;
  }

  const updatedPlan = {
    ...plan,
    meals: nextMeals,
    mealTotals: nextMealTotals,
    totals: {
      kcal: Math.round(totalKcal),
      protein: round1(totalProtein),
      carbs: round1(totalCarbs),
      fat: round1(totalFat)
    }
  };

  return {
    ok: true,
    targetDayKey,
    dayLabel,
    mealType: foundSlot,
    oldItem,
    newItem,
    proteinDeltaG,
    kcalDelta,
    updatedPlan
  };
}
