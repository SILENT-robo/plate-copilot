/**
 * Bounded in-memory rate limiter for IP and valid UUID X-Device-Id.
 */

import { AppError } from './errors.js';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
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
