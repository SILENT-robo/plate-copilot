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
  uploadLinkFn,
  normalizeFn,
  sampleAvailable,
  fetchImpl,
  autoContinueMs = 0,
  initialError = "",
  initialUrl = "",
  autoStartLink = false
}) {
  const startInRead = Boolean(autoStartLink && initialUrl);
  const [step, setStep] = useState(startInRead ? "read" : "ask");
  const [selectedFile, setSelectedFile] = useState(null);
  const [selectedUrl, setSelectedUrl] = useState(startInRead ? initialUrl : "");
  const [errorMessage, setErrorMessage] = useState(initialError);
  const historyCtrlRef = useRef(null);

  useEffect(() => {
    const ctrl = createStepHistoryController({
      flowId: "menu-upload",
      initialStep: startInRead ? "read" : "ask",
      onStepChange: (nextStep) => {
        if (nextStep !== "read") {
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
  }, [startInRead]);

  const goToReadFile = useCallback((file) => {
    setErrorMessage("");
    setSelectedUrl("");
    setSelectedFile(file);
    if (historyCtrlRef.current) {
      historyCtrlRef.current.push("read");
    } else {
      setStep("read");
    }
  }, []);

  const goToReadUrl = useCallback((url) => {
    setErrorMessage("");
    setSelectedFile(null);
    setSelectedUrl(url);
    if (historyCtrlRef.current) {
      historyCtrlRef.current.push("read");
    } else {
      setStep("read");
    }
  }, []);

  const goBackToAsk = useCallback(() => {
    setSelectedFile(null);
    setSelectedUrl("");
    if (historyCtrlRef.current && historyCtrlRef.current.back()) {
      return;
    }
    setStep("ask");
  }, []);

  if (step === "read" && (selectedFile || selectedUrl)) {
    return (
      <Suspense fallback={<div className="pc-screen" aria-busy="true" />}>
        <MenuReadScreen
          file={selectedFile}
          menuUrl={selectedUrl}
          deviceId={deviceId}
          uploadFn={uploadFn}
          uploadLinkFn={uploadLinkFn}
          normalizeFn={normalizeFn}
          allowSkip={allowSkip}
          autoContinueMs={autoContinueMs}
          screenKey="menu-upload-read"
          onSuccess={(menu) => {
            onMenuSaved?.(menu);
          }}
          onCancel={startInRead ? onCancel : goBackToAsk}
          onRetry={() => {
            setErrorMessage("");
            if (startInRead) {
              setSelectedFile(null);
              setSelectedUrl(initialUrl);
              setStep("ask");
            } else {
              goBackToAsk();
            }
          }}
          onChooseFile={(file) => {
            setErrorMessage("");
            setSelectedUrl("");
            setSelectedFile(file);
          }}
          onSkip={() => {
            setSelectedFile(null);
            setSelectedUrl("");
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
      initialUrl={initialUrl}
      screenKey="menu-upload-ask"
      onBack={onCancel}
      onSkip={onCancel}
      onSelectFile={goToReadFile}
      onSubmitUrl={goToReadUrl}
    />
  );
}
