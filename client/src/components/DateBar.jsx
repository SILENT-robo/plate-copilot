import React from "react";
import { formatDayKey, shiftDayKey } from "../lib/dayBoundary.js";
import { BackIcon, ForwardIcon } from "./Icons.jsx";

export function DateBar({ selectedDayKey, todayKey, onSelectDay }) {
  const isToday = selectedDayKey === todayKey;
  const isYesterday = selectedDayKey === shiftDayKey(todayKey, -1);
  const formatted = formatDayKey(selectedDayKey);
  const label = isToday
    ? `Today · ${formatted}`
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
        disabled={isToday}
        onClick={() => onSelectDay(shiftDayKey(selectedDayKey, 1))}
      >
        <ForwardIcon size={18} />
      </button>
    </nav>
  );
}
