import React from "react";

export const CHUNK_RELOAD_KEY = "pc_chunk_reload_once";

const CHUNK_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /loading chunk\s+[\w-]+\s+failed/i,
  /chunkloaderror/i,
  /unable to preload css/i,
  /failed to load module script/i,
];

/**
 * Return true when an error indicates a missing/stale lazy chunk after a release.
 * @param {unknown} err
 * @returns {boolean}
 */
export function isChunkLoadError(err) {
  if (!err) return false;
  const name = typeof err === "object" && err !== null && "name" in err ? String(err.name) : "";
  const message =
    typeof err === "string"
      ? err
      : typeof err === "object" && err !== null && "message" in err
        ? String(err.message)
        : "";
  const combined = `${name} ${message}`;
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(combined));
}

/**
 * Read the current entry module script src from the document so each release
 * gets its own one-time reload slot in sessionStorage.
 * @param {Document | null | undefined} [doc]
 * @returns {string}
 */
export function getCurrentEntryScriptSrc(doc = typeof document !== "undefined" ? document : null) {
  if (!doc || typeof doc.querySelector !== "function") return "";
  const script = doc.querySelector('script[type="module"][src]');
  if (!script) return "";
  return String(script.getAttribute?.("src") || script.src || "").trim();
}

/**
 * Reload the page at most once per release entry script when a chunk is missing.
 * Returns true if a reload was triggered, false otherwise.
 * @param {{
 *   storage?: Storage | null,
 *   online?: boolean,
 *   entrySrc?: string,
 *   reload?: () => void
 * }} [opts]
 * @returns {boolean}
 */
export function tryChunkReloadOnce(opts = {}) {
  const online =
    opts.online !== undefined
      ? Boolean(opts.online)
      : typeof navigator !== "undefined"
        ? navigator.onLine !== false
        : true;
  if (!online) return false;

  const storage =
    opts.storage !== undefined
      ? opts.storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  if (!storage) return false;

  const entrySrc = opts.entrySrc !== undefined ? String(opts.entrySrc) : getCurrentEntryScriptSrc();
  const key = entrySrc || "1";

  let prev = null;
  try {
    prev = storage.getItem(CHUNK_RELOAD_KEY);
    if (prev === key) {
      return false;
    }
    storage.setItem(CHUNK_RELOAD_KEY, key);
  } catch {
    // Never loop if sessionStorage is unavailable/blocked
    return false;
  }

  const reload =
    typeof opts.reload === "function"
      ? opts.reload
      : () => {
          if (typeof window !== "undefined" && window.location?.reload) {
            window.location.reload();
          }
        };
  reload();
  return true;
}

/**
 * Wrap a dynamic import() call so stale-chunk failures trigger a single page reload.
 * @template T
 * @param {() => Promise<T>} importer
 * @param {Parameters<typeof tryChunkReloadOnce>[0]} [opts]
 * @returns {Promise<T>}
 */
export function importWithReload(importer, opts = {}) {
  return importer().catch((err) => {
    if (isChunkLoadError(err)) {
      if (tryChunkReloadOnce(opts)) {
        // Keep the promise pending while the browser reloads cleanly
        return new Promise(() => {});
      }
      const online =
        opts.online !== undefined
          ? Boolean(opts.online)
          : typeof navigator !== "undefined"
            ? navigator.onLine !== false
            : true;
      const cleanErr = new Error(
        online
          ? "Couldn't load part of the app. Please try again."
          : "You're offline. Try again when you're connected."
      );
      cleanErr.code = online ? "CHUNK_LOAD_FAILED" : "OFFLINE_CHUNK_LOAD";
      throw cleanErr;
    }
    throw err;
  });
}

/**
 * React.lazy wrapper that reloads once if a lazy chunk vanished after a release.
 * @param {() => Promise<{ default: React.ComponentType<any> }>} importer
 */
export function lazyWithReload(importer) {
  return React.lazy(() => importWithReload(importer));
}

/**
 * Listen for Vite's vite:preloadError event and trigger a single reload when appropriate.
 * Returns a cleanup function.
 * @param {{
 *   windowObj?: Window | null,
 *   storage?: Storage | null,
 *   online?: boolean,
 *   entrySrc?: string,
 *   reload?: () => void
 * }} [opts]
 * @returns {() => void}
 */
export function installChunkReloadHandler(opts = {}) {
  const win =
    opts.windowObj !== undefined
      ? opts.windowObj
      : typeof window !== "undefined"
        ? window
        : null;
  if (!win || typeof win.addEventListener !== "function") {
    return () => {};
  }

  const onPreloadError = (event) => {
    const reloaded = tryChunkReloadOnce({
      storage: opts.storage,
      online: opts.online,
      entrySrc: opts.entrySrc,
      reload: opts.reload,
    });
    if (reloaded && event && typeof event.preventDefault === "function") {
      event.preventDefault();
    }
  };

  win.addEventListener("vite:preloadError", onPreloadError);
  return () => {
    win.removeEventListener?.("vite:preloadError", onPreloadError);
  };
}
