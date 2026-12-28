import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  getDishAllergenInfo,
  isDishAllowedForPreferences,
  matchesUserDislike,
  normalizeAllergies,
  normalizeDietPreference,
  normalizeDislikes
} from "../lib/allergens.js";
import { formatDishName } from "../lib/dishFormat.js";
import { normalizeCanteenForStorage, uploadCanteenFile } from "../lib/menuClient.js";
import { Button, ButtonRow, Disclaimer, PlusIcon, ScreenFrame, Sentence, TopBar, blurActiveKeyboard } from "../ui/index.js";
import {
  DISH_TYPE_LABELS,
  DISH_TYPE_OPTIONS,
  addCanteenItem,
  formatCanteenPrice,
  removeCanteenItem,
  updateCanteenItem
} from "./pagesHelpers.js";
import "./pages.css";

/**
 * CanteenScreen — upload canteen price list photo/PDF via POST /api/canteen,
 * display priced items with ₹ price and diet type, and inline add/edit/remove.
 */
export function CanteenScreen({
  deviceId,
  canteen = null,
  allergies = [],
  dislikes = [],
  diet = "nonveg",
  onBack,
  onUpdateCanteen
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editingItem, setEditingItem] = useState(null); // { id, name, priceText, type }
  const [addingItem, setAddingItem] = useState(null); // { name, priceText, type }
  const [confirmClear, setConfirmClear] = useState(false);

  const fileInputRef = useRef(null);
  const abortRef = useRef(null);

  const normalizedAllergies = useMemo(() => normalizeAllergies(allergies), [allergies]);
  const normalizedDislikes = useMemo(() => normalizeDislikes(dislikes), [dislikes]);
  const normalizedDiet = useMemo(() => normalizeDietPreference(diet), [diet]);
  const items = Array.isArray(canteen?.items) ? canteen.items : [];

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setUploading(true);
    setError("");
    setMessage("");
    setConfirmClear(false);

    try {
      const result = await uploadCanteenFile({
        file,
        deviceId,
        signal: controller.signal
      });
      if (controller.signal.aborted) return;

      const found = Array.isArray(result?.items) ? result.items : [];
      if (found.length === 0) {
        setMessage(
          result?.message ||
            "Could not find priced items in that file. Try a clearer photo or PDF."
        );
        return;
      }

      const normalized = normalizeCanteenForStorage(result, Date.now());
      onUpdateCanteen?.(normalized);
      setEditingItem(null);
      setAddingItem(null);
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setError(err?.message || "Could not read that canteen list. Try again.");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setUploading(false);
      }
    }
  };

  const handleSaveEdit = (event) => {
    event.preventDefault();
    if (!editingItem) return;
    if (!editingItem.name.trim()) return;
    const next = updateCanteenItem(canteen, editingItem.id, {
      name: editingItem.name,
      priceText: editingItem.priceText,
      type: editingItem.type
    });
    onUpdateCanteen?.(next);
    blurActiveKeyboard();
    setEditingItem(null);
  };

  const handleRemoveItem = (itemId) => {
    const next = removeCanteenItem(canteen, itemId);
    onUpdateCanteen?.(next);
    blurActiveKeyboard();
    setEditingItem(null);
  };

  const handleAddSubmit = (event) => {
    event.preventDefault();
    if (!addingItem || !addingItem.name.trim()) return;
    const next = addCanteenItem(canteen, addingItem);
    onUpdateCanteen?.(next);
    blurActiveKeyboard();
    setAddingItem(null);
  };

  return (
    <ScreenFrame screenKey="canteen">
      <TopBar onBack={onBack} backLabel="Back" title="Canteen prices" />

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
        className="sr-only"
        aria-label="Upload canteen price list photo or PDF"
        onChange={handleFileChange}
      />

      <div className="pc-body" style={{ gap: "18px", paddingBottom: "8px" }}>
        <div className="pc-menu-meal-head">
          <h1 className="pc-pages-heading-sm">Canteen prices</h1>
          <button
            type="button"
            className="pc-menu-add-btn"
            aria-label="Add canteen item"
            onClick={() => {
              setEditingItem(null);
              setAddingItem({ name: "", priceText: "", type: "veg" });
            }}
          >
            <PlusIcon size={15} />
            <span>Add item</span>
          </button>
        </div>

        <Sentence muted>
          Add extra items from the canteen rate card so Plate Copilot knows what else you can buy.
        </Sentence>

        {uploading && (
          <div className="pc-inline-editor" role="status" aria-live="polite">
            <p className="pc-pages-section-title">Reading canteen list…</p>
            <p className="pc-pages-meta">
              Checked in memory only and never saved on the server.
            </p>
            <div className="pc-inline-actions">
              <Button
                variant="secondary"
                onClick={() => {
                  abortRef.current?.abort();
                  setUploading(false);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        {error && (
          <p className="pc-pages-error" role="alert">
            {error}
          </p>
        )}

        {message && (
          <p className="pc-pages-meta" style={{ color: "var(--ink)" }} role="status">
            {message}
          </p>
        )}

        {addingItem && (
          <form className="pc-inline-editor" onSubmit={handleAddSubmit}>
            <div className="pc-canteen-price-grid">
              <label className="pc-field" htmlFor="add-canteen-name">
                Item name
                <input
                  id="add-canteen-name"
                  type="text"
                  className="pc-input"
                  maxLength={80}
                  placeholder="e.g. Boiled egg"
                  value={addingItem.name}
                  onChange={(e) =>
                    setAddingItem((prev) => ({ ...prev, name: e.target.value }))
                  }
                  autoFocus
                />
              </label>
              <label className="pc-field" htmlFor="add-canteen-price">
                Price (₹)
                <input
                  id="add-canteen-price"
                  type="number"
                  className="pc-input"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  placeholder="20"
                  value={addingItem.priceText}
                  onChange={(e) =>
                    setAddingItem((prev) => ({ ...prev, priceText: e.target.value }))
                  }
                />
              </label>
            </div>

            <div className="pc-type-grid" role="group" aria-label="Diet type">
              {DISH_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className="pc-type-btn"
                  aria-pressed={addingItem.type === opt.value}
                  onClick={() =>
                    setAddingItem((prev) => ({ ...prev, type: opt.value }))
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
                disabled={!addingItem.name.trim()}
                onPointerDown={(e) => {
                  if (addingItem.name.trim()) e.preventDefault();
                }}
              >
                Add
              </Button>
              <Button type="button" variant="secondary" onClick={() => setAddingItem(null)}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {items.length === 0 ? (
          <p className="pc-pages-meta">
            No canteen items saved yet. Upload a photo or PDF, or add an item above.
          </p>
        ) : (
          <div className="pc-list">
            {items.map((item) => {
              const isEditing = editingItem?.id === item.id;
              const priceLabel = formatCanteenPrice(item.priceRupees);
              const allergyInfo =
                normalizedAllergies.length > 0
                  ? getDishAllergenInfo(item.name, normalizedAllergies)
                  : null;
              const disliked =
                normalizedDislikes.length > 0 &&
                matchesUserDislike(item.name, normalizedDislikes);
              const allowedForDiet = isDishAllowedForPreferences(item.name, {
                diet: normalizedDiet,
                dishType: item.type
              });
              const warningText =
                allergyInfo?.badgeText ||
                (!allowedForDiet
                  ? normalizedDiet === "egg"
                    ? "Not in your veg and egg diet"
                    : "Not in your veg diet"
                  : disliked
                    ? "On your dislikes"
                    : "");

              if (isEditing) {
                return (
                  <form key={item.id} className="pc-inline-editor" onSubmit={handleSaveEdit}>
                    <div className="pc-canteen-price-grid">
                      <label className="pc-field" htmlFor={`edit-canteen-name-${item.id}`}>
                        Item name
                        <input
                          id={`edit-canteen-name-${item.id}`}
                          type="text"
                          className="pc-input"
                          maxLength={80}
                          value={editingItem.name}
                          onChange={(e) =>
                            setEditingItem((prev) => ({ ...prev, name: e.target.value }))
                          }
                          autoFocus
                        />
                      </label>
                      <label className="pc-field" htmlFor={`edit-canteen-price-${item.id}`}>
                        Price (₹)
                        <input
                          id={`edit-canteen-price-${item.id}`}
                          type="number"
                          className="pc-input"
                          min="0"
                          step="1"
                          inputMode="numeric"
                          placeholder="₹"
                          value={editingItem.priceText}
                          onChange={(e) =>
                            setEditingItem((prev) => ({ ...prev, priceText: e.target.value }))
                          }
                        />
                      </label>
                    </div>

                    <div className="pc-type-grid" role="group" aria-label="Diet type">
                      {DISH_TYPE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className="pc-type-btn"
                          aria-pressed={editingItem.type === opt.value}
                          onClick={() =>
                            setEditingItem((prev) => ({ ...prev, type: opt.value }))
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
                        disabled={!editingItem.name.trim()}
                        onPointerDown={(e) => {
                          if (editingItem.name.trim()) e.preventDefault();
                        }}
                      >
                        Save
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setEditingItem(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() => handleRemoveItem(item.id)}
                      >
                        Remove
                      </Button>
                    </div>
                  </form>
                );
              }

              return (
                <button
                  key={item.id}
                  type="button"
                  className="pc-canteen-row-btn"
                  onClick={() => {
                    setAddingItem(null);
                    setEditingItem({
                      id: item.id,
                      name: formatDishName(item.name),
                      priceText:
                        typeof item.priceRupees === "number" ? String(item.priceRupees) : "",
                      type: item.type || "unknown"
                    });
                  }}
                >
                  <span style={{ minWidth: 0, flex: "1 1 auto", overflowWrap: "anywhere" }}>
                    <span
                      className="pc-list-row-title"
                      style={{ display: "block", overflowWrap: "anywhere" }}
                    >
                      {formatDishName(item.name)}
                    </span>
                    {warningText && (
                      <span
                        className="pc-list-row-sub"
                        style={{ display: "block", color: "var(--danger)", overflowWrap: "anywhere" }}
                      >
                        {warningText}
                      </span>
                    )}
                  </span>
                  <span className="pc-canteen-right" style={{ flex: "0 0 auto" }}>
                    {priceLabel && <span className="pc-canteen-price">{priceLabel}</span>}
                    <span>{DISH_TYPE_LABELS[item.type] || "Unclear"}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {confirmClear && (
          <div className="pc-inline-editor" role="alertdialog" aria-label="Clear canteen list">
            <p className="pc-pages-meta" style={{ color: "var(--ink)" }}>
              Clear the saved canteen list?
            </p>
            <div className="pc-inline-actions">
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmClear(false);
                  setEditingItem(null);
                  onUpdateCanteen?.(null);
                }}
              >
                Clear list
              </Button>
              <Button variant="secondary" onClick={() => setConfirmClear(false)}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        <div className="pc-spacer" />

        <ButtonRow>
          <Button
            variant={editingItem || addingItem || confirmClear ? "secondary" : "primary"}
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {items.length > 0 ? "Replace price list" : "Upload price list"}
          </Button>
          {items.length > 0 && (
            <Button
              variant="secondary"
              disabled={uploading}
              onClick={() => setConfirmClear(true)}
            >
              Clear list
            </Button>
          )}
        </ButtonRow>
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
