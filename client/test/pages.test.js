import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ALLERGEN_OPTIONS
} from "../src/lib/allergens.js";
import {
  formatAllergenDishesLabel
} from "../src/lib/dishFormat.js";
import {
  addCanteenItem,
  addCustomDislike,
  addMenuDish,
  computeWipeSummary,
  countWorkoutsThisWeek,
  formatAccountRowValue,
  formatAllergiesRowValue,
  formatCanteenPrice,
  formatDishInSentenceList,
  formatFavouriteSummary,
  formatFavouritesRowValue,
  formatGymRowValue,
  formatMealDishSummary,
  formatMenuRowValue,
  formatTargetsRowValue,
  formatWeightRowValue,
  getFriendlyAccountError,
  getMenuDayEntry,
  getSyncStatusText,
  parseCanteenPrice,
  pickInitialMenuDay,
  removeCanteenItem,
  removeCustomDislike,
  removeMenuDish,
  updateCanteenItem,
  updateMenuDish,
  validateAccountForm
} from "../src/pages/pagesHelpers.js";

describe("MoreScreen row value formatters", () => {
  it("formats Mess menu date or Not added", () => {
    assert.equal(formatMenuRowValue(null), "Not added");
    assert.equal(formatMenuRowValue({ days: [] }), "Not added");
    const ts = new Date(2026, 11, 28, 12, 0, 0).getTime();
    assert.equal(
      formatMenuRowValue({ uploadedAt: ts, days: [{ day: "monday", meals: {} }] }),
      "From 28 Dec"
    );
  });

  it("formats Targets kcal with non-breaking space or Not set", () => {
    assert.equal(formatTargetsRowValue(null), "Not set");
    assert.equal(formatTargetsRowValue({ valid: false, kcal: 2000 }), "Not set");
    assert.equal(formatTargetsRowValue({ valid: true, kcal: 2680 }), "2,680\u00A0kcal");
    assert.equal(formatTargetsRowValue({ kcal: 1500 }), "1,500\u00A0kcal");
  });

  it("formats Allergies and dislikes cleanly", () => {
    assert.equal(formatAllergiesRowValue([], []), "None");
    assert.equal(formatAllergiesRowValue(["milk", "peanut"], []), "Milk, peanut");
    assert.equal(formatAllergiesRowValue(["milk", "peanut", "soya"], []), "Milk, peanut +1");
    assert.equal(formatAllergiesRowValue([], ["karela"]), "1 dislike");
    assert.equal(formatAllergiesRowValue([], ["karela", "bhindi"]), "2 dislikes");
    assert.equal(formatAllergiesRowValue(["milk"], ["karela"]), "Milk +1");
  });

  it("formats Favourites count", () => {
    assert.equal(formatFavouritesRowValue([]), "0");
    assert.equal(formatFavouritesRowValue([{}, {}, {}, {}]), "4");
  });

  it("counts Gym workouts in the current 7-day window", () => {
    const now = new Date(2026, 11, 28, 14, 0, 0);
    const workouts = [
      { dayKey: "2026-12-28" },
      { dayKey: "2026-12-23" },
      { dayKey: "2026-12-20" } // older than 7 days
    ];
    assert.equal(countWorkoutsThisWeek(workouts, now), 2);
    assert.equal(formatGymRowValue(workouts, now), "2 this week");
    assert.equal(formatGymRowValue([], now), "0 this week");
  });

  it("formats latest Weight with non-breaking space or Not added", () => {
    assert.equal(formatWeightRowValue([], null), "Not added");
    assert.equal(formatWeightRowValue([], { weightKg: 68 }), "68\u00A0kg");
    assert.equal(
      formatWeightRowValue(
        [
          { date: "2026-12-01", weightKg: 70 },
          { date: "2026-12-28", weightKg: 67.5 }
        ],
        { weightKg: 68 }
      ),
      "67.5\u00A0kg"
    );
  });

  it("formats Account and backup status", () => {
    assert.equal(formatAccountRowValue(null, "idle"), "Off");
    assert.equal(formatAccountRowValue({ email: "a@b.com" }, "synced"), "Synced");
    assert.equal(formatAccountRowValue({ email: "a@b.com" }, "syncing"), "Syncing…");
    assert.equal(formatAccountRowValue({ email: "a@b.com" }, "error"), "Error");
    assert.equal(formatAccountRowValue({ email: "a@b.com" }, "idle"), "a@b.com");
  });
});

describe("MessMenuScreen pure helpers", () => {
  const sampleMenu = {
    uploadedAt: 1700000000000,
    days: [
      {
        day: "monday",
        meals: {
          breakfast: [
            { id: "b1", dish: "Poha", type: "veg" },
            { id: "b2", dish: "Boiled Egg", type: "egg" }
          ],
          lunch: [{ id: "l1", dish: "पनीर करी", type: "veg" }],
          snacks: [],
          dinner: []
        }
      }
    ]
  };

  it("picks initial day matching today when available", () => {
    const monday = new Date(2026, 11, 28, 12, 0, 0); // Monday
    assert.equal(pickInitialMenuDay(sampleMenu, monday), "monday");
    assert.equal(getMenuDayEntry(sampleMenu, "monday")?.day, "monday");
  });

  it("formats meal dish lists with sentence-case English and untouched Hindi", () => {
    assert.equal(
      formatMealDishSummary([
        { dish: "Poha" },
        { dish: "Boiled Egg" },
        { dish: "पनीर करी" }
      ]),
      "Poha, boiled egg, पनीर करी"
    );
    assert.equal(formatDishInSentenceList("Paneer Curry", 0), "Paneer curry");
    assert.equal(formatDishInSentenceList("Paneer Curry", 1), "paneer curry");
    assert.equal(formatDishInSentenceList("दाल तड़का", 2), "दाल तड़का");
  });

  it("updates, adds, and removes dishes immutably", () => {
    const updated = updateMenuDish(sampleMenu, "monday", "breakfast", "b2", {
      dish: "OMELETTE",
      type: "egg"
    });
    assert.equal(updated.days[0].meals.breakfast[1].dish, "Omelette");
    assert.equal(sampleMenu.days[0].meals.breakfast[1].dish, "Boiled Egg");

    const added = addMenuDish(
      updated,
      "monday",
      "dinner",
      { dish: "DAL TADKA", type: "veg" },
      () => "d-new"
    );
    assert.equal(added.days[0].meals.dinner.length, 1);
    assert.equal(added.days[0].meals.dinner[0].dish, "Dal tadka");
    assert.equal(added.days[0].meals.dinner[0].id, "d-new");

    const removed = removeMenuDish(added, "monday", "breakfast", "b1");
    assert.equal(removed.days[0].meals.breakfast.length, 1);
    assert.equal(removed.days[0].meals.breakfast[0].id, "b2");
  });
});

describe("CanteenScreen pure helpers", () => {
  it("formats and parses ₹ prices safely", () => {
    assert.equal(formatCanteenPrice(40), "₹40");
    assert.equal(formatCanteenPrice(0), "₹0");
    assert.equal(formatCanteenPrice(null), "");
    assert.equal(formatCanteenPrice(-5), "");

    assert.equal(parseCanteenPrice("25"), 25);
    assert.equal(parseCanteenPrice(" 19.6 "), 20);
    assert.equal(parseCanteenPrice(""), null);
    assert.equal(parseCanteenPrice("-3"), null);
  });

  it("adds, updates, and removes canteen items immutably", () => {
    const initial = { uploadedAt: 1, items: [] };
    const withItem = addCanteenItem(
      initial,
      { name: "BOILED EGG", priceText: "15", type: "egg" },
      () => "c1"
    );
    assert.equal(withItem.items.length, 1);
    assert.deepEqual(withItem.items[0], {
      id: "c1",
      name: "Boiled egg",
      priceRupees: 15,
      type: "egg"
    });

    const edited = updateCanteenItem(withItem, "c1", {
      name: "Egg omelette",
      priceText: "30",
      type: "egg"
    });
    assert.equal(edited.items[0].name, "Egg omelette");
    assert.equal(edited.items[0].priceRupees, 30);

    const cleared = removeCanteenItem(edited, "c1");
    assert.equal(cleared.items.length, 0);
  });
});

describe("Allergies and dislikes helpers", () => {
  it("uses singular grammar across all 10 allergen options", () => {
    assert.equal(ALLERGEN_OPTIONS.length, 10);
    assert.equal(formatAllergenDishesLabel("peanut"), "Peanut dishes");
    assert.equal(formatAllergenDishesLabel("tree_nuts"), "Tree nut dishes");
    assert.equal(formatAllergenDishesLabel("milk"), "Milk dishes");
    assert.equal(formatAllergenDishesLabel("egg"), "Egg dishes");
    assert.equal(formatAllergenDishesLabel("wheat"), "Wheat dishes");
  });

  it("validates, deduplicates, and removes custom dislikes", () => {
    assert.equal(addCustomDislike([], "   ").ok, false);
    const added = addCustomDislike([], "Karela");
    assert.equal(added.ok, true);
    assert.deepEqual(added.dislikes, ["Karela"]);

    const dup = addCustomDislike(added.dislikes, "karela");
    assert.equal(dup.ok, true);
    assert.deepEqual(dup.dislikes, ["Karela"]);

    assert.deepEqual(removeCustomDislike(["Karela", "Bhindi"], 0), ["Bhindi"]);
  });
});

describe("Favourites, Wipe, and Account helpers", () => {
  it("formats favourite summary with non-breaking spaces", () => {
    const summary = formatFavouriteSummary({
      id: "f1",
      name: "hostel lunch",
      mealType: "lunch",
      items: [
        { item: "Chapati", kcal: 240, protein: 8 },
        { item: "Yellow Dal", kcal: 165, protein: 9 }
      ]
    });
    assert.equal(summary.name, "Hostel lunch");
    assert.equal(summary.mealLabel, "Lunch");
    assert.equal(summary.kcalText, "405\u00A0kcal");
    assert.equal(summary.proteinText, "17\u00A0g protein");
    assert.equal(summary.dishesText, "Chapati, Yellow dal");
  });

  it("computes real wipe summary counts and sentence", () => {
    const summary = computeWipeSummary({
      meals: new Array(46).fill({}),
      menu: { days: [{ day: "monday", meals: {} }] },
      plansByDate: { "2026-12-28": {} },
      weightLogs: [{ weightKg: 68 }],
      workouts: [{ id: "w1" }],
      favourites: [{ id: "f1" }]
    });
    assert.equal(summary.mealCount, 46);
    assert.equal(summary.hasMenu, true);
    assert.equal(
      summary.sentence,
      "That’s 46 meals, your menu, plans, weight, workouts and favourites. It can’t be undone."
    );

    const minimal = computeWipeSummary({ meals: [{}] });
    assert.equal(minimal.sentence, "That’s 1 meal. It can’t be undone.");
  });

  it("validates account forms and maps sync/auth errors cleanly", () => {
    assert.equal(validateAccountForm({ email: "", password: "secret" }), "Enter your email address.");
    assert.equal(validateAccountForm({ email: "bad", password: "secret" }), "Enter a valid email address.");
    assert.equal(
      validateAccountForm({ email: "a@b.com", password: "short", mode: "signup" }),
      "Password must be at least 8 characters."
    );
    assert.equal(
      validateAccountForm({ email: "a@b.com", password: "longpassword", mode: "signup" }),
      ""
    );
    assert.equal(getSyncStatusText("synced"), "Synced");
    assert.equal(
      getFriendlyAccountError({ status: 409 }, "signup"),
      "An account with this email already exists. Try signing in instead."
    );
    assert.equal(
      getFriendlyAccountError({ status: 401 }, "login"),
      "Incorrect email or password. Check and try again."
    );
  });
});

describe("Round 3 page regressions (C6, F14, F15)", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const pagesDir = path.resolve(__dirname, "../src/pages");

  it("YouTargetsScreen starts empty with no prefilled sample profile and renders its title once as h1", () => {
    const src = readFileSync(path.join(pagesDir, "YouTargetsScreen.jsx"), "utf8");
    assert.doesNotMatch(src, /DEFAULT_DRAFT_PROFILE/);
    assert.doesNotMatch(src, /weightKg:\s*68/);
    assert.doesNotMatch(src, /heightCm:\s*174/);
    assert.doesNotMatch(src, /age:\s*20/);
    assert.match(src, /normalizeOnboardingProfile\(profile\)/);
    assert.match(src, /evaluateProfile\(draftProfile\)/);
    assert.match(src, /disabled=\{!evaluation\.valid\}/);

    const titleMatches = src.match(/You and your targets/g) || [];
    assert.equal(titleMatches.length, 1, "Expected 'You and your targets' to appear once");
    assert.match(src, /<TopBar[\s\S]*?<h1[^>]*data-screen-heading[^>]*>\s*You and your targets\s*<\/h1>/);
  });

  it("AllergiesDislikesScreen renders its title once as h1 in TopBar", () => {
    const src = readFileSync(path.join(pagesDir, "AllergiesDislikesScreen.jsx"), "utf8");
    const titleMatches = src.match(/Allergies and dislikes/g) || [];
    assert.equal(titleMatches.length, 1, "Expected 'Allergies and dislikes' to appear once");
    assert.match(src, /<TopBar[\s\S]*?<h1[^>]*data-screen-heading[^>]*>\s*Allergies and dislikes\s*<\/h1>/);
  });

  it("SourcesScreen renders its title once as h1 and names no files", () => {
    const src = readFileSync(path.join(pagesDir, "SourcesScreen.jsx"), "utf8");
    const jsxBody = src.slice(src.indexOf("return ("));
    const titleMatches = jsxBody.match(/Where the numbers come from/g) || [];
    assert.equal(titleMatches.length, 1, "Expected 'Where the numbers come from' to appear once");
    assert.match(jsxBody, /<TopBar[\s\S]*?<h1[^>]*data-screen-heading[^>]*>\s*Where the numbers come from\s*<\/h1>/);
    assert.doesNotMatch(jsxBody, /data\/dishes\.csv/i);
    assert.doesNotMatch(jsxBody, /\.(csv|json|jsx?|tsx?)\b/i);
  });
});
