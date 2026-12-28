import React from "react";
import { AnalyzeCard } from "../components/AnalyzeCard.jsx";
import { BackIcon, ThaliIcon } from "../components/Icons.jsx";
import { QuickLogRow } from "../components/QuickLogRow.jsx";
import { getLogicalDayKey, getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { countMealsOfTypeForDay, formatMealLoggedStatus } from "../lib/quickLog.js";

export function PhotoTab({
  mealType,
  onChangeMealType,
  menuHintsCount = 0,
  isAnalyzing,
  stage,
  stageMessage,
  previewUrl,
  errorMessage,
  canRetry,
  onSelectPhoto,
  onCancel,
  onRetry,
  onDismissError,
  onBackToToday,
  meals = [],
  todayKey,
  lastLoggedStatus = "",
  onDismissStatus,
  plan = null,
  menu = null,
  diet = "nonveg",
  preferences = {},
  favourites = [],
  deviceId,
  onLogQuickMeal,
  onSaveMeal,
  onUndoQuickMeal,
  onDeleteMeal
}) {
  const effectiveDayKey = todayKey || getLogicalDayKey(new Date());
  const existingCount = countMealsOfTypeForDay(meals, mealType, effectiveDayKey);
  const nextStatusPreview =
    existingCount >= 1 ? formatMealLoggedStatus(mealType, existingCount + 1) : "";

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

      {lastLoggedStatus && (
        <div className="notice notice-info" role="status" aria-live="polite">
          <span>{lastLoggedStatus}</span>
          {onDismissStatus && (
            <button type="button" className="btn btn-secondary" onClick={onDismissStatus}>
              Dismiss
            </button>
          )}
        </div>
      )}

      {existingCount >= 1 && !isAnalyzing && (
        <p className="brand-subtitle" role="status" style={{ margin: "0 0 8px" }}>
          {getMealLabel(mealType)} is already logged today — logging another will add it as{" "}
          {nextStatusPreview.toLowerCase()}.
        </p>
      )}

      {menuHintsCount > 0 && (
        <p className="brand-subtitle" style={{ margin: "0 0 10px" }}>
          Using today&apos;s {getMealLabel(mealType).toLowerCase()} menu ({menuHintsCount}{" "}
          {menuHintsCount === 1 ? "dish" : "dishes"}) as name hints.
        </p>
      )}

      <AnalyzeCard
        isAnalyzing={isAnalyzing}
        stage={stage}
        stageMessage={stageMessage}
        previewUrl={previewUrl}
        errorMessage={errorMessage}
        canRetry={canRetry}
        onSelectPhoto={onSelectPhoto}
        onCancel={onCancel}
        onRetry={onRetry}
        onDismissError={onDismissError}
      />

      <div style={{ marginTop: "14px" }}>
        <p className="brand-subtitle" style={{ margin: "0 0 6px", fontWeight: 700 }}>
          Or log without a photo
        </p>
        <QuickLogRow
          mealType={mealType}
          dayKey={effectiveDayKey}
          meals={meals}
          plan={plan}
          menu={menu}
          diet={diet}
          preferences={preferences}
          favourites={favourites}
          deviceId={deviceId}
          disabled={isAnalyzing}
          onLogMeal={onLogQuickMeal || onSaveMeal}
          onUndoMeal={onUndoQuickMeal || onDeleteMeal}
        />
      </div>
    </section>
  );
}
