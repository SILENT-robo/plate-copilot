/**
 * Image format verification by magic bytes (never trusts filename or MIME header).
 */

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
