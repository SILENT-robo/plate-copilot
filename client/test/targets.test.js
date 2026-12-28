import test from "node:test";
import assert from "node:assert/strict";
import { computeBmiStatus, computeTargets } from "../src/lib/targets.js";

test("computeTargets refuses age under 18 and out-of-bounds inputs with plain messages", () => {
  const underage = computeTargets({
    weightKg: 60,
    heightCm: 170,
    age: 17,
    sex: "male",
    activity: "walking",
    goal: "maintain",
    diet: "veg"
  });
  assert.equal(underage.valid, false);
  assert.match(underage.error, /18/);

  const badWeight = computeTargets({
    weightKg: 10,
    heightCm: 170,
    age: 20,
    sex: "male",
    activity: "walking",
    goal: "maintain",
    diet: "veg"
  });
  assert.equal(badWeight.valid, false);
  assert.match(badWeight.error, /weight/i);

  const badHeight = computeTargets({
    weightKg: 60,
    heightCm: 70,
    age: 20,
    sex: "female",
    activity: "sitting",
    goal: "maintain",
    diet: "egg"
  });
  assert.equal(badHeight.valid, false);
  assert.match(badHeight.error, /height/i);
});

test("computeTargets at BMI 18.4 blocks lose with kind explanation and clamps reference weight up to BMI 18.5", () => {
  // 170 cm -> heightM = 1.7; weight for BMI 18.4 = 53.176 kg; weight for BMI 18.5 = 53.465 kg
  const heightCm = 170;
  const weight184 = 18.4 * 1.7 * 1.7;
  const status = computeBmiStatus(weight184, heightCm);
  assert.equal(status.bmi, 18.4);
  assert.equal(status.isUnderweight, true);

  const blockedLose = computeTargets({
    weightKg: weight184,
    heightCm,
    age: 21,
    sex: "male",
    activity: "walking",
    goal: "lose",
    diet: "veg"
  });
  assert.equal(blockedLose.valid, false);
  assert.equal(blockedLose.isUnderweight, true);
  assert.match(blockedLose.error, /18\.5/);

  const maintainUnderweight = computeTargets({
    weightKg: weight184,
    heightCm,
    age: 21,
    sex: "male",
    activity: "walking",
    goal: "maintain",
    diet: "veg"
  });
  assert.equal(maintainUnderweight.valid, true);
  assert.equal(maintainUnderweight.isUnderweight, true);
  assert.equal(maintainUnderweight.referenceWeightKg, 53.5);
  assert.equal(maintainUnderweight.kcal % 10, 0);
  assert.ok(maintainUnderweight.explanation.length > 10);
});

test("computeTargets at BMI 18.5 allows lose when above floor and uses actual weight", () => {
  const heightCm = 180;
  const weight185 = 18.5 * 1.8 * 1.8; // 59.94 kg
  const result = computeTargets({
    weightKg: weight185,
    heightCm,
    age: 21,
    sex: "male",
    activity: "sport",
    goal: "lose",
    diet: "nonveg"
  });

  assert.equal(result.valid, true);
  assert.equal(result.isUnderweight, false);
  assert.equal(result.bmi, 18.5);
  assert.equal(result.referenceWeightKg, 59.9);
  assert.equal(result.effectiveGoal, "lose");
  assert.ok(result.kcal >= 1500);
  assert.ok(result.kcal >= result.restingKcal);
});

test("computeTargets at BMI 25+ clamps reference weight down to BMI 25", () => {
  // 170 cm -> max ref weight = 25 * 1.7 * 1.7 = 72.25 kg -> rounded 72.3
  const result = computeTargets({
    weightKg: 95,
    heightCm: 170,
    age: 22,
    sex: "male",
    activity: "walking",
    goal: "lose",
    diet: "veg"
  });

  assert.equal(result.valid, true);
  assert.equal(result.isUnderweight, false);
  assert.ok(result.bmi > 25);
  assert.equal(result.referenceWeightKg, 72.3);

  const expectedResting = Math.round(10 * 72.25 + 6.25 * 170 - 5 * 22 + 5);
  assert.equal(result.restingKcal, expectedResting);
  assert.equal(result.maintenanceKcal, Math.round((10 * 72.25 + 6.25 * 170 - 5 * 22 + 5) * 1.6));
});

test("computeTargets handles male, female, and prefer_not_to_say midpoint accurately", () => {
  const base = {
    weightKg: 65,
    heightCm: 170,
    age: 20,
    activity: "sitting",
    goal: "maintain",
    diet: "veg"
  };

  const male = computeTargets({ ...base, sex: "male" });
  const female = computeTargets({ ...base, sex: "female" });
  const midpoint = computeTargets({ ...base, sex: "prefer_not_to_say" });

  assert.equal(male.valid, true);
  assert.equal(female.valid, true);
  assert.equal(midpoint.valid, true);

  assert.equal(male.restingKcal - female.restingKcal, 166);
  assert.equal(midpoint.restingKcal, Math.round((male.restingKcal + female.restingKcal) / 2));
});

test("computeTargets enforces 1500 kcal floor and switches lose to maintain when floor >= maintenance", () => {
  // Short female sitting: resting = 10*46.25 + 6.25*150 - 5*25 - 161 = 462.5 + 937.5 - 125 - 161 = 1114 kcal
  // Maintenance = 1114 * 1.4 = 1559.6 -> wait, let's pick height 145 cm, weight 45 kg, age 25, female, sitting:
  // resting = 450 + 906.25 - 125 - 161 = 1070.25 kcal; maintenance = 1070.25 * 1.4 = 1498.35 kcal (< 1500!)
  const result = computeTargets({
    weightKg: 45,
    heightCm: 145,
    age: 25,
    sex: "female",
    activity: "sitting",
    goal: "lose",
    diet: "veg"
  });

  assert.equal(result.valid, true);
  assert.ok(result.maintenanceKcal <= 1500);
  assert.equal(result.kcal, 1500);
  assert.equal(result.effectiveGoal, "maintain");
  assert.ok(result.goalAdjustedNote && result.goalAdjustedNote.length > 10);
  assert.match(result.goalAdjustedNote, /maintain/i);
});

test("computeTargets computes protein (1.2 vs 1.6 for gain), 27% fat, and remaining carbs rounded to whole grams", () => {
  const maintain = computeTargets({
    weightKg: 65,
    heightCm: 170,
    age: 20,
    sex: "male",
    activity: "walking",
    goal: "maintain",
    diet: "egg"
  });
  const gain = computeTargets({
    weightKg: 65,
    heightCm: 170,
    age: 20,
    sex: "male",
    activity: "walking",
    goal: "gain",
    diet: "egg"
  });

  assert.equal(maintain.protein, Math.round(65 * 1.2));
  assert.equal(gain.protein, Math.round(65 * 1.6));
  assert.equal(gain.fat, Math.round((0.27 * gain.kcal) / 9));
  assert.equal(gain.carbs, Math.round((gain.kcal - gain.protein * 4 - gain.fat * 9) / 4));
  assert.equal(gain.kcal % 10, 0);
  assert.equal(Number.isInteger(gain.protein), true);
  assert.equal(Number.isInteger(gain.fat), true);
  assert.equal(Number.isInteger(gain.carbs), true);
  assert.equal(gain.explanation.includes("65"), false);
  assert.equal(gain.explanation.includes("170"), false);
});
