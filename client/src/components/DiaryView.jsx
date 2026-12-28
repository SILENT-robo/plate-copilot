import React from "react";
import { getDishAllergenInfo, normalizeAllergies } from "../lib/allergens.js";
import {
  formatDayKey,
  getLogicalDayKey,
  getMealLabel,
  MEAL_TYPES,
  shiftDayKey
} from "../lib/dayBoundary.js";
import {
  calculateMealTotals,
  capitalizeFoodName,
  formatNumber
} from "../lib/nutrition.js";
import { AllergyBadge, AllergyDisclaimerBanner } from "./AllergyBadge.jsx";
import {
  BackIcon,
  ForwardIcon,
  PlusIcon,
  TrashIcon
} from "./Icons.jsx";

function getMealsForDay(meals, dayKey) {
  if (!Array.isArray(meals)) return [];
  return meals
    .filter((m) => {
      if (!m) return false;
      const mKey =
        typeof m.timestamp === "number" && Number.isFinite(m.timestamp)
          ? getLogicalDayKey(m.timestamp)
          : m.dayKey;
      return mKey === dayKey;
    })
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

export function DiaryView({
  selectedDayKey,
  todayKey,
  meals = [],
  targets = null,
  dayTotals = null,
  preferences = {},
  onBack,
  onSelectDayKey,
  onCopyFromYesterday,
  onOpenMeal,
  onDeleteMeal,
  onOpenLogForMeal
}) {
  const activeDayKey = selectedDayKey || todayKey;
  const isToday = activeDayKey === todayKey;
  const yesterdayKey = shiftDayKey(activeDayKey, -1);

  const dayMeals = getMealsForDay(meals, activeDayKey);
  const yesterdayMeals = getMealsForDay(meals, yesterdayKey);
  const computedTotals =
    dayTotals || calculateMealTotals(dayMeals.flatMap((m) => m.items || []));

  const allergies = normalizeAllergies(preferences?.allergies);
  const hasTargets = Boolean(
    targets && typeof targets.kcal === "number" && Number.isFinite(targets.kcal) && targets.kcal > 0
  );

  const anyAllergyNotice =
    allergies.length > 0 &&
    dayMeals.some((m) =>
      (m.items || []).some((it) => {
        const info = getDishAllergenInfo(it?.item, allergies);
        return Boolean(info.badgeText);
      })
    );

  const macroDefs = [
    { key: "carbs", label: "Carbs", color: "var(--color-carbs)" },
    { key: "fat", label: "Fat", color: "var(--color-fat)" },
    { key: "protein", label: "Protein", color: "var(--color-protein)" }
  ];

  return (
    <section aria-label="Food diary">
      <div className="diary-header">
        <button
          type="button"
          className="btn-icon"
          aria-label="Back to Today"
          onClick={onBack}
        >
          <BackIcon size={20} />
        </button>

        <div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
          <button
            type="button"
            className="btn-icon"
            aria-label="Previous day"
            onClick={() => onSelectDayKey?.(shiftDayKey(activeDayKey, -1))}
          >
            <BackIcon size={16} />
          </button>
          <h1
            className="mfp-header-title"
            style={{ fontSize: "1.0625rem", minWidth: "110px", textAlign: "center" }}
          >
            {isToday ? "Today" : formatDayKey(activeDayKey)}
          </h1>
          <button
            type="button"
            className="btn-icon"
            aria-label="Next day"
            disabled={activeDayKey >= todayKey}
            onClick={() => onSelectDayKey?.(shiftDayKey(activeDayKey, 1))}
          >
            <ForwardIcon size={16} />
          </button>
        </div>

        <span style={{ width: "44px", flexShrink: 0 }} aria-hidden="true" />
      </div>

      <div className="diary-summary-strip" aria-label="Day nutrition totals">
        <div className="diary-macro-stat">
          <span className="section-meta" style={{ fontWeight: 700 }}>
            Calories
          </span>
          <strong style={{ fontSize: "var(--text-base)" }}>
            {formatNumber(computedTotals.kcal)}
          </strong>
          {hasTargets && (
            <span className="section-meta">
              {Math.round((computedTotals.kcal / targets.kcal) * 100)}%
            </span>
          )}
        </div>

        {macroDefs.map((def) => {
          const val = Math.round(Number(computedTotals[def.key]) || 0);
          const goal = hasTargets ? Number(targets[def.key]) : NaN;
          const pct = Number.isFinite(goal) && goal > 0 ? Math.round((val / goal) * 100) : null;
          return (
            <div key={def.key} className="diary-macro-stat">
              <span className="section-meta" style={{ fontWeight: 700, color: def.color }}>
                {def.label}
              </span>
              <strong style={{ fontSize: "var(--text-base)" }}>
                {formatNumber(val)} g
              </strong>
              {pct !== null && <span className="section-meta">{pct}%</span>}
            </div>
          );
        })}
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap", marginBottom: "12px" }}>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={yesterdayMeals.length === 0}
          onClick={() => onCopyFromYesterday?.(activeDayKey)}
        >
          Copy from yesterday
        </button>
        {yesterdayMeals.length === 0 && (
          <span className="section-meta">
            No logs on {formatDayKey(yesterdayKey)} yet
          </span>
        )}
      </div>

      {anyAllergyNotice && <AllergyDisclaimerBanner />}

      {MEAL_TYPES.map((mealType) => {
        const slotMeals = dayMeals.filter((m) => m.mealType === mealType);
        const slotTotals = calculateMealTotals(slotMeals.flatMap((m) => m.items || []));

        return (
          <div key={mealType} className="mfp-meal-card">
            <div className="mfp-meal-row">
              <div className="mfp-meal-info">
                <h2 className="mfp-meal-name">{getMealLabel(mealType)}</h2>
                <div className="mfp-meal-meta">
                  {slotMeals.length > 0
                    ? `${formatNumber(slotTotals.kcal)} kcal · ${formatNumber(slotTotals.protein)} g protein`
                    : "Nothing logged"}
                </div>
              </div>
              <button
                type="button"
                className="mfp-log-pill"
                aria-label={`Log food for ${getMealLabel(mealType)}`}
                onClick={() => onOpenLogForMeal?.(mealType)}
              >
                <PlusIcon size={14} />
                <span>Log food</span>
              </button>
            </div>

            {slotMeals.length > 0 && (
              <div className="mfp-meal-logged-list">
                {slotMeals.map((meal) => {
                  const items = Array.isArray(meal.items) ? meal.items : [];
                  const mealTotals = calculateMealTotals(items);
                  const flaggedDishes = items.filter((it) =>
                    Boolean(getDishAllergenInfo(it?.item, allergies).badgeText)
                  );
                  const summary =
                    items.length > 0
                      ? items.map((it) => capitalizeFoodName(it.item)).join(", ")
                      : "No items";

                  return (
                    <div key={meal.id} className="mfp-logged-item-row">
                      <button
                        type="button"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          border: 0,
                          background: "transparent",
                          padding: 0,
                          textAlign: "left",
                          display: "flex",
                          flexDirection: "column",
                          gap: "2px",
                          minHeight: "44px",
                          justifyContent: "center"
                        }}
                        aria-label={`Edit ${getMealLabel(mealType)} meal: ${summary}`}
                        onClick={() => onOpenMeal?.(meal.id)}
                      >
                        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "8px" }}>
                          <span
                            style={{
                              fontSize: "var(--text-sm)",
                              fontWeight: 600,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap"
                            }}
                          >
                            {summary}
                          </span>
                          <span className="num" style={{ fontSize: "var(--text-xs)", fontWeight: 700, flexShrink: 0 }}>
                            {formatNumber(mealTotals.kcal)} kcal
                          </span>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <span className="section-meta num">
                            {formatNumber(mealTotals.protein)} g protein
                          </span>
                          {flaggedDishes.map((it, idx) => (
                            <AllergyBadge
                              key={it.id || `${it.item}-${idx}`}
                              dishName={it.item}
                              allergies={allergies}
                            />
                          ))}
                        </div>
                      </button>

                      <button
                        type="button"
                        className="meal-card-delete"
                        style={{ borderLeft: 0, minWidth: "44px", minHeight: "44px" }}
                        aria-label={`Delete ${getMealLabel(mealType)} log`}
                        onClick={() => onDeleteMeal?.(meal.id)}
                      >
                        <TrashIcon size={16} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
