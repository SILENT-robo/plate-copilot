import React from "react";
import { formatDayKey, formatMealTime, getMealLabel } from "../lib/dayBoundary.js";
import {
  calculateMealTotals,
  capitalizeFoodName,
  formatNumber,
  formatUncountedNotice
} from "../lib/nutrition.js";
import { TrashIcon } from "./Icons.jsx";

export function TodayMealList({
  meals,
  dayKey,
  isToday = true,
  onOpenMeal,
  onDeleteMeal
}) {
  const safeMeals = Array.isArray(meals) ? meals : [];
  const dayTotals = calculateMealTotals(safeMeals.flatMap((m) => m?.items || []));
  const headingText = isToday ? "Today's meals" : `Meals on ${formatDayKey(dayKey)}`;

  return (
    <section aria-labelledby="today-meals-heading">
      <div className="section-header">
        <h2 id="today-meals-heading" className="section-title">
          {headingText}
        </h2>
        <span className="section-meta num">
          {safeMeals.length > 0
            ? `${formatNumber(dayTotals.kcal)} kcal · ${formatNumber(dayTotals.protein)} g protein`
            : formatDayKey(dayKey)}
        </span>
      </div>

      {safeMeals.length === 0 ? (
        <div className="empty-state">
          {isToday
            ? "No meals logged yet today. Use a quick log or tap Photo below."
            : `No meals logged on ${formatDayKey(dayKey)}.`}
        </div>
      ) : (
        <ul className="meal-list">
          {safeMeals.map((meal) => {
            const items = Array.isArray(meal.items) ? meal.items : [];
            const totals = calculateMealTotals(items);
            const uncounted = formatUncountedNotice(totals.uncountedCount);
            const label = getMealLabel(meal.mealType);
            const timeStr = formatMealTime(meal.timestamp);
            const itemSummary =
              items.length > 0
                ? items.map((item) => capitalizeFoodName(item.item)).join(", ")
                : "No items";

            return (
              <li key={meal.id} className="meal-card">
                <button
                  type="button"
                  className="meal-card-open"
                  onClick={() => onOpenMeal(meal.id)}
                >
                  <div className="meal-card-top">
                    <span className="meal-card-title">
                      {label} · {timeStr}
                    </span>
                    <span className="meal-card-stats num">
                      {formatNumber(totals.kcal)} kcal · {formatNumber(totals.protein)} g protein
                    </span>
                  </div>
                  <span className="meal-card-items">{itemSummary}</span>
                  {uncounted && <span className="meal-card-sub">{uncounted}</span>}
                </button>
                <button
                  type="button"
                  className="meal-card-delete"
                  aria-label={`Delete ${label} from ${timeStr}`}
                  onClick={() => onDeleteMeal(meal.id)}
                >
                  <TrashIcon size={18} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
