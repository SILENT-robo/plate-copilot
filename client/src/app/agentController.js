import {
  CANCELLED_MESSAGE,
  confirmPendingAction,
  confirmPendingBatch,
  executeAgentActions,
  needsPlanBeforeSwap,
  resolveAgentOutcomeScreen,
  sanitizeUserFacingMessage,
  undoActionEntries
} from "../agent/actionExecutor.js";
import { runAgentLoop } from "../agent/agentLoop.js";
import {
  buildAdviceFromServerAnswer,
  buildCodeAnswer,
  buildDidNotGetAdvice
} from "../agent/answerBuilder.js";
import { detectLocalSafetyRefusal, resolveCantDoTemplate } from "../agent/cantDoTemplates.js";
import { interceptPrivateCommand } from "../agent/privacyGuard.js";
import { detectMenuLinkInText } from "../lib/menuLink.js";
import { computeBmiStatus, MIN_DAILY_KCAL } from "../lib/targets.js";
import {
  applyHowMadeChoice,
  applyWhichDishChoice,
  matchReplyToOpenQuestion,
  recordPhotoNameCorrection,
  recordPrepAnswer,
  selectOpenQuestionsForMeal
} from "../lib/dishFollowUp.js";
import {
  applyProductToItem,
  areSamePackagedKind,
  findPresetProductForQuery,
  isExplicitAddNewLineUtterance
} from "../lib/brandFollowUp.js";
import { detectMealType, dishMatchesNeedle, formatCleanPortion, normalizeUnquantifiedMealItems } from "../lib/commandRouter.js";
import { getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import {
  LOOKUP_FAILED_TEXT,
  buildDraftItemsFromAction,
  resolvePendingDraftItems,
  resolveRenamedItem
} from "../agent/actionFoodLookup.js";
import { resolveProduct } from "../lib/productsClient.js";
import {
  applyCustomGramsToItem,
  applyPackSizeToItem,
  getPricePackGramsForItem,
  hasUnresolvedLookupItems,
  parseBarSizeChangeCommand
} from "../photo/checkLogLogic.js";
import { extractItemsFromFoodAction, isAddFoodUtterance, resolveFoodAddActions } from "../agent/mealAddRouting.js";
import { formatDishName } from "../lib/dishFormat.js";
import { calculateMealTotals, normalizeAnalyzedItem } from "../lib/nutrition.js";
import { findMenuDayForDate } from "../lib/planClient.js";
import { computeDishNutrition, getNextSteppedGrams, lookupDishPortion, round1 } from "../lib/portions.js";
import { getMealsForLogicalDay } from "../lib/storage.js";
import { generateUuidV4 } from "../lib/uuid.js";
import { mergeMealItems } from "./agentHandlers.js";

const ANSWER_ONLY_TYPES = new Set([
  "data_answer",
  "general_food_answer",
  "medical_refusal",
  "other_topic"
]);

function getLatestMealSnapshot(rawMeal, meals) {
  if (!rawMeal || !rawMeal.id || !Array.isArray(meals)) return rawMeal;
  return meals.find((m) => m && m.id === rawMeal.id) || rawMeal;
}

async function resolveAndApplyBrandReply(
  targetItem,
  matchedReply,
  { resolveProductFn = null, fetchImpl = globalThis.fetch, deviceId = "", isOffline = false, signal } = {}
) {
  let prod = matchedReply?.choice || null;
  if (matchedReply?.queryToResolve) {
    let resolvedProd = null;
    if (!isOffline || typeof resolveProductFn === "function") {
      try {
        const params = {
          query: matchedReply.queryToResolve,
          quantity: typeof targetItem?.quantity === "number" && targetItem.quantity > 0 ? targetItem.quantity : 1,
          unit: targetItem?.unit || undefined,
          includeShape: true,
          allowGemini: !isOffline,
          deviceId,
          ...(signal ? { signal } : {})
        };
        const res =
          typeof resolveProductFn === "function"
            ? await resolveProductFn(params)
            : await resolveProduct({ ...params, fetchImpl });
        if (res?.product?.per100g && typeof res.product.per100g.kcal === "number") {
          resolvedProd = res.shapeRecipe && !res.product.shapeRecipe
            ? { ...res.product, shapeRecipe: res.shapeRecipe }
            : res.product;
        }
      } catch (err) {
        if (err?.name === "AbortError" && signal?.aborted) throw err;
      }
    }
    if (resolvedProd) {
      prod = resolvedProd;
    } else {
      const preset = findPresetProductForQuery(matchedReply.queryToResolve);
      if (preset) {
        prod = preset;
      } else if (prod) {
        prod = {
          ...prod,
          displayName: formatDishName(matchedReply.queryToResolve) || prod.displayName || prod.name
        };
      }
    }
  }
  if (!prod) return null;
  const applied = applyProductToItem(targetItem, prod);
  return normalizeAnalyzedItem(
    {
      ...applied,
      brandResolved: true,
      needsBrandChoice: false,
      brandMismatch: false,
      brandCandidates: [],
      notSure: false
    },
    targetItem?.id || generateUuidV4()
  );
}

/**
 * When adding incoming branded packaged items to a list that already contains an
 * unbranded line of the same kind (e.g. "Chips" without a brand), replace that
 * unbranded line instead of counting both — unless the user explicitly said an
 * add-word ("also", "and", "add", "aur ek").
 */
export function replaceUnbrandedSameKindOrMerge(
  existingItems = [],
  incomingItems = [],
  { allowReplaceUnbranded = true } = {}
) {
  if (!allowReplaceUnbranded || !Array.isArray(incomingItems) || incomingItems.length === 0) {
    return mergeMealItems(existingItems, incomingItems);
  }
  let working = (Array.isArray(existingItems) ? existingItems : []).map((it) => ({ ...it }));
  const leftovers = [];

  for (const inc of incomingItems) {
    if (!inc || typeof inc !== "object") continue;
    const incHasBrand = Boolean(inc.brand || inc.brandResolved || inc.nutritionSource === "open-food-facts");
    const matchIdx = incHasBrand
      ? working.findIndex(
          (ex) =>
            ex &&
            !ex.brandResolved &&
            !ex.brand &&
            (ex.needsBrandChoice === true || ex.nutritionSource === "typical-value") &&
            areSamePackagedKind(ex, inc)
        )
      : -1;
    if (matchIdx >= 0) {
      const ex = working[matchIdx];
      const applied = applyProductToItem(ex, {
        id: inc.productId || inc.id || null,
        name: inc.item || inc.name || "",
        displayName: inc.displayName || inc.item || inc.name || "",
        brand: inc.brand || "",
        per100g: inc.per100g || ex.per100g,
        unit: inc.unit || ex.unit || "packet",
        gramsPerUnit: inc.packGrams || inc.gramsPerPiece || ex.packGrams || 50,
        packGrams: inc.packGrams ?? ex.packGrams ?? null,
        packSizesG: Array.isArray(inc.packSizesG) ? inc.packSizesG : [],
        allergens: Array.isArray(inc.allergens) ? inc.allergens : [],
        allergensKnown: Boolean(inc.allergensKnown),
        nutritionSource: inc.nutritionSource || "open-food-facts",
        category: inc.category || ex.category || "",
        form: inc.form || ex.form || "",
        shapeRecipe: inc.shapeRecipe || ex.shapeRecipe || null
      });
      working[matchIdx] = normalizeAnalyzedItem(
        {
          ...applied,
          brandResolved: true,
          needsBrandChoice: false,
          brandMismatch: false,
          brandCandidates: [],
          notSure: false
        },
        ex.id || generateUuidV4()
      );
    } else {
      leftovers.push(inc);
    }
  }

  return leftovers.length > 0 ? mergeMealItems(working, leftovers) : working;
}

/**
 * Create a per-command cancellation handle that tracks every action that runs
 * during the turn and idempotently undoes all of them if Cancel is tapped.
 * @param {AbortController} [controller]
 */
export function createCommandRunCancellation(controller = new AbortController()) {
  let cancelled = false;
  const doneEntries = [];

  const isCancelled = () => Boolean(cancelled || controller?.signal?.aborted);
  const recordDone = (entry) => {
    if (!entry) return;
    doneEntries.push(entry);
    if (isCancelled()) {
      undoActionEntries(doneEntries);
    }
  };
  const cancel = () => {
    cancelled = true;
    try {
      controller?.abort();
    } catch {
      // Ignore abort errors
    }
    return undoActionEntries(doneEntries);
  };

  return {
    controller,
    isCancelled,
    recordDone,
    cancel,
    getDoneEntries: () => [...doneEntries]
  };
}

/**
 * Refresh every logged-meal snapshot in `outcome.doneActions` from the live
 * `meals` array AFTER all sequential actions have run (Fault 3).
 */
export function refreshOutcomeMeals(outcome, meals) {
  if (!outcome || !Array.isArray(outcome.doneActions) || !Array.isArray(meals)) {
    return outcome;
  }
  const nextDone = outcome.doneActions.map((entry) => {
    const rawMeal = entry?.result?.meal;
    if (!rawMeal?.id) return entry;
    const fresh = getLatestMealSnapshot(rawMeal, meals);
    if (!fresh) return entry;
    return {
      ...entry,
      result: {
        ...entry.result,
        meal: fresh,
        totals: Array.isArray(fresh.items) ? calculateMealTotals(fresh.items) : entry.result.totals
      }
    };
  });
  return { ...outcome, doneActions: nextDone };
}

/**
 * Resolve a server/loop command response into the exact next AgentFlow view state.
 * Shared by App.jsx, E2E tests, and server/scripts/try-commands.mjs.
 */
export async function processAgentCommandResponse({
  response,
  transcript = "",
  stateRef,
  todayKey,
  tomorrowKey,
  screenDayKey = "",
  activeMealType,
  mealPickedByUser = false,
  handlers,
  lock,
  signal = undefined,
  isCancelled = null,
  onActionDone = null,
  now = new Date(),
  buildAnswerContext,
  onGenerateTomorrowPlan,
  onGenerateTodayPlan,
  onStoreBatchUndo,
  onSetBusy,
  onSetAgentFlow,
  onDismiss
}) {
  const res = response && typeof response === "object" ? response : {};
  const cleanTranscript = String(res.transcript || transcript || "").trim();
  const batchKey = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const effectiveScreenDayKey =
    typeof screenDayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(screenDayKey.trim())
      ? screenDayKey.trim()
      : todayKey;
  const checkCancelled = () =>
    Boolean(signal?.aborted || (typeof isCancelled === "function" && isCancelled()));
  const emitCancelled = (undoneCount = 0) => {
    const flow = {
      mode: "ask",
      initialText: cleanTranscript,
      transcript: cleanTranscript,
      batchKey,
      resultData: {
        transcript: cleanTranscript,
        cancelledMessage: CANCELLED_MESSAGE
      }
    };
    onSetAgentFlow?.(flow);
    return {
      action: "cancelled",
      cancelled: true,
      undoneCount,
      message: CANCELLED_MESSAGE,
      flow
    };
  };

  if (checkCancelled()) {
    return emitCancelled(0);
  }

  // Voice-transcript privacy guard (compound requests ask private first, then continue remainingText)
  if (!res.fromFollowUp) {
    const transcriptPrivacy = interceptPrivateCommand(cleanTranscript);
    if (transcriptPrivacy?.matched) {
      const flow = {
        mode: "private",
        initialText: cleanTranscript,
        transcript: cleanTranscript,
        batchKey,
        resultData: {
          transcript: cleanTranscript,
          privateChange: {
            ...transcriptPrivacy,
            actions: [transcriptPrivacy.actions[0]]
          },
          remainingPrivateActions: transcriptPrivacy.actions.slice(1),
          pendingRemainingText: transcriptPrivacy.isCompound ? transcriptPrivacy.remainingText : ""
        }
      };
      onSetAgentFlow?.(flow);
      return { action: "show", flow };
    }
  }

  if (res.clarify) {
    const flow = {
      mode: "which",
      initialText: cleanTranscript,
      transcript: cleanTranscript,
      batchKey,
      resultData: { transcript: cleanTranscript, clarify: res.clarify }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow };
  }

  const actions =
    Array.isArray(res.actions) && res.actions.length > 0
      ? res.actions
      : res.intent === "log_meal" && Array.isArray(res.items)
        ? [{ id: "legacy-1", type: "log_meal", tier: "do", args: { day: res.day, mealType: res.mealType, items: res.items }, nutrition: { items: res.items, totals: res.totals } }]
        : res.intent === "swap_plan"
          ? [{ id: "legacy-1", type: "swap_dish", tier: "confirm", args: { day: res.day, mealType: res.mealType, fromDish: res.fromDish, toDish: res.toDish } }]
          : res.intent === "delete_meal"
            ? [{ id: "legacy-1", type: "delete_meal", tier: "delete", args: { day: res.day, mealType: res.mealType } }]
            : [];

  const hasAnswer = Boolean(res.answer && (res.answer.text || res.answer.heading));
  const hasCantDo = Boolean(res.cantDo && (res.cantDo.category || res.cantDo.heading));
  const liveProfile = stateRef?.current?.profile || null;

  // Local safety checks on server-proposed set_goal actions (e.g. from voice transcripts)
  const unsafeCalorieGoal = actions.some(
    (a) => a?.type === "set_goal" && a.args?.kcal !== undefined && Number(a.args.kcal) > 0 && Number(a.args.kcal) < MIN_DAILY_KCAL
  );
  if (unsafeCalorieGoal) {
    const flow = {
      mode: "cantdo",
      initialText: cleanTranscript,
      transcript: cleanTranscript,
      batchKey,
      resultData: { transcript: cleanTranscript, cantDo: resolveCantDoTemplate("calorie_floor", cleanTranscript) }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow };
  }

  const unsafeLoseGoal =
    Boolean(liveProfile) &&
    computeBmiStatus(Number(liveProfile.weightKg), Number(liveProfile.heightCm)).isUnderweight &&
    actions.some((a) => a?.type === "set_goal" && (a.args?.goal === "lose" || a.args?.goalType === "cut"));
  if (unsafeLoseGoal) {
    const flow = {
      mode: "cantdo",
      initialText: cleanTranscript,
      transcript: cleanTranscript,
      batchKey,
      resultData: { transcript: cleanTranscript, cantDo: resolveCantDoTemplate("underweight_lose", cleanTranscript) }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow };
  }

  // Fault 1: Show `answer` in Advice layout even when `actions` is empty!
  if (actions.length === 0 && hasAnswer) {
    const flow = {
      mode: "advice",
      initialText: cleanTranscript,
      transcript: cleanTranscript,
      batchKey,
      resultData: {
        transcript: cleanTranscript,
        answerData: buildAdviceFromServerAnswer(res.answer)
      }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow };
  }

  if (actions.length === 0 && (hasCantDo || !hasAnswer)) {
    const localSafety = detectLocalSafetyRefusal(cleanTranscript, liveProfile);
    if (localSafety) {
      const flow = {
        mode: "cantdo",
        initialText: cleanTranscript,
        transcript: cleanTranscript,
        batchKey,
        resultData: { transcript: cleanTranscript, cantDo: localSafety }
      };
      onSetAgentFlow?.(flow);
      return { action: "show", flow };
    }
  }

  // Only show Can't-do when `cantDo` is explicitly set
  if (actions.length === 0 && hasCantDo) {
    const flow = {
      mode: "cantdo",
      initialText: cleanTranscript,
      transcript: cleanTranscript,
      batchKey,
      resultData: { transcript: cleanTranscript, cantDo: res.cantDo }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow };
  }

  // Reply with nothing at all -> "I didn't get that. Try saying it another way."
  if (actions.length === 0) {
    const flow = {
      mode: "advice",
      initialText: cleanTranscript,
      transcript: cleanTranscript,
      batchKey,
      resultData: {
        transcript: cleanTranscript,
        answerData: buildDidNotGetAdvice()
      }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow };
  }

  if (checkCancelled()) {
    return emitCancelled(0);
  }

  const liveState = stateRef?.current || {};
  const routedActions = resolveFoodAddActions(actions, {
    transcript: cleanTranscript,
    todayKey,
    screenDayKey: effectiveScreenDayKey,
    activeMealType,
    mealPickedByUser: Boolean(mealPickedByUser),
    meals: liveState.meals || [],
    mealDraft: liveState.mealDraft || null,
    now
  });

  const rawOutcome = await executeAgentActions(routedActions, handlers, {
    lock,
    batchKey,
    signal,
    isCancelled: checkCancelled,
    onActionDone,
    stateContext: {
      todayKey,
      screenDayKey: effectiveScreenDayKey,
      activeMealType,
      mealPickedByUser: Boolean(mealPickedByUser),
      transcript: cleanTranscript,
      now
    }
  });
  if (rawOutcome?.cancelled || checkCancelled()) {
    const undoneCount = rawOutcome?.undoneCount || undoActionEntries(rawOutcome?.doneActions || []);
    return emitCancelled(undoneCount);
  }
  const outcome = refreshOutcomeMeals(rawOutcome, stateRef?.current?.meals || []);

  if (outcome?.batchUndoToken) {
    onStoreBatchUndo?.(outcome.batchUndoToken);
  }

  if (Array.isArray(outcome?.doneActions) && outcome.doneActions.some((d) => d?.result?.openedDraft)) {
    onSetAgentFlow?.(null);
    onDismiss?.();
    return { action: "dismiss", outcome };
  }

  // Fault 1: When BOTH actions and answer are present, show the answer in Advice layout
  // along with what was done (and any pending confirmation).
  if (hasAnswer) {
    const serverAdvice = buildAdviceFromServerAnswer(res.answer);
    const nonAnswerDone = (outcome.doneActions || []).filter((d) => !ANSWER_ONLY_TYPES.has(d?.action?.type));
    const onlyAnswerActions =
      (outcome.answerActions || []).length > 0 &&
      (outcome.answerActions || []).every((a) => ANSWER_ONLY_TYPES.has(a?.type));

    if (onlyAnswerActions || nonAnswerDone.length > 0 || (outcome.doneActions || []).length === 0) {
      const doneNotes = nonAnswerDone
        .map((d) => sanitizeUserFacingMessage(d.result?.message || "", ""))
        .filter(Boolean);
      const copyParts = [];
      if (serverAdvice.copy) copyParts.push(serverAdvice.copy);
      if (doneNotes.length > 0) copyParts.push(doneNotes.join(" "));
      const flow = {
        mode: "advice",
        initialText: cleanTranscript,
        transcript: cleanTranscript,
        batchKey,
        resultData: {
          transcript: cleanTranscript,
          answerData: {
            ...serverAdvice,
            copy: copyParts.join(" ")
          },
          doneActions: outcome.doneActions || [],
          pendingAction: outcome.pendingAction || null,
          undoToken: outcome.batchUndoToken || null,
          partialSummary: outcome.partialSummary || null
        }
      };
      onSetAgentFlow?.(flow);
      return { action: "show", flow, outcome };
    }
  }

  if (Array.isArray(outcome?.pendingConfirmBatch) && outcome.pendingConfirmBatch.length > 1) {
    const flow = {
      mode: "change",
      initialText: cleanTranscript,
      transcript: cleanTranscript,
      batchKey,
      resultData: {
        transcript: cleanTranscript,
        batchActions: outcome.pendingConfirmBatch,
        pendingAction: outcome.pendingConfirmBatch[0],
        doneActions: outcome.doneActions || [],
        rejectedActions: outcome.rejectedActions || [],
        partialSummary: outcome.partialSummary || null
      }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow, outcome };
  }

  const next = resolveAgentOutcomeScreen(outcome);
  if (next.action === "dismiss") {
    onSetAgentFlow?.(null);
    onDismiss?.();
    return { action: "dismiss", outcome };
  }

  if (next.action === "answer") {
    const latest = stateRef?.current || {};
    const ctx =
      typeof buildAnswerContext === "function"
        ? buildAnswerContext(latest, cleanTranscript)
        : {
            dayMeals: getMealsForLogicalDay(latest.meals, todayKey),
            meals: latest.meals,
            targets: latest.targets || null,
            menu: latest.menu || null,
            menuDay: findMenuDayForDate(latest.menu, todayKey),
            activePlan: latest.plansByDate?.[todayKey] || null,
            tomorrowKey,
            tomorrowPlan: tomorrowKey ? latest.plansByDate?.[tomorrowKey] || null : null,
            plansByDate: latest.plansByDate || {},
            canteenItems: Array.isArray(latest.canteen?.items) ? latest.canteen.items : [],
            diet: latest.profile?.diet || "nonveg",
            allergies: latest.preferences?.allergies || [],
            dislikes: latest.preferences?.dislikes || [],
            waterByDate: latest.waterByDate || {},
            todayKey,
            screenDayKey: effectiveScreenDayKey,
            now,
            transcript: cleanTranscript
          };
    const answerData = buildCodeAnswer(next.answerAction, ctx);
    const flow = {
      mode: "advice",
      initialText: cleanTranscript,
      transcript: cleanTranscript,
      batchKey,
      resultData: {
        transcript: cleanTranscript,
        answerData,
        pendingAction: next.pendingAction || null,
        partialSummary: next.partialSummary || null
      }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow, outcome };
  }

  if (next.mode === "change" && next.pendingAction?.type === "swap_dish") {
    const latest = stateRef?.current || {};
    const planNeed = needsPlanBeforeSwap(next.pendingAction, latest.plansByDate, {
      todayKey,
      tomorrowKey
    });
    if (planNeed?.needed && (onGenerateTomorrowPlan || onGenerateTodayPlan)) {
      onSetBusy?.(true);
      try {
        const generated =
          planNeed.day === "tomorrow"
            ? await onGenerateTomorrowPlan?.()
            : await onGenerateTodayPlan?.();
        if (!generated) {
          const flow = {
            mode: "advice",
            initialText: cleanTranscript,
            transcript: cleanTranscript,
            batchKey,
            resultData: {
              transcript: cleanTranscript,
              answerData: {
                type: "swap_dish",
                heading: `No ${planNeed.day} plan yet.`,
                sections: [],
                copy: `Could not make ${planNeed.day === "tomorrow" ? "tomorrow\u2019s" : "today\u2019s"} plan right now.`,
                primaryButton: null,
                secondaryButton: { label: "Back" }
              }
            }
          };
          onSetAgentFlow?.(flow);
          return { action: "show", flow, outcome };
        }
      } finally {
        onSetBusy?.(false);
      }
    }
  }

  if (next.mode === "logged" || next.mode === "delete" || next.mode === "change" || next.mode === "which" || next.mode === "advice" || next.mode === "cantdo") {
    const flow = {
      mode: next.mode,
      initialText: cleanTranscript,
      transcript: cleanTranscript,
      batchKey,
      resultData: {
        transcript: cleanTranscript,
        doneActions: next.doneActions || [],
        pendingAction: next.pendingAction || null,
        batchActions: next.batchActions || undefined,
        rejectedActions: next.rejectedActions || [],
        clarify: next.clarify || null,
        answerData: next.answerData || null,
        cantDo: next.cantDo || null,
        undoToken: next.undoToken || null,
        partialSummary: next.partialSummary || null
      }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow, outcome };
  }

  // Never empty fallback
  const fallbackFlow = {
    mode: "advice",
    initialText: cleanTranscript,
    transcript: cleanTranscript,
    batchKey,
    resultData: {
      transcript: cleanTranscript,
      answerData: buildDidNotGetAdvice()
    }
  };
  onSetAgentFlow?.(fallbackFlow);
  return { action: "show", flow: fallbackFlow, outcome };
}

/**
 * Full command submission path matching the real app (Fault 8 compound privacy):
 * 1. Intercepts private clauses FIRST — asks about the allergy/weight on the phone
 *    and sends NOTHING to the server until the user confirms.
 * 2. Stores `remainingPrivateActions` and `pendingRemainingText` on the Private flow
 *    so confirming runs the non-private part (e.g. "also had 2 bananas") right after.
 * 3. Otherwise runs `runAgentLoop` and routes through `processAgentCommandResponse`.
 */
export async function submitAgentCommand({
  text,
  hints = [],
  context = null,
  appState = {},
  targets = null,
  memory = null,
  deviceId = "",
  signal = undefined,
  isCancelled = null,
  onActionDone = null,
  sendCommand = null,
  fetchImpl = globalThis.fetch,
  resolveProductFn = null,
  onStep = null,
  now = new Date(),
  isOffline = false,
  stateRef,
  todayKey,
  tomorrowKey,
  screenDayKey = "",
  activeMealType,
  mealPickedByUser = false,
  handlers,
  lock,
  buildAnswerContext,
  onGenerateTomorrowPlan,
  onGenerateTodayPlan,
  onStoreBatchUndo,
  onSetBusy,
  onSetAgentFlow,
  onDismiss
}) {
  const clean = String(text || "").trim();
  if (!clean) return { action: "ignore" };
  const effectiveScreenDayKey =
    typeof screenDayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(screenDayKey.trim())
      ? screenDayKey.trim()
      : appState?.screenDayKey || todayKey;
  const checkCancelled = () =>
    Boolean(signal?.aborted || (typeof isCancelled === "function" && isCancelled()));
  const emitCancelled = (undoneCount = 0) => {
    const flow = {
      mode: "ask",
      initialText: clean,
      transcript: clean,
      resultData: {
        transcript: clean,
        cancelledMessage: CANCELLED_MESSAGE
      }
    };
    onSetAgentFlow?.(flow);
    return {
      action: "cancelled",
      cancelled: true,
      undoneCount,
      message: CANCELLED_MESSAGE,
      flow
    };
  };

  if (checkCancelled()) {
    return emitCancelled(0);
  }

  // Menu link check: NEVER send a pasted link to Gemini as a command.
  const detectedMenuLink = detectMenuLinkInText(clean);
  if (detectedMenuLink) {
    const flow = {
      mode: "menu_link",
      initialText: clean,
      transcript: clean,
      resultData: {
        transcript: clean,
        menuLink: detectedMenuLink
      }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow, sentToServer: false };
  }

  // Fault 8: Ask about private part FIRST on the phone; NEVER send it to the server
  const privacy = interceptPrivateCommand(clean);
  if (privacy?.matched) {
    const flow = {
      mode: "private",
      initialText: clean,
      transcript: clean,
      resultData: {
        transcript: clean,
        privateChange: {
          ...privacy,
          actions: [privacy.actions[0]]
        },
        remainingPrivateActions: privacy.actions.slice(1),
        pendingRemainingText: privacy.isCompound ? privacy.remainingText : ""
      }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow, sentToServer: false };
  }

  // Local safety refusals (< 1,500 kcal target or losing weight when BMI < 18.5)
  // never send BMI or weight to the server.
  const localSafety = detectLocalSafetyRefusal(clean, stateRef?.current?.profile || appState?.profile);
  if (localSafety) {
    const flow = {
      mode: "cantdo",
      initialText: clean,
      transcript: clean,
      resultData: {
        transcript: clean,
        cantDo: localSafety
      }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow, sentToServer: false };
  }

  if (isOffline) {
    const flow = {
      mode: "ask",
      initialText: clean,
      transcript: clean,
      resultData: { error: "You\u2019re offline right now. Tapping still works." }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow, sentToServer: false };
  }

  // Point 5: If an active draft has an open question and the bar input directly answers it
  // (e.g. "with ghee", "it's rajma"), answer it immediately in code without calling the model!
  const latestDraft = stateRef?.current?.mealDraft || appState?.mealDraft || null;
  if (latestDraft && latestDraft.dayKey === effectiveScreenDayKey && Array.isArray(latestDraft.items) && latestDraft.items.length > 0) {
    const latestState = stateRef?.current || appState || {};
    const draftMenuDay = findMenuDayForDate(latestState.menu, latestDraft.dayKey);
    const draftMenuDishes = draftMenuDay
      ? MEAL_TYPES.flatMap((slot) =>
          (draftMenuDay.meals?.[slot] || []).map((entry) =>
            typeof entry === "string" ? entry : entry?.dish || ""
          )
        ).filter(Boolean)
      : [];
    const openQs = selectOpenQuestionsForMeal(latestDraft.items, {
      source: latestDraft.source || "photo",
      menuDishes: draftMenuDishes,
      dishMemory: latestState.dishMemory,
      allergies: latestState.preferences?.allergies || [],
      rememberedProducts: latestState.rememberedProducts || []
    });
    const matchedReply = matchReplyToOpenQuestion(clean, openQs);
    if (matchedReply) {
      const targetItem = latestDraft.items[matchedReply.itemIndex];
      let nextItem = targetItem;
      let nextMemory = latestState.dishMemory || { prep: {}, photoNames: {} };
      let statusLabel = "";
      if (matchedReply.questionKind === "how_made" && matchedReply.choice) {
        nextItem = applyHowMadeChoice(targetItem, matchedReply.choice, matchedReply.groupId);
        nextMemory = recordPrepAnswer(nextMemory, matchedReply.groupId, matchedReply.choice.id, matchedReply.choice.label);
        statusLabel = `${nextItem.item}`;
      } else if (matchedReply.questionKind === "which_dish" && matchedReply.choice) {
        nextItem = applyWhichDishChoice(targetItem, matchedReply.choice);
        nextMemory = recordPhotoNameCorrection(nextMemory, targetItem.item || targetItem.dish || "", nextItem.item);
        statusLabel = `${nextItem.item}`;
      } else if (matchedReply.questionKind === "which_brand") {
        const replaced = await resolveAndApplyBrandReply(targetItem, matchedReply, {
          resolveProductFn,
          fetchImpl,
          deviceId,
          isOffline,
          signal
        });
        if (!replaced) {
          // fall through to normal command flow
        } else {
          nextItem = replaced;
          statusLabel = `${nextItem.item}`;
        }
      }
      if (nextItem !== targetItem || matchedReply.questionKind !== "which_brand") {
        const nextItems = latestDraft.items.map((it, idx) => (idx === matchedReply.itemIndex ? nextItem : it));
        if (typeof handlers?.open_draft_check === "function") {
          await handlers.open_draft_check({
            type: "log_meal",
            args: { mealType: latestDraft.mealType, day: latestDraft.dayKey, items: nextItems },
            nutrition: { items: nextItems }
          });
        }
        onSetAgentFlow?.(null);
        onDismiss?.();
        return {
          action: "answered_open_question",
          sentToServer: false,
          answeredQuestion: {
            ...matchedReply,
            nextItem,
            nextItems,
            memoryUpdate: nextMemory,
            statusLabel
          }
        };
      }
    }
  }

  let loopRes;
  try {
    loopRes = await runAgentLoop({
      text: clean,
      hints,
      context,
      appState: {
        ...appState,
        todayKey: appState?.todayKey || todayKey,
        screenDayKey: effectiveScreenDayKey
      },
      targets,
      memory,
      deviceId,
      signal,
      sendCommand,
      fetchImpl,
      onStep,
      now
    });
  } catch (err) {
    if (err?.name === "AbortError" || checkCancelled()) {
      return emitCancelled(0);
    }
    throw err;
  }

  if (checkCancelled()) {
    return emitCancelled(0);
  }

  if (loopRes?.status === "private") {
    const priv = loopRes.privateChange;
    const flow = {
      mode: "private",
      initialText: clean,
      transcript: clean,
      resultData: {
        transcript: clean,
        privateChange: { ...priv, actions: [priv.actions[0]] },
        remainingPrivateActions: priv.actions.slice(1),
        pendingRemainingText: priv.isCompound ? priv.remainingText : ""
      }
    };
    onSetAgentFlow?.(flow);
    return { action: "show", flow, sentToServer: loopRes.sentToServer };
  }

  return processAgentCommandResponse({
    response: loopRes,
    transcript: clean,
    stateRef,
    todayKey,
    tomorrowKey,
    screenDayKey: effectiveScreenDayKey,
    activeMealType,
    mealPickedByUser: Boolean(mealPickedByUser),
    handlers,
    lock,
    signal,
    isCancelled: checkCancelled,
    onActionDone,
    now,
    buildAnswerContext,
    onGenerateTomorrowPlan,
    onGenerateTodayPlan,
    onStoreBatchUndo,
    onSetBusy,
    onSetAgentFlow,
    onDismiss
  });
}

/**
 * Confirm a pending Change / Delete / Private action (or batch of confirm actions).
 * When a compound private request is confirmed, immediately continues with the
 * remaining non-private text (Fault 8).
 */
export async function confirmAgentCommandAction({
  action,
  agentFlow,
  handlers,
  lock,
  onSetAgentFlow,
  onContinueText,
  onActionResult
}) {
  if (!action) {
    onSetAgentFlow?.(null);
    return { ok: true, dismissed: true };
  }

  const batchKey = agentFlow?.batchKey || `confirm-${Date.now()}`;
  if (action.type === "batch_confirm" && Array.isArray(action.actions)) {
    const batchRes = await confirmPendingBatch(action.actions, handlers, {
      lock,
      batchKey
    });
    if (!batchRes.ok && batchRes.done.length === 0) {
      const nextFlow = agentFlow
        ? {
            ...agentFlow,
            resultData: {
              ...(agentFlow.resultData || {}),
              error: sanitizeUserFacingMessage(
                batchRes.failed?.[0]?.reason,
                "Could not apply those changes."
              )
            }
          }
        : null;
      onSetAgentFlow?.(nextFlow);
      return { ok: false, batchRes };
    }
    onSetAgentFlow?.(null);
    onActionResult?.(batchRes);
    return { ok: true, batchRes };
  }

  const confirmResult = await confirmPendingAction(action, handlers, {
    lock,
    batchKey
  });

  if (!confirmResult.ok && !confirmResult.skipped) {
    const nextFlow = agentFlow
      ? {
          ...agentFlow,
          resultData: {
            ...(agentFlow.resultData || {}),
            error: sanitizeUserFacingMessage(
              confirmResult.reason,
              "Could not apply that change."
            )
          }
        }
      : null;
    onSetAgentFlow?.(nextFlow);
    return { ok: false, confirmResult };
  }

  // Compound private request continuation (Fault 8)
  if (action.source === "local_privacy") {
    const remainingPrivate = Array.isArray(agentFlow?.resultData?.remainingPrivateActions)
      ? agentFlow.resultData.remainingPrivateActions
      : [];
    const pendingRemainingText = String(agentFlow?.resultData?.pendingRemainingText || "").trim();

    if (remainingPrivate.length > 0) {
      const nextFlow = {
        mode: "private",
        initialText: agentFlow.initialText,
        transcript: agentFlow.transcript,
        resultData: {
          transcript: agentFlow.transcript,
          privateChange: {
            ...(agentFlow.resultData?.privateChange || {}),
            actions: [remainingPrivate[0]]
          },
          remainingPrivateActions: remainingPrivate.slice(1),
          pendingRemainingText
        }
      };
      onSetAgentFlow?.(nextFlow);
      return { ok: true, nextPrivate: true, flow: nextFlow };
    }

    if (pendingRemainingText && typeof onContinueText === "function") {
      onSetAgentFlow?.(null);
      await onContinueText(pendingRemainingText);
      return { ok: true, continued: true, remainingText: pendingRemainingText };
    }
  }

  // For multi-day plan_day (or any confirm returning a clear summary message), surface it cleanly
  if (action.type === "plan_day" && confirmResult.result?.message) {
    const flow = {
      mode: "advice",
      initialText: agentFlow?.initialText || "",
      transcript: agentFlow?.transcript || "",
      batchKey,
      resultData: {
        transcript: agentFlow?.transcript || "",
        answerData: {
          type: "plan_day",
          heading: confirmResult.result.message,
          sections: [],
          copy: "",
          primaryButton: null,
          secondaryButton: { label: "Back" }
        }
      }
    };
    onSetAgentFlow?.(flow);
    onActionResult?.(confirmResult);
    return { ok: true, confirmResult, flow };
  }

  onSetAgentFlow?.(null);
  onActionResult?.(confirmResult);
  return { ok: true, confirmResult };
}

/**
 * Apply a typed command directly to the waiting meal draft on CheckLogScreen (Fault 9).
 * Handles "no, dinner", "make it 3", "add curd", "remove curd", "that's not dal makhani, it's rajma",
 * "finish", "discard", etc. without leaving the check screen.
 */
export async function applyDraftCommand({
  text,
  draftMealType = "dinner",
  draftItems = [],
  draftDayKey = "",
  draftSource = "photo",
  menuDishes = [],
  dishMemory = null,
  allergies = [],
  rememberedProducts = [],
  appState = {},
  context = null,
  memory = null,
  deviceId = "",
  signal = undefined,
  sendCommand = null,
  fetchImpl = globalThis.fetch,
  resolveProductFn = null,
  isOffline = false,
  now = new Date()
}) {
  const clean = String(text || "").trim();
  if (!clean) {
    return { ok: false, nextMealType: draftMealType, nextItems: draftItems, statusMessage: "" };
  }
  const resolveActionDraftItems = async (act) => {
    const built = buildDraftItemsFromAction(act, {
      dishMemory: dishMemory || appState?.dishMemory,
      allergies: allergies.length > 0 ? allergies : appState?.preferences?.allergies || [],
      transcript: clean
    });
    if (built.length === 0) return [];
    return resolvePendingDraftItems(built, {
      resolveProductFn,
      fetchImpl,
      deviceId,
      isOffline,
      signal
    });
  };

  // Point 5: Answer active open follow-up question directly in code (e.g. "with ghee", "it's rajma", "fried")
  const openQuestions = selectOpenQuestionsForMeal(draftItems, {
    source: draftSource,
    menuDishes,
    dishMemory: dishMemory || appState?.dishMemory,
    allergies: allergies.length > 0 ? allergies : appState?.preferences?.allergies || [],
    rememberedProducts: rememberedProducts.length > 0 ? rememberedProducts : appState?.rememberedProducts || []
  });
  const matchedReply = matchReplyToOpenQuestion(clean, openQuestions);
  if (matchedReply) {
    const targetItem = draftItems[matchedReply.itemIndex];
    if (targetItem) {
      let nextItem = targetItem;
      let memoryUpdate = dishMemory || appState?.dishMemory || { prep: {}, photoNames: {} };
      let msg = "";
      if (matchedReply.questionKind === "how_made" && matchedReply.choice) {
        nextItem = applyHowMadeChoice(targetItem, matchedReply.choice, matchedReply.groupId);
        memoryUpdate = recordPrepAnswer(memoryUpdate, matchedReply.groupId, matchedReply.choice.id, matchedReply.choice.label);
        msg = `Updated to ${nextItem.item}.`;
      } else if (matchedReply.questionKind === "which_dish" && matchedReply.choice) {
        nextItem = applyWhichDishChoice(targetItem, matchedReply.choice);
        memoryUpdate = recordPhotoNameCorrection(memoryUpdate, targetItem.item || targetItem.dish || "", nextItem.item);
        msg = `Updated to ${nextItem.item}.`;
      } else if (matchedReply.questionKind === "which_brand") {
        const replaced = await resolveAndApplyBrandReply(targetItem, matchedReply, {
          resolveProductFn,
          fetchImpl,
          deviceId,
          isOffline,
          signal
        });
        if (replaced) {
          nextItem = replaced;
          msg = `Updated to ${nextItem.item}.`;
        } else {
          nextItem = null;
        }
      }
      if (nextItem) {
        const nextItems = draftItems.map((it, idx) => (idx === matchedReply.itemIndex ? nextItem : it));
        return {
          ok: true,
          nextMealType: draftMealType,
          nextItems,
          statusMessage: msg,
          answeredQuestion: {
            ...matchedReply,
            nextItem,
            memoryUpdate
          }
        };
      }
    }
  }

  // Point 1 (bar): Deterministic size-change phrases ("make it 50 g", "it was the small packet",
  // "chote wala", "₹10 wala", "half the packet") handled BEFORE makeQtyMatch so "50 g" never becomes 50 packets!
  const sizeCmd = parseBarSizeChangeCommand(clean);
  if (sizeCmd && Array.isArray(draftItems) && draftItems.length > 0) {
    const targetIdx = (() => {
      const openPackIdx = draftItems.findIndex((it) => it && ["packet", "small_packet", "bottle", "can", "bar"].includes(String(it.unit || "").toLowerCase()));
      return openPackIdx >= 0 ? openPackIdx : draftItems.length - 1;
    })();
    const targetItem = draftItems[targetIdx];
    let updatedItem = targetItem;
    if (sizeCmd.kind === "grams") {
      updatedItem = applyCustomGramsToItem(targetItem, sizeCmd.grams);
    } else if (sizeCmd.kind === "small_packet") {
      const smallGrams = getPricePackGramsForItem(targetItem, 10);
      updatedItem = applyPackSizeToItem(targetItem, smallGrams, { preferSmallUnit: true });
    } else if (sizeCmd.kind === "price_pack") {
      const priceGrams = getPricePackGramsForItem(targetItem, sizeCmd.rupees);
      updatedItem = applyPackSizeToItem(targetItem, priceGrams, { preferSmallUnit: priceGrams < 60 });
    } else if (sizeCmd.kind === "half_packet") {
      const curCount = Math.max(1, Math.round(Number(targetItem.quantity ?? targetItem.count) || 1));
      const curSize =
        typeof targetItem.packGrams === "number" && targetItem.packGrams > 0
          ? targetItem.packGrams
          : typeof targetItem.grams === "number" && targetItem.grams > 0
            ? targetItem.grams / curCount
            : 50;
      const halfG = Math.max(1, Math.round(curSize / 2));
      updatedItem = applyCustomGramsToItem(targetItem, halfG);
    }
    const nextItems = draftItems.map((it, idx) => (idx === targetIdx ? updatedItem : it));
    return {
      ok: true,
      nextMealType: draftMealType,
      nextItems,
      statusMessage: `${formatDishName(updatedItem.item)}: ${formatCleanPortion(updatedItem)}.`
    };
  }

  const lower = clean.toLowerCase();
  if (/^(?:discard|cancel|delete)\s*(?:this\s*)?(?:draft|meal)?[.!?]*$/i.test(lower)) {
    return {
      ok: true,
      discarded: true,
      nextMealType: draftMealType,
      nextItems: draftItems,
      statusMessage: "Draft discarded."
    };
  }
  if (/^(?:finish|log\s+it|log\s+this|save(?:\s+changes)?|done)[.!?]*$/i.test(lower)) {
    if (hasUnresolvedLookupItems(draftItems)) {
      return {
        ok: false,
        finished: false,
        nextMealType: draftMealType,
        nextItems: draftItems,
        statusMessage: LOOKUP_FAILED_TEXT
      };
    }
    return {
      ok: true,
      finished: true,
      nextMealType: draftMealType,
      nextItems: draftItems,
      statusMessage: ""
    };
  }

  const draftSnapshot = {
    mealType: draftMealType,
    dayKey: draftDayKey,
    items: Array.isArray(draftItems) ? draftItems : []
  };

  // Direct fast-path for "no, dinner" / "lunch" / "make it 3" on the active draft
  const slotOnlyMatch = /^(?:no|nahi|actually|sorry|instead|change\s+(?:it\s+)?to|move\s+(?:it\s+)?to)?[\s,]*(breakfast|lunch|snacks?|dinner)\b[.!?]*$/i.exec(clean);
  if (slotOnlyMatch) {
    const nextSlot = detectMealType(slotOnlyMatch[1]);
    if (nextSlot) {
      return {
        ok: true,
        nextMealType: nextSlot,
        nextItems: draftItems,
        statusMessage: `Moved to ${getMealLabel(nextSlot).toLowerCase()}.`
      };
    }
  }
  const makeQtyMatch = /^(?:make\s+it|change\s+(?:it\s+)?to|set\s+(?:it\s+)?to)\s+(\d+(?:\.\d+)?)(?!\s*(?:g|gm|gms|grams?|ml|mls)\b)\b/i.exec(clean);
  if (makeQtyMatch && draftSnapshot.items.length > 0) {
    const qty = Number(makeQtyMatch[1]);
    const targetItem =
      draftSnapshot.items.find((it) => {
        const u = String(it?.unit || "").toLowerCase();
        return u === "pieces" || u === "piece" || u === "slice" || u === "slices";
      }) || draftSnapshot.items[draftSnapshot.items.length - 1];
    if (Number.isFinite(qty) && qty > 0 && qty <= 50 && targetItem) {
      const targetName = String(targetItem.item || targetItem.dish || targetItem.name || "").trim();
      const unit = targetItem.unit || lookupDishPortion(targetName)?.unit || "pieces";
      const c = computeDishNutrition(targetName, qty, unit, targetItem.per100g);
      const countable = c.unit === "pieces" || c.unit === "slice";
      const updatedItems = draftSnapshot.items.map((it) =>
        it === targetItem
          ? {
              ...it,
              quantity: c.quantity,
              unit: c.unit,
              count: countable ? Math.max(1, Math.round(c.quantity)) : it.count || 1,
              grams: c.grams,
              kcal: c.kcal,
              protein: c.protein,
              carbs: c.carbs,
              fat: c.fat
            }
          : it
      );
      const updatedTarget = updatedItems.find((it) => it.item === targetItem.item || it === updatedItems[draftSnapshot.items.indexOf(targetItem)]);
      return {
        ok: true,
        nextMealType: draftMealType,
        nextItems: updatedItems,
        statusMessage: `${formatDishName(targetName)}: ${formatCleanPortion(updatedTarget)}.`
      };
    }
  }

  const loopRes = await runAgentLoop({
    text: clean,
    context: {
      ...(context || {}),
      currentPage: "check",
      hasDraft: true,
      draftMealType,
      selectedDayKey: draftDayKey || context?.selectedDayKey
    },
    appState: {
      ...appState,
      mealDraft: draftSnapshot
    },
    memory,
    deviceId,
    signal,
    sendCommand,
    fetchImpl,
    now
  });

  const actions = Array.isArray(loopRes?.actions) ? loopRes.actions : [];
  if (actions.length === 0) {
    const msg =
      loopRes?.answer?.text ||
      loopRes?.answer?.heading ||
      "I didn't get that. Try saying it another way.";
    return {
      ok: false,
      nextMealType: draftMealType,
      nextItems: draftItems,
      statusMessage: msg
    };
  }

  let nextMealType = draftMealType;
  let nextItems = (Array.isArray(draftItems) ? draftItems : []).map((it) => ({ ...it }));
  let finished = false;
  let discarded = false;
  const messages = [];

  for (const act of actions) {
    const type = act?.type || "";
    const args = act?.args || {};

    if (type === "finish_draft" || type === "save_meal_changes") {
      if (args.mealType && MEAL_TYPES.includes(args.mealType)) nextMealType = args.mealType;
      finished = true;
      continue;
    }
    if (type === "discard_draft") {
      discarded = true;
      continue;
    }
    if (type === "move_meal") {
      const targetSlot = args.toMealType || args.mealType;
      if (targetSlot && MEAL_TYPES.includes(targetSlot)) {
        nextMealType = targetSlot;
        messages.push(`Moved to ${getMealLabel(targetSlot).toLowerCase()}.`);
      }
      continue;
    }
    if (type === "draft_step_item" || type === "edit_logged_item") {
      if (type === "edit_logged_item" && (isAddFoodUtterance(clean) || args.op === "add")) {
        const normList = await resolveActionDraftItems(act);
        if (normList.length > 0) {
          nextItems = mergeMealItems(nextItems, normList);
          messages.push(`Added ${normList.map((it) => formatDishName(it.item)).join(", ")}.`);
        }
        continue;
      }
      const dishArg = String(args.item || args.dish || "").trim();
      const op = args.op || args.direction || (args.quantity !== undefined || args.count !== undefined || args.grams !== undefined ? "set" : "up");
      const qtyRaw = args.quantity ?? args.count;
      let matched = false;
      nextItems = nextItems
        .map((it) => {
          const itemName = String(it.item || it.dish || it.name || "").trim();
          const isMatch = dishArg
            ? dishMatchesNeedle(itemName, dishArg)
            : nextItems.length === 1;
          if (matched || !isMatch) return it;
          matched = true;
          const unit = args.unit || it.unit || lookupDishPortion(itemName)?.unit || "katori";
          if (args.unit === "small_packet") {
            const smallG = getPricePackGramsForItem(it, 10);
            const updated = applyPackSizeToItem(it, smallG, { preferSmallUnit: true });
            messages.push(`${formatDishName(updated.item)}: ${formatCleanPortion(updated)}.`);
            return updated;
          }
          if (op === "set" && Number.isFinite(Number(args.grams)) && Number(args.grams) > 0 && (args.unit === "grams" || args.unit === "ml" || qtyRaw === undefined)) {
            const updated = applyCustomGramsToItem(it, Math.round(Number(args.grams)));
            messages.push(`${formatDishName(updated.item)}: ${formatCleanPortion(updated)}.`);
            return updated;
          }
          if (op === "set" && Number.isFinite(Number(qtyRaw)) && Number(qtyRaw) > 0) {
            const qty = Number(qtyRaw);
            const c = computeDishNutrition(itemName, qty, unit, it.per100g);
            const countable = c.unit === "pieces" || c.unit === "slice";
            const updated = {
              ...it,
              quantity: c.quantity,
              unit: c.unit,
              count: countable ? Math.max(1, Math.round(c.quantity)) : it.count || 1,
              grams: c.grams,
              kcal: c.kcal,
              protein: c.protein,
              carbs: c.carbs,
              fat: c.fat
            };
            messages.push(`${formatDishName(itemName)}: ${formatCleanPortion(updated)}.`);
            return updated;
          }
          const steppedGrams = getNextSteppedGrams(it, op === "down" ? -1 : 1);
          if (steppedGrams <= 0) {
            messages.push(`Removed ${formatDishName(itemName)}.`);
            return null;
          }
          const factor = Number(it.grams) > 0 ? steppedGrams / Number(it.grams) : 1;
          const updated = {
            ...it,
            grams: Math.round(steppedGrams),
            kcal: Math.round((Number(it.kcal) || 0) * factor),
            protein: round1((Number(it.protein) || 0) * factor),
            carbs: round1((Number(it.carbs) || 0) * factor),
            fat: round1((Number(it.fat) || 0) * factor)
          };
          messages.push(`Updated ${formatDishName(itemName)}.`);
          return updated;
        })
        .filter(Boolean);
      continue;
    }
    if (type === "draft_add_item" || type === "add_item_to_logged_meal") {
      const normList = await resolveActionDraftItems(act);
      if (normList.length === 0) continue;
      const allowReplace = !isExplicitAddNewLineUtterance(clean);
      nextItems = replaceUnbrandedSameKindOrMerge(nextItems, normList, { allowReplaceUnbranded: allowReplace });
      messages.push(`Updated ${normList.map((it) => formatDishName(it.item)).join(", ")}.`);
      continue;
    }
    if (type === "draft_remove_item" || type === "remove_item_from_logged_meal") {
      const dishArg = String(args.item || args.dish || "").trim();
      let removed = false;
      nextItems = nextItems.filter((it) => {
        if (!removed && dishMatchesNeedle(it.item || it.dish || it.name, dishArg)) {
          removed = true;
          return false;
        }
        return true;
      });
      if (removed) messages.push(`Removed ${formatDishName(dishArg)}.`);
      continue;
    }
    if (type === "draft_rename_item" || type === "rename_logged_item") {
      const fromDish = String(args.oldItem || args.fromDish || args.oldDish || "").trim();
      const toDish = String(args.newItem || args.toDish || args.newDish || "").trim();
      if (!fromDish || !toDish) continue;
      let renamed = false;
      const updatedList = [];
      for (const it of nextItems) {
        if (renamed || !dishMatchesNeedle(it.item || it.dish || it.name, fromDish)) {
          updatedList.push(it);
          continue;
        }
        renamed = true;
        const resolved = await resolveRenamedItem(it, toDish, {
          preResolved: act.nutrition || null,
          resolveProductFn,
          fetchImpl,
          deviceId,
          isOffline,
          signal
        });
        updatedList.push(resolved);
      }
      nextItems = updatedList;
      if (renamed) messages.push(`Renamed ${formatDishName(fromDish)} to ${formatDishName(toDish)}.`);
      continue;
    }
    if (type === "log_meal") {
      const normList = await resolveActionDraftItems(act);
      if (normList.length > 0) {
        const allowReplace = !isExplicitAddNewLineUtterance(clean);
        nextItems = replaceUnbrandedSameKindOrMerge(nextItems, normList, { allowReplaceUnbranded: allowReplace });
        messages.push(`Updated ${normList.map((it) => formatDishName(it.item)).join(", ")}.`);
      } else if (args.mealType && MEAL_TYPES.includes(args.mealType)) {
        nextMealType = args.mealType;
        messages.push(`Moved to ${getMealLabel(args.mealType).toLowerCase()}.`);
      }
    }
  }

  if (finished && hasUnresolvedLookupItems(nextItems)) {
    return {
      ok: false,
      nextMealType,
      nextItems,
      finished: false,
      discarded,
      statusMessage: LOOKUP_FAILED_TEXT
    };
  }

  return {
    ok: true,
    nextMealType,
    nextItems,
    finished,
    discarded,
    statusMessage: messages.join(" ")
  };
}
