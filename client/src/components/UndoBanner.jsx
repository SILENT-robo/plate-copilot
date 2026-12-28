import React from "react";
import { getMealLabel } from "../lib/dayBoundary.js";
import { CloseIcon } from "./Icons.jsx";

export function UndoBanner({ undoEntry, onUndo, onDismiss }) {
  if (!undoEntry) return null;
  const label = getMealLabel(undoEntry.meal?.mealType);
  const message = undoEntry.message || `${label} deleted`;

  return (
    <div className="undo-toast-wrap" role="status" aria-live="polite">
      <div className="undo-toast">
        <span className="undo-toast-text">{message}</span>
        <div className="undo-toast-actions">
          <button type="button" className="btn-undo" onClick={onUndo}>
            Undo
          </button>
          <button
            type="button"
            className="btn-toast-close"
            aria-label="Dismiss delete notice"
            onClick={onDismiss}
          >
            <CloseIcon size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}
