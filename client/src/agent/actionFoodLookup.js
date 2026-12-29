/**
 * Single phone-side path that turns any food action into draft/meal line(s).
 *
 * Lookup order for every food from any action:
 * 1. Real dish table via data/dishesTable.js and data/dishMatch.js (unit, grams per piece,
 *    source "typical-value" -> "Typical value").
 * 2. Complete nutrition already supplied by the server (e.g. log_meal enriched on server).
 * 3. /api/products/resolve (packaged foods + Gemini estimate fallback).
 *
 * While a lookup runs, items carry lookupStatus: "loading" ("Looking it up…", never "not counted").
 * If a lookup fails, items carry lookupStatus: "failed" ("Couldn't look this up. Try again")
 * and cannot be logged with 0 kcal in silence.
 */

import {
  getPackagedWeightContainerUnit,
  reapplyAmountFromTranscript
} from "../../../data/amountParser.js";
import { matchDish } from "../../../data/dishMatch.js";
import { findDishSpec } from "../../../data/dishesTable.js";
import {
  applyProductToItem,
  findPresetProductForQuery,
  getPackagedFoodKind
} from "../lib/brandFollowUp.js";
import { normalizeUnquantifiedMealItems } from "../lib/commandRouter.js";
import { formatDishName } from "../lib/dishFormat.js";
import { applyAutoRememberedPrepToItems, tagTranscriptPrepSpecificity } from "../lib/dishFollowUp.js";
import { normalizeAnalyzedItem } from "../lib/nutrition.js";
import {
  classifyPortionType,
  computeDishNutrition,
  computeNutritionFromGrams,
  normalizeUnitString
} from "../lib/portions.js";
import { resolveProduct } from "../lib/productsClient.js";
import { generateUuidV4 } from "../lib/uuid.js";
import { extractItemsFromFoodAction } from "./mealAddRouting.js";

export const LOOKUP_LOADING_TEXT = "Looking it up\u2026";
export const LOOKUP_FAILED_TEXT = "Couldn't look this up. Try again";

/**
 * Return true if an item already has complete finite nutrition (kcal, protein, and grams > 0).
 * @param {unknown} item
 * @returns {boolean}
 */
export function hasCompleteNutrition(item) {
  return Boolean(
    item &&
      typeof item === "object" &&
      typeof item.kcal === "number" &&
      Number.isFinite(item.kcal) &&
      typeof item.protein === "number" &&
      Number.isFinite(item.protein) &&
      typeof item.grams === "number" &&
      Number.isFinite(item.grams) &&
      item.grams > 0
  );
}

function stripLookupMeta(item) {
  if (!item || typeof item !== "object") return item;
  const next = { ...item };
  delete next.lookupStatus;
  delete next.lookupError;
  delete next.lookupQuery;
  delete next.lookupQuantity;
  delete next.lookupUnit;
  return next;
}

/**
 * Convert a single raw item from any food action into a draft/meal item.
 * Looks up the dish table first; falls back to complete server nutrition;
 * otherwise marks the item lookupStatus: "loading" for /api/products/resolve.
 *
 * @param {object} rawItem
 * @param {{ id?: string, transcript?: string }} [options]
 * @returns {object}
 */
export function buildDraftItemFromActionItem(rawItem, { id = generateUuidV4(), transcript = "" } = {}) {
  const safeRaw = rawItem && typeof rawItem === "object" ? rawItem : {};
  const sourceTranscript = String(safeRaw.sourceTranscript || transcript || "").trim().slice(0, 240);
  const rawName = String(safeRaw.item || safeRaw.dish || safeRaw.name || "").trim();
  const rawQty = Number(safeRaw.quantity ?? safeRaw.count);
  const qty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;
  const explicitUnit = normalizeUnitString(safeRaw.unit) || "";

  if (safeRaw.lookupStatus === "failed") {
    return {
      id,
      item: formatDishName(rawName) || rawName || "Food item",
      count: Math.max(1, Math.round(qty)),
      quantity: qty,
      ...(explicitUnit ? { unit: explicitUnit } : {}),
      ...(sourceTranscript ? { sourceTranscript } : {}),
      grams: null,
      low: null,
      high: null,
      baseGrams: null,
      baseLow: null,
      baseHigh: null,
      kcal: null,
      protein: null,
      carbs: null,
      fat: null,
      per100g: null,
      confidence: "low",
      nutritionSource: null,
      portionType: explicitUnit
        ? classifyPortionType({ item: rawName, unit: explicitUnit, count: qty })
        : "grams",
      gramsPerPiece: null,
      lookupStatus: "failed",
      lookupError: typeof safeRaw.lookupError === "string" && safeRaw.lookupError.trim()
        ? safeRaw.lookupError.trim()
        : LOOKUP_FAILED_TEXT
    };
  }

  const isResolvedPackaged = Boolean(
    safeRaw.productId ||
      safeRaw.nutritionSource === "open-food-facts" ||
      safeRaw.nutritionSource === "from-packet" ||
      safeRaw.needsBrandChoice === true ||
      safeRaw.brandMismatch === true ||
      (safeRaw.isPackaged === true && hasCompleteNutrition(safeRaw))
  );

  // Step A: Dish table first (data/dishesTable.js + data/dishMatch.js)
  if (!isResolvedPackaged && rawName) {
    const spec = findDishSpec(rawName) || matchDish(rawName);
    if (spec) {
      const isChutney = /\bchutne(?:y|ys|ies)\b|चटनी/i.test(spec.dish || rawName);
      const hasExplicitQty = safeRaw.quantity !== undefined || safeRaw.count !== undefined;
      const effectiveQty = isChutney && !hasExplicitQty && (!explicitUnit || explicitUnit === "tablespoon")
        ? 2
        : qty;
      const computed = computeDishNutrition(spec.dish, effectiveQty, explicitUnit || undefined);
      const rawGrams = Number(safeRaw.grams);
      const useExplicitGrams =
        (explicitUnit === "grams" || explicitUnit === "ml") && Number.isFinite(rawGrams) && rawGrams > 0;
      const grams = useExplicitGrams ? Math.round(rawGrams) : computed.grams;
      const macros = useExplicitGrams
        ? computeNutritionFromGrams(spec.per100g, grams)
        : {
            kcal: computed.kcal,
            protein: computed.protein,
            carbs: computed.carbs,
            fat: computed.fat
          };
      const allergensKnown = spec.allergensKnown !== false;
      const itemDisplayName = allergensKnown
        ? spec.dish
        : formatDishName(rawName) || rawName || spec.dish;
      const isCountable = computed.unit === "pieces" || computed.unit === "slice";
      return normalizeAnalyzedItem(
        stripLookupMeta({
          ...safeRaw,
          item: itemDisplayName,
          quantity: computed.quantity,
          unit: computed.unit,
          count: isCountable ? (computed.quantity < 1 ? 1 : Math.max(1, Math.round(computed.quantity))) : 1,
          grams,
          gramsPerPiece: isCountable ? (spec.unit === computed.unit ? spec.gramsPerUnit : undefined) : null,
          kcal: macros.kcal,
          protein: macros.protein,
          carbs: macros.carbs,
          fat: macros.fat,
          per100g: { ...spec.per100g },
          allergens: allergensKnown ? [...(spec.allergens || [])] : [],
          allergensKnown,
          ...(sourceTranscript ? { sourceTranscript } : {}),
          nutritionSource: "typical-value",
          confidence: "high"
        }),
        id
      );
    }
  }

  // Step B: Already has complete nutrition from server (e.g. log_meal)
  if (hasCompleteNutrition(safeRaw)) {
    return normalizeAnalyzedItem(
      stripLookupMeta({
        ...safeRaw,
        ...(sourceTranscript ? { sourceTranscript } : {})
      }),
      id
    );
  }

  // Step C: Needs /api/products/resolve lookup
  return {
    id,
    item: formatDishName(rawName) || rawName || "Food item",
    count: Math.max(1, Math.round(qty)),
    quantity: qty,
    ...(explicitUnit ? { unit: explicitUnit } : {}),
    ...(sourceTranscript ? { sourceTranscript } : {}),
    grams: null,
    low: null,
    high: null,
    baseGrams: null,
    baseLow: null,
    baseHigh: null,
    kcal: null,
    protein: null,
    carbs: null,
    fat: null,
    per100g: null,
    confidence: "medium",
    nutritionSource: null,
    portionType: explicitUnit
      ? classifyPortionType({ item: rawName, unit: explicitUnit, count: qty })
      : "countable",
    gramsPerPiece: null,
    lookupStatus: "loading",
    lookupQuery: rawName,
    lookupQuantity: qty,
    ...(explicitUnit ? { lookupUnit: explicitUnit } : {})
  };
}

/**
 * Convert any food action into normalized draft/meal line(s) using the single lookup path.
 *
 * @param {object} action
 * @param {{ dishMemory?: object | null, allergies?: string[], transcript?: string }} [options]
 * @returns {Array<object>}
 */
export function buildDraftItemsFromAction(action, { dishMemory = null, allergies = [], transcript = "" } = {}) {
  const rawItems = extractItemsFromFoodAction(action);
  if (rawItems.length === 0) return [];
  const effectiveTranscript = transcript || action?.transcript || "";
  const normalized = normalizeUnquantifiedMealItems(rawItems, effectiveTranscript);
  const baseItems = normalized
    .filter((it) => it && typeof it === "object" && String(it.item || it.dish || it.name || "").trim())
    .map((it) => buildDraftItemFromActionItem(it, { id: it.id || generateUuidV4(), transcript: effectiveTranscript }));
  if (baseItems.length === 0) return [];
  const tagged = tagTranscriptPrepSpecificity(baseItems, effectiveTranscript);
  return applyAutoRememberedPrepToItems(tagged, dishMemory, allergies).items;
}

/**
 * Resolve a single pending/failed action item through /api/products/resolve.
 * Returns a fully normalized item on success, or a lookupStatus: "failed" item on error/offline/miss.
 *
 * @param {object} pendingItem
 * @param {{
 *   resolveProductFn?: Function | null,
 *   fetchImpl?: typeof fetch,
 *   deviceId?: string,
 *   isOffline?: boolean,
 *   signal?: AbortSignal
 * }} [options]
 * @returns {Promise<object>}
 */
export async function resolveActionItemViaProducts(
  pendingItem,
  {
    resolveProductFn = null,
    fetchImpl = globalThis.fetch,
    deviceId = "",
    isOffline = false,
    signal
  } = {}
) {
  const makeFailed = () => ({
    ...pendingItem,
    kcal: null,
    protein: null,
    carbs: null,
    fat: null,
    per100g: null,
    nutritionSource: null,
    lookupStatus: "failed",
    lookupError: LOOKUP_FAILED_TEXT
  });

  if (!pendingItem || typeof pendingItem !== "object" || isOffline) {
    return makeFailed();
  }

  const query = String(pendingItem.lookupQuery || pendingItem.item || "").trim();
  const rawQty = Number(pendingItem.lookupQuantity ?? pendingItem.quantity ?? pendingItem.count);
  const quantity = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;
  const unit = pendingItem.lookupUnit || undefined;

  if (!query) {
    return makeFailed();
  }

  let res = null;
  const sourceTranscript = String(pendingItem.sourceTranscript || "").trim();
  try {
    const params = {
      query,
      quantity,
      ...(unit ? { unit } : {}),
      ...(sourceTranscript ? { transcript: sourceTranscript } : {}),
      includeShape: true,
      allowGemini: true,
      deviceId,
      ...(signal ? { signal } : {})
    };
    res =
      typeof resolveProductFn === "function"
        ? await resolveProductFn(params)
        : await resolveProduct({ ...params, fetchImpl });
  } catch (err) {
    if (err?.name === "AbortError" && signal?.aborted) {
      throw err;
    }
    return makeFailed();
  }

  if (!res || res.edible === "no" || res.edible === "cant_tell") {
    return makeFailed();
  }

  if (res.product && res.product.per100g && typeof res.product.per100g.kcal === "number") {
    let effectiveQty =
      typeof res.item?.quantity === "number" && Number.isFinite(res.item.quantity) && res.item.quantity > 0
        ? res.item.quantity
        : quantity;
    let effectiveUnit = res.item?.unit || unit || res.product.unit || "";
    let explicitPackGrams = null;
    if (sourceTranscript) {
      const reapplied = reapplyAmountFromTranscript(sourceTranscript, pendingItem, res.product);
      if (reapplied.parsed?.explicit && Number(reapplied.parsed.amount) > 0) {
        if (reapplied.parsed.unit === "grams" || reapplied.parsed.unit === "ml") {
          const containerUnit = getPackagedWeightContainerUnit(
            {
              item: res.product.displayName || res.product.name || pendingItem.item,
              brand: res.product.brand || "",
              category: res.product.category || "",
              form: res.product.form || "",
              unit: res.product.unit,
              isPackaged: true
            },
            reapplied.parsed.unit
          );
          if (containerUnit) {
            explicitPackGrams = Math.max(1, Math.min(2000, Math.round(Number(reapplied.parsed.amount))));
            effectiveQty = 1;
            effectiveUnit = containerUnit;
          } else {
            effectiveQty = Number(reapplied.parsed.amount);
            effectiveUnit = reapplied.parsed.unit;
          }
        } else {
          effectiveQty = Number(reapplied.parsed.amount);
          if (reapplied.parsed.unit) effectiveUnit = reapplied.parsed.unit;
        }
      }
    }
    const applied = applyProductToItem(
      {
        id: pendingItem.id,
        item: pendingItem.item,
        quantity: effectiveQty,
        count: effectiveQty,
        ...(explicitPackGrams !== null ? { packGrams: explicitPackGrams, grams: explicitPackGrams } : {}),
        ...(sourceTranscript ? { sourceTranscript } : {})
      },
      res.product,
      {
        quantity: effectiveQty,
        unit: effectiveUnit,
        ...(explicitPackGrams !== null ? { packGrams: explicitPackGrams } : {})
      }
    );

    let finalGrams = applied.grams;
    let macros = {
      kcal: applied.kcal,
      protein: applied.protein,
      carbs: applied.carbs,
      fat: applied.fat
    };
    if (res.item && typeof res.item.grams === "number" && Number.isFinite(res.item.grams) && res.item.grams > 0) {
      finalGrams = res.item.grams;
      macros = computeNutritionFromGrams(res.product.per100g, finalGrams);
    }

    const nutritionSource =
      res.nutritionSource || res.item?.nutritionSource || res.product.nutritionSource || "gemini-estimate";

    return normalizeAnalyzedItem(
      stripLookupMeta({
        ...applied,
        grams: finalGrams,
        low: finalGrams,
        high: finalGrams,
        baseGrams: finalGrams,
        baseLow: finalGrams,
        baseHigh: finalGrams,
        kcal: macros.kcal,
        protein: macros.protein,
        carbs: macros.carbs,
        fat: macros.fat,
        nutritionSource,
        needsBrandChoice: Boolean(res.needsBrandChoice || res.item?.needsBrandChoice),
        brandCandidates: Array.isArray(res.candidates) ? res.candidates : [],
        shapeRecipe: res.shapeRecipe || res.item?.shapeRecipe || res.product.shapeRecipe || null,
        ...(res.item?.form ? { form: res.item.form } : {}),
        ...(res.item?.category ? { category: res.item.category } : {})
      }),
      pendingItem.id
    );
  }

  if (
    res.item &&
    typeof res.item.kcal === "number" &&
    Number.isFinite(res.item.kcal) &&
    typeof res.item.grams === "number" &&
    Number.isFinite(res.item.grams) &&
    res.item.grams > 0
  ) {
    return normalizeAnalyzedItem(
      stripLookupMeta({
        ...res.item,
        nutritionSource: res.nutritionSource || res.item.nutritionSource || "gemini-estimate",
        shapeRecipe: res.shapeRecipe || res.item.shapeRecipe || null
      }),
      pendingItem.id
    );
  }

  return makeFailed();
}

/**
 * Resolve a renamed item so nutrition is ALWAYS looked up again (never left at 0 kcal, 0 g)
 * and all open follow-up questions ("Which ones?", "Not sure. Is it", "How was it made?")
 * are closed. Keeps existing packet count and size when renaming to a packaged product.
 *
 * @param {object} existingItem
 * @param {string} toDish
 * @param {{
 *   preResolved?: object | null,
 *   resolveProductFn?: Function | null,
 *   fetchImpl?: typeof fetch,
 *   deviceId?: string,
 *   isOffline?: boolean,
 *   signal?: AbortSignal
 * }} [options]
 * @returns {Promise<object>}
 */
export async function resolveRenamedItem(
  existingItem,
  toDish,
  {
    preResolved = null,
    resolveProductFn = null,
    fetchImpl = globalThis.fetch,
    deviceId = "",
    isOffline = false,
    signal
  } = {}
) {
  const base = existingItem && typeof existingItem === "object" ? existingItem : {};
  const targetName = String(toDish || "").trim();
  const clearFlags = {
    needsBrandChoice: false,
    brandResolved: true,
    brandMismatch: false,
    brandCandidates: [],
    notSure: false,
    dishQuestionResolved: true,
    twoCallsDisagree: false,
    menuDisagrees: false,
    alternatives: [],
    prepResolved: true,
    prepUnspecified: false,
    prepUnresolved: false,
    confidence: "high"
  };

  if (!targetName) {
    return normalizeAnalyzedItem({ ...base, ...clearFlags }, base.id || generateUuidV4());
  }

  const applyResolvedProduct = (prod) => {
    const applied = applyProductToItem(base, prod);
    return normalizeAnalyzedItem(
      stripLookupMeta({
        ...applied,
        ...clearFlags,
        item: prod.displayName || prod.name || formatDishName(targetName) || targetName
      }),
      base.id || generateUuidV4()
    );
  };

  // 1. Pre-resolved product nutrition attached by server (e.g. commandRoute enrichPayloadWithProducts)
  if (preResolved && preResolved.per100g && typeof preResolved.per100g.kcal === "number") {
    return applyResolvedProduct({
      id: preResolved.productId || preResolved.id || null,
      name: preResolved.item || preResolved.name || targetName,
      displayName: preResolved.displayName || preResolved.item || formatDishName(targetName) || targetName,
      brand: preResolved.brand || "",
      per100g: { ...preResolved.per100g },
      unit: preResolved.unit || base.unit || "packet",
      gramsPerUnit: preResolved.gramsPerUnit || preResolved.packGrams || base.packGrams || 50,
      packGrams: preResolved.packGrams ?? null,
      packSizesG: Array.isArray(preResolved.packSizesG) ? preResolved.packSizesG : [],
      allergens: Array.isArray(preResolved.allergens) ? preResolved.allergens : [],
      allergensKnown: Boolean(preResolved.allergensKnown),
      nutritionSource: preResolved.nutritionSource || "open-food-facts",
      category: preResolved.category || base.category || "",
      form: preResolved.form || base.form || "",
      shapeRecipe: preResolved.shapeRecipe || base.shapeRecipe || null
    });
  }

  // 2. Unbranded mess dish in data/dishesTable.js (skip if targetName looks like a packaged brand)
  const targetKind = getPackagedFoodKind(targetName);
  if (!targetKind) {
    const spec = findDishSpec(targetName) || matchDish(targetName);
    if (spec) {
      const qty =
        typeof base.quantity === "number" && Number.isFinite(base.quantity) && base.quantity > 0
          ? base.quantity
          : typeof base.count === "number" && Number.isFinite(base.count) && base.count > 0
            ? base.count
            : 1;
      const computed = computeDishNutrition(spec.dish, qty, spec.unit);
      const isCountable = computed.unit === "pieces" || computed.unit === "slice";
      return normalizeAnalyzedItem(
        stripLookupMeta({
          ...base,
          ...clearFlags,
          item: spec.allergensKnown === false ? formatDishName(targetName) : spec.dish,
          quantity: computed.quantity,
          unit: computed.unit,
          count: isCountable ? Math.max(1, Math.round(computed.quantity)) : 1,
          grams: computed.grams,
          kcal: computed.kcal,
          protein: computed.protein,
          carbs: computed.carbs,
          fat: computed.fat,
          per100g: { ...spec.per100g },
          allergens: spec.allergensKnown === false ? [] : [...(spec.allergens || [])],
          allergensKnown: spec.allergensKnown !== false,
          nutritionSource: "typical-value"
        }),
        base.id || generateUuidV4()
      );
    }
  }

  // 3. Look up via /api/products/resolve (or injected resolveProductFn)
  if (!isOffline || typeof resolveProductFn === "function") {
    try {
      const qty =
        typeof base.quantity === "number" && Number.isFinite(base.quantity) && base.quantity > 0
          ? base.quantity
          : 1;
      const params = {
        query: targetName,
        quantity: qty,
        unit: base.unit || undefined,
        includeShape: true,
        allowGemini: !isOffline,
        deviceId,
        ...(signal ? { signal } : {})
      };
      const res =
        typeof resolveProductFn === "function"
          ? await resolveProductFn(params)
          : await resolveProduct({ ...params, fetchImpl });
      if (res?.product?.per100g && typeof res.product.per100g.kcal === "number") {
        const enriched = res.shapeRecipe && !res.product.shapeRecipe
          ? { ...res.product, shapeRecipe: res.shapeRecipe }
          : res.product;
        return applyResolvedProduct(enriched);
      }
    } catch (err) {
      if (err?.name === "AbortError" && signal?.aborted) throw err;
      // fall through to preset fallback
    }
  }

  // 4. Built-in Indian brand preset fallback (never silently leave 0 kcal, 0 g!)
  const presetMatch = findPresetProductForQuery(targetName);
  if (presetMatch && presetMatch.per100g) {
    return applyResolvedProduct(presetMatch);
  }

  // 5. Last resort: keep existing valid per100g/macros instead of wiping to 0 kcal, 0 g
  const hasExistingValidNutrition =
    typeof base.kcal === "number" && Number.isFinite(base.kcal) && base.kcal > 0 &&
    typeof base.grams === "number" && Number.isFinite(base.grams) && base.grams > 0;
  return normalizeAnalyzedItem(
    stripLookupMeta({
      ...base,
      ...clearFlags,
      item: formatDishName(targetName) || targetName,
      ...(hasExistingValidNutrition ? {} : { nutritionSource: base.nutritionSource || "user-entry" })
    }),
    base.id || generateUuidV4()
  );
}

/**
 * Resolve every item in `items` with lookupStatus === "loading" concurrently.
 * Invokes `onItemResolved(itemId, resolvedItem)` as each lookup completes.
 *
 * @param {Array<object>} items
 * @param {{
 *   onItemResolved?: ((itemId: string, resolvedItem: object) => void) | null,
 *   resolveProductFn?: Function | null,
 *   fetchImpl?: typeof fetch,
 *   deviceId?: string,
 *   isOffline?: boolean,
 *   signal?: AbortSignal
 * }} [options]
 * @returns {Promise<Array<object>>}
 */
export async function resolvePendingDraftItems(
  items,
  {
    onItemResolved = null,
    resolveProductFn = null,
    fetchImpl = globalThis.fetch,
    deviceId = "",
    isOffline = false,
    signal
  } = {}
) {
  if (!Array.isArray(items) || !items.some((it) => it?.lookupStatus === "loading")) {
    return Array.isArray(items) ? items : [];
  }

  return Promise.all(
    items.map(async (item) => {
      if (item?.lookupStatus !== "loading") {
        return item;
      }
      const resolved = await resolveActionItemViaProducts(item, {
        resolveProductFn,
        fetchImpl,
        deviceId,
        isOffline,
        signal
      });
      if (typeof onItemResolved === "function") {
        onItemResolved(item.id, resolved);
      }
      return resolved;
    })
  );
}
