import React, { useState } from "react";
import { MenuAskScreen } from "./MenuAskScreen.jsx";
import { MenuReadScreen } from "./MenuReadScreen.jsx";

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

  if (step === "read" && selectedFile) {
    return (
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
        onCancel={() => {
          setSelectedFile(null);
          setStep("ask");
        }}
        onRetry={() => {
          setSelectedFile(null);
          setErrorMessage("");
          setStep("ask");
        }}
        onSkip={() => {
          setSelectedFile(null);
          onCancel?.();
        }}
      />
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
      onSelectFile={(file) => {
        setErrorMessage("");
        setSelectedFile(file);
        setStep("read");
      }}
    />
  );
}
