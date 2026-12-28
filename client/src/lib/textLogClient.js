const MAX_TEXT_LENGTH = 500;
const MAX_HINTS = 40;
const MAX_HINT_LENGTH = 80;

export class TextLogError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "TextLogError";
    this.code = code || "TEXT_LOG_FAILED";
    this.status = status;
  }
}

function sanitizeHints(hints) {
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
 * Send a natural Hindi-English (Hinglish) or English meal description to POST /api/log-text.
 * Strictly sends only { text, hints } — never weight, height, age, sex, bmi, or notes.
 * @param {{
 *   text: string,
 *   hints?: string[],
 *   deviceId?: string,
 *   signal?: AbortSignal,
 *   fetchImpl?: typeof fetch
 * }} params
 */
export async function logMealFromText({
  text,
  hints = [],
  deviceId,
  signal,
  fetchImpl = globalThis.fetch
}) {
  const trimmed = typeof text === "string" ? text.trim() : "";
  if (!trimmed) {
    throw new TextLogError("EMPTY_TEXT", "Please say or type what you ate.");
  }

  const body = {
    text: trimmed.slice(0, MAX_TEXT_LENGTH),
    hints: sanitizeHints(hints)
  };

  const headers = {
    "Content-Type": "application/json"
  };
  if (deviceId) {
    headers["X-Device-Id"] = deviceId;
  }

  let response;
  try {
    response = await fetchImpl("/api/log-text", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new TextLogError(
      "NETWORK_ERROR",
      "Could not reach the server to log your meal. Please try again."
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new TextLogError(
      data?.error?.code || "TEXT_LOG_FAILED",
      data?.error?.message || "Could not understand that meal description. Please try again.",
      response.status
    );
  }

  return data;
}
