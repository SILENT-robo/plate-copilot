import React, { useRef } from "react";
import { getMealLabel } from "../lib/dayBoundary.js";
import { PlusIcon } from "./Icons.jsx";

export function NextBestBiteCard({ suggestion, onAdd, onDismiss }) {
  const lockRef = useRef(false);

  if (!suggestion) {
    return null;
  }

  const handleAdd = () => {
    if (lockRef.current) return;
    lockRef.current = true;
    try {
      onAdd?.(suggestion);
    } finally {
      window.setTimeout(() => {
        lockRef.current = false;
      }, 350);
    }
  };

  return (
    <section
      className="next-bite-card"
      style={{ padding: "10px 12px", marginBottom: "8px" }}
      aria-label="Next best bite suggestion"
    >
      <div className="next-bite-head" style={{ marginBottom: "4px" }}>
        <span className="next-bite-badge">Next best bite</span>
        {suggestion.mealType && (
          <span className="brand-subtitle">{getMealLabel(suggestion.mealType)}</span>
        )}
      </div>

      <div className="next-bite-body" style={{ gap: "8px" }}>
        <span style={{ fontSize: "0.875rem", fontWeight: 700, flex: "1 1 180px" }}>
          {suggestion.text}
        </span>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ minHeight: "38px", padding: "6px 12px", fontSize: "0.875rem" }}
            onClick={handleAdd}
          >
            <PlusIcon size={16} />
            <span>Add</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ minHeight: "38px", padding: "6px 10px", fontSize: "0.8125rem" }}
            onClick={() => onDismiss?.(suggestion.mealId)}
          >
            Not now
          </button>
        </div>
      </div>
    </section>
  );
}
