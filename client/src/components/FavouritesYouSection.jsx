import React from "react";
import { getMealLabel } from "../lib/dayBoundary.js";
import { calculateMealTotals, capitalizeFoodName, formatNumber } from "../lib/nutrition.js";
import { MAX_FAVOURITES } from "../lib/quickLog.js";
import { MealAllergyBadge } from "./AllergyBadge.jsx";
import { StarIcon, TrashIcon } from "./Icons.jsx";

export function FavouritesYouSection({
  favourites = [],
  allergies = [],
  onRemoveFavourite
}) {
  const safeFavourites = Array.isArray(favourites) ? favourites : [];

  return (
    <section className="card you-info-card" aria-labelledby="you-favourites-heading">
      <div className="you-section-head">
        <h2 id="you-favourites-heading" className="you-section-title" style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <StarIcon size={18} filled />
          <span>Saved favourites</span>
        </h2>
        <span className="brand-subtitle num">
          {safeFavourites.length} / {MAX_FAVOURITES}
        </span>
      </div>

      {safeFavourites.length === 0 ? (
        <p className="you-empty-text" style={{ margin: 0 }}>
          Tap the star on any logged meal to save it here for one-tap logging (up to {MAX_FAVOURITES}).
        </p>
      ) : (
        <>
          <ul className="meal-list" style={{ marginTop: "8px" }}>
            {safeFavourites.map((fav) => {
              const totals = calculateMealTotals(fav.items || []);
              const dishSummary = (fav.items || [])
                .map((it) => capitalizeFoodName(it.item))
                .filter(Boolean)
                .join(", ");

              return (
                <li key={fav.id} className="meal-card">
                  <div className="meal-card-open" style={{ cursor: "default" }}>
                    <div className="meal-card-top">
                      <span className="meal-card-title" style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                        <span>{fav.name}</span>
                        <MealAllergyBadge items={fav.items || []} allergies={allergies} />
                      </span>
                      <span className="meal-card-stats num">
                        {formatNumber(totals.kcal)} kcal · {formatNumber(totals.protein)} g protein
                      </span>
                    </div>
                    <span className="meal-card-items">
                      {getMealLabel(fav.mealType)}
                      {dishSummary ? ` · ${dishSummary}` : ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="meal-card-delete"
                    aria-label={`Remove ${fav.name}`}
                    onClick={() => onRemoveFavourite?.(fav.id)}
                  >
                    <TrashIcon size={18} />
                  </button>
                </li>
              );
            })}
          </ul>
          {safeFavourites.length >= MAX_FAVOURITES && (
            <p className="brand-subtitle" style={{ margin: "8px 0 0" }}>
              {MAX_FAVOURITES} of {MAX_FAVOURITES} saved (maximum reached). Remove one to add another.
            </p>
          )}
        </>
      )}
    </section>
  );
}
