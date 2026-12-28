export const MAX_LONG_SIDE_PX = 1600;
export const JPEG_QUALITY = 0.85;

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
 * Downscale a photo file in the browser to JPEG with max 1600px on the long side,
 * preserving orientation. If the browser cannot decode the file, returns the
 * original file untouched.
 * @param {File | Blob} file
 * @param {{ maxLongSide?: number, quality?: number }} [options]
 * @returns {Promise<{ blob: Blob, filename: string, wasDownscaled: boolean }>}
 */
export async function preparePhotoForUpload(file, options = {}) {
  const maxLongSide = options.maxLongSide || MAX_LONG_SIDE_PX;
  const quality = options.quality || JPEG_QUALITY;
  const fallbackName = file?.name || "plate.jpg";

  if (!file || typeof document === "undefined") {
    return { blob: file, filename: fallbackName, wasDownscaled: false };
  }

  let bitmap = null;
  let imgEl = null;

  try {
    if (typeof globalThis.createImageBitmap === "function") {
      try {
        bitmap = await globalThis.createImageBitmap(file, { imageOrientation: "from-image" });
      } catch {
        bitmap = await globalThis.createImageBitmap(file);
      }
    } else {
      imgEl = await loadImageElement(file);
    }

    const source = bitmap || imgEl;
    const srcWidth = bitmap ? bitmap.width : imgEl.naturalWidth;
    const srcHeight = bitmap ? bitmap.height : imgEl.naturalHeight;
    const { width, height } = computeScaledDimensions(srcWidth, srcHeight, maxLongSide);

    if (width <= 0 || height <= 0) {
      return { blob: file, filename: fallbackName, wasDownscaled: false };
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
  } catch {
    return { blob: file, filename: fallbackName, wasDownscaled: false };
  } finally {
    if (bitmap && typeof bitmap.close === "function") {
      bitmap.close();
    }
  }
}
