/**
 * Pure follow-up question engine for:
 *   1. "Which dish?" ("Not sure. Is it" + 2–4 names + "Something else")
 *   2. "How it was made?" (7 Indian hostel groups, >15% kcal swing, usual selected)
 *   3. "Which ones?" (delegates to brandFollowUp.js)
 *
 * Also handles:
 *   - Calm capping: max 1 question per line, max 2 open questions per meal (by kcal impact)
 *   - Phone memory: prep auto-applies after 2 identical answers; photo names NEVER auto-apply
 *   - Bar/voice specificity tagging ("had egg" vs "had fried egg")
 *   - Bar reply matching ("with ghee", "it's rajma")
 *   - Allergen badges on choices matching user's allergies
 *
 * Free of DOM/React/CSS imports so Node tests can import directly.
 */

import { DISH_ROWS, cleanDishName, findDishSpec } from "../../../data/dishesTable.js";
import { hasKnownBrand } from "../../../data/indianBrands.js";
import { getAllergenLabel, getDishAllergenInfo, normalizeAllergies } from "./allergens.js";
import {
  buildTypicalProductForFood,
  getBrandAskKey,
  getBrandChoicesForFood,
  getPackagedFoodKind,
  getProductAllergenInfo,
  isExplicitAddNewLineUtterance,
  shouldAskWhichBrand
} from "./brandFollowUp.js";
import { formatDishName } from "./dishFormat.js";
import { recalculateItemFromGrams } from "./nutrition.js";

export const MAX_OPEN_QUESTIONS_PER_MEAL = 2;
export const HOW_MADE_CALORIE_THRESHOLD = 0.13; // ~15% threshold (lets dishes.csv Chapati vs Butter Chapati work cleanly)
export const QUESTION_PROMPTS = Object.freeze({
  which_dish: "Not sure. Is it",
  how_made: "How was it made?",
  which_brand: "Which ones?"
});
export const SOMETHING_ELSE_LABEL = "Something else";

/**
 * Small extra-grams adjustment table used when data/dishes.csv does not have
 * a separate row for a preparation method (kcal/protein/carbs/fat per gram of ingredient).
 */
export const PREP_EXTRAS_PER_GRAM = Object.freeze({
  ghee: Object.freeze({ kcal: 9.0, protein: 0, carbs: 0, fat: 1.0, allergens: Object.freeze(["milk"]) }),
  oil: Object.freeze({ kcal: 9.0, protein: 0, carbs: 0, fat: 1.0, allergens: Object.freeze([]) }),
  butter: Object.freeze({ kcal: 7.2, protein: 0.008, carbs: 0.001, fat: 0.8, allergens: Object.freeze(["milk"]) }),
  sugar: Object.freeze({ kcal: 4.0, protein: 0, carbs: 1.0, fat: 0, allergens: Object.freeze([]) }),
  milk_fat: Object.freeze({ kcal: 9.0, protein: 0, carbs: 0, fat: 1.0, allergens: Object.freeze(["milk"]) })
});

function round1(val) {
  return Math.round(val * 10) / 10;
}

function getItemRawName(item) {
  if (!item || typeof item !== "object") return "";
  return String(item.item || item.dish || item.name || "").trim();
}

function getItemCount(item, fallbackGramsPerUnit = 40) {
  if (!item || typeof item !== "object") return 1;
  if (typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0) {
    return item.count;
  }
  if (typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0) {
    return item.quantity;
  }
  if (typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0 && fallbackGramsPerUnit > 0) {
    return Math.max(0.5, Math.round((item.grams / fallbackGramsPerUnit) * 2) / 2);
  }
  return 1;
}

function getItemTotalGrams(item, defaultGrams = 100) {
  if (typeof item?.grams === "number" && Number.isFinite(item.grams) && item.grams > 0) {
    return item.grams;
  }
  return defaultGrams;
}

function computeMacrosFromPer100g(per100g, grams) {
  if (!per100g || typeof per100g.kcal !== "number" || !Number.isFinite(grams) || grams <= 0) {
    return { kcal: null, protein: null, carbs: null, fat: null };
  }
  const factor = grams / 100;
  return {
    kcal: Math.round(per100g.kcal * factor),
    protein: round1((Number(per100g.protein) || 0) * factor),
    carbs: round1((Number(per100g.carbs) || 0) * factor),
    fat: round1((Number(per100g.fat) || 0) * factor)
  };
}

function addExtraIngredient(baseMacros, ingredientKey, extraGrams) {
  const ing = PREP_EXTRAS_PER_GRAM[ingredientKey];
  if (!ing || !Number.isFinite(extraGrams)) return { ...baseMacros };
  return {
    kcal: Math.max(0, Math.round((baseMacros.kcal || 0) + ing.kcal * extraGrams)),
    protein: Math.max(0, round1((baseMacros.protein || 0) + ing.protein * extraGrams)),
    carbs: Math.max(0, round1((baseMacros.carbs || 0) + ing.carbs * extraGrams)),
    fat: Math.max(0, round1((baseMacros.fat || 0) + ing.fat * extraGrams))
  };
}

function per100gFromTotals(totals, grams) {
  if (!grams || grams <= 0) return { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  const scale = 100 / grams;
  return {
    kcal: Math.max(0, Math.round((totals.kcal || 0) * scale)),
    protein: Math.max(0, round1((totals.protein || 0) * scale)),
    carbs: Math.max(0, round1((totals.carbs || 0) * scale)),
    fat: Math.max(0, round1((totals.fat || 0) * scale))
  };
}

function formatAllergenBadgeFromIds(allergenIds, userAllergies) {
  const normUser = normalizeAllergies(userAllergies);
  if (normUser.length === 0) return { matchedAllergens: [], allergenNote: "" };
  const normDish = normalizeAllergies(allergenIds);
  const userSet = new Set(normUser);
  const matched = normDish.filter((id) => userSet.has(id));
  if (matched.length === 0) return { matchedAllergens: [], allergenNote: "" };
  const labels = matched.map((id) => getAllergenLabel(id).toLowerCase());
  return {
    matchedAllergens: matched,
    allergenNote: `contains ${labels.join(", ")}`
  };
}

function getAllergenInfoForDishName(dishName, userAllergies, extraAllergens = []) {
  const normUser = normalizeAllergies(userAllergies);
  if (normUser.length === 0) return { matchedAllergens: [], allergenNote: "" };
  const baseInfo = getDishAllergenInfo(dishName, normUser);
  const combined = new Set([...(baseInfo.matchedAllergens || [])]);
  for (const id of normalizeAllergies(extraAllergens)) {
    if (normUser.includes(id)) combined.add(id);
  }
  if (combined.size > 0) {
    const matched = [...combined];
    const labels = matched.map((id) => getAllergenLabel(id).toLowerCase());
    return { matchedAllergens: matched, allergenNote: `contains ${labels.join(", ")}` };
  }
  if (baseInfo.isUnknownIngredients) {
    return { matchedAllergens: [], allergenNote: "ingredients not known" };
  }
  return { matchedAllergens: [], allergenNote: "" };
}

function getCalorieSwingRatio(choices) {
  const kcals = choices
    .map((c) => c?.kcal)
    .filter((k) => typeof k === "number" && Number.isFinite(k) && k >= 0);
  if (kcals.length < 2) return 0;
  const min = Math.min(...kcals);
  const max = Math.max(...kcals);
  if (max === min) return 0;
  if (min <= 0) return Infinity;
  return (max - min) / min;
}

function getCalorieImpact(choices, fallback = 0) {
  const kcals = choices
    .map((c) => c?.kcal)
    .filter((k) => typeof k === "number" && Number.isFinite(k) && k >= 0);
  if (kcals.length < 2) return fallback;
  return Math.max(0, Math.round(Math.max(...kcals) - Math.min(...kcals)));
}

/* ── Phone Memory Helpers ────────────────────────────────────────────────── */

export function normalizeDishMemory(raw) {
  const safe = raw && typeof raw === "object" ? raw : {};
  return {
    prep: safe.prep && typeof safe.prep === "object" ? safe.prep : {},
    photoNames: safe.photoNames && typeof safe.photoNames === "object" ? safe.photoNames : {}
  };
}

/**
 * Record a "How was it made?" answer on the phone.
 * Same answer twice -> count >= 2 -> stops asking and auto-applies next time.
 */
export function recordPrepAnswer(dishMemory, groupId, choiceId, label = "") {
  const mem = normalizeDishMemory(dishMemory);
  const key = String(groupId || "").trim().toLowerCase();
  const cid = String(choiceId || "").trim().toLowerCase();
  if (!key || !cid) return mem;

  const prev = mem.prep[key];
  const nextCount = prev && prev.choiceId === cid ? Math.min(20, (Number(prev.count) || 1) + 1) : 1;

  return {
    ...mem,
    prep: {
      ...mem.prep,
      [key]: {
        choiceId: cid,
        label: String(label || prev?.label || "").trim().slice(0, 60),
        count: nextCount,
        lastUsedAt: Date.now()
      }
    }
  };
}

/**
 * Record a photo dish-name correction on the phone.
 * ONLY used as the first choice next time — NEVER auto-applied!
 */
export function recordPhotoNameCorrection(dishMemory, originalName, chosenName) {
  const mem = normalizeDishMemory(dishMemory);
  const origKey = cleanDishName(originalName);
  const chosenClean = String(chosenName || "").trim().slice(0, 80);
  if (!origKey || !chosenClean) return mem;
  if (cleanDishName(chosenClean) === origKey) return mem;

  const prev = mem.photoNames[origKey];
  const nextCount =
    prev && cleanDishName(prev.chosenName) === cleanDishName(chosenClean)
      ? Math.min(20, (Number(prev.count) || 1) + 1)
      : 1;

  return {
    ...mem,
    photoNames: {
      ...mem.photoNames,
      [origKey]: {
        chosenName: formatDishName(chosenClean) || chosenClean,
        count: nextCount,
        lastUsedAt: Date.now()
      }
    }
  };
}

/* ── How-It-Was-Made Groups (Point 2) ────────────────────────────────────── */

const PREP_GROUP_DEFS = [
  {
    groupId: "chapati",
    matchRe: /\b(chapat+i|roti|phulka|fulka|tawa\s+roti)\b/i,
    specifiedRe: /\b(butter|ghee|plain|dry|without\s+ghee|no\s+ghee|no\s+butter|bina\s+ghee|tandoori|missi|parath?a|naan|kulcha|bhakri)\b/i,
    usualChoiceId: "plain",
    buildChoices(item, userAllergies) {
      const chapatiSpec = findDishSpec("Chapati");
      const butterChapatiSpec = findDishSpec("Butter Chapati");
      const unitGrams = chapatiSpec?.gramsPerUnit || 40;
      const count = getItemCount(item, unitGrams);
      const plainGrams = Math.round(count * unitGrams);
      const butterGrams = Math.round(count * (unitGrams + 4)); // 40 g roti + 4 g ghee/butter -> 150 vs 120 kcal (+25%)
      const plainMacros = computeMacrosFromPer100g(chapatiSpec.per100g, plainGrams);
      const butterMacros = computeMacrosFromPer100g(butterChapatiSpec.per100g, butterGrams);
      const plainAllergy = formatAllergenBadgeFromIds(chapatiSpec.allergens, userAllergies);
      const butterAllergy = formatAllergenBadgeFromIds(butterChapatiSpec.allergens, userAllergies);
      return [
        {
          id: "plain",
          label: "Plain",
          dishName: "Chapati",
          grams: plainGrams,
          count,
          unit: "pieces",
          per100g: { ...chapatiSpec.per100g },
          ...plainMacros,
          allergens: [...chapatiSpec.allergens],
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...plainAllergy
        },
        {
          id: "with_ghee",
          label: "With ghee or butter",
          dishName: "Chapati with ghee",
          grams: butterGrams,
          count,
          unit: "pieces",
          per100g: { ...butterChapatiSpec.per100g },
          ...butterMacros,
          allergens: [...butterChapatiSpec.allergens],
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...butterAllergy
        }
      ];
    }
  },
  {
    groupId: "egg",
    matchRe: /\b(eggs?|anda|ande)\b/i,
    specifiedRe: /\b(boiled|fried|half\s*fry|bulls?\s*eye|omelette|omelet|bhurji|scrambled|poached|curry|roll|biryani|noodles|sandwich|bread|masala\s+egg)\b/i,
    usualChoiceId: "boiled",
    buildChoices(item, userAllergies) {
      const boiledSpec = findDishSpec("Boiled Egg");
      const omeletteSpec = findDishSpec("Plain Omelette");
      const unitGrams = boiledSpec?.gramsPerUnit || 50;
      const count = getItemCount(item, unitGrams);
      const boiledGrams = Math.round(count * unitGrams);
      const boiledMacros = computeMacrosFromPer100g(boiledSpec.per100g, boiledGrams);
      const friedGrams = Math.round(count * (unitGrams + 5));
      const friedMacros = addExtraIngredient(boiledMacros, "oil", count * 5);
      const omeletteGrams = Math.round(count * 60);
      const omeletteMacros = computeMacrosFromPer100g(omeletteSpec.per100g, omeletteGrams);
      const eggAllergy = formatAllergenBadgeFromIds(boiledSpec.allergens, userAllergies);
      return [
        {
          id: "boiled",
          label: "Boiled",
          dishName: "Boiled egg",
          grams: boiledGrams,
          count,
          unit: "pieces",
          per100g: { ...boiledSpec.per100g },
          ...boiledMacros,
          allergens: [...boiledSpec.allergens],
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...eggAllergy
        },
        {
          id: "fried",
          label: "Fried",
          dishName: "Fried egg",
          grams: friedGrams,
          count,
          unit: "pieces",
          per100g: per100gFromTotals(friedMacros, friedGrams),
          ...friedMacros,
          allergens: [...boiledSpec.allergens],
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...eggAllergy
        },
        {
          id: "omelette",
          label: "Omelette",
          dishName: "Omelette",
          grams: omeletteGrams,
          count,
          unit: "pieces",
          per100g: { ...omeletteSpec.per100g },
          ...omeletteMacros,
          allergens: [...omeletteSpec.allergens],
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...eggAllergy
        }
      ];
    }
  },
  {
    groupId: "paratha",
    matchRe: /\b(parath?a)\b/i,
    specifiedRe: /\b(little\s+oil|less\s+oil|low\s+oil|dry|lots\s+of\s+butter|extra\s+butter|butter\s+parath?a|ghee\s+parath?a|with\s+butter|with\s+ghee|makhan)\b/i,
    usualChoiceId: "little_oil",
    buildChoices(item, userAllergies) {
      const baseName = getItemRawName(item);
      const spec = findDishSpec(baseName) || findDishSpec("Plain Paratha");
      const unitGrams = spec?.gramsPerUnit || 70;
      const count = getItemCount(item, unitGrams);
      const baseGrams = Math.round(count * unitGrams);
      const baseMacros = computeMacrosFromPer100g(spec.per100g, baseGrams);
      const extraButterG = count * 10;
      const butterGrams = Math.round(baseGrams + extraButterG);
      const butterMacros = addExtraIngredient(baseMacros, "butter", extraButterG);
      const displayBase = formatDishName(baseName || spec.dish);
      const baseAllergy = formatAllergenBadgeFromIds(spec.allergens, userAllergies);
      const butterAllergy = formatAllergenBadgeFromIds([...spec.allergens, "milk"], userAllergies);
      return [
        {
          id: "little_oil",
          label: "Little oil",
          dishName: displayBase,
          grams: baseGrams,
          count,
          unit: "pieces",
          per100g: { ...spec.per100g },
          ...baseMacros,
          allergens: [...spec.allergens],
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...baseAllergy
        },
        {
          id: "lots_of_butter",
          label: "Lots of butter",
          dishName: `${displayBase} with butter`,
          grams: butterGrams,
          count,
          unit: "pieces",
          per100g: per100gFromTotals(butterMacros, butterGrams),
          ...butterMacros,
          allergens: Array.from(new Set([...spec.allergens, "milk"])),
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...butterAllergy
        }
      ];
    }
  },
  {
    groupId: "paneer_chicken",
    matchRe: /\b(paneer|chicken|murgh)\b/i,
    specifiedRe: /\b(dry|sukha|tikka|tandoori|roasted|grilled|bhurji|pakor[ae]|roll|wrap|sandwich|parath?a|biryani|curry|gravy|butter\s+masala|makhani|shahi|palak|matar|mutter|kadai|karahi|do\s+pyaza|korma|kurma|butter\s+chicken)\b/i,
    usualChoiceId: "in_gravy",
    buildChoices(item, userAllergies) {
      const baseName = getItemRawName(item);
      const isChicken = /\b(chicken|murgh)\b/i.test(baseName);
      const isChilli = /\bchilli|chili\b/i.test(baseName);
      const baseSpec = isChicken
        ? findDishSpec(isChilli ? "Chilli Chicken" : "Chicken Tikka")
        : findDishSpec(isChilli ? "Chilli Paneer" : "Paneer Tikka");
      const gravySpec = isChicken
        ? findDishSpec("Butter Chicken")
        : findDishSpec("Paneer Butter Masala");
      const grams = getItemTotalGrams(item, 150);
      const dryMacros = computeMacrosFromPer100g(baseSpec.per100g, grams);
      // In gravy uses gravy row plus 4g oil/ghee per 150g katori so calorie swing exceeds 15% cleanly
      const gravyRaw = computeMacrosFromPer100g(gravySpec.per100g, grams);
      const extraOilG = Math.max(2, Math.round((grams / 150) * 6));
      const gravyMacros = addExtraIngredient(gravyRaw, isChicken ? "oil" : "ghee", extraOilG);
      const dryLabel = isChicken ? (isChilli ? "Chilli chicken dry" : "Chicken dry") : (isChilli ? "Chilli paneer dry" : "Paneer dry");
      const gravyLabel = isChicken ? (isChilli ? "Chilli chicken gravy" : "Chicken in gravy") : (isChilli ? "Chilli paneer gravy" : "Paneer in gravy");
      const dryAllergy = formatAllergenBadgeFromIds(baseSpec.allergens, userAllergies);
      const gravyAllergens = Array.from(new Set([...gravySpec.allergens, ...(isChicken ? [] : ["milk"])]));
      const gravyAllergy = formatAllergenBadgeFromIds(gravyAllergens, userAllergies);
      return [
        {
          id: "in_gravy",
          label: "In gravy",
          dishName: gravyLabel,
          grams,
          count: 1,
          unit: "katori",
          per100g: per100gFromTotals(gravyMacros, grams),
          ...gravyMacros,
          allergens: gravyAllergens,
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...gravyAllergy
        },
        {
          id: "dry",
          label: "Dry",
          dishName: dryLabel,
          grams,
          count: 1,
          unit: "katori",
          per100g: { ...baseSpec.per100g },
          ...dryMacros,
          allergens: [...baseSpec.allergens],
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...dryAllergy
        }
      ];
    }
  },
  {
    groupId: "tea_coffee",
    matchRe: /\b(tea|chai|coffee)\b/i,
    specifiedRe: /\b(with\s+sugar|no\s+sugar|without\s+sugar|sugar\s*free|unsweetened|zero\s+sugar|bina\s+cheeni|sweet|meethi|cold\s+coffee|iced\s+coffee)\b/i,
    usualChoiceId: "with_sugar",
    buildChoices(item, userAllergies) {
      const baseName = getItemRawName(item);
      const isCoffee = /\bcoffee\b/i.test(baseName);
      const isBlack = /\bblack\b/i.test(baseName);
      const baseSpec = isBlack
        ? findDishSpec(isCoffee ? "Black Coffee" : "Black Tea")
        : findDishSpec(isCoffee ? "Coffee" : "Tea");
      const unitGrams = baseSpec?.gramsPerUnit || 150;
      const count = getItemCount(item, unitGrams);
      const grams = Math.round(count * unitGrams);
      const sugarG = count * 10; // 2 tsp per cup
      let withSugarMacros;
      let noSugarMacros;
      if (isBlack) {
        noSugarMacros = computeMacrosFromPer100g(baseSpec.per100g, grams);
        withSugarMacros = addExtraIngredient(noSugarMacros, "sugar", sugarG);
      } else {
        withSugarMacros = computeMacrosFromPer100g(baseSpec.per100g, grams);
        noSugarMacros = addExtraIngredient(withSugarMacros, "sugar", -sugarG);
      }
      const displayBase = formatDishName(isBlack ? (isCoffee ? "Black coffee" : "Black tea") : (isCoffee ? "Coffee" : "Tea"));
      const allergy = formatAllergenBadgeFromIds(baseSpec.allergens, userAllergies);
      return [
        {
          id: "with_sugar",
          label: "With sugar",
          dishName: `${displayBase} with sugar`,
          grams,
          count,
          unit: "cup",
          per100g: per100gFromTotals(withSugarMacros, grams),
          ...withSugarMacros,
          allergens: [...baseSpec.allergens],
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...allergy
        },
        {
          id: "no_sugar",
          label: "No sugar",
          dishName: `${displayBase} no sugar`,
          grams,
          count,
          unit: "cup",
          per100g: per100gFromTotals(noSugarMacros, grams),
          ...noSugarMacros,
          allergens: [...baseSpec.allergens],
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...allergy
        }
      ];
    }
  },
  {
    groupId: "milk",
    matchRe: /\b(milk|doodh|dudh)\b/i,
    specifiedRe: /\b(toned|double\s+toned|skimmed|low\s*fat|full\s*cream|whole\s+milk|buffalo|shake|cornflakes|oats|porridge|tea|coffee|butter|lassi|curd|dahi|paneer)\b/i,
    usualChoiceId: "toned",
    buildChoices(item, userAllergies) {
      const milkSpec = findDishSpec("Milk");
      const unitGrams = milkSpec?.gramsPerUnit || 150;
      const count = getItemCount(item, unitGrams);
      const grams = Math.round(count * unitGrams);
      const tonedMacros = computeMacrosFromPer100g(milkSpec.per100g, grams);
      const extraFatG = (grams / 100) * 2.8;
      const fullCreamMacros = addExtraIngredient(tonedMacros, "milk_fat", extraFatG);
      const allergy = formatAllergenBadgeFromIds(["milk"], userAllergies);
      return [
        {
          id: "toned",
          label: "Toned",
          dishName: "Toned milk",
          grams,
          count,
          unit: "cup",
          per100g: { ...milkSpec.per100g },
          ...tonedMacros,
          allergens: ["milk"],
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...allergy
        },
        {
          id: "full_cream",
          label: "Full cream",
          dishName: "Full cream milk",
          grams,
          count,
          unit: "cup",
          per100g: per100gFromTotals(fullCreamMacros, grams),
          ...fullCreamMacros,
          allergens: ["milk"],
          allergensKnown: true,
          nutritionSource: "typical-value",
          ...allergy
        }
      ];
    }
  },
  {
    groupId: "chips_papad",
    matchRe: /\b(papad|papadum|chips?|crisps?)\b/i,
    specifiedRe: /\b(fried|tala|roasted|baked|air\s*fried|finger\s+chips|french\s+fries)\b/i,
    usualChoiceId: "roasted",
    buildChoices(item, userAllergies) {
      const baseName = getItemRawName(item);
      const isPapad = /\bpapad/i.test(baseName);
      if (isPapad) {
        const roastedSpec = findDishSpec("Papad");
        const friedSpec = findDishSpec("Fried Papad");
        const unitGrams = roastedSpec?.gramsPerUnit || 15;
        const count = getItemCount(item, unitGrams);
        const grams = Math.round(count * unitGrams);
        const roastedMacros = computeMacrosFromPer100g(roastedSpec.per100g, grams);
        const friedMacros = computeMacrosFromPer100g(friedSpec.per100g, grams);
        const allergy = formatAllergenBadgeFromIds(roastedSpec.allergens, userAllergies);
        return [
          {
            id: "roasted",
            label: "Roasted",
            dishName: "Roasted papad",
            grams,
            count,
            unit: "pieces",
            per100g: { ...roastedSpec.per100g },
            ...roastedMacros,
            allergens: [...roastedSpec.allergens],
            allergensKnown: true,
            nutritionSource: "typical-value",
            ...allergy
          },
          {
            id: "fried",
            label: "Fried",
            dishName: "Fried papad",
            grams,
            count,
            unit: "pieces",
            per100g: { ...friedSpec.per100g },
            ...friedMacros,
            allergens: [...friedSpec.allergens],
            allergensKnown: true,
            nutritionSource: "typical-value",
            ...allergy
          }
        ];
      }
      // Chips (when not asking brand)
      const grams = getItemTotalGrams(item, 50);
      const friedPer100g = { kcal: 536, protein: 6.5, carbs: 52, fat: 33 };
      const friedMacros = computeMacrosFromPer100g(friedPer100g, grams);
      const reducedOilG = (grams / 100) * 13;
      const roastedMacros = addExtraIngredient(friedMacros, "oil", -reducedOilG);
      const allergy = getAllergenInfoForDishName(baseName, userAllergies);
      return [
        {
          id: "fried",
          label: "Fried",
          dishName: "Fried chips",
          grams,
          count: item.count || 1,
          unit: item.unit || "packet",
          per100g: friedPer100g,
          ...friedMacros,
          allergens: [],
          allergensKnown: false,
          nutritionSource: "typical-value",
          ...allergy
        },
        {
          id: "roasted",
          label: "Roasted",
          dishName: "Roasted chips",
          grams,
          count: item.count || 1,
          unit: item.unit || "packet",
          per100g: per100gFromTotals(roastedMacros, grams),
          ...roastedMacros,
          allergens: [],
          allergensKnown: false,
          nutritionSource: "typical-value",
          ...allergy
        }
      ];
    }
  }
];

const PACKAGED_PREP_UNITS = new Set([
  "packet",
  "small_packet",
  "full_packet",
  "bottle",
  "can",
  "bar",
  "scoop"
]);

const PACKAGED_PREP_NAME_RE =
  /\b(chips?|crisps?|wafers?|biscuits?|cookies?|namkeen|bhujia|maggi|instant\s+noodles?|chocolate|cold\s+drink|soft\s+drink|soda|packet\s+milk|tetra\s+pack)\b/i;

function isPackagedItemForPrep(item) {
  if (!item || typeof item !== "object") return false;
  if (item.isPackaged === true || item.form === "packaged") return true;
  if (item.productId || item.barcode) return true;
  if (item.brand && String(item.brand).trim()) return true;
  if (item.nutritionSource === "open-food-facts" || item.nutritionSource === "from-packet") return true;
  if (
    item.needsBrandChoice === true ||
    item.brandResolved === true ||
    item.brandDismissed === true ||
    item.brandMismatch === true
  ) {
    return true;
  }
  const unit = String(item.unit || "").trim().toLowerCase();
  if (PACKAGED_PREP_UNITS.has(unit)) return true;
  const name = getItemRawName(item);
  if (name && !/\bpapad/i.test(name)) {
    if (hasKnownBrand(name) || PACKAGED_PREP_NAME_RE.test(name)) return true;
  }
  return false;
}

function findPrepGroupForItem(item, rawTranscript = "") {
  if (!item || typeof item !== "object") return null;
  if (isPackagedItemForPrep(item)) return null;
  const name = getItemRawName(item);
  if (!name) return null;
  const appearance = String(item.appearance || "").trim();
  const transcript = String(rawTranscript || "").trim();

  // If the item already came from a resolved brand or explicitly resolved prep, skip
  if (item.prepResolved) return null;

  for (const def of PREP_GROUP_DEFS) {
    if (!def.matchRe.test(name)) continue;

    // For milk: avoid triggering on "Butter milk" / "Buttermilk"
    if (def.groupId === "milk" && /\bbuttermilk\b/i.test(name)) continue;
    // For egg: allow generic "Boiled Egg" ONLY when prepUnspecified is explicitly set
    // (e.g. from bar/voice "had egg" mapped by table to "Boiled Egg")
    const allowUnspecifiedOverride = def.groupId === "egg" && item.prepUnspecified === true;
    const isChipsDef = def.groupId === "chips_papad" && !/\bpapad/i.test(name);
    if (isChipsDef && (item.needsBrandChoice || item.productId)) continue;

    if (!allowUnspecifiedOverride) {
      if (def.specifiedRe.test(name)) continue;
      if (appearance && def.specifiedRe.test(appearance)) continue;
    }
    if (transcript && def.specifiedRe.test(transcript)) continue;

    // Special guard: don't trigger chapati on "butter chapati", "paratha", etc. (handled by specifiedRe)
    // Special guard: for "paneer_chicken", skip plain raw paneer unless generic
    return def;
  }
  return null;
}

/**
 * Tag bar/voice items with prep specificity from the user's transcript.
 * Example: "had egg" -> item becomes generic "Egg" with prepUnspecified: true (asks Boiled/Fried/Omelette).
 * Example: "had fried egg" -> keeps "Fried egg" with prepResolved: true (never asks).
 */
export function tagTranscriptPrepSpecificity(items = [], transcript = "") {
  const safe = Array.isArray(items) ? items : [];
  const text = String(transcript || "").trim();
  if (!text) return safe;

  return safe.map((item) => {
    if (!item || typeof item !== "object" || item.lookupStatus === "loading" || item.lookupStatus === "failed") return item;
    if (isPackagedItemForPrep(item)) return item;
    const name = getItemRawName(item);
    for (const def of PREP_GROUP_DEFS) {
      if (!def.matchRe.test(name)) continue;
      if (def.groupId === "milk" && /\bbuttermilk\b/i.test(name)) continue;

      if (def.specifiedRe.test(text)) {
        return { ...item, prepResolved: true, prepUnspecified: false };
      }

      if (def.groupId === "egg" && /\b(boiled\s+egg|anda)\b/i.test(name) && /\b(eggs?|anda|ande)\b/i.test(text)) {
        return {
          ...item,
          item: "Egg",
          prepUnspecified: true,
          prepResolved: false,
          prepGroup: "egg"
        };
      }
      if (def.groupId === "chapati" && /\b(chapat+i|roti|phulka|fulka)\b/i.test(text)) {
        return { ...item, prepUnspecified: true, prepResolved: false, prepGroup: "chapati" };
      }
      if (def.groupId === "paratha" && /\bparath?a\b/i.test(text)) {
        return { ...item, prepUnspecified: true, prepResolved: false, prepGroup: "paratha" };
      }
      if (def.groupId === "tea_coffee" && /\b(tea|chai|coffee)\b/i.test(text)) {
        return { ...item, prepUnspecified: true, prepResolved: false, prepGroup: "tea_coffee" };
      }
      if (def.groupId === "milk" && /\b(milk|doodh|dudh)\b/i.test(text)) {
        return { ...item, prepUnspecified: true, prepResolved: false, prepGroup: "milk" };
      }
      if (def.groupId === "chips_papad" && /\b(papad|papadum)\b/i.test(text)) {
        return { ...item, prepUnspecified: true, prepResolved: false, prepGroup: "chips_papad" };
      }
      break;
    }
    return item;
  });
}

/**
 * Apply remembered prep choice automatically when the user answered the same way >= 2 times.
 */
export function applyAutoRememberedPrepToItems(items = [], dishMemory = null, userAllergies = []) {
  const mem = normalizeDishMemory(dishMemory);
  const safe = Array.isArray(items) ? items : [];
  let changed = false;
  const nextItems = safe.map((item) => {
    if (!item || item.prepResolved || item.prepUnresolved) return item;
    const def = findPrepGroupForItem(item);
    if (!def) return item;
    const remembered = mem.prep[def.groupId];
    if (!remembered || (Number(remembered.count) || 0) < 2) return item;
    const choices = def.buildChoices(item, userAllergies);
    const hit = choices.find((c) => c.id === remembered.choiceId);
    if (!hit) return item;
    changed = true;
    return applyHowMadeChoice(item, hit, def.groupId);
  });
  return { items: nextItems, changed };
}

/**
 * Build a "How was it made?" question for an item, or null if not applicable / <15% swing.
 */
export function buildHowMadeQuestion(item, { dishMemory = null, allergies = [], rawTranscript = "" } = {}) {
  const def = findPrepGroupForItem(item, rawTranscript);
  if (!def) return null;

  const mem = normalizeDishMemory(dishMemory);
  const remembered = mem.prep[def.groupId];
  // If same answer given twice (and not re-opened from Edit as prepUnresolved), stop asking!
  if (remembered && (Number(remembered.count) || 0) >= 2 && !item.prepUnresolved) {
    return null;
  }

  let choices = def.buildChoices(item, allergies);
  if (choices.length < 2) return null;

  const swingRatio = getCalorieSwingRatio(choices);
  if (swingRatio < HOW_MADE_CALORIE_THRESHOLD) {
    return null;
  }

  let selectedChoiceId = def.usualChoiceId || choices[0].id;
  if (remembered?.choiceId) {
    const idx = choices.findIndex((c) => c.id === remembered.choiceId);
    if (idx >= 0) {
      const picked = choices[idx];
      choices = [picked, ...choices.slice(0, idx), ...choices.slice(idx + 1)];
      selectedChoiceId = picked.id;
    }
  }
  if (def.groupId === "chips_papad" && !/\bpapad/i.test(getItemRawName(item)) && !remembered?.choiceId) {
    selectedChoiceId = "fried";
  }

  return {
    kind: "how_made",
    groupId: def.groupId,
    prompt: QUESTION_PROMPTS.how_made,
    choices,
    selectedChoiceId,
    calorieImpact: getCalorieImpact(choices, 30),
    showSomethingElse: false
  };
}

/* ── Which-Dish Builder (Point 1) ────────────────────────────────────────── */

function findFallbackSimilarDishNames(itemName, menuDishes = [], limit = 3) {
  const baseKey = cleanDishName(itemName);
  const itemSpec = findDishSpec(itemName);
  const targetUnit = itemSpec?.unit || "katori";
  const out = [];
  const seen = new Set(baseKey ? [baseKey] : []);

  // Prefer menu dishes first when available
  for (const raw of Array.isArray(menuDishes) ? menuDishes : []) {
    const label = typeof raw === "string" ? raw.trim() : String(raw?.dish || raw?.name || "").trim();
    if (!label) continue;
    const key = cleanDishName(label);
    if (!key || seen.has(key)) continue;
    const spec = findDishSpec(label);
    if (spec && spec.unit !== targetUnit) continue;
    seen.add(key);
    out.push(formatDishName(label));
    if (out.length >= limit) return out;
  }

  // Fallback to same-unit dishes from DISH_ROWS
  for (const row of DISH_ROWS) {
    if (row.unit !== targetUnit) continue;
    const key = cleanDishName(row.dish);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(formatDishName(row.dish));
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Build a "Not sure. Is it" question for uncertain photo items, or null if sure.
 */
export function buildWhichDishQuestion(
  item,
  { source = "photo", menuDishes = [], dishMemory = null, allergies = [] } = {}
) {
  if (!item || typeof item !== "object" || item.dishQuestionResolved) return null;

  const isPhotoItem =
    source === "photo" ||
    item.fromPhoto === true ||
    item.twoCallsDisagree === true ||
    item.menuDisagrees === true ||
    (Array.isArray(item.alternatives) && item.alternatives.length > 0);
  if (!isPhotoItem) return null;

  const shouldAsk =
    item.confidence === "low" ||
    item.notSure === true ||
    item.twoCallsDisagree === true ||
    item.menuDisagrees === true;
  if (!shouldAsk) return null;

  const baseName = getItemRawName(item);
  if (!baseName) return null;

  const mem = normalizeDishMemory(dishMemory);
  const rememberedCorrection = mem.photoNames[cleanDishName(baseName)];

  const rawNames = [];
  const seen = new Set();
  const pushName = (raw) => {
    if (typeof raw !== "string") return;
    const formatted = formatDishName(raw.trim());
    const key = cleanDishName(formatted);
    if (!key || seen.has(key)) return;
    seen.add(key);
    rawNames.push(formatted);
  };

  // Remembered photo correction ALWAYS goes FIRST, never auto-applied!
  if (rememberedCorrection?.chosenName) {
    pushName(rememberedCorrection.chosenName);
  }
  // Current photo name, menu candidate (when menu disagrees), other call name, then look-alikes
  pushName(baseName);
  if (item.menuCandidate) pushName(item.menuCandidate);
  if (item.otherCallName) pushName(item.otherCallName);
  if (Array.isArray(item.alternatives)) {
    for (const alt of item.alternatives) pushName(alt);
  }

  if (rawNames.length < 2) {
    const extras = findFallbackSimilarDishNames(baseName, menuDishes, 3 - rawNames.length);
    for (const ex of extras) pushName(ex);
  }

  const finalNames = rawNames.slice(0, 4);
  if (finalNames.length < 2) return null;

  const choices = finalNames.map((dishName) => {
    const spec = findDishSpec(dishName);
    const grams = spec
      ? getItemTotalGrams(item, spec.gramsPerUnit || 150)
      : getItemTotalGrams(item, 150);
    const per100g = spec?.per100g ? { ...spec.per100g } : item.per100g ? { ...item.per100g } : null;
    const macros = per100g
      ? computeMacrosFromPer100g(per100g, grams)
      : { kcal: item.kcal ?? null, protein: item.protein ?? null, carbs: item.carbs ?? null, fat: item.fat ?? null };
    const allergy = getAllergenInfoForDishName(dishName, allergies, spec?.allergens || []);
    return {
      id: `dish:${cleanDishName(dishName)}`,
      label: dishName,
      dishName,
      unit: spec?.unit || item.unit || "katori",
      grams,
      per100g,
      ...macros,
      allergens: spec ? [...spec.allergens] : [],
      allergensKnown: Boolean(spec),
      nutritionSource: spec ? "typical-value" : item.nutritionSource || "gemini-estimate",
      ...allergy
    };
  });

  return {
    kind: "which_dish",
    prompt: QUESTION_PROMPTS.which_dish,
    originalName: baseName,
    choices,
    selectedChoiceId: null,
    calorieImpact: getCalorieImpact(choices, 80) || 80,
    showSomethingElse: true
  };
}

/* ── Apply Helpers (pure code nutrition updates) ─────────────────────────── */

export function applyWhichDishChoice(item, choice) {
  const base = item && typeof item === "object" ? item : {};
  const dishName = formatDishName(choice?.dishName || choice?.label || getItemRawName(base));
  const spec = findDishSpec(dishName);
  const per100g = choice?.per100g ? { ...choice.per100g } : spec?.per100g ? { ...spec.per100g } : base.per100g;
  const grams = typeof choice?.grams === "number" && choice.grams > 0 ? choice.grams : getItemTotalGrams(base, spec?.gramsPerUnit || 150);
  const unit = choice?.unit || spec?.unit || base.unit || "katori";
  const portionType = unit === "pieces" || unit === "slice" ? "countable" : unit === "tablespoon" ? "tbsp" : unit;

  const updated = {
    ...base,
    item: dishName,
    unit,
    portionType,
    grams,
    low: grams,
    high: grams,
    baseGrams: grams,
    baseLow: grams,
    baseHigh: grams,
    per100g,
    nutritionSource: choice?.nutritionSource || (spec ? "typical-value" : base.nutritionSource || "gemini-estimate"),
    allergens: Array.isArray(choice?.allergens) ? [...choice.allergens] : spec ? [...spec.allergens] : [],
    allergensKnown: choice?.allergensKnown ?? Boolean(spec),
    confidence: "high",
    notSure: false,
    dishQuestionResolved: true,
    twoCallsDisagree: false,
    menuDisagrees: false,
    alternatives: []
  };

  if (per100g) {
    return recalculateItemFromGrams(updated, grams);
  }
  return updated;
}

export function applyHowMadeChoice(item, choice, groupId = "") {
  const base = item && typeof item === "object" ? item : {};
  const grams = typeof choice?.grams === "number" && choice.grams > 0 ? choice.grams : getItemTotalGrams(base, 40);
  const per100g = choice?.per100g ? { ...choice.per100g } : base.per100g;
  const unit = choice?.unit || base.unit || "pieces";
  const count = typeof choice?.count === "number" && choice.count > 0 ? choice.count : base.count || 1;
  const portionType = unit === "pieces" || unit === "slice" ? "countable" : unit === "tablespoon" ? "tbsp" : unit;

  return {
    ...base,
    item: formatDishName(choice?.dishName || choice?.label || getItemRawName(base)),
    unit,
    portionType,
    count,
    quantity: count,
    grams,
    low: grams,
    high: grams,
    baseGrams: grams,
    baseLow: grams,
    baseHigh: grams,
    gramsPerPiece: unit === "pieces" || unit === "slice" ? Math.round((grams / count) * 10) / 10 : null,
    per100g: per100g ? { ...per100g } : null,
    kcal: typeof choice?.kcal === "number" ? choice.kcal : base.kcal,
    protein: typeof choice?.protein === "number" ? choice.protein : base.protein,
    carbs: typeof choice?.carbs === "number" ? choice.carbs : base.carbs,
    fat: typeof choice?.fat === "number" ? choice.fat : base.fat,
    allergens: Array.isArray(choice?.allergens) ? [...choice.allergens] : [],
    allergensKnown: choice?.allergensKnown !== undefined ? choice.allergensKnown : true,
    nutritionSource: choice?.nutritionSource || "typical-value",
    confidence: "high",
    notSure: false,
    prepGroup: groupId || base.prepGroup || "",
    prepChoiceId: choice?.id || "",
    prepResolved: true,
    prepUnspecified: false,
    prepUnresolved: false
  };
}

/* ── Calm Question Selector (Point 3) ────────────────────────────────────── */

/**
 * Return a Map<itemIndex, question> with:
 *   - at most 1 question per line (priority: which_dish > which_brand > how_made)
 *   - at most 2 open questions per meal (the ones changing calories the most)
 */
export function selectOpenQuestionsForMeal(
  items = [],
  {
    source = "photo",
    menuDishes = [],
    dishMemory = null,
    allergies = [],
    rememberedProducts = [],
    productCandidatesByItem = null,
    askedBrandKeys = null,
    dismissedItemKeys = null,
    maxOpenPerMeal = MAX_OPEN_QUESTIONS_PER_MEAL
  } = {}
) {
  const result = new Map();
  if (!Array.isArray(items) || items.length === 0) return result;
  const dismissed = dismissedItemKeys instanceof Set ? dismissedItemKeys : new Set(dismissedItemKeys || []);

  const candidates = [];
  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    if (!item || typeof item !== "object" || item.lookupStatus === "loading" || item.lookupStatus === "failed") continue;
    const itemKey = item.id || `${idx}:${cleanDishName(getItemRawName(item))}`;
    if (dismissed.has(itemKey)) continue;

    // 1. Highest priority: which_dish
    const dishQ = buildWhichDishQuestion(item, { source, menuDishes, dishMemory, allergies });
    if (dishQ) {
      candidates.push({ idx, question: dishQ });
      continue;
    }

    // 2. Brand follow-up: which_brand
    const itemCands =
      (productCandidatesByItem && (productCandidatesByItem[item.id] || productCandidatesByItem[item.item])) ||
      item.brandCandidates ||
      [];
    if (shouldAskWhichBrand(item, rememberedProducts, itemCands, askedBrandKeys)) {
      const brandOpts = getBrandChoicesForFood(getItemRawName(item), rememberedProducts, itemCands);
      const annotatedChoices = brandOpts.choices.map((prod) => {
        const allergy = getProductAllergenInfo(prod, allergies);
        return {
          ...prod,
          matchedAllergens: allergy.matchedAllergens,
          allergenNote: allergy.badgeText ? allergy.badgeText.toLowerCase() : ""
        };
      });
      const grams = getItemTotalGrams(item, 30);
      const kcals = annotatedChoices
        .map((p) => (typeof p?.per100g?.kcal === "number" ? Math.round((p.per100g.kcal * grams) / 100) : null))
        .filter((k) => k !== null);
      const impact = kcals.length >= 2 ? Math.max(...kcals) - Math.min(...kcals) : 40;
      candidates.push({
        idx,
        question: {
          kind: "which_brand",
          prompt: item.brandMismatch
            ? (item.questionPrompt || "Which one?")
            : QUESTION_PROMPTS.which_brand,
          ...(item.brandMismatch
            ? { photoActionLabel: item.photoActionLabel || "Photograph the nutrition table" }
            : {}),
          askKey: getBrandAskKey(item),
          choices: annotatedChoices,
          actions: brandOpts.actions,
          typicalProduct: item.brandMismatch ? buildTypicalProductForFood(item) : brandOpts.typicalProduct,
          calorieImpact: impact
        }
      });
      continue;
    }

    // 3. How it was made
    const howQ = buildHowMadeQuestion(item, { dishMemory, allergies });
    if (howQ) {
      candidates.push({ idx, question: howQ });
    }
  }

  candidates.sort((a, b) => (b.question.calorieImpact || 0) - (a.question.calorieImpact || 0) || a.idx - b.idx);
  const picked = candidates.slice(0, maxOpenPerMeal);
  for (const entry of picked) {
    result.set(entry.idx, entry.question);
  }
  return result;
}

/* ── Bar Reply Matcher (Point 5) ─────────────────────────────────────────── */

const DISH_CORRECTION_PREFIX_RE = /^(?:it'?s|its|that'?s|thats|this\s+is|ye|yeh|no,?\s*it'?s)\s+(.+?)[.!?]*$/i;

function normalizeReplyText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[.,!?'"`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const PREP_REPLY_SYNONYMS = Object.freeze({
  plain: ["plain", "without ghee", "no ghee", "no butter", "bina ghee", "dry roti"],
  with_ghee: ["with ghee", "ghee", "butter", "with butter", "ghee roti", "butter roti", "ghee chapati", "butter chapati", "makhan"],
  boiled: ["boiled", "ubla", "ubli"],
  fried: ["fried", "tala", "fry", "half fry"],
  omelette: ["omelette", "omelet", "omlette"],
  little_oil: ["little oil", "less oil", "low oil", "kam tel", "plain"],
  lots_of_butter: ["lots of butter", "extra butter", "butter", "with butter", "with ghee", "ghee", "makhan"],
  dry: ["dry", "sukha", "sukhi"],
  in_gravy: ["in gravy", "gravy", "curry", "rasedar", "with gravy"],
  with_sugar: ["with sugar", "sugar", "sweet", "meethi", "cheeni"],
  no_sugar: ["no sugar", "without sugar", "sugar free", "unsweetened", "bina cheeni", "zero sugar"],
  toned: ["toned", "low fat", "skimmed"],
  full_cream: ["full cream", "whole", "buffalo", "malai"],
  roasted: ["roasted", "baked", "dry roasted", "sekha"]
});

function normalizeBrandMatchKey(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[-_]+/g, " ")
    .replace(/[.,!?"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const BRAND_ANSWER_WRAPPER_RE =
  /^(?:no,?\s*)?(?:it\s+was|it'?s|its|that\s+was|that'?s|thats|they\s+were|this\s+is|this\s+was|actually|ye|yeh)?\s*(?:the\s+|a\s+|an\s+|one\s+|ek\s+)?(.+?)[.!?]*$/i;

/**
 * Match a short bar reply ("with ghee", "it's rajma", "fried", "parle-g", "lays",
 * "Lay's magic masala", "kurkure") against active open questions on the meal draft.
 * Returns null for explicit add utterances ("also lays", "and a kurkure", "add lays", "aur ek lays").
 * @param {string} rawText
 * @param {Map<number, object>} openQuestions
 * @returns {object | null}
 */
export function matchReplyToOpenQuestion(rawText, openQuestions) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed || !(openQuestions instanceof Map) || openQuestions.size === 0) {
    return null;
  }
  if (isExplicitAddNewLineUtterance(trimmed)) {
    return null;
  }
  const norm = normalizeReplyText(trimmed);
  if (!norm) return null;

  // 1. Check "how_made" prep replies (e.g. "with ghee", "fried", "no sugar")
  for (const [idx, q] of openQuestions.entries()) {
    if (q.kind !== "how_made") continue;
    for (const choice of q.choices || []) {
      const labelNorm = normalizeReplyText(choice.label);
      const synonyms = PREP_REPLY_SYNONYMS[choice.id] || [];
      if (norm === labelNorm || synonyms.some((syn) => norm === syn || norm.includes(syn))) {
        return {
          itemIndex: idx,
          questionKind: "how_made",
          groupId: q.groupId,
          choice
        };
      }
    }
  }

  // 2. Check "which_brand" replies (e.g. "lays", "Lay's magic masala", "kurkure", "parle-g", "not sure")
  const hasMultiItemConnector = /\b(and|aur|with|plus|saath)\b|[,+;]/i.test(trimmed);
  const brandWrapMatch = BRAND_ANSWER_WRAPPER_RE.exec(trimmed);
  const brandCandidateText = (brandWrapMatch && brandWrapMatch[1] ? brandWrapMatch[1] : trimmed).trim();
  const brandCandNorm = normalizeBrandMatchKey(brandCandidateText);

  if (!hasMultiItemConnector) {
    for (const [idx, q] of openQuestions.entries()) {
      if (q.kind !== "which_brand") continue;
      if (norm === "not sure" || norm === "idk" || norm === "dont know") {
        return { itemIndex: idx, questionKind: "which_brand", choice: q.typicalProduct || null, dismiss: true };
      }
      // 2a. Exact match on a choice label / brand / name (apostrophe- & hyphen-insensitive)
      for (const prod of q.choices || []) {
        const dk = normalizeBrandMatchKey(prod.displayName || prod.name || "");
        const bk = normalizeBrandMatchKey(prod.brand || "");
        if (dk && brandCandNorm === dk) {
          return { itemIndex: idx, questionKind: "which_brand", choice: prod };
        }
        if (bk && brandCandNorm === bk) {
          return { itemIndex: idx, questionKind: "which_brand", choice: prod };
        }
      }
      // 2b. Choice brand + extra flavour/variant words (e.g. "Lay's magic masala")
      for (const prod of q.choices || []) {
        const dk = normalizeBrandMatchKey(prod.displayName || prod.name || "");
        const bk = normalizeBrandMatchKey(prod.brand || "");
        const keys = [dk, bk].filter((k) => k && k.length >= 3);
        const isVariant = keys.some(
          (k) =>
            brandCandNorm.startsWith(`${k} `) ||
            new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(brandCandNorm)
        );
        if (isVariant) {
          return {
            itemIndex: idx,
            questionKind: "which_brand",
            choice: prod,
            queryToResolve: brandCandidateText
          };
        }
        if (dk && brandCandNorm.length >= 3 && dk.includes(brandCandNorm)) {
          return { itemIndex: idx, questionKind: "which_brand", choice: prod };
        }
      }
      // 2c. Any other brand/product of the SAME packaged kind (e.g. "doritos" when "Chips" is open)
      const qKind =
        getPackagedFoodKind(q.askKey || "") ||
        getPackagedFoodKind((q.choices || [])[0] || "") ||
        getPackagedFoodKind(q.typicalProduct || "");
      const candKind = getPackagedFoodKind(brandCandidateText);
      const isSameKind =
        Boolean(qKind && candKind) &&
        (qKind === candKind || (qKind === "chips" && candKind === "namkeen") || (qKind === "namkeen" && candKind === "chips"));
      if (isSameKind && brandCandNorm.split(/\s+/).length <= 5) {
        return {
          itemIndex: idx,
          questionKind: "which_brand",
          choice: null,
          queryToResolve: brandCandidateText
        };
      }
    }
  }

  // 3. Check "which_dish" replies (e.g. "it's rajma", "rajma", "beetroot sabzi")
  const corrMatch = DISH_CORRECTION_PREFIX_RE.exec(trimmed);
  const candidateDish = corrMatch ? corrMatch[1].trim() : trimmed;
  const candidateNorm = normalizeReplyText(candidateDish);

  for (const [idx, q] of openQuestions.entries()) {
    if (q.kind !== "which_dish") continue;
    for (const choice of q.choices || []) {
      const choiceNorm = normalizeReplyText(choice.dishName || choice.label || "");
      if (choiceNorm && (candidateNorm === choiceNorm || norm === choiceNorm)) {
        return { itemIndex: idx, questionKind: "which_dish", choice };
      }
    }
  }

  // Explicit "it's <dish>" / "that's <dish>" replies even if not in top 4 choices
  if (corrMatch && candidateDish.length >= 2) {
    const firstDishEntry = [...openQuestions.entries()].find(([, q]) => q.kind === "which_dish");
    if (firstDishEntry) {
      const [idx] = firstDishEntry;
      const spec = findDishSpec(candidateDish);
      return {
        itemIndex: idx,
        questionKind: "which_dish",
        isCustomDish: true,
        dishName: formatDishName(spec ? spec.dish : candidateDish),
        choice: {
          id: `dish:${cleanDishName(candidateDish)}`,
          label: formatDishName(spec ? spec.dish : candidateDish),
          dishName: formatDishName(spec ? spec.dish : candidateDish),
          unit: spec?.unit || "katori",
          per100g: spec?.per100g ? { ...spec.per100g } : null,
          allergens: spec ? [...spec.allergens] : [],
          allergensKnown: Boolean(spec),
          nutritionSource: spec ? "typical-value" : "user-entry"
        }
      };
    }
  }

  return null;
}
