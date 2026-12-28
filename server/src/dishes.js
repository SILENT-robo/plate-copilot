/**
 * In-memory catalog and lookup/search for data/dishes.csv.
 * - Exact cleaned-name match ONLY for /api/analyze and /api/plan.
 * - Ranked exact/prefix/substring search for GET /api/foods?q=.
 * Portion sizes and limits come from data/dishes.csv / data/dishesTable.js.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cleanDishName,
  findDishSpec,
  KATORI_GRAMS,
} from '../../data/dishesTable.js';
import { getVagueDishInfo, matchDish } from '../../data/dishMatch.js';

export { cleanDishName };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DISHES_CSV_PATH = path.resolve(__dirname, '../../data/dishes.csv');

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

const VALID_UNITS = new Set([
  'pieces',
  'katori',
  'cup',
  'glass',
  'slice',
  'plate',
  'tablespoon',
  'handful',
]);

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

function parsePortionColumns(cols, hasPortionCols, dish) {
  if (hasPortionCols) {
    const unit = (cols[7] ?? '').trim().toLowerCase();
    const gramsPerUnit = Number(cols[8]);
    const maxPerMeal = Number(cols[9]);
    if (!VALID_UNITS.has(unit)) {
      throw new Error(`Invalid unit "${unit}" for dish "${dish}"`);
    }
    if (!Number.isFinite(gramsPerUnit) || gramsPerUnit <= 0) {
      throw new Error(`Invalid grams_per_unit "${cols[8]}" for dish "${dish}"`);
    }
    if (!Number.isFinite(maxPerMeal) || maxPerMeal <= 0) {
      throw new Error(`Invalid max_per_meal "${cols[9]}" for dish "${dish}"`);
    }
    return { unit, gramsPerUnit, maxPerMeal };
  }

  // Fallback for minimal 6/7-column test CSV fixtures: reuse the single table.
  const spec = findDishSpec(dish);
  if (spec) {
    return {
      unit: spec.unit,
      gramsPerUnit: spec.gramsPerUnit,
      maxPerMeal: spec.maxPerMeal,
    };
  }
  return {
    unit: 'katori',
    gramsPerUnit: KATORI_GRAMS,
    maxPerMeal: 2,
  };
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
  if (
    header.length >= 8 &&
    (header.length < 10 ||
      header[7] !== 'unit' ||
      header[8] !== 'grams_per_unit' ||
      header[9] !== 'max_per_meal')
  ) {
    throw new Error('Invalid dishes.csv portion header');
  }
  const hasAllergensCol = header.length >= 7 && header[6] === 'allergens';
  const hasPortionCols = header.length >= 10;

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
    const { unit, gramsPerUnit, maxPerMeal } = parsePortionColumns(cols, hasPortionCols, dish);

    entries.push({
      dish,
      cleanedDish,
      otherNames,
      cleanedOtherNames,
      per100g: { kcal, protein, carbs, fat },
      unit,
      gramsPerUnit,
      maxPerMeal,
      defaultUnit: unit,
      defaultGrams: gramsPerUnit,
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
   * Matches a cleaned name against catalog entries (`dish` or `other_names`),
   * checking exact cleaned-name first and then the shared phonetic/fuzzy matcher
   * with strict closeness guards so unrelated dishes still return null.
   * @param {unknown} name
   */
  function findExact(name) {
    const cleaned = cleanDishName(name);
    if (!cleaned) {
      return null;
    }
    const hit = exactMap.get(cleaned) ?? matchDish(name, entries);
    if (!hit) {
      return null;
    }
    const vagueInfo = getVagueDishInfo(name);
    const allergensKnown = !vagueInfo;
    return {
      dish: hit.dish,
      per100g: { ...hit.per100g },
      unit: hit.unit,
      gramsPerUnit: hit.gramsPerUnit,
      maxPerMeal: hit.maxPerMeal,
      defaultUnit: hit.defaultUnit,
      defaultGrams: hit.defaultGrams,
      nutritionSource: 'typical-value',
      allergens: allergensKnown ? [...hit.allergens] : [],
      allergensKnown,
      couldBeMeatOrEgg: Boolean(vagueInfo?.couldBeMeatOrEgg),
      couldBeEgg: Boolean(vagueInfo?.couldBeEgg),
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

    if (scored.length === 0) {
      const fuzzy = matchDish(trimmed, entries);
      if (fuzzy) {
        scored.push({ entry: fuzzy, rank: 6 });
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

    return scored.slice(0, limit).map(({ entry }) => {
      const vagueInfo = getVagueDishInfo(entry.dish);
      const allergensKnown = !vagueInfo;
      return {
        dish: entry.dish,
        otherNames: [...entry.otherNames],
        per100g: { ...entry.per100g },
        unit: entry.unit,
        gramsPerUnit: entry.gramsPerUnit,
        maxPerMeal: entry.maxPerMeal,
        defaultUnit: entry.defaultUnit,
        defaultGrams: entry.defaultGrams,
        nutritionSource: 'typical-value',
        allergens: allergensKnown ? [...entry.allergens] : [],
        allergensKnown,
        couldBeMeatOrEgg: Boolean(vagueInfo?.couldBeMeatOrEgg),
        couldBeEgg: Boolean(vagueInfo?.couldBeEgg),
      };
    });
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
