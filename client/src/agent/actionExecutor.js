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
        rejectedActions.push({
          action,
          reason: result.reason || "Could not complete action.",
          result
        });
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
      reason: result?.ok === false ? result.reason || "Could not complete action." : undefined,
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

/**
 * Return whether a meal-saving/editing action genuinely saved or edited a meal with real items.
 * The Logged screen may appear ONLY when this returns true.
 */
export function isRealLoggedMealOutcome(doneEntry) {
  if (!doneEntry || typeof doneEntry !== "object") return false;
  const result = doneEntry.result;
  if (!result || result.ok === false) return false;
  if (result.showLogged !== true) return false;
  const items = Array.isArray(result.meal?.items) ? result.meal.items : [];
  return items.length > 0;
}

/**
 * Decide whether a pending swap_dish action needs a day plan generated first (A2).
 */
export function needsPlanBeforeSwap(pendingAction, plansByDate, { todayKey = "", tomorrowKey = "" } = {}) {
  if (!pendingAction || pendingAction.type !== "swap_dish") return null;
  const rawDay = pendingAction.args?.day || "today";
  const isTomorrow = rawDay === "tomorrow";
  const targetDayKey = isTomorrow ? tomorrowKey : todayKey;
  if (!targetDayKey) return null;
  const existing = plansByDate?.[targetDayKey];
  if (existing && existing.meals && typeof existing.meals === "object") {
    return null;
  }
  return {
    needed: true,
    day: isTomorrow ? "tomorrow" : "today",
    dayKey: targetDayKey
  };
}

/**
 * Single truthful mapping from executeAgentActions() outcome to the next AgentFlow screen.
 * Guarantees:
 * - open_page / navigation dismisses the bar with NO result/Logged screen.
 * - add_water (solo) dismisses the bar (inline toast is shown on Home).
 * - mode: "logged" appears ONLY when a meal was genuinely saved or edited with non-empty items.
 * - Ambiguity (2+ matching favourites or no favourites with last meal offered) shows mode: "which".
 * - Non-meal doneActions or rejectedActions show truthful mode: "advice" messages (never fake Logged).
 */
export function resolveAgentOutcomeScreen(outcome) {
  if (!outcome || typeof outcome !== "object") {
    return { action: "dismiss" };
  }

  if (outcome.sensitiveAction) {
    return { action: "dismiss" };
  }

  const doneActions = Array.isArray(outcome.doneActions) ? outcome.doneActions : [];
  const rejectedActions = Array.isArray(outcome.rejectedActions) ? outcome.rejectedActions : [];
  const answerActions = Array.isArray(outcome.answerActions) ? outcome.answerActions : [];
  const pendingAction = outcome.pendingAction || null;

  // Navigation (open_page) dismisses the bar with NO result screen
  const onlyNavigated =
    doneActions.length > 0 &&
    !pendingAction &&
    answerActions.length === 0 &&
    doneActions.every((d) => d?.action?.type === "open_page" || d?.result?.dismiss === true || d?.result?.navigated === true);
  if (onlyNavigated) {
    return { action: "dismiss" };
  }

  // Solo water addition uses inline toast on Home
  if (
    doneActions.length === 1 &&
    doneActions[0]?.action?.type === "add_water" &&
    !pendingAction &&
    answerActions.length === 0
  ) {
    return { action: "dismiss" };
  }

  // Answers computed strictly in code
  if (answerActions.length > 0 && !doneActions.some(isRealLoggedMealOutcome)) {
    return { action: "answer", answerAction: answerActions[0], pendingAction };
  }

  // Logged screen ONLY when a meal was genuinely saved or edited with real items
  const loggedMeals = doneActions.filter(isRealLoggedMealOutcome);
  if (loggedMeals.length > 0) {
    return {
      action: "show",
      mode: "logged",
      doneActions,
      pendingAction,
      rejectedActions
    };
  }

  // Pending confirmation or delete
  if (pendingAction?.tier === "delete") {
    return { action: "show", mode: "delete", pendingAction, doneActions, rejectedActions };
  }
  if (pendingAction?.tier === "confirm") {
    return { action: "show", mode: "change", pendingAction, doneActions, rejectedActions };
  }

  // Non-meal safe done action (e.g. log_workout, save_favourite, add_note, move_meal) -> truthful message, never Logged
  const meaningfulDone = doneActions.find(
    (d) => d?.action?.type !== "open_page" && !d?.result?.dismiss && !d?.result?.navigated
  );
  if (meaningfulDone) {
    const res = meaningfulDone.result || {};
    return {
      action: "show",
      mode: "advice",
      answerData: {
        type: meaningfulDone.action?.type || "done",
        heading: res.heading || "Done.",
        sections: [],
        copy: res.message || "",
        primaryButton: null,
        secondaryButton: { label: "Back" }
      },
      doneActions,
      pendingAction: null
    };
  }

  // Rejected action with clarify (e.g. 2+ favourites, or 0 favourites with last logged meal offered) -> Which screen
  const clarifyRejection = rejectedActions.find((r) => r?.result?.clarify);
  if (clarifyRejection?.result?.clarify) {
    return {
      action: "show",
      mode: "which",
      clarify: clarifyRejection.result.clarify,
      rejectedActions
    };
  }

  // Any other rejected action (e.g. nothing to edit, no favourites and no past meal) -> honest message
  if (rejectedActions.length > 0) {
    const first = rejectedActions[0];
    const res = first?.result || {};
    return {
      action: "show",
      mode: "advice",
      answerData: {
        type: first?.action?.type || "not_done",
        heading: res.heading || "Nothing changed.",
        sections: [],
        copy: res.reason || first?.reason || "Nothing was changed.",
        primaryButton: res.primaryButton || null,
        secondaryButton: { label: "Back" }
      },
      rejectedActions
    };
  }

  return { action: "dismiss" };
}
