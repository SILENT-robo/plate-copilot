import React, { useState } from "react";
import { getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { capitalizeFoodName, formatNumber, formatNutritionSource } from "../lib/nutrition.js";
import { formatPlannedPortion } from "../lib/planAdjust.js";
import { AlertIcon, ChevronIcon, RefreshIcon } from "./Icons.jsx";

export function DayPlanSection({
  plan,
  isGenerating,
  planError,
  onRegenerate
}) {
  const [isExpanded, setIsExpanded] = useState(false);

  if (!plan) {
    return null;
  }

  return (
    <section className="plan-section" aria-label="Full day plan">
      <button
        type="button"
        className="plan-fold-btn"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((prev) => !prev)}
      >
        <span>Full day plan</span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
          <span className="plan-fold-meta num">
            {formatNumber(plan.totals?.kcal || 0)} kcal · {formatNumber(plan.totals?.protein || 0)} g protein
          </span>
          <ChevronIcon expanded={isExpanded} size={18} />
        </span>
      </button>

      {isExpanded && (
        <div className="plan-body">
          {plan.offTarget && (
            <div className="notice notice-warning" role="note" style={{ marginBottom: 0 }}>
              <div className="notice-body">
                <AlertIcon size={18} />
                <span>
                  This plan is more than 15% from your daily target ({formatNumber(plan.totals?.kcal || 0)} vs{" "}
                  {formatNumber(plan.targets?.kcal || 0)} kcal) based on today&apos;s mess dishes.
                </span>
              </div>
            </div>
          )}

          {plan.excludedUnknownCount > 0 && (
            <div className="notice notice-info" role="note" style={{ marginBottom: 0 }}>
              <div className="notice-body">
                <span>
                  {plan.excludedUnknownCount}{" "}
                  {plan.excludedUnknownCount === 1 ? "dish" : "dishes"} with unknown veg/non-veg type{" "}
                  {plan.excludedUnknownCount === 1 ? "was" : "were"} left out for your diet.
                </span>
              </div>
            </div>
          )}

          {planError && (
            <div className="notice notice-error" role="alert" style={{ marginBottom: 0 }}>
              <div className="notice-body">
                <AlertIcon size={18} />
                <span>{planError} (Showing your saved plan.)</span>
              </div>
            </div>
          )}

          {MEAL_TYPES.map((type) => {
            const items = plan.meals?.[type] || [];
            const addOns = (plan.canteenAddOns || []).filter((a) => a.meal === type);
            const mealTotal = plan.mealTotals?.[type] || { kcal: 0, protein: 0 };

            return (
              <div key={type} className="plan-meal-block">
                <div className="plan-meal-head">
                  <span className="plan-meal-name">{getMealLabel(type)}</span>
                  <span className="brand-subtitle num">
                    {formatNumber(mealTotal.kcal)} kcal · {formatNumber(mealTotal.protein)} g protein
                  </span>
                </div>

                {items.length === 0 && addOns.length === 0 ? (
                  <p className="brand-subtitle" style={{ margin: 0 }}>
                    No dishes planned
                  </p>
                ) : (
                  <ul className="next-meal-items">
                    {items.map((item, idx) => (
                      <li key={`${item.dish}-${idx}`} className="next-meal-item">
                        <span>
                          <span className="next-meal-dish">{capitalizeFoodName(item.dish)}</span>
                          <span className="brand-subtitle">
                            {" "}
                            · {formatNutritionSource(item.nutritionSource)}
                          </span>
                        </span>
                        <span className="next-meal-portion num">
                          {formatPlannedPortion(item)} · {formatNumber(item.kcal)} kcal
                        </span>
                      </li>
                    ))}
                    {addOns.map((addon, idx) => (
                      <li key={`addon-${addon.name}-${idx}`} className="next-meal-item">
                        <span>
                          <span className="next-meal-dish">{capitalizeFoodName(addon.name)}</span>
                          <span className="plan-addon-tag">
                            {typeof addon.priceRupees === "number"
                              ? `Canteen ₹${addon.priceRupees}`
                              : "Canteen"}
                          </span>
                        </span>
                        <span className="next-meal-portion num">
                          {formatPlannedPortion(addon)} · {formatNumber(addon.kcal)} kcal
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}

          <button
            type="button"
            className="btn btn-secondary"
            disabled={isGenerating}
            onClick={onRegenerate}
          >
            <RefreshIcon size={18} />
            <span>{isGenerating ? "Remaking plan..." : "Remake today's plan"}</span>
          </button>
        </div>
      )}
    </section>
  );
}
