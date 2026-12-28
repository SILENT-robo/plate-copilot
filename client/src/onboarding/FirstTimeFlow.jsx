import React, { useState } from "react";
import { normalizeAllergies } from "../lib/allergens.js";
import { MenuAskScreen } from "./MenuAskScreen.jsx";
import { MenuReadScreen } from "./MenuReadScreen.jsx";
import { Under18Screen } from "./Under18Screen.jsx";
import { WelcomeScreen } from "./WelcomeScreen.jsx";
import { YouOnboardingScreen } from "./YouOnboardingScreen.jsx";

export function FirstTimeFlow({
  initialStep = "welcome",
  initialProfile = null,
  initialPreferences = null,
  initialMenu = null,
  deviceId,
  onConfirmAdult,
  onMenuSaved,
  onComplete,
  onSkipMenu,
  onSkipAll,
  uploadFn,
  normalizeFn,
  sampleAvailable,
  fetchImpl,
  autoContinueMenuMs = 0
}) {
  const [step, setStep] = useState(initialStep);
  const [selectedFile, setSelectedFile] = useState(null);
  const [savedMenu, setSavedMenu] = useState(initialMenu);

  const safePreferences = {
    ...(initialPreferences && typeof initialPreferences === "object" ? initialPreferences : {}),
    allergies: normalizeAllergies(initialPreferences?.allergies),
    dislikes: Array.isArray(initialPreferences?.dislikes) ? initialPreferences.dislikes : []
  };

  if (step === "under18") {
    return (
      <Under18Screen
        screenKey="onb-under18"
        onBack={() => setStep("welcome")}
      />
    );
  }

  if (step === "menu-ask") {
    return (
      <MenuAskScreen
        allowSkip
        sampleAvailable={sampleAvailable}
        fetchImpl={fetchImpl}
        screenKey="onb-menu-ask"
        onSelectFile={(file) => {
          setSelectedFile(file);
          setStep("menu-read");
        }}
        onSkip={() => {
          onSkipMenu?.({ menu: savedMenu });
          setStep("you");
        }}
      />
    );
  }

  if (step === "menu-read" && selectedFile) {
    return (
      <MenuReadScreen
        file={selectedFile}
        deviceId={deviceId}
        uploadFn={uploadFn}
        normalizeFn={normalizeFn}
        allowSkip
        autoContinueMs={autoContinueMenuMs}
        screenKey="onb-menu-read"
        onSuccess={(menu) => {
          setSavedMenu(menu);
          onMenuSaved?.(menu);
          setSelectedFile(null);
          setStep("you");
        }}
        onCancel={() => {
          setSelectedFile(null);
          setStep("menu-ask");
        }}
        onRetry={() => {
          setSelectedFile(null);
          setStep("menu-ask");
        }}
        onSkip={() => {
          setSelectedFile(null);
          onSkipMenu?.({ menu: savedMenu });
          setStep("you");
        }}
      />
    );
  }

  if (step === "you") {
    return (
      <YouOnboardingScreen
        initialProfile={initialProfile}
        initialPreferences={safePreferences}
        screenKey="onb-you"
        onComplete={({ profile, preferences, targets }) => {
          onComplete?.({
            profile,
            preferences,
            menu: savedMenu,
            targets
          });
        }}
        onSkip={() => {
          if (onSkipAll) {
            onSkipAll({
              profile: null,
              preferences: safePreferences,
              menu: savedMenu
            });
          } else {
            onComplete?.({
              profile: null,
              preferences: safePreferences,
              menu: savedMenu,
              targets: null
            });
          }
        }}
      />
    );
  }

  return (
    <WelcomeScreen
      screenKey="onb-welcome"
      onConfirmAdult={() => {
        onConfirmAdult?.();
        setStep("menu-ask");
      }}
      onDeclineAdult={() => setStep("under18")}
    />
  );
}
