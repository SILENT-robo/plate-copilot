import React, { useMemo, useState } from "react";
import { normalizeAllergies } from "../lib/allergens.js";
import { Button, ButtonRow, Disclaimer, ScreenFrame, TopBar } from "../ui/index.js";
import {
  DEFAULT_ONBOARDING_PROFILE,
  evaluateProfile,
  normalizeOnboardingProfile
} from "./onboardingHelpers.js";
import { SentenceProfileForm } from "./SentenceProfileForm.jsx";
import "./onboarding.css";

export function YouOnboardingScreen({
  initialProfile,
  initialPreferences,
  onComplete,
  onSkip,
  onBack,
  showBack = false,
  screenKey = "you"
}) {
  const [profile, setProfile] = useState(() =>
    normalizeOnboardingProfile(initialProfile || DEFAULT_ONBOARDING_PROFILE)
  );
  const [allergies, setAllergies] = useState(() =>
    normalizeAllergies(initialPreferences?.allergies)
  );

  const evaluation = useMemo(() => evaluateProfile(profile), [profile]);

  const handleSave = () => {
    if (!evaluation.valid) return;
    const nextPreferences = {
      ...(initialPreferences && typeof initialPreferences === "object" ? initialPreferences : {}),
      allergies: normalizeAllergies(allergies),
      dislikes: Array.isArray(initialPreferences?.dislikes) ? initialPreferences.dislikes : []
    };
    onComplete?.({
      profile,
      preferences: nextPreferences,
      targets: evaluation.targets
    });
  };

  return (
    <ScreenFrame screenKey={screenKey}>
      {showBack && <TopBar onBack={onBack} backLabel="Back" />}
      <div className="pc-onb-body pc-onb-body--scroll">
        <h1 className="pc-onb-h1-you">Now, how much should you take?</h1>
        <SentenceProfileForm
          profile={profile}
          allergies={allergies}
          onChange={({ profile: nextProfile, allergies: nextAllergies }) => {
            setProfile(nextProfile);
            setAllergies(nextAllergies);
          }}
        />
        <div className="pc-spacer" />
        <p className="pc-onb-note">
          Your age, weight, height and allergies stay on this phone and never go to Gemini.
        </p>
        <ButtonRow>
          <Button
            variant="primary"
            onClick={handleSave}
            disabled={!evaluation.valid}
          >
            That’s me
          </Button>
          <Button variant="secondary" onClick={onSkip}>
            Skip for now
          </Button>
        </ButtonRow>
      </div>
      <Disclaimer />
    </ScreenFrame>
  );
}
