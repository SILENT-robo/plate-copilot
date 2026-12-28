import React from "react";
import { formatDayKey, shiftDayKey } from "../lib/dayBoundary.js";
import { BackIcon, ForwardIcon } from "./Icons.jsx";

export function DateBar({ selectedDayKey, todayKey, onSelectDay }) {
  const tomorrowKey = shiftDayKey(todayKey, 1);
  const isToday = selectedDayKey === todayKey;
  const isTomorrow = selectedDayKey === tomorrowKey;
  const isYesterday = selectedDayKey === shiftDayKey(todayKey, -1);
  const formatted = formatDayKey(selectedDayKey);
  const label = isToday
    ? `Today · ${formatted}`
    : isTomorrow
      ? `Tomorrow · ${formatted}`
      : isYesterday
        ? `Yesterday · ${formatted}`
        : formatted;

  return (
    <nav className="date-bar" aria-label="Choose day">
      <button
        type="button"
        className="date-nav-btn"
        aria-label="Previous day"
        onClick={() => onSelectDay(shiftDayKey(selectedDayKey, -1))}
      >
        <BackIcon size={18} />
      </button>
      <span className="date-bar-label">{label}</span>
      <button
        type="button"
        className="date-nav-btn"
        aria-label="Next day"
        disabled={isTomorrow || selectedDayKey > tomorrowKey}
        onClick={() => onSelectDay(shiftDayKey(selectedDayKey, 1))}
      >
        <ForwardIcon size={18} />
      </button>
    </nav>
  );
}
