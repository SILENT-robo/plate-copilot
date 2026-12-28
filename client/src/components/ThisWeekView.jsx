import React from "react";
import { BackIcon } from "./Icons.jsx";

export function ThisWeekView({
  reportCard,
  onBack,
  onSelectDay,
  onOpenReportCard,
  onOpenMoreNumbers
}) {
  const days = Array.isArray(reportCard?.days) ? reportCard.days : [];
  const rawTarget = Number(reportCard?.proteinTargetG);
  const hasTarget = Number.isFinite(rawTarget) && rawTarget > 0;
  const targetG = hasTarget ? rawTarget : 0;

  const maxProtein = days.reduce((max, day) => {
    const val = Number(day?.protein);
    return Number.isFinite(val) && val > max ? val : max;
  }, 0);

  const scaleMax = Math.max(targetG, maxProtein, 1) * 1.12;
  const targetPct = hasTarget ? Math.min(100, Math.max(0, (targetG / scaleMax) * 100)) : 0;

  const headline = reportCard?.weekHeadline || "Your week at a glance.";
  const insight = reportCard?.shortfallInsight || "";

  return (
    <div
      className="pc-this-week"
      style={{
        width: "100%",
        maxWidth: "var(--container-max, 600px)",
        margin: "0 auto",
        minHeight: "100dvh",
        background: "#FFFFFF",
        color: "#1A1A1A",
        padding: "12px 20px calc(24px + env(safe-area-inset-bottom, 0px))",
        display: "flex",
        flexDirection: "column",
        boxSizing: "border-box"
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: "4px",
          marginBottom: "18px",
          marginLeft: "-10px"
        }}
      >
        <button
          type="button"
          onClick={() => onBack?.()}
          aria-label="Back"
          style={{
            minWidth: "44px",
            minHeight: "44px",
            border: "none",
            background: "transparent",
            color: "#1A1A1A",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            borderRadius: "999px",
            padding: 0
          }}
        >
          <BackIcon size={20} />
        </button>
        <span style={{ fontSize: "16px", fontWeight: 600, color: "#1A1A1A" }}>
          This week
        </span>
      </header>

      <h1
        style={{
          margin: "0 0 28px",
          fontSize: "27px",
          fontWeight: 800,
          lineHeight: 1.15,
          letterSpacing: "-0.025em",
          color: "#1A1A1A"
        }}
      >
        {headline}
      </h1>

      <div
        role="list"
        aria-label="Daily protein intake for the last 7 days"
        style={{
          position: "relative",
          display: "flex",
          flexDirection: "column",
          gap: "2px",
          marginBottom: "18px"
        }}
      >
        {hasTarget && (
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              top: "4px",
              bottom: "4px",
              left: "48px",
              right: "56px",
              pointerEvents: "none",
              zIndex: 2
            }}
          >
            <div
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${targetPct}%`,
                borderLeft: "1.5px dashed #1A1A1A"
              }}
            />
          </div>
        )}

        {days.map((day, idx) => {
          const protein = Number.isFinite(Number(day?.protein)) ? Math.max(0, Math.round(Number(day.protein))) : 0;
          const barPct = protein > 0 ? Math.min(100, Math.max(3, (protein / scaleMax) * 100)) : 0;
          const label = day?.shortDay || day?.label || day?.weekday || day?.dayKey || `D${idx + 1}`;
          const key = day?.dayKey || `${label}-${idx}`;

          return (
            <button
              key={key}
              type="button"
              role="listitem"
              onClick={() => onSelectDay?.(day.dayKey)}
              aria-label={`${label}: ${protein} grams of protein. Tap to open.`}
              style={{
                width: "100%",
                minHeight: "44px",
                padding: "0",
                border: "none",
                background: "transparent",
                display: "flex",
                alignItems: "center",
                gap: "10px",
                cursor: "pointer",
                textAlign: "left",
                color: "#1A1A1A",
                fontFamily: "inherit"
              }}
            >
              <span
                style={{
                  width: "38px",
                  flexShrink: 0,
                  fontSize: "14px",
                  fontWeight: 500,
                  color: "#1A1A1A"
                }}
              >
                {label}
              </span>

              <span
                style={{
                  flex: 1,
                  height: "24px",
                  position: "relative",
                  display: "flex",
                  alignItems: "center"
                }}
              >
                {barPct > 0 && (
                  <span
                    style={{
                      display: "block",
                      height: "24px",
                      width: `${barPct}%`,
                      background: "#F6DC43",
                      borderRadius: "4px"
                    }}
                  />
                )}
              </span>

              <span
                style={{
                  width: "46px",
                  flexShrink: 0,
                  textAlign: "right",
                  fontSize: "14px",
                  fontWeight: 600,
                  fontVariantNumeric: "tabular-nums",
                  color: "#1A1A1A"
                }}
              >
                {protein} g
              </span>
            </button>
          );
        })}
      </div>

      <p
        style={{
          margin: "0 0 18px",
          fontSize: "13px",
          lineHeight: 1.4,
          color: "#5A5F66"
        }}
      >
        {hasTarget
          ? `The dashed line is your ${Math.round(targetG)} g. Tap a day to open it.`
          : "Tap a day to open it."}
      </p>

      {insight && (
        <p
          style={{
            margin: "0 0 28px",
            fontSize: "16px",
            lineHeight: 1.45,
            fontWeight: 500,
            color: "#1A1A1A"
          }}
        >
          {insight}
        </p>
      )}

      <div style={{ marginTop: "auto", paddingTop: "16px" }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "12px",
            marginBottom: "14px"
          }}
        >
          <button
            type="button"
            onClick={() => onOpenReportCard?.()}
            style={{
              minHeight: "48px",
              borderRadius: "12px",
              border: "none",
              background: "#1A1A1A",
              color: "#FFFFFF",
              fontSize: "15px",
              fontWeight: 600,
              cursor: "pointer",
              fontFamily: "inherit"
            }}
          >
            Report card
          </button>

          <button
            type="button"
            onClick={() => onOpenMoreNumbers?.()}
            style={{
              minHeight: "48px",
              borderRadius: "12px",
              border: "none",
              background: "#F0F0F0",
              color: "#1A1A1A",
              fontSize: "15px",
              fontWeight: 600,
              cursor: "pointer",
              fontFamily: "inherit"
            }}
          >
            More numbers
          </button>
        </div>

        <p
          style={{
            margin: 0,
            textAlign: "center",
            fontSize: "11px",
            lineHeight: 1.35,
            color: "#5A5F66"
          }}
        >
          Estimates only. General meal planning, not medical advice.
        </p>
      </div>
    </div>
  );
}

export default ThisWeekView;
