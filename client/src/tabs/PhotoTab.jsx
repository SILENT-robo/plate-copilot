import React from "react";
import { AnalyzeCard } from "../components/AnalyzeCard.jsx";
import { BackIcon, ThaliIcon } from "../components/Icons.jsx";
import { getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";

export function PhotoTab({
  mealType,
  onChangeMealType,
  menuHintsCount = 0,
  isAnalyzing,
  stageMessage,
  previewUrl,
  errorMessage,
  canRetry,
  onSelectPhoto,
  onCancel,
  onRetry,
  onDismissError,
  onBackToToday
}) {
  return (
    <section aria-labelledby="photo-tab-heading">
      <header className="app-header">
        <div className="brand">
          <ThaliIcon size={28} />
          <div>
            <h1 id="photo-tab-heading" className="brand-title">
              Log tray photo
            </h1>
            <p className="brand-subtitle">One tap — meal logs itself</p>
          </div>
        </div>
        <button type="button" className="btn btn-secondary" onClick={onBackToToday}>
          <BackIcon size={18} />
          <span>Today</span>
        </button>
      </header>

      <div className="meal-type-pills" role="group" aria-label="Meal time">
        {MEAL_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            className="meal-pill"
            aria-pressed={mealType === type}
            disabled={isAnalyzing}
            onClick={() => onChangeMealType(type)}
          >
            {getMealLabel(type)}
          </button>
        ))}
      </div>

      {menuHintsCount > 0 && (
        <p className="brand-subtitle" style={{ margin: "0 0 10px" }}>
          Using today&apos;s {getMealLabel(mealType).toLowerCase()} menu ({menuHintsCount}{" "}
          {menuHintsCount === 1 ? "dish" : "dishes"}) as name hints.
        </p>
      )}

      <AnalyzeCard
        isAnalyzing={isAnalyzing}
        stageMessage={stageMessage}
        previewUrl={previewUrl}
        errorMessage={errorMessage}
        canRetry={canRetry}
        onSelectPhoto={onSelectPhoto}
        onCancel={onCancel}
        onRetry={onRetry}
        onDismissError={onDismissError}
      />
    </section>
  );
}
