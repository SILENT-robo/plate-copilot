import React from "react";
import { formatDayKey } from "../lib/dayBoundary.js";
import { computeLoggingStreak, getWeekStripDays } from "../lib/weekStats.js";
import { CheckIcon, FlameIcon } from "./Icons.jsx";

export function WeekStrip({ selectedDayKey, todayKey, meals = [], onSelectDay }) {
  const days = getWeekStripDays(selectedDayKey, todayKey, meals);
  const streak = computeLoggingStreak(meals, todayKey);

  return (
    <section className="week-strip-card" aria-label="This week">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          padding: "0 6px 6px"
        }}
      >
        <span className="section-meta" style={{ fontWeight: 700 }}>
          {formatDayKey(selectedDayKey || todayKey)}
        </span>
        <span
          className="streak-badge"
          aria-label={streak === 1 ? "1 day logging streak" : `${streak} day logging streak`}
        >
          <FlameIcon size={14} />
          <span>
            {streak} {streak === 1 ? "day streak" : "day streak"}
          </span>
        </span>
      </div>

      <div className="week-strip-row" role="group" aria-label="Select a day">
        {days.map((day) => {
          const statusParts = [formatDayKey(day.dayKey)];
          if (day.isToday) statusParts.push("today");
          if (day.hasLogs) statusParts.push("meals logged");
          if (day.isFuture) statusParts.push("upcoming");

          return (
            <button
              key={day.dayKey}
              type="button"
              className="week-day-btn"
              disabled={day.isFuture}
              aria-pressed={day.isSelected}
              aria-label={statusParts.join(", ")}
              data-today={day.isToday ? "true" : undefined}
              data-has-logs={day.hasLogs ? "true" : undefined}
              onClick={() => onSelectDay?.(day.dayKey)}
            >
              <span
                className="week-today-dot"
                style={{
                  visibility: day.isToday || day.hasLogs ? "visible" : "hidden"
                }}
                aria-hidden="true"
              />
              <span className="week-day-letter" aria-hidden="true">
                {day.letter}
              </span>
              <span className="week-day-circle">
                {day.hasLogs && !day.isSelected ? (
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "var(--color-coriander)"
                    }}
                    aria-hidden="true"
                  >
                    <CheckIcon size={16} />
                  </span>
                ) : (
                  <span className="num">{day.dayNum}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
