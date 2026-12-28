import React, { useEffect, useMemo, useRef, useState } from "react";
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
  note = "",
  onBack,
  onOpenMeal,
  onAddMeal,
  onSaveNote
}) {
  const [isEditingNote, setIsEditingNote] = useState(false);
  const [draftNote, setDraftNote] = useState(note || "");
  const noteInputRef = useRef(null);

  useEffect(() => {
    if (!isEditingNote) {
      setDraftNote(note || "");
    }
  }, [note, dayKey, isEditingNote]);

  useEffect(() => {
    if (isEditingNote && noteInputRef.current) {
      noteInputRef.current.focus();
    }
  }, [isEditingNote]);

  const slots = useMemo(() => buildDaySlots(meals, dayKey), [meals, dayKey]);
  const title = dayKey ? formatDayKey(dayKey) : "Day";
  const hasAnyMeals = slots.some((s) => s.hasMeals);

  const handleStartEdit = () => {
    setDraftNote(note || "");
    setIsEditingNote(true);
  };

  const handleCancelEdit = () => {
    setDraftNote(note || "");
    setIsEditingNote(false);
  };

  const handleSave = (e) => {
    e?.preventDefault();
    onSaveNote?.(dayKey, draftNote.trim());
    setIsEditingNote(false);
  };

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

        {!hasAnyMeals && (
          <p className="pc-sentence pc-sentence--muted" style={{ fontSize: "15px" }}>
            No meals were logged on this day.
          </p>
        )}

        <section className="pc-day-note" aria-labelledby="pc-day-note-heading">
          <h2 id="pc-day-note-heading" className="pc-day-note-title">
            Note
          </h2>

          {isEditingNote ? (
            <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <textarea
                ref={noteInputRef}
                className="pc-textarea"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                maxLength={500}
                rows={3}
                placeholder="Write a short note about this day"
                aria-label="Day note"
              />
              <ButtonRow>
                <Button variant="primary" type="submit">
                  Save note
                </Button>
                <Button variant="secondary" onClick={handleCancelEdit}>
                  Cancel
                </Button>
              </ButtonRow>
            </form>
          ) : (
            <p className={`pc-day-note-text${note ? "" : " pc-day-note-muted"}`}>
              {note || "No note for this day."}
            </p>
          )}
        </section>

        <div className="pc-spacer" />
      </div>

      {!isEditingNote && (
        <footer className="pc-footer">
          <ButtonRow>
            <Button variant="secondary" onClick={() => onAddMeal?.(dayKey)}>
              Add a meal
            </Button>
            <Button variant="secondary" onClick={handleStartEdit}>
              Edit note
            </Button>
          </ButtonRow>
          <Disclaimer />
        </footer>
      )}
      {isEditingNote && (
        <footer className="pc-footer">
          <Disclaimer />
        </footer>
      )}
    </ScreenFrame>
  );
}

export default DayScreen;
