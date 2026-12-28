import React from "react";
import { ShieldAlertIcon } from "./Icons.jsx";
import {
  ALLERGY_BANNER_TEXT,
  getDishAllergenInfo,
  getMealAllergenInfo
} from "../lib/allergens.js";

/**
 * Render an allergy warning pill for a dish ("Contains ...", "May contain ...", or "Ingredients not known").
 * Renders nothing when the user has no matching allergies.
 * Never blocks viewing or logging and never claims a dish is safe.
 */
export function AllergyBadge({ dishName, allergies = [] }) {
  const info = getDishAllergenInfo(dishName, allergies);
  if (!info.badgeText) return null;

  const isMatchedAllergen = info.matchedAllergens.length > 0;
  return (
    <span
      className={isMatchedAllergen ? "allergy-badge" : "allergy-badge allergy-badge-unknown"}
    >
      <ShieldAlertIcon size={12} />
      <span>{info.badgeText}</span>
    </span>
  );
}

/**
 * Render an allergy warning pill for a multi-item meal or favourite.
 * Renders nothing when no items match the user's allergies and none have unknown ingredients.
 */
export function MealAllergyBadge({ items = [], allergies = [] }) {
  const info = getMealAllergenInfo(items, allergies);
  if (!info.badgeText) return null;

  const isMatchedAllergen = info.matchedAllergens.length > 0;
  return (
    <span
      className={isMatchedAllergen ? "allergy-badge" : "allergy-badge allergy-badge-unknown"}
    >
      <ShieldAlertIcon size={12} />
      <span>{info.badgeText}</span>
    </span>
  );
}

/**
 * Render the mandatory allergy disclaimer banner.
 */
export function AllergyDisclaimerBanner({ show = true, className = "" }) {
  if (!show) return null;
  const classes = ["notice", "notice-warning", "allergy-disclaimer-banner", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={classes} role="note">
      <div className="notice-body">
        <ShieldAlertIcon size={18} />
        <span>{ALLERGY_BANNER_TEXT}</span>
      </div>
    </div>
  );
}
