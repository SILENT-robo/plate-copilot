import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import {
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  MAX_ITEM_GRAMS,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG
} from "../../data/limits.js";
import { MAX_GRAMS } from "../../server/src/validate.js";
import { interceptPrivateCommand } from "../src/agent/privacyGuard.js";
import { createAgentHandlers } from "../src/app/agentHandlers.js";
import * as imageResizeMod from "../src/lib/imageResize.js";
import { stepItemPortion } from "../src/lib/nutrition.js";
import * as portionsMod from "../src/lib/portions.js";
import { getNextSteppedGrams } from "../src/lib/portions.js";
import { sanitizeStateForStorage } from "../src/lib/storage.js";
import { computeTargets } from "../src/lib/targets.js";
import { stepCheckLogItem } from "../src/photo/checkLogLogic.js";
import { stepPhotoItemPortion } from "../src/photo/labelBoxes.js";
import { isWrongFileError } from "../src/photo/photoMeta.js";
import {
  ONBOARDING_HEIGHT_MAX_CM,
  ONBOARDING_HEIGHT_MIN_CM,
  ONBOARDING_WEIGHT_MAX_KG,
  ONBOARDING_WEIGHT_MIN_KG,
  validateProfileField
} from "../src/onboarding/onboardingHelpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

let vite;
let CheckLogScreen;
let FixScreen;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ CheckLogScreen } = await vite.ssrLoadModule("/src/photo/CheckLogScreen.jsx"));
  ({ FixScreen } = await vite.ssrLoadModule("/src/photo/FixScreen.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

// ---------------------------------------------------------------------------
// Fault 5: One shared range for weight (25-250 kg), height (100-250 cm), age (18-100)
// ---------------------------------------------------------------------------

test("Fault 5: form, bar, targets, storage, and handlers share exact same weight/height/age ranges", async () => {
  assert.equal(WEIGHT_MIN_KG, 25);
  assert.equal(WEIGHT_MAX_KG, 250);
  assert.equal(HEIGHT_MIN_CM, 100);
  assert.equal(HEIGHT_MAX_CM, 250);
  assert.equal(AGE_MIN, 18);
  assert.equal(AGE_MAX, 100);

  assert.equal(ONBOARDING_WEIGHT_MIN_KG, WEIGHT_MIN_KG);
  assert.equal(ONBOARDING_WEIGHT_MAX_KG, WEIGHT_MAX_KG);
  assert.equal(ONBOARDING_HEIGHT_MIN_CM, HEIGHT_MIN_CM);
  assert.equal(ONBOARDING_HEIGHT_MAX_CM, HEIGHT_MAX_CM);

  const base = { weightKg: 65, heightCm: 170, age: 21, sex: "male", activity: "walking", goal: "maintain", diet: "veg" };

  // Weight boundaries
  for (const bad of [20, 24, 251, 300]) {
    assert.equal(validateProfileField("weightKg", bad).valid, false, `form should reject weight ${bad}`);
    assert.equal(computeTargets({ ...base, weightKg: bad }).valid, false, `targets should reject weight ${bad}`);
    assert.equal(interceptPrivateCommand(`my weight is ${bad} kg`).actions[0].outOfRange, true, `bar should reject weight ${bad}`);
    assert.equal(sanitizeStateForStorage({ profile: { ...base, weightKg: bad } }).profile, null, `storage should reject weight ${bad}`);
  }
  for (const ok of [25, 250]) {
    assert.equal(validateProfileField("weightKg", ok).valid, true, `form should accept weight ${ok}`);
    assert.equal(computeTargets({ ...base, weightKg: ok }).valid, true, `targets should accept weight ${ok}`);
    assert.equal(interceptPrivateCommand(`my weight is ${ok} kg`).actions[0].outOfRange, false, `bar should accept weight ${ok}`);
    assert.equal(sanitizeStateForStorage({ profile: { ...base, weightKg: ok } }).profile?.weightKg, ok, `storage should accept weight ${ok}`);
  }

  // Height boundaries
  for (const bad of [99, 251]) {
    assert.equal(validateProfileField("heightCm", bad).valid, false, `form should reject height ${bad}`);
    assert.equal(computeTargets({ ...base, heightCm: bad }).valid, false, `targets should reject height ${bad}`);
    assert.equal(interceptPrivateCommand(`height is ${bad} cm`).actions[0].outOfRange, true, `bar should reject height ${bad}`);
    assert.equal(sanitizeStateForStorage({ profile: { ...base, heightCm: bad } }).profile, null, `storage should reject height ${bad}`);
  }
  for (const ok of [100, 115, 240, 250]) {
    assert.equal(validateProfileField("heightCm", ok).valid, true, `form should accept height ${ok}`);
    assert.equal(computeTargets({ ...base, heightCm: ok }).valid, true, `targets should accept height ${ok}`);
    assert.equal(interceptPrivateCommand(`height is ${ok} cm`).actions[0].outOfRange, false, `bar should accept height ${ok}`);
    assert.equal(sanitizeStateForStorage({ profile: { ...base, heightCm: ok } }).profile?.heightCm, ok, `storage should accept height ${ok}`);
  }

  // Age boundaries
  for (const bad of [17, 101]) {
    assert.equal(validateProfileField("age", bad).valid, false, `form should reject age ${bad}`);
    assert.equal(computeTargets({ ...base, age: bad }).valid, false, `targets should reject age ${bad}`);
    assert.equal(interceptPrivateCommand(`my age is ${bad}`).actions[0].outOfRange, true, `bar should reject age ${bad}`);
    assert.equal(sanitizeStateForStorage({ profile: { ...base, age: bad } }).profile, null, `storage should reject age ${bad}`);
  }
  for (const ok of [18, 100]) {
    assert.equal(validateProfileField("age", ok).valid, true, `form should accept age ${ok}`);
    assert.equal(computeTargets({ ...base, age: ok }).valid, true, `targets should accept age ${ok}`);
    assert.equal(interceptPrivateCommand(`my age is ${ok}`).actions[0].outOfRange, false, `bar should accept age ${ok}`);
    assert.equal(sanitizeStateForStorage({ profile: { ...base, age: ok } }).profile?.age, ok, `storage should accept age ${ok}`);
  }

  // Handlers agree on exact bounds
  let savedProfile = null;
  const stateRef = { current: { profile: { ...base } } };
  const handlers = createAgentHandlers({
    stateRef,
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29",
    activeMealType: "lunch",
    lastActionUndoRef: { current: null },
    handleSaveProfileFromYou: (p) => {
      savedProfile = p;
      stateRef.current.profile = p;
    }
  });
  assert.equal((await handlers.set_weight({ value: 24 })).ok, false);
  assert.equal((await handlers.set_weight({ value: 251 })).ok, false);
  assert.equal((await handlers.set_weight({ value: 25 })).ok, true);
  assert.equal(savedProfile.weightKg, 25);

  assert.equal((await handlers.set_height({ value: 99 })).ok, false);
  assert.equal((await handlers.set_height({ value: 251 })).ok, false);
  assert.equal((await handlers.set_height({ value: 100 })).ok, true);
  assert.equal(savedProfile.heightCm, 100);

  assert.equal((await handlers.set_age({ value: 17 })).ok, false);
  assert.equal((await handlers.set_age({ value: 101 })).ok, false);
  assert.equal((await handlers.set_age({ value: 100 })).ok, true);
  assert.equal(savedProfile.age, 100);
});

// ---------------------------------------------------------------------------
// Fault 6: Stop at MAX_ITEM_GRAMS (2,000 g) and disable plus button
// ---------------------------------------------------------------------------

test("Fault 6: stepping stops at shared MAX_ITEM_GRAMS (2,000 g) and disables plus button", () => {
  assert.equal(MAX_ITEM_GRAMS, 2000);
  assert.equal(portionsMod.MAX_ITEM_GRAMS, MAX_ITEM_GRAMS);
  assert.equal(MAX_GRAMS, MAX_ITEM_GRAMS);
  assert.equal(typeof portionsMod.isAtMaxItemGrams, "function");

  const salad2000 = {
    id: "s-2000",
    item: "Salad",
    unit: "grams",
    portionType: "grams",
    count: 1,
    grams: 2000,
    low: 1900,
    high: 2000,
    baseGrams: 2000,
    baseLow: 1900,
    baseHigh: 2000,
    kcal: 500,
    protein: 24,
    per100g: { kcal: 25, protein: 1.2, carbs: 4.5, fat: 0.2 },
    confidence: "high"
  };

  assert.equal(portionsMod.isAtMaxItemGrams(salad2000), true);
  assert.equal(portionsMod.isAtMaxItemGrams({ ...salad2000, grams: 1975 }), false);

  assert.equal(getNextSteppedGrams(salad2000, 1), 2000);
  assert.equal(stepItemPortion(salad2000, 1).grams, 2000);
  assert.equal(stepPhotoItemPortion(salad2000, 1).grams, 2000);
  assert.equal(stepCheckLogItem([salad2000], 0, 1).items[0].grams, 2000);

  // Stepping down from 2,000 g still works
  assert.equal(getNextSteppedGrams(salad2000, -1), 1975);
  assert.equal(stepCheckLogItem([salad2000], 0, -1).items[0].grams, 1975);

  // Katori item near limit (1,950 g + 75 g -> clamped at 2,000 g, never 2,025 g)
  const dal1950 = {
    id: "d-1950",
    item: "Yellow Dal",
    unit: "katori",
    portionType: "katori",
    count: 1,
    grams: 1950,
    per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 }
  };
  const dalMax = stepItemPortion(dal1950, 1);
  assert.equal(dalMax.grams, 2000);
  assert.equal(stepItemPortion(dalMax, 1).grams, 2000);

  // SSR CheckLogScreen: plus disabled at 2,000 g, enabled at 1,975 g
  const checkAtMaxHtml = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: "draft",
      source: "photo",
      mealType: "lunch",
      items: [salad2000]
    })
  );
  assert.match(checkAtMaxHtml, /<button[^>]*aria-label="More Salad"[^>]*disabled=""/);

  const checkBelowMaxHtml = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: "draft",
      source: "photo",
      mealType: "lunch",
      items: [{ ...salad2000, grams: 1975 }]
    })
  );
  assert.doesNotMatch(checkBelowMaxHtml, /<button[^>]*aria-label="More Salad"[^>]*disabled=""/);

  // SSR FixScreen: plus disabled at 2,000 g, enabled at 1,975 g
  const fixAtMaxHtml = renderToStaticMarkup(
    React.createElement(FixScreen, {
      mealType: "lunch",
      loggedMeal: { id: "m1", mealType: "lunch", items: [salad2000] },
      initialSelectedIndex: 0
    })
  );
  assert.match(fixAtMaxHtml, /<button[^>]*aria-label="More"[^>]*disabled=""/);

  const fixBelowMaxHtml = renderToStaticMarkup(
    React.createElement(FixScreen, {
      mealType: "lunch",
      loggedMeal: { id: "m1", mealType: "lunch", items: [{ ...salad2000, grams: 1975 }] },
      initialSelectedIndex: 0
    })
  );
  assert.doesNotMatch(fixBelowMaxHtml, /<button[^>]*aria-label="More"[^>]*disabled=""/);
});

// ---------------------------------------------------------------------------
// Fault 7: Phone checks that a photo can be decoded before sending
// ---------------------------------------------------------------------------

test("Fault 7: preparePhotoForUpload rejects damaged or 0-byte photos with DamagedPhotoError and isWrongFileError detects it", async () => {
  assert.equal(typeof imageResizeMod.DamagedPhotoError, "function");
  assert.equal(typeof imageResizeMod.verifyPhotoDecodable, "function");
  assert.equal(imageResizeMod.DAMAGED_PHOTO_CODE, "DAMAGED_IMAGE");
  assert.equal(
    imageResizeMod.DAMAGED_PHOTO_MESSAGE,
    "This photo is damaged. Take it again or choose another."
  );

  // Failing decode -> throws DamagedPhotoError
  const badBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" });
  await assert.rejects(
    () =>
      imageResizeMod.preparePhotoForUpload(badBlob, {
        createImageBitmap: async () => {
          throw new Error("Decode error");
        },
        loadImage: async () => {
          throw new Error("Image load failed");
        }
      }),
    (err) =>
      err instanceof imageResizeMod.DamagedPhotoError &&
      err.code === "DAMAGED_IMAGE" &&
      err.message === "This photo is damaged. Take it again or choose another."
  );

  // 0-byte empty Blob -> throws DamagedPhotoError
  const emptyBlob = new Blob([], { type: "image/jpeg" });
  await assert.rejects(
    () => imageResizeMod.preparePhotoForUpload(emptyBlob),
    (err) =>
      err instanceof imageResizeMod.DamagedPhotoError &&
      err.code === "DAMAGED_IMAGE" &&
      err.message === "This photo is damaged. Take it again or choose another."
  );

  // Decodable image succeeds (even without DOM canvas in Node)
  let closed = false;
  const goodBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/jpeg" });
  const prepared = await imageResizeMod.preparePhotoForUpload(goodBlob, {
    createImageBitmap: async () => ({
      width: 800,
      height: 600,
      close() {
        closed = true;
      }
    })
  });
  assert.equal(prepared.blob, goodBlob);
  assert.equal(closed, true);

  // isWrongFileError recognizes error objects, codes, and damaged message strings
  assert.equal(isWrongFileError(new imageResizeMod.DamagedPhotoError()), true);
  assert.equal(isWrongFileError({ code: "DAMAGED_IMAGE", message: "bad" }), true);
  assert.equal(isWrongFileError("This photo is damaged. Take it again or choose another."), true);
});
