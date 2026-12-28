/**
 * In-memory catalog and lookup/search for data/dishes.csv.
 * - Exact cleaned-name match ONLY for /api/analyze and /api/plan.
 * - Ranked exact/prefix/substring search for GET /api/foods?q=.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DISHES_CSV_PATH = path.resolve(__dirname, '../../data/dishes.csv');

/**
 * Normalizes a dish name by trimming, lowercasing, stripping basic punctuation
 * `()[].,'"-`, and collapsing whitespace.
 * @param {unknown} name
 * @returns {string}
 */
export function cleanDishName(name) {
  if (typeof name !== 'string') {
    return '';
  }
  return name
    .toLowerCase()
    .replace(/[()[\].,'"-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

function inferDefaultPortion(cleanedDish) {
  if (/^(butter|fruit jam|peanut butter|mango pickle|coconut chutney|green chutney|tamarind chutney|tomato ketchup)$/.test(cleanedDish)) {
    return { defaultUnit: 'tablespoon', defaultGrams: 15 };
  }
  if (/^(bread slice|butter toast|jam toast|cheese slice)$/.test(cleanedDish)) {
    return {
      defaultUnit: 'slice',
      defaultGrams: cleanedDish === 'cheese slice' ? 20 : 35,
    };
  }
  if (/^(tea|coffee|black tea|black coffee|milk)$/.test(cleanedDish)) {
    return { defaultUnit: 'cup', defaultGrams: 150 };
  }
  if (/^(cold coffee|buttermilk|sweet lassi|banana shake|mango shake|nimbu pani)$/.test(cleanedDish)) {
    return { defaultUnit: 'glass', defaultGrams: 200 };
  }
  if (/^(chapati|butter chapati|tandoori roti|missi roti|puri)$/.test(cleanedDish)) {
    return { defaultUnit: 'pieces', defaultGrams: 30 };
  }
  if (/^(plain naan|butter naan|plain paratha|aloo paratha|paneer paratha|gobi paratha|onion paratha|methi paratha|laccha paratha|bhatura|kulcha|bhakri)$/.test(cleanedDish)) {
    return { defaultUnit: 'pieces', defaultGrams: 70 };
  }
  if (/^(idli|medu vada|gulab jamun|rasgulla)$/.test(cleanedDish)) {
    return { defaultUnit: 'pieces', defaultGrams: 40 };
  }
  if (/^(boiled egg)$/.test(cleanedDish)) {
    return { defaultUnit: 'pieces', defaultGrams: 50 };
  }
  if (/^(samosa|kachori|bread pakora|onion pakora|aloo bonda|veg cutlet)$/.test(cleanedDish)) {
    return { defaultUnit: 'pieces', defaultGrams: 65 };
  }
  if (/^(plain dosa|masala dosa|uttapam|besan chilla|moong dal chilla|plain omelette|bread omelette)$/.test(cleanedDish)) {
    return { defaultUnit: 'pieces', defaultGrams: 100 };
  }
  if (/^(veg sandwich|cheese sandwich|paneer sandwich|veg burger|paneer tikka roll|chicken roll|egg roll)$/.test(cleanedDish)) {
    return { defaultUnit: 'pieces', defaultGrams: 140 };
  }
  if (/^(papad|fried papad)$/.test(cleanedDish)) {
    return { defaultUnit: 'pieces', defaultGrams: 15 };
  }
  if (/^(banana|apple)$/.test(cleanedDish)) {
    return { defaultUnit: 'pieces', defaultGrams: cleanedDish === 'banana' ? 110 : 150 };
  }
  if (/^(veg momos)$/.test(cleanedDish)) {
    return { defaultUnit: 'pieces', defaultGrams: 120 };
  }
  if (/^(besan laddu|boondi laddu)$/.test(cleanedDish)) {
    return { defaultUnit: 'pieces', defaultGrams: 45 };
  }
  if (/^(rice kheer|suji halwa|gajar halwa|vermicelli kheer|custard|ice cream|jalebi)$/.test(cleanedDish)) {
    return { defaultUnit: 'katori', defaultGrams: 100 };
  }
  if (/^(green salad|sprouts salad)$/.test(cleanedDish)) {
    return { defaultUnit: 'katori', defaultGrams: 80 };
  }
  return { defaultUnit: 'katori', defaultGrams: 150 };
}

export const CANONICAL_ALLERGENS = [
  'milk',
  'egg',
  'peanut',
  'tree_nuts',
  'wheat',
  'soya',
  'fish',
  'shellfish',
  'sesame',
  'mustard',
];

const CANONICAL_ALLERGEN_SET = new Set(CANONICAL_ALLERGENS);

function parseAllergens(rawValue, dishName) {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    return [];
  }
  const seen = new Set();
  const allergens = [];
  for (const token of rawValue.split('|')) {
    const id = token.trim().toLowerCase();
    if (!id) {
      continue;
    }
    if (!CANONICAL_ALLERGEN_SET.has(id)) {
      throw new Error(`Unknown allergen "${id}" for dish "${dishName}"`);
    }
    if (!seen.has(id)) {
      seen.add(id);
      allergens.push(id);
    }
  }
  return allergens;
}

/**
 * Parses CSV text into dish catalog records.
 * @param {string} csvText
 */
export function parseDishesCsv(csvText) {
  const lines = csvText.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) {
    return [];
  }

  const header = parseCsvLine(lines[0]).map((col) => col.trim());
  const expected = [
    'dish',
    'other_names',
    'kcal_per_100g',
    'protein_per_100g',
    'carbs_per_100g',
    'fat_per_100g',
  ];
  if (
    header.length < 6 ||
    expected.some((col, idx) => header[idx] !== col) ||
    (header.length >= 7 && header[6] !== 'allergens')
  ) {
    throw new Error('Invalid dishes.csv header');
  }
  const hasAllergensCol = header.length >= 7 && header[6] === 'allergens';

  const entries = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < 6) {
      continue;
    }
    const dish = cols[0].trim();
    const cleanedDish = cleanDishName(dish);
    if (!dish || !cleanedDish) {
      continue;
    }

    const otherNames = cols[1]
      .split(/[|;]/)
      .map((name) => name.trim())
      .filter(Boolean);
    const cleanedOtherNames = otherNames
      .map((name) => cleanDishName(name))
      .filter(Boolean);

    const kcal = Math.round(Number(cols[2]));
    const protein = Math.round(Number(cols[3]) * 10) / 10;
    const carbs = Math.round(Number(cols[4]) * 10) / 10;
    const fat = Math.round(Number(cols[5]) * 10) / 10;

    if (
      !Number.isFinite(kcal) ||
      !Number.isFinite(protein) ||
      !Number.isFinite(carbs) ||
      !Number.isFinite(fat)
    ) {
      continue;
    }

    const allergens = hasAllergensCol ? parseAllergens(cols[6] ?? '', dish) : [];
    const { defaultUnit, defaultGrams } = inferDefaultPortion(cleanedDish);

    entries.push({
      dish,
      cleanedDish,
      otherNames,
      cleanedOtherNames,
      per100g: { kcal, protein, carbs, fat },
      defaultUnit,
      defaultGrams,
      nutritionSource: 'typical-value',
      allergens,
    });
  }

  return entries;
}

/**
 * Creates an in-memory dish catalog from a CSV file or pre-parsed CSV text.
 * @param {{ csvPath?: string, csvText?: string }} [options]
 */
export function createDishCatalog(options = {}) {
  const csvText =
    options.csvText ??
    fs.readFileSync(options.csvPath ?? DEFAULT_DISHES_CSV_PATH, 'utf8');
  const entries = parseDishesCsv(csvText);

  const exactMap = new Map();
  for (const entry of entries) {
    if (!exactMap.has(entry.cleanedDish)) {
      exactMap.set(entry.cleanedDish, entry);
    }
  }
  for (const entry of entries) {
    for (const alias of entry.cleanedOtherNames) {
      if (!exactMap.has(alias)) {
        exactMap.set(alias, entry);
      }
    }
  }

  /**
   * Exact cleaned-name match ONLY (`dish` or `other_names`).
   * Never performs substring or loose matching.
   * @param {unknown} name
   */
  function findExact(name) {
    const cleaned = cleanDishName(name);
    if (!cleaned) {
      return null;
    }
    const hit = exactMap.get(cleaned);
    if (!hit) {
      return null;
    }
    return {
      dish: hit.dish,
      per100g: { ...hit.per100g },
      defaultUnit: hit.defaultUnit,
      defaultGrams: hit.defaultGrams,
      nutritionSource: 'typical-value',
      allergens: [...hit.allergens],
    };
  }

  /**
   * Ranked search for GET /api/foods?q=.
   * Order: exact dish -> exact alias -> prefix dish -> prefix alias -> substring dish -> substring alias.
   * @param {unknown} rawQuery
   * @param {number} [rawLimit]
   */
  function search(rawQuery, rawLimit = 20) {
    if (typeof rawQuery !== 'string') {
      return [];
    }
    const trimmed = rawQuery.trim().slice(0, 80);
    const cleanedQuery = cleanDishName(trimmed);
    if (!cleanedQuery) {
      return [];
    }

    const parsedLimit = Number(rawLimit);
    const limit =
      Number.isInteger(parsedLimit) && parsedLimit >= 1
        ? Math.min(50, parsedLimit)
        : 20;

    const scored = [];
    for (const entry of entries) {
      let rank = -1;
      if (entry.cleanedDish === cleanedQuery) {
        rank = 0;
      } else if (entry.cleanedOtherNames.some((alias) => alias === cleanedQuery)) {
        rank = 1;
      } else if (entry.cleanedDish.startsWith(cleanedQuery)) {
        rank = 2;
      } else if (entry.cleanedOtherNames.some((alias) => alias.startsWith(cleanedQuery))) {
        rank = 3;
      } else if (entry.cleanedDish.includes(cleanedQuery)) {
        rank = 4;
      } else if (entry.cleanedOtherNames.some((alias) => alias.includes(cleanedQuery))) {
        rank = 5;
      }

      if (rank !== -1) {
        scored.push({ entry, rank });
      }
    }

    scored.sort((a, b) => {
      if (a.rank !== b.rank) {
        return a.rank - b.rank;
      }
      if (a.entry.dish.length !== b.entry.dish.length) {
        return a.entry.dish.length - b.entry.dish.length;
      }
      return a.entry.dish.localeCompare(b.entry.dish);
    });

    return scored.slice(0, limit).map(({ entry }) => ({
      dish: entry.dish,
      otherNames: [...entry.otherNames],
      per100g: { ...entry.per100g },
      defaultUnit: entry.defaultUnit,
      defaultGrams: entry.defaultGrams,
      nutritionSource: 'typical-value',
      allergens: [...entry.allergens],
    }));
  }

  return {
    entries,
    findExact,
    search,
  };
}

let defaultCatalog = null;

/**
 * Returns the shared singleton dish catalog loaded from data/dishes.csv.
 */
export function getDefaultDishCatalog() {
  if (!defaultCatalog) {
    defaultCatalog = createDishCatalog();
  }
  return defaultCatalog;
}
