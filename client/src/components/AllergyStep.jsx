import React, { useState } from "react";
import { CloseIcon, ShieldAlertIcon } from "./Icons.jsx";
import { AllergyDisclaimerBanner } from "./AllergyBadge.jsx";
import { ALLERGEN_OPTIONS, normalizeAllergies, normalizeDislikes } from "../lib/allergens.js";
import "./SetupScreen.css";
import "../tabs/YouTab.css";

const MAX_DISLIKE_ITEMS = 30;
const MAX_DISLIKE_LENGTH = 50;

/**
 * Shared form fields for selecting common allergens and disliked dishes/ingredients.
 * Used in both AllergyStep (onboarding) and YouTab (settings).
 */
export function AllergyPreferencesFields({
  allergies = [],
  dislikes = [],
  onChangePreferences,
  idPrefix = "allergy"
}) {
  const [dislikeInput, setDislikeInput] = useState("");
  const [dislikeError, setDislikeError] = useState("");

  const normalizedAllergies = normalizeAllergies(allergies);
  const normalizedDislikes = Array.isArray(dislikes) ? dislikes : [];

  const handleToggleAllergy = (allergenId) => {
    const exists = normalizedAllergies.includes(allergenId);
    const nextAllergies = exists
      ? normalizedAllergies.filter((id) => id !== allergenId)
      : normalizeAllergies([...normalizedAllergies, allergenId]);
    onChangePreferences?.({
      allergies: nextAllergies,
      dislikes: normalizedDislikes
    });
  };

  const handleAddDislike = () => {
    const trimmed = dislikeInput.trim().slice(0, MAX_DISLIKE_LENGTH);
    if (!trimmed) return;

    const existingKeys = new Set(normalizedDislikes.map((d) => d.trim().toLowerCase()));
    if (existingKeys.has(trimmed.toLowerCase())) {
      setDislikeInput("");
      setDislikeError("");
      return;
    }

    if (normalizedDislikes.length >= MAX_DISLIKE_ITEMS) {
      setDislikeError(`You can list up to ${MAX_DISLIKE_ITEMS} dishes or ingredients to avoid.`);
      return;
    }

    const nextDislikes = [...normalizedDislikes, trimmed];
    setDislikeInput("");
    setDislikeError("");
    onChangePreferences?.({
      allergies: normalizedAllergies,
      dislikes: nextDislikes
    });
  };

  const handleRemoveDislike = (indexToRemove) => {
    const nextDislikes = normalizedDislikes.filter((_, idx) => idx !== indexToRemove);
    setDislikeError("");
    onChangePreferences?.({
      allergies: normalizedAllergies,
      dislikes: nextDislikes
    });
  };

  const inputId = `${idPrefix}-dislike-input`;

  return (
    <div className="allergy-fields">
      <fieldset className="setup-fieldset">
        <legend className="setup-legend">Common food allergies</legend>
        <div className="setup-pill-group">
          {ALLERGEN_OPTIONS.map((option) => {
            const pressed = normalizedAllergies.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                className="setup-pill"
                aria-pressed={pressed}
                onClick={() => handleToggleAllergy(option.id)}
              >
                {option.buttonLabel || option.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="allergy-dislike-section">
        <label className="setup-legend" htmlFor={inputId}>
          Dishes or ingredients to avoid
        </label>
        <div className="allergy-dislike-row">
          <input
            id={inputId}
            type="text"
            className="setup-input allergy-dislike-input"
            maxLength={MAX_DISLIKE_LENGTH}
            placeholder="e.g. Karele, Bhindi, Brinjal"
            value={dislikeInput}
            onChange={(e) => {
              setDislikeInput(e.target.value);
              if (dislikeError) setDislikeError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddDislike();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleAddDislike}
            disabled={!dislikeInput.trim()}
          >
            Add
          </button>
        </div>

        {dislikeError && (
          <p className="allergy-dislike-error" role="alert">
            {dislikeError}
          </p>
        )}

        {normalizedDislikes.length > 0 && (
          <ul className="allergy-dislike-chips" aria-label="Dishes and ingredients to avoid">
            {normalizedDislikes.map((item, idx) => (
              <li key={`${item}-${idx}`} className="allergy-dislike-chip">
                <span>{item}</span>
                <button
                  type="button"
                  className="allergy-chip-remove"
                  aria-label={`Remove ${item}`}
                  onClick={() => handleRemoveDislike(idx)}
                >
                  <CloseIcon size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <AllergyDisclaimerBanner />
    </div>
  );
}

/**
 * Optional onboarding step shown after setup to capture allergies and disliked dishes.
 */
export function AllergyStep({
  initialPreferences = { allergies: [], dislikes: [] },
  onSave,
  onSkip
}) {
  const [allergies, setAllergies] = useState(() =>
    normalizeAllergies(initialPreferences?.allergies)
  );
  const [dislikes, setDislikes] = useState(() =>
    Array.isArray(initialPreferences?.dislikes) ? initialPreferences.dislikes : []
  );

  const handleSubmit = (event) => {
    event.preventDefault();
    onSave?.({
      allergies: normalizeAllergies(allergies),
      dislikes: normalizeDislikes(dislikes)
    });
  };

  return (
    <section className="setup-wrap" aria-labelledby="allergy-step-title">
      <div className="setup-card">
        <div className="setup-header">
          <div className="setup-brand">
            <ShieldAlertIcon size={28} />
            <div>
              <h1 id="allergy-step-title" className="setup-title">
                Allergies &amp; dishes to avoid (optional)
              </h1>
              <p className="setup-subtitle">
                Plans and suggestions will leave these out and flag matching mess dishes.
              </p>
            </div>
          </div>
        </div>

        <p className="setup-privacy">
          Your allergy and dislike list stays inside this browser and is never sent to the server
          or Gemini.
        </p>

        <form className="setup-form" onSubmit={handleSubmit} noValidate>
          <AllergyPreferencesFields
            allergies={allergies}
            dislikes={dislikes}
            idPrefix="onboarding-allergy"
            onChangePreferences={(next) => {
              setAllergies(next.allergies);
              setDislikes(next.dislikes);
            }}
          />

          <div className="setup-actions">
            <button type="submit" className="btn btn-primary setup-submit">
              Save preferences
            </button>
            {typeof onSkip === "function" && (
              <button
                type="button"
                className="btn btn-secondary setup-skip"
                onClick={onSkip}
              >
                Skip for now
              </button>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}
