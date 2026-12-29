import React, { useMemo } from "react";
import { formatCompactDayKey, formatDayKey } from "../lib/dayBoundary.js";
import { calculateMealTotals, formatAllFourMacrosLine } from "../lib/nutrition.js";
import { TrayView } from "../tray/TrayView.jsx";
import {
  BackIcon,
  Button,
  ButtonRow,
  Disclaimer,
  MenuIcon,
  ScreenFrame
} from "../ui/index.js";
import { clearMonthViewReturnState } from "./monthLogic.js";
import { buildDaySlots } from "./weekLogic.js";
import "../home/home.css";
import "./week.css";

export function DayScreen({
  dayKey = "",
  meals = [],
  skippedMeals = null,
  onBack,
  onBackToToday,
  onOpenWeek,
  onOpenProgress,
  onOpenMore,
  onOpenMeal,
  onAddMeal,
  onUndoSkip,
  commandBar = null
}) {
  const slots = useMemo(
    () => buildDaySlots(meals, dayKey, skippedMeals),
    [meals, dayKey, skippedMeals]
  );
  const fullDateLabel = dayKey ? formatDayKey(dayKey) : "Day";
  const compactDateLabel = dayKey ? formatCompactDayKey(dayKey) : "Day";
  const hasAnyMeals = slots.some((s) => s.hasMeals);
  const hasAnySkipped = slots.some((s) => s.isSkipped);
  const allDayItems = useMemo(() => {
    const out = [];
    for (const slot of slots) {
      if (!slot.hasMeals) continue;
      const slotMeals = Array.isArray(slot.meals) && slot.meals.length > 0
        ? slot.meals
        : slot.primaryMeal
          ? [slot.primaryMeal]
          : [];
      for (const meal of slotMeals) {
        if (!Array.isArray(meal?.items)) continue;
        for (const it of meal.items) {
          if (it && typeof it === "object") out.push(it);
        }
      }
    }
    return out;
  }, [slots]);
  const dayTotals = useMemo(
    () => calculateMealTotals(allDayItems),
    [allDayItems]
  );
  const handleBackToToday = () => {
    clearMonthViewReturnState();
    (onBackToToday || onBack)?.();
  };

  return (
    <ScreenFrame screenKey={`day-${dayKey || "empty"}`}>
      <header className="pc-home-header">
        <div className="pc-home-topbar pc-day-topbar">
          <div className="pc-home-topbar-left">
            {onBack && (
              <button
                type="button"
                className="pc-topbar-back pc-day-back-btn"
                aria-label="Back"
                onClick={onBack}
              >
                <BackIcon />
              </button>
            )}
            <button
              type="button"
              className="pc-home-date-btn"
              aria-label={fullDateLabel}
              onClick={onOpenWeek || onBack}
            >
              {compactDateLabel}
            </button>
            <button
              type="button"
              className="pc-home-day-toggle-btn"
              onClick={handleBackToToday}
            >
              Today
            </button>
          </div>
          <div className="pc-home-topbar-right">
            <button
              type="button"
              className="pc-home-progress-btn"
              onClick={onOpenProgress || onOpenWeek || onBack}
            >
              <span className="pc-home-progress-full">Track your progress</span>
              <span className="pc-home-progress-short">Progress</span>
            </button>
            <button
              type="button"
              className="pc-home-menu-btn"
              aria-label="Everything else"
              onClick={onOpenMore}
            >
              <MenuIcon />
            </button>
          </div>
        </div>
      </header>

      <div className="pc-body" style={{ gap: "20px" }}>
        <h1 className="pc-week-sr-only" tabIndex={-1} data-screen-heading="">
          {fullDateLabel}
        </h1>

        {hasAnyMeals && (
          <div className="pc-day-summary">
            <p className="pc-day-summary-line">
              {formatAllFourMacrosLine(dayTotals)}
            </p>
            {dayTotals.missingMacrosNotice && (
              <p className="pc-progress-meal-notice">
                {dayTotals.missingMacrosNotice}
              </p>
            )}
          </div>
        )}

        {hasAnyMeals && allDayItems.length > 0 && (
          <div style={{ alignSelf: "center", width: "100%", maxWidth: "342px", flex: "none" }}>
            <TrayView items={allDayItems} interactive={true} height={200} width="100%" />
          </div>
        )}

        {slots.map((slot) => {
          if (slot.hasMeals) {
            const noticeSuffix = slot.missingMacrosNotice
              ? `, ${slot.missingMacrosNotice}`
              : "";
            return (
              <button
                key={slot.mealType}
                type="button"
                className="pc-day-slot"
                onClick={() => onOpenMeal?.(slot.primaryMeal)}
                aria-label={`${slot.label}: ${slot.summaryText}, ${slot.kcalLabel}, ${slot.macroLine}${noticeSuffix}. Tap to edit.`}
              >
                <span className="pc-day-slot-main">
                  <span className="pc-day-slot-label">{slot.label}</span>
                  <span className="pc-day-slot-dishes">{slot.summaryText}</span>
                  <span className="pc-progress-meal-macros">
                    {slot.macroLine}
                  </span>
                  {slot.missingMacrosNotice && (
                    <span className="pc-progress-meal-notice">
                      {slot.missingMacrosNotice}
                    </span>
                  )}
                </span>
                <span className="pc-day-slot-protein pc-day-slot-kcal">
                  {slot.kcalLabel}
                </span>
              </button>
            );
          }

          if (slot.isSkipped) {
            return (
              <div key={slot.mealType} className="pc-day-slot">
                <span className="pc-day-slot-main">
                  <span className="pc-day-slot-label">{slot.label}</span>
                  <span className="pc-day-slot-dishes pc-day-slot-empty">
                    {slot.skippedLabel}
                  </span>
                </span>
                {onUndoSkip ? (
                  <button
                    type="button"
                    className="pc-day-skip-undo"
                    onClick={() => onUndoSkip(slot.mealType, dayKey)}
                  >
                    Undo
                  </button>
                ) : (
                  <span className="pc-day-slot-protein pc-day-slot-empty">—</span>
                )}
              </div>
            );
          }

          return (
            <div key={slot.mealType} className="pc-day-slot">
              <span className="pc-day-slot-main">
                <span className="pc-day-slot-label">{slot.label}</span>
                <span className="pc-day-slot-dishes pc-day-slot-empty">
                  Not logged
                </span>
              </span>
              <span className="pc-day-slot-protein pc-day-slot-empty">—</span>
            </div>
          );
        })}

        {!hasAnyMeals && !hasAnySkipped && (
          <p className="pc-sentence pc-sentence--muted" style={{ fontSize: "15px" }}>
            No meals were logged on this day.
          </p>
        )}

        <p className="pc-sentence pc-sentence--muted" style={{ fontSize: "14px" }}>
          New meals added here log to {fullDateLabel}.
        </p>

        <div className="pc-spacer" />
      </div>

      <footer className="pc-footer">
        <ButtonRow>
          <Button variant="secondary" onClick={() => onAddMeal?.(dayKey)}>
            Add a meal
          </Button>
          <Button variant="secondary" onClick={() => handleBackToToday?.()}>
            Back to today
          </Button>
        </ButtonRow>
        {commandBar}
        {!commandBar && <Disclaimer />}
      </footer>
    </ScreenFrame>
  );
}

export default DayScreen;
