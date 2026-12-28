import test from "node:test";
import assert from "node:assert/strict";
import {
  filterValidLabelBoxes,
  hasValidLabelBox,
  isValidBox2d,
  deriveLabelPosFromBox2d,
  projectBox2dToCover,
  layoutPhotoLabels,
  formatPhotoLabelText,
  formatMealTypeLabel,
  isKatoriDishName,
  resolvePhotoPortionType,
  normalizePhotoItemForDisplay,
  stepPhotoItemPortion,
  formatQuarterFraction,
  formatPhotoPortion,
  formatPhotoLikelyRangeText
} from "../src/photo/labelBoxes.js";
import { analyzePlatePhoto } from "../src/lib/analyzeClient.js";
import { analyzeTrayPhoto } from "../../server/src/analyze.js";

test("filterValidLabelBoxes accepts valid coordinates inside [5, 95] inclusive", () => {
  const input = [
    { item: "Chapati", labelPos: { x: 56, y: 36 } },
    { item: "Dal", labelPos: { x: 5, y: 95 } },
    { item: "Curd", labelPos: { x: 95, y: 5 } },
    { item: "Paneer curry", labelPos: { x: 12.5, y: 18.2 } }
  ];

  const valid = filterValidLabelBoxes(input);
  assert.equal(valid.length, 4);
  assert.deepEqual(
    valid.map((item) => item.item),
    ["Chapati", "Dal", "Curd", "Paneer curry"]
  );
});

test("filterValidLabelBoxes drops missing, NaN, Infinity, non-numeric, and out-of-range boxes", () => {
  const input = [
    null,
    undefined,
    "not an object",
    { item: "No labelPos" },
    { item: "Null labelPos", labelPos: null },
    { item: "Empty labelPos", labelPos: {} },
    { item: "Missing y", labelPos: { x: 50 } },
    { item: "Missing x", labelPos: { y: 50 } },
    { item: "String coords", labelPos: { x: "50", y: "50" } },
    { item: "NaN x", labelPos: { x: Number.NaN, y: 50 } },
    { item: "NaN y", labelPos: { x: 50, y: Number.NaN } },
    { item: "Infinity x", labelPos: { x: Number.POSITIVE_INFINITY, y: 50 } },
    { item: "Neg Infinity y", labelPos: { x: 50, y: Number.NEGATIVE_INFINITY } },
    { item: "Too low x", labelPos: { x: 4.99, y: 50 } },
    { item: "Too low y", labelPos: { x: 50, y: 0 } },
    { item: "Negative x", labelPos: { x: -10, y: 50 } },
    { item: "Too high x", labelPos: { x: 95.01, y: 50 } },
    { item: "Too high y", labelPos: { x: 50, y: 100 } },
    { item: "Valid middle", labelPos: { x: 20, y: 46 } }
  ];

  const valid = filterValidLabelBoxes(input);
  assert.equal(valid.length, 1);
  assert.equal(valid[0].item, "Valid middle");
  assert.equal(hasValidLabelBox(input[0]), false);
  assert.equal(hasValidLabelBox(input[18]), true);
  assert.deepEqual(filterValidLabelBoxes(null), []);
  assert.deepEqual(filterValidLabelBoxes(undefined), []);
});

test("formatPhotoLabelText sentence-cases English, leaves Hindi untouched, uses NBSP, and suppresses counts on katori dishes", () => {
  assert.equal(
    formatPhotoLabelText({ item: "Chapati", count: 3, confidence: "high" }, { isCountable: true }),
    "3\u00A0chapati"
  );
  assert.equal(
    formatPhotoLabelText({ item: "Chapati", count: 3, confidence: "high" }, { showCount: false, isCountable: true }),
    "Chapati"
  );
  assert.equal(
    formatPhotoLabelText({ item: "Paneer Curry", count: 2, confidence: "high" }, { isCountable: true }),
    "Paneer curry"
  );
  assert.equal(
    formatPhotoLabelText({ item: "YELLOW DAL", count: 1, confidence: "high" }, { isCountable: false }),
    "Yellow dal"
  );
  assert.equal(
    formatPhotoLabelText({ item: "पनीर करी", count: 2, confidence: "high" }, { isCountable: true }),
    "पनीर करी"
  );
  assert.equal(
    formatPhotoLabelText({ item: "Mixed Veg", count: 1, confidence: "low" }, { isCountable: false }),
    "Mixed veg?"
  );
  assert.equal(
    formatPhotoLabelText({ item: "Mixed Veg?", count: 1, confidence: "low" }, { isCountable: false }),
    "Mixed veg?"
  );
  assert.equal(formatMealTypeLabel("dinner"), "Dinner");
  assert.equal(formatMealTypeLabel("BREAKFAST"), "Breakfast");
  assert.equal(formatMealTypeLabel(""), "Meal");
});

test("isKatoriDishName classifies spoonable dishes and excludes non-katori exceptions", () => {
  const mustBeKatori = [
    "Paneer Curry",
    "Paneer Butter Masala",
    "Palak Paneer",
    "Paneer Bhurji",
    "Paneer Tikka Masala",
    "Yellow Dal",
    "Dal Makhani",
    "Mix Veg",
    "Aloo Gobi",
    "Curd",
    "Boondi Raita",
    "Sambar",
    "Kadhi",
    "Kadhi Pakora",
    "Rasam",
    "Rajma",
    "Chole",
    "Chicken Gravy",
    "Steamed Rice",
    "Veg Pulao",
    "Veg Biryani",
    "Khichdi",
    "पनीर करी",
    "कढ़ी पकोड़ा",
    "पीली दाल",
    "चावल"
  ];
  for (const dish of mustBeKatori) {
    assert.equal(isKatoriDishName(dish), true, `Expected katori for "${dish}"`);
  }

  const mustNotBeKatori = [
    "Paneer Pakora",
    "Paneer Paratha",
    "Paneer Tikka",
    "Paneer Tikka Roll",
    "Dal Kachori",
    "Curry Puff",
    "Chapati",
    "Boiled Egg",
    "Idli",
    "Tea",
    "Lassi",
    "Green Chutney",
    "पनीर पराठा",
    "पनीर टिक्का",
    "पनीर पकोड़ा"
  ];
  for (const dish of mustNotBeKatori) {
    assert.equal(isKatoriDishName(dish), false, `Expected non-katori for "${dish}"`);
  }
});

test("photo display, likely range, and stepper ALWAYS use katori for spoonable dishes even on bad/stale payloads", () => {
  assert.equal(formatQuarterFraction(0.75), "¾");
  assert.equal(formatQuarterFraction(1.25), "1¼");
  assert.equal(formatQuarterFraction(1.5), "1½");
  assert.equal(formatQuarterFraction(2), "2");

  const stalePaneer = {
    item: "Paneer Curry",
    count: 2,
    unit: "pieces",
    portionType: "countable",
    grams: 150,
    low: 112,
    high: 188,
    baseGrams: 150,
    baseLow: 112,
    baseHigh: 188,
    kcal: 323,
    protein: 11.3,
    per100g: { kcal: 215, protein: 7.5, carbs: 8.2, fat: 17 },
    nutritionSource: "typical-value"
  };

  assert.equal(resolvePhotoPortionType(stalePaneer), "katori");
  assert.equal(formatPhotoPortion(stalePaneer), "1\u00A0katori");
  assert.equal(
    formatPhotoLikelyRangeText(stalePaneer, "Typical value"),
    "Likely ¾ to 1¼\u00A0katori. Typical value."
  );

  const normalized = normalizePhotoItemForDisplay(stalePaneer);
  assert.equal(normalized.count, 1);
  assert.equal(normalized.unit, "katori");
  assert.equal(normalized.portionType, "katori");
  assert.equal(normalized.grams, 150);

  const steppedUp = stepPhotoItemPortion(stalePaneer, 1);
  assert.equal(steppedUp.grams, 225);
  assert.equal(steppedUp.count, 1);
  assert.equal(formatPhotoPortion(steppedUp), "1½\u00A0katori");

  const steppedDown = stepPhotoItemPortion(stalePaneer, -1);
  assert.equal(steppedDown.grams, 75);
  assert.equal(steppedDown.count, 1);
  assert.equal(formatPhotoPortion(steppedDown), "½\u00A0katori");
});

test("server/src/analyze.js emits foundItems with labelPos, normalizes katori dishes, and preserves Gemini grams", async () => {
  const stageEvents = [];
  const fakeAnalyzer = {
    async findFood() {
      return JSON.stringify({
        items: [
          { item: "Chapati", count: 3, confidence: "high", labelX: 56, labelY: 36 },
          { item: "Paneer Curry", count: 4, confidence: "high", labelX: 18, labelY: 22 },
          { item: "Yellow Dal", count: 2, confidence: "medium", labelX: 20, labelY: 46 },
          { item: "Curd", count: 1, confidence: "high", labelX: 2, labelY: 70 }
        ]
      });
    },
    async estimatePortions() {
      return JSON.stringify({
        items: [
          {
            item: "Chapati",
            count: 3,
            grams: 120,
            low: 100,
            high: 140,
            kcalPer100g: 300,
            proteinPer100g: 10,
            carbsPer100g: 53,
            fatPer100g: 4,
            confidence: "high"
          },
          {
            item: "Paneer Curry",
            count: 4,
            grams: 180,
            low: 140,
            high: 220,
            kcalPer100g: 210,
            proteinPer100g: 8,
            carbsPer100g: 9,
            fatPer100g: 16,
            confidence: "high"
          },
          {
            item: "Yellow Dal",
            count: 2,
            grams: 135,
            low: 110,
            high: 160,
            kcalPer100g: 105,
            proteinPer100g: 5.5,
            carbsPer100g: 14,
            fatPer100g: 3,
            confidence: "medium"
          }
        ]
      });
    }
  };

  const result = await analyzeTrayPhoto({
    imageBuffer: Buffer.from("fake-image-bytes"),
    mimeType: "image/jpeg",
    analyzer: fakeAnalyzer,
    onStage: (evt) => stageEvents.push(evt)
  });

  assert.equal(stageEvents.length, 2);
  assert.equal(stageEvents[0].stage, "finding");
  assert.equal(stageEvents[1].stage, "estimating");
  assert.ok(Array.isArray(stageEvents[1].foundItems));
  assert.equal(stageEvents[1].foundItems.length, 4);
  assert.deepEqual(stageEvents[1].foundItems[0].labelPos, { x: 56, y: 36 });
  assert.deepEqual(stageEvents[1].foundItems[1].labelPos, { x: 18, y: 22 });
  // Spoonable items had count normalized to 1 in FIND stage
  assert.equal(stageEvents[1].foundItems[1].count, 1);
  assert.equal(stageEvents[1].foundItems[2].count, 1);
  // Curd had labelX: 2 (< 5), so validateFindOutput dropped its labelPos
  assert.equal(Object.hasOwn(stageEvents[1].foundItems[3], "labelPos"), false);
  // filterValidLabelBoxes only keeps the 3 valid labels for the overlay
  assert.equal(filterValidLabelBoxes(stageEvents[1].foundItems).length, 3);

  assert.equal(result.items.length, 3);
  const paneer = result.items.find((entry) => entry.item === "Paneer Curry");
  const dal = result.items.find((entry) => entry.item === "Yellow Dal");
  const chapati = result.items.find((entry) => entry.item === "Chapati");

  assert.equal(chapati.count, 3);
  assert.equal(paneer.count, 1);
  assert.equal(paneer.unit, "katori");
  assert.equal(paneer.portionType, "katori");
  assert.equal(paneer.grams, 180); // preserved Gemini estimate
  assert.equal(dal.count, 1);
  assert.equal(dal.unit, "katori");
  assert.equal(dal.portionType, "katori");
  assert.equal(dal.grams, 135); // preserved Gemini estimate
});

test("analyzePlatePhoto forwards foundItems on stage events cleanly", async () => {
  const foundItems = [
    { item: "Chapati", count: 3, confidence: "high", labelPos: { x: 56, y: 36 } },
    { item: "Dal", count: 1, confidence: "medium", labelPos: { x: 20, y: 46 } }
  ];
  const chunks = [
    `${JSON.stringify({ type: "stage", stage: "finding", message: "Finding the food" })}\n`,
    `${JSON.stringify({ type: "stage", stage: "estimating", message: "Estimating amounts", foundItems })}\n`,
    `${JSON.stringify({ type: "result", data: { items: [], totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 } } })}\n`
  ];
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    }
  });

  const receivedStages = [];
  await analyzePlatePhoto({
    blob: new Blob(["fake"], { type: "image/jpeg" }),
    filename: "plate.jpg",
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    onStage: (evt) => receivedStages.push(evt),
    fetchImpl: async () =>
      new Response(stream, {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson" }
      })
  });

  assert.equal(receivedStages.length, 2);
  assert.equal(receivedStages[0].stage, "finding");
  assert.equal(Object.hasOwn(receivedStages[0], "foundItems"), false);
  assert.equal(receivedStages[1].stage, "estimating");
  assert.deepEqual(receivedStages[1].foundItems, foundItems);
});

test("isValidBox2d and deriveLabelPosFromBox2d match server rules", () => {
  assert.equal(isValidBox2d([120, 80, 320, 380]), true);
  assert.deepEqual(deriveLabelPosFromBox2d([120, 80, 320, 380]), { x: 23, y: 22 });
  assert.equal(isValidBox2d([0, 0, 1000, 1000]), false);
  assert.equal(isValidBox2d([50, 50, 950, 950]), false);
  assert.equal(isValidBox2d([300, 100, 200, 400]), false);
  assert.equal(isValidBox2d([100, 400, 300, 400]), false);
  assert.equal(isValidBox2d([100, 200, 300]), false);
  assert.equal(isValidBox2d([-1, 0, 100, 100]), false);
  assert.equal(isValidBox2d([0, 0, 1001, 100]), false);
  assert.equal(isValidBox2d([Number.NaN, 0, 100, 100]), false);
  assert.equal(deriveLabelPosFromBox2d([0, 0, 1000, 1000]), null);
});

test("projectBox2dToCover accounts for object-fit: cover cropping with object-position 50% 40%", () => {
  // Portrait 3:4 photo (1200x1600) cropped into Result hero (390x292)
  // scale = max(390/1200, 292/1600) = 0.325 -> rendered 390x520, offsetY = (292 - 520) * 0.4 = -91.2
  const topDish = projectBox2dToCover([150, 100, 250, 300], {
    containerWidth: 390,
    containerHeight: 292,
    naturalWidth: 1200,
    naturalHeight: 1600
  });
  // Center y_norm = 0.20 -> -91.2 + 0.20 * 520 = 12.8px (naive 20% of 292 would be 58.4px!)
  assert.ok(Math.abs(topDish.centerY - 12.8) < 0.2, `Expected ~12.8, got ${topDish.centerY}`);
  assert.ok(Math.abs(topDish.centerX - 78) < 0.2, `Expected ~78, got ${topDish.centerX}`);

  const lowerDish = projectBox2dToCover([600, 200, 700, 400], {
    containerWidth: 390,
    containerHeight: 292,
    naturalWidth: 1200,
    naturalHeight: 1600
  });
  // Center y_norm = 0.65 -> -91.2 + 0.65 * 520 = 246.8px (naive 65% of 292 would be 189.8px!)
  assert.ok(Math.abs(lowerDish.centerY - 246.8) < 0.2, `Expected ~246.8, got ${lowerDish.centerY}`);

  // Landscape 16:9 photo (1600x900) cropped into Reading hero (390x420)
  // scale = max(390/1600, 420/900) = 0.46667 -> rendered 746.67x420, offsetX = (390 - 746.67) * 0.5 = -178.33
  const leftEdgeDish = projectBox2dToCover([400, 250, 600, 350], {
    containerWidth: 390,
    containerHeight: 420,
    naturalWidth: 1600,
    naturalHeight: 900
  });
  // x_norm = 0.30 -> -178.33 + 0.30 * 746.67 = 45.67px (naive 30% of 390 would be 117px!)
  assert.ok(Math.abs(leftEdgeDish.centerX - 45.67) < 0.5, `Expected ~45.67, got ${leftEdgeDish.centerX}`);
});

test("layoutPhotoLabels never overlaps and never leaves the picture even when boxes collide or sit outside crop", () => {
  const crowded = [
    { item: "Paneer curry", confidence: "high", box_2d: [180, 100, 260, 280] },
    { item: "Mixed veg", confidence: "low", box_2d: [185, 110, 265, 290] },
    { item: "Yellow dal", confidence: "high", box_2d: [190, 105, 270, 285] },
    { item: "Curd", confidence: "high", box_2d: [940, 20, 995, 200] }, // near bottom-left outside crop
    { item: "Chapati", count: 3, confidence: "high", box_2d: [5, 860, 80, 995] }, // near top-right outside crop
    { item: "Whole frame ignored", confidence: "high", box_2d: [0, 0, 1000, 1000] }, // dropped!
    { item: "No box ignored", confidence: "high" } // dropped!
  ];

  const cw = 390;
  const ch = 292;
  const placed = layoutPhotoLabels(crowded, {
    containerWidth: cw,
    containerHeight: ch,
    naturalWidth: 1200,
    naturalHeight: 1600
  });

  // Invalid whole-frame and missing boxes dropped
  assert.equal(placed.length, 5);

  // Every label strictly inside the picture bounds
  for (const p of placed) {
    assert.ok(p.x - p.width / 2 >= 7.9, `${p.labelText} left edge out of bounds: ${p.x - p.width / 2}`);
    assert.ok(p.x + p.width / 2 <= cw - 7.9, `${p.labelText} right edge out of bounds: ${p.x + p.width / 2}`);
    assert.ok(p.y - p.height / 2 >= 7.9, `${p.labelText} top edge out of bounds: ${p.y - p.height / 2}`);
    assert.ok(p.y + p.height / 2 <= ch - 7.9, `${p.labelText} bottom edge out of bounds: ${p.y + p.height / 2}`);
  }

  // Zero pairwise overlaps
  for (let i = 0; i < placed.length; i += 1) {
    for (let j = i + 1; j < placed.length; j += 1) {
      const a = placed[i];
      const b = placed[j];
      const overlapX = Math.abs(a.x - b.x) < (a.width + b.width) / 2;
      const overlapY = Math.abs(a.y - b.y) < (a.height + b.height) / 2;
      assert.equal(
        overlapX && overlapY,
        false,
        `Overlap detected between "${a.labelText}" (${a.x},${a.y},${a.width}x${a.height}) and "${b.labelText}" (${b.x},${b.y},${b.width}x${b.height})`
      );
    }
  }

  // Deterministic across repeated runs
  const secondRun = layoutPhotoLabels(crowded, {
    containerWidth: cw,
    containerHeight: ch,
    naturalWidth: 1200,
    naturalHeight: 1600
  });
  assert.deepEqual(placed, secondRun);
});

test("analyzeTrayPhoto deduplicates duplicate dishes found twice, streams box_2d, and sums macros deterministically", async () => {
  const stageEvents = [];
  const fakeAnalyzer = {
    async findFood() {
      return JSON.stringify({
        items: [
          { item: "Paneer Curry", count: 1, confidence: "high", box_2d: [120, 80, 320, 340] },
          { item: "paneer curry", count: 1, confidence: "medium", box_2d: [130, 360, 330, 560] },
          { item: "Yellow Dal", count: 1, confidence: "high", box_2d: [0, 0, 1000, 1000] }
        ]
      });
    },
    async estimatePortions() {
      return JSON.stringify({
        items: [
          {
            item: "Paneer Curry",
            count: 1,
            grams: 150,
            low: 120,
            high: 180,
            kcalPer100g: 215,
            proteinPer100g: 7.5,
            carbsPer100g: 8.2,
            fatPer100g: 17,
            confidence: "high"
          },
          {
            item: "paneer curry",
            count: 1,
            grams: 100,
            low: 80,
            high: 120,
            kcalPer100g: 215,
            proteinPer100g: 7.5,
            carbsPer100g: 8.2,
            fatPer100g: 17,
            confidence: "low"
          },
          {
            item: "Yellow Dal",
            count: 1,
            grams: 150,
            low: 120,
            high: 180,
            kcalPer100g: 105,
            proteinPer100g: 5.5,
            carbsPer100g: 14,
            fatPer100g: 3,
            confidence: "high"
          }
        ]
      });
    }
  };

  const result = await analyzeTrayPhoto({
    imageBuffer: Buffer.from("fake-image-bytes"),
    mimeType: "image/jpeg",
    analyzer: fakeAnalyzer,
    onStage: (evt) => stageEvents.push(evt)
  });

  // Streaming foundItems deduplicated paneer curry and dropped whole-frame box_2d on dal without dropping dal
  const estimating = stageEvents.find((e) => e.stage === "estimating");
  assert.equal(estimating.foundItems.length, 2);
  assert.deepEqual(estimating.foundItems[0].box_2d, [120, 80, 320, 340]);
  assert.equal(estimating.foundItems[0].confidence, "medium");
  assert.equal(Object.hasOwn(estimating.foundItems[1], "box_2d"), false);

  // Final result merged duplicate paneer curry into ONE line with added grams/macros and lower confidence
  assert.equal(result.items.length, 2);
  const paneer = result.items.find((i) => i.item === "Paneer Curry");
  const dal = result.items.find((i) => i.item === "Yellow Dal");
  assert.equal(paneer.count, 1);
  assert.equal(paneer.grams, 250);
  assert.equal(paneer.low, 200);
  assert.equal(paneer.high, 300);
  assert.equal(paneer.confidence, "low");
  assert.deepEqual(paneer.box_2d, [120, 80, 320, 340]);
  assert.deepEqual(paneer.labelPos, { x: 21, y: 22 });
  assert.equal(Object.hasOwn(dal, "box_2d"), false);
  assert.equal(result.totals.kcal, paneer.kcal + dal.kcal);
});

test("Round 4 (E18/E19/E20): multi-bowl dal labels, Fryums handfuls, condiments in tbsp, never 0 katori", () => {
  const twoBowlItems = [
    {
      item: "Yellow Dal",
      count: 1,
      grams: 300,
      confidence: "high",
      box_2d: [120, 80, 320, 280],
      boxes_2d: [
        [120, 80, 320, 280],
        [120, 420, 320, 620]
      ]
    },
    {
      item: "Chapati",
      count: 3,
      grams: 120,
      confidence: "high",
      box_2d: [420, 500, 780, 920]
    }
  ];

  const placed = layoutPhotoLabels(twoBowlItems, {
    containerWidth: 390,
    containerHeight: 292
  });
  const dalPlaced = placed.filter((p) => p.item.item === "Yellow Dal");
  assert.equal(dalPlaced.length, 2);
  assert.equal(placed.length, 3);
  assert.equal(formatPhotoPortion(twoBowlItems[0]), "2\u00A0katori");

  // Fryums handfuls
  assert.equal(resolvePhotoPortionType({ item: "Fryums", grams: 15 }), "handful");
  assert.equal(formatPhotoPortion({ item: "Fryums", grams: 15 }), "1\u00A0handful");
  assert.equal(formatPhotoPortion({ item: "Fryums", grams: 30 }), "2\u00A0handfuls");

  // Condiments always tbsp, never 0 katori
  assert.equal(formatPhotoPortion({ item: "Mint Chutney", unit: "katori", grams: 15 }), "1\u00A0tbsp");
  assert.equal(formatPhotoPortion({ item: "Yellow Dal", unit: "katori", grams: 10 }), "½\u00A0katori");
  assert.equal(formatPhotoPortion({ item: "Yellow Dal", unit: "katori", grams: 0 }), "½\u00A0katori");
});
