import React, { useEffect, useRef, useState } from "react";
import { TrayView } from "../tray/TrayView.jsx";
import { Button, ButtonRow, Disclaimer, ScreenFrame, TopBar } from "../ui/index.js";
import {
  checkSampleMenuAvailable,
  fetchSampleMenuFile
} from "./onboardingHelpers.js";
import "./onboarding.css";

export function MenuAskScreen({
  onSelectFile,
  onSkip,
  onBack,
  allowSkip = true,
  showBack = false,
  errorMessage = "",
  sampleAvailable,
  fetchImpl,
  screenKey = "menu-ask"
}) {
  const cameraInputRef = useRef(null);
  const fileInputRef = useRef(null);

  const [detectedSample, setDetectedSample] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [localError, setLocalError] = useState("");

  const isSampleVisible =
    typeof sampleAvailable === "boolean" ? sampleAvailable : detectedSample;

  useEffect(() => {
    if (typeof sampleAvailable === "boolean") return undefined;
    let cancelled = false;
    checkSampleMenuAvailable(fetchImpl).then((ok) => {
      if (!cancelled) setDetectedSample(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [sampleAvailable, fetchImpl]);

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setLocalError("");
    onSelectFile?.(file);
  };

  const handleTrySample = async () => {
    if (loadingSample) return;
    setLocalError("");
    setLoadingSample(true);
    try {
      const sampleFile = await fetchSampleMenuFile(fetchImpl);
      onSelectFile?.(sampleFile);
    } catch (err) {
      setLocalError(err?.message || "Could not load the sample menu.");
    } finally {
      setLoadingSample(false);
    }
  };

  const displayedError = localError || errorMessage;

  return (
    <ScreenFrame screenKey={screenKey}>
      {showBack && <TopBar onBack={onBack} backLabel="Back" />}
      <div className="pc-onb-body">
        <div className="pc-spacer" />
        <TrayView
          items={[]}
          width="var(--pc-onb-ask-w, 330px)"
          height="var(--pc-onb-ask-h, 247px)"
          animationTrigger={null}
        />
        <h1 className="pc-onb-h1-ask">What’s your mess serving?</h1>
        <p className="pc-sentence pc-sentence--lg">
          Photograph the weekly menu on the notice board. A PDF works too.
        </p>
        {displayedError && (
          <p className="pc-onb-error" role="alert">
            {displayedError}
          </p>
        )}
        <div className="pc-spacer" />

        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="pc-onb-hidden-input"
          aria-hidden="true"
          tabIndex={-1}
          onChange={handleFileChange}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,application/pdf"
          className="pc-onb-hidden-input"
          aria-hidden="true"
          tabIndex={-1}
          onChange={handleFileChange}
        />

        <div className="pc-onb-btn-stack">
          <ButtonRow>
            <Button
              variant="primary"
              onClick={() => {
                setLocalError("");
                cameraInputRef.current?.click();
              }}
              disabled={loadingSample}
            >
              Photograph the menu
            </Button>
          </ButtonRow>
          <ButtonRow>
            <Button
              variant="secondary"
              onClick={() => {
                setLocalError("");
                fileInputRef.current?.click();
              }}
              disabled={loadingSample}
            >
              Choose a file
            </Button>
            {isSampleVisible && (
              <Button
                variant="secondary"
                onClick={handleTrySample}
                disabled={loadingSample}
              >
                {loadingSample ? "Loading…" : "Try a sample"}
              </Button>
            )}
          </ButtonRow>
          {allowSkip && (
            <div className="pc-onb-skip-wrap">
              <button
                type="button"
                className="pc-onb-skip-link"
                onClick={onSkip}
                disabled={loadingSample}
              >
                Skip for now
              </button>
            </div>
          )}
        </div>
      </div>
      <Disclaimer />
    </ScreenFrame>
  );
}
