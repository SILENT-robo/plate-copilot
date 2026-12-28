import React, { useEffect, useState } from "react";
import { getMealLabel } from "../lib/dayBoundary.js";
import { formatCleanPortion } from "../lib/commandRouter.js";
import { formatAllergenDishesLabel, formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { formatNumber } from "../lib/nutrition.js";
import { TrayView } from "../tray/TrayView.jsx";
import { buildTimeAwareSuggestions } from "./suggestions.js";
import {
  Button,
  ButtonRow,
  CloseIcon,
  CommandBar,
  Disclaimer,
  Marker,
  ScreenFrame,
  TopBar
} from "../ui/index.js";
import { resolveCantDoTemplate } from "./cantDoTemplates.js";
import { buildBatchChangePreview, buildProfileChangePreview, buildSwapPreview } from "./changePreview.js";
import { buildDeletePreview } from "./deletePreview.js";
import { formatPrivateInterceptNote, VOICE_PRIVACY_NOTICE } from "./privacyGuard.js";
import "./agent.css";

const WAVE_HEIGHTS = [14, 26, 44, 60, 38, 52, 30, 46, 22, 34, 16];

function formatQuote(text) {
  const clean = String(text || "").trim();
  if (!clean) return "";
  return `\u201C${clean}\u201D`;
}

function getDisplayDishName(item) {
  return formatDishName(String(item?.item || item?.dish || item?.name || "").trim());
}

function getSafePortion(item) {
  if (!item || typeof item !== "object") return "";
  if (typeof item.portion === "string" && item.portion.trim()) return item.portion.trim();
  return formatCleanPortion(item);
}

function QuoteHeader({ quote, onClose }) {
  return (
    <div className="pc-agent-quote-bar">
      <p className="pc-agent-quote">{formatQuote(quote)}</p>
      <button
        type="button"
        className="pc-agent-close-btn"
        aria-label="Close"
        onClick={onClose}
      >
        <CloseIcon size={22} />
      </button>
    </div>
  );
}

function OfflineOrErrorBanner({ isOffline, error, onRetry }) {
  if (!isOffline && !error) return null;
  const message = isOffline
    ? "You\u2019re offline right now. Tapping still works."
    : String(error || "Something went slow. Tapping still works.");
  return (
    <div className="pc-agent-pending-block" role="status">
      <p className="pc-agent-muted">{message}</p>
      {!isOffline && typeof onRetry === "function" ? (
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

function buildChangeCopy(action, appContext = null, swapOverrides = null) {
  if (!action) {
    return {
      title: "Apply this change?",
      oldLabel: "",
      newLabel: "",
      showArrow: false,
      copy: "",
      targetsText: "",
      cta: "Change it",
      canConfirm: false,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: null
    };
  }
  const args = action.args || {};
  const meta = action.preview || {};

  if (action.type === "swap_dish") {
    const swapPreview = buildSwapPreview({
      action,
      plansByDate: appContext?.plansByDate || null,
      menu: appContext?.menu || null,
      canteen: appContext?.canteen || null,
      todayKey: appContext?.todayKey || "",
      tomorrowKey: appContext?.tomorrowKey || "",
      diet: appContext?.profile?.diet || appContext?.diet || "nonveg",
      allergies: appContext?.preferences?.allergies || appContext?.allergies || [],
      dislikes: appContext?.preferences?.dislikes || appContext?.dislikes || [],
      overrideFromDish: swapOverrides?.fromDish || null,
      overrideToDish: swapOverrides?.toDish || null,
      overrideMealType: swapOverrides?.mealType || null
    });
    const resolvedAction =
      swapPreview.status === "ok"
        ? {
            ...action,
            args: {
              ...args,
              fromDish: swapPreview.resolvedFromDish || args.fromDish,
              toDish: swapPreview.resolvedToDish || args.toDish,
              mealType: swapPreview.mealType || args.mealType,
              day: swapPreview.day || args.day
            }
          }
        : action;
    return {
      title: swapPreview.title,
      oldLabel: swapPreview.oldLabel,
      newLabel: swapPreview.newLabel,
      showArrow: false,
      copy: swapPreview.copy,
      proteinDeltaText: swapPreview.proteinDeltaText || "",
      targetsText: "",
      cta: swapPreview.cta,
      canConfirm: swapPreview.canConfirm,
      trayItems: swapPreview.trayItems || [],
      suggestedDish: swapPreview.suggestedDish || "",
      options: swapPreview.options || [],
      resolvedAction
    };
  }

  if (action.type === "set_goal" || action.type === "set_diet" || action.type === "set_activity") {
    const profilePreview = buildProfileChangePreview({
      action,
      profile: appContext?.profile || null,
      currentTargets: appContext?.targets || null
    });
    if (profilePreview) {
      return {
        title: profilePreview.title,
        oldLabel: profilePreview.oldLabel,
        newLabel: profilePreview.newLabel,
        showArrow: Boolean(profilePreview.oldLabel && profilePreview.newLabel),
        copy: profilePreview.copy,
        targetsText: profilePreview.targetsText || "",
        cta: profilePreview.cta,
        canConfirm: profilePreview.canConfirm,
        trayItems: [],
        suggestedDish: "",
        options: [],
        resolvedAction: action
      };
    }
  }

  if (action.type === "plan_day") {
    const dayLabel = args.day === "tomorrow" ? "tomorrow\u2019s" : "today\u2019s";
    const slotLabel = args.mealType ? getMealLabel(args.mealType).toLowerCase() : "plan";
    const styleWord = args.style === "light" ? "lighter " : args.style === "high_protein" ? "higher-protein " : "";
    return {
      title: `Make ${dayLabel} ${slotLabel} ${styleWord ? styleWord.trim() : "updated"}?`,
      oldLabel: meta.oldLabel || "",
      newLabel: meta.newLabel || "",
      showArrow: false,
      copy: meta.copy || `Plate Copilot will rebuild ${dayLabel} ${slotLabel} inside your limits.`,
      targetsText: "",
      cta: "Change it",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "add_dish_to_plan") {
    const dishName = formatDishName(args.dish);
    return {
      title: `Add ${dishName} to your plan?`,
      oldLabel: "",
      newLabel: dishName,
      showArrow: false,
      copy: meta.copy || "Your meal stays inside your daily limits.",
      targetsText: "",
      cta: "Change it",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "remove_dish_from_plan") {
    const dishName = formatDishName(args.dish);
    return {
      title: `Remove ${dishName} from your plan?`,
      oldLabel: dishName,
      newLabel: "",
      showArrow: false,
      copy: meta.copy || "Your meal totals will update.",
      targetsText: "",
      cta: "Change it",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "add_dislike") {
    const target = formatDishName(args.item || args.dish);
    return {
      title: `Avoid ${target}?`,
      oldLabel: "",
      newLabel: target,
      showArrow: false,
      copy: "Dishes with this will be left out of your plans.",
      targetsText: "",
      cta: "Change it",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "remove_dislike") {
    const target = formatDishName(args.item || args.dish);
    return {
      title: `Allow ${target} again?`,
      oldLabel: target,
      newLabel: "",
      showArrow: false,
      copy: "This can show up in your plans again.",
      targetsText: "",
      cta: "Change it",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "edit_menu_dish") {
    return {
      title: "Update this menu dish?",
      oldLabel: formatDishName(args.oldDish || args.fromDish),
      newLabel: formatDishName(args.newDish || args.toDish),
      showArrow: false,
      copy: meta.copy || "Your saved mess menu will use the new name.",
      targetsText: "",
      cta: "Change it",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "rename_favourite") {
    return {
      title: "Rename this favourite?",
      oldLabel: args.oldName || args.fromName,
      newLabel: args.newName || args.toName,
      showArrow: false,
      copy: "Your saved favourite meals stay the same.",
      targetsText: "",
      cta: "Change it",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  return {
    title: meta.title || "Apply this change?",
    oldLabel: meta.oldLabel || "",
    newLabel: meta.newLabel || "",
    showArrow: false,
    copy: meta.copy || "Tap to confirm.",
    targetsText: "",
    cta: meta.cta || "Change it",
    canConfirm: true,
    trayItems: [],
    suggestedDish: "",
    options: [],
    resolvedAction: action
  };
}

function buildDeleteCopy(action, appContext = null, selectedDeleteMealIds = null) {
  if (!action) {
    return { kind: "missing", canDelete: false, title: "Delete this?", items: [], copy: "", cta: "Delete", mealIds: [] };
  }
  const args = action.args || {};
  const meta = action.preview || {};

  if (action.type === "delete_meal") {
    return buildDeletePreview({
      action,
      meals: appContext?.meals || [],
      todayKey: appContext?.todayKey || "",
      activeMealType: appContext?.activeMealType || null,
      selectedMealIds: selectedDeleteMealIds
    });
  }

  if (action.type === "delete_favourite") {
    const name = args.name || meta.name || "this favourite";
    return {
      kind: "single",
      canDelete: true,
      mealIds: [],
      title: `Delete ${name}?`,
      items: Array.isArray(meta.items) ? meta.items : [],
      copy: meta.copy || "Meals you already logged stay untouched.",
      cta: "Delete favourite"
    };
  }

  if (action.type === "clear_day") {
    const dayLabel = args.day === "yesterday" ? "yesterday" : "today";
    return {
      kind: "single",
      canDelete: true,
      mealIds: [],
      title: `Clear all meals for ${dayLabel}?`,
      items: Array.isArray(meta.items) ? meta.items : [],
      copy: meta.copy || `Every logged meal for ${dayLabel} will be removed.`,
      cta: `Clear ${dayLabel}`
    };
  }

  return {
    kind: "single",
    canDelete: true,
    mealIds: [],
    title: meta.title || "Delete this?",
    items: Array.isArray(meta.items) ? meta.items : [],
    copy: meta.copy || "This cannot be undone.",
    cta: meta.cta || "Delete"
  };
}

function buildPrivateCopy(privateChange, isSignedIn = false) {
  const first = Array.isArray(privateChange?.actions) ? privateChange.actions[0] : null;
  if (!first) {
    return {
      title: "Keep this on your phone?",
      copy: isSignedIn
        ? "This never goes to Gemini. A copy is in your private backup."
        : "This stays on this phone and never goes to Gemini.",
      note: formatPrivateInterceptNote(isSignedIn, false),
      cta: "Save",
      outOfRange: false
    };
  }

  if (first.type === "add_allergy") {
    const lower = String(first.label || first.value || "").toLowerCase();
    const dishesLabel = formatAllergenDishesLabel(first.value || first.label);
    return {
      title: `Add ${lower} to your allergies?`,
      copy: `${dishesLabel} will be left out of your plans.`,
      note: formatPrivateInterceptNote(isSignedIn, true),
      cta: `Add ${lower}`,
      outOfRange: false
    };
  }

  if (first.type === "remove_allergy") {
    const lower = String(first.label || first.value || "").toLowerCase();
    const dishesLabel = formatAllergenDishesLabel(first.value || first.label);
    return {
      title: `Remove ${lower} from your allergies?`,
      copy: `${dishesLabel} can appear in your plans again.`,
      note: formatPrivateInterceptNote(isSignedIn, true),
      cta: `Remove ${lower}`,
      outOfRange: false
    };
  }

  if (first.type === "set_weight") {
    return {
      title: first.outOfRange ? "Weight looks out of range" : `Save weight as ${first.label}?`,
      copy: first.outOfRange
        ? `Enter a weight between 25 and ${formatNumberUnit(250, "kg")} on the You page.`
        : "Your daily estimates will update on this phone.",
      note: formatPrivateInterceptNote(isSignedIn, false),
      cta: first.outOfRange ? "Open You" : "Save weight",
      outOfRange: Boolean(first.outOfRange)
    };
  }

  if (first.type === "set_height") {
    return {
      title: first.outOfRange ? "Height looks out of range" : `Save height as ${first.label}?`,
      copy: first.outOfRange
        ? `Enter a height between 100 and ${formatNumberUnit(250, "cm")} on the You page.`
        : "Your daily estimates will update on this phone.",
      note: formatPrivateInterceptNote(isSignedIn, false),
      cta: first.outOfRange ? "Open You" : "Save height",
      outOfRange: Boolean(first.outOfRange)
    };
  }

  if (first.type === "set_age") {
    return {
      title: first.outOfRange ? "Age must be 18 or older" : `Save age as ${first.value}?`,
      copy: first.outOfRange
        ? "Plate Copilot is only for adults aged 18 and older."
        : "Your daily estimates will update on this phone.",
      note: formatPrivateInterceptNote(isSignedIn, false),
      cta: first.outOfRange ? "Okay" : "Save age",
      outOfRange: Boolean(first.outOfRange)
    };
  }

  return {
    title: "Save this on your phone?",
    copy: privateChange.summary || (isSignedIn
      ? "Your details never go to Gemini. A copy is in your private backup."
      : "Your details stay on this phone and never go to Gemini."),
    note: formatPrivateInterceptNote(isSignedIn, false),
    cta: "Save",
    outOfRange: false
  };
}

function PartialSummaryBlock({ partialSummary }) {
  if (!partialSummary || !partialSummary.hasPartialFailure) return null;
  const doneList = Array.isArray(partialSummary.done) ? partialSummary.done : [];
  const notDoneList = Array.isArray(partialSummary.notDone) ? partialSummary.notDone : [];
  return (
    <div className="pc-agent-pending-block" role="status">
      {doneList.length > 0 ? (
        <p className="pc-agent-copy pc-agent-copy--logged">
          Done: {doneList.join("; ")}.
        </p>
      ) : null}
      {notDoneList.length > 0 ? (
        <p className="pc-agent-muted">
          Not done: {notDoneList.join("; ")}.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Full-screen storyboard agent flow covering all 9 screens:
 * Ask, Listening, Logged, Advice, Change, Delete, Which, Private, CantDo.
 */
export function AgentFlow({
  mode = "ask",
  initialText = "",
  transcript = "",
  suggestions = null,
  menuDay = null,
  resultData = null,
  isBusy = false,
  isOffline = false,
  isSignedIn = false,
  workingSteps = [],
  onCancel,
  onClose,
  onSubmitText,
  onSubmitAudio,
  onConfirmAction,
  onDeclineAction,
  onUndoAction,
  onPickClarifyOption,
  onOpenPage,
  onOpenTray,
  onOpenCamera,
  onOpenAsk,
  onStartListening,
  onFixDish,
  onRetry,
  onStopListening,
  appContext = null
}) {
  const [draft, setDraft] = useState(initialText);
  const [selectedDeleteMealIds, setSelectedDeleteMealIds] = useState(null);
  const [swapOverrides, setSwapOverrides] = useState(null);

  useEffect(() => {
    setDraft(initialText || "");
  }, [initialText]);

  const pendingActionId = resultData?.pendingAction?.id || "";
  useEffect(() => {
    setSelectedDeleteMealIds(null);
    setSwapOverrides(null);
  }, [mode, pendingActionId]);

  const quote = transcript || initialText || resultData?.transcript || "";
  const safeSuggestions = Array.isArray(suggestions)
    ? suggestions.slice(0, 5)
    : buildTimeAwareSuggestions(menuDay, new Date()).slice(0, 5);

  function handleSend(submitted) {
    const trimmed = String(submitted !== undefined ? submitted : draft || "").trim();
    if (!trimmed || isBusy) return;
    onSubmitText?.(trimmed);
  }

  function handleIdleBarOpen() {
    if (typeof onOpenAsk === "function") {
      onOpenAsk();
    } else {
      onSubmitText?.("");
    }
  }

  /* ── WORKING ON IT (live multi-step loop progress + Cancel) ─────────── */
  const safeSteps = Array.isArray(workingSteps) && workingSteps.length > 0
    ? workingSteps
    : Array.isArray(resultData?.steps)
      ? resultData.steps
      : [];

  if (mode === "working" || (mode === "ask" && isBusy && safeSteps.length > 0)) {
    return (
      <ScreenFrame gap={22} screenKey="agent-working">
        <QuoteHeader quote={quote} onClose={onCancel || onClose} />
        <div className="pc-agent-body">
          <h1 className="pc-agent-title">Working on it</h1>
          <div className="pc-agent-steps" aria-live="polite">
            {safeSteps.length > 0 ? (
              safeSteps.map((step, idx) => (
                <p
                  key={`${step}-${idx}`}
                  className={`pc-agent-step-row${idx === safeSteps.length - 1 ? " pc-agent-step-row--active" : ""}`}
                >
                  {step}
                </p>
              ))
            ) : (
              <p className="pc-agent-step-row pc-agent-step-row--active">Reading your request{"\u2026"}</p>
            )}
          </div>
          <div className="pc-agent-spacer" />
          <ButtonRow>
            <Button variant="secondary" onClick={onCancel || onClose}>
              Cancel
            </Button>
          </ButtonRow>
        </div>
        <Disclaimer />
      </ScreenFrame>
    );
  }

  /* ── 1. ASK ─────────────────────────────────────────────────────────── */
  if (mode === "ask") {
    return (
      <ScreenFrame gap={22} screenKey={`agent-${mode}`}>
        <TopBar onBack={onClose} backLabel="Back" title="Say it your way" />
        <div className="pc-agent-body">
          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} />
          <div className="pc-agent-list-plain">
            {safeSuggestions.map((item) => {
              const label = typeof item === "string" ? item : item?.text || "";
              if (!label) return null;
              return (
                <button
                  key={label}
                  type="button"
                  className="pc-agent-choice-row"
                  disabled={isBusy}
                  onClick={() => onSubmitText?.(label)}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="pc-agent-muted">
            Hindi, English or both. These change with the time of day.
          </p>
          <div className="pc-agent-spacer" />
        </div>
        <CommandBar
          mode="input"
          value={draft}
          placeholder="Say or type anything"
          onChange={setDraft}
          onSubmit={handleSend}
          busy={isBusy}
          busyLabel="Reading…"
          disabled={isBusy}
        />
      </ScreenFrame>
    );
  }

  /* ── 2. LISTENING ───────────────────────────────────────────────────── */
  if (mode === "listening") {
    const words = String(transcript || "").trim();
    const parts = words ? words.split(/\s+/) : [];
    const tail = parts.length > 1 ? parts.pop() : "";
    const head = parts.join(" ");

    return (
      <ScreenFrame gap={22} screenKey={`agent-${mode}`}>
        <TopBar onBack={onClose} backLabel="Back" title="Listening" />
        <div className="pc-agent-body">
          <div className="pc-agent-spacer" />
          <p className="pc-agent-listening-text" aria-live="polite">
            {words ? (
              <>
                {head ? `${head} ` : ""}
                <span className="pc-agent-listening-tail">{tail || words}…</span>
              </>
            ) : (
              <span className="pc-agent-listening-tail">Listening…</span>
            )}
          </p>
          <div className="pc-agent-spacer" />
          <div
            className={`pc-agent-waveform${!isBusy ? " pc-agent-waveform--active" : ""}`}
            aria-hidden="true"
          >
            {WAVE_HEIGHTS.map((h, i) => (
              <span key={i} className="pc-agent-wave-bar" style={{ height: `${h}px` }} />
            ))}
          </div>
          <ButtonRow>
            <Button
              variant="primary"
              disabled={isBusy}
              onClick={() => {
                if (typeof onStopListening === "function") {
                  onStopListening();
                } else if (typeof onSubmitAudio === "function") {
                  onSubmitAudio(null);
                }
              }}
            >
              Done
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
          </ButtonRow>
          <p className="pc-agent-muted">{VOICE_PRIVACY_NOTICE}</p>
        </div>
        <Disclaimer />
      </ScreenFrame>
    );
  }

  /* ── 3. LOGGED (ONLY when a meal was genuinely saved or edited) ──────── */
  if (mode === "logged") {
    const doneActions = Array.isArray(resultData?.doneActions) ? resultData.doneActions : [];
    const primaryDone =
      doneActions.find((d) => d?.result?.showLogged === true && Array.isArray(d?.result?.meal?.items) && d.result.meal.items.length > 0) ||
      null;
    const meal = primaryDone?.result?.meal || null;
    const items = Array.isArray(meal?.items) ? meal.items : [];
    const mealType = meal?.mealType || null;
    const totals = primaryDone?.result?.totals || null;
    const changes = Array.isArray(primaryDone?.result?.changes) ? primaryDone.result.changes : [];
    const pendingAction = resultData?.pendingAction || null;
    const undoToken = primaryDone?.undoToken || resultData?.undoToken || null;

    // Never render a fake Logged screen with no real meal items
    if (!primaryDone || items.length === 0) {
      const fallbackHeading =
        doneActions[0]?.result?.heading ||
        resultData?.error ||
        "Nothing logged.";
      const fallbackCopy =
        doneActions[0]?.result?.message ||
        doneActions[0]?.result?.reason ||
        "No meal was saved or changed.";
      return (
        <ScreenFrame gap={22} screenKey="agent-logged-empty">
          <QuoteHeader quote={quote} onClose={onClose} />
          <div className="pc-agent-body">
            <h1 className="pc-agent-title">{fallbackHeading}</h1>
            <p className="pc-agent-copy">{fallbackCopy}</p>
            <div className="pc-agent-spacer" />
            <ButtonRow>
              <Button variant="secondary" onClick={onClose}>
                Back
              </Button>
            </ButtonRow>
          </div>
          <CommandBar
            mode="idle"
            placeholder="Say or type anything"
            onOpenAsk={handleIdleBarOpen}
            onMic={onStartListening}
            onCamera={onOpenCamera}
            busy={isBusy}
          />
        </ScreenFrame>
      );
    }

    const heading = primaryDone.result.title
      ? primaryDone.result.title
      : mealType
        ? `${getMealLabel(mealType)} logged`
        : "Meal logged";

    const pendingCopy =
      pendingAction?.tier === "delete"
        ? buildDeleteCopy(pendingAction, appContext, selectedDeleteMealIds)
        : pendingAction?.tier === "confirm"
          ? buildChangeCopy(pendingAction, appContext, swapOverrides)
          : null;

    return (
      <ScreenFrame gap={22} screenKey={`agent-${mode}`}>
        <QuoteHeader quote={quote} onClose={onClose} />
        <div className="pc-agent-body pc-agent-body--tight">
          <div className="pc-agent-tray-slot">
            <TrayView
              items={items}
              animationTrigger={primaryDone.result.edited ? "swap" : "log"}
              height="100%"
              width="100%"
              onTapTray={onOpenTray}
            />
          </div>

          <h1 className="pc-agent-title pc-agent-title--logged">{heading}</h1>

          {changes.length > 0 ? (
            <div className="pc-agent-list-plain">
              {changes.map((chg, idx) => (
                <div key={`${chg.item}-${idx}`} className="pc-agent-swap-diff">
                  <span className="pc-agent-logged-name">{chg.item}</span>
                  <span className="pc-agent-swap-old">{chg.oldAmount}</span>
                  <span className="pc-agent-swap-arrow" aria-hidden="true">{"\u2192"}</span>
                  <span className="pc-agent-swap-new"><Marker>{chg.newAmount}</Marker></span>
                </div>
              ))}
            </div>
          ) : null}

          <div className="pc-agent-list-plain">
            {items.map((item, idx) => (
              <button
                key={`${getDisplayDishName(item)}-${idx}`}
                type="button"
                className="pc-agent-logged-row"
                onClick={() => onFixDish?.(item, meal, idx)}
              >
                <span className="pc-agent-logged-name">{getDisplayDishName(item)}</span>
                <span className="pc-agent-logged-qty">{getSafePortion(item)}</span>
              </button>
            ))}
          </div>

          {totals && typeof totals.kcal === "number" ? (
            <p className="pc-agent-copy pc-agent-copy--logged">
              {formatNumberUnit(formatNumber(totals.kcal), "kcal")} and {formatNumberUnit(Math.round(totals.protein || 0), "g")} protein.
            </p>
          ) : primaryDone?.result?.message ? (
            <p className="pc-agent-copy pc-agent-copy--logged">{primaryDone.result.message}</p>
          ) : null}

          {doneActions.length > 1 ? (
            <p className="pc-agent-muted">
              {doneActions
                .slice(1)
                .map((d) => d.result?.message || `Done: ${d.action.type.replace(/_/g, " ")}`)
                .join(" ")}
            </p>
          ) : null}

          {pendingAction && pendingCopy ? (
            <div className="pc-agent-pending-block">
              <p className="pc-agent-pending-title">{pendingCopy.title}</p>
              {pendingCopy.copy ? <p className="pc-agent-muted">{pendingCopy.copy}</p> : null}
              {pendingCopy.cta ? (
                <ButtonRow>
                  <Button
                    variant={pendingAction.tier === "delete" ? "danger" : "primary"}
                    disabled={isBusy}
                    onClick={() =>
                      onConfirmAction?.(
                        pendingAction.tier === "delete" && Array.isArray(pendingCopy.mealIds) && pendingCopy.mealIds.length > 0
                          ? {
                              ...pendingAction,
                              mealIds: pendingCopy.mealIds,
                              args: { ...pendingAction.args, mealId: pendingCopy.mealIds[0], mealIds: pendingCopy.mealIds }
                            }
                          : pendingCopy.resolvedAction || pendingAction
                      )
                    }
                  >
                    {pendingCopy.cta}
                  </Button>
                  <Button variant="secondary" onClick={() => onDeclineAction?.(pendingAction)}>
                    {pendingAction.tier === "delete" ? "Keep it" : "Leave it"}
                  </Button>
                </ButtonRow>
              ) : null}
            </div>
          ) : null}

          <PartialSummaryBlock partialSummary={resultData?.partialSummary} />

          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} />

          <div className="pc-agent-spacer" />

          {!pendingAction ? (
            <ButtonRow>
              <Button variant="primary" onClick={onClose}>
                Good
              </Button>
              <Button
                variant="secondary"
                onClick={() => onUndoAction?.(undoToken)}
                disabled={!undoToken && typeof onUndoAction !== "function"}
              >
                Undo
              </Button>
            </ButtonRow>
          ) : undoToken ? (
            <Button variant="text" onClick={() => onUndoAction?.(undoToken)}>
              Undo {mealType ? getMealLabel(mealType).toLowerCase() : "log"}
            </Button>
          ) : null}
        </div>
        <CommandBar
          mode="idle"
          placeholder="Change something?"
          onOpenAsk={handleIdleBarOpen}
          onMic={onStartListening}
          onCamera={onOpenCamera}
          busy={isBusy}
        />
      </ScreenFrame>
    );
  }

  /* ── 4. ADVICE (all numbers from plain code) ────────────────────────── */
  if (mode === "advice") {
    const answer = resultData?.answerData || {};
    const sections = Array.isArray(answer.sections) ? answer.sections : [];

    return (
      <ScreenFrame gap={22} screenKey={`agent-${mode}`}>
        <QuoteHeader quote={quote} onClose={onClose} />
        <div className="pc-agent-body">
          <h1 className="pc-agent-title">{answer.heading || "Here\u2019s what fits today."}</h1>

          {sections.map((section, sIdx) => (
            <React.Fragment key={`${section.title}-${sIdx}`}>
              {section.title ? (
                <h2 className="pc-agent-section-label">{section.title}</h2>
              ) : null}
              <div className="pc-agent-list-gap4">
                {(section.items || []).map((row, rIdx) => (
                  <div key={`${row.name}-${rIdx}`} className="pc-agent-advice-row">
                    <span className="pc-agent-advice-name">
                      {row.marked ? <Marker>{row.name}</Marker> : row.name}
                    </span>
                    {row.right ? (
                      <span
                        className={`pc-agent-advice-qty${row.muted ? " pc-agent-advice-qty--muted" : ""}`}
                      >
                        {row.right}
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            </React.Fragment>
          ))}

          {answer.copy ? <p className="pc-agent-copy pc-agent-copy--logged">{answer.copy}</p> : null}
          {answer.isEstimate ? <p className="pc-agent-muted">Estimate only.</p> : null}
          <PartialSummaryBlock partialSummary={resultData?.partialSummary} />

          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} />

          <div className="pc-agent-spacer" />

          {answer.primaryButton || answer.secondaryButton ? (
            <ButtonRow>
              {answer.primaryButton ? (
                <Button
                  variant="primary"
                  disabled={isBusy}
                  onClick={() => {
                    const act = answer.primaryButton.actionType;
                    if (act === "open_you") onOpenPage?.("you");
                    else if (act === "open_menu") onOpenPage?.("menu");
                    else if (act === "open_week") onOpenPage?.("week");
                    else if (act === "open_sources") onOpenPage?.("sources");
                    else if (act === "use_plan") onConfirmAction?.(resultData?.pendingAction || { type: "use_plan", answer });
                    else onClose?.();
                  }}
                >
                  {answer.primaryButton.label}
                </Button>
              ) : null}
              {answer.secondaryButton ? (
                <Button variant="secondary" onClick={onClose}>
                  {answer.secondaryButton.label}
                </Button>
              ) : null}
            </ButtonRow>
          ) : null}
        </div>
        <CommandBar
          mode="idle"
          placeholder="Ask something else"
          onOpenAsk={handleIdleBarOpen}
          onMic={onStartListening}
          onCamera={onOpenCamera}
          busy={isBusy}
        />
      </ScreenFrame>
    );
  }

  /* ── 5. CHANGE (confirm tier — single or batched confirmation) ──────── */
  if (mode === "change") {
    const batchActions = Array.isArray(resultData?.batchActions) ? resultData.batchActions.filter(Boolean) : [];
    if (batchActions.length > 1) {
      const batchPreview = buildBatchChangePreview(batchActions, appContext || {});
      return (
        <ScreenFrame gap={22} screenKey="agent-change-batch">
          <QuoteHeader quote={quote} onClose={onClose} />
          <div className="pc-agent-body">
            <h1 className="pc-agent-title pc-agent-title--change">{batchPreview.title}</h1>
            <div className="pc-agent-list-plain">
              {batchPreview.items.map((item, idx) => (
                <div key={`${item.id}-${idx}`} className="pc-agent-batch-row">
                  <span className="pc-agent-logged-name">{item.title}</span>
                  {item.detail ? <span className="pc-agent-muted">{item.detail}</span> : null}
                </div>
              ))}
            </div>
            <p className="pc-agent-copy">{batchPreview.copy}</p>
            <PartialSummaryBlock partialSummary={resultData?.partialSummary} />
            <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} />
            <div className="pc-agent-spacer" />
            <ButtonRow>
              {batchPreview.canConfirm ? (
                <Button
                  variant="primary"
                  disabled={isBusy}
                  onClick={() => onConfirmAction?.({ type: "batch_confirm", actions: batchActions })}
                >
                  {batchPreview.cta}
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => onDeclineAction?.(batchActions[0])}>
                Leave it
              </Button>
            </ButtonRow>
          </div>
          <CommandBar
            mode="idle"
            placeholder="Say or type anything"
            onOpenAsk={handleIdleBarOpen}
            onMic={onStartListening}
            onCamera={onOpenCamera}
            busy={isBusy}
          />
        </ScreenFrame>
      );
    }

    const action = resultData?.pendingAction || null;
    const info = buildChangeCopy(action, appContext, swapOverrides);
    const previewItems = Array.isArray(info.trayItems) && info.trayItems.length > 0
      ? info.trayItems
      : Array.isArray(action?.preview?.trayItems)
        ? action.preview.trayItems
        : [];
    const missingOptions = Array.isArray(info.options) ? info.options : [];
    const confirmTarget = info.resolvedAction || action;

    return (
      <ScreenFrame gap={22} screenKey={`agent-${mode}`}>
        <QuoteHeader quote={quote} onClose={onClose} />
        <div className="pc-agent-body">
          {previewItems.length > 0 && info.canConfirm ? (
            <div className="pc-agent-tray-slot">
              <TrayView
                items={previewItems}
                suggestedDish={info.suggestedDish || info.newLabel || undefined}
                animationTrigger="swap"
                height="100%"
                width="100%"
                onTapTray={onOpenTray}
              />
            </div>
          ) : null}

          <h1 className="pc-agent-title pc-agent-title--change">{info.title}</h1>

          {info.oldLabel || info.newLabel ? (
            <div className="pc-agent-swap-diff">
              {info.oldLabel ? (
                <span className={info.showArrow ? "pc-agent-change-old" : "pc-agent-swap-old"}>
                  {info.oldLabel}
                </span>
              ) : null}
              {info.showArrow ? (
                <span className="pc-agent-swap-arrow" aria-hidden="true">{"\u2192"}</span>
              ) : null}
              {info.newLabel ? (
                <span className="pc-agent-swap-new">
                  {info.showArrow ? info.newLabel : <Marker>{info.newLabel}</Marker>}
                </span>
              ) : null}
            </div>
          ) : null}

          <p className="pc-agent-copy">{info.copy}</p>

          {missingOptions.length > 0 ? (
            <div className="pc-agent-list-plain">
              {missingOptions.map((opt) => (
                <button
                  key={`${opt.field}-${opt.mealType || ""}-${opt.dish || ""}`}
                  type="button"
                  className="pc-agent-choice-row"
                  disabled={isBusy}
                  onClick={() =>
                    setSwapOverrides((prev) => ({
                      ...(prev || {}),
                      [opt.field]: opt.field === "mealType" ? opt.mealType : opt.dish,
                      ...(opt.field === "fromDish" && opt.mealType ? { mealType: opt.mealType } : {})
                    }))
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
          ) : null}

          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} />

          <div className="pc-agent-spacer" />

          <ButtonRow>
            {info.canConfirm && info.cta ? (
              <Button
                variant="primary"
                disabled={isBusy || !confirmTarget}
                onClick={() => onConfirmAction?.(confirmTarget)}
              >
                {info.cta}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => onDeclineAction?.(action)}>
              Leave it
            </Button>
          </ButtonRow>
        </div>
        <CommandBar
          mode="idle"
          placeholder="Say or type anything"
          onOpenAsk={handleIdleBarOpen}
          onMic={onStartListening}
          onCamera={onOpenCamera}
          busy={isBusy}
        />
      </ScreenFrame>
    );
  }

  /* ── 6. DELETE (destructive tier — red #A92A1E + multi-meal disambig) ── */
  if (mode === "delete") {
    const action = resultData?.pendingAction || null;
    const info = buildDeleteCopy(action, appContext, selectedDeleteMealIds);
    const confirmActionPayload =
      Array.isArray(info.mealIds) && info.mealIds.length > 0 && action
        ? {
            ...action,
            mealIds: info.mealIds,
            args: {
              ...(action.args || {}),
              mealId: info.mealIds[0],
              mealIds: info.mealIds
            }
          }
        : action;

    return (
      <ScreenFrame gap={22} screenKey={`agent-${mode}`}>
        <QuoteHeader quote={quote} onClose={onClose} />
        <div className="pc-agent-body">
          <h1 className="pc-agent-title">{info.title}</h1>

          {info.kind === "disambiguate" ? (
            <>
              <div className="pc-agent-list-plain">
                {(info.options || []).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="pc-agent-choice-row"
                    disabled={isBusy}
                    onClick={() => setSelectedDeleteMealIds(opt.mealIds)}
                  >
                    {opt.label}
                  </button>
                ))}
                {info.bothOption ? (
                  <button
                    key={info.bothOption.id}
                    type="button"
                    className="pc-agent-choice-row pc-agent-choice-row--both"
                    disabled={isBusy}
                    onClick={() => setSelectedDeleteMealIds(info.bothOption.mealIds)}
                  >
                    {info.bothOption.label}
                  </button>
                ) : null}
              </div>
              {info.note ? <p className="pc-agent-muted">{info.note}</p> : null}
            </>
          ) : (
            <>
              {info.items.length > 0 ? (
                <div className="pc-agent-list-gap4">
                  {info.items.map((item, idx) => (
                    <div key={`${getDisplayDishName(item)}-${idx}`} className="pc-agent-delete-row">
                      <span className="pc-agent-delete-name">{getDisplayDishName(item)}</span>
                      <span className="pc-agent-delete-qty">{getSafePortion(item)}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              <p className="pc-agent-copy">{info.copy}</p>
            </>
          )}

          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} />

          <div className="pc-agent-spacer" />

          <ButtonRow>
            {info.canDelete && info.cta ? (
              <Button
                variant="danger"
                disabled={isBusy || !confirmActionPayload}
                onClick={() => onConfirmAction?.(confirmActionPayload)}
              >
                {info.cta}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => onDeclineAction?.(action)}>
              {info.canDelete ? "Keep it" : "Cancel"}
            </Button>
          </ButtonRow>
        </div>
        <CommandBar
          mode="idle"
          placeholder="Say or type anything"
          onOpenAsk={handleIdleBarOpen}
          onMic={onStartListening}
          onCamera={onOpenCamera}
          busy={isBusy}
        />
      </ScreenFrame>
    );
  }

  /* ── 7. WHICH (clarification) ───────────────────────────────────────── */
  if (mode === "which") {
    const clarify = resultData?.clarify || {};
    const options = Array.isArray(clarify.options) ? clarify.options : [];

    return (
      <ScreenFrame gap={22} screenKey={`agent-${mode}`}>
        <QuoteHeader quote={quote} onClose={onClose} />
        <div className="pc-agent-body">
          <h1 className="pc-agent-title">{clarify.question || "Which one?"}</h1>

          <div className="pc-agent-list-plain">
            {options.map((opt) => {
              const label = typeof opt === "string" ? opt : opt?.label || "";
              if (!label) return null;
              return (
                <button
                  key={label}
                  type="button"
                  className="pc-agent-choice-row"
                  disabled={isBusy}
                  onClick={() => onPickClarifyOption?.(opt)}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {clarify.note ? <p className="pc-agent-muted">{clarify.note}</p> : null}

          <div className="pc-agent-spacer" />

          <ButtonRow>
            <Button variant="secondary" onClick={onClose}>
              Neither
            </Button>
          </ButtonRow>
        </div>
        <CommandBar
          mode="idle"
          placeholder="Say or type anything"
          onOpenAsk={handleIdleBarOpen}
          onMic={onStartListening}
          onCamera={onOpenCamera}
          busy={isBusy}
        />
      </ScreenFrame>
    );
  }

  /* ── 8. PRIVATE (local-only, never sent to Gemini) ──────────────────── */
  if (mode === "private") {
    const privateChange = resultData?.privateChange || null;
    const info = buildPrivateCopy(privateChange, isSignedIn);
    const localAction = privateChange?.actions?.[0]
      ? {
          id: `priv-${privateChange.actions[0].type}-${privateChange.actions[0].value}`,
          type: privateChange.actions[0].type,
          tier: "confirm",
          source: "local_privacy",
          value: privateChange.actions[0].value,
          label: privateChange.actions[0].label,
          args: privateChange.actions[0]
        }
      : null;

    return (
      <ScreenFrame gap={22} screenKey={`agent-${mode}`}>
        <QuoteHeader quote={quote} onClose={onClose} />
        <div className="pc-agent-body">
          <h1 className="pc-agent-title">{info.title}</h1>
          <p className="pc-agent-copy">{info.copy}</p>
          <p className="pc-agent-muted">{info.note}</p>
          <div className="pc-agent-spacer" />
          <ButtonRow>
            <Button
              variant="primary"
              disabled={isBusy}
              onClick={() => {
                if (info.outOfRange) {
                  if (localAction?.type === "set_age") onClose?.();
                  else onOpenPage?.("you");
                } else {
                  onConfirmAction?.(localAction);
                }
              }}
            >
              {info.cta}
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
          </ButtonRow>
        </div>
        <CommandBar
          mode="idle"
          placeholder="Say or type anything"
          onOpenAsk={handleIdleBarOpen}
          onMic={onStartListening}
          onCamera={onOpenCamera}
          busy={isBusy}
        />
      </ScreenFrame>
    );
  }

  /* ── 9. CANTDO (hardcoded plain-English template + nearest tap) ─────── */
  const canteenItems = Array.isArray(appContext?.canteenItems)
    ? appContext.canteenItems
    : Array.isArray(appContext?.canteen?.items)
      ? appContext.canteen.items
      : [];
  const activeMealBackLabel = appContext?.activeMealType
    ? `Back to ${getMealLabel(appContext.activeMealType).toLowerCase()}`
    : "Back";
  const cantDo = resolveCantDoTemplate(resultData?.cantDo, quote, {
    canteenItems,
    backLabel: resultData?.cantDo?.backLabel || activeMealBackLabel
  });
  const nearestItems = Array.isArray(cantDo.items) ? cantDo.items : [];
  const backLabel = cantDo.backLabel || "Back";

  return (
    <ScreenFrame gap={22} screenKey={`agent-${mode}`}>
      <QuoteHeader quote={quote} onClose={onClose} />
      <div className="pc-agent-body">
        <h1 className="pc-agent-title">{cantDo.heading}</h1>

        {cantDo.message ? <p className="pc-agent-copy">{cantDo.message}</p> : null}

        {nearestItems.length > 0 ? (
          <div className="pc-agent-list-gap4">
            {nearestItems.map((item, idx) => (
              <button
                key={`${item.label || item.name}-${idx}`}
                type="button"
                className="pc-agent-cantdo-row"
                onClick={() => {
                  if (item.page) onOpenPage?.(item.page);
                  else if (item.onClick) item.onClick();
                  else if (cantDo.nearest?.page) onOpenPage?.(cantDo.nearest.page);
                }}
              >
                <span
                  className={`pc-agent-cantdo-name${item.muted ? " pc-agent-cantdo-name--muted" : ""}`}
                >
                  {!item.muted ? <Marker>{item.label || item.name}</Marker> : item.label || item.name}
                </span>
                {item.right ? (
                  <span
                    className={`pc-agent-advice-qty${item.muted ? " pc-agent-advice-qty--muted" : ""}`}
                  >
                    {item.right}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        ) : null}

        <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} />

        <div className="pc-agent-spacer" />

        <ButtonRow>
          {cantDo.nearest?.label && cantDo.nearest?.page ? (
            <Button variant="primary" onClick={() => onOpenPage?.(cantDo.nearest.page)}>
              {cantDo.nearest.label}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            {backLabel}
          </Button>
        </ButtonRow>
      </div>
      <CommandBar
        mode="idle"
        placeholder="Say or type anything"
        onOpenAsk={handleIdleBarOpen}
        onMic={onStartListening}
        onCamera={onOpenCamera}
        busy={isBusy}
      />
    </ScreenFrame>
  );
}
