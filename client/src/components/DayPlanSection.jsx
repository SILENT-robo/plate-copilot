import React, { useState } from "react";
import { getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { capitalizeFoodName, formatNumber, formatNutritionSource } from "../lib/nutrition.js";
import { formatCanteenAddonDetail, formatPlannedPortion } from "../lib/planAdjust.js";
import { AlertIcon, ChevronIcon, RefreshIcon } from "./Icons.jsx";

export function DayPlanSection({
  plan,
  isGenerating,
  planError,
  onRegenerate,
  title = "Full day plan",
  remakeLabel = "Remake today's plan",
  defaultExpanded = false
}) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);

  if (!plan) {
    return null;
  }

  const targetKcal = Number(plan.targets?.kcal) || 0;
  const planKcal = Number(plan.totals?.kcal) || 0;
  const isOffTarget =
    Boolean(plan.offTarget) ||
    (targetKcal > 0 && Math.abs(planKcal - targetKcal) / targetKcal > 0.1);
  const hasCanteenAddOns = Array.isArray(plan.canteenAddOns) && plan.canteenAddOns.length > 0;

  return (
    <section className="plan-section" aria-label={title}>
      <button
        type="button"
        className="plan-fold-btn"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((prev) => !prev)}
      >
        <span>{title}</span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
          <span className="plan-fold-meta num">
            {formatNumber(plan.totals?.kcal || 0)} kcal · {formatNumber(plan.totals?.protein || 0)} g protein
          </span>
          <ChevronIcon expanded={isExpanded} size={18} />
        </span>
      </button>

      {isExpanded && (
        <div className="plan-body">
          {isOffTarget && (
            <div className="notice notice-warning" role="note" style={{ marginBottom: 0 }}>
              <div className="notice-body">
                <AlertIcon size={18} />
                <span>
                  This plan is more than 10% from your daily target ({formatNumber(plan.totals?.kcal || 0)} vs{" "}
                  {formatNumber(plan.targets?.kcal || 0)} kcal) based on the mess dishes.
                </span>
              </div>
            </div>
          )}

          {hasCanteenAddOns && (
            <p className="brand-subtitle" style={{ margin: 0 }}>
              Optional canteen add-ons are listed separately and left out of plan totals.
            </p>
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
                          <span className="plan-addon-tag">Optional</span>
                        </span>
                        <span className="next-meal-portion num">
                          {formatPlannedPortion(addon)} · {formatCanteenAddonDetail(addon)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}

          {onRegenerate && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isGenerating}
              onClick={onRegenerate}
            >
              <RefreshIcon size={18} />
              <span>{isGenerating ? "Remaking plan..." : remakeLabel}</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
}
