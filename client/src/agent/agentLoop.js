import { sendVoiceOrTextCommand } from "../lib/commandClient.js";
import { detectMealType } from "../lib/commandRouter.js";
import {
  getLogicalDayKey,
  shiftDayKey
} from "../lib/dayBoundary.js";
import { extractDayMentionsFromText } from "../lib/dayTextParser.js";
import { detectMenuLinkInText } from "../lib/menuLink.js";
import { resolveReadDayKey } from "./readTools.js";
import { detectLocalSafetyRefusal, resolveCantDoTemplate } from "./cantDoTemplates.js";
import { buildCommandContext, interceptPrivateCommand } from "./privacyGuard.js";
import { executeReadTool } from "./readTools.js";

export const MAX_LOOP_ROUNDS = 5;
export const MAX_LOOP_DURATION_MS = 20000;
export const MAX_HISTORY_TURNS = 4;

const UNDO_FOLLOWUP_RE = /^(?:please\s+)?(?:undo(?:\s+that|\s+it|\s+last)?|revert(?:\s+that)?|wapas\s+kar(?:\s*do|\s*o)?)$/i;
const MOVE_SLOT_FOLLOWUP_RE = /^(?:no|nahi|actually|sorry|instead|make\s+it|move\s+it\s+to|change\s+it\s+to|put\s+it\s+in)?[\s,]*(breakfast|lunch|snacks?|dinner)\b[.!?]*$/i;
const MAKE_IT_QTY_RE = /^(?:make\s+it|change\s+(?:it\s+)?to|set\s+(?:it\s+)?to)\s+(\d+(?:\.\d+)?)\b/i;
const OTHER_ONE_RE = /^(?:the\s+)?(other\s+one|second\s+one|first\s+one|2nd\s+one|1st\s+one|dusra|doosra|pehla)$/i;
const SAME_TOMORROW_RE = /^(?:do\s+the\s+same|same(?:\s+thing)?|repeat(?:\s+that)?|log\s+(?:the\s+)?same)\s+(?:for\s+)?tomorrow\b/i;

function sanitizeSummary(raw, maxLen = 220) {
  return String(raw || "")
    .replace(/[\u0000-\u001F\u007F<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

/**
 * Plain-English live step labels shown on the "Working on it" screen while
 * phone-local read tools run between model rounds.
 */
export function describeReadStep(toolName, args = {}) {
  const dayLabel =
    args?.day === "yesterday"
      ? "yesterday\u2019s"
      : args?.day === "tomorrow"
        ? "tomorrow\u2019s"
        : args?.day && args.day !== "today"
          ? `${args.day}\u2019s`
          : "today\u2019s";
  switch (toolName) {
    case "get_day_meals":
      return `Checking ${dayLabel} meals\u2026`;
    case "get_week_totals":
      return args?.includePreviousWeek || args?.compareWithPrevious
        ? "Comparing with last week\u2026"
        : "Checking this week\u2019s totals\u2026";
    case "get_day_plan":
      return `Checking ${dayLabel} plan\u2026`;
    case "get_day_menu":
      return `Checking ${dayLabel} mess menu\u2026`;
    case "get_favourites":
      return "Checking your favourites\u2026";
    case "get_water":
      return `Checking ${dayLabel} water\u2026`;
    case "get_canteen_items":
      return "Checking canteen items\u2026";
    case "get_targets_left":
      return "Working out what\u2019s left today\u2026";
    case "get_dish_nutrition":
      return args?.dish
        ? `Checking nutrition for ${args.dish}\u2026`
        : "Checking dish nutrition\u2026";
    default:
      return "Checking your data\u2026";
  }
}

/**
 * In-memory 4-turn conversation memory (Section A item 4).
 * Never written to disk and cleared when the app closes.
 * Supports follow-ups: "no, dinner", "make it 3", "the other one", "undo that", "do the same tomorrow".
 */
export function createConversationMemory({ maxTurns = MAX_HISTORY_TURNS } = {}) {
  const cap = Math.max(1, Math.min(8, Number(maxTurns) || MAX_HISTORY_TURNS));
  let turns = [];
  let lastActions = [];
  let lastCandidates = [];
  let lastMealRef = null;
  let lastUndoToken = null;
  let lastUserText = "";

  return {
    recordTurn({
      userText = "",
      assistantSummary = "",
      actions = null,
      candidates = null,
      mealRef = undefined,
      undoToken = undefined
    } = {}) {
      const safeUser = sanitizeSummary(userText);
      const safeAssistant = sanitizeSummary(assistantSummary);
      if (safeUser || safeAssistant) {
        turns.push({
          user: safeUser,
          assistant: safeAssistant
        });
        if (turns.length > cap) {
          turns = turns.slice(-cap);
        }
      }
      if (safeUser) lastUserText = safeUser;
      if (Array.isArray(actions)) lastActions = actions.slice(0, 8);
      if (Array.isArray(candidates)) lastCandidates = candidates.slice(0, 6);
      if (mealRef !== undefined) lastMealRef = mealRef;
      if (undoToken !== undefined) lastUndoToken = undoToken;
    },

    getHistory() {
      const out = [];
      for (const t of turns.slice(-cap)) {
        if (t.user) out.push({ role: "user", summary: t.user });
        if (t.assistant) out.push({ role: "assistant", summary: t.assistant });
      }
      return out;
    },

    getTurnCount() {
      return turns.length;
    },

    getState() {
      return {
        turns: turns.length,
        lastUserText,
        lastActions: [...lastActions],
        lastCandidates: [...lastCandidates],
        lastMealRef,
        lastUndoToken
      };
    },

    /**
     * Resolve unambiguous short follow-ups locally before hitting the server.
     * Returns null if the sentence should go to the server with `history`.
     */
    resolveFollowUp(text, appState = {}) {
      const trimmed = String(text || "").trim();
      const draft = appState?.mealDraft;
      const draftMatchesScreen =
        !appState?.screenDayKey || !draft?.dayKey || draft.dayKey === appState.screenDayKey;
      const hasDraft = Boolean(draft && draftMatchesScreen && Array.isArray(draft.items) && draft.items.length > 0);
      if (!trimmed || (turns.length === 0 && !hasDraft)) return null;

      // Draft check-screen follow-ups ("no, dinner", "make it 3") even on first turn
      if (hasDraft) {
        const draftMoveMatch = MOVE_SLOT_FOLLOWUP_RE.exec(trimmed);
        if (draftMoveMatch) {
          const toMealType = detectMealType(draftMoveMatch[1]);
          if (toMealType) {
            return {
              status: "done",
              transcript: trimmed,
              modelUsed: "local-followup",
              actions: [
                {
                  id: `followup-draft-move-${Date.now()}`,
                  type: "move_meal",
                  tier: "do",
                  args: {
                    fromMealType: draft.mealType || null,
                    toMealType,
                    day: draft.dayKey || "today"
                  }
                }
              ],
              fromFollowUp: "move_meal"
            };
          }
        }
        const draftQtyMatch = MAKE_IT_QTY_RE.exec(trimmed);
        if (draftQtyMatch) {
          const qty = Number(draftQtyMatch[1]);
          const targetItem =
            draft.items.find((it) => {
              const u = String(it?.unit || "").toLowerCase();
              return u === "pieces" || u === "piece" || u === "slice" || u === "slices";
            }) || draft.items[draft.items.length - 1];
          const dishName = targetItem?.item || targetItem?.dish || targetItem?.name || "";
          if (Number.isFinite(qty) && qty > 0 && qty <= 20 && dishName) {
            return {
              status: "done",
              transcript: trimmed,
              modelUsed: "local-followup",
              actions: [
                {
                  id: `followup-draft-qty-${Date.now()}`,
                  type: "draft_step_item",
                  tier: "do",
                  args: {
                    item: dishName,
                    op: "set",
                    direction: "set",
                    quantity: qty
                  }
                }
              ],
              fromFollowUp: "draft_step_item"
            };
          }
        }
      }

      if (turns.length === 0) return null;

      // 1. "undo that"
      if (UNDO_FOLLOWUP_RE.test(trimmed)) {
        return {
          status: "done",
          transcript: trimmed,
          modelUsed: "local-followup",
          actions: [
            {
              id: `followup-undo-${Date.now()}`,
              type: "undo_last_action",
              tier: "do",
              args: {}
            }
          ],
          undoToken: lastUndoToken,
          fromFollowUp: "undo"
        };
      }

      // 2. "no, dinner" -> move last logged meal slot
      const moveMatch = MOVE_SLOT_FOLLOWUP_RE.exec(trimmed);
      if (moveMatch && lastActions.length > 0) {
        const toMealType = detectMealType(moveMatch[1]);
        const prevMealAction = [...lastActions]
          .reverse()
          .find((a) => a && (a.type === "log_meal" || a.type === "log_planned_meal" || a.type === "move_meal" || a.type === "repeat_meal"));
        if (toMealType && prevMealAction) {
          const fromMealType =
            prevMealAction.args?.toMealType ||
            prevMealAction.args?.mealType ||
            lastMealRef?.mealType ||
            null;
          return {
            status: "done",
            transcript: trimmed,
            modelUsed: "local-followup",
            actions: [
              {
                id: `followup-move-${Date.now()}`,
                type: "move_meal",
                tier: "do",
                args: {
                  fromMealType,
                  toMealType,
                  day: prevMealAction.args?.day || lastMealRef?.day || "today"
                }
              }
            ],
            fromFollowUp: "move_meal"
          };
        }
      }

      // 3. "make it 3" -> edit quantity of last single logged dish
      const qtyMatch = MAKE_IT_QTY_RE.exec(trimmed);
      if (qtyMatch) {
        const qty = Number(qtyMatch[1]);
        const refItem =
          lastMealRef?.item ||
          lastActions
            .slice()
            .reverse()
            .find((a) => a?.type === "log_meal" && Array.isArray(a.args?.items) && a.args.items.length > 0)
            ?.args?.items?.[0];
        const dishName = refItem?.dish || refItem?.item || refItem?.name || "";
        if (Number.isFinite(qty) && qty > 0 && qty <= 20 && dishName) {
          const prevLog = [...lastActions].reverse().find((a) => a?.type === "log_meal");
          return {
            status: "done",
            transcript: trimmed,
            modelUsed: "local-followup",
            actions: [
              {
                id: `followup-qty-${Date.now()}`,
                type: "edit_logged_item",
                tier: "do",
                args: {
                  dish: dishName,
                  mealType: lastMealRef?.mealType || prevLog?.args?.mealType || null,
                  day: lastMealRef?.day || prevLog?.args?.day || "today",
                  quantity: qty
                }
              }
            ],
            fromFollowUp: "edit_logged_item"
          };
        }
      }

      // 4. "the other one" -> select from last clarify options
      const otherMatch = OTHER_ONE_RE.exec(trimmed);
      if (otherMatch && lastCandidates.length >= 2) {
        const word = otherMatch[1].toLowerCase();
        const picked =
          word.startsWith("first") || word.startsWith("1st") || word.startsWith("pehla")
            ? lastCandidates[0]
            : lastCandidates[1];
        if (picked) {
          const label = typeof picked === "string" ? picked : picked.label || picked.text || "";
          return {
            status: "done",
            transcript: trimmed,
            modelUsed: "local-followup",
            clarifyChoice: picked,
            actions: Array.isArray(picked.actions)
              ? picked.actions
              : [
                  {
                    id: `followup-pick-${Date.now()}`,
                    type: "log_favourite",
                    tier: "do",
                    args: {
                      name: label,
                      favouriteId: typeof picked === "object" ? picked.id : undefined
                    }
                  }
                ],
            fromFollowUp: "pick_candidate"
          };
        }
      }

      // 5. "do the same tomorrow" -> repeat last actions shifted to tomorrow
      if (SAME_TOMORROW_RE.test(trimmed) && lastActions.length > 0) {
        const todayKey = appState?.todayKey || getLogicalDayKey(new Date());
        const tomorrowKey = shiftDayKey(todayKey, 1);
        const cloned = lastActions
          .filter((a) => a && a.type !== "undo_last_action" && a.type !== "open_page")
          .map((a, idx) => ({
            ...a,
            id: `followup-tomorrow-${idx}-${Date.now()}`,
            args: {
              ...(a.args || {}),
              day: "tomorrow",
              resolvedDayKey: tomorrowKey
            }
          }));
        if (cloned.length > 0) {
          return {
            status: "done",
            transcript: trimmed,
            modelUsed: "local-followup",
            actions: cloned,
            fromFollowUp: "same_tomorrow"
          };
        }
      }

      return null;
    },

    clear() {
      turns = [];
      lastActions = [];
      lastCandidates = [];
      lastMealRef = null;
      lastUndoToken = null;
      lastUserText = "";
    }
  };
}

function isEmptyDoneResponse(res) {
  if (!res || typeof res !== "object") return true;
  const hasActions = Array.isArray(res.actions) && res.actions.length > 0;
  const hasAnswer = Boolean(res.answer && (res.answer.text || res.answer.heading));
  const hasClarify = Boolean(res.clarify && res.clarify.question);
  const hasCantDo = Boolean(res.cantDo && (res.cantDo.category || res.cantDo.heading));
  return !hasActions && !hasAnswer && !hasClarify && !hasCantDo;
}

/**
 * Multi-step client command loop (Section A items 2, 3, 4, 5, 8).
 * - Intercepts private details locally FIRST (never sent to Gemini).
 * - For compound requests ("allergic to peanuts, also had 2 bananas"), keeps
 *   privateChange local and sends ONLY `remainingText` to `/api/command`.
 * - Loops on `status === 'need_data'` up to `maxRounds` (5) and `timeoutMs` (20s).
 * - Respects AbortSignal (`Cancel`).
 * - Never returns an empty result.
 */
export async function runAgentLoop({
  text = "",
  audioBlob = null,
  hints = [],
  appState = {},
  targets = null,
  context = null,
  memory = null,
  deviceId = "",
  signal = undefined,
  fetchImpl = globalThis.fetch,
  sendCommand = null,
  onStep = null,
  now = new Date(),
  timeoutMs = MAX_LOOP_DURATION_MS,
  maxRounds = MAX_LOOP_ROUNDS
} = {}) {
  const steps = [];
  const emitStep = (label) => {
    const clean = sanitizeSummary(label, 100);
    if (!clean) return;
    steps.push(clean);
    if (typeof onStep === "function") onStep(clean, [...steps]);
  };

  // 0. Never send a pasted web link to Gemini as a command
  if (!audioBlob) {
    const detectedLink = detectMenuLinkInText(text);
    if (detectedLink) {
      return {
        status: "menu_link",
        menuLink: detectedLink,
        transcript: String(text || "").trim(),
        actions: [],
        steps,
        rounds: 0,
        sentToServer: false
      };
    }
  }

  // 1. Privacy gate BEFORE any network call
  const initialPrivacy = !audioBlob ? interceptPrivateCommand(text) : { matched: false, isCompound: false, remainingText: "", actions: [], summary: "" };
  if (initialPrivacy.matched && !initialPrivacy.isCompound) {
    return {
      status: "private",
      privateChange: initialPrivacy,
      transcript: String(text || "").trim(),
      actions: [],
      steps,
      rounds: 0,
      sentToServer: false
    };
  }

  let effectiveText = initialPrivacy.matched && initialPrivacy.isCompound
    ? initialPrivacy.remainingText
    : String(text || "").trim();

  if (!audioBlob) {
    const localSafety = detectLocalSafetyRefusal(effectiveText, appState?.profile);
    if (localSafety) {
      return {
        status: "done",
        transcript: effectiveText,
        actions: [],
        cantDo: localSafety,
        steps,
        rounds: 0,
        sentToServer: false
      };
    }
  }

  if (initialPrivacy.matched && initialPrivacy.isCompound) {
    emitStep("Handling private details on your phone\u2026");
  }

  // 2. Local follow-up shortcut ("undo that", "no, dinner", "make it 3", "the other one", "do the same tomorrow")
  if (!audioBlob && memory && typeof memory.resolveFollowUp === "function") {
    const followUp = memory.resolveFollowUp(effectiveText, appState);
    if (followUp) {
      memory.recordTurn({
        userText: effectiveText,
        assistantSummary: followUp.fromFollowUp || "Follow-up handled",
        actions: followUp.actions
      });
      return {
        ...followUp,
        privateChange: initialPrivacy.matched ? initialPrivacy : null,
        steps,
        rounds: 0,
        sentToServer: false
      };
    }
  }

  const caller =
    typeof sendCommand === "function"
      ? sendCommand
      : (params) => sendVoiceOrTextCommand({ ...params, fetchImpl });

  const resolvedTodayKey = appState?.todayKey || getLogicalDayKey(now);
  const resolvedScreenDayKey = appState?.screenDayKey || appState?.selectedDayKey || resolvedTodayKey;
  const safeContext = context
    ? buildCommandContext(context, targets || context.targets, now)
    : buildCommandContext(appState, targets || appState?.targets, now);
  const history = memory && typeof memory.getHistory === "function" ? memory.getHistory() : [];
  const startMs = Date.now();
  const effectiveMaxRounds = Math.max(1, Math.min(MAX_LOOP_ROUNDS, Number(maxRounds) || MAX_LOOP_ROUNDS));
  const effectiveTimeoutMs = Math.max(100, Math.min(MAX_LOOP_DURATION_MS, Number(timeoutMs) || MAX_LOOP_DURATION_MS));

  let round = 0;
  let toolResults = [];
  let conversationState = null;
  let lastResponse = null;

  emitStep(audioBlob ? "Reading what you said\u2026" : "Working out what to do\u2026");

  while (round < effectiveMaxRounds) {
    if (signal?.aborted) {
      const abortErr = new Error("Request cancelled.");
      abortErr.name = "AbortError";
      throw abortErr;
    }

    if (Date.now() - startMs >= effectiveTimeoutMs) {
      return {
        status: "done",
        transcript: effectiveText,
        modelUsed: lastResponse?.modelUsed || "",
        actions: [],
        privateChange: initialPrivacy.matched ? initialPrivacy : null,
        cantDo: resolveCantDoTemplate("unsupported", effectiveText),
        timedOut: true,
        steps,
        rounds: round,
        sentToServer: true
      };
    }

    const res = await caller({
      text: round === 0 ? effectiveText : effectiveText,
      audioBlob: round === 0 ? audioBlob : null,
      hints,
      context: safeContext,
      history,
      round,
      toolResults,
      conversationState,
      deviceId,
      signal
    });

    lastResponse = res;
    if (signal?.aborted) {
      const abortErr = new Error("Request cancelled.");
      abortErr.name = "AbortError";
      throw abortErr;
    }
    if (res?.conversationState !== undefined) {
      conversationState = res.conversationState;
    }
    if (round === 0 && audioBlob && typeof res?.transcript === "string" && res.transcript.trim()) {
      effectiveText = res.transcript.trim();
      const voicePrivacy = interceptPrivateCommand(effectiveText);
      if (voicePrivacy.matched && !voicePrivacy.isCompound) {
        return {
          status: "private",
          privateChange: voicePrivacy,
          transcript: effectiveText,
          actions: [],
          steps,
          rounds: round + 1,
          sentToServer: true
        };
      }
      const voiceSafety = detectLocalSafetyRefusal(effectiveText, appState?.profile);
      if (voiceSafety) {
        return {
          status: "done",
          transcript: effectiveText,
          actions: [],
          cantDo: voiceSafety,
          steps,
          rounds: round + 1,
          sentToServer: true
        };
      }
    }

    if (res?.status !== "need_data" || !Array.isArray(res.readCalls) || res.readCalls.length === 0) {
      break;
    }

    // Run requested phone-local read tools using code-decided day (never model guess)
    const nextToolResults = [];
    for (const call of res.readCalls.slice(0, 8)) {
      if (!call || typeof call !== "object" || !call.name) continue;
      if (signal?.aborted) {
        const abortErr = new Error("Request cancelled.");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      const mentions = extractDayMentionsFromText(effectiveText, resolvedTodayKey);
      let resolvedReadDayKey;
      if (mentions.length === 0) {
        resolvedReadDayKey = resolvedScreenDayKey;
      } else if (mentions.length === 1) {
        resolvedReadDayKey = mentions[0].dayKey;
      } else {
        const modelKey =
          call.args?.day || call.args?.dayKey
            ? resolveReadDayKey(call.args.day || call.args.dayKey, resolvedTodayKey)
            : null;
        resolvedReadDayKey =
          modelKey && mentions.some((m) => m.dayKey === modelKey)
            ? modelKey
            : mentions[0].dayKey;
      }
      const stepDayLabel =
        resolvedReadDayKey === shiftDayKey(resolvedTodayKey, -1)
          ? "yesterday"
          : resolvedReadDayKey === shiftDayKey(resolvedTodayKey, 1)
            ? "tomorrow"
            : "today";
      emitStep(describeReadStep(call.name, { ...(call.args || {}), day: stepDayLabel }));
      const data = executeReadTool(call.name, call.args || {}, appState, {
        todayKey: resolvedTodayKey,
        screenDayKey: resolvedScreenDayKey,
        transcript: effectiveText,
        targets: targets || appState?.targets || null,
        now
      });
      nextToolResults.push({
        id: call.id || `call-${round}-${nextToolResults.length}`,
        name: call.name,
        result: data
      });
    }

    toolResults = nextToolResults;
    round += 1;
  }

  // If loop exited after hitting maxRounds while still needing data, return honest fallback
  if (lastResponse?.status === "need_data") {
    return {
      status: "done",
      transcript: effectiveText,
      modelUsed: lastResponse?.modelUsed || "",
      actions: [],
      privateChange: initialPrivacy.matched ? initialPrivacy : null,
      cantDo: resolveCantDoTemplate("unsupported", effectiveText),
      maxRoundsReached: true,
      steps,
      rounds: round,
      sentToServer: true
    };
  }

  const finalRes = lastResponse && typeof lastResponse === "object" ? { ...lastResponse } : {};
  finalRes.status = "done";
  finalRes.transcript = finalRes.transcript || effectiveText;
  finalRes.privateChange = initialPrivacy.matched ? initialPrivacy : null;
  finalRes.steps = steps;
  finalRes.rounds = round + 1;
  finalRes.sentToServer = true;

  // Never empty guarantee (item 8) — leave cantDo null so the client shows
  // "I didn't get that. Try saying it another way." rather than "I can't do that."
  if (isEmptyDoneResponse(finalRes)) {
    finalRes.didNotGet = true;
    finalRes.cantDo = null;
  }

  // Check abort right before recording conversation memory so cancelled runs are never recorded
  if (signal?.aborted) {
    const abortErr = new Error("Request cancelled.");
    abortErr.name = "AbortError";
    throw abortErr;
  }

  // Record in 4-turn in-memory history
  if (memory && typeof memory.recordTurn === "function") {
    const summary = finalRes.answer?.heading || finalRes.clarify?.question ||
      (Array.isArray(finalRes.actions) && finalRes.actions.length > 0
        ? finalRes.actions.map((a) => a.type).join(", ")
        : finalRes.cantDo?.heading || "Done");
    const lastLog = Array.isArray(finalRes.actions)
      ? [...finalRes.actions].reverse().find((a) => a?.type === "log_meal" && Array.isArray(a.args?.items) && a.args.items.length > 0)
      : null;
    memory.recordTurn({
      userText: finalRes.transcript,
      assistantSummary: summary,
      actions: Array.isArray(finalRes.actions) ? finalRes.actions : [],
      candidates: Array.isArray(finalRes.clarify?.options) ? finalRes.clarify.options : [],
      mealRef: lastLog
        ? {
            mealType: lastLog.args.mealType || null,
            day: lastLog.args.day || "today",
            item: lastLog.args.items[0]
          }
        : undefined
    });
  }

  return finalRes;
}
