import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  MAX_OPEN_QUESTIONS_PER_MEAL,
  applyAutoRememberedPrepToItems,
  applyHowMadeChoice,
  applyWhichDishChoice,
  buildHowMadeQuestion,
  buildWhichDishQuestion,
  matchReplyToOpenQuestion,
  recordPhotoNameCorrection,
  recordPrepAnswer,
  selectOpenQuestionsForMeal,
  tagTranscriptPrepSpecificity
} from "../src/lib/dishFollowUp.js";
import { createStorage } from "../src/lib/storage.js";
import { applyDraftCommand } from "../src/app/agentController.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

function createMemoryBackend() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k)
  };
}

test("Point 1: which_dish triggers on low confidence, twoCallsDisagree, or menuDisagrees; updates numbers in code", () => {
  // High confidence & no disagreement -> no question
  const sure = buildWhichDishQuestion(
    { id: "1", item: "Steamed Rice", confidence: "high", grams: 150, fromPhoto: true },
    { source: "photo" }
  );
  assert.equal(sure, null);

  // Low confidence + menu disagrees + alternatives -> shows "Not sure. Is it" with 2-4 names
  const q = buildWhichDishQuestion(
    {
      id: "2",
      item: "Rajma",
      confidence: "low",
      menuDisagrees: true,
      menuCandidate: "Lobia",
      alternatives: ["Beetroot sabzi"],
      grams: 150,
      fromPhoto: true
    },
    { source: "photo", menuDishes: ["Lobia"] }
  );
  assert.ok(q);
  assert.equal(q.kind, "which_dish");
  assert.equal(q.prompt, "Not sure. Is it");
  assert.equal(q.showSomethingElse, true);
  assert.ok(q.choices.length >= 2 && q.choices.length <= 4);
  const names = q.choices.map((c) => c.dishName);
  assert.ok(names.includes("Rajma"));
  assert.ok(names.includes("Lobia"));
  assert.ok(names.includes("Beetroot sabzi"));

  // Tapping Beetroot sabzi renames line, recalculates kcal/macros from code, removes question
  const beetroot = q.choices.find((c) => c.dishName === "Beetroot sabzi");
  const updated = applyWhichDishChoice({ id: "2", item: "Rajma", grams: 150, confidence: "low" }, beetroot);
  assert.equal(updated.item, "Beetroot sabzi");
  assert.equal(updated.dishQuestionResolved, true);
  assert.equal(updated.notSure, false);
  assert.equal(updated.confidence, "high");
  assert.equal(buildWhichDishQuestion(updated, { source: "photo" }), null);

  // Two calls disagree even at medium confidence
  const twoCallQ = buildWhichDishQuestion(
    {
      id: "3",
      item: "Lobia",
      confidence: "medium",
      twoCallsDisagree: true,
      otherCallName: "Rajma",
      grams: 150,
      fromPhoto: true
    },
    { source: "photo" }
  );
  assert.ok(twoCallQ);
  assert.ok(twoCallQ.choices.some((c) => c.dishName === "Rajma"));
});

test("Point 2: all 7 how-it-was-made groups work, change kcal >~15%, default usual selected, and skip when specified", () => {
  const cases = [
    { item: { item: "Chapati", count: 2, grams: 80, unit: "pieces" }, group: "chapati", specified: { item: "Butter Chapati", count: 2, grams: 80 }, usual: "plain" },
    { item: { item: "Egg", count: 2, grams: 100, unit: "pieces" }, group: "egg", specified: { item: "Fried egg", count: 2, grams: 100 }, usual: "boiled" },
    { item: { item: "Aloo Paratha", count: 1, grams: 70, unit: "pieces" }, group: "paratha", specified: { item: "Aloo Paratha with butter", count: 1, grams: 80 }, usual: "little_oil" },
    { item: { item: "Chilli Paneer", count: 1, grams: 150, unit: "katori" }, group: "paneer_chicken", specified: { item: "Chilli Paneer Dry", count: 1, grams: 150 }, usual: "in_gravy" },
    { item: { item: "Tea", count: 1, grams: 150, unit: "cup" }, group: "tea_coffee", specified: { item: "Tea no sugar", count: 1, grams: 150 }, usual: "with_sugar" },
    { item: { item: "Milk", count: 1, grams: 150, unit: "cup" }, group: "milk", specified: { item: "Toned milk", count: 1, grams: 150 }, usual: "toned" },
    { item: { item: "Papad", count: 2, grams: 30, unit: "pieces" }, group: "chips_papad", specified: { item: "Fried papad", count: 2, grams: 30 }, usual: "roasted" }
  ];

  for (const tc of cases) {
    const q = buildHowMadeQuestion(tc.item);
    assert.ok(q, `Expected how_made question for ${tc.item.item}`);
    assert.equal(q.groupId, tc.group);
    assert.equal(q.selectedChoiceId, tc.usual, `Usual choice should be pre-selected for ${tc.group}`);
    const kcals = q.choices.map((c) => c.kcal);
    const minK = Math.min(...kcals);
    const maxK = Math.max(...kcals);
    const ratio = (maxK - minK) / minK;
    assert.ok(ratio >= 0.15, `${tc.group} calorie swing should be >= 15%, got ${(ratio * 100).toFixed(1)}%`);

    assert.equal(buildHowMadeQuestion(tc.specified), null, `Should skip when specified: ${tc.specified.item}`);
  }

  // Generic chicken too
  const chQ = buildHowMadeQuestion({ item: "Chicken", count: 1, grams: 150, unit: "katori" });
  assert.ok(chQ);
  assert.equal(chQ.groupId, "paneer_chicken");
  assert.equal(buildHowMadeQuestion({ item: "Chicken Curry", count: 1, grams: 150, unit: "katori" }), null);

  // Coffee too
  const cofQ = buildHowMadeQuestion({ item: "Coffee", count: 1, grams: 150, unit: "cup" });
  assert.ok(cofQ);
  assert.equal(cofQ.groupId, "tea_coffee");

  // Packaged foods (e.g. potato chips packet, branded snacks) must NOT ask "How was it made?"
  assert.equal(buildHowMadeQuestion({ item: "Potato chips", count: 1, grams: 50, unit: "packet" }), null);
  assert.equal(buildHowMadeQuestion({ item: "Lay's", count: 1, grams: 50, unit: "packet" }), null);
  assert.equal(buildHowMadeQuestion({ item: "Milk", count: 1, grams: 500, isPackaged: true }), null);
  assert.equal(buildHowMadeQuestion({ item: "Tea", count: 1, grams: 150, nutritionSource: "from-packet" }), null);
  assert.equal(buildHowMadeQuestion({ item: "Papad", count: 1, grams: 15, nutritionSource: "open-food-facts" }), null);
});

test("Point 3: calm cap — max 1 question per line, max 2 per meal sorted by largest calorie swing, never blocks Log", () => {
  const items = [
    { id: "a", item: "Papad", count: 1, grams: 15, unit: "pieces", fromPhoto: true, confidence: "high" }, // small kcal swing (~12 kcal)
    { id: "b", item: "Chapati", count: 3, grams: 120, unit: "pieces", fromPhoto: true, confidence: "high" }, // ~90 kcal swing
    { id: "c", item: "Egg", count: 2, grams: 100, unit: "pieces", fromPhoto: true, confidence: "high" }, // ~90 kcal swing
    { id: "d", item: "Tea", count: 1, grams: 150, unit: "cup", fromPhoto: true, confidence: "high" } // ~40 kcal swing
  ];
  const open = selectOpenQuestionsForMeal(items, { source: "photo" });
  assert.equal(open.size, MAX_OPEN_QUESTIONS_PER_MEAL);
  assert.equal(open.size, 2);
  // Papad (smallest swing) must NOT be in the top 2
  assert.equal(open.has(0), false);
  // Chapati (3 pcs = +90 kcal) and Egg (2 pcs = +90 kcal) should be picked
  assert.equal(open.has(1), true);
  assert.equal(open.has(2), true);

  // CheckLogScreen stamps unanswered items with notSure: true and never disables Log
  const checkSrc = fs.readFileSync(path.join(clientRoot, "src/photo/CheckLogScreen.jsx"), "utf8");
  assert.match(checkSrc, /notSure:\s*true/);
  assert.match(checkSrc, /prepUnresolved:\s*true/);
  assert.match(checkSrc, /item\.confidence === "low" \|\| item\.notSure === true/);
});

test("Point 4: phone memory — prep becomes 1st choice then auto-applies after 2nd time; photo name NEVER auto-applies", () => {
  const backend = createMemoryBackend();
  const storage = createStorage(backend);

  // 1st answer: chapati with ghee
  let mem = recordPrepAnswer({}, "chapati", "with_ghee", "With ghee or butter");
  assert.equal(mem.prep.chapati.count, 1);

  let q1 = buildHowMadeQuestion({ item: "Chapati", count: 2, grams: 80 }, { dishMemory: mem });
  assert.ok(q1, "Should still ask after 1st answer");
  assert.equal(q1.choices[0].id, "with_ghee", "Remembered answer should be first choice");
  assert.equal(q1.selectedChoiceId, "with_ghee");

  // 2nd identical answer -> auto-applies next time and stops asking!
  mem = recordPrepAnswer(mem, "chapati", "with_ghee", "With ghee or butter");
  assert.equal(mem.prep.chapati.count, 2);

  // Persist & reload from storage
  storage.saveState({ ...storage.loadState().state, dishMemory: mem });
  const reloaded = storage.loadState().state.dishMemory;
  assert.equal(reloaded.prep.chapati.count, 2);

  assert.equal(buildHowMadeQuestion({ item: "Chapati", count: 2, grams: 80 }, { dishMemory: reloaded }), null);
  const auto = applyAutoRememberedPrepToItems([{ id: "c1", item: "Chapati", count: 2, grams: 80 }], reloaded);
  assert.equal(auto.changed, true);
  assert.equal(auto.items[0].item, "Chapati with ghee");
  assert.equal(auto.items[0].prepResolved, true);

  // Photo name correction repeated 5 times: STILL only first choice, NEVER auto-applied!
  let photoMem = {};
  for (let i = 0; i < 5; i += 1) {
    photoMem = recordPhotoNameCorrection(photoMem, "Lobia", "Beetroot sabzi");
  }
  assert.equal(photoMem.photoNames.lobia.count, 5);
  const photoQ = buildWhichDishQuestion(
    { id: "p1", item: "Lobia", confidence: "low", alternatives: ["Rajma"], grams: 150, fromPhoto: true },
    { source: "photo", dishMemory: photoMem }
  );
  assert.ok(photoQ, "Photo name correction must NEVER stop asking / auto-apply");
  assert.equal(photoQ.choices[0].dishName, "Beetroot sabzi", "Correction must appear as first choice");
});

test("Point 5: bar & voice specificity ('had egg' vs 'had fried egg') and direct bar replies ('with ghee', \"it's rajma\")", async () => {
  const unspecified = tagTranscriptPrepSpecificity(
    [{ id: "e1", item: "Boiled Egg", count: 2, grams: 100 }],
    "had 2 eggs"
  );
  assert.equal(unspecified[0].item, "Egg");
  assert.equal(unspecified[0].prepUnspecified, true);
  assert.ok(buildHowMadeQuestion(unspecified[0]));

  const specified = tagTranscriptPrepSpecificity(
    [{ id: "e2", item: "Fried egg", count: 2, grams: 110 }],
    "had 2 fried eggs"
  );
  assert.equal(specified[0].prepResolved, true);
  assert.equal(buildHowMadeQuestion(specified[0]), null);

  // Reply "with ghee" answers open chapati question via applyDraftCommand (zero network call!)
  const gheeRes = await applyDraftCommand({
    text: "with ghee",
    draftMealType: "dinner",
    draftItems: [{ id: "c1", item: "Chapati", count: 2, grams: 80, unit: "pieces" }],
    draftSource: "photo",
    sendCommand: async () => {
      throw new Error("Must not call model when answering open question");
    }
  });
  assert.equal(gheeRes.ok, true);
  assert.equal(gheeRes.nextItems[0].item, "Chapati with ghee");
  assert.equal(gheeRes.answeredQuestion.memoryUpdate.prep.chapati.choiceId, "with_ghee");

  // Reply "it's rajma" answers open which_dish question via applyDraftCommand (zero network call!)
  const rajmaRes = await applyDraftCommand({
    text: "it's rajma",
    draftMealType: "lunch",
    draftItems: [
      { id: "r1", item: "Lobia", confidence: "low", alternatives: ["Rajma", "Beetroot sabzi"], grams: 150, fromPhoto: true }
    ],
    draftSource: "photo",
    sendCommand: async () => {
      throw new Error("Must not call model when answering open question");
    }
  });
  assert.equal(rajmaRes.ok, true);
  assert.equal(rajmaRes.nextItems[0].item, "Rajma");
  assert.equal(rajmaRes.nextItems[0].dishQuestionResolved, true);

  // Matcher also handles "with ghee" and "it's rajma" directly
  const qs = selectOpenQuestionsForMeal([{ id: "c1", item: "Chapati", count: 2, grams: 80 }], { source: "photo" });
  const m = matchReplyToOpenQuestion("with ghee", qs);
  assert.equal(m?.choice?.id, "with_ghee");
});

test("Point 6: allergen warning appears right on choices matching user allergies", () => {
  // Chapati with milk allergy: "With ghee or butter" says "contains milk", "Plain" does not
  const chapatiQ = buildHowMadeQuestion({ item: "Chapati", count: 2, grams: 80 }, { allergies: ["milk"] });
  const plain = chapatiQ.choices.find((c) => c.id === "plain");
  const ghee = chapatiQ.choices.find((c) => c.id === "with_ghee");
  assert.equal(plain.allergenNote, "");
  assert.match(ghee.allergenNote, /milk/i);

  // Which-dish with peanut allergy: Lemon rice flags peanut
  const dishQ = buildWhichDishQuestion(
    {
      id: "x1",
      item: "Jeera Rice",
      confidence: "low",
      alternatives: ["Lemon Rice"],
      grams: 150,
      fromPhoto: true
    },
    { source: "photo", allergies: ["peanut"] }
  );
  const lemon = dishQ.choices.find((c) => c.dishName === "Lemon rice");
  assert.ok(lemon);
  assert.match(lemon.allergenNote, /peanut/i);

  // ItemQuestionLine renders allergenNote inside choice button
  const lineSrc = fs.readFileSync(path.join(clientRoot, "src/photo/ItemQuestionLine.jsx"), "utf8");
  assert.match(lineSrc, /choice\.allergenNote/);
  assert.match(lineSrc, /prod\.allergenNote/);
});
