/**
 * Pure deterministic amount parser shared by server and client.
 * Parses the user's own words (English, Hinglish, Devanagari + Devanagari digits)
 * so the person's typed number ALWAYS wins over model counts, quantities, grams,
 * or category rules.
 *
 * ZERO Node, DOM, or package imports.
 */

import {
  CUP_GRAMS,
  DISH_ROWS,
  GLASS_GRAMS,
  HANDFUL_GRAMS,
  KATORI_GRAMS,
  PLATE_GRAMS,
  TBSP_GRAMS,
  TSP_GRAMS,
  findDishSpec,
} from './dishesTable.js';
import { isCondimentDishName, matchDish } from './dishMatch.js';
import { findUsualWeight } from './usualWeights.js';

export const DEFAULT_UNIT_GRAMS = Object.freeze({
  pieces: 40,
  packet: 70,
  small_packet: 35,
  bottle: 250,
  can: 300,
  scoop: 30,
  slice: 35,
  bar: 40,
  cup: CUP_GRAMS,
  glass: GLASS_GRAMS,
  bowl: 200,
  plate: PLATE_GRAMS,
  katori: KATORI_GRAMS,
  tablespoon: TBSP_GRAMS,
  teaspoon: TSP_GRAMS,
  handful: HANDFUL_GRAMS,
  grams: 1,
  ml: 1,
  serving: 150,
});

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/**
 * Convert Devanagari digits (०-९) to ASCII digits (0-9).
 * @param {unknown} text
 * @returns {string}
 */
export function normalizeDevanagariDigits(text) {
  return String(text ?? '').replace(/[०-९]/g, (ch) => String(DEVANAGARI_DIGITS.indexOf(ch)));
}

const UNIT_ALIAS_MAP = new Map([
  // grams / kg
  ['g', 'grams'],
  ['gm', 'grams'],
  ['gms', 'grams'],
  ['gram', 'grams'],
  ['grams', 'grams'],
  ['ग्राम', 'grams'],
  ['kg', 'kg'],
  ['kilo', 'kg'],
  ['kilogram', 'kg'],
  ['kilograms', 'kg'],
  ['किलो', 'kg'],
  // ml / litre
  ['ml', 'ml'],
  ['mls', 'ml'],
  ['millilitre', 'ml'],
  ['milliliter', 'ml'],
  ['एमएल', 'ml'],
  ['मिली', 'ml'],
  ['l', 'litre'],
  ['litre', 'litre'],
  ['litres', 'litre'],
  ['liter', 'litre'],
  ['liters', 'litre'],
  ['लीटर', 'litre'],
  // katori / bowl / plate
  ['katori', 'katori'],
  ['katoris', 'katori'],
  ['katoriyan', 'katori'],
  ['कटोरी', 'katori'],
  ['कटोरियाँ', 'katori'],
  ['कटोरियां', 'katori'],
  ['bowl', 'bowl'],
  ['bowls', 'bowl'],
  ['बाउल', 'bowl'],
  ['कटोरा', 'bowl'],
  ['plate', 'plate'],
  ['plates', 'plate'],
  ['प्लेट', 'plate'],
  // glass / cup
  ['glass', 'glass'],
  ['glasses', 'glass'],
  ['gilaas', 'glass'],
  ['gilas', 'glass'],
  ['गिलास', 'glass'],
  ['ग्लास', 'glass'],
  ['cup', 'cup'],
  ['cups', 'cup'],
  ['कप', 'cup'],
  // pieces / slice
  ['piece', 'pieces'],
  ['pieces', 'pieces'],
  ['pc', 'pieces'],
  ['pcs', 'pieces'],
  ['पीस', 'pieces'],
  ['टुकड़ा', 'pieces'],
  ['टुकड़े', 'pieces'],
  ['slice', 'slice'],
  ['slices', 'slice'],
  ['स्लाइस', 'slice'],
  // packaged units
  ['small packet', 'small_packet'],
  ['small pack', 'small_packet'],
  ['mini pack', 'small_packet'],
  ['छोटा पैकेट', 'small_packet'],
  ['packet', 'packet'],
  ['packets', 'packet'],
  ['pack', 'packet'],
  ['packs', 'packet'],
  ['pouch', 'packet'],
  ['पैकेट', 'packet'],
  ['पैक', 'packet'],
  ['bottle', 'bottle'],
  ['bottles', 'bottle'],
  ['बोतल', 'bottle'],
  ['can', 'can'],
  ['cans', 'can'],
  ['कैन', 'can'],
  ['scoop', 'scoop'],
  ['scoops', 'scoop'],
  ['स्कूप', 'scoop'],
  ['bar', 'bar'],
  ['bars', 'bar'],
  ['बार', 'bar'],
  // spoon / handful
  ['tsp', 'teaspoon'],
  ['teaspoon', 'teaspoon'],
  ['teaspoons', 'teaspoon'],
  ['chhota chammach', 'teaspoon'],
  ['chota chammach', 'teaspoon'],
  ['छोटा चम्मच', 'teaspoon'],
  ['tbsp', 'tablespoon'],
  ['tablespoon', 'tablespoon'],
  ['tablespoons', 'tablespoon'],
  ['spoon', 'tablespoon'],
  ['spoons', 'tablespoon'],
  ['chammach', 'tablespoon'],
  ['chamach', 'tablespoon'],
  ['चम्मच', 'tablespoon'],
  ['handful', 'handful'],
  ['handfuls', 'handful'],
  ['mutthi', 'handful'],
  ['मुट्ठी', 'handful'],
  // serving
  ['serving', 'serving'],
  ['servings', 'serving'],
]);

const CANONICAL_UNITS = new Set([
  'pieces',
  'packet',
  'small_packet',
  'bottle',
  'can',
  'scoop',
  'slice',
  'bar',
  'cup',
  'glass',
  'bowl',
  'plate',
  'katori',
  'tablespoon',
  'teaspoon',
  'handful',
  'grams',
  'ml',
  'serving',
]);

/**
 * Normalize unit aliases across English, Hinglish, and Devanagari.
 * Returns null if unrecognized. Note: 'kg' and 'litre' are preserved here so callers can scale.
 * @param {unknown} rawUnit
 * @returns {string | null}
 */
export function normalizeUnitToken(rawUnit) {
  if (typeof rawUnit !== 'string') return null;
  const u = rawUnit.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!u) return null;
  if (UNIT_ALIAS_MAP.has(u)) return UNIT_ALIAS_MAP.get(u);
  if (CANONICAL_UNITS.has(u)) return u;
  return null;
}

function finalizeUnitAndAmount(amount, rawUnit) {
  if (rawUnit === 'kg') {
    return {
      amount: Math.min(2000, Math.round(amount * 1000)),
      unit: 'grams',
    };
  }
  if (rawUnit === 'litre') {
    return {
      amount: Math.min(2000, Math.round(amount * 1000)),
      unit: 'ml',
    };
  }
  const rounded = Math.round(amount * 100) / 100;
  return {
    amount: rawUnit === 'grams' || rawUnit === 'ml' ? Math.min(2000, Math.round(rounded)) : rounded,
    unit: rawUnit || null,
  };
}

// Boundary helpers that work cleanly with both ASCII and Devanagari scripts.
// Note: JS \b does NOT work on Devanagari characters.
const WORD_CHAR_RE = /[a-z0-9\u0900-\u097F]/i;

function isWordBoundaryBefore(text, index) {
  if (index <= 0) return true;
  return !WORD_CHAR_RE.test(text[index - 1]);
}

function isWordBoundaryAfter(text, index) {
  if (index >= text.length) return true;
  return !WORD_CHAR_RE.test(text[index]);
}

// Non-amount protected span patterns (times, prices, dates, targets, brand names with digits)
const PROTECTED_PATTERNS = [
  // Times
  /\b\d{1,2}:\d{2}(?:\s*(?:a\.?m\.?|p\.?m\.?))?\b/gi,
  /\b\d{1,2}\s*(?:a\.?m\.?|p\.?m\.?|o'?clock)\b/gi,
  /\b(?:at|around|by|before|after)\s+\d{1,2}(?:\.\d+)?\b/gi,
  /(?:^|[^a-z0-9\u0900-\u097F])\d{1,2}(?:\.\d+)?\s*(?:baje|बजे)(?=$|[^a-z0-9\u0900-\u097F])/gi,
  // Prices
  /(?:₹|rs\.?|inr)\s*\d+(?:\.\d+)?(?:\s*(?:wala|wali|wale|ka|ki|ke|वाला|वाली|वाले))?/gi,
  /(?:^|[^a-z0-9\u0900-\u097F])\d+(?:\.\d+)?\s*(?:rupay|rupaye|rupee|rupees|rs\.?|रुपये|रुपए|रूपये|रुपया)(?:\s*(?:wala|wali|wale|ka|ki|ke|वाला|वाली|वाले))?(?=$|[^a-z0-9\u0900-\u097F])/gi,
  // Dates
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g,
  /\b\d{1,2}\/(?:0?[5-9]|1[0-2])\b/g,
  /\b(?:20\d{2}|19\d{2})\b/g,
  /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/gi,
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?\b/gi,
  /\b\d{1,2}(?:st|nd|rd|th)\b/gi,
  // Targets / calorie goals
  /\b\d+(?:\.\d+)?\s*(?:kcal|calories?|cals?)\b/gi,
  /\b(?:target|goal|limit)\s*(?:is|of|to)?\s*\d+(?:\.\d+)?\b/gi,
  // Brand / product names with digits
  /\b7\s*[-]?\s*up\b/gi,
  /\bseven\s+up\b/gi,
  /\b5\s*[-]?\s*star\b/gi,
  /\bfive\s+star\b/gi,
  /\b50\s*[-]?\s*50\b/gi,
  /\bfifty\s*[-]?\s*fifty\b/gi,
  /\b[3579]\s*[-]?\s*grains?\b/gi,
  /\bfive\s+grain\b/gi,
  /\b2\s*[-]?\s*minutes?\b/gi,
  /\b4700\s*bc\b/gi,
  /\bact\s*(?:2|ii)\b/gi,
  /\ba2\s+milk\b/gi,
  /\b24\s*mantra\b/gi,
  /\b100\s*%/g,
  /\b0\s*%/g,
];

function computeProtectedSpans(text) {
  const spans = [];
  for (const re of PROTECTED_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      let start = m.index;
      let end = start + m[0].length;
      // Trim leading non-word delimiter matched by boundary patterns
      while (start < end && /[^a-z0-9\u0900-\u097F₹]/i.test(text[start])) {
        start += 1;
      }
      if (end > start) {
        spans.push([start, end]);
      }
    }
  }
  return spans;
}

function overlapsProtected(start, end, protectedSpans) {
  for (const [ps, pe] of protectedSpans) {
    if (start < pe && end > ps) return true;
  }
  return false;
}

// Protect compound phrases containing "and" / "&" before splitting clauses
const COMPOUND_PROTECT_RE =
  /\b(one\s+and\s+a\s+half|two\s+and\s+a\s+half|three\s+and\s+a\s+half|four\s+and\s+a\s+half|hide\s*(?:&|and)\s*seek|bread\s+and\s+butter|mac\s+and\s+cheese|sweet\s+and\s+sour|hot\s+and\s+sour)\b/gi;

const CLAUSE_SPLIT_RE =
  /[,+&;।|]|(?:^|[^a-z0-9\u0900-\u097F])(?:and|aur|with|plus|saath|sath|और|तथा|एवं|के\s+साथ)(?=$|[^a-z0-9\u0900-\u097F])/gi;

function splitIntoClauses(rawText) {
  const normalized = normalizeDevanagariDigits(rawText).replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const placeholders = [];
  const shielded = normalized.replace(COMPOUND_PROTECT_RE, (match) => {
    const token = `\u0000P${placeholders.length}\u0000`;
    placeholders.push(match);
    return token;
  });

  const parts = [];
  let lastIdx = 0;
  CLAUSE_SPLIT_RE.lastIndex = 0;
  let m;
  while ((m = CLAUSE_SPLIT_RE.exec(shielded)) !== null) {
    const chunk = shielded.slice(lastIdx, m.index).trim();
    if (chunk) parts.push(chunk);
    // Keep any trailing non-delimiter char? Match includes only delimiters/connector words.
    lastIdx = m.index + m[0].length;
    // Prevent matching single space at end from losing nothing
    if (m[0].length === 0) CLAUSE_SPLIT_RE.lastIndex += 1;
  }
  const tail = shielded.slice(lastIdx).trim();
  if (tail) parts.push(tail);

  return parts
    .map((p) =>
      p.replace(/\u0000P(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)] || '').trim()
    )
    .filter(Boolean);
}

// Rich alias map (English + Hinglish + Devanagari + plural forms) for matching food mentions in text
const EXTRA_FOOD_ALIASES = Object.freeze({
  chapati: ['roti', 'rotis', 'rotti', 'chapati', 'chapatis', 'chappati', 'chappathi', 'phulka', 'phulkas', 'fulka', 'रोटी', 'रोटियां', 'रोटियाँ', 'चपाती', 'फुलका', 'फुल्का'],
  idli: ['idli', 'idlis', 'idly', 'इडली', 'इडलियां', 'इडलियाँ'],
  puri: ['puri', 'puris', 'poori', 'pooris', 'pooree', 'पूरी', 'पूड़ी', 'पूरियां', 'पूरियाँ', 'पूड़ियां', 'पूड़ियाँ'],
  'medu vada': ['vada', 'vadas', 'wada', 'wadas', 'medu vada', 'वड़ा', 'वड़े', 'मेदू वड़ा', 'बड़ा'],
  samosa: ['samosa', 'samosas', 'समोसा', 'समोसे'],
  paratha: ['paratha', 'parathas', 'parantha', 'paranthas', 'parata', 'paratas', 'पराठा', 'पराठे', 'परांठा', 'परांठे'],
  dosa: ['dosa', 'dosas', 'dosai', 'डोसा', 'डोसे'],
  'boiled egg': ['egg', 'eggs', 'anda', 'ande', 'अंडा', 'अंडे', 'अण्डा', 'अण्डे'],
  biscuit: ['biscuit', 'biscuits', 'cookie', 'cookies', 'biskut', 'biskit', 'parle-g', 'parle g', 'parleg', 'oreo', 'marie', 'marie gold', 'good day', 'bourbon', '50-50', 'बिस्कुट', 'बिस्किट'],
  'veg momos': ['momo', 'momos', 'dumpling', 'dumplings', 'मोमो', 'मोमोज', 'मोमोज़', 'मोमोस'],
  milk: ['milk', 'doodh', 'dudh', 'दूध'],
  'yellow dal': ['dal', 'daal', 'dhal', 'दाल'],
  chole: ['chole', 'chhole', 'chana', 'छोले', 'चना'],
  rajma: ['rajma', 'राजमा'],
  paneer: ['paneer', 'पनीर'],
  'steamed rice': ['rice', 'chawal', 'चावल', 'pulao', 'pulav', 'पुलाव', 'biryani', 'बिरयानी'],
  curd: ['curd', 'dahi', 'yogurt', 'yoghurt', 'दही'],
  sambar: ['sambar', 'sambhar', 'सांभर', 'सांबर'],
  tea: ['tea', 'chai', 'चाय'],
  coffee: ['coffee', 'कॉफी', 'कॉफ़ी'],
  poha: ['poha', 'पोहा'],
  upma: ['upma', 'उपमा'],
  sabzi: ['sabzi', 'sabji', 'subzi', 'subji', 'सब्जी', 'सब्ज़ी', 'bhaji', 'भाजी'],
  'bread slice': ['bread', 'toast', 'ब्रेड', 'टोस्ट'],
  banana: ['banana', 'bananas', 'kela', 'kele', 'केला', 'केले'],
  apple: ['apple', 'apples', 'seb', 'सेब'],
  'plain naan': ['naan', 'naans', 'नान'],
  kulcha: ['kulcha', 'kulchas', 'कुलचा', 'कुलचे'],
  bhatura: ['bhatura', 'bhaturas', 'bhature', 'भटूरा', 'भटूरे'],
  'masala maggi': ['maggi', 'maggie', 'मैगी', 'noodles', 'नूडल्स'],
  chips: ['chips', 'chip', 'crisps', 'wafers', 'lays', "lay's", 'kurkure', 'balaji', 'bingo', 'चिप्स', 'कुरकुरे'],
  'onion pakora': ['pakora', 'pakoras', 'pakoda', 'pakodas', 'bhajiya', 'पकौड़ा', 'पकौड़े', 'पकोड़ा', 'पकोड़े'],
  kachori: ['kachori', 'kachoris', 'कचौड़ी', 'कचौरी'],
  'sweet lassi': ['lassi', 'लस्सी'],
  'plain omelette': ['omelette', 'omelettes', 'omlette', 'आमलेट', 'ऑमलेट'],
  papad: ['papad', 'papads', 'पापड़'],
  khichdi: ['khichdi', 'खिचड़ी'],
  'kadhi pakora': ['kadhi', 'कढ़ी'],
  'boondi raita': ['raita', 'रायता'],
  chutney: ['chutney', 'चटनी'],
  pickle: ['pickle', 'achar', 'achaar', 'अचार'],
  butter: ['butter', 'मक्खन'],
  jam: ['jam', 'जैम'],
  ketchup: ['ketchup', 'sauce', 'सॉस', 'केचप'],
  ghee: ['ghee', 'घी'],
  sugar: ['sugar', 'cheeni', 'chini', 'चीनी'],
  sandwich: ['sandwich', 'sandwiches', 'सैंडविच'],
  burger: ['burger', 'burgers', 'बर्गर'],
  roll: ['roll', 'rolls', 'रोल'],
  soup: ['soup', 'सूप'],
  juice: ['juice', 'जूस'],
  shake: ['shake', 'milkshake', 'शेक'],
  cake: ['cake', 'cakes', 'केक'],
  halwa: ['halwa', 'हलवा'],
  salad: ['salad', 'सलाद'],
  curry: ['curry', 'करी'],
  biryani: ['biryani', 'बिरयानी'],
  pulao: ['pulao', 'pulav', 'पुलाव'],
  'gulab jamun': ['gulab jamun', 'गुलाब जामुन'],
  jalebi: ['jalebi', 'जलेबी'],
  'besan laddu': ['laddu', 'ladoo', 'लड्डू'],
  rasgulla: ['rasgulla', 'रसगुल्ला'],
  pizza: ['pizza', 'pizzas', 'पिज़्ज़ा', 'पिज्जा'],
  '5 star': ['5 star', 'five star', '5star'],
  '7up': ['7up', '7 up', 'seven up'],
  '50-50': ['50-50', '50 50'],
});

// Flatten all known food words for boundary detection inside clauses (prevents cross-food bleeding)
const ALL_KNOWN_FOOD_TERMS = (() => {
  const set = new Set();
  for (const list of Object.values(EXTRA_FOOD_ALIASES)) {
    for (const term of list) set.add(term.toLowerCase());
  }
  for (const row of DISH_ROWS) {
    set.add(row.dish.toLowerCase());
    for (const a of row.otherNames) {
      if (a.length >= 2) set.add(a.toLowerCase());
    }
  }
  return [...set].sort((a, b) => b.length - a.length);
})();

const KNOWN_FOOD_TERM_SET = new Set(ALL_KNOWN_FOOD_TERMS);

const UNIT_WORDS_SORTED = [...UNIT_ALIAS_MAP.keys()].sort((a, b) => b.length - a.length);

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildFoodTermPattern(term) {
  const esc = escapeRegex(term);
  return new RegExp(`(^|[^a-z0-9\\u0900-\\u097F])(${esc})(?=$|[^a-z0-9\\u0900-\\u097F])`, 'gi');
}

function addPluralVariants(set, phrase) {
  const p = String(phrase || '').trim().toLowerCase();
  if (!p) return;
  set.add(p);
  const words = p.split(/\s+/);
  if (words.length === 1 && /^[a-z]+$/.test(p) && p.length >= 3) {
    if (p.endsWith('s')) {
      if (p.length >= 4 && !p.endsWith('ss')) set.add(p.slice(0, -1));
      if (p.endsWith('es') && p.length >= 5) set.add(p.slice(0, -2));
      if (p.endsWith('ies') && p.length >= 5) set.add(`${p.slice(0, -3)}y`);
    } else {
      set.add(`${p}s`);
      set.add(`${p}es`);
      if (p.endsWith('y')) set.add(`${p.slice(0, -1)}ies`);
    }
  }
}

const GENERIC_SKIP_WORDS = new Set([
  'the', 'and', 'aur', 'for', 'with', 'from', 'plain', 'veg', 'nonveg', 'hot', 'cold',
  'boiled', 'fried', 'steamed', 'butter', 'ghee', 'masala', 'sweet', 'spicy', 'small',
  'big', 'large', 'medium', 'half', 'full', 'mini', 'classic', 'original', 'style',
  'fresh', 'indian', 'hostel', 'dish', 'food', 'meal', 'slice', 'piece', 'pieces',
  'packet', 'bottle', 'can', 'cup', 'glass', 'bowl', 'plate', 'katori', 'dry', 'gravy',
]);

function addWeightedPluralVariants(termMap, phrase, priority) {
  const variants = new Set();
  addPluralVariants(variants, phrase);
  for (const v of variants) {
    const prev = termMap.get(v) || 0;
    if (priority > prev) termMap.set(v, priority);
  }
}

function getSearchTermsForItem(itemName, dishCatalog) {
  const lower = String(itemName || '').trim().toLowerCase();
  const termMap = new Map();
  if (!lower) return [];

  addWeightedPluralVariants(termMap, lower, 3);

  const tableSpec = findDishSpec(itemName) ?? matchDish(itemName);
  const catalogSpec = dishCatalog?.findExact?.(itemName);
  for (const spec of [catalogSpec, tableSpec]) {
    if (!spec) continue;
    addWeightedPluralVariants(termMap, spec.dish, 3);
    if (Array.isArray(spec.otherNames)) {
      for (const a of spec.otherNames) {
        if (String(a || '').trim().length >= 2) {
          addWeightedPluralVariants(termMap, a, 2);
        }
      }
    }
  }

  // Match EXTRA_FOOD_ALIASES keys against canonical dish or raw name
  const canonicalLower = (tableSpec?.dish || catalogSpec?.dish || '').toLowerCase();
  for (const [key, aliases] of Object.entries(EXTRA_FOOD_ALIASES)) {
    const keyHit =
      key === canonicalLower ||
      key === lower ||
      aliases.some((al) => {
        const alLower = al.toLowerCase();
        return alLower === lower || alLower === canonicalLower;
      });
    if (keyHit) {
      for (const al of aliases) addWeightedPluralVariants(termMap, al, 2);
      continue;
    }
    // Partial word match for multi-word items like "Veg Momos" or "Aloo Paratha"
    const keyWords = lower.split(/\s+/);
    if (
      (key === 'pizza' && /\bpizza\b/i.test(lower)) ||
      (key === 'veg momos' && /\b(momos?|dumplings?)\b/i.test(lower)) ||
      (key === 'paratha' && /\bparath?a\b/i.test(lower)) ||
      (key === 'dosa' && /\bdosa\b/i.test(lower)) ||
      (key === 'biscuit' && /\b(biscuits?|cookies?|parle|oreo|marie|good\s*day|bourbon)\b/i.test(lower)) ||
      (key === 'chips' && /\b(chips?|crisps?|wafers?|lay'?s|kurkure|balaji|bingo)\b/i.test(lower)) ||
      (key === 'yellow dal' && /\bdal\b/i.test(lower) && !/\b(chilla|khichdi|namkeen|makhani)\b/i.test(lower)) ||
      (key === 'chapati' && /\b(roti|chapati|phulka)\b/i.test(lower) && !/\bparath?a\b/i.test(lower)) ||
      (key === 'boiled egg' && /\b(eggs?|anda|ande)\b/i.test(lower) && !/\b(omelette|roll|biryani|curry|noodles|fried\s+rice)\b/i.test(lower)) ||
      (key === 'steamed rice' && /\brice\b/i.test(lower) && !/\b(kheer|idli|dosa|poha)\b/i.test(lower)) ||
      (key === 'tea' && /\b(tea|chai)\b/i.test(lower) && !/\b(biscuit|rusk|toast)\b/i.test(lower)) ||
      (key === 'milk' && /\bmilk\b/i.test(lower) && !/\b(dairy\s*milk|milk\s*bikis|milkshake|shake|butter\s*milk|buttermilk)\b/i.test(lower)) ||
      (key === 'paneer' && /\bpaneer\b/i.test(lower) && !/\b(paratha|roll|pakora|sandwich|dosa)\b/i.test(lower)) ||
      (key === 'chole' && /\b(chole|chhole)\b/i.test(lower) && !/\bbhature\b/i.test(lower)) ||
      (key === 'masala maggi' && /\bmaggi\b/i.test(lower)) ||
      (keyWords.length >= 2 && keyWords.includes(key))
    ) {
      for (const al of aliases) addWeightedPluralVariants(termMap, al, 2);
    }
  }

  // Add individual significant words (>= 3 chars) from the item name
  const words = lower.replace(/[^a-z0-9\u0900-\u097F\s-]/gi, ' ').split(/\s+/).filter(Boolean);
  for (const w of words) {
    if (w.length >= 3 && !GENERIC_SKIP_WORDS.has(w)) {
      const priority = KNOWN_FOOD_TERM_SET.has(w) ? 2 : 1;
      addWeightedPluralVariants(termMap, w, priority);
    }
  }

  return [...termMap.entries()]
    .filter(([term]) => Boolean(term))
    .map(([term, priority]) => ({ term, priority }))
    .sort((a, b) => b.priority - a.priority || b.term.length - a.term.length);
}

// Ordered list of number expressions (longest / compound first!)
const NUMBER_WORD_RULES = [
  // Compound English phrases
  { re: /one\s+and\s+a\s+half/gi, value: 1.5, restricted: false },
  { re: /two\s+and\s+a\s+half/gi, value: 2.5, restricted: false },
  { re: /three\s+and\s+a\s+half/gi, value: 3.5, restricted: false },
  { re: /four\s+and\s+a\s+half/gi, value: 4.5, restricted: false },
  { re: /half\s+(?:a\s+)?dozen/gi, value: 6, restricted: false },
  { re: /(?:a\s+)?dozen/gi, value: 12, restricted: false },
  { re: /(?:a\s+)?couple\s+of/gi, value: 2, restricted: false },
  { re: /(?:a\s+)?couple/gi, value: 2, restricted: false },
  { re: /a\s+quarter(?:\s+of)?(?:\s+(?:a|an))?/gi, value: 0.25, restricted: false },
  { re: /quarter(?:\s+of)?(?:\s+(?:a|an))?/gi, value: 0.25, restricted: false },
  { re: /half\s+(?:a|an|of)/gi, value: 0.5, restricted: false },
  { re: /a\s+little\s+bit(?:\s+of)?/gi, value: 0.5, restricted: false },
  { re: /a\s+little(?:\s+of)?/gi, value: 0.5, restricted: false },
  { re: /a\s+bit(?:\s+of)?/gi, value: 0.5, restricted: false },
  // Devanagari compound phrases
  { re: /थोड़ा\s+सा|थोड़ी\s+सी/g, value: 0.5, restricted: false },
  { re: /एक\s+दर्जन/g, value: 12, restricted: false },
  { re: /आधा\s+दर्जन/g, value: 6, restricted: false },
  // Hinglish compound phrases
  { re: /thoda\s+sa|thodi\s+si/gi, value: 0.5, restricted: false },
  { re: /aadha\s+darjan|adha\s+darjan/gi, value: 6, restricted: false },
  { re: /ek\s+darjan/gi, value: 12, restricted: false },
  // Mixed Unicode/slash fractions: "1½", "1 ½", "1 1/2"
  { re: /(\d+)\s*½/g, valueFn: (m) => Number(m[1]) + 0.5, restricted: false },
  { re: /(\d+)\s*¼/g, valueFn: (m) => Number(m[1]) + 0.25, restricted: false },
  { re: /(\d+)\s*¾/g, valueFn: (m) => Number(m[1]) + 0.75, restricted: false },
  { re: /(\d+)\s+(\d+)\s*\/\s*(\d+)/g, valueFn: (m) => Number(m[3]) > 0 ? Number(m[1]) + Number(m[2]) / Number(m[3]) : null, restricted: false },
  // Standalone fractions
  { re: /½/g, value: 0.5, restricted: false },
  { re: /¼/g, value: 0.25, restricted: false },
  { re: /¾/g, value: 0.75, restricted: false },
  { re: /(\d+)\s*\/\s*(\d+)/g, valueFn: (m) => {
    const num = Number(m[1]);
    const den = Number(m[2]);
    if (den <= 0 || num <= 0) return null;
    if (den === 2 || den === 4 || den === 3) return num / den;
    return null;
  }, restricted: false },
  // Plain digits & decimals (not part of another number)
  { re: /\d+(?:\.\d+)?/g, valueFn: (m) => Number(m[0]), restricted: false },
  // English number words
  { re: /twelve/gi, value: 12, restricted: false },
  { re: /eleven/gi, value: 11, restricted: false },
  { re: /ten/gi, value: 10, restricted: false },
  { re: /nine/gi, value: 9, restricted: false },
  { re: /eight/gi, value: 8, restricted: false },
  { re: /seven/gi, value: 7, restricted: false },
  { re: /six/gi, value: 6, restricted: false },
  { re: /five/gi, value: 5, restricted: false },
  { re: /four/gi, value: 4, restricted: false },
  { re: /three/gi, value: 3, restricted: false },
  { re: /two/gi, value: 2, restricted: false },
  { re: /one/gi, value: 1, restricted: false },
  { re: /half/gi, value: 0.5, restricted: false },
  // Hinglish number words
  { re: /barah|baara/gi, value: 12, restricted: false },
  { re: /gyarah|gyaarah/gi, value: 11, restricted: false },
  { re: /darjan/gi, value: 12, restricted: false },
  { re: /das/gi, value: 10, restricted: false },
  { re: /nau/gi, value: 9, restricted: false },
  { re: /aath|ath/gi, value: 8, restricted: false },
  { re: /saat|sat/gi, value: 7, restricted: false },
  { re: /chhe|chhah|che/gi, value: 6, restricted: false },
  { re: /paanch|panch/gi, value: 5, restricted: false },
  { re: /chaar|char/gi, value: 4, restricted: false },
  { re: /teen/gi, value: 3, restricted: false },
  { re: /dedh|derh/gi, value: 1.5, restricted: false },
  { re: /dhai|dhaai|adhai/gi, value: 2.5, restricted: false },
  { re: /aadha|aadhi|adha|adhi/gi, value: 0.5, restricted: false },
  { re: /thoda|thodi/gi, value: 0.5, restricted: false },
  // Devanagari number words
  { re: /ग्यारह/g, value: 11, restricted: false },
  { re: /बारह/g, value: 12, restricted: false },
  { re: /दर्जन/g, value: 12, restricted: false },
  { re: /दस/g, value: 10, restricted: false },
  { re: /नौ/g, value: 9, restricted: false },
  { re: /आठ/g, value: 8, restricted: false },
  { re: /सात/g, value: 7, restricted: false },
  { re: /छह|छः|छे/g, value: 6, restricted: false },
  { re: /पांच|पाँच/g, value: 5, restricted: false },
  { re: /चार/g, value: 4, restricted: false },
  { re: /तीन/g, value: 3, restricted: false },
  { re: /डेढ़|डेढ/g, value: 1.5, restricted: false },
  { re: /ढाई/g, value: 2.5, restricted: false },
  { re: /आधा|आधी/g, value: 0.5, restricted: false },
  { re: /थोड़ा|थोड़ी/g, value: 0.5, restricted: false },
  { re: /दो/g, value: 2, restricted: true },
  { re: /एक/g, value: 1, restricted: true },
  // Restricted words: only valid immediately before a food or unit word
  { re: /do/gi, value: 2, restricted: true },
  { re: /ek/gi, value: 1, restricted: true },
  { re: /an/gi, value: 1, restricted: true },
  { re: /a/gi, value: 1, restricted: true },
];

const OPTIONAL_FOOD_ADJECTIVES = new Set([
  'plain', 'steamed', 'boiled', 'fried', 'roasted', 'grilled', 'baked', 'toasted',
  'hot', 'cold', 'warm', 'chilled', 'fresh', 'veg', 'vegetable', 'nonveg', 'chicken',
  'egg', 'paneer', 'aloo', 'gobi', 'gobhi', 'onion', 'masala', 'butter', 'ghee',
  'toned', 'double', 'skimmed', 'full', 'cream', 'sweet', 'salted', 'spicy', 'dry',
  'small', 'big', 'large', 'medium', 'mini', 'brown', 'white', 'yellow', 'black',
  'whole', 'wheat', 'multigrain', 'soft', 'crispy', 'tandoori', 'missi', 'laccha',
  'lachha', 'raw', 'green', 'red', 'coconut', 'mint', 'mix', 'mixed', 'rava', 'suji',
  'sooji', 'medu', 'sada', 'kanda', 'cheese', 'chocolate', 'vanilla', 'milk', 'of',
  'sa', 'si', 'ka', 'ki', 'ke',
]);

function matchesUnitRightAfter(clause, startIdx) {
  const slice = clause.slice(startIdx);
  // Check attached unit first (e.g., "100g", "250ml", "2x", "1l")
  const attachedMatch = /^(?:x|×)\s*(?=$|[^a-z0-9\u0900-\u097F])/i.exec(slice);
  if (attachedMatch) {
    return { unit: null, rawUnit: null, end: startIdx + attachedMatch[0].length, isMultiplierPrefix: true };
  }
  const rest = slice.replace(/^\s+/, '');
  const wsOffset = slice.length - rest.length;
  const restLower = rest.toLowerCase();

  for (const unitWord of UNIT_WORDS_SORTED) {
    if (!restLower.startsWith(unitWord)) continue;
    // Attached single-letter "g" or "l" or "ml" or "kg" needs word boundary after,
    // and single-letter "l" only when immediately attached (no space) so "2 lunch" isn't litre!
    if (unitWord === 'l' && wsOffset > 0) continue;
    const afterPos = unitWord.length;
    if (afterPos < restLower.length && WORD_CHAR_RE.test(restLower[afterPos])) continue;
    const rawUnit = normalizeUnitToken(unitWord);
    // Allow optional "of" / "ka" / "ki" after unit (e.g. "2 glass of milk", "1 katori of dal")
    let end = startIdx + wsOffset + unitWord.length;
    const ofMatch = /^\s+(?:of|ka|ki|ke)(?=$|[^a-z0-9\u0900-\u097F])/i.exec(clause.slice(end));
    if (ofMatch) end += ofMatch[0].length;
    return { unit: rawUnit, rawUnit, end, isMultiplierPrefix: false };
  }
  return null;
}

function extractAmountTokens(clause, protectedSpans) {
  const occupied = [];
  const tokens = [];

  const isOccupied = (s, e) => occupied.some(([os, oe]) => s < oe && e > os);

  for (const rule of NUMBER_WORD_RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(clause)) !== null) {
      let start = m.index;
      let end = start + m[0].length;

      // Require word boundaries for word-based & digit rules (allow attached "100g", "250ml", "2x", "x2", "½", "¼", "¾")
      const isSymbol = /^[½¼¾]/.test(m[0]);
      const isDigitStart = /^\d/.test(m[0]);
      if (!isSymbol) {
        const beforeChar = start > 0 ? clause[start - 1] : '';
        const allowPrefixX = isDigitStart && (beforeChar === 'x' || beforeChar === 'X' || beforeChar === '×') && isWordBoundaryBefore(clause, start - 1);
        if (!allowPrefixX && !isWordBoundaryBefore(clause, start)) continue;

        const afterChar = end < clause.length ? clause[end] : '';
        const allowSuffixUnitOrX =
          isDigitStart &&
          (afterChar === 'g' || afterChar === 'G' || afterChar === 'l' || afterChar === 'L' ||
           afterChar === 'x' || afterChar === 'X' || afterChar === '×' ||
           /^(?:gm|gms|kg|ml|mls|g|l)(?=$|[^a-z0-9\u0900-\u097F])/i.test(clause.slice(end)));
        if (!allowSuffixUnitOrX && !isWordBoundaryAfter(clause, end)) continue;
      }

      if (overlapsProtected(start, end, protectedSpans)) continue;
      if (isOccupied(start, end)) continue;

      const value = rule.valueFn ? rule.valueFn(m) : rule.value;
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;

      // Check suffix multiplier "x2" / "×2" / "x 2"
      let isMultiplierSuffix = false;
      const beforeSlice = clause.slice(0, start);
      const xBeforeMatch = /(?:^|[^a-z0-9\u0900-\u097F])([x×])\s*$/i.exec(beforeSlice);
      if (xBeforeMatch && isDigitStart) {
        isMultiplierSuffix = true;
        start = start - xBeforeMatch[1].length - (beforeSlice.length - beforeSlice.trimEnd().length);
      }

      // Check unit or "x" right after number (unless suffix multiplier)
      let unitInfo = null;
      if (!isMultiplierSuffix) {
        unitInfo = matchesUnitRightAfter(clause, end);
      }
      const tokenEnd = unitInfo ? unitInfo.end : end;
      const { amount, unit } = finalizeUnitAndAmount(value, unitInfo?.rawUnit || null);

      if (amount <= 0) continue;

      occupied.push([start, tokenEnd]);
      tokens.push({
        start,
        end: tokenEnd,
        numEnd: end,
        amount,
        unit,
        hasExplicitUnit: Boolean(unitInfo?.rawUnit),
        restricted: Boolean(rule.restricted),
        isMultiplierPrefix: Boolean(unitInfo?.isMultiplierPrefix),
        isMultiplierSuffix,
        used: false,
      });
    }
  }

  tokens.sort((a, b) => a.start - b.start);
  return tokens;
}

function findFoodMentionsInClause(clause, itemNames, dishCatalog) {
  const mentions = [];
  const usedRanges = [];

  const overlaps = (s, e) => usedRanges.some(([us, ue]) => s < ue && e > us);

  // First locate requested items (longest matching alias wins)
  const itemEntries = [];
  for (let i = 0; i < itemNames.length; i += 1) {
    const name = itemNames[i];
    const terms = getSearchTermsForItem(name, dishCatalog);
    itemEntries.push({ itemIndex: i, name, terms });
  }

  // Sort candidate matches across all requested items by priority desc, length desc, start asc
  const candidateHits = [];
  for (const entry of itemEntries) {
    for (const { term, priority } of entry.terms) {
      const re = buildFoodTermPattern(term);
      let m;
      while ((m = re.exec(clause)) !== null) {
        const start = m.index + m[1].length;
        const end = start + m[2].length;
        candidateHits.push({
          itemIndex: entry.itemIndex,
          start,
          end,
          length: end - start,
          priority,
          term,
          isRequested: true,
        });
      }
    }
  }

  candidateHits.sort((a, b) => b.priority - a.priority || b.length - a.length || a.start - b.start || a.itemIndex - b.itemIndex);

  const matchedItemIndices = new Set();
  for (const hit of candidateHits) {
    if (matchedItemIndices.has(hit.itemIndex)) continue;
    if (overlaps(hit.start, hit.end)) continue;
    matchedItemIndices.add(hit.itemIndex);
    usedRanges.push([hit.start, hit.end]);
    mentions.push({
      itemIndex: hit.itemIndex,
      start: hit.start,
      end: hit.end,
      isRequested: true,
    });
  }

  // Also mark other known food mentions in the clause so unclaimed foods block bleeding
  for (const term of ALL_KNOWN_FOOD_TERMS) {
    if (term.length < 3 && !/[\u0900-\u097F]/.test(term)) continue;
    const re = buildFoodTermPattern(term);
    let m;
    while ((m = re.exec(clause)) !== null) {
      const start = m.index + m[1].length;
      const end = start + m[2].length;
      if (overlaps(start, end)) continue;
      usedRanges.push([start, end]);
      mentions.push({
        itemIndex: -1,
        start,
        end,
        isRequested: false,
      });
    }
  }

  mentions.sort((a, b) => a.start - b.start);
  return mentions;
}

function isGapAllowedForPrefix(clause, gapStart, gapEnd, token, protectedSpans) {
  let rawGap = clause.slice(gapStart, gapEnd);
  // Blank out protected non-amount spans inside the gap (e.g. "2 5 grain roti", "2 ₹10 wala chips")
  if (protectedSpans && protectedSpans.length > 0) {
    const chars = rawGap.split('');
    for (const [ps, pe] of protectedSpans) {
      const os = Math.max(ps, gapStart) - gapStart;
      const oe = Math.min(pe, gapEnd) - gapStart;
      for (let i = os; i < oe; i += 1) {
        chars[i] = ' ';
      }
    }
    rawGap = chars.join('');
  }
  const cleaned = rawGap.replace(/[\s\-.,]+/g, ' ').trim().toLowerCase();
  if (!cleaned) return true;
  const words = cleaned.split(/\s+/).filter(Boolean);
  // Restricted words ("do", "ek", "a", "an") may ONLY precede unit/food (with optional food adjectives)
  if (token.restricted) {
    if (token.hasExplicitUnit) {
      // e.g. "do katori dal", "a glass of milk"
      return words.every((w) => OPTIONAL_FOOD_ADJECTIVES.has(w));
    }
    // e.g. "do roti", "ek plain idli", NEVER "do add roti" or "do eat roti"
    return words.length <= 2 && words.every((w) => OPTIONAL_FOOD_ADJECTIVES.has(w));
  }
  // Unrestricted numbers allow up to 3 short descriptive modifiers between number and food
  return words.length <= 3 && words.every((w) => OPTIONAL_FOOD_ADJECTIVES.has(w));
}

function isGapAllowedForSuffix(gapText, token) {
  // Restricted words NEVER bind as post-food amounts (prevents "roti add kar do" -> 2)
  if (token.restricted) return false;
  const cleaned = gapText.replace(/[\s\-.,:]+/g, ' ').trim().toLowerCase();
  if (!cleaned) return true;
  return cleaned === 'x' || cleaned === '×';
}

/**
 * Parse amounts and units from the user's own transcript for each requested food name.
 * Returns an array parallel to `itemNames`:
 *   `{ found: boolean, explicit: boolean, amount: number | null, unit: string | null }`
 *
 * @param {string} transcript
 * @param {string[]} itemNames
 * @param {{ dishCatalog?: object }} [options]
 * @returns {Array<{ found: boolean, explicit: boolean, amount: number | null, unit: string | null }>}
 */
export function parseAmountsFromText(transcript, itemNames = [], { dishCatalog = null } = {}) {
  const safeNames = Array.isArray(itemNames) ? itemNames.map((n) => String(n || '').trim()) : [];
  const results = safeNames.map(() => ({
    found: false,
    explicit: false,
    amount: null,
    unit: null,
  }));

  if (typeof transcript !== 'string' || !transcript.trim() || safeNames.length === 0) {
    return results;
  }

  const clauses = splitIntoClauses(transcript);
  if (clauses.length === 0) return results;

  for (const clause of clauses) {
    const protectedSpans = computeProtectedSpans(clause);
    const mentions = findFoodMentionsInClause(clause, safeNames, dishCatalog);
    if (mentions.length === 0) continue;

    // Only keep mentions that aren't already resolved from an earlier clause
    const tokens = extractAmountTokens(clause, protectedSpans);
    if (tokens.length === 0) {
      for (const m of mentions) {
        if (m.isRequested && !results[m.itemIndex].found) {
          results[m.itemIndex].found = true;
        }
      }
      continue;
    }

    const boundForMention = new Map();

    // Pass 1: Prefix binding (amount immediately before food, no intervening food)
    for (let mi = 0; mi < mentions.length; mi += 1) {
      const mention = mentions[mi];
      const prevFoodEnd = mi > 0 ? mentions[mi - 1].end : 0;

      // Nearest unused token strictly between prevFoodEnd and mention.start
      let bestTok = null;
      for (let ti = tokens.length - 1; ti >= 0; ti -= 1) {
        const tok = tokens[ti];
        if (tok.used || tok.isMultiplierSuffix) continue;
        if (tok.end > mention.start) continue;
        if (tok.start < prevFoodEnd) break;
        if (isGapAllowedForPrefix(clause, tok.end, mention.start, tok, protectedSpans)) {
          bestTok = tok;
          break;
        }
      }
      if (bestTok) {
        bestTok.used = true;
        boundForMention.set(mi, bestTok);
      }
    }

    // Pass 2: Suffix binding (amount immediately after food, no intervening food)
    for (let mi = 0; mi < mentions.length; mi += 1) {
      if (boundForMention.has(mi)) continue;
      const mention = mentions[mi];
      const nextFoodStart = mi + 1 < mentions.length ? mentions[mi + 1].start : clause.length;

      let bestTok = null;
      for (let ti = 0; ti < tokens.length; ti += 1) {
        const tok = tokens[ti];
        if (tok.used || tok.restricted || tok.isMultiplierPrefix) continue;
        if (tok.start < mention.end) continue;
        if (tok.end > nextFoodStart) break;
        const gap = clause.slice(mention.end, tok.start);
        if (isGapAllowedForSuffix(gap, tok)) {
          // Avoid stealing a bare number if it sits closer to the NEXT food as a prefix
          bestTok = tok;
          break;
        }
      }
      if (bestTok) {
        bestTok.used = true;
        boundForMention.set(mi, bestTok);
      }
    }

    for (let mi = 0; mi < mentions.length; mi += 1) {
      const m = mentions[mi];
      if (!m.isRequested) continue;
      const prev = results[m.itemIndex];
      const bound = boundForMention.get(mi);
      if (bound) {
        // Explicit amount beats an earlier bare/non-explicit mention
        if (!prev.explicit) {
          results[m.itemIndex] = {
            found: true,
            explicit: true,
            amount: bound.amount,
            unit: bound.unit,
          };
        }
      } else if (!prev.found) {
        results[m.itemIndex].found = true;
      }
    }
  }

  // Fallback for single-item requests with no explicit food-word alias match
  // (e.g. a regional food name not in the table, or translated Devanagari/English name):
  // If there is exactly 1 item in a single clause and an unambiguous non-protected amount exists
  // (and the food name itself wasn't matched in the text), bind that amount cautiously.
  // Single-word check for digit-brand foods (e.g. "5 star" where the entire food name is protected):
  // Ensure `protectedSpans` never stops food matching; it only stops numbers inside them from becoming amounts.
  if (safeNames.length === 1 && !results[0].found && clauses.length === 1) {
    const clause = clauses[0];
    const protectedSpans = computeProtectedSpans(clause);
    const tokens = extractAmountTokens(clause, protectedSpans);
    if (tokens.length === 1 && !tokens[0].restricted) {
      const tok = tokens[0];
      results[0] = {
        found: false,
        explicit: true,
        amount: tok.amount,
        unit: tok.unit,
      };
    }
  }

  return results;
}

/**
 * Convenience single-item parser.
 * @param {string} transcript
 * @param {string} itemName
 * @param {{ allItemNames?: string[], dishCatalog?: object }} [options]
 * @returns {{ found: boolean, explicit: boolean, amount: number | null, unit: string | null }}
 */
export function parseAmountForFood(transcript, itemName, { allItemNames = null, dishCatalog = null } = {}) {
  const names =
    Array.isArray(allItemNames) && allItemNames.length > 0
      ? allItemNames
      : [itemName];
  const idx = names.findIndex((n) => String(n || '').trim().toLowerCase() === String(itemName || '').trim().toLowerCase());
  if (idx === -1) {
    const list = [itemName, ...names];
    return parseAmountsFromText(transcript, list, { dishCatalog })[0];
  }
  return parseAmountsFromText(transcript, names, { dishCatalog })[idx];
}

const MOMO_NAME_RE = /\bmomos?|dumplings?\b/i;
const PIZZA_NAME_RE = /\bpizza\b/i;
const MAGGI_NAME_RE = /\bmaggi\b/i;
const PRICE_SMALL_PACK_RE = /(?:₹|rs\.?)\s*(?:5|10)\b|\b(?:5|10)\s*(?:rupay|rupee|rupees)\b/i;

function computeGramsForUnit(unit, qty, spec, itemName, brand, existingPerUnitGrams = null) {
  if (unit === 'grams' || unit === 'ml') {
    return Math.max(1, Math.min(2000, Math.round(qty)));
  }
  if (unit === 'teaspoon') {
    return Math.max(1, Math.round(qty * TSP_GRAMS));
  }
  if (unit === 'tablespoon') {
    return Math.max(1, Math.round(qty * TBSP_GRAMS));
  }
  if (unit === 'packet' && MAGGI_NAME_RE.test(`${itemName || ''} ${brand || ''}`)) {
    return Math.max(1, Math.round(70 * qty));
  }
  if (spec && spec.unit === unit && Number.isFinite(spec.gramsPerUnit) && spec.gramsPerUnit > 0) {
    return Math.max(1, Math.round(qty * spec.gramsPerUnit));
  }
  const usual = findUsualWeight(itemName, unit);
  if (usual && usual.unit === unit && Number.isFinite(usual.typical) && usual.typical > 0) {
    return Math.max(1, Math.round(qty * usual.typical));
  }
  if (unit === 'pieces') {
    if (Number.isFinite(existingPerUnitGrams) && existingPerUnitGrams > 0) {
      return Math.max(1, Math.round(qty * existingPerUnitGrams));
    }
    return null;
  }
  const unitGrams = DEFAULT_UNIT_GRAMS[unit] ?? 150;
  return Math.max(1, Math.round(qty * unitGrams));
}

function getDefaultSingleUnit(item, spec) {
  const name = String(item.item || item.dish || item.name || '').trim();
  if (isCondimentDishName(name)) return 'tablespoon';
  if (item.form === 'fruit') return 'pieces';
  if (item.form === 'drink') {
    if (item.isPackaged === true) return 'bottle';
    return spec?.unit || item.unit || 'cup';
  }
  if (spec?.unit) return spec.unit;
  const u = normalizeUnitToken(item.unit);
  if (u && u !== 'kg' && u !== 'litre') return u;
  const usual = findUsualWeight(name);
  if (usual?.unit) return usual.unit;
  const lower = name.toLowerCase();
  if (/\b(?:biscuits?|cookies?|biskut|biskit|rusks?|oreos?|parle|marie|good\s*day|bourbon|hide\s*(?:&|and)\s*seek|jim\s*jam|monaco|krackjack|50\s*-?\s*50)\b/i.test(lower)) {
    return 'pieces';
  }
  if (/\b(?:chips?|crisps?|wafers?|kurkure|bingo|balaji|lay'?s|maggi|yippee|ramen|namkeen|bhujia)\b/i.test(lower)) {
    return 'packet';
  }
  if (/\b(?:chocolates?|5\s*-?\s*star|kit\s*kat|dairy\s*milk|snickers|munch|perk|protein\s*bars?|chikki)\b/i.test(lower)) {
    return 'bar';
  }
  if (/\b(?:7\s*-?\s*up|coke|cola|pepsi|sprite|fanta|thums\s*up|maaza|frooti|soda|cold\s*drink|soft\s*drink)\b/i.test(lower)) {
    return 'bottle';
  }
  if (/\b(?:whey|protein\s*powder)\b/i.test(lower)) {
    return 'scoop';
  }
  return 'katori';
}

/**
 * Apply parsed user amount to an item so the person's number ALWAYS wins over
 * model count, quantity, grams, and category rules.
 * `category` NEVER changes a count — momos/pizza rules check ONLY the food's NAME.
 *
 * @param {object} item
 * @param {{ found: boolean, explicit: boolean, amount: number | null, unit: string | null } | null} parsed
 * @param {{ dishCatalog?: object, transcript?: string }} [options]
 * @returns {object}
 */
export function applyParsedAmountToItem(item, parsed, { dishCatalog = null, transcript = '' } = {}) {
  const out = { ...item };
  const itemName = String(out.item || out.dish || out.name || '').trim();
  const brand = typeof out.brand === 'string' ? out.brand.trim() : '';
  const spec = dishCatalog?.findExact?.(itemName) ?? findDishSpec(itemName) ?? matchDish(itemName);
  const tLower = String(transcript || '').toLowerCase();

  // Pizza: check ONLY food NAME (never category!)
  if (PIZZA_NAME_RE.test(itemName)) {
    if (parsed?.explicit) {
      if (parsed.unit === 'slice') {
        const qty = parsed.amount;
        const grams = Math.max(1, Math.round(qty * 100));
        out.unit = 'slice';
        out.quantity = qty;
        out.count = qty < 1 ? 1 : Math.max(1, Math.round(qty));
        out.grams = grams;
        out.low = Math.round(grams * 0.9);
        out.high = Math.round(grams * 1.1);
      } else if (parsed.unit === 'grams') {
        const grams = Math.max(1, Math.min(2000, Math.round(parsed.amount)));
        out.unit = 'grams';
        out.quantity = grams;
        out.count = 1;
        out.grams = grams;
        out.low = Math.round(grams * 0.9);
        out.high = Math.round(grams * 1.1);
      } else {
        const slices = Math.max(1, Math.round(parsed.amount * 8));
        const grams = slices * 100;
        out.unit = 'slice';
        out.quantity = slices;
        out.count = slices;
        out.grams = grams;
        out.low = Math.round(grams * 0.9);
        out.high = Math.round(grams * 1.1);
      }
    } else {
      const slices = 8;
      const grams = slices * 100;
      out.unit = 'slice';
      out.quantity = slices;
      out.count = slices;
      out.grams = grams;
      out.low = Math.round(grams * 0.9);
      out.high = Math.round(grams * 1.1);
    }
    return out;
  }

  // Momos: 6 pieces per plate ONLY when the food's NAME says momo/dumpling and no piece count was given.
  // The `category` field NEVER changes a count.
  if (MOMO_NAME_RE.test(itemName)) {
    if (parsed?.explicit) {
      if (parsed.unit === 'plate') {
        const pieces = Math.max(1, Math.round(parsed.amount * 6));
        const grams = pieces * 25;
        out.unit = 'pieces';
        out.quantity = pieces;
        out.count = pieces;
        out.grams = grams;
        out.low = Math.round(grams * 0.85);
        out.high = Math.round(grams * 1.15);
      } else if (parsed.unit === 'grams') {
        const grams = Math.max(1, Math.min(2000, Math.round(parsed.amount)));
        out.unit = 'grams';
        out.quantity = grams;
        out.count = 1;
        out.grams = grams;
        out.low = Math.round(grams * 0.85);
        out.high = Math.round(grams * 1.15);
      } else {
        const qty = parsed.amount;
        const grams = Math.max(1, Math.round(qty * 25));
        out.unit = 'pieces';
        out.quantity = qty;
        out.count = qty < 1 ? 1 : Math.max(1, Math.round(qty));
        out.grams = grams;
        out.low = Math.round(grams * 0.85);
        out.high = Math.round(grams * 1.15);
      }
    } else {
      out.unit = 'pieces';
      out.quantity = 6;
      out.count = 6;
      out.grams = 150;
      out.low = Math.round(150 * 0.85);
      out.high = Math.round(150 * 1.15);
    }
    return out;
  }

  // Condiments (chutney, pickle, butter, jam, ketchup, ghee, sugar) are ALWAYS
  // tablespoon (15 g) or teaspoon (5 g) if said — never katori.
  if (isCondimentDishName(itemName)) {
    const qty = parsed?.explicit && typeof parsed.amount === 'number' && parsed.amount > 0 ? parsed.amount : 1;
    if (parsed?.explicit && (parsed.unit === 'grams' || parsed.unit === 'ml')) {
      const grams = Math.max(1, Math.min(2000, Math.round(qty)));
      out.unit = parsed.unit;
      out.quantity = grams;
      out.count = 1;
      out.grams = grams;
      out.low = Math.min(grams, Math.max(0, Math.round(grams * 0.85)));
      out.high = Math.max(grams, Math.round(grams * 1.15));
      return out;
    }
    const unit = parsed?.explicit && parsed.unit === 'teaspoon' ? 'teaspoon' : 'tablespoon';
    const perUnit = unit === 'teaspoon' ? TSP_GRAMS : TBSP_GRAMS;
    const grams = Math.max(1, Math.round(qty * perUnit));
    out.unit = unit;
    out.quantity = qty;
    out.count = 1;
    out.grams = grams;
    out.low = Math.min(grams, Math.max(0, Math.round(grams * 0.85)));
    out.high = Math.max(grams, Math.round(grams * 1.15));
    return out;
  }

  const prevCount = Number(item?.count ?? item?.quantity) > 0 ? Number(item.count ?? item.quantity) : 1;
  const existingPerUnitGrams =
    !spec && Number.isFinite(Number(item?.grams)) && Number(item.grams) > 0
      ? Number(item.grams) / prevCount
      : null;

  // All other foods: person's explicit number ALWAYS wins
  if (parsed?.explicit && typeof parsed.amount === 'number' && parsed.amount > 0) {
    const qty = parsed.amount;
    const isPriceSmallPack =
      PRICE_SMALL_PACK_RE.test(tLower) &&
      (!parsed.unit || parsed.unit === 'packet' || parsed.unit === 'pieces');
    const unit = isPriceSmallPack
      ? 'small_packet'
      : parsed.unit || getDefaultSingleUnit(out, spec);
    const grams = computeGramsForUnit(unit, qty, spec, itemName, brand, existingPerUnitGrams);
    const isCountable = unit === 'pieces' || unit === 'slice';

    out.unit = unit;
    out.quantity = unit === 'grams' || unit === 'ml' ? grams : qty;
    out.count = isCountable ? (qty < 1 ? 1 : Math.max(1, Math.round(qty))) : 1;
    if (grams !== null) {
      out.grams = grams;
      out.low = Math.min(grams, Math.max(0, Math.round(grams * 0.85)));
      out.high = Math.max(grams, Math.round(grams * 1.15));
    } else {
      delete out.grams;
      delete out.low;
      delete out.high;
    }
    return out;
  }

  // No number in the user's words: default single serving (NEVER the model's number above it)
  const isPriceSmallPack =
    PRICE_SMALL_PACK_RE.test(tLower) &&
    (out.form === 'packaged' || out.isPackaged === true || out.unit === 'packet' || !out.unit || out.unit === 'pieces');
  const unit = isPriceSmallPack ? 'small_packet' : getDefaultSingleUnit(out, spec);
  const grams =
    unit === 'grams' || unit === 'ml'
      ? (typeof out.grams === 'number' && Number.isFinite(out.grams) && out.grams >= 10 && out.grams <= 2000
          ? Math.round(out.grams)
          : (spec && Number.isFinite(spec.gramsPerUnit) && spec.gramsPerUnit > 0
              ? Math.round(spec.gramsPerUnit)
              : DEFAULT_UNIT_GRAMS.serving))
      : computeGramsForUnit(unit, 1, spec, itemName, brand, existingPerUnitGrams);
  out.unit = unit;
  out.quantity = unit === 'grams' || unit === 'ml' ? grams : 1;
  out.count = 1;
  if (grams !== null) {
    out.grams = grams;
    out.low = Math.min(grams, Math.max(0, Math.round(grams * 0.85)));
    out.high = Math.max(grams, Math.round(grams * 1.15));
  } else {
    delete out.grams;
    delete out.low;
    delete out.high;
  }
  return out;
}
