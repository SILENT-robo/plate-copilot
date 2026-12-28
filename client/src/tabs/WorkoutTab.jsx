import React, { useEffect, useMemo, useRef, useState } from "react";
import { CalorieBalancePie } from "../components/CalorieBalancePie.jsx";
import { MachineVideoModal } from "../components/MachineVideoModal.jsx";
import { HevyConnectModal } from "../components/HevyConnectModal.jsx";
import { QuickWorkoutModal } from "../components/QuickWorkoutModal.jsx";
import {
  AlertIcon,
  CameraIcon,
  CheckIcon,
  DumbbellIcon,
  FlameIcon,
  PlusIcon,
  RefreshIcon,
  SparklesIcon,
  TrashIcon,
  UserIcon
} from "../components/Icons.jsx";
import {
  computeDailyCalorieBalance,
  estimateWorkoutBurnKcal,
  getWorkoutsForDay
} from "../lib/calorieBalance.js";
import { formatDayKey, getLogicalDayKey } from "../lib/dayBoundary.js";
import { fetchRecommendedWorkout } from "../lib/machineClient.js";
import { calculateMealTotals, formatNumber } from "../lib/nutrition.js";
import { generateUuidV4 } from "../lib/uuid.js";
import "./WorkoutTab.css";

const VALID_GOALS = new Set(["lose", "maintain", "gain"]);
const VALID_ACTIVITIES = new Set(["sitting", "walking", "sport"]);

const SOURCE_BADGES = {
  "hevy-api": { label: "Hevy API", className: "wk-source-hevy-api" },
  "hevy-csv": { label: "Hevy CSV", className: "wk-source-hevy-csv" },
  "quick-log": { label: "Quick Log", className: "wk-source-quick" },
  recommended: { label: "Recommended", className: "wk-source-recommended" }
};

function getSourceBadge(source) {
  return SOURCE_BADGES[source] || { label: "Logged", className: "wk-source-default" };
}

function clampFinite(value, min, max, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function formatDurationLabel(totalSeconds) {
  const safe = Math.max(0, Math.round(totalSeconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}s`;
  if (secs === 0) return `${mins}m`;
  return `${mins}m ${secs}s`;
}

function countLogSets(log) {
  if (typeof log?.totalSets === "number" && Number.isFinite(log.totalSets)) {
    return log.totalSets;
  }
  const exercises = Array.isArray(log?.exercises) ? log.exercises : [];
  let count = 0;
  for (const ex of exercises) {
    if (!Array.isArray(ex?.sets)) continue;
    count += ex.sets.length;
  }
  return count;
}

function extractEatenDishes(dayMeals) {
  const seen = new Set();
  const dishes = [];
  if (!Array.isArray(dayMeals)) return dishes;

  for (const meal of dayMeals) {
    const items = Array.isArray(meal?.items) ? meal.items : [];
    for (const item of items) {
      const name = String(item?.item || item?.name || "").trim().slice(0, 80);
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      dishes.push(name);
      if (dishes.length >= 40) return dishes;
    }
  }
  return dishes;
}

async function copyTextToClipboard(text) {
  if (!text) return false;
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function WorkoutTab({
  deviceId,
  profile,
  targetsResult,
  dayMeals = [],
  workoutLogs = [],
  todayKey,
  balance,
  onSaveWorkoutLog,
  onMergeWorkoutLogs,
  onDeleteWorkoutLog,
  onOpenMore
}) {
  const [showMachineModal, setShowMachineModal] = useState(false);
  const [showHevyModal, setShowHevyModal] = useState(false);
  const [showQuickModal, setShowQuickModal] = useState(false);

  const [recommendation, setRecommendation] = useState(null);
  const [recLoading, setRecLoading] = useState(false);
  const [recError, setRecError] = useState("");
  const [recCopied, setRecCopied] = useState(false);
  const [recLogged, setRecLogged] = useState(false);
  const copiedTimerRef = useRef(null);
  const loggedTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      if (loggedTimerRef.current) clearTimeout(loggedTimerRef.current);
    };
  }, []);

  const resolvedTodayKey = todayKey || getLogicalDayKey();
  const safeWeightKg = clampFinite(profile?.weightKg, 30, 250, 65);

  const resolvedBalance = useMemo(() => {
    if (balance) return balance;
    return computeDailyCalorieBalance({
      targetsResult,
      dayMeals,
      dayWorkouts: getWorkoutsForDay(workoutLogs, resolvedTodayKey),
      profile
    });
  }, [balance, targetsResult, dayMeals, workoutLogs, resolvedTodayKey, profile]);

  const dayTotals = useMemo(() => {
    const allItems = (Array.isArray(dayMeals) ? dayMeals : []).flatMap((meal) =>
      Array.isArray(meal?.items) ? meal.items : []
    );
    return calculateMealTotals(allItems);
  }, [dayMeals]);

  const eatenDishes = useMemo(() => extractEatenDishes(dayMeals), [dayMeals]);

  const recentWorkouts = useMemo(() => {
    if (!Array.isArray(workoutLogs)) return [];
    return [...workoutLogs]
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, 15);
  }, [workoutLogs]);

  async function handleSuggestWorkout() {
    if (recLoading) return;
    setRecLoading(true);
    setRecError("");
    setRecCopied(false);
    setRecLogged(false);

    const rawGoal = String(profile?.goal || "maintain").trim().toLowerCase();
    const goal = VALID_GOALS.has(rawGoal) ? rawGoal : "maintain";
    const rawActivity = String(profile?.activity || "walking").trim().toLowerCase();
    const activity = VALID_ACTIVITIES.has(rawActivity) ? rawActivity : "walking";

    const targetsPayload = targetsResult
      ? {
          kcal: clampFinite(targetsResult.kcal, 0, 20000, 0),
          protein: clampFinite(targetsResult.protein, 0, 20000, 0),
          carbs: clampFinite(targetsResult.carbs, 0, 20000, 0),
          fat: clampFinite(targetsResult.fat, 0, 20000, 0)
        }
      : null;

    const dayTotalsPayload = {
      kcal: clampFinite(dayTotals.kcal, 0, 20000, 0),
      protein: clampFinite(dayTotals.protein, 0, 20000, 0),
      carbs: clampFinite(dayTotals.carbs, 0, 20000, 0),
      fat: clampFinite(dayTotals.fat, 0, 20000, 0)
    };

    try {
      const data = await fetchRecommendedWorkout({
        goal,
        activity,
        weightKg: safeWeightKg,
        targets: targetsPayload,
        dayTotals: dayTotalsPayload,
        eatenDishes,
        workoutBurnToday: clampFinite(resolvedBalance.workoutBurnKcal, 0, 5000, 0),
        workoutBurnNeeded: clampFinite(resolvedBalance.workoutBurnNeededKcal, 0, 5000, 0),
        deviceId
      });
      setRecommendation(data);
    } catch (err) {
      setRecError(err?.message || "Could not suggest a workout right now. Please try again.");
    } finally {
      setRecLoading(false);
    }
  }

  function handleLogRecommendation() {
    if (!recommendation) return;
    const durationMinutes = clampFinite(recommendation.durationMinutes, 5, 240, 35);
    const exercises = (Array.isArray(recommendation.exercises) ? recommendation.exercises : []).map(
      (ex) => ({
        exerciseId: null,
        name: ex?.name || "Exercise",
        muscleGroup: ex?.muscleGroup || "",
        equipment: ex?.equipment || "",
        met: typeof ex?.met === "number" && Number.isFinite(ex.met) ? ex.met : 4.5,
        sets: Array.from(
          { length: Math.max(1, Math.min(8, Math.round(ex?.sets || 3))) },
          () => ({
            weightKg: null,
            reps: null,
            completed: true,
            formScore: null
          })
        )
      })
    );

    const draftLog = {
      id: generateUuidV4(),
      dateKey: resolvedTodayKey,
      timestamp: Date.now(),
      name: recommendation.title || "Recommended Workout",
      source: "recommended",
      durationSeconds: durationMinutes * 60,
      exercises
    };

    const computedBurn = estimateWorkoutBurnKcal(draftLog, safeWeightKg);
    const estimatedKcalBurned =
      typeof recommendation.estimatedBurnKcal === "number" &&
      Number.isFinite(recommendation.estimatedBurnKcal) &&
      recommendation.estimatedBurnKcal > 0
        ? Math.round(recommendation.estimatedBurnKcal)
        : computedBurn;

    onSaveWorkoutLog?.({
      ...draftLog,
      estimatedKcalBurned
    });

    setRecLogged(true);
    if (loggedTimerRef.current) clearTimeout(loggedTimerRef.current);
    loggedTimerRef.current = setTimeout(() => setRecLogged(false), 2500);
  }

  async function handleCopyForHevy() {
    if (!recommendation) return;
    const text =
      recommendation.hevyPasteText ||
      [
        recommendation.title || "Today's Workout",
        ...(Array.isArray(recommendation.exercises) ? recommendation.exercises : []).map(
          (ex) => `${ex.name} — ${ex.sets}×${ex.targetReps}`
        )
      ].join("\n");

    const ok = await copyTextToClipboard(text);
    if (ok) {
      setRecCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setRecCopied(false), 2000);
    }
  }

  return (
    <div className="wk-tab-root">
      <header className="mfp-header">
        <h1 className="mfp-header-title">Workout</h1>
        <button
          type="button"
          className="mfp-avatar-btn"
          aria-label="Account and settings"
          onClick={onOpenMore}
        >
          <UserIcon size={20} />
        </button>
      </header>

      <CalorieBalancePie balance={resolvedBalance} />

      <section className="wk-hero-grid" aria-label="Workout tools">
        <button
          type="button"
          className="wk-hero-card"
          onClick={() => setShowMachineModal(true)}
        >
          <span className="wk-hero-icon" aria-hidden="true">
            <CameraIcon size={22} />
          </span>
          <span className="wk-hero-title">Snap a Gym Machine</span>
          <span className="wk-hero-sub">AI Video Guide</span>
        </button>

        <button
          type="button"
          className="wk-hero-card"
          onClick={() => setShowHevyModal(true)}
        >
          <span className="wk-hero-icon wk-hero-icon-hevy" aria-hidden="true">
            <DumbbellIcon size={22} />
          </span>
          <span className="wk-hero-title">Connect Hevy</span>
          <span className="wk-hero-sub">CSV (Free) · API (Pro)</span>
        </button>
      </section>

      <section className="wk-rec-card" aria-label="Today's recommended workout">
        <div className="wk-rec-head">
          <div>
            <h2 className="wk-rec-section-title">Today&apos;s Recommended Workout</h2>
            <p className="wk-muted" style={{ margin: "2px 0 0" }}>
              Tailored to your goal, meals eaten today &amp; burn needed
            </p>
          </div>
          {recommendation ? (
            <button
              type="button"
              className="wk-rec-refresh-btn"
              onClick={handleSuggestWorkout}
              disabled={recLoading}
              aria-label="Refresh workout recommendation"
            >
              <RefreshIcon size={16} />
              <span>Refresh</span>
            </button>
          ) : null}
        </div>

        {recError ? (
          <div className="mv-alert mv-alert-danger" role="alert">
            <AlertIcon size={18} />
            <div className="mv-alert-body">{recError}</div>
          </div>
        ) : null}

        {recLoading ? (
          <div className="mv-status-card" role="status" aria-live="polite">
            <span className="mv-spinner" aria-hidden="true" />
            <div>
              <div style={{ fontWeight: 700, fontSize: "0.9375rem" }}>
                Building today&apos;s session...
              </div>
              <div className="wk-muted">Matching your meals and calorie balance</div>
            </div>
          </div>
        ) : null}

        {!recommendation && !recLoading ? (
          <button
            type="button"
            className="btn btn-primary wk-rec-cta"
            onClick={handleSuggestWorkout}
          >
            <SparklesIcon size={18} />
            Suggest Workout for Today
          </button>
        ) : null}

        {recommendation && !recLoading ? (
          <div className="wk-rec-body">
            <div className="wk-rec-title-row">
              <h3 className="wk-rec-title">{recommendation.title}</h3>
              <div className="wk-chip-list">
                {recommendation.focus ? (
                  <span className="wk-chip wk-chip-accent">{recommendation.focus}</span>
                ) : null}
                <span className="wk-chip num">
                  {recommendation.durationMinutes} min
                </span>
                <span className="wk-chip wk-chip-green num">
                  <FlameIcon size={13} />
                  ~{formatNumber(recommendation.estimatedBurnKcal)} kcal
                </span>
              </div>
            </div>

            {recommendation.rationale ? (
              <p className="wk-rec-rationale">{recommendation.rationale}</p>
            ) : null}

            {recommendation.mealPairingNote ? (
              <div className="wk-rec-meal-note">
                <strong>Meal Pairing:</strong> {recommendation.mealPairingNote}
              </div>
            ) : null}

            {Array.isArray(recommendation.exercises) && recommendation.exercises.length > 0 ? (
              <ul className="wk-rec-ex-list">
                {recommendation.exercises.map((ex, idx) => (
                  <li key={`${ex.name}-${idx}`} className="wk-rec-ex-item">
                    <div className="wk-row-between">
                      <span className="wk-rec-ex-name">{ex.name}</span>
                      <span className="wk-rec-ex-meta num">
                        {ex.sets} × {ex.targetReps} · {ex.restSeconds}s
                      </span>
                    </div>
                    {ex.coachingCue ? (
                      <div className="wk-rec-ex-cue">{ex.coachingCue}</div>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}

            <div className="wk-rec-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleLogRecommendation}
              >
                {recLogged ? <CheckIcon size={16} /> : <PlusIcon size={16} />}
                {recLogged ? "Logged!" : "Log This Workout"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleCopyForHevy}
              >
                {recCopied ? <CheckIcon size={16} /> : null}
                {recCopied ? "Copied!" : "Copy for Hevy"}
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <button
        type="button"
        className="btn btn-secondary wk-quick-log-btn"
        onClick={() => setShowQuickModal(true)}
      >
        <PlusIcon size={18} />
        Quick Log Workout / Cardio
      </button>

      <section aria-label="Logged workouts">
        <div className="mfp-section-head">
          <h2 className="mfp-section-title">Logged Workouts</h2>
          <span className="wk-muted num">{recentWorkouts.length} shown</span>
        </div>

        {recentWorkouts.length === 0 ? (
          <div className="empty-state">
            No workouts logged yet. Import from Hevy, log a quick workout, or try today&apos;s recommendation above.
          </div>
        ) : (
          <div className="wk-history-list">
            {recentWorkouts.map((log) => {
              const badge = getSourceBadge(log.source);
              const dateLabel = formatDayKey(log.dateKey || log.timestamp);
              const kcal = Math.round(log.estimatedKcalBurned || 0);
              const exercisesCount = Array.isArray(log.exercises) ? log.exercises.length : 0;
              const setsCount = countLogSets(log);
              return (
                <article key={log.id} className="wk-history-card">
                  <div className="wk-history-top">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="wk-history-name-row">
                        <span className="wk-history-name">{log.name || "Workout"}</span>
                        <span className={`wk-source-badge ${badge.className}`}>
                          {badge.label}
                        </span>
                      </div>
                      <div className="wk-history-stats num">
                        <span>{dateLabel}</span>
                        <span>· {formatDurationLabel(log.durationSeconds)}</span>
                        <span>
                          · {exercisesCount} {exercisesCount === 1 ? "exercise" : "exercises"}
                        </span>
                        {setsCount > 0 ? (
                          <span>
                            · {setsCount} {setsCount === 1 ? "set" : "sets"}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="wk-history-right">
                      <span className="wk-history-kcal num">
                        -{formatNumber(kcal)} kcal
                      </span>
                      <button
                        type="button"
                        className="wk-icon-btn wk-icon-btn-danger"
                        aria-label={`Delete workout ${log.name || "entry"}`}
                        onClick={() => onDeleteWorkoutLog?.(log.id)}
                      >
                        <TrashIcon size={18} />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <p className="wk-disclaimer">
        Burn estimates use MET × body weight × duration. General guidance, not medical advice.
      </p>

      <MachineVideoModal
        isOpen={showMachineModal}
        deviceId={deviceId}
        onClose={() => setShowMachineModal(false)}
      />

      <HevyConnectModal
        isOpen={showHevyModal}
        deviceId={deviceId}
        weightKg={safeWeightKg}
        existingLogs={workoutLogs}
        onImportWorkouts={onMergeWorkoutLogs}
        onClose={() => setShowHevyModal(false)}
      />

      <QuickWorkoutModal
        isOpen={showQuickModal}
        weightKg={safeWeightKg}
        todayKey={resolvedTodayKey}
        onSaveWorkoutLog={onSaveWorkoutLog}
        onClose={() => setShowQuickModal(false)}
      />
    </div>
  );
}
