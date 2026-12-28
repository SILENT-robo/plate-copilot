import React, { useMemo, useState } from "react";
import { normalizeAllergies } from "../lib/allergens.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { formatNumber } from "../lib/nutrition.js";
import {
  evaluateProfile,
  normalizeOnboardingProfile,
  SentenceProfileForm
} from "../onboarding/index.js";
import { Button, ButtonRow, Disclaimer, ScreenFrame, TopBar } from "../ui/index.js";
import "./pages.css";

/**
 * YouTargetsScreen — edit profile & targets using SentenceProfileForm from ../onboarding/index.js.
 * Displays live computed kcal/protein/carbs/fat targets, BMI < 18.5 guardrail,
 * 1,500 kcal floor note, and privacy note.
 */
export function YouTargetsScreen({
  profile = null,
  preferences = null,
  allergies = [],
  dislikes = [],
  onBack,
  onSaveProfile,
  onUpdatePreferences
}) {
  const initialProfile = useMemo(
    () => normalizeOnboardingProfile(profile),
    [profile]
  );

  const initialPreferences = useMemo(
    () => ({
      allergies: normalizeAllergies(preferences?.allergies ?? allergies),
      dislikes: Array.isArray(preferences?.dislikes ?? dislikes)
        ? preferences?.dislikes ?? dislikes
        : []
    }),
    [preferences, allergies, dislikes]
  );

  const [draftProfile, setDraftProfile] = useState(initialProfile);
  const [draftAllergies, setDraftAllergies] = useState(initialPreferences.allergies);

  const evaluation = useMemo(() => evaluateProfile(draftProfile), [draftProfile]);
  const targetsResult = evaluation.targets;

  const handleFormChange = (next = {}) => {
    if (next.profile && typeof next.profile === "object") {
      setDraftProfile(next.profile);
    }
    if (Array.isArray(next.allergies)) {
      setDraftAllergies(normalizeAllergies(next.allergies));
    }
  };

  const handleSave = () => {
    const check = evaluateProfile(draftProfile);
    if (!check.valid || !check.targets?.valid) return;

    onSaveProfile?.(draftProfile, check.targets);
    if (onUpdatePreferences) {
      onUpdatePreferences({
        allergies: normalizeAllergies(draftAllergies),
        dislikes: initialPreferences.dislikes
      });
    }
    onBack?.();
  };

  return (
    <ScreenFrame screenKey="you">
      <TopBar
        onBack={onBack}
        backLabel="Back"
        left={
          <h1 className="pc-pages-topbar-h1" data-screen-heading tabIndex={-1}>
            You and your targets
          </h1>
        }
      />

      <div className="pc-body" style={{ gap: "20px", paddingBottom: "8px" }}>
        <SentenceProfileForm
          profile={draftProfile}
          allergies={draftAllergies}
          showEstimate={false}
          onChange={handleFormChange}
        />

        {evaluation.valid && targetsResult?.valid ? (
          <div className="pc-targets-readout" aria-live="polite">
            <span className="pc-targets-kcal">
              {formatNumberUnit(formatNumber(targetsResult.kcal), "kcal")} a day
            </span>
            <span className="pc-targets-macros">
              {formatNumberUnit(Math.round(targetsResult.protein), "g")} protein ·{" "}
              {formatNumberUnit(Math.round(targetsResult.carbs), "g")} carbs ·{" "}
              {formatNumberUnit(Math.round(targetsResult.fat), "g")} fat
            </span>
            {targetsResult.goalAdjustedNote && (
              <p className="pc-pages-meta" style={{ color: "var(--ink)", marginTop: "6px" }}>
                {targetsResult.goalAdjustedNote}
              </p>
            )}
            <p className="pc-pages-meta" style={{ marginTop: "4px" }}>
              {targetsResult.explanation}
            </p>
          </div>
        ) : evaluation.incomplete && evaluation.error === "Fill in every blank to continue." ? null : (
          <p className="pc-pages-error" role="alert">
            {evaluation.error}
          </p>
        )}

        <div className="pc-spacer" />

        <p className="pc-pages-meta">
          Your age, weight, height and allergies stay on this phone and never go to Gemini.
        </p>

        <ButtonRow>
          <Button
            variant="primary"
            disabled={!evaluation.valid}
            onClick={() => handleSave()}
          >
            Save
          </Button>
          <Button variant="secondary" onClick={onBack}>
            Cancel
          </Button>
        </ButtonRow>
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
