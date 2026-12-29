/**
 * Gemini 429 reply parser and shared in-memory quota limit tracker.
 * Reads quota kind (day vs minute) and retry/reset timing directly from the 429 reply.
 * Never hard-codes request counts (e.g. 20/5/500/15).
 */

import { getUpstreamStatus, isPerDayRateLimitError } from './errors.js';

export const FLASH_LITE_MAX_RETRY_WAIT_MS = 8_000;
export const DEFAULT_MINUTE_SKIP_MS = 60_000;
export const FLASH_LITE_MINUTE_MESSAGE =
  'Lots of people are using this right now. Try again in a minute.';
export const FLASH_LITE_DAILY_MESSAGE =
  'The free limit for today is used up. You can still add food from the list.';

function isHydrogenBucketName(modelName) {
  return typeof modelName === 'string' && modelName.toLowerCase().includes('hydrogen');
}

export function normalizeModelBucket(modelName) {
  if (isHydrogenBucketName(modelName)) return 'gemini-4-hydrogen';
  const cleaned = String(modelName || '')
    .trim()
    .replace(/^(?:projects\/[^/]+\/locations\/[^/]+\/)?publishers\/google\/models\//i, '')
    .replace(/^models\//i, '')
    .replace(/@[A-Za-z0-9._-]+$/, '')
    .toLowerCase();
  return cleaned || 'gemini-3.1-flash-lite';
}

function getPacificParts(ms) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const map = {};
  for (const part of fmt.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') map[part.type] = Number(part.value);
  }
  if (map.hour === 24) map.hour = 0;
  return map;
}

/**
 * Returns the epoch ms of the next 00:00:00 in America/Los_Angeles (Pacific Time),
 * handling PST/PDT transitions accurately.
 * @param {number} [nowMs]
 * @returns {number}
 */
export function getNextMidnightPacificMs(nowMs = Date.now()) {
  const p = getPacificParts(nowMs);
  // Compute target UTC date parts for (local date + 1 day) 00:00:00.
  const targetLocalAsUtc = Date.UTC(p.year, p.month - 1, p.day + 1, 0, 0, 0, 0);
  // Initial guess: Pacific is UTC-8 (or UTC-7 in DST); iterate twice to converge cleanly.
  let candidate = targetLocalAsUtc + 8 * 3600_000;
  for (let i = 0; i < 3; i += 1) {
    const cp = getPacificParts(candidate);
    const candLocalAsUtc = Date.UTC(cp.year, cp.month - 1, cp.day, cp.hour, cp.minute, cp.second, 0);
    const diff = targetLocalAsUtc - candLocalAsUtc;
    if (diff === 0) break;
    candidate += diff;
  }
  return candidate;
}

function parseDurationStringMs(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  const secMatch = /^(\d+(?:\.\d+)?)\s*s$/i.exec(s);
  if (secMatch) {
    const val = Number(secMatch[1]);
    return Number.isFinite(val) && val > 0 ? Math.round(val * 1000) : null;
  }
  const msMatch = /^(\d+(?:\.\d+)?)\s*ms$/i.exec(s);
  if (msMatch) {
    const val = Number(msMatch[1]);
    return Number.isFinite(val) && val > 0 ? Math.round(val) : null;
  }
  return null;
}

function parseDurationValueMs(val) {
  if (typeof val === 'string') return parseDurationStringMs(val);
  if (val && typeof val === 'object') {
    const sec = Number(val.seconds ?? 0);
    const nanos = Number(val.nanos ?? 0);
    if (Number.isFinite(sec) && Number.isFinite(nanos) && (sec > 0 || nanos > 0)) {
      return Math.round(sec * 1000 + nanos / 1e6);
    }
  }
  return null;
}

function readHeaderValue(headers, name) {
  if (!headers) return null;
  const target = name.toLowerCase();
  if (typeof headers.get === 'function') {
    const v = headers.get(name) ?? headers.get(target);
    return v !== undefined && v !== null ? String(v) : null;
  }
  if (typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === target && v !== undefined && v !== null) {
        return String(v);
      }
    }
  }
  return null;
}

function scanDetailsForRetryAndReset(value, out, depth = 0) {
  if (depth > 8 || value === null || value === undefined) return;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && trimmed.length < 16_000) {
      try {
        scanDetailsForRetryAndReset(JSON.parse(trimmed), out, depth + 1);
        return;
      } catch {
        // fall through to regex scan
      }
    }
    if (out.retryAfterMs === null) {
      const m = /(?:retry\s+(?:in|after)|try\s+again\s+in)\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec|secs|seconds?|m|min|mins|minutes?)\b/i.exec(value);
      if (m) {
        const num = Number(m[1]);
        const unit = m[2].toLowerCase();
        if (Number.isFinite(num) && num > 0) {
          if (unit.startsWith('ms') || unit.startsWith('milli')) out.retryAfterMs = Math.round(num);
          else if (unit.startsWith('m')) out.retryAfterMs = Math.round(num * 60_000);
          else out.retryAfterMs = Math.round(num * 1000);
        }
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) scanDetailsForRetryAndReset(item, out, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    if (out.retryAfterMs === null && value.retryDelay !== undefined) {
      const parsed = parseDurationValueMs(value.retryDelay);
      if (parsed !== null) out.retryAfterMs = parsed;
    }
    if (out.explicitResetAtMs === null) {
      const tsCandidate =
        value.quota_reset_time ??
        value.resetTime ??
        value.reset_time ??
        value.metadata?.quota_reset_time ??
        value.metadata?.resetTime ??
        value.metadata?.reset_time;
      if (typeof tsCandidate === 'string' && tsCandidate.trim()) {
        const parsedTs = Date.parse(tsCandidate.trim());
        if (Number.isFinite(parsedTs)) {
          out.explicitResetAtMs = parsedTs;
        }
      }
    }
    for (const v of Object.values(value)) {
      scanDetailsForRetryAndReset(v, out, depth + 1);
    }
  }
}

/**
 * Extracts retryDelay / Retry-After (in ms) and any explicit reset timestamp from a 429 error.
 * @param {unknown} err
 * @param {number} [nowMs]
 * @returns {{ retryAfterMs: number | null, explicitResetAtMs: number | null }}
 */
export function parseRetryDelayMs(err, nowMs = Date.now()) {
  const out = { retryAfterMs: null, explicitResetAtMs: null };
  if (!err || typeof err !== 'object') return out;

  // 1. Check HTTP Retry-After header if attached
  const retryHeader =
    readHeaderValue(err.headers, 'retry-after') ??
    readHeaderValue(err.response?.headers, 'retry-after');
  if (retryHeader) {
    const trimmed = retryHeader.trim();
    const secs = Number(trimmed);
    if (Number.isFinite(secs) && secs > 0) {
      out.retryAfterMs = Math.round(secs * 1000);
    } else {
      const dt = Date.parse(trimmed);
      if (Number.isFinite(dt) && dt > nowMs) {
        out.retryAfterMs = Math.round(dt - nowMs);
        out.explicitResetAtMs = dt;
      }
    }
  }

  // 2. Scan structured details / error / JSON message
  scanDetailsForRetryAndReset(err.details, out);
  scanDetailsForRetryAndReset(err.error, out);
  scanDetailsForRetryAndReset(err.message, out);

  return out;
}

function containsResourceExhausted(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) {
    return false;
  }
  if (typeof value === 'string') {
    return /RESOURCE_EXHAUSTED/i.test(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsResourceExhausted(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (
      (typeof value.status === 'string' && /RESOURCE_EXHAUSTED/i.test(value.status)) ||
      (typeof value.code === 'string' && /RESOURCE_EXHAUSTED/i.test(value.code)) ||
      (typeof value.reason === 'string' && /RESOURCE_EXHAUSTED/i.test(value.reason))
    ) {
      return true;
    }
    return (
      containsResourceExhausted(value.message, depth + 1) ||
      containsResourceExhausted(value.error, depth + 1) ||
      containsResourceExhausted(value.details, depth + 1)
    );
  }
  return false;
}

/**
 * Returns true for HTTP 429 or RESOURCE_EXHAUSTED rate/quota errors.
 * @param {unknown} err
 * @returns {boolean}
 */
export function isRateLimitError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  if (getUpstreamStatus(err) === 429) {
    return true;
  }
  return containsResourceExhausted(err);
}

/**
 * Parses a Gemini 429 error into `{ is429, kind: 'day'|'minute', retryAfterMs, resetAtMs }`.
 * Never hard-codes request counts.
 * @param {unknown} err
 * @param {number} [nowMs]
 */
export function parseGemini429(err, nowMs = Date.now()) {
  if (!isRateLimitError(err)) {
    return { is429: false, kind: null, retryAfterMs: null, resetAtMs: null };
  }

  const isDay = isPerDayRateLimitError(err);
  const kind = isDay ? 'day' : 'minute';
  const { retryAfterMs, explicitResetAtMs } = parseRetryDelayMs(err, nowMs);

  let resetAtMs;
  if (kind === 'day') {
    if (explicitResetAtMs !== null && explicitResetAtMs > nowMs) {
      resetAtMs = explicitResetAtMs;
    } else if (retryAfterMs !== null && retryAfterMs >= 10 * 60_000) {
      resetAtMs = nowMs + retryAfterMs;
    } else {
      resetAtMs = getNextMidnightPacificMs(nowMs);
    }
  } else {
    if (explicitResetAtMs !== null && explicitResetAtMs > nowMs) {
      resetAtMs = explicitResetAtMs;
    } else if (retryAfterMs !== null && retryAfterMs > 0) {
      resetAtMs = nowMs + retryAfterMs;
    } else {
      resetAtMs = nowMs + DEFAULT_MINUTE_SKIP_MS;
    }
  }

  return { is429: true, kind, retryAfterMs, resetAtMs };
}

/**
 * Shared in-memory quota limit tracker used across photo analysis, command routing,
 * day planning, product estimates, shape recipes, and /api/health.
 * @param {{ now?: () => number }} [options]
 */
export function createGeminiLimitTracker({ now = () => Date.now() } = {}) {
  const limits = new Map();

  function pruneExpired(ts) {
    for (const [bucket, entry] of limits) {
      if (ts >= entry.resetAtMs) {
        limits.delete(bucket);
      }
    }
  }

  return {
    record429(modelName, err) {
      const ts = now();
      const parsed = parseGemini429(err, ts);
      if (!parsed.is429) return parsed;
      const bucket = normalizeModelBucket(modelName);
      const existing = limits.get(bucket);
      const nextKind =
        existing && ts < existing.resetAtMs && existing.kind === 'day' ? 'day' : parsed.kind;
      const nextResetAtMs =
        existing && ts < existing.resetAtMs
          ? Math.max(existing.resetAtMs, parsed.resetAtMs)
          : parsed.resetAtMs;
      limits.set(bucket, {
        kind: nextKind,
        resetAtMs: nextResetAtMs,
        recordedAtMs: ts,
      });
      return parsed;
    },

    getActiveLimit(modelName) {
      const ts = now();
      pruneExpired(ts);
      const bucket = normalizeModelBucket(modelName);
      const entry = limits.get(bucket);
      if (!entry || ts >= entry.resetAtMs) {
        limits.delete(bucket);
        return null;
      }
      return {
        kind: entry.kind,
        resetAtMs: entry.resetAtMs,
        remainingMs: Math.max(0, entry.resetAtMs - ts),
      };
    },

    isSkipped(modelName) {
      const active = this.getActiveLimit(modelName);
      if (!active) return false;
      if (isHydrogenBucketName(modelName)) return true;
      return active.kind === 'day';
    },

    getHealthSummary() {
      const ts = now();
      pruneExpired(ts);
      const activeLimits = {};
      for (const [bucket, entry] of limits) {
        activeLimits[bucket] = {
          kind: entry.kind,
          resetAt: new Date(entry.resetAtMs).toISOString(),
        };
      }
      return {
        limitActive: Object.keys(activeLimits).length > 0,
        activeLimits,
      };
    },

    clear() {
      limits.clear();
    },
  };
}

/**
 * Creates an in-memory per-process daily cap tracker for the fallback model,
 * resetting at midnight in America/Los_Angeles (DST-aware).
 * @param {{ photosPerDay?: number, requestsPerDay?: number, now?: () => number }} [options]
 */
export function createFallbackBudget({
  photosPerDay = 80,
  requestsPerDay = 300,
  now = () => Date.now(),
} = {}) {
  const safePhotosCap = Number.isInteger(photosPerDay) && photosPerDay >= 0 ? photosPerDay : 80;
  const safeRequestsCap = Number.isInteger(requestsPerDay) && requestsPerDay >= 0 ? requestsPerDay : 300;
  let photosUsed = 0;
  let requestsUsed = 0;
  let resetAtMs = getNextMidnightPacificMs(now());

  function rolloverIfNeeded(ts) {
    if (ts >= resetAtMs) {
      photosUsed = 0;
      requestsUsed = 0;
      resetAtMs = getNextMidnightPacificMs(ts);
    }
  }

  return {
    canUse(kind = 'request') {
      rolloverIfNeeded(now());
      if (kind === 'photo') {
        return photosUsed < safePhotosCap && requestsUsed < safeRequestsCap;
      }
      return requestsUsed < safeRequestsCap;
    },

    consume(kind = 'request') {
      const ts = now();
      rolloverIfNeeded(ts);
      if (kind === 'photo') {
        if (photosUsed >= safePhotosCap || requestsUsed >= safeRequestsCap) {
          return false;
        }
        photosUsed += 1;
        requestsUsed += 1;
        return true;
      }
      if (requestsUsed >= safeRequestsCap) {
        return false;
      }
      requestsUsed += 1;
      return true;
    },

    getStatus() {
      rolloverIfNeeded(now());
      const photoCapReached = photosUsed >= safePhotosCap || requestsUsed >= safeRequestsCap;
      const requestCapReached = requestsUsed >= safeRequestsCap;
      return {
        photosUsed,
        requestsUsed,
        photosPerDay: safePhotosCap,
        requestsPerDay: safeRequestsCap,
        resetAtMs,
        photoCapReached,
        requestCapReached,
      };
    },
  };
}

/**
 * Creates a cancellable sleep function using injectable timer primitives.
 * @param {typeof setTimeout} [setTimer]
 * @param {typeof clearTimeout} [clearTimer]
 */
export function createAbortableSleep(
  setTimer = globalThis.setTimeout,
  clearTimer = globalThis.clearTimeout
) {
  return function sleepWithAbort(ms, signal) {
    if (!(ms > 0)) return Promise.resolve();
    if (signal?.aborted) {
      return Promise.reject(signal.reason || new DOMException('Request cancelled', 'AbortError'));
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimer(timer);
        reject(signal.reason || new DOMException('Request cancelled', 'AbortError'));
      };
      const timer = setTimer(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  };
}

/**
 * Sleeps for `ms` milliseconds, rejecting immediately with AbortError if `signal` aborts.
 * @param {number} ms
 * @param {AbortSignal} [signal]
 */
export const abortableSleep = createAbortableSleep();
