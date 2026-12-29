/**
 * Shared gram-based portion limits, unit conversion helpers, and impossible-amount
 * repair logic used by both client and server.
 * Zero Node, DOM, or package imports.
 */

import {
  CUP_GRAMS,
  GLASS_GRAMS,
  HANDFUL_GRAMS,
  KATORI_GRAMS,
  PLATE_GRAMS,
  TBSP_GRAMS,
  TSP_GRAMS,
  cleanDishName,
  findDishSpec,
} from './dishesTable.js';
import { isCondimentDishName } from './dishMatch.js';
import { findUsualWeight } from './usualWeights.js';

export const MIN_IMPOSSIBLE_GRAMS = 5;
export const BOWL_GRAMS = 180;
export const SERVING_GRAMS = 150;

export const STANDARD_UNIT_GRAMS = Object.freeze({
  grams: 1,
  ml: 1,
  katori: KATORI_GRAMS,
  cup: CUP_GRAMS,
  glass: GLASS_GRAMS,
  plate: PLATE_GRAMS,
  bowl: BOWL_GRAMS,
  serving: SERVING_GRAMS,
  tablespoon: TBSP_GRAMS,
  teaspoon: TSP_GRAMS,
  handful: HANDFUL_GRAMS,
  slice: 35,
  pieces: 40,
  packet: 70,
  small_packet: 30,
  bottle: 250,
  can: 300,
  bar: 45,
  scoop: 30,
});

const UNIT_SYNONYMS = Object.freeze({
  g: 'grams',
  gm: 'grams',
  gms: 'grams',
  gram: 'grams',
  grams: 'grams',
  ml: 'ml',
  mls: 'ml',
  millilitre: 'ml',
  milliliter: 'ml',
  millilitres: 'ml',
  milliliters: 'ml',
  piece: 'pieces',
  pc: 'pieces',
  pcs: 'pieces',
  pieces: 'pieces',
  slice: 'slice',
  slices: 'slice',
  tbsp: 'tablespoon',
  tablespoon: 'tablespoon',
  tablespoons: 'tablespoon',
  tsp: 'teaspoon',
  teaspoon: 'teaspoon',
  teaspoons: 'teaspoon',
  handful: 'handful',
  handfuls: 'handful',
  plate: 'plate',
  plates: 'plate',
  bowl: 'bowl',
  bowls: 'bowl',
  packet: 'packet',
  packets: 'packet',
  pack: 'packet',
  packs: 'packet',
  pouch: 'packet',
  full_packet: 'packet',
  small_packet: 'small_packet',
  'small packet': 'small_packet',
  'small pack': 'small_packet',
  'mini pack': 'small_packet',
  bottle: 'bottle',
  bottles: 'bottle',
  can: 'can',
  cans: 'can',
  bar: 'bar',
  bars: 'bar',
  scoop: 'scoop',
  scoops: 'scoop',
  cup: 'cup',
  cups: 'cup',
  glass: 'glass',
  glasses: 'glass',
  katori: 'katori',
  katoris: 'katori',
  serving: 'serving',
  servings: 'serving',
});

const WHOLE_STEP_UNITS = new Set([
  'pieces',
  'slice',
  'handful',
  'packet',
  'small_packet',
  'bottle',
  'can',
  'bar',
  'scoop',
]);

const WEIGHT_VOLUME_UNITS = new Set(['grams', 'ml']);

export const PACKAGED_KEEP_UNITS = new Set([
  'packet',
  'small_packet',
  'bottle',
  'can',
  'bar',
  'scoop',
]);

const HOT_CUP_DRINK_RE =
  /\b(tea|chai|coffee|milk|doodh|cocoa|bournvita|horlicks)\b/i;
const COLD_GLASS_DRINK_EXCLUDE_RE =
  /\b(cold\s*coffee|iced\s*coffee|shake|milkshake|smoothie|buttermilk|lassi|badam\s*milk)\b/i;

const PLAIN_BUTTER_RE =
  /^(?:(?:table|amul|salted|unsalted|white|peanut|creamy peanut|crunchy peanut|almond)\s+)?butter$/;
const PLAIN_JAM_RE =
  /^(?:(?:fruit|mixed fruit|strawberry|mango|pineapple|berry)\s+)?jam$/;
const PICKLE_RE = /\b(?:pickle|achar|achaar)\b/;

const SPICE_HERB_RE =
  /\b(salt|namak|pepper|black\s*pepper|white\s*pepper|mirch|mirchi|turmeric|haldi|cumin|jeera|coriander|dhania|dhaniya|garam\s*masala|chaat\s*masala|masala\s*powder|cardamom|elaichi|cinnamon|dalchini|clove|laung|ginger|adrak|garlic|lahsun|hing|asafoetida|ajwain|saunf|fennel|kasuri\s*methi|curry\s*leaves?|oregano|chilli\s*flakes?|chili\s*flakes?|spices?|herbs?|seasoning|mukhwas|mustard\s*seeds?|rai|saffron|kesar|nutmeg|jaiphal|bay\s*leaf|tej\s*patta|cinnamon\s*powder|paprika|thyme|basil|rosemary)\b/i;

const CONDIMENT_EXTRA_RE =
  /\b(chutney|chatni|ketchup|sauce|mayo|mayonnaise|mustard|honey|syrup|spread|dip|dressing|relish|vinegar|soy\s*sauce|soya\s*sauce|chilli\s*sauce|chili\s*sauce|tahini|schezwan\s*chutney)\b/i;

const GHEE_RE = /\bghee\b/i;
const SUGAR_RE = /\b(sugar|cheeni|chini|jaggery|gur|gud|stevia|sweetener|mishri|bura|shakkar)\b/i;
const SUGAR_EXCLUDE_RE = /\bsugar\s*cane\b/i;

const BISCUIT_RE =
  /\b(biscuits?|cookies?|parle[- ]?g|marie|bourbon|oreo|good\s*day|hide\s*&\s*seek|monaco|krackjack|crackers?|rusks?|khari|digestive)\b/i;
const BISCUIT_EXCLUDE_RE = /\b(cake|shake|ice\s*cream|packet)\b/i;

const RICE_KIND_RE =
  /\b(rice|chawal|pulao|pulav|biryani|khichdi|khichri|tehri|tahri|pongal|puliyogare|bisi\s*bele|jeera\s*rice|fried\s*rice|curd\s*rice|lemon\s*rice|tamarind\s*rice|tomato\s*rice|coconut\s*rice|veg\s*pulao|peas\s*pulav)\b/i;

const BREAD_KIND_RE =
  /\b(roti|chapati|chapathi|phulka|parath?a|parotta|naan|kulcha|puri|poori|bhatur[ae]|flatbread|bread|toast|bun|pav|pao|bhakri|thepla|appam|dosa|pesarattu|uttapam|uthappam|chilla|cheela|puran\s*poli|litti)\b/i;
const BREAD_EXCLUDE_RE = /\b(bread\s*pakor[ae]|bread\s*pakod[ae]|bread\s*roll|bread\s*halwa|shahi\s*tukda|bread\s*omelette|bread\s*upma|chole\s*kulche|chhole\s*kulche)\b/i;

const SWEETS_KIND_RE =
  /\b(gulab\s*jamun|rasgulla|ras\s*malai|rasmalai|laddu|ladoo|barfi|burfi|peda|pedha|jalebi|kaju\s*katli|kalakand|mysore\s*pak|sandesh|modak|thekua|malpua|balushahi|imarti|gujiya|ghevar|chikki|halwa|kheer|payasam|custard|rabri|shrikhand|shahi\s*tukda|brownie|pastry|cake|donut|doughnut|muffin|cupcake|mithai|sweets?|ice\s*cream)\b/i;

const DRINKS_KIND_RE =
  /\b(tea|chai|coffee|milk|lassi|buttermilk|chaas|chhaas|juice|shake|smoothie|nimbu\s*pani|shikanji|sherbet|sharbat|rooh\s*afza|cocoa|bournvita|horlicks|cold\s*drink|soda|cola|sprite|thums\s*up|pepsi|coke|fanta|limca|maaza|frooti|jaljeera|aam\s*panna|coconut\s*water|nariyal\s*pani|badam\s*milk|soup|drink|cooler|beverage)\b/i;
const DRINKS_EXCLUDE_RE = /\b(milk\s*cake|milk\s*barfi|milk\s*burfi|milk\s*bread|coconut\s*chutney|coconut\s*rice|tea\s*biscuit|coffee\s*cake|ice\s*cream|milk\s*maid|milk\s*powder)\b/i;

const CURRY_DAL_KIND_RE =
  /\b(dal|daal|dhal|curry|gravy|sab[zj]i|sub[zj]i|bhaji|paneer|rajma|rajmah|chole|chhole|kadhi|sambh?ar|rasam|kofta|korma|kurma|masala|makhani|bhurji|palak|saag|matar|mutter|chana|lobia|soya|kootu|avial|stew|handi|kadai|do\s*pyaza|mushroom|bhindi|baingan|dum\s*aloo|aloo\s*(?:gobi|gobhi|jeera|matar|palak|methi|tamatar|beans|shimla)|gobi|gobhi|lauki|turai|tori|tinda|karela|mix(?:ed)?\s*veg|veg\s*kolhapuri|veg\s*jaipur|veg\s*jafr|navratan|chana\s*masala|curd|dahi|raita|yogh?urt)\b/i;
const CURRY_DAL_EXCLUDE_RE =
  /\b(chole\s*kulche|chhole\s*kulche|pakor[ae]|pakod[ae]|parath?a|parotta|roll|wrap|sandwich|burger|cutlet|tikki|kachori|samosa|vada|wada|bhalla|naan|kulcha|dosa|idli|uttapam|uthappam|chilla|cheela|pattice|patties|patty|momo|momos|puff|toast|slice|bread|roti|chapati|phulka|puri|poori|bhatur[ae]|dhokla|bhakri|thepla|biscuit|cookie|papad|papadum|fryums?|tikka)\b/i;

function round1(value) {
  return Math.round(value * 10) / 10;
}

function getEntryName(itemOrName) {
  if (typeof itemOrName === 'string') return itemOrName.trim();
  if (!itemOrName || typeof itemOrName !== 'object') return '';
  return String(itemOrName.dish || itemOrName.item || itemOrName.name || '').trim();
}

export function normalizePortionUnit(rawUnit) {
  const u = typeof rawUnit === 'string' ? rawUnit.trim().toLowerCase() : '';
  if (!u) return '';
  return UNIT_SYNONYMS[u] || u;
}

export function isWholeStepUnit(rawUnit) {
  return WHOLE_STEP_UNITS.has(normalizePortionUnit(rawUnit));
}

export function isWeightOrVolumeUnit(rawUnit) {
  return WEIGHT_VOLUME_UNITS.has(normalizePortionUnit(rawUnit));
}

export function getUnitStep(rawUnit) {
  const unit = normalizePortionUnit(rawUnit);
  if (WEIGHT_VOLUME_UNITS.has(unit)) return 25;
  if (WHOLE_STEP_UNITS.has(unit)) return 1;
  return 0.5;
}

export function getMinUnitQty(rawUnit) {
  const unit = normalizePortionUnit(rawUnit);
  if (WEIGHT_VOLUME_UNITS.has(unit)) return 25;
  if (WHOLE_STEP_UNITS.has(unit)) return 1;
  return 0.5;
}

function isPlainButterOrJamOrPickle(cleaned) {
  if (!cleaned) return false;
  return PLAIN_BUTTER_RE.test(cleaned) || PLAIN_JAM_RE.test(cleaned) || PICKLE_RE.test(cleaned);
}

/**
 * Returns true if the dish is legitimately served in amounts under 5 g
 * (condiments, spices, ghee, plain butter, sugar, biscuits).
 * Dish names like "Butter Paneer", "Paneer Butter Masala", or "Butter Chicken"
 * return false.
 */
export function isSmallAmountAllowedDish(name) {
  const raw = getEntryName(name);
  const cleaned = cleanDishName(raw);
  if (!cleaned) return false;

  if (isPlainButterOrJamOrPickle(cleaned)) return true;
  if (isCondimentDishName(raw) && !/\b(butter\s+(?:paneer|chicken|masala|naan|roti|paratha|toast)|buttermilk|gulab\s+jamun)\b/i.test(cleaned)) {
    return true;
  }
  if (CONDIMENT_EXTRA_RE.test(cleaned)) return true;
  if (GHEE_RE.test(cleaned) && !/\b(ghee\s+(?:roti|chapati|dosa|rice|pulao|roast|bhat|khichdi|pongal|paratha|idli|upma))\b/i.test(cleaned)) {
    return true;
  }
  if (SUGAR_RE.test(cleaned) && !SUGAR_EXCLUDE_RE.test(cleaned)) return true;
  if (BISCUIT_RE.test(cleaned) && !BISCUIT_EXCLUDE_RE.test(cleaned)) return true;
  if (SPICE_HERB_RE.test(cleaned) && !/\b(dal|rice|pulao|pulav|biryani|paneer|chicken|egg|aloo|gobi|chana|rajma|chole|bhindi|mushroom|soya|sab[zj]i|curry|gravy|handi|kadai|masala\s+(?:dosa|maggi|oats|chai|tea|pasta|omelette|poha|rice))\b/i.test(cleaned)) {
    return true;
  }
  return false;
}

/**
 * Classify a dish NOT in `data/dishesTable.js` into a meal-limit kind.
 * Kind limits: rice 300 g, curry/dal 225 g, bread 4 pieces, sweets 2 pieces, drinks 1 glass.
 */
export function classifyDishKind(name) {
  const raw = getEntryName(name);
  const cleaned = cleanDishName(raw);

  if (!cleaned) {
    return {
      kind: 'other',
      maxGrams: 300,
      defaultUnit: 'katori',
      defaultServingGrams: 150,
      fallbackPer100g: { kcal: 150, protein: 5, carbs: 20, fat: 5 },
    };
  }

  if (isPlainButterOrJamOrPickle(cleaned) || (isCondimentDishName(raw) && !CURRY_DAL_KIND_RE.test(cleaned))) {
    return {
      kind: 'condiment',
      maxGrams: 40,
      defaultUnit: 'tablespoon',
      defaultServingGrams: 15,
      fallbackPer100g: { kcal: 150, protein: 1, carbs: 15, fat: 10 },
    };
  }

  if (RICE_KIND_RE.test(cleaned) && !/\b(rice\s*kheer|kheer|payasam|rice\s*cake|flattened\s*rice)\b/i.test(cleaned)) {
    return {
      kind: 'rice',
      maxGrams: 300,
      defaultUnit: 'katori',
      defaultServingGrams: 200,
      fallbackPer100g: { kcal: 140, protein: 3, carbs: 28, fat: 2 },
    };
  }

  if (SWEETS_KIND_RE.test(cleaned)) {
    if (/\b(halwa|kheer|payasam|custard|rabri|shrikhand|ice\s*cream)\b/i.test(cleaned)) {
      return {
        kind: 'sweets',
        maxGrams: 200,
        maxQty: 2,
        defaultUnit: 'katori',
        defaultServingGrams: 100,
        fallbackPer100g: { kcal: 180, protein: 3.5, carbs: 26, fat: 7 },
      };
    }
    const usual = findUsualWeight(raw);
    const unitGrams = usual?.typical || 45;
    return {
      kind: 'sweets',
      maxGrams: Math.round(2 * unitGrams),
      maxQty: 2,
      defaultUnit: 'pieces',
      defaultServingGrams: Math.round(unitGrams),
      fallbackPer100g: { kcal: 330, protein: 5, carbs: 52, fat: 11 },
    };
  }

  if (DRINKS_KIND_RE.test(cleaned) && !DRINKS_EXCLUDE_RE.test(cleaned)) {
    if (HOT_CUP_DRINK_RE.test(cleaned) && !COLD_GLASS_DRINK_EXCLUDE_RE.test(cleaned)) {
      return {
        kind: 'drinks',
        maxGrams: 200,
        maxQty: 1,
        defaultUnit: 'cup',
        defaultServingGrams: 150,
        fallbackPer100g: { kcal: 60, protein: 2, carbs: 8, fat: 2 },
      };
    }
    return {
      kind: 'drinks',
      maxGrams: 200,
      maxQty: 1,
      defaultUnit: 'glass',
      defaultServingGrams: 200,
      fallbackPer100g: { kcal: 65, protein: 2, carbs: 10, fat: 1.8 },
    };
  }

  if (BREAD_KIND_RE.test(cleaned) && !BREAD_EXCLUDE_RE.test(cleaned)) {
    const usual = findUsualWeight(raw);
    const unitGrams = usual?.typical || 40;
    return {
      kind: 'bread',
      maxGrams: Math.round(4 * unitGrams),
      maxQty: 4,
      defaultUnit: 'pieces',
      defaultServingGrams: Math.round(unitGrams >= 70 ? unitGrams : unitGrams * 2),
      fallbackPer100g: { kcal: 265, protein: 8, carbs: 50, fat: 3.5 },
    };
  }

  if (CURRY_DAL_KIND_RE.test(cleaned) && !CURRY_DAL_EXCLUDE_RE.test(cleaned)) {
    return {
      kind: 'curry_dal',
      maxGrams: 225,
      defaultUnit: 'katori',
      defaultServingGrams: 150,
      fallbackPer100g: { kcal: 120, protein: 5, carbs: 14, fat: 4.5 },
    };
  }

  const usual = findUsualWeight(raw);
  if (usual) {
    let maxGrams = Math.max(150, Math.min(350, Math.round(usual.typical * 2)));
    if (/\b(momos?|dumplings?|pani\s*puri|panipuri|gol\s*gapp[ae]|puchka)\b/i.test(cleaned)) {
      maxGrams = Math.round(usual.typical * 6);
    } else if (/\b(biscuits?|cookies?|oreo|parle[- ]?g|bourbon|good\s*day|marie|hide\s*&\s*seek)\b/i.test(cleaned)) {
      maxGrams = Math.round(usual.typical * 4);
    } else if (/\b(chole\s*kulche|chhole\s*kulche)\b/i.test(cleaned)) {
      maxGrams = 300;
    } else if (/\b(bhel\s*puri|bhelpuri|jhalmuri|chaat)\b/i.test(cleaned)) {
      maxGrams = Math.round(usual.typical * 1.5);
    } else if (/\b(whey|protein\s*powder|mass\s*gainer)\b/i.test(cleaned)) {
      maxGrams = Math.round(usual.typical * 2);
    }
    return {
      kind: 'other',
      maxGrams,
      defaultUnit: normalizePortionUnit(usual.unit) || 'pieces',
      defaultServingGrams: Math.round(usual.typical),
      fallbackPer100g: { kcal: 180, protein: 6, carbs: 24, fat: 7 },
    };
  }

  return {
    kind: 'other',
    maxGrams: 300,
    defaultUnit: 'katori',
    defaultServingGrams: 150,
    fallbackPer100g: { kcal: 150, protein: 5, carbs: 20, fat: 5 },
  };
}

/**
 * True only when a dish's canonical unit is "plate" (table rows like Chole Bhature
 * and French Fries, or usual-weight plate dishes like Chole Kulche).
 */
export function isPlateUnitDish(name, dishCatalog = null) {
  const dishName = getEntryName(name);
  if (!dishName) return false;
  const spec = dishCatalog?.findExact?.(dishName) ?? findDishSpec(dishName);
  if (spec) {
    return normalizePortionUnit(spec.unit) === 'plate';
  }
  const usual = findUsualWeight(dishName);
  return Boolean(usual && normalizePortionUnit(usual.unit) === 'plate');
}

/**
 * True when a POST /api/plan request contains at least one dish whose table row
 * unit is "plate" (e.g., Chole Bhature or French Fries).
 */
export function hasPlateUnitDishInPlanInput(planInput, dishCatalog = null) {
  if (!planInput || typeof planInput !== 'object') return false;
  const names = [];
  if (planInput.meals && typeof planInput.meals === 'object') {
    for (const slot of ['breakfast', 'lunch', 'snacks', 'dinner']) {
      if (Array.isArray(planInput.meals[slot])) {
        for (const d of planInput.meals[slot]) {
          names.push(typeof d === 'string' ? d : d?.dish || d?.name || '');
        }
      }
    }
  }
  if (Array.isArray(planInput.canteenItems)) {
    for (const it of planInput.canteenItems) {
      names.push(typeof it === 'string' ? it : it?.name || it?.dish || '');
    }
  }
  for (const name of names) {
    const clean = getEntryName(name);
    if (!clean) continue;
    const spec = dishCatalog?.findExact?.(clean) ?? findDishSpec(clean);
    if (spec && normalizePortionUnit(spec.unit) === 'plate') {
      return true;
    }
  }
  return false;
}

/**
 * Resolve the canonical unit for a dish. Table dishes ALWAYS use their row's unit
 * (with teaspoon preserved on condiments, and grams/ml/packaged units kept).
 * Dishes without a row use their kind's unit. "plate" is allowed only for plate-unit dishes.
 */
export function getCanonicalDishUnit(
  itemOrName,
  rawUnit = '',
  { allowUserUnit = false, dishCatalog = null } = {}
) {
  const name = getEntryName(itemOrName);
  const unit = normalizePortionUnit(
    rawUnit || (typeof itemOrName === 'object' ? itemOrName?.unit : '')
  );

  if (unit === 'grams' || unit === 'ml' || PACKAGED_KEEP_UNITS.has(unit)) {
    return unit;
  }

  const spec = name ? dishCatalog?.findExact?.(name) ?? findDishSpec(name) : null;
  if (spec) {
    const specUnit = normalizePortionUnit(spec.unit) || 'katori';
    if (specUnit === 'tablespoon' && unit === 'teaspoon') {
      return 'teaspoon';
    }
    if (allowUserUnit && unit && unit !== 'plate' && unit !== 'serving') {
      return unit;
    }
    return specUnit;
  }

  const kindInfo = classifyDishKind(name);
  if (kindInfo.kind === 'condiment') {
    return unit === 'teaspoon' ? 'teaspoon' : 'tablespoon';
  }
  if (kindInfo.kind === 'rice' || kindInfo.kind === 'curry_dal') {
    if (allowUserUnit && unit && unit !== 'plate' && unit !== 'serving') {
      return unit;
    }
    return 'katori';
  }
  if (kindInfo.kind === 'bread') {
    if (unit === 'slice' && /\b(bread|toast)\b/i.test(name)) {
      return 'slice';
    }
    if (allowUserUnit && unit && unit !== 'plate' && unit !== 'serving') {
      return unit;
    }
    return 'pieces';
  }
  if (kindInfo.kind === 'drinks') {
    if (unit === 'cup' || unit === 'glass') {
      return unit;
    }
    return kindInfo.defaultUnit;
  }
  if (kindInfo.kind === 'sweets') {
    if (allowUserUnit && unit && unit !== 'plate' && unit !== 'serving') {
      return unit;
    }
    return kindInfo.defaultUnit;
  }

  const usual = name ? findUsualWeight(name) : null;
  if (unit === 'plate') {
    if (usual && normalizePortionUnit(usual.unit) === 'plate') {
      return 'plate';
    }
    return normalizePortionUnit(usual?.unit) || kindInfo.defaultUnit || 'katori';
  }
  if (unit && unit !== 'serving') {
    return unit;
  }
  return normalizePortionUnit(usual?.unit) || kindInfo.defaultUnit || 'katori';
}

/**
 * Convert a gram weight into the stepped quantity and snapped grams for `targetUnit`.
 * Half-step for katori/cup/glass/tablespoon/teaspoon/plate/bowl; whole step for pieces/slice/etc.
 */
export function convertGramsToUnitQty(name, grams, targetUnit, itemHint = null) {
  const safeGrams = typeof grams === 'number' && Number.isFinite(grams) && grams > 0 ? grams : 0;
  const unit = normalizePortionUnit(targetUnit);
  if (unit === 'grams' || unit === 'ml') {
    const rounded = Math.max(1, Math.round(safeGrams));
    return { quantity: rounded, grams: rounded };
  }
  const unitGrams = getGramsPerUnit(name, unit, itemHint);
  const safeUnitGrams = unitGrams > 0 ? unitGrams : KATORI_GRAMS;
  if (isWholeStepUnit(unit)) {
    const qty = Math.max(1, Math.round(safeGrams / safeUnitGrams));
    return { quantity: qty, grams: Math.round(qty * safeUnitGrams) };
  }
  const qty = Math.max(0.5, Math.round((safeGrams / safeUnitGrams) * 2) / 2);
  return { quantity: qty, grams: Math.round(qty * safeUnitGrams) };
}

function unitToPortionTypeLocal(unit) {
  switch (normalizePortionUnit(unit)) {
    case 'pieces':
    case 'slice':
      return 'countable';
    case 'katori':
      return 'katori';
    case 'cup':
      return 'cup';
    case 'glass':
      return 'glass';
    case 'tablespoon':
      return 'tbsp';
    case 'teaspoon':
      return 'tsp';
    case 'plate':
      return 'plate';
    case 'bowl':
      return 'bowl';
    case 'handful':
      return 'handful';
    case 'grams':
      return 'grams';
    case 'ml':
      return 'ml';
    default:
      return unit;
  }
}

/**
 * Normalize an item to its canonical unit, keeping grams (snapped to the target unit's
 * step) and recomputing all four nutrition values from per100g.
 */
export function normalizeItemUnitAndAmount(
  item,
  {
    isMealItem = false,
    allowUserUnit = false,
    dishCatalog = null,
    forceFromGrams = false,
    onlyIfHasUnit = false,
  } = {}
) {
  if (!item || typeof item !== 'object') return { item, changed: false };
  const name = getEntryName(item);
  if (!name) return { item, changed: false };

  const rawUnit = normalizePortionUnit(item.unit || '');
  if (onlyIfHasUnit && !rawUnit) {
    return { item, changed: false };
  }

  const targetUnit = getCanonicalDishUnit(item, rawUnit, { allowUserUnit, dishCatalog });
  if (rawUnit === targetUnit && !forceFromGrams) {
    return { item, changed: false };
  }

  let sourceGrams = 0;
  if (typeof item.grams === 'number' && Number.isFinite(item.grams) && item.grams > 0) {
    sourceGrams = item.grams;
  } else {
    const qty =
      typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity > 0
        ? item.quantity
        : typeof item.count === 'number' && Number.isFinite(item.count) && item.count > 0
          ? item.count
          : 0;
    if (qty > 0) {
      sourceGrams = qty * getGramsPerUnit(name, rawUnit || targetUnit, item);
    } else {
      sourceGrams = getGramsPerUnit(name, targetUnit, item);
    }
  }

  const { quantity: nextQty, grams: nextGrams } = convertGramsToUnitQty(
    name,
    sourceGrams,
    targetUnit,
    item
  );
  const macros = computeMacrosForGrams(item, nextGrams);

  const nextItem = {
    ...item,
    unit: targetUnit,
    quantity: nextQty,
    grams: nextGrams,
    kcal: macros.kcal,
    protein: macros.protein,
    carbs: macros.carbs,
    fat: macros.fat,
    per100g: isValidPer100g(item.per100g) ? { ...item.per100g } : macros.per100g,
  };

  if (isMealItem) {
    nextItem.count = isWholeStepUnit(targetUnit) ? Math.max(1, Math.round(nextQty)) : 1;
    if (item.portionType !== undefined) {
      nextItem.portionType = unitToPortionTypeLocal(targetUnit);
    }
    if (item.gramsPerPiece !== undefined) {
      nextItem.gramsPerPiece = isWholeStepUnit(targetUnit)
        ? getGramsPerUnit(name, targetUnit, item)
        : null;
    }
    if (typeof item.low === 'number' && Number.isFinite(item.low)) {
      nextItem.low = Math.round(nextGrams * 0.85);
    }
    if (typeof item.high === 'number' && Number.isFinite(item.high)) {
      nextItem.high = Math.round(nextGrams * 1.15);
    }
    if (typeof item.baseGrams === 'number' && Number.isFinite(item.baseGrams)) {
      nextItem.baseGrams = nextGrams;
    }
  }

  return { item: nextItem, changed: true };
}

/**
 * Grams per single unit for a dish and unit.
 */
export function getGramsPerUnit(dishName, rawUnit, itemHint = null) {
  const unit = normalizePortionUnit(rawUnit);
  if (unit === 'grams' || unit === 'ml') return 1;

  if (itemHint && typeof itemHint === 'object') {
    if (
      (unit === 'packet' || unit === 'small_packet' || unit === 'bottle' || unit === 'can' || unit === 'bar' || unit === 'scoop') &&
      Number.isFinite(Number(itemHint.packGrams)) &&
      Number(itemHint.packGrams) > 0
    ) {
      return Number(itemHint.packGrams);
    }
  }

  const name = getEntryName(dishName);
  const spec = findDishSpec(name);
  if (spec && normalizePortionUnit(spec.unit) === unit && Number.isFinite(spec.gramsPerUnit) && spec.gramsPerUnit > 0) {
    return spec.gramsPerUnit;
  }

  const usual = findUsualWeight(name, unit);
  if (usual && normalizePortionUnit(usual.unit) === unit && Number.isFinite(usual.typical) && usual.typical > 0) {
    return usual.typical;
  }

  if (unit === 'katori') {
    if (spec && normalizePortionUnit(spec.unit) === 'katori' && spec.gramsPerUnit > 0) {
      return spec.gramsPerUnit;
    }
    return KATORI_GRAMS;
  }
  if (unit === 'plate') {
    if (usual && normalizePortionUnit(usual.unit) === 'plate') return usual.typical;
    return PLATE_GRAMS;
  }
  if (unit === 'pieces' || unit === 'slice') {
    if (spec && (spec.unit === 'pieces' || spec.unit === 'slice') && spec.gramsPerUnit > 0) {
      return spec.gramsPerUnit;
    }
    if (usual && usual.typical > 0) return usual.typical;
    return STANDARD_UNIT_GRAMS[unit];
  }

  return STANDARD_UNIT_GRAMS[unit] || KATORI_GRAMS;
}

/**
 * Maximum allowed grams per meal for a dish (always in grams).
 * Uses `spec.maxPerMeal * spec.gramsPerUnit` for table dishes, and kind limits otherwise.
 */
export function getMaxMealGrams(itemOrName) {
  const name = getEntryName(itemOrName);
  const spec = findDishSpec(name);
  if (spec && Number.isFinite(spec.maxPerMeal) && spec.maxPerMeal > 0 && Number.isFinite(spec.gramsPerUnit) && spec.gramsPerUnit > 0) {
    return Math.round(spec.maxPerMeal * spec.gramsPerUnit);
  }
  return Math.round(classifyDishKind(name).maxGrams);
}

/**
 * Maximum allowed quantity expressed in `rawUnit`, derived from `getMaxMealGrams`.
 */
export function getMaxQtyInUnit(itemOrName, rawUnit) {
  const name = getEntryName(itemOrName);
  const spec = findDishSpec(name);
  const unit = normalizePortionUnit(
    rawUnit || (typeof itemOrName === 'object' ? itemOrName?.unit : '') || spec?.unit || ''
  );
  const maxGrams = getMaxMealGrams(name);

  if (unit === 'grams' || unit === 'ml') {
    return maxGrams;
  }

  const unitGrams = getGramsPerUnit(name, unit || spec?.unit || 'katori', typeof itemOrName === 'object' ? itemOrName : null);
  if (!(unitGrams > 0)) return maxGrams;

  const rawMax = maxGrams / unitGrams;
  if (isWholeStepUnit(unit)) {
    return Math.max(1, Math.floor(rawMax + 1e-9));
  }
  return Math.max(0.5, Math.floor(rawMax * 2 + 1e-9) / 2);
}

function isValidPer100g(p) {
  return (
    p &&
    typeof p === 'object' &&
    typeof p.kcal === 'number' &&
    Number.isFinite(p.kcal) &&
    p.kcal >= 0 &&
    (
      (typeof p.protein === 'number' && Number.isFinite(p.protein)) ||
      (typeof p.carbs === 'number' && Number.isFinite(p.carbs)) ||
      (typeof p.fat === 'number' && Number.isFinite(p.fat))
    )
  );
}

/**
 * Compute kcal, protein, carbs, and fat together for a given gram weight.
 * Never derives per100g from corrupted < 5 g entries.
 */
export function computeMacrosForGrams(item, grams) {
  const safeGrams = typeof grams === 'number' && Number.isFinite(grams) ? Math.max(0, grams) : 0;
  const name = getEntryName(item);
  const spec = findDishSpec(name);

  let per100g = null;
  if (isValidPer100g(item?.per100g)) {
    per100g = {
      kcal: Number(item.per100g.kcal) || 0,
      protein: Number.isFinite(item.per100g.protein) ? Number(item.per100g.protein) : 0,
      carbs: Number.isFinite(item.per100g.carbs) ? Number(item.per100g.carbs) : 0,
      fat: Number.isFinite(item.per100g.fat) ? Number(item.per100g.fat) : 0,
    };
  } else if (spec?.per100g) {
    per100g = { ...spec.per100g };
  } else if (
    typeof item?.grams === 'number' &&
    Number.isFinite(item.grams) &&
    item.grams >= MIN_IMPOSSIBLE_GRAMS &&
    typeof item?.kcal === 'number' &&
    Number.isFinite(item.kcal) &&
    item.kcal >= 0
  ) {
    const scale = 100 / item.grams;
    per100g = {
      kcal: Math.round(item.kcal * scale),
      protein: round1((Number(item.protein) || 0) * scale),
      carbs: round1((Number(item.carbs) || 0) * scale),
      fat: round1((Number(item.fat) || 0) * scale),
    };
  } else {
    per100g = { ...classifyDishKind(name).fallbackPer100g };
  }

  const factor = safeGrams / 100;
  return {
    kcal: Math.round(per100g.kcal * factor),
    protein: round1(per100g.protein * factor),
    carbs: round1(per100g.carbs * factor),
    fat: round1(per100g.fat * factor),
    per100g,
  };
}

/**
 * Derive an item's current gram weight reliably.
 */
export function resolveItemGrams(item) {
  if (!item || typeof item !== 'object') return 0;
  const name = getEntryName(item);
  const spec = findDishSpec(name);
  const unit = normalizePortionUnit(item.unit || spec?.unit || 'katori');
  if (typeof item.grams === 'number' && Number.isFinite(item.grams) && item.grams > 0) {
    return item.grams;
  }
  const qty = typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity > 0
    ? item.quantity
    : typeof item.count === 'number' && Number.isFinite(item.count) && item.count > 0
      ? item.count
      : 0;
  if (qty <= 0) return 0;
  return Math.round(qty * getGramsPerUnit(name, unit, item));
}

/**
 * Clamp a plan or meal item strictly by comparing grams against `getMaxMealGrams(name)`.
 * When clamped, `quantity`, `unit`, `grams`, and all four nutrition values are worked out together.
 */
export function clampItemToMealLimit(item, { isMealItem = false } = {}) {
  if (!item || typeof item !== 'object') return { item, changed: false };
  const name = getEntryName(item);
  if (!name) return { item, changed: false };

  const spec = findDishSpec(name);
  const unit = normalizePortionUnit(item.unit || spec?.unit || 'katori');
  const maxGrams = getMaxMealGrams(name);

  let currentGrams = 0;
  if (unit === 'grams' || unit === 'ml') {
    if (typeof item.grams === 'number' && Number.isFinite(item.grams) && item.grams > 0) {
      currentGrams = item.grams;
    } else if (typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity > 0) {
      currentGrams = item.quantity;
    }
  } else {
    currentGrams = resolveItemGrams(item);
  }

  if (currentGrams <= maxGrams + 0.001) {
    return { item, changed: false };
  }

  let nextUnit = unit;
  let nextQty;
  let nextGrams;

  if (unit === 'grams' || unit === 'ml') {
    nextUnit = unit;
    nextQty = Math.round(maxGrams);
    nextGrams = nextQty;
  } else {
    const unitGrams = getGramsPerUnit(name, unit, item);
    const rawQty = unitGrams > 0 ? maxGrams / unitGrams : 0;
    if (isWholeStepUnit(unit)) {
      const stepped = Math.floor(rawQty + 1e-9);
      if (stepped >= 1) {
        nextUnit = unit;
        nextQty = stepped;
        nextGrams = Math.round(stepped * unitGrams);
      } else {
        nextUnit = 'grams';
        nextQty = Math.round(maxGrams);
        nextGrams = nextQty;
      }
    } else {
      const stepped = Math.floor(rawQty * 2 + 1e-9) / 2;
      if (stepped >= 0.5) {
        nextUnit = unit;
        nextQty = stepped;
        nextGrams = Math.round(stepped * unitGrams);
      } else {
        nextUnit = 'grams';
        nextQty = Math.round(maxGrams);
        nextGrams = nextQty;
      }
    }
  }

  const macros = computeMacrosForGrams(item, nextGrams);
  const nextItem = {
    ...item,
    unit: nextUnit,
    quantity: nextQty,
    grams: nextGrams,
    kcal: macros.kcal,
    protein: macros.protein,
    carbs: macros.carbs,
    fat: macros.fat,
    per100g: isValidPer100g(item.per100g) ? { ...item.per100g } : macros.per100g,
  };
  if (isMealItem) {
    nextItem.count = isWholeStepUnit(nextUnit) ? Math.max(1, Math.round(nextQty)) : 1;
    if (typeof item.low === 'number' && Number.isFinite(item.low)) {
      nextItem.low = Math.round(nextGrams * 0.85);
    }
    if (typeof item.high === 'number' && Number.isFinite(item.high)) {
      nextItem.high = Math.round(nextGrams * 1.15);
    }
    if (typeof item.baseGrams === 'number' && Number.isFinite(item.baseGrams)) {
      nextItem.baseGrams = nextGrams;
    }
  }

  return { item: nextItem, changed: true };
}

/**
 * Repair an already-saved item whose weight is impossibly small (< 5 g) for a dish
 * that is NOT a condiment, spice, ghee, butter, sugar, or biscuit.
 */
export function repairImpossibleItemAmount(item, { isMealItem = false } = {}) {
  if (!item || typeof item !== 'object') return { item, repaired: false };
  if (item.customGrams === true) return { item, repaired: false };
  const name = getEntryName(item);
  if (!name || isSmallAmountAllowedDish(name)) return { item, repaired: false };

  const spec = findDishSpec(name);
  const normUnit = normalizePortionUnit(item.unit || '');

  const hasImpossibleGrams =
    typeof item.grams === 'number' &&
    Number.isFinite(item.grams) &&
    item.grams > 0 &&
    item.grams < MIN_IMPOSSIBLE_GRAMS;
  const hasImpossibleWeightQty =
    (normUnit === 'grams' || normUnit === 'ml') &&
    typeof item.quantity === 'number' &&
    Number.isFinite(item.quantity) &&
    item.quantity > 0 &&
    item.quantity < MIN_IMPOSSIBLE_GRAMS &&
    (typeof item.grams !== 'number' || !Number.isFinite(item.grams) || item.grams < MIN_IMPOSSIBLE_GRAMS);

  if (!hasImpossibleGrams && !hasImpossibleWeightQty) {
    return { item, repaired: false };
  }

  let baseGrams;
  let baseUnit;
  if (spec && Number.isFinite(spec.gramsPerUnit) && spec.gramsPerUnit > 0) {
    baseGrams = Math.round(spec.gramsPerUnit);
    baseUnit = normalizePortionUnit(spec.unit) || 'katori';
  } else {
    const usual = findUsualWeight(name, normUnit);
    if (usual && Number.isFinite(usual.typical) && usual.typical > 0) {
      baseGrams = Math.round(usual.typical);
      baseUnit = normalizePortionUnit(usual.unit) || 'pieces';
    } else {
      const kindInfo = classifyDishKind(name);
      baseGrams = Math.round(kindInfo.defaultServingGrams);
      baseUnit = kindInfo.defaultUnit;
    }
  }

  const maxGrams = getMaxMealGrams(name);
  baseGrams = Math.min(maxGrams, Math.max(MIN_IMPOSSIBLE_GRAMS, baseGrams));

  let nextUnit;
  let nextQty;
  let nextGrams;
  if (normUnit === 'grams' || normUnit === 'ml') {
    nextUnit = normUnit;
    nextQty = baseGrams;
    nextGrams = baseGrams;
  } else {
    nextUnit = baseUnit;
    const unitGrams = getGramsPerUnit(name, nextUnit, item);
    if (isWholeStepUnit(nextUnit)) {
      nextQty = Math.max(1, Math.round(baseGrams / Math.max(1, unitGrams)));
    } else {
      nextQty = Math.max(0.5, Math.round((baseGrams / Math.max(1, unitGrams)) * 2) / 2);
    }
    nextGrams = Math.min(maxGrams, Math.round(nextQty * unitGrams));
  }

  const macros = computeMacrosForGrams(item, nextGrams);
  const repairedItem = {
    ...item,
    unit: nextUnit,
    quantity: nextQty,
    grams: nextGrams,
    kcal: macros.kcal,
    protein: macros.protein,
    carbs: macros.carbs,
    fat: macros.fat,
    per100g: isValidPer100g(item.per100g) ? { ...item.per100g } : macros.per100g,
  };
  if (isMealItem) {
    repairedItem.count = isWholeStepUnit(nextUnit) ? Math.max(1, Math.round(nextQty)) : 1;
    if (typeof item.low === 'number' && Number.isFinite(item.low)) {
      repairedItem.low = Math.round(nextGrams * 0.85);
    }
    if (typeof item.high === 'number' && Number.isFinite(item.high)) {
      repairedItem.high = Math.round(nextGrams * 1.15);
    }
    if (typeof item.baseGrams === 'number' && Number.isFinite(item.baseGrams)) {
      repairedItem.baseGrams = nextGrams;
    }
  }

  return { item: repairedItem, repaired: true };
}

function sumItemTotals(items) {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    kcal += Number(it.kcal) || 0;
    protein += Number(it.protein) || 0;
    carbs += Number(it.carbs) || 0;
    fat += Number(it.fat) || 0;
  }
  return {
    kcal: Math.round(kcal),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat),
  };
}

/**
 * Repair impossible (< 5 g) items across a saved plan and recompute mealTotals/totals if changed.
 */
export function repairPlanImpossibleAmounts(plan) {
  if (!plan || typeof plan !== 'object') return plan;
  const mealsObj = plan.meals && typeof plan.meals === 'object' ? plan.meals : null;
  let anyRepaired = false;

  const nextMeals = mealsObj ? { ...mealsObj } : null;
  const nextMealTotals =
    plan.mealTotals && typeof plan.mealTotals === 'object' ? { ...plan.mealTotals } : {};

  if (nextMeals) {
    for (const mealType of ['breakfast', 'lunch', 'snacks', 'dinner']) {
      const list = Array.isArray(nextMeals[mealType]) ? nextMeals[mealType] : null;
      if (!list) continue;
      let mealChanged = false;
      const repairedList = list.map((it) => {
        const impRes = repairImpossibleItemAmount(it, { isMealItem: false });
        let current = impRes.item;
        let itemChanged = impRes.repaired;
        const unitRes = normalizeItemUnitAndAmount(current, {
          isMealItem: false,
          onlyIfHasUnit: true,
        });
        if (unitRes.changed) {
          current = unitRes.item;
          itemChanged = true;
          const clampedRes = clampItemToMealLimit(current, { isMealItem: false });
          if (clampedRes.changed) {
            current = clampedRes.item;
          }
        }
        if (itemChanged) mealChanged = true;
        return current;
      });
      if (mealChanged) {
        anyRepaired = true;
        nextMeals[mealType] = repairedList;
        nextMealTotals[mealType] = sumItemTotals(repairedList);
      }
    }
  }

  let nextAddOns = plan.canteenAddOns;
  if (Array.isArray(plan.canteenAddOns)) {
    let addOnChanged = false;
    const repairedAddOns = plan.canteenAddOns.map((it) => {
      const impRes = repairImpossibleItemAmount(it, { isMealItem: false });
      let current = impRes.item;
      let itemChanged = impRes.repaired;
      const unitRes = normalizeItemUnitAndAmount(current, {
        isMealItem: false,
        onlyIfHasUnit: true,
      });
      if (unitRes.changed) {
        current = unitRes.item;
        itemChanged = true;
        const clampedRes = clampItemToMealLimit(current, { isMealItem: false });
        if (clampedRes.changed) {
          current = clampedRes.item;
        }
      }
      if (itemChanged) addOnChanged = true;
      return current;
    });
    if (addOnChanged) {
      anyRepaired = true;
      nextAddOns = repairedAddOns;
    }
  }

  if (!anyRepaired) return plan;

  const allItems = nextMeals
    ? ['breakfast', 'lunch', 'snacks', 'dinner'].flatMap((m) =>
        Array.isArray(nextMeals[m]) ? nextMeals[m] : []
      )
    : [];
  const totals = sumItemTotals(allItems);

  return {
    ...plan,
    ...(nextMeals ? { meals: nextMeals, mealTotals: nextMealTotals, totals } : {}),
    ...(nextAddOns !== plan.canteenAddOns ? { canteenAddOns: nextAddOns } : {}),
  };
}

/**
 * Repair impossible (< 5 g) items inside a saved logged meal.
 */
export function repairMealImpossibleAmounts(meal) {
  if (!meal || typeof meal !== 'object' || !Array.isArray(meal.items)) return meal;
  let anyRepaired = false;
  const items = meal.items.map((it) => {
    const impRes = repairImpossibleItemAmount(it, { isMealItem: true });
    let current = impRes.item;
    let changed = impRes.repaired;
    if (
      current &&
      typeof current === 'object' &&
      normalizePortionUnit(current.unit) === 'plate' &&
      !isPlateUnitDish(getEntryName(current))
    ) {
      const unitRes = normalizeItemUnitAndAmount(current, { isMealItem: true });
      if (unitRes.changed) {
        current = unitRes.item;
        changed = true;
      }
    }
    if (changed) anyRepaired = true;
    return current;
  });
  return anyRepaired ? { ...meal, items } : meal;
}
