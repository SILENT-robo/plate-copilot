import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isVagueDishName } from "../../data/dishMatch.js";
import { findDishSpec } from "../../data/dishesTable.js";
import {
  ALLERGEN_OPTIONS,
  ALLERGY_BANNER_TEXT,
  DISH_ALLERGEN_MAP,
  cleanDishName,
  getAllergenLabel,
  getDishAllergenInfo,
  getMealAllergenInfo,
  matchesUserAllergyOrDislike
} from "../src/lib/allergens.js";
import { analyzePlatePhoto } from "../src/lib/analyzeClient.js";
import { describeMeal } from "../src/lib/describeClient.js";
import { searchFoods } from "../src/lib/foodsClient.js";
import { resolveFoods } from "../src/lib/foodsResolveClient.js";
import { uploadCanteenFile, uploadMenuFile } from "../src/lib/menuClient.js";
import { generateDayPlan } from "../src/lib/planClient.js";
import { logMealFromText } from "../src/lib/textLogClient.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DISHES_CSV_PATH = path.resolve(__dirname, "../../data/dishes.csv");

function parseDishesCsvWithAllergens(csvText) {
  const lines = csvText.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const header = lines[0].split(",").map((c) => c.trim());
  const dishIdx = header.indexOf("dish");
  const otherIdx = header.indexOf("other_names");
  const allergenIdx = header.indexOf("allergens");
  assert.notEqual(dishIdx, -1, "dishes.csv must have dish column");
  assert.notEqual(otherIdx, -1, "dishes.csv must have other_names column");
  assert.notEqual(allergenIdx, -1, "dishes.csv must have allergens column");

  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(",");
    const dish = (cols[dishIdx] || "").trim();
    if (!dish) continue;
    const otherNames = (cols[otherIdx] || "")
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);
    const allergens = (cols[allergenIdx] || "")
      .split("|")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    rows.push({ dish, otherNames, allergens });
  }
  return rows;
}

test("ALLERGEN_OPTIONS exposes all 10 canonical allergens and ALLERGY_BANNER_TEXT matches rule", () => {
  const ids = ALLERGEN_OPTIONS.map((opt) => opt.id);
  assert.deepEqual(ids, [
    "milk",
    "egg",
    "peanut",
    "tree_nuts",
    "wheat",
    "soya",
    "fish",
    "shellfish",
    "sesame",
    "mustard"
  ]);
  assert.equal(
    ALLERGY_BANNER_TEXT,
    "A mess menu may not list every ingredient. If you have an allergy, check with the mess staff."
  );
});

test("DISH_ALLERGEN_MAP stays synced 1-to-1 with non-vague rows/aliases in data/dishes.csv and excludes vague names", () => {
  const csvText = fs.readFileSync(DISHES_CSV_PATH, "utf8");
  const rows = parseDishesCsvWithAllergens(csvText);
  assert.ok(rows.length >= 150);

  for (const row of rows) {
    const expected = [...new Set(row.allergens)].sort();
    const mainKey = cleanDishName(row.dish);
    const mainSpec = findDishSpec(row.dish);
    if (isVagueDishName(row.dish)) {
      assert.equal(mainKey in DISH_ALLERGEN_MAP, false, `Vague dish must not be in DISH_ALLERGEN_MAP: ${row.dish}`);
      assert.equal(mainSpec.allergensKnown, false, `Vague dish must have allergensKnown: false: ${row.dish}`);
      assert.deepEqual(mainSpec.allergens, [], `Vague dish must not return allergens: ${row.dish}`);
    } else {
      assert.ok(mainKey in DISH_ALLERGEN_MAP, `Missing dish in DISH_ALLERGEN_MAP: ${row.dish}`);
      assert.deepEqual(
        [...DISH_ALLERGEN_MAP[mainKey]].sort(),
        expected,
        `Allergen mismatch for dish ${row.dish}`
      );
      assert.equal(mainSpec.allergensKnown, true, `Precise dish must have allergensKnown: true: ${row.dish}`);
    }

    for (const alias of row.otherNames) {
      const aliasKey = cleanDishName(alias);
      const aliasSpec = findDishSpec(alias);
      if (isVagueDishName(alias)) {
        assert.equal(aliasKey in DISH_ALLERGEN_MAP, false, `Vague alias must not be in DISH_ALLERGEN_MAP: ${alias}`);
        assert.equal(aliasSpec.allergensKnown, false, `Vague alias must have allergensKnown: false: ${alias}`);
        assert.deepEqual(aliasSpec.allergens, [], `Vague alias must not return allergens: ${alias}`);
      } else {
        assert.ok(aliasKey in DISH_ALLERGEN_MAP, `Missing alias in DISH_ALLERGEN_MAP: ${alias}`);
        assert.deepEqual(
          [...DISH_ALLERGEN_MAP[aliasKey]].sort(),
          expected,
          `Allergen mismatch for alias ${alias} of ${row.dish}`
        );
        assert.equal(aliasSpec.allergensKnown, true, `Precise alias must have allergensKnown: true: ${alias}`);
      }
    }
  }
});

test("every one of the 10 canonical allergens works against real data/dishes.csv rows and/or ingredient words", () => {
  const csvText = fs.readFileSync(DISHES_CSV_PATH, "utf8");
  const rows = parseDishesCsvWithAllergens(csvText);

  const fallbackIngredientDishByAllergen = {
    milk: "Paneer Lababdar",
    egg: "Anda Keema Curry",
    peanut: "Moongfali Chikki",
    tree_nuts: "Kaju Katli",
    wheat: "Atta Halwa",
    soya: "Tofu Bhurji",
    fish: "Machli Jhol",
    shellfish: "Prawn Masala",
    sesame: "Til Ladoo",
    mustard: "Sarson Ka Saag"
  };

  for (const opt of ALLERGEN_OPTIONS) {
    const matchingRows = rows.filter((r) => r.allergens.includes(opt.id) && !isVagueDishName(r.dish));
    if (matchingRows.length > 0) {
      const sample = matchingRows[0];
      const info = getDishAllergenInfo(sample.dish, [opt.id]);
      assert.equal(info.inTable, true, `${sample.dish} should be in table`);
      assert.equal(info.isUnknownIngredients, false);
      assert.deepEqual(info.matchedAllergens, [opt.id]);
      assert.equal(info.badgeText, `Contains ${getAllergenLabel(opt.id)}`);

      const preciseAlias = matchingRows.flatMap((r) => r.otherNames).find((a) => !isVagueDishName(a));
      if (preciseAlias) {
        const aliasInfo = getDishAllergenInfo(preciseAlias, [opt.id]);
        assert.equal(aliasInfo.inTable, true, `${preciseAlias} should be in table for ${opt.id}`);
        assert.equal(aliasInfo.badgeText, `Contains ${getAllergenLabel(opt.id)}`);
      }
    }

    const unknownDish = fallbackIngredientDishByAllergen[opt.id];
    const unknownInfo = getDishAllergenInfo(unknownDish, [opt.id]);
    assert.equal(unknownInfo.inTable, false);
    assert.equal(unknownInfo.isUnknownIngredients, true);
    assert.deepEqual(unknownInfo.matchedAllergens, [opt.id]);
    assert.equal(unknownInfo.badgeText, `May contain ${getAllergenLabel(opt.id)}`);
  }
});

test("getDishAllergenInfo handles multi-allergen dishes, unknown dishes, and no-allergy users", () => {
  const multi = getDishAllergenInfo("Butter Naan", ["milk", "wheat"]);
  assert.equal(multi.inTable, true);
  assert.deepEqual(multi.matchedAllergens, ["milk", "wheat"]);
  assert.equal(multi.badgeText, "Contains Milk, Wheat");
  assert.equal(multi.isUnknownIngredients, false);

  const safeKnown = getDishAllergenInfo("Steamed Rice", ["milk", "wheat"]);
  assert.equal(safeKnown.inTable, true);
  assert.deepEqual(safeKnown.matchedAllergens, []);
  assert.equal(safeKnown.isUnknownIngredients, false);
  assert.equal(safeKnown.badgeText, null);

  const unknownNoHint = getDishAllergenInfo("Hostel Special Mystery Gravy", ["peanut"]);
  assert.equal(unknownNoHint.inTable, false);
  assert.equal(unknownNoHint.isUnknownIngredients, true);
  assert.deepEqual(unknownNoHint.matchedAllergens, []);
  assert.equal(unknownNoHint.badgeText, "Ingredients not known");

  // Word-boundary check: eggplant must NOT match egg
  const eggplant = getDishAllergenInfo("Stuffed Eggplant", ["egg"]);
  assert.equal(eggplant.inTable, false);
  assert.equal(eggplant.isUnknownIngredients, true);
  assert.deepEqual(eggplant.matchedAllergens, []);
  assert.equal(eggplant.badgeText, "Ingredients not known");

  // User with no allergies sees no badges and no unknown-ingredient flag
  const noUserAllergies = getDishAllergenInfo("Hostel Special Mystery Gravy", []);
  assert.equal(noUserAllergies.isUnknownIngredients, false);
  assert.equal(noUserAllergies.badgeText, null);
});

test("matchesUserAllergyOrDislike excludes matching allergens, unknown dishes (when allergic), and dislikes", () => {
  assert.equal(matchesUserAllergyOrDislike("Paneer Butter Masala", ["milk"], []), true);
  assert.equal(matchesUserAllergyOrDislike("Mystery Mess Sabzi", ["milk"], []), true);
  assert.equal(matchesUserAllergyOrDislike("Yellow Dal", ["milk"], []), false);
  assert.equal(matchesUserAllergyOrDislike("Yellow Dal", ["milk"], ["dal"]), true);
  assert.equal(matchesUserAllergyOrDislike("Mystery Mess Sabzi", [], []), false);
});

test("getMealAllergenInfo flags favourites and Same-as-last-time meals with Contains or Ingredients not known", () => {
  // Known allergen in meal -> "Contains Milk"
  const milkMeal = getMealAllergenInfo(
    [{ item: "Chapati" }, { item: "Dal Makhani" }],
    ["milk"]
  );
  assert.deepEqual(milkMeal.matchedAllergens, ["milk"]);
  assert.equal(milkMeal.badgeText, "Contains Milk");

  // Unknown-ingredient dish -> "Ingredients not known"
  const unknownMeal = getMealAllergenInfo(
    [{ item: "Steamed Rice" }, { item: "Hostel Special Mystery Gravy" }],
    ["milk"]
  );
  assert.deepEqual(unknownMeal.matchedAllergens, []);
  assert.equal(unknownMeal.isUnknownIngredients, true);
  assert.equal(unknownMeal.badgeText, "Ingredients not known");

  // Inferred allergen in unknown dish (Paneer Curry) -> "May contain Milk"
  const inferredMeal = getMealAllergenInfo(
    [{ item: "Chapati" }, { item: "Paneer Curry" }],
    ["milk"]
  );
  assert.deepEqual(inferredMeal.matchedAllergens, ["milk"]);
  assert.equal(inferredMeal.badgeText, "May contain Milk");

  // Safe meal -> null
  const safeMeal = getMealAllergenInfo(
    [{ item: "Chapati" }, { item: "Yellow Dal" }],
    ["milk"]
  );
  assert.equal(safeMeal.badgeText, null);

  // No allergies -> null
  assert.equal(
    getMealAllergenInfo([{ item: "Dal Makhani" }], []).badgeText,
    null
  );
});

test("reviewed dishes.csv allergen rules cover curries, sweets, battered foods, and tempered dishes", () => {
  assert.equal(getDishAllergenInfo("Chicken Curry", ["milk"]).badgeText, "Contains Milk");
  assert.equal(getDishAllergenInfo("Dum Aloo", ["milk"]).badgeText, "Contains Milk");
  assert.equal(getDishAllergenInfo("Boondi Laddu", ["milk", "tree_nuts"]).badgeText, "Contains Milk, Tree nuts");
  assert.equal(getDishAllergenInfo("Fish Fry", ["fish", "wheat"]).badgeText, "Contains Wheat, Fish");
  assert.equal(getDishAllergenInfo("Kootu", ["mustard"]).badgeText, "Contains Mustard");
  assert.equal(getDishAllergenInfo("Masala Dosa", ["mustard"]).badgeText, "Contains Mustard");
  assert.equal(getDishAllergenInfo("Aloo Bonda", ["mustard"]).badgeText, "Contains Mustard");
  assert.equal(getDishAllergenInfo("Tomato Rice", ["mustard"]).badgeText, "Contains Mustard");
});

test("no client network helper sends allergies or dislikes in any HTTP request", async () => {
  const capturedRequests = [];
  const spyFetch = async (url, init = {}) => {
    capturedRequests.push({ url, init });
    if (url.startsWith("/api/plan")) {
      return new Response(
        JSON.stringify({
          meals: { breakfast: [], lunch: [], snacks: [], dinner: [] },
          canteenAddOns: [],
          totals: { kcal: 2000, protein: 70, carbs: 250, fat: 60 },
          mealTotals: {
            breakfast: { kcal: 500, protein: 15, carbs: 70, fat: 15 },
            lunch: { kcal: 700, protein: 25, carbs: 90, fat: 20 },
            snacks: { kcal: 200, protein: 5, carbs: 30, fat: 5 },
            dinner: { kcal: 600, protein: 25, carbs: 60, fat: 20 }
          },
          offTarget: false
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        items: [],
        days: [],
        totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 }
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  await generateDayPlan({
    dateKey: "2026-12-28",
    targets: { kcal: 2000, protein: 70, carbs: 250, fat: 60 },
    menu: {
      uploadedAt: Date.now(),
      days: [
        {
          day: "any",
          meals: {
            breakfast: [{ id: "1", dish: "Idli", type: "veg" }],
            lunch: [{ id: "2", dish: "Yellow Dal", type: "veg" }],
            snacks: [{ id: "3", dish: "Banana", type: "veg" }],
            dinner: [{ id: "4", dish: "Steamed Rice", type: "veg" }]
          }
        }
      ]
    },
    canteen: { uploadedAt: Date.now(), items: [] },
    diet: "veg",
    allergies: ["tree_nuts", "shellfish"],
    dislikes: ["okra"],
    fetchImpl: spyFetch
  });

  await analyzePlatePhoto({
    blob: new Blob(["fake"], { type: "image/jpeg" }),
    filename: "plate.jpg",
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    hints: ["Yellow Dal"],
    allergies: ["tree_nuts", "shellfish"],
    fetchImpl: spyFetch
  });

  await searchFoods("dal", {
    allergies: ["tree_nuts", "shellfish"],
    fetchImpl: spyFetch
  });

  await logMealFromText({
    text: "1 katori yellow dal",
    hints: ["Yellow Dal"],
    allergies: ["tree_nuts", "shellfish"],
    fetchImpl: spyFetch
  });

  const pdf = Object.assign(new Blob(["%PDF-1.4"], { type: "application/pdf" }), { name: "m.pdf" });
  await uploadMenuFile({ file: pdf, allergies: ["tree_nuts"], fetchImpl: spyFetch });
  await uploadCanteenFile({ file: pdf, allergies: ["tree_nuts"], fetchImpl: spyFetch });

  await describeMeal({
    text: "1 katori yellow dal",
    hints: ["Yellow Dal"],
    allergies: ["tree_nuts", "shellfish"],
    fetchImpl: spyFetch
  });

  await describeMeal({
    audioBlob: new Blob(["RIFFfakewav"], { type: "audio/wav" }),
    hints: ["Yellow Dal"],
    allergies: ["tree_nuts", "shellfish"],
    fetchImpl: spyFetch
  });

  await resolveFoods(["Yellow Dal"], {
    allergies: ["tree_nuts", "shellfish"],
    fetchImpl: spyFetch
  });

  assert.equal(capturedRequests.length, 9);
  for (const req of capturedRequests) {
    assert.equal(/allerg|tree_nuts|shellfish|dislike/i.test(req.url), false, `URL leaked allergy: ${req.url}`);
    const serializedHeaders = JSON.stringify(req.init.headers || {});
    assert.equal(/allerg|tree_nuts|shellfish|dislike/i.test(serializedHeaders), false);
    if (typeof req.init.body === "string") {
      assert.equal(/allerg|tree_nuts|shellfish|dislike/i.test(req.init.body), false, `Body leaked allergy: ${req.init.body}`);
    } else if (req.init.body instanceof FormData) {
      assert.equal(req.init.body.has("allergies"), false);
      assert.equal(req.init.body.has("dislikes"), false);
      for (const [k, v] of req.init.body.entries()) {
        if (typeof v === "string") {
          assert.equal(/allerg|tree_nuts|shellfish|dislike/i.test(`${k}=${v}`), false);
        }
      }
    }
  }
});
