import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AllergyBadge,
  AllergyDisclaimerBanner,
  MealAllergyBadge
} from "../components/AllergyBadge.jsx";
import { CalorieBalancePie } from "../components/CalorieBalancePie.jsx";
import { DayPlanSection } from "../components/DayPlanSection.jsx";
import {
  AlertIcon,
  BackIcon,
  BreakfastIcon,
  DinnerIcon,
  DumbbellIcon,
  ForwardIcon,
  LunchIcon,
  MoreDotsIcon,
  NoteIcon,
  ScaleIcon,
  SnacksIcon,
  StarIcon,
  TrashIcon,
  UserIcon,
  WaterDropIcon
} from "../components/Icons.jsx";
import { MealEditorView } from "../components/MealEditorView.jsx";
import { MfpSummaryCards } from "../components/MfpSummaryCards.jsx";
import { NextBestBiteCard } from "../components/NextBestBiteCard.jsx";
import { TomorrowView } from "../components/TomorrowView.jsx";
import { WeekStrip } from "../components/WeekStrip.jsx";
import { getDishAllergenInfo } from "../lib/allergens.js";
import { estimateWorkoutBurnKcal, getWorkoutsForDay } from "../lib/calorieBalance.js";
import {
  formatDayKey,
  formatMealTime,
  getLogicalDayKey,
  getMealLabel,
  MEAL_TYPES,
  shiftDayKey
} from "../lib/dayBoundary.js";
import { filterPlanForPreferences } from "../lib/dietFilter.js";
import { computeNextBestBite } from "../lib/nextBestBite.js";
import {
  calculateMealTotals,
  capitalizeFoodName,
  formatNumber
} from "../lib/nutrition.js";
import { adjustRemainingPlan, detectMealDeviation } from "../lib/planAdjust.js";
import {
  findMenuDayForDate,
  generateDayPlan,
  getMenuDishNames
} from "../lib/planClient.js";
import {
  canUseAteAsPlanned,
  findSameAsLastTimeCandidate,
  formatFirstTwoDishes,
  getMealOccurrenceNumber
} from "../lib/quickLog.js";
import { getMealsForLogicalDay } from "../lib/storage.js";
import {
  formatWaterTotal,
  getWaterForDay,
  WATER_BOTTLE_ML,
  WATER_GLASS_ML
} from "../lib/water.js";

const MEAL_ICONS = {
  breakfast: BreakfastIcon,
  lunch: LunchIcon,
  snacks: SnacksIcon,
  dinner: DinnerIcon
};

function getLatestWeightEntry(weightLog) {
  if (!Array.isArray(weightLog) || weightLog.length === 0) return null;
  const sorted = [...weightLog]
    .filter((entry) => entry && typeof entry.weightKg === "number" && Number.isFinite(entry.weightKg))
    .sort((a, b) => {
      if (a.dateKey !== b.dateKey) return a.dateKey < b.dateKey ? 1 : -1;
      return (b.timestamp || 0) - (a.timestamp || 0);
    });
  return sorted[0] || null;
}

export function TodayTab({
  deviceId,
  meals = [],
  menu,
  canteen,
  profile,
  targetsResult,
  plansByDate = {},
  selectedDayKey,
  onSelectDayKey,
  editingMealId,
  onOpenMeal,
  onCloseMeal,
  onUpdateMeal,
  onDeleteMeal,
  onSavePlanForDate,
  onOpenSetup,
  onOpenMenu,
  onOpenMore,
  onOpenDiary,
  onOpenQuickLog,
  onAteAsPlanned,
  onSameAsLastTime,
  onOpenMenuPicker,
  onOpenDescribe,
  preferences = { allergies: [], dislikes: [] },
  waterByDate = {},
  lastWaterDelta = null,
  onAddWater,
  onUndoWater,
  onOpenWater,
  weightLog = [],
  onOpenWeight,
  notesByDate = {},
  onOpenNote,
  favourites = [],
  onSaveFavourite,
  onLogFavourite,
  onAddNextBestBite,
  dismissedNextBestBiteIds,
  onDismissNextBestBite,
  tomorrowPlan = null,
  isGeneratingTomorrow = false,
  tomorrowError = "",
  onGenerateTomorrow,
  isGeneratingPlan: isGeneratingPlanProp,
  planError: planErrorProp,
  onGenerateTodayPlan,
  workoutLogs = [],
  calorieBalance = null,
  onOpenWorkout
}) {
  const [, setClockTick] = useState(0);
  const [localIsGeneratingPlan, setLocalIsGeneratingPlan] = useState(false);
  const [localPlanError, setLocalPlanError] = useState("");
  const [planUndoSnapshot, setPlanUndoSnapshot] = useState(null);
  const [openMenuMealType, setOpenMenuMealType] = useState(null);
  const [localDismissedIds, setLocalDismissedIds] = useState([]);

  const autoAttemptKeyRef = useRef("");
  const planAbortRef = useRef(null);

  const isGeneratingPlan =
    typeof isGeneratingPlanProp === "boolean" ? isGeneratingPlanProp : localIsGeneratingPlan;
  const planError = typeof planErrorProp === "string" ? planErrorProp : localPlanError;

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

  useEffect(() => {
    if (!openMenuMealType) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") setOpenMenuMealType(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openMenuMealType]);

  const now = new Date();
  const todayKey = getLogicalDayKey(now);
  const tomorrowKey = shiftDayKey(todayKey, 1);
  const activeDayKey = selectedDayKey || todayKey;
  const isToday = activeDayKey === todayKey;
  const isTomorrow = activeDayKey === tomorrowKey;

  const safeAllergies = Array.isArray(preferences?.allergies) ? preferences.allergies : [];
  const safeDislikes = Array.isArray(preferences?.dislikes) ? preferences.dislikes : [];
  const safeFavourites = Array.isArray(favourites) ? favourites : [];

  const dayMeals = useMemo(
    () => (isTomorrow ? [] : getMealsForLogicalDay(meals, activeDayKey)),
    [isTomorrow, meals, activeDayKey]
  );

  const dayWorkouts = useMemo(
    () => (isTomorrow ? [] : getWorkoutsForDay(workoutLogs, activeDayKey)),
    [isTomorrow, workoutLogs, activeDayKey]
  );

  const dayWorkoutBurnKcal = useMemo(() => {
    let total = 0;
    for (const log of dayWorkouts) {
      if (
        typeof log?.estimatedKcalBurned === "number" &&
        Number.isFinite(log.estimatedKcalBurned) &&
        log.estimatedKcalBurned > 0
      ) {
        total += Math.round(log.estimatedKcalBurned);
      } else {
        total += estimateWorkoutBurnKcal(log, profile?.weightKg);
      }
    }
    return total;
  }, [dayWorkouts, profile?.weightKg]);

  const mealsByType = useMemo(() => {
    const map = { breakfast: [], lunch: [], snacks: [], dinner: [] };
    for (const meal of dayMeals) {
      if (meal && map[meal.mealType]) {
        map[meal.mealType].push(meal);
      }
    }
    for (const type of MEAL_TYPES) {
      map[type].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    }
    return map;
  }, [dayMeals]);

  const dayTotals = useMemo(
    () => calculateMealTotals(dayMeals.flatMap((m) => m.items || [])),
    [dayMeals]
  );

  const hasTargets = Boolean(targetsResult?.valid);
  const todayMenuDay = findMenuDayForDate(menu, todayKey);
  const tomorrowMenuDay = findMenuDayForDate(menu, tomorrowKey);
  const rawTodayPlan = plansByDate?.[todayKey] || null;
  const filterOptions = useMemo(
    () => ({
      allergies: safeAllergies,
      dislikes: safeDislikes,
      diet: profile?.diet || "nonveg",
      menu,
      canteen
    }),
    [safeAllergies, safeDislikes, profile?.diet, menu, canteen]
  );
  const filteredTodayPlanResult = useMemo(
    () => filterPlanForPreferences(rawTodayPlan, filterOptions),
    [rawTodayPlan, filterOptions]
  );
  const todayPlan = filteredTodayPlanResult.plan;
  const activeTomorrowPlan = tomorrowPlan || plansByDate?.[tomorrowKey] || null;

  const runGenerateTodayPlan = useCallback(async () => {
    if (!hasTargets || !todayMenuDay) return;
    if (typeof onGenerateTodayPlan === "function") {
      setPlanUndoSnapshot(null);
      return onGenerateTodayPlan();
    }
    planAbortRef.current?.abort();
    const controller = new AbortController();
    planAbortRef.current = controller;

    setLocalIsGeneratingPlan(true);
    setLocalPlanError("");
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
        dislikes: safeDislikes,
        allergies: safeAllergies,
        deviceId,
        signal: controller.signal
      });
      if (!controller.signal.aborted) {
        setPlanUndoSnapshot(null);
        onSavePlanForDate?.(todayKey, nextPlan);
      }
    } catch (err) {
      if (err?.name !== "AbortError" && !controller.signal.aborted) {
        setLocalPlanError(err?.message || "Could not build today's plan.");
      }
    } finally {
      if (planAbortRef.current === controller) {
        planAbortRef.current = null;
        setLocalIsGeneratingPlan(false);
      }
    }
  }, [
    hasTargets,
    todayMenuDay,
    onGenerateTodayPlan,
    todayKey,
    targetsResult,
    menu,
    canteen,
    profile?.diet,
    safeDislikes,
    safeAllergies,
    deviceId,
    onSavePlanForDate
  ]);

  useEffect(() => {
    if (!isToday || !hasTargets || !todayMenuDay || rawTodayPlan || isGeneratingPlan) {
      return;
    }
    const attemptKey = `${todayKey}:${menu?.uploadedAt || 0}:${targetsResult.kcal}:${profile?.diet || ""}:${safeAllergies.join(",")}:${safeDislikes.join(",")}`;
    if (autoAttemptKeyRef.current === attemptKey) {
      return;
    }
    autoAttemptKeyRef.current = attemptKey;
    runGenerateTodayPlan();
  }, [
    isToday,
    hasTargets,
    todayMenuDay,
    rawTodayPlan,
    isGeneratingPlan,
    todayKey,
    menu?.uploadedAt,
    targetsResult?.kcal,
    profile?.diet,
    safeAllergies,
    safeDislikes,
    runGenerateTodayPlan
  ]);

  const effectiveDismissedIds = useMemo(() => {
    const merged = new Set(localDismissedIds);
    if (dismissedNextBestBiteIds instanceof Set) {
      for (const id of dismissedNextBestBiteIds) merged.add(id);
    } else if (Array.isArray(dismissedNextBestBiteIds)) {
      for (const id of dismissedNextBestBiteIds) merged.add(id);
    }
    return merged;
  }, [localDismissedIds, dismissedNextBestBiteIds]);

  const handleDismissSuggestion = (mealId) => {
    if (mealId) {
      setLocalDismissedIds((prev) => (prev.includes(mealId) ? prev : [...prev, mealId]));
    }
    onDismissNextBestBite?.(mealId);
  };

  const editingMeal = editingMealId ? meals.find((m) => m.id === editingMealId) || null : null;
  const latestTodayMeal = dayMeals[0] || null;

  const targetMealForNbb = editingMeal || latestTodayMeal;
  const nextBestBite = useMemo(() => {
    if (!targetMealForNbb || !hasTargets) return null;
    const mealDayKey =
      targetMealForNbb.dayKey || getLogicalDayKey(targetMealForNbb.timestamp || Date.now());
    if (mealDayKey !== todayKey) return null;
    const mealsForDay = getMealsForLogicalDay(meals, mealDayKey);
    return computeNextBestBite({
      meal: targetMealForNbb,
      dayMeals: mealsForDay,
      menu,
      todayPlan:
        mealDayKey === todayKey
          ? todayPlan
          : filterPlanForPreferences(plansByDate?.[mealDayKey], filterOptions).plan,
      targets: targetsResult,
      diet: profile?.diet || "nonveg",
      preferences,
      dismissedIds: effectiveDismissedIds
    });
  }, [
    targetMealForNbb,
    hasTargets,
    todayKey,
    todayPlan,
    filterOptions,
    meals,
    menu,
    plansByDate,
    targetsResult,
    profile?.diet,
    preferences,
    effectiveDismissedIds
  ]);

  const anyLoggedAllergyMatch = useMemo(() => {
    if (safeAllergies.length === 0) return false;
    return dayMeals.some((m) =>
      (m.items || []).some((it) => Boolean(getDishAllergenInfo(it?.item, safeAllergies).badgeText))
    );
  }, [dayMeals, safeAllergies]);

  if (editingMeal) {
    const mealDayKey = editingMeal.dayKey || getLogicalDayKey(editingMeal.timestamp);
    const mealMenuDishes = getMenuDishNames(menu, mealDayKey, editingMeal.mealType);
    const editorTopContent =
      nextBestBite && nextBestBite.mealId === editingMeal.id ? (
        <NextBestBiteCard
          suggestion={nextBestBite}
          onAdd={onAddNextBestBite}
          onDismiss={handleDismissSuggestion}
        />
      ) : null;

    return (
      <MealEditorView
        meal={editingMeal}
        meals={meals}
        todayMenuDishes={mealMenuDishes}
        allergies={safeAllergies}
        favourites={safeFavourites}
        topContent={editorTopContent}
        onBack={onCloseMeal}
        onUpdateMeal={onUpdateMeal}
        onSaveFavourite={onSaveFavourite}
      />
    );
  }

  const deviation = isToday
    ? detectMealDeviation(todayPlan, dayMeals, now, filterOptions)
    : { shouldOffer: false };
  const handleAdjustRestOfDay = () => {
    if (!todayPlan) return;
    const result = adjustRemainingPlan(todayPlan, dayMeals, now, filterOptions);
    if (!result.adjusted) return;
    setPlanUndoSnapshot(result.previousPlan);
    onSavePlanForDate?.(todayKey, result.nextPlan);
  };

  const handleUndoAdjust = () => {
    if (!planUndoSnapshot) return;
    onSavePlanForDate?.(todayKey, planUndoSnapshot);
    setPlanUndoSnapshot(null);
  };

  const waterMl = getWaterForDay(waterByDate, activeDayKey);
  const canUndoWater =
    Boolean(lastWaterDelta) && lastWaterDelta.dayKey === activeDayKey && lastWaterDelta.ml > 0;
  const latestWeight = getLatestWeightEntry(weightLog);
  const activeNote = typeof notesByDate?.[activeDayKey] === "string" ? notesByDate[activeDayKey] : "";
  const headerTitle = isToday ? "Today" : isTomorrow ? "Tomorrow" : formatDayKey(activeDayKey);

  const effectiveTargets =
    hasTargets && calorieBalance && calorieBalance.effectiveIntakeBudgetKcal > 0
      ? { ...targetsResult, kcal: calorieBalance.effectiveIntakeBudgetKcal }
      : hasTargets
        ? targetsResult
        : null;

  return (
    <>
      <header className="mfp-header">
        <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
          {!isToday && (
            <button
              type="button"
              className="date-nav-btn"
              aria-label="Previous day"
              onClick={() => onSelectDayKey?.(shiftDayKey(activeDayKey, -1))}
            >
              <BackIcon size={18} />
            </button>
          )}
          <h1 className="mfp-header-title">{headerTitle}</h1>
          {!isToday && (
            <button
              type="button"
              className="date-nav-btn"
              aria-label="Next day"
              disabled={isTomorrow}
              onClick={() => onSelectDayKey?.(shiftDayKey(activeDayKey, 1))}
            >
              <ForwardIcon size={18} />
            </button>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          {isToday && (
            <button
              type="button"
              className="mfp-text-link"
              style={{
                background: "var(--color-bg-surface)",
                border: "1px solid var(--color-border-subtle)",
                borderRadius: "999px",
                padding: "0 12px",
                minHeight: "36px",
                fontSize: "0.8125rem"
              }}
              onClick={() => onSelectDayKey?.(tomorrowKey)}
            >
              Tomorrow
            </button>
          )}
          {!isToday && (
            <button
              type="button"
              className="mfp-text-link"
              style={{
                background: "var(--color-accent-soft)",
                border: "1px solid var(--color-accent-pill)",
                borderRadius: "999px",
                padding: "0 12px",
                minHeight: "36px",
                fontSize: "0.8125rem"
              }}
              onClick={() => onSelectDayKey?.(todayKey)}
            >
              Back to today
            </button>
          )}
          <button
            type="button"
            className="mfp-avatar-btn"
            aria-label="Open profile and settings"
            onClick={() => onOpenMore?.()}
          >
            <UserIcon size={20} />
          </button>
        </div>
      </header>

      {isTomorrow ? (
        <TomorrowView
          tomorrowKey={tomorrowKey}
          tomorrowMenuDay={tomorrowMenuDay}
          tomorrowPlan={activeTomorrowPlan}
          hasTargets={hasTargets}
          allergies={safeAllergies}
          dislikes={safeDislikes}
          diet={profile?.diet || "nonveg"}
          menu={menu}
          canteen={canteen}
          isGeneratingPlan={isGeneratingTomorrow}
          planError={tomorrowError}
          onPlanTomorrow={() => onGenerateTomorrow?.()}
          onOpenMenu={onOpenMenu}
          onOpenSetup={onOpenSetup}
        />
      ) : (
        <>
          <WeekStrip
            selectedDayKey={activeDayKey}
            todayKey={todayKey}
            meals={meals}
            onSelectDay={(dayKey) => {
              setOpenMenuMealType(null);
              onSelectDayKey?.(dayKey);
            }}
          />

          <MfpSummaryCards
            dayTotals={dayTotals}
            targets={effectiveTargets}
            loggedMeals={dayMeals}
            isToday={isToday}
            onOpenSetup={onOpenSetup}
          />

          {calorieBalance && calorieBalance.workoutBurnKcal > 0 && (
            <div style={{ margin: "0 0 10px", display: "flex", justifyContent: "flex-start" }}>
              <span
                className="num"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                  padding: "4px 10px",
                  borderRadius: "999px",
                  backgroundColor: "var(--color-bg-success-soft)",
                  border: "1px solid #b9e4c7",
                  color: "var(--color-success)",
                  fontSize: "0.75rem",
                  fontWeight: 700
                }}
              >
                <DumbbellIcon size={13} />
                <span>
                  +{formatNumber(calorieBalance.workoutBurnKcal)} workout kcal added to{" "}
                  {isToday ? "today\u2019s" : "this day\u2019s"} budget
                </span>
              </span>
            </div>
          )}

          {isToday && calorieBalance && (
            <CalorieBalancePie
              balance={calorieBalance}
              compact
              onOpenWorkout={onOpenWorkout}
            />
          )}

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
                You&apos;re on course for{" "}
                <span className="num">{formatNumber(deviation.projectedKcal)}</span> of{" "}
                <span className="num">{formatNumber(deviation.targetKcal)}</span> kcal.
              </span>
              <button type="button" className="btn btn-primary" onClick={handleAdjustRestOfDay}>
                Adjust rest of day
              </button>
            </div>
          )}

          {isToday && nextBestBite && (
            <NextBestBiteCard
              suggestion={nextBestBite}
              onAdd={onAddNextBestBite}
              onDismiss={handleDismissSuggestion}
            />
          )}

          <section aria-label="Meals" style={{ marginTop: "12px" }}>
            <div className="mfp-section-head">
              <h2 className="mfp-section-title">Meals</h2>
              <button
                type="button"
                className="mfp-text-link"
                onClick={() => onOpenDiary?.()}
              >
                View diary
              </button>
            </div>

            {anyLoggedAllergyMatch && (
              <AllergyDisclaimerBanner show className="mb-2" />
            )}

            {isToday && todayPlan?.removedBecauseOfAllergies && !isGeneratingPlan && (
              <div className="notice notice-warning" role="status" style={{ marginBottom: "8px" }}>
                <div className="notice-body">
                  <AlertIcon size={18} />
                  <span>Some dishes were removed because of your allergies</span>
                </div>
              </div>
            )}

            <div style={{ display: "grid", gap: "8px" }}>
              {MEAL_TYPES.map((type) => {
                const IconComponent = MEAL_ICONS[type];
                const slotMeals = mealsByType[type] || [];
                const slotTotals = calculateMealTotals(slotMeals.flatMap((m) => m.items || []));
                const planSlotItems = Array.isArray(todayPlan?.meals?.[type])
                  ? todayPlan.meals[type]
                  : [];
                const showAteAsPlanned =
                  isToday && canUseAteAsPlanned(todayPlan, dayMeals, type, now, filterOptions);
                const repeatCandidate = isToday
                  ? findSameAsLastTimeCandidate(meals, type, todayKey)
                  : null;
                const menuOpen = openMenuMealType === type;
                const planPreviewText =
                  slotMeals.length === 0 && isToday && planSlotItems.length > 0
                    ? formatFirstTwoDishes(planSlotItems)
                    : "";

                return (
                  <article key={type} className="mfp-meal-card">
                    <div className="mfp-meal-row">
                      <span className="mfp-meal-icon" aria-hidden="true">
                        <IconComponent size={22} />
                      </span>

                      <div className="mfp-meal-info">
                        <h3 className="mfp-meal-name">{getMealLabel(type)}</h3>
                        <p className="mfp-meal-meta num">
                          {slotMeals.length > 0 ? (
                            <>
                              {formatNumber(slotTotals.kcal)} cal ·{" "}
                              {formatNumber(Math.round(slotTotals.protein))} g protein
                            </>
                          ) : planPreviewText ? (
                            `Plan: ${planPreviewText}`
                          ) : (
                            "Not logged yet"
                          )}
                        </p>
                      </div>

                      <div className="mfp-meal-actions">
                        {isToday && (
                          <button
                            type="button"
                            className="mfp-dots-btn"
                            aria-label={`More options for ${getMealLabel(type)}`}
                            aria-expanded={menuOpen}
                            onClick={() => setOpenMenuMealType((prev) => (prev === type ? null : type))}
                          >
                            <MoreDotsIcon size={20} />
                          </button>
                        )}
                        {isToday && (
                          <button
                            type="button"
                            className="mfp-log-pill"
                            aria-label={`Log ${getMealLabel(type)}`}
                            onClick={() => {
                              setOpenMenuMealType(null);
                              onOpenQuickLog?.(type);
                            }}
                          >
                            Log
                          </button>
                        )}
                      </div>
                    </div>

                    {menuOpen && isToday && (
                      <div className="mfp-meal-menu" role="menu" aria-label={`${getMealLabel(type)} options`}>
                        {showAteAsPlanned && (
                          <button
                            type="button"
                            className="mfp-meal-menu-btn"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuMealType(null);
                              onAteAsPlanned?.(type);
                            }}
                          >
                            Ate as planned
                          </button>
                        )}
                        {repeatCandidate && (
                          <button
                            type="button"
                            className="mfp-meal-menu-btn"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuMealType(null);
                              onSameAsLastTime?.(type, repeatCandidate.meal);
                            }}
                          >
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                              <span>Same as last time: {repeatCandidate.label}</span>
                              <MealAllergyBadge
                                items={repeatCandidate.meal?.items}
                                allergies={safeAllergies}
                              />
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="mfp-meal-menu-btn"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuMealType(null);
                            onOpenMenuPicker?.(type);
                          }}
                        >
                          Pick from today&apos;s menu
                        </button>
                        <button
                          type="button"
                          className="mfp-meal-menu-btn"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuMealType(null);
                            onOpenDescribe?.(type);
                          }}
                        >
                          Say or type (Hinglish)
                        </button>
                      </div>
                    )}

                    {showAteAsPlanned && planPreviewText && (
                      <div className="mfp-plan-preview-row">
                        <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
                          Planned for {getMealLabel(type).toLowerCase()}
                        </span>
                        <button
                          type="button"
                          className="mfp-chip-btn"
                          onClick={() => onAteAsPlanned?.(type)}
                        >
                          Ate as planned
                        </button>
                      </div>
                    )}

                    {slotMeals.length > 0 && (
                      <ul className="mfp-meal-logged-list">
                        {slotMeals.map((meal) => {
                          const totals = calculateMealTotals(meal.items || []);
                          const occurrence = getMealOccurrenceNumber(meals, meal);
                          const dishSummary = (meal.items || [])
                            .map((it) => capitalizeFoodName(it.item))
                            .filter(Boolean)
                            .join(", ");
                          const matchedBadges =
                            safeAllergies.length > 0
                              ? (meal.items || []).filter((it) =>
                                  Boolean(getDishAllergenInfo(it?.item, safeAllergies).badgeText)
                                )
                              : [];

                          return (
                            <li key={meal.id} className="mfp-logged-item-row">
                              <button
                                type="button"
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  textAlign: "left",
                                  border: 0,
                                  background: "transparent",
                                  padding: "6px 4px",
                                  minHeight: "44px"
                                }}
                                onClick={() => onOpenMeal?.(meal.id)}
                              >
                                <div style={{ fontSize: "0.875rem", fontWeight: 700, color: "var(--color-text-primary)" }}>
                                  {occurrence >= 2 ? `#${occurrence} · ` : ""}
                                  {dishSummary || "No dishes"}
                                </div>
                                <div
                                  className="num"
                                  style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}
                                >
                                  {formatMealTime(meal.timestamp)} · {formatNumber(totals.kcal)} cal ·{" "}
                                  {formatNumber(Math.round(totals.protein))} g protein
                                </div>
                                {matchedBadges.length > 0 && (
                                  <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "4px" }}>
                                    {matchedBadges.slice(0, 2).map((it) => (
                                      <AllergyBadge
                                        key={it.id || it.item}
                                        dishName={it.item}
                                        allergies={safeAllergies}
                                      />
                                    ))}
                                  </div>
                                )}
                              </button>

                              <button
                                type="button"
                                className="btn-icon-danger"
                                aria-label={`Delete ${getMealLabel(type)} at ${formatMealTime(meal.timestamp)}`}
                                onClick={() => onDeleteMeal?.(meal.id)}
                              >
                                <TrashIcon size={16} />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </article>
                );
              })}
            </div>

            {isToday && safeFavourites.length > 0 && (
              <div style={{ marginTop: "10px" }}>
                <div
                  style={{
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    color: "var(--color-text-secondary)",
                    marginBottom: "6px",
                    display: "flex",
                    alignItems: "center",
                    gap: "4px"
                  }}
                >
                  <StarIcon size={13} filled />
                  <span>Saved meals</span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                  {safeFavourites.slice(0, 8).map((fav) => (
                    <button
                      key={fav.id}
                      type="button"
                      className="mfp-chip-btn"
                      onClick={() => onLogFavourite?.(fav)}
                    >
                      <span>+ {capitalizeFoodName(fav.name)}</span>
                      <MealAllergyBadge items={fav.items} allergies={safeAllergies} />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {isToday && hasTargets && !todayPlan && !todayMenuDay && (
            <section className="mfp-card" style={{ marginTop: "10px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                <span style={{ fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>
                  Upload your weekly mess menu to get a daily plan.
                </span>
                <button type="button" className="mfp-chip-btn" onClick={onOpenMenu}>
                  Open Menu
                </button>
              </div>
            </section>
          )}

          {isToday && hasTargets && todayPlan && (
            <div style={{ marginTop: "12px" }}>
              <DayPlanSection
                plan={todayPlan}
                isGenerating={isGeneratingPlan}
                planError={planError}
                allergies={safeAllergies}
                dislikes={safeDislikes}
                diet={profile?.diet || "nonveg"}
                menu={menu}
                canteen={canteen}
                onRegenerate={runGenerateTodayPlan}
              />
            </div>
          )}

          <section aria-label="Healthy habits" style={{ marginTop: "16px" }}>
            <div className="mfp-section-head">
              <h2 className="mfp-section-title">Healthy habits</h2>
            </div>

            <div className="habits-list">
              <div className="habit-card">
                <button
                  type="button"
                  className="habit-row"
                  aria-label="Open water log"
                  onClick={() => onOpenWater?.()}
                >
                  <span className="habit-icon" style={{ color: "var(--color-accent)" }} aria-hidden="true">
                    <WaterDropIcon size={20} />
                  </span>
                  <span className="habit-text">
                    <strong>Water</strong>
                    <span className="num">{formatWaterTotal(waterMl)}</span>
                  </span>
                  <ForwardIcon size={18} />
                </button>

                {isToday && (
                  <div className="water-quick-row">
                    <button
                      type="button"
                      className="water-chip"
                      onClick={() => onAddWater?.(activeDayKey, WATER_GLASS_ML)}
                    >
                      + glass (250 ml)
                    </button>
                    <button
                      type="button"
                      className="water-chip"
                      onClick={() => onAddWater?.(activeDayKey, 500)}
                    >
                      + 500 ml
                    </button>
                    <button
                      type="button"
                      className="water-chip"
                      onClick={() => onAddWater?.(activeDayKey, WATER_BOTTLE_ML)}
                    >
                      + bottle (1 L)
                    </button>
                    {canUndoWater && (
                      <button
                        type="button"
                        className="water-chip"
                        style={{ color: "var(--color-text-secondary)" }}
                        onClick={() => onUndoWater?.(activeDayKey)}
                      >
                        Undo
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="habit-card">
                <button
                  type="button"
                  className="habit-row"
                  aria-label="Open workout log and camera coach"
                  onClick={() => onOpenWorkout?.()}
                >
                  <span className="habit-icon" style={{ color: "var(--color-coriander)" }} aria-hidden="true">
                    <DumbbellIcon size={20} />
                  </span>
                  <span className="habit-text">
                    <strong>Workout</strong>
                    <span className="num">
                      {dayWorkouts.length > 0
                        ? `${dayWorkouts.length} ${dayWorkouts.length === 1 ? "workout" : "workouts"} · ${formatNumber(dayWorkoutBurnKcal)} kcal burned`
                        : "Start a workout or camera coach"}
                    </span>
                  </span>
                  <ForwardIcon size={18} />
                </button>
              </div>

              <div className="habit-card">
                <button
                  type="button"
                  className="habit-row"
                  aria-label="Log weight locally"
                  onClick={() => onOpenWeight?.()}
                >
                  <span className="habit-icon" style={{ color: "var(--color-protein)" }} aria-hidden="true">
                    <ScaleIcon size={20} />
                  </span>
                  <span className="habit-text">
                    <strong>Weight</strong>
                    <span className="num">
                      {latestWeight
                        ? `${latestWeight.weightKg} kg · stored on this device`
                        : "Log weight (stored on this device)"}
                    </span>
                  </span>
                  <ForwardIcon size={18} />
                </button>
              </div>

              <div className="habit-card">
                <button
                  type="button"
                  className="habit-row"
                  aria-label="Add or edit daily note"
                  onClick={() => onOpenNote?.()}
                >
                  <span className="habit-icon" style={{ color: "var(--color-haldi-text)" }} aria-hidden="true">
                    <NoteIcon size={20} />
                  </span>
                  <span className="habit-text">
                    <strong>Notes</strong>
                    <span>
                      {activeNote
                        ? activeNote.length > 60
                          ? `${activeNote.slice(0, 60)}…`
                          : activeNote
                        : "Add a note (stored on this device)"}
                    </span>
                  </span>
                  <ForwardIcon size={18} />
                </button>
              </div>
            </div>
          </section>
        </>
      )}
    </>
  );
}
