import React, { useEffect, useMemo, useRef, useState } from "react";
import { getDefaultMealType, getLogicalDayKey, getMealLabel } from "../lib/dayBoundary.js";
import { filterMenuForDiet, filterPlanForPreferences } from "../lib/dietFilter.js";
import { findMenuDayForDate } from "../lib/planClient.js";
import {
  buildAteAsPlannedMeal,
  buildMealFromFavourite,
  canUseAteAsPlanned,
  cloneMealForDay,
  countMealsOfTypeForDay,
  createTapLock,
  findSameAsLastTimeCandidate,
  formatMealLoggedStatus,
  getNextPlannedMealForQuickLog
} from "../lib/quickLog.js";
import { getMealsForLogicalDay } from "../lib/storage.js";
import { MealAllergyBadge } from "./AllergyBadge.jsx";
import { DescribeSheet } from "./DescribeSheet.jsx";
import { CheckIcon, ListCheckIcon, MicIcon, RefreshIcon, StarIcon } from "./Icons.jsx";
import { MenuPickerSheet } from "./MenuPickerSheet.jsx";

const QUICK_UNDO_MS = 8000;

export function QuickLogRow({
  mealType,
  dayKey,
  meals = [],
  plan = null,
  menu = null,
  diet = "nonveg",
  preferences = {},
  favourites = [],
  deviceId,
  disabled = false,
  onLogMeal,
  onSaveMeal,
  onUndoMeal,
  onDeleteMeal,
  onOpenMenuPicker,
  onOpenDescribe,
  className = ""
}) {
  const effectiveDayKey = dayKey || getLogicalDayKey(new Date());
  const dayMeals = useMemo(() => getMealsForLogicalDay(meals, effectiveDayKey), [meals, effectiveDayKey]);

  const safeAllergies = Array.isArray(preferences?.allergies) ? preferences.allergies : [];
  const safeDislikes = Array.isArray(preferences?.dislikes) ? preferences.dislikes : [];
  const filterOptions = useMemo(
    () => ({
      allergies: safeAllergies,
      dislikes: safeDislikes,
      diet,
      menu
    }),
    [safeAllergies, safeDislikes, diet, menu]
  );

  const filteredPlan = useMemo(
    () => filterPlanForPreferences(plan, filterOptions).plan,
    [plan, filterOptions]
  );

  const nextPlanned = useMemo(
    () => getNextPlannedMealForQuickLog(filteredPlan, dayMeals, new Date(), filterOptions),
    [filteredPlan, dayMeals, filterOptions]
  );

  const targetMealType = mealType || nextPlanned?.mealType || getDefaultMealType(new Date());

  const ateAsPlannedAvailable = useMemo(() => {
    if (mealType) {
      return canUseAteAsPlanned(filteredPlan, dayMeals, mealType, new Date(), filterOptions);
    }
    return Boolean(nextPlanned);
  }, [mealType, filteredPlan, dayMeals, nextPlanned, filterOptions]);

  const ateAsPlannedType = mealType || nextPlanned?.mealType || targetMealType;

  const repeatCandidate = useMemo(
    () => findSameAsLastTimeCandidate(meals, targetMealType, effectiveDayKey),
    [meals, targetMealType, effectiveDayKey]
  );

  const menuDay = useMemo(() => findMenuDayForDate(menu, effectiveDayKey), [menu, effectiveDayKey]);
  const menuDishes = useMemo(() => {
    if (!menuDay) return [];
    const filtered = filterMenuForDiet(menuDay, [], diet, safeDislikes, safeAllergies);
    return filtered.meals[targetMealType] || [];
  }, [menuDay, diet, safeDislikes, safeAllergies, targetMealType]);

  const [openSheet, setOpenSheet] = useState(null); // "menu" | "describe" | null
  const [quickUndo, setQuickUndo] = useState(null); // { mealId, message }
  const restoreTriggerRef = useRef(null);
  const undoTimerRef = useRef(null);
  const tapLockRef = useRef(null);
  if (!tapLockRef.current) {
    tapLockRef.current = createTapLock({ cooldownMs: 600 });
  }

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) {
        window.clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const emitLogMeal = onLogMeal || onSaveMeal;
  const emitUndoMeal = onUndoMeal || onDeleteMeal;

  const commitQuickMeal = (rawMeal, source, { allowUndo = false } = {}) => {
    if (!rawMeal || !emitLogMeal) return;

    const existingCount = countMealsOfTypeForDay(meals, rawMeal.mealType, rawMeal.dayKey);
    const statusMessage = formatMealLoggedStatus(rawMeal.mealType, existingCount + 1);
    const mealWithNotice = {
      ...rawMeal,
      loggedNotice: statusMessage
    };

    emitLogMeal(mealWithNotice, { source, statusMessage, allowUndo });

    if (allowUndo) {
      if (undoTimerRef.current) {
        window.clearTimeout(undoTimerRef.current);
      }
      setQuickUndo({ mealId: mealWithNotice.id, message: statusMessage });
      undoTimerRef.current = window.setTimeout(() => {
        setQuickUndo(null);
        undoTimerRef.current = null;
      }, QUICK_UNDO_MS);
    } else {
      setQuickUndo(null);
    }
  };

  const handleAteAsPlanned = () => {
    if (disabled || !ateAsPlannedAvailable) return;
    tapLockRef.current.run(() => {
      const meal = buildAteAsPlannedMeal(
        filteredPlan,
        dayMeals,
        ateAsPlannedType,
        new Date(),
        filterOptions
      );
      if (meal) {
        commitQuickMeal(meal, "ate-as-planned", { allowUndo: true });
      }
    });
  };

  const handleSameAsLastTime = () => {
    if (disabled || !repeatCandidate) return;
    tapLockRef.current.run(() => {
      const meal = cloneMealForDay(repeatCandidate.meal, targetMealType, new Date());
      if (meal) {
        commitQuickMeal(meal, "same-as-last-time", { allowUndo: true });
      }
    });
  };

  const handleTapFavourite = (fav) => {
    if (disabled || !fav) return;
    tapLockRef.current.run(() => {
      const meal = buildMealFromFavourite(fav, mealType || fav.mealType, new Date());
      if (meal) {
        commitQuickMeal(meal, "favourite", { allowUndo: true });
      }
    });
  };

  const handleOpenMenu = (event) => {
    if (disabled) return;
    if (onOpenMenuPicker) {
      onOpenMenuPicker(targetMealType);
      return;
    }
    restoreTriggerRef.current = event.currentTarget;
    setOpenSheet("menu");
  };

  const handleOpenDescribe = (event) => {
    if (disabled) return;
    if (onOpenDescribe) {
      onOpenDescribe(targetMealType);
      return;
    }
    restoreTriggerRef.current = event.currentTarget;
    setOpenSheet("describe");
  };

  const handleUndoClick = () => {
    if (!quickUndo || !emitUndoMeal) return;
    tapLockRef.current.run(() => {
      const id = quickUndo.mealId;
      if (undoTimerRef.current) {
        window.clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      setQuickUndo(null);
      emitUndoMeal(id);
    });
  };

  const safeFavourites = Array.isArray(favourites) ? favourites : [];

  return (
    <div className={className ? `quick-log-wrap ${className}` : "quick-log-wrap"}>
      <div
        className="quick-log-row"
        role="group"
        aria-label="Quick ways to log"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "6px",
          alignItems: "center"
        }}
      >
        {ateAsPlannedAvailable && (
          <button
            type="button"
            className="mfp-chip-btn"
            disabled={disabled}
            onClick={handleAteAsPlanned}
          >
            <CheckIcon size={15} />
            <span>
              {mealType ? "Ate as planned" : `Ate planned ${getMealLabel(ateAsPlannedType).toLowerCase()}`}
            </span>
          </button>
        )}

        {repeatCandidate && (
          <button
            type="button"
            className="mfp-chip-btn"
            disabled={disabled}
            onClick={handleSameAsLastTime}
          >
            <RefreshIcon size={15} />
            <span>Same as last time ({repeatCandidate.label})</span>
            <MealAllergyBadge items={repeatCandidate.meal?.items} allergies={safeAllergies} />
          </button>
        )}

        {menuDishes.length > 0 && (
          <button
            type="button"
            className="mfp-chip-btn"
            disabled={disabled}
            onClick={handleOpenMenu}
          >
            <ListCheckIcon size={15} />
            <span>From today&apos;s menu</span>
          </button>
        )}

        <button
          type="button"
          className="mfp-chip-btn"
          disabled={disabled}
          onClick={handleOpenDescribe}
        >
          <MicIcon size={15} />
          <span>Say or type</span>
        </button>

        {safeFavourites.map((fav) => (
          <button
            key={fav.id}
            type="button"
            className="mfp-chip-btn"
            disabled={disabled}
            onClick={() => handleTapFavourite(fav)}
          >
            <StarIcon size={14} filled />
            <span>{fav.name}</span>
            <MealAllergyBadge items={fav.items} allergies={safeAllergies} />
          </button>
        ))}
      </div>

      {quickUndo && (
        <div
          className="notice notice-info"
          role="status"
          aria-live="polite"
          style={{ marginTop: "8px", marginBottom: 0, alignItems: "center" }}
        >
          <span>{quickUndo.message}</span>
          <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
            {emitUndoMeal && (
              <button type="button" className="btn btn-secondary" onClick={handleUndoClick}>
                Undo
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              aria-label="Dismiss quick log notice"
              onClick={() => setQuickUndo(null)}
            >
              Done
            </button>
          </div>
        </div>
      )}

      <MenuPickerSheet
        isOpen={openSheet === "menu"}
        onClose={() => setOpenSheet(null)}
        mealType={targetMealType}
        dayKey={effectiveDayKey}
        menu={menu}
        diet={diet}
        preferences={preferences}
        restoreFocusTo={restoreTriggerRef}
        onMealLogged={(newMeal) => commitQuickMeal(newMeal, "menu-picker", { allowUndo: false })}
      />

      <DescribeSheet
        isOpen={openSheet === "describe"}
        onClose={() => setOpenSheet(null)}
        mealType={targetMealType}
        dayKey={effectiveDayKey}
        menu={menu}
        deviceId={deviceId}
        restoreFocusTo={restoreTriggerRef}
        onMealLogged={(newMeal) => commitQuickMeal(newMeal, "describe", { allowUndo: false })}
      />
    </div>
  );
}
