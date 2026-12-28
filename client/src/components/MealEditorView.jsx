import React, { useMemo, useState } from "react";
import { getDishAllergenInfo } from "../lib/allergens.js";
import { formatMealTime, getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import {
  applyFoodMatchToItem,
  calculateMealTotals,
  createItemFromFoodMatch,
  createManualItem,
  formatNumber,
  formatUncountedNotice,
  stepItemPortion
} from "../lib/nutrition.js";
import {
  createFavouriteFromMeal,
  formatMealLoggedStatus,
  getDefaultFavouriteName,
  getMealOccurrenceNumber,
  MAX_FAVOURITE_NAME_LENGTH,
  MAX_FAVOURITES
} from "../lib/quickLog.js";
import { generateUuidV4 } from "../lib/uuid.js";
import { AddItemForm } from "./AddItemForm.jsx";
import { AllergyDisclaimerBanner } from "./AllergyBadge.jsx";
import { FoodItemRow } from "./FoodItemRow.jsx";
import { AlertIcon, BackIcon, CheckIcon, PlusIcon, StarIcon } from "./Icons.jsx";

export function MealEditorView({
  meal,
  meals = [],
  todayMenuDishes = [],
  allergies = [],
  favourites = [],
  topContent = null,
  onBack,
  onUpdateMeal,
  onSaveFavourite
}) {
  const [expandedItemId, setExpandedItemId] = useState(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showFavouritePrompt, setShowFavouritePrompt] = useState(false);
  const [favouriteName, setFavouriteName] = useState("");
  const [favouriteError, setFavouriteError] = useState("");
  const [savedFavourite, setSavedFavourite] = useState(false);

  const totals = calculateMealTotals(meal.items);
  const uncountedNotice = formatUncountedNotice(totals.uncountedCount);
  const mealLabel = getMealLabel(meal.mealType);

  const occurrence = useMemo(
    () => (Array.isArray(meals) && meals.length > 0 ? getMealOccurrenceNumber(meals, meal) : 1),
    [meals, meal]
  );

  const headingText =
    meal.loggedNotice ||
    (occurrence >= 2 ? formatMealLoggedStatus(meal.mealType, occurrence) : `${mealLabel} logged`);

  const safeAllergies = Array.isArray(allergies) ? allergies : [];
  const hasAnyAllergyNotice = useMemo(
    () =>
      safeAllergies.length > 0 &&
      (meal.items || []).some((it) => Boolean(getDishAllergenInfo(it?.item, safeAllergies).badgeText)),
    [meal.items, safeAllergies]
  );

  const safeFavourites = Array.isArray(favourites) ? favourites : [];
  const isAtMaxFavourites = safeFavourites.length >= MAX_FAVOURITES;

  const handleOpenFavouritePrompt = () => {
    if (showFavouritePrompt) {
      setShowFavouritePrompt(false);
      setFavouriteError("");
      return;
    }
    setFavouriteName(getDefaultFavouriteName(meal));
    setFavouriteError(
      isAtMaxFavourites
        ? `You can save up to ${MAX_FAVOURITES} favourites. Remove one under You first.`
        : ""
    );
    setShowFavouritePrompt(true);
  };

  const handleConfirmSaveFavourite = (event) => {
    event.preventDefault();
    const result = createFavouriteFromMeal(meal, favouriteName, safeFavourites);
    if (!result.ok) {
      setFavouriteError(result.error || "Could not save favourite.");
      return;
    }
    onSaveFavourite?.(result.favourite);
    setSavedFavourite(true);
    setShowFavouritePrompt(false);
    setFavouriteError("");
  };

  const handleChangeMealType = (nextType) => {
    if (nextType === meal.mealType) return;
    onUpdateMeal({ ...meal, mealType: nextType });
  };

  const handleStepItem = (itemId, direction) => {
    const nextItems = meal.items.map((item) =>
      item.id === itemId ? stepItemPortion(item, direction) : item
    );
    onUpdateMeal({ ...meal, items: nextItems });
  };

  const handleRemoveItem = (itemId) => {
    const nextItems = meal.items.filter((item) => item.id !== itemId);
    if (expandedItemId === itemId) setExpandedItemId(null);
    onUpdateMeal({ ...meal, items: nextItems });
  };

  const handleReplaceItemFromMatch = (itemId, match) => {
    const nextItems = meal.items.map((item) =>
      item.id === itemId ? applyFoodMatchToItem(item, match) : item
    );
    onUpdateMeal({ ...meal, items: nextItems });
  };

  const handleAddManualItem = (entry) => {
    const newItem = createManualItem({
      id: generateUuidV4(),
      ...entry
    });
    onUpdateMeal({ ...meal, items: [...meal.items, newItem] });
    setShowAddForm(false);
  };

  const handlePickFoodMatch = (match) => {
    const newItem = createItemFromFoodMatch(match, generateUuidV4());
    onUpdateMeal({ ...meal, items: [...meal.items, newItem] });
    setShowAddForm(false);
  };

  return (
    <section aria-labelledby="meal-logged-heading">
      <div className="meal-editor-header">
        <div className="meal-heading-group">
          <h1 id="meal-logged-heading" className="meal-heading">
            {headingText}
          </h1>
          <span className="meal-time">{formatMealTime(meal.timestamp)}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
          {meal.items.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              aria-label={savedFavourite ? "Saved as favourite" : "Save as favourite"}
              aria-expanded={showFavouritePrompt}
              onClick={handleOpenFavouritePrompt}
              style={{ minWidth: "44px", minHeight: "44px", padding: "8px 10px" }}
            >
              <StarIcon size={18} filled={savedFavourite} />
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            <BackIcon size={18} />
            <span>Done</span>
          </button>
        </div>
      </div>

      {showFavouritePrompt && (
        <form className="card add-item-card" onSubmit={handleConfirmSaveFavourite} style={{ marginBottom: "10px" }}>
          <div className="field">
            <label htmlFor="favourite-name-input" className="field-label">
              Save meal as a favourite
            </label>
            <input
              id="favourite-name-input"
              type="text"
              className="field-input"
              maxLength={MAX_FAVOURITE_NAME_LENGTH}
              value={favouriteName}
              disabled={isAtMaxFavourites}
              onChange={(e) => {
                setFavouriteName(e.target.value);
                if (favouriteError) setFavouriteError("");
              }}
              placeholder="e.g. Monday dal rice"
            />
          </div>
          {favouriteError && (
            <div className="notice notice-error" role="alert" style={{ marginTop: "8px", marginBottom: 0 }}>
              <div className="notice-body">
                <AlertIcon size={18} />
                <span>{favouriteError}</span>
              </div>
            </div>
          )}
          <div className="form-actions">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={isAtMaxFavourites || !favouriteName.trim()}
            >
              <CheckIcon size={18} />
              <span>Save favourite</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setShowFavouritePrompt(false);
                setFavouriteError("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {savedFavourite && !showFavouritePrompt && (
        <div className="notice notice-info" role="status" style={{ marginBottom: "10px" }}>
          <span>Saved to favourites for one-tap logging.</span>
        </div>
      )}

      <div className="meal-type-pills" role="group" aria-label="Change meal time">
        {MEAL_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            className="meal-pill"
            aria-pressed={meal.mealType === type}
            onClick={() => handleChangeMealType(type)}
          >
            {getMealLabel(type)}
          </button>
        ))}
      </div>

      {topContent}

      <div className="totals-card" aria-label="Meal totals">
        <div className="totals-primary">
          <div className="totals-stat">
            <span className="totals-value num">{formatNumber(totals.kcal)}</span>
            <span className="totals-unit">kcal</span>
          </div>
          <div className="totals-stat">
            <span className="totals-value num">{formatNumber(totals.protein)}</span>
            <span className="totals-unit">g protein</span>
          </div>
        </div>
        <div className="totals-secondary num">
          <span>Carbs: {formatNumber(totals.carbs)} g</span>
          <span>Fat: {formatNumber(totals.fat)} g</span>
        </div>
        {uncountedNotice && (
          <div className="totals-uncounted" role="status">
            {uncountedNotice}
          </div>
        )}
      </div>

      {hasAnyAllergyNotice && <AllergyDisclaimerBanner />}

      {meal.items.length === 0 ? (
        <div className="empty-state" style={{ marginBottom: "12px" }}>
          No foods detected on this tray. Add an item below if needed.
        </div>
      ) : (
        <ul className="food-list">
          {meal.items.map((item) => (
            <FoodItemRow
              key={item.id}
              item={item}
              todayMenuDishes={todayMenuDishes}
              allergies={safeAllergies}
              isExpanded={expandedItemId === item.id}
              onToggle={() =>
                setExpandedItemId((prev) => (prev === item.id ? null : item.id))
              }
              onStep={(dir) => handleStepItem(item.id, dir)}
              onRemove={() => handleRemoveItem(item.id)}
              onReplaceFromFoodMatch={(match) => handleReplaceItemFromMatch(item.id, match)}
            />
          ))}
        </ul>
      )}

      {showAddForm ? (
        <AddItemForm
          todayMenuDishes={todayMenuDishes}
          onAdd={handleAddManualItem}
          onPickMatch={handlePickFoodMatch}
          onCancel={() => setShowAddForm(false)}
        />
      ) : (
        <button
          type="button"
          className="btn btn-secondary"
          style={{ width: "100%" }}
          onClick={() => setShowAddForm(true)}
        >
          <PlusIcon size={18} />
          <span>Add an item</span>
        </button>
      )}
    </section>
  );
}
