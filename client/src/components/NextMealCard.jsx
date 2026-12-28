import React from "react";
import { getDefaultMealType, getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { capitalizeFoodName, formatNumber } from "../lib/nutrition.js";
import { formatPlannedPortion } from "../lib/planAdjust.js";

function findNextUneatenMealType(plan, loggedMeals, now = new Date()) {
  const loggedSet = new Set((loggedMeals || []).map((m) => m?.mealType).filter(Boolean));
  const currentMeal = getDefaultMealType(now);
  const startIdx = Math.max(0, MEAL_TYPES.indexOf(currentMeal));

  const ordered = [
    ...MEAL_TYPES.slice(startIdx),
    ...MEAL_TYPES.slice(0, startIdx)
  ];

  for (const type of ordered) {
    if (loggedSet.has(type)) continue;
    const hasItems = (plan?.meals?.[type]?.length || 0) > 0;
    const hasAddOns = (plan?.canteenAddOns || []).some((a) => a.meal === type);
    if (hasItems || hasAddOns) {
      return type;
    }
  }
  return null;
}

export function NextMealCard({
  plan,
  loggedMeals,
  hasMenu,
  hasTargets,
  isGeneratingPlan,
  planError,
  onRetryPlan,
  onOpenMenu
}) {
  if (!hasTargets) {
    return null;
  }

  if (isGeneratingPlan && !plan) {
    return (
      <section className="next-meal-card" aria-label="Next planned meal">
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span className="spinner" aria-hidden="true" />
          <span className="next-meal-title">Building today&apos;s mess plan...</span>
        </div>
      </section>
    );
  }

  if (!plan) {
    if (!hasMenu) {
      return (
        <section className="next-meal-card" aria-label="Mess menu needed">
          <div className="next-meal-header">
            <h2 className="next-meal-title">No mess menu yet</h2>
          </div>
          <p className="brand-subtitle" style={{ margin: "0 0 8px" }}>
            Upload your weekly mess menu to get a daily meal plan.
          </p>
          <button type="button" className="btn btn-secondary" onClick={onOpenMenu}>
            Open Menu tab
          </button>
        </section>
      );
    }

    if (planError) {
      return (
        <section className="next-meal-card" aria-label="Plan status">
          <div className="next-meal-header">
            <h2 className="next-meal-title">Could not build today&apos;s plan</h2>
          </div>
          <p className="brand-subtitle" style={{ margin: "0 0 8px" }}>
            {planError}
          </p>
          <button type="button" className="btn btn-secondary" onClick={onRetryPlan}>
            Try again
          </button>
        </section>
      );
    }
    return null;
  }

  const nextType = findNextUneatenMealType(plan, loggedMeals);
  if (!nextType) {
    return (
      <section className="next-meal-card" aria-label="All planned meals logged">
        <div className="next-meal-header">
          <h2 className="next-meal-title">All planned meals logged today</h2>
        </div>
        <p className="brand-subtitle" style={{ margin: 0 }}>
          Open the full day plan below if you want to review or remake it.
        </p>
      </section>
    );
  }

  const items = plan.meals[nextType] || [];
  const addOns = (plan.canteenAddOns || []).filter((a) => a.meal === nextType);
  const mealTotals = plan.mealTotals?.[nextType] || { kcal: 0, protein: 0 };

  return (
    <section className="next-meal-card" aria-label={`Next meal: ${getMealLabel(nextType)}`}>
      <div className="next-meal-header">
        <h2 className="next-meal-title">Next: {getMealLabel(nextType)}</h2>
        <span className="next-meal-stats num">
          {formatNumber(mealTotals.kcal)} kcal · {formatNumber(mealTotals.protein)} g protein
        </span>
      </div>

      <ul className="next-meal-items">
        {items.map((item, idx) => (
          <li key={`${item.dish}-${idx}`} className="next-meal-item">
            <span className="next-meal-dish">{capitalizeFoodName(item.dish)}</span>
            <span className="next-meal-portion num">{formatPlannedPortion(item)}</span>
          </li>
        ))}
        {addOns.map((addon, idx) => (
          <li key={`addon-${addon.name}-${idx}`} className="next-meal-item">
            <span className="next-meal-dish">
              {capitalizeFoodName(addon.name)}
              <span className="plan-addon-tag">
                {typeof addon.priceRupees === "number" ? `Canteen ₹${addon.priceRupees}` : "Canteen"}
              </span>
            </span>
            <span className="next-meal-portion num">{formatPlannedPortion(addon)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
