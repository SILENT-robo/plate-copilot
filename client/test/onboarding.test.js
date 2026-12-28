import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  BMI_LOSE_WARNING,
  checkSampleMenuAvailable,
  countDayDishes,
  createStepHistoryController,
  DEFAULT_ONBOARDING_PROFILE,
  EMPTY_ONBOARDING_PROFILE,
  evaluateProfile,
  fetchSampleMenuFile,
  formatActivityLabel,
  formatAgeLabel,
  formatAllergiesLabel,
  formatDayName,
  formatDietLabel,
  formatDishCountLabel,
  formatElapsedReading,
  formatGoalLabel,
  formatHeightLabel,
  formatSexLabel,
  formatWeightLabel,
  getAllergenChoices,
  getReadingStageLabel,
  isProfileComplete,
  normalizeOnboardingProfile,
  REQUIRED_PROFILE_FIELDS,
  SAMPLE_MENU_URL,
  summarizeMenuDays,
  validateProfileField,
  WELCOME_TRAY_ITEMS
} from "../src/onboarding/onboardingHelpers.js";

const SAMPLE_COMPLETE_PROFILE = Object.freeze({
  age: 20,
  sex: "male",
  weightKg: 68,
  heightCm: 174,
  activity: "walking",
  goal: "maintain",
  diet: "egg"
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ONBOARDING_DIR = path.resolve(__dirname, "../src/onboarding");

test("sentence label formatters show blank placeholders when empty and non-breaking spaces when filled", () => {
  assert.equal(formatAgeLabel(null), "age");
  assert.equal(formatAgeLabel(20), "20");

  assert.equal(formatSexLabel(null), "sex");
  assert.equal(formatSexLabel("male"), "male");
  assert.equal(formatSexLabel("female"), "female");
  assert.equal(formatSexLabel("prefer_not_to_say"), "prefer not to say");

  assert.equal(formatActivityLabel(null), "activity");
  assert.equal(formatActivityLabel("sitting"), "mostly sit");
  assert.equal(formatActivityLabel("walking"), "walk a lot");
  assert.equal(formatActivityLabel("sport"), "play sport or lift");

  assert.equal(formatGoalLabel(null), "goal");
  assert.equal(formatGoalLabel("lose"), "lose weight");
  assert.equal(formatGoalLabel("maintain"), "stay the same");
  assert.equal(formatGoalLabel("gain"), "gain muscle");

  assert.equal(formatDietLabel(null), "diet");
  assert.equal(formatDietLabel("veg"), "veg");
  assert.equal(formatDietLabel("egg"), "veg and egg");
  assert.equal(formatDietLabel("nonveg"), "non-veg");

  assert.equal(formatWeightLabel(null), "weight");
  assert.equal(formatWeightLabel(68), "68\u00A0kg");
  assert.equal(formatWeightLabel(68.5), "68.5\u00A0kg");

  assert.equal(formatHeightLabel(null), "height");
  assert.equal(formatHeightLabel(174), "174\u00A0cm");
});

test("formatAllergiesLabel handles empty, single, pair, multiple, and unknown values", () => {
  assert.equal(formatAllergiesLabel([]), "no allergies");
  assert.equal(formatAllergiesLabel(null), "no allergies");
  assert.equal(formatAllergiesLabel(["peanut"]), "peanut allergy");
  assert.equal(formatAllergiesLabel(["milk", "peanut"]), "milk and peanut allergies");
  assert.equal(
    formatAllergiesLabel(["milk", "egg", "peanut"]),
    "milk, egg and peanut allergies"
  );
  assert.equal(formatAllergiesLabel(["unknown_item"]), "no allergies");
  assert.ok(getAllergenChoices().length >= 8);
});

test("new user profile starts completely empty and never invents default values", () => {
  for (const field of REQUIRED_PROFILE_FIELDS) {
    assert.equal(EMPTY_ONBOARDING_PROFILE[field], null);
    assert.equal(DEFAULT_ONBOARDING_PROFILE[field], null);
  }
  assert.deepEqual(normalizeOnboardingProfile(null), EMPTY_ONBOARDING_PROFILE);
  assert.equal(isProfileComplete(EMPTY_ONBOARDING_PROFILE), false);
  assert.deepEqual(
    normalizeOnboardingProfile({ age: 23, sex: "female", weightKg: 58.24, heightCm: 162.7, activity: "sport", goal: "gain", diet: "veg" }),
    { age: 23, sex: "female", weightKg: 58.2, heightCm: 163, activity: "sport", goal: "gain", diet: "veg" }
  );
  const partial = normalizeOnboardingProfile({ age: -5, sex: "invalid", weightKg: 70 });
  assert.equal(partial.age, null);
  assert.equal(partial.sex, null);
  assert.equal(partial.weightKg, 70);
  assert.equal(partial.heightCm, null);
  assert.equal(partial.activity, null);
  assert.equal(partial.goal, null);
  assert.equal(partial.diet, null);
  assert.equal(isProfileComplete(partial), false);
  assert.equal(isProfileComplete(SAMPLE_COMPLETE_PROFILE), true);
});

test("evaluateProfile rejects empty or partially filled profiles until every required field is chosen", () => {
  const emptyEval = evaluateProfile(EMPTY_ONBOARDING_PROFILE);
  assert.equal(emptyEval.valid, false);
  assert.equal(emptyEval.incomplete, true);
  assert.equal(emptyEval.missingFields.length, REQUIRED_PROFILE_FIELDS.length);
  assert.equal(emptyEval.targets, null);

  for (const field of REQUIRED_PROFILE_FIELDS) {
    const missingOne = { ...SAMPLE_COMPLETE_PROFILE, [field]: null };
    const res = evaluateProfile(missingOne);
    assert.equal(res.valid, false, `Expected invalid when ${field} is missing`);
    assert.equal(res.incomplete, true);
    assert.deepEqual(res.missingFields, [field]);
  }
});

test("validateProfileField enforces shared bounds: age 18-100 integer, weight 25-250, height 100-250", () => {
  assert.equal(validateProfileField("age", 17).valid, false);
  assert.equal(validateProfileField("age", 18.5).valid, false);
  assert.equal(validateProfileField("age", "").valid, false);
  assert.equal(validateProfileField("age", 18).valid, true);
  assert.equal(validateProfileField("age", 100).valid, true);
  assert.equal(validateProfileField("age", 101).valid, false);

  assert.equal(validateProfileField("weightKg", 20).valid, false);
  assert.equal(validateProfileField("weightKg", 24).valid, false);
  assert.equal(validateProfileField("weightKg", 25).valid, true);
  assert.equal(validateProfileField("weightKg", 250).valid, true);
  assert.equal(validateProfileField("weightKg", 251).valid, false);
  assert.equal(validateProfileField("weightKg", 300).valid, false);

  assert.equal(validateProfileField("heightCm", 99).valid, false);
  assert.equal(validateProfileField("heightCm", 100).valid, true);
  assert.equal(validateProfileField("heightCm", 250).valid, true);
  assert.equal(validateProfileField("heightCm", 251).valid, false);

  assert.equal(validateProfileField("sex", "other").valid, false);
  assert.equal(validateProfileField("activity", "flying").valid, false);
  assert.equal(validateProfileField("goal", "bulk").valid, false);
  assert.equal(validateProfileField("diet", "keto").valid, false);
});

test("evaluateProfile enforces BMI < 18.5 lose guardrail and 1500 kcal floor", () => {
  const defaultEval = evaluateProfile(SAMPLE_COMPLETE_PROFILE);
  assert.equal(defaultEval.valid, true);
  assert.equal(defaultEval.isUnderweight, false);
  assert.equal(defaultEval.loseBlocked, false);
  assert.ok(defaultEval.targets.kcal >= 1500);
  assert.ok(defaultEval.targetSummary.includes("\u00A0kcal"));
  assert.ok(defaultEval.targetSummary.includes("\u00A0g protein"));
  assert.ok(defaultEval.targetSummary.includes("\u00A0g carbs"));
  assert.ok(defaultEval.targetSummary.includes("\u00A0g fat"));

  const underweightLose = evaluateProfile({
    ...SAMPLE_COMPLETE_PROFILE,
    weightKg: 48,
    heightCm: 175,
    goal: "lose"
  });
  assert.equal(underweightLose.valid, false);
  assert.equal(underweightLose.isUnderweight, true);
  assert.equal(underweightLose.loseBlocked, true);
  assert.equal(underweightLose.error, BMI_LOSE_WARNING);

  const underweightMaintain = evaluateProfile({
    ...SAMPLE_COMPLETE_PROFILE,
    weightKg: 48,
    heightCm: 175,
    goal: "maintain"
  });
  assert.equal(underweightMaintain.valid, true);
  assert.equal(underweightMaintain.loseBlocked, true);

  const floorEval = evaluateProfile({
    age: 55,
    sex: "female",
    weightKg: 46,
    heightCm: 150,
    activity: "sitting",
    goal: "lose",
    diet: "veg"
  });
  assert.equal(floorEval.valid, true);
  assert.ok(floorEval.targets.kcal >= 1500);

  const lowWeightBounds = evaluateProfile({
    ...SAMPLE_COMPLETE_PROFILE,
    weightKg: 22
  });
  assert.equal(lowWeightBounds.valid, false);
  assert.match(lowWeightBounds.error, /25/);
});

test("menu day count formatting and ordering match storyboard", () => {
  assert.equal(formatDayName("monday"), "Monday");
  assert.equal(formatDayName("SUNDAY"), "Sunday");
  assert.equal(formatDayName("any"), "Any day");

  assert.equal(formatDishCountLabel(0), "No dishes");
  assert.equal(formatDishCountLabel(1), "1\u00A0dish");
  assert.equal(formatDishCountLabel(24), "24\u00A0dishes");

  const sampleDay = {
    day: "monday",
    meals: {
      breakfast: [{ dish: "Poha" }, { dish: "Tea" }],
      lunch: [{ dish: "Chapati" }],
      snacks: [],
      dinner: [{ dish: "Dal" }, { dish: "Rice" }]
    }
  };
  assert.equal(countDayDishes(sampleDay), 5);

  const summarized = summarizeMenuDays({
    days: [
      { day: "wednesday", meals: { lunch: [{ dish: "Dal" }] } },
      { day: "any", meals: { snacks: [{ dish: "Tea" }] } },
      { day: "monday", meals: { breakfast: [{ dish: "Idli" }, { dish: "Sambar" }] } }
    ]
  });
  assert.deepEqual(
    summarized.map((d) => [d.label, d.countLabel]),
    [
      ["Monday", "2\u00A0dishes"],
      ["Wednesday", "1\u00A0dish"],
      ["Any day", "1\u00A0dish"]
    ]
  );
  assert.deepEqual(summarizeMenuDays(null), []);
});

test("honest reading status helpers never emit fake day names or counts", () => {
  assert.equal(formatElapsedReading(0), "Starting");
  assert.equal(formatElapsedReading(12), "12\u00A0s");
  for (const s of [0, 2, 5, 19, 35]) {
    const label = getReadingStageLabel(s);
    assert.ok(label.length > 0);
    assert.doesNotMatch(label, /monday|tuesday|wednesday|thursday|friday|saturday|sunday/i);
    assert.doesNotMatch(label, /\d+\s*dish/i);
  }
});

test("checkSampleMenuAvailable requires 200 and image/* content-type", async () => {
  const seen = [];
  const makeFetch = (status, contentType) => async (url, opts) => {
    seen.push({ url, method: opts?.method });
    return {
      status,
      headers: { get: (name) => (name.toLowerCase() === "content-type" ? contentType : null) }
    };
  };

  assert.equal(await checkSampleMenuAvailable(makeFetch(200, "image/png")), true);
  assert.equal(seen[0].url, SAMPLE_MENU_URL);
  assert.equal(seen[0].method, "HEAD");

  assert.equal(await checkSampleMenuAvailable(makeFetch(200, "image/webp; charset=binary")), true);
  assert.equal(await checkSampleMenuAvailable(makeFetch(200, "text/html; charset=utf-8")), false);
  assert.equal(await checkSampleMenuAvailable(makeFetch(404, "image/png")), false);
  assert.equal(await checkSampleMenuAvailable(makeFetch(204, "image/png")), false);
  assert.equal(
    await checkSampleMenuAvailable(async () => {
      throw new Error("offline");
    }),
    false
  );
  assert.equal(await checkSampleMenuAvailable(null), false);
});

test("fetchSampleMenuFile returns blob/file only for real 200 image response", async () => {
  const okFetch = async () => ({
    status: 200,
    headers: { get: () => "image/png" },
    blob: async () => new Blob(["fake-png-bytes"], { type: "image/png" })
  });
  const file = await fetchSampleMenuFile(okFetch);
  assert.ok(file);
  assert.equal(file.type, "image/png");

  const htmlFetch = async () => ({
    status: 200,
    headers: { get: () => "text/html" },
    blob: async () => new Blob(["<html></html>"], { type: "text/html" })
  });
  await assert.rejects(() => fetchSampleMenuFile(htmlFetch), /not a valid image/i);

  const missingFetch = async () => ({
    status: 404,
    headers: { get: () => "text/plain" },
    blob: async () => new Blob(["missing"])
  });
  await assert.rejects(() => fetchSampleMenuFile(missingFetch), /not available/i);
});

test("Welcome tray matches storyboard items and onboarding assets stay clean", () => {
  assert.deepEqual(
    WELCOME_TRAY_ITEMS.map((item) => item.dish),
    ["Chapati", "Paneer curry", "Yellow dal", "Curd"]
  );
  assert.equal(WELCOME_TRAY_ITEMS[0].count, 3);

  const css = readFileSync(path.join(ONBOARDING_DIR, "onboarding.css"), "utf8");
  assert.doesNotMatch(css, /https?:\/\//i);
  assert.doesNotMatch(css, /box-shadow\s*:/i);
  assert.doesNotMatch(css, /gradient\(/i);
  assert.doesNotMatch(css, /border-radius\s*:\s*999/i);
  assert.doesNotMatch(css, /tabular-nums/i);

  const readSrc = readFileSync(path.join(ONBOARDING_DIR, "MenuReadScreen.jsx"), "utf8");
  assert.doesNotMatch(readSrc, /Monday.*24/);
  assert.doesNotMatch(readSrc, /Thursday.*Reading/);

  const formSrc = readFileSync(path.join(ONBOARDING_DIR, "SentenceProfileForm.jsx"), "utf8");
  const sentenceBlock = formSrc.match(/<p className="pc-onb-sentence">([\s\S]*?)<\/p>/);
  assert.ok(sentenceBlock, "Expected pc-onb-sentence paragraph in SentenceProfileForm.jsx");
  assert.doesNotMatch(sentenceBlock[1], /\}[ \t]+[,.]/);
  assert.doesNotMatch(sentenceBlock[1], /\{" "\}[,.]/);
  assert.match(formSrc, /setDraftText\(currentVal === null \|\| currentVal === undefined \? "" : String\(currentVal\)\)/);
  assert.doesNotMatch(formSrc, /DEFAULT_ONBOARDING_PROFILE/);
  assert.match(css, /\.pc-onb-sent-btn\s*\{[^}]*padding:\s*4px 0;/s);
  assert.match(css, /\.pc-onb-sent-btn--blank/);

  const youSrc = readFileSync(path.join(ONBOARDING_DIR, "YouOnboardingScreen.jsx"), "utf8");
  assert.doesNotMatch(youSrc, /DEFAULT_ONBOARDING_PROFILE/);
  assert.match(youSrc, /disabled=\{!evaluation\.valid\}/);
});

test("step history controller syncs browser back and in-app back with zero dead presses or duplicate pushes (item 22)", () => {
  const entries = [{ pcFlow: "root" }];
  let cursor = 0;
  const listeners = new Set();

  const fakeWindow = {
    history: {
      get state() {
        return entries[cursor] ?? null;
      },
      pushState(state) {
        entries.splice(cursor + 1);
        entries.push(state);
        cursor = entries.length - 1;
      },
      replaceState(state) {
        entries[cursor] = state;
      },
      back() {
        if (cursor <= 0) return;
        cursor -= 1;
        for (const fn of listeners) fn({ state: entries[cursor] });
      }
    },
    addEventListener(type, fn) {
      if (type === "popstate") listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "popstate") listeners.delete(fn);
    }
  };

  const seenSteps = [];
  const ctrl = createStepHistoryController({
    flowId: "onboarding",
    initialStep: "welcome",
    windowObj: fakeWindow,
    onStepChange: (step) => seenSteps.push(step)
  });

  // Replace current entry instead of pushing duplicate on mount
  assert.equal(entries.length, 1);
  assert.equal(entries[0].pcFlow, "onboarding");
  assert.equal(entries[0].step, "welcome");

  // Push welcome -> menu-ask
  ctrl.push("menu-ask");
  assert.equal(entries.length, 2);
  assert.equal(entries[1].step, "menu-ask");

  // Duplicate push of same step is ignored
  ctrl.push("menu-ask");
  assert.equal(entries.length, 2);

  // Push menu-ask -> menu-read
  ctrl.push("menu-read");
  assert.equal(entries.length, 3);
  assert.equal(entries[2].step, "menu-read");

  // Transient menu-read -> you uses replace so Back skips finished upload screen (no dead press!)
  ctrl.replace("you");
  assert.equal(entries.length, 3);
  assert.equal(entries[2].step, "you");

  // Browser back from you -> lands directly on menu-ask
  fakeWindow.history.back();
  assert.equal(seenSteps[seenSteps.length - 1], "menu-ask");

  // In-app back from menu-ask -> calls history.back() and lands on welcome
  assert.equal(ctrl.back(), true);
  assert.equal(seenSteps[seenSteps.length - 1], "welcome");
  assert.equal(cursor, 0);

  // No further back entries inside the flow
  assert.equal(ctrl.back(), false);

  ctrl.dispose();
  assert.equal(listeners.size, 0);

  // Verify FirstTimeFlow.jsx and MenuUploadFlow.jsx wire step history + popstate
  const firstSrc = readFileSync(path.join(ONBOARDING_DIR, "FirstTimeFlow.jsx"), "utf8");
  const uploadSrc = readFileSync(path.join(ONBOARDING_DIR, "MenuUploadFlow.jsx"), "utf8");
  assert.match(firstSrc, /createStepHistoryController/);
  assert.match(uploadSrc, /createStepHistoryController/);
});
