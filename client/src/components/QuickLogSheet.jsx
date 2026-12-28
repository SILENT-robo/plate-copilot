import React, { useRef } from "react";
import { getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { createTapLock } from "../lib/quickLog.js";
import { AccessibleSheet } from "./AccessibleSheet.jsx";
import { MealAllergyBadge } from "./AllergyBadge.jsx";
import {
  CameraIcon,
  CheckIcon,
  DumbbellIcon,
  ListCheckIcon,
  MicIcon,
  RefreshIcon,
  ScaleIcon,
  SearchIcon,
  StarIcon,
  WaterDropIcon
} from "./Icons.jsx";

export function QuickLogSheet({
  isOpen,
  mealType = "lunch",
  onChangeMealType,
  hasPlanForMeal = false,
  hasLastLogForMeal = false,
  lastLogLabel = "",
  lastLogItems = [],
  hasMenuForMeal,
  todayMenuDishes = [],
  favourites = [],
  allergies = [],
  onClose,
  onPickPhoto,
  onPickHinglish,
  onPickMenu,
  onPickSearch,
  onAteAsPlanned,
  onSameAsLastTime,
  onLogFavourite,
  onPickWorkout,
  onPickWater,
  onPickWeight
}) {
  const tapLockRef = useRef(null);
  if (!tapLockRef.current) {
    tapLockRef.current = createTapLock({ cooldownMs: 600 });
  }

  const menuAvailable =
    (typeof hasMenuForMeal === "boolean"
      ? hasMenuForMeal
      : Array.isArray(todayMenuDishes) && todayMenuDishes.length > 0) &&
    typeof onPickMenu === "function";
  const safeFavourites =
    typeof onLogFavourite === "function" && Array.isArray(favourites)
      ? favourites.filter((fav) => fav && fav.id && Array.isArray(fav.items) && fav.items.length > 0)
      : [];

  return (
    <AccessibleSheet isOpen={isOpen} onClose={onClose} title="Quick log">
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

      <div className="quick-row-list" style={{ marginBottom: "12px" }}>
        {hasPlanForMeal && typeof onAteAsPlanned === "function" && (
          <button
            type="button"
            className="quick-row-btn"
            onClick={() => tapLockRef.current.run(() => onAteAsPlanned(mealType))}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "10px" }}>
              <CheckIcon size={18} />
              <span>Ate as planned</span>
            </span>
            <span className="section-meta">{getMealLabel(mealType)}</span>
          </button>
        )}

        {hasLastLogForMeal && typeof onSameAsLastTime === "function" && (
          <button
            type="button"
            className="quick-row-btn"
            onClick={() => tapLockRef.current.run(() => onSameAsLastTime(mealType))}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <RefreshIcon size={18} />
              <span>
                Same as last time{lastLogLabel ? ` (${lastLogLabel})` : ""}
              </span>
              <MealAllergyBadge items={lastLogItems} allergies={allergies} />
            </span>
            <span className="section-meta">{getMealLabel(mealType)}</span>
          </button>
        )}

        {menuAvailable && (
          <button
            type="button"
            className="quick-row-btn"
            onClick={() => onPickMenu(mealType)}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "10px" }}>
              <ListCheckIcon size={18} />
              <span>From today&apos;s menu</span>
            </span>
            <span className="section-meta">{getMealLabel(mealType)}</span>
          </button>
        )}

        {typeof onPickHinglish === "function" && (
          <button
            type="button"
            className="quick-row-btn"
            onClick={() => onPickHinglish(mealType)}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "10px" }}>
              <MicIcon size={18} />
              <span>Say or type</span>
            </span>
            <span className="section-meta">Voice / text</span>
          </button>
        )}

        {safeFavourites.map((fav) => (
          <button
            key={fav.id}
            type="button"
            className="quick-row-btn"
            onClick={() => tapLockRef.current.run(() => onLogFavourite(mealType, fav))}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <StarIcon size={16} filled />
              <span>{fav.name}</span>
              <MealAllergyBadge items={fav.items} allergies={allergies} />
            </span>
            <span className="section-meta">Favourite</span>
          </button>
        ))}
      </div>

      {(typeof onPickPhoto === "function" || typeof onPickSearch === "function") && (
        <div className="quick-tile-grid" style={{ marginBottom: "8px" }}>
          {typeof onPickPhoto === "function" && (
            <button
              type="button"
              className="quick-tile-btn"
              onClick={() => onPickPhoto(mealType)}
            >
              <CameraIcon size={24} />
              <span>Meal Scan</span>
            </button>
          )}

          {typeof onPickSearch === "function" && (
            <button
              type="button"
              className="quick-tile-btn"
              onClick={() => onPickSearch(mealType)}
            >
              <SearchIcon size={24} />
              <span>Log Food</span>
            </button>
          )}
        </div>
      )}

      {(typeof onPickWorkout === "function" ||
        typeof onPickWater === "function" ||
        typeof onPickWeight === "function") && (
        <div className="quick-row-list">
          {typeof onPickWorkout === "function" && (
            <button
              type="button"
              className="quick-row-btn"
              onClick={() => onPickWorkout()}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "10px" }}>
                <DumbbellIcon size={18} />
                <span>Machine Guide / Log Workout</span>
              </span>
              <span className="section-meta">Track burn</span>
            </button>
          )}

          {typeof onPickWater === "function" && (
            <button
              type="button"
              className="quick-row-btn"
              onClick={() => onPickWater()}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "10px" }}>
                <WaterDropIcon size={18} />
                <span>Water</span>
              </span>
              <span className="section-meta">Track ml</span>
            </button>
          )}

          {typeof onPickWeight === "function" && (
            <button
              type="button"
              className="quick-row-btn"
              onClick={() => onPickWeight()}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "10px" }}>
                <ScaleIcon size={18} />
                <span>Weight</span>
              </span>
              <span className="section-meta">Local only</span>
            </button>
          )}
        </div>
      )}
    </AccessibleSheet>
  );
}
