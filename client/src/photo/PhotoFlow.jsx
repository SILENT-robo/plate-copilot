import React, { useEffect, useState } from "react";
import { CameraScreen } from "./CameraScreen.jsx";
import { ReadingScreen } from "./ReadingScreen.jsx";
import { ResultScreen } from "./ResultScreen.jsx";
import { FixScreen } from "./FixScreen.jsx";

export function PhotoFlow({
  mode = "camera",
  mealType,
  photoUrl,
  foundItems = [],
  loggedMeal,
  dayTotals,
  targets,
  onSelectFile,
  onCancel,
  onBack,
  onUndo,
  onUpdateMeal,
  onRemoveItem,
  onSaveFavourite,
  canSaveFavourite = true,
  onDone,
  onOpenAskForFix,
  errorMessage,
  onRetry,
  initialSelectedIndex
}) {
  const [inlineFixIndex, setInlineFixIndex] = useState(null);

  useEffect(() => {
    setInlineFixIndex(null);
  }, [mode, loggedMeal?.id]);

  if (mode === "camera") {
    return (
      <CameraScreen
        onSelectFile={onSelectFile}
        onCancel={onCancel}
        errorMessage={errorMessage}
      />
    );
  }

  if (mode === "reading") {
    return (
      <ReadingScreen
        photoUrl={photoUrl}
        foundItems={foundItems}
        errorMessage={errorMessage}
        onCancel={onCancel}
        onRetry={onRetry}
      />
    );
  }

  if (mode === "fix" || (mode === "result" && inlineFixIndex !== null)) {
    const isInlineFromResult = mode === "result" && inlineFixIndex !== null;
    return (
      <FixScreen
        mealType={mealType || loggedMeal?.mealType}
        loggedMeal={loggedMeal}
        initialSelectedIndex={
          isInlineFromResult ? inlineFixIndex : initialSelectedIndex
        }
        canSaveFavourite={canSaveFavourite}
        onBack={
          isInlineFromResult ? () => setInlineFixIndex(null) : onBack
        }
        onUndo={onUndo}
        onUpdateMeal={onUpdateMeal}
        onRemoveItem={onRemoveItem}
        onSaveFavourite={onSaveFavourite}
        onDone={onDone}
        onOpenAskForFix={onOpenAskForFix}
      />
    );
  }

  return (
    <ResultScreen
      mealType={mealType || loggedMeal?.mealType}
      photoUrl={photoUrl}
      loggedMeal={loggedMeal}
      dayTotals={dayTotals}
      targets={targets}
      onUndo={onUndo}
      onSelectItem={(index) => setInlineFixIndex(index)}
    />
  );
}
