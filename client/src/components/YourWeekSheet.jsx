import React from "react";
import { formatNumber } from "../lib/nutrition.js";
import { formatWaterTotal } from "../lib/water.js";
import { computeWeeklySummary } from "../lib/weeklySummary.js";
import { AccessibleSheet } from "./AccessibleSheet.jsx";

export function YourWeekSheet({
  isOpen,
  onClose,
  restoreFocusTo,
  meals = [],
  targets = null,
  waterByDate = {},
  todayKey
}) {
  if (!isOpen) {
    return null;
  }

  const summary = computeWeeklySummary({
    meals,
    targets,
    waterByDate,
    todayKey
  });

  const maxLoggedKcal = Math.max(
    summary.targetKcal || 0,
    ...summary.days.map((d) => d.kcal),
    1
  );
  const maxLoggedProtein = Math.max(
    summary.targetProtein || 0,
    ...summary.days.map((d) => d.protein),
    1
  );

  return (
    <AccessibleSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Your week"
      restoreFocusTo={restoreFocusTo}
    >
      <p className="brand-subtitle" style={{ margin: "0 0 12px" }}>
        {summary.rangeLabel} ·{" "}
        {summary.loggedDaysCount === 0
          ? "No days logged yet"
          : `Averages over ${summary.loggedDaysCount} logged ${summary.loggedDaysCount === 1 ? "day" : "days"}`}
      </p>

      {summary.needsMoreDays ? (
        <div className="notice notice-info" role="status">
          <div className="notice-body">
            <span>{summary.encouragement}</span>
          </div>
        </div>
      ) : (
        <div
          className="card"
          style={{ padding: "12px", marginBottom: "12px", display: "flex", flexDirection: "column", gap: "8px" }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
            <div>
              <div className="brand-subtitle">Daily average calories</div>
              <div className="num" style={{ fontWeight: 800, fontSize: "1.125rem" }}>
                {formatNumber(summary.avgKcal)} kcal
                {summary.targetKcal ? (
                  <span className="brand-subtitle" style={{ fontWeight: 600 }}>
                    {" "}
                    / {formatNumber(summary.targetKcal)} target
                  </span>
                ) : null}
              </div>
            </div>
            <div>
              <div className="brand-subtitle">Daily average protein</div>
              <div className="num" style={{ fontWeight: 800, fontSize: "1.125rem" }}>
                {formatNumber(summary.avgProtein)} g
                {summary.targetProtein ? (
                  <span className="brand-subtitle" style={{ fontWeight: 600 }}>
                    {" "}
                    / {formatNumber(summary.targetProtein)} g target
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {summary.avgWaterMl !== null && (
            <div style={{ borderTop: "1px solid var(--color-border-subtle)", paddingTop: "6px" }}>
              <span className="brand-subtitle">Water daily average ({summary.waterDaysCount} {summary.waterDaysCount === 1 ? "day" : "days"} logged): </span>
              <span className="num" style={{ fontWeight: 700, fontSize: "0.875rem" }}>
                {formatWaterTotal(summary.avgWaterMl)}
              </span>
            </div>
          )}

          {summary.proteinShortfallMeal && (
            <div style={{ borderTop: "1px solid var(--color-border-subtle)", paddingTop: "6px" }}>
              <span className="brand-subtitle">Meal most often short on protein: </span>
              <span style={{ fontWeight: 700, fontSize: "0.875rem" }}>
                {summary.proteinShortfallMeal.label}
              </span>
            </div>
          )}

          <p style={{ margin: "2px 0 0", fontSize: "0.875rem", fontWeight: 600 }}>
            {summary.encouragement}
          </p>
        </div>
      )}

      {summary.needsMoreDays && summary.avgWaterMl !== null && (
        <div className="card" style={{ padding: "10px 12px", marginBottom: "12px" }}>
          <span className="brand-subtitle">Water daily average ({summary.waterDaysCount} {summary.waterDaysCount === 1 ? "day" : "days"} logged): </span>
          <span className="num" style={{ fontWeight: 700, fontSize: "0.875rem" }}>
            {formatWaterTotal(summary.avgWaterMl)}
          </span>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }} aria-label="7-day calories and protein bars">
        {summary.days.map((day) => {
          const kcalBarWidth = summary.targetKcal
            ? day.kcalPct
            : day.hasLogs
              ? Math.min(100, Math.round((day.kcal / maxLoggedKcal) * 100))
              : 0;
          const proteinBarWidth = summary.targetProtein
            ? day.proteinPct
            : day.hasLogs
              ? Math.min(100, Math.round((day.protein / maxLoggedProtein) * 100))
              : 0;

          return (
            <div
              key={day.dayKey}
              className="card"
              style={{
                padding: "8px 10px",
                opacity: day.hasLogs ? 1 : 0.65
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "baseline",
                  gap: "8px",
                  marginBottom: "4px"
                }}
              >
                <span style={{ fontWeight: 700, fontSize: "0.8125rem" }}>
                  {day.shortDay} · {day.dateLabel}
                </span>
                <span className="brand-subtitle num">
                  {day.hasLogs
                    ? `${formatNumber(day.kcal)} kcal · ${formatNumber(day.protein)} g protein`
                    : "Not logged"}
                </span>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <div className="slim-bar-track" aria-hidden="true">
                  <div
                    className="slim-bar-fill slim-bar-kcal"
                    style={{ width: `${kcalBarWidth}%` }}
                  />
                </div>
                <div className="slim-bar-track" aria-hidden="true">
                  <div
                    className="slim-bar-fill slim-bar-protein"
                    style={{ width: `${proteinBarWidth}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </AccessibleSheet>
  );
}
