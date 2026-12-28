import React, { useEffect, useState } from "react";
import { getDishAllergenInfo } from "../lib/allergens.js";
import { prioritizeMenuDishes, searchFoods } from "../lib/foodsClient.js";
import {
  capitalizeFoodName,
  formatNumber,
  formatNutritionSource
} from "../lib/nutrition.js";
import { formatGrams, formatPortionAmount, getPortionStepGrams } from "../lib/portions.js";
import { AllergyBadge, AllergyDisclaimerBanner } from "./AllergyBadge.jsx";
import { ChevronIcon, MinusIcon, PlusIcon, SearchIcon, TrashIcon } from "./Icons.jsx";

function formatNumberOrUnknown(value, unit) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "Unknown";
  return `${Math.round(value * 10) / 10} ${unit}`;
}

export function FoodItemRow({
  item,
  todayMenuDishes = [],
  allergies = [],
  isExpanded,
  onToggle,
  onStep,
  onRemove,
  onReplaceFromFoodMatch
}) {
  const [showSourceSearch, setShowSourceSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState("");

  useEffect(() => {
    if (!isExpanded) {
      setShowSourceSearch(false);
    }
  }, [isExpanded]);

  useEffect(() => {
    if (!showSourceSearch) return undefined;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearchError("");
      setIsSearching(false);
      return undefined;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsSearching(true);
      setSearchError("");
      try {
        const raw = await searchFoods(trimmed, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setSearchResults(prioritizeMenuDishes(raw, todayMenuDishes));
        }
      } catch (err) {
        if (err?.name !== "AbortError") {
          setSearchError("Could not search food database.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [showSourceSearch, searchQuery, todayMenuDishes]);

  const displayName = capitalizeFoodName(item.item);
  const amountLabel = formatPortionAmount(item);
  const canStep = typeof item.grams === "number" && getPortionStepGrams(item) > 0;
  const isLowConfidence = item.confidence === "low";
  const hasKcal = typeof item.kcal === "number" && Number.isFinite(item.kcal);
  const sourceLabel = formatNutritionSource(item.nutritionSource);
  const safeAllergies = Array.isArray(allergies) ? allergies : [];
  const allergenInfo =
    safeAllergies.length > 0 ? getDishAllergenInfo(item.item, safeAllergies) : null;

  const handleOpenSourceSearch = () => {
    if (!showSourceSearch) {
      setSearchQuery(displayName);
      setShowSourceSearch(true);
    } else {
      setShowSourceSearch(false);
    }
  };

  const handleSelectMatch = (match) => {
    onReplaceFromFoodMatch?.(match);
    setShowSourceSearch(false);
  };

  return (
    <li className="food-item">
      <button
        type="button"
        className="food-row-btn"
        aria-expanded={isExpanded}
        onClick={onToggle}
      >
        <div className="food-row-main">
          <div className="food-name-line">
            <span className="food-name">{displayName}</span>
            {isLowConfidence && <span className="badge-unsure">Not sure</span>}
            {safeAllergies.length > 0 && (
              <AllergyBadge dishName={item.item} allergies={safeAllergies} />
            )}
          </div>
        </div>
        <div className="food-row-meta">
          <span className="food-amount num">{amountLabel}</span>
          <span className="food-kcal num">{hasKcal ? `${formatNumber(item.kcal)} kcal` : "—"}</span>
          <ChevronIcon expanded={isExpanded} size={16} />
        </div>
      </button>

      {isExpanded && (
        <div className="food-details">
          {canStep && (
            <div className="portion-stepper">
              <div className="stepper-controls">
                <button
                  type="button"
                  className="stepper-btn"
                  aria-label={`Decrease ${displayName}`}
                  disabled={item.grams <= 0}
                  onClick={() => onStep(-1)}
                >
                  <MinusIcon size={18} />
                </button>
                <div className="stepper-readout">
                  <span className="stepper-unit num">{amountLabel}</span>
                  <span className="stepper-grams num">{formatGrams(item.grams)}</span>
                </div>
                <button
                  type="button"
                  className="stepper-btn"
                  aria-label={`Increase ${displayName}`}
                  onClick={() => onStep(1)}
                >
                  <PlusIcon size={18} />
                </button>
              </div>
              {typeof item.low === "number" && typeof item.high === "number" && (
                <span className="stepper-grams num">
                  Likely {formatNumber(item.low)}–{formatNumber(item.high)} g
                </span>
              )}
            </div>
          )}

          <div className="food-facts num">
            <span>Protein: {formatNumberOrUnknown(item.protein, "g")}</span>
            <span>Carbs: {formatNumberOrUnknown(item.carbs, "g")}</span>
            <span>Fat: {formatNumberOrUnknown(item.fat, "g")}</span>
          </div>

          {allergenInfo?.badgeText && <AllergyDisclaimerBanner />}

          <div className="food-details-footer">
            <button
              type="button"
              className="source-btn"
              aria-expanded={showSourceSearch}
              onClick={handleOpenSourceSearch}
            >
              Source: {sourceLabel} · Change
            </button>
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={onRemove}
            >
              <TrashIcon size={16} />
              <span>Remove</span>
            </button>
          </div>

          {showSourceSearch && (
            <div className="food-search-box">
              <label htmlFor={`source-search-${item.id}`} className="field-label">
                Pick a typical mess dish match
              </label>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <SearchIcon size={18} />
                <input
                  id={`source-search-${item.id}`}
                  type="search"
                  className="field-input"
                  placeholder="Search dishes (e.g. Yellow dal)"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              {isSearching && <span className="brand-subtitle">Searching...</span>}
              {searchError && <span className="brand-subtitle">{searchError}</span>}

              {!isSearching && searchResults.length > 0 && (
                <ul className="food-match-list">
                  {searchResults.map((match) => (
                    <li key={match.dish}>
                      <button
                        type="button"
                        className="food-match-btn"
                        onClick={() => handleSelectMatch(match)}
                      >
                        <span>
                          <strong>{capitalizeFoodName(match.dish)}</strong>
                          {match.isOnTodayMenu && (
                            <span className="menu-match-badge">Today&apos;s menu</span>
                          )}
                        </span>
                        <span className="brand-subtitle num">
                          {match.per100g?.kcal ?? "—"} kcal/100g
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {!isSearching && searchQuery.trim() && searchResults.length === 0 && !searchError && (
                <span className="brand-subtitle">No matching dish found.</span>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}
