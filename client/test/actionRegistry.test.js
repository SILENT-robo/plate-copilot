import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  APP_ACTIONS,
  EXCLUDED_FROM_BAR_ACTIONS,
  getActionSpec,
  getBarActionIds,
  getScreenActions,
  READ_TOOL_NAMES,
  READ_TOOLS
} from "../../data/actionRegistry.js";
import {
  ACTION_TIERS,
  LOCAL_PRIVACY_ACTION_TYPES,
  validateProposedAction
} from "../src/agent/actionValidator.js";
import {
  BAR_ACTION_EXECUTORS,
  getMissingBarActionExecutors,
  hasBarActionExecutor,
  MAX_ACTIONS
} from "../src/agent/actionExecutor.js";
import {
  executeReadTool,
  filterFoodItemsForUser,
  READ_TOOL_EXECUTORS
} from "../src/agent/readTools.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REGISTRY_PATH = path.resolve(__dirname, "../../data/actionRegistry.js");

test("data/actionRegistry.js has zero Node builtins and exports complete registry contract", () => {
  const source = fs.readFileSync(REGISTRY_PATH, "utf8");
  assert.doesNotMatch(source, /from\s+["']node:/);
  assert.doesNotMatch(source, /\brequire\s*\(/);
  assert.doesNotMatch(source, /\bprocess\.env\b/);

  assert.equal(typeof APP_ACTIONS, "object");
  assert.equal(typeof READ_TOOLS, "object");
  assert.equal(typeof EXCLUDED_FROM_BAR_ACTIONS, "object");
  assert.equal(typeof getBarActionIds, "function");
  assert.equal(typeof getScreenActions, "function");
  assert.equal(typeof getActionSpec, "function");
  assert.ok(Array.isArray(READ_TOOL_NAMES));
  assert.equal(READ_TOOL_NAMES.length, 10);
  assert.equal(MAX_ACTIONS, 8);
});

test("every screen action is exposed in the bar EXCEPT the 5 explicit sensitive exclusions", () => {
  const expectedExclusions = [
    "delete_all_data",
    "clear_menu",
    "sign_in_or_out",
    "change_allergies_server",
    "change_body_details_server"
  ];
  assert.deepEqual(Object.keys(EXCLUDED_FROM_BAR_ACTIONS).sort(), expectedExclusions.sort());

  const barIds = new Set(getBarActionIds());
  const byScreen = getScreenActions();
  assert.ok(Object.keys(byScreen).length >= 15);

  const missingFromBar = [];
  for (const [screenId, actionIds] of Object.entries(byScreen)) {
    for (const actionId of actionIds) {
      if (Object.hasOwn(EXCLUDED_FROM_BAR_ACTIONS, actionId)) {
        assert.equal(barIds.has(actionId), false, `Exclusion "${actionId}" must NOT be bar-exposed`);
        assert.ok(EXCLUDED_FROM_BAR_ACTIONS[actionId].openPage, `Exclusion "${actionId}" must specify openPage`);
        continue;
      }
      const spec = getActionSpec(actionId);
      assert.ok(spec, `Screen "${screenId}" references unknown action "${actionId}"`);
      if (spec.localOnly === true) {
        assert.equal(barIds.has(actionId), false, `Local-only action "${actionId}" must NOT be bar-exposed`);
        assert.ok(LOCAL_PRIVACY_ACTION_TYPES.has(actionId));
        continue;
      }
      if (!barIds.has(actionId)) {
        missingFromBar.push(`${screenId}:${actionId}`);
      }
    }
  }

  assert.deepEqual(missingFromBar, [], `Screen actions missing from bar: ${missingFromBar.join(", ")}`);
});

test("every bar action has a real executor in actionExecutor.js and valid tier in actionValidator.js", () => {
  const barIds = getBarActionIds();
  assert.ok(barIds.length >= 45, `Expected >=45 bar actions, got ${barIds.length}`);

  const missingExecutors = getMissingBarActionExecutors();
  assert.deepEqual(missingExecutors, [], `Bar actions without executor: ${missingExecutors.join(", ")}`);

  for (const id of barIds) {
    assert.equal(hasBarActionExecutor(id), true, `Missing executor for "${id}"`);
    assert.ok(BAR_ACTION_EXECUTORS[id]?.handlerKey, `Executor for "${id}" missing handlerKey`);
    const spec = getActionSpec(id);
    assert.equal(ACTION_TIERS[id], spec.tier, `Tier drift for "${id}": registry=${spec.tier} validator=${ACTION_TIERS[id]}`);
  }
});

test("every read tool has a real phone-local executor in readTools.js", () => {
  const expectedReadTools = [
    "get_day_meals",
    "get_week_totals",
    "get_day_plan",
    "get_day_menu",
    "get_favourites",
    "get_water",
    "get_canteen_items",
    "get_targets_left",
    "get_dish_nutrition",
    "get_saved_products"
  ];
  assert.deepEqual([...READ_TOOL_NAMES].sort(), expectedReadTools.sort());

  for (const toolName of READ_TOOL_NAMES) {
    assert.equal(typeof READ_TOOL_EXECUTORS[toolName], "function", `Missing read executor for "${toolName}"`);
    const spec = getActionSpec(toolName);
    assert.equal(spec.localOnly, true);
  }
});

test("registry contains EVERY Round 4 and Round 5 action and NO removed gym/notes/numbers actions", () => {
  const requiredIds = [
    "draft_step_item",
    "draft_add_item",
    "draft_remove_item",
    "draft_rename_item",
    "finish_draft",
    "discard_draft",
    "log_meal",
    "log_planned_meal",
    "log_favourite",
    "repeat_meal",
    "edit_logged_item",
    "add_item_to_logged_meal",
    "remove_item_from_logged_meal",
    "rename_logged_item",
    "save_meal_changes",
    "move_meal",
    "skip_meal",
    "skip_day",
    "add_water",
    "remove_water",
    "set_water",
    "open_page",
    "save_favourite",
    "rename_favourite",
    "delete_favourite",
    "swap_dish",
    "add_dish_to_plan",
    "remove_dish_from_plan",
    "plan_day",
    "add_canteen_item",
    "edit_menu_dish",
    "add_menu_dish",
    "remove_menu_dish",
    "set_goal",
    "set_diet",
    "set_activity",
    "add_dislike",
    "remove_dislike",
    "delete_meal",
    "clear_day",
    "undo_last_action",
    "set_weight_local",
    "add_allergy_local",
    "remove_allergy_local"
  ];
  for (const id of requiredIds) {
    assert.ok(getActionSpec(id), `Missing required registry action "${id}"`);
  }

  // Removed in Stage 1 (Section E)
  for (const removed of ["log_workout", "delete_workout", "add_note", "delete_note", "hevy_key", "numbers"]) {
    assert.equal(getActionSpec(removed), null, `Removed action "${removed}" must not be in registry`);
  }
});

test("read tools refuse weight, height, age, sex, name, email, and allergies and return openPage", () => {
  const secretState = {
    todayKey: "2026-12-28",
    profile: { name: "Riya", email: "riya@example.com", weightKg: 62, heightCm: 165, age: 20, sex: "female", diet: "egg" },
    preferences: { allergies: ["peanut", "milk"], dislikes: ["mushroom"] },
    targets: { kcal: 2100, protein: 90 },
    meals: []
  };

  for (const field of ["weight", "height", "age", "sex", "name", "email"]) {
    const byName = executeReadTool(`get_${field}`, {}, secretState);
    assert.deepEqual(byName, { blocked: true, openPage: "you" });
    const byArg = executeReadTool("get_targets_left", { field }, secretState);
    assert.deepEqual(byArg, { blocked: true, openPage: "you" });
  }

  const byAllergyName = executeReadTool("get_allergies", {}, secretState);
  assert.deepEqual(byAllergyName, { blocked: true, openPage: "allergies" });
  const byAllergyArg = executeReadTool("get_day_menu", { field: "allergies" }, secretState);
  assert.deepEqual(byAllergyArg, { blocked: true, openPage: "allergies" });

  // Allowed read tool never leaks private profile fields
  const targetsLeft = executeReadTool("get_targets_left", {}, secretState);
  assert.equal(targetsLeft.targetKcal, 2100);
  const serialized = JSON.stringify(targetsLeft);
  for (const leaked of ["Riya", "riya@example.com", "62", "165", "female", "peanut", "milk"]) {
    assert.equal(serialized.includes(leaked), false, `Read tool leaked "${leaked}"`);
  }
});

test("read tools post-filter offered foods against allergies, dislikes, egg diet, and onion/garlic excludes", () => {
  const appState = {
    todayKey: "2026-12-28",
    profile: { diet: "egg" },
    preferences: { allergies: ["peanut"], dislikes: ["bhindi"] },
    menu: {
      days: [
        {
          day: "monday",
          meals: {
            breakfast: [
              { dish: "Boiled Egg", type: "egg" },
              { dish: "Lemon Rice", type: "veg" } // contains peanut in dishes.csv
            ],
            lunch: [
              { dish: "Chicken Curry", type: "nonveg" },
              { dish: "Bhindi Masala", type: "veg" },
              { dish: "Paneer Do Pyaza", type: "veg" },
              { dish: "Steamed Rice", type: "veg" },
              { dish: "Yellow Dal", type: "veg" }
            ],
            snacks: [],
            dinner: []
          }
        }
      ]
    },
    canteen: [
      { name: "Chicken Roll", priceRupees: 70, type: "nonveg" },
      { name: "Boiled Eggs", priceRupees: 20, type: "egg" },
      { name: "Banana", priceRupees: 8, type: "veg" }
    ]
  };

  const menuRes = executeReadTool("get_day_menu", { day: "2026-12-28", excludeDishes: ["onion", "garlic"] }, appState);
  assert.equal(menuRes.hasMenu, true);
  assert.deepEqual(menuRes.meals.breakfast, ["Boiled egg"]);
  assert.deepEqual(menuRes.meals.lunch, ["Steamed rice", "Yellow dal"]);
  assert.equal(menuRes.filteredOutCount >= 4, true);

  const canteenRes = executeReadTool("get_canteen_items", { maxPrice: 100 }, appState);
  assert.deepEqual(
    canteenRes.items.map((i) => i.name),
    ["Banana", "Boiled eggs"]
  );

  // Direct helper: egg diet NEVER allows chicken even with unknown type
  const filtered = filterFoodItemsForUser(
    [{ dish: "Chicken Biryani", type: "unknown" }, { dish: "Boiled Egg", type: "egg" }],
    { profile: { diet: "egg" }, preferences: { allergies: [], dislikes: [] } }
  );
  assert.equal(filtered.items.length, 1);
  assert.equal(filtered.items[0].dish, "Boiled Egg");
});

test("get_dish_nutrition uses dishesTable + dishMatch for spelling-tolerant estimates", () => {
  const res = executeReadTool("get_dish_nutrition", { dish: "samosa", quantity: 2, unit: "pieces" }, {});
  assert.equal(res.found, true);
  assert.equal(res.isEstimate, true);
  assert.equal(res.quantity, 2);
  assert.ok(res.kcal > 200);
  assert.ok(res.protein > 2);

  // Spelling variant via dishMatch
  const typo = executeReadTool("get_dish_nutrition", { dish: "chappathi", quantity: 3, unit: "pieces" }, {});
  assert.equal(typo.found, true);
  assert.equal(typo.dish, "Chapati");
  assert.ok(typo.kcal >= 300);
});

test("open_page accepts progress with today/week section and day with dayKey", () => {
  const todayProg = validateProposedAction(
    { type: "open_page", tier: "do", args: { page: "progress", section: "today" } },
    { todayKey: "2026-12-28" }
  );
  assert.equal(todayProg.ok, true);
  assert.equal(todayProg.action.args.page, "week");
  assert.equal(todayProg.action.args.section, "today");

  const wedDay = validateProposedAction(
    { type: "open_page", tier: "do", args: { page: "day", dayKey: "2026-12-30", mealType: "lunch" } },
    { todayKey: "2026-12-28" }
  );
  assert.equal(wedDay.ok, true);
  assert.equal(wedDay.action.args.page, "day");
  assert.equal(wedDay.action.args.dayKey, "2026-12-30");
  assert.equal(wedDay.action.args.mealType, "lunch");
});
