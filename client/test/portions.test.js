import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyPortionType,
  formatPortionAmount,
  getPortionStepGrams
} from "../src/lib/portions.js";
import { normalizeAnalyzedItem, stepItemPortion } from "../src/lib/nutrition.js";

test("classifyPortionType and step sizes match hostel mess portion rules", () => {
  const chapati = normalizeAnalyzedItem({ item: "Chapati", count: 3, grams: 90, low: 75, high: 105 });
  assert.equal(classifyPortionType(chapati), "countable");
  assert.equal(getPortionStepGrams(chapati), 30);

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

  const chai = normalizeAnalyzedItem({ item: "Masala chai", count: 1, grams: 200 });
  assert.equal(classifyPortionType(chai), "glass");
  assert.equal(getPortionStepGrams(chai), 100);

  const chutney = normalizeAnalyzedItem({ item: "Mint chutney", count: 1, grams: 15 });
  assert.equal(classifyPortionType(chutney), "tbsp");
  assert.equal(getPortionStepGrams(chutney), 7.5);

  const butterNaan = normalizeAnalyzedItem({ item: "Butter naan", count: 1, grams: 80 });
  assert.equal(classifyPortionType(butterNaan), "countable");
  assert.equal(getPortionStepGrams(butterNaan), 80);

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

  const salad = normalizeAnalyzedItem({ item: "Sprout salad", count: 1, grams: 100 });
  assert.equal(classifyPortionType(salad), "grams");
  assert.equal(getPortionStepGrams(salad), 25);
});

test("formatPortionAmount uses nearest half with 'about', and grams under half a unit", () => {
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Chapati", count: 2, grams: 60 })), "2 pieces");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Chapati", count: 1, grams: 30 })), "1 piece");
  assert.equal(formatPortionAmount({ ...normalizeAnalyzedItem({ item: "Chapati", count: 1, grams: 30 }), grams: 10 }), "about 10 g");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Steamed rice", count: 1, grams: 225 })), "about 1½ katori");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Yellow dal", count: 1, grams: 120 })), "about 1 katori");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Yellow dal", count: 1, grams: 255 })), "about 1½ katori");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Curd", count: 1, grams: 75 })), "about ½ katori");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Curd", count: 1, grams: 40 })), "about 40 g");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Lassi", count: 1, grams: 200 })), "about 1 glass");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Lassi", count: 1, grams: 300 })), "about 1½ glasses");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Mango pickle", count: 1, grams: 7.5 })), "about ½ tbsp");
  assert.equal(formatPortionAmount(normalizeAnalyzedItem({ item: "Butter", count: 1, grams: 15 })), "about 1 tbsp");
});

test("first tap of - or + snaps off-grid portions to next clean half or piece, then steps evenly", () => {
  // 0.8 katori = 120 g -> displays "about 1 katori", snaps to 150 g on + and 75 g on -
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

  // Off-grid countable snaps to next whole piece
  let roti = normalizeAnalyzedItem({
    item: "Chapati",
    count: 2,
    grams: 60,
    per100g: { kcal: 300, protein: 10, carbs: 50, fat: 4 }
  });
  roti = { ...roti, grams: 45 }; // 1.5 pieces
  const rotiUp = stepItemPortion(roti, 1);
  assert.equal(rotiUp.grams, 60);
  assert.equal(formatPortionAmount(rotiUp), "2 pieces");
  const rotiDown = stepItemPortion(roti, -1);
  assert.equal(rotiDown.grams, 30);
  assert.equal(formatPortionAmount(rotiDown), "1 piece");
});

test("stepping never goes below zero and preserves gramsPerPiece across 0", () => {
  let chapati = normalizeAnalyzedItem({
    item: "Chapati",
    count: 1,
    grams: 30,
    low: 25,
    high: 35,
    per100g: { kcal: 300, protein: 10, carbs: 50, fat: 4 }
  });

  chapati = stepItemPortion(chapati, -1);
  assert.equal(chapati.grams, 0);
  assert.equal(chapati.kcal, 0);
  assert.equal(formatPortionAmount(chapati), "0 pieces");

  // Clamped at 0
  chapati = stepItemPortion(chapati, -1);
  assert.equal(chapati.grams, 0);

  // Stepping back up restores 1 piece using preserved gramsPerPiece
  chapati = stepItemPortion(chapati, 1);
  assert.equal(chapati.grams, 30);
  assert.equal(chapati.kcal, 90);
  assert.equal(formatPortionAmount(chapati), "1 piece");
});
