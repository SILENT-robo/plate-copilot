/**
 * Two-stage photo analysis pipeline: FIND -> PORTION -> CALCULATE,
 * with a single high-amount sanity re-ask (> 2x max_per_meal or > 1,600 kcal).
 */

import { createHash } from 'node:crypto';
import { cleanDishName, findDishSpec } from '../../data/dishesTable.js';
import { isCondimentDishName, matchDish, normalizeDishPhoneticKey } from '../../data/dishMatch.js';
import { getCanonicalDishUnit, isWholeStepUnit, normalizePortionUnit } from '../../data/portionLimits.js';
import { calculateMealNutrition, dedupeFindItems, round1 } from './calculate.js';
import { DEFAULT_PORTION_MODEL } from './config.js';
import { AppError } from './errors.js';
import { CAREFUL_PHOTO_TIMEOUT_MS } from './gemini.js';
import { resolvePhotoItemNames } from './photoNameMatch.js';
import {
  isFlatbreadForEdgesSeen,
  isKatoriDishName,
  normalizePhotoUnit,
  parseModelJson,
  validateFindOutput,
  validatePortionOutput,
} from './validate.js';

export const HIGH_MEAL_KCAL_THRESHOLD = 1600;
export const HIGH_ITEM_MAX_MULTIPLIER = 2;
export const ANALYZE_CACHE_TTL_MS = 2 * 60 * 1000;

const VALID_REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * In-memory short-lived cache for finished /api/analyze replies, keyed by deviceId + requestId.
 * Never writes to disk and never logs photos or meal data.
 */
export function createAnalyzeResultCache({
  ttlMs = ANALYZE_CACHE_TTL_MS,
  maxEntries = 200,
  now = () => Date.now(),
} = {}) {
  const entries = new Map();
  const inFlight = new Map();

  function pruneExpired(ts) {
    for (const [k, entry] of entries) {
      if (ts >= entry.expiresAt) {
        entries.delete(k);
      }
    }
  }

  return {
    buildKey(deviceId, requestId) {
      if (typeof deviceId !== 'string' || typeof requestId !== 'string') {
        return null;
      }
      const cleanDevice = deviceId.trim();
      const cleanReq = requestId.trim();
      if (!cleanDevice || cleanDevice.length > 128) return null;
      if (!VALID_REQUEST_ID_RE.test(cleanReq)) return null;
      return `${cleanDevice}\0${cleanReq}`;
    },
    buildContentKey(deviceIdOrIp, imageBuffer, hints = []) {
      if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
        return null;
      }
      const scope = String(deviceIdOrIp || '').trim().slice(0, 128);
      const normalizedHints = Array.isArray(hints)
        ? hints
            .map((h) => String(h || '').trim().toLowerCase())
            .filter(Boolean)
            .sort()
        : [];
      const hash = createHash('sha256');
      hash.update(scope);
      hash.update('\0');
      hash.update(JSON.stringify(normalizedHints));
      hash.update('\0');
      hash.update(imageBuffer);
      return `content:${hash.digest('hex')}`;
    },
    get(key) {
      if (!key) return null;
      const entry = entries.get(key);
      if (!entry) return null;
      if (now() >= entry.expiresAt) {
        entries.delete(key);
        return null;
      }
      return entry.result;
    },
    getDraft(key) {
      if (!key) return null;
      const active = inFlight.get(key);
      if (active?.draft) return active.draft;
      const entry = entries.get(key);
      if (!entry) return null;
      if (now() >= entry.expiresAt) {
        entries.delete(key);
        return null;
      }
      return entry.draft ?? null;
    },
    set(key, result, draft = null) {
      if (!key || result === undefined) return;
      const ts = now();
      pruneExpired(ts);
      while (entries.size >= maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) break;
        entries.delete(oldestKey);
      }
      entries.set(key, {
        result,
        draft: draft ?? inFlight.get(key)?.draft ?? null,
        expiresAt: ts + ttlMs,
      });
    },
    getInFlight(key) {
      if (!key) return null;
      return inFlight.get(key)?.promise ?? null;
    },
    getInFlightEntry(key) {
      if (!key) return null;
      return inFlight.get(key) ?? null;
    },
    setInFlight(key, promise) {
      if (!key || !promise) return;
      inFlight.set(key, { promise, draft: null });
    },
    setInFlightDraft(key, draft) {
      if (!key || !draft) return;
      const entry = inFlight.get(key);
      if (entry) {
        entry.draft = draft;
      }
    },
    clearInFlight(key) {
      if (!key) return;
      inFlight.delete(key);
    },
    hasActive(key) {
      if (!key) return false;
      if (inFlight.has(key)) return true;
      return this.get(key) !== null;
    },
  };
}

function lookupSpec(itemName, dishCatalog) {
  return dishCatalog?.findExact(itemName) ?? matchDish(itemName) ?? findDishSpec(itemName);
}

/**
 * Checks whether any item exceeds 2 * max_per_meal (countable: count > 2 * maxPerMeal;
 * unit-based: grams > 2 * maxPerMeal * gramsPerUnit) or total meal kcal > 1,600.
 * @param {{ items: Array<object>, totals: { kcal: number } }} calculated
 * @param {object} [dishCatalog]
 */
export function findHighAmountIssues(calculated, dishCatalog) {
  const highItemIndices = new Set();
  const reasons = [];

  for (let i = 0; i < calculated.items.length; i += 1) {
    const entry = calculated.items[i];
    const spec = lookupSpec(entry.item, dishCatalog);
    if (!spec || !Number.isFinite(spec.maxPerMeal) || spec.maxPerMeal <= 0) {
      continue;
    }

    const limitUnits = HIGH_ITEM_MAX_MULTIPLIER * spec.maxPerMeal;
    const isCountable = spec.unit === 'pieces' || spec.unit === 'slice';

    if (isCountable) {
      if (Number.isFinite(entry.count) && entry.count > limitUnits) {
        highItemIndices.add(i);
        reasons.push(
          `${entry.item} was estimated at ${entry.count} ${spec.unit} (above twice the usual max of ${spec.maxPerMeal} per meal)`
        );
      }
    } else if (Number.isFinite(spec.gramsPerUnit) && spec.gramsPerUnit > 0) {
      const limitGrams = limitUnits * spec.gramsPerUnit;
      if (Number.isFinite(entry.grams) && entry.grams > limitGrams) {
        highItemIndices.add(i);
        reasons.push(
          `${entry.item} was estimated at ${entry.grams} g (above twice the usual max of ${Math.round(spec.maxPerMeal * spec.gramsPerUnit)} g per meal)`
        );
      }
    }
  }

  const mealTooHigh = (calculated.totals?.kcal ?? 0) > HIGH_MEAL_KCAL_THRESHOLD;
  if (mealTooHigh) {
    reasons.push(
      `the meal total was estimated at ${calculated.totals.kcal} kcal (above 1,600 kcal for a single meal)`
    );
  }

  return {
    hasIssues: highItemIndices.size > 0 || mealTooHigh,
    highItemIndices,
    mealTooHigh,
    recheckNotice: reasons.length > 0 ? `Previous estimate seemed unusually high: ${reasons.join('; ')}.` : '',
  };
}

function computeSimpleBoxIoU(boxA, boxB) {
  if (!Array.isArray(boxA) || boxA.length !== 4 || !Array.isArray(boxB) || boxB.length !== 4) {
    return 0;
  }
  const [ay1, ax1, ay2, ax2] = boxA;
  const [by1, bx1, by2, bx2] = boxB;
  const interY = Math.max(0, Math.min(ay2, by2) - Math.max(ay1, by1));
  const interX = Math.max(0, Math.min(ax2, bx2) - Math.max(ax1, bx1));
  const interArea = interX * interY;
  if (interArea <= 0) return 0;
  const areaA = (ay2 - ay1) * (ax2 - ax1);
  const areaB = (by2 - by1) * (bx2 - bx1);
  const unionArea = areaA + areaB - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

function areNamesSameDish(a, b) {
  const ca = cleanDishName(a);
  const cb = cleanDishName(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const pa = normalizeDishPhoneticKey(a);
  const pb = normalizeDishPhoneticKey(b);
  return Boolean(pa && pb && pa === pb);
}

function isCountablePhotoEntry(item, dishCatalog) {
  if (!item || typeof item !== 'object') return false;
  if (isKatoriDishName(item.item) || isCondimentDishName(item.item)) return false;
  if (/\bfryums?\b/i.test(String(item.item || ''))) return false;
  const spec = lookupSpec(item.item, dishCatalog);
  if (spec?.unit === 'handful' || spec?.unit === 'katori' || spec?.unit === 'tablespoon') return false;
  return Number.isInteger(item.count) && item.count >= 1;
}

function rescaleItemToCount(item, nextCount, dishCatalog) {
  const safeCount = Math.max(1, Math.round(nextCount));
  const oldCount = Number.isFinite(item.count) && item.count > 0 ? item.count : 1;
  const spec = lookupSpec(item.item, dishCatalog);
  let nextGrams;
  if (
    spec &&
    (spec.unit === 'pieces' || spec.unit === 'slice') &&
    Number.isFinite(spec.gramsPerUnit) &&
    spec.gramsPerUnit > 0
  ) {
    nextGrams = Math.round(safeCount * spec.gramsPerUnit);
  } else {
    nextGrams = Math.max(1, Math.round((Number(item.grams) || 1) * (safeCount / oldCount)));
  }
  const scale = item.grams > 0 ? nextGrams / item.grams : 1;
  const nextLow = Math.min(nextGrams, Math.max(0, Math.round((Number(item.low) || nextGrams) * scale)));
  const nextHigh = Math.max(nextGrams, Math.round((Number(item.high) || nextGrams) * scale));
  const per100g = item.per100g || {};
  const factor = nextGrams / 100;
  return {
    ...item,
    count: safeCount,
    grams: nextGrams,
    low: nextLow,
    high: nextHigh,
    kcal: Math.round(factor * (Number(per100g.kcal) || 0)),
    protein: round1(factor * (Number(per100g.protein) || 0)),
    carbs: round1(factor * (Number(per100g.carbs) || 0)),
    fat: round1(factor * (Number(per100g.fat) || 0)),
  };
}

function sumMealTotals(items = []) {
  return {
    kcal: Math.round(items.reduce((s, it) => s + (Number(it?.kcal) || 0), 0)),
    protein: round1(items.reduce((s, it) => s + (Number(it?.protein) || 0), 0)),
    carbs: round1(items.reduce((s, it) => s + (Number(it?.carbs) || 0), 0)),
    fat: round1(items.reduce((s, it) => s + (Number(it?.fat) || 0), 0)),
  };
}

function packetResultToAnalyzeResponse(packetRes) {
  const product = packetRes?.product;
  if (!product) return null;
  const per100g = product.per100g || { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  const grams = Math.max(
    1,
    Math.round(
      Number(product.gramsPerUnit) > 0
        ? Number(product.gramsPerUnit)
        : Number(product.packGrams) > 0
          ? Number(product.packGrams)
          : 100
    )
  );
  const factor = grams / 100;
  const optScaled = (v, isInt = false) => {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return null;
    const val = factor * Number(v);
    return isInt ? Math.round(val) : round1(val);
  };
  const kcal = optScaled(per100g.kcal, true);
  const protein = optScaled(per100g.protein, false);
  const carbs = optScaled(per100g.carbs, false);
  const fat = optScaled(per100g.fat, false);
  const missingMacros = Array.isArray(packetRes.missingMacros)
    ? packetRes.missingMacros
    : Array.isArray(product.missingMacros)
      ? product.missingMacros
      : [];
  const brandMismatch = Boolean(packetRes.brandMismatch);
  const needsBrandChoice = Boolean(packetRes.needsBrandChoice);
  const item = {
    item: product.displayName || product.name || 'Packaged food',
    count: 1,
    quantity: 1,
    unit: product.unit || 'packet',
    grams,
    low: grams,
    high: grams,
    kcal,
    protein,
    carbs,
    fat,
    per100g: { ...per100g },
    ...(missingMacros.length > 0 ? { missingMacros } : {}),
    confidence: packetRes.needsConfirm || brandMismatch ? 'medium' : 'high',
    nutritionSource: packetRes.nutritionSource || product.nutritionSource || 'from-packet',
    brand: product.brand || '',
    productId: brandMismatch ? null : (product.id || null),
    barcode: packetRes.barcode || product.barcode || null,
    packGrams: Number.isFinite(product.packGrams) ? product.packGrams : null,
    packSizesG: Array.isArray(product.packSizesG) ? [...product.packSizesG] : [],
    allergens: Array.isArray(product.allergens) ? [...product.allergens] : [],
    allergensKnown: Boolean(product.allergensKnown),
    shapeRecipe: product.shapeRecipe || null,
    needsConfirm: Boolean(packetRes.needsConfirm),
    plausibilityWarning: packetRes.plausibilityWarning || null,
    needsBrandChoice,
    brandMismatch,
    brandCandidates: needsBrandChoice ? (Array.isArray(packetRes.candidates) ? packetRes.candidates.slice(0, 6) : []) : [],
    questionPrompt: packetRes.questionPrompt || null,
    photoActionLabel: packetRes.photoActionLabel || null,
  };
  return {
    items: [item],
    totals: { kcal, protein, carbs, fat },
    checked: true,
    checkedByHydrogen: false,
    checkedBy: null,
    showsPacketOrLabel: true,
    fromPacketHandoff: true,
  };
}

function mergeDisagreementsFromFast(carefulItems, fastItems, dishCatalog) {
  if (!Array.isArray(carefulItems) || !Array.isArray(fastItems) || fastItems.length === 0) {
    return carefulItems;
  }
  return carefulItems.map((cItem) => {
    let bestMatch = null;
    let bestIoU = 0;
    for (const fItem of fastItems) {
      const iou = computeSimpleBoxIoU(cItem?.box_2d, fItem?.box_2d);
      if (iou >= 0.25 && iou > bestIoU) {
        bestIoU = iou;
        bestMatch = fItem;
      }
    }
    if (!bestMatch) {
      bestMatch = fastItems.find((fItem) => areNamesSameDish(cItem.item, fItem.item)) || null;
    }
    if (!bestMatch) {
      return cItem;
    }

    let nextItem = cItem;

    // When quick and careful disagree on a countable food's count, use the lower one
    // unless careful has separate piece boxes (or flatbread edgesSeen) for each piece it claims.
    // If quick saw more than careful (including by exactly 1), keep the careful one.
    if (
      isCountablePhotoEntry(nextItem, dishCatalog) &&
      isCountablePhotoEntry(bestMatch, dishCatalog) &&
      nextItem.count > bestMatch.count
    ) {
      const hasEdgesSupport =
        isFlatbreadForEdgesSeen(nextItem.item) &&
        Number.isInteger(nextItem.edgesSeen) &&
        nextItem.edgesSeen >= nextItem.count;
      const hasSeparateBoxes =
        (Number.isInteger(nextItem.pieceBoxCount) && nextItem.pieceBoxCount >= nextItem.count) ||
        hasEdgesSupport;
      if (!hasSeparateBoxes) {
        nextItem = rescaleItemToCount(nextItem, bestMatch.count, dishCatalog);
      }
    }

    if (areNamesSameDish(nextItem.item, bestMatch.item)) {
      return nextItem;
    }
    const seen = new Set([cleanDishName(nextItem.item)]);
    const nextAlts = [];
    for (const raw of [...(nextItem.alternatives || []), bestMatch.item, ...(bestMatch.alternatives || [])]) {
      if (typeof raw !== 'string' || !raw.trim()) continue;
      const key = cleanDishName(raw);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      nextAlts.push(raw.trim());
      if (nextAlts.length >= 3) break;
    }
    return {
      ...nextItem,
      twoCallsDisagree: true,
      otherCallName: bestMatch.item,
      ...(nextAlts.length > 0 ? { alternatives: nextAlts } : {}),
    };
  });
}

function photoUnitToPortionType(unit) {
  switch (normalizePortionUnit(unit)) {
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
    case 'handful':
      return 'handful';
    case 'plate':
      return 'plate';
    default:
      return undefined;
  }
}

function normalizePhotoOutputItems(items, dishCatalog) {
  return items.map((entry) => {
    if (isCondimentDishName(entry.item)) {
      return {
        ...entry,
        count: 1,
        unit: 'tablespoon',
        portionType: 'tbsp',
      };
    }
    const spec = lookupSpec(entry.item, dishCatalog);
    if (spec?.unit === 'handful' || /\bfryums?\b/i.test(entry.item)) {
      return {
        ...entry,
        count: 1,
        unit: 'handful',
        portionType: 'handful',
      };
    }
    if (spec) {
      const unit = normalizePortionUnit(spec.unit) || 'katori';
      const isCountable = unit === 'pieces' || unit === 'slice';
      const portionType = photoUnitToPortionType(unit);
      return {
        ...entry,
        count: isCountable ? entry.count : 1,
        unit,
        ...(portionType ? { portionType } : {}),
      };
    }
    if (isKatoriDishName(entry.item)) {
      return {
        ...entry,
        count: 1,
        unit: 'katori',
        portionType: 'katori',
      };
    }
    if (entry.unit) {
      const unit = getCanonicalDishUnit(entry.item, entry.unit, { allowUserUnit: false, dishCatalog });
      return {
        ...entry,
        count: isWholeStepUnit(unit) ? entry.count : 1,
        unit,
      };
    }
    return entry;
  });
}

function flagHighAmountLowConfidence(calculated, dishCatalog) {
  const remainingIssues = findHighAmountIssues(calculated, dishCatalog);
  if (!remainingIssues.hasIssues) {
    return calculated;
  }

  const flaggedIndices = new Set(remainingIssues.highItemIndices);
  if (remainingIssues.mealTooHigh && flaggedIndices.size === 0 && calculated.items.length > 0) {
    let maxKcalIdx = 0;
    for (let i = 0; i < calculated.items.length; i += 1) {
      const entry = calculated.items[i];
      if ((entry.kcal ?? 0) > (calculated.items[maxKcalIdx].kcal ?? 0)) {
        maxKcalIdx = i;
      }
      const spec = lookupSpec(entry.item, dishCatalog);
      if (spec && spec.maxPerMeal > 0) {
        const isCountable = spec.unit === 'pieces' || spec.unit === 'slice';
        if (isCountable && entry.count > spec.maxPerMeal) {
          flaggedIndices.add(i);
        } else if (!isCountable && spec.gramsPerUnit > 0 && entry.grams > spec.maxPerMeal * spec.gramsPerUnit) {
          flaggedIndices.add(i);
        }
      }
    }
    if (flaggedIndices.size === 0) {
      flaggedIndices.add(maxKcalIdx);
    }
  }

  return {
    ...calculated,
    items: calculated.items.map((entry, idx) =>
      flaggedIndices.has(idx) ? { ...entry, confidence: 'low' } : entry
    ),
  };
}

/**
 * Runs the meal analysis pipeline on an in-memory image buffer.
 * When `analyzer.readPhotoCareful` is available, runs FAST (FIND -> PORTION on Flash-Lite)
 * and CAREFUL (single whole-photo Hydrogen LOW call) in parallel:
 *   - Emits `onDraft(fastResult)` as soon as FAST finishes (unless CAREFUL already won).
 *   - Aborts FAST if CAREFUL finishes first.
 *   - If CAREFUL fails/times out/cooldown, returns FAST marked `checked: false`.
 *   - If FAST fails, waits for CAREFUL (`checked: true`).
 * @param {object} params
 * @param {Buffer} params.imageBuffer
 * @param {'image/jpeg' | 'image/png' | 'image/webp'} params.mimeType
 * @param {string[]} [params.hints]
 * @param {{ findFood: Function, estimatePortions: Function, readPhotoCareful?: Function }} params.analyzer
 * @param {object} [params.dishCatalog]
 * @param {AbortSignal} [params.signal]
 * @param {(event: object) => void} [params.onStage]
 * @param {(draft: object) => void} [params.onDraft]
 */
export async function analyzeTrayPhoto({
  imageBuffer,
  mimeType,
  hints = [],
  analyzer,
  dishCatalog,
  readPacketPhoto = null,
  hintBarcode = null,
  signal,
  onStage,
  onDraft,
  totalTimeoutMs = CAREFUL_PHOTO_TIMEOUT_MS,
  setTimer = globalThis.setTimeout,
  clearTimer = globalThis.clearTimeout,
}) {
  const imageBase64 = imageBuffer.toString('base64');
  let showsPacketOrLabel = false;
  let packetHandoffAttempted = false;

  async function maybeHandoffToPacketReader(baseResult) {
    if (
      !baseResult ||
      !Array.isArray(baseResult.items) ||
      baseResult.items.length > 0 ||
      !showsPacketOrLabel
    ) {
      return baseResult;
    }
    if (typeof readPacketPhoto !== 'function' || packetHandoffAttempted) {
      return {
        ...baseResult,
        showsPacketOrLabel: true,
      };
    }
    packetHandoffAttempted = true;
    onStage?.({
      type: 'stage',
      stage: 'reading_packet',
      message: 'Reading the packet',
    });
    try {
      const packetRes = await readPacketPhoto({
        imageBuffer,
        mimeType,
        hintBarcode,
        signal,
      });
      const converted = packetResultToAnalyzeResponse(packetRes);
      if (converted) {
        return converted;
      }
    } catch {
      // Single automatic handoff only; return empty result without retrying.
    }
    return {
      ...baseResult,
      showsPacketOrLabel: true,
      fromPacketHandoff: true,
    };
  }

  async function runFastPipeline(fastSignal, shouldEmitStage = () => true) {
    if (shouldEmitStage()) {
      onStage?.({
        type: 'stage',
        stage: 'finding',
        message: 'Finding the food',
      });
    }

    const findRawText = await analyzer.findFood({
      imageBase64,
      mimeType,
      signal: fastSignal,
    });
    const findParsed = parseModelJson(findRawText);
    if (findParsed?.showsPacketOrLabel === true) {
      showsPacketOrLabel = true;
    }
    const rawFindItems = validateFindOutput(findParsed);
    const findItems = dedupeFindItems(rawFindItems, dishCatalog);

    if (findItems.length === 0) {
      return {
        items: [],
        totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
      };
    }

    if (shouldEmitStage()) {
      onStage?.({
        type: 'stage',
        stage: 'estimating',
        message: 'Estimating amounts',
        foundItems: findItems,
      });
    }

    const portionRawText = await analyzer.estimatePortions({
      imageBase64,
      mimeType,
      findItems,
      hints,
      signal: fastSignal,
    });
    const portionParsed = parseModelJson(portionRawText);
    const rawPortionItems = validatePortionOutput(portionParsed);
    const resolved = resolvePhotoItemNames({
      findItems: rawFindItems,
      portionItems: rawPortionItems,
      hints,
    });

    let calculated = calculateMealNutrition(resolved.portionItems, resolved.findItems, { dishCatalog });

    // Single sanity re-ask if any item > 2x max_per_meal or meal > 1,600 kcal.
    // Never silently cut or clamp an amount: if still high after the single retry,
    // keep the exact amount and mark the high item(s) confidence: 'low' ("not sure").
    const initialIssues = findHighAmountIssues(calculated, dishCatalog);
    if (initialIssues.hasIssues) {
      const retryRawText = await analyzer.estimatePortions({
        imageBase64,
        mimeType,
        findItems,
        hints,
        recheckNotice: initialIssues.recheckNotice,
        signal: fastSignal,
      });
      const retryParsed = parseModelJson(retryRawText);
      const retryRawPortionItems = validatePortionOutput(retryParsed);
      const retryResolved = resolvePhotoItemNames({
        findItems: rawFindItems,
        portionItems: retryRawPortionItems,
        hints,
      });
      calculated = calculateMealNutrition(retryResolved.portionItems, retryResolved.findItems, { dishCatalog });
      calculated = flagHighAmountLowConfidence(calculated, dishCatalog);
    }

    return {
      ...calculated,
      items: normalizePhotoOutputItems(calculated.items, dishCatalog),
    };
  }

  // Backward-compatible path for unit tests providing only { findFood, estimatePortions }
  if (typeof analyzer.readPhotoCareful !== 'function' && typeof analyzer.readPhotoCarefulWithMeta !== 'function') {
    const fastOnly = await runFastPipeline(signal, () => true);
    return maybeHandoffToPacketReader({
      ...fastOnly,
      checkedByHydrogen: false,
      checkedBy: null,
    });
  }

  const fastController = new AbortController();
  const carefulController = new AbortController();
  let totalTimedOut = false;
  let totalTimer = null;
  const onCallerAbort = () => {
    const reason = signal?.reason || new DOMException('Request cancelled', 'AbortError');
    fastController.abort(reason);
    carefulController.abort(reason);
  };
  if (signal) {
    if (signal.aborted) {
      onCallerAbort();
    } else {
      signal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  if (typeof totalTimeoutMs === 'number' && Number.isFinite(totalTimeoutMs) && totalTimeoutMs > 0) {
    totalTimer = setTimer(() => {
      totalTimedOut = true;
      const reason = new AppError('TIMEOUT', 504, 'This request took too long. Please try again.');
      fastController.abort(reason);
      carefulController.abort(reason);
    }, totalTimeoutMs);
  }

  let carefulWon = false;
  let carefulSkippedByLimit = false;
  let carefulResult = null;
  let carefulError = null;
  let fastResult = null;
  let fastError = null;

  // Emit initial finding stage immediately before launching both pipelines in parallel
  onStage?.({
    type: 'stage',
    stage: 'finding',
    message: 'Finding the food',
  });

  const fastPromise = (async () => {
    try {
      const findRawText = await analyzer.findFood({
        imageBase64,
        mimeType,
        signal: fastController.signal,
      });
      const findParsed = parseModelJson(findRawText);
      if (findParsed?.showsPacketOrLabel === true) {
        showsPacketOrLabel = true;
      }
      const rawFindItems = validateFindOutput(findParsed);
      const findItems = dedupeFindItems(rawFindItems, dishCatalog);

      if (findItems.length === 0) {
        fastResult = {
          items: [],
          totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
        };
        return fastResult;
      }

      if (!carefulWon && !fastController.signal.aborted) {
        onStage?.({
          type: 'stage',
          stage: 'estimating',
          message: 'Estimating amounts',
          foundItems: findItems,
        });
      }

      const portionRawText = await analyzer.estimatePortions({
        imageBase64,
        mimeType,
        findItems,
        hints,
        signal: fastController.signal,
      });
      const portionParsed = parseModelJson(portionRawText);
      const rawPortionItems = validatePortionOutput(portionParsed);
      const resolved = resolvePhotoItemNames({
        findItems: rawFindItems,
        portionItems: rawPortionItems,
        hints,
      });

      let calculated = calculateMealNutrition(resolved.portionItems, resolved.findItems, { dishCatalog });
      const initialIssues = findHighAmountIssues(calculated, dishCatalog);
      if (initialIssues.hasIssues && !carefulWon && !fastController.signal.aborted) {
        const retryRawText = await analyzer.estimatePortions({
          imageBase64,
          mimeType,
          findItems,
          hints,
          recheckNotice: initialIssues.recheckNotice,
          signal: fastController.signal,
        });
        const retryParsed = parseModelJson(retryRawText);
        const retryRawPortionItems = validatePortionOutput(retryParsed);
        const retryResolved = resolvePhotoItemNames({
          findItems: rawFindItems,
          portionItems: retryRawPortionItems,
          hints,
        });
        calculated = calculateMealNutrition(retryResolved.portionItems, retryResolved.findItems, { dishCatalog });
        calculated = flagHighAmountLowConfidence(calculated, dishCatalog);
      }

      fastResult = {
        ...calculated,
        items: normalizePhotoOutputItems(calculated.items, dishCatalog),
      };

      if (!carefulWon && !carefulSkippedByLimit && !signal?.aborted && fastResult.items.length > 0) {
        onDraft?.(fastResult);
      }
      return fastResult;
    } catch (err) {
      fastError = err;
      return null;
    }
  })();

  const carefulPromise = (async () => {
    try {
      const validateCarefulText = (rawText) => {
        const parsed = parseModelJson(rawText);
        validatePortionOutput(parsed);
      };
      let carefulRawText;
      let checkedBy = DEFAULT_PORTION_MODEL;
      let checkedByHydrogen = true;
      if (typeof analyzer.readPhotoCarefulWithMeta === 'function') {
        const meta = await analyzer.readPhotoCarefulWithMeta({
          imageBase64,
          mimeType,
          hints,
          signal: carefulController.signal,
          validateText: validateCarefulText,
        });
        carefulRawText = meta?.text;
        checkedBy = meta?.modelUsed || null;
        checkedByHydrogen = Boolean(meta?.isHydrogen);
      } else {
        carefulRawText = await analyzer.readPhotoCareful({
          imageBase64,
          mimeType,
          hints,
          signal: carefulController.signal,
        });
      }
      const carefulParsed = parseModelJson(carefulRawText);
      if (carefulParsed?.showsPacketOrLabel === true) {
        showsPacketOrLabel = true;
      }
      const rawCarefulItems = validatePortionOutput(carefulParsed);

      if (rawCarefulItems.length === 0) {
        carefulResult = {
          items: [],
          totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
          checked: true,
          checkedByHydrogen,
          checkedBy,
        };
      } else {
        const resolved = resolvePhotoItemNames({
          findItems: [],
          portionItems: rawCarefulItems,
          hints,
        });
        let calculated = calculateMealNutrition(resolved.portionItems, [], { dishCatalog });
        calculated = flagHighAmountLowConfidence(calculated, dishCatalog);
        carefulResult = {
          ...calculated,
          items: normalizePhotoOutputItems(calculated.items, dishCatalog),
          checked: true,
          checkedByHydrogen,
          checkedBy,
        };
      }

      carefulWon = true;
      // Abort FAST immediately if it is still running so we never wait for it or send a late draft
      if (!fastController.signal.aborted) {
        fastController.abort(new DOMException('Careful result finished first', 'AbortError'));
      }
      return carefulResult;
    } catch (err) {
      carefulError = err;
      if (
        err?.code === 'CAREFUL_COOLDOWN' ||
        err?.code === 'CAREFUL_PAUSED' ||
        err?.code === 'CAREFUL_CAP_REACHED' ||
        err?.code === 'RATE_LIMIT_DAILY' ||
        err?.code === 'RATE_LIMIT_MINUTE' ||
        err?.status === 429
      ) {
        carefulSkippedByLimit = true;
      }
      return null;
    }
  })();

  try {
    const resCareful = await carefulPromise;
    if (resCareful) {
      let mergedResult = resCareful;
      if (fastResult && Array.isArray(fastResult.items) && fastResult.items.length > 0 && resCareful.items.length > 0) {
        const mergedItems = mergeDisagreementsFromFast(resCareful.items, fastResult.items, dishCatalog);
        mergedResult = {
          ...resCareful,
          items: mergedItems,
          totals: sumMealTotals(mergedItems),
        };
      }
      return maybeHandoffToPacketReader(mergedResult);
    }
    if (signal?.aborted) {
      throw signal.reason || new DOMException('Request cancelled', 'AbortError');
    }
    const resFast = await fastPromise;
    if (resFast) {
      return maybeHandoffToPacketReader({
        ...resFast,
        checked: false,
        checkedByHydrogen: false,
        checkedBy: null,
      });
    }
    if (totalTimedOut) {
      throw new AppError('TIMEOUT', 504, 'This request took too long. Please try again.');
    }
    if (
      (carefulError?.code === 'CAREFUL_COOLDOWN' ||
        carefulError?.code === 'CAREFUL_PAUSED' ||
        carefulError?.code === 'CAREFUL_CAP_REACHED') &&
      fastError
    ) {
      throw fastError;
    }
    throw carefulError || fastError;
  } finally {
    if (totalTimer !== null) {
      clearTimer(totalTimer);
      totalTimer = null;
    }
    if (signal) {
      signal.removeEventListener('abort', onCallerAbort);
    }
  }
}
