import React, { useEffect, useMemo, useRef, useState } from "react";
import { findDishSpec } from "../../../data/dishesTable.js";
import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import {
  formatNumber,
  formatNutritionSource,
  formatPacketMissingMacroNote,
  resolveItemMacros
} from "../lib/nutrition.js";
import { getPortionStepGrams, isAtMaxItemGrams } from "../lib/portions.js";
import {
  Button,
  ButtonRow,
  CloseIcon,
  Disclaimer,
  FirstTapButton,
  ScreenFrame,
  TopBar,
  blurActiveKeyboard
} from "../ui/index.js";
import {
  filterCatalogForPreferences,
  findCloseDishMatches,
  formatMealHeaderLabel,
  isFavouriteDuplicate,
  renameItemToCatalogEntry
} from "./checkLogLogic.js";
import {
  formatPhotoLikelyRangeText,
  formatPhotoPortion,
  normalizePhotoItemForDisplay,
  stepPhotoItemPortion
} from "./labelBoxes.js";
import "./photo.css";

const DEVANAGARI_RE = /[\u0900-\u097F]/;

function formatMacroReadout(item) {
  const resolved = resolveItemMacros(item);
  const parts = [];
  if (resolved.kcal !== null) {
    parts.push(formatNumberUnit(formatNumber(Math.round(resolved.kcal)), "kcal"));
  }
  if (resolved.protein !== null) {
    parts.push(`${formatNumberUnit(Math.round(resolved.protein), "g")} P`);
  }
  if (resolved.carbs !== null) {
    parts.push(`${formatNumberUnit(Math.round(resolved.carbs), "g")} C`);
  }
  if (resolved.fat !== null) {
    parts.push(`${formatNumberUnit(Math.round(resolved.fat), "g")} F`);
  }
  return parts.join(", ");
}

function pickInitialIndex(items, initialSelectedIndex) {
  if (
    typeof initialSelectedIndex === "number" &&
    initialSelectedIndex >= 0 &&
    initialSelectedIndex < items.length
  ) {
    return initialSelectedIndex;
  }
  if (items.length > 1) return 1;
  return items.length > 0 ? 0 : -1;
}

export function FixScreen({
  mealType,
  targetDayKey = "",
  todayKey = "",
  loggedMeal,
  menuDishes = [],
  allergies = [],
  dislikes = [],
  diet = "nonveg",
  favourites = [],
  isFavouriteSaved = false,
  initialSelectedIndex,
  canSaveFavourite = true,
  onBack,
  onUndoEdit,
  onDeleteMeal,
  onRemoveLastDish,
  onUpdateMeal,
  onRemoveItem,
  onSaveFavourite,
  onDone,
  onOpenAskForFix
}) {
  const items = Array.isArray(loggedMeal?.items) ? loggedMeal.items : [];
  const headingRef = useRef(null);
  const [selectedIndex, setSelectedIndex] = useState(() =>
    pickInitialIndex(items, initialSelectedIndex)
  );
  // Item 16: local edit undo stack reverses ONLY the dish edit, never deletes the whole meal
  const [editHistory, setEditHistory] = useState([]);
  const [confirmDeleteMeal, setConfirmDeleteMeal] = useState(false);
  const [renamingIndex, setRenamingIndex] = useState(null);
  const [renameQuery, setRenameQuery] = useState("");
  const [justSavedFav, setJustSavedFav] = useState(false);

  useEffect(() => {
    headingRef.current?.focus();
    setEditHistory([]);
    setConfirmDeleteMeal(false);
    setRenamingIndex(null);
    setRenameQuery("");
    setJustSavedFav(false);
  }, [loggedMeal?.id]);

  useEffect(() => {
    setSelectedIndex((prev) => {
      if (items.length === 0) return -1;
      if (
        typeof initialSelectedIndex === "number" &&
        initialSelectedIndex >= 0 &&
        initialSelectedIndex < items.length &&
        prev === -1
      ) {
        return initialSelectedIndex;
      }
      if (prev >= items.length) return items.length - 1;
      return prev;
    });
  }, [items.length, initialSelectedIndex]);

  useEffect(() => {
    if (
      typeof initialSelectedIndex === "number" &&
      initialSelectedIndex >= 0 &&
      initialSelectedIndex < items.length
    ) {
      setSelectedIndex(initialSelectedIndex);
    }
  }, [initialSelectedIndex, loggedMeal?.id]);

  const resolvedMealType = mealType || loggedMeal?.mealType;
  const mealLabel = formatMealHeaderLabel(resolvedMealType, targetDayKey, todayKey);
  const alreadySavedFavourite =
    Boolean(isFavouriteSaved) ||
    justSavedFav ||
    isFavouriteDuplicate(favourites, { mealType: resolvedMealType, items });

  const pushHistory = () => {
    setEditHistory((prev) => [...prev.slice(-19), items.map((it) => ({ ...it }))]);
  };

  const handleStep = (index, direction) => {
    const current = items[index];
    if (!current) return;
    pushHistory();
    const updatedItem = stepPhotoItemPortion(current, direction);
    const nextItems = items.map((entry, i) => (i === index ? updatedItem : entry));
    onUpdateMeal?.(loggedMeal?.id, nextItems);
  };

  const handleRemove = (index) => {
    // Item 17: removing the last dish deletes the meal cleanly with Undo
    if (items.length <= 1) {
      if (typeof onRemoveLastDish === "function") {
        onRemoveLastDish(loggedMeal?.id);
      } else if (typeof onUpdateMeal === "function") {
        onUpdateMeal(loggedMeal?.id, []);
      } else {
        onRemoveItem?.(loggedMeal?.id, index);
      }
      setSelectedIndex(-1);
      return;
    }
    pushHistory();
    onRemoveItem?.(loggedMeal?.id, index);
    setSelectedIndex((prev) => {
      const remaining = items.length - 1;
      if (remaining <= 0) return -1;
      if (prev >= remaining) return remaining - 1;
      return prev;
    });
  };

  const handleUndoEdit = () => {
    if (editHistory.length > 0) {
      const previous = editHistory[editHistory.length - 1];
      setEditHistory((prev) => prev.slice(0, -1));
      onUpdateMeal?.(loggedMeal?.id, previous);
      return;
    }
    onUndoEdit?.();
  };

  const handleToggleRename = (index) => {
    if (renamingIndex === index) {
      setRenamingIndex(null);
      setRenameQuery("");
      return;
    }
    setRenamingIndex(index);
    setRenameQuery("");
  };

  const handlePickRenameMatch = (index, catalogEntry) => {
    const current = items[index];
    if (!current) return;
    pushHistory();
    const updated = renameItemToCatalogEntry(current, catalogEntry);
    const nextItems = items.map((entry, i) => (i === index ? updated : entry));
    onUpdateMeal?.(loggedMeal?.id, nextItems);
    setRenamingIndex(null);
    setRenameQuery("");
  };

  const handlePickCustomRename = (index, customText) => {
    const trimmed = String(customText || "").trim();
    const current = items[index];
    if (!current || !trimmed) return;
    pushHistory();
    const updated = renameItemToCatalogEntry(current, {
      dish: trimmed,
      spec: findDishSpec(trimmed)
    });
    const nextItems = items.map((entry, i) => (i === index ? updated : entry));
    onUpdateMeal?.(loggedMeal?.id, nextItems);
    setRenamingIndex(null);
    setRenameQuery("");
  };

  const handleSaveFav = () => {
    if (alreadySavedFavourite) return;
    setJustSavedFav(true);
    onSaveFavourite?.(loggedMeal);
  };

  const renameMatches = useMemo(() => {
    if (renamingIndex === null || !items[renamingIndex]) return [];
    const targetName =
      items[renamingIndex].item ||
      items[renamingIndex].dish ||
      items[renamingIndex].name ||
      "";
    const matches = findCloseDishMatches(targetName, menuDishes, {
      query: renameQuery,
      limit: 6
    });
    return filterCatalogForPreferences(matches, {
      allergies,
      dislikes,
      diet,
      includeAllergens: Boolean(renameQuery.trim())
    });
  }, [renamingIndex, items, menuDishes, renameQuery, allergies, dislikes, diet]);

  const trimmedRenameQuery = renameQuery.trim();
  const showCustomRenameOption =
    Boolean(trimmedRenameQuery) &&
    !renameMatches.some(
      (m) => m.dish.toLowerCase() === trimmedRenameQuery.toLowerCase()
    );

  const lowConfidenceItem = items.find((entry) => entry?.confidence === "low");
  const hintDishRaw =
    lowConfidenceItem?.item ||
    items[selectedIndex]?.item ||
    items[0]?.item ||
    "mixed veg";
  const hintDishFormatted = formatDishName(hintDishRaw) || "Mixed veg";
  const hintDishText = DEVANAGARI_RE.test(hintDishFormatted)
    ? hintDishFormatted
    : hintDishFormatted.toLowerCase();
  const hintText = `Wrong food? Say it: “that’s not ${hintDishText}, it’s baingan”.`;
  const canUndoEdit = editHistory.length > 0 || Boolean(onUndoEdit);

  return (
    <ScreenFrame>
      <TopBar
        onBack={onBack}
        left={
          <h1 ref={headingRef} tabIndex={-1} className="pc-photo-fix-title">
            {mealLabel}
          </h1>
        }
        right={
          canUndoEdit ? (
            <Button variant="text" onClick={handleUndoEdit}>
              Undo
            </Button>
          ) : null
        }
      />

      <div className="pc-photo-fix-body">
        <div className="pc-photo-fix-list">
          {items.map((item, idx) => {
            const normalizedItem = normalizePhotoItemForDisplay(item);
            const displayName =
              formatDishName(normalizedItem.item || normalizedItem.dish || normalizedItem.name || "Item") ||
              "Item";
            const portionLabel = formatPhotoPortion(normalizedItem);
            const isExpanded = idx === selectedIndex;
            const isRenaming = renamingIndex === idx;

            if (isExpanded) {
              const canStep =
                typeof normalizedItem.grams === "number" &&
                getPortionStepGrams(normalizedItem) > 0;
              const readout = formatMacroReadout(normalizedItem);
              const packetMissingNote = formatPacketMissingMacroNote(normalizedItem);
              const rangeNote = formatPhotoLikelyRangeText(
                normalizedItem,
                formatNutritionSource(normalizedItem?.nutritionSource)
              );

              return (
                <div
                  key={normalizedItem.id || `${displayName}-${idx}`}
                  className="pc-photo-fix-card"
                >
                  <div className="pc-photo-fix-card-head">
                    <button
                      type="button"
                      className="pc-photo-fix-card-name-btn"
                      aria-expanded={isRenaming}
                      onClick={() => handleToggleRename(idx)}
                    >
                      <span className="pc-photo-fix-card-name">{displayName}</span>
                    </button>
                    {readout && (
                      <span className="pc-photo-fix-card-meta">{readout}</span>
                    )}
                  </div>

                  {isRenaming ? (
                    <div className="pc-check-inline-panel" role="region" aria-label={`Rename ${displayName}`}>
                      <form
                        className="pc-check-panel-search-row"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!trimmedRenameQuery) return;
                          blurActiveKeyboard();
                          if (renameMatches.length > 0 && !showCustomRenameOption) {
                            handlePickRenameMatch(idx, renameMatches[0]);
                          } else if (showCustomRenameOption) {
                            handlePickCustomRename(idx, trimmedRenameQuery);
                          } else if (renameMatches.length > 0) {
                            handlePickRenameMatch(idx, renameMatches[0]);
                          }
                        }}
                      >
                        <input
                          type="search"
                          enterKeyHint="send"
                          className="pc-check-search-input"
                          value={renameQuery}
                          onChange={(e) => setRenameQuery(e.target.value)}
                          placeholder="Rename dish"
                          aria-label="Search dish to rename"
                          autoFocus
                        />
                        <FirstTapButton
                          type="button"
                          className="pc-check-panel-close"
                          aria-label="Close dish picker"
                          onClick={() => {
                            setRenamingIndex(null);
                            setRenameQuery("");
                          }}
                        >
                          <CloseIcon size={18} />
                        </FirstTapButton>
                      </form>
                      <div className="pc-check-match-list">
                        {renameMatches.map((entry) => (
                          <FirstTapButton
                            key={entry.key}
                            type="button"
                            className="pc-check-match-row"
                            onClick={() => handlePickRenameMatch(idx, entry)}
                          >
                            <span className="pc-check-match-name">{entry.displayName}</span>
                            {entry.fromMenu ? (
                              <span className="pc-check-match-tag">On menu</span>
                            ) : null}
                          </FirstTapButton>
                        ))}
                        {showCustomRenameOption ? (
                          <FirstTapButton
                            type="button"
                            className="pc-check-match-row pc-check-match-row--custom"
                            onClick={() => handlePickCustomRename(idx, trimmedRenameQuery)}
                          >
                            <span className="pc-check-match-name">
                              Use “{trimmedRenameQuery}”
                            </span>
                          </FirstTapButton>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  <div className="pc-photo-fix-stepper">
                    <button
                      type="button"
                      className="pc-photo-fix-step-btn"
                      aria-label="Less"
                      disabled={!canStep || normalizedItem.grams <= 0}
                      onClick={() => handleStep(idx, -1)}
                    >
                      −
                    </button>
                    <span className="pc-photo-fix-step-value">{portionLabel}</span>
                    <button
                      type="button"
                      className="pc-photo-fix-step-btn"
                      aria-label="More"
                      disabled={!canStep || isAtMaxItemGrams(normalizedItem)}
                      onClick={() => handleStep(idx, 1)}
                    >
                      +
                    </button>
                  </div>

                  <div className="pc-photo-fix-card-foot">
                    <span>
                      {packetMissingNote ? `${rangeNote} · ${packetMissingNote}` : rangeNote}
                    </span>
                    <button
                      type="button"
                      className="pc-photo-fix-remove"
                      onClick={() => handleRemove(idx)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <button
                key={normalizedItem.id || `${displayName}-${idx}`}
                type="button"
                className="pc-photo-fix-row"
                onClick={() => setSelectedIndex(idx)}
              >
                <span className="pc-photo-fix-row-name">{displayName}</span>
                <span className="pc-photo-fix-row-portion">{portionLabel}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="pc-photo-fix-hint"
          onClick={() =>
            onOpenAskForFix?.(`that's not ${hintDishText}, it's `)
          }
        >
          {hintText}
        </button>

        {onDeleteMeal ? (
          confirmDeleteMeal ? (
            <div className="pc-photo-delete-confirm" role="alertdialog" aria-label="Delete this meal?">
              <span className="pc-photo-delete-prompt">Delete this meal?</span>
              <div className="pc-photo-delete-actions">
                <Button
                  variant="danger"
                  onClick={() => {
                    setConfirmDeleteMeal(false);
                    onDeleteMeal(loggedMeal?.id);
                  }}
                >
                  Delete
                </Button>
                <Button variant="secondary" onClick={() => setConfirmDeleteMeal(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="pc-photo-fix-remove pc-photo-delete-trigger"
              onClick={() => setConfirmDeleteMeal(true)}
            >
              Delete meal
            </button>
          )
        ) : null}

        <div className="pc-spacer" />

        <ButtonRow>
          <Button variant="primary" onClick={onDone}>
            Done
          </Button>
          {canSaveFavourite && (
            <Button
              variant="secondary"
              disabled={alreadySavedFavourite}
              onClick={handleSaveFav}
            >
              {alreadySavedFavourite ? "Saved" : "Save favourite"}
            </Button>
          )}
        </ButtonRow>
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
