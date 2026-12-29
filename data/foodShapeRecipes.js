/**
 * Plain ES module defining the ShapeRecipe contract, validation/clamping,
 * 29 handmade recipes for common Indian packaged & outside foods, and
 * category-appropriate neutral fallbacks.
 *
 * ZERO Node, DOM, Three.js, or package imports so both client (Vite)
 * and server (Node) can import it directly.
 */

export const BASE_SHAPES = Object.freeze([
  'round_biscuit',
  'square_biscuit',
  'cream_sandwich',
  'bar',
  'cube',
  'ball',
  'cone',
  'cylinder',
  'bottle',
  'can',
  'cup',
  'bowl',
  'packet',
  'stick',
  'roll',
  'wedge',
  'slice',
  'disc',
  'ring',
  'chips_pile',
  'noodles',
  'grains',
  'liquid',
  'leaf_pile',
  'lump',
]);

export const SURFACES = Object.freeze([
  'smooth',
  'crumbly',
  'glossy',
  'fried',
  'frosted',
]);

export const TOPPING_KINDS = Object.freeze([
  'holes',
  'seeds',
  'chocolate_chips',
  'cream_layer',
  'drizzle',
  'herbs',
  'sugar',
]);

export const TOPPING_AMOUNTS = Object.freeze(['light', 'medium', 'heavy']);
export const PLACEMENTS = Object.freeze(['tray_main', 'tray_well', 'glass', 'beside_tray']);
export const RECIPE_SOURCES = Object.freeze(['table', 'gemini', 'fallback']);

export const MIN_SIZE_CM = 0.5;
export const MAX_SIZE_CM = 24;

const BASE_SHAPE_SET = new Set(BASE_SHAPES);
const SURFACE_SET = new Set(SURFACES);
const TOPPING_KIND_SET = new Set(TOPPING_KINDS);
const TOPPING_AMOUNT_SET = new Set(TOPPING_AMOUNTS);
const RECIPE_SOURCE_SET = new Set(RECIPE_SOURCES);

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Sensible per-shape dimension bounds (cm) within the global [0.5, 24] cm clamp,
 * plus safe defaults if a dimension is missing or non-finite.
 */
const SHAPE_DIMENSION_LIMITS = Object.freeze({
  round_biscuit:  { width: [3, 10],    height: [0.5, 2.5], depth: [3, 10],    def: [6.0, 0.8, 6.0] },
  square_biscuit: { width: [3, 10],    height: [0.5, 2.5], depth: [3, 10],    def: [6.5, 0.8, 4.5] },
  cream_sandwich: { width: [3, 10],    height: [0.8, 3],   depth: [3, 10],    def: [5.0, 1.4, 5.0] },
  bar:            { width: [2, 18],    height: [0.6, 5],   depth: [1.5, 8],   def: [11.0, 1.6, 3.8] },
  cube:           { width: [1, 8],     height: [1, 8],     depth: [1, 8],     def: [3.5, 3.5, 3.5] },
  ball:           { width: [1.5, 10],  height: [1.5, 10],  depth: [1.5, 10],  def: [4.5, 4.2, 4.5] },
  cone:           { width: [3, 10],    height: [5, 20],    depth: [3, 10],    def: [5.8, 13.5, 5.8] },
  cylinder:       { width: [2, 12],    height: [2, 20],    depth: [2, 12],    def: [5.5, 7.0, 5.5] },
  bottle:         { width: [4, 10],    height: [10, 24],   depth: [4, 10],    def: [6.4, 20.5, 6.4] },
  can:            { width: [4.5, 9],   height: [7, 18],    depth: [4.5, 9],   def: [6.5, 12.2, 6.5] },
  cup:            { width: [5, 14],    height: [4, 15],    depth: [5, 14],    def: [8.0, 7.5, 8.0] },
  bowl:           { width: [7, 18],    height: [3, 12],    depth: [7, 18],    def: [11.5, 5.8, 11.5] },
  packet:         { width: [5, 22],    height: [1.5, 24],  depth: [1.5, 10],  def: [7.2, 13.5, 4.4] },
  stick:          { width: [0.5, 4],   height: [0.5, 4],   depth: [3, 18],    def: [1.2, 1.1, 7.5] },
  roll:           { width: [3, 10],    height: [3, 10],    depth: [8, 24],    def: [5.6, 5.2, 17.5] },
  wedge:          { width: [4, 18],    height: [1, 10],    depth: [5, 20],    def: [11.5, 2.2, 14.0] },
  slice:          { width: [5, 16],    height: [0.8, 8],   depth: [5, 16],    def: [10.0, 1.6, 10.5] },
  disc:           { width: [4, 22],    height: [0.5, 6],   depth: [4, 22],    def: [10.5, 5.5, 10.5] },
  ring:           { width: [4, 14],    height: [1, 5],     depth: [4, 14],    def: [8.5, 2.8, 8.5] },
  chips_pile:     { width: [6, 20],    height: [2, 10],    depth: [6, 20],    def: [12.0, 4.8, 12.0] },
  noodles:        { width: [7, 20],    height: [2, 10],    depth: [7, 20],    def: [13.0, 4.5, 13.0] },
  grains:         { width: [6, 20],    height: [2, 10],    depth: [6, 20],    def: [12.5, 4.2, 12.5] },
  liquid:         { width: [5, 10],    height: [4, 16],    depth: [5, 10],    def: [6.8, 10.5, 6.8] },
  leaf_pile:      { width: [6, 20],    height: [2, 10],    depth: [6, 20],    def: [11.5, 4.5, 11.5] },
  lump:           { width: [2, 14],    height: [1.5, 10],  depth: [2, 14],    def: [6.5, 4.0, 6.0] },
});

/**
 * JSON-compatible response schema for Gemini structured output (no @google/genai import needed).
 * Mirrors Type.* uppercase enum strings.
 */
export const SHAPE_RECIPE_RESPONSE_SCHEMA = Object.freeze({
  type: 'OBJECT',
  properties: {
    baseShape: {
      type: 'STRING',
      format: 'enum',
      enum: BASE_SHAPES,
      description: 'Best matching base shape from the fixed list.',
    },
    sizeCm: {
      type: 'OBJECT',
      properties: {
        width: { type: 'NUMBER', minimum: MIN_SIZE_CM, maximum: MAX_SIZE_CM },
        height: { type: 'NUMBER', minimum: MIN_SIZE_CM, maximum: MAX_SIZE_CM },
        depth: { type: 'NUMBER', minimum: MIN_SIZE_CM, maximum: MAX_SIZE_CM },
      },
      required: ['width', 'height', 'depth'],
    },
    colors: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      minItems: '1',
      maxItems: '3',
      description: '1 to 3 solid 6-digit hex colors like #D4A359. Plain food or pack colors only; no brand names or logos.',
    },
    surface: {
      type: 'STRING',
      format: 'enum',
      enum: SURFACES,
    },
    toppings: {
      type: 'ARRAY',
      maxItems: '3',
      items: {
        type: 'OBJECT',
        properties: {
          kind: { type: 'STRING', format: 'enum', enum: TOPPING_KINDS },
          color: { type: 'STRING' },
          amount: { type: 'STRING', format: 'enum', enum: TOPPING_AMOUNTS },
        },
        required: ['kind', 'color', 'amount'],
      },
    },
  },
  required: ['baseShape', 'sizeCm', 'colors', 'surface', 'toppings'],
});

/**
 * Always derives placement strictly from baseShape — never trusts model output.
 * @param {string} baseShape
 * @returns {'tray_main' | 'tray_well' | 'glass' | 'beside_tray'}
 */
export function derivePlacement(baseShape) {
  if (baseShape === 'liquid') return 'glass';
  if (baseShape === 'bottle' || baseShape === 'can') return 'beside_tray';
  if (baseShape === 'cup' || baseShape === 'bowl') return 'tray_well';
  return 'tray_main';
}

const BAD_WET_DISH_SHAPES = new Set(['liquid', 'cube', 'cylinder', 'lump']);

const EXPLICIT_WET_COMPOUND_RE =
  /\b(?:kadhi|kadi|kheer|payasam|sambh?ar\s+vada|vada\s+in\s+sambh?ar|medu\s+vada\s+in\s+sambh?ar|(?:paneer|chicken)\s+tikka\s+(?:masala|gravy|curry))\b/i;

const NON_WET_DRINK_RE =
  /\b(?:tea|chai|coffee|milk|doodh|dudh|buttermilk|chaas|chaach|mattha|lassi|juice|water|soda|cola|coke|pepsi|sprite|thum(?:s|bs)\s+up|fanta|mirinda|limca|maaza|frooti|cold\s+drink|soft\s+drink|energy\s+drink|shake|milkshake|smoothie|lemonade|nimbu\s+pani|shikanji|sharbat|cooler|beverage|squash)\b/i;

const NON_WET_SPICE_RE =
  /\b(?:garam\s+masala|chaat\s+masala|pav\s+bhaji\s+masala|chole\s+masala\s+powder|masala\s+powder|curry\s+powder|curry\s+leaves?|sambh?ar\s+powder|rasam\s+powder|spice\s+mix|seasoning|magic\s+masala)\b/i;

const NON_WET_GRAIN_RE =
  /\b(?:rice|chawal|pulao|pulav|biryani|khichdi|pongal|poha|upma|oats|daliya|dalia|cornflakes|muesli|quinoa|noodles?|maggi|maggie|yippee|ramen|chowmein|pasta|macaroni)\b/i;

const NON_WET_BREAD_RE =
  /\b(?:roti|chapati|chapathi|phulka|fulka|parath?a|parotta|naan|kulcha|puri|poori|bhatur[ae]|bhakri|thepla|dosa|uttapam|uthappam|chilla|cheela|bread|toast|bun|pav|pao|sandwich|burger|roll|wrap|frankie|pizza)\b/i;

const NON_WET_DRY_ITEM_RE =
  /\b(?:idli|vada|wada|samosa|kachori|pakor[ae]|pakod[ae]|bhajiya|bonda|cutlet|tikki|puffs?|patties|patty|momos?|dhokla|papad|papadum|fryums?|chips?|crisps?|kurkure|namkeen|bhujia|bhujiya|sev|mixture|peanuts?|singdana|moongfali|popcorn|biscuits?|cookies?|rusks?|khari|wafers?|chocolate|chikki|cake|pastry|brownie|muffin|doughnut|donut|fries|khakh?ra|mathri|makhana|bhel|bhelpuri|jhalmuri|chaat|salad|kachumber|sprouts|cut\s+fruit|fruit\s+salad|whole\s+fruit|fruit|apple|banana|mango|orange|papaya|watermelon|guava|grapes?|kiwi|pomegranate|dragon\s*fruit|pineapple|melon|muskmelon|pear|chikoo|lychee|omel+et+e|boiled\s+egg|fish\s+fry|fried\s+fish|fried\s+chicken|dry\s+chicken|chicken\s+dry|dry\s+paneer|raw\s+paneer|plain\s+paneer|paneer\s+tikka|tandoori\s+paneer|chicken\s+tikka|tandoori\s+chicken|gulab\s+jamun|rasgulla|jalebi|lad+u|ladoo|barfi|burfi|peda)\b/i;

const WET_BOWL_KEYWORD_RE =
  /\b(?:curr(?:y|ies)|grav(?:y|ies)|masala|sab[zj]i|sub[zj]i|da+l|dhal|sambh?ar|rasam|kadhi|kadi|korma|kurma|qorma|makhani|makhni|pasanda|kofta|jhol|stew|soup|raita|kheer|payasam|chutney|chatni|curd|dahi|yogh?urt|bhurji|rajm[ae]h?|chhole|chole|kootu|avial|handi|kadai|karahi|do\s+pyaza|shahi|rogan\s+josh|vindaloo|nihari|salan|lababdar|saag|palak|halwa|custard|manchurian|gatte|dum\s+aloo|butter\s+chicken|butter\s+paneer|matar\s+paneer|chilli\s+paneer|chilli\s+chicken|mix(?:ed)?\s+veg|soya\s+chunks)\b/i;

/**
 * Returns true if the food name represents a wet bowl dish (curry, gravy, dal,
 * sabzi, soup, rasam, etc.) and NOT a drink, spice powder, rice, bread, snack,
 * dry piece, fruit, or salad.
 * @param {string} [name]
 * @param {string} [category]
 * @returns {boolean}
 */
export function isWetBowlDishName(name = '', category = '') {
  const normName = normalizeShapeQuery(name);
  const normCat = normalizeShapeQuery(category);
  const combined = `${normCat} ${normName}`.trim();
  if (!combined) return false;

  if (EXPLICIT_WET_COMPOUND_RE.test(normName) || EXPLICIT_WET_COMPOUND_RE.test(combined)) {
    return true;
  }

  if (
    NON_WET_DRINK_RE.test(normName) ||
    NON_WET_SPICE_RE.test(normName) ||
    NON_WET_GRAIN_RE.test(normName) ||
    NON_WET_BREAD_RE.test(normName) ||
    NON_WET_DRY_ITEM_RE.test(normName)
  ) {
    return false;
  }

  if (
    NON_WET_DRINK_RE.test(normCat) ||
    NON_WET_SPICE_RE.test(normCat) ||
    NON_WET_GRAIN_RE.test(normCat) ||
    NON_WET_BREAD_RE.test(normCat) ||
    NON_WET_DRY_ITEM_RE.test(normCat)
  ) {
    return false;
  }

  return WET_BOWL_KEYWORD_RE.test(combined);
}

/**
 * Corrects bad wet-dish baseShapes ("liquid", "cube", "cylinder", "lump") to "bowl"
 * (placement "tray_well") while keeping colors, surface, toppings, and source.
 * @param {object} recipe
 * @param {string} [name]
 * @param {string} [category]
 */
export function correctWetDishShapeRecipe(recipe, name = '', category = '') {
  if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) {
    return recipe;
  }
  if (!BAD_WET_DISH_SHAPES.has(recipe.baseShape)) {
    return recipe;
  }
  if (!isWetBowlDishName(name, category)) {
    return recipe;
  }
  return {
    baseShape: 'bowl',
    sizeCm: { width: 11.5, height: 5.8, depth: 11.5 },
    colors: Array.isArray(recipe.colors) ? [...recipe.colors] : ['#EFE8D8', '#DCD0BA'],
    surface: recipe.surface,
    toppings: Array.isArray(recipe.toppings)
      ? recipe.toppings.map((t) => ({ kind: t.kind, color: t.color, amount: t.amount }))
      : [],
    placement: 'tray_well',
    source: recipe.source,
  };
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function normalizeHexColor(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return null;
  return trimmed.toUpperCase();
}

function freezeRecipe(recipe) {
  return Object.freeze({
    baseShape: recipe.baseShape,
    sizeCm: Object.freeze({
      width: recipe.sizeCm.width,
      height: recipe.sizeCm.height,
      depth: recipe.sizeCm.depth,
    }),
    colors: Object.freeze([...recipe.colors]),
    surface: recipe.surface,
    toppings: Object.freeze(
      recipe.toppings.map((t) =>
        Object.freeze({ kind: t.kind, color: t.color, amount: t.amount })
      )
    ),
    placement: derivePlacement(recipe.baseShape),
    source: recipe.source,
  });
}

function cloneRecipe(recipe, sourceOverride) {
  const baseShape = recipe.baseShape;
  return {
    baseShape,
    sizeCm: {
      width: recipe.sizeCm.width,
      height: recipe.sizeCm.height,
      depth: recipe.sizeCm.depth,
    },
    colors: [...recipe.colors],
    surface: recipe.surface,
    toppings: recipe.toppings.map((t) => ({
      kind: t.kind,
      color: t.color,
      amount: t.amount,
    })),
    placement: derivePlacement(baseShape),
    source: sourceOverride ?? recipe.source,
  };
}

/**
 * Normalizes a food query for recipe lookup while keeping brand words intact.
 * Strips punctuation, rupee/price tokens, and common pack-weight suffixes.
 * @param {unknown} input
 * @returns {string}
 */
export function normalizeShapeQuery(input) {
  if (typeof input !== 'string') return '';
  return input
    .toLowerCase()
    .replace(/₹\s*\d+(\.\d+)?/g, ' ')
    .replace(/\brs\.?\s*\d+(\.\d+)?\b/g, ' ')
    .replace(/\b\d+(\.\d+)?\s*(g|gm|gms|grams?|kg|ml|l|ltr|litre|liter|pack|packet|packets|pcs|pieces?|servings?)\b/g, ' ')
    .replace(/[()[\]{}.,'"’`!?;:/\\|+_*~@#$%^&=<>-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const FALLBACK_DEFS = Object.freeze({
  drink: {
    baseShape: 'liquid',
    sizeCm: { width: 6.8, height: 10.5, depth: 6.8 },
    colors: ['#E8C27A', '#D9A755'],
    surface: 'glossy',
    toppings: [],
  },
  milk_drink: {
    baseShape: 'liquid',
    sizeCm: { width: 6.8, height: 10.5, depth: 6.8 },
    colors: ['#F2EAD9', '#E6D8BE'],
    surface: 'smooth',
    toppings: [],
  },
  clear_drink: {
    baseShape: 'liquid',
    sizeCm: { width: 6.8, height: 10.5, depth: 6.8 },
    colors: ['#CFE6EA', '#A7D0D8'],
    surface: 'glossy',
    toppings: [],
  },
  bottle: {
    baseShape: 'bottle',
    sizeCm: { width: 6.4, height: 20.0, depth: 6.4 },
    colors: ['#A8C8D0', '#4A7A8C'],
    surface: 'glossy',
    toppings: [],
  },
  can: {
    baseShape: 'can',
    sizeCm: { width: 6.5, height: 12.0, depth: 6.5 },
    colors: ['#B8C2C7', '#5E7C8A'],
    surface: 'glossy',
    toppings: [],
  },
  biscuit: {
    baseShape: 'round_biscuit',
    sizeCm: { width: 6.0, height: 0.8, depth: 6.0 },
    colors: ['#D9A962', '#C28D48'],
    surface: 'crumbly',
    toppings: [{ kind: 'holes', color: '#9E6E32', amount: 'light' }],
  },
  chips: {
    baseShape: 'chips_pile',
    sizeCm: { width: 12.0, height: 4.5, depth: 12.0 },
    colors: ['#EBC463', '#D9A441'],
    surface: 'fried',
    toppings: [],
  },
  noodles: {
    baseShape: 'noodles',
    sizeCm: { width: 12.5, height: 4.5, depth: 12.5 },
    colors: ['#EFC763', '#D99E3F'],
    surface: 'smooth',
    toppings: [{ kind: 'herbs', color: '#4E8C46', amount: 'light' }],
  },
  bar: {
    baseShape: 'bar',
    sizeCm: { width: 10.5, height: 1.5, depth: 3.6 },
    colors: ['#8C6D4E', '#C4A882'],
    surface: 'smooth',
    toppings: [],
  },
  ice_cream: {
    baseShape: 'cup',
    sizeCm: { width: 7.8, height: 6.8, depth: 7.8 },
    colors: ['#F5E8D0', '#E3D0AE'],
    surface: 'frosted',
    toppings: [],
  },
  bread: {
    baseShape: 'slice',
    sizeCm: { width: 10.0, height: 1.5, depth: 10.5 },
    colors: ['#EBD4AA', '#C99B61'],
    surface: 'crumbly',
    toppings: [],
  },
  cake: {
    baseShape: 'wedge',
    sizeCm: { width: 8.5, height: 5.5, depth: 10.0 },
    colors: ['#EAC594', '#F7ECDA'],
    surface: 'frosted',
    toppings: [],
  },
  pizza: {
    baseShape: 'wedge',
    sizeCm: { width: 11.5, height: 1.8, depth: 14.0 },
    colors: ['#E8BE72', '#D95338', '#F2E0A6'],
    surface: 'fried',
    toppings: [{ kind: 'herbs', color: '#4E8A44', amount: 'light' }],
  },
  burger: {
    baseShape: 'disc',
    sizeCm: { width: 10.0, height: 6.0, depth: 10.0 },
    colors: ['#D9A05B', '#6FA651', '#E6C27A'],
    surface: 'smooth',
    toppings: [{ kind: 'seeds', color: '#F2E2BE', amount: 'light' }],
  },
  roll: {
    baseShape: 'roll',
    sizeCm: { width: 5.4, height: 5.0, depth: 16.5 },
    colors: ['#E2C28B', '#CCA364'],
    surface: 'smooth',
    toppings: [],
  },
  grains: {
    baseShape: 'grains',
    sizeCm: { width: 12.5, height: 4.0, depth: 12.5 },
    colors: ['#F2EBD9', '#DFD3BA'],
    surface: 'smooth',
    toppings: [],
  },
  salad: {
    baseShape: 'leaf_pile',
    sizeCm: { width: 11.5, height: 4.5, depth: 11.5 },
    colors: ['#74AB56', '#92C76E', '#E36B5B'],
    surface: 'smooth',
    toppings: [],
  },
  bowl_light: {
    baseShape: 'bowl',
    sizeCm: { width: 11.0, height: 5.5, depth: 11.0 },
    colors: ['#EFE8D8', '#DCD0BA'],
    surface: 'smooth',
    toppings: [],
  },
  packet: {
    baseShape: 'packet',
    sizeCm: { width: 8.5, height: 12.5, depth: 3.5 },
    colors: ['#7FA3A6', '#E8ECEB'],
    surface: 'smooth',
    toppings: [],
  },
  sweet: {
    baseShape: 'cube',
    sizeCm: { width: 4.0, height: 3.0, depth: 4.0 },
    colors: ['#EBD2A0', '#D9B675'],
    surface: 'smooth',
    toppings: [{ kind: 'sugar', color: '#F7F4EC', amount: 'light' }],
  },
  fruit: {
    baseShape: 'slice',
    sizeCm: { width: 9.5, height: 2.2, depth: 9.5 },
    colors: ['#D93878', '#F5F2EB'],
    surface: 'smooth',
    toppings: [{ kind: 'seeds', color: '#26201E', amount: 'light' }],
  },
  neutral: {
    baseShape: 'lump',
    sizeCm: { width: 6.5, height: 3.8, depth: 6.0 },
    colors: ['#DFC9A4', '#CCB185'],
    surface: 'crumbly',
    toppings: [],
  },
});

/**
 * Returns a clean, category-appropriate simple ShapeRecipe with source: 'fallback'.
 * Never returns a dark brown curry fallback.
 * @param {string} [name]
 * @param {string} [category]
 */
export function getFallbackShapeRecipe(name = '', category = '') {
  const combined = `${normalizeShapeQuery(category)} ${normalizeShapeQuery(name)}`.trim();

  let def = FALLBACK_DEFS.neutral;
  if (/\b(can|tin|soda can)\b/.test(combined)) {
    def = FALLBACK_DEFS.can;
  } else if (/\b(bottle|bottled|mineral water)\b/.test(combined)) {
    def = FALLBACK_DEFS.bottle;
  } else if (/\b(milk|doodh|dudh|lassi|chaas|buttermilk|whey|shake|smoothie|latte|yogurt drink)\b/.test(combined)) {
    def = FALLBACK_DEFS.milk_drink;
  } else if (/\b(water|sprite|limca|soda|tonic|sparkling)\b/.test(combined)) {
    def = FALLBACK_DEFS.clear_drink;
  } else if (/\b(drink|beverage|juice|cola|pepsi|coke|tea|chai|coffee|squash|sharbat|mocktail|energy drink)\b/.test(combined)) {
    def = FALLBACK_DEFS.drink;
  } else if (isWetBowlDishName(name, category)) {
    def = FALLBACK_DEFS.bowl_light;
  } else if (/\b(biscuit|biscuits|cookie|cookies|cracker|crackers|rusk|khari|wafer biscuit)\b/.test(combined)) {
    def = FALLBACK_DEFS.biscuit;
  } else if (/\b(chip|chips|crisp|crisps|namkeen|bhujia|sev|mixture|nachos|popcorn|fryums|snack|snacks|kurkure|puffcorn)\b/.test(combined)) {
    def = FALLBACK_DEFS.chips;
  } else if (/\b(noodle|noodles|maggi|ramen|pasta|spaghetti|vermicelli|macaroni|chowmein|hakka)\b/.test(combined)) {
    def = FALLBACK_DEFS.noodles;
  } else if (/\b(ice cream|icecream|gelato|kulfi|sorbet|frozen dessert|sundae|scoop)\b/.test(combined)) {
    def = FALLBACK_DEFS.ice_cream;
  } else if (/\b(chocolate|choco|protein bar|energy bar|granola bar|bar|chikki|fudge|toffee)\b/.test(combined)) {
    def = FALLBACK_DEFS.bar;
  } else if (/\b(pizza|pie|quiche|tart)\b/.test(combined)) {
    def = FALLBACK_DEFS.pizza;
  } else if (/\b(burger|cheeseburger|vada pav|sliders?)\b/.test(combined)) {
    def = FALLBACK_DEFS.burger;
  } else if (/\b(roll|wrap|frankie|burrito|shawarma|kathi|kati|spring roll)\b/.test(combined)) {
    def = FALLBACK_DEFS.roll;
  } else if (/\b(cake|pastry|brownie|muffin|cupcake|donut|doughnut|dessert|cheesecake)\b/.test(combined)) {
    def = FALLBACK_DEFS.cake;
  } else if (/\b(bread|toast|bun|pav|bakery|loaf|bagel|sandwich|croissant)\b/.test(combined)) {
    def = FALLBACK_DEFS.bread;
  } else if (/\b(sweet|mithai|barfi|burfi|laddu|ladoo|halwa|peda|candy|gummy)\b/.test(combined)) {
    def = FALLBACK_DEFS.sweet;
  } else if (/\b(rice|biryani|pulao|grain|grains|oats|cereal|muesli|cornflakes|poha|upma|quinoa)\b/.test(combined)) {
    def = FALLBACK_DEFS.grains;
  } else if (/\b(dragon\s*fruit|dragonfruit|pitaya|pitahaya|kiwi|pomegranate|anar|papaya|watermelon|muskmelon|pineapple|guava|orange|mango|apple|banana|grapes?|strawberry|chikoo|lychee|peach|plum|pear|avocado|fruit|fruits)\b/.test(combined)) {
    def = FALLBACK_DEFS.fruit;
  } else if (/\b(salad|greens|leaf|leafy|lettuce|spinach|sprouts|veggie|vegetable)\b/.test(combined)) {
    def = FALLBACK_DEFS.salad;
  } else if (/\b(curd|dahi|yogurt|raita|soup|porridge|kheer|bowl|dal|curry|gravy)\b/.test(combined)) {
    def = FALLBACK_DEFS.bowl_light;
  } else if (/\b(packet|pack|pouch|sachet|tetra|packaged|instant|box)\b/.test(combined)) {
    def = FALLBACK_DEFS.packet;
  }

  return cloneRecipe(def, 'fallback');
}

/**
 * Validates and sanitizes an untrusted ShapeRecipe object from Gemini or storage.
 * Strips ALL extra keys (text, code, URLs, brand names, logos, etc.), validates every
 * enum and hex color, clamps sizeCm to [0.5, 24] with per-shape limits, and always
 * derives `placement` in code from `baseShape`.
 *
 * @param {unknown} raw
 * @param {string} [fallbackName]
 * @param {string} [fallbackCategory]
 */
export function validateShapeRecipe(raw, fallbackName = '', fallbackCategory = '') {
  const fallback = getFallbackShapeRecipe(fallbackName, fallbackCategory);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fallback;
  }

  const rawShape = typeof raw.baseShape === 'string' ? raw.baseShape.trim().toLowerCase() : '';
  const hasValidShape = BASE_SHAPE_SET.has(rawShape);
  const baseShape = hasValidShape ? rawShape : fallback.baseShape;

  const limits = SHAPE_DIMENSION_LIMITS[baseShape] || SHAPE_DIMENSION_LIMITS.lump;
  const rawSize = raw.sizeCm && typeof raw.sizeCm === 'object' && !Array.isArray(raw.sizeCm)
    ? raw.sizeCm
    : {};

  function clampAxis(val, [min, max], defVal) {
    const n = typeof val === 'number' ? val : Number(val);
    const base = Number.isFinite(n) && n > 0 ? n : defVal;
    return round2(clamp(base, Math.max(MIN_SIZE_CM, min), Math.min(MAX_SIZE_CM, max)));
  }

  const sizeCm = {
    width: clampAxis(rawSize.width, limits.width, limits.def[0]),
    height: clampAxis(rawSize.height, limits.height, limits.def[1]),
    depth: clampAxis(rawSize.depth, limits.depth, limits.def[2]),
  };

  const colors = [];
  if (Array.isArray(raw.colors)) {
    for (const c of raw.colors) {
      const hex = normalizeHexColor(c);
      if (hex) {
        colors.push(hex);
        if (colors.length >= 3) break;
      }
    }
  }
  const finalColors = colors.length > 0 ? colors : [...fallback.colors];

  const rawSurface = typeof raw.surface === 'string' ? raw.surface.trim().toLowerCase() : '';
  const surface = SURFACE_SET.has(rawSurface) ? rawSurface : fallback.surface;

  const toppings = [];
  if (Array.isArray(raw.toppings)) {
    for (const t of raw.toppings) {
      if (!t || typeof t !== 'object' || Array.isArray(t)) continue;
      const kind = typeof t.kind === 'string' ? t.kind.trim().toLowerCase() : '';
      const color = normalizeHexColor(t.color);
      const amount = typeof t.amount === 'string' ? t.amount.trim().toLowerCase() : '';
      if (!TOPPING_KIND_SET.has(kind) || !color || !TOPPING_AMOUNT_SET.has(amount)) {
        continue;
      }
      toppings.push({ kind, color, amount });
      if (toppings.length >= 3) break;
    }
  }

  const rawSource = typeof raw.source === 'string' ? raw.source.trim().toLowerCase() : '';
  const source = RECIPE_SOURCE_SET.has(rawSource) ? rawSource : 'gemini';

  return correctWetDishShapeRecipe(
    {
      baseShape,
      sizeCm,
      colors: finalColors,
      surface,
      toppings,
      placement: derivePlacement(baseShape),
      source,
    },
    fallbackName,
    fallbackCategory
  );
}

/**
 * 29 handmade ShapeRecipes for common Indian packaged and outside foods (brief item 15).
 * No Gemini call needed; plain food/pack colors only (no logos or text).
 */
const RAW_HANDMADE_ENTRIES = [
  {
    id: 'parle_g',
    label: 'Parle-G',
    aliases: ['parle g', 'parleg', 'parle', 'parle glucose', 'glucose biscuit', 'glucose biscuits', 'parle g gold', 'parle g biscuit'],
    recipe: {
      baseShape: 'square_biscuit',
      sizeCm: { width: 6.4, height: 0.7, depth: 4.1 },
      colors: ['#D6A25E', '#BD8640'],
      surface: 'crumbly',
      toppings: [{ kind: 'holes', color: '#8F5E28', amount: 'medium' }],
    },
  },
  {
    id: 'marie',
    label: 'Marie',
    aliases: ['marie gold', 'mariegold', 'marie biscuit', 'marie biscuits', 'britannia marie', 'sunfeast marie', 'marie lite'],
    recipe: {
      baseShape: 'round_biscuit',
      sizeCm: { width: 6.6, height: 0.6, depth: 6.6 },
      colors: ['#E2BE7E', '#CBA05E'],
      surface: 'crumbly',
      toppings: [{ kind: 'holes', color: '#9E7438', amount: 'heavy' }],
    },
  },
  {
    id: 'good_day',
    label: 'Good Day',
    aliases: ['goodday', 'good day butter', 'good day cashew', 'good day biscuit', 'good day biscuits', 'goodday butter', 'butter cookie', 'butter cookies', 'cashew cookie', 'cashew cookies', 'good day choco'],
    recipe: {
      baseShape: 'round_biscuit',
      sizeCm: { width: 6.2, height: 1.0, depth: 6.2 },
      colors: ['#D9A657', '#C0883B'],
      surface: 'crumbly',
      toppings: [{ kind: 'seeds', color: '#F0DEC0', amount: 'light' }],
    },
  },
  {
    id: 'oreo',
    label: 'Oreo',
    aliases: ['oreo biscuit', 'oreo biscuits', 'oreo cookie', 'oreo cookies', 'oreos', 'dark cream biscuit', 'black cream biscuit'],
    recipe: {
      baseShape: 'cream_sandwich',
      sizeCm: { width: 4.6, height: 1.2, depth: 4.6 },
      colors: ['#2D2420', '#3B2F2A'],
      surface: 'crumbly',
      toppings: [
        { kind: 'cream_layer', color: '#F4F1EA', amount: 'medium' },
        { kind: 'holes', color: '#1F1815', amount: 'light' },
      ],
    },
  },
  {
    id: 'bourbon',
    label: 'Bourbon',
    aliases: ['bourbon biscuit', 'bourbon biscuits', 'chocolate bourbon', 'britannia bourbon', 'parle bourbon', 'bourbons'],
    recipe: {
      baseShape: 'cream_sandwich',
      sizeCm: { width: 6.6, height: 1.4, depth: 3.6 },
      colors: ['#4E3224', '#3E261B'],
      surface: 'crumbly',
      toppings: [
        { kind: 'cream_layer', color: '#613C2A', amount: 'medium' },
        { kind: 'sugar', color: '#F7F3EA', amount: 'medium' },
        { kind: 'holes', color: '#2F1C14', amount: 'light' },
      ],
    },
  },
  {
    id: 'cream_biscuits',
    label: 'Cream biscuits',
    aliases: ['cream biscuit', 'creme biscuit', 'creme biscuits', 'sandwich biscuit', 'elaichi cream', 'orange cream', 'strawberry cream', 'vanilla cream', 'chocolate cream biscuit', 'jim jam', 'jimjam', 'hide and seek', 'milkbikis cream', 'treat cream'],
    recipe: {
      baseShape: 'cream_sandwich',
      sizeCm: { width: 5.2, height: 1.3, depth: 5.2 },
      colors: ['#D6A15C', '#C48B44'],
      surface: 'crumbly',
      toppings: [
        { kind: 'cream_layer', color: '#F5E8D6', amount: 'medium' },
        { kind: 'holes', color: '#9E6E33', amount: 'light' },
      ],
    },
  },
  {
    id: 'rusk',
    label: 'Rusk',
    aliases: ['toast rusk', 'suji rusk', 'sooji rusk', 'milk rusk', 'atta rusk', 'cake rusk', 'britannia rusk', 'tea rusk', 'parle rusk', 'papa', 'papay', 'rusks'],
    recipe: {
      baseShape: 'slice',
      sizeCm: { width: 9.0, height: 1.8, depth: 4.8 },
      colors: ['#C98A42', '#A86E2E'],
      surface: 'crumbly',
      toppings: [{ kind: 'seeds', color: '#E8D5B0', amount: 'light' }],
    },
  },
  {
    id: 'maggi',
    label: 'Maggi',
    aliases: ['maggi noodles', 'maggie', 'maggie noodles', 'masala maggi', 'masala noodles', 'instant noodles', '2 minute noodles', 'two minute noodles', 'yippee', 'yippee noodles', 'top ramen', 'wai wai', 'chings noodles', 'hakka noodles', 'veg noodles', 'attamagii', 'atta maggi', 'cheese maggi'],
    recipe: {
      baseShape: 'noodles',
      sizeCm: { width: 13.0, height: 4.8, depth: 13.0 },
      colors: ['#F0C64F', '#DF9D2E', '#E3B43E'],
      surface: 'smooth',
      toppings: [{ kind: 'herbs', color: '#4B8E42', amount: 'light' }],
    },
  },
  {
    id: 'chips',
    label: 'Chips',
    aliases: ['potato chips', 'lays', 'lays chips', 'uncle chips', 'bingo', 'bingo chips', 'balaji chips', 'wafers', 'potato wafers', 'banana chips', 'salted chips', 'masala chips', 'magic masala', 'classic salted', 'crisps', 'potato crisps'],
    recipe: {
      baseShape: 'chips_pile',
      sizeCm: { width: 13.0, height: 5.0, depth: 13.0 },
      colors: ['#F2CF66', '#E5B23E'],
      surface: 'fried',
      toppings: [{ kind: 'herbs', color: '#B5532A', amount: 'light' }],
    },
  },
  {
    id: 'kurkure',
    label: 'Kurkure',
    aliases: ['kurkure masala munch', 'masala munch', 'tedhe medhe', 'puffcorn', 'cheetos', 'crunchy sticks', 'corn puffs', 'takis', 'kurkure puffcorn', 'chilli chatka'],
    recipe: {
      baseShape: 'stick',
      sizeCm: { width: 1.4, height: 1.3, depth: 6.8 },
      colors: ['#D96C26', '#C45318', '#E88A38'],
      surface: 'fried',
      toppings: [{ kind: 'sugar', color: '#A33814', amount: 'light' }],
    },
  },
  {
    id: 'bhujia',
    label: 'Bhujia',
    aliases: ['aloo bhujia', 'bikaneri bhujia', 'haldiram bhujia', 'haldirams bhujia', 'sev', 'ratlami sev', 'namkeen', 'mixture', 'moong dal namkeen', 'chana dal namkeen', 'khatta meetha', 'navratan mixture', 'bhujiya'],
    recipe: {
      baseShape: 'noodles',
      sizeCm: { width: 10.5, height: 3.6, depth: 10.5 },
      colors: ['#D6A13C', '#C48B28', '#B87B22'],
      surface: 'fried',
      toppings: [],
    },
  },
  {
    id: 'chocolate_bar',
    label: 'Chocolate bar',
    aliases: ['chocolate', 'choco bar', 'kitkat', 'kit kat', '5 star', 'five star', 'fivestar', 'munch', 'perk', 'snickers', 'mars', 'fuse', 'milkybar', 'dark chocolate', 'milk chocolate', 'amul chocolate', 'bournville', 'chocolate wafer'],
    recipe: {
      baseShape: 'bar',
      sizeCm: { width: 11.5, height: 1.4, depth: 3.8 },
      colors: ['#543322', '#422618'],
      surface: 'glossy',
      toppings: [],
    },
  },
  {
    id: 'dairy_milk',
    label: 'Dairy Milk',
    aliases: ['dairymilk', 'cadbury dairy milk', 'cadbury', 'silk', 'dairy milk silk', 'cadbury silk', 'fruit and nut', 'crackle', 'roast almond', 'dairy milk crispello'],
    recipe: {
      baseShape: 'bar',
      sizeCm: { width: 12.2, height: 1.2, depth: 5.0 },
      colors: ['#5B3726', '#4B2B1C'],
      surface: 'glossy',
      toppings: [{ kind: 'drizzle', color: '#784D38', amount: 'light' }],
    },
  },
  {
    id: 'ice_cream_cup',
    label: 'Ice cream cup',
    aliases: ['ice cream', 'icecream', 'ice cream tub', 'vanilla ice cream', 'chocolate ice cream', 'strawberry ice cream', 'butterscotch ice cream', 'mango ice cream', 'kulfi cup', 'gelato', 'amul ice cream', 'kwality walls'],
    recipe: {
      baseShape: 'cup',
      sizeCm: { width: 7.8, height: 6.4, depth: 7.8 },
      colors: ['#F5E8CE', '#E6BFA0'],
      surface: 'frosted',
      toppings: [{ kind: 'drizzle', color: '#6E4229', amount: 'light' }],
    },
  },
  {
    id: 'ice_cream_cone',
    label: 'Ice cream cone',
    aliases: ['cone', 'cornetto', 'choco cone', 'butterscotch cone', 'vanilla cone', 'strawberry cone', 'softy', 'soft serve', 'waffle cone'],
    recipe: {
      baseShape: 'cone',
      sizeCm: { width: 5.8, height: 14.5, depth: 5.8 },
      colors: ['#D6A25E', '#F7ECDA'],
      surface: 'frosted',
      toppings: [
        { kind: 'chocolate_chips', color: '#4A2B1D', amount: 'medium' },
        { kind: 'drizzle', color: '#5A3422', amount: 'light' },
      ],
    },
  },
  {
    id: 'cold_drink',
    label: 'Cold drink',
    aliases: ['colddrink', 'soft drink', 'soda', 'cola', 'coke', 'coca cola', 'pepsi', 'sprite', 'thums up', 'thumbs up', 'fanta', 'mirinda', 'mountain dew', 'limca', 'maaza', 'frooti', 'sting', 'energy drink', 'fizz', 'appy fizz', '7up', 'seven up', 'campa cola'],
    recipe: {
      baseShape: 'bottle',
      sizeCm: { width: 6.5, height: 21.0, depth: 6.5 },
      colors: ['#3A2318', '#C94136'],
      surface: 'glossy',
      toppings: [],
    },
  },
  {
    id: 'packet_milk',
    label: 'Packet milk',
    aliases: ['milk packet', 'amul milk', 'mother dairy milk', 'nandini milk', 'toned milk', 'full cream milk', 'skimmed milk', 'tetra pack milk', 'tetra milk', 'doodh', 'dudh', 'milk', 'flavoured milk', 'chocolate milk', 'badam milk', 'amul kool', 'amul taaza', 'amul gold'],
    recipe: {
      baseShape: 'packet',
      sizeCm: { width: 7.2, height: 13.5, depth: 4.5 },
      colors: ['#EBF0F2', '#3B78B5'],
      surface: 'smooth',
      toppings: [],
    },
  },
  {
    id: 'lassi',
    label: 'Lassi',
    aliases: ['sweet lassi', 'mango lassi', 'amul lassi', 'chaas', 'chaach', 'buttermilk', 'mattha', 'salted lassi', 'rose lassi', 'dahi lassi', 'namkeen lassi'],
    recipe: {
      baseShape: 'liquid',
      sizeCm: { width: 6.8, height: 10.5, depth: 6.8 },
      colors: ['#F7F0DF', '#EDE1C8'],
      surface: 'smooth',
      toppings: [{ kind: 'sugar', color: '#FFFFFF', amount: 'light' }],
    },
  },
  {
    id: 'protein_bar',
    label: 'Protein bar',
    aliases: ['energy bar', 'yoga bar', 'yogabar', 'max protein', 'ritebite', 'whole truth', 'the whole truth', 'granola bar', 'nutrition bar', 'oats bar', 'cereal bar', 'muscleblaze bar'],
    recipe: {
      baseShape: 'bar',
      sizeCm: { width: 11.5, height: 1.8, depth: 3.8 },
      colors: ['#6B4834', '#9C734B'],
      surface: 'crumbly',
      toppings: [{ kind: 'chocolate_chips', color: '#3D2418', amount: 'medium' }],
    },
  },
  {
    id: 'whey_shake',
    label: 'Whey shake',
    aliases: ['whey protein', 'protein shake', 'whey', 'milkshake', 'shake', 'mass gainer', 'cold coffee', 'iced coffee', 'banana shake', 'chocolate shake', 'smoothie', 'protein drink'],
    recipe: {
      baseShape: 'liquid',
      sizeCm: { width: 7.2, height: 12.5, depth: 7.2 },
      colors: ['#D6B58A', '#B89268'],
      surface: 'smooth',
      toppings: [{ kind: 'drizzle', color: '#593726', amount: 'light' }],
    },
  },
  {
    id: 'peanut_chikki',
    label: 'Peanut chikki',
    aliases: ['chikki', 'moongfali chikki', 'groundnut chikki', 'til chikki', 'gajak', 'peanut bar', 'sing chikki', 'sesame chikki', 'lonavala chikki', 'gur chikki'],
    recipe: {
      baseShape: 'bar',
      sizeCm: { width: 9.0, height: 1.2, depth: 4.2 },
      colors: ['#C27B34', '#A36124'],
      surface: 'glossy',
      toppings: [{ kind: 'seeds', color: '#DFC295', amount: 'heavy' }],
    },
  },
  {
    id: 'cup_noodles',
    label: 'Cup noodles',
    aliases: ['cup noodle', 'cuppa', 'nissin cup', 'nissin cup noodles', 'maggi cuppa', 'cup ramen', 'instant cup noodles', 'bowl noodles', 'cuppa noodles'],
    recipe: {
      baseShape: 'cup',
      sizeCm: { width: 9.2, height: 10.2, depth: 9.2 },
      colors: ['#EFE8D8', '#D14B36', '#F0C752'],
      surface: 'smooth',
      toppings: [{ kind: 'herbs', color: '#4E8E42', amount: 'light' }],
    },
  },
  {
    id: 'bread',
    label: 'Bread',
    aliases: ['white bread', 'brown bread', 'wheat bread', 'whole wheat bread', 'multigrain bread', 'bread slice', 'bread slices', 'toast', 'milk bread', 'sandwich bread', 'pav', 'bun', 'double roti', 'atta bread'],
    recipe: {
      baseShape: 'slice',
      sizeCm: { width: 10.2, height: 1.4, depth: 10.8 },
      colors: ['#F0D9B1', '#C49256'],
      surface: 'crumbly',
      toppings: [],
    },
  },
  {
    id: 'cake_slice',
    label: 'Cake slice',
    aliases: ['cake', 'pastry', 'chocolate cake', 'sponge cake', 'plum cake', 'fruit cake', 'britannia cake', 'bar cake', 'cupcake', 'muffin', 'brownie', 'tea cake', 'black forest', 'pineapple pastry'],
    recipe: {
      baseShape: 'wedge',
      sizeCm: { width: 8.0, height: 6.0, depth: 10.0 },
      colors: ['#E6BA85', '#F7ECE0'],
      surface: 'frosted',
      toppings: [{ kind: 'drizzle', color: '#5E3826', amount: 'light' }],
    },
  },
  {
    id: 'puff',
    label: 'Puff',
    aliases: ['veg puff', 'aloo puff', 'egg puff', 'chicken puff', 'paneer puff', 'patties', 'pattie', 'pattice', 'bakery puff', 'khari', 'aloo patties', 'veg patties', 'paneer patties'],
    recipe: {
      baseShape: 'square_biscuit',
      sizeCm: { width: 9.0, height: 3.4, depth: 7.5 },
      colors: ['#D9A452', '#BA8032'],
      surface: 'crumbly',
      toppings: [],
    },
  },
  {
    id: 'momos',
    label: 'Momos',
    aliases: ['momo', 'veg momos', 'chicken momos', 'paneer momos', 'steamed momos', 'fried momos', 'tandoori momos', 'dumplings', 'dumpling', 'dim sum', 'kurkure momos'],
    recipe: {
      baseShape: 'ball',
      sizeCm: { width: 5.2, height: 3.4, depth: 4.4 },
      colors: ['#F2EAD9', '#E0D2B8'],
      surface: 'smooth',
      toppings: [],
    },
  },
  {
    id: 'burger',
    label: 'Burger',
    aliases: ['veg burger', 'aloo tikki burger', 'chicken burger', 'cheese burger', 'cheeseburger', 'paneer burger', 'mc aloo tikki', 'mcaloo tikki', 'mcveggie', 'whopper', 'crispy burger', 'zinger'],
    recipe: {
      baseShape: 'disc',
      sizeCm: { width: 10.2, height: 6.8, depth: 10.2 },
      colors: ['#D6984E', '#6DA34B', '#7C4B32'],
      surface: 'smooth',
      toppings: [{ kind: 'seeds', color: '#F5E7C4', amount: 'medium' }],
    },
  },
  {
    id: 'pizza_slice',
    label: 'Pizza slice',
    aliases: ['pizza', 'veg pizza', 'margherita', 'cheese pizza', 'paneer pizza', 'chicken pizza', 'pepperoni pizza', 'farmhouse pizza', 'dominos', 'dominos pizza', 'pizza hut'],
    recipe: {
      baseShape: 'wedge',
      sizeCm: { width: 11.8, height: 1.8, depth: 15.0 },
      colors: ['#E8BF72', '#CF4A32', '#F5DF9A'],
      surface: 'fried',
      toppings: [
        { kind: 'herbs', color: '#47853C', amount: 'light' },
        { kind: 'seeds', color: '#D1452C', amount: 'light' },
      ],
    },
  },
  {
    id: 'roll',
    label: 'Roll',
    aliases: ['egg roll', 'chicken roll', 'paneer roll', 'veg roll', 'kathi roll', 'kati roll', 'frankie', 'wrap', 'shawarma', 'spring roll', 'burrito', 'paratha roll', 'double egg roll'],
    recipe: {
      baseShape: 'roll',
      sizeCm: { width: 5.8, height: 5.4, depth: 18.0 },
      colors: ['#DFBC7F', '#C79B56'],
      surface: 'smooth',
      toppings: [{ kind: 'herbs', color: '#588F42', amount: 'light' }],
    },
  },
];

/**
 * Frozen dictionary of the 29 handmade ShapeRecipes keyed by canonical id.
 */
export const HANDMADE_SHAPE_RECIPES = Object.freeze(
  Object.fromEntries(
    RAW_HANDMADE_ENTRIES.map((entry) => [
      entry.id,
      Object.freeze({
        id: entry.id,
        label: entry.label,
        aliases: Object.freeze([...entry.aliases]),
        recipe: freezeRecipe({ ...entry.recipe, source: 'table' }),
      }),
    ])
  )
);

const EXACT_LOOKUP = new Map();
const ALIAS_PATTERNS = [];

for (const entry of Object.values(HANDMADE_SHAPE_RECIPES)) {
  const keys = [entry.id.replace(/_/g, ' '), entry.label, ...entry.aliases];
  const seenForEntry = new Set();
  for (const rawKey of keys) {
    const key = normalizeShapeQuery(rawKey);
    if (!key || seenForEntry.has(key)) continue;
    seenForEntry.add(key);
    if (!EXACT_LOOKUP.has(key)) {
      EXACT_LOOKUP.set(key, entry);
    }
    ALIAS_PATTERNS.push({ key, entry });
  }
}

// Match longer, more specific aliases first (e.g. "ice cream cone" before "ice cream", "cup noodles" before "noodles").
ALIAS_PATTERNS.sort((a, b) => b.key.length - a.key.length);

/**
 * Finds a handmade ShapeRecipe by food name (case-insensitive, alias & Hinglish aware).
 * Returns a fresh validated recipe object with source: 'table', or null if unknown.
 * @param {string} name
 */
export function findHandmadeShapeRecipe(name) {
  const normalized = normalizeShapeQuery(name);
  if (!normalized) return null;

  const exact = EXACT_LOOKUP.get(normalized);
  if (exact) {
    return cloneRecipe(exact.recipe, 'table');
  }

  const padded = ` ${normalized} `;
  for (const { key, entry } of ALIAS_PATTERNS) {
    if (padded.includes(` ${key} `)) {
      return cloneRecipe(entry.recipe, 'table');
    }
  }

  return null;
}
