import React, { useEffect, useState } from "react";
import { formatDayKey } from "../lib/dayBoundary.js";
import { CloseIcon } from "./Icons.jsx";

export function WeightModal({ isOpen, dayKey, latestWeightKg, onClose, onSaveWeight }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen) return undefined;
    setValue(
      typeof latestWeightKg === "number" && Number.isFinite(latestWeightKg)
        ? String(latestWeightKg)
        : ""
    );
    setError("");
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, latestWeightKg, onClose]);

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
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="weight-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="sheet-panel">
        <div className="sheet-handle" aria-hidden="true" />
        <div className="sheet-header">
          <div>
            <h2 id="weight-modal-title" className="sheet-title">
              Log weight
            </h2>
            <span className="section-meta">{formatDayKey(dayKey)}</span>
          </div>
          <button
            type="button"
            className="btn-icon"
            aria-label="Close weight modal"
            onClick={onClose}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <div className="modal-field">
            <label htmlFor="weight-input-kg" className="field-label">
              Weight (kg)
            </label>
            <input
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
              autoFocus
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
      </div>
    </div>
  );
}

export function NoteModal({ isOpen, dayKey, initialNote = "", onClose, onSaveNote }) {
  const [text, setText] = useState("");

  useEffect(() => {
    if (!isOpen) return undefined;
    setText(typeof initialNote === "string" ? initialNote : "");
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, initialNote, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    onSaveNote?.(dayKey, text.trim().slice(0, 500));
    onClose?.();
  };

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="note-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="sheet-panel">
        <div className="sheet-handle" aria-hidden="true" />
        <div className="sheet-header">
          <div>
            <h2 id="note-modal-title" className="sheet-title">
              Daily note
            </h2>
            <span className="section-meta">{formatDayKey(dayKey)}</span>
          </div>
          <button
            type="button"
            className="btn-icon"
            aria-label="Close note modal"
            onClick={onClose}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-field">
            <label htmlFor="daily-note-textarea" className="field-label">
              Note
            </label>
            <textarea
              id="daily-note-textarea"
              className="modal-textarea"
              maxLength={500}
              placeholder="How did you feel, workout, sleep, cravings..."
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoFocus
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
      </div>
    </div>
  );
}
