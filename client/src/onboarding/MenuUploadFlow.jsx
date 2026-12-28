import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { lazyWithReload } from "../lib/chunkReload.js";
import { MenuAskScreen } from "./MenuAskScreen.jsx";
import { createStepHistoryController } from "./onboardingHelpers.js";

const MenuReadScreen = lazyWithReload(() =>
  import("./MenuReadScreen.jsx").then((m) => ({ default: m.MenuReadScreen }))
);

export function MenuUploadFlow({
  deviceId,
  onMenuSaved,
  onCancel,
  allowSkip = false,
  uploadFn,
  normalizeFn,
  sampleAvailable,
  fetchImpl,
  autoContinueMs = 0,
  initialError = ""
}) {
  const [step, setStep] = useState("ask");
  const [selectedFile, setSelectedFile] = useState(null);
  const [errorMessage, setErrorMessage] = useState(initialError);
  const historyCtrlRef = useRef(null);

  useEffect(() => {
    const ctrl = createStepHistoryController({
      flowId: "menu-upload",
      initialStep: "ask",
      onStepChange: (nextStep) => {
        if (nextStep !== "read") {
          setSelectedFile(null);
        }
        setStep(nextStep);
      }
    });
    historyCtrlRef.current = ctrl;
    return () => {
      ctrl.dispose();
      historyCtrlRef.current = null;
    };
  }, []);

  const goToRead = useCallback((file) => {
    setErrorMessage("");
    setSelectedFile(file);
    if (historyCtrlRef.current) {
      historyCtrlRef.current.push("read");
    } else {
      setStep("read");
    }
  }, []);

  const goBackToAsk = useCallback(() => {
    setSelectedFile(null);
    if (historyCtrlRef.current && historyCtrlRef.current.back()) {
      return;
    }
    setStep("ask");
  }, []);

  if (step === "read" && selectedFile) {
    return (
      <Suspense fallback={<div className="pc-screen" aria-busy="true" />}>
        <MenuReadScreen
          file={selectedFile}
          deviceId={deviceId}
          uploadFn={uploadFn}
          normalizeFn={normalizeFn}
          allowSkip={allowSkip}
          autoContinueMs={autoContinueMs}
          screenKey="menu-upload-read"
          onSuccess={(menu) => {
            onMenuSaved?.(menu);
          }}
          onCancel={goBackToAsk}
          onRetry={() => {
            setErrorMessage("");
            goBackToAsk();
          }}
          onSkip={() => {
            setSelectedFile(null);
            onCancel?.();
          }}
        />
      </Suspense>
    );
  }

  return (
    <MenuAskScreen
      showBack
      allowSkip={allowSkip}
      errorMessage={errorMessage}
      sampleAvailable={sampleAvailable}
      fetchImpl={fetchImpl}
      screenKey="menu-upload-ask"
      onBack={onCancel}
      onSkip={onCancel}
      onSelectFile={goToRead}
    />
  );
}
