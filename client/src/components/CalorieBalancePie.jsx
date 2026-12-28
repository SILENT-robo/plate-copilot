import React from "react";
import { formatNumber } from "../lib/nutrition.js";
import "../tabs/WorkoutTab.css";

const DEFAULT_SEGMENTS = [
  { key: "existing", label: "Existing burn", value: 0, color: "#64748b", pct: 0 },
  { key: "workout", label: "Workout burn", value: 0, color: "#16803c", pct: 0 },
  { key: "incoming", label: "Incoming meals", value: 0, color: "#0066ee", pct: 0 },
  { key: "needed", label: "Burn needed", value: 0, color: "#e59a00", pct: 0 }
];

const SEGMENT_SUBTITLES = {
  existing: "BMR + daily living",
  workout: "Logged workouts today",
  incoming: "Logged food today"
};

export function CalorieBalancePie({ balance, compact = false, onOpenWorkout }) {
  const safeBalance = balance || {};
  const existingBurnKcal = Math.round(safeBalance.existingBurnKcal || 0);
  const workoutBurnKcal = Math.round(safeBalance.workoutBurnKcal || 0);
  const totalBurnKcal = Math.round(safeBalance.totalBurnKcal ?? existingBurnKcal + workoutBurnKcal);
  const incomingMealsKcal = Math.round(safeBalance.incomingMealsKcal || 0);
  const baseTargetKcal = Math.round(safeBalance.baseTargetKcal || 0);
  const workoutBurnNeededKcal = Math.round(safeBalance.workoutBurnNeededKcal || 0);
  const suggestedDailyBurnKcal = Math.round(safeBalance.suggestedDailyBurnKcal || 180);

  const segments =
    Array.isArray(safeBalance.pieSegments) && safeBalance.pieSegments.length > 0
      ? safeBalance.pieSegments
      : DEFAULT_SEGMENTS;

  const totalValue = segments.reduce((sum, seg) => sum + (seg?.value > 0 ? seg.value : 0), 0);
  const activeSegments = segments.filter((seg) => seg && seg.value > 0);

  const svgSize = compact ? 124 : 156;
  const strokeWidth = compact ? 16 : 20;
  const radius = (svgSize - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const center = svgSize / 2;

  const netKcal = incomingMealsKcal - totalBurnKcal;
  const hasTarget = baseTargetKcal > 0;
  const formattedNet =
    netKcal > 0 ? `+${formatNumber(netKcal)}` : formatNumber(netKcal);

  let cumulativeFraction = 0;
  const arcs =
    totalValue > 0
      ? activeSegments.map((seg) => {
          const fraction = seg.value / totalValue;
          const gap = activeSegments.length > 1 ? 2 : 0;
          const rawLength = fraction * circumference;
          const dashLength = Math.max(0, rawLength - gap);
          const dashOffset = -cumulativeFraction * circumference;
          cumulativeFraction += fraction;
          return {
            key: seg.key,
            color: seg.color,
            dashArray: `${dashLength} ${Math.max(0, circumference - dashLength)}`,
            dashOffset
          };
        })
      : [];

  const ariaSummary = hasTarget
    ? `Daily calorie balance: Net ${formattedNet} kcal. Existing burn ${formatNumber(existingBurnKcal)} kcal, workout burn ${formatNumber(workoutBurnKcal)} kcal, incoming meals ${formatNumber(incomingMealsKcal)} kcal, burn needed ${formatNumber(workoutBurnNeededKcal)} kcal.`
    : `Daily calorie balance: Set targets in Profile to calculate burn needed. Existing burn ${formatNumber(existingBurnKcal)} kcal, workout burn ${formatNumber(workoutBurnKcal)} kcal, incoming meals ${formatNumber(incomingMealsKcal)} kcal.`;

  return (
    <section
      className={`cb-pie-card${compact ? " cb-pie-card-compact" : ""}`}
      aria-label="Daily calorie balance"
    >
      <div className="cb-pie-header">
        <div>
          <h2 className="cb-pie-title">Daily Calorie Balance</h2>
          <span className="cb-pie-subtitle num">
            {hasTarget
              ? `Goal ${formatNumber(baseTargetKcal + workoutBurnKcal)} kcal intake`
              : "Set your targets for personalized burn"}
          </span>
        </div>
        {compact && typeof onOpenWorkout === "function" ? (
          <button
            type="button"
            className="cb-pie-action-link"
            onClick={onOpenWorkout}
          >
            Log workout →
          </button>
        ) : null}
      </div>

      <div className={`cb-pie-body${compact ? " cb-pie-body-compact" : ""}`}>
        <div className="cb-donut-wrap" style={{ width: svgSize, height: svgSize }}>
          <svg
            width={svgSize}
            height={svgSize}
            viewBox={`0 0 ${svgSize} ${svgSize}`}
            role="img"
            aria-label={ariaSummary}
          >
            <circle
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke="#e4e8f0"
              strokeWidth={strokeWidth}
            />
            {arcs.map((arc) => (
              <circle
                key={arc.key}
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={arc.color}
                strokeWidth={strokeWidth}
                strokeDasharray={arc.dashArray}
                strokeDashoffset={arc.dashOffset}
                strokeLinecap="butt"
                transform={`rotate(-90 ${center} ${center})`}
              />
            ))}
          </svg>
          <div className="cb-donut-center">
            {hasTarget ? (
              <>
                <span
                  className={`cb-donut-value num${compact ? " cb-donut-value-compact" : ""}`}
                >
                  {formattedNet}
                </span>
                <span className="cb-donut-label">net kcal</span>
              </>
            ) : (
              <span className="cb-donut-value cb-donut-value-prompt">Set targets</span>
            )}
          </div>
        </div>

        <div className="cb-legend-grid">
          {segments.map((seg) => {
            const isNeeded = seg.key === "needed";
            const value = Math.round(seg.value || 0);
            let note = SEGMENT_SUBTITLES[seg.key] || "";
            let noteClass = "cb-legend-note";

            if (isNeeded) {
              if (!hasTarget) {
                note = "Set targets first";
              } else if (value === 0) {
                note = `On track · ~${formatNumber(suggestedDailyBurnKcal)} kcal suggested`;
                noteClass = "cb-legend-note cb-legend-note-ok";
              } else {
                note = "To hit today's goal";
              }
            }

            return (
              <div key={seg.key} className="cb-legend-item">
                <div className="cb-legend-top">
                  <span
                    className="cb-legend-dot"
                    style={{ backgroundColor: seg.color }}
                    aria-hidden="true"
                  />
                  <span className="cb-legend-name">{seg.label}</span>
                </div>
                <span className="cb-legend-val num">{formatNumber(value)} kcal</span>
                <span className={noteClass}>{note}</span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
