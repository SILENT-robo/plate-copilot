export const SHEET_STATE_KEY = "__plateCopilotSheet";
const DEFAULT_BACK_TIMEOUT_MS = 250;

let fallbackPrefixCounter = 1;

function createSessionPrefix() {
  const rand = Math.random().toString(36).slice(2, 8);
  return `sheet-${fallbackPrefixCounter++}-${rand}`;
}

function withSheetToken(prevState, token) {
  if (prevState && typeof prevState === "object") {
    return { ...prevState, [SHEET_STATE_KEY]: token };
  }
  return { [SHEET_STATE_KEY]: token };
}

function createDefaultEnv() {
  const hasWindow = typeof window !== "undefined";
  const hasHistory =
    hasWindow &&
    Boolean(window.history) &&
    typeof window.history.pushState === "function" &&
    typeof window.history.replaceState === "function" &&
    typeof window.history.back === "function";

  return {
    supported: hasHistory,
    getState: () => (hasWindow ? window.history?.state : null),
    pushState: (state) => {
      if (hasHistory) window.history.pushState(state, "");
    },
    replaceState: (state) => {
      if (hasHistory) window.history.replaceState(state, "");
    },
    back: () => {
      if (hasHistory) window.history.back();
    },
    addPopStateListener: (fn) => {
      if (hasWindow && typeof window.addEventListener === "function") {
        window.addEventListener("popstate", fn);
      }
    },
    removePopStateListener: (fn) => {
      if (hasWindow && typeof window.removeEventListener === "function") {
        window.removeEventListener("popstate", fn);
      }
    },
    scheduleMicrotask: (fn) => {
      if (typeof queueMicrotask === "function") {
        queueMicrotask(fn);
      } else {
        Promise.resolve().then(fn);
      }
    },
    setTimer: (fn, ms) => (typeof setTimeout === "function" ? setTimeout(fn, ms) : null),
    clearTimer: (id) => {
      if (id !== null && id !== undefined && typeof clearTimeout === "function") {
        clearTimeout(id);
      }
    },
    backTimeoutMs: DEFAULT_BACK_TIMEOUT_MS
  };
}

/**
 * Coordinates browser history entries for modal sheets so:
 * - Handing over from one sheet to another reuses the top history slot via replaceState
 *   instead of calling history.back() asynchronously while the next sheet mounts.
 * - React StrictMode double effects and quick open/close/open sequences never pop the wrong sheet.
 * - Browser Back closes only the topmost open sheet without leaving the page.
 * - Closing the last sheet cleans up its history entry with no stale entries piling up.
 */
export function createSheetHistory(customEnv) {
  const env = { ...createDefaultEnv(), ...(customEnv || {}) };
  if (customEnv && customEnv.supported === undefined) {
    env.supported =
      typeof env.pushState === "function" &&
      typeof env.replaceState === "function" &&
      typeof env.back === "function";
  }

  const sessionPrefix = createSessionPrefix();
  let nextSeq = 1;
  const activeStack = [];
  const orphanedTokens = new Set();
  let pendingRelease = null;
  let pendingBackCount = 0;
  let pendingBackTimer = null;
  let listening = false;

  const clearBackTimer = () => {
    if (pendingBackTimer !== null && pendingBackTimer !== undefined) {
      env.clearTimer(pendingBackTimer);
      pendingBackTimer = null;
    }
  };

  const flushDeferredPushes = () => {
    if (!env.supported || pendingBackCount > 0) return;
    for (const entry of activeStack) {
      if (!entry.hasHistoryEntry) {
        try {
          env.pushState(withSheetToken(env.getState(), entry.token));
          entry.hasHistoryEntry = true;
        } catch {
          entry.hasHistoryEntry = false;
        }
      }
    }
  };

  const armBackTimer = () => {
    clearBackTimer();
    const timeoutMs =
      typeof env.backTimeoutMs === "number" && env.backTimeoutMs >= 0
        ? env.backTimeoutMs
        : DEFAULT_BACK_TIMEOUT_MS;
    pendingBackTimer = env.setTimer(() => {
      pendingBackTimer = null;
      if (pendingBackCount > 0) {
        pendingBackCount = 0;
        flushDeferredPushes();
        maybeStopListening();
      }
    }, timeoutMs);
    if (pendingBackTimer && typeof pendingBackTimer.unref === "function") {
      pendingBackTimer.unref();
    }
  };

  const issueBack = () => {
    if (!env.supported) return;
    pendingBackCount += 1;
    armBackTimer();
    try {
      env.back();
    } catch {
      pendingBackCount = Math.max(0, pendingBackCount - 1);
      if (pendingBackCount === 0) {
        clearBackTimer();
      }
    }
  };

  const maybeStopListening = () => {
    if (
      listening &&
      activeStack.length === 0 &&
      !pendingRelease &&
      pendingBackCount === 0 &&
      orphanedTokens.size === 0
    ) {
      env.removePopStateListener(handlePopState);
      listening = false;
      clearBackTimer();
    }
  };

  const handlePopState = () => {
    const currentToken = env.getState?.()?.[SHEET_STATE_KEY];

    if (pendingBackCount > 0) {
      pendingBackCount -= 1;
      if (pendingBackCount === 0) {
        clearBackTimer();
      }

      if (currentToken && orphanedTokens.has(currentToken)) {
        orphanedTokens.delete(currentToken);
        issueBack();
        return;
      }

      if (pendingBackCount === 0) {
        flushDeferredPushes();
      }
      maybeStopListening();
      return;
    }

    if (pendingRelease && currentToken !== pendingRelease.token) {
      pendingRelease.cancelled = true;
      pendingRelease = null;
    }

    while (activeStack.length > 0) {
      const top = activeStack[activeStack.length - 1];
      if (!top.hasHistoryEntry || currentToken === top.token) {
        break;
      }
      activeStack.pop();
      top.closedByPopstate = true;
      top.onBack?.();
    }

    if (currentToken && orphanedTokens.has(currentToken)) {
      orphanedTokens.delete(currentToken);
      issueBack();
      return;
    }

    maybeStopListening();
  };

  const ensureListening = () => {
    if (!env.supported || listening) return;
    env.addPopStateListener(handlePopState);
    listening = true;
  };

  const openSheet = (onBack) => {
    const token = `${sessionPrefix}-${nextSeq++}`;
    const entry = {
      token,
      onBack: typeof onBack === "function" ? onBack : null,
      closedByPopstate: false,
      hasHistoryEntry: false,
      closed: false
    };

    if (env.supported) {
      ensureListening();

      if (pendingRelease) {
        pendingRelease.cancelled = true;
        pendingRelease = null;
        try {
          env.replaceState(withSheetToken(env.getState(), token));
          entry.hasHistoryEntry = true;
        } catch {
          entry.hasHistoryEntry = false;
        }
      } else if (pendingBackCount > 0) {
        entry.hasHistoryEntry = false;
      } else {
        try {
          env.pushState(withSheetToken(env.getState(), token));
          entry.hasHistoryEntry = true;
        } catch {
          entry.hasHistoryEntry = false;
        }
      }
    }

    activeStack.push(entry);

    return {
      token,
      close: () => {
        if (entry.closed) return;
        entry.closed = true;

        if (entry.closedByPopstate) {
          maybeStopListening();
          return;
        }

        const idx = activeStack.indexOf(entry);
        if (idx === -1) {
          maybeStopListening();
          return;
        }
        activeStack.splice(idx, 1);

        if (!env.supported || !entry.hasHistoryEntry) {
          maybeStopListening();
          return;
        }

        const currentToken = env.getState?.()?.[SHEET_STATE_KEY];
        if (currentToken !== entry.token) {
          orphanedTokens.add(entry.token);
          maybeStopListening();
          return;
        }

        const releaseTask = { token: entry.token, cancelled: false };
        pendingRelease = releaseTask;
        env.scheduleMicrotask(() => {
          if (releaseTask.cancelled || pendingRelease !== releaseTask) {
            return;
          }
          pendingRelease = null;
          if (env.getState?.()?.[SHEET_STATE_KEY] === releaseTask.token) {
            issueBack();
          } else {
            maybeStopListening();
          }
        });
      }
    };
  };

  return {
    openSheet,
    getActiveCount: () => activeStack.length,
    getPendingBackCount: () => pendingBackCount
  };
}

let defaultInstance = null;

export function getDefaultSheetHistory() {
  if (!defaultInstance) {
    defaultInstance = createSheetHistory();
  }
  return defaultInstance;
}
