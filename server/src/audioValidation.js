/**
 * Audio validation by binary container and header inspection (never trusts filename or MIME header).
 * Supports 16 kHz mono PCM WAV up to 30 seconds and 2 MB (2097152 bytes).
 */

export const MAX_AUDIO_BYTES = 2 * 1024 * 1024; // 2097152 bytes
export const MAX_AUDIO_DURATION_SECONDS = 30;
export const REQUIRED_WAV_SAMPLE_RATE = 16000;
export const REQUIRED_WAV_CHANNELS = 1;
export const REQUIRED_WAV_AUDIO_FORMAT = 1; // PCM

const VALID_PCM_BIT_DEPTHS = new Set([8, 16, 24, 32]);

/**
 * Inspects a WAV file buffer via RIFF/WAVE/`fmt `/data chunks.
 * Enforces PCM format 1, mono (1 channel), 16000 Hz sample rate, valid PCM bit depth,
 * non-empty data chunk, and duration <= 30 seconds.
 * @param {Buffer | Uint8Array | null | undefined} buffer
 * @returns {{
 *   valid: true,
 *   sampleRate: number,
 *   numChannels: number,
 *   bitsPerSample: number,
 *   dataSize: number,
 *   durationSeconds: number
 * } | { valid: false, reason: string }}
 */
export function validateWavBuffer(buffer) {
  if (!buffer || !Buffer.isBuffer(buffer)) {
    return { valid: false, reason: 'Missing audio buffer.' };
  }

  if (buffer.length < 44) {
    return { valid: false, reason: 'Audio file is too short to be a valid WAV.' };
  }

  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    return { valid: false, reason: 'Audio file must be a valid RIFF/WAVE file.' };
  }

  let fmtInfo = null;
  let dataSize = null;
  let offset = 12;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;

    if (dataEnd > buffer.length) {
      return { valid: false, reason: 'WAV file has a truncated chunk.' };
    }

    if (chunkId === 'fmt ') {
      if (chunkSize < 16) {
        return { valid: false, reason: 'WAV fmt chunk is incomplete.' };
      }
      const audioFormat = buffer.readUInt16LE(dataStart);
      const numChannels = buffer.readUInt16LE(dataStart + 2);
      const sampleRate = buffer.readUInt32LE(dataStart + 4);
      const bitsPerSample = buffer.readUInt16LE(dataStart + 14);
      fmtInfo = { audioFormat, numChannels, sampleRate, bitsPerSample };
    } else if (chunkId === 'data') {
      dataSize = chunkSize;
    }

    // RIFF chunks are word-aligned (padded by 1 byte if odd size).
    const paddedEnd = dataEnd + (chunkSize % 2);
    offset = paddedEnd <= buffer.length ? paddedEnd : dataEnd;
  }

  if (!fmtInfo || dataSize === null) {
    return { valid: false, reason: 'WAV file is missing required fmt or data chunks.' };
  }

  if (fmtInfo.audioFormat !== REQUIRED_WAV_AUDIO_FORMAT) {
    return { valid: false, reason: 'WAV file must use PCM format (format 1).' };
  }

  if (fmtInfo.numChannels !== REQUIRED_WAV_CHANNELS) {
    return { valid: false, reason: 'WAV audio must be mono (1 channel).' };
  }

  if (fmtInfo.sampleRate !== REQUIRED_WAV_SAMPLE_RATE) {
    return { valid: false, reason: 'WAV audio must use a 16000 Hz sample rate.' };
  }

  if (!VALID_PCM_BIT_DEPTHS.has(fmtInfo.bitsPerSample)) {
    return { valid: false, reason: 'WAV audio has an unsupported PCM bit depth.' };
  }

  if (dataSize <= 0) {
    return { valid: false, reason: 'WAV audio contains no sound data.' };
  }

  const bytesPerSecond =
    fmtInfo.sampleRate * fmtInfo.numChannels * (fmtInfo.bitsPerSample / 8);
  const durationSeconds = dataSize / bytesPerSecond;

  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return { valid: false, reason: 'WAV audio duration is invalid.' };
  }

  if (durationSeconds > MAX_AUDIO_DURATION_SECONDS) {
    return { valid: false, reason: 'Recording must be 30 seconds or shorter.' };
  }

  return {
    valid: true,
    sampleRate: fmtInfo.sampleRate,
    numChannels: fmtInfo.numChannels,
    bitsPerSample: fmtInfo.bitsPerSample,
    dataSize,
    durationSeconds,
  };
}
