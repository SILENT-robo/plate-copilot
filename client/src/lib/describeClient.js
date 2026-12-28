import { MAX_AUDIO_BYTES } from "./audioRecorder.js";

export const MAX_DESCRIBE_TEXT_LENGTH = 500;
const MAX_HINTS = 40;
const MAX_HINT_LENGTH = 80;

export class DescribeError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "DescribeError";
    this.code = code || "DESCRIBE_FAILED";
    this.status = status;
  }
}

export function sanitizeDescribeHints(hints) {
  if (!Array.isArray(hints)) return [];
  const seen = new Set();
  const clean = [];
  for (const raw of hints) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim().slice(0, MAX_HINT_LENGTH);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(trimmed);
    if (clean.length >= MAX_HINTS) break;
  }
  return clean;
}

/**
 * Send either a typed description (`{ text, hints }`) or a 16 kHz mono WAV recording
 * (`FormData` with `audio` + optional `hints`) to `POST /api/describe`.
 * Strictly never forwards weight, height, age, sex, bmi, allergies, or dislikes.
 * @param {{
 *   text?: string,
 *   audioBlob?: Blob,
 *   hints?: string[],
 *   deviceId?: string,
 *   signal?: AbortSignal,
 *   fetchImpl?: typeof fetch
 * }} params
 * @returns {Promise<{ items: Array<object>, totals: object }>}
 */
export async function describeMeal({
  text,
  audioBlob,
  hints = [],
  deviceId,
  signal,
  fetchImpl = globalThis.fetch
}) {
  const cleanHints = sanitizeDescribeHints(hints);
  const headers = {};
  if (deviceId) {
    headers["X-Device-Id"] = deviceId;
  }

  let body;
  if (audioBlob) {
    if (typeof audioBlob.size === "number" && audioBlob.size <= 0) {
      throw new DescribeError("EMPTY_AUDIO", "The audio recording was empty. Please try again.");
    }
    if (typeof audioBlob.size === "number" && audioBlob.size > MAX_AUDIO_BYTES) {
      throw new DescribeError(
        "FILE_TOO_LARGE",
        "Audio recording exceeds the 2 MB limit. Please record under 30 seconds."
      );
    }
    const formData = new FormData();
    formData.append("audio", audioBlob, "meal.wav");
    if (cleanHints.length > 0) {
      formData.append("hints", JSON.stringify(cleanHints));
    }
    body = formData;
  } else {
    const trimmed = typeof text === "string" ? text.trim() : "";
    if (!trimmed) {
      throw new DescribeError("EMPTY_TEXT", "Please say or type what you ate.");
    }
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      text: trimmed.slice(0, MAX_DESCRIBE_TEXT_LENGTH),
      hints: cleanHints
    });
  }

  let response;
  try {
    response = await fetchImpl("/api/describe", {
      method: "POST",
      headers,
      body,
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new DescribeError(
      "NETWORK_ERROR",
      "Could not reach the server to read your meal. Please try again."
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new DescribeError(
      data?.error?.code || "DESCRIBE_FAILED",
      data?.error?.message || "Could not understand that meal description. Please try again.",
      response.status
    );
  }

  return {
    items: Array.isArray(data?.items) ? data.items : [],
    totals: data?.totals || { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  };
}
