import React, { useState } from "react";
import { getMealAllergenInfo, normalizeAllergies } from "../lib/allergens.js";
import { MAX_FAVOURITES, MAX_FAVOURITE_NAME_LENGTH } from "../lib/quickLog.js";
import { Button, Disclaimer, ScreenFrame, Sentence, TopBar } from "../ui/index.js";
import { formatFavouriteSummary } from "./pagesHelpers.js";
import "./pages.css";

/**
 * FavouritesScreen — list saved favourites with one-tap Log, inline rename, and remove.
 */
export function FavouritesScreen({
  favourites = [],
  allergies = [],
  onBack,
  onLogFavourite,
  onRenameFavourite,
  onRemoveFavourite
}) {
  const [renamingId, setRenamingId] = useState(null);
  const [renameText, setRenameText] = useState("");
  const [renameError, setRenameError] = useState("");

  const safeFavourites = Array.isArray(favourites) ? favourites : [];
  const normalizedAllergies = normalizeAllergies(allergies);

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
            No favourites yet. After you log a meal, tap &ldquo;Save as favourite&rdquo; on the
            result or fix screen to log it again in one tap.
          </Sentence>
        ) : (
          <div className="pc-list">
            {safeFavourites.map((fav) => {
              const summary = formatFavouriteSummary(fav);
              const allergyInfo =
                normalizedAllergies.length > 0
                  ? getMealAllergenInfo(fav.items || [], normalizedAllergies)
                  : null;
              const isRenaming = renamingId === fav.id;

              return (
                <div key={fav.id} className="pc-fav-row">
                  <div className="pc-fav-top">
                    <div className="pc-fav-info">
                      <span className="pc-fav-title">{fav.name || summary.name}</span>
                      <span className="pc-fav-sub">
                        {summary.mealLabel} · {summary.kcalText} · {summary.proteinText}
                      </span>
                      {summary.dishesText && (
                        <span className="pc-fav-sub">{summary.dishesText}</span>
                      )}
                      {allergyInfo?.badgeText && (
                        <span className="pc-pages-error" style={{ fontSize: "13px" }}>
                          {allergyInfo.badgeText}
                        </span>
                      )}
                    </div>

                    {!isRenaming && (
                      <button
                        type="button"
                        className="pc-row-action-btn pc-row-action-btn--primary"
                        onClick={() => onLogFavourite?.(fav)}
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
                        <Button type="submit" variant="primary" disabled={!renameText.trim()}>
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
                          onClick={() => onRemoveFavourite(fav.id)}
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
