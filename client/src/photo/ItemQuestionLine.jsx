import React from "react";
import { BRAND_ACTION_LABELS } from "../lib/brandFollowUp.js";
import { SOMETHING_ELSE_LABEL } from "../lib/dishFollowUp.js";

/**
 * One shared inline question line for all three follow-up kinds:
 *   - which_dish:  "Not sure. Is it" + 2–4 names + "Something else"
 *   - how_made:    "How was it made?" + prep choices (usual/remembered selected)
 *   - which_brand: "Which ones?" + up to 6 brands + "Type a brand" / "Photograph the packet" / "Not sure"
 *
 * Uses the exact same calm storyboard markup and CSS classes (.pc-check-which*).
 */
export function ItemQuestionLine({
  question,
  displayName,
  disabled = false,
  isTypingBrand = false,
  typedBrandText = "",
  onChooseDish,
  onSomethingElse,
  onChoosePrep,
  onChooseBrand,
  onToggleTypeBrand,
  onChangeTypedBrand,
  onSubmitTypedBrand,
  onPhotoPacket,
  onDismissBrand
}) {
  if (!question || !question.kind) return null;

  const ariaLabel =
    question.kind === "which_dish"
      ? `Which dish is ${displayName}?`
      : question.kind === "how_made"
        ? `How was ${displayName} made?`
        : `Which ones for ${displayName}?`;

  return (
    <div className="pc-check-which" role="group" aria-label={ariaLabel}>
      <div className="pc-check-which-line">
        <span className="pc-check-which-prompt">{question.prompt}</span>

        {question.kind === "which_dish"
          ? (question.choices || []).map((choice) => (
              <button
                key={choice.id || choice.dishName}
                type="button"
                className="pc-check-which-btn"
                disabled={disabled}
                onClick={() => onChooseDish?.(choice)}
              >
                <span>{choice.label}</span>
                {choice.allergenNote ? (
                  <span className="pc-check-which-allergen"> ({choice.allergenNote})</span>
                ) : null}
              </button>
            ))
          : null}

        {question.kind === "which_dish" && question.showSomethingElse ? (
          <button
            type="button"
            className="pc-check-which-link"
            disabled={disabled}
            onClick={() => onSomethingElse?.()}
          >
            {SOMETHING_ELSE_LABEL}
          </button>
        ) : null}

        {question.kind === "how_made"
          ? (question.choices || []).map((choice) => {
              const isSelected = question.selectedChoiceId === choice.id;
              return (
                <button
                  key={choice.id || choice.label}
                  type="button"
                  aria-pressed={isSelected}
                  className={`pc-check-which-btn${isSelected ? " pc-check-which-btn--active" : ""}`}
                  disabled={disabled}
                  onClick={() => onChoosePrep?.(choice, question.groupId)}
                >
                  <span>{choice.label}</span>
                  {choice.allergenNote ? (
                    <span className="pc-check-which-allergen"> ({choice.allergenNote})</span>
                  ) : null}
                </button>
              );
            })
          : null}

        {question.kind === "which_brand"
          ? (question.choices || []).map((prod) => (
              <button
                key={prod.id || prod.displayName || prod.name}
                type="button"
                className="pc-check-which-btn"
                disabled={disabled}
                onClick={() => onChooseBrand?.(prod)}
              >
                <span>{prod.displayName || prod.name}</span>
                {prod.allergenNote ? (
                  <span className="pc-check-which-allergen"> ({prod.allergenNote})</span>
                ) : null}
              </button>
            ))
          : null}

        {question.kind === "which_brand" ? (
          <>
            <button
              type="button"
              className="pc-check-which-link"
              disabled={disabled}
              onClick={() => onToggleTypeBrand?.()}
            >
              {BRAND_ACTION_LABELS.typeBrand}
            </button>
            <button
              type="button"
              className="pc-check-which-link"
              disabled={disabled}
              onClick={() => onPhotoPacket?.()}
            >
              {question.photoActionLabel || BRAND_ACTION_LABELS.photoPacket}
            </button>
            <button
              type="button"
              className="pc-check-which-link"
              disabled={disabled}
              onClick={() => onDismissBrand?.()}
            >
              {BRAND_ACTION_LABELS.notSure}
            </button>
          </>
        ) : null}
      </div>

      {question.kind === "which_brand" && isTypingBrand ? (
        <div className="pc-check-which-type-row">
          <input
            type="text"
            className="pc-check-search-input"
            value={typedBrandText}
            onChange={(e) => onChangeTypedBrand?.(e.target.value)}
            placeholder="Type brand name"
            aria-label={`Type brand for ${displayName}`}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onSubmitTypedBrand?.();
              }
            }}
          />
          <button
            type="button"
            className="pc-check-which-submit"
            disabled={disabled || !typedBrandText.trim()}
            onClick={() => onSubmitTypedBrand?.()}
          >
            {disabled ? "…" : "Use"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
