import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { findDishSpec } from "../../../data/dishesTable.js";
import { formatDishName } from "../lib/dishFormat.js";
import { calculateMealTotals } from "../lib/nutrition.js";
import { isAtMaxItemGrams } from "../lib/portions.js";
import { generateUuidV4 } from "../lib/uuid.js";
import {
  BackIcon,
  Button,
  ButtonRow,
  CloseIcon,
  CommandBar,
  Disclaimer,
  FirstTapButton,
  ScreenFrame,
  Sentence,
  blurActiveKeyboard
} from "../ui/index.js";
import {
  MEAL_TYPE_OPTIONS,
  buildCheckLogSummary,
  createItemFromCatalogEntry,
  filterCatalogForPreferences,
  findCloseDishMatches,
  formatCheckLogPortion,
  formatLogButtonLabel,
  formatMealHeaderLabel,
  formatRemovedNotice,
  formatSecondaryButtonLabel,
  getAllergenAddWarning,
  getMealMenuDishesForSlot,
  isFavouriteDuplicate,
  renameItemToCatalogEntry,
  resolveUnknownDishAddition,
  restoreRemovedItem,
  sanitizeCheckLogItems,
  searchDishes,
  stepCheckLogItem
} from "./checkLogLogic.js";
import {
  PHOTO_OBJECT_POSITION,
  formatMealTypeLabel,
  formatPhotoLabelText,
  layoutPhotoLabels,
  normalizePhotoItemForDisplay,
  resolvePhotoPortionType
} from "./labelBoxes.js";
import "./photo.css";

const DEFAULT_HERO_SIZE = { width: 390, height: 220 };

export function CheckLogScreen({
  mode = "draft",
  source = "photo",
  mealType = "dinner",
  targetDayKey = "",
  todayKey = "",
  photoUrl = "",
  items = [],
  loggedMeal = null,
  menuDishes = [],
  currentMealMenuDishes = [],
  menuDay = null,
  allergies = [],
  dislikes = [],
  diet = "nonveg",
  favourites = [],
  isFavouriteSaved = false,
  canSaveFavourite = true,
  dayTotals = { kcal: 0, protein: 0 },
  targets = null,
  deviceId = "",
  isOffline = false,
  onChangeDraft,
  onChangeMealType,
  onSaveFavourite,
  onUndoEdit,
  onDeleteMeal,
  onRemoveLastDish,
  onSubmit,
  onSecondary,
  onBack,
  onSubmitCommand,
  isCommandBusy = false,
  commandNotice = ""
}) {
  const headingRef = useRef(null);
  const heroRef = useRef(null);
  const imgRef = useRef(null);
  const labelRefs = useRef(new Map());
  const addAbortRef = useRef(null);

  const [draftMealType, setDraftMealType] = useState(mealType || "dinner");
  const [draftItems, setDraftItems] = useState(() =>
    Array.isArray(items) ? items.map(normalizePhotoItemForDisplay) : []
  );
  const [mealPickerOpen, setMealPickerOpen] = useState(false);
  const [renamingIndex, setRenamingIndex] = useState(null);
  const [renameQuery, setRenameQuery] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [isResolvingAdd, setIsResolvingAdd] = useState(false);
  const [removedUndo, setRemovedUndo] = useState(null);
  const [editHistory, setEditHistory] = useState([]);
  const [confirmDeleteMeal, setConfirmDeleteMeal] = useState(false);
  const [pendingAllergenAdd, setPendingAllergenAdd] = useState(null);
  const [justSavedFav, setJustSavedFav] = useState(false);
  const [barDraft, setBarDraft] = useState("");

  const [containerSize, setContainerSize] = useState(DEFAULT_HERO_SIZE);
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [measuredSizes, setMeasuredSizes] = useState({});

  useEffect(() => {
    setDraftMealType(mealType || "dinner");
  }, [mealType]);

  useEffect(() => {
    setDraftItems(Array.isArray(items) ? items.map(normalizePhotoItemForDisplay) : []);
    setEditHistory([]);
    setConfirmDeleteMeal(false);
    setPendingAllergenAdd(null);
    setJustSavedFav(false);
  }, [items]);

  useEffect(() => {
    return () => {
      addAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const el = heroRef.current;
    if (!el || !photoUrl) return undefined;
    const readSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize((prev) =>
          Math.abs(prev.width - rect.width) >= 1 || Math.abs(prev.height - rect.height) >= 1
            ? { width: rect.width, height: rect.height }
            : prev
        );
      }
    };
    readSize();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(readSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [photoUrl]);

  useEffect(() => {
    const img = imgRef.current;
    if (photoUrl && img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
    } else {
      setNaturalSize({ width: 0, height: 0 });
    }
  }, [photoUrl]);

  const placedLabels = useMemo(() => {
    if (!photoUrl) return [];
    return layoutPhotoLabels(draftItems, {
      containerWidth: containerSize.width,
      containerHeight: containerSize.height,
      naturalWidth: naturalSize.width,
      naturalHeight: naturalSize.height,
      objectPosition: PHOTO_OBJECT_POSITION,
      getLabelText: (item) => {
        const isCountable = resolvePhotoPortionType(item) === "countable";
        return formatPhotoLabelText(item, { showCount: true, isCountable });
      },
      measureLabel: (item, text, idx) => {
        const baseKey = item.id || `${item.item || item.name || "dish"}-${idx}`;
        return measuredSizes[baseKey] || null;
      }
    });
  }, [photoUrl, draftItems, containerSize, naturalSize, measuredSizes]);

  useLayoutEffect(() => {
    if (placedLabels.length === 0) return;
    let changed = false;
    const next = {};
    for (let i = 0; i < placedLabels.length; i += 1) {
      const entry = placedLabels[i];
      const baseKey =
        entry.item.id || `${entry.item.item || entry.item.name || "dish"}-${entry.idx}`;
      const renderKey = `${baseKey}-${i}`;
      const el = labelRefs.current.get(renderKey);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      next[baseKey] = { width: Math.ceil(rect.width), height: Math.ceil(rect.height) };
      const prev = measuredSizes[baseKey];
      if (
        !prev ||
        Math.abs(prev.width - next[baseKey].width) >= 1 ||
        Math.abs(prev.height - next[baseKey].height) >= 1
      ) {
        changed = true;
      }
    }
    if (changed) {
      setMeasuredSizes(next);
    }
  }, [placedLabels, measuredSizes]);

  const emitDraftChange = (nextMealType, nextItems) => {
    onChangeDraft?.({
      mealType: nextMealType,
      items: nextItems
    });
  };

  const pushEditHistory = () => {
    setEditHistory((prev) => [...prev.slice(-19), draftItems.map((it) => ({ ...it }))]);
  };

  const handleSelectMealType = (nextType) => {
    setDraftMealType(nextType);
    setMealPickerOpen(false);
    onChangeMealType?.(nextType);
    emitDraftChange(nextType, draftItems);
  };

  const handleStep = (index, direction) => {
    pushEditHistory();
    const result = stepCheckLogItem(draftItems, index, direction);
    setDraftItems(result.items);
    if (result.removed) {
      setRemovedUndo(result.removed);
      if (renamingIndex === index) {
        setRenamingIndex(null);
        setRenameQuery("");
      } else if (renamingIndex !== null && renamingIndex > index) {
        setRenamingIndex(renamingIndex - 1);
      }
    }
    emitDraftChange(draftMealType, result.items);
  };

  const handleUndoRemove = () => {
    if (!removedUndo) return;
    const restored = restoreRemovedItem(draftItems, removedUndo);
    setDraftItems(restored);
    setRemovedUndo(null);
    emitDraftChange(draftMealType, restored);
  };

  const handleUndoEdit = () => {
    if (removedUndo) {
      handleUndoRemove();
      return;
    }
    if (editHistory.length > 0) {
      const previous = editHistory[editHistory.length - 1];
      setEditHistory((prev) => prev.slice(0, -1));
      setDraftItems(previous);
      emitDraftChange(draftMealType, previous);
      return;
    }
    onUndoEdit?.();
  };

  const handleToggleRename = (index) => {
    setAddOpen(false);
    setAddQuery("");
    setPendingAllergenAdd(null);
    if (renamingIndex === index) {
      setRenamingIndex(null);
      setRenameQuery("");
      return;
    }
    setRenamingIndex(index);
    setRenameQuery("");
  };

  const handlePickRenameMatch = (index, catalogEntry) => {
    const current = draftItems[index];
    if (!current) return;
    pushEditHistory();
    const updated = renameItemToCatalogEntry(current, catalogEntry);
    const nextItems = draftItems.map((it, i) => (i === index ? updated : it));
    setDraftItems(nextItems);
    setRenamingIndex(null);
    setRenameQuery("");
    emitDraftChange(draftMealType, nextItems);
  };

  const handlePickCustomRename = (index, customText) => {
    const trimmed = String(customText || "").trim();
    const current = draftItems[index];
    if (!current || !trimmed) return;
    pushEditHistory();
    const updated = renameItemToCatalogEntry(current, { dish: trimmed, spec: findDishSpec(trimmed) });
    const nextItems = draftItems.map((it, i) => (i === index ? updated : it));
    setDraftItems(nextItems);
    setRenamingIndex(null);
    setRenameQuery("");
    emitDraftChange(draftMealType, nextItems);
  };

  const handleOpenAdd = () => {
    setRenamingIndex(null);
    setRenameQuery("");
    setMealPickerOpen(false);
    setPendingAllergenAdd(null);
    setAddOpen((prev) => !prev);
    setAddQuery("");
  };

  const commitKnownAdd = (catalogEntry) => {
    pushEditHistory();
    const newItem = createItemFromCatalogEntry(catalogEntry, generateUuidV4());
    const nextItems = [...draftItems, newItem];
    setDraftItems(nextItems);
    setAddOpen(false);
    setAddQuery("");
    setPendingAllergenAdd(null);
    setRemovedUndo(null);
    emitDraftChange(draftMealType, nextItems);
  };

  const handlePickKnownAdd = (catalogEntry) => {
    const warning = getAllergenAddWarning(catalogEntry?.dish || catalogEntry?.displayName || "", allergies);
    if (warning.warn) {
      setPendingAllergenAdd({
        kind: "catalog",
        entry: catalogEntry,
        message: warning.message
      });
      return;
    }
    commitKnownAdd(catalogEntry);
  };

  const commitUnknownAdd = async (rawText) => {
    const trimmed = String(rawText || "").trim();
    if (!trimmed || isResolvingAdd) return;
    addAbortRef.current?.abort();
    const controller = new AbortController();
    addAbortRef.current = controller;
    setIsResolvingAdd(true);
    try {
      const result = await resolveUnknownDishAddition({
        text: trimmed,
        mealType: draftMealType,
        deviceId,
        isOffline,
        signal: controller.signal
      });
      if (controller.signal.aborted) return;
      if (result.items.length > 0) {
        pushEditHistory();
        const nextItems = [...draftItems, ...result.items];
        setDraftItems(nextItems);
        setAddOpen(false);
        setAddQuery("");
        setPendingAllergenAdd(null);
        setRemovedUndo(null);
        emitDraftChange(draftMealType, nextItems);
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        // Fallback already handled inside resolveUnknownDishAddition
      }
    } finally {
      if (addAbortRef.current === controller) {
        addAbortRef.current = null;
        setIsResolvingAdd(false);
      }
    }
  };

  const handleAddUnknown = async (rawText) => {
    const trimmed = String(rawText || "").trim();
    if (!trimmed || isResolvingAdd) return;
    const warning = getAllergenAddWarning(trimmed, allergies);
    if (warning.warn) {
      setPendingAllergenAdd({
        kind: "unknown",
        text: trimmed,
        message: warning.message
      });
      return;
    }
    await commitUnknownAdd(trimmed);
  };

  const handleConfirmAllergenAdd = async () => {
    if (!pendingAllergenAdd) return;
    const pending = pendingAllergenAdd;
    setPendingAllergenAdd(null);
    if (pending.kind === "catalog") {
      commitKnownAdd(pending.entry);
    } else {
      await commitUnknownAdd(pending.text);
    }
  };

  const handleSubmit = () => {
    const cleanItems = sanitizeCheckLogItems(draftItems);
    if (mode === "draft" && cleanItems.length === 0) return;
    // Item 17: removing the last dish in edit mode cleanly deletes the meal with Undo
    if (mode === "edit" && cleanItems.length === 0) {
      if (typeof onRemoveLastDish === "function") {
        onRemoveLastDish(loggedMeal?.id);
        return;
      }
      if (typeof onSubmit === "function") {
        onSubmit({ mealType: draftMealType, items: [] });
        return;
      }
    }
    onSubmit?.({
      mealType: draftMealType,
      items: cleanItems
    });
  };

  const mealTotals = useMemo(() => calculateMealTotals(draftItems), [draftItems]);
  const summaryText = useMemo(
    () =>
      buildCheckLogSummary({
        items: draftItems,
        mealTotals,
        dayTotals,
        targets,
        mode
      }),
    [draftItems, mealTotals, dayTotals, targets, mode]
  );

  const mealLabel = formatMealHeaderLabel(draftMealType, targetDayKey, todayKey);
  const primaryLabel = formatLogButtonLabel(draftMealType, mode);
  const secondaryLabel = formatSecondaryButtonLabel(source, mode);
  const primaryDisabled = mode === "draft" && sanitizeCheckLogItems(draftItems).length === 0;
  const canUndoEdit = Boolean(removedUndo) || editHistory.length > 0 || Boolean(onUndoEdit);
  const alreadySavedFav =
    Boolean(isFavouriteSaved) ||
    justSavedFav ||
    isFavouriteDuplicate(favourites, { mealType: draftMealType, items: draftItems });

  // Item 36: "+ Add an item" lists THIS meal's dishes first, never breakfast's for lunch/dinner
  const activeMealDishes = useMemo(() => {
    const fromMenuDay = getMealMenuDishesForSlot(menuDay, draftMealType, []);
    if (fromMenuDay.length > 0) return fromMenuDay;
    if (draftMealType === mealType && Array.isArray(currentMealMenuDishes) && currentMealMenuDishes.length > 0) {
      return currentMealMenuDishes;
    }
    return menuDishes;
  }, [menuDay, draftMealType, mealType, currentMealMenuDishes, menuDishes]);

  const filterPrefs = useMemo(
    () => ({ allergies, dislikes, diet, menuDay }),
    [allergies, dislikes, diet, menuDay]
  );

  const renameMatches = useMemo(() => {
    if (renamingIndex === null || !draftItems[renamingIndex]) return [];
    const targetName =
      draftItems[renamingIndex].item ||
      draftItems[renamingIndex].dish ||
      draftItems[renamingIndex].name ||
      "";
    const matches = findCloseDishMatches(targetName, activeMealDishes, {
      query: renameQuery,
      limit: 6
    });
    return filterCatalogForPreferences(matches, {
      ...filterPrefs,
      includeAllergens: Boolean(renameQuery.trim())
    });
  }, [renamingIndex, draftItems, activeMealDishes, renameQuery, filterPrefs]);

  const addMatches = useMemo(() => {
    if (!addOpen) return [];
    return searchDishes(addQuery, menuDishes, {
      currentMealDishes: activeMealDishes,
      limit: 8,
      preferences: filterPrefs
    });
  }, [addOpen, addQuery, menuDishes, activeMealDishes, filterPrefs]);

  const trimmedAddQuery = addQuery.trim();
  const showAddUnknownOption = Boolean(trimmedAddQuery) && !findDishSpec(trimmedAddQuery);
  const trimmedRenameQuery = renameQuery.trim();
  const showCustomRenameOption =
    Boolean(trimmedRenameQuery) &&
    !renameMatches.some(
      (m) => m.dish.toLowerCase() === trimmedRenameQuery.toLowerCase()
    );

  return (
    <ScreenFrame className="pc-check-screen" screenKey={`${mode}-${source}`}>
      {photoUrl ? (
        <div
          ref={heroRef}
          className="pc-photo-hero pc-photo-hero--result pc-check-hero"
        >
          <img
            ref={imgRef}
            src={photoUrl}
            alt="Your meal tray"
            className="pc-photo-hero-img"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
              }
            }}
          />
          {placedLabels.map((entry, placedIdx) => {
            const item = entry.item;
            const baseKey =
              item.id || `${item.item || item.name || "dish"}-${entry.idx}`;
            const renderKey = `${baseKey}-${placedIdx}`;
            const isUncertain = item.confidence === "low";
            const labelText = entry.labelText;

            return (
              <button
                key={renderKey}
                ref={(node) => {
                  if (node) labelRefs.current.set(renderKey, node);
                  else labelRefs.current.delete(renderKey);
                }}
                type="button"
                className={`pc-photo-label${isUncertain ? " pc-photo-label--low" : ""}`}
                style={{
                  left: `${entry.leftPx}px`,
                  top: `${entry.topPx}px`
                }}
                onClick={() => handleToggleRename(entry.idx)}
                aria-label={isUncertain ? `Check ${labelText}` : `Rename ${labelText}`}
              >
                <span className="pc-photo-label-text">{labelText}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="pc-check-header">
        {onBack ? (
          <button
            type="button"
            className="pc-topbar-back"
            aria-label="Back"
            onClick={onBack}
          >
            <BackIcon />
          </button>
        ) : null}
        <button
          type="button"
          className="pc-check-meal-trigger"
          aria-expanded={mealPickerOpen}
          aria-label={`Meal: ${mealLabel}. Tap to change meal`}
          onClick={() => setMealPickerOpen((prev) => !prev)}
        >
          <h1 ref={headingRef} tabIndex={-1} className="pc-check-heading">
            {mealLabel}
          </h1>
          <span className="pc-check-meal-caret" aria-hidden="true">
            {mealPickerOpen ? "▴" : "▾"}
          </span>
        </button>
        {canUndoEdit ? (
          <Button variant="text" className="pc-check-header-undo" onClick={handleUndoEdit}>
            Undo
          </Button>
        ) : null}
      </div>

      {mealPickerOpen ? (
        <div className="pc-check-meal-picker" role="group" aria-label="Choose meal">
          {MEAL_TYPE_OPTIONS.map((slot) => {
            const active = slot === draftMealType;
            return (
              <button
                key={slot}
                type="button"
                aria-pressed={active}
                className={`pc-check-meal-option${active ? " pc-check-meal-option--active" : ""}`}
                onClick={() => handleSelectMealType(slot)}
              >
                {formatMealTypeLabel(slot)}
              </button>
            );
          })}
        </div>
      ) : null}

      <Sentence size="lg" className="pc-check-summary">
        {summaryText}
      </Sentence>

      {removedUndo ? (
        <div className="pc-check-undo-bar" role="status" aria-live="polite">
          <span className="pc-check-undo-text">{formatRemovedNotice(removedUndo)}</span>
          <button
            type="button"
            className="pc-check-undo-btn"
            onClick={handleUndoRemove}
          >
            Undo
          </button>
        </div>
      ) : null}

      <div className="pc-check-list-scroll">
        <div className="pc-check-list">
          {draftItems.map((item, idx) => {
            const displayName =
              formatDishName(item.item || item.dish || item.name || "Item") || "Item";
            const portionText = formatCheckLogPortion(item);
            const isLow = item.confidence === "low";
            const isRenaming = renamingIndex === idx;
            const rowKey = item.id || `${displayName}-${idx}`;

            return (
              <div key={rowKey} className="pc-check-item-wrap">
                <div className="pc-check-row">
                  <button
                    type="button"
                    className="pc-check-row-name-btn"
                    aria-expanded={isRenaming}
                    onClick={() => handleToggleRename(idx)}
                  >
                    <span className="pc-check-row-name">
                      {displayName}
                      {isLow ? (
                        <>
                          {" "}
                          <span className="pc-photo-result-unsure">not sure</span>
                        </>
                      ) : null}
                    </span>
                  </button>

                  <div className="pc-check-stepper" role="group" aria-label={`${displayName} amount`}>
                    <button
                      type="button"
                      className="pc-check-step-btn"
                      aria-label={`Less ${displayName}`}
                      onClick={() => handleStep(idx, -1)}
                    >
                      −
                    </button>
                    <span className="pc-check-step-amount">{portionText}</span>
                    <button
                      type="button"
                      className="pc-check-step-btn"
                      aria-label={`More ${displayName}`}
                      disabled={isAtMaxItemGrams(item)}
                      onClick={() => handleStep(idx, 1)}
                    >
                      +
                    </button>
                  </div>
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
                        placeholder="Search dish"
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
                            <span className="pc-check-match-tag">
                              {formatMealTypeLabel(draftMealType)} menu
                            </span>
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
              </div>
            );
          })}
        </div>

        <div className="pc-check-add-wrap">
          <button
            type="button"
            className="pc-check-add-trigger"
            aria-expanded={addOpen}
            onClick={handleOpenAdd}
          >
            + Add an item
          </button>

          {addOpen ? (
            <div className="pc-check-inline-panel" role="region" aria-label="Add an item">
              <form
                className="pc-check-panel-search-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!trimmedAddQuery) return;
                  blurActiveKeyboard();
                  if (addMatches.length > 0 && !showAddUnknownOption) {
                    handlePickKnownAdd(addMatches[0]);
                  } else if (showAddUnknownOption) {
                    handleAddUnknown(trimmedAddQuery);
                  }
                }}
              >
                <input
                  type="search"
                  enterKeyHint="send"
                  className="pc-check-search-input"
                  value={addQuery}
                  onChange={(e) => setAddQuery(e.target.value)}
                  placeholder="Search dishes or menu"
                  aria-label="Search dishes to add"
                  autoFocus
                />
                <FirstTapButton
                  type="button"
                  className="pc-check-panel-close"
                  aria-label="Close add item search"
                  onClick={() => {
                    setAddOpen(false);
                    setAddQuery("");
                  }}
                >
                  <CloseIcon size={18} />
                </FirstTapButton>
              </form>
              <div className="pc-check-match-list">
                {addMatches.map((entry) => (
                  <FirstTapButton
                    key={entry.key}
                    type="button"
                    className="pc-check-match-row"
                    disabled={isResolvingAdd}
                    onClick={() => handlePickKnownAdd(entry)}
                  >
                    <span className="pc-check-match-name">{entry.displayName}</span>
                    {entry.fromMenu ? (
                      <span className="pc-check-match-tag">
                        {formatMealTypeLabel(draftMealType)} menu
                      </span>
                    ) : null}
                  </FirstTapButton>
                ))}
                {showAddUnknownOption ? (
                  <FirstTapButton
                    type="button"
                    className="pc-check-match-row pc-check-match-row--custom"
                    disabled={isResolvingAdd}
                    onClick={() => handleAddUnknown(trimmedAddQuery)}
                  >
                    <span className="pc-check-match-name">
                      {isResolvingAdd
                        ? `Adding ‘${trimmedAddQuery}’…`
                        : `Add ‘${trimmedAddQuery}’`}
                    </span>
                    <span className="pc-check-match-tag">
                      {isOffline ? "Offline" : "Gemini estimate"}
                    </span>
                  </FirstTapButton>
                ) : null}
              </div>

              {pendingAllergenAdd ? (
                <div className="pc-check-allergen-confirm" role="alertdialog" aria-label={pendingAllergenAdd.message}>
                  <span className="pc-check-allergen-msg">{pendingAllergenAdd.message}</span>
                  <div className="pc-check-allergen-actions">
                    <Button variant="danger" onClick={handleConfirmAllergenAdd}>
                      Add anyway
                    </Button>
                    <Button variant="secondary" onClick={() => setPendingAllergenAdd(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {mode === "edit" && onDeleteMeal ? (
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
      </div>

      <div className="pc-footer pc-check-footer">
        {onSubmitCommand ? (
          <>
            {commandNotice ? (
              <p className="pc-sentence pc-sentence--muted" role="status" aria-live="polite">
                {commandNotice}
              </p>
            ) : null}
            <CommandBar
              mode="input"
              value={barDraft}
              placeholder="Say or type anything"
              onChange={setBarDraft}
              onSubmit={(submitted) => {
                const clean = String(submitted !== undefined ? submitted : barDraft || "").trim();
                if (!clean || isCommandBusy || isResolvingAdd) return;
                setBarDraft("");
                onSubmitCommand({
                  text: clean,
                  mealType: draftMealType,
                  items: draftItems
                });
              }}
              busy={isCommandBusy}
              busyLabel="Working…"
              disabled={isCommandBusy || isResolvingAdd}
              disclaimer={false}
            />
          </>
        ) : null}
        {canSaveFavourite && onSaveFavourite && draftItems.length > 0 ? (
          <Button
            variant="secondary"
            disabled={alreadySavedFav || isResolvingAdd}
            onClick={() => {
              if (alreadySavedFav) return;
              setJustSavedFav(true);
              onSaveFavourite({
                ...(loggedMeal || null),
                mealType: draftMealType,
                items: sanitizeCheckLogItems(draftItems)
              });
            }}
          >
            {alreadySavedFav ? "Saved" : "Save favourite"}
          </Button>
        ) : null}
        <ButtonRow>
          <Button
            variant="primary"
            disabled={primaryDisabled || isResolvingAdd}
            onClick={handleSubmit}
          >
            {primaryLabel}
          </Button>
          <Button
            variant="secondary"
            disabled={isResolvingAdd}
            onClick={() => onSecondary?.()}
          >
            {secondaryLabel}
          </Button>
        </ButtonRow>
        <Disclaimer />
      </div>
    </ScreenFrame>
  );
}
