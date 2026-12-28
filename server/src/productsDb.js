/**
 * Read-only local SQLite packaged-food database backed by data/products.sqlite.gz.
 * Uses Node 22 built-in `node:sqlite` (DatabaseSync, readOnly: true) and FTS5 prefix search.
 * Never modifies data/products.sqlite.gz. Degrades gracefully when the file is missing.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { CANONICAL_ALLERGENS } from './dishes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PRODUCTS_GZ_PATH = path.resolve(__dirname, '../../data/products.sqlite.gz');

const CANONICAL_ALLERGEN_SET = new Set(CANONICAL_ALLERGENS);

/**
 * Mapping from Open Food Facts allergen tags to Plate Copilot canonical allergen IDs.
 * Mirrors scripts/products/build.py.
 */
export const ALLERGEN_TAG_MAP = Object.freeze({
  'en:milk': 'milk',
  'en:eggs': 'egg',
  'en:peanuts': 'peanut',
  'en:nuts': 'tree_nuts',
  'en:gluten': 'wheat',
  'en:wheat': 'wheat',
  'en:soybeans': 'soya',
  'en:fish': 'fish',
  'en:crustaceans': 'shellfish',
  'en:molluscs': 'shellfish',
  'en:sesame-seeds': 'sesame',
  'en:mustard': 'mustard',
});

const VALID_BARCODE_LENGTHS = new Set([8, 12, 13, 14]);
const DIGITS_ONLY_RE = /^\d+$/;

function round1(value) {
  return Math.round(value * 10) / 10;
}

/**
 * Strips whitespace/dashes from a barcode input without accepting letters.
 * Returns digits-only string or empty string if invalid characters are present.
 * @param {unknown} rawCode
 * @returns {string}
 */
export function normalizeBarcode(rawCode) {
  if (typeof rawCode !== 'string' && typeof rawCode !== 'number') {
    return '';
  }
  const stripped = String(rawCode).trim().replace(/[\s-]+/g, '');
  if (!stripped || !DIGITS_ONLY_RE.test(stripped)) {
    return '';
  }
  return stripped;
}

/**
 * Strict GS1 Mod-10 check digit validation for EAN-8, UPC-A (12), EAN-13, and GTIN-14 codes.
 * @param {unknown} rawCode
 * @returns {boolean}
 */
export function validateBarcodeCheckDigit(rawCode) {
  const code = normalizeBarcode(rawCode);
  if (!VALID_BARCODE_LENGTHS.has(code.length)) {
    return false;
  }
  // Reject all-zero placeholder barcodes.
  if (/^0+$/.test(code)) {
    return false;
  }
  let sum = 0;
  let weight = 3;
  for (let i = code.length - 2; i >= 0; i -= 1) {
    sum += Number(code[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  const expected = (10 - (sum % 10)) % 10;
  const actual = Number(code[code.length - 1]);
  return expected === actual;
}

/**
 * Generates normalized candidate representations for exact barcode lookup
 * across EAN-8, UPC-A (12), EAN-13, and GTIN-14 encodings.
 * @param {string} code
 * @returns {string[]}
 */
export function barcodeLookupCandidates(code) {
  const normalized = normalizeBarcode(code);
  if (!normalized) return [];
  const seen = new Set();
  const list = [];
  const add = (val) => {
    if (val && !seen.has(val)) {
      seen.add(val);
      list.push(val);
    }
  };
  add(normalized);
  if (normalized.length === 12) {
    add(`0${normalized}`); // UPC-A -> EAN-13
    add(`00${normalized}`); // UPC-A -> GTIN-14
  } else if (normalized.length === 13) {
    add(`0${normalized}`); // EAN-13 -> GTIN-14
    if (normalized.startsWith('0')) {
      add(normalized.slice(1)); // EAN-13 -> UPC-A
    }
  } else if (normalized.length === 14) {
    if (normalized.startsWith('0')) {
      add(normalized.slice(1)); // GTIN-14 -> EAN-13
    }
    if (normalized.startsWith('00')) {
      add(normalized.slice(2)); // GTIN-14 -> UPC-A
    }
  } else if (normalized.length === 8) {
    add(`00000${normalized}`); // EAN-8 -> EAN-13 zero-padded
  }
  return list;
}

const KNOWN_CASE_FIXES = [
  [/\bparle\s*[- ]?\s*g\b/gi, 'Parle-G'],
  [/\bparle\b/gi, 'Parle'],
  [/\bhide\s*&\s*seek\b/gi, 'Hide & Seek'],
  [/\bgood\s*day\b/gi, 'Good Day'],
  [/\bbournvita\b/gi, 'Bournvita'],
  [/\bbourbon\b/gi, 'Bourbon'],
  [/\bmaggi\b/gi, 'Maggi'],
  [/\boreo\b/gi, 'Oreo'],
  [/\bkurkure\b/gi, 'Kurkure'],
  [/\bbhujia\b/gi, 'Bhujia'],
  [/\blays\b/gi, "Lay's"],
  [/\blay's\b/gi, "Lay's"],
  [/\bhaldiram'?s?\b/gi, "Haldiram's"],
  [/\bthums\s*up\b/gi, 'Thums Up'],
  [/\bcoca\s*[- ]?\s*cola\b/gi, 'Coca-Cola'],
  [/\bdairy\s*milk\b/gi, 'Dairy Milk'],
  [/\bkit\s*kat\b/gi, 'KitKat'],
  [/\bamul\b/gi, 'Amul'],
  [/\bbritannia\b/gi, 'Britannia'],
  [/\bsunfeast\b/gi, 'Sunfeast'],
  [/\bdark\s*fantasy\b/gi, 'Dark Fantasy'],
  [/\bmarie\s*gold\b/gi, 'Marie Gold'],
  [/\b50\s*[- ]?\s*50\b/gi, '50-50'],
];

const SMALL_WORDS = new Set(['of', 'and', 'with', 'in', 'or', 'the', 'for', 'a', 'an', 'to']);

function titleCaseToken(word, index) {
  if (!word) return '';
  const lower = word.toLowerCase();
  if (index > 0 && SMALL_WORDS.has(lower)) {
    return lower;
  }
  if (/^\d/.test(word)) {
    return word;
  }
  // Preserve short ALL-CAPS acronyms (e.g. "RS", "MRP", "IPL") only if <= 3 chars and not common words.
  if (word.length <= 3 && word === word.toUpperCase() && /^[A-Z]{2,3}$/.test(word)) {
    return word;
  }
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Cleans messy shopper-typed product names such as "Parle Hide &seek 200g(30)".
 * @param {unknown} rawName
 * @param {unknown} [rawBrand]
 * @returns {string}
 */
export function cleanDisplayName(rawName, rawBrand = '') {
  if (typeof rawName !== 'string') {
    return typeof rawBrand === 'string' ? rawBrand.trim() : '';
  }
  let name = rawName
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s*&\s*/g, ' & ')
    // Remove trailing pack/piece count annotations like "(30)" or "(pack of 4)"
    .replace(/\s*\(\s*(?:pack\s+of\s+)?\d+(?:\.\d+)?\s*(?:g|gm|gms|grams?|kg|ml|l|pcs?|pieces?|biscuits?|cookies?|packs?|sachets?|units?)?\s*\)\s*$/i, '')
    .replace(/\s*\(\s*\d+\s*\)\s*$/g, '')
    // Remove trailing price tags like "Rs 10", "₹5"
    .replace(/\s*(?:₹|rs\.?)\s*\d+(?:\.\d+)?\s*$/i, '')
    // Remove standalone trailing weights like "200g", "70 gm", "1.5 L", "500 ml"
    .replace(/(?:[-–,/]|\s)+\d+(?:[.,]\d+)?\s*(?:g|gm|gms|grams?|kg|ml|l|litres?|liters?)\s*$/i, '')
    // Remove mid-string pack weight right before parenthesis or slash
    .replace(/\s+\d+(?:[.,]\d+)?\s*(?:g|gm|gms|grams?|kg|ml|l)\b(?=\s|$)/gi, '')
    .replace(/^[-–,/:\s]+|[-–,/:\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!name) {
    name = typeof rawBrand === 'string' ? rawBrand.trim() : '';
  }
  if (!name) return '';

  // Fix casing when shopper typed ALL CAPS or all lowercase.
  const letters = name.replace(/[^a-zA-Z]/g, '');
  const isAllLower = letters.length >= 3 && letters === letters.toLowerCase();
  const isAllUpper = letters.length >= 4 && letters === letters.toUpperCase();
  if (isAllLower || isAllUpper) {
    name = name
      .split(' ')
      .map((part, idx) =>
        part
          .split('-')
          .map((sub, sIdx) => titleCaseToken(sub, idx === 0 && sIdx === 0 ? 0 : idx + sIdx))
          .join('-')
      )
      .join(' ');
  } else {
    // Fix glued "&seek" -> "& Seek"
    name = name.replace(/\s&\s([a-z])/g, (_, ch) => ` & ${ch.toUpperCase()}`);
  }

  for (const [pattern, replacement] of KNOWN_CASE_FIXES) {
    name = name.replace(pattern, replacement);
  }

  return name.replace(/\s+/g, ' ').trim();
}

/**
 * Cleans brand strings and removes duplicated brand lists.
 * @param {unknown} rawBrand
 * @returns {string}
 */
export function cleanBrandName(rawBrand) {
  if (typeof rawBrand !== 'string') return '';
  let brand = rawBrand
    .split(',')[0]
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!brand) return '';
  const letters = brand.replace(/[^a-zA-Z]/g, '');
  if (letters.length >= 3 && (letters === letters.toLowerCase() || letters === letters.toUpperCase())) {
    brand = brand
      .split(' ')
      .map((part, idx) => titleCaseToken(part, idx))
      .join(' ');
  }
  for (const [pattern, replacement] of KNOWN_CASE_FIXES) {
    brand = brand.replace(pattern, replacement);
  }
  return brand;
}

/**
 * Builds a concise displayName suitable for tight mobile rows.
 * @param {string} cleanedName
 * @param {string} cleanedBrand
 * @returns {string}
 */
export function buildShortDisplayName(cleanedName, cleanedBrand) {
  const name = cleanedName || cleanedBrand || 'Food item';
  if (cleanedBrand) {
    const lowerName = name.toLowerCase();
    const lowerBrand = cleanedBrand.toLowerCase();
    if (!lowerName.includes(lowerBrand) && name.length + cleanedBrand.length <= 36) {
      return `${cleanedBrand} ${name}`;
    }
  }
  return name.length > 42 ? `${name.slice(0, 39).trim()}...` : name;
}

/**
 * Parses pipe-delimited canonical allergen IDs from SQLite `products.allergens`.
 * Empty string always means unknown (allergensKnown: false), never "none".
 * @param {unknown} rawAllergens
 * @returns {{ allergens: string[], allergensKnown: boolean }}
 */
export function parseStoredAllergens(rawAllergens) {
  if (typeof rawAllergens !== 'string' || !rawAllergens.trim()) {
    return { allergens: [], allergensKnown: false };
  }
  const seen = new Set();
  const allergens = [];
  for (const token of rawAllergens.split('|')) {
    const id = token.trim().toLowerCase();
    if (CANONICAL_ALLERGEN_SET.has(id) && !seen.has(id)) {
      seen.add(id);
      allergens.push(id);
    }
  }
  return {
    allergens,
    allergensKnown: allergens.length > 0,
  };
}

/**
 * Infers natural unit, gramsPerUnit, and primary packGrams for a packaged product row.
 * @param {{ name?: string, brand?: string, category?: string, pack_g?: number | null, piece_g?: number | null }} row
 * @returns {{ unit: 'pieces'|'packet'|'bottle'|'can'|'cup'|'slice'|'scoop'|'bar'|'bowl'|'katori', gramsPerUnit: number, packGrams: number | null }}
 */
export function inferUnitAndGrams(row) {
  const text = `${row.name || ''} ${row.brand || ''} ${row.category || ''}`.toLowerCase();
  const rawPack = Number(row.pack_g);
  const rawPiece = Number(row.piece_g);
  const packGrams = Number.isFinite(rawPack) && rawPack >= 0.5 && rawPack <= 5000 ? round1(rawPack) : null;
  const pieceGrams = Number.isFinite(rawPiece) && rawPiece >= 0.5 && rawPiece <= 500 ? round1(rawPiece) : null;

  // Maggi / instant noodles packets: dry packet defaults to 70 g per brief item 8.
  if (/\b(maggi|yippee|top ramen|knorr soupy|instant noodles?|ramen)\b/.test(text)) {
    if (/\b(cup|cuppa)\b/.test(text)) {
      const g = packGrams && packGrams >= 30 && packGrams <= 150 ? packGrams : 70;
      return { unit: 'cup', gramsPerUnit: g, packGrams: packGrams ?? g };
    }
    const g = packGrams && packGrams >= 35 && packGrams <= 140 ? packGrams : 70;
    return { unit: 'packet', gramsPerUnit: g, packGrams: packGrams ?? 70 };
  }

  // Canned drinks
  if (/\b(can|canned)\b/.test(text) && /\b(drink|cola|coke|pepsi|soda|juice|beer|beverage|sparkling|energy)\b/.test(text)) {
    const g = packGrams && packGrams >= 150 && packGrams <= 550 ? packGrams : 330;
    return { unit: 'can', gramsPerUnit: g, packGrams: packGrams ?? g };
  }

  // Bottled / liquid drinks
  if (/\b(cola|coke|pepsi|sprite|fanta|mirinda|thums up|limca|maaza|frooti|mountain dew|sting|cold drink|soft drink|soda|beverage|juice|drink|lassi|chaas|buttermilk|milkshake|shake|water|energy drink|appy fizz)\b/.test(text)
    && !/\b(powder|mix|bar|biscuit|cookie|cake|candy|chocolate)\b/.test(text)) {
    const g = packGrams && packGrams >= 100 && packGrams <= 2500 ? packGrams : 250;
    return { unit: 'bottle', gramsPerUnit: g, packGrams: packGrams ?? g };
  }

  // Milk packets / tetra packs
  if (/\b(milk|taaza|doodh|dudh)\b/.test(text) && /\b(toned|full cream|skimmed|tetra|packet|pack|dairy|amul|nandini|mother dairy)\b/.test(text)
    && !/\b(chocolate|dairy milk|biscuit|cookie|cake|bar|powder|condensed|ice cream|milkshake|bread)\b/.test(text)) {
    const g = packGrams && packGrams >= 100 && packGrams <= 2000 ? packGrams : 250;
    return { unit: 'packet', gramsPerUnit: g, packGrams: packGrams ?? g };
  }

  // Protein powder / whey
  if (/\b(whey|protein powder|mass gainer|creatine|bcaa|isolate|casein)\b/.test(text)) {
    const g = pieceGrams && pieceGrams >= 5 && pieceGrams <= 100 ? pieceGrams : 30;
    return { unit: 'scoop', gramsPerUnit: g, packGrams };
  }

  // Biscuits / cookies / rusks / wafers
  if (/\b(biscuit|biscuits|cookie|cookies|rusk|rusks|cracker|crackers|wafer|wafers|parle[- ]?g|oreo|bourbon|marie|good\s*day|hide\s*&\s*seek|monaco|krackjack|jim\s*jam|dark\s*fantasy|unibic|digestive|glucose|gluco)\b/.test(text)) {
    if (pieceGrams && pieceGrams >= 2 && pieceGrams <= 50) {
      return { unit: 'pieces', gramsPerUnit: pieceGrams, packGrams };
    }
    if (/\bparle[- ]?g\b/.test(text)) return { unit: 'pieces', gramsPerUnit: 5.5, packGrams };
    if (/\boreo\b/.test(text)) return { unit: 'pieces', gramsPerUnit: 11, packGrams };
    if (/\bbourbon\b/.test(text)) return { unit: 'pieces', gramsPerUnit: 12, packGrams };
    if (/\bgood\s*day\b/.test(text)) return { unit: 'pieces', gramsPerUnit: 10, packGrams };
    if (/\bmarie\b/.test(text)) return { unit: 'pieces', gramsPerUnit: 6, packGrams };
    if (/\bhide\s*&\s*seek\b/.test(text)) return { unit: 'pieces', gramsPerUnit: 8, packGrams };
    if (/\brusk\b/.test(text)) return { unit: 'pieces', gramsPerUnit: 15, packGrams };
    return { unit: 'pieces', gramsPerUnit: 10, packGrams };
  }

  // Bread slices
  if (/\b(bread|toast|pav|bun)\b/.test(text) && !/\b(spread|jam|butter|pakora|crumb|crumbs|stick|rusk|roll)\b/.test(text)) {
    const g = pieceGrams && pieceGrams >= 15 && pieceGrams <= 80 ? pieceGrams : 35;
    return { unit: 'slice', gramsPerUnit: g, packGrams };
  }

  // Chocolate / protein / chikki bars
  if (/\b(bar|bars|chocolate|dairy milk|kitkat|snickers|5\s*star|munch|perk|fuse|milkybar|bournville|chikki|granola bar|protein bar|energy bar)\b/.test(text)
    && !/\b(powder|spread|syrup|sauce|drink|milk|shake|ice cream|cake|cookie|biscuit)\b/.test(text)) {
    if (pieceGrams && pieceGrams >= 8 && pieceGrams <= 120) {
      return { unit: 'bar', gramsPerUnit: pieceGrams, packGrams };
    }
    if (packGrams && packGrams >= 10 && packGrams <= 120) {
      return { unit: 'bar', gramsPerUnit: packGrams, packGrams };
    }
    return { unit: 'bar', gramsPerUnit: 40, packGrams };
  }

  // Ice cream / curd / yogurt cups
  if (/\b(ice\s*cream|kulfi|yogurt|yoghurt|curd|dahi|pudding|cup\s*noodle)\b/.test(text)) {
    const g = pieceGrams && pieceGrams >= 25 && pieceGrams <= 250
      ? pieceGrams
      : packGrams && packGrams >= 40 && packGrams <= 200
        ? packGrams
        : 100;
    return { unit: 'cup', gramsPerUnit: g, packGrams };
  }

  // Chips / namkeen / bhujia / kurkure
  if (/\b(chips|crisps|kurkure|bhujia|namkeen|mixture|sev|nachos|popcorn|puff|munchies|bhujia|lay'?s|bingo|haldiram|doritos|pringles)\b/.test(text)) {
    const g = packGrams && packGrams >= 10 && packGrams <= 200 ? packGrams : 30;
    return { unit: 'packet', gramsPerUnit: g, packGrams: packGrams ?? g };
  }

  // Cake slice / pizza slice
  if (/\b(cake|pastry|brownie|pizza)\b/.test(text)) {
    const g = pieceGrams && pieceGrams >= 20 && pieceGrams <= 200 ? pieceGrams : 60;
    return { unit: 'slice', gramsPerUnit: g, packGrams };
  }

  if (pieceGrams && pieceGrams >= 1 && pieceGrams <= 250) {
    return { unit: 'pieces', gramsPerUnit: pieceGrams, packGrams };
  }
  if (packGrams) {
    const serving = packGrams <= 250 ? packGrams : 100;
    return { unit: 'packet', gramsPerUnit: serving, packGrams };
  }
  return { unit: 'pieces', gramsPerUnit: 30, packGrams: null };
}

/**
 * Converts a SQLite row into the shared ProductResult contract.
 * @param {object} row
 * @param {string | null} [barcode]
 * @returns {object}
 */
export function rowToProductResult(row, barcode = null) {
  const brand = cleanBrandName(row.brand);
  const name = cleanDisplayName(row.name, brand);
  const displayName = buildShortDisplayName(name, brand);
  const { allergens, allergensKnown } = parseStoredAllergens(row.allergens);
  const { unit, gramsPerUnit, packGrams } = inferUnitAndGrams({
    name: row.name,
    brand: row.brand,
    category: row.category,
    pack_g: row.pack_g,
    piece_g: row.piece_g,
  });

  return {
    id: `local:${row.id}`,
    name,
    brand,
    displayName,
    india: Boolean(row.india),
    per100g: {
      kcal: Math.round(Number(row.kcal) || 0),
      protein: round1(Number(row.protein) || 0),
      carbs: round1(Number(row.carbs) || 0),
      fat: round1(Number(row.fat) || 0),
    },
    unit,
    gramsPerUnit,
    packGrams,
    packSizesG: packGrams ? [packGrams] : [],
    allergens,
    allergensKnown,
    nutritionSource: 'open-food-facts',
    category: typeof row.category === 'string' ? row.category.trim() : '',
    barcode: barcode || null,
    shapeRecipe: null,
  };
}

const COMPOUND_SPLITS = [
  [/\bparleg\b/gi, 'parle g'],
  [/\bparleji\b/gi, 'parle g'],
  [/\bparlejee\b/gi, 'parle g'],
  [/\bgoodday\b/gi, 'good day'],
  [/\bhideseek\b/gi, 'hide seek'],
  [/\bdairymilk\b/gi, 'dairy milk'],
  [/\bthumsup\b/gi, 'thums up'],
  [/\bthumbsup\b/gi, 'thums up'],
  [/\bkitkat\b/gi, 'kit kat'],
  [/\bcocacola\b/gi, 'coca cola'],
  [/\bbiskut\b/gi, 'biscuit'],
  [/\bbiskit\b/gi, 'biscuit'],
  [/\bmagi\b/gi, 'maggi'],
  [/\bbhujiya\b/gi, 'bhujia'],
  [/\bcolddrink\b/gi, 'cold drink'],
  [/\bicecream\b/gi, 'ice cream'],
  [/\bdarkfantasy\b/gi, 'dark fantasy'],
  [/\bmariedgold\b/gi, 'marie gold'],
];

const QUERY_STOP_WORDS = new Set(['of', 'the', 'a', 'an', 'with', 'and', 'packet', 'pack', 'small', 'large', 'big', 'full', 'piece', 'pieces', 'pcs']);

/**
 * Normalizes a search query into FTS5-safe alphanumeric tokens.
 * @param {unknown} rawQuery
 * @returns {string[]}
 */
function tokenizeQuery(rawQuery) {
  if (typeof rawQuery !== 'string') return [];
  let text = rawQuery
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  for (const [pattern, replacement] of COMPOUND_SPLITS) {
    text = text.replace(pattern, replacement);
  }
  const rawTokens = text
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  // Strip unit filler words when other meaningful food words remain.
  const withoutStops = rawTokens.filter((t) => !QUERY_STOP_WORDS.has(t));
  const tokens = withoutStops.length > 0 ? withoutStops : rawTokens;
  return tokens.slice(0, 6);
}

/**
 * Bounded Levenshtein edit distance; returns maxDist + 1 immediately when exceeded.
 * @param {string} a
 * @param {string} b
 * @param {number} maxDist
 * @returns {number}
 */
function boundedEditDistance(a, b, maxDist) {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  let prev = new Array(lb + 1);
  let curr = new Array(lb + 1);
  for (let j = 0; j <= lb; j += 1) prev[j] = j;

  for (let i = 1; i <= la; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function escapeFtsToken(token) {
  return token.replace(/[^a-z0-9]/g, '');
}

function buildFtsMatch(tokens, operator = 'AND', usePrefix = true) {
  const parts = [];
  for (const raw of tokens) {
    const t = escapeFtsToken(raw);
    if (!t) continue;
    // FTS5 has prefix='2 3'; avoid 1-char wildcard scans which are slow.
    if (usePrefix && t.length >= 2) {
      parts.push(`${t}*`);
    } else if (t.length >= 1) {
      parts.push(t);
    }
  }
  if (parts.length === 0) return '';
  return operator === 'OR' ? parts.join(' OR ') : parts.join(' ');
}

function normalizeMergeKey(product) {
  const brandKey = (product.brand || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  let nameKey = (product.name || '')
    .toLowerCase()
    .replace(/\b(pack|pouch|sachet|family|mini|regular|large|small|value|jumbo|box|jar|tin|bottle|can)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (brandKey && nameKey.startsWith(`${brandKey} `)) {
    nameKey = nameKey.slice(brandKey.length).trim();
  }
  // Remove trailing 'g' in "parle g" only when keeping identity: keep it!
  return `${brandKey}|${nameKey}`;
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Merges near-duplicate products (same brand + cleaned name) into one entry
 * with sorted distinct packSizesG and consensus median nutrition.
 * @param {Array<{ row: object, score: number }>} scored
 * @param {number} limit
 */
function mergeNearDuplicates(scored, limit) {
  const groups = new Map();
  const order = [];

  for (const entry of scored) {
    const prod = rowToProductResult(entry.row);
    const key = normalizeMergeKey(prod);
    let group = groups.get(key);
    if (!group) {
      group = {
        bestRow: entry.row,
        bestProduct: prod,
        bestScore: entry.score,
        totalScans: Number(entry.row.scans) || 0,
        anyIndia: Boolean(entry.row.india),
        packSizes: new Set(),
        kcals: [],
        proteins: [],
        carbs: [],
        fats: [],
        allergensSet: new Set(),
        allergensKnown: false,
      };
      groups.set(key, group);
      order.push(key);
    } else {
      group.totalScans += Number(entry.row.scans) || 0;
      if (entry.row.india) group.anyIndia = true;
      if (entry.score > group.bestScore) {
        group.bestScore = entry.score;
        group.bestRow = entry.row;
        group.bestProduct = prod;
      }
    }

    if (prod.packGrams && prod.packGrams >= 1 && prod.packGrams <= 5000) {
      group.packSizes.add(Math.round(prod.packGrams * 10) / 10);
    }
    group.kcals.push(prod.per100g.kcal);
    group.proteins.push(prod.per100g.protein);
    group.carbs.push(prod.per100g.carbs);
    group.fats.push(prod.per100g.fat);
    if (prod.allergensKnown) {
      group.allergensKnown = true;
      for (const a of prod.allergens) group.allergensSet.add(a);
    }
    if (!group.bestProduct.packGrams && prod.packGrams) {
      group.bestProduct.packGrams = prod.packGrams;
    }
  }

  const merged = order.map((key) => {
    const g = groups.get(key);
    const packSizesG = [...g.packSizes].sort((a, b) => a - b);
    const best = g.bestProduct;
    // Use consensus median nutrition when multiple entries agree (preferring cluster median).
    const per100g = g.kcals.length >= 2
      ? {
          kcal: Math.round(median(g.kcals)),
          protein: round1(median(g.proteins)),
          carbs: round1(median(g.carbs)),
          fat: round1(median(g.fats)),
        }
      : best.per100g;

    const allergens = g.allergensKnown
      ? CANONICAL_ALLERGENS.filter((id) => g.allergensSet.has(id))
      : [];

    const primaryPack = best.packGrams ?? (packSizesG.length > 0 ? packSizesG[0] : null);
    return {
      product: {
        ...best,
        india: g.anyIndia,
        per100g,
        packGrams: primaryPack,
        packSizesG,
        allergens,
        allergensKnown: g.allergensKnown && allergens.length > 0,
      },
      sortScore: g.bestScore,
      india: g.anyIndia ? 1 : 0,
      scans: g.totalScans,
    };
  });

  merged.sort((a, b) => {
    if (a.sortScore !== b.sortScore) return b.sortScore - a.sortScore;
    if (a.india !== b.india) return b.india - a.india;
    return b.scans - a.scans;
  });

  return merged.slice(0, limit).map((m) => m.product);
}

/**
 * Scores a candidate row against query tokens using token presence (any order),
 * prefix matches, bounded Levenshtein typo tolerance, Indian priority, and popularity.
 * Returns -1 when the candidate does not match well enough.
 */
function scoreCandidateRow(row, tokens) {
  const hayRaw = `${row.name || ''} ${row.brand || ''} ${row.category || ''}`
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const hayWords = hayRaw.replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const nameBrandRaw = `${row.name || ''} ${row.brand || ''}`
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const nameBrandWords = nameBrandRaw.replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);

  let matchedTokens = 0;
  let exactTokens = 0;
  let nameBrandHits = 0;
  let typoPenalty = 0;

  for (const qt of tokens) {
    let bestForToken = 0; // 3 = exact, 2 = prefix, 1 = fuzzy
    let inNameBrand = false;

    for (const hw of nameBrandWords) {
      if (hw === qt) {
        bestForToken = 3;
        inNameBrand = true;
        break;
      }
      if (qt.length >= 2 && hw.startsWith(qt)) {
        if (bestForToken < 2) bestForToken = 2;
        inNameBrand = true;
      }
    }

    if (bestForToken < 3) {
      for (const hw of hayWords) {
        if (hw === qt) {
          bestForToken = 3;
          break;
        }
        if (qt.length >= 2 && hw.startsWith(qt)) {
          if (bestForToken < 2) bestForToken = 2;
        }
      }
    }

    if (bestForToken === 0 && qt.length >= 3) {
      const maxDist = qt.length <= 5 ? 1 : 2;
      let minDist = maxDist + 1;
      for (const hw of nameBrandWords) {
        if (hw.length < 2) continue;
        const d = boundedEditDistance(qt, hw, maxDist);
        if (d < minDist) {
          minDist = d;
          inNameBrand = true;
        }
        if (minDist === 1) break;
      }
      if (minDist <= maxDist) {
        bestForToken = 1;
        typoPenalty += minDist;
      }
    }

    if (bestForToken > 0) {
      matchedTokens += 1;
      if (bestForToken === 3) exactTokens += 1;
      if (inNameBrand) nameBrandHits += 1;
    }
  }

  if (matchedTokens === 0) {
    return -1;
  }

  const allMatched = matchedTokens === tokens.length;
  // Require at least half of tokens to match for multi-word queries.
  if (tokens.length >= 2 && matchedTokens < Math.ceil(tokens.length / 2)) {
    return -1;
  }

  let score = 0;
  if (allMatched) score += 200;
  score += matchedTokens * 40;
  score += exactTokens * 18;
  score += nameBrandHits * 15;
  score -= typoPenalty * 12;

  // Prefer India and high-scan items cleanly.
  if (row.india) score += 90;
  const scans = Number(row.scans) || 0;
  score += Math.min(45, Math.round(Math.log1p(scans) * 5));

  return score;
}

/**
 * Ensures data/products.sqlite.gz is decompressed to os.tmpdir() once and reuses it
 * when source size and mtimeMs match. Never modifies the source .gz file.
 * @param {string} gzPath
 * @returns {string | null}
 */
function ensureDecompressedSqlite(gzPath) {
  let stat;
  try {
    stat = fs.statSync(gzPath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      return null;
    }
    throw err;
  }
  if (!stat.isFile()) {
    return null;
  }

  const cacheFileName = `plate-copilot-products-${stat.size}-${Math.floor(stat.mtimeMs)}.sqlite`;
  const targetPath = path.join(os.tmpdir(), cacheFileName);

  try {
    const existing = fs.statSync(targetPath);
    if (existing.isFile() && existing.size > 0) {
      return targetPath;
    }
  } catch {
    // Not cached yet; decompress below.
  }

  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  const gzBuffer = fs.readFileSync(gzPath);
  const rawBuffer = zlib.gunzipSync(gzBuffer);
  fs.writeFileSync(tmpPath, rawBuffer);
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch {
    // Another worker/process may have won the rename race; remove our temp file if still present.
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup errors.
    }
    if (!fs.existsSync(targetPath)) {
      throw new Error('Failed to materialize decompressed products SQLite database.');
    }
  }
  return targetPath;
}

/**
 * Opens the local packaged-foods SQLite database read-only.
 * Pass `dbPath` to open an uncompressed fixture SQLite file directly (for tests).
 * Returns `{ available: false, ... }` when `gzPath` does not exist.
 * @param {{ gzPath?: string, dbPath?: string }} [options]
 */
export function openProductsDb(options = {}) {
  let sqlitePath = options.dbPath ?? null;
  if (!sqlitePath) {
    const gzPath = options.gzPath ?? DEFAULT_PRODUCTS_GZ_PATH;
    sqlitePath = ensureDecompressedSqlite(gzPath);
  } else if (!fs.existsSync(sqlitePath)) {
    sqlitePath = null;
  }

  if (!sqlitePath) {
    return {
      available: false,
      sqlitePath: null,
      searchProducts() {
        return [];
      },
      findByBarcode() {
        return null;
      },
      close() {},
    };
  }

  const db = new DatabaseSync(sqlitePath, { readOnly: true });

  // products.id is pre-sorted by (india DESC, scans DESC) in build.py,
  // so ORDER BY s.rowid ASC stops immediately on the top Indian + popular rows (< 5 ms).
  const ftsStmt = db.prepare(`
    SELECT p.id, p.name, p.brand, p.india, p.pack_g, p.piece_g,
           p.kcal, p.protein, p.carbs, p.fat, p.allergens, p.scans, p.category
    FROM search s
    JOIN products p ON p.id = s.rowid
    WHERE search MATCH ?
    ORDER BY s.rowid ASC
    LIMIT ?
  `);

  const barcodeStmt = db.prepare(`
    SELECT p.id, p.name, p.brand, p.india, p.pack_g, p.piece_g,
           p.kcal, p.protein, p.carbs, p.fat, p.allergens, p.scans, p.category,
           b.code AS barcode
    FROM barcodes b
    JOIN products p ON p.id = b.id
    WHERE b.code = ?
    LIMIT 1
  `);

  let closed = false;

  function runFtsCandidates(matchExpr, cap, collectedById) {
    if (!matchExpr) return 0;
    let rows;
    try {
      rows = ftsStmt.all(matchExpr, cap);
    } catch {
      return 0;
    }
    let added = 0;
    for (const row of rows) {
      if (!collectedById.has(row.id)) {
        collectedById.set(row.id, row);
        added += 1;
      }
    }
    return added;
  }

  /**
   * Fast FTS5 search (< 50 ms). Handles brand+product in any order, spelling typos,
   * Indian + popular ranking, and merges near-duplicates into packSizesG.
   * @param {string} rawQuery
   * @param {{ limit?: number }} [opts]
   */
  function searchProducts(rawQuery, { limit = 12 } = {}) {
    if (closed || typeof rawQuery !== 'string') return [];
    const safeLimit = Number.isInteger(limit) && limit >= 1 ? Math.min(30, limit) : 12;
    const tokens = tokenizeQuery(rawQuery.trim().slice(0, 80));
    if (tokens.length === 0) return [];

    // Cap FTS5 candidates so even broad words ("milk", "biscuits") stay well under 50 ms.
    const candidateCap = Math.min(180, Math.max(96, safeLimit * 10));
    const collectedById = new Map();

    // Pass 1: all tokens AND prefix match (handles brand+product in any order).
    const andTokens = tokens.filter((t) => t.length >= 2);
    if (andTokens.length > 0) {
      runFtsCandidates(buildFtsMatch(tokens, 'AND', true), candidateCap, collectedById);
    } else {
      runFtsCandidates(buildFtsMatch(tokens, 'AND', false), candidateCap, collectedById);
    }

    // Pass 2: if multi-word query returned few candidates, broaden to OR prefix match.
    if (collectedById.size < safeLimit * 2 && tokens.length >= 2) {
      const orTokens = tokens.filter((t) => t.length >= 2);
      if (orTokens.length > 0) {
        runFtsCandidates(buildFtsMatch(orTokens, 'OR', true), candidateCap, collectedById);
      }
    }

    // Pass 3: typo recovery using short prefix stems in FTS5 (never a full-table scan).
    if (collectedById.size < safeLimit) {
      const stems = [];
      for (const t of tokens) {
        if (t.length >= 4) {
          stems.push(t.slice(0, 3));
        } else if (t.length === 3) {
          stems.push(t.slice(0, 2));
        }
      }
      if (stems.length > 0) {
        const stemMatch = buildFtsMatch([...new Set(stems)], tokens.length >= 2 ? 'OR' : 'AND', true);
        runFtsCandidates(stemMatch, candidateCap, collectedById);
      }
    }

    if (collectedById.size === 0) {
      return [];
    }

    const scored = [];
    for (const row of collectedById.values()) {
      const score = scoreCandidateRow(row, tokens);
      if (score >= 0) {
        scored.push({ row, score });
      }
    }

    if (scored.length === 0) {
      return [];
    }

    return mergeNearDuplicates(scored, safeLimit);
  }

  /**
   * Exact barcode lookup in barcodes joined to products, normalizing EAN-8/UPC-A/EAN-13/GTIN-14.
   * @param {string} rawCode
   */
  function findByBarcode(rawCode) {
    if (closed) return null;
    const candidates = barcodeLookupCandidates(rawCode);
    for (const code of candidates) {
      const row = barcodeStmt.get(code);
      if (row) {
        return rowToProductResult(row, row.barcode || code);
      }
    }
    return null;
  }

  function close() {
    if (!closed) {
      closed = true;
      try {
        db.close();
      } catch {
        // Ignore close errors.
      }
    }
  }

  return {
    available: true,
    sqlitePath,
    searchProducts,
    findByBarcode,
    close,
  };
}
