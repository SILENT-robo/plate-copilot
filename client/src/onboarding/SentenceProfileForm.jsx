import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { normalizeAllergies } from "../lib/allergens.js";
import { AGE_MAX, AGE_MIN } from "../lib/targets.js";
import {
  ACTIVITY_CHOICES,
  BMI_LOSE_WARNING,
  DIET_CHOICES,
  EMPTY_ONBOARDING_PROFILE,
  evaluateProfile,
  formatActivityLabel,
  formatAgeLabel,
  formatAllergiesLabel,
  formatDietLabel,
  formatGoalLabel,
  formatHeightLabel,
  formatSexLabel,
  formatWeightLabel,
  getAllergenChoices,
  GOAL_CHOICES,
  normalizeOnboardingProfile,
  ONBOARDING_HEIGHT_MAX_CM,
  ONBOARDING_HEIGHT_MIN_CM,
  ONBOARDING_WEIGHT_MAX_KG,
  ONBOARDING_WEIGHT_MIN_KG,
  SEX_CHOICES,
  validateProfileField
} from "./onboardingHelpers.js";
import "./onboarding.css";

const PICKER_TITLES = {
  age: "Age",
  sex: "Sex (for energy estimate)",
  weightKg: "Weight",
  heightCm: "Height",
  activity: "Activity",
  goal: "Goal",
  diet: "What you eat",
  allergies: "Allergies"
};

export function SentenceProfileForm({
  profile: controlledProfile,
  allergies: controlledAllergies,
  initialProfile,
  initialAllergies,
  onChange,
  onValidityChange,
  showEstimate = true,
  className = ""
}) {
  const pickerId = useId();
  const numInputRef = useRef(null);

  const [internalProfile, setInternalProfile] = useState(() =>
    normalizeOnboardingProfile(initialProfile || EMPTY_ONBOARDING_PROFILE)
  );
  const [internalAllergies, setInternalAllergies] = useState(() =>
    normalizeAllergies(initialAllergies)
  );
  const [activeField, setActiveField] = useState(null);
  const [draftText, setDraftText] = useState("");
  const [fieldError, setFieldError] = useState("");

  const profile = controlledProfile
    ? normalizeOnboardingProfile(controlledProfile)
    : internalProfile;
  const allergies = controlledAllergies
    ? normalizeAllergies(controlledAllergies)
    : internalAllergies;

  const allergenChoices = useMemo(() => getAllergenChoices(), []);
  const evaluation = useMemo(() => evaluateProfile(profile), [profile]);

  useEffect(() => {
    onValidityChange?.(evaluation);
  }, [evaluation, onValidityChange]);

  useEffect(() => {
    if (
      activeField === "age" ||
      activeField === "weightKg" ||
      activeField === "heightCm"
    ) {
      numInputRef.current?.focus();
      numInputRef.current?.select?.();
    }
  }, [activeField]);

  const emitChange = (nextProfile, nextAllergies) => {
    if (!controlledProfile) setInternalProfile(nextProfile);
    if (!controlledAllergies) setInternalAllergies(nextAllergies);
    onChange?.({
      profile: nextProfile,
      allergies: nextAllergies,
      evaluation: evaluateProfile(nextProfile)
    });
  };

  const openField = (field) => {
    setFieldError("");
    if (activeField === field) {
      setActiveField(null);
      return;
    }
    if (field === "age" || field === "weightKg" || field === "heightCm") {
      const currentVal = profile[field];
      setDraftText(currentVal === null || currentVal === undefined ? "" : String(currentVal));
    }
    setActiveField(field);
  };

  const commitNumericDraft = (field, raw) => {
    const check = validateProfileField(field, raw);
    if (!check.valid) {
      setFieldError(check.error);
      return false;
    }
    setFieldError("");
    const nextProfile = { ...profile, [field]: check.value };
    emitChange(nextProfile, allergies);
    return true;
  };

  const handleStep = (field, delta) => {
    const hasDraft = draftText !== "" && Number.isFinite(Number(draftText));
    const hasStored = profile[field] !== null && profile[field] !== undefined && Number.isFinite(Number(profile[field]));
    if (!hasDraft && !hasStored) return;
    const base = hasDraft ? Number(draftText) : Number(profile[field]);
    const nextRaw = Math.round((base + delta) * 10) / 10;
    const min =
      field === "age"
        ? AGE_MIN
        : field === "weightKg"
          ? ONBOARDING_WEIGHT_MIN_KG
          : ONBOARDING_HEIGHT_MIN_CM;
    const max =
      field === "age"
        ? AGE_MAX
        : field === "weightKg"
          ? ONBOARDING_WEIGHT_MAX_KG
          : ONBOARDING_HEIGHT_MAX_CM;
    const clamped = Math.min(max, Math.max(min, nextRaw));
    setDraftText(String(clamped));
    commitNumericDraft(field, clamped);
  };

  const handleChoiceSelect = (field, value) => {
    if (field === "goal" && value === "lose" && evaluation.loseBlocked) {
      setFieldError(BMI_LOSE_WARNING);
      return;
    }
    setFieldError("");
    const nextProfile = { ...profile, [field]: value };
    emitChange(nextProfile, allergies);
    setActiveField(null);
  };

  const handleToggleAllergy = (id) => {
    setFieldError("");
    const exists = allergies.includes(id);
    const next = exists
      ? allergies.filter((item) => item !== id)
      : normalizeAllergies([...allergies, id]);
    emitChange(profile, next);
  };

  const handleClearAllergies = () => {
    setFieldError("");
    emitChange(profile, []);
  };

  const renderTrigger = (field, text, { isBlank = false, extraInvalid = false } = {}) => {
    const isActive = activeField === field;
    const cls = [
      "pc-onb-sent-btn",
      isBlank ? "pc-onb-sent-btn--blank" : "",
      isActive ? "pc-onb-sent-btn--active" : "",
      extraInvalid ? "pc-onb-sent-btn--invalid" : ""
    ]
      .filter(Boolean)
      .join(" ");
    return (
      <button
        type="button"
        className={cls}
        aria-label={isBlank ? `Choose ${PICKER_TITLES[field].toLowerCase()}` : undefined}
        aria-expanded={isActive}
        aria-controls={isActive ? pickerId : undefined}
        onClick={() => openField(field)}
      >
        <span className="pc-onb-sent-btn-text">{text}</span>
      </button>
    );
  };

  const goalIsInvalid = evaluation.loseBlocked && profile.goal === "lose";
  const numericUnit =
    activeField === "weightKg" ? "kg" : activeField === "heightCm" ? "cm" : "yrs";
  const numericStep = activeField === "weightKg" ? 1 : 1;
  const hasNumericValue =
    activeField !== null &&
    ((draftText !== "" && Number.isFinite(Number(draftText))) ||
      (profile[activeField] !== null &&
        profile[activeField] !== undefined &&
        Number.isFinite(Number(profile[activeField]))));

  return (
    <div className={`pc-onb-sentence-wrap ${className}`.trim()}>
      <p className="pc-onb-sentence">
        I’m {renderTrigger("age", formatAgeLabel(profile.age), { isBlank: profile.age == null })},{" "}
        {renderTrigger("sex", formatSexLabel(profile.sex), { isBlank: profile.sex == null })},{" "}
        {renderTrigger("weightKg", formatWeightLabel(profile.weightKg), { isBlank: profile.weightKg == null })} and{" "}
        {renderTrigger("heightCm", formatHeightLabel(profile.heightCm), { isBlank: profile.heightCm == null })}. I{" "}
        {renderTrigger("activity", formatActivityLabel(profile.activity), { isBlank: profile.activity == null })} and want to{" "}
        {renderTrigger("goal", formatGoalLabel(profile.goal), { isBlank: profile.goal == null, extraInvalid: goalIsInvalid })}. I eat{" "}
        {renderTrigger("diet", formatDietLabel(profile.diet), { isBlank: profile.diet == null })}, with{" "}
        {renderTrigger("allergies", formatAllergiesLabel(allergies))}.
      </p>

      {activeField && (
        <div
          id={pickerId}
          className="pc-onb-picker"
          role="region"
          aria-label={`Edit ${PICKER_TITLES[activeField]}`}
        >
          <div className="pc-onb-picker-head">
            <p className="pc-onb-picker-label">{PICKER_TITLES[activeField]}</p>
            <button
              type="button"
              className="pc-onb-picker-done"
              onClick={() => {
                if (
                  activeField === "age" ||
                  activeField === "weightKg" ||
                  activeField === "heightCm"
                ) {
                  if (!commitNumericDraft(activeField, draftText)) return;
                }
                setActiveField(null);
              }}
            >
              Done
            </button>
          </div>

          {(activeField === "age" ||
            activeField === "weightKg" ||
            activeField === "heightCm") && (
            <form
              className="pc-onb-num-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (commitNumericDraft(activeField, draftText)) {
                  setActiveField(null);
                }
              }}
            >
              <button
                type="button"
                className="pc-onb-step-btn"
                aria-label={`Decrease ${PICKER_TITLES[activeField]}`}
                disabled={!hasNumericValue}
                onClick={() => handleStep(activeField, -numericStep)}
              >
                −
              </button>
              <div className="pc-onb-num-field">
                <input
                  ref={numInputRef}
                  type="number"
                  inputMode={activeField === "weightKg" ? "decimal" : "numeric"}
                  step={activeField === "weightKg" ? "0.5" : "1"}
                  min={activeField === "age" ? AGE_MIN : activeField === "weightKg" ? ONBOARDING_WEIGHT_MIN_KG : ONBOARDING_HEIGHT_MIN_CM}
                  max={activeField === "age" ? AGE_MAX : activeField === "weightKg" ? ONBOARDING_WEIGHT_MAX_KG : ONBOARDING_HEIGHT_MAX_CM}
                  className="pc-onb-num-input"
                  aria-label={PICKER_TITLES[activeField]}
                  placeholder={activeField === "age" ? "years" : numericUnit}
                  value={draftText}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setDraftText(nextVal);
                    if (nextVal === "") {
                      setFieldError("");
                      emitChange({ ...profile, [activeField]: null }, allergies);
                      return;
                    }
                    const check = validateProfileField(activeField, nextVal);
                    if (check.valid) {
                      setFieldError("");
                      emitChange({ ...profile, [activeField]: check.value }, allergies);
                    } else {
                      setFieldError(check.error);
                    }
                  }}
                />
                <span className="pc-onb-num-unit">{numericUnit}</span>
              </div>
              <button
                type="button"
                className="pc-onb-step-btn"
                aria-label={`Increase ${PICKER_TITLES[activeField]}`}
                disabled={!hasNumericValue}
                onClick={() => handleStep(activeField, numericStep)}
              >
                +
              </button>
            </form>
          )}

          {activeField === "sex" && (
            <div className="pc-onb-choice-list">
              {SEX_CHOICES.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`pc-onb-choice-btn ${profile.sex === opt.value ? "pc-onb-choice-btn--selected" : ""}`}
                  aria-pressed={profile.sex === opt.value}
                  onClick={() => handleChoiceSelect("sex", opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {activeField === "activity" && (
            <div className="pc-onb-choice-list">
              {ACTIVITY_CHOICES.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`pc-onb-choice-btn ${profile.activity === opt.value ? "pc-onb-choice-btn--selected" : ""}`}
                  aria-pressed={profile.activity === opt.value}
                  onClick={() => handleChoiceSelect("activity", opt.value)}
                >
                  <span>{opt.label}</span>
                  <span className="pc-onb-choice-sub">{opt.description}</span>
                </button>
              ))}
            </div>
          )}

          {activeField === "goal" && (
            <div className="pc-onb-choice-list">
              {GOAL_CHOICES.map((opt) => {
                const blocked = opt.value === "lose" && evaluation.loseBlocked;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={blocked}
                    className={`pc-onb-choice-btn ${profile.goal === opt.value ? "pc-onb-choice-btn--selected" : ""} ${blocked ? "pc-onb-choice-btn--disabled" : ""}`}
                    aria-pressed={profile.goal === opt.value}
                    onClick={() => handleChoiceSelect("goal", opt.value)}
                  >
                    {opt.label}
                  </button>
                );
              })}
              {evaluation.loseBlocked && (
                <p className="pc-onb-error">{BMI_LOSE_WARNING}</p>
              )}
            </div>
          )}

          {activeField === "diet" && (
            <div className="pc-onb-choice-list">
              {DIET_CHOICES.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`pc-onb-choice-btn ${profile.diet === opt.value ? "pc-onb-choice-btn--selected" : ""}`}
                  aria-pressed={profile.diet === opt.value}
                  onClick={() => handleChoiceSelect("diet", opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {activeField === "allergies" && (
            <div className="pc-onb-choice-list">
              <button
                type="button"
                className={`pc-onb-choice-btn pc-onb-choice-btn--center ${allergies.length === 0 ? "pc-onb-choice-btn--selected" : ""}`}
                aria-pressed={allergies.length === 0}
                onClick={handleClearAllergies}
              >
                No allergies
              </button>
              <div className="pc-onb-choice-grid">
                {allergenChoices.map((opt) => {
                  const selected = allergies.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`pc-onb-choice-btn pc-onb-choice-btn--center ${selected ? "pc-onb-choice-btn--selected" : ""}`}
                      aria-pressed={selected}
                      onClick={() => handleToggleAllergy(opt.id)}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <p className="pc-onb-note">
                A mess menu may not list every ingredient. If you have an allergy, check with the mess staff.
              </p>
            </div>
          )}

          {fieldError && (
            <p className="pc-onb-error" role="alert">
              {fieldError}
            </p>
          )}
        </div>
      )}

      {!activeField && !evaluation.valid && evaluation.error && (
        evaluation.incomplete && evaluation.error === "Fill in every blank to continue." ? (
          <p className="pc-onb-note">Tap each underlined blank above to fill it in.</p>
        ) : (
          <p className="pc-onb-error" role="alert">
            {evaluation.error}
          </p>
        )
      )}

      {showEstimate && evaluation.valid && (
        <>
          <p className="pc-onb-target-summary">{evaluation.targetSummary}</p>
          {evaluation.targets?.goalAdjustedNote && (
            <p className="pc-onb-note">{evaluation.targets.goalAdjustedNote}</p>
          )}
        </>
      )}
    </div>
  );
}
