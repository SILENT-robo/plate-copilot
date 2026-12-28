import React, { useMemo } from "react";
import { formatDayKey, getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { filterPlanForPreferences } from "../lib/dietFilter.js";
import { capitalizeFoodName } from "../lib/nutrition.js";
import { AllergyBadge, AllergyDisclaimerBanner } from "./AllergyBadge.jsx";
import { DayPlanSection } from "./DayPlanSection.jsx";
import { AlertIcon, RefreshIcon } from "./Icons.jsx";

const DIET_LABELS = {
  veg: "Veg",
  egg: "Egg",
  nonveg: "Non-veg",
  unknown: "Unclear"
};

export function TomorrowView({
  tomorrowKey,
  tomorrowMenuDay,
  tomorrowPlan,
  hasTargets,
  allergies = [],
  dislikes = [],
  diet = "nonveg",
  menu = null,
  canteen = null,
  isGeneratingPlan,
  planError,
  onPlanTomorrow,
  onOpenMenu,
  onOpenSetup
}) {
  const formattedDate = formatDayKey(tomorrowKey);
  const safeAllergies = Array.isArray(allergies) ? allergies : [];
  const safeDislikes = Array.isArray(dislikes) ? dislikes : [];
  const filteredTomorrowPlan = useMemo(
    () =>
      filterPlanForPreferences(tomorrowPlan, {
        allergies: safeAllergies,
        dislikes: safeDislikes,
        diet,
        menu,
        canteen
      }).plan,
    [tomorrowPlan, safeAllergies, safeDislikes, diet, menu, canteen]
  );

  return (
    <div aria-label={`Tomorrow's menu and plan for ${formattedDate}`}>
      <section className="card" style={{ padding: "12px", marginBottom: "10px" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            flexWrap: "wrap",
            marginBottom: "8px"
          }}
        >
          <div>
            <h2 className="section-title" style={{ margin: 0 }}>
              Tomorrow&apos;s menu
            </h2>
            <p className="brand-subtitle" style={{ margin: "2px 0 0" }}>
              {formattedDate} · Preview &amp; plan only
            </p>
          </div>

          {tomorrowMenuDay && hasTargets && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={isGeneratingPlan}
              onClick={onPlanTomorrow}
            >
              {isGeneratingPlan ? (
                <>
                  <span className="spinner" style={{ width: "16px", height: "16px", borderWidth: "2px" }} aria-hidden="true" />
                  <span>Planning...</span>
                </>
              ) : tomorrowPlan ? (
                <>
                  <RefreshIcon size={16} />
                  <span>Remake tomorrow&apos;s plan</span>
                </>
              ) : (
                <span>Plan tomorrow</span>
              )}
            </button>
          )}
        </div>

        {!hasTargets && tomorrowMenuDay && (
          <div className="setup-prompt-line" style={{ marginTop: "4px", marginBottom: "8px" }}>
            <span>Set your daily targets to build a plan for tomorrow.</span>
            <button type="button" className="setup-link-btn" onClick={onOpenSetup}>
              Set targets
            </button>
          </div>
        )}

        {planError && (
          <div className="notice notice-error" role="alert">
            <div className="notice-body">
              <AlertIcon size={18} />
              <span>{planError}</span>
            </div>
          </div>
        )}

        <AllergyDisclaimerBanner show={safeAllergies.length > 0} />

        {!tomorrowMenuDay ? (
          <div style={{ paddingTop: "4px" }}>
            <p className="brand-subtitle" style={{ margin: "0 0 8px" }}>
              No mess menu uploaded for {formattedDate} yet.
            </p>
            <button type="button" className="btn btn-secondary" onClick={onOpenMenu}>
              Open Menu tab
            </button>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {MEAL_TYPES.map((type) => {
              const dishes = Array.isArray(tomorrowMenuDay.meals?.[type])
                ? tomorrowMenuDay.meals[type]
                : [];
              return (
                <div key={type} className="plan-meal-block">
                  <div className="plan-meal-head">
                    <span className="plan-meal-name">{getMealLabel(type)}</span>
                    <span className="brand-subtitle num">
                      {dishes.length} {dishes.length === 1 ? "dish" : "dishes"}
                    </span>
                  </div>
                  {dishes.length === 0 ? (
                    <p className="brand-subtitle" style={{ margin: 0 }}>
                      No dishes listed
                    </p>
                  ) : (
                    <ul className="next-meal-items">
                      {dishes.map((entry, idx) => {
                        const dishType = entry?.type || "unknown";
                        return (
                          <li
                            key={entry?.id || `${entry?.dish}-${idx}`}
                            className="next-meal-item"
                            style={{ alignItems: "center", flexWrap: "wrap", gap: "6px" }}
                          >
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                              <span className={`diet-dot diet-dot-${dishType}`} aria-hidden="true" />
                              <span className="next-meal-dish">
                                {capitalizeFoodName(entry?.dish)}
                              </span>
                              <AllergyBadge dishName={entry?.dish} allergies={safeAllergies} />
                            </span>
                            <span className="next-meal-portion">
                              {DIET_LABELS[dishType] || "Unclear"}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {hasTargets && filteredTomorrowPlan && (
        <DayPlanSection
          plan={filteredTomorrowPlan}
          isGenerating={isGeneratingPlan}
          planError={planError}
          allergies={safeAllergies}
          dislikes={safeDislikes}
          diet={diet}
          menu={menu}
          canteen={canteen}
          onRegenerate={onPlanTomorrow}
          title="Tomorrow's plan"
          remakeLabel="Remake tomorrow's plan"
          defaultExpanded
        />
      )}
    </div>
  );
}
