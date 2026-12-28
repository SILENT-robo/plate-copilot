import React from "react";
import { formatNumber } from "../lib/nutrition.js";

/**
 * Top-down steel thali whose four compartments fill as Breakfast, Lunch, Snacks, and Dinner are logged.
 */
function SteelThaliProgress({ loggedTypes }) {
  const hasBreakfast = loggedTypes.has("breakfast");
  const hasLunch = loggedTypes.has("lunch");
  const hasSnacks = loggedTypes.has("snacks");
  const hasDinner = loggedTypes.has("dinner");
  const filledCount =
    (hasBreakfast ? 1 : 0) +
    (hasLunch ? 1 : 0) +
    (hasSnacks ? 1 : 0) +
    (hasDinner ? 1 : 0);

  return (
    <div className="thali-visual-box" aria-hidden="true">
      <svg width="88" height="88" viewBox="0 0 100 100" fill="none">
        {/* Outer brushed steel rim */}
        <circle cx="50" cy="50" r="46" fill="#dce3ea" stroke="#7d8c9a" strokeWidth="2.5" />
        <circle cx="50" cy="50" r="39" fill="#eef2f6" stroke="#b4c0cc" strokeWidth="1.5" />

        {/* Top-left katori: Breakfast (haldi yellow) */}
        <circle
          cx="34"
          cy="35"
          r="12"
          fill={hasBreakfast ? "#e59a00" : "#e1e7ee"}
          stroke="#7d8c9a"
          strokeWidth="1.6"
        />
        {/* Top-center katori: Snacks (coriander green) */}
        <circle
          cx="50"
          cy="28"
          r="9"
          fill={hasSnacks ? "#1b6b3a" : "#e1e7ee"}
          stroke="#7d8c9a"
          strokeWidth="1.5"
        />
        {/* Top-right katori: Lunch (chilli red) */}
        <circle
          cx="66"
          cy="35"
          r="12"
          fill={hasLunch ? "#b83214" : "#e1e7ee"}
          stroke="#7d8c9a"
          strokeWidth="1.6"
        />
        {/* Divider ridge */}
        <path
          d="M17 52 Q50 47 83 52"
          stroke="#8a97a4"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        {/* Bottom main compartment: Dinner */}
        <path
          d="M21 56 Q50 52 79 56 A32 32 0 0 1 21 56 Z"
          fill={hasDinner ? "#d9a96c" : "#e3e9ef"}
          stroke="#7d8c9a"
          strokeWidth="1.4"
        />
      </svg>
      <span className="thali-visual-caption num">{filledCount}/4 meals</span>
    </div>
  );
}

export function ThaliSummaryCard({
  dayTotals,
  targets,
  loggedMeals,
  isToday = true,
  onOpenSetup
}) {
  const loggedTypes = new Set((loggedMeals || []).map((m) => m?.mealType).filter(Boolean));
  const eatenKcal = Math.round(dayTotals?.kcal || 0);
  const eatenProtein = Math.round(dayTotals?.protein || 0);

  if (!targets || !isToday) {
    return (
      <section className="summary-thali-card" aria-label="Day summary">
        <div className="summary-thali-layout">
          <div className="summary-metrics">
            <div className="metric-block">
              <div className="metric-head">
                <span className="metric-big num">{formatNumber(eatenKcal)}</span>
                <span className="metric-label">kcal eaten</span>
              </div>
              <div className="metric-head">
                <span className="metric-big num">{formatNumber(eatenProtein)}</span>
                <span className="metric-label">g protein eaten</span>
              </div>
            </div>
          </div>
          <SteelThaliProgress loggedTypes={loggedTypes} />
        </div>

        {isToday && !targets && (
          <div className="setup-prompt-line">
            <span>Want daily calorie &amp; protein targets?</span>
            <button type="button" className="setup-link-btn" onClick={onOpenSetup}>
              Set targets
            </button>
          </div>
        )}
      </section>
    );
  }

  const targetKcal = Math.round(targets.kcal || 0);
  const targetProtein = Math.round(targets.protein || 0);
  const kcalLeft = targetKcal - eatenKcal;
  const proteinLeft = targetProtein - eatenProtein;
  const kcalPct = targetKcal > 0 ? Math.min(100, Math.round((eatenKcal / targetKcal) * 100)) : 0;
  const proteinPct =
    targetProtein > 0 ? Math.min(100, Math.round((eatenProtein / targetProtein) * 100)) : 0;

  return (
    <section className="summary-thali-card" aria-label="Today's targets remaining">
      <div className="summary-thali-layout">
        <div className="summary-metrics">
          <div className="metric-block">
            <div className="metric-head">
              <span className="metric-big num">
                {kcalLeft >= 0 ? formatNumber(kcalLeft) : `+${formatNumber(Math.abs(kcalLeft))}`}
              </span>
              <span className="metric-label">
                {kcalLeft >= 0 ? "kcal left" : "kcal over"}
              </span>
              <span className="metric-sub num">of {formatNumber(targetKcal)}</span>
            </div>
            <div className="slim-bar-track" aria-hidden="true">
              <div className="slim-bar-fill slim-bar-kcal" style={{ width: `${kcalPct}%` }} />
            </div>
          </div>

          <div className="metric-block">
            <div className="metric-head">
              <span className="metric-big num">
                {proteinLeft >= 0
                  ? `${formatNumber(proteinLeft)} g`
                  : `+${formatNumber(Math.abs(proteinLeft))} g`}
              </span>
              <span className="metric-label">
                {proteinLeft >= 0 ? "protein left" : "protein over"}
              </span>
              <span className="metric-sub num">of {formatNumber(targetProtein)} g</span>
            </div>
            <div className="slim-bar-track" aria-hidden="true">
              <div
                className="slim-bar-fill slim-bar-protein"
                style={{ width: `${proteinPct}%` }}
              />
            </div>
          </div>
        </div>

        <SteelThaliProgress loggedTypes={loggedTypes} />
      </div>
    </section>
  );
}
