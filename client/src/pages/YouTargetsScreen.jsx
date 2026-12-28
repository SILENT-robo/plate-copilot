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
import { computeTargetDiff, formatTargetDiffMessage } from "./pagesHelpers.js";
import "./pages.css";

function resolveExternalDiffMessage(externalTargetChange) {
  if (!externalTargetChange) return "";
  if (typeof externalTargetChange === "string") return externalTargetChange;
  if (typeof externalTargetChange.message === "string" && externalTargetChange.message.trim()) {
    return externalTargetChange.message.trim();
  }
  const computed = computeTargetDiff(
    externalTargetChange.oldTargets || externalTargetChange.prevTargets,
    externalTargetChange.newTargets || externalTargetChange.nextTargets
  );
  if (computed?.message) return computed.message;
  return formatTargetDiffMessage(
    externalTargetChange.oldKcal,
    externalTargetChange.newKcal,
    externalTargetChange.oldProtein,
    externalTargetChange.newProtein
  );
}

/**
 * YouTargetsScreen — the single place for body weight and daily targets.
 * Displays live computed kcal/protein/carbs/fat targets, single old→new target diff,
 * BMI < 18.5 guardrail, 1,500 kcal floor note, and truthful privacy copy.
 */
export function YouTargetsScreen({
  profile = null,
  preferences = null,
  allergies = [],
  dislikes = [],
  isSignedIn = false,
  externalTargetChange = null,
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

  const savedTargets = useMemo(() => {
    if (!profile) return null;
    const res = evaluateProfile(normalizeOnboardingProfile(profile));
    return res.valid && res.targets?.valid ? res.targets : null;
  }, [profile]);

  const [draftProfile, setDraftProfile] = useState(initialProfile);
  const [draftAllergies, setDraftAllergies] = useState(initialPreferences.allergies);

  const evaluation = useMemo(() => evaluateProfile(draftProfile), [draftProfile]);
  const targetsResult = evaluation.targets;

  const liveDiff = useMemo(
    () => computeTargetDiff(savedTargets, evaluation.valid && targetsResult?.valid ? targetsResult : null),
    [savedTargets, evaluation.valid, targetsResult]
  );

  const targetDiffMessage = liveDiff?.message || resolveExternalDiffMessage(externalTargetChange);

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

    onSaveProfile?.(draftProfile, check.targets, { targetDiff: liveDiff });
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
            {targetDiffMessage && (
              <p
                className="pc-pages-success"
                role="status"
                style={{ marginTop: "6px" }}
              >
                {targetDiffMessage}
              </p>
            )}
            {targetsResult.goalAdjustedNote && (
              <p className="pc-pages-meta" style={{ color: "var(--ink)", marginTop: "6px" }}>
                {targetsResult.goalAdjustedNote}
              </p>
            )}
            <p className="pc-pages-meta" style={{ marginTop: "4px" }}>
              {targetsResult.explanation}
            </p>
          </div>
        ) : evaluation.incomplete && evaluation.error === "Fill in every blank to continue." ? (
          targetDiffMessage ? (
            <p className="pc-pages-success" role="status">
              {targetDiffMessage}
            </p>
          ) : null
        ) : (
          <p className="pc-pages-error" role="alert">
            {evaluation.error}
          </p>
        )}

        <div className="pc-spacer" />

        <p className="pc-pages-meta">
          {isSignedIn
            ? "Your age, weight, height, sex and allergies never go to Gemini. A copy is in your private backup."
            : "Your age, weight, height, sex and allergies stay on this phone and never go to Gemini."}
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
