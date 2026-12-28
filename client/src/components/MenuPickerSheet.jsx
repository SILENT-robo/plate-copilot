import React, { useEffect, useMemo, useRef, useState } from "react";
import { getDishAllergenInfo } from "../lib/allergens.js";
import { getLogicalDayKey, getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { filterMenuForDiet } from "../lib/dietFilter.js";
import {
  ALLOWED_UNITS,
  buildMealItemsFromResolveResponse,
  formatNaturalUnitPortion,
  getDefaultUnitForDish,
  getUnitStepConfig,
  resolveFoods
} from "../lib/foodsResolveClient.js";
import { capitalizeFoodName } from "../lib/nutrition.js";
import { findMenuDayForDate } from "../lib/planClient.js";
import { round1 } from "../lib/portions.js";
import { createTapLock } from "../lib/quickLog.js";
import { generateUuidV4 } from "../lib/uuid.js";
import { AccessibleSheet } from "./AccessibleSheet.jsx";
import { AllergyBadge, AllergyDisclaimerBanner } from "./AllergyBadge.jsx";
import { AlertIcon, CheckIcon, MinusIcon, PlusIcon } from "./Icons.jsx";

function formatUnitOptionLabel(unit) {
  switch (unit) {
    case "pieces":
      return "pieces";
    case "katori":
      return "katori";
    case "cup":
      return "cup";
    case "glass":
      return "glass";
    case "slice":
      return "slice";
    case "tablespoon":
      return "tablespoon";
    case "serving":
    default:
      return "serving";
  }
}

export function MenuPickerSheet({
  isOpen = true,
  onClose,
  mealType: initialMealType = "lunch",
  dayKey,
  menu,
  diet = "nonveg",
  preferences = {},
  onMealLogged,
  restoreFocusTo
}) {
  const effectiveDayKey = dayKey || getLogicalDayKey(new Date());
  const [activeMealType, setActiveMealType] = useState(
    MEAL_TYPES.includes(initialMealType) ? initialMealType : "lunch"
  );
  const [selections, setSelections] = useState({});
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const tapLockRef = useRef(null);
  if (!tapLockRef.current) {
    tapLockRef.current = createTapLock({ cooldownMs: 600 });
  }
  const abortRef = useRef(null);

  useEffect(() => {
    if (isOpen && MEAL_TYPES.includes(initialMealType)) {
      setActiveMealType(initialMealType);
      setSelections({});
      setErrorMessage("");
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [isOpen, initialMealType]);

  const allergies = Array.isArray(preferences?.allergies) ? preferences.allergies : [];
  const dislikes = Array.isArray(preferences?.dislikes) ? preferences.dislikes : [];

  const menuDay = useMemo(() => findMenuDayForDate(menu, effectiveDayKey), [menu, effectiveDayKey]);
  const filteredMenu = useMemo(
    () => filterMenuForDiet(menuDay, [], diet, dislikes, allergies),
    [menuDay, diet, dislikes, allergies]
  );

  const dishes = filteredMenu.meals[activeMealType] || [];
  const selectedEntries = useMemo(
    () =>
      dishes
        .filter((dish) => selections[dish]?.selected)
        .map((dish) => ({
          name: dish,
          quantity: selections[dish].quantity,
          unit: selections[dish].unit
        })),
    [dishes, selections]
  );

  const hasAnyAllergyBadge = useMemo(
    () =>
      allergies.length > 0 &&
      dishes.some((dish) => Boolean(getDishAllergenInfo(dish, allergies).badgeText)),
    [dishes, allergies]
  );

  const handleToggleDish = (dish) => {
    setErrorMessage("");
    setSelections((prev) => {
      const existing = prev[dish];
      if (existing?.selected) {
        return {
          ...prev,
          [dish]: { ...existing, selected: false }
        };
      }
      const unit = existing?.unit || getDefaultUnitForDish(dish);
      const { defaultQty } = getUnitStepConfig(unit);
      return {
        ...prev,
        [dish]: {
          selected: true,
          unit,
          quantity: existing?.quantity > 0 ? existing.quantity : defaultQty
        }
      };
    });
  };

  const handleStepQuantity = (dish, direction) => {
    setSelections((prev) => {
      const current = prev[dish];
      if (!current?.selected) return prev;
      const { step, min } = getUnitStepConfig(current.unit);
      const nextQty = Math.max(min, round1(current.quantity + direction * step));
      return {
        ...prev,
        [dish]: { ...current, quantity: nextQty }
      };
    });
  };

  const handleChangeUnit = (dish, nextUnit) => {
    setSelections((prev) => {
      const current = prev[dish];
      if (!current?.selected) return prev;
      const { min, step } = getUnitStepConfig(nextUnit);
      const snapped =
        step === 1
          ? Math.max(min, Math.round(current.quantity))
          : Math.max(min, Math.round(current.quantity * 2) / 2);
      return {
        ...prev,
        [dish]: { ...current, unit: nextUnit, quantity: snapped }
      };
    });
  };

  const handleSave = () => {
    if (selectedEntries.length === 0 || isSaving) return;

    tapLockRef.current.run(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setIsSaving(true);
      setErrorMessage("");

      try {
        const response = await resolveFoods(
          selectedEntries.map((entry) => entry.name),
          { signal: controller.signal }
        );
        if (controller.signal.aborted) return;

        const items = buildMealItemsFromResolveResponse(selectedEntries, response);
        const now = new Date();
        const newMeal = {
          id: generateUuidV4(),
          mealType: activeMealType,
          timestamp: now.getTime(),
          dayKey: getLogicalDayKey(now),
          items
        };

        onMealLogged?.(newMeal);
        onClose?.();
      } catch (err) {
        if (err?.name === "AbortError" || controller.signal.aborted) return;
        setErrorMessage(
          err?.message || "Could not look up today's menu values. Please try again."
        );
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setIsSaving(false);
        }
      }
    });
  };

  return (
    <AccessibleSheet
      isOpen={isOpen}
      onClose={onClose}
      title={`From today's ${getMealLabel(activeMealType).toLowerCase()} menu`}
      restoreFocusTo={restoreFocusTo}
    >
      <div className="meal-type-pills" role="group" aria-label="Meal time">
        {MEAL_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            className="meal-pill"
            aria-pressed={activeMealType === type}
            disabled={isSaving}
            onClick={() => {
              setActiveMealType(type);
              setSelections({});
              setErrorMessage("");
            }}
          >
            {getMealLabel(type)}
          </button>
        ))}
      </div>

      {(allergies.length > 0 || hasAnyAllergyBadge) && <AllergyDisclaimerBanner />}

      {dishes.length === 0 ? (
        <div className="empty-state" style={{ marginBottom: "12px" }}>
          No matching dishes found on today&apos;s {getMealLabel(activeMealType).toLowerCase()} menu.
        </div>
      ) : (
        <ul className="picker-list" style={{ marginBottom: "12px" }}>
          {dishes.map((dish) => {
            const state = selections[dish];
            const isSelected = Boolean(state?.selected);
            const displayName = capitalizeFoodName(dish);

            return (
              <li
                key={dish}
                style={{
                  border: "1px solid var(--color-border-subtle)",
                  borderRadius: "var(--radius-md)",
                  padding: "8px 10px",
                  backgroundColor: isSelected ? "var(--color-accent-soft)" : "var(--color-bg-surface)"
                }}
              >
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    minHeight: "44px",
                    cursor: "pointer"
                  }}
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    disabled={isSaving}
                    onChange={() => handleToggleDish(dish)}
                    style={{ width: "20px", height: "20px", flexShrink: 0 }}
                  />
                  <span style={{ flex: 1, minWidth: 0, display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px" }}>
                    <span style={{ fontWeight: 600 }}>{displayName}</span>
                    <AllergyBadge dishName={dish} allergies={allergies} />
                  </span>
                </label>

                {isSelected && state && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "8px",
                      flexWrap: "wrap",
                      marginTop: "6px",
                      paddingTop: "6px",
                      borderTop: "1px solid var(--color-border-subtle)"
                    }}
                  >
                    <div className="stepper-controls">
                      <button
                        type="button"
                        className="stepper-btn"
                        aria-label={`Decrease ${displayName}`}
                        disabled={isSaving || state.quantity <= getUnitStepConfig(state.unit).min}
                        onClick={() => handleStepQuantity(dish, -1)}
                      >
                        <MinusIcon size={16} />
                      </button>
                      <span className="num" style={{ fontWeight: 700, minWidth: "74px", textAlign: "center" }}>
                        {formatNaturalUnitPortion(state.quantity, state.unit)}
                      </span>
                      <button
                        type="button"
                        className="stepper-btn"
                        aria-label={`Increase ${displayName}`}
                        disabled={isSaving}
                        onClick={() => handleStepQuantity(dish, 1)}
                      >
                        <PlusIcon size={16} />
                      </button>
                    </div>

                    <select
                      aria-label={`Unit for ${displayName}`}
                      className="field-input"
                      value={state.unit}
                      disabled={isSaving}
                      onChange={(e) => handleChangeUnit(dish, e.target.value)}
                      style={{ width: "auto", minWidth: "115px" }}
                    >
                      {ALLOWED_UNITS.map((unitOpt) => (
                        <option key={unitOpt} value={unitOpt}>
                          {formatUnitOptionLabel(unitOpt)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {errorMessage && (
        <div className="notice notice-error" role="alert">
          <div className="notice-body">
            <AlertIcon size={18} />
            <span>{errorMessage}</span>
          </div>
        </div>
      )}

      <div className="form-actions">
        <button
          type="button"
          className="btn btn-primary"
          style={{ flex: 1 }}
          disabled={selectedEntries.length === 0 || isSaving}
          onClick={handleSave}
        >
          <CheckIcon size={18} />
          <span>
            {isSaving
              ? "Looking up nutrition..."
              : selectedEntries.length === 0
                ? "Pick dishes to log"
                : `Log ${selectedEntries.length} ${selectedEntries.length === 1 ? "dish" : "dishes"}`}
          </span>
        </button>
        <button type="button" className="btn btn-secondary" disabled={isSaving} onClick={onClose}>
          Cancel
        </button>
      </div>
    </AccessibleSheet>
  );
}
