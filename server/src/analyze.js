/**
 * Two-stage photo analysis pipeline: FIND -> PORTION -> CALCULATE,
 * with a single high-amount sanity re-ask (> 2x max_per_meal or > 1,600 kcal).
 */

import { cleanDishName, findDishSpec } from '../../data/dishesTable.js';
import { isCondimentDishName, matchDish, normalizeDishPhoneticKey } from '../../data/dishMatch.js';
import { calculateMealNutrition, dedupeFindItems } from './calculate.js';
import { resolvePhotoItemNames } from './photoNameMatch.js';
import {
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

function mergeDisagreementsFromFast(carefulItems, fastItems) {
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
    if (!bestMatch || areNamesSameDish(cItem.item, bestMatch.item)) {
      return cItem;
    }
    const seen = new Set([cleanDishName(cItem.item)]);
    const nextAlts = [];
    for (const raw of [...(cItem.alternatives || []), bestMatch.item, ...(bestMatch.alternatives || [])]) {
      if (typeof raw !== 'string' || !raw.trim()) continue;
      const key = cleanDishName(raw);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      nextAlts.push(raw.trim());
      if (nextAlts.length >= 3) break;
    }
    return {
      ...cItem,
      twoCallsDisagree: true,
      otherCallName: bestMatch.item,
      ...(nextAlts.length > 0 ? { alternatives: nextAlts } : {}),
    };
  });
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
    if (!isKatoriDishName(entry.item)) {
      return entry;
    }
    return {
      ...entry,
      count: 1,
      unit: normalizePhotoUnit(entry.item, entry.unit),
      portionType: 'katori',
    };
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
  signal,
  onStage,
  onDraft,
}) {
  const imageBase64 = imageBuffer.toString('base64');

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
  if (typeof analyzer.readPhotoCareful !== 'function') {
    return runFastPipeline(signal, () => true);
  }

  const fastController = new AbortController();
  const carefulController = new AbortController();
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

  let carefulWon = false;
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

      if (!carefulWon && !signal?.aborted && fastResult.items.length > 0) {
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
      const carefulRawText = await analyzer.readPhotoCareful({
        imageBase64,
        mimeType,
        hints,
        signal: carefulController.signal,
      });
      const carefulParsed = parseModelJson(carefulRawText);
      const rawCarefulItems = validatePortionOutput(carefulParsed);

      if (rawCarefulItems.length === 0) {
        carefulResult = {
          items: [],
          totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
          checked: true,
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
      return null;
    }
  })();

  try {
    const resCareful = await carefulPromise;
    if (resCareful) {
      if (fastResult && Array.isArray(fastResult.items) && fastResult.items.length > 0) {
        return {
          ...resCareful,
          items: mergeDisagreementsFromFast(resCareful.items, fastResult.items),
        };
      }
      return resCareful;
    }
    if (signal?.aborted) {
      throw signal.reason || new DOMException('Request cancelled', 'AbortError');
    }
    const resFast = await fastPromise;
    if (resFast) {
      return {
        ...resFast,
        checked: false,
      };
    }
    if (carefulError?.code === 'CAREFUL_COOLDOWN' && fastError) {
      throw fastError;
    }
    throw carefulError || fastError;
  } finally {
    if (signal) {
      signal.removeEventListener('abort', onCallerAbort);
    }
  }
}
