import React, { useEffect, useState } from "react";
import { CameraScreen } from "./CameraScreen.jsx";
import { CheckLogScreen } from "./CheckLogScreen.jsx";
import { FixScreen } from "./FixScreen.jsx";
import { ReadingScreen } from "./ReadingScreen.jsx";
import { ResultScreen } from "./ResultScreen.jsx";

export function PhotoFlow({
  mode = "camera",
  checkMode,
  source = "photo",
  mealType,
  photoUrl,
  foundItems = [],
  items,
  menuDishes = [],
  loggedMeal,
  dayTotals,
  targets,
  deviceId = "",
  isOffline = false,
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
  onChangeDraft,
  onSubmit,
  onSecondary,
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

  const hasCheckLogProps = Boolean(onSubmit || onChangeDraft || Array.isArray(items));
  if (
    mode === "check" ||
    mode === "draft" ||
    mode === "edit" ||
    ((mode === "result" || mode === "fix") && hasCheckLogProps)
  ) {
    const resolvedCheckMode =
      checkMode || (mode === "edit" || mode === "fix" ? "edit" : "draft");
    const resolvedSource =
      source || (resolvedCheckMode === "edit" ? "edit" : "photo");
    const resolvedItems = Array.isArray(items)
      ? items
      : Array.isArray(loggedMeal?.items)
        ? loggedMeal.items
        : [];

    return (
      <CheckLogScreen
        mode={resolvedCheckMode}
        source={resolvedSource}
        mealType={mealType || loggedMeal?.mealType || "dinner"}
        photoUrl={photoUrl || ""}
        items={resolvedItems}
        menuDishes={menuDishes}
        dayTotals={dayTotals || { kcal: 0, protein: 0 }}
        targets={targets || null}
        deviceId={deviceId}
        isOffline={isOffline}
        onChangeDraft={onChangeDraft}
        onSubmit={onSubmit}
        onSecondary={onSecondary || onCancel}
        onBack={onBack || onCancel}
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
