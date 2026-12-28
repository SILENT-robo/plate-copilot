import { APP_ACTIONS, getBarActionIds, READ_TOOL_NAMES } from "../../../data/actionRegistry.js";
import { hasTechnicalErrorDetails } from "../lib/errorMessages.js";
import { validateProposedAction } from "./actionValidator.js";

export const MAX_ACTIONS = 8;
export const CANCELLED_MESSAGE = "Cancelled. Nothing was changed.";

const undoneTokenSet = new WeakSet();

/**
 * Undo completed action entries in reverse order. Idempotent per token/entry.
 * @param {Array<object | Function>} entries
 * @returns {number} Number of entries actually undone
 */
export function undoActionEntries(entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  let undoneCount = 0;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const entry = list[i];
    if (!entry) continue;
    if (typeof entry === "object" && undoneTokenSet.has(entry)) continue;
    const token = typeof entry === "function" ? entry : entry.undoToken || entry;
    if (!token) continue;
    if (typeof token === "object" && undoneTokenSet.has(token)) continue;
    try {
      if (typeof token === "function") {
        token();
        if (typeof entry === "object") undoneTokenSet.add(entry);
        undoneCount += 1;
      } else if (typeof token.undo === "function") {
        token.undo();
        undoneTokenSet.add(token);
        if (typeof entry === "object") undoneTokenSet.add(entry);
        undoneCount += 1;
      }
    } catch {
      // Continue undoing remaining actions even if one undo throws
    }
  }
  return undoneCount;
}

const TOOL_ID_SET = new Set([
  ...Object.keys(APP_ACTIONS),
  ...READ_TOOL_NAMES
]);

const DEVELOPER_WORD_RE =
  /\b(fromDish|toDish|oldItem|newItem|oldDish|newDish|fromItem|toItem|mealType|fromMealType|toMealType|dayKey|resolvedDayKey|sourceDay|targetDay|targetMealType|amountMl|priceRupees|excludeDishes|targetLastMeal|includePreviousWeek|replaceMeal|daysAhead|No handler|requires\s+|Invalid action|Unknown action)\b/i;

const SNAKE_IDENTIFIER_RE = /\b[a-z]{2,}_[a-z0-9_]{2,}\b/;

/**
 * Ensure no internal tool names, snake_case identifiers, or developer field names
 * ever reach the user screen.
 * @param {unknown} text
 * @param {string} [fallback]
 * @returns {string}
 */
export function sanitizeUserFacingMessage(text, fallback = "Couldn't do that. Try saying it another way.") {
  const s = typeof text === "string" ? text.trim() : "";
  if (!s) return fallback;
  if (hasTechnicalErrorDetails(s) || DEVELOPER_WORD_RE.test(s)) return fallback;
  const snakeMatch = SNAKE_IDENTIFIER_RE.exec(s);
  if (snakeMatch) {
    if (TOOL_ID_SET.has(snakeMatch[0]) || /_/.test(snakeMatch[0])) {
      return fallback;
    }
  }
  return s;
}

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
 * Combine multiple undo tokens (from sequential actions in one sentence) into
 * ONE whole-request undo token that reverses every action in reverse order (item 16).
 * Supports both callback tokens (`{ undo: fn }` / `fn`) and structured entry tokens.
 * @param {Array<object>} doneEntries
 */
export function createBatchUndoToken(doneEntries = []) {
  const tokens = (Array.isArray(doneEntries) ? doneEntries : [])
    .map((entry) => entry?.undoToken || entry)
    .filter(Boolean);
  if (tokens.length === 0) return null;
  if (tokens.length === 1) return tokens[0];
  return {
    kind: "batch",
    count: tokens.length,
    entries: [...tokens].reverse(),
    message: `Undid ${tokens.length} actions.`
  };
}

function summarizeActionLabel(action) {
  const type = action?.type || "";
  const args = action?.args || {};
  switch (type) {
    case "log_meal":
      return `Logged ${args.mealType || "meal"}`;
    case "add_item_to_logged_meal":
      return `Added ${args.dish || "item"}`;
    case "remove_item_from_logged_meal":
      return `Removed ${args.dish || "item"}`;
    case "edit_logged_item":
      return `Updated ${args.dish || "item"}`;
    case "rename_logged_item":
      return `Renamed ${args.fromDish || "item"} to ${args.toDish || "item"}`;
    case "add_water":
      return `Added ${args.amountMl || 250} ml water`;
    case "remove_water":
      return `Removed ${args.amountMl || 250} ml water`;
    case "set_water":
      return `Set water to ${args.amountMl ?? 0} ml`;
    case "skip_meal":
      return args.reason === "mess_closed"
        ? `Marked ${args.mealType || "meal"} as mess closed`
        : `Skipped ${args.mealType || "meal"}`;
    case "skip_day":
      return `Marked ${args.day || "day"} as mess closed`;
    case "repeat_meal":
      return `Repeated meal for ${args.targetDay || "today"}`;
    case "move_meal":
      return `Moved meal to ${args.toMealType || "slot"}`;
    case "add_canteen_item":
      return `Added ${args.name || "item"} to canteen`;
    case "add_menu_dish":
      return `Added ${args.dish || "dish"} to menu`;
    case "remove_menu_dish":
      return `Removed ${args.dish || "dish"} from menu`;
    case "edit_menu_dish":
      return `Updated ${args.oldDish || args.fromDish || "dish"} in menu`;
    case "plan_day":
      return `Planned ${args.days > 1 ? `${args.days} days` : args.day || "today"}`;
    default:
      return "change";
  }
}

/**
 * Default executor descriptor registry covering every bar-exposed action ID in
 * `data/actionRegistry.js`. Guarantees (tested by `actionRegistry.test.js`) that
 * no bar tool is shipped without a real execution path on the phone.
 */
export const BAR_ACTION_EXECUTORS = Object.freeze({
  // draft
  draft_step_item: { mode: "handler", handlerKey: "draft_step_item" },
  draft_add_item: { mode: "handler", handlerKey: "draft_add_item" },
  draft_remove_item: { mode: "handler", handlerKey: "draft_remove_item" },
  draft_rename_item: { mode: "handler", handlerKey: "draft_rename_item" },
  finish_draft: { mode: "handler", handlerKey: "finish_draft" },
  discard_draft: { mode: "handler", handlerKey: "discard_draft" },

  // log & edit
  log_meal: { mode: "handler", handlerKey: "log_meal" },
  log_planned_meal: { mode: "handler", handlerKey: "log_planned_meal" },
  log_favourite: { mode: "handler", handlerKey: "log_favourite" },
  repeat_meal: { mode: "handler", handlerKey: "repeat_meal" },
  edit_logged_item: { mode: "handler", handlerKey: "edit_logged_item" },
  add_item_to_logged_meal: { mode: "handler", handlerKey: "add_item_to_logged_meal" },
  remove_item_from_logged_meal: { mode: "handler", handlerKey: "remove_item_from_logged_meal" },
  rename_logged_item: { mode: "handler", handlerKey: "rename_logged_item" },
  save_meal_changes: { mode: "handler", handlerKey: "save_meal_changes" },
  move_meal: { mode: "handler", handlerKey: "move_meal" },

  // skip / mess closed
  skip_meal: { mode: "handler", handlerKey: "skip_meal" },
  skip_day: { mode: "handler", handlerKey: "skip_day" },

  // water
  add_water: { mode: "handler", handlerKey: "add_water" },
  remove_water: { mode: "handler", handlerKey: "remove_water" },
  set_water: { mode: "handler", handlerKey: "set_water" },

  // fav / undo / nav
  save_favourite: { mode: "handler", handlerKey: "save_favourite" },
  undo_last_action: { mode: "handler", handlerKey: "undo_last_action" },
  open_page: { mode: "handler", handlerKey: "open_page" },

  // confirm
  swap_dish: { mode: "confirm", handlerKey: "swap_dish" },
  add_dish_to_plan: { mode: "confirm", handlerKey: "add_dish_to_plan" },
  remove_dish_from_plan: { mode: "confirm", handlerKey: "remove_dish_from_plan" },
  plan_day: { mode: "confirm", handlerKey: "plan_day" },
  add_canteen_item: { mode: "confirm", handlerKey: "add_canteen_item" },
  edit_menu_dish: { mode: "confirm", handlerKey: "edit_menu_dish" },
  add_menu_dish: { mode: "confirm", handlerKey: "add_menu_dish" },
  remove_menu_dish: { mode: "confirm", handlerKey: "remove_menu_dish" },
  rename_favourite: { mode: "confirm", handlerKey: "rename_favourite" },
  set_goal: { mode: "confirm", handlerKey: "set_goal" },
  set_diet: { mode: "confirm", handlerKey: "set_diet" },
  set_activity: { mode: "confirm", handlerKey: "set_activity" },
  add_dislike: { mode: "confirm", handlerKey: "add_dislike" },
  remove_dislike: { mode: "confirm", handlerKey: "remove_dislike" },

  // delete
  delete_meal: { mode: "delete", handlerKey: "delete_meal" },
  delete_favourite: { mode: "delete", handlerKey: "delete_favourite" },
  clear_day: { mode: "delete", handlerKey: "clear_day" },

  // answers (code-computed)
  suggest_meal: { mode: "answer", handlerKey: "suggest_meal" },
  what_is_left: { mode: "answer", handlerKey: "what_is_left" },
  explain_number: { mode: "answer", handlerKey: "explain_number" },
  canteen_options: { mode: "answer", handlerKey: "canteen_options" },
  week_summary: { mode: "answer", handlerKey: "week_summary" },
  compare_weeks: { mode: "answer", handlerKey: "compare_weeks" },
  dish_nutrition: { mode: "answer", handlerKey: "dish_nutrition" },
  data_answer: { mode: "answer", handlerKey: "data_answer" },
  general_food_answer: { mode: "answer", handlerKey: "general_food_answer" },
  medical_refusal: { mode: "answer", handlerKey: "medical_refusal" },
  other_topic: { mode: "answer", handlerKey: "other_topic" },

  // sensitive redirect & meta
  open_sensitive_page: { mode: "handler", handlerKey: "open_sensitive_page" },
  ask_clarification: { mode: "meta", handlerKey: "ask_clarification" },
  cant_do: { mode: "meta", handlerKey: "cant_do" }
});

export function hasBarActionExecutor(actionId) {
  return Object.hasOwn(BAR_ACTION_EXECUTORS, String(actionId || ""));
}

export function getMissingBarActionExecutors() {
  return getBarActionIds().filter((id) => !hasBarActionExecutor(id));
}

export function hasAmbiguousPackagedItems(action) {
  if (!action || action.type !== "log_meal") return false;
  const items = Array.isArray(action.args?.items)
    ? action.args.items
    : Array.isArray(action.nutrition?.items)
      ? action.nutrition.items
      : [];
  return items.some((it) => it && (it.needsBrandChoice === true || it.prepUnspecified === true));
}

export function getAmbiguousPackagedItems(actionOrOutcome) {
  if (!actionOrOutcome || typeof actionOrOutcome !== "object") return [];
  if (Array.isArray(actionOrOutcome.args?.items) || Array.isArray(actionOrOutcome.nutrition?.items)) {
    const items = Array.isArray(actionOrOutcome.args?.items)
      ? actionOrOutcome.args.items
      : actionOrOutcome.nutrition.items;
    return items.filter((it) => it && it.needsBrandChoice === true);
  }
  const doneList = Array.isArray(actionOrOutcome.doneActions) ? actionOrOutcome.doneActions : [];
  const out = [];
  for (const d of doneList) {
    const items = Array.isArray(d?.result?.meal?.items)
      ? d.result.meal.items
      : Array.isArray(d?.result?.items)
        ? d.result.items
        : Array.isArray(d?.action?.args?.items)
          ? d.action.args.items
          : [];
    for (const it of items) {
      if (it && it.needsBrandChoice === true) out.push(it);
    }
  }
  return out;
}

/**
 * Execute a batch of validated proposed actions (max 8) sequentially in order:
 * - "open_sensitive_page": returned immediately to open page and stop.
 * - "do": executed immediately in order, each seeing updated state/previous results.
 *   On partial failure, keeps earlier actions and records what was and wasn't done.
 * - "confirm": NEVER auto-executed; ALL confirm actions are grouped into
 *   `pendingConfirmBatch` so the user confirms once on a single Change screen.
 * - "delete": NEVER auto-executed; queued as pending delete confirmation.
 * - "answer": returned for code-computed answer rendering.
 * - "meta": returned as `clarifyAction` / `cantDoAction`.
 *
 * Idempotency lock guarantees double-tap or slow duplicate replies NEVER run an action twice.
 */
export async function executeAgentActions(rawActions = [], handlers = {}, options = {}) {
  const lock = options.lock || defaultLock;
  const batchKey = String(options.batchKey || "");
  const getStateContext =
    typeof options.getStateContext === "function"
      ? options.getStateContext
      : () => options.stateContext || null;
  const checkCancelled = () =>
    Boolean(
      options.signal?.aborted ||
      (typeof options.isCancelled === "function" && options.isCancelled())
    );
  const onActionDone = typeof options.onActionDone === "function" ? options.onActionDone : null;

  const list = Array.isArray(rawActions) ? rawActions.slice(0, MAX_ACTIONS) : [];
  const doneActions = [];
  const rejectedActions = [];
  const answerActions = [];
  const queuedActions = [];
  const pendingConfirmBatch = [];
  const skippedDuplicateIds = [];
  let pendingAction = null;
  let sensitiveAction = null;
  let metaClarify = null;
  let metaCantDo = null;

  const buildCancelledResult = () => {
    const undoneCount = undoActionEntries(doneActions);
    return {
      cancelled: true,
      undoneCount,
      message: CANCELLED_MESSAGE,
      doneActions: [],
      pendingAction: null,
      pendingConfirmBatch: [],
      queuedActions: [],
      answerActions: [],
      sensitiveAction: null,
      rejectedActions: [],
      skippedDuplicateIds,
      batchUndoToken: null,
      partialSummary: { hasPartialFailure: false, done: [], notDone: [] },
      metaClarify: null,
      metaCantDo: null
    };
  };

  if (checkCancelled()) {
    return buildCancelledResult();
  }

  for (let idx = 0; idx < list.length; idx += 1) {
    if (checkCancelled()) {
      return buildCancelledResult();
    }

    const raw = list[idx];
    const currentStateCtx = getStateContext();
    const checked = currentStateCtx
      ? validateProposedAction(raw, currentStateCtx)
      : validateProposedAction(raw);
    if (!checked.ok) {
      rejectedActions.push({ action: raw, reason: checked.reason });
      continue;
    }

    const action = checked.action;

    // Sensitive page opens the page and stops immediately
    if (action.tier === "open_sensitive_page") {
      if (checkCancelled()) {
        return buildCancelledResult();
      }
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
      if (checkCancelled()) {
        return buildCancelledResult();
      }
      break;
    }

    if (action.tier === "meta") {
      if (action.type === "ask_clarification") {
        metaClarify = action.args;
      } else if (action.type === "cant_do") {
        metaCantDo = action.args;
      }
      continue;
    }

    if (action.tier === "answer") {
      answerActions.push(action);
      continue;
    }

    if (action.tier === "confirm") {
      pendingConfirmBatch.push(action);
      if (!pendingAction) {
        pendingAction = action;
      } else {
        queuedActions.push(action);
      }
      continue;
    }

    if (action.tier === "delete") {
      if (!pendingAction) {
        pendingAction = action;
      } else {
        queuedActions.push(action);
      }
      continue;
    }

    // tier === "do": check cancel RIGHT BEFORE running each action
    if (checkCancelled()) {
      return buildCancelledResult();
    }

    const key = buildActionIdempotencyKey(action, batchKey);
    if (!lock.tryAcquire(key)) {
      skippedDuplicateIds.push(action.id);
      continue;
    }

    const isAmbiguousLog = hasAmbiguousPackagedItems(action);
    const handler =
      isAmbiguousLog && typeof handlers.open_draft_check === "function"
        ? handlers.open_draft_check
        : handlers[action.type];
    if (typeof handler !== "function") {
      lock.release(key);
      rejectedActions.push({ action, reason: "I couldn't do that right now. Try saying it another way." });
      continue;
    }

    try {
      const result = await handler(action, {
        stepIndex: idx,
        previousResults: doneActions.map((d) => ({ action: d.action, result: d.result })),
        ...(isAmbiguousLog ? { ambiguousItems: getAmbiguousPackagedItems(action) } : {})
      });
      lock.markDone(key);
      if (result && result.ok === false) {
        rejectedActions.push({
          action,
          reason: sanitizeUserFacingMessage(result.reason, "Couldn't do that."),
          result
        });
      } else {
        const entry = {
          action,
          result: result || { ok: true },
          undoToken: result?.undoToken || null
        };
        doneActions.push(entry);
        onActionDone?.(entry);
      }
      // Check cancel RIGHT AFTER the action ran (and between actions)
      if (checkCancelled()) {
        return buildCancelledResult();
      }
    } catch (err) {
      lock.release(key);
      rejectedActions.push({
        action,
        reason: sanitizeUserFacingMessage(err?.message, "Couldn't do that right now.")
      });
      if (checkCancelled()) {
        return buildCancelledResult();
      }
    }
  }

  if (checkCancelled()) {
    return buildCancelledResult();
  }

  const batchUndoToken = createBatchUndoToken(doneActions);
  const partialSummary = {
    hasPartialFailure: doneActions.length > 0 && rejectedActions.length > 0,
    done: doneActions.map((d) => d.result?.message || summarizeActionLabel(d.action)),
    notDone: rejectedActions.map((r) => r.reason || `Could not complete ${summarizeActionLabel(r.action)}`)
  };

  return {
    doneActions,
    pendingAction,
    pendingConfirmBatch,
    queuedActions,
    answerActions,
    sensitiveAction,
    rejectedActions,
    skippedDuplicateIds,
    batchUndoToken,
    partialSummary,
    metaClarify,
    metaCantDo
  };
}

/**
 * Execute a user-confirmed pending action ("confirm", "delete", or "local_privacy")
 * strictly once under the idempotency lock.
 */
export async function confirmPendingAction(action, handlers = {}, options = {}) {
  const lock = options.lock || defaultLock;
  const batchKey = String(options.batchKey || "confirm");
  const checkCancelled = () =>
    Boolean(
      options.signal?.aborted ||
      (typeof options.isCancelled === "function" && options.isCancelled())
    );
  if (checkCancelled()) {
    return { ok: false, skipped: false, cancelled: true, reason: CANCELLED_MESSAGE };
  }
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
    return { ok: false, skipped: false, reason: "I couldn't do that right now." };
  }

  try {
    const result = await handler(action);
    lock.markDone(key);
    const undoToken = result?.undoToken || null;
    if (checkCancelled()) {
      undoActionEntries([undoToken]);
      return { ok: false, skipped: false, cancelled: true, reason: CANCELLED_MESSAGE };
    }
    return {
      ok: result?.ok !== false,
      skipped: false,
      result: result || { ok: true },
      reason: result?.ok === false ? sanitizeUserFacingMessage(result.reason, "Couldn't do that.") : undefined,
      undoToken
    };
  } catch (err) {
    lock.release(key);
    return {
      ok: false,
      skipped: false,
      reason: sanitizeUserFacingMessage(err?.message, "Couldn't do that right now.")
    };
  }
}

/**
 * Execute multiple confirm-tier actions from one sentence after the user confirms ONCE.
 * Keeps earlier successful actions on partial failure and returns a combined undo token.
 */
export async function confirmPendingBatch(actions = [], handlers = {}, options = {}) {
  const list = Array.isArray(actions) ? actions.slice(0, MAX_ACTIONS) : [];
  const checkCancelled = () =>
    Boolean(
      options.signal?.aborted ||
      (typeof options.isCancelled === "function" && options.isCancelled())
    );
  if (list.length === 0) {
    return { ok: false, done: [], failed: [], undoToken: null, partialSummary: { hasPartialFailure: false, done: [], notDone: [] } };
  }
  const done = [];
  const failed = [];
  for (let i = 0; i < list.length; i += 1) {
    if (checkCancelled()) {
      undoActionEntries(done);
      return {
        ok: false,
        cancelled: true,
        message: CANCELLED_MESSAGE,
        done: [],
        failed: [],
        undoToken: null,
        partialSummary: { hasPartialFailure: false, done: [], notDone: [] }
      };
    }
    const act = list[i];
    const res = await confirmPendingAction(act, handlers, {
      ...options,
      batchKey: `${options.batchKey || "batch"}:${i}`
    });
    if (res.cancelled) {
      undoActionEntries(done);
      return {
        ok: false,
        cancelled: true,
        message: CANCELLED_MESSAGE,
        done: [],
        failed: [],
        undoToken: null,
        partialSummary: { hasPartialFailure: false, done: [], notDone: [] }
      };
    }
    if (res.skipped) continue;
    if (res.ok) {
      done.push({ action: act, result: res.result, undoToken: res.undoToken });
    } else {
      failed.push({ action: act, reason: res.reason || "Could not apply change." });
    }
  }
  const undoToken = createBatchUndoToken(done);
  return {
    ok: done.length > 0 && failed.length === 0,
    done,
    failed,
    undoToken,
    partialSummary: {
      hasPartialFailure: done.length > 0 && failed.length > 0,
      done: done.map((d) => d.result?.message || summarizeActionLabel(d.action)),
      notDone: failed.map((f) => f.reason)
    }
  };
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
  const resolved = pendingAction.args?.resolvedDayKey;
  const rawDay = pendingAction.args?.day || "today";
  const targetDayKey =
    typeof resolved === "string" && /^\d{4}-\d{2}-\d{2}$/.test(resolved)
      ? resolved
      : rawDay === "tomorrow"
        ? tomorrowKey
        : todayKey;
  if (!targetDayKey) return null;
  const existing = plansByDate?.[targetDayKey];
  if (existing && existing.meals && typeof existing.meals === "object") {
    return null;
  }
  const isTomorrow = targetDayKey === tomorrowKey || rawDay === "tomorrow";
  return {
    needed: true,
    day: isTomorrow ? "tomorrow" : "today",
    dayKey: targetDayKey
  };
}

/**
 * Single truthful mapping from executeAgentActions() outcome to the next AgentFlow screen.
 * Guarantees:
 * - Never empty: always shows something done, an answer, one question, or a plain reason.
 * - open_page / navigation dismisses the bar with NO result/Logged screen.
 * - Solo add_water / remove_water / set_water dismisses the bar (inline toast is shown on Home).
 * - mode: "logged" appears ONLY when a meal was genuinely saved or edited with non-empty items.
 * - Multiple confirm actions group into ONE Change screen (`batchActions`).
 * - Partial failure attaches `partialSummary` cleanly.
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
  const pendingConfirmBatch = Array.isArray(outcome.pendingConfirmBatch) ? outcome.pendingConfirmBatch : [];
  const pendingAction = outcome.pendingAction || null;
  const partialSummary = outcome.partialSummary || null;
  const batchUndoToken = outcome.batchUndoToken || createBatchUndoToken(doneActions);

  // Meta clarify / cant_do from server
  if (outcome.metaClarify && doneActions.length === 0 && !pendingAction && answerActions.length === 0) {
    return {
      action: "show",
      mode: "which",
      clarify: outcome.metaClarify
    };
  }
  if (outcome.metaCantDo && doneActions.length === 0 && !pendingAction && answerActions.length === 0) {
    return {
      action: "show",
      mode: "cantdo",
      cantDo: outcome.metaCantDo
    };
  }

  // Navigation (open_page) dismisses the bar with NO result screen
  const onlyNavigated =
    doneActions.length > 0 &&
    !pendingAction &&
    rejectedActions.length === 0 &&
    answerActions.length === 0 &&
    doneActions.every((d) => d?.action?.type === "open_page" || d?.result?.dismiss === true || d?.result?.navigated === true);
  if (onlyNavigated) {
    return { action: "dismiss" };
  }

  // Solo water addition/removal/set uses inline toast on Home
  if (
    doneActions.length === 1 &&
    (doneActions[0]?.action?.type === "add_water" ||
      doneActions[0]?.action?.type === "remove_water" ||
      doneActions[0]?.action?.type === "set_water") &&
    !pendingAction &&
    rejectedActions.length === 0 &&
    answerActions.length === 0
  ) {
    return { action: "dismiss" };
  }

  // Answers computed strictly in code
  if (answerActions.length > 0 && !doneActions.some(isRealLoggedMealOutcome)) {
    return {
      action: "answer",
      answerAction: answerActions[0],
      pendingAction,
      batchActions: pendingConfirmBatch.length > 1 ? pendingConfirmBatch : undefined,
      partialSummary
    };
  }

  // Ambiguous packaged foods or unspecified prep items routed to CheckLogScreen (inline question, never blocking Log)
  const draftCheckDone = doneActions.find(
    (d) =>
      d?.result?.showCheckDraft === true ||
      (d?.action?.type === "log_meal" &&
        d?.result?.showLogged !== true &&
        hasAmbiguousPackagedItems(d.action))
  );
  if (draftCheckDone) {
    const draftItems = Array.isArray(draftCheckDone.result?.items)
      ? draftCheckDone.result.items
      : Array.isArray(draftCheckDone.result?.meal?.items)
        ? draftCheckDone.result.meal.items
        : Array.isArray(draftCheckDone.action?.args?.items)
          ? draftCheckDone.action.args.items
          : [];
    return {
      action: "show",
      mode: "check",
      doneActions,
      pendingAction,
      rejectedActions,
      draftMeal: draftCheckDone.result?.meal || null,
      draftItems,
      mealType: draftCheckDone.result?.mealType || draftCheckDone.action?.args?.mealType || null,
      ambiguousItems: draftItems.filter((it) => it && it.needsBrandChoice === true),
      undoToken: batchUndoToken,
      partialSummary
    };
  }

  // Logged screen ONLY when a meal was genuinely saved or edited with real items
  const loggedMeals = doneActions.filter(isRealLoggedMealOutcome);
  if (loggedMeals.length > 0) {
    return {
      action: "show",
      mode: "logged",
      doneActions,
      pendingAction,
      batchActions: pendingConfirmBatch.length > 1 ? pendingConfirmBatch : undefined,
      rejectedActions,
      undoToken: batchUndoToken,
      partialSummary
    };
  }

  // Pending confirmation or delete
  if (pendingAction?.tier === "delete") {
    return {
      action: "show",
      mode: "delete",
      pendingAction,
      doneActions,
      rejectedActions,
      undoToken: batchUndoToken,
      partialSummary
    };
  }
  if (pendingConfirmBatch.length > 1) {
    return {
      action: "show",
      mode: "change",
      pendingAction: pendingConfirmBatch[0],
      batchActions: pendingConfirmBatch,
      doneActions,
      rejectedActions,
      undoToken: batchUndoToken,
      partialSummary
    };
  }
  if (pendingAction?.tier === "confirm") {
    return {
      action: "show",
      mode: "change",
      pendingAction,
      doneActions,
      rejectedActions,
      undoToken: batchUndoToken,
      partialSummary
    };
  }

  // Non-meal safe done action (e.g. save_favourite, move_meal, skip_meal, skip_day, undo)
  const meaningfulDone = doneActions.find(
    (d) => d?.action?.type !== "open_page" && !d?.result?.dismiss && !d?.result?.navigated
  );
  if (meaningfulDone) {
    const res = meaningfulDone.result || {};
    const extraCount = doneActions.length - 1;
    const safeDone = partialSummary.done.map((m) => sanitizeUserFacingMessage(m, "Done"));
    const safeNotDone = partialSummary.notDone.map((m) => sanitizeUserFacingMessage(m, "Couldn't finish one part"));
    const summaryText = partialSummary?.hasPartialFailure
      ? `Done: ${safeDone.join(", ")}. Not done: ${safeNotDone.join(", ")}.`
      : sanitizeUserFacingMessage(res.message || "", "") ||
        (extraCount > 0 ? doneActions.map((d) => sanitizeUserFacingMessage(d.result?.message || "", "")).filter(Boolean).join(" ") : "");
    return {
      action: "show",
      mode: "advice",
      answerData: {
        type: meaningfulDone.action?.type || "done",
        heading: partialSummary?.hasPartialFailure
          ? "Partly done."
          : sanitizeUserFacingMessage(res.heading, "Done."),
        sections: [],
        copy: summaryText,
        primaryButton: null,
        secondaryButton: { label: "Back" }
      },
      doneActions,
      undoToken: batchUndoToken,
      partialSummary,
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

  // Any other rejected action -> honest message
  if (rejectedActions.length > 0) {
    const first = rejectedActions[0];
    const res = first?.result || {};
    return {
      action: "show",
      mode: "advice",
      answerData: {
        type: first?.action?.type || "not_done",
        heading: sanitizeUserFacingMessage(res.heading, "Nothing changed."),
        sections: [],
        copy: sanitizeUserFacingMessage(res.reason || first?.reason, "Nothing was changed."),
        primaryButton: res.primaryButton || null,
        secondaryButton: { label: "Back" }
      },
      rejectedActions,
      partialSummary
    };
  }

  return { action: "dismiss" };
}
