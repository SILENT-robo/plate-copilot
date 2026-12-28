import React, { useEffect, useMemo, useState } from "react";
import { MealAllergyBadge } from "../components/AllergyBadge.jsx";
import { AllergyPreferencesFields } from "../components/AllergyStep.jsx";
import { SetupScreen } from "../components/SetupScreen.jsx";
import {
  AlertIcon,
  BackIcon,
  CloudIcon,
  StarIcon,
  TrashIcon
} from "../components/Icons.jsx";
import { normalizeAllergies } from "../lib/allergens.js";
import { MEAL_LABELS } from "../lib/dayBoundary.js";
import { calculateMealTotals, capitalizeFoodName, formatNumber } from "../lib/nutrition.js";
import { ACTIVITY_OPTIONS, DIET_OPTIONS, GOAL_OPTIONS } from "../lib/targets.js";
import "./YouTab.css";

function getOptionLabel(options, value) {
  const match = options.find((opt) => opt.value === value);
  return match ? match.label : "";
}

function formatLastSynced(lastSyncedAt) {
  if (!lastSyncedAt) return "Not synced yet";
  const date = lastSyncedAt instanceof Date ? lastSyncedAt : new Date(lastSyncedAt);
  if (Number.isNaN(date.getTime())) return "Not synced yet";
  try {
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    });
  } catch {
    return date.toLocaleTimeString();
  }
}

function getSyncBadgeMeta(syncStatus) {
  switch (syncStatus) {
    case "synced":
      return {
        label: "Synced",
        backgroundColor: "var(--color-bg-success-soft)",
        color: "var(--color-success)",
        borderColor: "#b9e4c7"
      };
    case "syncing":
      return {
        label: "Syncing...",
        backgroundColor: "var(--color-accent-soft)",
        color: "var(--color-accent)",
        borderColor: "#c9dffe"
      };
    case "error":
      return {
        label: "Sync error",
        backgroundColor: "var(--color-bg-danger-soft)",
        color: "var(--color-danger)",
        borderColor: "#f4b7b4"
      };
    default:
      return {
        label: "Idle",
        backgroundColor: "var(--color-bg-steel-muted)",
        color: "var(--color-text-secondary)",
        borderColor: "var(--color-border-subtle)"
      };
  }
}

export function YouTab({
  profile,
  targetsResult,
  preferences,
  favourites = [],
  favouritesSection = null,
  onBack,
  onSaveProfile,
  onUpdatePreferences,
  onSavePreferences,
  onLogFavourite,
  onRemoveFavourite,
  onDeleteAllData,
  user = null,
  syncStatus = "idle",
  lastSyncedAt = null,
  onOpenAccount,
  onSyncNow,
  onLogout
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [localPrefs, setLocalPrefs] = useState(() => ({
    allergies: normalizeAllergies(preferences?.allergies),
    dislikes: Array.isArray(preferences?.dislikes) ? preferences.dislikes : []
  }));

  useEffect(() => {
    if (!preferences) return;
    setLocalPrefs({
      allergies: normalizeAllergies(preferences.allergies),
      dislikes: Array.isArray(preferences.dislikes) ? preferences.dislikes : []
    });
  }, [preferences]);

  const activePrefs = useMemo(
    () =>
      preferences
        ? {
            allergies: normalizeAllergies(preferences.allergies),
            dislikes: Array.isArray(preferences.dislikes) ? preferences.dislikes : []
          }
        : localPrefs,
    [preferences, localPrefs]
  );

  const safeFavourites = useMemo(
    () => (Array.isArray(favourites) ? favourites : []),
    [favourites]
  );

  const handlePreferencesChange = (nextPrefs) => {
    const cleanNext = {
      allergies: normalizeAllergies(nextPrefs?.allergies),
      dislikes: Array.isArray(nextPrefs?.dislikes) ? nextPrefs.dislikes : []
    };
    setLocalPrefs(cleanNext);
    const handler = onUpdatePreferences || onSavePreferences;
    handler?.(cleanNext);
  };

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
  const syncBadge = getSyncBadgeMeta(syncStatus);

  return (
    <div className="you-tab">
      <header className="you-header">
        <div className="you-header-left">
          {onBack && (
            <button
              type="button"
              className="you-back-btn"
              onClick={onBack}
              aria-label="Go back"
            >
              <BackIcon size={20} />
              <span>Back</span>
            </button>
          )}
          <h1 className="you-title">Profile &amp; settings</h1>
        </div>
      </header>

      <section className="you-card" aria-labelledby="you-account-heading">
        <div className="you-section-head">
          <h2 id="you-account-heading" className="you-section-title" style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            <CloudIcon size={18} />
            <span>Account &amp; cloud sync</span>
          </h2>
          {user && (
            <span
              role="status"
              aria-live="polite"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                padding: "3px 10px",
                borderRadius: "var(--radius-pill)",
                border: `1px solid ${syncBadge.borderColor}`,
                backgroundColor: syncBadge.backgroundColor,
                color: syncBadge.color,
                fontSize: "var(--text-xs)",
                fontWeight: 800,
                whiteSpace: "nowrap"
              }}
            >
              <CloudIcon size={13} />
              <span>{syncBadge.label}</span>
            </span>
          )}
        </div>

        {!user ? (
          <>
            <p className="you-empty-text">
              Guest mode — data stays on this device.
            </p>
            <div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onOpenAccount?.()}
                style={{ minHeight: "44px" }}
              >
                Sign in / Create account
              </button>
            </div>
          </>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
              <strong style={{ fontSize: "var(--text-sm)", color: "var(--color-text-primary)", overflowWrap: "anywhere" }}>
                {user.displayName || user.email}
              </strong>
              {user.displayName && user.email && (
                <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", overflowWrap: "anywhere" }}>
                  {user.email}
                </span>
              )}
              <span className="num" style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)" }}>
                Last synced: {formatLastSynced(lastSyncedAt)}
              </span>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onOpenAccount?.()}
                style={{ minHeight: "44px" }}
              >
                Manage account
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={syncStatus === "syncing"}
                onClick={() => onSyncNow?.()}
                style={{ minHeight: "44px" }}
              >
                {syncStatus === "syncing" ? "Syncing..." : "Sync now"}
              </button>
              <button
                type="button"
                className="btn btn-danger-outline"
                onClick={() => onLogout?.()}
                style={{ minHeight: "44px" }}
              >
                Sign out
              </button>
            </div>
          </>
        )}
      </section>

      <section className="you-card" aria-labelledby="you-targets-heading">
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

      <section className="you-card" aria-labelledby="you-prefs-heading">
        <h2 id="you-prefs-heading" className="you-section-title">
          Allergies &amp; dislikes
        </h2>
        <p className="you-pref-desc">
          Stays in this browser only and is never sent to the server or Gemini. Matching dishes are
          left out of plans and flagged on menus.
        </p>

        <AllergyPreferencesFields
          allergies={activePrefs.allergies}
          dislikes={activePrefs.dislikes}
          idPrefix="you-allergy"
          onChangePreferences={handlePreferencesChange}
        />
      </section>

      {favouritesSection || (
        <section className="you-card" aria-labelledby="you-favs-heading">
          <div className="you-section-head">
            <h2 id="you-favs-heading" className="you-section-title you-title-with-icon">
              <StarIcon size={18} filled />
              <span>Saved meals</span>
            </h2>
          </div>

          {safeFavourites.length === 0 ? (
            <p className="you-empty-text">
              Star any logged meal to save it for one-tap logging.
            </p>
          ) : (
            <ul className="you-fav-list">
              {safeFavourites.map((fav) => {
                const items = Array.isArray(fav?.items) ? fav.items : [];
                const totals = calculateMealTotals(items);
                const mealLabel = MEAL_LABELS[fav.mealType] || "Meal";
                const itemCountText = `${items.length} ${items.length === 1 ? "item" : "items"}`;

                return (
                  <li key={fav.id} className="you-fav-row">
                    <div className="you-fav-info">
                      <div className="you-fav-title-line">
                        <span className="you-fav-name">{capitalizeFoodName(fav.name)}</span>
                        <span className="you-fav-badge">{mealLabel}</span>
                        <MealAllergyBadge items={items} allergies={activePrefs.allergies} />
                      </div>
                      <span className="you-fav-meta num">
                        {itemCountText} · {formatNumber(totals.kcal)} kcal ·{" "}
                        {formatNumber(totals.protein)} g protein
                      </span>
                    </div>
                    <div className="you-fav-actions">
                      {onLogFavourite && (
                        <button
                          type="button"
                          className="you-fav-log-btn"
                          onClick={() => onLogFavourite(fav)}
                        >
                          Log now
                        </button>
                      )}
                      {onRemoveFavourite && (
                        <button
                          type="button"
                          className="you-fav-remove-btn"
                          aria-label={`Remove saved meal ${capitalizeFoodName(fav.name)}`}
                          onClick={() => onRemoveFavourite(fav.id)}
                        >
                          <TrashIcon size={16} />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section className="you-card" aria-labelledby="you-sources-heading">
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
            <strong>Private by design:</strong> Your weight, height, age, sex, water log, weight
            history, and notes stay strictly local in this browser and are never sent in any server
            request.
          </li>
          <li>
            <strong>Estimates only:</strong> General meal planning, not medical advice.
          </li>
        </ul>
      </section>

      <section className="you-card" aria-labelledby="you-data-heading">
        <h2 id="you-data-heading" className="you-section-title">
          Saved browser data
        </h2>
        <p className="you-danger-desc">
          Meals, menus, plans, water, weight logs, notes, and setup preferences are stored only in
          this browser.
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
              Delete all saved meals, weekly menus, day plans, preferences, and logs from this
              browser? This cannot be undone.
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
