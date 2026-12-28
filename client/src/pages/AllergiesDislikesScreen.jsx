import React, { useId, useRef, useState } from "react";
import {
  ALLERGEN_OPTIONS,
  ALLERGY_BANNER_TEXT,
  normalizeAllergies
} from "../lib/allergens.js";
import { formatAllergenDishesLabel } from "../lib/dishFormat.js";
import { Button, CheckIcon, Disclaimer, ScreenFrame, Sentence, TopBar, blurActiveKeyboard, useFirstTap } from "../ui/index.js";
import {
  MAX_DISLIKE_LENGTH,
  addCustomDislike,
  removeCustomDislike
} from "./pagesHelpers.js";
import "./pages.css";

/**
 * AllergiesDislikesScreen — clean flat toggle rows for all 10 allergens (no pill clouds)
 * and inline add/remove list for custom dislikes.
 */
export function AllergiesDislikesScreen({
  allergies = [],
  dislikes = [],
  isSignedIn = false,
  onBack,
  onChangePreferences,
  onUpdatePreferences
}) {
  const [dislikeInput, setDislikeInput] = useState("");
  const [dislikeError, setDislikeError] = useState("");
  const inputId = useId();
  const dislikeInputRef = useRef(null);

  const normalizedAllergies = normalizeAllergies(allergies);
  const safeDislikes = Array.isArray(dislikes) ? dislikes : [];

  const emitChange = (nextAllergies, nextDislikes) => {
    const payload = {
      allergies: normalizeAllergies(nextAllergies),
      dislikes: nextDislikes
    };
    const handler = onChangePreferences || onUpdatePreferences;
    handler?.(payload);
  };

  const handleToggleAllergen = (allergenId) => {
    const exists = normalizedAllergies.includes(allergenId);
    const next = exists
      ? normalizedAllergies.filter((id) => id !== allergenId)
      : [...normalizedAllergies, allergenId];
    emitChange(next, safeDislikes);
  };

  const commitDislike = () => {
    const res = addCustomDislike(safeDislikes, dislikeInput);
    if (!res.ok) {
      setDislikeError(res.error);
      return;
    }
    blurActiveKeyboard(dislikeInputRef.current);
    setDislikeInput("");
    setDislikeError("");
    emitChange(normalizedAllergies, res.dislikes);
  };

  const addTap = useFirstTap({
    onActivate: commitDislike,
    disabled: !dislikeInput.trim(),
    isSubmitButton: true
  });

  const handleAddDislike = (event) => {
    event.preventDefault();
    if (addTap.shouldSuppressSubmit()) return;
    commitDislike();
  };

  const handleRemoveDislike = (index) => {
    setDislikeError("");
    emitChange(normalizedAllergies, removeCustomDislike(safeDislikes, index));
  };

  return (
    <ScreenFrame screenKey="allergies">
      <TopBar
        onBack={onBack}
        backLabel="Back"
        left={
          <h1 className="pc-pages-topbar-h1" data-screen-heading tabIndex={-1}>
            Allergies and dislikes
          </h1>
        }
      />

      <div className="pc-body" style={{ gap: "18px", paddingBottom: "8px" }}>
        <Sentence muted>
          {isSignedIn
            ? "Your allergies and dislikes never go to Gemini. A copy is in your private backup."
            : "Your allergies and dislikes stay on this phone and never go to Gemini."}
        </Sentence>

        <section aria-labelledby="allergens-list-heading">
          <h2 id="allergens-list-heading" className="pc-pages-section-title" style={{ marginBottom: "8px" }}>
            Common allergens
          </h2>
          <div className="pc-list">
            {ALLERGEN_OPTIONS.map((option) => {
              const selected = normalizedAllergies.includes(option.id);
              return (
                <button
                  key={option.id}
                  type="button"
                  className="pc-allergy-row"
                  aria-pressed={selected}
                  onClick={() => handleToggleAllergen(option.id)}
                >
                  <span>
                    <span className="pc-list-row-title">{option.buttonLabel || option.label}</span>
                    <span className="pc-list-row-sub">
                      {formatAllergenDishesLabel(option.id)}
                    </span>
                  </span>
                  <span className="pc-allergy-state">
                    {selected ? (
                      <>
                        <CheckIcon size={18} />
                        <span>Avoiding</span>
                      </>
                    ) : (
                      <span>Off</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="pc-pages-section" aria-labelledby="dislikes-heading">
          <h2 id="dislikes-heading" className="pc-pages-section-title">
            Dishes or ingredients you dislike
          </h2>

          <form className="pc-add-row" onSubmit={handleAddDislike} noValidate>
            <label htmlFor={inputId} className="sr-only">
              Add a dish or ingredient to avoid
            </label>
            <input
              ref={dislikeInputRef}
              id={inputId}
              type="text"
              enterKeyHint="send"
              className="pc-input"
              maxLength={MAX_DISLIKE_LENGTH}
              placeholder="e.g. Karela, bhindi"
              value={dislikeInput}
              onChange={(e) => {
                setDislikeInput(e.target.value);
                if (dislikeError) setDislikeError("");
              }}
            />
            <Button
              type="submit"
              variant="primary"
              disabled={!dislikeInput.trim()}
              onPointerDown={addTap.onPointerDown}
              onPointerMove={addTap.onPointerMove}
              onPointerCancel={addTap.onPointerCancel}
              onPointerUp={addTap.onPointerUp}
              onClick={addTap.onClick}
            >
              Add
            </Button>
          </form>

          {dislikeError && (
            <p className="pc-pages-error" role="alert">
              {dislikeError}
            </p>
          )}

          {safeDislikes.length === 0 ? (
            <p className="pc-pages-meta">No custom dislikes added yet.</p>
          ) : (
            <div className="pc-list">
              {safeDislikes.map((item, idx) => (
                <div key={`${item}-${idx}`} className="pc-list-row" style={{ minHeight: "50px", padding: "6px 0" }}>
                  <span className="pc-list-row-title" style={{ fontSize: "16px" }}>{item}</span>
                  <button
                    type="button"
                    className="pc-row-action-btn pc-row-action-btn--danger"
                    aria-label={`Remove ${item}`}
                    onClick={() => handleRemoveDislike(idx)}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <p className="pc-pages-meta">{ALLERGY_BANNER_TEXT}</p>
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
