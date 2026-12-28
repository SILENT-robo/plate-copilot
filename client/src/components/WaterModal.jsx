import React, { useEffect, useState } from "react";
import { formatDayKey } from "../lib/dayBoundary.js";
import { formatNumber } from "../lib/nutrition.js";
import { CloseIcon, MinusIcon, RefreshIcon, WaterDropIcon } from "./Icons.jsx";

const DEFAULT_GOAL_ML = 2500;
const MIN_GOAL_ML = 500;
const MAX_GOAL_ML = 6000;
const MAX_ML = 10000;

export function WaterModal({ isOpen, dayKey, waterEntry, onClose, onUpdateWater }) {
  const [customMl, setCustomMl] = useState("");
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState(String(DEFAULT_GOAL_ML));
  const [error, setError] = useState("");

  const currentMl = Math.max(0, Math.round(Number(waterEntry?.ml) || 0));
  const currentGoal =
    typeof waterEntry?.goalMl === "number" && Number.isFinite(waterEntry.goalMl) && waterEntry.goalMl >= MIN_GOAL_ML
      ? Math.round(waterEntry.goalMl)
      : DEFAULT_GOAL_ML;

  useEffect(() => {
    if (!isOpen) return undefined;
    setGoalDraft(String(currentGoal));
    setEditingGoal(false);
    setCustomMl("");
    setError("");
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, currentGoal, onClose]);

  if (!isOpen) return null;

  const pct = Math.min(100, Math.max(0, (currentMl / currentGoal) * 100));

  const updateMl = (nextVal) => {
    const clamped = Math.min(MAX_ML, Math.max(0, Math.round(nextVal)));
    onUpdateWater?.(dayKey, { ml: clamped, goalMl: currentGoal });
  };

  const handleAddCustom = (e) => {
    e.preventDefault();
    const num = Number(customMl);
    if (!Number.isFinite(num) || num <= 0) {
      setError("Enter a positive amount in ml.");
      return;
    }
    setError("");
    updateMl(currentMl + num);
    setCustomMl("");
  };

  const handleSaveGoal = (e) => {
    e.preventDefault();
    const num = Number(goalDraft);
    if (!Number.isFinite(num) || num < MIN_GOAL_ML || num > MAX_GOAL_ML) {
      setError(`Daily goal must be between ${formatNumber(MIN_GOAL_ML)} and ${formatNumber(MAX_GOAL_ML)} ml.`);
      return;
    }
    setError("");
    onUpdateWater?.(dayKey, { ml: currentMl, goalMl: Math.round(num) });
    setEditingGoal(false);
  };

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="water-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="sheet-panel">
        <div className="sheet-handle" aria-hidden="true" />
        <div className="sheet-header">
          <div>
            <h2 id="water-modal-title" className="sheet-title">
              Water
            </h2>
            <span className="section-meta">{formatDayKey(dayKey)}</span>
          </div>
          <button
            type="button"
            className="btn-icon"
            aria-label="Close water tracker"
            onClick={onClose}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <div
          className="mfp-card"
          style={{
            textAlign: "center",
            backgroundColor: "var(--color-accent-soft)",
            borderColor: "#c9dffe"
          }}
        >
          <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", color: "var(--color-accent)", fontWeight: 700, fontSize: "var(--text-xs)" }}>
            <WaterDropIcon size={18} />
            <span>Total Volume</span>
          </div>
          <div className="num" style={{ fontSize: "2rem", fontWeight: 800, color: "var(--color-text-primary)", margin: "4px 0" }}>
            {formatNumber(currentMl)} ml
          </div>
          <div className="mfp-bar-track" style={{ height: "10px", marginBottom: "8px", backgroundColor: "#dcebff" }}>
            <div className="mfp-bar-fill" style={{ width: `${pct}%` }} />
          </div>

          {!editingGoal ? (
            <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <span className="section-meta num" style={{ fontWeight: 700 }}>
                Daily Goal: {formatNumber(currentGoal)} ml
              </span>
              <button
                type="button"
                className="mfp-text-link"
                onClick={() => {
                  setGoalDraft(String(currentGoal));
                  setEditingGoal(true);
                }}
              >
                Edit
              </button>
            </div>
          ) : (
            <form onSubmit={handleSaveGoal} style={{ display: "flex", gap: "8px", justifyContent: "center", marginTop: "6px" }}>
              <input
                type="number"
                inputMode="numeric"
                className="modal-input num"
                style={{ maxWidth: "120px" }}
                min={MIN_GOAL_ML}
                max={MAX_GOAL_ML}
                step="50"
                aria-label="Daily water goal in ml"
                value={goalDraft}
                onChange={(e) => setGoalDraft(e.target.value)}
              />
              <button type="submit" className="btn btn-primary">
                Save
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setEditingGoal(false)}>
                Cancel
              </button>
            </form>
          )}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "8px", marginBottom: "12px" }}>
          {[250, 500, 1000].map((amount) => (
            <button
              key={amount}
              type="button"
              className="btn btn-primary num"
              style={{ minHeight: "52px", fontSize: "var(--text-sm)" }}
              onClick={() => updateMl(currentMl + amount)}
            >
              +{formatNumber(amount)} ml
            </button>
          ))}
        </div>

        <form onSubmit={handleAddCustom} style={{ display: "flex", gap: "8px", marginBottom: "12px" }}>
          <input
            type="number"
            inputMode="numeric"
            min="1"
            max="5000"
            className="modal-input num"
            placeholder="Custom amount (ml)"
            aria-label="Custom water amount in ml"
            value={customMl}
            onChange={(e) => setCustomMl(e.target.value)}
          />
          <button type="submit" className="btn btn-secondary" style={{ whiteSpace: "nowrap" }}>
            Add
          </button>
        </form>

        {error && (
          <p role="alert" style={{ color: "var(--color-danger)", fontSize: "var(--text-sm)", margin: "0 0 12px" }}>
            {error}
          </p>
        )}

        <div style={{ display: "flex", gap: "8px" }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ flex: 1 }}
            disabled={currentMl === 0}
            onClick={() => updateMl(currentMl - 250)}
          >
            <MinusIcon size={16} />
            <span>-250 ml</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ flex: 1 }}
            disabled={currentMl === 0}
            onClick={() => updateMl(0)}
          >
            <RefreshIcon size={16} />
            <span>Reset</span>
          </button>
        </div>
      </div>
    </div>
  );
}
