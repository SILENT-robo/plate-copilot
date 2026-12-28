/**
 * Image format & structural integrity verification by raw bytes
 * (never trusts filename or MIME header).
 */

export const DAMAGED_IMAGE_CODE = 'DAMAGED_IMAGE';
export const DAMAGED_IMAGE_MESSAGE = 'This photo is damaged. Take it again or choose another.';

const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function isStandaloneJpegMarker(marker) {
  return marker === 0x01 || marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7);
}

function isCompleteJpeg(buffer) {
  if (!buffer || buffer.length < 4) return false;
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) return false;

  let offset = 2;
  let seenSof = false;
  let seenSos = false;
  const len = buffer.length;

  while (offset < len) {
    if (buffer[offset] !== 0xff) return false;
    while (offset < len && buffer[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= len) return false;
    const marker = buffer[offset];
    offset += 1;

    if (marker === 0xd9) {
      return seenSof && seenSos;
    }
    if (isStandaloneJpegMarker(marker)) {
      continue;
    }

    if (offset + 2 > len) return false;
    const segLen = (buffer[offset] << 8) | buffer[offset + 1];
    if (segLen < 2 || offset + segLen > len) return false;

    if (SOF_MARKERS.has(marker)) {
      if (segLen < 8) return false;
      const height = (buffer[offset + 3] << 8) | buffer[offset + 4];
      const width = (buffer[offset + 5] << 8) | buffer[offset + 6];
      if (width <= 0 || height <= 0) return false;
      seenSof = true;
    }

    offset += segLen;

    if (marker === 0xda) {
      seenSos = true;
      // Scan entropy-coded data skipping FF 00 byte-stuffing and FF D0..D7 restart markers.
      while (offset < len) {
        if (buffer[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        let nextIdx = offset + 1;
        while (nextIdx < len && buffer[nextIdx] === 0xff) {
          nextIdx += 1;
        }
        if (nextIdx >= len) return false;
        const nextMarker = buffer[nextIdx];
        if (nextMarker === 0x00 || (nextMarker >= 0xd0 && nextMarker <= 0xd7)) {
          offset = nextIdx + 1;
          continue;
        }
        if (nextMarker === 0xd9) {
          return seenSof && seenSos;
        }
        offset = nextIdx - 1;
        break;
      }
      if (offset >= len) return false;
    }
  }

  return false;
}

function isCompletePng(buffer) {
  if (!buffer || buffer.length < 33) return false;
  let offset = 8;
  let chunkIndex = 0;
  let seenIhdr = false;
  let seenIdat = false;
  const len = buffer.length;

  while (offset + 12 <= len) {
    const chunkLen =
      ((buffer[offset] << 24) >>> 0) +
      (buffer[offset + 1] << 16) +
      (buffer[offset + 2] << 8) +
      buffer[offset + 3];
    const type =
      String.fromCharCode(buffer[offset + 4]) +
      String.fromCharCode(buffer[offset + 5]) +
      String.fromCharCode(buffer[offset + 6]) +
      String.fromCharCode(buffer[offset + 7]);
    const totalChunkSize = 12 + chunkLen;
    if (chunkLen < 0 || offset + totalChunkSize > len) {
      return false;
    }

    if (chunkIndex === 0) {
      if (type !== 'IHDR' || chunkLen !== 13) return false;
      const width =
        ((buffer[offset + 8] << 24) >>> 0) +
        (buffer[offset + 9] << 16) +
        (buffer[offset + 10] << 8) +
        buffer[offset + 11];
      const height =
        ((buffer[offset + 12] << 24) >>> 0) +
        (buffer[offset + 13] << 16) +
        (buffer[offset + 14] << 8) +
        buffer[offset + 15];
      if (width <= 0 || height <= 0) return false;
      seenIhdr = true;
    } else if (type === 'IDAT') {
      seenIdat = true;
    } else if (type === 'IEND') {
      return seenIhdr && seenIdat && chunkLen === 0;
    }

    offset += totalChunkSize;
    chunkIndex += 1;
  }

  return false;
}

function isCompleteWebp(buffer) {
  if (!buffer || buffer.length < 20) return false;
  const riffSize =
    buffer[4] +
    (buffer[5] << 8) +
    (buffer[6] << 16) +
    ((buffer[7] << 24) >>> 0);
  const declaredEnd = 8 + riffSize;
  if (riffSize < 12 || buffer.length < declaredEnd) {
    return false;
  }

  let offset = 12;
  let seenImageChunk = false;

  while (offset + 8 <= declaredEnd) {
    const type =
      String.fromCharCode(buffer[offset]) +
      String.fromCharCode(buffer[offset + 1]) +
      String.fromCharCode(buffer[offset + 2]) +
      String.fromCharCode(buffer[offset + 3]);
    const chunkSize =
      buffer[offset + 4] +
      (buffer[offset + 5] << 8) +
      (buffer[offset + 6] << 16) +
      ((buffer[offset + 7] << 24) >>> 0);
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkEnd = offset + 8 + chunkSize;
    if (chunkEnd > declaredEnd) {
      return false;
    }

    if (type === 'VP8 ') {
      if (chunkSize >= 10) seenImageChunk = true;
    } else if (type === 'VP8L') {
      if (chunkSize < 5 || buffer[offset + 8] !== 0x2f) return false;
      seenImageChunk = true;
    } else if (type === 'VP8X') {
      if (chunkSize >= 10) seenImageChunk = true;
    }

    offset += 8 + paddedSize;
  }

  return seenImageChunk;
}

/**
 * Validates both magic bytes and structural completeness for JPEG, PNG, and WebP buffers.
 * Distinguishes non-image bytes (`reason: 'invalid'`) from truncated/damaged images (`reason: 'damaged'`).
 * @param {Buffer | Uint8Array} buffer
 * @returns {{ valid: boolean, reason: 'invalid' | 'damaged' | null, mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | null }}
 */
export function validateImageBuffer(buffer) {
  const mimeType = detectImageMimeType(buffer);
  if (!mimeType) {
    return { valid: false, reason: 'invalid', mimeType: null };
  }

  const complete =
    mimeType === 'image/jpeg'
      ? isCompleteJpeg(buffer)
      : mimeType === 'image/png'
        ? isCompletePng(buffer)
        : isCompleteWebp(buffer);

  if (!complete) {
    return { valid: false, reason: 'damaged', mimeType };
  }

  return { valid: true, reason: null, mimeType };
}

/**
 * Detects JPEG, PNG, or WebP from raw file bytes.
 * @param {Buffer | Uint8Array} buffer
 * @returns {'image/jpeg' | 'image/png' | 'image/webp' | null}
 */
export function detectImageMimeType(buffer) {
  if (!buffer || buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: "RIFF" <4 bytes size> "WEBP"
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Detects JPEG, PNG, WebP, or optionally PDF from raw file bytes.
 * @param {Buffer | Uint8Array} buffer
 * @param {{ allowPdf?: boolean }} [options]
 * @returns {'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf' | null}
 */
export function detectUploadMimeType(buffer, { allowPdf = false } = {}) {
  const imageMime = detectImageMimeType(buffer);
  if (imageMime) {
    return imageMime;
  }

  if (
    allowPdf &&
    buffer &&
    buffer.length >= 5 &&
    buffer[0] === 0x25 && // %
    buffer[1] === 0x50 && // P
    buffer[2] === 0x44 && // D
    buffer[3] === 0x46 && // F
    buffer[4] === 0x2d // -
  ) {
    return 'application/pdf';
  }

  return null;
}
