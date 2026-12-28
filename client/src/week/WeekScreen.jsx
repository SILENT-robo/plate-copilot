import React, { useMemo } from "react";
import { getLogicalDayKey } from "../lib/dayBoundary.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { computeMessReportCard } from "../lib/messReportCard.js";
import {
  Button,
  ButtonRow,
  Disclaimer,
  ScreenFrame,
  TopBar
} from "../ui/index.js";
import { computeWeekBars } from "./weekLogic.js";
import "./week.css";

export function WeekScreen({
  reportCard = null,
  meals = [],
  menu = null,
  targets = null,
  profile = null,
  preferences = {},
  todayKey = getLogicalDayKey(new Date()),
  onBack,
  onSelectDay,
  onOpenReport,
  onOpenNumbers
}) {
  const computed = useMemo(() => {
    if (reportCard && typeof reportCard === "object" && Array.isArray(reportCard.days)) {
      return reportCard;
    }
    return computeMessReportCard({
      meals,
      menu,
      targets,
      profile,
      preferences,
      todayKey
    });
  }, [reportCard, meals, menu, targets, profile, preferences, todayKey]);

  const bars = useMemo(
    () => computeWeekBars(computed?.days || [], computed?.proteinTargetG),
    [computed?.days, computed?.proteinTargetG]
  );

  const loggedDaysCount = Number(computed?.loggedDaysCount) || 0;
  let heading;
  if (loggedDaysCount < 3) {
    heading =
      loggedDaysCount === 0
        ? "Log 3 days to see your week."
        : `You logged ${loggedDaysCount} of 7 days.`;
  } else {
    heading = computed?.weekHeadline || `You logged ${loggedDaysCount} of 7 days.`;
  }

  let insight = "";
  if (loggedDaysCount < 3) {
    const remaining = 3 - loggedDaysCount;
    insight =
      loggedDaysCount === 0
        ? "Once you log a few meals, your protein bars and patterns will show up here."
        : `Log ${remaining} more ${remaining === 1 ? "day" : "days"} to unlock your weekly pattern and report card.`;
  } else {
    insight = computed?.shortfallInsight || "";
  }

  return (
    <ScreenFrame screenKey="week">
      <TopBar onBack={onBack} backLabel="Back to home" title="This week" />

      <div className="pc-body" style={{ gap: "20px" }}>
        <h1 className="pc-heading" style={{ fontSize: "30px" }}>
          {heading}
        </h1>

        <div
          className="pc-week-bars"
          role="list"
          aria-label="Daily protein intake for the last 7 days"
        >
          {bars.rows.map((day) => (
            <button
              key={day.dayKey}
              type="button"
              role="listitem"
              className="pc-week-bar-row"
              onClick={() => onSelectDay?.(day.dayKey)}
              aria-label={
                day.protein > 0
                  ? `${day.shortDay}: ${day.protein} grams of protein. Tap to open.`
                  : `${day.shortDay}: no protein logged. Tap to open.`
              }
            >
              <span className="pc-week-bar-day">{day.shortDay}</span>
              <span className="pc-week-bar-track" aria-hidden="true">
                {day.barPct > 0 && (
                  <span
                    className="pc-week-bar-fill"
                    style={{ width: `${day.barPct}%` }}
                  />
                )}
                {bars.hasTarget && bars.targetPct !== null && (
                  <span
                    className="pc-week-target-line"
                    style={{ left: `${bars.targetPct}%` }}
                  />
                )}
              </span>
              <span className="pc-week-bar-val">
                {day.valueLabel || (day.protein > 0 ? formatNumberUnit(day.protein, "g") : "—")}
              </span>
            </button>
          ))}
        </div>

        <p className="pc-sentence pc-sentence--muted" style={{ fontSize: "15px" }}>
          {bars.hasTarget
            ? `The dashed line is your ${formatNumberUnit(bars.targetG, "g")}. Tap a day to open it.`
            : "Tap a day to open it."}
        </p>

        {insight && <p className="pc-sentence pc-sentence--lg">{insight}</p>}

        <div className="pc-spacer" />
      </div>

      <footer className="pc-footer">
        <ButtonRow>
          <Button variant="primary" onClick={onOpenReport}>
            Report card
          </Button>
          <Button variant="secondary" onClick={onOpenNumbers}>
            More numbers
          </Button>
        </ButtonRow>
        <Disclaimer />
      </footer>
    </ScreenFrame>
  );
}

export default WeekScreen;
