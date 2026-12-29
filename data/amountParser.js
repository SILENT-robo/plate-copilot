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
import { INDIAN_BRANDS } from './indianBrands.js';
import {
  convertGramsToUnitQty,
  getCanonicalDishUnit,
  isPlateUnitDish,
  isWholeStepUnit,
} from './portionLimits.js';
import {
  PACK_CONTAINER_UNITS,
  classifyPackagedKind,
  getUsualPackSize,
  parsePricePackRupees,
} from './packagedSizes.js';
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

// Longest-first Devanagari -> Latin aliases for packaged brands & common packaged foods
const DEVANAGARI_BRAND_AND_FOOD_ALIASES = Object.freeze([
  ['हाइड एंड सीक', 'hide and seek'],
  ['डेयरी मिल्क', 'dairy milk'],
  ['डार्क फैंटेसी', 'dark fantasy'],
  ['मदर डेयरी', 'mother dairy'],
  ['टॉप रमेन', 'top ramen'],
  ['थम्स अप', 'thums up'],
  ['कोका कोला', 'coca cola'],
  ['मारी गोल्ड', 'marie gold'],
  ['गुड डे', 'good day'],
  ['पारले जी', 'parle g'],
  ['पारले-जी', 'parle-g'],
  ['जिम जैम', 'jim jam'],
  ['लिटिल हार्ट्स', 'little hearts'],
  ['मिल्क बिकिस', 'milk bikis'],
  ['फिफ्टी फिफ्टी', '50-50'],
  ['फिफ्टि फिफ्टि', '50-50'],
  ['5 स्टार', '5 star'],
  ['फाइव स्टार', '5 star'],
  ['7 अप', '7up'],
  ['सेवन अप', '7up'],
  ['अप्पी फ़िज़', 'appy fizz'],
  ['अप्पी फिज', 'appy fizz'],
  ['माउंटेन ड्यू', 'mountain dew'],
  ['पेपर बोट', 'paper boat'],
  ['योगा बार', 'yoga bar'],
  ['मैक्स प्रोटीन', 'max protein'],
  ['किटकैट', 'kitkat'],
  ['किट कैट', 'kitkat'],
  ['ओरियो', 'oreo'],
  ['मैगी', 'maggi'],
  ['कुरकुरे', 'kurkure'],
  ['बोर्बन', 'bourbon'],
  ['मोनाको', 'monaco'],
  ['क्रैकजैक', 'krackjack'],
  ['यिप्पी', 'yippee'],
  ['स्निकर्स', 'snickers'],
  ['मिल्कीबार', 'milkybar'],
  ['बॉर्नविले', 'bournville'],
  ['स्प्राइट', 'sprite'],
  ['पेप्सी', 'pepsi'],
  ['फैंटा', 'fanta'],
  ['मिरिंडा', 'mirinda'],
  ['लिम्का', 'limca'],
  ['माज़ा', 'maaza'],
  ['माजा', 'maaza'],
  ['फ्रूटी', 'frooti'],
  ['कोक', 'coke'],
  ['स्टिंग', 'sting'],
  ['मंच', 'munch'],
  ['पर्क', 'perk'],
  ['अमूल', 'amul'],
  ['बिंगो', 'bingo'],
  ['बालाजी', 'balaji'],
  ['बीकाजी', 'bikaji'],
  ['बीकानो', 'bikano'],
  ['हल्दीराम', 'haldiram'],
  ['प्रिंगल्स', 'pringles'],
  ['डोरिटोस', 'doritos'],
  ['ट्रॉपिकाना', 'tropicana'],
  ['ब्रिटानिया', 'britannia'],
  ['सनफीस्ट', 'sunfeast'],
  ['कैडबरी', 'cadbury'],
  ['नेस्ले', 'nestle'],
  ['यूनिबिक', 'unibic'],
  ['योगाबार', 'yoga bar'],
  ['पारले', 'parle'],
  ['लेस', 'lays'],
  ['मारी', 'marie'],
  ['चॉकलेट', 'chocolate'],
  ['चाकलेट', 'chocolate'],
  ['बिस्कुट', 'biscuit'],
  ['बिस्किट', 'biscuit'],
  ['कुकीज़', 'cookie'],
  ['कुकीज', 'cookie'],
  ['कुकी', 'cookie'],
  ['चिप्स', 'chips'],
  ['नूडल्स', 'noodles'],
  ['नमकीन', 'namkeen'],
  ['भुजिया', 'bhujia'],
]);

function normalizeDevanagariBrands(text) {
  let out = normalizeDevanagariDigits(text);
  for (const [hi, en] of DEVANAGARI_BRAND_AND_FOOD_ALIASES) {
    if (out.includes(hi)) {
      out = out.split(hi).join(` ${en} `);
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

// Build longest-first brand dictionary from data/indianBrands.js + spacing/hyphen variants
function normalizeBrandKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\u0900-\u097F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const BRAND_ALIAS_GROUPS = (() => {
  const groups = [];
  for (const entry of INDIAN_BRANDS) {
    if (entry.contextOnly) continue;
    const rawTerms = new Set([entry.canonical, ...(entry.aliases || [])]);
    const normalized = new Set();
    for (const t of rawTerms) {
      const k = normalizeBrandKey(t);
      if (k && k.length >= 2) {
        normalized.add(k);
        // Also add joined form for hyphenated/spaced brands like "parle g" -> "parleg", "kit kat" -> "kitkat"
        const compact = k.replace(/\s+/g, '');
        if (compact.length >= 3 && !/^\d+$/.test(compact)) {
          normalized.add(compact);
        }
      }
      const lower = String(t || '').toLowerCase().trim();
      if (lower.length >= 2) normalized.add(lower);
    }
    if (normalized.size > 0) {
      groups.push({
        canonical: entry.canonical,
        terms: [...normalized].sort((a, b) => b.length - a.length),
      });
    }
  }
  // Extra popular sub-brands & spacing variants
  const extras = [
    { canonical: 'Coke', terms: ['coke', 'coca cola', 'coca-cola'] },
    { canonical: '5 Star', terms: ['5 star', '5star', 'five star', '5-star'] },
    { canonical: '7Up', terms: ['7up', '7 up', 'seven up', '7-up'] },
    { canonical: '50-50', terms: ['50-50', '50 50', 'fifty fifty', '5050'] },
    { canonical: 'Parle-G', terms: ['parle g', 'parle-g', 'parleg', 'parle ji'] },
    { canonical: 'Hide & Seek', terms: ['hide and seek', 'hide & seek', 'hide n seek', 'hideseek'] },
    { canonical: 'Good Day', terms: ['good day', 'goodday', 'good-day'] },
    { canonical: 'Marie Gold', terms: ['marie gold', 'mariegold', 'marie'] },
    { canonical: 'KitKat', terms: ['kitkat', 'kit kat', 'kit-kat'] },
    { canonical: 'Dairy Milk', terms: ['dairy milk', 'dairymilk', 'dairy-milk'] },
    { canonical: 'Dark Fantasy', terms: ['dark fantasy', 'darkfantasy'] },
    { canonical: 'Jim Jam', terms: ['jim jam', 'jimjam'] },
    { canonical: 'Krackjack', terms: ['krackjack', 'krack jack'] },
    { canonical: 'Tiger', terms: ['tiger'] },
  ];
  for (const ex of extras) groups.push(ex);
  return groups;
})();

const ALL_BRAND_TERMS_SORTED = (() => {
  const set = new Set();
  for (const g of BRAND_ALIAS_GROUPS) {
    for (const t of g.terms) {
      if (t.length >= 2) set.add(t);
    }
  }
  return [...set].sort((a, b) => b.length - a.length);
})();

const BRAND_WORD_TOKENS = (() => {
  const set = new Set();
  for (const t of ALL_BRAND_TERMS_SORTED) {
    for (const w of t.replace(/[^a-z0-9]+/gi, ' ').split(/\s+/)) {
      if (w && w.length >= 1) set.add(w.toLowerCase());
    }
  }
  return set;
})();

const BRAND_TERM_SET = new Set(ALL_BRAND_TERMS_SORTED);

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
  /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi,
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?\b/gi,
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
  /\b20\s*[-]?\s*20\b/gi,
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
  const normalized = normalizeDevanagariBrands(rawText).replace(/\s+/g, ' ').trim();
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
  biscuit: ['biscuit', 'biscuits', 'cookie', 'cookies', 'biskut', 'biskit', 'parle-g', 'parle g', 'parleg', 'oreo', 'marie', 'marie gold', 'good day', 'bourbon', '50-50', '50 50', 'hide and seek', 'hide & seek', 'monaco', 'krackjack', 'jim jam', 'dark fantasy', 'milk bikis', 'little hearts', 'unibic', 'बिस्कुट', 'बिस्किट'],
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
  '5 star': ['5 star', 'five star', '5star', '5-star'],
  '7up': ['7up', '7 up', 'seven up', '7-up'],
  '50-50': ['50-50', '50 50', 'fifty fifty', '5050'],
  'hide and seek': ['hide and seek', 'hide & seek', 'hide n seek', 'hideseek'],
  'good day': ['good day', 'goodday', 'good-day'],
  'parle-g': ['parle-g', 'parle g', 'parleg'],
  'kitkat': ['kitkat', 'kit kat', 'kit-kat'],
  'dairy milk': ['dairy milk', 'dairymilk', 'dairy-milk'],
  'thums up': ['thums up', 'thumbs up', 'thumsup'],
  'marie gold': ['marie gold', 'mariegold', 'marie'],
  'dark fantasy': ['dark fantasy', 'darkfantasy'],
  'jim jam': ['jim jam', 'jimjam'],
  'krackjack': ['krackjack', 'krack jack'],
  'monaco': ['monaco'],
  'bourbon': ['bourbon'],
  'oreo': ['oreo', 'oreos'],
  'snickers': ['snickers', 'snicker'],
  'munch': ['munch'],
  'perk': ['perk'],
  'sprite': ['sprite'],
  'frooti': ['frooti'],
  'maaza': ['maaza'],
  'kurkure': ['kurkure'],
  'lays': ['lays', "lay's", 'lay s'],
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
  for (const b of ALL_BRAND_TERMS_SORTED) {
    if (b.length >= 3) set.add(b.toLowerCase());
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

function getSearchTermsForItem(itemName, dishCatalog, extraTerms = []) {
  const lower = normalizeDevanagariBrands(itemName).toLowerCase();
  const termMap = new Map();
  const candidates = [lower, ...extraTerms.map((t) => normalizeDevanagariBrands(t).toLowerCase()).filter(Boolean)];
  const primary = candidates[0] || '';
  if (!primary && candidates.length === 0) return [];

  for (const c of candidates) {
    if (!c) continue;
    addWeightedPluralVariants(termMap, c, 3);
    const norm = normalizeBrandKey(c);
    if (norm && norm !== c) {
      addWeightedPluralVariants(termMap, norm, 3);
    }
  }

  // Expand matched brand alias groups (longest-first) so "Parle-G" matches "parle g", "parleg", etc.
  const combinedHay = candidates.map((c) => normalizeBrandKey(c)).join(' ');
  const matchedBrandGroups = [];
  for (const group of BRAND_ALIAS_GROUPS) {
    const hit = group.terms.some((term) => {
      const nk = normalizeBrandKey(term);
      if (!nk || nk.length < 2) return false;
      const re = buildFoodTermPattern(nk);
      return re.test(combinedHay);
    });
    if (hit) {
      matchedBrandGroups.push(group);
      for (const t of group.terms) {
        addWeightedPluralVariants(termMap, t, 3);
      }
    }
  }
  // If user text contains generic parent brand + sub-brand (e.g. "Britannia Good Day"), ensure sub-brand is high priority.
  void matchedBrandGroups;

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
      (key === 'biscuit' && /\b(biscuits?|cookies?|parle|oreo|marie|good\s*day|bourbon|hide\s*(?:&|and)\s*seek|monaco|krackjack|jim\s*jam|dark\s*fantasy|50\s*-?\s*50|unibic)\b/i.test(lower)) ||
      (key === 'chips' && /\b(chips?|crisps?|wafers?|lay'?s|kurkure|balaji|bingo|doritos|pringles)\b/i.test(lower)) ||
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
  // Packaged flavour / variant words that can sit between a number/brand and the food noun
  'cashew', 'cashews', 'almond', 'almonds', 'peanut', 'peanuts', 'hazelnut', 'pistachio',
  'classic', 'original', 'magic', 'creme', 'orange', 'mango', 'strawberry', 'elaichi',
  'cardamom', 'jeera', 'pudina', 'tomato', 'chilli', 'chili', 'peri', 'silk', 'crackle',
  'roast', 'gold', 'glucose', 'gluco', 'digestive', 'dark', 'diet', 'zero', 'family',
  'maska', 'chaska', 'crunchy', 'choco', 'chocochip', 'chip', 'nut', 'nuts', 'fruit',
  'and', 'n', 'salt', 'salted', 'tangy', 'sizzling', 'american', 'onion', 'spanish',
  'cream', 'cheesy', 'spicy', 'hot', 'minty', 'lemon', 'lime', 'apple', 'guava', 'lychee',
  'litchi', 'berry', 'mix', 'masti', 'taaza', 'kool', 'cool', 'rich', 'lite', 'light',
  'regular', 'extra', 'jumbo', 'super', 'double', 'triple', 'single', 'half', 'mini',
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

function findFoodMentionsInClause(clause, itemNames, dishCatalog, extraTermsByItem = null) {
  const mentions = [];
  const usedRanges = [];

  const overlaps = (s, e) => usedRanges.some(([us, ue]) => s < ue && e > us);

  // First locate requested items (longest matching alias wins)
  const itemEntries = [];
  for (let i = 0; i < itemNames.length; i += 1) {
    const name = itemNames[i];
    const extras = Array.isArray(extraTermsByItem?.[i]) ? extraTermsByItem[i] : [];
    const terms = getSearchTermsForItem(name, dishCatalog, extras);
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

  // Also mark other known food mentions in the clause so unclaimed foods block bleeding.
  // HOWEVER: never let an unrequested brand word immediately preceding a requested food
  // noun (e.g. "4 parle g biscuits" when item is "Biscuit") steal the number — absorb it!
  for (const term of ALL_KNOWN_FOOD_TERMS) {
    if (term.length < 3 && !/[\u0900-\u097F]/.test(term)) continue;
    const re = buildFoodTermPattern(term);
    let m;
    while ((m = re.exec(clause)) !== null) {
      const start = m.index + m[1].length;
      const end = start + m[2].length;
      if (overlaps(start, end)) continue;

      const isBrandLike = BRAND_TERM_SET.has(term) || BRAND_TERM_SET.has(normalizeBrandKey(term));
      if (isBrandLike) {
        const rightReq = mentions.find(
          (req) =>
            req.isRequested &&
            req.start >= end &&
            isOnlyBrandOrModifierGap(clause.slice(end, req.start))
        );
        if (rightReq) {
          rightReq.start = Math.min(rightReq.start, start);
          usedRanges.push([start, end]);
          continue;
        }
      }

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

function isOnlyBrandOrModifierGap(gapText) {
  const cleaned = String(gapText || '').replace(/[\s\-.,&]+/g, ' ').trim().toLowerCase();
  if (!cleaned) return true;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length > 4) return false;
  return words.every((w) => OPTIONAL_FOOD_ADJECTIVES.has(w) || BRAND_WORD_TOKENS.has(w));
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
  const cleaned = rawGap.replace(/[\s\-.,&]+/g, ' ').trim().toLowerCase();
  if (!cleaned) return true;
  const words = cleaned.split(/\s+/).filter(Boolean);
  const isAllowedWord = (w) => OPTIONAL_FOOD_ADJECTIVES.has(w) || BRAND_WORD_TOKENS.has(w);
  // Restricted words ("do", "ek", "a", "an") may ONLY precede unit/food (with optional food/brand modifiers)
  if (token.restricted) {
    if (token.hasExplicitUnit) {
      // e.g. "do katori dal", "a glass of milk"
      return words.every(isAllowedWord);
    }
    // e.g. "do roti", "ek plain idli", "do parle g biscuit", NEVER "do add roti" or "do eat roti"
    return words.length <= 4 && words.every(isAllowedWord);
  }
  // Unrestricted numbers allow up to 6 short brand/flavour modifiers between number and food
  return words.length <= 6 && words.every(isAllowedWord);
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
export function parseAmountsFromText(transcript, itemNames = [], { dishCatalog = null, extraTermsByItem = null } = {}) {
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
    const mentions = findFoodMentionsInClause(clause, safeNames, dishCatalog, extraTermsByItem);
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
        // Check for a trailing unit right after the food/brand (e.g. "3 7up cans", "2 parle g packets", "4 oreo biscuits")
        let resolvedUnit = bound.unit;
        if (!resolvedUnit) {
          const trail = matchesUnitRightAfter(clause, m.end);
          if (trail?.rawUnit) {
            resolvedUnit = finalizeUnitAndAmount(bound.amount, trail.rawUnit).unit;
          }
        }
        // Explicit amount beats an earlier bare/non-explicit mention
        if (!prev.explicit) {
          results[m.itemIndex] = {
            found: true,
            explicit: true,
            amount: bound.amount,
            unit: resolvedUnit,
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

function computeGramsForUnit(unit, qty, spec, itemName, brand, existingPerUnitGrams = null, priceRupees = null) {
  if (unit === 'grams' || unit === 'ml') {
    return Math.max(1, Math.min(2000, Math.round(qty)));
  }
  if (unit === 'teaspoon') {
    return Math.max(1, Math.round(qty * TSP_GRAMS));
  }
  if (unit === 'tablespoon') {
    return Math.max(1, Math.round(qty * TBSP_GRAMS));
  }
  if (PACK_CONTAINER_UNITS.has(unit)) {
    const usualPack = getUsualPackSize({ item: itemName, brand }, { unit, priceRupees });
    if (usualPack !== null) {
      return Math.max(1, Math.round(qty * usualPack));
    }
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
  const u = normalizeUnitToken(item.unit);
  if (isCondimentDishName(name)) return 'tablespoon';
  if (item.form === 'fruit') return 'pieces';
  if (item.form === 'drink') {
    if (item.isPackaged === true) return u === 'can' || u === 'packet' ? u : 'bottle';
    return spec?.unit || item.unit || 'cup';
  }
  if (u && PACK_CONTAINER_UNITS.has(u)) return u;
  if (spec?.unit) return spec.unit;
  if (u && u !== 'kg' && u !== 'litre') {
    if (u === 'plate' && !isPlateUnitDish(name)) {
      return getCanonicalDishUnit(item, u, { allowUserUnit: false });
    }
    return u;
  }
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

const PACKAGED_PLAIN_MESS_EXCLUDE_RE =
  /^(?:plain\s+)?(?:paneer|rice|steamed\s+rice|dal|yellow\s+dal|curd|dahi|milk|chapati|roti|idli|dosa|poha|upma|salad|chole|rajma|sambar|kadhi|sabzi|sabji|khichdi|pulao|biryani|raita|tea|chai|coffee|lassi|buttermilk|butter|ghee|sugar|salt|egg|boiled\s+egg|banana|apple)$/i;

const PACKAGED_CONTAINER_SNACK_RE =
  /\b(chips?|crisps?|wafers?|kurkure|bingo|balaji|uncle\s*chipps?|too\s*yumm|lay'?s|namkeen|bhujia|mixture|sev|chivda|nachos?|doritos|pringles|cheetos|puffs?|rings|makhana|maggi|yippee|top\s*ramen|wai\s*wai|ramen|instant\s*noodles?|noodles?|biscuits?|cookies?|parle[\s-]*g|oreo|bourbon|good\s*day|marie|hide\s*(?:&|and)\s*seek|monaco|krackjack|jim\s*jam|dark\s*fantasy|50[\s-]*50|rusk|popcorn)\b/i;

const PACKAGED_CONTAINER_DRINK_RE =
  /\b(cold\s*drink|soft\s*drink|soda|cola|coca[\s-]*cola|coke|pepsi|sprite|fanta|mirinda|limca|thum(?:s|bs)\s*up|maaza|frooti|mountain\s*dew|7\s*up|sting|red\s*bull|monster|gatorade|appy\s*fizz|paper\s*boat|amul\s*kool|energy\s*drink|tropicana|b\s*natural|minute\s*maid)\b/i;

const PACKAGED_CONTAINER_BAR_RE =
  /\b(chocolate|dairy\s*milk|kit[\s-]*kat|5\s*star|five\s*star|munch|perk|snickers|bournville|milkybar|protein\s*bar|energy\s*bar|yoga\s*bar|max\s*protein|ritebite|whole\s*truth|chikki)\b/i;

/**
 * Return the container unit ('packet' | 'bottle' | 'can' | 'bar') when an explicit
 * gram/ml weight describes the pack size of a single packaged item (e.g. "52 g lays"
 * -> 'packet', "250 ml coke" -> 'bottle'). Returns null for non-packaged/mess foods
 * so "100 g paneer", "150 g rice", "250 ml milk", and "Salad 120 g" stay grams/ml.
 * @param {object} item
 * @param {string} parsedUnit
 * @returns {'packet' | 'bottle' | 'can' | 'bar' | null}
 */
export function getPackagedWeightContainerUnit(item, parsedUnit) {
  if (parsedUnit !== 'grams' && parsedUnit !== 'ml') return null;
  const name = String(item?.item || item?.dish || item?.name || '').trim();
  const brand = String(item?.brand || '').trim();
  const category = String(item?.category || '').trim().toLowerCase();
  const unit = normalizeUnitToken(item?.unit);
  const hay = `${name} ${brand} ${category}`.trim();
  if (!hay) return null;

  const explicitlyPackaged =
    item?.isPackaged === true ||
    item?.form === 'packaged' ||
    Boolean(brand) ||
    unit === 'packet' ||
    unit === 'small_packet' ||
    unit === 'bottle' ||
    unit === 'can' ||
    unit === 'bar';

  if (!explicitlyPackaged && PACKAGED_PLAIN_MESS_EXCLUDE_RE.test(name)) {
    return null;
  }

  const isDrink =
    item?.form === 'drink' ||
    category === 'cold_drink' ||
    category === 'cold drink' ||
    category === 'energy_drink' ||
    category === 'juice' ||
    PACKAGED_CONTAINER_DRINK_RE.test(hay);

  if (parsedUnit === 'ml' && isDrink && (explicitlyPackaged || PACKAGED_CONTAINER_DRINK_RE.test(hay))) {
    if (unit === 'can' || /\bcan\b/i.test(hay)) return 'can';
    if (/\b(frooti|tetra|packet|pack|pouch)\b/i.test(hay)) return 'packet';
    return 'bottle';
  }

  if (isDrink && (explicitlyPackaged || PACKAGED_CONTAINER_DRINK_RE.test(hay))) {
    if (unit === 'can' || /\bcan\b/i.test(hay)) return 'can';
    if (/\b(frooti|tetra|packet|pack|pouch)\b/i.test(hay)) return 'packet';
    return 'bottle';
  }

  const isSavoryNoBar =
    /\b(chips?|crisps?|wafers?|kurkure|bingo|balaji|uncle\s*chipps?|too\s*yumm|lay'?s|namkeen|bhujia|mixture|sev|chivda|nachos?|doritos|pringles|cheetos|puffs?|rings|makhana)\b/i.test(hay);

  if (!isSavoryNoBar && (unit === 'bar' || category === 'chocolate' || category === 'protein_bar' || category === 'protein bar' || PACKAGED_CONTAINER_BAR_RE.test(hay))) {
    return 'bar';
  }

  if (
    explicitlyPackaged ||
    PACKAGED_CONTAINER_SNACK_RE.test(hay) ||
    ['chips', 'namkeen', 'biscuits', 'noodles', 'wafers', 'popcorn', 'rusk'].includes(category)
  ) {
    return 'packet';
  }

  return null;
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
  // Chutney without an explicit amount is ALWAYS 2 tablespoons (30 g).
  if (isCondimentDishName(itemName)) {
    const isChutney = /\bchutne(?:y|ys|ies)\b|चटनी/i.test(itemName);
    const defaultCondimentQty = isChutney ? 2 : 1;
    const qty = parsed?.explicit && typeof parsed.amount === 'number' && parsed.amount > 0
      ? parsed.amount
      : defaultCondimentQty;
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
    if (parsed.unit === 'grams' || parsed.unit === 'ml') {
      const containerUnit = getPackagedWeightContainerUnit(out, parsed.unit);
      if (containerUnit) {
        const packSize = Math.max(1, Math.min(2000, Math.round(qty)));
        out.unit = containerUnit;
        out.quantity = 1;
        out.count = 1;
        out.packGrams = packSize;
        out.gramsPerPiece = packSize;
        out.grams = packSize;
        out.low = packSize;
        out.high = packSize;
        return out;
      }
    }
    const priceRupees = parsePricePackRupees(transcript);
    const isPriceSmallPack =
      (priceRupees === 5 || priceRupees === 10 || PRICE_SMALL_PACK_RE.test(tLower)) &&
      (!parsed.unit || parsed.unit === 'packet' || parsed.unit === 'pieces');
    let unit = isPriceSmallPack
      ? 'small_packet'
      : parsed.unit || getDefaultSingleUnit(out, spec);
    if (unit === 'plate' && !isPlateUnitDish(itemName, dishCatalog)) {
      const plateGrams = Math.max(1, Math.round(qty * PLATE_GRAMS));
      const targetUnit = getCanonicalDishUnit(itemName, 'plate', {
        allowUserUnit: false,
        dishCatalog,
      });
      const converted = convertGramsToUnitQty(itemName, plateGrams, targetUnit, out);
      out.unit = targetUnit;
      out.quantity = converted.quantity;
      out.count = isWholeStepUnit(targetUnit) ? Math.max(1, Math.round(converted.quantity)) : 1;
      out.grams = converted.grams;
      out.low = Math.min(converted.grams, Math.max(0, Math.round(converted.grams * 0.85)));
      out.high = Math.max(converted.grams, Math.round(converted.grams * 1.15));
      return out;
    }
    const grams = computeGramsForUnit(unit, qty, spec, itemName, brand, existingPerUnitGrams, priceRupees);
    if (unit === 'small_packet' && grams !== null && grams / Math.max(1, qty) >= 60) {
      unit = 'packet';
    }
    const isCountable = unit === 'pieces' || unit === 'slice';

    out.unit = unit;
    out.quantity = unit === 'grams' || unit === 'ml' ? grams : qty;
    out.count = isCountable ? (qty < 1 ? 1 : Math.max(1, Math.round(qty))) : 1;
    if (grams !== null) {
      out.grams = grams;
      out.low = Math.min(grams, Math.max(0, Math.round(grams * 0.85)));
      out.high = Math.max(grams, Math.round(grams * 1.15));
      if (PACK_CONTAINER_UNITS.has(unit)) {
        out.packGrams = Math.round((grams / Math.max(1, qty)) * 10) / 10;
      }
    } else {
      delete out.grams;
      delete out.low;
      delete out.high;
    }
    return out;
  }

  // No number in the user's words: default single serving (NEVER the model's number above it)
  const priceRupees = parsePricePackRupees(transcript);
  const isPriceSmallPack =
    (priceRupees === 5 || priceRupees === 10 || PRICE_SMALL_PACK_RE.test(tLower)) &&
    (out.form === 'packaged' || out.isPackaged === true || out.unit === 'packet' || !out.unit || out.unit === 'pieces');
  const unit = isPriceSmallPack ? 'small_packet' : getDefaultSingleUnit(out, spec);
  const grams =
    unit === 'grams' || unit === 'ml'
      ? (typeof out.grams === 'number' && Number.isFinite(out.grams) && out.grams >= 10 && out.grams <= 2000
          ? Math.round(out.grams)
          : (spec && Number.isFinite(spec.gramsPerUnit) && spec.gramsPerUnit > 0
              ? Math.round(spec.gramsPerUnit)
              : DEFAULT_UNIT_GRAMS.serving))
      : computeGramsForUnit(unit, 1, spec, itemName, brand, existingPerUnitGrams, priceRupees);
  const normalizedUnit = unit === 'small_packet' && grams !== null && grams >= 60 ? 'packet' : unit;
  out.unit = normalizedUnit;
  out.quantity = normalizedUnit === 'grams' || normalizedUnit === 'ml' ? grams : 1;
  out.count = 1;
  if (grams !== null) {
    out.grams = grams;
    out.low = Math.min(grams, Math.max(0, Math.round(grams * 0.85)));
    out.high = Math.max(grams, Math.round(grams * 1.15));
    if (PACK_CONTAINER_UNITS.has(normalizedUnit)) {
      out.packGrams = grams;
    }
  } else {
    delete out.grams;
    delete out.low;
    delete out.high;
  }
  return out;
}

/**
 * Extract an explicit leading quantity and unit from a raw query/transcript
 * (e.g. "4 parle g biscuits" -> { explicit: true, amount: 4, unit: null, restQuery: "parle g biscuits" }).
 * Protects alphanumeric brand tokens like "50-50", "5 star", "7up".
 * @param {string} rawText
 * @returns {{ explicit: boolean, amount: number | null, unit: string | null, restQuery: string }}
 */
export function extractLeadingAmountAndUnit(rawText) {
  const normalized = normalizeDevanagariBrands(rawText);
  if (!normalized) {
    return { explicit: false, amount: null, unit: null, restQuery: '' };
  }
  const protectedSpans = computeProtectedSpans(normalized);
  const tokens = extractAmountTokens(normalized, protectedSpans);
  const first = tokens.find((t) => !t.isMultiplierSuffix);
  if (!first) {
    return { explicit: false, amount: null, unit: null, restQuery: normalized };
  }
  // Ensure the token is at or near the start (allow short verbs like "had", "ate", "drank", "maine")
  const prefix = normalized.slice(0, first.start).trim().toLowerCase();
  const isAllowedLead =
    !prefix ||
    /^(?:i\s+)?(?:had|ate|eaten|took|drank|ordered|just\s+had|have|having|maine|mene|log|add|मैंने|मुझे)$/.test(prefix);
  if (!isAllowedLead) {
    return { explicit: false, amount: null, unit: null, restQuery: normalized };
  }
  const after = normalized.slice(first.end).trim();
  // Remove trailing verb words only when building restQuery
  const restQuery = after || normalized;
  return {
    explicit: true,
    amount: first.amount,
    unit: first.unit,
    restQuery,
  };
}

/**
 * Match resolved product/item names and brand back against user transcript words
 * and re-apply the user's explicit quantity and unit. Never lets a default 1
 * overwrite an explicit number from the user's words.
 *
 * @param {string} transcript
 * @param {object} item
 * @param {object | null} [product]
 * @param {{ dishCatalog?: object }} [options]
 * @returns {{ parsed: { found: boolean, explicit: boolean, amount: number | null, unit: string | null }, item: object }}
 */
export function reapplyAmountFromTranscript(transcript, item, product = null, { dishCatalog = null } = {}) {
  const base = item && typeof item === 'object' ? { ...item } : {};
  const text = String(transcript || base.sourceTranscript || '').trim();
  if (!text) {
    return {
      parsed: { found: false, explicit: false, amount: null, unit: null },
      item: base,
    };
  }

  const primaryName = String(
    product?.displayName || product?.name || base.item || base.dish || base.name || ''
  ).trim();
  const extraTerms = [
    base.item,
    base.originalItem,
    base.displayName,
    base.brand,
    base.lookupQuery,
    product?.displayName,
    product?.name,
    product?.brand,
    product?.choiceLabel,
    product?.category,
  ]
    .map((v) => String(v || '').trim())
    .filter((v) => v && v.toLowerCase() !== primaryName.toLowerCase());

  const parsedArr = parseAmountsFromText(text, [primaryName || extraTerms[0] || 'food'], {
    dishCatalog,
    extraTermsByItem: [extraTerms],
  });
  let parsed = parsedArr[0] || { found: false, explicit: false, amount: null, unit: null };

  if (!parsed.explicit) {
    const lead = extractLeadingAmountAndUnit(text);
    if (lead.explicit && typeof lead.amount === 'number' && lead.amount > 0) {
      // Only use leading fallback when the clause is a single food mention or matches brand/category
      const clauses = splitIntoClauses(text);
      if (clauses.length === 1) {
        parsed = { found: parsed.found, explicit: true, amount: lead.amount, unit: lead.unit };
      }
    }
  }

  if (!parsed.explicit || !(typeof parsed.amount === 'number' && parsed.amount > 0)) {
    return { parsed, item: base };
  }

  const mergedForApply = {
    ...base,
    item: primaryName || base.item,
    brand: product?.brand || base.brand || '',
    category: product?.category || base.category || '',
    form: product?.form || base.form || '',
  };
  const applied = applyParsedAmountToItem(mergedForApply, parsed, { dishCatalog, transcript: text });
  if (parsed.unit === 'grams' || parsed.unit === 'ml') {
    const containerUnit = getPackagedWeightContainerUnit(mergedForApply, parsed.unit);
    if (containerUnit) {
      const packSize = Math.max(1, Math.min(2000, Math.round(parsed.amount)));
      return {
        parsed,
        item: {
          ...base,
          unit: containerUnit,
          quantity: 1,
          count: 1,
          packGrams: packSize,
          gramsPerPiece: packSize,
          grams: packSize,
        },
      };
    }
  }
  const nextQty = applied.quantity;
  const nextUnit = parsed.unit ? applied.unit : (base.unit || product?.unit || applied.unit);
  const isCountable = nextUnit === 'pieces' || nextUnit === 'slice';

  return {
    parsed,
    item: {
      ...base,
      unit: nextUnit,
      quantity: nextQty,
      count: isCountable ? (nextQty < 1 ? 1 : Math.max(1, Math.round(nextQty))) : (nextQty || 1),
    },
  };
}

/**
 * Check whether user words (in English, Hinglish, or Devanagari) name a known packaged brand.
 * @param {string} text
 * @returns {boolean}
 */
export function hasBrandInText(text) {
  const norm = normalizeBrandKey(normalizeDevanagariBrands(text));
  if (!norm) return false;
  for (const term of ALL_BRAND_TERMS_SORTED) {
    const nt = normalizeBrandKey(term);
    if (!nt || nt.length < 3) continue;
    const re = buildFoodTermPattern(nt);
    if (re.test(norm)) return true;
  }
  return false;
}

/**
 * Re-export Devanagari brand+digit normalizer for shared server/client helpers.
 */
export { normalizeDevanagariBrands };

// Strict non-food words/context tokens that must NEVER become food lines
const NON_FOOD_CONTEXT_WORDS = new Set([
  // Social / people
  'friend', 'friends', 'roommate', 'roommates', 'flatmate', 'flatmates', 'family',
  'mom', 'mum', 'mother', 'dad', 'father', 'sister', 'brother', 'bhai', 'bro',
  'dost', 'dosto', 'doston', 'guy', 'guys', 'everyone', 'colleague', 'colleagues',
  'team', 'partner', 'girlfriend', 'boyfriend', 'wife', 'husband', 'alone', 'myself',
  'someone', 'others', 'people', 'classmate', 'classmates', 'batchmate', 'hostelmates',
  // Places
  'mess', 'hostel', 'canteen', 'home', 'room', 'office', 'college', 'campus', 'school',
  'class', 'classroom', 'gym', 'library', 'cafeteria', 'cafe', 'restaurant', 'outside',
  'desk', 'bed', 'car', 'train', 'bus', 'flight', 'kitchen', 'table', 'hall', 'pg',
  'place', 'shop', 'store', 'stall', 'market', 'dhaba', 'park', 'ground', 'outing', 'bakery',
  // Time / occasion / meal labels / states
  'night', 'morning', 'afternoon', 'evening', 'midnight', 'noon', 'tonight', 'today',
  'yesterday', 'tomorrow', 'now', 'later', 'earlier', 'recently', 'just', 'still',
  'breakfast', 'lunch', 'dinner', 'snacks', 'snack', 'brunch', 'meal', 'meals',
  'workout', 'exercise', 'training', 'run', 'walk', 'exam', 'exams', 'study', 'studying',
  'work', 'working', 'meeting', 'movie', 'match', 'game', 'party', 'trip', 'break',
  'hunger', 'hungry', 'full', 'tired', 'late', 'early', 'fast', 'quick', 'heavy', 'light',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'aaj', 'kal', 'parso', 'raat', 'subah', 'shaam', 'dopahar', 'nashta',
  // Filler / verbs / pronouns / prepositions
  'i', 'me', 'my', 'mine', 'we', 'our', 'you', 'your', 'he', 'she', 'it', 'they', 'them',
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'some', 'any', 'more', 'less',
  'extra', 'little', 'bit', 'much', 'many', 'very', 'too', 'also', 'only', 'just',
  'nothing', 'else', 'all', 'both', 'here', 'there', 'again', 'maybe', 'please',
  'had', 'have', 'having', 'ate', 'eat', 'eaten', 'eating', 'took', 'take', 'taken',
  'drank', 'drink', 'drunk', 'drinking', 'ordered', 'order', 'log', 'add', 'added',
  'logged', 'made', 'make', 'cooked', 'got', 'get', 'bought', 'buy', 'gave', 'shared',
  'finished', 'started', 'skipped', 'forgot', 'remember', 'want', 'wanted', 'need',
  'maine', 'mene', 'khaya', 'khayi', 'khaye', 'piya', 'piyi', 'pi', 'liya', 'li', 'kar',
  'diya', 'jod', 'baje', 'mein', 'me', 'par', 'pe', 'se', 'ko', 'ke', 'ka', 'ki', 'hai', 'tha',
  'in', 'on', 'at', 'by', 'for', 'from', 'to', 'of', 'into', 'onto', 'over', 'under',
  'before', 'after', 'during', 'around', 'near', 'about', 'while', 'when', 'because',
  'water', 'paani', 'pani',
]);

const NON_FOOD_TAIL_PREPOSITIONS_RE =
  /\s+\b(?:in\s+(?:the|my|our)?|at\s+(?:the|my|our)?|from\s+(?:the|my|our)?\s*(?:bakery|shop|store|canteen|mess|hostel|home|market|stall|dhaba|cafe|restaurant|outside)|before|after|during|around|near|while|outside|with\s+(?:my|our)?\s*(?:friend|friends|roommate|roommates|family|mom|dad|bhai|bro|dost|dosto|guys|everyone|colleague|colleagues|team|partner|girlfriend|boyfriend)|for\s+(?:breakfast|lunch|dinner|snacks?|brunch|meal)|on\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|tonight|today|yesterday|tomorrow|this\s+(?:morning|afternoon|evening|night)|at\s+night)\b[\s\S]*$/i;

const LEADING_NON_FOOD_VERB_RE =
  /^(?:(?:i|we|maine|mene|just|also|then|hey|ok|okay|please|pls|मैंने|हमने)\s+)*(?:(?:had|ate|eat|eaten|took|take|drank|drink|ordered|log|add|made|cooked|got|shared|finished|have|having)\s+)*(?:(?:my|our|the|some|for\s+(?:breakfast|lunch|dinner|snacks?))\s+)*/i;

const TRAILING_VERB_RE =
  /\s+(?:khaya|khayi|khaye|piya|piyi|pi|liya|li|banaya|banayi|mangaya|mangayi|kar\s+do|add\s+kar\s+do|jod\s+do|log\s+kar\s+do|खाया|खाई|खाए|पिया|पी|लिया|ली|बनाया|बनाई|था|थी|थे|है)\s*$/i;

function isNonFoodPhrase(rawPhrase) {
  const cleaned = String(rawPhrase || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F\s-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return true;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  return words.every((w) => NON_FOOD_CONTEXT_WORDS.has(w) || /^\d+(?:\.\d+)?$/.test(w));
}

/**
 * Extract genuine food mentions (with parsed amount & unit) from user text,
 * strictly stripping social, location, time, and filler phrases like
 * "with friends", "in the mess", "at night", "after gym".
 *
 * @param {string} transcript
 * @param {{ dishCatalog?: object }} [options]
 * @returns {Array<{ rawText: string, name: string, amount: number | null, unit: string | null, explicit: boolean, knownFood: boolean }>}
 */
export function extractMentionedFoodsFromText(transcript, { dishCatalog = null } = {}) {
  if (typeof transcript !== 'string' || !transcript.trim()) return [];
  const clauses = splitIntoClauses(transcript);
  if (clauses.length === 0) return [];

  const results = [];
  const seenKeys = new Set();

  const knownTerms = new Set(ALL_KNOWN_FOOD_TERMS);
  if (dishCatalog?.rows) {
    for (const row of dishCatalog.rows) {
      if (row?.dish) knownTerms.add(String(row.dish).toLowerCase());
      for (const a of row?.otherNames || []) {
        if (String(a || '').trim().length >= 2) knownTerms.add(String(a).toLowerCase());
      }
    }
  }
  const sortedTerms = [...knownTerms]
    .filter((t) => t && (t.length >= 3 || /[\u0900-\u097F]/.test(t)))
    .sort((a, b) => b.length - a.length);

  for (const rawClause of clauses) {
    // Remove trailing non-food context tails ("in the mess at night", "after gym", etc.)
    let clause = rawClause
      .replace(NON_FOOD_TAIL_PREPOSITIONS_RE, ' ')
      .replace(TRAILING_VERB_RE, ' ')
      .replace(LEADING_NON_FOOD_VERB_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!clause || isNonFoodPhrase(clause)) continue;

    // Strip leading prepositional non-food wrapper (e.g. "in the mess", "at night", "after gym")
    if (/^(?:in|at|on|before|after|during|around|near|by|while|for)\b/i.test(clause)) {
      continue;
    }

    const protectedSpans = computeProtectedSpans(clause);
    const tokens = extractAmountTokens(clause, protectedSpans);

    // Find all non-overlapping known food/brand terms inside this clause
    const hits = [];
    const usedRanges = [];
    const overlaps = (s, e) => usedRanges.some(([us, ue]) => s < ue && e > us);

    for (const term of sortedTerms) {
      if (NON_FOOD_CONTEXT_WORDS.has(term)) continue;
      const re = buildFoodTermPattern(term);
      let m;
      while ((m = re.exec(clause)) !== null) {
        const start = m.index + m[1].length;
        const end = start + m[2].length;
        if (overlaps(start, end)) continue;
        usedRanges.push([start, end]);
        hits.push({ term, start, end });
      }
    }

    hits.sort((a, b) => a.start - b.start);

    if (hits.length > 0) {
      // Collapse adjacent brand + food noun (e.g. "parle g" + "biscuit") into one mention
      const merged = [];
      for (const h of hits) {
        const prev = merged[merged.length - 1];
        if (
          prev &&
          (BRAND_TERM_SET.has(prev.term) || BRAND_TERM_SET.has(normalizeBrandKey(prev.term))) &&
          isOnlyBrandOrModifierGap(clause.slice(prev.end, h.start))
        ) {
          prev.end = h.end;
          prev.term = clause.slice(prev.start, prev.end).trim();
          continue;
        }
        merged.push({ ...h });
      }

      for (let hi = 0; hi < merged.length; hi += 1) {
        const h = merged[hi];
        const prevEnd = hi > 0 ? merged[hi - 1].end : 0;
        let bound = null;
        for (let ti = tokens.length - 1; ti >= 0; ti -= 1) {
          const tok = tokens[ti];
          if (tok.used || tok.end > h.start || tok.start < prevEnd) continue;
          if (isGapAllowedForPrefix(clause, tok.end, h.start, tok, protectedSpans)) {
            bound = tok;
            break;
          }
        }
        if (bound) bound.used = true;
        const key = normalizeBrandKey(h.term);
        if (!key || NON_FOOD_CONTEXT_WORDS.has(key) || seenKeys.has(key)) continue;
        seenKeys.add(key);

        let unit = bound?.unit || null;
        if (bound && !unit) {
          const trail = matchesUnitRightAfter(clause, h.end);
          if (trail?.rawUnit) unit = finalizeUnitAndAmount(bound.amount, trail.rawUnit).unit;
        }

        results.push({
          rawText: clause,
          name: h.term,
          amount: bound ? bound.amount : null,
          unit,
          explicit: Boolean(bound),
          knownFood: true,
        });
      }
      continue;
    }

    // Unknown food phrase ONLY if it has an explicit leading amount/unit and is not a non-food word
    const leadTok = tokens.find((t) => !t.isMultiplierSuffix && !t.restricted);
    if (leadTok) {
      const nounPart = clause
        .slice(leadTok.end)
        .replace(TRAILING_VERB_RE, ' ')
        .replace(/^(?:of|ka|ki|ke)\s+/i, '')
        .replace(/[^a-zA-Z0-9\u0900-\u097F\s-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (nounPart && nounPart.length >= 2 && !isNonFoodPhrase(nounPart)) {
        const key = normalizeBrandKey(nounPart);
        if (key && !seenKeys.has(key)) {
          seenKeys.add(key);
          results.push({
            rawText: clause,
            name: nounPart,
            amount: leadTok.amount,
            unit: leadTok.unit || null,
            explicit: true,
            knownFood: false,
          });
        }
      }
    }
  }

  return results;
}

/**
 * Determine whether a food mention extracted from user text matches an already-logged
 * item across English, Hinglish, Devanagari, brand apostrophe/& variants, and dish aliases.
 * @param {string} mentionName
 * @param {object} existingItem
 * @param {{ dishCatalog?: object }} [options]
 * @returns {boolean}
 */
export function doesMentionMatchItem(mentionName, existingItem, { dishCatalog = null } = {}) {
  const rawMention = String(mentionName || '').trim();
  if (!rawMention) return true;
  if (!existingItem || typeof existingItem !== 'object') return false;

  const normText = (s) => normalizeBrandKey(normalizeDevanagariBrands(String(s || '')));
  const mRawLow = rawMention.toLowerCase();
  const mNorm = normText(rawMention);
  const itemNames = [existingItem.item, existingItem.dish, existingItem.name, existingItem.brand]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  if (itemNames.length === 0) return false;

  // 1. Direct / normalized substring match
  for (const cand of itemNames) {
    const cRawLow = cand.toLowerCase();
    const cNorm = normText(cand);
    if (cRawLow.includes(mRawLow) || mRawLow.includes(cRawLow)) return true;
    if (mNorm && cNorm && (cNorm.includes(mNorm) || mNorm.includes(cNorm))) return true;
  }

  // 2. Shared dish-table spec match
  const mSpec = dishCatalog?.findExact?.(rawMention) ?? findDishSpec(rawMention) ?? matchDish(rawMention);
  for (const cand of itemNames) {
    const iSpec = dishCatalog?.findExact?.(cand) ?? findDishSpec(cand) ?? matchDish(cand);
    if (mSpec && iSpec && mSpec.dish.toLowerCase() === iSpec.dish.toLowerCase()) return true;
    if (mSpec && normText(cand).includes(normText(mSpec.dish))) return true;
    if (iSpec && mNorm && mNorm.includes(normText(iSpec.dish))) return true;
  }

  // 3. Shared EXTRA_FOOD_ALIASES group (covers Devanagari 'इडली'<->'Idli', 'सांभर'<->'Sambar', 'रोटी'<->'Chapati', etc.)
  const matchesAliasList = (raw, norm, aliases) =>
    aliases.some((al) => {
      const alLow = al.toLowerCase();
      const alNorm = normText(al);
      return raw === alLow || raw.includes(alLow) || (alNorm && alNorm.length >= 2 && (norm === alNorm || buildFoodTermPattern(alNorm).test(norm)));
    });
  for (const [key, aliases] of Object.entries(EXTRA_FOOD_ALIASES)) {
    const all = [key, ...aliases];
    if (!matchesAliasList(mRawLow, mNorm, all)) continue;
    for (const cand of itemNames) {
      if (matchesAliasList(cand.toLowerCase(), normText(cand), all)) return true;
    }
  }

  // 4. Shared BRAND_ALIAS_GROUPS match (covers "Lay's"<->"lays", "Hide & Seek"<->"hide and seek", "Parle-G"<->"parle g")
  for (const group of BRAND_ALIAS_GROUPS) {
    const mHit = group.terms.some((t) => {
      const nt = normalizeBrandKey(t);
      return nt && nt.length >= 2 && buildFoodTermPattern(nt).test(mNorm);
    });
    if (!mHit) continue;
    for (const cand of itemNames) {
      const cNorm = normText(cand);
      if (group.terms.some((t) => {
        const nt = normalizeBrandKey(t);
        return nt && nt.length >= 2 && buildFoodTermPattern(nt).test(cNorm);
      })) {
        return true;
      }
    }
  }

  // 5. Significant singularized word-stem overlap (e.g. "hide and seek cookies" <-> "Hide & Seek")
  const stem = (w) => w.replace(/(?:ies)$/, 'y').replace(/(?:es|s)$/, '');
  const mWords = mNorm
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !GENERIC_SKIP_WORDS.has(w) && !NON_FOOD_CONTEXT_WORDS.has(w))
    .map(stem);
  if (mWords.length > 0) {
    const cWords = new Set();
    for (const cand of itemNames) {
      for (const w of normText(cand).split(/\s+/)) {
        if (w.length >= 3 && !GENERIC_SKIP_WORDS.has(w)) {
          cWords.add(w);
          cWords.add(stem(w));
        }
      }
    }
    if (mWords.some((mw) => cWords.has(mw))) return true;
  }

  return false;
}

const PRICE_TAG_REJECT_RE =
  /\b(order|swiggy|zomato|ubereats|deliver|delivery|mangwa|mangwao|buy\s+me|send\s+money|pay\s+(?:via|with|for|me)?|upi|refund|checkout|wallet|bank|add\s+.+\s+to\s+canteen|canteen\s+at|under\s+(?:₹|rs\.?|\d+)|within\s+(?:₹|rs\.?|\d+)|budget|price\s+of|kitne\s+ka\s+hai|how\s+much\s+does|cost)\b/i;

const PRICE_TAG_STRIP_RE =
  /(?:(?:₹|rs\.?\s*)\d+(?:\.\d+)?\s*(?:wala|wali|wale|ka|ki|ke|वाला|वाली|वाले)?|\b\d+(?:\.\d+)?\s*(?:rupay|rupaye|rupee|rupees|rs\.?|रुपये|रुपए|रूपये|रुपया)\s*(?:wala|wali|wale|ka|ki|ke|वाला|वाली|वाले)?|\b(?:5|10|20)\s*(?:wala|wali|wale|वाला|वाली|वाले)\b)/gi;

const PRICE_TAG_FOOD_CAT_RE =
  /\b(chips?|crisps?|wafers?|biscuits?|cookies?|biskut|biskit|namkeen|bhujia|bhujiya|mixture|sev|chivda|maggi|noodles?|chocolate|cold\s*drink|soft\s*drink|soda|cola|juice|kurkure|lays|lay'?s|bingo|balaji|parle[\s-]*g|parle|oreo|good\s*day|marie|bourbon|hide\s*(?:&|and)\s*seek|kit[\s-]*kat|dairy\s*milk|5\s*star|munch|perk|snickers|haldiram|bikaji|bikano|coke|pepsi|sprite|thums?\s*up|frooti|maaza)\b/i;

/**
 * Detect Indian price-tag food phrases like "10 rupay wala lays", "₹20 wala kurkure",
 * "5 rs ka parle g", "10 rupay wala bhujia" as food that was eaten (Item 5).
 * Strictly rejects genuine ordering, delivery, payment, budget, and canteen-add commands.
 *
 * @param {string} transcript
 * @param {{ dishCatalog?: object }} [options]
 * @returns {{ matched: false } | { matched: true, priceRupees: number, foodQuery: string, brand: string, kind: string, form: string, category: string, unit: string, packGrams: number }}
 */
export function parsePriceTagEatenFood(transcript, { dishCatalog = null } = {}) {
  const raw = String(transcript ?? '').trim();
  if (!raw || PRICE_TAG_REJECT_RE.test(raw)) {
    return { matched: false };
  }
  const normalized = normalizeDevanagariBrands(raw);
  const priceRupees = parsePricePackRupees(normalized);
  if (priceRupees === null) {
    return { matched: false };
  }

  const stripped = normalized
    .replace(PRICE_TAG_STRIP_RE, ' ')
    .replace(/^(?:(?:i|we|maine|mene|just|also)\s+)*(?:(?:had|ate|eat|took|drank|log|add)\s+)*/i, '')
    .replace(TRAILING_VERB_RE, ' ')
    .replace(/\b(?:packet|pack|ka|ki|ke|wala|wali|wale|of|a|an|the|ek)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stripped) return { matched: false };

  const mentioned = extractMentionedFoodsFromText(stripped, { dishCatalog });
  const brandDetected = hasBrandInText(stripped);
  const spec = dishCatalog?.findExact?.(stripped) ?? findDishSpec(stripped);
  const hasFoodMatch =
    mentioned.some((m) => m.knownFood) ||
    brandDetected ||
    Boolean(spec) ||
    PRICE_TAG_FOOD_CAT_RE.test(stripped);

  if (!hasFoodMatch) {
    return { matched: false };
  }

  const rawQuery = mentioned.find((m) => m.knownFood)?.name || stripped;
  const cleanQuery = rawQuery.replace(/\s+/g, ' ').trim();
  const kind = classifyPackagedKind(cleanQuery);
  const isDrink = kind === 'cold_drink' || kind === 'juice' || kind === 'energy_drink' || kind === 'milk';
  const unit = kind === 'chocolate' || kind === 'protein_bar'
    ? 'bar'
    : isDrink
      ? 'bottle'
      : 'packet';
  const form = isDrink ? 'drink' : 'packaged';
  const category = kind || 'snacks';
  const packGrams = getUsualPackSize(cleanQuery, { unit, priceRupees }) ?? 50;
  const prettyQuery = cleanQuery
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

  return {
    matched: true,
    priceRupees,
    foodQuery: prettyQuery,
    brand: brandDetected ? prettyQuery : '',
    kind,
    form,
    category,
    unit,
    packGrams,
  };
}

