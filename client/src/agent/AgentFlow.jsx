import React, { useEffect, useState } from "react";
import {
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG
} from "../../../data/limits.js";
import { getMealLabel } from "../lib/dayBoundary.js";
import { formatCleanPortion } from "../lib/commandRouter.js";
import { formatAllergenDishesLabel, formatDishName, formatItemDisplayName, formatNumberUnit } from "../lib/dishFormat.js";
import { formatUserErrorMessage, isDailyLimitError } from "../lib/errorMessages.js";
import { calculateMealTotals, formatAllFourMacrosLine } from "../lib/nutrition.js";
import { formatNaturalPortion } from "../lib/portions.js";
import { TrayView } from "../tray/TrayView.jsx";
import { buildTimeAwareSuggestions } from "./suggestions.js";
import {
  Button,
  ButtonRow,
  CloseIcon,
  CommandBar,
  Disclaimer,
  FirstTapButton,
  Marker,
  ScreenFrame,
  TopBar
} from "../ui/index.js";
import { formatTrustSourceLabel } from "./answerBuilder.js";
import { resolveCantDoTemplate } from "./cantDoTemplates.js";
import { buildBatchChangePreview, buildConfirmActionPreview } from "./changePreview.js";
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
  return formatItemDisplayName(item);
}

function getSafePortion(item) {
  if (!item || typeof item !== "object") return "";
  if (typeof item.portion === "string" && item.portion.trim()) return item.portion.trim();
  const natural = formatNaturalPortion(item, { nbsp: true });
  if (natural) return natural;
  return formatCleanPortion(item);
}

const EXPLICIT_META_SOURCES = new Set([
  "from-packet",
  "open-food-facts",
  "gemini-estimate",
  "user-entry"
]);

function getItemMetaNote(item) {
  if (!item || typeof item !== "object") return "";
  const parts = [];
  if (typeof item.nutritionSource === "string" && EXPLICIT_META_SOURCES.has(item.nutritionSource)) {
    parts.push(formatTrustSourceLabel(item.nutritionSource));
  }
  if (item.allergensKnown === false) {
    parts.push("Allergens unknown");
  }
  return parts.join(" \u00B7 ");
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

function OfflineOrErrorBanner({ isOffline, error, onRetry, onOpenFoodSearch }) {
  if (!isOffline && !error) return null;
  const message = isOffline
    ? "You\u2019re offline right now. Tapping still works."
    : formatUserErrorMessage(error, "Something went slow. Tapping still works.", { isOffline });
  const dailyLimit = !isOffline && isDailyLimitError(error);
  return (
    <div className="pc-agent-pending-block" role="status">
      <p className="pc-agent-muted">{message}</p>
      {dailyLimit && typeof onOpenFoodSearch === "function" ? (
        <Button variant="primary" onClick={onOpenFoodSearch}>
          Search food
        </Button>
      ) : !isOffline && typeof onRetry === "function" ? (
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

function buildChangeCopy(action, appContext = null, swapOverrides = null) {
  return buildConfirmActionPreview(action, appContext, swapOverrides);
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
        ? `Enter a weight between ${WEIGHT_MIN_KG} and ${formatNumberUnit(WEIGHT_MAX_KG, "kg")} on the You page.`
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
        ? `Enter a height between ${HEIGHT_MIN_CM} and ${formatNumberUnit(HEIGHT_MAX_CM, "cm")} on the You page.`
        : "Your daily estimates will update on this phone.",
      note: formatPrivateInterceptNote(isSignedIn, false),
      cta: first.outOfRange ? "Open You" : "Save height",
      outOfRange: Boolean(first.outOfRange)
    };
  }

  if (first.type === "set_age") {
    const tooYoung = Number(first.value) < AGE_MIN;
    return {
      title: first.outOfRange
        ? (tooYoung ? `Age must be ${AGE_MIN} or older` : "Age looks out of range")
        : `Save age as ${first.value}?`,
      copy: first.outOfRange
        ? (tooYoung
            ? `Plate Copilot is only for adults aged ${AGE_MIN} and older.`
            : `Enter an age between ${AGE_MIN} and ${AGE_MAX}.`)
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
  onOpenFoodSearch,
  onReadMenuLink,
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
          {resultData?.cancelledMessage ? (
            <div className="pc-agent-pending-block" role="status">
              <p className="pc-agent-muted">{resultData.cancelledMessage}</p>
            </div>
          ) : null}
          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} onOpenFoodSearch={onOpenFoodSearch} />
          <div className="pc-agent-list-plain">
            {safeSuggestions.map((item) => {
              const label = typeof item === "string" ? item : item?.text || "";
              if (!label) return null;
              return (
                <FirstTapButton
                  key={label}
                  type="button"
                  className="pc-agent-choice-row"
                  disabled={isBusy}
                  onClick={() => onSubmitText?.(label)}
                >
                  {label}
                </FirstTapButton>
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
    const loggedDoneList = doneActions.filter(
      (d) => d?.result?.showLogged === true && Array.isArray(d?.result?.meal?.items) && d.result.meal.items.length > 0
    );
    const primaryDone = loggedDoneList.length > 0 ? loggedDoneList[loggedDoneList.length - 1] : null;
    const rawMeal = primaryDone?.result?.meal || null;
    // Always read the live meal AFTER all actions in the batch ran (Fault 3)
    const freshMeal =
      rawMeal?.id && Array.isArray(appContext?.meals)
        ? appContext.meals.find((m) => m && m.id === rawMeal.id) || rawMeal
        : rawMeal;
    const meal = freshMeal;
    const items = Array.isArray(meal?.items) ? meal.items : [];
    const mealType = meal?.mealType || null;
    const totals =
      items.length > 0
        ? calculateMealTotals(items)
        : primaryDone?.result?.totals || null;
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
            {items.map((item, idx) => {
              const metaNote = getItemMetaNote(item);
              return (
                <div key={`${getDisplayDishName(item)}-${idx}`} className="pc-agent-logged-row-wrap">
                  <button
                    type="button"
                    className="pc-agent-logged-row"
                    onClick={() => onFixDish?.(item, meal, idx)}
                  >
                    <span className="pc-agent-logged-name">{getDisplayDishName(item)}</span>
                    <span className="pc-agent-logged-qty">{getSafePortion(item)}</span>
                  </button>
                  {metaNote ? <p className="pc-agent-muted">{metaNote}</p> : null}
                </div>
              );
            })}
          </div>

          {totals && typeof totals.kcal === "number" ? (
            <p className="pc-agent-copy pc-agent-copy--logged">
              {formatAllFourMacrosLine(totals)}.{totals.missingMacrosNotice ? ` ${totals.missingMacrosNotice}.` : ""}
            </p>
          ) : primaryDone?.result?.message ? (
            <p className="pc-agent-copy pc-agent-copy--logged">{primaryDone.result.message}</p>
          ) : null}

          {doneActions.length > 1 ? (
            <p className="pc-agent-muted">
              {doneActions
                .filter((d) => d !== primaryDone)
                .map((d) => d.result?.message || "")
                .filter(Boolean)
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

          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} onOpenFoodSearch={onOpenFoodSearch} />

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
          {answer.isEstimate && !answer.trustLabel ? <p className="pc-agent-muted">Estimate only.</p> : null}
          <PartialSummaryBlock partialSummary={resultData?.partialSummary} />

          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} onOpenFoodSearch={onOpenFoodSearch} />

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
                    else if (act === "open_draft_add") onConfirmAction?.({ id: "advice-add-draft", type: "open_draft_check", args: answer.primaryButton.draftArgs || {} });
                    else if (act === "open_camera") onOpenCamera?.();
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
            <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} onOpenFoodSearch={onOpenFoodSearch} />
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

          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} onOpenFoodSearch={onOpenFoodSearch} />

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

          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} onOpenFoodSearch={onOpenFoodSearch} />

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
    const allowFreeText = Boolean(clarify.allowFreeText);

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
              {options.length === 0 ? "Cancel" : "Neither"}
            </Button>
          </ButtonRow>
        </div>
        {allowFreeText ? (
          <CommandBar
            mode="input"
            value={draft}
            onChange={setDraft}
            placeholder="What is it?"
            onSubmit={handleSend}
            onMic={onStartListening}
            onCamera={onOpenCamera}
            busy={isBusy}
          />
        ) : (
          <CommandBar
            mode="idle"
            placeholder="Say or type anything"
            onOpenAsk={handleIdleBarOpen}
            onMic={onStartListening}
            onCamera={onOpenCamera}
            busy={isBusy}
          />
        )}
      </ScreenFrame>
    );
  }

  /* ── 7b. CHECK (fallback for ambiguous packaged foods when host doesn't mount CheckLogScreen) ── */
  if (mode === "check") {
    const draftItems = Array.isArray(resultData?.draftItems) ? resultData.draftItems : [];
    const totals = draftItems.length > 0 ? calculateMealTotals(draftItems) : null;
    return (
      <ScreenFrame gap={22} screenKey="agent-check">
        <QuoteHeader quote={quote} onClose={onClose} />
        <div className="pc-agent-body">
          <h1 className="pc-agent-title">Check amounts</h1>
          <div className="pc-agent-list-plain">
            {draftItems.map((item, idx) => {
              const candidates = Array.isArray(item?.brandCandidates) ? item.brandCandidates.slice(0, 6) : [];
              const metaNote = getItemMetaNote(item);
              return (
                <div key={`${getDisplayDishName(item)}-${idx}`} className="pc-agent-logged-row-wrap">
                  <div className="pc-agent-logged-row">
                    <span className="pc-agent-logged-name">{getDisplayDishName(item)}</span>
                    <span className="pc-agent-logged-qty">{getSafePortion(item)}</span>
                  </div>
                  {metaNote ? <p className="pc-agent-muted">{metaNote}</p> : null}
                  {item?.needsBrandChoice && candidates.length > 0 ? (
                    <div className="pc-agent-muted">
                      <span>Which ones? </span>
                      {candidates.map((cand) => (
                        <button
                          key={cand.id || cand.displayName || cand.name}
                          type="button"
                          className="pc-agent-choice-row"
                          onClick={() => onPickClarifyOption?.({ itemIndex: idx, product: cand, label: cand.displayName || cand.name })}
                        >
                          {cand.displayName || cand.name}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          {totals ? (
            <p className="pc-agent-copy">
              {formatAllFourMacrosLine(totals)}.{totals.missingMacrosNotice ? ` ${totals.missingMacrosNotice}.` : ""}
            </p>
          ) : null}
          <div className="pc-agent-spacer" />
          <ButtonRow>
            <Button
              variant="primary"
              disabled={isBusy || draftItems.length === 0}
              onClick={() => onConfirmAction?.({ type: "log_meal", items: draftItems, mealType: resultData?.mealType || null })}
            >
              Log
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
          </ButtonRow>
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

  /* ── 7c. MENU LINK (never send pasted links to Gemini as a command) ─── */
  if (mode === "menu_link") {
    const linkInfo = resultData?.menuLink || {};
    const host = linkInfo.host || "this site";
    const targetUrl = linkInfo.url || "";
    return (
      <ScreenFrame gap={22} screenKey="agent-menu-link">
        <QuoteHeader quote={quote} onClose={onClose} />
        <div className="pc-agent-body">
          <h1 className="pc-agent-title">Read the menu from {host}?</h1>
          <div className="pc-agent-spacer" />
          <ButtonRow>
            <Button
              variant="primary"
              disabled={!targetUrl}
              onClick={() => onReadMenuLink?.(targetUrl)}
            >
              Read the menu
            </Button>
            <Button variant="secondary" onClick={onClose}>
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
