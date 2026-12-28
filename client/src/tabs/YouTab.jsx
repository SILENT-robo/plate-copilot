import React, { useState } from "react";
import { SetupScreen } from "../components/SetupScreen.jsx";
import { AlertIcon, TrashIcon } from "../components/Icons.jsx";
import { ACTIVITY_OPTIONS, DIET_OPTIONS, GOAL_OPTIONS } from "../lib/targets.js";
import "./YouTab.css";

function formatNumber(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "";
  return n.toLocaleString("en-US");
}

function getOptionLabel(options, value) {
  const match = options.find((opt) => opt.value === value);
  return match ? match.label : "";
}

export function YouTab({ profile, targetsResult, onSaveProfile, onDeleteAllData }) {
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  if (isEditing) {
    return (
      <SetupScreen
        initialProfile={profile}
        mode="edit"
        onSave={(nextProfile, nextTargets) => {
          setIsEditing(false);
          onSaveProfile?.(nextProfile, nextTargets);
        }}
        onSkip={() => setIsEditing(false)}
      />
    );
  }

  const hasValidTargets = Boolean(profile && targetsResult?.valid);
  const dietLabel = getOptionLabel(DIET_OPTIONS, profile?.diet);
  const goalLabel = getOptionLabel(GOAL_OPTIONS, targetsResult?.effectiveGoal || profile?.goal);
  const activityLabel = getOptionLabel(ACTIVITY_OPTIONS, profile?.activity);

  return (
    <div className="you-tab">
      <header className="you-header">
        <h1 className="you-title">You</h1>
      </header>

      <section className="card you-targets-card" aria-labelledby="you-targets-heading">
        <div className="you-section-head">
          <h2 id="you-targets-heading" className="you-section-title">
            Rough daily targets
          </h2>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setConfirmDeleteAll(false);
              setIsEditing(true);
            }}
          >
            {hasValidTargets ? "Edit setup" : "Set up targets"}
          </button>
        </div>

        {hasValidTargets ? (
          <>
            <div className="you-targets-banner">
              <div className="you-kcal-row num">
                <span className="you-kcal-value">{formatNumber(targetsResult.kcal)}</span>
                <span className="you-kcal-unit">kcal / day</span>
              </div>
              <div className="you-macro-row num">
                <span>{Math.round(targetsResult.protein)} g protein</span>
                <span>{Math.round(targetsResult.carbs)} g carbs</span>
                <span>{Math.round(targetsResult.fat)} g fat</span>
              </div>
            </div>

            <p className="you-explanation">{targetsResult.explanation}</p>

            {targetsResult.goalAdjustedNote && (
              <div className="you-note" role="status">
                <AlertIcon size={16} />
                <span>{targetsResult.goalAdjustedNote}</span>
              </div>
            )}

            <div className="you-tags" aria-label="Current preferences">
              {dietLabel && <span className="you-tag">Diet: {dietLabel}</span>}
              {goalLabel && <span className="you-tag">Goal: {goalLabel}</span>}
              {activityLabel && <span className="you-tag">Activity: {activityLabel}</span>}
            </div>
          </>
        ) : (
          <p className="you-empty-text">
            Set your rough daily targets to plan meals around your hostel mess menu and see how
            much is left in your day.
          </p>
        )}
      </section>

      <section className="card you-info-card" aria-labelledby="you-sources-heading">
        <h2 id="you-sources-heading" className="you-section-title">
          Where the numbers come from
        </h2>
        <ul className="you-info-list">
          <li>
            <strong>Typical mess estimates:</strong> Dish values come from a reference table of
            typical cooked-and-served Indian hostel mess dishes (labelled{" "}
            <em>Typical value</em>), or from Gemini estimates (labelled <em>Gemini estimate</em>)
            when a dish isn&apos;t in the table.
          </li>
          <li>
            <strong>Daily targets:</strong> Calculated in this browser with the Mifflin-St Jeor
            resting energy formula using a healthy reference weight (clamped to BMI 18.5 to 25),
            scaled for your activity and goal, with a 1,500 kcal floor and no weight-loss plan
            below BMI 18.5.
          </li>
          <li>
            <strong>Private by design:</strong> Your weight, height, age, and sex never leave this
            browser and are never sent in any server request.
          </li>
          <li>
            <strong>Estimates only:</strong> General meal planning, not medical advice.
          </li>
        </ul>
      </section>

      <section className="card you-danger-card" aria-labelledby="you-data-heading">
        <h2 id="you-data-heading" className="you-section-title">
          Saved browser data
        </h2>
        <p className="you-danger-desc">
          Meals, menus, plans, and setup preferences are stored only in this browser.
        </p>

        {!confirmDeleteAll ? (
          <button
            type="button"
            className="btn btn-danger-outline"
            onClick={() => setConfirmDeleteAll(true)}
          >
            <TrashIcon size={18} />
            <span>Delete all my data</span>
          </button>
        ) : (
          <div className="you-confirm-box" role="alertdialog" aria-label="Confirm delete all data">
            <p className="you-confirm-text">
              Delete all saved meals, weekly menus, day plans, and setup details from this browser?
              This cannot be undone.
            </p>
            <div className="you-confirm-actions">
              <button
                type="button"
                className="btn btn-danger-outline"
                onClick={() => {
                  setConfirmDeleteAll(false);
                  onDeleteAllData?.();
                }}
              >
                Yes, delete everything
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmDeleteAll(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
