import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { normalizeAllergies } from "../lib/allergens.js";
import { lazyWithReload } from "../lib/chunkReload.js";
import { createStepHistoryController } from "./onboardingHelpers.js";
import { WelcomeScreen } from "./WelcomeScreen.jsx";

const MenuAskScreen = lazyWithReload(() =>
  import("./MenuAskScreen.jsx").then((m) => ({ default: m.MenuAskScreen }))
);
const MenuReadScreen = lazyWithReload(() =>
  import("./MenuReadScreen.jsx").then((m) => ({ default: m.MenuReadScreen }))
);
const Under18Screen = lazyWithReload(() =>
  import("./Under18Screen.jsx").then((m) => ({ default: m.Under18Screen }))
);
const YouOnboardingScreen = lazyWithReload(() =>
  import("./YouOnboardingScreen.jsx").then((m) => ({ default: m.YouOnboardingScreen }))
);

function StepLoadingFallback() {
  return <div className="pc-screen" aria-busy="true" />;
}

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
  const [selectedUrl, setSelectedUrl] = useState("");
  const [savedMenu, setSavedMenu] = useState(initialMenu);
  const historyCtrlRef = useRef(null);

  useEffect(() => {
    const ctrl = createStepHistoryController({
      flowId: "onboarding",
      initialStep,
      onStepChange: (nextStep) => {
        if (nextStep !== "menu-read") {
          setSelectedFile(null);
          setSelectedUrl("");
        }
        setStep(nextStep);
      }
    });
    historyCtrlRef.current = ctrl;
    return () => {
      ctrl.dispose();
      historyCtrlRef.current = null;
    };
  }, [initialStep]);

  const goToStep = useCallback((nextStep, { replace = false } = {}) => {
    const ctrl = historyCtrlRef.current;
    if (ctrl) {
      if (replace) {
        ctrl.replace(nextStep);
      } else {
        ctrl.push(nextStep);
      }
    } else {
      setStep(nextStep);
    }
  }, []);

  const goBackTo = useCallback((fallbackStep) => {
    const ctrl = historyCtrlRef.current;
    if (ctrl && ctrl.back()) {
      return;
    }
    setSelectedFile(null);
    setStep(fallbackStep);
  }, []);

  const safePreferences = {
    ...(initialPreferences && typeof initialPreferences === "object" ? initialPreferences : {}),
    allergies: normalizeAllergies(initialPreferences?.allergies),
    dislikes: Array.isArray(initialPreferences?.dislikes) ? initialPreferences.dislikes : []
  };

  if (step === "under18") {
    return (
      <Suspense fallback={<StepLoadingFallback />}>
        <Under18Screen
          screenKey="onb-under18"
          onBack={() => goBackTo("welcome")}
        />
      </Suspense>
    );
  }

  if (step === "menu-ask" || (step === "menu-read" && !selectedFile && !selectedUrl)) {
    return (
      <Suspense fallback={<StepLoadingFallback />}>
        <MenuAskScreen
          allowSkip
          sampleAvailable={sampleAvailable}
          fetchImpl={fetchImpl}
          screenKey="onb-menu-ask"
          onSelectFile={(file) => {
            setSelectedUrl("");
            setSelectedFile(file);
            goToStep("menu-read");
          }}
          onSubmitUrl={(url) => {
            setSelectedFile(null);
            setSelectedUrl(url);
            goToStep("menu-read");
          }}
          onSkip={() => {
            onSkipMenu?.({ menu: savedMenu });
            goToStep("you");
          }}
        />
      </Suspense>
    );
  }

  if (step === "menu-read" && (selectedFile || selectedUrl)) {
    return (
      <Suspense fallback={<StepLoadingFallback />}>
        <MenuReadScreen
          file={selectedFile}
          menuUrl={selectedUrl}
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
            setSelectedUrl("");
            // Replace transient upload step so Back from You lands directly on menu-ask (no dead press)
            goToStep("you", { replace: true });
          }}
          onCancel={() => {
            setSelectedFile(null);
            setSelectedUrl("");
            goBackTo("menu-ask");
          }}
          onRetry={() => {
            setSelectedFile(null);
            setSelectedUrl("");
            goBackTo("menu-ask");
          }}
          onChooseFile={(file) => {
            setSelectedUrl("");
            setSelectedFile(file);
          }}
          onSkip={() => {
            setSelectedFile(null);
            setSelectedUrl("");
            onSkipMenu?.({ menu: savedMenu });
            goToStep("you", { replace: true });
          }}
        />
      </Suspense>
    );
  }

  if (step === "you") {
    return (
      <Suspense fallback={<StepLoadingFallback />}>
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
      </Suspense>
    );
  }

  return (
    <WelcomeScreen
      screenKey="onb-welcome"
      onConfirmAdult={() => {
        onConfirmAdult?.();
        goToStep("menu-ask");
      }}
      onDeclineAdult={() => goToStep("under18")}
    />
  );
}
