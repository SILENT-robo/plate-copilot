import React, { useState } from "react";

function parseOptionalNonNegative(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, value: null };
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return { valid: false, value: null };
  return { valid: true, value: num };
}

export function AddItemForm({ onAdd, onCancel }) {
  const [name, setName] = useState("");
  const [amountText, setAmountText] = useState("");
  const [kcalInput, setKcalInput] = useState("");
  const [proteinInput, setProteinInput] = useState("");
  const [validationError, setValidationError] = useState("");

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
        <div className="field">
          <label htmlFor="add-item-name" className="field-label">
            Food name
          </label>
          <input
            id="add-item-name"
            type="text"
            className="field-input"
            placeholder="e.g. Boiled egg"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>

        <div className="field">
          <label htmlFor="add-item-amount" className="field-label">
            Amount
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
          Save item
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
