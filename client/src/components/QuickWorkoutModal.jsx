import React, { useEffect, useMemo, useState } from "react";
import { AccessibleSheet } from "./AccessibleSheet.jsx";
import { FlameIcon, MinusIcon, PlusIcon } from "./Icons.jsx";
import { getLogicalDayKey } from "../lib/dayBoundary.js";
import { formatNumber } from "../lib/nutrition.js";
import { generateUuidV4 } from "../lib/uuid.js";
import "../tabs/WorkoutTab.css";

const ACTIVITY_PRESETS = [
  { key: "brisk-walk", label: "Brisk Walk", met: 3.8 },
  { key: "gym-strength", label: "Gym Strength", met: 4.8 },
  { key: "running", label: "Running / Jog", met: 9.0 },
  { key: "cycling", label: "Cycling", met: 7.0 },
  { key: "badminton", label: "Badminton / Sport", met: 5.5 },
  { key: "hiit", label: "HIIT / Circuits", met: 8.5 },
  { key: "yoga", label: "Yoga / Stretch", met: 2.8 },
  { key: "stairs", label: "Stairs / Campus Walk", met: 5.0 }
];

const DURATION_QUICK_PICKS = [15, 30, 45, 60, 90];

export function QuickWorkoutModal({
  isOpen,
  weightKg = 65,
  todayKey,
  onSaveWorkoutLog,
  onClose
}) {
  const [selectedKey, setSelectedKey] = useState(ACTIVITY_PRESETS[0].key);
  const [customName, setCustomName] = useState("");
  const [minutes, setMinutes] = useState(30);

  useEffect(() => {
    if (isOpen) {
      setSelectedKey(ACTIVITY_PRESETS[0].key);
      setCustomName("");
      setMinutes(30);
    }
  }, [isOpen]);

  const safeWeightKg =
    typeof weightKg === "number" && Number.isFinite(weightKg) && weightKg > 0 ? weightKg : 65;

  const selectedPreset = useMemo(
    () => ACTIVITY_PRESETS.find((item) => item.key === selectedKey) || ACTIVITY_PRESETS[0],
    [selectedKey]
  );

  const estimatedKcalBurned = useMemo(
    () => Math.round(selectedPreset.met * safeWeightKg * (minutes / 60)),
    [selectedPreset.met, safeWeightKg, minutes]
  );

  function clampMinutes(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 30;
    return Math.min(240, Math.max(5, Math.round(num)));
  }

  function handleSubmit(event) {
    event.preventDefault();
    const finalName = customName.trim() || selectedPreset.label;
    const finalMinutes = clampMinutes(minutes);
    const burnKcal = Math.round(selectedPreset.met * safeWeightKg * (finalMinutes / 60));

    onSaveWorkoutLog?.({
      id: generateUuidV4(),
      dateKey: todayKey || getLogicalDayKey(),
      timestamp: Date.now(),
      name: finalName,
      source: "quick-log",
      durationSeconds: finalMinutes * 60,
      estimatedKcalBurned: burnKcal,
      exercises: [
        {
          exerciseId: null,
          name: finalName,
          muscleGroup: "",
          equipment: "",
          met: selectedPreset.met,
          sets: [{ weightKg: null, reps: null, completed: true, formScore: null }]
        }
      ]
    });
    onClose?.();
  }

  return (
    <AccessibleSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Quick Log Workout"
      subtitle="Pick an activity & duration to log burn"
    >
      <form className="wk-stack" onSubmit={handleSubmit}>
        <div className="field">
          <span className="field-label">Activity</span>
          <div className="qw-preset-grid" role="radiogroup" aria-label="Activity preset">
            {ACTIVITY_PRESETS.map((preset) => {
              const active = preset.key === selectedKey;
              return (
                <button
                  key={preset.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`qw-preset-chip${active ? " qw-preset-chip-active" : ""}`}
                  onClick={() => setSelectedKey(preset.key)}
                >
                  <span className="qw-preset-name">{preset.label}</span>
                  <span className="qw-preset-met num">{preset.met.toFixed(1)} MET</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="field">
          <label htmlFor="quick-workout-name" className="field-label">
            Workout Name (optional)
          </label>
          <input
            id="quick-workout-name"
            type="text"
            className="modal-input"
            value={customName}
            onChange={(e) => setCustomName(e.target.value)}
            maxLength={80}
            placeholder={selectedPreset.label}
          />
        </div>

        <div className="field">
          <div className="wk-row-between">
            <label htmlFor="quick-workout-minutes" className="field-label" style={{ margin: 0 }}>
              Duration
            </label>
            <span className="qw-duration-badge num">{minutes} min</span>
          </div>

          <div className="qw-stepper-row">
            <button
              type="button"
              className="qw-step-btn"
              aria-label="Decrease duration by 5 minutes"
              onClick={() => setMinutes((prev) => clampMinutes(prev - 5))}
            >
              <MinusIcon size={18} />
            </button>
            <input
              id="quick-workout-minutes"
              type="range"
              min={5}
              max={180}
              step={5}
              value={Math.min(180, minutes)}
              onChange={(e) => setMinutes(clampMinutes(e.target.value))}
              className="qw-slider"
            />
            <button
              type="button"
              className="qw-step-btn"
              aria-label="Increase duration by 5 minutes"
              onClick={() => setMinutes((prev) => clampMinutes(prev + 5))}
            >
              <PlusIcon size={18} />
            </button>
          </div>

          <div className="qw-quick-row">
            {DURATION_QUICK_PICKS.map((val) => (
              <button
                key={val}
                type="button"
                className={`qw-quick-btn num${minutes === val ? " qw-quick-btn-active" : ""}`}
                onClick={() => setMinutes(val)}
              >
                {val}m
              </button>
            ))}
          </div>
        </div>

        <div className="qw-burn-preview" role="status" aria-live="polite">
          <div className="wk-row">
            <span className="qw-burn-icon" aria-hidden="true">
              <FlameIcon size={20} />
            </span>
            <div>
              <div className="wk-muted">Estimated Burn</div>
              <div className="qw-burn-value num">
                {formatNumber(estimatedKcalBurned)} kcal
              </div>
            </div>
          </div>
          <span className="wk-muted num">
            {selectedPreset.met.toFixed(1)} MET × {Math.round(safeWeightKg)} kg
          </span>
        </div>

        <button
          type="submit"
          className="btn btn-primary"
          style={{ width: "100%", minHeight: 48 }}
        >
          Log Workout
        </button>
      </form>
    </AccessibleSheet>
  );
}
