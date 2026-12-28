export const MAX_LONG_SIDE_PX = 1600;
export const JPEG_QUALITY = 0.85;
export const DAMAGED_PHOTO_CODE = "DAMAGED_IMAGE";
export const DAMAGED_PHOTO_MESSAGE = "This photo is damaged. Take it again or choose another.";

export class DamagedPhotoError extends Error {
  constructor(message = DAMAGED_PHOTO_MESSAGE) {
    super(message);
    this.name = "DamagedPhotoError";
    this.code = DAMAGED_PHOTO_CODE;
  }
}

/**
 * Compute target dimensions scaled down so the long side is at most maxLongSide.
 * Preserves aspect ratio and never upscales smaller images.
 * @param {number} width
 * @param {number} height
 * @param {number} [maxLongSide]
 * @returns {{ width: number, height: number, scaled: boolean }}
 */
export function computeScaledDimensions(width, height, maxLongSide = MAX_LONG_SIDE_PX) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0, scaled: false };
  }

  const longSide = Math.max(width, height);
  if (longSide <= maxLongSide) {
    return { width: Math.round(width), height: Math.round(height), scaled: false };
  }

  const ratio = maxLongSide / longSide;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    scaled: true
  };
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Image decode failed"));
    };
    img.src = url;
  });
}

function canvasToJpegBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob !== "function") {
      reject(new Error("Canvas toBlob unavailable"));
      return;
    }
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Canvas produced empty blob"));
      },
      "image/jpeg",
      quality
    );
  });
}

/**
 * Verify that a photo file/blob is non-empty and can be decoded in the browser.
 * Throws `DamagedPhotoError` if empty, unreadable, or has zero dimensions.
 * Returns `{ source, bitmap, width, height }` or `null` when no decoder exists (headless Node).
 * @param {File | Blob} file
 * @param {{ createImageBitmap?: Function, loadImage?: Function }} [options]
 */
export async function verifyPhotoDecodable(file, options = {}) {
  if (!file) {
    throw new DamagedPhotoError();
  }
  if (typeof file.size === "number" && file.size === 0) {
    throw new DamagedPhotoError();
  }

  const createBitmapFn =
    options.createImageBitmap ??
    (typeof globalThis.createImageBitmap === "function"
      ? globalThis.createImageBitmap.bind(globalThis)
      : null);
  const loadImgFn =
    options.loadImage ??
    (typeof Image === "function" && typeof URL?.createObjectURL === "function"
      ? loadImageElement
      : null);

  if (!createBitmapFn && !loadImgFn) {
    return null;
  }

  let bitmap = null;
  let imgEl = null;

  if (createBitmapFn) {
    try {
      bitmap = await createBitmapFn(file, { imageOrientation: "from-image" });
    } catch {
      try {
        bitmap = await createBitmapFn(file);
      } catch {
        bitmap = null;
      }
    }
  }

  if (!bitmap && loadImgFn) {
    try {
      imgEl = await loadImgFn(file);
    } catch {
      imgEl = null;
    }
  }

  const source = bitmap || imgEl;
  if (!source) {
    throw new DamagedPhotoError();
  }

  const width = bitmap ? bitmap.width : imgEl.naturalWidth;
  const height = bitmap ? bitmap.height : imgEl.naturalHeight;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    if (bitmap && typeof bitmap.close === "function") {
      bitmap.close();
    }
    throw new DamagedPhotoError();
  }

  return { source, bitmap, width, height };
}

/**
 * Verify a photo can be decoded and downscale it in the browser to JPEG with max 1600px
 * on the long side, preserving orientation. Rejects with `DamagedPhotoError` if empty or
 * undecodable so damaged photos are caught before upload.
 * @param {File | Blob} file
 * @param {{ maxLongSide?: number, quality?: number, createImageBitmap?: Function, loadImage?: Function }} [options]
 * @returns {Promise<{ blob: Blob, filename: string, wasDownscaled: boolean }>}
 */
export async function preparePhotoForUpload(file, options = {}) {
  const maxLongSide = options.maxLongSide || MAX_LONG_SIDE_PX;
  const quality = options.quality || JPEG_QUALITY;
  const fallbackName = file?.name || "plate.jpg";

  if (!file) {
    return { blob: file, filename: fallbackName, wasDownscaled: false };
  }

  const decoded = await verifyPhotoDecodable(file, options);
  if (!decoded) {
    return { blob: file, filename: fallbackName, wasDownscaled: false };
  }

  const { source, bitmap, width: srcWidth, height: srcHeight } = decoded;
  try {
    if (typeof document === "undefined") {
      return { blob: file, filename: fallbackName, wasDownscaled: false };
    }

    const { width, height } = computeScaledDimensions(srcWidth, srcHeight, maxLongSide);
    if (width <= 0 || height <= 0) {
      throw new DamagedPhotoError();
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { blob: file, filename: fallbackName, wasDownscaled: false };
    }

    ctx.drawImage(source, 0, 0, width, height);
    const jpegBlob = await canvasToJpegBlob(canvas, quality);
    const baseName = fallbackName.replace(/\.[^.]+$/, "") || "plate";

    return {
      blob: jpegBlob,
      filename: `${baseName}.jpg`,
      wasDownscaled: true
    };
  } catch (err) {
    if (err instanceof DamagedPhotoError) {
      throw err;
    }
    return { blob: file, filename: fallbackName, wasDownscaled: false };
  } finally {
    if (bitmap && typeof bitmap.close === "function") {
      bitmap.close();
    }
  }
}
