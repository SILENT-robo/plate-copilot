import React from "react";
import { formatMealTime, getMealLabel } from "../lib/dayBoundary.js";
import { calculateMealTotals, formatUncountedNotice } from "../lib/nutrition.js";
import { TrashIcon } from "./Icons.jsx";

export function TodayMealList({ meals, dayKey, onOpenMeal, onDeleteMeal }) {
  const dayTotals = calculateMealTotals(meals.flatMap((m) => m.items || []));

  return (
    <section aria-labelledby="today-meals-heading">
      <div className="section-header">
        <h2 id="today-meals-heading" className="section-title">
          Today&apos;s meals
        </h2>
        <span className="section-meta num">
          {meals.length > 0
            ? `${dayTotals.kcal} kcal · ${dayTotals.protein} g protein`
            : dayKey}
        </span>
      </div>

      {meals.length === 0 ? (
        <div className="empty-state">
          No meals logged yet today. Snap your thali or plate to log your first meal.
        </div>
      ) : (
        <ul className="meal-list">
          {meals.map((meal) => {
            const totals = calculateMealTotals(meal.items);
            const uncounted = formatUncountedNotice(totals.uncountedCount);
            const label = getMealLabel(meal.mealType);
            const timeStr = formatMealTime(meal.timestamp);
            const itemSummary =
              meal.items.length > 0
                ? meal.items.map((item) => item.item).join(", ")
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
                      {totals.kcal} kcal · {totals.protein} g P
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
