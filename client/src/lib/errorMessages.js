import { isChunkLoadError } from "./chunkReload.js";

export const OFFLINE_CHUNK_ERROR_MESSAGE = "You're offline. Try again when you're connected.";
export const GENERIC_CHUNK_ERROR_MESSAGE = "Couldn't load part of the app. Please try again.";
export const DAILY_LIMIT_MESSAGE = "The free limit for today is used up. You can still add food from the list.";
export const MINUTE_LIMIT_MESSAGE = "Lots of people are using this right now. Try again in a minute.";

export function isDailyLimitError(errOrMessage) {
  if (!errOrMessage) return false;
  if (typeof errOrMessage === "object" && errOrMessage.code === "RATE_LIMIT_DAILY") {
    return true;
  }
  const text =
    typeof errOrMessage === "string"
      ? errOrMessage
      : String(errOrMessage.message || "");
  return text.includes("The free limit for today is used up");
}

const TECHNICAL_ERROR_RE =
  /https?:\/\/|wss?:\/\/|file:\/\/|blob:|data:|localhost:\d+|\/assets\/|\/api\/|\b[\w-]+\.(?:js|mjs|jsx|ts|tsx|css|html|json)\b|dynamically imported module|module script|chunkloaderror|loading chunk|preload css|\b(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError|DOMException|AbortError|NetworkError)\b|failed to fetch|load failed|could not reach|\bERR_[A-Z0-9_]+\b|\bE(?:CONNRESET|TIMEDOUT|NOTFOUND|CONNREFUSED)\b|JSON\.parse|unexpected token|unexpected end|cannot read propert|is not a function|is not defined|undefined is not|null is not|\b(?:with\s+)?status\s+[45]\d\d\b|\b(?:no handler|invalid action|unknown action)\b|\b(?:fromDish|toDish|oldItem|newItem|oldDish|newDish|fromItem|toItem|mealType|fromMealType|toMealType|dayKey|resolvedDayKey|sourceDay|targetDay|targetMealType|amountMl|priceRupees|excludeDishes|targetLastMeal|includePreviousWeek|replaceMeal|daysAhead)\b|\b[a-z]{2,}_[a-z0-9_]{2,}\b/i;

const NETWORK_LIKE_RE =
  /failed to fetch|load failed|networkerror|err_internet_disconnected|err_quic|could not reach|connection interrupted/i;

/**
 * Returns true if text contains any URL, file path, JS/browser error name, or developer word.
 * @param {unknown} text
 * @returns {boolean}
 */
export function hasTechnicalErrorDetails(text) {
  if (typeof text !== "string" || !text.trim()) return false;
  return TECHNICAL_ERROR_RE.test(text);
}

/**
 * Converts any error or string into a safe plain-English message with zero URLs
 * or developer words. Uses the exact offline chunk message when offline.
 * @param {unknown} err
 * @param {string} [fallback]
 * @param {{ isOffline?: boolean }} [options]
 * @returns {string}
 */
export function formatUserErrorMessage(
  err,
  fallback = "Something went wrong. Please try again.",
  options = {}
) {
  const isOffline =
    options.isOffline !== undefined
      ? Boolean(options.isOffline)
      : typeof navigator !== "undefined" && navigator.onLine === false;

  const code =
    err && typeof err === "object" && "code" in err ? String(err.code || "") : "";
  const raw =
    typeof err === "string"
      ? err.trim()
      : err && typeof err === "object" && "message" in err && typeof err.message === "string"
        ? err.message.trim()
        : "";

  if (code === "RATE_LIMIT_DAILY" || isDailyLimitError(raw)) {
    return DAILY_LIMIT_MESSAGE;
  }
  if (code === "RATE_LIMIT_MINUTE") {
    return MINUTE_LIMIT_MESSAGE;
  }
  if (code === "OFFLINE_CHUNK_LOAD" || (isChunkLoadError(err) && isOffline)) {
    return OFFLINE_CHUNK_ERROR_MESSAGE;
  }
  if (code === "CHUNK_LOAD_FAILED" || isChunkLoadError(err)) {
    return GENERIC_CHUNK_ERROR_MESSAGE;
  }
  if (isOffline && (code === "NETWORK_ERROR" || code === "STREAM_ERROR" || NETWORK_LIKE_RE.test(raw))) {
    return OFFLINE_CHUNK_ERROR_MESSAGE;
  }
  if (!raw || hasTechnicalErrorDetails(raw)) {
    return fallback;
  }
  return raw;
}
