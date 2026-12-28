import test from "node:test";
import assert from "node:assert/strict";
import {
  CUP_GRAMS,
  CUP_STEP_GRAMS,
  GLASS_GRAMS,
  KATORI_GRAMS,
  MEAL_MAX_SHARE,
  TBSP_GRAMS,
  classifyPortionType,
  computeDishNutrition,
  computeNutritionFromGrams,
  formatPortionAmount,
  formatStoryPortion,
  getMaxPerMeal,
  getHalfServingGrams,
  getPortionStepGrams,
  HALF_SERVING_MULTIPLIER,
  isHalfServingPhrase,
  lookupDishPortion
} from "../src/lib/portions.js";
import { normalizeAnalyzedItem, stepItemPortion } from "../src/lib/nutrition.js";

test("classifyPortionType and step sizes match single portion table rules", () => {
  const chapati = normalizeAnalyzedItem({ item: "Chapati", count: 3, grams: 120, low: 100, high: 140 });
  assert.equal(classifyPortionType(chapati), "countable");
  assert.equal(getPortionStepGrams(chapati), 40);

  const egg = normalizeAnalyzedItem({ item: "Boiled egg", count: 1, grams: 50, low: 45, high: 55 });
  assert.equal(classifyPortionType(egg), "countable");
  assert.equal(getPortionStepGrams(egg), 50);

  const dal = normalizeAnalyzedItem({ item: "Yellow dal", count: 1, grams: 150 });
  assert.equal(classifyPortionType(dal), "katori");
  assert.equal(getPortionStepGrams(dal), 75);

  const eggCurry = normalizeAnalyzedItem({ item: "Egg curry", count: 1, grams: 150 });
  assert.equal(classifyPortionType(eggCurry), "katori");
  assert.equal(getPortionStepGrams(eggCurry), 75);

  const curd = normalizeAnalyzedItem({ item: "Curd", count: 1, grams: 75 });
  assert.equal(classifyPortionType(curd), "katori");
  assert.equal(getPortionStepGrams(curd), 75);

  const chai = normalizeAnalyzedItem({ item: "Masala chai", count: 1, grams: 150 });
  assert.equal(classifyPortionType(chai), "cup");
  assert.equal(getPortionStepGrams(chai), 75);

  const lassi = normalizeAnalyzedItem({ item: "Sweet lassi", count: 1, grams: 200 });
  assert.equal(classifyPortionType(lassi), "glass");
  assert.equal(getPortionStepGrams(lassi), 100);

  const chutney = normalizeAnalyzedItem({ item: "Mint chutney", count: 1, grams: 15 });
  assert.equal(classifyPortionType(chutney), "tbsp");
  assert.equal(getPortionStepGrams(chutney), 7.5);

  const butterNaan = normalizeAnalyzedItem({ item: "Butter naan", count: 1, grams: 70 });
  assert.equal(classifyPortionType(butterNaan), "countable");
  assert.equal(getPortionStepGrams(butterNaan), 70);

  const paneerButterMasala = normalizeAnalyzedItem({ item: "Paneer butter masala", count: 1, grams: 150 });
  assert.equal(classifyPortionType(paneerButterMasala), "katori");
  assert.equal(getPortionStepGrams(paneerButterMasala), 75);

  const butterChicken = normalizeAnalyzedItem({ item: "Butter chicken", count: 1, grams: 150 });
  assert.equal(classifyPortionType(butterChicken), "katori");
  assert.equal(getPortionStepGrams(butterChicken), 75);

  const gheeRice = normalizeAnalyzedItem({ item: "Ghee rice", count: 1, grams: 225 });
  assert.equal(classifyPortionType(gheeRice), "katori");
  assert.equal(getPortionStepGrams(gheeRice), 75);

  const dahiChutney = normalizeAnalyzedItem({ item: "Dahi chutney", count: 1, grams: 15 });
  assert.equal(classifyPortionType(dahiChutney), "tbsp");
  assert.equal(getPortionStepGrams(dahiChutney), 7.5);

  const butter = normalizeAnalyzedItem({ item: "Butter", count: 1, grams: 7.5 });
  assert.equal(classifyPortionType(butter), "tbsp");
  assert.equal(getPortionStepGrams(butter), 7.5);

  const sproutSalad = normalizeAnalyzedItem({ item: "Sprout salad", count: 1, grams: 80 });
  assert.equal(classifyPortionType(sproutSalad), "katori");
  assert.equal(getPortionStepGrams(sproutSalad), 75);

  const unknownDish = normalizeAnalyzedItem({ item: "Quinoa bowl", count: 1, grams: 100 });
  assert.equal(classifyPortionType(unknownDish), "grams");
  assert.equal(getPortionStepGrams(unknownDish), 25);
});

test("formatPortionAmount uses nearest half with 'about', and grams under half a unit", () => {
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Chapati", count: 2, grams: 80 })), "2 pieces");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Chapati", count: 1, grams: 40 })), "1 piece");
  assert.equal(formatPortionAmount({ ...normalizeAnalyzedItem({ item: "Chapati", count: 1, grams: 40 }), grams: 10 }), "about 10 g");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Steamed rice", count: 1, grams: 225 })), "about 1½ katori");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Yellow dal", count: 1, grams: 120 })), "about 1 katori");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Yellow dal", count: 1, grams: 255 })), "about 1½ katori");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Curd", count: 1, grams: 75 })), "about ½ katori");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Curd", count: 1, grams: 40 })), "about 40 g");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Tea", count: 1, grams: 150 })), "about 1 cup");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Lassi", count: 1, grams: 200 })), "about 1 glass");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Lassi", count: 1, grams: 300 })), "about 1½ glasses");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Mango pickle", count: 1, grams: 7.5 })), "about ½ tbsp");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Butter", count: 1, grams: 15 })), "about 1 tbsp");
});

test("first tap of - or + snaps off-grid portions to next clean half or piece, then steps evenly", () => {
  let dal = normalizeAnalyzedItem({
    item: "Yellow dal",
    count: 1,
    grams: 120,
    per100g: { kcal: 120, protein: 6, carbs: 18, fat: 3 }
  });
  assert.equal(formatPortionAmount(dal), "about 1 katori");

  const dalUp = stepItemPortion(dal, 1);
  assert.equal(dalUp.grams, 150);
  assert.equal(formatPortionAmount(dalUp), "about 1 katori");

  const dalUp2 = stepItemPortion(dalUp, 1);
  assert.equal(dalUp2.grams, 225);
  assert.equal(formatPortionAmount(dalUp2), "about 1½ katori");

  const dalDown = stepItemPortion(dal, -1);
  assert.equal(dalDown.grams, 75);
  assert.equal(formatPortionAmount(dalDown), "about ½ katori");

  // Off-grid countable snaps to next whole piece (40 g chapati)
  let roti = normalizeAnalyzedItem({
    item: "Chapati",
    count: 2,
    grams: 80,
    per100g: { kcal: 300, protein: 10, carbs: 50, fat: 4 }
  });
  roti = { ...roti, grams: 60 }; // 1.5 pieces
  const rotiUp = stepItemPortion(roti, 1);
  assert.equal(rotiUp.grams, 80);
  assert.equal(formatPortionAmount(rotiUp), "2 pieces");
  const rotiDown = stepItemPortion(roti, -1);
  assert.equal(rotiDown.grams, 40);
  assert.equal(formatPortionAmount(rotiDown), "1 piece");
});

test("stepping never goes below zero and preserves canonical chapati 40g across 0", () => {
  let chapati = normalizeAnalyzedItem({
    item: "Chapati",
    count: 1,
    grams: 40,
    low: 35,
    high: 45,
    per100g: { kcal: 300, protein: 10, carbs: 50, fat: 4 }
  });

  chapati = stepItemPortion(chapati, -1);
  assert.equal(chapati.grams, 0);
  assert.equal(chapati.kcal, 0);
  assert.equal(formatPortionAmount(chapati), "0 pieces");

  chapati = stepItemPortion(chapati, -1);
  assert.equal(chapati.grams, 0);

  chapati = stepItemPortion(chapati, 1);
  assert.equal(chapati.grams, 40);
  assert.equal(chapati.kcal, 120);
  assert.equal(formatPortionAmount(chapati), "1 piece");
});

test("round 1 portion table exports and formatStoryPortion work consistently", () => {
  assert.equal(KATORI_GRAMS, 150);
  assert.equal(CUP_GRAMS, 150);
  assert.equal(CUP_STEP_GRAMS, 75);
  assert.equal(GLASS_GRAMS, 200);
  assert.equal(TBSP_GRAMS, 15);
  assert.deepEqual(MEAL_MAX_SHARE, { breakfast: 0.30, lunch: 0.40, snacks: 0.20, dinner: 0.40 });

  const roti = lookupDishPortion("roti");
  assert.equal(roti.dish, "Chapati");
  assert.equal(roti.unit, "pieces");
  assert.equal(roti.gramsPerUnit, 40);
  assert.equal(roti.maxPerMeal, 4);

  assert.equal(getMaxPerMeal("Egg Curry"), 1.5);
  assert.equal(getMaxPerMeal("Yellow Dal"), 2);
  assert.equal(getMaxPerMeal("Chapati"), 4);
  assert.equal(getMaxPerMeal("Boiled Egg"), 3);
  assert.equal(getMaxPerMeal("Samosa"), 2);
  assert.equal(getMaxPerMeal("Gulab Jamun"), 2);

  assert.deepEqual(computeNutritionFromGrams({ kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 }, 40), {
    kcal: 120,
    protein: 4,
    carbs: 21.3,
    fat: 1.8
  });

  const threeRoti = computeDishNutrition("Chapati", 3, "pieces");
  assert.equal(threeRoti.grams, 120);
  assert.equal(threeRoti.kcal, 360);
  assert.equal(threeRoti.maxPerMeal, 4);

  // Explicit "1 katori" is always 150 g
  const oneKatoriRice = computeDishNutrition("Steamed Rice", 1, "katori");
  assert.equal(oneKatoriRice.grams, 150);
  assert.equal(oneKatoriRice.kcal, 195);

  const oneKatoriKheer = computeDishNutrition("Rice Kheer", 1, "katori");
  assert.equal(oneKatoriKheer.grams, 150);

  assert.equal(formatStoryPortion({ dish: "Chapati", quantity: 3, unit: "pieces" }), "3");
  assert.equal(formatStoryPortion({ dish: "Yellow Dal", quantity: 1, unit: "katori" }), "1 katori");
  assert.equal(formatStoryPortion({ dish: "Steamed Rice", quantity: 1.5, unit: "katori" }), "1½ katori");
  assert.equal(formatStoryPortion({ dish: "Curd", quantity: 0.5, unit: "katori" }), "½ katori");
  assert.equal(formatStoryPortion({ dish: "Tea", quantity: 1, unit: "cup" }), "1 cup");
  assert.equal(formatStoryPortion({ dish: "Sweet Lassi", quantity: 1, unit: "glass" }), "1 glass");
  assert.equal(formatStoryPortion({ dish: "Boiled Egg", quantity: 2, unit: "pieces", asTake: true }), "take 2");
});

test("Round 3 (A3): half-serving helpers detect thoda/thoda sa/thodi/a little/half/aadha and return 0.5x grams", () => {
  assert.equal(HALF_SERVING_MULTIPLIER, 0.5);
  for (const phrase of ["thoda", "thoda sa dahi", "thodi chai", "a little curd", "half katori", "aadha", "aadhi roti", "थोड़ा दही", "आधा", "0.5 katori", "1/2 cup"]) {
    assert.equal(isHalfServingPhrase(phrase), true, `Expected half phrase for "${phrase}"`);
  }
  for (const nonHalf of ["1.5 katori dal", "2 roti", "one plate poha", "2 ½ katori rice", "normal dal"]) {
    assert.equal(isHalfServingPhrase(nonHalf), false, `Expected NOT half phrase for "${nonHalf}"`);
  }
  assert.equal(getHalfServingGrams("Curd"), 75);
  assert.equal(getHalfServingGrams("dahi"), 75);
  assert.equal(getHalfServingGrams("Tea"), 75);
  assert.equal(getHalfServingGrams("Sweet Lassi"), 100);
  assert.equal(getHalfServingGrams("Chapati"), 20);
});

test("Round 4 (E16/E18/E19): fuzzy matching for Aloo parata, Fryums handfuls, condiments in tbsp, and never 0 katori", () => {
  const alooParata = lookupDishPortion("Aloo parata");
  assert.ok(alooParata);
  assert.equal(alooParata.dish, "Aloo Paratha");
  assert.equal(alooParata.unit, "pieces");
  assert.equal(alooParata.gramsPerUnit, 70);

  assert.equal(classifyPortionType({ item: "Aloo parata", count: 1, grams: 70 }), "countable");
  assert.equal(classifyPortionType({ item: "Fryums", grams: 15 }), "handful");
  assert.equal(getPortionStepGrams({ item: "Fryums", grams: 15 }), 15);
  assert.equal(formatStoryPortion({ dish: "Fryums", quantity: 1, unit: "handful" }), "1 handful");
  assert.equal(formatStoryPortion({ dish: "Fryums", quantity: 2, unit: "handful" }), "2 handfuls");

  // Never 0 katori
  assert.equal(formatStoryPortion({ dish: "Yellow Dal", quantity: 0, unit: "katori", grams: 0 }), "½ katori");
  assert.equal(formatStoryPortion({ dish: "Yellow Dal", unit: "katori", grams: 10 }), "½ katori");
  assert.equal(formatPortionAmount({ item: "Yellow Dal", unit: "katori", grams: 0 }), "about ½ katori");

  // Condiments always tbsp
  assert.equal(formatStoryPortion({ dish: "Imli chutney", unit: "katori", grams: 15 }), "1 tbsp");
  assert.equal(formatStoryPortion({ dish: "Mix jam", unit: "katori", grams: 15 }), "1 tbsp");
});
