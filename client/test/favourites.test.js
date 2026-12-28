import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMealFromFavourite,
  createFavouriteFromMeal,
  deleteFavourite,
  getDefaultFavouriteName,
  MAX_FAVOURITES,
  renameFavourite
} from "../src/lib/quickLog.js";

function makeSampleMeal(idx = 1) {
  return {
    id: `meal-${idx}`,
    mealType: "lunch",
    timestamp: new Date(2026, 11, 28, 13, 0).getTime(),
    dayKey: "2026-12-28",
    items: [
      {
        id: `item-${idx}-1`,
        item: "Yellow Dal",
        grams: 150,
        kcal: 165,
        protein: 9.8,
        carbs: 21,
        fat: 4.5,
        per100g: { kcal: 110, protein: 6.5, carbs: 14, fat: 3 },
        nutritionSource: "typical-value"
      },
      {
        id: `item-${idx}-2`,
        item: "Steamed Rice",
        grams: 150,
        kcal: 195,
        protein: 4,
        carbs: 42,
        fat: 0.5,
        per100g: { kcal: 130, protein: 2.7, carbs: 28, fat: 0.3 },
        nutritionSource: "typical-value"
      }
    ]
  };
}

test("getDefaultFavouriteName and createFavouriteFromMeal build clean favourite with fresh IDs", () => {
  const meal = makeSampleMeal(1);
  assert.equal(getDefaultFavouriteName(meal), "Yellow Dal, Steamed Rice");

  const res = createFavouriteFromMeal(meal, "  Hostel Dal Combo  ", [], 1234567890);
  assert.equal(res.ok, true);
  assert.equal(res.error, null);
  assert.equal(res.favourites.length, 1);
  assert.equal(res.favourite.name, "Hostel Dal Combo");
  assert.equal(res.favourite.mealType, "lunch");
  assert.equal(res.favourite.items.length, 2);
  assert.notEqual(res.favourite.items[0].id, meal.items[0].id);

  const emptyRes = createFavouriteFromMeal({ id: "empty", mealType: "lunch", items: [] }, "Empty", []);
  assert.equal(emptyRes.ok, false);
  assert.match(emptyRes.error, /at least one dish/i);
});

test("favourites enforce max 20 limit and support rename and delete", () => {
  let list = [];
  for (let i = 1; i <= MAX_FAVOURITES; i += 1) {
    const res = createFavouriteFromMeal(makeSampleMeal(i), `Fav ${i}`, list, 1000 + i);
    assert.equal(res.ok, true);
    list = res.favourites;
  }
  assert.equal(list.length, 20);

  // 21st favourite must be refused with clear message
  const overflow = createFavouriteFromMeal(makeSampleMeal(21), "Fav 21", list, 2000);
  assert.equal(overflow.ok, false);
  assert.equal(overflow.favourite, null);
  assert.equal(overflow.favourites.length, 20);
  assert.match(overflow.error, /20 favourites/i);

  // Rename validation
  const targetId = list[0].id;
  const blankRename = renameFavourite(list, targetId, "   ");
  assert.equal(blankRename.ok, false);

  const renamed = renameFavourite(list, targetId, "Special Dal Lunch");
  assert.equal(renamed.ok, true);
  assert.equal(renamed.favourites[0].name, "Special Dal Lunch");

  // Deleting one frees a slot for adding another
  const afterDelete = deleteFavourite(renamed.favourites, targetId);
  assert.equal(afterDelete.ok, true);
  assert.equal(afterDelete.favourites.length, 19);

  const addedAgain = createFavouriteFromMeal(makeSampleMeal(22), "Fav 22", afterDelete.favourites);
  assert.equal(addedAgain.ok, true);
  assert.equal(addedAgain.favourites.length, 20);
});

test("buildMealFromFavourite converts favourite into a logged meal with fresh IDs", () => {
  const created = createFavouriteFromMeal(makeSampleMeal(1), "My Lunch", []);
  const fav = created.favourite;

  const logTime = new Date(2026, 11, 29, 20, 15);
  const logged = buildMealFromFavourite(fav, "dinner", logTime);

  assert.ok(logged);
  assert.notEqual(logged.id, fav.id);
  assert.equal(logged.mealType, "dinner");
  assert.equal(logged.dayKey, "2026-12-29");
  assert.equal(logged.timestamp, logTime.getTime());
  assert.equal(logged.items.length, 2);
  assert.notEqual(logged.items[0].id, fav.items[0].id);
  assert.equal(logged.items[0].item, "Yellow Dal");
  assert.equal(logged.items[0].kcal, 165);
  assert.equal(buildMealFromFavourite(null), null);
});

test("Round 5 (item 23): FavouritesScreen lets user choose meal slot, names real save button, and passes fav on remove", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const favSrc = fs.readFileSync(path.resolve(__dirname, "../src/pages/FavouritesScreen.jsx"), "utf8");

  assert.match(favSrc, /Save favourite/);
  assert.doesNotMatch(favSrc, /Save as favourite/);
  assert.match(favSrc, /onLogFavourite\?\.\(fav,\s*chosenMealType\)/);
  assert.match(favSrc, /onRemoveFavourite\(fav\.id,\s*fav\)/);
  assert.match(favSrc, /defaultMealType/);
});
