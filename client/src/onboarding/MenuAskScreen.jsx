import React, { useEffect, useRef, useState } from "react";
import { MENU_LINK_ERROR_REFUSED, resolveMenuLinkSubmission } from "../lib/menuLink.js";
import { TrayView } from "../tray/TrayView.jsx";
import {
  Button,
  ButtonRow,
  Disclaimer,
  FirstTapButton,
  ScreenFrame,
  TopBar,
  blurActiveKeyboard
} from "../ui/index.js";
import { attachFormKeyboardFocusHandlers } from "../ui/formKeyboardFocus.js";
import {
  checkSampleMenuAvailable,
  fetchSampleMenuFile
} from "./onboardingHelpers.js";
import "./onboarding.css";

export function MenuAskScreen({
  onSelectFile,
  onSubmitUrl,
  onSkip,
  onBack,
  allowSkip = true,
  showBack = false,
  errorMessage = "",
  sampleAvailable,
  fetchImpl,
  initialLinkMode = false,
  initialUrl = "",
  screenKey = "menu-ask"
}) {
  const cameraInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const bodyRef = useRef(null);
  const urlInputRef = useRef(null);

  const [detectedSample, setDetectedSample] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [localError, setLocalError] = useState("");
  const [linkMode, setLinkMode] = useState(Boolean(initialLinkMode));
  const [urlValue, setUrlValue] = useState(initialUrl || "");
  const [linkFocused, setLinkFocused] = useState(false);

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

  useEffect(() => {
    if (!linkMode || !bodyRef.current) {
      setLinkFocused(false);
      return undefined;
    }
    return attachFormKeyboardFocusHandlers(bodyRef.current, {
      onFocusChange: setLinkFocused
    });
  }, [linkMode]);

  useEffect(() => {
    if (linkMode) {
      urlInputRef.current?.focus?.();
    }
  }, [linkMode]);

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

  const handleSubmitLink = (event) => {
    event?.preventDefault?.();
    const resolved = resolveMenuLinkSubmission(urlValue);
    if (!resolved.ok) {
      setLocalError(resolved.error || MENU_LINK_ERROR_REFUSED);
      return;
    }
    setLocalError("");
    blurActiveKeyboard(urlInputRef.current);
    onSubmitUrl?.(resolved.url);
  };

  const displayedError = localError || errorMessage;
  const hideTrayForKeyboard = linkMode && linkFocused;

  return (
    <ScreenFrame screenKey={screenKey}>
      {showBack && <TopBar onBack={onBack} backLabel="Back" />}
      <div
        ref={bodyRef}
        className={`pc-onb-body${linkMode ? " pc-onb-body--scroll" : ""}`}
      >
        {!hideTrayForKeyboard && <div className="pc-spacer" />}
        {!hideTrayForKeyboard && (
          <div className="pc-onb-tray-wrap">
            <TrayView
              items={[]}
              width="var(--pc-onb-ask-w, 330px)"
              height="var(--pc-onb-ask-h, 247px)"
              animationTrigger={null}
            />
          </div>
        )}
        <h1 className="pc-onb-h1-ask">What’s your mess serving?</h1>
        <p className="pc-sentence pc-sentence--lg">
          {linkMode
            ? "Paste the link to your mess menu page, PDF, or photo."
            : "Photograph the weekly menu on the notice board. A PDF works too."}
        </p>
        {displayedError && (
          <div className="pc-onb-error-row" role="alert">
            <p className="pc-onb-error">{displayedError}</p>
            {linkMode && (
              <button
                type="button"
                className="pc-onb-skip-link pc-onb-skip-link--underlined"
                onClick={() => {
                  setLocalError("");
                  fileInputRef.current?.click();
                }}
              >
                Choose a file
              </button>
            )}
          </div>
        )}
        {!hideTrayForKeyboard && <div className="pc-spacer" />}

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

        {linkMode ? (
          <form className="pc-onb-link-form" noValidate onSubmit={handleSubmitLink}>
            <input
              ref={urlInputRef}
              type="text"
              className="pc-input"
              placeholder="https://"
              aria-label="Menu website link"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              inputMode="url"
              enterKeyHint="go"
              value={urlValue}
              onChange={(e) => {
                setUrlValue(e.target.value);
                if (localError) setLocalError("");
              }}
            />
            <ButtonRow>
              <FirstTapButton
                type="submit"
                className="pc-btn pc-btn--primary"
                disabled={!urlValue.trim()}
                onClick={handleSubmitLink}
              >
                Read the menu
              </FirstTapButton>
              <FirstTapButton
                type="button"
                className="pc-btn pc-btn--secondary"
                onClick={() => {
                  setLocalError("");
                  setLinkMode(false);
                }}
              >
                Back
              </FirstTapButton>
            </ButtonRow>
          </form>
        ) : (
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
            <div className="pc-onb-skip-wrap">
              <button
                type="button"
                className="pc-onb-skip-link pc-onb-skip-link--underlined"
                onClick={() => {
                  setLocalError("");
                  setLinkMode(true);
                }}
                disabled={loadingSample}
              >
                Paste a link
              </button>
              {allowSkip && (
                <button
                  type="button"
                  className="pc-onb-skip-link"
                  onClick={onSkip}
                  disabled={loadingSample}
                >
                  Skip for now
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      <Disclaimer />
    </ScreenFrame>
  );
}
