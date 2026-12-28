import React, { useMemo, useState } from "react";
import { normalizeAllergies } from "../lib/allergens.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { formatNumber } from "../lib/nutrition.js";
import { computeTargets } from "../lib/targets.js";
import { SentenceProfileForm } from "../onboarding/index.js";
import { Button, ButtonRow, Disclaimer, ScreenFrame, TopBar } from "../ui/index.js";
import "./pages.css";

const DEFAULT_DRAFT_PROFILE = {
  age: 20,
  sex: "male",
  weightKg: 68,
  heightCm: 174,
  activity: "walking",
  goal: "maintain",
  diet: "egg"
};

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
    () => ({
      ...DEFAULT_DRAFT_PROFILE,
      ...(profile && typeof profile === "object" ? profile : {})
    }),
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

  const targetsResult = useMemo(() => computeTargets(draftProfile), [draftProfile]);

  const handleFormChange = (next = {}) => {
    if (next.profile && typeof next.profile === "object") {
      setDraftProfile(next.profile);
    }
    if (Array.isArray(next.allergies)) {
      setDraftAllergies(normalizeAllergies(next.allergies));
    }
  };

  const handleSave = () => {
    const computed = computeTargets(draftProfile);
    if (!computed.valid) return;

    onSaveProfile?.(draftProfile, computed);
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
      <TopBar onBack={onBack} backLabel="Back" title="You and your targets" />

      <div className="pc-body" style={{ gap: "20px", paddingBottom: "8px" }}>
        <h1 className="pc-pages-heading-sm">You and your targets</h1>

        <SentenceProfileForm
          profile={draftProfile}
          allergies={draftAllergies}
          showEstimate={false}
          onChange={handleFormChange}
        />

        {targetsResult.valid ? (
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
        ) : (
          <p className="pc-pages-error" role="alert">
            {targetsResult.error}
          </p>
        )}

        <div className="pc-spacer" />

        <p className="pc-pages-meta">
          Your age, weight, height and allergies stay on this phone and never go to Gemini.
        </p>

        <ButtonRow>
          <Button
            variant="primary"
            disabled={!targetsResult.valid}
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
