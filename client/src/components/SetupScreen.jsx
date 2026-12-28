import React, { useEffect, useMemo, useState } from "react";
import { ThaliIcon } from "./Icons.jsx";
import {
  ACTIVITY_OPTIONS,
  AGE_MIN,
  computeBmiStatus,
  computeTargets,
  DIET_OPTIONS,
  GOAL_OPTIONS,
  SEX_OPTIONS
} from "../lib/targets.js";
import "./SetupScreen.css";

function formatNumber(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "";
  return n.toLocaleString("en-US");
}

function toInputString(value) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

export function SetupScreen({ initialProfile = null, mode = "onboarding", onSave, onSkip }) {
  const [weightInput, setWeightInput] = useState(() => toInputString(initialProfile?.weightKg));
  const [heightInput, setHeightInput] = useState(() => toInputString(initialProfile?.heightCm));
  const [ageInput, setAgeInput] = useState(() => toInputString(initialProfile?.age));
  const [sex, setSex] = useState(() => initialProfile?.sex || "");
  const [activity, setActivity] = useState(() => initialProfile?.activity || "");
  const [goal, setGoal] = useState(() => initialProfile?.goal || "");
  const [diet, setDiet] = useState(() => initialProfile?.diet || "veg");
  const [submitError, setSubmitError] = useState("");

  const weightNum = weightInput.trim() === "" ? NaN : Number(weightInput);
  const heightNum = heightInput.trim() === "" ? NaN : Number(heightInput);
  const ageNum = ageInput.trim() === "" ? NaN : Number(ageInput);

  const bmiStatus = useMemo(
    () => computeBmiStatus(weightNum, heightNum),
    [weightNum, heightNum]
  );

  // Re-check whenever weight or height changes: under BMI 18.5, "lose" cannot stay selected
  useEffect(() => {
    if (bmiStatus.isUnderweight && goal === "lose") {
      setGoal("");
    }
  }, [bmiStatus.isUnderweight, goal]);

  const ageTooYoung =
    ageInput.trim() !== "" && Number.isFinite(ageNum) && ageNum > 0 && ageNum < AGE_MIN;

  const candidateProfile = useMemo(
    () => ({
      weightKg: weightNum,
      heightCm: heightNum,
      age: ageNum,
      sex,
      activity,
      goal,
      diet
    }),
    [weightNum, heightNum, ageNum, sex, activity, goal, diet]
  );

  const previewResult = useMemo(() => {
    if (!sex || !activity || !goal || !diet) return null;
    if (!Number.isFinite(weightNum) || !Number.isFinite(heightNum) || !Number.isFinite(ageNum)) {
      return null;
    }
    return computeTargets(candidateProfile);
  }, [candidateProfile, sex, activity, goal, diet, weightNum, heightNum, ageNum]);

  const handleSubmit = (event) => {
    event.preventDefault();
    setSubmitError("");

    const result = computeTargets(candidateProfile);
    if (!result.valid) {
      setSubmitError(result.error || "Please check your details and try again.");
      return;
    }

    onSave?.(
      {
        weightKg: Number(weightNum),
        heightCm: Number(heightNum),
        age: Math.round(ageNum),
        sex,
        activity,
        goal,
        diet
      },
      result
    );
  };

  const isEdit = mode === "edit";

  return (
    <section className="setup-wrap" aria-labelledby="setup-title">
      <div className="setup-card">
        <div className="setup-header">
          <div className="setup-brand">
            <ThaliIcon size={28} />
            <div>
              <h1 id="setup-title" className="setup-title">
                {isEdit ? "Edit your setup" : "Quick setup for daily targets"}
              </h1>
              <p className="setup-subtitle">
                Rough daily targets tailored to your hostel mess menu.
              </p>
            </div>
          </div>
        </div>

        <p className="setup-privacy">
          Your weight, height, age, and sex stay inside this browser and are never sent to the server.
        </p>

        <form className="setup-form" onSubmit={handleSubmit} noValidate>
          <div className="setup-numbers-grid">
            <div className="setup-field">
              <label className="setup-label" htmlFor="setup-weight">
                Weight (kg)
              </label>
              <input
                id="setup-weight"
                className="setup-input"
                type="number"
                inputMode="decimal"
                step="0.5"
                min="25"
                max="250"
                placeholder="e.g. 64"
                value={weightInput}
                onChange={(e) => {
                  setWeightInput(e.target.value);
                  setSubmitError("");
                }}
                required
              />
            </div>

            <div className="setup-field">
              <label className="setup-label" htmlFor="setup-height">
                Height (cm)
              </label>
              <input
                id="setup-height"
                className="setup-input"
                type="number"
                inputMode="decimal"
                step="1"
                min="100"
                max="250"
                placeholder="e.g. 170"
                value={heightInput}
                onChange={(e) => {
                  setHeightInput(e.target.value);
                  setSubmitError("");
                }}
                required
              />
            </div>

            <div className="setup-field">
              <label className="setup-label" htmlFor="setup-age">
                Age (years)
              </label>
              <input
                id="setup-age"
                className="setup-input"
                type="number"
                inputMode="numeric"
                step="1"
                min="18"
                max="100"
                placeholder="18+"
                value={ageInput}
                onChange={(e) => {
                  setAgeInput(e.target.value);
                  setSubmitError("");
                }}
                aria-invalid={ageTooYoung ? "true" : undefined}
                required
              />
            </div>
          </div>

          {ageTooYoung && (
            <div className="setup-notice setup-notice-error" role="alert">
              Plate Copilot is only for users aged 18 and older.
            </div>
          )}

          <fieldset className="setup-fieldset">
            <legend className="setup-legend">Sex (for energy formula)</legend>
            <div className="setup-pill-group">
              {SEX_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="setup-pill"
                  aria-pressed={sex === option.value}
                  onClick={() => {
                    setSex(option.value);
                    setSubmitError("");
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="setup-fieldset">
            <legend className="setup-legend">Typical day</legend>
            <div className="setup-pill-group">
              {ACTIVITY_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="setup-pill"
                  aria-pressed={activity === option.value}
                  onClick={() => {
                    setActivity(option.value);
                    setSubmitError("");
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="setup-fieldset">
            <legend className="setup-legend">Goal</legend>
            <div className="setup-pill-group">
              {GOAL_OPTIONS.map((option) => {
                const blocked = option.value === "lose" && bmiStatus.isUnderweight;
                return (
                  <button
                    key={option.value}
                    type="button"
                    className="setup-pill"
                    aria-pressed={goal === option.value}
                    disabled={blocked}
                    onClick={() => {
                      if (blocked) return;
                      setGoal(option.value);
                      setSubmitError("");
                    }}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            {bmiStatus.isUnderweight && (
              <p className="setup-kind-note" role="status" aria-live="polite">
                Your BMI is under 18.5, so weight loss isn&apos;t offered here. Please pick Maintain or
                Gain instead to make sure you eat enough.
              </p>
            )}
          </fieldset>

          <fieldset className="setup-fieldset">
            <legend className="setup-legend">Diet</legend>
            <div className="setup-pill-group">
              {DIET_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="setup-pill"
                  aria-pressed={diet === option.value}
                  onClick={() => {
                    setDiet(option.value);
                    setSubmitError("");
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          {previewResult?.valid && (
            <div className="setup-preview" aria-live="polite">
              <div className="setup-preview-head">
                <span className="setup-preview-label">Rough daily targets</span>
                <strong className="setup-preview-kcal num">
                  {formatNumber(previewResult.kcal)} kcal
                </strong>
              </div>
              <div className="setup-preview-macros num">
                <span>{previewResult.protein} g protein</span>
                <span>{previewResult.carbs} g carbs</span>
                <span>{previewResult.fat} g fat</span>
              </div>
              {previewResult.goalAdjustedNote && (
                <p className="setup-preview-note">{previewResult.goalAdjustedNote}</p>
              )}
            </div>
          )}

          {submitError && (
            <div className="setup-notice setup-notice-error" role="alert">
              {submitError}
            </div>
          )}

          <div className="setup-actions">
            <button type="submit" className="btn btn-primary setup-submit">
              {isEdit ? "Save" : "Save targets"}
            </button>
            {typeof onSkip === "function" && (
              <button
                type="button"
                className="btn btn-secondary setup-skip"
                onClick={onSkip}
              >
                {isEdit ? "Cancel" : "Skip for now"}
              </button>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}
