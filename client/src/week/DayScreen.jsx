import React, { useMemo } from "react";
import { formatDayKey } from "../lib/dayBoundary.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import {
  Button,
  ButtonRow,
  Disclaimer,
  ScreenFrame,
  TopBar
} from "../ui/index.js";
import { buildDaySlots } from "./weekLogic.js";
import "./week.css";

export function DayScreen({
  dayKey = "",
  meals = [],
  skippedMeals = null,
  onBack,
  onBackToToday,
  onOpenMeal,
  onAddMeal,
  onUndoSkip,
  commandBar = null
}) {
  const slots = useMemo(
    () => buildDaySlots(meals, dayKey, skippedMeals),
    [meals, dayKey, skippedMeals]
  );
  const title = dayKey ? formatDayKey(dayKey) : "Day";
  const hasAnyMeals = slots.some((s) => s.hasMeals);
  const hasAnySkipped = slots.some((s) => s.isSkipped);
  const handleBackToToday = onBackToToday || onBack;

  return (
    <ScreenFrame screenKey={`day-${dayKey || "empty"}`}>
      <TopBar onBack={onBack} backLabel="Back to this week" title={title} />

      <div className="pc-body" style={{ gap: "20px" }}>
        <h1 className="pc-week-sr-only" tabIndex={-1} data-screen-heading="">
          {title}
        </h1>

        {slots.map((slot) => {
          if (slot.hasMeals) {
            return (
              <button
                key={slot.mealType}
                type="button"
                className="pc-day-slot"
                onClick={() => onOpenMeal?.(slot.primaryMeal)}
                aria-label={`${slot.label}: ${slot.summaryText}, ${slot.protein} grams of protein. Tap to edit.`}
              >
                <span className="pc-day-slot-main">
                  <span className="pc-day-slot-label">{slot.label}</span>
                  <span className="pc-day-slot-dishes">{slot.summaryText}</span>
                </span>
                <span className="pc-day-slot-protein">
                  {formatNumberUnit(slot.protein, "g")}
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
          New meals added here log to {title}.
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
        <Disclaimer />
      </footer>
    </ScreenFrame>
  );
}

export default DayScreen;
