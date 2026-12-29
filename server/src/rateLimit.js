/**
 * Bounded in-memory rate limiter for IP and valid UUID X-Device-Id.
 */

import crypto from 'node:crypto';
import { AppError } from './errors.js';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const AUTH_WINDOW_MS = 15 * 60 * 1000;
export const AUTH_RATE_LIMIT_MESSAGE =
  'Too many tries. Wait 15 minutes, or keep using the app without signing in.';
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Checks whether a header value is a valid UUID v4 string.
 * @param {unknown} value
 * @returns {string | null}
 */
export function parseValidDeviceId(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!UUID_V4_RE.test(trimmed)) {
    return null;
  }
  return trimmed.toLowerCase();
}

/**
 * Fixed-window counter map with a strict maximum entry cap.
 */
export class BoundedWindowStore {
  /**
   * @param {number} maxEntries
   */
  constructor(maxEntries = 10000) {
    this.maxEntries = maxEntries;
    this.entries = new Map();
  }

  /**
   * Returns current count for key within its active window.
   * @param {string} key
   * @param {number} now
   * @returns {number}
   */
  getCount(key, now) {
    const existing = this.entries.get(key);
    if (!existing) {
      return 0;
    }
    if (now >= existing.resetAt) {
      this.entries.delete(key);
      return 0;
    }
    return existing.count;
  }

  /**
   * Increments count for key within windowMs, evicting expired or oldest entries if needed.
   * @param {string} key
   * @param {number} windowMs
   * @param {number} now
   * @returns {number}
   */
  increment(key, windowMs, now) {
    const existing = this.entries.get(key);
    if (existing && now < existing.resetAt) {
      existing.count += 1;
      // Refresh insertion order for LRU-style eviction under pressure.
      this.entries.delete(key);
      this.entries.set(key, existing);
      return existing.count;
    }

    if (existing) {
      this.entries.delete(key);
    }

    if (this.entries.size >= this.maxEntries) {
      this.#prune(now);
    }

    const record = { count: 1, resetAt: now + windowMs };
    this.entries.set(key, record);
    return 1;
  }

  /**
   * Returns active window resetAt timestamp (ms), or null if absent/expired.
   * @param {string} key
   * @param {number} now
   * @returns {number | null}
   */
  getResetAt(key, now) {
    const existing = this.entries.get(key);
    if (!existing) {
      return null;
    }
    if (now >= existing.resetAt) {
      this.entries.delete(key);
      return null;
    }
    return existing.resetAt;
  }

  /**
   * Deletes an entry from the store.
   * @param {string} key
   */
  delete(key) {
    this.entries.delete(key);
  }

  get size() {
    return this.entries.size;
  }

  #prune(now) {
    for (const [k, v] of this.entries) {
      if (now >= v.resetAt) {
        this.entries.delete(k);
      }
      if (this.entries.size < this.maxEntries) {
        return;
      }
    }
    // Still full: evict oldest entries until below cap.
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
  }
}

/**
 * Creates a rate limiter checker for analyze requests.
 * @param {object} options
 * @param {{ ipPerMin: number, ipPerDay: number, devicePerMin: number, devicePerDay: number }} options.limits
 * @param {number} [options.maxEntries]
 * @param {() => number} [options.now]
 */
export function createRateLimiter({ limits, maxEntries = 10000, now = () => Date.now() }) {
  const ipMinStore = new BoundedWindowStore(maxEntries);
  const ipDayStore = new BoundedWindowStore(maxEntries);
  const deviceMinStore = new BoundedWindowStore(maxEntries);
  const deviceDayStore = new BoundedWindowStore(maxEntries);

  /**
   * Checks and records a request. Throws AppError if any limit is exceeded.
   * @param {{ ip?: string, deviceId?: string | null }} params
   */
  function consume({ ip, deviceId }) {
    const timestamp = now();
    const normalizedIp = typeof ip === 'string' && ip.trim() ? ip.trim() : 'unknown';
    const validDeviceId = parseValidDeviceId(deviceId);

    // Check daily limits first, then per-minute limits, before incrementing any bucket.
    if (ipDayStore.getCount(normalizedIp, timestamp) >= limits.ipPerDay) {
      throw new AppError(
        'RATE_LIMIT_DAILY',
        429,
        'Daily request limit reached for this network. Please try again tomorrow.'
      );
    }

    if (validDeviceId && deviceDayStore.getCount(validDeviceId, timestamp) >= limits.devicePerDay) {
      throw new AppError(
        'RATE_LIMIT_DAILY',
        429,
        'Daily request limit reached for this device. Please try again tomorrow.'
      );
    }

    if (ipMinStore.getCount(normalizedIp, timestamp) >= limits.ipPerMin) {
      throw new AppError(
        'RATE_LIMIT_MINUTE',
        429,
        'Too many requests from this network. Please wait a minute and try again.'
      );
    }

    if (validDeviceId && deviceMinStore.getCount(validDeviceId, timestamp) >= limits.devicePerMin) {
      throw new AppError(
        'RATE_LIMIT_MINUTE',
        429,
        'Too many requests. Please wait a minute and try again.'
      );
    }

    ipMinStore.increment(normalizedIp, MINUTE_MS, timestamp);
    ipDayStore.increment(normalizedIp, DAY_MS, timestamp);
    if (validDeviceId) {
      deviceMinStore.increment(validDeviceId, MINUTE_MS, timestamp);
      deviceDayStore.increment(validDeviceId, DAY_MS, timestamp);
    }
  }

  return {
    consume,
    stores: {
      ipMinStore,
      ipDayStore,
      deviceMinStore,
      deviceDayStore,
    },
  };
}

/**
 * Creates a standalone per-IP per-minute rate limiter (e.g. 120/min for /api/foods/resolve).
 * @param {object} [options]
 * @param {number} [options.perMin]
 * @param {number} [options.maxEntries]
 * @param {() => number} [options.now]
 */
export function createIpMinuteRateLimiter({
  perMin = 120,
  maxEntries = 10000,
  now = () => Date.now(),
} = {}) {
  const ipMinStore = new BoundedWindowStore(maxEntries);

  /**
   * @param {string | undefined} ip
   */
  function consume(ip) {
    const timestamp = now();
    const normalizedIp = typeof ip === 'string' && ip.trim() ? ip.trim() : 'unknown';

    if (ipMinStore.getCount(normalizedIp, timestamp) >= perMin) {
      throw new AppError(
        'RATE_LIMIT_MINUTE',
        429,
        'Too many food lookup requests from this network. Please wait a minute and try again.'
      );
    }

    ipMinStore.increment(normalizedIp, MINUTE_MS, timestamp);
  }

  return {
    consume,
    stores: {
      ipMinStore,
    },
  };
}

/**
 * Creates a bounded per-device (falling back to IP) per-minute rate limiter
 * (e.g. 6 links/min per device for POST /api/menu-link).
 * @param {object} [options]
 * @param {number} [options.perMin]
 * @param {number} [options.maxEntries]
 * @param {() => number} [options.now]
 */
export function createDeviceMinuteRateLimiter({
  perMin = 6,
  maxEntries = 10000,
  now = () => Date.now(),
} = {}) {
  const store = new BoundedWindowStore(maxEntries);

  /**
   * @param {{ ip?: string, deviceId?: string | null }} params
   */
  function consume({ ip, deviceId }) {
    const timestamp = now();
    const validDeviceId = parseValidDeviceId(deviceId);
    const normalizedIp = typeof ip === 'string' && ip.trim() ? ip.trim() : 'unknown';
    const key = validDeviceId ? `dev:${validDeviceId}` : `ip:${normalizedIp}`;

    if (store.getCount(key, timestamp) >= perMin) {
      throw new AppError(
        'RATE_LIMIT_MINUTE',
        429,
        'Too many requests. Please wait a minute and try again.'
      );
    }

    store.increment(key, MINUTE_MS, timestamp);
  }

  return {
    consume,
    stores: {
      store,
    },
  };
}

function hashEmailForLimit(email) {
  if (typeof email !== 'string') {
    return '';
  }
  const normalized = email.trim().toLowerCase();
  if (!normalized) {
    return '';
  }
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

/**
 * Creates a bounded auth rate limiter for /api/auth/login and /api/auth/signup:
 * 10 tries in 15 minutes per email+IP (email SHA-256 hashed, never stored raw),
 * and 40 tries in 15 minutes per IP across both endpoints.
 * @param {object} [options]
 * @param {number} [options.emailIpLimit]
 * @param {number} [options.ipLimit]
 * @param {number} [options.windowMs]
 * @param {number} [options.maxEntries]
 * @param {() => number} [options.now]
 */
export function createAuthRateLimiter({
  emailIpLimit = 10,
  ipLimit = 40,
  windowMs = AUTH_WINDOW_MS,
  maxEntries = 10000,
  now = () => Date.now(),
} = {}) {
  const emailIpStore = new BoundedWindowStore(maxEntries);
  const ipStore = new BoundedWindowStore(maxEntries);

  function computeRetryAfterSeconds(resetAt, timestamp) {
    const target = resetAt ?? timestamp + windowMs;
    return Math.max(1, Math.ceil((target - timestamp) / 1000));
  }

  /**
   * Checks and records an auth attempt. Throws 429 AppError with retryAfterSeconds when limited.
   * @param {{ ip?: string, email?: unknown }} params
   */
  function consume({ ip, email }) {
    const timestamp = now();
    const normalizedIp = typeof ip === 'string' && ip.trim() ? ip.trim() : 'unknown';

    if (ipStore.getCount(normalizedIp, timestamp) >= ipLimit) {
      const retryAfterSeconds = computeRetryAfterSeconds(
        ipStore.getResetAt(normalizedIp, timestamp),
        timestamp
      );
      throw new AppError('RATE_LIMIT_AUTH', 429, AUTH_RATE_LIMIT_MESSAGE, {
        retryAfterSeconds,
      });
    }

    const emailHash = hashEmailForLimit(email);
    const emailKey = emailHash ? `${normalizedIp}:${emailHash}` : '';

    if (emailKey && emailIpStore.getCount(emailKey, timestamp) >= emailIpLimit) {
      const retryAfterSeconds = computeRetryAfterSeconds(
        emailIpStore.getResetAt(emailKey, timestamp),
        timestamp
      );
      throw new AppError('RATE_LIMIT_AUTH', 429, AUTH_RATE_LIMIT_MESSAGE, {
        retryAfterSeconds,
      });
    }

    ipStore.increment(normalizedIp, windowMs, timestamp);
    if (emailKey) {
      emailIpStore.increment(emailKey, windowMs, timestamp);
    }
  }

  /**
   * Clears the per-email+IP counter after successful login or signup.
   * @param {{ ip?: string, email?: unknown }} params
   */
  function clearEmail({ ip, email }) {
    const normalizedIp = typeof ip === 'string' && ip.trim() ? ip.trim() : 'unknown';
    const emailHash = hashEmailForLimit(email);
    if (emailHash) {
      emailIpStore.delete(`${normalizedIp}:${emailHash}`);
    }
  }

  return {
    consume,
    clearEmail,
    stores: {
      emailIpStore,
      ipStore,
    },
  };
}
