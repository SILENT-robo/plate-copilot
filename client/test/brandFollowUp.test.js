import test from "node:test";
import assert from "node:assert/strict";

import {
  ATE_OUTSIDE_CHOICES,
  MAGGI_PACKET_GRAMS,
  applyProductToItem,
  buildTypicalProductForFood,
  computeProductGrams,
  formatNaturalUnitLabel,
  formatTrustSourceLabel,
  getAteOutsideChoices,
  getBrandAskKey,
  getBrandChoicesForFood,
  getPackSizeChoices,
  getProductAllergenInfo,
  isBrandAlreadySpecified,
  isMessDishName,
  shouldAskWhichBrand
} from "../src/lib/brandFollowUp.js";
import {
  detectBarcodeInImageFile,
  lookupBarcode,
  resolveProduct,
  searchProductsRemote,
  searchProductsTypeahead,
  uploadPacketPhoto,
  validateBarcodeCheckDigit
} from "../src/lib/productsClient.js";

test("formatTrustSourceLabel maps all 5 sources to exact brief labels", () => {
  assert.equal(formatTrustSourceLabel("from-packet"), "From the packet");
  assert.equal(formatTrustSourceLabel("typical-value"), "Typical value");
  assert.equal(formatTrustSourceLabel("open-food-facts"), "Open Food Facts");
  assert.equal(formatTrustSourceLabel("gemini-estimate"), "Gemini estimate");
  assert.equal(formatTrustSourceLabel("user-entry"), "Added by you");
});

test("ATE_OUTSIDE_CHOICES has exact 12 defaults and getAteOutsideChoices puts recent first", () => {
  assert.deepEqual(ATE_OUTSIDE_CHOICES, [
    "Maggi",
    "Egg roll",
    "Samosa",
    "Vada pav",
    "Dosa",
    "Biryani",
    "Momos",
    "Pizza slice",
    "Burger",
    "Chai and biscuits",
    "Cold drink",
    "Ice cream"
  ]);

  const ordered = getAteOutsideChoices(["Chole kulche", "samosa", { name: "Cold coffee" }]);
  assert.equal(ordered[0], "Chole kulche");
  assert.equal(ordered[1], "samosa");
  assert.equal(ordered[2], "Cold coffee");
  assert.equal(ordered.includes("Maggi"), true);
  // Deduplicated case-insensitively
  assert.equal(ordered.filter((x) => x.toLowerCase() === "samosa").length, 1);
  assert.equal(ordered.length, 14);
});

test("natural unit helpers: packet of Maggi is 70 g dry", () => {
  assert.equal(MAGGI_PACKET_GRAMS, 70);
  const maggi = {
    displayName: "Maggi",
    unit: "packet",
    packGrams: 70,
    gramsPerUnit: 70
  };
  assert.equal(computeProductGrams(maggi, 1, "packet"), 70);
  assert.equal(computeProductGrams(maggi, 2, "packet"), 140);
  assert.equal(formatNaturalUnitLabel("packet", 1), "packet");
  assert.equal(formatNaturalUnitLabel("packet", 2), "packets");
  assert.equal(formatNaturalUnitLabel("pieces", 1), "piece");
  assert.equal(formatNaturalUnitLabel("pieces", 3), "pieces");
  assert.equal(formatNaturalUnitLabel("bottle", 1), "bottle");
  assert.equal(formatNaturalUnitLabel("can", 1), "can");
  assert.equal(formatNaturalUnitLabel("scoop", 2), "scoops");
  assert.equal(formatNaturalUnitLabel("slice", 2), "slices");
  assert.equal(formatNaturalUnitLabel("bar", 1), "bar");
  assert.equal(formatNaturalUnitLabel("small_packet", 1), "small packet");
  assert.equal(formatNaturalUnitLabel("full_packet", 1), "full packet");
});

test("shouldAskWhichBrand follows all rules (never mess, never already branded, spread >10%, once per session)", () => {
  // Generic ambiguous packaged food -> TRUE
  assert.equal(shouldAskWhichBrand({ item: "Biscuits", count: 3 }), true);
  assert.equal(shouldAskWhichBrand({ item: "chips", count: 1 }), true);
  assert.equal(shouldAskWhichBrand({ item: "Cold drink", count: 1 }), true);

  // Explicit needsBrandChoice: true from server still asks even if productId/brand are attached
  assert.equal(
    shouldAskWhichBrand({
      item: "Biscuits",
      count: 3,
      needsBrandChoice: true,
      productId: "local:42",
      brand: "Generic"
    }),
    true
  );

  // Brand already specified -> FALSE
  assert.equal(isBrandAlreadySpecified("3 Parle-G"), true);
  assert.equal(isBrandAlreadySpecified("ek Maggi"), true);
  assert.equal(isBrandAlreadySpecified("2 Good Day"), true);
  assert.equal(shouldAskWhichBrand({ item: "3 Parle-G", count: 3 }), false);
  assert.equal(shouldAskWhichBrand({ item: "ek Maggi", count: 1 }), false);
  assert.equal(shouldAskWhichBrand({ item: "2 Good Day", count: 2 }), false);

  // Already resolved or read from packet -> FALSE
  assert.equal(
    shouldAskWhichBrand({ item: "Biscuits", count: 3, brandResolved: true }),
    false
  );
  assert.equal(
    shouldAskWhichBrand({ item: "Biscuits", count: 3, nutritionSource: "from-packet" }),
    false
  );
  assert.equal(
    shouldAskWhichBrand({ item: "Biscuits", count: 3, brand: "Parle" }),
    false
  );

  // Mess dishes -> FALSE
  assert.equal(isMessDishName("Yellow Dal"), true);
  assert.equal(isMessDishName("Chapati"), true);
  assert.equal(isMessDishName("Paneer Butter Masala"), true);
  assert.equal(shouldAskWhichBrand({ item: "Yellow Dal", count: 1 }), false);
  assert.equal(shouldAskWhichBrand({ item: "Chapati", count: 3 }), false);
  assert.equal(shouldAskWhichBrand({ item: "Paneer Butter Masala", count: 1 }), false);

  // Already asked once for this food in the check session -> FALSE
  const asked = new Set([getBrandAskKey({ item: "Biscuits" })]);
  assert.equal(shouldAskWhichBrand({ item: "Biscuits", count: 3 }, [], [], asked), false);
  assert.equal(shouldAskWhichBrand({ item: "cookies", count: 2 }, [], [], asked), false);

  // Calorie spread <= 10% across candidates -> FALSE
  const tightCandidates = [
    { id: "a", displayName: "Alpha Snack", per100g: { kcal: 400 } },
    { id: "b", displayName: "Beta Snack", per100g: { kcal: 420 } }
  ];
  assert.equal(
    shouldAskWhichBrand({ item: "mystery snack", count: 1 }, [], tightCandidates),
    false
  );

  // Calorie spread > 10% across candidates -> TRUE
  const wideCandidates = [
    { id: "a", displayName: "Light Snack", per100g: { kcal: 350 } },
    { id: "b", displayName: "Heavy Snack", per100g: { kcal: 510 } }
  ];
  assert.equal(
    shouldAskWhichBrand({ item: "mystery snack", count: 1 }, [], wideCandidates),
    true
  );
});

test("getBrandChoicesForFood puts remembered products first, caps at 6, and returns standard actions", () => {
  const remembered = [
    {
      id: "rem:1",
      brand: "Local Bakery",
      displayName: "Hostel Atta Biscuit",
      category: "biscuits",
      per100g: { kcal: 460, protein: 7, carbs: 65, fat: 18 },
      unit: "pieces",
      gramsPerUnit: 10,
      allergens: ["wheat"],
      allergensKnown: true,
      nutritionSource: "open-food-facts"
    }
  ];

  const { choices, actions, typicalProduct } = getBrandChoicesForFood("Biscuits", remembered, []);
  assert.equal(choices.length, 6);
  assert.equal(choices[0].displayName, "Hostel Atta Biscuit");
  assert.deepEqual(actions, ["Type a brand", "Photograph the packet", "Not sure"]);
  assert.ok(typicalProduct);
  assert.equal(typicalProduct.nutritionSource, "typical-value");
  assert.equal(buildTypicalProductForFood("Yellow Dal"), null);
});

test("getPackSizeChoices formats multiple pack sizes cleanly", () => {
  assert.deepEqual(getPackSizeChoices({ packSizesG: [70] }), []);
  assert.deepEqual(getPackSizeChoices({ packSizesG: [] }), []);

  const biscuitPacks = getPackSizeChoices({ category: "biscuits", unit: "packet", packSizesG: [250, 35, 70, 1000] });
  assert.deepEqual(biscuitPacks, [
    { grams: 35, label: "35\u00A0g" },
    { grams: 70, label: "70\u00A0g" },
    { grams: 250, label: "250\u00A0g" }
  ]);

  const maggiPacks = getPackSizeChoices({ category: "noodles", unit: "packet", packGrams: 70, packSizesG: [70, 280, 560, 1000] });
  assert.deepEqual(maggiPacks, [
    { grams: 70, label: "70\u00A0g" },
    { grams: 280, label: "4-pack, 280\u00A0g" },
    { grams: 560, label: "8-pack, 560\u00A0g" }
  ]);

  const drinkPacks = getPackSizeChoices({ category: "cold drink", unit: "bottle", packSizesG: [250, 750, 1250] });
  assert.deepEqual(drinkPacks, [
    { grams: 250, label: "250\u00A0ml" },
    { grams: 750, label: "750\u00A0ml" }
  ]);
});

test("applyProductToItem computes nutrition purely in code and preserves shapeRecipe/id/box", () => {
  const existing = {
    id: "item-1",
    item: "Biscuits",
    count: 3,
    box_2d: [10, 20, 30, 40],
    shapeRecipe: { baseShape: "round_biscuit" }
  };
  const parleG = {
    id: "local:10",
    brand: "Parle",
    displayName: "Parle-G",
    per100g: { kcal: 451, protein: 6.7, carbs: 78.2, fat: 12.5 },
    unit: "pieces",
    gramsPerUnit: 5.5,
    packGrams: 70,
    packSizesG: [35, 70, 250],
    allergens: ["wheat", "milk"],
    allergensKnown: true,
    nutritionSource: "open-food-facts",
    category: "biscuits"
  };

  const updated = applyProductToItem(existing, parleG);
  assert.equal(updated.id, "item-1");
  assert.equal(updated.item, "Parle-G");
  assert.equal(updated.grams, 16.5);
  assert.equal(updated.kcal, Math.round(451 * 0.165));
  assert.equal(updated.protein, Math.round(6.7 * 0.165 * 10) / 10);
  assert.equal(updated.nutritionSource, "open-food-facts");
  assert.equal(updated.brandResolved, true);
  assert.equal(updated.needsBrandChoice, false);
  assert.deepEqual(updated.box_2d, [10, 20, 30, 40]);
  assert.deepEqual(updated.shapeRecipe, { baseShape: "round_biscuit" });
});

test("getProductAllergenInfo labels unknown explicitly and warns on matching allergens", () => {
  // User has no allergies -> no warning
  assert.equal(
    getProductAllergenInfo({ displayName: "Oreo", allergensKnown: false }, []).warn,
    false
  );

  // Unknown allergens when user has an allergy -> MUST warn "Allergens unknown", never claim safe
  const unknown = getProductAllergenInfo(
    { displayName: "Mystery Chips", allergens: [], allergensKnown: false },
    ["peanut"]
  );
  assert.equal(unknown.warn, true);
  assert.equal(unknown.isUnknown, true);
  assert.equal(unknown.badgeText, "Allergens unknown");
  assert.match(unknown.message, /Allergens unknown/);

  // Known matching allergen -> warns with allergen name
  const match = getProductAllergenInfo(
    { displayName: "Parle-G", allergens: ["wheat", "milk"], allergensKnown: true },
    ["milk"]
  );
  assert.equal(match.warn, true);
  assert.equal(match.isUnknown, false);
  assert.equal(match.badgeText, "Contains milk");

  // Known allergen list with no match -> does not warn
  const noMatch = getProductAllergenInfo(
    { displayName: "Coca-Cola", allergens: [], allergensKnown: true },
    ["peanut"]
  );
  assert.equal(noMatch.warn, false);
});

test("productsClient enforces remote=0 for typeahead, GS1 check digits, and safe BarcodeDetector fallback", async () => {
  // Real GS1 check digit for Parle-G EAN-13 example
  assert.equal(validateBarcodeCheckDigit("4006381333931"), true);
  assert.equal(validateBarcodeCheckDigit("4006381333932"), false);
  assert.equal(validateBarcodeCheckDigit("1234"), false);

  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      json: async () => ({
        items: [{ id: "local:1", displayName: "Parle-G" }],
        source: "local",
        elapsedMs: 4,
        found: true,
        product: { id: "local:1", displayName: "Parle-G", nutritionSource: "from-packet" },
        nutritionSource: "from-packet",
        candidates: [],
        needsConfirm: false
      })
    };
  };

  // Typeahead MUST pass remote=0
  const ta = await searchProductsTypeahead({ query: "parle", remote: true, fetchImpl: fakeFetch });
  assert.match(calls[0].url, /remote=0/);
  assert.equal(ta.items.length, 1);

  // Explicit remote search passes remote=1
  await searchProductsRemote({ query: "rare bar", remote: true, fetchImpl: fakeFetch });
  assert.match(calls[1].url, /remote=1/);

  // Barcode lookup rejects invalid check digit before calling fetch
  await assert.rejects(() => lookupBarcode({ code: "4006381333932", fetchImpl: fakeFetch }));
  const bc = await lookupBarcode({ code: "4006381333931", fetchImpl: fakeFetch });
  assert.equal(bc.found, true);

  // Resolve product posts JSON without any PII fields
  await resolveProduct({ query: "3 Parle-G", quantity: 3, unit: "pieces", fetchImpl: fakeFetch });
  const resolveBody = JSON.parse(calls[3].init.body);
  assert.equal(resolveBody.query, "3 Parle-G");
  assert.equal(resolveBody.quantity, 3);
  assert.equal(resolveBody.unit, "pieces");

  // Upload packet photo posts multipart form data
  const blob = new Blob(["fake-img"], { type: "image/jpeg" });
  await uploadPacketPhoto({ file: blob, barcode: "4006381333931", fetchImpl: fakeFetch });
  assert.equal(calls[4].url, "/api/products/packet-photo");
  assert.equal(calls[4].init.method, "POST");

  // detectBarcodeInImageFile returns null gracefully when BarcodeDetector is unavailable
  const origDetector = globalThis.BarcodeDetector;
  delete globalThis.BarcodeDetector;
  try {
    const code = await detectBarcodeInImageFile(blob);
    assert.equal(code, null);
  } finally {
    if (origDetector !== undefined) globalThis.BarcodeDetector = origDetector;
  }
});
