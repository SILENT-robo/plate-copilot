/**
 * Read-only local SQLite packaged-food database backed by data/products.sqlite.gz.
 * Uses Node 22 built-in `node:sqlite` (DatabaseSync, readOnly: true) and FTS5 prefix search.
 * Never modifies data/products.sqlite.gz. Degrades gracefully when the file is missing.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { suppressSqliteExperimentalWarning } from './sqliteWarning.js';

suppressSqliteExperimentalWarning();
const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
import {
  fixBrandMisspellingsAndCase,
  titleCaseProductName,
} from '../../data/indianBrands.js';
import { CANONICAL_ALLERGENS } from './dishes.js';
import {
  hasUnaskedVariant,
  isOnlyFlavourMention,
  isProductCompatibleWithQuery,
} from './foodCatalogRules.js';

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
 * Cleans messy shopper-typed product names such as "Parle Hide &seek 200g(30)"
 * and fixes Indian brand misspellings/capitalization ("Brityana" -> "Britannia").
 * @param {unknown} rawName
 * @param {unknown} [rawBrand]
 * @returns {string}
 */
export function cleanDisplayName(rawName, rawBrand = '') {
  if (typeof rawName !== 'string') {
    return typeof rawBrand === 'string' ? cleanBrandName(rawBrand) : '';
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

  // Fix casing when shopper typed ALL CAPS, all lowercase, or glued "&seek".
  const letters = name.replace(/[^a-zA-Z]/g, '');
  const isAllLower = letters.length >= 3 && letters === letters.toLowerCase();
  const isAllUpper = letters.length >= 4 && letters === letters.toUpperCase();
  if (isAllLower || isAllUpper) {
    name = titleCaseProductName(name);
  } else {
    name = name.replace(/\s&\s([a-z])/g, (_, ch) => ` & ${ch.toUpperCase()}`);
    for (const [pattern, replacement] of KNOWN_CASE_FIXES) {
      name = name.replace(pattern, replacement);
    }
    name = fixBrandMisspellingsAndCase(name);
  }

  return name.replace(/\s+/g, ' ').trim();
}

/**
 * Cleans brand strings, removes duplicated brand lists, and fixes Indian brand misspellings.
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
    brand = titleCaseProductName(brand);
  } else {
    for (const [pattern, replacement] of KNOWN_CASE_FIXES) {
      brand = brand.replace(pattern, replacement);
    }
    brand = fixBrandMisspellingsAndCase(brand);
  }
  return brand.replace(/\s+/g, ' ').trim();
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
 * Parses net weight or net volume text such as "Net volume: 1 L", "1 l", "1.5 kg",
 * "500 g", "250 ml", "1,000 ml" into normalized grams/ml.
 * @param {unknown} raw
 * @returns {{ amount: number, unit: 'g' | 'ml', isLiquid: boolean } | null}
 */
export function parseNetWeightOrVolume(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const amount = round1(raw);
    return amount >= 0.5 && amount <= 20000
      ? { amount, unit: 'g', isLiquid: false }
      : null;
  }
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const cleaned = raw.replace(/,/g, '').trim();
  const re = /(\d+(?:\.\d+)?)\s*(kgs?|kilograms?|gms?|grams?|g|ml|millilitres?|milliliters?|ltrs?|lts?|litres?|liters?|l)\b/gi;
  let lastMatch = null;
  let match = re.exec(cleaned);
  while (match) {
    lastMatch = match;
    match = re.exec(cleaned);
  }
  if (!lastMatch) return null;
  const value = Number(lastMatch[1]);
  const rawUnit = lastMatch[2].toLowerCase();
  if (!Number.isFinite(value) || value <= 0) return null;
  if (rawUnit === 'kg' || rawUnit === 'kgs' || rawUnit.startsWith('kilogram')) {
    const amount = round1(value * 1000);
    return amount >= 0.5 && amount <= 20000 ? { amount, unit: 'g', isLiquid: false } : null;
  }
  if (rawUnit === 'l' || rawUnit === 'lt' || rawUnit === 'ltr' || rawUnit === 'ltrs' || rawUnit === 'lts' || rawUnit.startsWith('litre') || rawUnit.startsWith('liter')) {
    const amount = round1(value * 1000);
    return amount >= 0.5 && amount <= 20000 ? { amount, unit: 'ml', isLiquid: true } : null;
  }
  if (rawUnit === 'ml' || rawUnit.startsWith('millilit')) {
    const amount = round1(value);
    return amount >= 0.5 && amount <= 20000 ? { amount, unit: 'ml', isLiquid: true } : null;
  }
  const amount = round1(value);
  return amount >= 0.5 && amount <= 20000 ? { amount, unit: 'g', isLiquid: false } : null;
}

/**
 * Infers natural unit, gramsPerUnit, and primary packGrams for a packaged product row.
 * @param {{ name?: string, brand?: string, category?: string, pack_g?: number | null, piece_g?: number | null, isLiquid?: boolean, netQuantityText?: string | null }} row
 * @returns {{ unit: 'pieces'|'packet'|'bottle'|'can'|'cup'|'glass'|'slice'|'scoop'|'bar'|'bowl'|'katori', gramsPerUnit: number, packGrams: number | null }}
 */
export function inferUnitAndGrams(row) {
  const text = `${row.name || ''} ${row.brand || ''} ${row.category || ''}`.toLowerCase();
  const parsedNet = row.netQuantityText ? parseNetWeightOrVolume(row.netQuantityText) : null;
  const rawPack = Number(row.pack_g);
  const rawPiece = Number(row.piece_g);
  const packGrams =
    Number.isFinite(rawPack) && rawPack >= 0.5 && rawPack <= 20000
      ? round1(rawPack)
      : parsedNet
        ? parsedNet.amount
        : null;
  const isLiquidHint = Boolean(row.isLiquid || parsedNet?.isLiquid);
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

  // Bottled / liquid drinks (Thums Up, Coca-Cola, Pepsi, Amul Kool, Red Bull, etc.)
  const isDrinkText =
    /\b(cola|coke|pepsi|sprite|fanta|mirinda|thums\s*up|thumbs\s*up|limca|maaza|frooti|mountain\s*dew|7\s*up|sting|red\s*bull|monster|gatorade|campa|amul\s*kool|amul\s*cool|cold\s*drink|soft\s*drink|soda|beverage|juice|drink|lassi|chaas|buttermilk|milkshake|shake|water|energy\s*drink|appy\s*fizz|paper\s*boat|tropicana|b\s*natural|minute\s*maid)\b/.test(text)
    && !/\b(powder|mix|bar|biscuit|cookie|cake|candy|chocolate)\b/.test(text);
  if (isDrinkText) {
    if (packGrams && packGrams > 750) {
      // Large bottle / carton (e.g. 1 L, 1.5 L, 2 L): keep exact pack size, start at 1 glass (250 ml).
      return { unit: 'glass', gramsPerUnit: 250, packGrams };
    }
    const isKool = /\bamul\s*(?:kool|cool)\b/.test(text);
    const fallbackMl = isKool ? 180 : 250;
    const g = packGrams && packGrams >= 100 && packGrams <= 750 ? packGrams : fallbackMl;
    return { unit: 'bottle', gramsPerUnit: g, packGrams: packGrams ?? g };
  }

  // Milk packets / tetra packs
  if (/\b(milk|taaza|doodh|dudh)\b/.test(text) && /\b(toned|full cream|skimmed|tetra|packet|pack|dairy|amul|nandini|mother dairy|nestle)\b/.test(text)
    && !/\b(chocolate|dairy milk|biscuit|cookie|cake|bar|powder|condensed|ice cream|milkshake|bread)\b/.test(text)) {
    if (packGrams && packGrams > 750) {
      return { unit: 'glass', gramsPerUnit: 250, packGrams };
    }
    const g = packGrams && packGrams >= 100 && packGrams <= 750 ? packGrams : 250;
    return { unit: 'packet', gramsPerUnit: g, packGrams: packGrams ?? g };
  }

  // Generic large liquid pack (e.g. net volume >= 1 L)
  if (isLiquidHint && packGrams && packGrams > 750) {
    return { unit: 'glass', gramsPerUnit: 250, packGrams };
  }

  // Kinder Joy / candy egg
  if (/\bkinder\s*joy\b/.test(text)) {
    const g = packGrams && packGrams >= 15 && packGrams <= 40 ? packGrams : 20;
    return { unit: 'pieces', gramsPerUnit: g, packGrams: g };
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

  // Chips / namkeen / bhujia / kurkure / banana chips — checked BEFORE chocolate/bar
  // so names like "Kurkure Masala Munch" never match "munch" as a bar!
  if (/\b(chips|crisps|kurkure|bhujia|namkeen|mixture|sev|nachos|popcorn|puff|munchies|rings|lay'?s|bingo|balaji|uncle\s*chipps?|too\s*yumm|haldiram|doritos|pringles|cruncho)\b/.test(text)) {
    const g = packGrams && packGrams >= 15 && packGrams <= 60 ? packGrams : 50;
    return { unit: 'packet', gramsPerUnit: g, packGrams: packGrams ?? g };
  }

  // Chocolate / protein / chikki bars
  const isMilkBeverage = /\bmilk\b/.test(text) && !/\b(dairy\s*milk|milkybar|chocolate|milk\s+chocolate|chikki|protein\s*bar|energy\s*bar)\b/.test(text);
  if (/\b(bar|bars|chocolate|dairy milk|kitkat|snickers|5\s*star|munch|perk|fuse|milkybar|bournville|chikki|granola bar|protein bar|energy bar)\b/.test(text)
    && !isMilkBeverage
    && !/\b(powder|spread|syrup|sauce|drink|shake|ice cream|cake|cookie|biscuit|chips|crisps|kurkure|namkeen|bhujia)\b/.test(text)) {
    const maxSingleBar = /\b(protein bar|energy bar)\b/.test(text) ? 80 : 65;
    if (pieceGrams && pieceGrams >= 8 && pieceGrams <= maxSingleBar) {
      return { unit: 'bar', gramsPerUnit: pieceGrams, packGrams };
    }
    if (packGrams && packGrams >= 10 && packGrams <= maxSingleBar) {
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

  const toOptMacro = (v, isInt = false) =>
    v !== null && v !== undefined && Number.isFinite(Number(v))
      ? isInt ? Math.round(Number(v)) : round1(Number(v))
      : null;

  return {
    id: `local:${row.id}`,
    name,
    brand,
    displayName,
    india: Boolean(row.india),
    per100g: {
      kcal: toOptMacro(row.kcal, true),
      protein: toOptMacro(row.protein, false),
      carbs: toOptMacro(row.carbs, false),
      fat: toOptMacro(row.fat, false),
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

function filterSensiblePackSizes(sizes, unit) {
  const isDrink = unit === 'bottle' || unit === 'can' || unit === 'glass';
  const maxG = isDrink ? 750 : 600;
  const sorted = [...sizes]
    .map((g) => Math.round(Number(g) * 10) / 10)
    .filter((g) => Number.isFinite(g) && g >= 5 && g < 1000 && g <= maxG)
    .sort((a, b) => a - b);
  // Deduplicate sizes within 3% (e.g. 69 g & 70 g -> 70 g)
  const deduped = [];
  for (const g of sorted) {
    if (deduped.length === 0) {
      deduped.push(g);
    } else {
      const prev = deduped[deduped.length - 1];
      if ((g - prev) / prev > 0.03) {
        deduped.push(g);
      }
    }
  }
  return deduped;
}

const NAME_FILLER_WORDS = new Set([
  'original', 'classic', 'regular', 'plain', 'pack', 'pouch', 'sachet', 'box', 'bag',
  'biscuit', 'biscuits', 'cookie', 'cookies', 'gluco', 'glucose', 'the', 'of', 'and', 'with',
  'india', 'indian', 'new', 'fresh',
]);

function countExtraWords(productName, queryTokens) {
  const cleaned = String(productName || '')
    .toLowerCase()
    .replace(/\bparle[- ]g\b/g, 'parle g')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  const qSet = new Set(queryTokens.map((t) => t.toLowerCase()));
  let extra = 0;
  for (const w of words) {
    if (NAME_FILLER_WORDS.has(w)) continue;
    if (qSet.has(w)) continue;
    if (queryTokens.some((qt) => qt.length >= 3 && w.startsWith(qt))) continue;
    extra += 1;
  }
  return extra;
}

/**
 * Merges near-duplicate products (same brand + cleaned name) into one entry
 * with sensible distinct packSizesG and consensus median nutrition.
 * Sorts plain original first:
 *   1) non-variant before unasked variants
 *   2) all query tokens matched + India priority
 *   3) fewest extra words
 *   4) most scans
 *   5) agreement with sibling entries
 * @param {Array<{ row: object, score: number, allMatched?: boolean, hasVariant?: boolean, extraWords?: number }>} scored
 * @param {number} limit
 */
function mergeNearDuplicates(scored, limit) {
  const groups = new Map();
  const order = [];

  for (const entry of scored) {
    const rawRow = entry.row;
    const rawBrand = String(rawRow.brand || '').split(',')[0].toLowerCase().trim();
    const rawNameKey = String(rawRow.name || '')
      .toLowerCase()
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .replace(/\b\d+(?:[.,]\d+)?\s*(?:g|gm|gms|grams?|kg|ml|l)\b/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    const key = `${rawBrand}|${rawNameKey}`;
    let group = groups.get(key);
    const { packGrams } = inferUnitAndGrams({
      name: rawRow.name,
      brand: rawRow.brand,
      category: rawRow.category,
      pack_g: rawRow.pack_g,
      piece_g: rawRow.piece_g,
    });
    const rowKcal = Math.round(Number(rawRow.kcal) || 0);
    const rowProtein = round1(Number(rawRow.protein) || 0);
    const rowCarbs = round1(Number(rawRow.carbs) || 0);
    const rowFat = round1(Number(rawRow.fat) || 0);
    const parsedAlg = parseStoredAllergens(rawRow.allergens);
    if (!group) {
      group = {
        bestRow: rawRow,
        bestScore: entry.score,
        allMatched: Boolean(entry.allMatched),
        hasVariant: Boolean(entry.hasVariant),
        extraWords: Number.isFinite(entry.extraWords) ? entry.extraWords : 99,
        totalScans: Number(rawRow.scans) || 0,
        anyIndia: Boolean(rawRow.india),
        packSizes: new Set(),
        firstPackGrams: packGrams,
        rows: [],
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
      group.totalScans += Number(rawRow.scans) || 0;
      if (rawRow.india) group.anyIndia = true;
      if (entry.allMatched) group.allMatched = true;
      if (!entry.hasVariant) group.hasVariant = false;
      if (Number.isFinite(entry.extraWords) && entry.extraWords < group.extraWords) {
        group.extraWords = entry.extraWords;
      }
      if (entry.score > group.bestScore) {
        group.bestScore = entry.score;
        group.bestRow = rawRow;
      }
      if (!group.firstPackGrams && packGrams) {
        group.firstPackGrams = packGrams;
      }
    }

    if (packGrams && packGrams >= 1 && packGrams <= 5000) {
      group.packSizes.add(Math.round(packGrams * 10) / 10);
    }
    group.rows.push({ kcal: rowKcal, protein: rowProtein, carbs: rowCarbs, fat: rowFat });
    group.kcals.push(rowKcal);
    group.proteins.push(rowProtein);
    group.carbs.push(rowCarbs);
    group.fats.push(rowFat);
    if (parsedAlg.allergensKnown) {
      group.allergensKnown = true;
      for (const a of parsedAlg.allergens) group.allergensSet.add(a);
    }
  }

  const ranked = order.map((key) => {
    const g = groups.get(key);
    // Consensus median nutrition (drop >25% outlier rows when >= 3 rows exist)
    let agreedRows = g.rows;
    if (g.kcals.length >= 3) {
      const med = median(g.kcals);
      const inliers = g.rows.filter((r) => med <= 0 || Math.abs(r.kcal - med) <= 0.25 * med);
      if (inliers.length >= 2) {
        agreedRows = inliers;
      }
    }
    return {
      group: g,
      agreedRows,
      sortScore: g.bestScore,
      allMatched: g.allMatched ? 1 : 0,
      hasVariant: g.hasVariant ? 1 : 0,
      extraWords: g.extraWords,
      india: g.anyIndia ? 1 : 0,
      scans: g.totalScans,
      agreedCount: agreedRows.length,
    };
  });

  // Plain original first: non-variant -> all tokens matched -> India -> fewest extra words -> scans -> agreement
  ranked.sort((a, b) => {
    if (a.hasVariant !== b.hasVariant) return a.hasVariant - b.hasVariant;
    if (a.allMatched !== b.allMatched) return b.allMatched - a.allMatched;
    if (a.india !== b.india) return b.india - a.india;
    if (a.extraWords !== b.extraWords) return a.extraWords - b.extraWords;
    if (a.scans !== b.scans) return b.scans - a.scans;
    if (a.agreedCount !== b.agreedCount) return b.agreedCount - a.agreedCount;
    return b.sortScore - a.sortScore;
  });

  return ranked.slice(0, limit).map(({ group: g, agreedRows }) => {
    const best = rowToProductResult(g.bestRow);
    const packSizesG = filterSensiblePackSizes([...g.packSizes], best.unit);
    const per100g = agreedRows.length >= 2
      ? {
          kcal: Math.round(median(agreedRows.map((r) => r.kcal))),
          protein: round1(median(agreedRows.map((r) => r.protein))),
          carbs: round1(median(agreedRows.map((r) => r.carbs))),
          fat: round1(median(agreedRows.map((r) => r.fat))),
        }
      : best.per100g;

    const allergens = g.allergensKnown
      ? CANONICAL_ALLERGENS.filter((id) => g.allergensSet.has(id))
      : [];

    const fallbackPack = best.packGrams || g.firstPackGrams;
    const primaryPack =
      fallbackPack && fallbackPack < 1000
        ? fallbackPack
        : packSizesG.length > 0
          ? packSizesG[0]
          : null;

    return {
      ...best,
      india: g.anyIndia,
      per100g,
      packGrams: primaryPack,
      packSizesG,
      allergens,
      allergensKnown: g.allergensKnown && allergens.length > 0,
    };
  });
}

/**
 * Scores a candidate row against query tokens using token presence (any order),
 * prefix matches, bounded Levenshtein typo tolerance, flavour rejection,
 * unasked-variant penalty, extra-word count, Indian priority, and popularity.
 * Returns null when the candidate does not match well enough.
 */
function scoreCandidateRow(row, tokens, rawQuery = '') {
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
  const queryHasFlavour = /\b(flavo(?:u)?r|flavo(?:u)?red|taste|style|seasoning)\b/i.test(rawQuery);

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
      // Reject flavour-only matches (e.g. "pizza flavour" potato crisps)
      if (qt.length >= 3 && isOnlyFlavourMention(row.name, qt, queryHasFlavour)) {
        return null;
      }
      matchedTokens += 1;
      if (bestForToken === 3) exactTokens += 1;
      if (inNameBrand) nameBrandHits += 1;
    }
  }

  if (matchedTokens === 0) {
    return null;
  }

  const allMatched = matchedTokens === tokens.length;
  // Require at least half of tokens to match for multi-word queries.
  if (tokens.length >= 2 && matchedTokens < Math.ceil(tokens.length / 2)) {
    return null;
  }

  const hasVariant = hasUnaskedVariant(row.name, rawQuery);
  const extraWords = countExtraWords(row.name, tokens);

  let score = 0;
  if (allMatched) score += 200;
  score += matchedTokens * 40;
  score += exactTokens * 18;
  score += nameBrandHits * 15;
  score -= typoPenalty * 12;
  if (hasVariant) score -= 400;
  score -= extraWords * 14;

  // Prefer India and high-scan items cleanly.
  if (row.india) score += 90;
  const scans = Number(row.scans) || 0;
  score += Math.min(45, Math.round(Math.log1p(scans) * 5));

  return { score, allMatched, hasVariant, extraWords };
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
   * plain-product-first ranking, Indian + popular priority, optional form/category
   * compatibility filtering, and merges near-duplicates into sensible packSizesG.
   * @param {string} rawQuery
   * @param {{ limit?: number, form?: string, category?: string }} [opts]
   */
  function searchProducts(rawQuery, { limit = 12, form = '', category = '' } = {}) {
    if (closed || typeof rawQuery !== 'string') return [];
    const safeLimit = Number.isInteger(limit) && limit >= 1 ? Math.min(30, limit) : 12;
    const trimmedQuery = rawQuery.trim().slice(0, 80);
    const tokens = tokenizeQuery(trimmedQuery);
    if (tokens.length === 0) return [];

    // Cap FTS5 candidates so even broad words ("milk", "biscuits") stay well under 50 ms.
    const candidateCap = Math.min(200, Math.max(96, safeLimit * 12));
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
      const res = scoreCandidateRow(row, tokens, trimmedQuery);
      if (!res) continue;
      if (form || category) {
        const compat = isProductCompatibleWithQuery({
          query: trimmedQuery,
          product: row,
          form,
          category,
        });
        if (!compat) continue;
      }
      scored.push({
        row,
        score: res.score,
        allMatched: res.allMatched,
        hasVariant: res.hasVariant,
        extraWords: res.extraWords,
      });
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
