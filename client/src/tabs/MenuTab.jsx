import React, { useEffect, useMemo, useRef, useState } from "react";
import { AllergyBadge, AllergyDisclaimerBanner } from "../components/AllergyBadge.jsx";
import { AlertIcon, CloseIcon, PlusIcon, RefreshIcon, TrashIcon, UserIcon } from "../components/Icons.jsx";
import { normalizeAllergies } from "../lib/allergens.js";
import { formatDayKey, MEAL_LABELS, MEAL_TYPES } from "../lib/dayBoundary.js";
import { formatMenuDate, filterPlanForPreferences, isMenuStale } from "../lib/dietFilter.js";
import {
  normalizeCanteenForStorage,
  normalizeMenuForStorage,
  uploadCanteenFile,
  uploadMenuFile
} from "../lib/menuClient.js";
import { capitalizeFoodName, formatNumber } from "../lib/nutrition.js";
import { formatPlannedPortion } from "../lib/planAdjust.js";
import { generateUuidV4 } from "../lib/uuid.js";
import "./MenuTab.css";

const WEEKDAY_ORDER = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "any"
];

const WEEKDAY_SHORT = {
  monday: "Mon",
  tuesday: "Tue",
  wednesday: "Wed",
  thursday: "Thu",
  friday: "Fri",
  saturday: "Sat",
  sunday: "Sun",
  any: "Daily"
};

const WEEKDAY_FULL = {
  monday: "Monday",
  tuesday: "Tuesday",
  wednesday: "Wednesday",
  thursday: "Thursday",
  friday: "Friday",
  saturday: "Saturday",
  sunday: "Sunday",
  any: "Every day"
};

const TYPE_OPTIONS = [
  { value: "veg", label: "Veg" },
  { value: "egg", label: "Egg" },
  { value: "nonveg", label: "Non-veg" },
  { value: "unknown", label: "Unclear" }
];

const TYPE_LABELS = {
  veg: "Veg",
  egg: "Egg",
  nonveg: "Non-veg",
  unknown: "Unclear"
};

function getTodayWeekdayKey() {
  const jsDay = new Date().getDay(); // 0 = Sunday
  const map = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  return map[jsDay] || "monday";
}

function pickInitialDay(menu) {
  const days = Array.isArray(menu?.days) ? menu.days : [];
  if (days.length === 0) return getTodayWeekdayKey();
  const today = getTodayWeekdayKey();
  if (days.some((d) => d.day === today)) return today;
  if (days.some((d) => d.day === "any")) return "any";
  return days[0].day;
}

function capitalizeFirst(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export function MenuTab({
  deviceId,
  menu,
  canteen,
  allergies = [],
  dislikes = [],
  diet = "nonveg",
  onUpdateMenu,
  onUpdateCanteen,
  tomorrowKey,
  tomorrowPlan,
  isGeneratingTomorrow = false,
  tomorrowError = "",
  hasTargets = false,
  onGenerateTomorrow,
  onOpenMore
}) {
  const normalizedAllergies = useMemo(() => normalizeAllergies(allergies), [allergies]);
  const safeDislikes = useMemo(() => (Array.isArray(dislikes) ? dislikes : []), [dislikes]);
  const filteredTomorrowPlan = useMemo(
    () =>
      filterPlanForPreferences(tomorrowPlan, {
        allergies: normalizedAllergies,
        dislikes: safeDislikes,
        diet,
        menu,
        canteen
      }).plan,
    [tomorrowPlan, normalizedAllergies, safeDislikes, diet, menu, canteen]
  );
  const [selectedDay, setSelectedDay] = useState(() => pickInitialDay(menu));
  const [menuUploading, setMenuUploading] = useState(false);
  const [menuMessage, setMenuMessage] = useState("");
  const [menuError, setMenuError] = useState("");
  const [confirmClearMenu, setConfirmClearMenu] = useState(false);

  const [canteenUploading, setCanteenUploading] = useState(false);
  const [canteenMessage, setCanteenMessage] = useState("");
  const [canteenError, setCanteenError] = useState("");
  const [confirmClearCanteen, setConfirmClearCanteen] = useState(false);

  const [editingDish, setEditingDish] = useState(null); // { dayKey, mealType, id, dish, type }
  const [addingToMeal, setAddingToMeal] = useState(null); // { mealType, dish, type }
  const [editingCanteen, setEditingCanteen] = useState(null); // { id, name, priceText, type }

  const menuFileInputRef = useRef(null);
  const canteenFileInputRef = useRef(null);
  const menuAbortRef = useRef(null);
  const canteenAbortRef = useRef(null);

  useEffect(() => {
    return () => {
      menuAbortRef.current?.abort();
      canteenAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const days = Array.isArray(menu?.days) ? menu.days : [];
    if (days.length === 0) return;
    if (!days.some((d) => d.day === selectedDay)) {
      setSelectedDay(pickInitialDay(menu));
    }
  }, [menu, selectedDay]);

  const orderedDays = useMemo(() => {
    const days = Array.isArray(menu?.days) ? menu.days : [];
    const byKey = new Map(days.map((d) => [d.day, d]));
    return WEEKDAY_ORDER.filter((key) => byKey.has(key)).map((key) => byKey.get(key));
  }, [menu]);

  const activeDayObj = useMemo(() => {
    const days = Array.isArray(menu?.days) ? menu.days : [];
    return days.find((d) => d.day === selectedDay) || null;
  }, [menu, selectedDay]);

  const menuStale = isMenuStale(menu);
  const menuDateLabel = menu?.uploadedAt ? formatMenuDate(menu.uploadedAt) : "";

  const handleMenuFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    menuAbortRef.current?.abort();
    const controller = new AbortController();
    menuAbortRef.current = controller;

    setMenuUploading(true);
    setMenuError("");
    setMenuMessage("");
    setConfirmClearMenu(false);

    try {
      const result = await uploadMenuFile({
        file,
        deviceId,
        signal: controller.signal
      });
      if (controller.signal.aborted) return;

      const days = Array.isArray(result?.days) ? result.days : [];
      if (days.length === 0) {
        setMenuMessage(
          result?.message ||
            "That didn't look like a mess menu. Try a clearer photo or PDF of the weekly menu."
        );
        return;
      }

      const normalized = normalizeMenuForStorage(result, Date.now());
      onUpdateMenu?.(normalized);
      setSelectedDay(pickInitialDay(normalized));
      setEditingDish(null);
      setAddingToMeal(null);
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setMenuError(err?.message || "Could not read that menu. Please try again.");
    } finally {
      if (menuAbortRef.current === controller) {
        menuAbortRef.current = null;
        setMenuUploading(false);
      }
    }
  };

  const handleCanteenFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    canteenAbortRef.current?.abort();
    const controller = new AbortController();
    canteenAbortRef.current = controller;

    setCanteenUploading(true);
    setCanteenError("");
    setCanteenMessage("");
    setConfirmClearCanteen(false);

    try {
      const result = await uploadCanteenFile({
        file,
        deviceId,
        signal: controller.signal
      });
      if (controller.signal.aborted) return;

      const items = Array.isArray(result?.items) ? result.items : [];
      if (items.length === 0) {
        setCanteenMessage(
          result?.message ||
            "Could not find canteen items in that file. Try a clearer photo or PDF."
        );
        return;
      }

      const normalized = normalizeCanteenForStorage(result, Date.now());
      onUpdateCanteen?.(normalized);
      setEditingCanteen(null);
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setCanteenError(err?.message || "Could not read that canteen list. Please try again.");
    } finally {
      if (canteenAbortRef.current === controller) {
        canteenAbortRef.current = null;
        setCanteenUploading(false);
      }
    }
  };

  const mutateActiveDayMeal = (mealType, updater) => {
    if (!menu || !activeDayObj) return;
    const nextDays = menu.days.map((dayEntry) => {
      if (dayEntry.day !== activeDayObj.day) return dayEntry;
      const currentList = Array.isArray(dayEntry.meals?.[mealType]) ? dayEntry.meals[mealType] : [];
      return {
        ...dayEntry,
        meals: {
          ...dayEntry.meals,
          [mealType]: updater(currentList)
        }
      };
    });
    onUpdateMenu?.({ ...menu, days: nextDays });
  };

  const handleSaveDishEdit = (event) => {
    event.preventDefault();
    if (!editingDish) return;
    const cleanName = capitalizeFirst(editingDish.dish).slice(0, 80);
    if (!cleanName) return;

    mutateActiveDayMeal(editingDish.mealType, (list) =>
      list.map((item) =>
        item.id === editingDish.id
          ? { ...item, dish: cleanName, type: editingDish.type }
          : item
      )
    );
    setEditingDish(null);
  };

  const handleRemoveDish = (mealType, dishId) => {
    mutateActiveDayMeal(mealType, (list) => list.filter((item) => item.id !== dishId));
    if (editingDish?.id === dishId) {
      setEditingDish(null);
    }
  };

  const handleAddDish = (event) => {
    event.preventDefault();
    if (!addingToMeal) return;
    const cleanName = capitalizeFirst(addingToMeal.dish).slice(0, 80);
    if (!cleanName) return;

    mutateActiveDayMeal(addingToMeal.mealType, (list) => [
      ...list,
      {
        id: generateUuidV4(),
        dish: cleanName,
        type: addingToMeal.type
      }
    ]);
    setAddingToMeal(null);
  };

  const handleSaveCanteenEdit = (event) => {
    event.preventDefault();
    if (!editingCanteen || !canteen) return;
    const cleanName = capitalizeFirst(editingCanteen.name).slice(0, 80);
    if (!cleanName) return;

    const rawPrice = editingCanteen.priceText.trim();
    const parsedPrice = rawPrice === "" ? null : Number(rawPrice);
    const priceRupees =
      parsedPrice !== null && Number.isFinite(parsedPrice) && parsedPrice >= 0
        ? Math.round(parsedPrice)
        : null;

    const nextItems = (canteen.items || []).map((item) =>
      item.id === editingCanteen.id
        ? { ...item, name: cleanName, priceRupees, type: editingCanteen.type }
        : item
    );
    onUpdateCanteen?.({ ...canteen, items: nextItems });
    setEditingCanteen(null);
  };

  const handleRemoveCanteenItem = (itemId) => {
    if (!canteen) return;
    const nextItems = (canteen.items || []).filter((item) => item.id !== itemId);
    onUpdateCanteen?.({ ...canteen, items: nextItems });
    if (editingCanteen?.id === itemId) {
      setEditingCanteen(null);
    }
  };

  return (
    <div className="menu-tab">
      <header className="mfp-header menu-header">
        <div className="menu-header-title-wrap">
          <h1 className="mfp-header-title">Mess menu</h1>
          {menuDateLabel && (
            <p className="menu-date-label">Menu from {menuDateLabel}</p>
          )}
        </div>
        <div className="menu-header-actions">
          {menu && (
            <button
              type="button"
              className="btn btn-secondary menu-upload-small"
              disabled={menuUploading}
              onClick={() => menuFileInputRef.current?.click()}
            >
              {menuUploading ? "Reading..." : "Update menu"}
            </button>
          )}
          {onOpenMore && (
            <button
              type="button"
              className="mfp-avatar-btn"
              aria-label="Open profile and settings"
              onClick={onOpenMore}
            >
              <UserIcon size={20} />
            </button>
          )}
        </div>
      </header>

      <input
        ref={menuFileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
        className="sr-only"
        aria-label="Upload weekly mess menu photo or PDF"
        onChange={handleMenuFileChange}
      />

      <input
        ref={canteenFileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
        className="sr-only"
        aria-label="Upload canteen price list photo or PDF"
        onChange={handleCanteenFileChange}
      />

      {menuStale && (
        <div className="notice notice-warning" role="status">
          <div className="notice-body">
            <AlertIcon size={18} />
            <div>
              <strong>Menu is over 7 days old.</strong> Upload this week&apos;s mess menu when
              it&apos;s posted.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={menuUploading}
            onClick={() => menuFileInputRef.current?.click()}
          >
            New menu
          </button>
        </div>
      )}

      {menuUploading && (
        <div className="menu-loading-card" role="status" aria-live="polite">
          <div className="spinner" aria-hidden="true" />
          <div className="menu-loading-text">
            <strong>Reading weekly menu...</strong>
            <span>Photos and PDFs are checked in memory and never saved on the server.</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              menuAbortRef.current?.abort();
              setMenuUploading(false);
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {menuError && (
        <div className="notice notice-error" role="alert">
          <div className="notice-body">
            <AlertIcon size={18} />
            <span>{menuError}</span>
          </div>
          <button
            type="button"
            className="menu-dismiss-btn"
            aria-label="Dismiss error"
            onClick={() => setMenuError("")}
          >
            <CloseIcon size={16} />
          </button>
        </div>
      )}

      {menuMessage && (
        <div className="notice notice-warning" role="status">
          <div className="notice-body">
            <AlertIcon size={18} />
            <span>{menuMessage}</span>
          </div>
          <button
            type="button"
            className="menu-dismiss-btn"
            aria-label="Dismiss message"
            onClick={() => setMenuMessage("")}
          >
            <CloseIcon size={16} />
          </button>
        </div>
      )}

      {!menu || orderedDays.length === 0 ? (
        <section className="card menu-empty-card" aria-label="Upload weekly menu">
          <h2 className="menu-card-title">Add your weekly mess menu</h2>
          <p className="menu-card-desc">
            Snap a photo or choose a PDF of the hostel mess schedule. Plate Copilot uses it to plan
            your day and name curries better.
          </p>
          <button
            type="button"
            className="btn btn-primary menu-upload-hero"
            disabled={menuUploading}
            onClick={() => menuFileInputRef.current?.click()}
          >
            {menuUploading ? "Reading menu..." : "Photo or PDF of weekly menu"}
          </button>
          <p className="menu-hint">Supports JPEG, PNG, WebP, or PDF up to 10 MB.</p>
        </section>
      ) : (
        <section className="menu-days-section" aria-label="Weekly menu by day">
          <div className="menu-day-tabs" role="tablist" aria-label="Choose day of the week">
            {orderedDays.map((dayEntry) => (
              <button
                key={dayEntry.day}
                type="button"
                role="tab"
                aria-selected={selectedDay === dayEntry.day}
                className="menu-day-tab"
                onClick={() => {
                  setSelectedDay(dayEntry.day);
                  setEditingDish(null);
                  setAddingToMeal(null);
                }}
              >
                {WEEKDAY_SHORT[dayEntry.day] || dayEntry.day}
              </button>
            ))}
          </div>

          {activeDayObj && (
            <div className="menu-day-panel" role="tabpanel">
              {normalizedAllergies.length > 0 && <AllergyDisclaimerBanner />}
              <div className="menu-day-heading-row">
                <h2 className="menu-day-heading">
                  {WEEKDAY_FULL[activeDayObj.day] || activeDayObj.day}
                </h2>
                <span className="menu-day-tip">Tap a dish to rename or remove</span>
              </div>

              {MEAL_TYPES.map((mealType) => {
                const dishes = Array.isArray(activeDayObj.meals?.[mealType])
                  ? activeDayObj.meals[mealType]
                  : [];

                return (
                  <div key={mealType} className="card menu-meal-card">
                    <div className="menu-meal-head">
                      <h3 className="menu-meal-title">{MEAL_LABELS[mealType]}</h3>
                      <button
                        type="button"
                        className="menu-add-dish-btn"
                        onClick={() =>
                          setAddingToMeal({ mealType, dish: "", type: "veg" })
                        }
                      >
                        <PlusIcon size={16} />
                        <span>Add dish</span>
                      </button>
                    </div>

                    {dishes.length === 0 ? (
                      <p className="menu-meal-empty">No dishes listed.</p>
                    ) : (
                      <ul className="menu-dish-list">
                        {dishes.map((item) => {
                          const isEditing =
                            editingDish &&
                            editingDish.id === item.id &&
                            editingDish.mealType === mealType;

                          if (isEditing) {
                            return (
                              <li key={item.id} className="menu-dish-edit-row">
                                <form className="menu-dish-edit-form" onSubmit={handleSaveDishEdit}>
                                  <label className="sr-only" htmlFor={`edit-dish-${item.id}`}>
                                    Dish name
                                  </label>
                                  <input
                                    id={`edit-dish-${item.id}`}
                                    type="text"
                                    className="menu-edit-input"
                                    maxLength={80}
                                    value={editingDish.dish}
                                    onChange={(e) =>
                                      setEditingDish((prev) => ({ ...prev, dish: e.target.value }))
                                    }
                                    autoFocus
                                  />
                                  <div className="menu-type-pills">
                                    {TYPE_OPTIONS.map((opt) => (
                                      <button
                                        key={opt.value}
                                        type="button"
                                        className="menu-type-pill"
                                        aria-pressed={editingDish.type === opt.value}
                                        onClick={() =>
                                          setEditingDish((prev) => ({ ...prev, type: opt.value }))
                                        }
                                      >
                                        {opt.label}
                                      </button>
                                    ))}
                                  </div>
                                  <div className="menu-edit-actions">
                                    <button type="submit" className="btn btn-primary">
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-secondary"
                                      onClick={() => setEditingDish(null)}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-danger-outline"
                                      onClick={() => handleRemoveDish(mealType, item.id)}
                                    >
                                      <TrashIcon size={16} />
                                      <span>Remove</span>
                                    </button>
                                  </div>
                                </form>
                              </li>
                            );
                          }

                          return (
                            <li key={item.id} className="menu-dish-item">
                              <button
                                type="button"
                                className="menu-dish-btn"
                                onClick={() => {
                                  setAddingToMeal(null);
                                  setEditingDish({
                                    dayKey: activeDayObj.day,
                                    mealType,
                                    id: item.id,
                                    dish: item.dish,
                                    type: item.type || "unknown"
                                  });
                                }}
                              >
                                <span className="menu-dish-main">
                                  <span className="menu-dish-name">{item.dish}</span>
                                  <AllergyBadge dishName={item.dish} allergies={normalizedAllergies} />
                                </span>
                                <span className={`menu-type-badge menu-type-${item.type || "unknown"}`}>
                                  {TYPE_LABELS[item.type] || "Unclear"}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {addingToMeal?.mealType === mealType && (
                      <form className="menu-add-dish-form" onSubmit={handleAddDish}>
                        <label className="sr-only" htmlFor={`add-dish-${mealType}`}>
                          New dish name
                        </label>
                        <input
                          id={`add-dish-${mealType}`}
                          type="text"
                          className="menu-edit-input"
                          maxLength={80}
                          placeholder={`Add a ${MEAL_LABELS[mealType].toLowerCase()} dish`}
                          value={addingToMeal.dish}
                          onChange={(e) =>
                            setAddingToMeal((prev) => ({ ...prev, dish: e.target.value }))
                          }
                          autoFocus
                        />
                        <div className="menu-type-pills">
                          {TYPE_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              className="menu-type-pill"
                              aria-pressed={addingToMeal.type === opt.value}
                              onClick={() =>
                                setAddingToMeal((prev) => ({ ...prev, type: opt.value }))
                              }
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <div className="menu-edit-actions">
                          <button type="submit" className="btn btn-primary">
                            Add
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => setAddingToMeal(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="menu-clear-area">
            {!confirmClearMenu ? (
              <button
                type="button"
                className="btn btn-danger-outline"
                onClick={() => setConfirmClearMenu(true)}
              >
                <TrashIcon size={16} />
                <span>Clear menu</span>
              </button>
            ) : (
              <div className="menu-confirm-box" role="alertdialog" aria-label="Confirm clear menu">
                <p className="menu-confirm-text">
                  Clear the saved weekly menu? You can upload a new one anytime.
                </p>
                <div className="menu-confirm-actions">
                  <button
                    type="button"
                    className="btn btn-danger-outline"
                    onClick={() => {
                      setConfirmClearMenu(false);
                      setEditingDish(null);
                      setAddingToMeal(null);
                      onUpdateMenu?.(null);
                    }}
                  >
                    Yes, clear menu
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setConfirmClearMenu(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      <section className="card menu-canteen-card" aria-labelledby="canteen-heading">
        <div className="menu-canteen-head">
          <div>
            <h2 id="canteen-heading" className="menu-card-title">
              Canteen &amp; extras (optional)
            </h2>
            <p className="menu-card-desc">
              Upload a canteen rate card if you want add-ons like boiled eggs or milk included in
              your day plan.
            </p>
          </div>
        </div>

        {canteenUploading && (
          <div className="menu-loading-card" role="status" aria-live="polite">
            <div className="spinner" aria-hidden="true" />
            <div className="menu-loading-text">
              <strong>Reading canteen list...</strong>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                canteenAbortRef.current?.abort();
                setCanteenUploading(false);
              }}
            >
              Cancel
            </button>
          </div>
        )}

        {canteenError && (
          <div className="notice notice-error" role="alert">
            <div className="notice-body">
              <AlertIcon size={18} />
              <span>{canteenError}</span>
            </div>
            <button
              type="button"
              className="menu-dismiss-btn"
              aria-label="Dismiss canteen error"
              onClick={() => setCanteenError("")}
            >
              <CloseIcon size={16} />
            </button>
          </div>
        )}

        {canteenMessage && (
          <div className="notice notice-warning" role="status">
            <div className="notice-body">
              <AlertIcon size={18} />
              <span>{canteenMessage}</span>
            </div>
            <button
              type="button"
              className="menu-dismiss-btn"
              aria-label="Dismiss canteen message"
              onClick={() => setCanteenMessage("")}
            >
              <CloseIcon size={16} />
            </button>
          </div>
        )}

        <div className="menu-canteen-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={canteenUploading}
            onClick={() => canteenFileInputRef.current?.click()}
          >
            {canteen?.items?.length ? "Update canteen list" : "Photo or PDF of canteen list"}
          </button>
        </div>

        {Array.isArray(canteen?.items) && canteen.items.length > 0 && (
          <>
            {normalizedAllergies.length > 0 && orderedDays.length === 0 && (
              <AllergyDisclaimerBanner />
            )}
            <ul className="menu-dish-list">
              {canteen.items.map((item) => {
                const isEditing = editingCanteen?.id === item.id;
                if (isEditing) {
                  return (
                    <li key={item.id} className="menu-dish-edit-row">
                      <form className="menu-dish-edit-form" onSubmit={handleSaveCanteenEdit}>
                        <div className="menu-canteen-edit-fields">
                          <input
                            type="text"
                            className="menu-edit-input"
                            aria-label="Canteen item name"
                            maxLength={80}
                            value={editingCanteen.name}
                            onChange={(e) =>
                              setEditingCanteen((prev) => ({ ...prev, name: e.target.value }))
                            }
                            autoFocus
                          />
                          <input
                            type="number"
                            className="menu-edit-input menu-price-input"
                            aria-label="Price in rupees"
                            min="0"
                            step="1"
                            placeholder="₹ price"
                            value={editingCanteen.priceText}
                            onChange={(e) =>
                              setEditingCanteen((prev) => ({ ...prev, priceText: e.target.value }))
                            }
                          />
                        </div>
                        <div className="menu-type-pills">
                          {TYPE_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              className="menu-type-pill"
                              aria-pressed={editingCanteen.type === opt.value}
                              onClick={() =>
                                setEditingCanteen((prev) => ({ ...prev, type: opt.value }))
                              }
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <div className="menu-edit-actions">
                          <button type="submit" className="btn btn-primary">
                            Save
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => setEditingCanteen(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger-outline"
                            onClick={() => handleRemoveCanteenItem(item.id)}
                          >
                            <TrashIcon size={16} />
                            <span>Remove</span>
                          </button>
                        </div>
                      </form>
                    </li>
                  );
                }

                return (
                  <li key={item.id} className="menu-dish-item">
                    <button
                      type="button"
                      className="menu-dish-btn"
                      onClick={() =>
                        setEditingCanteen({
                          id: item.id,
                          name: item.name,
                          priceText:
                            typeof item.priceRupees === "number" ? String(item.priceRupees) : "",
                          type: item.type || "unknown"
                        })
                      }
                    >
                      <span className="menu-dish-main">
                        <span className="menu-dish-name">{item.name}</span>
                        <AllergyBadge dishName={item.name} allergies={normalizedAllergies} />
                      </span>
                      <span className="menu-canteen-meta">
                        {typeof item.priceRupees === "number" && (
                          <span className="menu-price-tag num">₹{item.priceRupees}</span>
                        )}
                        <span className={`menu-type-badge menu-type-${item.type || "unknown"}`}>
                          {TYPE_LABELS[item.type] || "Unclear"}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            <div className="menu-clear-area">
              {!confirmClearCanteen ? (
                <button
                  type="button"
                  className="btn btn-danger-outline"
                  onClick={() => setConfirmClearCanteen(true)}
                >
                  <TrashIcon size={16} />
                  <span>Clear canteen list</span>
                </button>
              ) : (
                <div className="menu-confirm-box" role="alertdialog" aria-label="Confirm clear canteen">
                  <p className="menu-confirm-text">Clear the saved canteen list?</p>
                  <div className="menu-confirm-actions">
                    <button
                      type="button"
                      className="btn btn-danger-outline"
                      onClick={() => {
                        setConfirmClearCanteen(false);
                        setEditingCanteen(null);
                        onUpdateCanteen?.(null);
                      }}
                    >
                      Yes, clear canteen
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setConfirmClearCanteen(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </section>

      <section className="card menu-tomorrow-card" aria-labelledby="tomorrow-plan-heading">
        <div className="menu-tomorrow-head">
          <div>
            <h2 id="tomorrow-plan-heading" className="menu-card-title">
              Tomorrow&apos;s plan
            </h2>
            {tomorrowKey && (
              <p className="menu-card-desc">{formatDayKey(tomorrowKey)}</p>
            )}
          </div>
          {filteredTomorrowPlan && onGenerateTomorrow && (
            <button
              type="button"
              className="btn btn-secondary menu-upload-small"
              disabled={isGeneratingTomorrow}
              onClick={onGenerateTomorrow}
            >
              <RefreshIcon size={16} />
              <span>{isGeneratingTomorrow ? "Building..." : "Rebuild"}</span>
            </button>
          )}
        </div>

        {isGeneratingTomorrow && (
          <div className="menu-loading-card" role="status" aria-live="polite">
            <div className="spinner" aria-hidden="true" />
            <div className="menu-loading-text">
              <strong>Building tomorrow&apos;s plan...</strong>
              <span>Matching tomorrow&apos;s mess menu to your targets.</span>
            </div>
          </div>
        )}

        {filteredTomorrowPlan?.removedBecauseOfAllergies && !isGeneratingTomorrow && (
          <div className="notice notice-warning" role="status">
            <div className="notice-body">
              <AlertIcon size={18} />
              <span>Some dishes were removed because of your allergies</span>
            </div>
          </div>
        )}

        {tomorrowError && (
          <div className="notice notice-error" role="alert">
            <div className="notice-body">
              <AlertIcon size={18} />
              <span>{tomorrowError}</span>
            </div>
          </div>
        )}

        {filteredTomorrowPlan ? (
          <div className="menu-tomorrow-body">
            {filteredTomorrowPlan.totals && (
              <div className="menu-tomorrow-totals num">
                <span className="menu-tomorrow-kcal">
                  {formatNumber(filteredTomorrowPlan.totals.kcal || 0)} kcal
                </span>
                <span className="menu-tomorrow-macros">
                  {formatNumber(filteredTomorrowPlan.totals.protein || 0)} g protein ·{" "}
                  {formatNumber(filteredTomorrowPlan.totals.carbs || 0)} g carbs ·{" "}
                  {formatNumber(filteredTomorrowPlan.totals.fat || 0)} g fat
                </span>
              </div>
            )}

            <div className="menu-tomorrow-meals">
              {MEAL_TYPES.map((mealType) => {
                const items = Array.isArray(filteredTomorrowPlan.meals?.[mealType])
                  ? filteredTomorrowPlan.meals[mealType]
                  : [];
                const addOns = Array.isArray(filteredTomorrowPlan.canteenAddOns)
                  ? filteredTomorrowPlan.canteenAddOns.filter((a) => a && a.meal === mealType)
                  : [];
                const combined = [...items, ...addOns];
                if (combined.length === 0) return null;

                const slotTotals = filteredTomorrowPlan.mealTotals?.[mealType];

                return (
                  <div key={mealType} className="menu-tomorrow-meal-block">
                    <div className="menu-tomorrow-meal-head">
                      <h3 className="menu-tomorrow-meal-name">{MEAL_LABELS[mealType]}</h3>
                      {slotTotals && (
                        <span className="menu-tomorrow-meal-meta num">
                          {formatNumber(slotTotals.kcal || 0)} kcal ·{" "}
                          {formatNumber(slotTotals.protein || 0)} g protein
                        </span>
                      )}
                    </div>
                    <ul className="menu-tomorrow-dish-list">
                      {combined.map((entry, idx) => {
                        const dishName = capitalizeFoodName(entry.dish || entry.name || "");
                        const isAddOn = Boolean(entry.name && !entry.dish);
                        return (
                          <li key={`${mealType}-${dishName}-${idx}`} className="menu-tomorrow-dish-row">
                            <span className="menu-tomorrow-dish-name">
                              {dishName}
                              {isAddOn && <span className="menu-addon-tag">Canteen</span>}
                            </span>
                            <span className="menu-tomorrow-dish-portion num">
                              {formatPlannedPortion(entry)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>
        ) : hasTargets && !isGeneratingTomorrow ? (
          <div className="menu-tomorrow-empty">
            <p className="menu-card-desc">
              Preview portions from tomorrow&apos;s mess menu tuned to your daily targets.
            </p>
            {onGenerateTomorrow && (
              <button
                type="button"
                className="btn btn-primary menu-upload-hero"
                disabled={isGeneratingTomorrow}
                onClick={onGenerateTomorrow}
              >
                Build tomorrow&apos;s plan
              </button>
            )}
          </div>
        ) : !hasTargets && !isGeneratingTomorrow ? (
          <p className="menu-card-desc">
            Set your rough daily targets in your profile to build tomorrow&apos;s plan.
          </p>
        ) : null}
      </section>
    </div>
  );
}
