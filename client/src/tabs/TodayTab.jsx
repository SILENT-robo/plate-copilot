import React, { useCallback, useEffect, useRef, useState } from "react";
import { DateBar } from "../components/DateBar.jsx";
import { DayPlanSection } from "../components/DayPlanSection.jsx";
import { ThaliIcon } from "../components/Icons.jsx";
import { MealEditorView } from "../components/MealEditorView.jsx";
import { NextMealCard } from "../components/NextMealCard.jsx";
import { ThaliSummaryCard } from "../components/ThaliSummaryCard.jsx";
import { TodayMealList } from "../components/TodayMealList.jsx";
import { getLogicalDayKey, getMealLabel } from "../lib/dayBoundary.js";
import { calculateMealTotals, formatNumber } from "../lib/nutrition.js";
import { adjustRemainingPlan, detectMealDeviation } from "../lib/planAdjust.js";
import {
  findMenuDayForDate,
  generateDayPlan,
  getMenuDishNames
} from "../lib/planClient.js";
import { getMealsForLogicalDay } from "../lib/storage.js";

export function TodayTab({
  deviceId,
  meals,
  menu,
  canteen,
  profile,
  targetsResult,
  plansByDate,
  selectedDayKey,
  onSelectDayKey,
  editingMealId,
  onOpenMeal,
  onCloseMeal,
  onUpdateMeal,
  onDeleteMeal,
  onSavePlanForDate,
  onOpenSetup,
  onOpenMenu
}) {
  const [, setClockTick] = useState(0);
  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [planError, setPlanError] = useState("");
  const [planUndoSnapshot, setPlanUndoSnapshot] = useState(null);

  const autoAttemptKeyRef = useRef("");
  const planAbortRef = useRef(null);

  // Re-evaluate logical day dynamically on focus, visibility change, or 30s tick
  useEffect(() => {
    const refresh = () => setClockTick((n) => n + 1);
    const intervalId = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    return () => {
      planAbortRef.current?.abort();
    };
  }, []);

  const todayKey = getLogicalDayKey(new Date());
  const activeDayKey = selectedDayKey || todayKey;
  const isToday = activeDayKey === todayKey;

  const dayMeals = getMealsForLogicalDay(meals, activeDayKey);
  const dayTotals = calculateMealTotals(dayMeals.flatMap((m) => m.items || []));
  const hasTargets = Boolean(targetsResult?.valid);
  const todayMenuDay = findMenuDayForDate(menu, todayKey);
  const todayPlan = plansByDate?.[todayKey] || null;

  const runGeneratePlan = useCallback(async () => {
    if (!hasTargets || !todayMenuDay) return;
    planAbortRef.current?.abort();
    const controller = new AbortController();
    planAbortRef.current = controller;

    setIsGeneratingPlan(true);
    setPlanError("");
    try {
      const nextPlan = await generateDayPlan({
        dateKey: todayKey,
        targets: {
          kcal: targetsResult.kcal,
          protein: targetsResult.protein,
          carbs: targetsResult.carbs,
          fat: targetsResult.fat
        },
        menu,
        canteen,
        diet: profile?.diet || "nonveg",
        deviceId,
        signal: controller.signal
      });
      if (!controller.signal.aborted) {
        setPlanUndoSnapshot(null);
        onSavePlanForDate(todayKey, nextPlan);
      }
    } catch (err) {
      if (err?.name !== "AbortError" && !controller.signal.aborted) {
        setPlanError(err?.message || "Could not build today's plan.");
      }
    } finally {
      if (planAbortRef.current === controller) {
        planAbortRef.current = null;
        setIsGeneratingPlan(false);
      }
    }
  }, [
    hasTargets,
    todayMenuDay,
    todayKey,
    targetsResult,
    menu,
    canteen,
    profile?.diet,
    deviceId,
    onSavePlanForDate
  ]);

  // Generate plan once per date when targets & menu exist and no saved plan exists yet
  useEffect(() => {
    if (!isToday || !hasTargets || !todayMenuDay || todayPlan || isGeneratingPlan) {
      return;
    }
    const attemptKey = `${todayKey}:${menu?.uploadedAt || 0}:${targetsResult.kcal}:${profile?.diet || ""}`;
    if (autoAttemptKeyRef.current === attemptKey) {
      return;
    }
    autoAttemptKeyRef.current = attemptKey;
    runGeneratePlan();
  }, [
    isToday,
    hasTargets,
    todayMenuDay,
    todayPlan,
    isGeneratingPlan,
    todayKey,
    menu?.uploadedAt,
    targetsResult?.kcal,
    profile?.diet,
    runGeneratePlan
  ]);

  const editingMeal = editingMealId ? meals.find((m) => m.id === editingMealId) || null : null;
  if (editingMeal) {
    const mealDayKey = editingMeal.dayKey || getLogicalDayKey(editingMeal.timestamp);
    const mealMenuDishes = getMenuDishNames(menu, mealDayKey, editingMeal.mealType);
    return (
      <MealEditorView
        meal={editingMeal}
        todayMenuDishes={mealMenuDishes}
        onBack={onCloseMeal}
        onUpdateMeal={onUpdateMeal}
      />
    );
  }

  const deviation = isToday ? detectMealDeviation(todayPlan, dayMeals) : { shouldOffer: false };

  const handleAdjustRestOfDay = () => {
    if (!todayPlan) return;
    const result = adjustRemainingPlan(todayPlan, dayMeals);
    if (!result.adjusted) return;
    setPlanUndoSnapshot(result.previousPlan);
    onSavePlanForDate(todayKey, result.nextPlan);
  };

  const handleUndoAdjust = () => {
    if (!planUndoSnapshot) return;
    onSavePlanForDate(todayKey, planUndoSnapshot);
    setPlanUndoSnapshot(null);
  };

  return (
    <>
      <header className="app-header">
        <div className="brand">
          <ThaliIcon size={28} />
          <div>
            <h1 className="brand-title">Plate Copilot</h1>
            <p className="brand-subtitle">Hostel mess planner &amp; logger</p>
          </div>
        </div>
      </header>

      <DateBar
        selectedDayKey={activeDayKey}
        todayKey={todayKey}
        onSelectDay={onSelectDayKey}
      />

      <ThaliSummaryCard
        dayTotals={dayTotals}
        targets={hasTargets ? targetsResult : null}
        loggedMeals={dayMeals}
        isToday={isToday}
        onOpenSetup={onOpenSetup}
      />

      {isToday && planUndoSnapshot && (
        <div className="adjust-banner" role="status" aria-live="polite">
          <span className="adjust-banner-text">
            Remaining meals adjusted for today.
          </span>
          <div style={{ display: "flex", gap: "6px" }}>
            <button type="button" className="btn btn-primary" onClick={handleUndoAdjust}>
              Undo
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setPlanUndoSnapshot(null)}
            >
              Keep
            </button>
          </div>
        </div>
      )}

      {isToday && !planUndoSnapshot && deviation.shouldOffer && (
        <div className="adjust-banner" role="region" aria-label="Adjust remaining plan">
          <span className="adjust-banner-text">
            {getMealLabel(deviation.triggerMealType)} was{" "}
            <span className="num">{formatNumber(Math.abs(deviation.deviationKcal))}</span> kcal{" "}
            {deviation.deviationKcal > 0 ? "over" : "under"} plan.
          </span>
          <button type="button" className="btn btn-primary" onClick={handleAdjustRestOfDay}>
            Adjust rest of day
          </button>
        </div>
      )}

      {isToday && (
        <NextMealCard
          plan={todayPlan}
          loggedMeals={dayMeals}
          hasMenu={Boolean(todayMenuDay)}
          hasTargets={hasTargets}
          isGeneratingPlan={isGeneratingPlan}
          planError={planError}
          onRetryPlan={runGeneratePlan}
          onOpenMenu={onOpenMenu}
        />
      )}

      <TodayMealList
        meals={dayMeals}
        dayKey={activeDayKey}
        isToday={isToday}
        onOpenMeal={onOpenMeal}
        onDeleteMeal={onDeleteMeal}
      />

      {isToday && hasTargets && todayPlan && (
        <DayPlanSection
          plan={todayPlan}
          isGenerating={isGeneratingPlan}
          planError={planError}
          onRegenerate={runGeneratePlan}
        />
      )}
    </>
  );
}
