import React, { useMemo } from "react";
import { AnnotatedMealPhoto } from "./AnnotatedMealPhoto.jsx";
import { ConversationalBar } from "./ConversationalBar.jsx";
import SteelThali from "./SteelThali.jsx";
import { CheckIcon, CloseIcon } from "./Icons.jsx";
import { formatCleanPortion } from "../lib/commandRouter.js";
import {
  formatDayKey,
  formatMealTime,
  getMealLabel,
  MEAL_TYPES
} from "../lib/dayBoundary.js";
import {
  calculateMealTotals,
  capitalizeFoodName,
  formatNumber
} from "../lib/nutrition.js";
import "./PlateHomeView.css";

function HamburgerIcon({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 7H20M4 12H20M4 17H20"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function getEntryDishName(entry) {
  if (!entry) return "";
  if (typeof entry === "string") return entry.trim();
  return String(entry.dish || entry.item || entry.name || "").trim();
}

function getShortDishName(dish) {
  const clean = String(dish || "").trim();
  if (!clean) return "it";
  const lower = clean.toLowerCase();
  const words = lower.split(/\s+/);
  if (words.length === 1) return words[0];
  if (words[0] === "boiled" && words[1]) return words[1];
  if (lower.length <= 16) return lower;
  return words[words.length - 1];
}

function safePortionText(item) {
  if (!item) return "";
  const formatted = formatCleanPortion(item);
  if (formatted) return formatted;
  if (typeof item.portionText === "string" && item.portionText.trim()) {
    return item.portionText.trim();
  }
  if (typeof item.manualAmountText === "string" && item.manualAmountText.trim()) {
    return item.manualAmountText.trim();
  }
  return "";
}

function sumPlannedMealTotals(items) {
  let kcal = 0;
  let protein = 0;
  for (const item of items || []) {
    if (typeof item?.kcal === "number" && Number.isFinite(item.kcal)) kcal += item.kcal;
    if (typeof item?.protein === "number" && Number.isFinite(item.protein)) protein += item.protein;
  }
  return { kcal: Math.round(kcal), protein: Math.round(protein) };
}

function buildMealSummarySentence(mealTotals, targets, dayTotals, hasTargets) {
  const mealProtein = Math.round(Number(mealTotals?.protein) || 0);
  const mealKcal = Math.round(Number(mealTotals?.kcal) || 0);
  const targetProtein = Number(targets?.protein) || 0;

  if (hasTargets && targetProtein > 0) {
    const loggedProtein = Number(dayTotals?.protein) || 0;
    const remainingBefore = Math.max(0, Math.round(targetProtein - loggedProtein));
    const remainingAfter = Math.max(0, remainingBefore - mealProtein);
    if (remainingBefore <= mealProtein || remainingAfter === 0) {
      return `${formatNumber(mealProtein)} g protein. That finishes today's target.`;
    }
    return `${formatNumber(mealProtein)} g protein. ${formatNumber(remainingAfter)} g left for today.`;
  }

  if (mealKcal > 0) {
    return `${formatNumber(mealProtein)} g protein, ${formatNumber(mealKcal)} kcal.`;
  }
  return `${formatNumber(mealProtein)} g protein.`;
}

function buildSwapPreviewItems(swap, activePlan, fallbackMealType) {
  if (Array.isArray(swap?.previewItems) && swap.previewItems.length > 0) {
    return swap.previewItems;
  }
  const mealType = swap?.mealType || fallbackMealType;
  const baseItems = Array.isArray(activePlan?.meals?.[mealType])
    ? activePlan.meals[mealType]
    : [];
  const oldName = getEntryDishName(swap?.oldItem).toLowerCase();
  if (baseItems.length > 0 && oldName && swap?.newItem) {
    let replaced = false;
    const next = baseItems.map((entry) => {
      if (!replaced && getEntryDishName(entry).toLowerCase() === oldName) {
        replaced = true;
        return swap.newItem;
      }
      return entry;
    });
    if (replaced) return next;
    return [...baseItems, swap.newItem];
  }
  return [swap?.newItem].filter(Boolean);
}

function buildSwapDeltaText(swap) {
  const unit =
    swap?.unitLabel ||
    swap?.oldItem?.unit ||
    swap?.newItem?.unit ||
    "serving";
  const rawDelta =
    typeof swap?.proteinDelta === "number" && Number.isFinite(swap.proteinDelta)
      ? swap.proteinDelta
      : (Number(swap?.newItem?.protein) || 0) - (Number(swap?.oldItem?.protein) || 0);
  const delta = Math.round(rawDelta);

  if (delta > 0) {
    return `One ${unit} of each. Protein goes up by ${formatNumber(delta)} g.`;
  }
  if (delta < 0) {
    return `One ${unit} of each. Protein goes down by ${formatNumber(Math.abs(delta))} g.`;
  }
  return `One ${unit} of each. No change in protein.`;
}

function normalizeMenuDishes(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const result = [];
  for (const entry of rawList) {
    const name = getEntryDishName(entry);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(capitalizeFoodName(name));
  }
  return result;
}

export function PlateHomeView({
  // Date & navigation
  selectedDayKey,
  todayKey,
  tomorrowKey,
  activeMealType = "lunch",
  onChangeMealType,
  onOpenDrawer,
  // Meals & plans
  dayMeals = [],
  activePlan = null,
  menuDay = null,
  hasMenu = false,
  hasTargets = false,
  targets = null,
  dayTotals = { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  // Plan generation & deviation
  isGeneratingPlan = false,
  planError = "",
  onGeneratePlan,
  deviationBanner = null,
  // Overlay modes for Screens 2..6
  overlayMode = null,
  overlayData = null,
  // Actions
  onAtePlannedMeal,
  onOpenMealEditor,
  onUndoOverlay,
  onDismissOverlay,
  onAcceptNextBite,
  onRejectNextBite,
  onConfirmSwap,
  onConfirmDelete,
  onOpenMenuUpload,
  onOpenQuickLog,
  onPickPhotoFile,
  onSubmitCommandText,
  onSubmitCommandAudio,
  isCommandBusy = false,
  commandBusyLabel = "",
  commandError = "",
  onDismissCommandError
}) {
  const loggedSlotSet = useMemo(() => {
    const set = new Set();
    for (const meal of dayMeals) {
      if (meal?.mealType) set.add(meal.mealType);
    }
    return set;
  }, [dayMeals]);

  const activeMealLogs = useMemo(
    () => dayMeals.filter((meal) => meal?.mealType === activeMealType),
    [dayMeals, activeMealType]
  );

  const activeLoggedItems = useMemo(() => {
    const items = [];
    for (const meal of activeMealLogs) {
      if (Array.isArray(meal?.items)) {
        for (const item of meal.items) {
          items.push({ ...item, _mealId: meal.id });
        }
      }
    }
    return items;
  }, [activeMealLogs]);

  const latestActiveMeal = activeMealLogs.length > 0 ? activeMealLogs[activeMealLogs.length - 1] : null;
  const activeLoggedTotals = useMemo(
    () => calculateMealTotals(activeLoggedItems),
    [activeLoggedItems]
  );

  const plannedItems = useMemo(
    () => (Array.isArray(activePlan?.meals?.[activeMealType]) ? activePlan.meals[activeMealType] : []),
    [activePlan, activeMealType]
  );

  const plannedTotals = useMemo(() => {
    const fromPlan = activePlan?.mealTotals?.[activeMealType];
    if (fromPlan && (typeof fromPlan.kcal === "number" || typeof fromPlan.protein === "number")) {
      return {
        kcal: Math.round(Number(fromPlan.kcal) || 0),
        protein: Math.round(Number(fromPlan.protein) || 0)
      };
    }
    return sumPlannedMealTotals(plannedItems);
  }, [activePlan, activeMealType, plannedItems]);

  const menuDishesForSlot = useMemo(
    () => normalizeMenuDishes(menuDay?.meals?.[activeMealType]),
    [menuDay, activeMealType]
  );

  const otherMenuDishes = useMemo(() => {
    if (menuDishesForSlot.length === 0) return [];
    const plannedLower = new Set(plannedItems.map((item) => getEntryDishName(item).toLowerCase()));
    return menuDishesForSlot.filter((dish) => !plannedLower.has(dish.toLowerCase()));
  }, [menuDishesForSlot, plannedItems]);

  const thaliDisplayItems = useMemo(() => {
    if (activeLoggedItems.length > 0) return activeLoggedItems;
    if (plannedItems.length > 0) return plannedItems;
    return menuDishesForSlot.map((dish) => ({ item: dish, count: 1 }));
  }, [activeLoggedItems, plannedItems, menuDishesForSlot]);

  const dateLabel = formatDayKey(selectedDayKey || todayKey);
  const isTomorrow = Boolean(tomorrowKey && selectedDayKey === tomorrowKey);

  const barPlaceholder =
    overlayMode === "voice-logged" ? "Change something?" : "Say or type anything";

  const renderCommandDock = () => (
    <>
      {commandError && (
        <div className="phv-command-error-wrap">
          <div className="phv-command-error" role="alert">
            <span className="phv-command-error-dot" aria-hidden="true" />
            <span className="phv-command-error-text">{commandError}</span>
            {onDismissCommandError && (
              <button
                type="button"
                className="phv-icon-btn"
                aria-label="Dismiss error"
                onClick={onDismissCommandError}
              >
                <CloseIcon size={16} />
              </button>
            )}
          </div>
        </div>
      )}
      <ConversationalBar
        placeholder={barPlaceholder}
        disabled={isCommandBusy}
        isBusy={isCommandBusy}
        busyLabel={commandBusyLabel}
        onSubmitText={onSubmitCommandText}
        onSubmitAudio={onSubmitCommandAudio}
        onPickPhotoFile={onPickPhotoFile}
        cameraInputMode={Boolean(onPickPhotoFile)}
        showDisclaimer
      />
    </>
  );

  // Screen 2: Photo meal logged
  if (overlayMode === "photo-logged" && overlayData?.meal) {
    const meal = overlayData.meal;
    const mealItems = Array.isArray(meal.items) ? meal.items : [];
    const totals = calculateMealTotals(mealItems);
    const mealLabel = getMealLabel(meal.mealType || activeMealType);
    const reactionText =
      overlayData.reactionText ||
      `${formatNumber(totals.protein)} g protein, ${formatNumber(totals.kcal)} kcal.`;

    return (
      <div className="phv-root">
        <div className="phv-photo-hero">
          <AnnotatedMealPhoto
            photoUrl={overlayData.photoUrl}
            items={mealItems}
            onSelectItem={() => onOpenMealEditor?.(meal.id)}
          />
        </div>

        <div className="phv-overlay-body">
          <div className="phv-overlay-head">
            <h1 className="phv-overlay-heading-lg">{mealLabel} logged</h1>
            {onUndoOverlay && (
              <button
                type="button"
                className="phv-link-undo"
                onClick={onUndoOverlay}
              >
                Undo
              </button>
            )}
          </div>

          <p className="phv-summary-line num">{reactionText}</p>

          <ul className="phv-dish-list" aria-label="Logged dishes">
            {mealItems.map((item, idx) => {
              const name = capitalizeFoodName(getEntryDishName(item));
              const portion = safePortionText(item);
              const isUnsure = item?.confidence === "low";
              return (
                <li key={item?.id || `${name}-${idx}`} className="phv-dish-row-wrap">
                  <button
                    type="button"
                    className="phv-dish-row phv-dish-row-btn"
                    onClick={() => onOpenMealEditor?.(meal.id)}
                  >
                    <span className="phv-dish-name-cell">
                      <span className="phv-dish-name">{name}</span>
                      {isUnsure && <span className="phv-unsure-inline">not sure</span>}
                    </span>
                    <span className="phv-dish-portion num">{portion}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {renderCommandDock()}
      </div>
    );
  }

  // Screen 3: Meal logged + Next Best Bite
  if (overlayMode === "next-bite" && overlayData?.meal && overlayData?.suggestion) {
    const meal = overlayData.meal;
    const suggestion = overlayData.suggestion;
    const mealItems = Array.isArray(meal.items) ? meal.items : [];
    const mealLabel = getMealLabel(meal.mealType || activeMealType);
    const suggestionDish = capitalizeFoodName(getEntryDishName(suggestion));
    const thaliItems = [
      ...mealItems,
      {
        item: suggestionDish,
        count: suggestion.count || 2,
        grams: suggestion.grams
      }
    ];
    const shortDish = getShortDishName(suggestionDish);
    const reasonText =
      suggestion.reasonText ||
      suggestion.proteinGainText ||
      "Adding this boosts your protein.";

    return (
      <div className="phv-root phv-overlay-screen">
        <div className="phv-overlay-head">
          <h1 className="phv-overlay-heading-sm">{mealLabel} logged</h1>
          {onUndoOverlay && (
            <button type="button" className="phv-link-undo" onClick={onUndoOverlay}>
              Undo
            </button>
          )}
        </div>

        <div className="phv-thali-stage">
          <SteelThali items={thaliItems} highlightedDishName={suggestionDish} />
        </div>

        <ul className="phv-dish-list" aria-label="Logged dishes and suggestion">
          {mealItems.map((item, idx) => (
            <li key={item?.id || `logged-${idx}`} className="phv-dish-row">
              <span className="phv-dish-name">{capitalizeFoodName(getEntryDishName(item))}</span>
              <span className="phv-dish-portion num">{safePortionText(item)}</span>
            </li>
          ))}
          <li className="phv-dish-row phv-dish-row-suggested">
            <span className="phv-yellow-mark">{suggestionDish}</span>
            <span className="phv-dish-portion num">{suggestion.qtyLabel || "take 2"}</span>
          </li>
        </ul>

        <p className="phv-summary-line num">{reasonText}</p>

        <div className="phv-action-pair">
          <button
            type="button"
            className="phv-btn-black"
            onClick={() => onAcceptNextBite?.(suggestion)}
          >
            I took the {shortDish}
          </button>
          <button
            type="button"
            className="phv-btn-soft"
            onClick={onRejectNextBite || onDismissOverlay}
          >
            Not today
          </button>
        </div>

        {renderCommandDock()}
      </div>
    );
  }

  // Screen 4: Voice / Text logged
  if (overlayMode === "voice-logged" && overlayData?.meal) {
    const meal = overlayData.meal;
    const mealItems = Array.isArray(meal.items) ? meal.items : [];
    const totals = calculateMealTotals(mealItems);
    const mealLabel = getMealLabel(meal.mealType || activeMealType);

    return (
      <div className="phv-root phv-overlay-screen">
        <div className="phv-quote-row">
          <p className="phv-quote-text">
            {overlayData.transcript ? `“${overlayData.transcript}”` : ""}
          </p>
          {onDismissOverlay && (
            <button
              type="button"
              className="phv-icon-btn"
              aria-label="Close"
              onClick={onDismissOverlay}
            >
              <CloseIcon size={20} />
            </button>
          )}
        </div>

        <div className="phv-thali-stage">
          <SteelThali items={mealItems} />
        </div>

        <h1 className="phv-overlay-heading-lg">{mealLabel} logged</h1>

        <ul className="phv-dish-list" aria-label="Logged dishes">
          {mealItems.map((item, idx) => (
            <li key={item?.id || `voice-${idx}`} className="phv-dish-row-wrap">
              <button
                type="button"
                className="phv-dish-row phv-dish-row-btn"
                onClick={() => onOpenMealEditor?.(meal.id)}
              >
                <span className="phv-dish-name">{capitalizeFoodName(getEntryDishName(item))}</span>
                <span className="phv-dish-portion num">{safePortionText(item)}</span>
              </button>
            </li>
          ))}
        </ul>

        <p className="phv-summary-line num">
          {formatNumber(totals.kcal)} kcal and {formatNumber(totals.protein)} g protein.
        </p>

        <div className="phv-action-pair">
          <button type="button" className="phv-btn-black" onClick={onDismissOverlay}>
            Good
          </button>
          <button type="button" className="phv-btn-soft" onClick={onUndoOverlay}>
            Undo
          </button>
        </div>

        {renderCommandDock()}
      </div>
    );
  }

  // Screen 5: Swap confirmation
  if (overlayMode === "swap-confirm" && overlayData?.swap) {
    const swap = overlayData.swap;
    const oldDish = capitalizeFoodName(getEntryDishName(swap.oldItem));
    const newDish = capitalizeFoodName(getEntryDishName(swap.newItem));
    const previewItems = buildSwapPreviewItems(swap, activePlan, activeMealType);
    const dayText = swap.dayLabel || formatDayKey(swap.dayKey || selectedDayKey);
    const mealLower = String(swap.mealType || activeMealType).toLowerCase();
    const deltaText = buildSwapDeltaText(swap);

    return (
      <div className="phv-root phv-overlay-screen">
        <div className="phv-quote-row">
          <p className="phv-quote-text">
            {overlayData.transcript ? `“${overlayData.transcript}”` : ""}
          </p>
          {onDismissOverlay && (
            <button
              type="button"
              className="phv-icon-btn"
              aria-label="Close"
              onClick={onDismissOverlay}
            >
              <CloseIcon size={20} />
            </button>
          )}
        </div>

        <div className="phv-thali-stage">
          <SteelThali items={previewItems} highlightedDishName={newDish} />
        </div>

        <h1 className="phv-overlay-heading-lg">
          Change {dayText} {mealLower}?
        </h1>

        <div className="phv-swap-line">
          <span className="phv-swap-old">{oldDish}</span>
          <span className="phv-swap-arrow" aria-hidden="true">→</span>
          <span className="phv-yellow-mark">{newDish}</span>
        </div>

        <p className="phv-summary-line num">{deltaText}</p>

        <div className="phv-action-pair">
          <button
            type="button"
            className="phv-btn-black"
            onClick={() => onConfirmSwap?.(swap)}
          >
            Change it
          </button>
          <button type="button" className="phv-btn-soft" onClick={onDismissOverlay}>
            Leave it
          </button>
        </div>

        {renderCommandDock()}
      </div>
    );
  }

  // Screen 6: Delete confirmation
  if (overlayMode === "delete-confirm" && overlayData?.meal) {
    const meal = overlayData.meal;
    const mealItems = Array.isArray(meal.items) ? meal.items : [];
    const totals = calculateMealTotals(mealItems);
    const mealLabelLower = getMealLabel(meal.mealType || activeMealType).toLowerCase();

    return (
      <div className="phv-root phv-overlay-screen">
        <div className="phv-quote-row">
          <p className="phv-quote-text">
            {overlayData.transcript ? `“${overlayData.transcript}”` : ""}
          </p>
          {onDismissOverlay && (
            <button
              type="button"
              className="phv-icon-btn"
              aria-label="Close"
              onClick={onDismissOverlay}
            >
              <CloseIcon size={20} />
            </button>
          )}
        </div>

        <h1 className="phv-overlay-heading-lg phv-delete-heading">
          Delete this {mealLabelLower}?
        </h1>

        <ul className="phv-dish-list" aria-label="Dishes to delete">
          {mealItems.map((item, idx) => (
            <li key={item?.id || `del-${idx}`} className="phv-dish-row">
              <span className="phv-dish-name">{capitalizeFoodName(getEntryDishName(item))}</span>
              <span className="phv-dish-portion num">{safePortionText(item)}</span>
            </li>
          ))}
        </ul>

        <p className="phv-summary-line num">
          Logged at {formatMealTime(meal.timestamp)}, {formatNumber(totals.kcal)} kcal. Your{" "}
          {mealLabelLower} plan will be worked out again.
        </p>

        <div className="phv-action-pair">
          <button
            type="button"
            className="phv-btn-danger"
            onClick={() => onConfirmDelete?.(meal)}
          >
            Delete {mealLabelLower}
          </button>
          <button type="button" className="phv-btn-soft" onClick={onDismissOverlay}>
            Keep it
          </button>
        </div>

        {renderCommandDock()}
      </div>
    );
  }

  // Screen 1: Main Meal View
  return (
    <div className="phv-root">
      <header className="phv-top-bar">
        <span className="phv-date-label">
          {dateLabel}
          {isTomorrow && <span className="phv-date-tag"> · Tomorrow</span>}
        </span>
        <button
          type="button"
          className="phv-menu-btn"
          aria-label="Open menu"
          onClick={onOpenDrawer}
        >
          <HamburgerIcon size={22} />
        </button>
      </header>

      <nav className="phv-slot-strip" aria-label="Meals">
        {MEAL_TYPES.map((type) => {
          const isActive = type === activeMealType;
          const isLogged = loggedSlotSet.has(type);
          return (
            <button
              key={type}
              type="button"
              className={`phv-slot-btn${isActive ? " is-active" : ""}`}
              aria-current={isActive ? "true" : undefined}
              onClick={() => onChangeMealType?.(type)}
            >
              <span>{getMealLabel(type)}</span>
              {isLogged && (
                <span className="phv-slot-check" aria-label="logged">
                  <CheckIcon size={13} />
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {deviationBanner && (
        <div className="phv-deviation-banner" role="status">
          <span className="phv-deviation-text">{deviationBanner.message}</span>
          <div className="phv-deviation-actions">
            {deviationBanner.onAdjust && (
              <button
                type="button"
                className="phv-deviation-btn is-primary"
                onClick={deviationBanner.onAdjust}
              >
                Adjust
              </button>
            )}
            {deviationBanner.canUndo && deviationBanner.onUndo && (
              <button
                type="button"
                className="phv-deviation-btn"
                onClick={deviationBanner.onUndo}
              >
                Undo
              </button>
            )}
            {deviationBanner.onDismiss && (
              <button
                type="button"
                className="phv-deviation-btn"
                aria-label="Dismiss adjustment"
                onClick={deviationBanner.onDismiss}
              >
                Dismiss
              </button>
            )}
          </div>
        </div>
      )}

      {(hasMenu || activeLoggedItems.length > 0 || plannedItems.length > 0) && (
        <div className="phv-thali-stage">
          <SteelThali items={thaliDisplayItems} />
        </div>
      )}

      {activeMealLogs.length > 0 ? (
        <section className="phv-meal-section" aria-label={`Logged ${getMealLabel(activeMealType)}`}>
          <ul className="phv-dish-list">
            {activeLoggedItems.map((item, idx) => (
              <li key={item?.id || `active-log-${idx}`} className="phv-dish-row-wrap">
                <button
                  type="button"
                  className="phv-dish-row phv-dish-row-btn"
                  onClick={() => onOpenMealEditor?.(item._mealId || latestActiveMeal?.id)}
                >
                  <span className="phv-dish-name-cell">
                    <span className="phv-dish-name">{capitalizeFoodName(getEntryDishName(item))}</span>
                    {item?.confidence === "low" && (
                      <span className="phv-unsure-inline">not sure</span>
                    )}
                  </span>
                  <span className="phv-dish-portion num">{safePortionText(item)}</span>
                </button>
              </li>
            ))}
          </ul>

          <p className="phv-summary-line num">
            {formatNumber(activeLoggedTotals.kcal)} kcal and {formatNumber(activeLoggedTotals.protein)}{" "}
            g protein.
          </p>

          <div className="phv-quiet-actions">
            {latestActiveMeal && onOpenMealEditor && (
              <button
                type="button"
                className="phv-quiet-link"
                onClick={() => onOpenMealEditor(latestActiveMeal.id)}
              >
                Edit items
              </button>
            )}
            {onOpenQuickLog && (
              <button
                type="button"
                className="phv-quiet-link"
                onClick={onOpenQuickLog}
              >
                Log another
              </button>
            )}
          </div>
        </section>
      ) : plannedItems.length > 0 ? (
        <section className="phv-meal-section" aria-label={`Planned ${getMealLabel(activeMealType)}`}>
          <ul className="phv-dish-list">
            {plannedItems.map((item, idx) => (
              <li key={`${getEntryDishName(item)}-${idx}`} className="phv-dish-row">
                <span className="phv-yellow-mark">
                  {capitalizeFoodName(getEntryDishName(item))}
                </span>
                <span className="phv-dish-portion num">{safePortionText(item)}</span>
              </li>
            ))}
          </ul>

          {otherMenuDishes.length > 0 && (
            <p className="phv-also-menu">
              Also on the menu: {otherMenuDishes.join(", ")}
            </p>
          )}

          <p className="phv-summary-line num">
            {buildMealSummarySentence(plannedTotals, targets, dayTotals, hasTargets)}
          </p>

          {activePlan?.removedBecauseOfAllergies && (
            <p className="phv-allergy-note">
              Some dishes were left out for your allergies.
            </p>
          )}

          <button
            type="button"
            className="phv-btn-black phv-btn-full"
            onClick={() => onAtePlannedMeal?.(activeMealType, plannedItems)}
          >
            I ate this
          </button>
        </section>
      ) : !hasMenu ? (
        <section className="phv-empty-state" aria-label="Upload mess menu">
          <div className="phv-thali-stage phv-thali-stage-empty">
            <SteelThali items={[]} />
          </div>
          <h1 className="phv-empty-heading">What&apos;s your mess serving?</h1>
          <p className="phv-empty-sub">
            Add your weekly menu so we can plan every meal around your targets.
          </p>
          <button
            type="button"
            className="phv-btn-black phv-btn-full"
            onClick={onOpenMenuUpload}
          >
            Add mess menu
          </button>
        </section>
      ) : isGeneratingPlan ? (
        <section className="phv-generating-state" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <span className="phv-generating-text">Planning today&apos;s meals...</span>
        </section>
      ) : (
        <section className="phv-meal-section" aria-label={`${getMealLabel(activeMealType)} menu`}>
          {planError && (
            <p className="phv-plan-error" role="alert">
              {planError}
            </p>
          )}

          {menuDishesForSlot.length > 0 ? (
            <ul className="phv-dish-list">
              {menuDishesForSlot.map((dish, idx) => (
                <li key={`${dish}-${idx}`} className="phv-dish-row">
                  <span className="phv-dish-name">{dish}</span>
                  <span className="phv-dish-portion">On menu</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="phv-summary-line">
              No dishes listed for {getMealLabel(activeMealType).toLowerCase()} yet.
            </p>
          )}

          <div className="phv-fallback-actions">
            {onGeneratePlan && (
              <button
                type="button"
                className="phv-btn-black phv-btn-full"
                onClick={onGeneratePlan}
              >
                Build today&apos;s plan
              </button>
            )}
            {onOpenQuickLog && (
              <button
                type="button"
                className="phv-btn-soft phv-btn-full"
                onClick={onOpenQuickLog}
              >
                More ways to log
              </button>
            )}
          </div>
        </section>
      )}

      {renderCommandDock()}
    </div>
  );
}
