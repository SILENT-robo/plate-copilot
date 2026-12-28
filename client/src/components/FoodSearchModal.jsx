import React, { useEffect, useRef, useState } from "react";
import { getDishAllergenInfo, normalizeAllergies } from "../lib/allergens.js";
import { getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { prioritizeMenuDishes, searchFoods } from "../lib/foodsClient.js";
import {
  calculateMealTotals,
  capitalizeFoodName,
  createItemFromFoodMatch,
  createManualItem,
  formatNumber
} from "../lib/nutrition.js";
import { generateUuidV4 } from "../lib/uuid.js";
import { AccessibleSheet } from "./AccessibleSheet.jsx";
import { AddItemForm } from "./AddItemForm.jsx";
import { AllergyBadge, AllergyDisclaimerBanner } from "./AllergyBadge.jsx";
import { PlusIcon, SearchIcon, StarIcon } from "./Icons.jsx";

export function FoodSearchModal({
  isOpen,
  mealType = "lunch",
  onChangeMealType,
  todayMenuDishes = [],
  favourites = [],
  preferences = {},
  onClose,
  onLogItem,
  onLogFavourite
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showManualForm, setShowManualForm] = useState(false);
  const searchInputRef = useRef(null);

  const allergies = normalizeAllergies(preferences?.allergies);

  useEffect(() => {
    if (!isOpen) return undefined;
    setQuery("");
    setResults([]);
    setShowManualForm(false);
    return undefined;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setIsSearching(false);
      return undefined;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsSearching(true);
      try {
        const raw = await searchFoods(trimmed, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setResults(prioritizeMenuDishes(raw, todayMenuDishes));
        }
      } catch {
        if (!controller.signal.aborted) {
          setResults([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, query, todayMenuDishes]);

  if (!isOpen) return null;

  const anyAllergyInResults =
    allergies.length > 0 &&
    (results.some((m) => Boolean(getDishAllergenInfo(m.dish, allergies).badgeText)) ||
      favourites.some((fav) =>
        (fav.items || []).some((it) => Boolean(getDishAllergenInfo(it?.item, allergies).badgeText))
      ));

  const handleSelectMatch = (match) => {
    const item = createItemFromFoodMatch(match, generateUuidV4());
    onLogItem?.(mealType, item);
    onClose?.();
  };

  const handleAddManual = (entry) => {
    const item = createManualItem({
      id: generateUuidV4(),
      ...entry
    });
    onLogItem?.(mealType, item);
    onClose?.();
  };

  return (
    <AccessibleSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Log Food"
      initialFocusRef={searchInputRef}
    >
      <div className="meal-type-pills" role="group" aria-label="Meal slot">
        {MEAL_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            className="meal-pill"
            aria-pressed={mealType === type}
            onClick={() => onChangeMealType?.(type)}
          >
            {getMealLabel(type)}
          </button>
        ))}
      </div>

      {!showManualForm ? (
        <>
          <div className="modal-field">
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <SearchIcon size={18} />
              <input
                ref={searchInputRef}
                type="search"
                className="modal-input"
                placeholder="Search dal, roti, paneer, egg..."
                aria-label="Search food database"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

            {anyAllergyInResults && <AllergyDisclaimerBanner />}

            {query.trim() ? (
              <div style={{ marginBottom: "12px" }}>
                {isSearching ? (
                  <p className="section-meta" style={{ textAlign: "center", padding: "12px 0" }}>
                    Searching foods...
                  </p>
                ) : results.length === 0 ? (
                  <div className="empty-state">
                    No matching dishes found. Try a shorter name or add a manual item below.
                  </div>
                ) : (
                  <ul className="picker-list">
                    {results.map((match) => {
                      const kcal = Math.round(
                        (match.defaultGrams * (match.per100g?.kcal || 0)) / 100
                      );
                      const protein = Math.round(
                        (match.defaultGrams * (match.per100g?.protein || 0)) / 100
                      );
                      return (
                        <li key={match.dish}>
                          <button
                            type="button"
                            className="picker-row"
                            onClick={() => handleSelectMatch(match)}
                          >
                            <span style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
                              <span>
                                <strong>{capitalizeFoodName(match.dish)}</strong>
                                {match.isOnTodayMenu && (
                                  <span className="menu-match-badge">Today&apos;s menu</span>
                                )}
                              </span>
                              <AllergyBadge dishName={match.dish} allergies={allergies} />
                            </span>
                            <span className="section-meta num" style={{ flexShrink: 0, textAlign: "right" }}>
                              {match.defaultGrams} g · {formatNumber(kcal)} kcal · {formatNumber(protein)} g protein
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginBottom: "12px" }}>
                {favourites.length > 0 && (
                  <div>
                    <div className="section-meta" style={{ fontWeight: 700, marginBottom: "6px" }}>
                      Favourites
                    </div>
                    <ul className="picker-list">
                      {favourites.map((fav) => {
                        const favTotals = calculateMealTotals(fav.items || []);
                        const flaggedItems = (fav.items || []).filter((it) =>
                          Boolean(getDishAllergenInfo(it?.item, allergies).badgeText)
                        );
                        return (
                          <li key={fav.id}>
                            <button
                              type="button"
                              className="picker-row"
                              onClick={() => {
                                onLogFavourite?.(mealType, fav);
                                onClose?.();
                              }}
                            >
                              <span style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                                <span style={{ color: "var(--color-haldi)" }}>
                                  <StarIcon size={16} filled />
                                </span>
                                <span style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
                                  <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                    {fav.name}
                                  </strong>
                                  {flaggedItems.map((it, idx) => (
                                    <AllergyBadge
                                      key={it.id || `${it.item}-${idx}`}
                                      dishName={it.item}
                                      allergies={allergies}
                                    />
                                  ))}
                                </span>
                              </span>
                              <span className="section-meta num" style={{ flexShrink: 0 }}>
                                {formatNumber(favTotals.kcal)} kcal
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {todayMenuDishes.length > 0 && (
                  <div>
                    <div className="section-meta" style={{ fontWeight: 700, marginBottom: "6px" }}>
                      Today&apos;s menu
                    </div>
                    <div className="menu-chips-row">
                      {todayMenuDishes.slice(0, 12).map((dish) => (
                        <button
                          key={dish}
                          type="button"
                          className="menu-chip-btn"
                          onClick={() => setQuery(capitalizeFoodName(dish))}
                        >
                          {capitalizeFoodName(dish)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {favourites.length === 0 && todayMenuDishes.length === 0 && (
                  <div className="empty-state">
                    Start typing above to search typical Indian mess dishes.
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              className="btn btn-secondary"
              style={{ width: "100%" }}
              onClick={() => setShowManualForm(true)}
            >
              <PlusIcon size={16} />
              <span>Quick add manual item</span>
            </button>
          </>
        ) : (
          <AddItemForm
            todayMenuDishes={todayMenuDishes}
            onAdd={handleAddManual}
            onPickMatch={handleSelectMatch}
            onCancel={() => setShowManualForm(false)}
          />
        )}
    </AccessibleSheet>
  );
}
