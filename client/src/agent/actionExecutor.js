import { validateProposedAction } from "./actionValidator.js";

const MAX_ACTIONS = 3;

/**
 * Create an idempotency lock so double-taps or slow duplicate replies
 * never run the same action twice.
 */
export function createActionLock() {
  const inFlight = new Set();
  const completed = new Set();

  return {
    has(key) {
      return inFlight.has(key) || completed.has(key);
    },
    tryAcquire(key) {
      if (!key) return true;
      if (inFlight.has(key) || completed.has(key)) return false;
      inFlight.add(key);
      return true;
    },
    markDone(key) {
      if (!key) return;
      inFlight.delete(key);
      completed.add(key);
    },
    release(key) {
      if (!key) return;
      inFlight.delete(key);
    },
    reset() {
      inFlight.clear();
      completed.clear();
    }
  };
}

const defaultLock = createActionLock();

export function buildActionIdempotencyKey(action, batchKey = "") {
  if (!action || typeof action !== "object") return "";
  if (action.idempotencyKey) return String(action.idempotencyKey);
  const stableId = action.id ? `${batchKey}:${action.id}` : "";
  if (stableId) return stableId;
  return `${batchKey}:${action.type}:${JSON.stringify(action.args || {})}`;
}

/**
 * Execute a batch of validated proposed actions (max 3) in order:
 * - "open_sensitive_page": returned immediately to open page and stop.
 * - "do": executed immediately in order (with Undo token collected).
 * - "confirm" / "delete": NEVER auto-executed; first one queued as pendingAction
 *   waiting for a tap on the same screen.
 * - "answer": returned for code-computed answer rendering.
 *
 * Idempotency lock guarantees double-tap or slow duplicate replies NEVER run an action twice.
 *
 * @param {Array<object>} rawActions
 * @param {Record<string, Function>} handlers
 * @param {{ stateContext?: object, lock?: ReturnType<typeof createActionLock>, batchKey?: string }} [options]
 */
export async function executeAgentActions(rawActions = [], handlers = {}, options = {}) {
  const lock = options.lock || defaultLock;
  const batchKey = String(options.batchKey || "");
  const stateContext = options.stateContext || null;

  const list = Array.isArray(rawActions) ? rawActions.slice(0, MAX_ACTIONS) : [];
  const doneActions = [];
  const rejectedActions = [];
  const answerActions = [];
  const queuedActions = [];
  const skippedDuplicateIds = [];
  let pendingAction = null;
  let sensitiveAction = null;

  for (const raw of list) {
    // Strictly validate every action before touching any handler
    const checked = stateContext ? validateProposedAction(raw, stateContext) : validateProposedAction(raw);
    if (!checked.ok) {
      rejectedActions.push({ action: raw, reason: checked.reason });
      continue;
    }

    const action = checked.action;

    // Sensitive page opens the page and stops immediately
    if (action.tier === "open_sensitive_page") {
      sensitiveAction = action;
      const key = buildActionIdempotencyKey(action, batchKey);
      if (lock.tryAcquire(key)) {
        try {
          if (typeof handlers.open_sensitive_page === "function") {
            await handlers.open_sensitive_page(action);
          }
          lock.markDone(key);
        } catch (err) {
          lock.release(key);
          rejectedActions.push({ action, reason: err?.message || "Could not open page." });
        }
      } else {
        skippedDuplicateIds.push(action.id);
      }
      break;
    }

    if (action.tier === "answer") {
      answerActions.push(action);
      continue;
    }

    if (action.tier === "confirm" || action.tier === "delete") {
      if (!pendingAction) {
        pendingAction = action;
      } else {
        queuedActions.push(action);
      }
      continue;
    }

    // tier === "do": execute immediately with idempotency lock
    const key = buildActionIdempotencyKey(action, batchKey);
    if (!lock.tryAcquire(key)) {
      skippedDuplicateIds.push(action.id);
      continue;
    }

    const handler = handlers[action.type];
    if (typeof handler !== "function") {
      lock.release(key);
      rejectedActions.push({ action, reason: `No handler registered for "${action.type}".` });
      continue;
    }

    try {
      const result = await handler(action);
      lock.markDone(key);
      if (result && result.ok === false) {
        rejectedActions.push({ action, reason: result.reason || "Could not complete action." });
      } else {
        doneActions.push({
          action,
          result: result || { ok: true },
          undoToken: result?.undoToken || null
        });
      }
    } catch (err) {
      lock.release(key);
      rejectedActions.push({ action, reason: err?.message || "Action failed." });
    }
  }

  return {
    doneActions,
    pendingAction,
    queuedActions,
    answerActions,
    sensitiveAction,
    rejectedActions,
    skippedDuplicateIds
  };
}

/**
 * Execute a user-confirmed pending action ("confirm", "delete", or "local_privacy")
 * strictly once under the idempotency lock.
 */
export async function confirmPendingAction(action, handlers = {}, options = {}) {
  const lock = options.lock || defaultLock;
  const batchKey = String(options.batchKey || "confirm");
  if (!action || typeof action !== "object") {
    return { ok: false, skipped: false, reason: "No action to confirm." };
  }

  const key = buildActionIdempotencyKey(action, batchKey);
  if (!lock.tryAcquire(key)) {
    return { ok: false, skipped: true, reason: "Already handled." };
  }

  const handler = handlers[action.type];
  if (typeof handler !== "function") {
    lock.release(key);
    return { ok: false, skipped: false, reason: `No handler for "${action.type}".` };
  }

  try {
    const result = await handler(action);
    lock.markDone(key);
    return {
      ok: result?.ok !== false,
      skipped: false,
      result: result || { ok: true },
      undoToken: result?.undoToken || null
    };
  } catch (err) {
    lock.release(key);
    return {
      ok: false,
      skipped: false,
      reason: err?.message || "Action failed."
    };
  }
}
