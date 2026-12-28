export const TARGET_SAMPLE_RATE = 16000;
export const MAX_RECORDING_SECONDS = 30;
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024; // 2 MB

export class AudioRecordError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AudioRecordError";
    this.code = code || "AUDIO_ERROR";
  }
}

/**
 * Downmix one or more channel Float32Arrays into a single mono Float32Array.
 * @param {Float32Array | Array<Float32Array>} channels
 * @returns {Float32Array}
 */
export function downmixToMono(channels) {
  if (channels instanceof Float32Array) {
    return channels;
  }
  if (!Array.isArray(channels) || channels.length === 0) {
    return new Float32Array(0);
  }
  if (channels.length === 1) {
    return channels[0] instanceof Float32Array ? channels[0] : new Float32Array(channels[0] || 0);
  }
  const length = channels[0].length;
  const mono = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    let sum = 0;
    for (let c = 0; c < channels.length; c += 1) {
      sum += channels[c][i] || 0;
    }
    mono[i] = sum / channels.length;
  }
  return mono;
}

/**
 * Resample mono Float32 samples to targetSampleRate (default 16 kHz) via linear interpolation.
 * @param {Float32Array} samples
 * @param {number} sourceSampleRate
 * @param {number} [targetSampleRate]
 * @returns {Float32Array}
 */
export function resampleLinear(samples, sourceSampleRate, targetSampleRate = TARGET_SAMPLE_RATE) {
  if (!(samples instanceof Float32Array) || samples.length === 0) {
    return new Float32Array(0);
  }
  if (!Number.isFinite(sourceSampleRate) || sourceSampleRate <= 0 || sourceSampleRate === targetSampleRate) {
    return samples;
  }

  const ratio = sourceSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.round(samples.length / ratio));
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(idx0 + 1, samples.length - 1);
    const frac = srcPos - idx0;
    output[i] = samples[idx0] * (1 - frac) + samples[idx1] * frac;
  }

  return output;
}

/**
 * Convert [-1, 1] Float32 samples into signed 16-bit PCM Int16Array.
 * @param {Float32Array} samples
 * @returns {Int16Array}
 */
export function floatToPcm16(samples) {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] || 0));
    pcm[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return pcm;
}

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/**
 * Encode 16 kHz mono 16-bit PCM samples as a standard 44-byte header RIFF/WAVE buffer.
 * Enforces MAX_AUDIO_BYTES (<= 2 MB) and max 30s duration.
 * @param {Int16Array | Float32Array} samples
 * @param {number} [sampleRate]
 * @returns {Uint8Array}
 */
export function encodePcm16MonoWav(samples, sampleRate = TARGET_SAMPLE_RATE) {
  const pcm16 = samples instanceof Int16Array ? samples : floatToPcm16(samples);
  const maxSamples = MAX_RECORDING_SECONDS * sampleRate;
  const trimmed = pcm16.length > maxSamples ? pcm16.subarray(0, maxSamples) : pcm16;

  const dataByteLength = trimmed.length * 2;
  const totalBytes = 44 + dataByteLength;
  if (totalBytes > MAX_AUDIO_BYTES) {
    throw new AudioRecordError(
      "FILE_TOO_LARGE",
      "Recording exceeded 2 MB. Please record a shorter clip."
    );
  }

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true); // NumChannels = 1 (mono)
  view.setUint32(24, sampleRate, true); // SampleRate = 16000
  view.setUint32(28, sampleRate * 2, true); // ByteRate = sampleRate * 1 * 2
  view.setUint16(32, 2, true); // BlockAlign = 1 * 2
  view.setUint16(34, 16, true); // BitsPerSample = 16
  writeAscii(view, 36, "data");
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < trimmed.length; i += 1) {
    view.setInt16(offset, trimmed[i], true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * Merge Float32Array chunks, resample to 16 kHz mono, and encode as WAV Blob.
 * @param {Array<Float32Array>} chunks
 * @param {number} sourceSampleRate
 * @returns {{ blob: Blob, wavBytes: Uint8Array, durationSec: number, sampleRate: number }}
 */
export function encodeAudioChunksToWav(chunks, sourceSampleRate) {
  const safeChunks = Array.isArray(chunks) ? chunks.filter((c) => c && c.length > 0) : [];
  let totalLength = 0;
  for (const chunk of safeChunks) {
    totalLength += chunk.length;
  }
  const merged = new Float32Array(totalLength);
  let pos = 0;
  for (const chunk of safeChunks) {
    merged.set(chunk, pos);
    pos += chunk.length;
  }

  const resampled = resampleLinear(merged, sourceSampleRate, TARGET_SAMPLE_RATE);
  const maxSamples = MAX_RECORDING_SECONDS * TARGET_SAMPLE_RATE;
  const capped = resampled.length > maxSamples ? resampled.subarray(0, maxSamples) : resampled;
  const wavBytes = encodePcm16MonoWav(capped, TARGET_SAMPLE_RATE);
  const blob = new Blob([wavBytes], { type: "audio/wav" });
  const durationSec = capped.length / TARGET_SAMPLE_RATE;

  return {
    blob,
    wavBytes,
    durationSec,
    sampleRate: TARGET_SAMPLE_RATE
  };
}

/**
 * Check whether browser microphone capture + Web Audio API are available.
 * @returns {boolean}
 */
export function isAudioRecordingSupported() {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const hasGetUserMedia = Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function");
  const hasAudioCtx = Boolean(window.AudioContext || window.webkitAudioContext);
  return hasGetUserMedia && hasAudioCtx;
}

/**
 * Create a browser microphone recorder that outputs 16 kHz mono 16-bit PCM WAV (<= 30s, <= 2 MB).
 * @param {{
 *   maxSeconds?: number,
 *   onTick?: (elapsedSeconds: number) => void,
 *   onAutoStop?: (result: { blob: Blob, durationSec: number, sampleRate: number }) => void,
 *   onError?: (err: AudioRecordError) => void
 * }} [options]
 */
export function createAudioRecorder(options = {}) {
  const maxSeconds = Math.min(MAX_RECORDING_SECONDS, Math.max(1, options.maxSeconds || MAX_RECORDING_SECONDS));

  let stream = null;
  let audioCtx = null;
  let sourceNode = null;
  let processorNode = null;
  let gainNode = null;
  let chunks = [];
  let sourceSampleRate = TARGET_SAMPLE_RATE;
  let timerId = null;
  let startedAt = 0;
  let isRecording = false;
  let stopping = false;

  const cleanup = async () => {
    if (timerId !== null && typeof window !== "undefined") {
      window.clearInterval(timerId);
      timerId = null;
    }
    try {
      processorNode?.disconnect();
      sourceNode?.disconnect();
      gainNode?.disconnect();
    } catch {
      // Ignore Web Audio disconnect errors
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
    }
    if (audioCtx && audioCtx.state !== "closed") {
      try {
        await audioCtx.close();
      } catch {
        // Ignore close errors
      }
    }
    stream = null;
    audioCtx = null;
    sourceNode = null;
    processorNode = null;
    gainNode = null;
  };

  async function start() {
    if (isRecording) return;
    if (!isAudioRecordingSupported()) {
      throw new AudioRecordError(
        "MIC_UNAVAILABLE",
        "Microphone recording is not available in this browser. You can type what you ate instead."
      );
    }

    chunks = [];
    stopping = false;

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true
        }
      });
    } catch (err) {
      const name = err?.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
        throw new AudioRecordError(
          "MIC_PERMISSION_DENIED",
          "Microphone permission was declined. You can still type what you ate below."
        );
      }
      throw new AudioRecordError(
        "MIC_UNAVAILABLE",
        "Could not access a microphone on this device. You can type what you ate below."
      );
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioCtx();
    if (audioCtx.state === "suspended" && typeof audioCtx.resume === "function") {
      await audioCtx.resume();
    }
    sourceSampleRate = audioCtx.sampleRate || TARGET_SAMPLE_RATE;

    sourceNode = audioCtx.createMediaStreamSource(stream);
    processorNode = audioCtx.createScriptProcessor(4096, 1, 1);
    gainNode = audioCtx.createGain();
    gainNode.gain.value = 0;

    processorNode.onaudioprocess = (event) => {
      if (!isRecording) return;
      const input = event.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(input));
    };

    sourceNode.connect(processorNode);
    processorNode.connect(gainNode);
    gainNode.connect(audioCtx.destination);

    isRecording = true;
    startedAt = Date.now();

    if (typeof window !== "undefined") {
      timerId = window.setInterval(async () => {
        if (!isRecording || stopping) return;
        const elapsed = Math.min(maxSeconds, Math.floor((Date.now() - startedAt) / 1000));
        options.onTick?.(elapsed);
        if (Date.now() - startedAt >= maxSeconds * 1000) {
          try {
            const result = await stop();
            if (result) options.onAutoStop?.(result);
          } catch (err) {
            options.onError?.(err);
          }
        }
      }, 250);
    }
  }

  async function stop() {
    if (!isRecording || stopping) return null;
    stopping = true;
    isRecording = false;

    const capturedChunks = chunks;
    const rate = sourceSampleRate;
    chunks = [];
    await cleanup();

    if (capturedChunks.length === 0) {
      throw new AudioRecordError(
        "EMPTY_RECORDING",
        "No audio was captured. Try speaking closer to the mic or typing instead."
      );
    }

    return encodeAudioChunksToWav(capturedChunks, rate);
  }

  async function cancel() {
    isRecording = false;
    stopping = false;
    chunks = [];
    await cleanup();
  }

  return {
    start,
    stop,
    cancel,
    get isRecording() {
      return isRecording;
    }
  };
}
