const MAX_QUERY_LENGTH = 120;
const MAX_BARCODE_LENGTH = 32;
const BARCODE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "itf", "code_128"];

const MAX_PRODUCTS_SESSION_CACHE = 100;
let productsCacheByFetch = new WeakMap();
const fallbackProductsCache = { entries: new Map(), inFlight: new Map() };

function getProductsCacheStore(fetchImpl) {
  if (!fetchImpl || (typeof fetchImpl !== "function" && typeof fetchImpl !== "object")) {
    return fallbackProductsCache;
  }
  let store = productsCacheByFetch.get(fetchImpl);
  if (!store) {
    store = { entries: new Map(), inFlight: new Map() };
    productsCacheByFetch.set(fetchImpl, store);
  }
  return store;
}

export function clearProductsSessionCache() {
  productsCacheByFetch = new WeakMap();
  fallbackProductsCache.entries.clear();
  fallbackProductsCache.inFlight.clear();
}

export class ProductsClientError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "ProductsClientError";
    this.code = code || "PRODUCTS_REQUEST_FAILED";
    this.status = status;
  }
}

/**
 * Strip non-digits from a barcode string.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeBarcodeDigits(raw) {
  return String(raw || "").replace(/\D+/g, "").slice(0, MAX_BARCODE_LENGTH);
}

/**
 * Validate GS1 Mod-10 check digit for EAN-8, UPC-A (12), EAN-13, or GTIN-14.
 * @param {string} raw
 * @returns {boolean}
 */
export function validateBarcodeCheckDigit(raw) {
  const digits = normalizeBarcodeDigits(raw);
  if (![8, 12, 13, 14].includes(digits.length)) return false;

  let sum = 0;
  const bodyLen = digits.length - 1;
  for (let i = 0; i < bodyLen; i += 1) {
    const val = Number(digits[bodyLen - 1 - i]);
    if (!Number.isInteger(val)) return false;
    sum += i % 2 === 0 ? val * 3 : val;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(digits[bodyLen]);
}

function buildHeaders(deviceId, isJson = false) {
  const headers = {};
  if (isJson) {
    headers["Content-Type"] = "application/json";
  }
  if (deviceId) {
    headers["X-Device-Id"] = deviceId;
  }
  return headers;
}

async function parseJsonSafe(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Search packaged foods via GET /api/products/search.
 * NEVER pass remote=true during live typing — keep remote=false for typeahead!
 * @param {{
 *   query: string,
 *   limit?: number,
 *   remote?: boolean,
 *   deviceId?: string,
 *   signal?: AbortSignal,
 *   fetchImpl?: typeof fetch
 * }} params
 * @returns {Promise<{ items: Array<object>, source: string, elapsedMs: number }>}
 */
export async function searchProductsRemote({
  query,
  limit = 12,
  remote = false,
  deviceId = "",
  signal,
  fetchImpl = globalThis.fetch
}) {
  const trimmed = typeof query === "string" ? query.trim().slice(0, MAX_QUERY_LENGTH) : "";
  if (!trimmed) {
    return { items: [], source: "none", elapsedMs: 0 };
  }

  const clampedLimit = Math.max(1, Math.min(30, Math.round(Number(limit) || 12)));
  const params = new URLSearchParams({
    q: trimmed,
    limit: String(clampedLimit),
    remote: remote ? "1" : "0"
  });

  let response;
  try {
    response = await fetchImpl(`/api/products/search?${params.toString()}`, {
      method: "GET",
      headers: buildHeaders(deviceId, false),
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new ProductsClientError(
      "NETWORK_ERROR",
      "Could not reach the product catalogue. You can still log it."
    );
  }

  const data = await parseJsonSafe(response);
  if (!response.ok) {
    throw new ProductsClientError(
      data?.error?.code || "PRODUCT_SEARCH_FAILED",
      data?.error?.message || "Product search failed.",
      response.status
    );
  }

  return {
    items: Array.isArray(data?.items) ? data.items : [],
    source: typeof data?.source === "string" ? data.source : "none",
    elapsedMs: Number(data?.elapsedMs) || 0
  };
}

/**
 * Typeahead-safe search wrapper: strictly hardcoded to remote=false (local DB only).
 */
export function searchProductsTypeahead(params) {
  return searchProductsRemote({ ...params, remote: false });
}

/**
 * Look up a packaged product by barcode via GET /api/products/barcode/:code.
 * @param {{
 *   code: string,
 *   deviceId?: string,
 *   signal?: AbortSignal,
 *   fetchImpl?: typeof fetch
 * }} params
 * @returns {Promise<{ found: boolean, product: object | null, nutritionSource: string | null }>}
 */
export async function lookupBarcode({
  code,
  deviceId = "",
  signal,
  fetchImpl = globalThis.fetch
}) {
  const digits = normalizeBarcodeDigits(code);
  if (!validateBarcodeCheckDigit(digits)) {
    throw new ProductsClientError(
      "INVALID_BARCODE",
      "That barcode number didn’t pass the check digit."
    );
  }

  let response;
  try {
    response = await fetchImpl(`/api/products/barcode/${encodeURIComponent(digits)}`, {
      method: "GET",
      headers: buildHeaders(deviceId, false),
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new ProductsClientError(
      "NETWORK_ERROR",
      "Could not look up that barcode right now."
    );
  }

  const data = await parseJsonSafe(response);
  if (!response.ok) {
    throw new ProductsClientError(
      data?.error?.code || "BARCODE_LOOKUP_FAILED",
      data?.error?.message || "Could not look up that barcode.",
      response.status
    );
  }

  return {
    found: Boolean(data?.found),
    product: data?.product || null,
    nutritionSource: data?.nutritionSource || data?.product?.nutritionSource || null
  };
}

/**
 * Resolve a packaged or outside food via POST /api/products/resolve.
 * Sends ONLY food query/quantity/unit flags — never personal details.
 * @param {{
 *   query: string,
 *   quantity?: number,
 *   unit?: string,
 *   includeShape?: boolean,
 *   allowGemini?: boolean,
 *   deviceId?: string,
 *   signal?: AbortSignal,
 *   fetchImpl?: typeof fetch
 * }} params
 */
export async function resolveProduct({
  query,
  quantity,
  unit,
  transcript = "",
  includeShape = true,
  allowGemini = true,
  deviceId = "",
  signal,
  fetchImpl = globalThis.fetch
}) {
  const trimmed = typeof query === "string" ? query.trim().slice(0, MAX_QUERY_LENGTH) : "";
  if (!trimmed) {
    throw new ProductsClientError("EMPTY_QUERY", "Type a food or brand name first.");
  }

  const body = {
    query: trimmed,
    includeShape: Boolean(includeShape),
    allowGemini: Boolean(allowGemini)
  };
  if (typeof quantity === "number" && Number.isFinite(quantity) && quantity > 0) {
    body.quantity = quantity;
  }
  if (typeof unit === "string" && unit.trim()) {
    body.unit = unit.trim();
  }
  if (typeof transcript === "string" && transcript.trim()) {
    body.transcript = transcript.trim().slice(0, 240);
  }

  const cacheStore = getProductsCacheStore(fetchImpl);
  const cacheKey = JSON.stringify(body);
  if (cacheStore.entries.has(cacheKey)) {
    return cacheStore.entries.get(cacheKey);
  }
  if (cacheStore.inFlight.has(cacheKey)) {
    return cacheStore.inFlight.get(cacheKey);
  }

  const reqPromise = (async () => {
    let response;
    try {
      response = await fetchImpl("/api/products/resolve", {
        method: "POST",
        headers: buildHeaders(deviceId, true),
        body: JSON.stringify(body),
        signal
      });
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      throw new ProductsClientError(
        "NETWORK_ERROR",
        "Could not reach the server to look up that food."
      );
    }

    const data = await parseJsonSafe(response);
    if (!response.ok) {
      throw new ProductsClientError(
        data?.error?.code || "PRODUCT_RESOLVE_FAILED",
        data?.error?.message || "Could not look up that food.",
        response.status
      );
    }

    const result = {
      product: data?.product || null,
      item: data?.item || null,
      nutritionSource: data?.nutritionSource || data?.product?.nutritionSource || null,
      candidates: Array.isArray(data?.candidates) ? data.candidates : [],
      needsBrandChoice: Boolean(data?.needsBrandChoice),
      shapeRecipe: data?.shapeRecipe || data?.product?.shapeRecipe || null
    };
    while (cacheStore.entries.size >= MAX_PRODUCTS_SESSION_CACHE) {
      const oldestKey = cacheStore.entries.keys().next().value;
      if (oldestKey === undefined) break;
      cacheStore.entries.delete(oldestKey);
    }
    cacheStore.entries.set(cacheKey, result);
    return result;
  })();

  cacheStore.inFlight.set(cacheKey, reqPromise);
  try {
    return await reqPromise;
  } finally {
    cacheStore.inFlight.delete(cacheKey);
  }
}

/**
 * Upload a packet photo (front, nutrition table, or barcode) to POST /api/products/packet-photo.
 * @param {{
 *   file: Blob | File,
 *   barcode?: string | null,
 *   deviceId?: string,
 *   signal?: AbortSignal,
 *   fetchImpl?: typeof fetch
 * }} params
 */
export async function uploadPacketPhoto({
  file,
  barcode = null,
  deviceId = "",
  signal,
  fetchImpl = globalThis.fetch
}) {
  if (!file) {
    throw new ProductsClientError("MISSING_PHOTO", "Choose a photo of the packet first.");
  }

  const form = new FormData();
  form.append("photo", file, file.name || "packet.jpg");
  const cleanBarcode = barcode ? normalizeBarcodeDigits(barcode) : "";
  if (cleanBarcode && validateBarcodeCheckDigit(cleanBarcode)) {
    form.append("barcode", cleanBarcode);
  }

  let response;
  try {
    response = await fetchImpl("/api/products/packet-photo", {
      method: "POST",
      headers: buildHeaders(deviceId, false),
      body: form,
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new ProductsClientError(
      "NETWORK_ERROR",
      "Could not reach the server to read that packet."
    );
  }

  const data = await parseJsonSafe(response);
  if (!response.ok) {
    throw new ProductsClientError(
      data?.error?.code || "PACKET_PHOTO_FAILED",
      data?.error?.message || "Could not read that packet photo.",
      response.status
    );
  }

  return {
    product: data?.product || null,
    nutritionTable: data?.nutritionTable || null,
    barcode: data?.barcode || cleanBarcode || null,
    needsConfirm: Boolean(data?.needsConfirm),
    plausibilityWarning: data?.plausibilityWarning || "",
    nutritionSource: data?.nutritionSource || data?.product?.nutritionSource || "from-packet",
    candidates: Array.isArray(data?.candidates) ? data.candidates : []
  };
}

/**
 * Attempt to read a barcode from an image File/Blob using the browser's BarcodeDetector.
 * Gracefully returns null when unsupported, when no valid barcode is found, or on any error.
 * @param {Blob | File} file
 * @returns {Promise<string | null>}
 */
export async function detectBarcodeInImageFile(file) {
  if (!file) return null;
  if (typeof globalThis === "undefined") return null;
  const Detector = globalThis.BarcodeDetector;
  if (typeof Detector !== "function") return null;
  if (typeof globalThis.createImageBitmap !== "function") return null;

  let bitmap = null;
  try {
    let formats = BARCODE_FORMATS;
    if (typeof Detector.getSupportedFormats === "function") {
      try {
        const supported = await Detector.getSupportedFormats();
        if (Array.isArray(supported) && supported.length > 0) {
          const intersection = BARCODE_FORMATS.filter((f) => supported.includes(f));
          formats = intersection.length > 0 ? intersection : supported;
        }
      } catch {
        formats = BARCODE_FORMATS;
      }
    }

    const detector = new Detector({ formats });
    bitmap = await globalThis.createImageBitmap(file);
    const detections = await detector.detect(bitmap);
    if (!Array.isArray(detections) || detections.length === 0) return null;

    for (const det of detections) {
      const candidate = normalizeBarcodeDigits(det?.rawValue || "");
      if (candidate && validateBarcodeCheckDigit(candidate)) {
        return candidate;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (bitmap && typeof bitmap.close === "function") {
      try {
        bitmap.close();
      } catch {
        // ignore close failures
      }
    }
  }
}
