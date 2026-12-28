import { preparePhotoForUpload } from "./imageResize.js";
import { generateUuidV4 } from "./uuid.js";

export const MAX_MENU_BYTES = 10 * 1024 * 1024;
export const MENU_MAX_LONG_SIDE_PX = 2400;

const IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const IMAGE_EXT_RE = /\.(jpe?g|png|webp)$/i;
const PDF_EXT_RE = /\.pdf$/i;

export class MenuClientError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "MenuClientError";
    this.code = code || "MENU_UPLOAD_FAILED";
    this.status = status;
  }
}

export function isPdfFile(file) {
  if (!file) return false;
  const mime = typeof file.type === "string" ? file.type.toLowerCase() : "";
  if (mime === "application/pdf") return true;
  if (!mime && typeof file.name === "string" && PDF_EXT_RE.test(file.name)) return true;
  return false;
}

export function isImageFile(file) {
  if (!file) return false;
  const mime = typeof file.type === "string" ? file.type.toLowerCase() : "";
  if (IMAGE_MIME_TYPES.has(mime)) return true;
  if (!mime && typeof file.name === "string" && IMAGE_EXT_RE.test(file.name)) return true;
  return false;
}

/**
 * Prepare a menu or canteen file for upload:
 * - PDFs are sent unchanged (up to 10 MB).
 * - Images (JPEG, PNG, WebP) are downscaled to at most 2400 px on the long side.
 * @param {File | Blob} file
 * @param {{ resizeFn?: Function }} [options]
 * @returns {Promise<{ blob: Blob, filename: string, isPdf: boolean, wasDownscaled: boolean }>}
 */
export async function prepareMenuFile(file, options = {}) {
  if (!file) {
    throw new MenuClientError("INVALID_FILE", "Please select a photo or PDF file.");
  }

  const pdf = isPdfFile(file);
  const image = !pdf && isImageFile(file);

  if (!pdf && !image) {
    throw new MenuClientError(
      "INVALID_FILE",
      "Please choose a JPEG, PNG, WebP image or a PDF file."
    );
  }

  if (pdf) {
    if (typeof file.size === "number" && file.size > MAX_MENU_BYTES) {
      throw new MenuClientError(
        "FILE_TOO_LARGE",
        "That PDF is larger than 10 MB. Please choose a smaller file."
      );
    }
    return {
      blob: file,
      filename: file.name || "menu.pdf",
      isPdf: true,
      wasDownscaled: false
    };
  }

  const resizeFn = options.resizeFn || preparePhotoForUpload;
  const prepared = await resizeFn(file, { maxLongSide: MENU_MAX_LONG_SIDE_PX });
  const blob = prepared?.blob || file;
  const filename = prepared?.filename || file.name || "menu.jpg";

  if (typeof blob.size === "number" && blob.size > MAX_MENU_BYTES) {
    throw new MenuClientError(
      "FILE_TOO_LARGE",
      "That image is larger than 10 MB. Please choose a smaller photo."
    );
  }

  return {
    blob,
    filename,
    isPdf: false,
    wasDownscaled: Boolean(prepared?.wasDownscaled)
  };
}

async function postFile({ endpoint, fieldName, file, deviceId, signal, fetchImpl, resizeFn }) {
  const prepared = await prepareMenuFile(file, { resizeFn });
  const formData = new FormData();
  formData.append(fieldName, prepared.blob, prepared.filename);

  const headers = {};
  if (deviceId) {
    headers["X-Device-Id"] = deviceId;
  }

  const doFetch = fetchImpl || globalThis.fetch;
  let response;
  try {
    response = await doFetch(endpoint, {
      method: "POST",
      headers,
      body: formData,
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new MenuClientError(
      "NETWORK_ERROR",
      "Could not reach the server. Check your connection and try again."
    );
  }

  if (!response.ok) {
    let errorBody = null;
    try {
      errorBody = await response.json();
    } catch {
      errorBody = null;
    }
    const code = errorBody?.error?.code || "SERVER_ERROR";
    const message =
      errorBody?.error?.message || `Upload failed with status ${response.status}. Please try again.`;
    throw new MenuClientError(code, message, response.status);
  }

  const data = await response.json();
  if (data?.error) {
    throw new MenuClientError(data.error.code, data.error.message, response.status);
  }
  return data;
}

/**
 * Upload a weekly mess menu photo or PDF to POST /api/menu.
 */
export async function uploadMenuFile({
  file,
  deviceId,
  signal,
  fetchImpl = globalThis.fetch,
  resizeFn
}) {
  return postFile({
    endpoint: "/api/menu",
    fieldName: "menu",
    file,
    deviceId,
    signal,
    fetchImpl,
    resizeFn
  });
}

/**
 * Upload an optional canteen/extras price list photo or PDF to POST /api/canteen.
 */
export async function uploadCanteenFile({
  file,
  deviceId,
  signal,
  fetchImpl = globalThis.fetch,
  resizeFn
}) {
  return postFile({
    endpoint: "/api/canteen",
    fieldName: "canteen",
    file,
    deviceId,
    signal,
    fetchImpl,
    resizeFn
  });
}

/**
 * Normalize server /api/menu response into storage-ready menu state with item IDs.
 * @param {{ days?: Array<object> }} apiResult
 * @param {number} [uploadedAt]
 * @returns {{ uploadedAt: number, days: Array<object> }}
 */
export function normalizeMenuForStorage(apiResult, uploadedAt = Date.now()) {
  const days = Array.isArray(apiResult?.days) ? apiResult.days : [];
  return {
    uploadedAt,
    days: days.map((dayEntry) => {
      const meals = dayEntry?.meals || {};
      const normalizeDishList = (list) =>
        (Array.isArray(list) ? list : [])
          .filter((item) => item && typeof item.dish === "string" && item.dish.trim())
          .map((item) => ({
            id: item.id || generateUuidV4(),
            dish: item.dish.trim(),
            type:
              item.type === "veg" || item.type === "egg" || item.type === "nonveg"
                ? item.type
                : "unknown"
          }));

      return {
        day: dayEntry.day,
        meals: {
          breakfast: normalizeDishList(meals.breakfast),
          lunch: normalizeDishList(meals.lunch),
          snacks: normalizeDishList(meals.snacks),
          dinner: normalizeDishList(meals.dinner)
        }
      };
    })
  };
}

/**
 * Normalize server /api/canteen response into storage-ready canteen state with item IDs.
 * @param {{ items?: Array<object> }} apiResult
 * @param {number} [uploadedAt]
 * @returns {{ uploadedAt: number, items: Array<object> }}
 */
export function normalizeCanteenForStorage(apiResult, uploadedAt = Date.now()) {
  const items = Array.isArray(apiResult?.items) ? apiResult.items : [];
  return {
    uploadedAt,
    items: items
      .filter((item) => item && typeof item.name === "string" && item.name.trim())
      .map((item) => ({
        id: item.id || generateUuidV4(),
        name: item.name.trim(),
        priceRupees:
          typeof item.priceRupees === "number" && Number.isFinite(item.priceRupees) && item.priceRupees >= 0
            ? item.priceRupees
            : null,
        type:
          item.type === "veg" || item.type === "egg" || item.type === "nonveg"
            ? item.type
            : "unknown"
      }))
  };
}
