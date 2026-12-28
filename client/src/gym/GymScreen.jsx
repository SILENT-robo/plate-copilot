import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  ButtonRow,
  CommandBar,
  ScreenFrame,
  TopBar,
} from "../ui/index.js";
import { computeDailyCalorieBalance, getWorkoutsForDay } from "../lib/calorieBalance.js";
import { getLogicalDayKey } from "../lib/dayBoundary.js";
import {
  buildWorkoutLogFromSuggestion,
  countWorkoutsThisWeek,
  formatBurnKcal,
  formatWeekCountLabel,
  pickSuggestedWorkout,
} from "./gymLogic.js";
import "./gym.css";

export function GymScreen({
  profile = null,
  targetsResult = null,
  targets = null,
  dayMeals = [],
  dayTotals = null,
  workoutLogs = [],
  todayKey,
  balance = null,
  onBack,
  onSaveWorkoutLog,
  onDeleteWorkoutLog,
  onOpenMachine,
  onOpenHevy,
  onOpenPastWorkouts,
  onOpenAsk,
  onStartListening,
  onOpenCamera,
  isCommandBusy = false,
  commandBusyLabel = "Working…",
}) {
  const resolvedTodayKey = todayKey || getLogicalDayKey();
  const [loggedId, setLoggedId] = useState(null);
  const [loggedBurnKcal, setLoggedBurnKcal] = useState(0);
  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const resolvedTargets = targetsResult || targets || null;

  const resolvedBalance = useMemo(() => {
    if (balance) return balance;
    return computeDailyCalorieBalance({
      targetsResult: resolvedTargets,
      dayMeals,
      dayWorkouts: getWorkoutsForDay(workoutLogs, resolvedTodayKey),
      profile,
    });
  }, [balance, resolvedTargets, dayMeals, workoutLogs, resolvedTodayKey, profile]);

  const resolvedDayTotals = useMemo(() => {
    if (dayTotals && typeof dayTotals.kcal === "number") return dayTotals;
    return { kcal: resolvedBalance.incomingMealsKcal || 0 };
  }, [dayTotals, resolvedBalance.incomingMealsKcal]);

  const suggestion = useMemo(
    () =>
      pickSuggestedWorkout({
        profile,
        dayTotals: resolvedDayTotals,
        targets: resolvedTargets,
        balance: resolvedBalance,
      }),
    [profile, resolvedDayTotals, resolvedTargets, resolvedBalance]
  );

  const weekCount = useMemo(
    () => countWorkoutsThisWeek(workoutLogs, resolvedTodayKey),
    [workoutLogs, resolvedTodayKey]
  );

  function handleDidThis() {
    const log = buildWorkoutLogFromSuggestion(suggestion, {
      dayKey: resolvedTodayKey,
      weightKg: profile?.weightKg,
    });
    onSaveWorkoutLog?.(log);
    setLoggedId(log.id);
    setLoggedBurnKcal(log.estimatedKcalBurned);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setLoggedId(null);
    }, 6000);
  }

  function handleUndoLogged() {
    if (!loggedId) return;
    const idToRemove = loggedId;
    setLoggedId(null);
    if (timerRef.current) clearTimeout(timerRef.current);
    onDeleteWorkoutLog?.(idToRemove);
  }

  return (
    <ScreenFrame screenKey="gym">
      <TopBar onBack={onBack} backLabel="Back" title="Gym" />

      <div className="pc-gym-body">
        <h1 className="pc-gym-heading" data-screen-heading>
          {suggestion.heading}
        </h1>

        <div className="pc-list" role="list" aria-label="Suggested exercises">
          {suggestion.exercises.map((exercise) => (
            <div key={exercise.name} className="pc-list-row" role="listitem">
              <span className="pc-list-row-title">{exercise.name}</span>
              <span className="pc-list-row-value">{exercise.repsLabel}</span>
            </div>
          ))}
        </div>

        <p className="pc-gym-note">{suggestion.note}</p>

        {loggedId ? (
          <div className="pc-gym-status" role="status" aria-live="polite">
            <span>
              Logged. About {formatBurnKcal(loggedBurnKcal)} added to today’s budget.
            </span>
            {onDeleteWorkoutLog ? (
              <button
                type="button"
                className="pc-gym-inline-link"
                onClick={handleUndoLogged}
              >
                Undo
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="pc-list">
          <button
            type="button"
            className="pc-list-row"
            onClick={onOpenHevy}
          >
            <span className="pc-list-row-title">Import from Hevy</span>
            <span className="pc-list-row-value" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="pc-list-row"
            onClick={onOpenPastWorkouts}
          >
            <span className="pc-list-row-title">Past workouts</span>
            <span className="pc-list-row-value">
              {formatWeekCountLabel(weekCount)}
            </span>
          </button>
        </div>

        <div className="pc-spacer" />

        <ButtonRow>
          <Button variant="primary" onClick={handleDidThis}>
            I did this
          </Button>
          <Button variant="secondary" onClick={onOpenMachine}>
            Machine help
          </Button>
        </ButtonRow>
      </div>

      <CommandBar
        placeholder="40 min of badminton"
        onOpenAsk={onOpenAsk}
        onMic={onStartListening}
        onCamera={onOpenCamera}
        busy={isCommandBusy}
        busyLabel={commandBusyLabel}
      />
    </ScreenFrame>
  );
}
