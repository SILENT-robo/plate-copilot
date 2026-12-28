import React, { useMemo, useState } from "react";
import {
  Button,
  ButtonRow,
  Disclaimer,
  ScreenFrame,
  TopBar,
} from "../ui/index.js";
import { formatDayKey, getLogicalDayKey } from "../lib/dayBoundary.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import {
  ACTIVITY_PRESETS,
  buildQuickWorkoutLog,
  clampDurationMinutes,
  computeWorkoutBurnKcal,
  countWorkoutsThisWeek,
  formatBurnKcal,
  formatWorkoutDuration,
  safeWeightKg,
  sortWorkoutsNewestFirst,
} from "./gymLogic.js";
import "./gym.css";

const QUICK_MINUTES = [15, 30, 45, 60];

export function PastWorkoutsScreen({
  workoutLogs = [],
  weightKg = 65,
  todayKey,
  onSaveWorkoutLog,
  onDeleteWorkoutLog,
  onBack,
}) {
  const resolvedTodayKey = todayKey || getLogicalDayKey();
  const resolvedWeight = safeWeightKg(weightKg);

  const [showForm, setShowForm] = useState(false);
  const [presetKey, setPresetKey] = useState(ACTIVITY_PRESETS[0].key);
  const [customName, setCustomName] = useState("");
  const [minutes, setMinutes] = useState(30);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [statusMessage, setStatusMessage] = useState("");

  const sortedLogs = useMemo(
    () => sortWorkoutsNewestFirst(workoutLogs),
    [workoutLogs]
  );

  const weekCount = useMemo(
    () => countWorkoutsThisWeek(workoutLogs, resolvedTodayKey),
    [workoutLogs, resolvedTodayKey]
  );

  const selectedPreset = useMemo(
    () =>
      ACTIVITY_PRESETS.find((item) => item.key === presetKey) ||
      ACTIVITY_PRESETS[0],
    [presetKey]
  );

  const previewBurnKcal = useMemo(
    () =>
      computeWorkoutBurnKcal({
        met: selectedPreset.met,
        weightKg: resolvedWeight,
        durationMinutes: minutes,
      }),
    [selectedPreset.met, resolvedWeight, minutes]
  );

  function resetForm() {
    setPresetKey(ACTIVITY_PRESETS[0].key);
    setCustomName("");
    setMinutes(30);
  }

  function handleSave(event) {
    event.preventDefault();
    const log = buildQuickWorkoutLog({
      presetKey,
      customName,
      durationMinutes: minutes,
      dayKey: resolvedTodayKey,
      weightKg: resolvedWeight,
    });
    onSaveWorkoutLog?.(log);
    setStatusMessage(
      `Logged ${log.name}. About ${formatBurnKcal(log.estimatedKcalBurned)} added to today’s budget.`
    );
    resetForm();
    setShowForm(false);
  }

  function handleConfirmDelete(id) {
    setConfirmDeleteId(null);
    onDeleteWorkoutLog?.(id);
    setStatusMessage("Workout deleted.");
  }

  const heading =
    weekCount === 0
      ? "No workouts this week."
      : weekCount === 1
        ? "1 workout this week."
        : `${weekCount} workouts this week.`;

  return (
    <ScreenFrame screenKey="workouts">
      <TopBar onBack={onBack} backLabel="Back" title="Past workouts" />

      <div className="pc-gym-body">
        <h1 className="pc-gym-heading" data-screen-heading>
          {heading}
        </h1>

        {statusMessage ? (
          <div className="pc-gym-status" role="status" aria-live="polite">
            <span>{statusMessage}</span>
          </div>
        ) : null}

        {showForm ? (
          <form className="pc-gym-form" onSubmit={handleSave}>
            <label className="pc-field" htmlFor="gym-activity-select">
              Activity
              <select
                id="gym-activity-select"
                className="pc-select"
                value={presetKey}
                onChange={(e) => setPresetKey(e.target.value)}
              >
                {ACTIVITY_PRESETS.map((preset) => (
                  <option key={preset.key} value={preset.key}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="pc-field" htmlFor="gym-workout-name">
              Name (optional)
              <input
                id="gym-workout-name"
                type="text"
                className="pc-input"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                maxLength={80}
                placeholder={selectedPreset.label}
              />
            </label>

            <div className="pc-field">
              <label htmlFor="gym-workout-minutes">Duration (minutes)</label>
              <div className="pc-gym-duration-row">
                <button
                  type="button"
                  className="pc-gym-step-btn"
                  aria-label="Decrease duration by 5 minutes"
                  onClick={() =>
                    setMinutes((prev) => clampDurationMinutes(prev - 5))
                  }
                >
                  −
                </button>
                <input
                  id="gym-workout-minutes"
                  type="number"
                  inputMode="numeric"
                  min={5}
                  max={240}
                  step={5}
                  className="pc-input"
                  value={minutes}
                  onChange={(e) =>
                    setMinutes(clampDurationMinutes(e.target.value, 30))
                  }
                  style={{ textAlign: "center" }}
                />
                <button
                  type="button"
                  className="pc-gym-step-btn"
                  aria-label="Increase duration by 5 minutes"
                  onClick={() =>
                    setMinutes((prev) => clampDurationMinutes(prev + 5))
                  }
                >
                  +
                </button>
              </div>
              <div className="pc-gym-quick-mins">
                {QUICK_MINUTES.map((val) => (
                  <button
                    key={val}
                    type="button"
                    className={`pc-gym-quick-btn${minutes === val ? " pc-gym-quick-btn--active" : ""}`}
                    onClick={() => setMinutes(val)}
                  >
                    {formatNumberUnit(val, "min")}
                  </button>
                ))}
              </div>
            </div>

            <p className="pc-gym-note" role="status" aria-live="polite">
              About {formatBurnKcal(previewBurnKcal)}. This raises today’s food
              budget.
            </p>

            <ButtonRow>
              <Button type="submit" variant="primary">
                Save workout
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  resetForm();
                  setShowForm(false);
                }}
              >
                Cancel
              </Button>
            </ButtonRow>
          </form>
        ) : (
          <Button
            variant="primary"
            onClick={() => {
              setStatusMessage("");
              setShowForm(true);
            }}
          >
            Log a workout
          </Button>
        )}

        <div className="pc-list" role="list" aria-label="Logged workouts">
          {sortedLogs.length === 0 ? (
            <p className="pc-gym-empty">
              No workouts logged yet. Log one above or import from Hevy.
            </p>
          ) : (
            sortedLogs.map((log) => {
              const isConfirming = confirmDeleteId === log.id;
              return (
                <div
                  key={log.id}
                  className="pc-gym-workout-item"
                  role="listitem"
                >
                  <div className="pc-gym-workout-row">
                    <div className="pc-gym-workout-main">
                      <span className="pc-gym-workout-name">
                        {log.name || "Workout"}
                      </span>
                      <span className="pc-gym-workout-meta">
                        {formatDayKey(log.dateKey || log.timestamp)} ·{" "}
                        {formatWorkoutDuration(log.durationSeconds)}
                      </span>
                    </div>
                    <div className="pc-gym-workout-side">
                      <span className="pc-gym-workout-kcal">
                        {formatBurnKcal(log.estimatedKcalBurned || 0)}
                      </span>
                      {!isConfirming && onDeleteWorkoutLog ? (
                        <button
                          type="button"
                          className="pc-gym-delete-btn"
                          aria-label={`Delete ${log.name || "workout"}`}
                          onClick={() => setConfirmDeleteId(log.id)}
                        >
                          Delete
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {isConfirming ? (
                    <div className="pc-gym-confirm-row" role="alert">
                      <span className="pc-gym-confirm-text">
                        Delete this workout?
                      </span>
                      <div className="pc-gym-confirm-actions">
                        <button
                          type="button"
                          className="pc-gym-confirm-btn pc-gym-confirm-btn--danger"
                          onClick={() => handleConfirmDelete(log.id)}
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          className="pc-gym-confirm-btn pc-gym-confirm-btn--soft"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Keep
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>

        <div className="pc-spacer" />
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
