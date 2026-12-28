import React, { useEffect, useRef, useState } from "react";
import { formatDayKey } from "../lib/dayBoundary.js";
import { AccessibleSheet } from "./AccessibleSheet.jsx";

export function WeightModal({ isOpen, dayKey, latestWeightKg, onClose, onSaveWeight }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setValue(
      typeof latestWeightKg === "number" && Number.isFinite(latestWeightKg)
        ? String(latestWeightKg)
        : ""
    );
    setError("");
  }, [isOpen, latestWeightKg]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const num = Number(value);
    if (!Number.isFinite(num) || num < 20 || num > 300) {
      setError("Enter a weight between 20 and 300 kg.");
      return;
    }
    setError("");
    onSaveWeight?.(dayKey, Math.round(num * 10) / 10);
    onClose?.();
  };

  return (
    <AccessibleSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Log weight"
      titleId="weight-modal-title"
      subtitle={formatDayKey(dayKey)}
      closeAriaLabel="Close weight modal"
      initialFocusRef={inputRef}
    >
      <form onSubmit={handleSubmit} noValidate>
        <div className="modal-field">
          <label htmlFor="weight-input-kg" className="field-label">
            Weight (kg)
          </label>
          <input
            ref={inputRef}
            id="weight-input-kg"
            type="number"
            inputMode="decimal"
            min="20"
            max="300"
            step="0.1"
            className="modal-input num"
            placeholder="e.g. 68.5"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>

        <p className="section-meta" style={{ margin: "0 0 12px" }}>
          Saved only in this browser. Never sent to the server.
        </p>

        {error && (
          <p role="alert" style={{ color: "var(--color-danger)", fontSize: "var(--text-sm)", margin: "0 0 12px" }}>
            {error}
          </p>
        )}

        <div style={{ display: "flex", gap: "8px" }}>
          <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
            Save weight
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </AccessibleSheet>
  );
}

export function NoteModal({ isOpen, dayKey, initialNote = "", onClose, onSaveNote }) {
  const [text, setText] = useState("");
  const textareaRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setText(typeof initialNote === "string" ? initialNote : "");
  }, [isOpen, initialNote]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    onSaveNote?.(dayKey, text.trim().slice(0, 500));
    onClose?.();
  };

  return (
    <AccessibleSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Daily note"
      titleId="note-modal-title"
      subtitle={formatDayKey(dayKey)}
      closeAriaLabel="Close note modal"
      initialFocusRef={textareaRef}
    >
      <form onSubmit={handleSubmit}>
        <div className="modal-field">
          <label htmlFor="daily-note-textarea" className="field-label">
            Note
          </label>
          <textarea
            ref={textareaRef}
            id="daily-note-textarea"
            className="modal-textarea"
            maxLength={500}
            placeholder="How did you feel, workout, sleep, cravings..."
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
            <span className="section-meta">Saved only in this browser.</span>
            <span className="section-meta num">{text.length}/500</span>
          </div>
        </div>

        <div style={{ display: "flex", gap: "8px" }}>
          <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
            Save note
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </AccessibleSheet>
  );
}
