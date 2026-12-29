import React, { useEffect, useMemo, useRef, useState } from "react";
import { ALLERGY_BANNER_TEXT, getDishAllergenInfo, normalizeAllergies } from "../lib/allergens.js";
import { MEAL_LABELS, MEAL_TYPES } from "../lib/dayBoundary.js";
import { formatMenuDate, isMenuStale } from "../lib/dietFilter.js";
import { formatDishName } from "../lib/dishFormat.js";
import { normalizeMenuForStorage, uploadMenuLink } from "../lib/menuClient.js";
import {
  countMenuDishChanges,
  formatMenuChangesLabel,
  getDisplayHostFromUrl,
  MENU_LINK_ERROR_NO_MENU,
  MENU_LINK_ERROR_OPEN
} from "../lib/menuLink.js";
import { Button, ButtonRow, Disclaimer, PlusIcon, ScreenFrame, Sentence, TopBar, blurActiveKeyboard } from "../ui/index.js";
import {
  DISH_TYPE_OPTIONS,
  WEEKDAY_KEYS,
  WEEKDAY_SHORT_LABELS,
  addMenuDish,
  formatDishInSentenceList,
  getMenuDayEntry,
  pickInitialMenuDay,
  removeMenuDish,
  updateMenuDish
} from "./pagesHelpers.js";
import "./pages.css";

/**
 * MessMenuScreen — matches docs/storyboard/html/MessMenu.html & MessMenu.png exactly.
 * 7-day grid selector, inline sentence-cased dishes (Hindi untouched) with tap-to-edit/remove,
 * "+ Add dish" per meal, empty state, and bottom "Replace it" / "Canteen prices" buttons.
 */
export function MessMenuScreen({
  menu = null,
  allergies = [],
  deviceId = "",
  isOffline = false,
  uploadLinkFn = uploadMenuLink,
  onBack,
  onUpdateMenu,
  onUndoMenuRefresh,
  onReplaceMenu,
  onOpenCanteen,
  onPlanAgain,
  menuPlanNeedsRefresh = false,
  now
}) {
  const normalizedAllergies = useMemo(() => normalizeAllergies(allergies), [allergies]);
  const [selectedDay, setSelectedDay] = useState(() => pickInitialMenuDay(menu, now));
  const [editingDish, setEditingDish] = useState(null); // { mealType, id, dish, type }
  const [addingToMeal, setAddingToMeal] = useState(null); // { mealType, dish, type }
  const [confirmClear, setConfirmClear] = useState(false);
  const [isRefreshingLink, setIsRefreshingLink] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const [refreshNotice, setRefreshNotice] = useState(null); // { text, prevMenu, nextMenu }
  const refreshAbortRef = useRef(null);

  const hasMenu = Array.isArray(menu?.days) && menu.days.length > 0;
  const activeDayEntry = useMemo(() => getMenuDayEntry(menu, selectedDay), [menu, selectedDay]);
  const menuDayKeyToEdit = activeDayEntry?.day || selectedDay;
  const menuStale = isMenuStale(menu, now instanceof Date ? now.getTime() : now);
  const menuDateText = menu?.uploadedAt ? formatMenuDate(menu.uploadedAt) : "";
  const sourceUrl = typeof menu?.sourceUrl === "string" ? menu.sourceUrl.trim() : "";
  const sourceHost = sourceUrl
    ? menu?.sourceHost || getDisplayHostFromUrl(sourceUrl)
    : "";

  useEffect(() => {
    setEditingDish(null);
    setAddingToMeal(null);
  }, [selectedDay]);

  useEffect(() => {
    return () => {
      refreshAbortRef.current?.abort();
    };
  }, []);

  const handleRefreshFromLink = async () => {
    if (!sourceUrl || isRefreshingLink) return;
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;
    setIsRefreshingLink(true);
    setRefreshError("");
    setRefreshNotice(null);
    const prevMenu = menu;
    try {
      const apiResult = await uploadLinkFn({
        url: sourceUrl,
        deviceId,
        isOffline,
        signal: controller.signal
      });
      if (controller.signal.aborted) return;
      const nextMenu = normalizeMenuForStorage({
        ...apiResult,
        sourceUrl,
        sourceHost
      });
      if (!Array.isArray(nextMenu?.days) || nextMenu.days.length === 0) {
        setRefreshError(apiResult?.message || MENU_LINK_ERROR_NO_MENU);
        return;
      }
      const changedCount = countMenuDishChanges(prevMenu, nextMenu);
      onUpdateMenu?.(nextMenu, {
        action: "refresh-link",
        prevMenu,
        changedCount
      });
      setRefreshNotice({
        text: formatMenuChangesLabel(changedCount),
        prevMenu,
        nextMenu
      });
    } catch (err) {
      if (err?.name === "AbortError") return;
      setRefreshError(err?.message || MENU_LINK_ERROR_OPEN);
    } finally {
      if (refreshAbortRef.current === controller) {
        refreshAbortRef.current = null;
      }
      setIsRefreshingLink(false);
    }
  };

  const handleSaveDishEdit = (event) => {
    event.preventDefault();
    if (!editingDish || !menu) return;
    const cleanName = formatDishName(editingDish.dish).slice(0, 80);
    if (!cleanName) return;
    const nextMenu = updateMenuDish(
      menu,
      menuDayKeyToEdit,
      editingDish.mealType,
      editingDish.id,
      { dish: cleanName, type: editingDish.type }
    );
    onUpdateMenu?.(nextMenu, {
      action: "edit",
      dayKey: menuDayKeyToEdit,
      mealType: editingDish.mealType,
      dishId: editingDish.id,
      dish: cleanName,
      prevMenu: menu
    });
    blurActiveKeyboard();
    setEditingDish(null);
  };

  const handleRemoveDish = (mealType, dishId) => {
    if (!menu) return;
    const nextMenu = removeMenuDish(menu, menuDayKeyToEdit, mealType, dishId);
    onUpdateMenu?.(nextMenu, {
      action: "remove",
      dayKey: menuDayKeyToEdit,
      mealType,
      dishId,
      prevMenu: menu
    });
    blurActiveKeyboard();
    setEditingDish(null);
  };

  const handleAddDishSubmit = (event) => {
    event.preventDefault();
    if (!addingToMeal) return;
    const cleanName = formatDishName(addingToMeal.dish).slice(0, 80);
    if (!cleanName) return;
    const nextMenu = addMenuDish(menu, menuDayKeyToEdit, addingToMeal.mealType, {
      dish: cleanName,
      type: addingToMeal.type
    });
    onUpdateMenu?.(nextMenu, {
      action: "add",
      dayKey: menuDayKeyToEdit,
      mealType: addingToMeal.mealType,
      dish: cleanName,
      prevMenu: menu
    });
    blurActiveKeyboard();
    setAddingToMeal(null);
  };

  return (
    <ScreenFrame screenKey="menu">
      <TopBar onBack={onBack} backLabel="Back" title="Mess menu" />

      <div className="pc-body" style={{ gap: "20px" }}>
        {!hasMenu ? (
          <>
            <h1 className="pc-pages-heading-sm">No mess menu yet.</h1>
            <Sentence size="lg">
              Photograph the weekly menu on the notice board or upload a PDF to plan your meals.
            </Sentence>
            <div className="pc-spacer" />
          </>
        ) : (
          <>
            <h1 className="sr-only" data-screen-heading>Mess menu</h1>
            <div className="pc-menu-days" role="tablist" aria-label="Choose day of the week">
              {WEEKDAY_KEYS.map((dayKey) => (
                <button
                  key={dayKey}
                  type="button"
                  role="tab"
                  aria-selected={selectedDay === dayKey}
                  className="pc-menu-day-btn"
                  onClick={() => setSelectedDay(dayKey)}
                >
                  {WEEKDAY_SHORT_LABELS[dayKey]}
                </button>
              ))}
            </div>

            {menuStale && (
              <p className="pc-pages-meta">
                From {menuDateText || "over a week ago"}. Replace it when this week’s menu goes up.
              </p>
            )}

            {normalizedAllergies.length > 0 && (
              <p className="pc-pages-meta">{ALLERGY_BANNER_TEXT}</p>
            )}

            {MEAL_TYPES.map((mealType) => {
              const dishes = Array.isArray(activeDayEntry?.meals?.[mealType])
                ? activeDayEntry.meals[mealType]
                : [];
              const isEditingInMeal = editingDish?.mealType === mealType;
              const isAddingInMeal = addingToMeal?.mealType === mealType;

              return (
                <div key={mealType} className="pc-menu-meal">
                  <div className="pc-menu-meal-head">
                    <span className="pc-menu-meal-label">{MEAL_LABELS[mealType]}</span>
                    <button
                      type="button"
                      className="pc-menu-add-btn"
                      aria-label={`Add dish to ${MEAL_LABELS[mealType]}`}
                      onClick={() => {
                        setEditingDish(null);
                        setAddingToMeal({ mealType, dish: "", type: "veg" });
                      }}
                    >
                      <PlusIcon size={15} />
                      <span>Add dish</span>
                    </button>
                  </div>

                  {dishes.length === 0 ? (
                    <span className="pc-menu-dish-empty">No dishes listed</span>
                  ) : (
                    <div className="pc-menu-dishes">
                      {dishes.map((item, idx) => {
                        const displayLabel = formatDishInSentenceList(item.dish, idx);
                        const isSelected = isEditingInMeal && editingDish.id === item.id;
                        const allergyInfo =
                          normalizedAllergies.length > 0
                            ? getDishAllergenInfo(item.dish, normalizedAllergies)
                            : null;
                        const hasAllergyFlag = Boolean(
                          allergyInfo &&
                            (allergyInfo.matchedAllergens.length > 0 || allergyInfo.isUnknownIngredients)
                        );
                        const isLast = idx === dishes.length - 1;

                        return (
                          <React.Fragment key={item.id || `${mealType}-${idx}`}>
                            <button
                              type="button"
                              className="pc-menu-dish-btn"
                              style={{ maxWidth: "100%", overflowWrap: "anywhere" }}
                              aria-expanded={isSelected}
                              onClick={() => {
                                setAddingToMeal(null);
                                if (isSelected) {
                                  setEditingDish(null);
                                } else {
                                  setEditingDish({
                                    mealType,
                                    id: item.id,
                                    dish: formatDishName(item.dish),
                                    type: item.type || "unknown"
                                  });
                                }
                              }}
                            >
                              <span>{displayLabel}</span>
                              {hasAllergyFlag && (
                                <span
                                  className="pc-menu-allergy-flag"
                                  title={allergyInfo.badgeText || "Check ingredients"}
                                  aria-label={allergyInfo.badgeText || "Check ingredients"}
                                >
                                  *
                                </span>
                              )}
                            </button>
                            {!isLast && <span className="pc-menu-comma" aria-hidden="true">,</span>}
                          </React.Fragment>
                        );
                      })}
                    </div>
                  )}

                  {isEditingInMeal && (
                    <form className="pc-inline-editor" onSubmit={handleSaveDishEdit}>
                      <label className="pc-field" htmlFor={`edit-dish-${editingDish.id}`}>
                        Dish name
                        <input
                          id={`edit-dish-${editingDish.id}`}
                          type="text"
                          enterKeyHint="send"
                          className="pc-input"
                          maxLength={80}
                          value={editingDish.dish}
                          onChange={(e) =>
                            setEditingDish((prev) => ({ ...prev, dish: e.target.value }))
                          }
                          autoFocus
                        />
                      </label>

                      <div className="pc-type-grid" role="group" aria-label="Dish type">
                        {DISH_TYPE_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            className="pc-type-btn"
                            aria-pressed={editingDish.type === opt.value}
                            onClick={() =>
                              setEditingDish((prev) => ({ ...prev, type: opt.value }))
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <div className="pc-inline-actions">
                        <Button
                          type="submit"
                          variant="primary"
                          disabled={!editingDish.dish.trim()}
                          onPointerDown={(e) => {
                            if (editingDish.dish.trim()) e.preventDefault();
                          }}
                        >
                          Save
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setEditingDish(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          onClick={() => handleRemoveDish(mealType, editingDish.id)}
                        >
                          Remove
                        </Button>
                      </div>
                    </form>
                  )}

                  {isAddingInMeal && (
                    <form className="pc-inline-editor" onSubmit={handleAddDishSubmit}>
                      <label className="pc-field" htmlFor={`add-dish-${mealType}`}>
                        Add to {MEAL_LABELS[mealType].toLowerCase()}
                        <input
                          id={`add-dish-${mealType}`}
                          type="text"
                          enterKeyHint="send"
                          className="pc-input"
                          maxLength={80}
                          placeholder="e.g. Paneer curry"
                          value={addingToMeal.dish}
                          onChange={(e) =>
                            setAddingToMeal((prev) => ({ ...prev, dish: e.target.value }))
                          }
                          autoFocus
                        />
                      </label>

                      <div className="pc-type-grid" role="group" aria-label="Dish type">
                        {DISH_TYPE_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            className="pc-type-btn"
                            aria-pressed={addingToMeal.type === opt.value}
                            onClick={() =>
                              setAddingToMeal((prev) => ({ ...prev, type: opt.value }))
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <div className="pc-inline-actions">
                        <Button
                          type="submit"
                          variant="primary"
                          disabled={!addingToMeal.dish.trim()}
                          onPointerDown={(e) => {
                            if (addingToMeal.dish.trim()) e.preventDefault();
                          }}
                        >
                          Add
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setAddingToMeal(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}

            <p className="pc-pages-meta">Tap a dish to rename or remove it.</p>

            {menuPlanNeedsRefresh && onPlanAgain && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
                <span className="pc-pages-meta">Your menu changed.</span>
                <button
                  type="button"
                  className="pc-quiet-btn"
                  style={{ flex: "none", whiteSpace: "nowrap" }}
                  onClick={() => onPlanAgain()}
                >
                  Plan again
                </button>
              </div>
            )}

            {refreshNotice && (
              <div className="pc-menu-refresh-status" role="status" aria-live="polite">
                <span className="pc-pages-meta" style={{ color: "var(--ink)" }}>
                  {refreshNotice.text}
                </span>
                <button
                  type="button"
                  className="pc-quiet-btn"
                  style={{ flex: "none", whiteSpace: "nowrap" }}
                  onClick={() => {
                    const prev = refreshNotice.prevMenu;
                    const next = refreshNotice.nextMenu;
                    setRefreshNotice(null);
                    if (onUndoMenuRefresh) {
                      onUndoMenuRefresh(prev, next);
                    } else if (prev) {
                      onUpdateMenu?.(prev, { action: "undo-refresh-link", prevMenu: next });
                    }
                  }}
                >
                  Undo
                </button>
              </div>
            )}

            {refreshError && (
              <div className="pc-menu-refresh-status" role="alert">
                <span className="pc-pages-error">{refreshError}</span>
                <button
                  type="button"
                  className="pc-quiet-btn"
                  style={{ flex: "none", whiteSpace: "nowrap" }}
                  onClick={() => onReplaceMenu?.()}
                >
                  Choose a file
                </button>
              </div>
            )}

            {onUpdateMenu && (
              !confirmClear ? (
                sourceUrl && sourceHost ? (
                  <div className="pc-menu-quiet-row">
                    <button
                      type="button"
                      className="pc-quiet-btn"
                      disabled={isRefreshingLink}
                      onClick={handleRefreshFromLink}
                    >
                      {isRefreshingLink ? `Updating from ${sourceHost}…` : `Update from ${sourceHost}`}
                    </button>
                    <button
                      type="button"
                      className="pc-quiet-btn"
                      disabled={isRefreshingLink}
                      onClick={() => setConfirmClear(true)}
                    >
                      Clear saved menu
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="pc-quiet-btn"
                    onClick={() => setConfirmClear(true)}
                  >
                    Clear saved menu
                  </button>
                )
              ) : (
                <div className="pc-inline-editor" role="alertdialog" aria-label="Clear saved menu">
                  <p className="pc-pages-meta" style={{ color: "var(--ink)" }}>
                    Clear this saved menu? You can upload a new one anytime.
                  </p>
                  <div className="pc-inline-actions">
                    <Button
                      variant="danger"
                      onClick={() => {
                        setConfirmClear(false);
                        onUpdateMenu(null, { action: "clear", prevMenu: menu });
                      }}
                    >
                      Clear menu
                    </Button>
                    <Button variant="secondary" onClick={() => setConfirmClear(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )
            )}

            <div className="pc-spacer" />
          </>
        )}

        <ButtonRow>
          <Button
            variant={editingDish || addingToMeal || confirmClear ? "secondary" : "primary"}
            onClick={() => onReplaceMenu?.()}
          >
            {hasMenu ? "Replace it" : "Add your menu"}
          </Button>
          <Button variant="secondary" onClick={() => onOpenCanteen?.()}>
            Canteen prices
          </Button>
        </ButtonRow>
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
