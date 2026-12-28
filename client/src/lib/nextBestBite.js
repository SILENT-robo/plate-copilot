import { findDishSpec, cleanDishName } from "../../../data/dishesTable.js";
import { getLogicalDayKey } from "./dayBoundary.js";
import {
  isDishAllowedForPreferences,
  matchesUserAllergyOrDislike
} from "./allergens.js";
import {
  calculateMealTotals,
  createItemFromFoodMatch,
  formatNumber
} from "./nutrition.js";
import { findMenuDayForDate } from "./planClient.js";
import { computeNutritionFromGrams } from "./portions.js";
import { generateUuidV4 } from "./uuid.js";

const ALLOWED_TYPES_BY_DIET = {
  veg: new Set(["veg"]),
  egg: new Set(["veg", "egg"]),
  nonveg: new Set(["veg", "egg", "nonveg", "unknown"])
};

export const MIN_PROTEIN_SUGGESTION_G = 5;

const EXCLUDED_PROTEIN_SUGGESTION_CANONICAL = new Set([
  // Breads, rotis, chapatis, parathas, toast
  "chapati",
  "butter chapati",
  "tandoori roti",
  "plain naan",
  "butter naan",
  "plain paratha",
  "aloo paratha",
  "paneer paratha",
  "gobi paratha",
  "onion paratha",
  "methi paratha",
  "laccha paratha",
  "puri",
  "bhatura",
  "kulcha",
  "missi roti",
  "bhakri",
  "bread slice",
  "butter toast",
  "jam toast",
  // Rice dishes
  "steamed rice",
  "jeera rice",
  "veg pulao",
  "peas pulao",
  "veg biryani",
  "chicken biryani",
  "egg biryani",
  "curd rice",
  "lemon rice",
  "tamarind rice",
  "tomato rice",
  "khichdi",
  "veg fried rice",
  "egg fried rice",
  "schezwan fried rice",
  // Sweets and desserts
  "gulab jamun",
  "rasgulla",
  "rice kheer",
  "suji halwa",
  "gajar halwa",
  "jalebi",
  "besan laddu",
  "boondi laddu",
  "vermicelli kheer",
  "custard",
  "ice cream"
]);

const EXCLUDED_RICE_RE =
  /\b(rice|chawal|pulao|pulav|biryani|khichdi|chitranna|puliyogare|pulihora)\b|चावल|पुलाव|बिरयानी|खिचड़ी/i;
const EXCLUDED_BREAD_RE =
  /\b(chapati|chappati|roti|phulka|fulka|naan|paratha|parantha|parotta|puri|poori|bhatura|bhature|bhatoora|kulcha|bhakri|thepla|toast|bun|loaf|pav|pao|baguette)\b|रोटी|चपाती|फुल्का|नान|पराठा|पूरी|भटूरा|कुलचा|भाकरी|ब्रेड|टोस्ट/i;
const EXCLUDED_SWEET_RE =
  /\b(gulab\s*jamun|gulab\s*jamoon|rasgulla|rosogolla|rasmalai|kheer|payasam|halwa|sheera|kesari|jalebi|imarti|laddu|ladoo|barfi|burfi|peda|kalakand|rabri|kulfi|falooda|custard|ice\s*cream|shrikhand|sandesh|malpua|modak|balushahi|soan\s*papdi|mysore\s*pak|kaju\s*katli|mithai|sweets|dessert|cake|pastry|brownie|cookie|biscuit|chocolate|pudding|donut|doughnut|muffin)\b|^\s*sweet\s*$|मिठाई|गुलाब जामुन|रसगुल्ला|रसमलाई|खीर|हलवा|जलेबी|लड्डू|बर्फी|पेड़ा|कुल्फी|आइसक्रीम/i;

/**
 * Returns true if a dish is rice, chapati/roti/bread, or a sweet/dessert
 * and therefore must NEVER be suggested as a protein add-on.
 * @param {string} dishName
 * @returns {boolean}
 */
export function isExcludedProteinSuggestion(dishName) {
  const cleaned = cleanDishName(dishName);
  if (!cleaned) return true;
  if (EXCLUDED_PROTEIN_SUGGESTION_CANONICAL.has(cleaned)) return true;
  if (EXCLUDED_RICE_RE.test(cleaned)) return true;
  if (EXCLUDED_BREAD_RE.test(cleaned)) return true;
  if (/\bbread\b/i.test(cleaned) && !/\b(omelette|omelet)\b/i.test(cleaned)) {
    return true;
  }
  if (EXCLUDED_SWEET_RE.test(cleaned)) return true;
  return false;
}

/**
 * Exact cleaned-name lookup against the single shared portion table (data/dishesTable.js).
 * @param {string} dishName
 * @returns {object | null}
 */
export function lookupTypicalDish(dishName) {
  const spec = findDishSpec(dishName);
  if (!spec) return null;
  const allergensKnown = spec.allergensKnown !== false;
  return {
    dish: spec.dish,
    cleanedDish: cleanDishName(spec.dish),
    per100g: { ...spec.per100g },
    unit: spec.unit,
    gramsPerUnit: spec.gramsPerUnit,
    maxPerMeal: spec.maxPerMeal,
    defaultUnit: spec.unit,
    defaultGrams: spec.gramsPerUnit,
    nutritionSource: "typical-value",
    allergens: allergensKnown ? [...spec.allergens] : [],
    allergensKnown,
    couldBeMeatOrEgg: Boolean(spec.couldBeMeatOrEgg),
    couldBeEgg: Boolean(spec.couldBeEgg)
  };
}

function formatUnitLabel(unit, quantity) {
  if (unit === "pieces") return quantity === 1 ? "piece" : "pieces";
  if (unit === "slice") return quantity === 1 ? "slice" : "slices";
  if (unit === "tablespoon") return "tbsp";
  if (unit === "cup") return quantity === 1 ? "cup" : "cups";
  if (unit === "glass") return quantity === 1 ? "glass" : "glasses";
  if (unit === "serving") return quantity === 1 ? "serving" : "servings";
  return unit || "serving";
}

/**
 * Format suggestion string:
 * "Add 1 katori of dal: about 10 g protein, 165 kcal"
 * @param {{ dish: string, quantity: number, unit: string, protein: number, kcal: number }} suggestion
 * @returns {string}
 */
export function formatNextBestBiteText(suggestion) {
  if (!suggestion) return "";
  const qty = Number(suggestion.quantity) || 1;
  const unitLabel = formatUnitLabel(suggestion.unit, qty);
  const protein = formatNumber(Math.round(Number(suggestion.protein) || 0));
  const kcal = formatNumber(Math.round(Number(suggestion.kcal) || 0));
  return `Add ${qty} ${unitLabel} of ${suggestion.dish}: about ${protein} g protein, ${kcal} kcal`;
}

function resolveCandidateNutrition(menuEntry, planMealItems) {
  const dishName = typeof menuEntry?.dish === "string" ? menuEntry.dish.trim() : "";
  if (!dishName) return null;

  const typical = lookupTypicalDish(dishName);
  if (typical) {
    const grams = typical.gramsPerUnit;
    const per100g = typical.per100g;
    const macros = computeNutritionFromGrams(per100g, grams);
    return {
      dish: dishName,
      canonicalKey: typical.cleanedDish,
      unit: typical.unit,
      grams,
      kcal: macros.kcal,
      protein: macros.protein,
      carbs: macros.carbs,
      fat: macros.fat,
      per100g,
      nutritionSource: "typical-value"
    };
  }

  // Fallback to explicit menu entry nutrition or planned item nutrition if available
  const explicitPer100g =
    menuEntry?.per100g && typeof menuEntry.per100g.kcal === "number" ? menuEntry.per100g : null;
  if (explicitPer100g) {
    const grams =
      typeof menuEntry.defaultGrams === "number" && menuEntry.defaultGrams > 0
        ? menuEntry.defaultGrams
        : 150;
    const unit = menuEntry.defaultUnit || "katori";
    const macros = computeNutritionFromGrams(explicitPer100g, grams);
    return {
      dish: dishName,
      canonicalKey: cleanDishName(dishName),
      unit,
      grams,
      kcal: macros.kcal,
      protein: macros.protein,
      carbs: macros.carbs,
      fat: macros.fat,
      per100g: { ...explicitPer100g },
      nutritionSource: menuEntry.nutritionSource || "typical-value"
    };
  }

  const cleaned = cleanDishName(dishName);
  const planMatch = (planMealItems || []).find((p) => cleanDishName(p?.dish) === cleaned);
  if (planMatch?.per100g && typeof planMatch.per100g.kcal === "number") {
    const qty = Number(planMatch.quantity) || 1;
    const grams = qty > 0 && planMatch.grams > 0 ? Math.round((planMatch.grams / qty) * 10) / 10 : 150;
    const per100g = planMatch.per100g;
    const macros = computeNutritionFromGrams(per100g, grams);
    return {
      dish: dishName,
      canonicalKey: cleaned,
      unit: planMatch.unit || "katori",
      grams,
      kcal: macros.kcal,
      protein: macros.protein,
      carbs: macros.carbs,
      fat: macros.fat,
      per100g: { ...per100g },
      nutritionSource: planMatch.nutritionSource || "gemini-estimate"
    };
  }

  return null;
}

/**
 * Compute one "Next best bite" suggestion for a logged meal:
 * - Suggests one dish from that meal's menu, NOT already on the plate
 * - Best closes the remaining protein gap for the day without passing the day's calorie target
 * - Respects diet, allergies (including unknown-ingredient exclusion), and dislikes
 * - Returns null if dismissed for that meal, day is on/over calorie or protein target,
 *   menu is missing, or no suitable dish exists.
 *
 * @param {{
 *   meal?: object | null,
 *   dayMeals?: Array<object>,
 *   menu?: object | null,
 *   todayPlan?: object | null,
 *   targets?: { kcal: number, protein: number } | null,
 *   diet?: "veg" | "egg" | "nonveg",
 *   preferences?: { allergies?: string[], dislikes?: string[] },
 *   dismissedIds?: Array<string> | Set<string>
 * }} params
 */
export function computeNextBestBite({
  meal = null,
  dayMeals = [],
  menu = null,
  canteen = null,
  todayPlan = null,
  targets = null,
  diet = "nonveg",
  preferences = {},
  dismissedIds = []
} = {}) {
  if (!meal || !meal.mealType) return null;
  const hasCanteen = Array.isArray(canteen?.items) && canteen.items.length > 0;
  if (!menu && !hasCanteen) return null;
  if (!targets || typeof targets.kcal !== "number" || targets.kcal <= 0) return null;
  if (typeof targets.protein !== "number" || targets.protein <= 0) return null;

  const dismissedSet = dismissedIds instanceof Set ? dismissedIds : new Set(dismissedIds || []);
  if (meal.id && dismissedSet.has(meal.id)) {
    return null;
  }

  const safeDayMeals = Array.isArray(dayMeals) && dayMeals.length > 0 ? dayMeals : [meal];
  const dayTotals = calculateMealTotals(
    safeDayMeals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []))
  );

  const remainingKcal = Math.round(targets.kcal - dayTotals.kcal);
  const remainingProtein = Math.round(targets.protein - dayTotals.protein);
  const hasFatTarget =
    typeof targets.fat === "number" && Number.isFinite(targets.fat) && targets.fat > 0;
  if (remainingKcal <= 0 || remainingProtein <= 0) {
    return null;
  }

  const mealDayKey =
    meal.dayKey || (meal.timestamp ? getLogicalDayKey(meal.timestamp) : getLogicalDayKey(new Date()));
  const menuDay = menu ? findMenuDayForDate(menu, mealDayKey) : null;
  const menuDishes = Array.isArray(menuDay?.meals?.[meal.mealType])
    ? menuDay.meals[meal.mealType]
    : [];
  if (menuDishes.length === 0 && !hasCanteen) {
    return null;
  }

  const normalizedDiet = ALLOWED_TYPES_BY_DIET[diet] ? diet : "nonveg";
  const allowedTypes = ALLOWED_TYPES_BY_DIET[normalizedDiet];
  const userAllergies = Array.isArray(preferences?.allergies) ? preferences.allergies : [];
  const userDislikes = Array.isArray(preferences?.dislikes) ? preferences.dislikes : [];
  const prefs = {
    diet: normalizedDiet,
    allergies: userAllergies,
    dislikes: userDislikes
  };

  // Track dishes already on this meal's plate (exact cleaned name + canonical typical dish)
  const plateNames = new Set();
  const plateCanonical = new Set();
  for (const item of meal.items || []) {
    const cleaned = cleanDishName(item?.item);
    if (!cleaned) continue;
    plateNames.add(cleaned);
    const hit = lookupTypicalDish(cleaned);
    if (hit) {
      plateCanonical.add(hit.cleanedDish);
    }
  }

  const planMealItems = Array.isArray(todayPlan?.meals?.[meal.mealType])
    ? todayPlan.meals[meal.mealType]
    : [];

  const collectCandidates = (entries, source) => {
    const list = [];
    const seen = new Set();
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const dishName =
        source === "canteen"
          ? typeof entry.name === "string"
            ? entry.name.trim()
            : typeof entry.dish === "string"
              ? entry.dish.trim()
              : ""
          : typeof entry.dish === "string"
            ? entry.dish.trim()
            : "";
      if (!dishName) continue;

      const cleaned = cleanDishName(dishName);
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);

      const dishType = ["veg", "egg", "nonveg", "unknown"].includes(entry.type)
        ? entry.type
        : "unknown";
      if (!allowedTypes.has(dishType)) continue;

      if (!isDishAllowedForPreferences(dishName, { ...prefs, dishType })) {
        continue;
      }

      if (matchesUserAllergyOrDislike(dishName, userAllergies, userDislikes)) {
        continue;
      }

      if (isExcludedProteinSuggestion(dishName)) {
        continue;
      }

      const normalizedEntry = source === "canteen" ? { ...entry, dish: dishName } : entry;
      const nutrition = resolveCandidateNutrition(normalizedEntry, planMealItems);
      if (!nutrition) continue;

      if (isExcludedProteinSuggestion(nutrition.canonicalKey)) {
        continue;
      }

      // Exclude dishes already on the plate
      if (plateNames.has(cleaned) || plateCanonical.has(nutrition.canonicalKey)) {
        continue;
      }

      // Never pass the day's calorie or fat target; must add at least 5 g protein
      if (
        nutrition.kcal <= 0 ||
        nutrition.kcal > remainingKcal ||
        nutrition.protein < MIN_PROTEIN_SUGGESTION_G
      ) {
        continue;
      }
      if (hasFatTarget && dayTotals.fat + nutrition.fat > targets.fat) {
        continue;
      }

      list.push({
        ...nutrition,
        source,
        priceRupees:
          source === "canteen" &&
          typeof entry.priceRupees === "number" &&
          Number.isFinite(entry.priceRupees)
            ? entry.priceRupees
            : null
      });
    }
    return list;
  };

  let candidates = collectCandidates(menuDishes, "mess");
  if (candidates.length === 0 && hasCanteen) {
    candidates = collectCandidates(canteen.items, "canteen");
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    const aClosure = Math.min(a.protein, remainingProtein);
    const bClosure = Math.min(b.protein, remainingProtein);
    if (Math.abs(bClosure - aClosure) > 0.05) {
      return bClosure - aClosure;
    }
    const aDensity = a.protein / a.kcal;
    const bDensity = b.protein / b.kcal;
    if (Math.abs(bDensity - aDensity) > 0.001) {
      return bDensity - aDensity;
    }
    if (a.kcal !== b.kcal) {
      return a.kcal - b.kcal;
    }
    return a.dish.localeCompare(b.dish);
  });

  const best = candidates[0];
  const itemPayload = createItemFromFoodMatch(
    {
      dish: best.dish,
      per100g: best.per100g,
      defaultUnit: best.unit,
      defaultGrams: best.grams
    },
    generateUuidV4()
  );
  itemPayload.nutritionSource = best.nutritionSource;

  const suggestion = {
    mealId: meal.id || null,
    mealType: meal.mealType,
    dish: best.dish,
    source: best.source,
    priceRupees: best.priceRupees,
    quantity: 1,
    unit: best.unit,
    grams: best.grams,
    kcal: best.kcal,
    protein: best.protein,
    carbs: best.carbs,
    fat: best.fat,
    per100g: best.per100g,
    nutritionSource: best.nutritionSource,
    remainingKcal,
    remainingProtein,
    itemPayload
  };

  return {
    ...suggestion,
    text: formatNextBestBiteText(suggestion)
  };
}
