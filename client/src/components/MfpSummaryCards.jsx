import React, { useState } from "react";
import { MEAL_TYPES } from "../lib/dayBoundary.js";
import { formatNumber } from "../lib/nutrition.js";
import { SwapArrowsIcon, ThaliIcon } from "./Icons.jsx";

const MACRO_MODES = ["eaten", "left", "percent"];

const MODE_LABELS = {
  eaten: "Showing grams eaten. Tap to show grams left.",
  left: "Showing grams left. Tap to show percentage.",
  percent: "Showing percentage. Tap to show grams eaten."
};

const MACRO_DEFS = [
  { key: "carbs", label: "Carbs", color: "var(--color-carbs)", kcalPerGram: 4 },
  { key: "fat", label: "Fat", color: "var(--color-fat)", kcalPerGram: 9 },
  { key: "protein", label: "Protein", color: "var(--color-protein)", kcalPerGram: 4 }
];

export function MfpSummaryCards({
  dayTotals = { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  targets = null,
  loggedMeals = [],
  isToday = true,
  onOpenSetup
}) {
  const [macroMode, setMacroMode] = useState("eaten");

  const eatenKcal = Math.round(Number(dayTotals?.kcal) || 0);
  const hasTargets = Boolean(
    targets && typeof targets.kcal === "number" && Number.isFinite(targets.kcal) && targets.kcal > 0
  );
  const targetKcal = hasTargets ? Math.round(targets.kcal) : 0;
  const kcalDiff = hasTargets ? targetKcal - eatenKcal : 0;
  const kcalPct = hasTargets ? Math.min(100, Math.max(0, (eatenKcal / targetKcal) * 100)) : 0;
  const isOverKcal = hasTargets && kcalDiff < 0;

  const loggedMealTypes = new Set(
    (Array.isArray(loggedMeals) ? loggedMeals : [])
      .map((m) => m?.mealType)
      .filter((t) => MEAL_TYPES.includes(t))
  );
  const loggedSlotsCount = loggedMealTypes.size;

  const cycleMacroMode = () => {
    setMacroMode((prev) => {
      const idx = MACRO_MODES.indexOf(prev);
      return MACRO_MODES[(idx + 1) % MACRO_MODES.length];
    });
  };

  const totalMacroKcal = MACRO_DEFS.reduce(
    (sum, def) => sum + Math.max(0, Number(dayTotals?.[def.key]) || 0) * def.kcalPerGram,
    0
  );

  return (
    <>
      <section className="mfp-card" aria-label="Daily calories summary">
        <div className="mfp-card-title">
          <span>Calories</span>
          {hasTargets && (
            <span className="mfp-thali-pill" aria-label={`${loggedSlotsCount} of 4 meals logged`}>
              <ThaliIcon size={16} />
              <span className="num">{loggedSlotsCount}/4 meals</span>
            </span>
          )}
        </div>

        {hasTargets ? (
          <>
            <div className="mfp-cal-row">
              <div className="mfp-cal-main">
                <div className="mfp-cal-sub">
                  <span className="num">{formatNumber(eatenKcal)}</span> cal /{" "}
                  <span className="num">{formatNumber(targetKcal)}</span>
                </div>
              </div>
              <div
                className="mfp-cal-left num"
                style={isOverKcal ? { color: "var(--color-danger)" } : undefined}
              >
                {isOverKcal
                  ? `+${formatNumber(Math.abs(kcalDiff))} over`
                  : `${formatNumber(kcalDiff)} left`}
              </div>
            </div>

            <div
              className="mfp-bar-track"
              role="progressbar"
              aria-label="Calories consumed"
              aria-valuemin={0}
              aria-valuemax={targetKcal}
              aria-valuenow={eatenKcal}
            >
              <div
                className="mfp-bar-fill"
                style={{
                  width: `${kcalPct}%`,
                  backgroundColor: isOverKcal ? "var(--color-danger)" : "var(--color-accent)"
                }}
              />
            </div>
          </>
        ) : (
          <div className="mfp-cal-row" style={{ marginBottom: 0 }}>
            <div className="mfp-cal-main">
              <div className="mfp-cal-left num">{formatNumber(eatenKcal)} cal eaten</div>
              <div className="mfp-cal-sub">
                {loggedSlotsCount}/4 meal slots logged
              </div>
            </div>
            {isToday && onOpenSetup && (
              <button type="button" className="btn btn-primary" onClick={onOpenSetup}>
                Set targets
              </button>
            )}
          </div>
        )}
      </section>

      <section className="mfp-card" aria-label="Daily macros summary">
        <div className="mfp-card-title" style={{ marginBottom: 0 }}>
          <span>Macros</span>
          <button
            type="button"
            className="mfp-swap-btn"
            aria-label={MODE_LABELS[macroMode]}
            title={`Mode: ${macroMode}`}
            onClick={cycleMacroMode}
          >
            <SwapArrowsIcon size={16} />
          </button>
        </div>

        <div className="mfp-macro-grid">
          {MACRO_DEFS.map((def) => {
            const eaten = Math.round(Number(dayTotals?.[def.key]) || 0);
            const rawTarget = hasTargets ? Number(targets?.[def.key]) : NaN;
            const hasMacroTarget = Number.isFinite(rawTarget) && rawTarget > 0;
            const targetVal = hasMacroTarget ? Math.round(rawTarget) : 0;
            const leftVal = hasMacroTarget ? targetVal - eaten : 0;
            const isOver = hasMacroTarget && leftVal < 0;

            let barPct = 0;
            if (hasMacroTarget) {
              barPct = Math.min(100, Math.max(0, (eaten / targetVal) * 100));
            } else if (totalMacroKcal > 0) {
              barPct = Math.min(
                100,
                Math.max(0, ((eaten * def.kcalPerGram) / totalMacroKcal) * 100)
              );
            }

            let primaryText = `${formatNumber(eaten)} g`;
            let secondaryText = "";

            if (macroMode === "eaten") {
              primaryText = hasMacroTarget
                ? `${formatNumber(eaten)} g / ${formatNumber(targetVal)}`
                : `${formatNumber(eaten)} g`;
            } else if (macroMode === "left") {
              if (hasMacroTarget) {
                primaryText = isOver
                  ? `+${formatNumber(Math.abs(leftVal))} g over`
                  : `${formatNumber(leftVal)} g left`;
              } else {
                primaryText = `${formatNumber(eaten)} g`;
                secondaryText = "No target";
              }
            } else if (macroMode === "percent") {
              const pctVal = hasMacroTarget
                ? Math.round((eaten / targetVal) * 100)
                : totalMacroKcal > 0
                  ? Math.round(((eaten * def.kcalPerGram) / totalMacroKcal) * 100)
                  : 0;
              primaryText = `${pctVal}%`;
              secondaryText = hasMacroTarget ? "of goal" : "of kcal";
            }

            return (
              <div key={def.key} className="mfp-macro-col">
                <span
                  style={{
                    fontSize: "var(--text-xs)",
                    fontWeight: 700,
                    color: def.color
                  }}
                >
                  {def.label}
                </span>
                <span
                  className="num"
                  style={{
                    fontSize: "var(--text-sm)",
                    fontWeight: 800,
                    color:
                      macroMode === "left" && isOver
                        ? "var(--color-danger)"
                        : "var(--color-text-primary)",
                    whiteSpace: "nowrap"
                  }}
                >
                  {primaryText}
                </span>
                <div className="mfp-bar-track" style={{ height: "6px" }}>
                  <div
                    className="mfp-bar-fill"
                    style={{
                      width: `${barPct}%`,
                      backgroundColor: isOver ? "var(--color-danger)" : def.color
                    }}
                  />
                </div>
                {secondaryText && (
                  <span style={{ fontSize: "0.6875rem", color: "var(--color-text-secondary)" }}>
                    {secondaryText}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
