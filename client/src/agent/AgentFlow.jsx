import React, { useEffect, useState } from "react";
import { getMealLabel } from "../lib/dayBoundary.js";
import { formatCleanPortion } from "../lib/commandRouter.js";
import { formatNumber } from "../lib/nutrition.js";
import { TrayView } from "../tray/index.js";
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
import { VOICE_PRIVACY_NOTICE } from "./privacyGuard.js";
import "./agent.css";

const WAVE_HEIGHTS = [14, 26, 44, 60, 38, 52, 30, 46, 22, 34, 16];

function formatQuote(text) {
  const clean = String(text || "").trim();
  if (!clean) return "";
  return `\u201C${clean}\u201D`;
}

function getDisplayDishName(item) {
  return String(item?.item || item?.dish || item?.name || "").trim();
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

function buildChangeCopy(action) {
  if (!action) return { title: "Apply this change?", oldLabel: "", newLabel: "", copy: "", cta: "Change it" };
  const args = action.args || {};
  const meta = action.preview || {};

  if (action.type === "swap_dish") {
    const dayLabel = args.day === "tomorrow" ? "tomorrow\u2019s" : args.day === "yesterday" ? "yesterday\u2019s" : "today\u2019s";
    const mealLabel = args.mealType ? getMealLabel(args.mealType).toLowerCase() : "plan";
    const deltaText =
      typeof meta.proteinDeltaG === "number" && meta.proteinDeltaG !== 0
        ? meta.proteinDeltaG > 0
          ? `Protein goes up by ${Math.round(meta.proteinDeltaG)} g.`
          : `Protein goes down by ${Math.abs(Math.round(meta.proteinDeltaG))} g.`
        : "";
    return {
      title: `Change ${dayLabel} ${mealLabel}?`,
      oldLabel: meta.oldDish || args.fromDish,
      newLabel: meta.newDish || args.toDish,
      copy: meta.copy || deltaText || "One serving of each.",
      cta: "Change it"
    };
  }

  if (action.type === "plan_day") {
    const dayLabel = args.day === "tomorrow" ? "tomorrow\u2019s" : "today\u2019s";
    const slotLabel = args.mealType ? getMealLabel(args.mealType).toLowerCase() : "plan";
    const styleWord = args.style === "light" ? "lighter " : args.style === "high_protein" ? "higher-protein " : "";
    return {
      title: `Make ${dayLabel} ${slotLabel} ${styleWord ? styleWord.trim() : "updated"}?`,
      oldLabel: meta.oldLabel || "",
      newLabel: meta.newLabel || "",
      copy: meta.copy || `Plate Copilot will rebuild ${dayLabel} ${slotLabel} inside your limits.`,
      cta: "Change it"
    };
  }

  if (action.type === "add_dish_to_plan") {
    return {
      title: `Add ${args.dish} to your plan?`,
      oldLabel: "",
      newLabel: args.dish,
      copy: meta.copy || "Your meal stays inside your daily limits.",
      cta: "Change it"
    };
  }

  if (action.type === "remove_dish_from_plan") {
    return {
      title: `Remove ${args.dish} from your plan?`,
      oldLabel: args.dish,
      newLabel: "",
      copy: meta.copy || "Your meal totals will update.",
      cta: "Change it"
    };
  }

  if (action.type === "set_goal") {
    const label = args.goal || args.goalType || (args.kcal ? `${args.kcal} kcal` : args.protein ? `${args.protein} g protein` : "updated");
    return {
      title: args.goal || args.goalType ? `Switch goal to ${label}?` : `Update daily target to ${label}?`,
      oldLabel: meta.oldGoal || "",
      newLabel: label,
      copy: meta.copy || "Your daily calories and protein will be worked out again.",
      cta: "Change it"
    };
  }

  if (action.type === "set_diet") {
    const labels = { veg: "Vegetarian", egg: "Eggetarian", nonveg: "Non-vegetarian" };
    return {
      title: `Switch diet to ${labels[args.diet] || args.diet}?`,
      oldLabel: meta.oldDiet ? labels[meta.oldDiet] || meta.oldDiet : "",
      newLabel: labels[args.diet] || args.diet,
      copy: meta.copy || "Future plans will follow this diet.",
      cta: "Change it"
    };
  }

  if (action.type === "set_activity") {
    const labels = { sitting: "Mostly sitting", walking: "Walk a lot", sport: "Regular sport" };
    return {
      title: `Set activity to ${labels[args.activity] || args.activity}?`,
      oldLabel: "",
      newLabel: labels[args.activity] || args.activity,
      copy: meta.copy || "Your daily estimate will update.",
      cta: "Change it"
    };
  }

  if (action.type === "add_dislike") {
    const target = args.item || args.dish;
    return {
      title: `Avoid ${target}?`,
      oldLabel: "",
      newLabel: target,
      copy: "Dishes with this will be left out of your plans.",
      cta: "Change it"
    };
  }

  if (action.type === "remove_dislike") {
    const target = args.item || args.dish;
    return {
      title: `Allow ${target} again?`,
      oldLabel: target,
      newLabel: "",
      copy: "This can show up in your plans again.",
      cta: "Change it"
    };
  }

  if (action.type === "edit_menu_dish") {
    return {
      title: "Update this menu dish?",
      oldLabel: args.oldDish || args.fromDish,
      newLabel: args.newDish || args.toDish,
      copy: meta.copy || "Your saved mess menu will use the new name.",
      cta: "Change it"
    };
  }

  if (action.type === "rename_favourite") {
    return {
      title: "Rename this favourite?",
      oldLabel: args.oldName || args.fromName,
      newLabel: args.newName || args.toName,
      copy: "Your saved favourite meals stay the same.",
      cta: "Change it"
    };
  }

  return {
    title: meta.title || "Apply this change?",
    oldLabel: meta.oldLabel || "",
    newLabel: meta.newLabel || "",
    copy: meta.copy || "Tap to confirm.",
    cta: meta.cta || "Change it"
  };
}

function buildDeleteCopy(action) {
  if (!action) {
    return { title: "Delete this?", items: [], copy: "", cta: "Delete" };
  }
  const args = action.args || {};
  const meta = action.preview || {};

  if (action.type === "delete_meal") {
    const mealLabel = args.mealType ? getMealLabel(args.mealType).toLowerCase() : "meal";
    const items = Array.isArray(meta.items) ? meta.items : [];
    return {
      title: meta.title || `Delete this ${mealLabel}?`,
      items,
      copy:
        meta.copy ||
        `This removes your logged ${mealLabel}. Your remaining plan will be worked out again.`,
      cta: meta.cta || `Delete ${mealLabel}`
    };
  }

  if (action.type === "delete_workout") {
    const name = args.name || meta.name || "this workout";
    return {
      title: `Delete ${name}?`,
      items: Array.isArray(meta.items) ? meta.items : [],
      copy: meta.copy || "This workout log will be removed.",
      cta: "Delete workout"
    };
  }

  if (action.type === "delete_favourite") {
    const name = args.name || meta.name || "this favourite";
    return {
      title: `Delete ${name}?`,
      items: Array.isArray(meta.items) ? meta.items : [],
      copy: meta.copy || "Meals you already logged stay untouched.",
      cta: "Delete favourite"
    };
  }

  if (action.type === "delete_note") {
    return {
      title: "Delete this note?",
      items: Array.isArray(meta.items) ? meta.items : [],
      copy: meta.copy || (args.name ? `Removes \u201C${args.name}\u201D.` : "This note will be removed."),
      cta: "Delete note"
    };
  }

  if (action.type === "clear_day") {
    const dayLabel = args.day === "yesterday" ? "yesterday" : "today";
    return {
      title: `Clear all meals for ${dayLabel}?`,
      items: Array.isArray(meta.items) ? meta.items : [],
      copy: meta.copy || `Every logged meal for ${dayLabel} will be removed.`,
      cta: `Clear ${dayLabel}`
    };
  }

  return {
    title: meta.title || "Delete this?",
    items: Array.isArray(meta.items) ? meta.items : [],
    copy: meta.copy || "This cannot be undone.",
    cta: meta.cta || "Delete"
  };
}

function buildPrivateCopy(privateChange) {
  const first = Array.isArray(privateChange?.actions) ? privateChange.actions[0] : null;
  if (!first) {
    return {
      title: "Keep this on your phone?",
      copy: "This stays on your phone and wasn\u2019t sent to Gemini.",
      note: "Plate Copilot spotted this on your phone, so it wasn\u2019t sent to Gemini.",
      cta: "Save",
      outOfRange: false
    };
  }

  if (first.type === "add_allergy") {
    const lower = String(first.label || first.value || "").toLowerCase();
    return {
      title: `Add ${lower} to your allergies?`,
      copy: `${first.label || first.value} dishes will be left out of your plans.`,
      note: "Plate Copilot spotted this on your phone, so it wasn\u2019t sent to Gemini. A mess menu may not list every ingredient, so check with the mess staff.",
      cta: `Add ${lower}`,
      outOfRange: false
    };
  }

  if (first.type === "remove_allergy") {
    const lower = String(first.label || first.value || "").toLowerCase();
    return {
      title: `Remove ${lower} from your allergies?`,
      copy: `${first.label || first.value} dishes can appear in your plans again.`,
      note: "Plate Copilot spotted this on your phone, so it wasn\u2019t sent to Gemini. A mess menu may not list every ingredient, so check with the mess staff.",
      cta: `Remove ${lower}`,
      outOfRange: false
    };
  }

  if (first.type === "set_weight") {
    return {
      title: first.outOfRange ? "Weight looks out of range" : `Save weight as ${first.label}?`,
      copy: first.outOfRange
        ? "Enter a weight between 25 and 250 kg on the You page."
        : "Your daily estimates will update on this phone.",
      note: "Plate Copilot spotted this on your phone, so it wasn\u2019t sent to Gemini.",
      cta: first.outOfRange ? "Open You" : "Save weight",
      outOfRange: Boolean(first.outOfRange)
    };
  }

  if (first.type === "set_height") {
    return {
      title: first.outOfRange ? "Height looks out of range" : `Save height as ${first.label}?`,
      copy: first.outOfRange
        ? "Enter a height between 100 and 250 cm on the You page."
        : "Your daily estimates will update on this phone.",
      note: "Plate Copilot spotted this on your phone, so it wasn\u2019t sent to Gemini.",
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
      note: "Plate Copilot spotted this on your phone, so it wasn\u2019t sent to Gemini.",
      cta: first.outOfRange ? "Okay" : "Save age",
      outOfRange: Boolean(first.outOfRange)
    };
  }

  return {
    title: "Save this on your phone?",
    copy: privateChange.summary || "Your details stay on this phone.",
    note: "Plate Copilot spotted this on your phone, so it wasn\u2019t sent to Gemini.",
    cta: "Save",
    outOfRange: false
  };
}

/**
 * Full-screen storyboard agent flow covering all 9 screens:
 * Ask, Listening, Logged, Advice, Change, Delete, Which, Private, CantDo.
 */
export function AgentFlow({
  mode = "ask",
  initialText = "",
  transcript = "",
  suggestions = [],
  resultData = null,
  isBusy = false,
  isOffline = false,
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
  onStopListening
}) {
  const [draft, setDraft] = useState(initialText);

  useEffect(() => {
    setDraft(initialText || "");
  }, [initialText]);

  const quote = transcript || initialText || resultData?.transcript || "";
  const safeSuggestions = Array.isArray(suggestions) ? suggestions.slice(0, 5) : [];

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

  /* ── 1. ASK ─────────────────────────────────────────────────────────── */
  if (mode === "ask") {
    return (
      <ScreenFrame gap={22}>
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
      <ScreenFrame gap={22}>
        <TopBar onBack={onClose} backLabel="Back" title="Listening" />
        <div className="pc-agent-body">
          <div className="pc-agent-spacer" />
          <p className="pc-agent-listening-text" aria-live="polite">
            {words ? (
              <>
                {head ? `${head} ` : ""}
                <span className="pc-agent-listening-tail">{tail || words}\u2026</span>
              </>
            ) : (
              <span className="pc-agent-listening-tail">Listening\u2026</span>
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

  /* ── 3. LOGGED (with optional pending multi-action on the same screen) ─ */
  if (mode === "logged") {
    const doneActions = Array.isArray(resultData?.doneActions) ? resultData.doneActions : [];
    const primaryDone = doneActions[0] || null;
    const meal = primaryDone?.result?.meal || resultData?.loggedMeal || null;
    const items = Array.isArray(meal?.items)
      ? meal.items
      : Array.isArray(primaryDone?.action?.args?.items)
        ? primaryDone.action.args.items
        : [];
    const mealType = meal?.mealType || primaryDone?.action?.args?.mealType || null;
    const totals = primaryDone?.result?.totals || primaryDone?.action?.nutrition?.totals || null;
    const pendingAction = resultData?.pendingAction || null;
    const undoToken = primaryDone?.undoToken || resultData?.undoToken || null;

    const heading = primaryDone?.result?.title
      ? primaryDone.result.title
      : mealType
        ? `${getMealLabel(mealType)} logged`
        : "Logged";

    const pendingCopy =
      pendingAction?.tier === "delete"
        ? buildDeleteCopy(pendingAction)
        : pendingAction?.tier === "confirm"
          ? buildChangeCopy(pendingAction)
          : null;

    return (
      <ScreenFrame gap={22}>
        <QuoteHeader quote={quote} onClose={onClose} />
        <div className="pc-agent-body pc-agent-body--tight">
          {items.length > 0 ? (
            <div className="pc-agent-tray-slot">
              <TrayView
                items={items}
                animationTrigger="log"
                height="100%"
                width="100%"
                onTapTray={onOpenTray}
              />
            </div>
          ) : null}

          <h1 className="pc-agent-title pc-agent-title--logged">{heading}</h1>

          {items.length > 0 ? (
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
          ) : null}

          {totals && typeof totals.kcal === "number" ? (
            <p className="pc-agent-copy pc-agent-copy--logged">
              {formatNumber(totals.kcal)} kcal and {Math.round(totals.protein || 0)} g protein.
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
              <ButtonRow>
                <Button
                  variant={pendingAction.tier === "delete" ? "danger" : "primary"}
                  disabled={isBusy}
                  onClick={() => onConfirmAction?.(pendingAction)}
                >
                  {pendingCopy.cta}
                </Button>
                <Button variant="secondary" onClick={() => onDeclineAction?.(pendingAction)}>
                  {pendingAction.tier === "delete" ? "Keep it" : "Leave it"}
                </Button>
              </ButtonRow>
            </div>
          ) : null}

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
      <ScreenFrame gap={22}>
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

  /* ── 5. CHANGE (confirm tier) ───────────────────────────────────────── */
  if (mode === "change") {
    const action = resultData?.pendingAction || null;
    const info = buildChangeCopy(action);
    const previewItems = Array.isArray(action?.preview?.trayItems)
      ? action.preview.trayItems
      : [];

    return (
      <ScreenFrame gap={22}>
        <QuoteHeader quote={quote} onClose={onClose} />
        <div className="pc-agent-body">
          {previewItems.length > 0 ? (
            <div className="pc-agent-tray-slot">
              <TrayView
                items={previewItems}
                suggestedDish={info.newLabel || undefined}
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
              {info.oldLabel ? <span className="pc-agent-swap-old">{info.oldLabel}</span> : null}
              {info.newLabel ? (
                <span className="pc-agent-swap-new">
                  <Marker>{info.newLabel}</Marker>
                </span>
              ) : null}
            </div>
          ) : null}

          <p className="pc-agent-copy">{info.copy}</p>

          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} />

          <div className="pc-agent-spacer" />

          <ButtonRow>
            <Button
              variant="primary"
              disabled={isBusy || !action}
              onClick={() => onConfirmAction?.(action)}
            >
              {info.cta}
            </Button>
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

  /* ── 6. DELETE (destructive tier — red #A92A1E) ─────────────────────── */
  if (mode === "delete") {
    const action = resultData?.pendingAction || null;
    const info = buildDeleteCopy(action);

    return (
      <ScreenFrame gap={22}>
        <QuoteHeader quote={quote} onClose={onClose} />
        <div className="pc-agent-body">
          <h1 className="pc-agent-title">{info.title}</h1>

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

          <OfflineOrErrorBanner isOffline={isOffline} error={resultData?.error} onRetry={onRetry} />

          <div className="pc-agent-spacer" />

          <ButtonRow>
            <Button
              variant="danger"
              disabled={isBusy || !action}
              onClick={() => onConfirmAction?.(action)}
            >
              {info.cta}
            </Button>
            <Button variant="secondary" onClick={() => onDeclineAction?.(action)}>
              Keep it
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
      <ScreenFrame gap={22}>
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
    const info = buildPrivateCopy(privateChange);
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
      <ScreenFrame gap={22}>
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

  /* ── 9. CANTDO (plainly says what it can't do + nearest tap) ────────── */
  const cantDo = resultData?.cantDo || {};
  const nearestItems = Array.isArray(cantDo.items) ? cantDo.items : [];
  const backLabel = cantDo.backLabel || "Back";

  return (
    <ScreenFrame gap={22}>
      <QuoteHeader quote={quote} onClose={onClose} />
      <div className="pc-agent-body">
        <h1 className="pc-agent-title">{cantDo.heading || "I can\u2019t do that."}</h1>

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
