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
import { round1 } from './calculate.js';
import { DEFAULT_TEXT_MODEL } from './config.js';
import { AppError, formatErrorBody, isAbortError, mapToAppError } from './errors.js';
import { detectImageMimeType } from './imageValidation.js';
import {
  buildShortDisplayName,
  inferUnitAndGrams,
  normalizeBarcode,
  validateBarcodeCheckDigit,
} from './productsDb.js';
import { estimateProductAndShape, readPacketPhoto } from './productEstimate.js';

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
  return {
    grams: Math.round(safeGrams),
    kcal: Math.round(factor * per100g.kcal),
    protein: round1(factor * per100g.protein),
    carbs: round1(factor * per100g.carbs),
    fat: round1(factor * per100g.fat),
  };
}

function gramsForQuantityAndUnit(product, quantity, requestedUnit) {
  const qty = Number.isFinite(Number(quantity)) && Number(quantity) > 0 ? Number(quantity) : 1;
  const unit = typeof requestedUnit === 'string' && requestedUnit.trim()
    ? requestedUnit.trim().toLowerCase()
    : product.unit;

  const isMaggi = /\bmaggi\b/i.test(`${product.name || ''} ${product.brand || ''}`);

  if (unit === 'g' || unit === 'gm' || unit === 'gms' || unit === 'gram' || unit === 'grams' || unit === 'ml') {
    return Math.round(qty);
  }
  if (unit === 'packet' || unit === 'pack' || unit === 'full_packet') {
    if (isMaggi) {
      return Math.round(qty * (product.packGrams >= 35 && product.packGrams <= 140 ? product.packGrams : 70));
    }
    const perPack = product.packGrams || (product.unit === 'packet' ? product.gramsPerUnit : product.gramsPerUnit);
    return Math.round(qty * (perPack || 30));
  }
  if (unit === 'small_packet') {
    if (Array.isArray(product.packSizesG) && product.packSizesG.length > 0) {
      return Math.round(qty * product.packSizesG[0]);
    }
    return Math.round(qty * Math.min(product.packGrams || product.gramsPerUnit || 30, 50));
  }
  if (unit === 'bottle' || unit === 'can') {
    return Math.round(qty * (product.packGrams || product.gramsPerUnit || 250));
  }
  if (unit === 'scoop') {
    return Math.round(qty * (product.unit === 'scoop' ? product.gramsPerUnit : 30));
  }
  if (unit === 'bar') {
    return Math.round(qty * (product.unit === 'bar' ? product.gramsPerUnit : product.packGrams || 40));
  }
  if (unit === 'slice') {
    return Math.round(qty * (product.unit === 'slice' ? product.gramsPerUnit : 35));
  }
  if (unit === 'cup') {
    return Math.round(qty * (product.unit === 'cup' ? product.gramsPerUnit : 150));
  }
  if (unit === 'glass') {
    return Math.round(qty * (product.unit === 'bottle' ? Math.min(product.packGrams || 200, 250) : 200));
  }
  if (unit === 'bowl' || unit === 'katori') {
    return Math.round(qty * 150);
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
  if (KNOWN_BRAND_TOKENS_RE.test(core)) return false;
  return GENERIC_PACKAGED_TERMS.has(core);
}

function dishCatalogMatchToProduct(match) {
  return {
    id: `typical:${match.dish.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name: match.dish,
    brand: '',
    displayName: match.dish,
    india: true,
    per100g: { ...match.per100g },
    unit: match.unit === 'glass' || match.unit === 'tablespoon' || match.unit === 'handful'
      ? 'cup'
      : match.unit,
    gramsPerUnit: match.gramsPerUnit,
    packGrams: null,
    packSizesG: [],
    allergens: [...(match.allergens ?? [])],
    allergensKnown: true,
    nutritionSource: 'typical-value',
    category: 'mess-dish',
    barcode: null,
    shapeRecipe: findHandmadeShapeRecipe(match.dish) || null,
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
} = {}) {
  const model = config?.textLogModel || DEFAULT_TEXT_MODEL;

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
   * Full resolution chain: mess dish (unless packaged/Maggi dry packet) -> local SQLite
   * -> remote OFF search -> single combined Gemini estimate+shape call.
   * Always computes meal item totals strictly in plain code.
   */
  async function resolveProduct({
    query: rawQuery,
    quantity = 1,
    unit = undefined,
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

    const coreQuery = stripUnitAndQuantityPrefix(query) || query;
    const isMaggiQuery = /\bmaggi\b/i.test(coreQuery);
    const mentionsPackaged = PACKAGED_HINT_RE.test(query) || unit === 'packet' || unit === 'small_packet' || unit === 'bottle' || unit === 'can' || unit === 'bar' || unit === 'scoop';
    const mentionsBrand = KNOWN_BRAND_TOKENS_RE.test(coreQuery);
    const isGeneric = isGenericPackagedQuery(query);

    // 1. Check mess dish catalog first ONLY when query is NOT explicitly branded/packaged/dry-Maggi.
    if (!mentionsBrand && !mentionsPackaged && !isGeneric && !isMaggiQuery && dishCatalog) {
      const messMatch = dishCatalog.findExact(coreQuery);
      if (messMatch) {
        const product = attachShapeRecipe(dishCatalogMatchToProduct(messMatch), includeShape);
        const grams = gramsForQuantityAndUnit(product, quantity, unit);
        const totals = computeTotalsFromPer100g(product.per100g, grams);
        return {
          product,
          item: {
            item: product.displayName,
            count: Number(quantity) > 0 ? Number(quantity) : 1,
            unit: unit || product.unit,
            ...totals,
            per100g: product.per100g,
            nutritionSource: 'typical-value',
            allergens: product.allergens,
            allergensKnown: true,
            shapeRecipe: product.shapeRecipe,
          },
          nutritionSource: 'typical-value',
          candidates: [],
          needsBrandChoice: false,
          shapeRecipe: product.shapeRecipe,
        };
      }
    }

    // 2. Local SQLite FTS5 search.
    const localSearchQuery = isMaggiQuery && !/\bnoodles\b/i.test(coreQuery) ? `${coreQuery} noodles` : coreQuery;
    let candidates = productsDb?.available
      ? productsDb.searchProducts(coreQuery, { limit: 12 })
      : [];
    if (candidates.length === 0 && localSearchQuery !== coreQuery && productsDb?.available) {
      candidates = productsDb.searchProducts(localSearchQuery, { limit: 12 });
    }

    candidates = prioritizeSavedProducts(candidates, savedProducts);

    // Special rule (brief item 8): "a packet of Maggi" is 70 g dry.
    if (isMaggiQuery && candidates.length > 0 && !/\b(cup|cuppa)\b/i.test(coreQuery)) {
      candidates = candidates.map((c) => {
        if (/\bmaggi\b/i.test(`${c.name} ${c.brand}`) && c.unit === 'packet') {
          const dryPack = c.packGrams && c.packGrams >= 35 && c.packGrams <= 140 ? c.packGrams : 70;
          return { ...c, gramsPerUnit: dryPack, packGrams: dryPack };
        }
        return c;
      });
    }

    let chosen = isGoodLocalHit(coreQuery, candidates) ? candidates[0] : null;

    // 3. Remote Open Food Facts fallback if nothing good in local DB.
    if (!chosen && offClient) {
      const remoteRes = await offClient.searchRemote(coreQuery, { limit: 8, signal });
      if (remoteRes.items.length > 0) {
        candidates = prioritizeSavedProducts(remoteRes.items, savedProducts);
        chosen = candidates[0];
      }
    }

    // 4. Single combined Gemini fallback (`gemini-3.1-flash-lite`, NO Google Search).
    if (!chosen && allowGemini && aiClient) {
      if (typeof onBeforeGemini === 'function') {
        onBeforeGemini();
      }
      const estimated = await estimateProductAndShape({
        aiClient,
        model,
        query: coreQuery,
        includeShape,
        signal,
      });
      if (estimated) {
        chosen = estimated;
        candidates = [estimated];
      }
    }

    // 5. Last resort: check dishCatalog if we skipped it earlier (e.g. "packet of poha" when not in OFF).
    if (!chosen && dishCatalog) {
      const messFallback = dishCatalog.findExact(coreQuery);
      if (messFallback) {
        let product = dishCatalogMatchToProduct(messFallback);
        if (isMaggiQuery && (mentionsPackaged || unit === 'packet')) {
          // Ensure dry Maggi packet isn't mis-sized as cooked katori.
          product = {
            ...product,
            unit: 'packet',
            gramsPerUnit: 70,
            packGrams: 70,
            packSizesG: [70],
          };
        }
        product = attachShapeRecipe(product, includeShape);
        const grams = gramsForQuantityAndUnit(product, quantity, unit);
        const totals = computeTotalsFromPer100g(product.per100g, grams);
        return {
          product,
          item: {
            item: product.displayName,
            count: Number(quantity) > 0 ? Number(quantity) : 1,
            unit: unit || product.unit,
            ...totals,
            per100g: product.per100g,
            nutritionSource: 'typical-value',
            allergens: product.allergens,
            allergensKnown: true,
            shapeRecipe: product.shapeRecipe,
          },
          nutritionSource: 'typical-value',
          candidates: [],
          needsBrandChoice: false,
          shapeRecipe: product.shapeRecipe,
        };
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

    const product = attachShapeRecipe(chosen, includeShape);
    const effectiveUnit = unit || (isMaggiQuery && mentionsPackaged ? 'packet' : product.unit);
    const grams = gramsForQuantityAndUnit(product, quantity, effectiveUnit);
    const totals = computeTotalsFromPer100g(product.per100g, grams);

    const needsBrandChoice =
      isGeneric &&
      !mentionsBrand &&
      candidates.length >= 2 &&
      hasHighCalorieSpread(candidates);

    const topCandidates = candidates.slice(0, 6).map((c) => ({
      ...c,
      shapeRecipe: c.shapeRecipe || null,
    }));

    return {
      product,
      item: {
        item: product.displayName,
        count: Number(quantity) > 0 ? Number(quantity) : 1,
        unit: effectiveUnit,
        ...totals,
        per100g: product.per100g,
        nutritionSource: product.nutritionSource,
        allergens: product.allergens,
        allergensKnown: product.allergensKnown,
        productId: needsBrandChoice ? null : product.id,
        brand: needsBrandChoice ? '' : product.brand,
        brandResolved: !needsBrandChoice,
        needsBrandChoice,
        packGrams: product.packGrams,
        packSizesG: product.packSizesG,
        shapeRecipe: product.shapeRecipe,
      },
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
      });
    }

    if (!barcode && photoRead?.barcode) {
      barcode = photoRead.barcode;
      barcodeResult = await lookupBarcodeCombined(barcode, { signal });
    }

    const barcodeProduct = barcodeResult?.found ? barcodeResult.product : null;
    const printedPer100g = photoRead?.nutritionTable?.per100g || null;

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
      });
      product = attachShapeRecipe(
        {
          id: barcode ? `packet:${barcode}` : 'packet:confirm',
          name,
          brand,
          displayName: buildShortDisplayName(name, brand),
          india: true,
          per100g: printedPer100g || photoRead.nutritionTable.printed,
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
      candidates = searched.items.map((item) => attachShapeRecipe(item, true));
      product = candidates[0] || null;
      nutritionSource = product ? product.nutritionSource : null;
    }

    return {
      product,
      nutritionTable: photoRead?.nutritionTable || null,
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
