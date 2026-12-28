import React, { useRef } from "react";
import { AlertIcon, CameraIcon, RefreshIcon } from "./Icons.jsx";

function getStageSubtitle(stageMessage, stage) {
  const normalizedStage = typeof stage === "string" ? stage.toLowerCase() : "";
  const msg = typeof stageMessage === "string" ? stageMessage.toLowerCase() : "";

  if (normalizedStage === "estimating" || msg.includes("estimating")) {
    return "Estimating portion weights";
  }
  if (normalizedStage === "finding" || msg.includes("finding")) {
    return "Reading the main tray only";
  }
  return "Checking photo size and clarity";
}

export function AnalyzeCard({
  isAnalyzing,
  stage,
  stageMessage,
  previewUrl,
  errorMessage,
  canRetry,
  onSelectPhoto,
  onCancel,
  onRetry,
  onDismissError
}) {
  const inputRef = useRef(null);

  const handleTriggerPicker = () => {
    if (isAnalyzing) return;
    inputRef.current?.click();
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    onSelectPhoto(file);
  };

  return (
    <section className="thali-panel" aria-label="Log meal from photo">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        aria-label="Choose or take a meal photo"
        onChange={handleFileChange}
      />

      {isAnalyzing ? (
        <div className="analyze-status" role="status" aria-live="polite">
          {previewUrl && (
            <div className="photo-preview-wrap">
              <img
                src={previewUrl}
                alt="Chosen tray photo preview"
                className="photo-preview-img"
              />
            </div>
          )}
          <div className="analyze-stage">
            <span className="spinner" aria-hidden="true" />
            <div>
              <strong>{stageMessage || "Preparing photo..."}</strong>
              <div className="brand-subtitle">{getStageSubtitle(stageMessage, stage)}</div>
            </div>
          </div>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
        </div>
      ) : (
        <>
          <button type="button" className="btn btn-primary btn-hero" onClick={handleTriggerPicker}>
            <CameraIcon size={24} />
            <span>Snap or upload plate photo</span>
          </button>

          {errorMessage && (
            <div className="notice notice-error" role="alert" style={{ marginTop: "12px", marginBottom: 0 }}>
              <div className="notice-body">
                <AlertIcon size={18} />
                <div>
                  <div>{errorMessage}</div>
                  <div className="error-actions">
                    {canRetry && (
                      <button type="button" className="btn btn-primary" onClick={onRetry}>
                        <RefreshIcon size={18} />
                        <span>Retry</span>
                      </button>
                    )}
                    <button type="button" className="btn btn-secondary" onClick={onDismissError}>
                      Dismiss
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
