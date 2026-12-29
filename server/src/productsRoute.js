/**
 * Packaged-product search, barcode lookup, resolution, and packet photo reading.
 * - Exports createProductResolver() for in-process callers (commandRoute.js, try-foods.mjs).
 * - Exports createProductsRouter() for Express mounting at /api/products.
 * - All calorie/macro totals computed strictly in plain code from per100g * grams / 100.
 * - Never logs queries, product names, meal items, barcodes, or photos.
 */

import express from 'express';
import {
  findHandmadeShapeRecipe,
  getFallbackShapeRecipe,
} from '../../data/foodShapeRecipes.js';
import {
  extractLeadingAmountAndUnit,
  getPackagedWeightContainerUnit,
  reapplyAmountFromTranscript,
} from '../../data/amountParser.js';
import {
  hasKnownBrand,
  shortenChoiceLabel,
} from '../../data/indianBrands.js';
import {
  convertGramsToUnitQty,
  getCanonicalDishUnit,
  isPlateUnitDish,
  isWholeStepUnit,
} from '../../data/portionLimits.js';
import {
  PACK_CONTAINER_UNITS,
  getUsualPackSize,
  parsePricePackRupees,
  syncItemGramsAndValues,
} from '../../data/packagedSizes.js';
import { round1 } from './calculate.js';
import { DEFAULT_TEXT_MODEL } from './config.js';
import { AppError, formatErrorBody, isAbortError, mapToAppError } from './errors.js';
import {
  canUseProductDatabase,
  doesBrandMatchProduct,
  extractLeadingUnknownBrand,
  inferFoodFormAndCategory,
  isProductCompatibleWithQuery,
  matchUsualCategory,
  USUAL_UNIT_WEIGHTS,
} from './foodCatalogRules.js';
import { detectImageMimeType } from './imageValidation.js';
import {
  buildShortDisplayName,
  inferUnitAndGrams,
  normalizeBarcode,
  validateBarcodeCheckDigit,
} from './productsDb.js';
import { estimateProductAndShape, readPacketPhoto } from './productEstimate.js';
import { abortableSleep } from './geminiLimits.js';

const GENERIC_PACKAGED_TERMS = new Set([
  'biscuit',
  'biscuits',
  'cookie',
  'cookies',
  'chips',
  'crisps',
  'chocolate',
  'chocolates',
  'chocolate bar',
  'namkeen',
  'mixture',
  'bhujia',
  'noodles',
  'instant noodles',
  'cold drink',
  'soft drink',
  'soda',
  'juice',
  'milk',
  'packet milk',
  'ice cream',
  'protein bar',
  'energy bar',
  'whey',
  'whey protein',
  'protein shake',
  'bread',
  'rusk',
  'wafer',
  'wafers',
  'cake',
  'cake slice',
  'pastry',
  'puff',
  'snack',
  'snacks',
]);

const KNOWN_BRAND_TOKENS_RE =
  /\b(parle[- ]?g|parle|britannia|sunfeast|oreo|bourbon|good\s*day|marie|hide\s*&\s*seek|monaco|krackjack|jim\s*jam|dark\s*fantasy|unibic|maggi|yippee|top\s*ramen|nissin|cuppa|lay'?s|kurkure|bingo|doritos|pringles|haldiram'?s?|balaji|bikaji|cadbury|dairy\s*milk|kit\s*kat|kitkat|snickers|5\s*star|five\s*star|munch|perk|fuse|milkybar|bournville|amul|mother\s*dairy|nandini|kwality|cornetto|coke|coca\s*[- ]?cola|pepsi|sprite|fanta|mirinda|thums\s*up|thumbs\s*up|limca|maaza|frooti|mountain\s*dew|sting|appy\s*fizz|campa|yoga\s*bar|yogabar|ritebite|max\s*protein|whole\s*truth|muscleblaze|optimum\s*nutrition|myprotein|tropicana|real)\b/i;

const PACKAGED_HINT_RE = /\b(packet|packets|pack|packs|small packet|full packet|family pack|bottle|can|sachet|bar|scoop)\b/i;

function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, 100);
}

function stripUnitAndQuantityPrefix(rawQuery) {
  return rawQuery
    .toLowerCase()
    .replace(/^\s*(?:\d+(?:\.\d+)?|a|an|one|two|three|four|five|ek|do|teen|chaar|paanch|half|aadha)\s+/i, '')
    .replace(/^\s*(?:small|medium|large|big|full|family)?\s*(?:packet|packets|pack|packs|piece|pieces|pcs|pc|bottle|bottles|can|cans|cup|cups|slice|slices|scoop|scoops|bar|bars|bowl|bowls|katori|glass)\s+(?:of\s+)?/i, '')
    .trim();
}

function computeTotalsFromPer100g(per100g, grams) {
  const safeGrams = Math.max(1, Math.min(5000, Number(grams) || 0));
  const factor = safeGrams / 100;
  const optRound = (v, isInt = false) => {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return null;
    const scaled = factor * Number(v);
    return isInt ? Math.round(scaled) : round1(scaled);
  };
  return {
    grams: Math.round(safeGrams),
    kcal: optRound(per100g?.kcal, true),
    protein: optRound(per100g?.protein, false),
    carbs: optRound(per100g?.carbs, false),
    fat: optRound(per100g?.fat, false),
  };
}

const PRICE_PACK_RE = /(?:₹|rs\.?)\s*(\d+)|\b(\d+)\s*(?:rupay|rupee|rupees)\s*(?:wala|wali|wale)?\b/i;

const RESTAURANT_BRAND_QUERY_RE =
  /\b(domino'?s?|pizza\s*hut|kfc|zinger|mcdonald'?s?|mc\s*veggie|mc\s*aloo|burger\s*king|whopper|subway|starbucks|wow!?\s*momo)\b/i;

function parsePricePackHint(rawQuery) {
  const fromShared = parsePricePackRupees(rawQuery);
  if (fromShared !== null) return fromShared;
  const m = PRICE_PACK_RE.exec(String(rawQuery || ''));
  if (!m) return null;
  const price = Number(m[1] || m[2]);
  if (!Number.isFinite(price) || price <= 0) return null;
  return price;
}

function stripPricePhrase(rawQuery) {
  return String(rawQuery || '')
    .replace(/(?:₹|rs\.?)\s*\d+(?:\.\d+)?/gi, ' ')
    .replace(/\b\d+\s*(?:rupay|rupee|rupees)\s*(?:wala|wali|wale)?\b/gi, ' ')
    .replace(/\bfrom\s+(?:domino'?s?|kfc|mcdonald'?s?|burger\s*king|pizza\s*hut|subway)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function gramsForQuantityAndUnit(product, quantity, requestedUnit, { form = '', priceHint = null } = {}) {
  const qty = Number.isFinite(Number(quantity)) && Number(quantity) > 0 ? Number(quantity) : 1;
  const rawUnit = typeof requestedUnit === 'string' && requestedUnit.trim()
    ? requestedUnit.trim().toLowerCase()
    : product.unit;
  const unit = form === 'drink' && (rawUnit === 'g' || rawUnit === 'grams' || rawUnit === 'katori')
    ? 'ml'
    : rawUnit;

  const text = `${product.name || ''} ${product.brand || ''} ${product.category || ''}`.toLowerCase();
  const isMaggi = /\bmaggi\b/.test(text);
  const isChips = /\b(chips|crisps|kurkure|bingo|balaji|uncle\s*chipps?|too\s*yumm|lay'?s|rings)\b/.test(text);
  const isBhujia = /\b(bhujia|namkeen|sev|mixture)\b/.test(text);
  const isPizza = /\bpizza\b/.test(text);
  const isMomos = /\bmomos?|dumplings?\b/.test(text);

  if (unit === 'g' || unit === 'gm' || unit === 'gms' || unit === 'gram' || unit === 'grams' || unit === 'ml') {
    return Math.round(qty);
  }
  if (unit === 'plate') {
    if (isMomos) {
      return Math.round(qty * 6 * (product.gramsPerUnit >= 15 && product.gramsPerUnit <= 40 ? product.gramsPerUnit : 25));
    }
    return Math.round(qty * (product.gramsPerUnit >= 120 ? product.gramsPerUnit : 300));
  }
  if (unit === 'packet' || unit === 'pack' || unit === 'full_packet') {
    const usualPack = getUsualPackSize(
      { name: product.name, brand: product.brand, category: product.category },
      { unit: 'packet', priceRupees: priceHint }
    );
    if (usualPack !== null) {
      return Math.round(qty * usualPack);
    }
    const perPack = product.packGrams && product.packGrams < 1000
      ? product.packGrams
      : product.gramsPerUnit || 50;
    return Math.round(qty * perPack);
  }
  if (unit === 'small_packet') {
    const usualSmall = getUsualPackSize(
      { name: product.name, brand: product.brand, category: product.category },
      { unit: 'small_packet', priceRupees: priceHint }
    );
    if (usualSmall !== null) {
      return Math.round(qty * usualSmall);
    }
    if (Array.isArray(product.packSizesG) && product.packSizesG.length > 0) {
      const small = product.packSizesG.find((g) => g >= 15 && g <= 60);
      if (small) return Math.round(qty * small);
    }
    return Math.round(qty * Math.min(product.packGrams || product.gramsPerUnit || 30, 45));
  }
  if (unit === 'bottle' || unit === 'can') {
    const usualDrink = getUsualPackSize(
      { name: product.name, brand: product.brand, category: product.category },
      { unit, priceRupees: priceHint }
    );
    if (usualDrink !== null) {
      return Math.round(qty * usualDrink);
    }
    const ml = product.packGrams && product.packGrams >= 100 && product.packGrams <= 750
      ? product.packGrams
      : product.gramsPerUnit && product.gramsPerUnit >= 100 && product.gramsPerUnit <= 750
        ? product.gramsPerUnit
        : unit === 'can' ? 300 : 250;
    return Math.round(qty * ml);
  }
  if (unit === 'scoop') {
    return Math.round(qty * (product.unit === 'scoop' ? product.gramsPerUnit : 30));
  }
  if (unit === 'bar') {
    const usualBar = getUsualPackSize(
      { name: product.name, brand: product.brand, category: product.category },
      { unit: 'bar', priceRupees: priceHint }
    );
    if (usualBar !== null) {
      return Math.round(qty * usualBar);
    }
    const isChocolateBar = /\b(chocolate|dairy\s*milk|kit\s*kat|5\s*star|munch|snickers|perk|bournville|milkybar)\b/i.test(text);
    const maxSingleBar = isChocolateBar ? 65 : 100;
    const rawBar = product.unit === 'bar' ? product.gramsPerUnit : product.packGrams;
    const barG = Number.isFinite(rawBar) && rawBar > 0 && rawBar <= maxSingleBar ? rawBar : 40;
    return Math.round(qty * barG);
  }
  if (unit === 'slice') {
    if (isPizza) {
      const sliceG = product.gramsPerUnit >= 60 && product.gramsPerUnit <= 150 ? product.gramsPerUnit : 100;
      return Math.round(qty * sliceG);
    }
    return Math.round(qty * (product.unit === 'slice' ? product.gramsPerUnit : 35));
  }
  if (unit === 'cup') {
    return Math.round(qty * (product.unit === 'cup' ? product.gramsPerUnit : 150));
  }
  if (unit === 'glass') {
    if (product.unit === 'glass' && Number.isFinite(product.gramsPerUnit) && product.gramsPerUnit > 0) {
      return Math.round(qty * product.gramsPerUnit);
    }
    if (Number.isFinite(product.packGrams) && product.packGrams > 750) {
      return Math.round(qty * 250);
    }
    return Math.round(qty * (product.unit === 'bottle' ? Math.min(product.packGrams || 200, 250) : 200));
  }
  if (unit === 'bowl' || unit === 'katori') {
    return Math.round(qty * (product.unit === 'bowl' ? product.gramsPerUnit : 150));
  }
  if (unit === 'tablespoon') {
    return Math.round(qty * 15);
  }
  if (unit === 'handful') {
    return Math.round(qty * 15);
  }
  // 'pieces' or default
  return Math.round(qty * (product.gramsPerUnit || 30));
}

function hasHighCalorieSpread(candidates) {
  if (!Array.isArray(candidates) || candidates.length < 2) {
    return false;
  }
  const kcals = candidates
    .slice(0, 6)
    .map((c) => Number(c?.per100g?.kcal))
    .filter((k) => Number.isFinite(k) && k > 0);
  if (kcals.length < 2) return false;
  const min = Math.min(...kcals);
  const max = Math.max(...kcals);
  return min > 0 && (max - min) / min > 0.1;
}

function isGenericPackagedQuery(rawQuery) {
  const core = stripUnitAndQuantityPrefix(rawQuery).replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!core) return false;
  if (KNOWN_BRAND_TOKENS_RE.test(core) || hasKnownBrand(core)) return false;
  return Boolean(matchUsualCategory(core)) || GENERIC_PACKAGED_TERMS.has(core);
}

function getFruitTypicalGrams(query) {
  const lower = String(query || '').toLowerCase();
  for (const rule of USUAL_UNIT_WEIGHTS) {
    if (rule.re.test(lower)) return rule.typical;
  }
  return null;
}

function lookupUsualChoicesFromDb(usualDef, { productsDb, form, category }) {
  if (!usualDef || !productsDb?.available) return [];
  const results = [];
  const seenIds = new Set();
  const seenLabels = new Set();

  for (const choice of usualDef.choices) {
    const hits = productsDb.searchProducts(choice.search, {
      limit: 3,
      form,
      category,
    });
    const best = hits.find((h) =>
      isProductCompatibleWithQuery({
        query: choice.search,
        product: h,
        form,
        category,
      })
    ) || hits[0];
    if (best && !seenIds.has(best.id)) {
      const shortLabel = choice.label || shortenChoiceLabel(best, usualDef.key);
      const labelKey = String(shortLabel || '').trim().toLowerCase();
      if (labelKey && seenLabels.has(labelKey)) continue;
      seenIds.add(best.id);
      if (labelKey) seenLabels.add(labelKey);
      results.push({
        ...best,
        displayName: shortLabel,
        choiceLabel: shortLabel,
      });
    }
  }
  return results;
}

function dishCatalogMatchToProduct(match, rawName = '') {
  const allergensKnown = match.allergensKnown !== false;
  const formattedRaw = String(rawName || '').trim()
    ? String(rawName).trim().charAt(0).toUpperCase() + String(rawName).trim().slice(1)
    : match.dish;
  const displayName = allergensKnown ? match.dish : formattedRaw;
  return {
    id: `typical:${displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name: displayName,
    brand: '',
    displayName,
    india: true,
    per100g: { ...match.per100g },
    unit: match.unit === 'glass' || match.unit === 'tablespoon' || match.unit === 'handful'
      ? 'cup'
      : match.unit,
    gramsPerUnit: match.gramsPerUnit,
    packGrams: null,
    packSizesG: [],
    allergens: allergensKnown ? [...(match.allergens ?? [])] : [],
    allergensKnown,
    nutritionSource: 'typical-value',
    category: 'mess-dish',
    barcode: null,
    shapeRecipe: findHandmadeShapeRecipe(displayName) || findHandmadeShapeRecipe(match.dish) || null,
  };
}

function attachShapeRecipe(product, includeShape) {
  if (!product || !includeShape) return product;
  if (product.shapeRecipe) {
    return product;
  }
  const handmade =
    findHandmadeShapeRecipe(product.name) ||
    findHandmadeShapeRecipe(product.displayName) ||
    (product.brand ? findHandmadeShapeRecipe(`${product.brand} ${product.name}`) : null);
  if (handmade) {
    return { ...product, shapeRecipe: handmade };
  }
  return {
    ...product,
    shapeRecipe: getFallbackShapeRecipe(product.name, product.category),
  };
}

function prioritizeSavedProducts(candidates, savedProducts) {
  if (!Array.isArray(savedProducts) || savedProducts.length === 0 || candidates.length === 0) {
    return candidates;
  }
  const savedKeys = new Set();
  for (const s of savedProducts) {
    if (s && typeof s === 'object') {
      if (typeof s.id === 'string' && s.id) savedKeys.add(s.id);
      if (typeof s.brand === 'string' && typeof s.name === 'string') {
        savedKeys.add(`${s.brand.toLowerCase().trim()}|${s.name.toLowerCase().trim()}`);
      }
    }
  }
  const remembered = [];
  const rest = [];
  for (const c of candidates) {
    const pairKey = `${(c.brand || '').toLowerCase().trim()}|${(c.name || '').toLowerCase().trim()}`;
    if (savedKeys.has(c.id) || savedKeys.has(pairKey)) {
      remembered.push(c);
    } else {
      rest.push(c);
    }
  }
  return [...remembered, ...rest];
}

function isGoodLocalHit(rawQuery, items) {
  if (!Array.isArray(items) || items.length === 0) return false;
  const queryWords = stripUnitAndQuantityPrefix(rawQuery)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (queryWords.length === 0) return true;

  const top = items[0];
  const hay = `${top.name || ''} ${top.brand || ''} ${top.category || ''}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ');
  let matched = 0;
  for (const w of queryWords) {
    if (hay.includes(w)) matched += 1;
  }
  return matched >= Math.ceil(queryWords.length / 2);
}

/**
 * Creates the in-process product resolver shared by /api/products/*, commandRoute.js,
 * and server/scripts/try-foods.mjs.
 */
export function createProductResolver({
  productsDb = null,
  offClient = null,
  aiClient = null,
  config = null,
  dishCatalog = null,
  limitTracker = null,
  lastResort = null,
  now = () => Date.now(),
  sleep = abortableSleep,
  setTimer = globalThis.setTimeout,
  clearTimer = globalThis.clearTimeout,
} = {}) {
  const model = config?.textLogModel || DEFAULT_TEXT_MODEL;
  const estimateCache = new Map();
  const estimateInFlight = new Map();
  const MAX_ESTIMATE_CACHE_ENTRIES = 500;

  async function cachedEstimateProductAndShape(params) {
    const key = [
      String(params.query || '').trim().toLowerCase(),
      String(params.form || '').trim().toLowerCase(),
      String(params.category || '').trim().toLowerCase(),
      String(params.requestedUnit || '').trim().toLowerCase(),
      params.includeShape ? '1' : '0',
    ].join('|');
    if (estimateCache.has(key)) {
      return estimateCache.get(key);
    }
    if (estimateInFlight.has(key)) {
      return estimateInFlight.get(key);
    }
    if (typeof params.onBeforeGemini === 'function') {
      params.onBeforeGemini();
    }
    const promise = estimateProductAndShape({
      aiClient,
      model,
      query: params.query,
      form: params.form,
      category: params.category,
      requestedUnit: params.requestedUnit,
      includeShape: params.includeShape,
      signal: params.signal,
      limitTracker,
      lastResort,
      now,
      sleep,
      setTimer,
      clearTimer,
    })
      .then((res) => {
        if (res) {
          while (estimateCache.size >= MAX_ESTIMATE_CACHE_ENTRIES) {
            const oldestKey = estimateCache.keys().next().value;
            if (oldestKey === undefined) break;
            estimateCache.delete(oldestKey);
          }
          estimateCache.set(key, res);
        }
        return res;
      })
      .finally(() => {
        estimateInFlight.delete(key);
      });
    estimateInFlight.set(key, promise);
    return promise;
  }

  /**
   * Local-first search; calls remote OFF ONLY when `allowRemote` is true and local results are sparse.
   */
  async function searchProductsCombined(rawQuery, { limit = 12, allowRemote = false, signal } = {}) {
    const start = performance.now();
    const query = normalizeText(rawQuery);
    if (!query) {
      return { items: [], source: 'none', elapsedMs: 0 };
    }

    const safeLimit = Number.isInteger(limit) && limit >= 1 ? Math.min(30, limit) : 12;
    const localItems = productsDb?.available
      ? productsDb.searchProducts(query, { limit: safeLimit })
      : [];

    if (localItems.length > 0 && (!allowRemote || isGoodLocalHit(query, localItems))) {
      return {
        items: localItems,
        source: 'local',
        elapsedMs: Math.round((performance.now() - start) * 100) / 100,
      };
    }

    if (allowRemote && offClient) {
      const remoteRes = await offClient.searchRemote(query, { limit: safeLimit, signal });
      if (remoteRes.items.length > 0) {
        return {
          items: remoteRes.items,
          source: 'open-food-facts',
          elapsedMs: Math.round((performance.now() - start) * 100) / 100,
        };
      }
    }

    if (localItems.length > 0) {
      return {
        items: localItems,
        source: 'local',
        elapsedMs: Math.round((performance.now() - start) * 100) / 100,
      };
    }

    return {
      items: [],
      source: 'none',
      elapsedMs: Math.round((performance.now() - start) * 100) / 100,
    };
  }

  /**
   * Validates GS1 check digit, checks local SQLite, then falls back to OFF v2 barcode API.
   */
  async function lookupBarcodeCombined(rawCode, { signal } = {}) {
    const code = normalizeBarcode(rawCode);
    if (!validateBarcodeCheckDigit(code)) {
      throw new AppError(
        'INVALID_BARCODE',
        400,
        'That barcode check digit does not look valid. Please check the digits.'
      );
    }

    if (productsDb?.available) {
      const localHit = productsDb.findByBarcode(code);
      if (localHit) {
        const product = attachShapeRecipe(
          { ...localHit, nutritionSource: 'from-packet', barcode: localHit.barcode || code },
          true
        );
        return {
          found: true,
          product,
          nutritionSource: 'from-packet',
        };
      }
    }

    if (offClient) {
      const remoteRes = await offClient.lookupBarcode(code, { signal });
      if (remoteRes.found && remoteRes.product) {
        const product = attachShapeRecipe(
          { ...remoteRes.product, nutritionSource: 'from-packet', barcode: remoteRes.product.barcode || code },
          true
        );
        return {
          found: true,
          product,
          nutritionSource: 'from-packet',
        };
      }
    }

    return {
      found: false,
      product: null,
      nutritionSource: null,
    };
  }

  /**
   * Full resolution chain (Brief Point 1, 2, 3, 10):
   * - First classify `form` (fresh_dish, restaurant_dish, fruit, packaged, drink) and `category`.
   * - Product file & Open Food Facts are ONLY used for packaged foods and packaged drinks,
   *   and ONLY when the product's own category fits and every food-naming word matches as the food
   *   (never merely as a flavour like "pizza flavour").
   * - Fresh dishes, restaurant dishes, fruit, and fresh drinks use dishCatalog, then Gemini estimate.
   * - Plain-code nutrition math always computes totals from per100g * grams / 100.
   */
  async function resolveProduct({
    query: rawQuery,
    quantity = 1,
    unit = undefined,
    transcript = '',
    form = undefined,
    category = undefined,
    isPackaged = undefined,
    brand = undefined,
    includeShape = true,
    allowGemini = true,
    savedProducts = [],
    onBeforeGemini = null,
    signal,
  } = {}) {
    const query = normalizeText(rawQuery);
    if (!query) {
      return {
        product: null,
        item: null,
        nutritionSource: null,
        candidates: [],
        needsBrandChoice: false,
        shapeRecipe: null,
      };
    }

    const userText = normalizeText(transcript || '');
    const leadFromQuery = extractLeadingAmountAndUnit(query);
    const parsedPre = reapplyAmountFromTranscript(userText || query, {
      item: query,
      brand: brand || '',
      category: category || '',
      form: form || '',
      unit,
    });
    const hasExplicitPre = parsedPre.parsed?.explicit && Number(parsedPre.parsed.amount) > 0;
    const effectiveQuantityInput =
      hasExplicitPre && (!Number.isFinite(Number(quantity)) || Number(quantity) === 1 || Number(quantity) !== Number(parsedPre.parsed.amount))
        ? Number(parsedPre.parsed.amount)
        : (Number.isFinite(Number(quantity)) && Number(quantity) > 0 ? Number(quantity) : 1);
    const effectiveUnitInput =
      unit || (hasExplicitPre && parsedPre.parsed.unit ? parsedPre.parsed.unit : undefined);

    const priceHint = parsePricePackHint(userText || query);
    const baseQueryForStrip = leadFromQuery.explicit ? leadFromQuery.restQuery : query;
    const coreQueryRaw = stripUnitAndQuantityPrefix(baseQueryForStrip) || baseQueryForStrip || query;
    const coreQuery = stripPricePhrase(coreQueryRaw) || coreQueryRaw;
    quantity = effectiveQuantityInput;
    unit = effectiveUnitInput;
    const classification = inferFoodFormAndCategory({
      query: coreQuery,
      brand,
      unit,
      form,
      category,
      isPackaged,
    });
    const effectiveForm = classification.form;
    const effectiveCategory = classification.category;
    const effectivePackaged = classification.isPackaged;
    const allowDb = canUseProductDatabase({ form: effectiveForm, isPackaged: effectivePackaged });

    const isMaggiQuery = /\bmaggi\b/i.test(coreQuery);
    const isPizzaQuery = /\bpizza\b/i.test(coreQuery) || effectiveCategory === 'pizza';
    const isMomosQuery = /\bmomos?|dumplings?\b/i.test(coreQuery) || effectiveCategory === 'momo';
    const isChipsQuery = effectiveCategory === 'chips';
    const mentionsBrand =
      Boolean(brand && String(brand).trim()) ||
      KNOWN_BRAND_TOKENS_RE.test(coreQuery) ||
      hasKnownBrand(coreQuery);
    const isRestaurantBrand = RESTAURANT_BRAND_QUERY_RE.test(query);

    // ── BRANCH A: Non-packaged (fresh_dish, restaurant_dish, fruit, fresh drink) ──
    // NEVER touch products.sqlite.gz or Open Food Facts!
    if (!allowDb) {
      // A1. Check dish catalog first (skip for restaurant chain branded items like "Domino's pizza" or "KFC zinger")
      if (!isRestaurantBrand && dishCatalog) {
        const messMatch = dishCatalog.findExact(coreQuery);
        if (messMatch) {
          let product = dishCatalogMatchToProduct(messMatch, coreQuery);
          if (effectiveForm === 'fruit') {
            product = {
              ...product,
              form: 'fruit',
              category: 'fruit',
              unit: 'pieces',
              gramsPerUnit: getFruitTypicalGrams(coreQuery) || product.gramsPerUnit,
            };
          } else if (isMomosQuery) {
            product = {
              ...product,
              form: 'fresh_dish',
              category: 'momo',
              unit: 'pieces',
              gramsPerUnit: 25,
            };
          } else {
            product = {
              ...product,
              form: effectiveForm,
              category: effectiveCategory,
            };
          }
          product = attachShapeRecipe(product, includeShape);
          let effectiveUnit = unit || product.unit;
          let effectiveQty = Number(quantity) > 0 ? Number(quantity) : 1;
          if (isMomosQuery && effectiveUnit === 'plate') {
            effectiveUnit = 'pieces';
            effectiveQty = effectiveQty * 6;
          }
          const grams = gramsForQuantityAndUnit(product, effectiveQty, effectiveUnit, {
            form: effectiveForm,
            priceHint,
          });
          const totals = computeTotalsFromPer100g(product.per100g, grams);
          return {
            product,
            item: {
              item: product.displayName,
              count: effectiveQty,
              quantity: effectiveQty,
              unit: effectiveUnit,
              form: effectiveForm,
              category: effectiveCategory,
              ...totals,
              per100g: product.per100g,
              nutritionSource: 'typical-value',
              allergens: product.allergensKnown !== false ? product.allergens : [],
              allergensKnown: product.allergensKnown !== false,
              shapeRecipe: product.shapeRecipe,
            },
            nutritionSource: 'typical-value',
            candidates: [],
            needsBrandChoice: false,
            shapeRecipe: product.shapeRecipe,
          };
        }
      }

      // A2. Gemini estimate per piece/slice/plate/bowl (with weight check + 1 retry)
      if (allowGemini && aiClient) {
        const preferredUnit =
          unit ||
          (effectiveForm === 'fruit'
            ? 'pieces'
            : isPizzaQuery
              ? 'slice'
              : isMomosQuery
                ? 'pieces'
                : effectiveForm === 'drink'
                  ? 'glass'
                  : '');
        const estimated = await cachedEstimateProductAndShape({
          query: query,
          form: effectiveForm,
          category: effectiveCategory,
          requestedUnit: preferredUnit,
          includeShape,
          onBeforeGemini,
          signal,
        });
        if (estimated && (estimated.edible === 'no' || estimated.edible === 'cant_tell')) {
          return {
            product: null,
            item: null,
            edible: estimated.edible,
            message: estimated.message,
            unknownTerm: estimated.unknownTerm || null,
            nutritionSource: null,
            candidates: [],
            needsBrandChoice: false,
            shapeRecipe: null,
          };
        }
        if (estimated) {
          const product = attachShapeRecipe(
            { ...estimated, form: effectiveForm, category: effectiveCategory },
            includeShape
          );
          let effectiveUnit = unit || product.unit;
          let effectiveQty = Number(quantity) > 0 ? Number(quantity) : 1;
          if (effectiveForm === 'fruit' && !['pieces', 'slice', 'bowl'].includes(effectiveUnit)) {
            effectiveUnit = 'pieces';
          }
          if (isPizzaQuery && effectiveUnit !== 'slice') {
            effectiveUnit = 'slice';
          }
          if (isMomosQuery && effectiveUnit === 'plate') {
            effectiveUnit = 'pieces';
            effectiveQty = effectiveQty * 6;
          }
          if (effectiveForm === 'drink' && (effectiveUnit === 'katori' || effectiveUnit === 'grams' || effectiveUnit === 'g')) {
            effectiveUnit = 'ml';
          }
          const grams = gramsForQuantityAndUnit(product, effectiveQty, effectiveUnit, {
            form: effectiveForm,
            priceHint,
          });
          const totals = computeTotalsFromPer100g(product.per100g, grams);
          return {
            product,
            item: {
              item: product.displayName,
              count: effectiveQty,
              quantity: effectiveQty,
              unit: effectiveUnit,
              form: effectiveForm,
              category: effectiveCategory,
              ...totals,
              per100g: product.per100g,
              nutritionSource: 'gemini-estimate',
              allergens: [],
              allergensKnown: false,
              productId: product.id,
              brand: product.brand || '',
              brandResolved: true,
              needsBrandChoice: false,
              packGrams: product.packGrams,
              packSizesG: product.packSizesG,
              shapeRecipe: product.shapeRecipe,
            },
            nutritionSource: 'gemini-estimate',
            candidates: [product],
            needsBrandChoice: false,
            shapeRecipe: product.shapeRecipe,
          };
        }
      }

      return {
        product: null,
        item: null,
        nutritionSource: null,
        candidates: [],
        needsBrandChoice: false,
        shapeRecipe: null,
      };
    }

    // ── BRANCH B: Packaged foods & packaged drinks ──
    const usualDef = !mentionsBrand ? matchUsualCategory(coreQuery, effectiveCategory) : null;
    const isGeneric = Boolean(usualDef) || isGenericPackagedQuery(query);
    let candidates = [];

    // B1. If generic packaged category (all 20 categories), fetch real nutrition for usual first choices
    if (usualDef && productsDb?.available) {
      candidates = lookupUsualChoicesFromDb(usualDef, {
        productsDb,
        form: effectiveForm,
        category: effectiveCategory,
      });
    }

    // B2. Local SQLite FTS5 search (filtered by form/category & flavour-only guard)
    const searchQuery = isMaggiQuery && !/\bnoodles\b/i.test(coreQuery) ? `${coreQuery} noodles` : coreQuery;
    if (productsDb?.available && candidates.length < 6) {
      let localHits = productsDb.searchProducts(coreQuery, {
        limit: 12,
        form: effectiveForm,
        category: effectiveCategory,
      });
      if (localHits.length === 0 && searchQuery !== coreQuery) {
        localHits = productsDb.searchProducts(searchQuery, {
          limit: 12,
          form: effectiveForm,
          category: effectiveCategory,
        });
      }
      const seenIds = new Set(candidates.map((c) => c.id));
      const seenLabels = new Set(
        candidates
          .map((c) => String(c.choiceLabel || shortenChoiceLabel(c, usualDef ? usualDef.key : effectiveCategory) || '').trim().toLowerCase())
          .filter(Boolean)
      );
      for (const hit of localHits) {
        if (seenIds.has(hit.id)) continue;
        const hitLabel = String(shortenChoiceLabel(hit, usualDef ? usualDef.key : effectiveCategory) || '').trim().toLowerCase();
        if (isGeneric && hitLabel && seenLabels.has(hitLabel)) continue;
        seenIds.add(hit.id);
        if (hitLabel) seenLabels.add(hitLabel);
        candidates.push(hit);
      }
    }

    candidates = prioritizeSavedProducts(candidates, savedProducts);

    // Special rule: "a packet of Maggi" is 70 g dry.
    if (isMaggiQuery && candidates.length > 0 && !/\b(cup|cuppa)\b/i.test(coreQuery)) {
      candidates = candidates.map((c) => {
        if (/\bmaggi\b/i.test(`${c.name} ${c.brand}`) && c.unit === 'packet') {
          const dryPack = c.packGrams && c.packGrams >= 35 && c.packGrams <= 140 ? c.packGrams : 70;
          return { ...c, gramsPerUnit: dryPack, packGrams: dryPack };
        }
        return c;
      });
    }

    // Helper to build a typical-value product under the exact read/typed name
    // when an unknown brand does not match any stored product.
    function medianOf(nums) {
      const sorted = nums.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
      if (sorted.length === 0) return 0;
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? sorted[mid] : round1((sorted[mid - 1] + sorted[mid]) / 2);
    }

    function buildTypicalProductUnderReadName({ readName, readBrand, category: cat, closestCandidates = [], packGrams: rawPack = null }) {
      const fallbackPer100 =
        cat === 'chips' || /\bchips?|crisps?\b/i.test(readName)
          ? { kcal: 530, protein: 6.5, carbs: 55, fat: 32 }
          : cat === 'biscuits' || /\bbiscuits?|cookies?\b/i.test(readName)
            ? { kcal: 470, protein: 7, carbs: 70, fat: 18 }
            : cat === 'juice' || cat === 'cold_drink'
              ? { kcal: 45, protein: 0.3, carbs: 11, fat: 0 }
              : { kcal: 350, protein: 7, carbs: 50, fat: 13 };
      const validCands = (closestCandidates || []).filter((c) => c?.per100g && Number.isFinite(c.per100g.kcal));
      const per100g = validCands.length > 0
        ? {
            kcal: Math.round(medianOf(validCands.map((c) => c.per100g.kcal))),
            protein: round1(medianOf(validCands.map((c) => c.per100g.protein))),
            carbs: round1(medianOf(validCands.map((c) => c.per100g.carbs))),
            fat: round1(medianOf(validCands.map((c) => c.per100g.fat))),
          }
        : fallbackPer100;
      const cleanRead = String(readName || '').trim() || 'Packaged food';
      const displayName = buildShortDisplayName(cleanRead, readBrand || '');
      const inferred = inferUnitAndGrams({
        name: displayName,
        brand: readBrand || '',
        category: cat || '',
        pack_g: rawPack,
      });
      const slug = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'typical';
      return attachShapeRecipe(
        {
          id: `typical:${slug}`,
          name: displayName,
          brand: readBrand || '',
          displayName,
          india: true,
          per100g,
          unit: inferred.unit,
          gramsPerUnit: inferred.gramsPerUnit,
          packGrams: inferred.packGrams,
          packSizesG: inferred.packGrams ? [inferred.packGrams] : [],
          allergens: [],
          allergensKnown: false,
          nutritionSource: 'typical-value',
          category: cat || '',
          barcode: null,
          shapeRecipe: null,
        },
        includeShape
      );
    }

    // Strict compatibility gate (Point 1) + strict brand match gate (Item 3)
    const leadingUnknownBrand = !brand ? extractLeadingUnknownBrand(coreQuery) : null;
    const targetBrand = brand || leadingUnknownBrand?.brand || '';
    const genericWithoutBrand = leadingUnknownBrand?.genericName || coreQuery;

    const compatibleCandidates = candidates.filter((c) =>
      usualDef
        ? true
        : isProductCompatibleWithQuery({
            query: coreQuery,
            product: c,
            form: effectiveForm,
            category: effectiveCategory,
          })
    );

    const brandFilteredCandidates = targetBrand
      ? compatibleCandidates.filter((c) => doesBrandMatchProduct(targetBrand, c))
      : compatibleCandidates;

    let chosen = brandFilteredCandidates.length > 0 && (usualDef || isGoodLocalHit(coreQuery, brandFilteredCandidates))
      ? brandFilteredCandidates[0]
      : null;

    // B3. Remote Open Food Facts fallback (with exact same strict compatibility + brand gate!)
    if (!chosen && offClient) {
      const remoteRes = await offClient.searchRemote(coreQuery, { limit: 8, signal });
      const compatibleRemote = (remoteRes.items || []).filter((item) =>
        isProductCompatibleWithQuery({
          query: coreQuery,
          product: item,
          form: effectiveForm,
          category: effectiveCategory,
        })
      );
      const brandMatchedRemote = targetBrand
        ? compatibleRemote.filter((item) => doesBrandMatchProduct(targetBrand, item))
        : compatibleRemote;
      if (brandMatchedRemote.length > 0) {
        candidates = prioritizeSavedProducts(brandMatchedRemote, savedProducts);
        chosen = candidates[0];
      }
    }

    // Item 3: Unknown typed brand with no matching product — NEVER substitute another brand!
    if (!chosen && targetBrand && !usualDef) {
      let closestChoices = compatibleCandidates.filter((c) => !doesBrandMatchProduct(targetBrand, c));
      if (closestChoices.length === 0 && productsDb?.available && genericWithoutBrand !== coreQuery) {
        closestChoices = productsDb.searchProducts(genericWithoutBrand, {
          limit: 6,
          form: effectiveForm,
          category: effectiveCategory,
        });
      }
      if (closestChoices.length > 0) {
        const readDisplay = buildShortDisplayName(coreQuery, brand || '');
        const typicalProd = buildTypicalProductUnderReadName({
          readName: readDisplay,
          readBrand: targetBrand,
          category: effectiveCategory,
          closestCandidates: closestChoices,
        });
        const effectiveUnit = unit || typicalProd.unit || 'packet';
        const grams = gramsForQuantityAndUnit(typicalProd, quantity, effectiveUnit, {
          form: effectiveForm,
          priceHint,
        });
        const totals = computeTotalsFromPer100g(typicalProd.per100g, grams);
        const count = Number(quantity) > 0 ? Number(quantity) : 1;
        const mismatchItem = syncItemGramsAndValues(
          {
            item: typicalProd.displayName,
            count,
            quantity: count,
            unit: effectiveUnit,
            form: effectiveForm,
            category: effectiveCategory,
            ...totals,
            per100g: typicalProd.per100g,
            nutritionSource: 'typical-value',
            allergens: [],
            allergensKnown: false,
            productId: null,
            brand: targetBrand,
            brandResolved: false,
            needsBrandChoice: true,
            brandMismatch: true,
            questionPrompt: 'Which one?',
            photoActionLabel: 'Photograph the nutrition table',
            packGrams: typicalProd.packGrams,
            packSizesG: typicalProd.packSizesG,
            shapeRecipe: typicalProd.shapeRecipe,
          },
          {
            perUnitGrams: PACK_CONTAINER_UNITS.has(effectiveUnit) ? grams / Math.max(1, count) : null,
            totalGrams: grams,
            count,
            unit: effectiveUnit,
            per100g: typicalProd.per100g,
          }
        );
        return {
          product: typicalProd,
          item: mismatchItem,
          nutritionSource: 'typical-value',
          candidates: closestChoices.slice(0, 6).map((c) => attachShapeRecipe(c, includeShape)),
          needsBrandChoice: true,
          brandMismatch: true,
          readName: typicalProd.displayName,
          readBrand: targetBrand,
          questionPrompt: 'Which one?',
          photoActionLabel: 'Photograph the nutrition table',
          shapeRecipe: typicalProd.shapeRecipe,
        };
      }
    }

    // B4. No good match -> single combined Gemini estimate+shape call (with weight retry!)
    if (!chosen && allowGemini && aiClient) {
      const estimated = await cachedEstimateProductAndShape({
        query: coreQuery,
        form: effectiveForm,
        category: effectiveCategory,
        requestedUnit: unit || (effectiveForm === 'drink' ? 'bottle' : ''),
        includeShape,
        onBeforeGemini,
        signal,
      });
      if (estimated && (estimated.edible === 'no' || estimated.edible === 'cant_tell')) {
        return {
          product: null,
          item: null,
          edible: estimated.edible,
          message: estimated.message,
          unknownTerm: estimated.unknownTerm || null,
          nutritionSource: null,
          candidates: [],
          needsBrandChoice: false,
          shapeRecipe: null,
        };
      }
      if (estimated) {
        chosen = estimated;
        candidates = [estimated];
      }
    }

    if (!chosen) {
      return {
        product: null,
        item: null,
        nutritionSource: null,
        candidates: [],
        needsBrandChoice: false,
        shapeRecipe: null,
      };
    }

    const finalCandidates = compatibleCandidates.length > 0 && chosen.nutritionSource !== 'gemini-estimate'
      ? compatibleCandidates
      : candidates;

    const product = attachShapeRecipe(
      { ...chosen, form: effectiveForm, category: chosen.category || effectiveCategory },
      includeShape
    );
    let effectiveUnit = unit || (isMaggiQuery ? 'packet' : isChipsQuery ? 'packet' : product.unit);
    if (priceHint === 5 || priceHint === 10) {
      effectiveUnit = 'small_packet';
    }
    if (effectiveForm === 'drink' && (effectiveUnit === 'katori' || effectiveUnit === 'grams' || effectiveUnit === 'g')) {
      effectiveUnit = 'ml';
    }
    let effectiveQty = Number(quantity) > 0 ? Number(quantity) : 1;
    // Re-apply user's amount from transcript/query against resolved product name/brand
    const reapplied = reapplyAmountFromTranscript(
      userText || query,
      { item: query, unit: effectiveUnit, quantity: effectiveQty, count: effectiveQty, brand: product.brand || brand || '', category: effectiveCategory, form: effectiveForm },
      product
    );
    if (reapplied.parsed?.explicit && Number(reapplied.parsed.amount) > 0) {
      effectiveQty = Number(reapplied.parsed.amount);
      if (reapplied.parsed.unit) {
        effectiveUnit = reapplied.parsed.unit;
      }
      if (effectiveForm === 'drink' && (effectiveUnit === 'katori' || effectiveUnit === 'grams' || effectiveUnit === 'g')) {
        effectiveUnit = 'ml';
      }
    }
    let grams = gramsForQuantityAndUnit(product, effectiveQty, effectiveUnit, {
      form: effectiveForm,
      priceHint,
    });
    let explicitPackWeight = null;
    const isExplicitWeightInput =
      (reapplied.parsed?.explicit && (reapplied.parsed.unit === 'grams' || reapplied.parsed.unit === 'ml')) ||
      unit === 'grams' ||
      unit === 'ml';
    if (isExplicitWeightInput) {
      const rawWeight = reapplied.parsed?.explicit ? reapplied.parsed.amount : quantity;
      const packWeight = Math.max(1, Math.min(2000, Math.round(Number(rawWeight) || grams || 50)));
      const containerUnit = getPackagedWeightContainerUnit(
        {
          item: product.displayName || product.name || query,
          brand: product.brand || brand || '',
          category: effectiveCategory || product.category || '',
          form: effectiveForm,
          unit: product.unit,
          isPackaged: true,
        },
        reapplied.parsed?.unit === 'ml' || unit === 'ml' ? 'ml' : 'grams'
      );
      if (containerUnit) {
        effectiveUnit = containerUnit;
        effectiveQty = 1;
        grams = packWeight;
        explicitPackWeight = packWeight;
      }
    }
    if (effectiveUnit === 'small_packet' && grams / Math.max(1, effectiveQty) >= 60) {
      effectiveUnit = 'packet';
    }
    if (effectiveUnit === 'plate' && !isPlateUnitDish(product.displayName || product.name, dishCatalog)) {
      const targetUnit = getCanonicalDishUnit(product.displayName || product.name, 'plate', {
        allowUserUnit: false,
        dishCatalog,
      });
      const converted = convertGramsToUnitQty(
        product.displayName || product.name,
        grams,
        targetUnit,
        product
      );
      effectiveUnit = targetUnit;
      effectiveQty = converted.quantity;
      grams = converted.grams;
    }
    const totals = computeTotalsFromPer100g(product.per100g, grams);

    const needsBrandChoice =
      isGeneric &&
      !mentionsBrand &&
      (Boolean(usualDef) || finalCandidates.length >= 2 || hasHighCalorieSpread(finalCandidates));

    const topCandidates = [];
    const seenTopLabels = new Set();
    for (const c of finalCandidates) {
      const shortLabel = usualDef
        ? (c.choiceLabel || shortenChoiceLabel(c, usualDef.key))
        : (c.displayName || c.name);
      const labelKey = String(shortLabel || '').trim().toLowerCase();
      if (needsBrandChoice && labelKey && seenTopLabels.has(labelKey)) continue;
      if (labelKey) seenTopLabels.add(labelKey);
      topCandidates.push({
        ...c,
        displayName: needsBrandChoice ? shortLabel : (c.displayName || c.name),
        choiceLabel: shortLabel,
        shapeRecipe: c.shapeRecipe || null,
      });
      if (topCandidates.length >= 6) break;
    }

    const resolvedItem = syncItemGramsAndValues(
      {
        item: product.displayName,
        count: effectiveQty,
        quantity: effectiveQty,
        unit: effectiveUnit,
        form: effectiveForm,
        category: effectiveCategory,
        ...totals,
        per100g: product.per100g,
        nutritionSource: product.nutritionSource,
        allergens: product.allergens,
        allergensKnown: product.allergensKnown,
        productId: needsBrandChoice ? null : product.id,
        brand: needsBrandChoice ? '' : product.brand,
        brandResolved: !needsBrandChoice,
        needsBrandChoice,
        packGrams: PACK_CONTAINER_UNITS.has(effectiveUnit)
          ? (explicitPackWeight !== null ? explicitPackWeight : Math.round((grams / Math.max(1, effectiveQty)) * 10) / 10)
          : product.packGrams,
        packSizesG: product.packSizesG,
        shapeRecipe: product.shapeRecipe,
        ...(userText ? { sourceTranscript: userText.slice(0, 240) } : {}),
      },
      {
        perUnitGrams: explicitPackWeight !== null ? explicitPackWeight : (PACK_CONTAINER_UNITS.has(effectiveUnit) ? grams / Math.max(1, effectiveQty) : null),
        totalGrams: grams,
        count: effectiveQty,
        unit: effectiveUnit,
        per100g: product.per100g,
      }
    );

    return {
      product,
      item: resolvedItem,
      nutritionSource: product.nutritionSource,
      candidates: topCandidates,
      needsBrandChoice,
      shapeRecipe: product.shapeRecipe,
    };
  }

  /**
   * Reads a packet photo (optional hint barcode already read by browser BarcodeDetector).
   * Never writes photo to disk or logs it.
   */
  async function readPacketPhotoCombined({
    imageBuffer,
    mimeType,
    hintBarcode = null,
    onBeforeGemini = null,
    signal,
  } = {}) {
    let barcode = null;
    if (hintBarcode && validateBarcodeCheckDigit(hintBarcode)) {
      barcode = normalizeBarcode(hintBarcode);
    }

    // Fast path: client BarcodeDetector already supplied a valid barcode and DB/OFF has it.
    let barcodeResult = null;
    if (barcode) {
      barcodeResult = await lookupBarcodeCombined(barcode, { signal });
      if (barcodeResult.found && barcodeResult.product && !imageBuffer) {
        return {
          product: barcodeResult.product,
          nutritionTable: null,
          barcode,
          needsConfirm: false,
          plausibilityWarning: null,
          nutritionSource: 'from-packet',
          candidates: [barcodeResult.product],
        };
      }
    }

    let photoRead = null;
    if (imageBuffer && mimeType && aiClient && !(barcodeResult?.found && barcodeResult.product)) {
      if (typeof onBeforeGemini === 'function') {
        onBeforeGemini();
      }
      photoRead = await readPacketPhoto({
        aiClient,
        model,
        imageBuffer,
        mimeType,
        signal,
        limitTracker,
        lastResort,
        now,
        sleep,
        setTimer,
        clearTimer,
      });
    }

    if (!barcode && photoRead?.barcode) {
      barcode = photoRead.barcode;
      barcodeResult = await lookupBarcodeCombined(barcode, { signal });
    }

    const barcodeProduct = barcodeResult?.found ? barcodeResult.product : null;
    const printedPer100g = photoRead?.nutritionTable?.per100g || null;
    const missingMacros = Array.isArray(photoRead?.missingMacros) ? photoRead.missingMacros : [];

    let product = null;
    let nutritionSource = null;
    let candidates = [];

    if (printedPer100g && !photoRead.needsConfirm) {
      const name = photoRead.name || barcodeProduct?.name || 'Packaged food';
      const brand = photoRead.brand || barcodeProduct?.brand || '';
      const category = photoRead.category || barcodeProduct?.category || '';
      const packG = photoRead.packGrams ?? barcodeProduct?.packGrams ?? null;
      const pieceG = photoRead.nutritionTable?.servingGrams ?? null;
      const { unit, gramsPerUnit, packGrams } = inferUnitAndGrams({
        name,
        brand,
        category,
        pack_g: packG,
        piece_g: pieceG,
        isLiquid: photoRead?.isLiquid,
        netQuantityText: photoRead?.netQuantityText,
      });
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'packet';
      product = attachShapeRecipe(
        {
          id: barcode ? `packet:${barcode}` : `packet:${slug}`,
          name,
          brand,
          displayName: buildShortDisplayName(name, brand),
          india: true,
          per100g: printedPer100g,
          ...(missingMacros.length > 0 ? { missingMacros } : {}),
          unit,
          gramsPerUnit,
          packGrams,
          packSizesG: packGrams ? [packGrams] : barcodeProduct?.packSizesG || [],
          allergens: photoRead.allergensKnown ? photoRead.allergens : barcodeProduct?.allergens || [],
          allergensKnown: photoRead.allergensKnown || Boolean(barcodeProduct?.allergensKnown),
          nutritionSource: 'from-packet',
          category,
          barcode: barcode || null,
          shapeRecipe: null,
        },
        true
      );
      nutritionSource = 'from-packet';
      candidates = [product];
    } else if (photoRead?.needsConfirm && photoRead?.nutritionTable) {
      // Do NOT silently drop implausible printed numbers: return them with needsConfirm: true.
      const name = photoRead.name || barcodeProduct?.name || 'Packaged food';
      const brand = photoRead.brand || barcodeProduct?.brand || '';
      const category = photoRead.category || barcodeProduct?.category || '';
      const packG = photoRead.packGrams ?? barcodeProduct?.packGrams ?? null;
      const { unit, gramsPerUnit, packGrams } = inferUnitAndGrams({
        name,
        brand,
        category,
        pack_g: packG,
        piece_g: photoRead.nutritionTable.servingGrams,
        isLiquid: photoRead?.isLiquid,
        netQuantityText: photoRead?.netQuantityText,
      });
      product = attachShapeRecipe(
        {
          id: barcode ? `packet:${barcode}` : 'packet:confirm',
          name,
          brand,
          displayName: buildShortDisplayName(name, brand),
          india: true,
          per100g: printedPer100g || photoRead.nutritionTable.printed,
          ...(missingMacros.length > 0 ? { missingMacros } : {}),
          unit,
          gramsPerUnit,
          packGrams,
          packSizesG: packGrams ? [packGrams] : [],
          allergens: photoRead.allergensKnown ? photoRead.allergens : barcodeProduct?.allergens || [],
          allergensKnown: photoRead.allergensKnown || Boolean(barcodeProduct?.allergensKnown),
          nutritionSource: 'from-packet',
          category,
          barcode: barcode || null,
          shapeRecipe: null,
        },
        true
      );
      nutritionSource = 'from-packet';
      candidates = barcodeProduct ? [product, barcodeProduct] : [product];
    } else if (barcodeProduct) {
      product = barcodeProduct;
      nutritionSource = 'from-packet';
      candidates = [barcodeProduct];
    } else if (photoRead?.name) {
      // Front-of-pack only: search local DB / OFF by read brand + product name.
      const searchText = [photoRead.brand, photoRead.name].filter(Boolean).join(' ');
      const searched = await searchProductsCombined(searchText, {
        limit: 6,
        allowRemote: true,
        signal,
      });
      const allSearched = searched.items.map((item) => attachShapeRecipe(item, true));

      if (photoRead.brand) {
        const brandMatched = allSearched.filter((item) => doesBrandMatchProduct(photoRead.brand, item));
        if (brandMatched.length > 0) {
          candidates = brandMatched;
          product = brandMatched[0];
          nutritionSource = product.nutritionSource;
        } else {
          // Brand read from packet does NOT match any DB product: NEVER substitute another brand!
          let closest = allSearched;
          if (closest.length === 0) {
            const byName = await searchProductsCombined(photoRead.name, {
              limit: 6,
              allowRemote: true,
              signal,
            });
            closest = byName.items.map((item) => attachShapeRecipe(item, true));
          }
          const readDisplay = buildShortDisplayName(photoRead.name, photoRead.brand);
          const validCands = closest.filter((c) => c?.per100g && Number.isFinite(c.per100g.kcal));
          const median = (vals) => {
            const s = vals.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
            if (!s.length) return 0;
            const m = Math.floor(s.length / 2);
            return s.length % 2 === 1 ? s[m] : round1((s[m - 1] + s[m]) / 2);
          };
          const per100g = validCands.length > 0
            ? {
                kcal: Math.round(median(validCands.map((c) => c.per100g.kcal))),
                protein: round1(median(validCands.map((c) => c.per100g.protein))),
                carbs: round1(median(validCands.map((c) => c.per100g.carbs))),
                fat: round1(median(validCands.map((c) => c.per100g.fat))),
              }
            : { kcal: 500, protein: 7, carbs: 58, fat: 26 };
          const inferred = inferUnitAndGrams({
            name: readDisplay,
            brand: photoRead.brand,
            category: photoRead.category || '',
            pack_g: photoRead.packGrams ?? null,
            isLiquid: photoRead.isLiquid,
            netQuantityText: photoRead.netQuantityText,
          });
          const slug = readDisplay.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'packet';
          const typicalProduct = attachShapeRecipe(
            {
              id: `typical:${slug}`,
              name: readDisplay,
              brand: photoRead.brand,
              displayName: readDisplay,
              india: true,
              per100g,
              unit: inferred.unit,
              gramsPerUnit: inferred.gramsPerUnit,
              packGrams: inferred.packGrams,
              packSizesG: inferred.packGrams ? [inferred.packGrams] : [],
              allergens: [],
              allergensKnown: false,
              nutritionSource: 'typical-value',
              category: photoRead.category || '',
              barcode: barcode || null,
              shapeRecipe: null,
            },
            true
          );
          return {
            product: typicalProduct,
            nutritionTable: null,
            barcode: barcode || null,
            needsConfirm: false,
            plausibilityWarning: null,
            nutritionSource: 'typical-value',
            candidates: closest.slice(0, 6),
            needsBrandChoice: true,
            brandMismatch: true,
            readName: readDisplay,
            readBrand: photoRead.brand,
            questionPrompt: 'Which one?',
            photoActionLabel: 'Photograph the nutrition table',
          };
        }
      } else {
        candidates = allSearched;
        product = candidates[0] || null;
        nutritionSource = product ? product.nutritionSource : null;
      }
    }

    return {
      product,
      nutritionTable: photoRead?.nutritionTable || null,
      ...(missingMacros.length > 0 ? { missingMacros } : {}),
      barcode: barcode || null,
      needsConfirm: Boolean(photoRead?.needsConfirm),
      plausibilityWarning: photoRead?.plausibilityWarning || null,
      nutritionSource,
      candidates: candidates.slice(0, 6),
    };
  }

  return {
    searchProductsCombined,
    lookupBarcodeCombined,
    resolveProduct,
    readPacketPhotoCombined,
  };
}

/**
 * Builds the Express router to mount at `/api/products`.
 */
export function createProductsRouter({
  productResolver = null,
  productsDb = null,
  offClient = null,
  aiClient = null,
  config = null,
  dishCatalog = null,
  rateLimiter = null,
  foodsResolveRateLimiter = null,
  uploadPhotoMiddleware = null,
  limitTracker = null,
  lastResort = null,
  now = () => Date.now(),
  sleep = abortableSleep,
  setTimer = globalThis.setTimeout,
  clearTimer = globalThis.clearTimeout,
} = {}) {
  const router = express.Router();
  const resolver =
    productResolver ??
    createProductResolver({
      productsDb,
      offClient,
      aiClient,
      config,
      dishCatalog,
      limitTracker,
      lastResort,
      now,
      sleep,
      setTimer,
      clearTimer,
    });

  function checkLookupLimit(req, res, next) {
    if (!foodsResolveRateLimiter) {
      next();
      return;
    }
    try {
      foodsResolveRateLimiter.consume(req.ip);
      next();
    } catch (err) {
      const appErr = mapToAppError(err);
      res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
    }
  }

  function checkGeminiRateLimit(req) {
    if (!rateLimiter) return;
    rateLimiter.consume({
      ip: req.ip,
      deviceId: req.get('x-device-id'),
    });
  }

  // GET /api/products/search?q=<q>&limit=<n>&remote=<0|1>
  router.get('/search', checkLookupLimit, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const rawLimit = Number(req.query.limit);
    const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(30, rawLimit) : 12;
    const allowRemote = req.query.remote === '1';

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) {
        abortController.abort(new DOMException('Client disconnected', 'AbortError'));
      }
    };
    res.on('close', onClose);

    try {
      const result = await resolver.searchProductsCombined(query, {
        limit,
        allowRemote,
        signal: abortController.signal,
      });
      if (!res.writableEnded && !res.destroyed) {
        res.status(200).json(result);
      }
    } catch (err) {
      if (abortController.signal.aborted && isAbortError(err)) return;
      const appErr = err instanceof AppError ? err : mapToAppError(err);
      if (!res.headersSent) {
        res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
      }
    } finally {
      res.off('close', onClose);
    }
  });

  // GET /api/products/barcode/:code
  router.get('/barcode/:code', checkLookupLimit, async (req, res) => {
    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) {
        abortController.abort(new DOMException('Client disconnected', 'AbortError'));
      }
    };
    res.on('close', onClose);

    try {
      const result = await resolver.lookupBarcodeCombined(req.params.code, {
        signal: abortController.signal,
      });
      if (!res.writableEnded && !res.destroyed) {
        res.status(200).json(result);
      }
    } catch (err) {
      if (abortController.signal.aborted && isAbortError(err)) return;
      const appErr = err instanceof AppError ? err : mapToAppError(err);
      if (!res.headersSent) {
        res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
      }
    } finally {
      res.off('close', onClose);
    }
  });

  // POST /api/products/resolve
  router.post('/resolve', express.json({ limit: '64kb' }), checkLookupLimit, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const query = normalizeText(body.query);
    if (!query) {
      res.status(400).json(formatErrorBody('INVALID_REQUEST', 'Please provide a food query.'));
      return;
    }

    const quantity =
      body.quantity !== undefined && Number.isFinite(Number(body.quantity)) && Number(body.quantity) > 0
        ? Math.min(5000, Number(body.quantity))
        : 1;
    const unit = typeof body.unit === 'string' && body.unit.trim()
      ? body.unit.trim().toLowerCase().slice(0, 24)
      : undefined;
    const form = typeof body.form === 'string' && body.form.trim()
      ? body.form.trim().toLowerCase().slice(0, 24)
      : undefined;
    const category = typeof body.category === 'string' && body.category.trim()
      ? body.category.trim().toLowerCase().slice(0, 40)
      : undefined;
    const isPackaged = typeof body.isPackaged === 'boolean' ? body.isPackaged : undefined;
    const brand = typeof body.brand === 'string' && body.brand.trim()
      ? body.brand.trim().slice(0, 60)
      : undefined;
    const transcript = typeof body.transcript === 'string' && body.transcript.trim()
      ? body.transcript.trim().slice(0, 240)
      : '';
    const includeShape = body.includeShape !== false;
    const allowGemini = body.allowGemini !== false;
    const savedProducts = Array.isArray(body.savedProducts) ? body.savedProducts.slice(0, 30) : [];

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) {
        abortController.abort(new DOMException('Client disconnected', 'AbortError'));
      }
    };
    res.on('close', onClose);

    try {
      const result = await resolver.resolveProduct({
        query,
        quantity,
        unit,
        transcript,
        form,
        category,
        isPackaged,
        brand,
        includeShape,
        allowGemini,
        savedProducts,
        onBeforeGemini: () => checkGeminiRateLimit(req),
        signal: abortController.signal,
      });
      if (!res.writableEnded && !res.destroyed) {
        res.status(200).json(result);
      }
    } catch (err) {
      if (abortController.signal.aborted && isAbortError(err)) return;
      const appErr = err instanceof AppError ? err : mapToAppError(err);
      if (!res.headersSent) {
        res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
      }
    } finally {
      res.off('close', onClose);
    }
  });

  // POST /api/products/packet-photo
  const packetHandlers = [];
  if (uploadPhotoMiddleware) {
    packetHandlers.push(uploadPhotoMiddleware);
  }
  packetHandlers.push(async (req, res) => {
    const file = req.file;
    const detectedMime =
      file && Buffer.isBuffer(file.buffer) && file.buffer.length > 0
        ? detectImageMimeType(file.buffer)
        : null;
    const rawHintBarcode =
      typeof req.body?.barcode === 'string' && req.body.barcode.trim()
        ? req.body.barcode.trim()
        : null;

    if (!detectedMime && !rawHintBarcode) {
      res
        .status(400)
        .json(
          formatErrorBody(
            'INVALID_FILE',
            'Please upload a valid JPEG, PNG, or WebP packet photo.'
          )
        );
      return;
    }

    if (rawHintBarcode && !validateBarcodeCheckDigit(rawHintBarcode)) {
      if (!detectedMime) {
        res
          .status(400)
          .json(
            formatErrorBody(
              'INVALID_BARCODE',
              'That barcode check digit does not look valid. Please check the digits.'
            )
          );
        return;
      }
    }

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) {
        abortController.abort(new DOMException('Client disconnected', 'AbortError'));
      }
    };
    res.on('close', onClose);

    try {
      const result = await resolver.readPacketPhotoCombined({
        imageBuffer: detectedMime ? file.buffer : null,
        mimeType: detectedMime,
        hintBarcode: rawHintBarcode,
        onBeforeGemini: () => checkGeminiRateLimit(req),
        signal: abortController.signal,
      });
      if (!res.writableEnded && !res.destroyed) {
        res.status(200).json(result);
      }
    } catch (err) {
      if (abortController.signal.aborted && isAbortError(err)) return;
      const appErr = err instanceof AppError ? err : mapToAppError(err);
      if (!res.headersSent) {
        res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
      }
    } finally {
      res.off('close', onClose);
    }
  });

  router.post('/packet-photo', ...packetHandlers);

  return router;
}
