import React, { useState } from "react";
import { getMealAllergenInfo, matchesUserDislike, normalizeAllergies } from "../lib/allergens.js";
import { getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { isDishAllowedForDiet } from "../lib/dietFilter.js";
import { MAX_FAVOURITES, MAX_FAVOURITE_NAME_LENGTH } from "../lib/quickLog.js";
import { Button, Disclaimer, ScreenFrame, Sentence, TopBar, blurActiveKeyboard } from "../ui/index.js";
import { formatFavouriteSummary } from "./pagesHelpers.js";
import "./pages.css";

function getFavouriteWarning(fav, { allergies = [], dislikes = [], diet = "nonveg" }) {
  const items = Array.isArray(fav?.items) ? fav.items : [];
  if (allergies.length > 0) {
    const info = getMealAllergenInfo(items, allergies);
    if (info?.badgeText) return info.badgeText;
  }
  for (const item of items) {
    const name = item?.item || item?.dish || item?.name || "";
    if (!name) continue;
    if (!isDishAllowedForDiet(name, diet)) {
      return diet === "veg" ? "Not vegetarian" : "Not veg or egg";
    }
    if (matchesUserDislike(name, dislikes)) {
      return "Matches a dislike";
    }
  }
  return "";
}

/**
 * FavouritesScreen — list saved favourites with meal-slot picker, one-tap Log, inline rename, and remove (with Undo via parent).
 */
export function FavouritesScreen({
  favourites = [],
  allergies = [],
  dislikes = [],
  diet = "nonveg",
  defaultMealType = "lunch",
  onBack,
  onLogFavourite,
  onRenameFavourite,
  onRemoveFavourite
}) {
  const [renamingId, setRenamingId] = useState(null);
  const [renameText, setRenameText] = useState("");
  const [renameError, setRenameError] = useState("");
  const [mealChoices, setMealChoices] = useState({});

  const safeFavourites = Array.isArray(favourites) ? favourites : [];
  const normalizedAllergies = normalizeAllergies(allergies);
  const safeDefaultSlot = MEAL_TYPES.includes(defaultMealType) ? defaultMealType : "lunch";

  const getChosenSlot = (fav) => {
    const chosen = mealChoices[fav.id];
    if (MEAL_TYPES.includes(chosen)) return chosen;
    if (MEAL_TYPES.includes(fav.mealType)) return fav.mealType;
    return safeDefaultSlot;
  };

  const startRename = (fav) => {
    setRenamingId(fav.id);
    setRenameText(fav.name || "");
    setRenameError("");
  };

  const handleRenameSubmit = (event, favId) => {
    event.preventDefault();
    const trimmed = renameText.trim().slice(0, MAX_FAVOURITE_NAME_LENGTH);
    if (!trimmed) {
      setRenameError("Enter a name for this favourite.");
      return;
    }
    blurActiveKeyboard();
    onRenameFavourite?.(favId, trimmed);
    setRenamingId(null);
    setRenameText("");
    setRenameError("");
  };

  return (
    <ScreenFrame screenKey="favourites">
      <TopBar onBack={onBack} backLabel="Back" title="Favourites" />

      <div className="pc-body" style={{ gap: "18px", paddingBottom: "8px" }}>
        <div>
          <h1 className="pc-pages-heading-sm">Favourites</h1>
          <p className="pc-pages-meta" style={{ marginTop: "6px" }}>
            {safeFavourites.length} of {MAX_FAVOURITES} saved
          </p>
        </div>

        {safeFavourites.length === 0 ? (
          <Sentence size="lg">
            No favourites yet. After you check or log a meal, tap &ldquo;Save favourite&rdquo; to
            log it again in one tap.
          </Sentence>
        ) : (
          <div className="pc-list">
            {safeFavourites.map((fav) => {
              const summary = formatFavouriteSummary(fav);
              const warningText = getFavouriteWarning(fav, {
                allergies: normalizedAllergies,
                dislikes,
                diet
              });
              const isRenaming = renamingId === fav.id;
              const chosenMealType = getChosenSlot(fav);

              return (
                <div key={fav.id} className="pc-fav-row">
                  <div className="pc-fav-top">
                    <div className="pc-fav-info">
                      <span className="pc-fav-title">{fav.name || summary.name}</span>
                      <span className="pc-fav-sub">
                        {summary.mealLabel} · {summary.kcalText}
                      </span>
                      <span className="pc-fav-sub">{summary.macrosText}</span>
                      {summary.missingMacrosNotice && (
                        <span className="pc-fav-sub">{summary.missingMacrosNotice}</span>
                      )}
                      {summary.dishesText && (
                        <span className="pc-fav-sub">{summary.dishesText}</span>
                      )}
                      {warningText && (
                        <span className="pc-pages-error" style={{ fontSize: "13px" }}>
                          {warningText}
                        </span>
                      )}
                    </div>

                    {!isRenaming && (
                      <button
                        type="button"
                        className="pc-row-action-btn pc-row-action-btn--primary"
                        onClick={() => onLogFavourite?.(fav, chosenMealType)}
                      >
                        Log
                      </button>
                    )}
                  </div>

                  {isRenaming ? (
                    <form
                      className="pc-inline-editor"
                      style={{ borderBottom: 0, paddingBottom: 4 }}
                      onSubmit={(e) => handleRenameSubmit(e, fav.id)}
                      noValidate
                    >
                      <label className="pc-field" htmlFor={`rename-fav-${fav.id}`}>
                        Favourite name
                        <input
                          id={`rename-fav-${fav.id}`}
                          type="text"
                          enterKeyHint="send"
                          className="pc-input"
                          maxLength={MAX_FAVOURITE_NAME_LENGTH}
                          value={renameText}
                          onChange={(e) => {
                            setRenameText(e.target.value);
                            if (renameError) setRenameError("");
                          }}
                          autoFocus
                        />
                      </label>
                      {renameError && (
                        <p className="pc-pages-error" role="alert">
                          {renameError}
                        </p>
                      )}
                      <div className="pc-inline-actions">
                        <Button
                          type="submit"
                          variant="primary"
                          disabled={!renameText.trim()}
                          onPointerDown={(e) => {
                            if (renameText.trim()) e.preventDefault();
                          }}
                        >
                          Save
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            setRenamingId(null);
                            setRenameError("");
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="pc-fav-controls">
                      <label className="pc-fav-meal-label" htmlFor={`fav-slot-${fav.id}`}>
                        <span className="sr-only">Log as</span>
                        <select
                          id={`fav-slot-${fav.id}`}
                          className="pc-fav-meal-select"
                          aria-label={`Meal for ${fav.name || summary.name}`}
                          value={chosenMealType}
                          onChange={(e) => {
                            const nextSlot = e.target.value;
                            setMealChoices((prev) => ({ ...prev, [fav.id]: nextSlot }));
                          }}
                        >
                          {MEAL_TYPES.map((slot) => (
                            <option key={slot} value={slot}>
                              {getMealLabel(slot)}
                            </option>
                          ))}
                        </select>
                      </label>
                      {onRenameFavourite && (
                        <button
                          type="button"
                          className="pc-row-action-btn"
                          onClick={() => startRename(fav)}
                        >
                          Rename
                        </button>
                      )}
                      {onRemoveFavourite && (
                        <button
                          type="button"
                          className="pc-row-action-btn pc-row-action-btn--danger"
                          aria-label={`Remove ${fav.name || summary.name}`}
                          onClick={() => onRemoveFavourite(fav.id, fav)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="pc-spacer" />
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
