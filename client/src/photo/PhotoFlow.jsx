import React, { useEffect, useState } from "react";
import { CameraScreen } from "./CameraScreen.jsx";
import { NO_FOOD_MESSAGE } from "./checkLogLogic.js";
import { CheckLogScreen } from "./CheckLogScreen.jsx";
import { FixScreen } from "./FixScreen.jsx";
import { ReadingScreen } from "./ReadingScreen.jsx";
import { ResultScreen } from "./ResultScreen.jsx";

export function PhotoFlow({
  mode = "camera",
  checkMode,
  source = "photo",
  mealType,
  targetDayKey = "",
  todayKey = "",
  photoUrl,
  foundItems = [],
  items,
  checkingStatus = "",
  menuDishes = [],
  currentMealMenuDishes = [],
  menuDay = null,
  allergies = [],
  dislikes = [],
  diet = "nonveg",
  favourites = [],
  rememberedProducts = [],
  recentOutsideFoods = [],
  productCandidatesByItem = null,
  dishMemory = null,
  onRememberProduct,
  onRecordOutsideFood,
  onRecordDishMemory,
  onResolveProduct,
  onPacketPhoto,
  isFavouriteSaved = false,
  noFoodFound = false,
  isWrongFile = false,
  loggedMeal,
  dayTotals,
  targets,
  deviceId = "",
  isOffline = false,
  backupConfigured = false,
  freeGeminiConfigured,
  onSelectFile,
  onChooseAnother,
  onTypeInstead,
  onChangeMealType,
  onCancel,
  onBack,
  onUndo,
  onUndoEdit,
  onDeleteMeal,
  onRemoveLastDish,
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
  initialSelectedIndex,
  onSubmitCommand,
  isCommandBusy = false,
  commandNotice = "",
  initialAddOpen = false,
  onOpenFoodSearch
}) {
  const [inlineFixIndex, setInlineFixIndex] = useState(null);

  useEffect(() => {
    setInlineFixIndex(null);
  }, [mode, loggedMeal?.id]);

  if (mode === "camera") {
    return (
      <CameraScreen
        mealType={mealType || loggedMeal?.mealType || "dinner"}
        targetDayKey={targetDayKey}
        todayKey={todayKey}
        onChangeMealType={onChangeMealType}
        onSelectFile={onSelectFile}
        onTypeInstead={onTypeInstead}
        onChooseAnother={onChooseAnother}
        isWrongFile={isWrongFile}
        backupConfigured={backupConfigured}
        freeGeminiConfigured={freeGeminiConfigured}
        onCancel={onCancel}
        errorMessage={errorMessage}
      />
    );
  }

  const resolvedItemsForGuard = Array.isArray(items)
    ? items
    : Array.isArray(loggedMeal?.items)
      ? loggedMeal.items
      : [];

  // Item 14: photo with 0 food items shows exact message and never auto-opens an empty check screen
  if (
    noFoodFound ||
    ((mode === "check" || mode === "draft") &&
      source === "photo" &&
      resolvedItemsForGuard.length === 0 &&
      !errorMessage)
  ) {
    return (
      <ReadingScreen
        photoUrl={photoUrl}
        foundItems={[]}
        errorMessage={NO_FOOD_MESSAGE}
        onCancel={onCancel}
        onRetry={onRetry || onCancel}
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
        onOpenFoodSearch={onOpenFoodSearch}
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

    return (
      <CheckLogScreen
        mode={resolvedCheckMode}
        source={resolvedSource}
        mealType={mealType || loggedMeal?.mealType || "dinner"}
        targetDayKey={targetDayKey}
        todayKey={todayKey}
        photoUrl={photoUrl || ""}
        items={resolvedItemsForGuard}
        checkingStatus={checkingStatus}
        loggedMeal={loggedMeal}
        menuDishes={menuDishes}
        currentMealMenuDishes={currentMealMenuDishes}
        menuDay={menuDay}
        allergies={allergies}
        dislikes={dislikes}
        diet={diet}
        favourites={favourites}
        rememberedProducts={rememberedProducts}
        recentOutsideFoods={recentOutsideFoods}
        productCandidatesByItem={productCandidatesByItem}
        dishMemory={dishMemory}
        onRememberProduct={onRememberProduct}
        onRecordOutsideFood={onRecordOutsideFood}
        onRecordDishMemory={onRecordDishMemory}
        onResolveProduct={onResolveProduct}
        onPacketPhoto={onPacketPhoto}
        isFavouriteSaved={isFavouriteSaved}
        canSaveFavourite={canSaveFavourite}
        dayTotals={dayTotals || { kcal: 0, protein: 0 }}
        targets={targets || null}
        deviceId={deviceId}
        isOffline={isOffline}
        onChangeDraft={onChangeDraft}
        onChangeMealType={onChangeMealType}
        onSaveFavourite={onSaveFavourite}
        onUndoEdit={onUndoEdit}
        onDeleteMeal={onDeleteMeal}
        onRemoveLastDish={onRemoveLastDish}
        onSubmit={onSubmit}
        onSecondary={onSecondary || onCancel}
        onBack={onBack || onCancel}
        onSubmitCommand={onSubmitCommand}
        isCommandBusy={isCommandBusy}
        commandNotice={commandNotice}
        initialAddOpen={initialAddOpen}
      />
    );
  }

  if (mode === "fix" || (mode === "result" && inlineFixIndex !== null)) {
    const isInlineFromResult = mode === "result" && inlineFixIndex !== null;
    return (
      <FixScreen
        mealType={mealType || loggedMeal?.mealType}
        targetDayKey={targetDayKey}
        todayKey={todayKey}
        loggedMeal={loggedMeal}
        menuDishes={currentMealMenuDishes.length > 0 ? currentMealMenuDishes : menuDishes}
        allergies={allergies}
        dislikes={dislikes}
        diet={diet}
        favourites={favourites}
        isFavouriteSaved={isFavouriteSaved}
        initialSelectedIndex={
          isInlineFromResult ? inlineFixIndex : initialSelectedIndex
        }
        canSaveFavourite={canSaveFavourite}
        onBack={
          isInlineFromResult ? () => setInlineFixIndex(null) : onBack
        }
        onUndoEdit={onUndoEdit}
        onDeleteMeal={onDeleteMeal}
        onRemoveLastDish={onRemoveLastDish}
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
      targetDayKey={targetDayKey}
      todayKey={todayKey}
      photoUrl={photoUrl}
      loggedMeal={loggedMeal}
      dayTotals={dayTotals}
      targets={targets}
      favourites={favourites}
      isFavouriteSaved={isFavouriteSaved}
      canSaveFavourite={canSaveFavourite}
      onSaveFavourite={onSaveFavourite}
      onUndo={onUndo}
      onSelectItem={(index) => setInlineFixIndex(index)}
    />
  );
}
