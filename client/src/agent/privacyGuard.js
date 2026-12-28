import { formatNumberUnit } from "../lib/dishFormat.js";

/**
 * Client-side privacy guard for the command bar.
 * 1. Intercepts allergies (English + Hinglish) and body details (weight, height, age)
 *    locally BEFORE any network request, and again on returned voice transcripts.
 * 2. Builds a strictly allowlisted non-PII context for POST /api/command.
 */

export const VOICE_PRIVACY_NOTICE =
  "Your voice goes to Gemini to be read, and isn\u2019t kept.";

const MAX_MENU_DISHES = 80;
const MAX_FAVOURITES = 30;
const MAX_TODAY_MEALS = 10;
const MAX_STRING_LEN = 80;
const MAX_DAY_LEN = 32;
const MAX_TIME_LEN = 16;

const WEIGHT_MIN_KG = 25;
const WEIGHT_MAX_KG = 250;
const HEIGHT_MIN_CM = 100;
const HEIGHT_MAX_CM = 250;
const AGE_MIN = 18;
const AGE_MAX = 100;

const VALID_MEAL_TYPES = new Set(["breakfast", "lunch", "snacks", "dinner"]);

const ALLERGEN_SYNONYMS = [
  { id: "peanut", label: "Peanuts", words: ["peanuts", "peanut", "moongfali", "mungfali", "groundnuts", "groundnut", "shengdana"] },
  { id: "tree_nuts", label: "Tree nuts", words: ["tree nuts", "tree nut", "almonds", "almond", "badam", "cashews", "cashew", "kaju", "walnuts", "walnut", "akhrot", "pistachios", "pistachio", "pista", "hazelnuts", "hazelnut", "nuts"] },
  { id: "milk", label: "Milk", words: ["milk", "dairy", "doodh", "dudh", "lactose", "paneer", "curd", "dahi", "cheese", "ghee", "butter", "malai"] },
  { id: "egg", label: "Egg", words: ["eggs", "egg", "anda", "ande"] },
  { id: "wheat", label: "Wheat", words: ["wheat", "gluten", "gehu", "atta", "maida"] },
  { id: "soya", label: "Soya", words: ["soya", "soy", "soybean", "soybeans", "tofu"] },
  { id: "shellfish", label: "Shellfish", words: ["shellfish", "prawns", "prawn", "shrimps", "shrimp", "crab", "crabs", "jhinga", "lobster", "seafood"] },
  { id: "fish", label: "Fish", words: ["fish", "machhli", "machli", "macchi"] },
  { id: "sesame", label: "Sesame", words: ["sesame", "til"] },
  { id: "mustard", label: "Mustard", words: ["mustard", "sarson", "rai"] }
];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function capitalize(word) {
  const s = String(word || "").trim();
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function cleanSingleLine(value, maxLen = MAX_STRING_LEN) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function resolveAllergen(rawPhrase) {
  const lower = String(rawPhrase || "")
    .toLowerCase()
    .replace(/[.,!?'"`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!lower) return null;

  for (const entry of ALLERGEN_SYNONYMS) {
    for (const word of entry.words) {
      const re = new RegExp(`\\b${escapeRegex(word)}\\b`, "i");
      if (re.test(lower)) {
        return {
          id: entry.id,
          label: entry.label
        };
      }
    }
  }

  // Unknown custom allergen term — still keep it on the phone
  const stripped = lower
    .replace(/\b(my|the|to|from|of|allergy|allergies|allergic|se|ki|ka|ke|mein|me|add|remove|delete|hata|hatao|do|kar|karo|nahi|hai|hu|hoon|i|am|im|have|a|an|mujhe|merko|please|pls|plz|not|no|longer)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  if (!stripped) return null;
  return {
    id: stripped,
    label: capitalize(stripped),
    isCustom: true
  };
}

function detectAllergyActions(text) {
  const actions = [];
  const seen = new Set();

  function pushAllergy(type, rawTarget) {
    const resolved = resolveAllergen(rawTarget);
    if (!resolved) return;
    const key = `${type}:${resolved.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    actions.push({
      type,
      value: resolved.id,
      label: resolved.label,
      isCustom: Boolean(resolved.isCustom)
    });
  }

  // Check removal patterns first so "not allergic to X" / "remove X allergy" are never misread as adds
  const removePatterns = [
    /\b(?:remove|delete|drop|clear)\s+([a-z\s]+?)\s+(?:from\s+(?:my\s+)?)?allerg(?:y|ies)\b/i,
    /\b(?:remove|delete|drop|clear)\s+(?:my\s+)?([a-z\s]+?)\s+allerg(?:y|ies)\b/i,
    /\b(?:not|no\s+longer)\s+allergic\s+to\s+([a-z\s]+?)(?:$|[,.;]|(?:\s+(?:and|but|anymore)\b))/i,
    /\bno\s+([a-z\s]+?)\s+allerg(?:y|ies)\b/i,
    /\b([a-z\s]+?)\s+(?:ki\s+|se\s+)?allerg(?:y|ies)\s+(?:hata(?:\s*do|\s*o|\s*de)?|nikal(?:\s*do|\s*o)?|delete\s+kar(?:\s*do|\s*o)?|remove\s+kar(?:\s*do|\s*o)?|nahi(?:\s+hai)?)\b/i,
    /\b(?:mujhe|merko|muje)\s+([a-z\s]+?)\s+se\s+allerg(?:y|ies)\s+nahi(?:\s+hai)?\b/i
  ];

  let matchedRemove = false;
  for (const re of removePatterns) {
    const match = re.exec(text);
    if (match && match[1]) {
      pushAllergy("remove_allergy", match[1]);
      matchedRemove = true;
    }
  }

  if (!matchedRemove) {
    const addPatterns = [
      /\b(?:i'?m|i\s+am|im)\s+allergic\s+to\s+([a-z\s]+?)(?:$|[,.;]|(?:\s+(?:and|also|so|please)\b))/i,
      /\ballergic\s+to\s+([a-z\s]+?)(?:$|[,.;]|(?:\s+(?:and|also|so|please)\b))/i,
      /\b(?:i\s+have\s+(?:a|an)\s+|have\s+)([a-z\s]+?)\s+allerg(?:y|ies)\b/i,
      /\badd\s+([a-z\s]+?)\s+(?:to\s+(?:my\s+)?)?allerg(?:y|ies)\b/i,
      /\ballerg(?:y|ies)\s+(?:to|:)\s*([a-z\s]+?)(?:$|[,.;])/i,
      /\b(?:mujhe|merko|muje)\s+([a-z\s]+?)\s+(?:se|ki)\s+allerg(?:y|ies)(?:\s+hai|\s+h)?\b/i,
      /\b([a-z\s]+?)\s+(?:se|ki)\s+allerg(?:y|ies)\s+(?:hai|h|add\s+kar(?:\s*do|\s*o)?)\b/i,
      /\b([a-z\s]+?)\s+allerg(?:y|ies)\s+add(?:\s+kar(?:\s*do|\s*o)?)?\b/i,
      /\ballerg(?:y|ies)\s+mein\s+([a-z\s]+?)\s+(?:add|daal)\b/i
    ];

    for (const re of addPatterns) {
      const match = re.exec(text);
      if (match && match[1]) {
        pushAllergy("add_allergy", match[1]);
      }
    }
  }

  // Fallback for explicit "allergy"/"allergic" with a known allergen word anywhere nearby
  if (actions.length === 0 && /\b(allerg(?:y|ic|ies))\b/i.test(text)) {
    const isRemoval = /\b(remove|delete|not|no\s+longer|hata|hatao|nahi)\b/i.test(text);
    for (const entry of ALLERGEN_SYNONYMS) {
      for (const word of entry.words) {
        const re = new RegExp(`\\b${escapeRegex(word)}\\b`, "i");
        if (re.test(text)) {
          pushAllergy(isRemoval ? "remove_allergy" : "add_allergy", word);
          break;
        }
      }
    }
  }

  return actions;
}

function detectWeightAction(text) {
  const patterns = [
    /\b(?:my\s+)?weight\s*(?:is|=|:|to)?\s*(\d{2,3}(?:\.\d+)?)\s*(kg|kgs|kilo|kilos|lb|lbs|pounds?)?\b/i,
    /\b(?:i\s+)?weigh\s*(\d{2,3}(?:\.\d+)?)\s*(kg|kgs|kilo|kilos|lb|lbs|pounds?)?\b/i,
    /\b(?:mera|my)?\s*(?:wazan|vajan|weight)\s*(\d{2,3}(?:\.\d+)?)\s*(kg|kgs|kilo|kilos|lb|lbs|pounds?)?\s*(?:hai|h|ho\s+gaya)?\b/i,
    /\bset\s+(?:my\s+)?weight\s+(?:to\s+)?(\d{2,3}(?:\.\d+)?)\s*(kg|kgs|kilo|kilos|lb|lbs|pounds?)?\b/i,
    /\b(\d{2,3}(?:\.\d+)?)\s*(kg|kgs|kilo|kilos|lb|lbs|pounds?)\s+(?:weight|wazan|vajan)\b/i
  ];

  for (const re of patterns) {
    const m = re.exec(text);
    if (!m) continue;
    const rawNum = Number(m[1]);
    if (!Number.isFinite(rawNum)) continue;
    const unitRaw = String(m[2] || "kg").toLowerCase();
    const isLbs = unitRaw.startsWith("lb") || unitRaw.startsWith("pound");
    const kg = Math.round((isLbs ? rawNum * 0.453592 : rawNum) * 10) / 10;
    const outOfRange = kg < WEIGHT_MIN_KG || kg > WEIGHT_MAX_KG;
    return {
      type: "set_weight",
      value: kg,
      unit: "kg",
      label: formatNumberUnit(kg, "kg"),
      outOfRange
    };
  }
  return null;
}

function detectHeightAction(text) {
  // Check feet + inches first (e.g. "height is 5'9", "I'm 5 ft 9 in", "5 foot 10")
  const ftInPatterns = [
    /\b(?:my\s+height\s*(?:is|=|:|to)?|meri\s+height|height|lambai|i'?m|i\s+am|set\s+(?:my\s+)?height\s+to)\s*([4-7])\s*(?:'|ft|feet|foot)\s*(\d{1,2})?\s*(?:"|in|inch|inches)?\b/i,
    /\b([4-7])\s*(?:ft|feet|foot)\s*(\d{1,2})\s*(?:in|inch|inches)?\s*(?:tall|height|lambai)?\b/i
  ];

  for (const re of ftInPatterns) {
    const m = re.exec(text);
    if (!m) continue;
    const feet = Number(m[1]);
    const inches = m[2] !== undefined ? Number(m[2]) : 0;
    if (!Number.isFinite(feet) || !Number.isFinite(inches) || inches > 11) continue;
    const cm = Math.round((feet * 12 + inches) * 2.54);
    return {
      type: "set_height",
      value: cm,
      unit: "cm",
      label: formatNumberUnit(cm, "cm"),
      outOfRange: cm < HEIGHT_MIN_CM || cm > HEIGHT_MAX_CM
    };
  }

  // Centimeters
  const cmPatterns = [
    /\b(?:my\s+|meri\s+)?(?:height|lambai)\s*(?:is|=|:|to)?\s*(\d{3}(?:\.\d+)?)\s*(cm|cms|centimeters?)?\b/i,
    /\bset\s+(?:my\s+)?height\s+(?:to\s+)?(\d{3}(?:\.\d+)?)\s*(cm|cms|centimeters?)?\b/i,
    /\b(?:i'?m|i\s+am)\s+(\d{3}(?:\.\d+)?)\s*(cm|cms)\s*(?:tall)?\b/i,
    /\b(\d{3}(?:\.\d+)?)\s*(cm|cms)\s+(?:tall|height|lambai)\b/i
  ];

  for (const re of cmPatterns) {
    const m = re.exec(text);
    if (!m) continue;
    const cm = Math.round(Number(m[1]));
    if (!Number.isFinite(cm)) continue;
    return {
      type: "set_height",
      value: cm,
      unit: "cm",
      label: formatNumberUnit(cm, "cm"),
      outOfRange: cm < HEIGHT_MIN_CM || cm > HEIGHT_MAX_CM
    };
  }

  // Meters (e.g. "height is 1.75 m")
  const mPatterns = [
    /\b(?:my\s+|meri\s+)?(?:height|lambai)\s*(?:is|=|:|to)?\s*(1\.\d{1,2}|2\.\d{1,2})\s*(?:m|meter|meters|metre|metres)?\b/i
  ];
  for (const re of mPatterns) {
    const m = re.exec(text);
    if (!m) continue;
    const cm = Math.round(Number(m[1]) * 100);
    if (!Number.isFinite(cm)) continue;
    return {
      type: "set_height",
      value: cm,
      unit: "cm",
      label: formatNumberUnit(cm, "cm"),
      outOfRange: cm < HEIGHT_MIN_CM || cm > HEIGHT_MAX_CM
    };
  }

  return null;
}

function detectAgeAction(text) {
  const patterns = [
    /\b(?:my\s+|meri\s+)?(?:age|umar|umr)\s*(?:is|=|:|to)?\s*(\d{1,3})\s*(?:years?|yrs?|saal)?\b/i,
    /\bset\s+(?:my\s+)?age\s+(?:to\s+)?(\d{1,3})\b/i,
    /\b(?:i'?m|i\s+am|im)\s+(\d{1,3})\s+(?:years?\s+old|yrs?\s+old|saal\s+ka|saal\s+ki)\b/i,
    /\b(\d{1,3})\s+(?:years?\s+old|yrs?\s+old|saal\s+ka|saal\s+ki)\b/i
  ];

  for (const re of patterns) {
    const m = re.exec(text);
    if (!m) continue;
    const age = Math.round(Number(m[1]));
    if (!Number.isFinite(age) || age < 1 || age > 120) continue;
    return {
      type: "set_age",
      value: age,
      unit: "years",
      label: `${age}`,
      outOfRange: age < AGE_MIN || age > AGE_MAX
    };
  }
  return null;
}

function buildPrivateSummary(actions) {
  if (!actions.length) return "";
  const parts = actions.map((a) => {
    if (a.type === "add_allergy") return `Add ${a.label.toLowerCase()} to your allergies`;
    if (a.type === "remove_allergy") return `Remove ${a.label.toLowerCase()} from your allergies`;
    if (a.type === "set_weight") return `Update weight to ${a.label}`;
    if (a.type === "set_height") return `Update height to ${a.label}`;
    if (a.type === "set_age") return `Update age to ${a.value}`;
    return a.label;
  });
  return `${parts.join(". ")}.`;
}

/**
 * Intercept private commands (allergies in English/Hinglish, weight, height, age)
 * locally BEFORE sending anything to Gemini, and again on returned voice transcripts.
 *
 * @param {string} text
 * @returns {{
 *   matched: boolean,
 *   actions: Array<{ type: "add_allergy" | "remove_allergy" | "set_weight" | "set_height" | "set_age", value: string | number, label: string, unit?: string, isCustom?: boolean, outOfRange?: boolean }>,
 *   summary: string
 * }}
 */
export function interceptPrivateCommand(text) {
  const input = String(text || "").trim();
  if (!input) {
    return { matched: false, actions: [], summary: "" };
  }

  const actions = [
    ...detectAllergyActions(input)
  ];
  const weight = detectWeightAction(input);
  if (weight) actions.push(weight);
  const height = detectHeightAction(input);
  if (height) actions.push(height);
  const age = detectAgeAction(input);
  if (age) actions.push(age);

  if (actions.length === 0) {
    return { matched: false, actions: [], summary: "" };
  }

  return {
    matched: true,
    actions,
    summary: buildPrivateSummary(actions)
  };
}

/**
 * Strictly allowlisted non-PII context for POST /api/command.
 * NEVER sends weight, height, age, sex, allergies, dislikes, notes, email, passwords, tokens, or API keys.
 *
 * @param {object | null | undefined} appState
 * @param {{ kcal?: number, protein?: number } | null | undefined} targets
 * @param {Date | number | string} [now]
 */
export function buildCommandContext(appState = {}, targets = null, now = new Date()) {
  const state = appState && typeof appState === "object" ? appState : {};

  // 1. menuDishes (max 80 names)
  const rawDishes = Array.isArray(state.menuDishes)
    ? state.menuDishes
    : [];
  const menuDishes = [];
  const seenDishes = new Set();
  for (const entry of rawDishes) {
    const rawName = typeof entry === "string" ? entry : entry?.dish || entry?.name || "";
    const name = cleanSingleLine(rawName, MAX_STRING_LEN);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seenDishes.has(key)) continue;
    seenDishes.add(key);
    menuDishes.push(name);
    if (menuDishes.length >= MAX_MENU_DISHES) break;
  }

  // 2. favourites (max 30 names)
  const rawFavs = Array.isArray(state.favourites) ? state.favourites : [];
  const favourites = [];
  const seenFavs = new Set();
  for (const entry of rawFavs) {
    const rawName = typeof entry === "string" ? entry : entry?.name || "";
    const name = cleanSingleLine(rawName, MAX_STRING_LEN);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seenFavs.has(key)) continue;
    seenFavs.add(key);
    favourites.push(name);
    if (favourites.length >= MAX_FAVOURITES) break;
  }

  // 3. todayMeals (max 10 entries, ONLY mealType, kcal, protein)
  const rawMeals = Array.isArray(state.todayMeals) ? state.todayMeals : [];
  const todayMeals = [];
  for (const meal of rawMeals) {
    if (!meal || typeof meal !== "object") continue;
    const mealType = typeof meal.mealType === "string" ? meal.mealType.toLowerCase() : "";
    if (!VALID_MEAL_TYPES.has(mealType)) continue;
    const kcalRaw =
      typeof meal.kcal === "number"
        ? meal.kcal
        : typeof meal.totals?.kcal === "number"
          ? meal.totals.kcal
          : computeMealMacroSum(meal.items, "kcal");
    const proteinRaw =
      typeof meal.protein === "number"
        ? meal.protein
        : typeof meal.totals?.protein === "number"
          ? meal.totals.protein
          : computeMealMacroSum(meal.items, "protein");

    todayMeals.push({
      mealType,
      kcal: Number.isFinite(kcalRaw) && kcalRaw >= 0 ? Math.round(kcalRaw) : 0,
      protein: Number.isFinite(proteinRaw) && proteinRaw >= 0 ? Math.round(proteinRaw * 10) / 10 : 0
    });
    if (todayMeals.length >= MAX_TODAY_MEALS) break;
  }

  // 4. targets (ONLY finite kcal & protein numbers)
  const srcTargets = targets && typeof targets === "object" ? targets : state.targets;
  const safeTargets =
    srcTargets &&
    typeof srcTargets === "object" &&
    typeof srcTargets.kcal === "number" &&
    Number.isFinite(srcTargets.kcal) &&
    srcTargets.kcal > 0
      ? {
          kcal: Math.round(srcTargets.kcal),
          protein:
            typeof srcTargets.protein === "number" &&
            Number.isFinite(srcTargets.protein) &&
            srcTargets.protein > 0
              ? Math.round(srcTargets.protein)
              : 0
        }
      : { kcal: 0, protein: 0 };

  // 5. day & time
  const dateObj = now instanceof Date ? now : new Date(now ?? Date.now());
  const validDate = Number.isNaN(dateObj.getTime()) ? new Date() : dateObj;
  const fallbackDay = `${validDate.getFullYear()}-${String(validDate.getMonth() + 1).padStart(2, "0")}-${String(validDate.getDate()).padStart(2, "0")}`;
  const fallbackTime = `${String(validDate.getHours()).padStart(2, "0")}:${String(validDate.getMinutes()).padStart(2, "0")}`;

  const day = cleanSingleLine(typeof state.day === "string" ? state.day : fallbackDay, MAX_DAY_LEN);
  const time = cleanSingleLine(typeof state.time === "string" ? state.time : fallbackTime, MAX_TIME_LEN);

  // Strictly allowlisted return object — zero extra keys
  const contextOut = {
    menuDishes,
    favourites,
    todayMeals,
    targets: safeTargets,
    day,
    time
  };

  if (typeof state.activeMealType === "string") {
    const normalizedActiveMeal = state.activeMealType.trim().toLowerCase();
    if (VALID_MEAL_TYPES.has(normalizedActiveMeal)) {
      contextOut.activeMealType = normalizedActiveMeal;
    }
  }

  return contextOut;
}

function computeMealMacroSum(items, field) {
  if (!Array.isArray(items)) return 0;
  let sum = 0;
  for (const item of items) {
    const val = item && typeof item[field] === "number" && Number.isFinite(item[field]) ? item[field] : 0;
    sum += val;
  }
  return sum;
}
