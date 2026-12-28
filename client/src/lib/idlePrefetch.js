/**
 * Lightweight idle prefetch scheduler for secondary flows (photo flow, 3D tray).
 * Automatically skips when Data Saver is enabled and swallows offline errors.
 */

function defaultShouldSkip() {
  if (typeof navigator === "undefined") return false;
  return Boolean(navigator.connection?.saveData);
}

/**
 * Schedule prefetch loaders when the main thread is idle.
 * Returns a cleanup function that cancels the pending idle task or timeout.
 * @param {{
 *   loaders?: Array<(() => Promise<unknown>) | { load: () => Promise<unknown>, skip?: () => boolean }>,
 *   shouldSkip?: () => boolean,
 *   scheduleIdle?: (cb: () => void) => unknown,
 *   cancelIdle?: (id: unknown) => void,
 *   delayMs?: number
 * }} [opts]
 * @returns {() => void}
 */
export function prefetchWhenIdle({
  loaders = [],
  shouldSkip = defaultShouldSkip,
  scheduleIdle,
  cancelIdle,
  delayMs = 1500,
} = {}) {
  if (!Array.isArray(loaders) || loaders.length === 0) {
    return () => {};
  }
  if (typeof shouldSkip === "function" && shouldSkip()) {
    return () => {};
  }

  let cancelled = false;
  const run = () => {
    if (cancelled) return;
    if (typeof shouldSkip === "function" && shouldSkip()) return;

    for (const entry of loaders) {
      if (typeof entry === "function") {
        Promise.resolve()
          .then(() => entry())
          .catch(() => {});
      } else if (entry && typeof entry.load === "function") {
        if (typeof entry.skip === "function" && entry.skip()) continue;
        Promise.resolve()
          .then(() => entry.load())
          .catch(() => {});
      }
    }
  };

  if (typeof scheduleIdle === "function") {
    const id = scheduleIdle(run);
    return () => {
      cancelled = true;
      if (typeof cancelIdle === "function") {
        cancelIdle(id);
      }
    };
  }

  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(run, { timeout: 4000 });
    return () => {
      cancelled = true;
      window.cancelIdleCallback?.(id);
    };
  }

  const timerFn = typeof window !== "undefined" ? window.setTimeout : setTimeout;
  const clearFn = typeof window !== "undefined" ? window.clearTimeout : clearTimeout;
  const timerId = timerFn(run, delayMs);
  return () => {
    cancelled = true;
    clearFn(timerId);
  };
}
