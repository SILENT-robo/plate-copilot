import React, { useEffect, useState } from "react";
import { prioritizeMenuDishes, searchFoods } from "../lib/foodsClient.js";
import { capitalizeFoodName } from "../lib/nutrition.js";
import { SearchIcon } from "./Icons.jsx";

function parseOptionalNonNegative(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, value: null };
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return { valid: false, value: null };
  return { valid: true, value: num };
}

export function AddItemForm({ todayMenuDishes = [], onAdd, onPickMatch, onCancel }) {
  const [name, setName] = useState("");
  const [amountText, setAmountText] = useState("");
  const [kcalInput, setKcalInput] = useState("");
  const [proteinInput, setProteinInput] = useState("");
  const [validationError, setValidationError] = useState("");
  const [matches, setMatches] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

  useEffect(() => {
    const query = name.trim();
    if (!query) {
      setMatches([]);
      setIsSearching(false);
      return undefined;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsSearching(true);
      try {
        const raw = await searchFoods(query, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setMatches(prioritizeMenuDishes(raw, todayMenuDishes));
        }
      } catch {
        if (!controller.signal.aborted) {
          setMatches([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [name, todayMenuDishes]);

  const handleSubmit = (event) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setValidationError("Enter a food name.");
      return;
    }

    const parsedKcal = parseOptionalNonNegative(kcalInput);
    if (!parsedKcal.valid) {
      setValidationError("Calories must be 0 or higher, or left blank.");
      return;
    }

    const parsedProtein = parseOptionalNonNegative(proteinInput);
    if (!parsedProtein.valid) {
      setValidationError("Protein must be 0 or higher, or left blank.");
      return;
    }

    setValidationError("");
    onAdd({
      name: trimmedName,
      amountText: amountText.trim() || "1 serving",
      kcal: parsedKcal.value,
      protein: parsedProtein.value
    });
  };

  return (
    <form className="card add-item-card" onSubmit={handleSubmit} noValidate>
      <div className="form-grid">
        {todayMenuDishes.length > 0 && (
          <div className="field">
            <span className="field-label">Today&apos;s menu dishes</span>
            <div className="menu-chips-row">
              {todayMenuDishes.slice(0, 8).map((dish) => (
                <button
                  key={dish}
                  type="button"
                  className="menu-chip-btn"
                  onClick={() => setName(capitalizeFoodName(dish))}
                >
                  {capitalizeFoodName(dish)}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="field">
          <label htmlFor="add-item-name" className="field-label">
            Search or enter food name
          </label>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <SearchIcon size={18} />
            <input
              id="add-item-name"
              type="text"
              className="field-input"
              placeholder="e.g. Boiled egg, Yellow dal"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
        </div>

        {(isSearching || matches.length > 0) && (
          <div className="food-search-box" aria-label="Typical food matches">
            <span className="brand-subtitle">
              {isSearching
                ? "Searching typical values..."
                : "Tap a typical value match, or keep typing to enter manually:"}
            </span>
            {matches.length > 0 && (
              <ul className="food-match-list">
                {matches.map((match) => (
                  <li key={match.dish}>
                    <button
                      type="button"
                      className="food-match-btn"
                      onClick={() => onPickMatch?.(match)}
                    >
                      <span>
                        <strong>{capitalizeFoodName(match.dish)}</strong>
                        {match.isOnTodayMenu && (
                          <span className="menu-match-badge">Today&apos;s menu</span>
                        )}
                      </span>
                      <span className="brand-subtitle num">
                        {match.defaultGrams} g · {Math.round((match.defaultGrams * (match.per100g?.kcal || 0)) / 100)} kcal
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="field">
          <label htmlFor="add-item-amount" className="field-label">
            Amount (for manual entry)
          </label>
          <input
            id="add-item-amount"
            type="text"
            className="field-input"
            placeholder="e.g. 1 piece or 1 katori"
            maxLength={40}
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
          />
        </div>

        <div className="form-grid form-grid-two">
          <div className="field">
            <label htmlFor="add-item-kcal" className="field-label">
              Calories (kcal, optional)
            </label>
            <input
              id="add-item-kcal"
              type="number"
              inputMode="numeric"
              min="0"
              step="1"
              className="field-input"
              placeholder="Leave blank if unknown"
              value={kcalInput}
              onChange={(e) => setKcalInput(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="add-item-protein" className="field-label">
              Protein (g, optional)
            </label>
            <input
              id="add-item-protein"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.5"
              className="field-input"
              placeholder="Leave blank if unknown"
              value={proteinInput}
              onChange={(e) => setProteinInput(e.target.value)}
            />
          </div>
        </div>
      </div>

      {validationError && (
        <p role="alert" style={{ color: "var(--color-danger)", fontSize: "var(--text-sm)", margin: "8px 0 0" }}>
          {validationError}
        </p>
      )}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary">
          Save manual item
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
