/**
 * Single source of truth for EVERY action and phone-local read tool in Plate Copilot.
 * Shared by both server (`server/src/commandTools.js`, `commandValidate.js`) and client
 * (`client/src/agent/*`). Plain ES module — zero Node builtins, zero DOM/React imports.
 */

export const EXCLUDED_FROM_BAR_ACTIONS = Object.freeze({
  delete_all_data: Object.freeze({
    id: "delete_all_data",
    label: "Delete all data",
    screens: Object.freeze(["wipe"]),
    openPage: "wipe",
    barExposed: false,
    reason: "Destructive wipe requires the Wipe data page."
  }),
  clear_menu: Object.freeze({
    id: "clear_menu",
    label: "Clear mess menu",
    screens: Object.freeze(["menu"]),
    openPage: "menu",
    barExposed: false,
    reason: "Clearing the menu requires the Mess menu page."
  }),
  sign_in_or_out: Object.freeze({
    id: "sign_in_or_out",
    label: "Sign in or out",
    screens: Object.freeze(["account"]),
    openPage: "account",
    barExposed: false,
    reason: "Account authentication and keys stay on the Account page."
  }),
  change_allergies_server: Object.freeze({
    id: "change_allergies_server",
    label: "Change allergies via server",
    screens: Object.freeze(["allergies"]),
    openPage: "allergies",
    barExposed: false,
    reason: "Allergies are private and never edited by the server model."
  }),
  change_body_details_server: Object.freeze({
    id: "change_body_details_server",
    label: "Change body details via server",
    screens: Object.freeze(["you"]),
    openPage: "you",
    barExposed: false,
    reason: "Weight, height, age, and sex are private and never edited by the server model."
  })
});

export const APP_ACTIONS = Object.freeze({
  // ── Draft check-screen actions (tier: do) ────────────────────────────
  draft_step_item: Object.freeze({
    id: "draft_step_item",
    tier: "do",
    label: "Change draft item amount",
    screens: Object.freeze(["check"]),
    barExposed: true,
    executorKind: "action",
    summary: "Step a draft dish amount up, down, or to a specific quantity/grams."
  }),
  draft_add_item: Object.freeze({
    id: "draft_add_item",
    tier: "do",
    label: "Add item to draft",
    screens: Object.freeze(["check", "add_item"]),
    barExposed: true,
    executorKind: "action",
    summary: "Add a dish to the current unsaved meal draft."
  }),
  draft_remove_item: Object.freeze({
    id: "draft_remove_item",
    tier: "do",
    label: "Remove item from draft",
    screens: Object.freeze(["check"]),
    barExposed: true,
    executorKind: "action",
    summary: "Remove a dish from the current unsaved meal draft."
  }),
  draft_rename_item: Object.freeze({
    id: "draft_rename_item",
    tier: "do",
    label: "Rename draft item",
    screens: Object.freeze(["check"]),
    barExposed: true,
    executorKind: "action",
    summary: "Rename a dish on the current meal draft."
  }),
  finish_draft: Object.freeze({
    id: "finish_draft",
    tier: "do",
    label: "Finish draft",
    screens: Object.freeze(["home", "check"]),
    barExposed: true,
    executorKind: "action",
    summary: "Log the waiting meal draft right now."
  }),
  discard_draft: Object.freeze({
    id: "discard_draft",
    tier: "do",
    label: "Discard draft",
    screens: Object.freeze(["home", "check"]),
    barExposed: true,
    executorKind: "action",
    summary: "Discard the waiting meal draft."
  }),

  // ── Meal logging & logged-meal edits (tier: do) ──────────────────────
  log_meal: Object.freeze({
    id: "log_meal",
    tier: "do",
    label: "Log a meal",
    screens: Object.freeze(["home", "camera", "check", "day"]),
    barExposed: true,
    executorKind: "action",
    summary: "Log one or more food items for a meal slot and day."
  }),
  log_planned_meal: Object.freeze({
    id: "log_planned_meal",
    tier: "do",
    label: "I ate this",
    screens: Object.freeze(["home"]),
    barExposed: true,
    executorKind: "action",
    summary: "Log the currently planned meal."
  }),
  log_favourite: Object.freeze({
    id: "log_favourite",
    tier: "do",
    label: "Log a favourite meal",
    screens: Object.freeze(["home", "favourites"]),
    barExposed: true,
    executorKind: "action",
    summary: "Log a saved favourite meal."
  }),
  repeat_meal: Object.freeze({
    id: "repeat_meal",
    tier: "do",
    label: "Same as yesterday",
    screens: Object.freeze(["home", "day"]),
    barExposed: true,
    executorKind: "action",
    summary: "Copy a previously logged meal (e.g. yesterday's lunch) to a target day and slot."
  }),
  edit_logged_item: Object.freeze({
    id: "edit_logged_item",
    tier: "do",
    label: "Edit logged dish amount",
    screens: Object.freeze(["fix", "home", "day"]),
    barExposed: true,
    executorKind: "action",
    summary: "Change the quantity or grams of a dish in an already logged meal."
  }),
  add_item_to_logged_meal: Object.freeze({
    id: "add_item_to_logged_meal",
    tier: "do",
    label: "Add dish to logged meal",
    screens: Object.freeze(["fix", "add_item", "home", "day"]),
    barExposed: true,
    executorKind: "action",
    summary: "Add a dish to an already logged meal."
  }),
  remove_item_from_logged_meal: Object.freeze({
    id: "remove_item_from_logged_meal",
    tier: "do",
    label: "Remove dish from logged meal",
    screens: Object.freeze(["fix", "home", "day"]),
    barExposed: true,
    executorKind: "action",
    summary: "Remove a single dish from an already logged meal (deletes meal if empty)."
  }),
  rename_logged_item: Object.freeze({
    id: "rename_logged_item",
    tier: "do",
    label: "Rename logged dish",
    screens: Object.freeze(["fix", "home", "day"]),
    barExposed: true,
    executorKind: "action",
    summary: "Rename a dish inside an already logged meal."
  }),
  save_meal_changes: Object.freeze({
    id: "save_meal_changes",
    tier: "do",
    label: "Save meal changes",
    screens: Object.freeze(["fix"]),
    barExposed: true,
    executorKind: "action",
    summary: "Save edits made to a logged meal."
  }),
  move_meal: Object.freeze({
    id: "move_meal",
    tier: "do",
    label: "Move meal to another slot",
    screens: Object.freeze(["fix", "home", "day"]),
    barExposed: true,
    executorKind: "action",
    summary: "Move a logged meal to another meal slot or day."
  }),

  // ── Skip / mess closed (tier: do) ────────────────────────────────────
  skip_meal: Object.freeze({
    id: "skip_meal",
    tier: "do",
    label: "Didn't eat / skip meal",
    screens: Object.freeze(["home", "day"]),
    barExposed: true,
    executorKind: "action",
    summary: "Mark a meal as skipped (or mess closed) without deleting anything, and replan the rest."
  }),
  skip_day: Object.freeze({
    id: "skip_day",
    tier: "do",
    label: "Mess closed all day",
    screens: Object.freeze(["home", "tomorrow", "day"]),
    barExposed: true,
    executorKind: "action",
    summary: "Mark all mess meals for a day as skipped (mess closed)."
  }),

  // ── Water (tier: do) ─────────────────────────────────────────────────
  add_water: Object.freeze({
    id: "add_water",
    tier: "do",
    label: "Add water",
    screens: Object.freeze(["home", "week"]),
    barExposed: true,
    executorKind: "action",
    summary: "Add water in ml (glass = 250 ml, bottle = 1000 ml)."
  }),
  remove_water: Object.freeze({
    id: "remove_water",
    tier: "do",
    label: "Remove water",
    screens: Object.freeze(["home", "week"]),
    barExposed: true,
    executorKind: "action",
    summary: "Subtract water in ml (default 1 glass = 250 ml)."
  }),
  set_water: Object.freeze({
    id: "set_water",
    tier: "do",
    label: "Set water total",
    screens: Object.freeze(["home", "week"]),
    barExposed: true,
    executorKind: "action",
    summary: "Set total water logged for a day in ml."
  }),

  // ── Favourites & Undo & Navigation (tier: do) ────────────────────────
  save_favourite: Object.freeze({
    id: "save_favourite",
    tier: "do",
    label: "Save favourite",
    screens: Object.freeze(["home", "favourites", "day"]),
    barExposed: true,
    executorKind: "action",
    summary: "Save a meal as a favourite."
  }),
  undo_last_action: Object.freeze({
    id: "undo_last_action",
    tier: "do",
    label: "Undo last action",
    screens: Object.freeze(["home", "day", "fix", "week"]),
    barExposed: true,
    executorKind: "action",
    summary: "Undo the most recent action or multi-action sentence."
  }),
  open_page: Object.freeze({
    id: "open_page",
    tier: "do",
    label: "Open page",
    screens: Object.freeze([
      "home",
      "tomorrow",
      "tray",
      "week",
      "day",
      "report",
      "more",
      "menu",
      "menu-upload",
      "you",
      "allergies",
      "favourites",
      "canteen",
      "sources",
      "account",
      "wipe",
      "camera",
      "ask"
    ]),
    barExposed: true,
    executorKind: "action",
    summary: "Open any app page (including progress at today/week and day with dayKey)."
  }),

  // ── Plan, menu, canteen & preferences (tier: confirm) ────────────────
  swap_dish: Object.freeze({
    id: "swap_dish",
    tier: "confirm",
    label: "Swap planned dish",
    screens: Object.freeze(["home", "tomorrow", "swap"]),
    barExposed: true,
    executorKind: "action",
    summary: "Swap one dish in a plan for another safe dish."
  }),
  add_dish_to_plan: Object.freeze({
    id: "add_dish_to_plan",
    tier: "confirm",
    label: "Add dish to plan",
    screens: Object.freeze(["home", "tomorrow", "add_item"]),
    barExposed: true,
    executorKind: "action",
    summary: "Add a dish to a day's planned meal."
  }),
  remove_dish_from_plan: Object.freeze({
    id: "remove_dish_from_plan",
    tier: "confirm",
    label: "Remove dish from plan",
    screens: Object.freeze(["home", "tomorrow"]),
    barExposed: true,
    executorKind: "action",
    summary: "Remove a dish from a day's planned meal."
  }),
  plan_day: Object.freeze({
    id: "plan_day",
    tier: "confirm",
    label: "Plan day",
    screens: Object.freeze(["home", "tomorrow", "adjust"]),
    barExposed: true,
    executorKind: "action",
    summary: "Plan or replan one or more days (up to 7) with optional style and exclusions."
  }),
  add_canteen_item: Object.freeze({
    id: "add_canteen_item",
    tier: "confirm",
    label: "Add canteen item",
    screens: Object.freeze(["canteen"]),
    barExposed: true,
    executorKind: "action",
    summary: "Add an item with price in rupees to the canteen list."
  }),
  edit_menu_dish: Object.freeze({
    id: "edit_menu_dish",
    tier: "confirm",
    label: "Edit menu dish",
    screens: Object.freeze(["menu"]),
    barExposed: true,
    executorKind: "action",
    summary: "Rename or replace a dish in the saved mess menu."
  }),
  add_menu_dish: Object.freeze({
    id: "add_menu_dish",
    tier: "confirm",
    label: "Add menu dish",
    screens: Object.freeze(["menu"]),
    barExposed: true,
    executorKind: "action",
    summary: "Add a dish to a specific day and meal in the saved mess menu."
  }),
  remove_menu_dish: Object.freeze({
    id: "remove_menu_dish",
    tier: "confirm",
    label: "Remove menu dish",
    screens: Object.freeze(["menu"]),
    barExposed: true,
    executorKind: "action",
    summary: "Remove a dish from the saved mess menu."
  }),
  rename_favourite: Object.freeze({
    id: "rename_favourite",
    tier: "confirm",
    label: "Rename favourite",
    screens: Object.freeze(["favourites"]),
    barExposed: true,
    executorKind: "action",
    summary: "Rename a saved favourite meal."
  }),
  set_goal: Object.freeze({
    id: "set_goal",
    tier: "confirm",
    label: "Change goal",
    screens: Object.freeze(["you"]),
    barExposed: true,
    executorKind: "action",
    summary: "Change goal (lose/maintain/gain) or daily kcal/protein target."
  }),
  set_diet: Object.freeze({
    id: "set_diet",
    tier: "confirm",
    label: "Change diet",
    screens: Object.freeze(["you"]),
    barExposed: true,
    executorKind: "action",
    summary: "Change diet preference (veg, egg, nonveg)."
  }),
  set_activity: Object.freeze({
    id: "set_activity",
    tier: "confirm",
    label: "Change activity level",
    screens: Object.freeze(["you"]),
    barExposed: true,
    executorKind: "action",
    summary: "Change daily activity level (sitting, walking, sport)."
  }),
  add_dislike: Object.freeze({
    id: "add_dislike",
    tier: "confirm",
    label: "Add dislike",
    screens: Object.freeze(["allergies"]),
    barExposed: true,
    executorKind: "action",
    summary: "Add a disliked food or ingredient to leave out of plans."
  }),
  remove_dislike: Object.freeze({
    id: "remove_dislike",
    tier: "confirm",
    label: "Remove dislike",
    screens: Object.freeze(["allergies"]),
    barExposed: true,
    executorKind: "action",
    summary: "Remove a disliked food or ingredient so it can appear again."
  }),

  // ── Destructive actions (tier: delete) ───────────────────────────────
  delete_meal: Object.freeze({
    id: "delete_meal",
    tier: "delete",
    label: "Delete logged meal",
    screens: Object.freeze(["home", "day", "fix"]),
    barExposed: true,
    executorKind: "action",
    summary: "Delete a logged meal (or a specific item inside it) after confirmation."
  }),
  delete_favourite: Object.freeze({
    id: "delete_favourite",
    tier: "delete",
    label: "Delete favourite",
    screens: Object.freeze(["favourites"]),
    barExposed: true,
    executorKind: "action",
    summary: "Delete a saved favourite meal after confirmation."
  }),
  clear_day: Object.freeze({
    id: "clear_day",
    tier: "delete",
    label: "Clear day's meals",
    screens: Object.freeze(["day"]),
    barExposed: true,
    executorKind: "action",
    summary: "Clear all logged meals for a day after confirmation."
  }),

  // ── Read-only code-computed answer tools (tier: answer) ──────────────
  suggest_meal: Object.freeze({
    id: "suggest_meal",
    tier: "answer",
    label: "Suggest meal",
    screens: Object.freeze(["ask", "home"]),
    barExposed: true,
    executorKind: "answer",
    summary: "Suggest meals or gym food timing using the user's real plan and menu."
  }),
  what_is_left: Object.freeze({
    id: "what_is_left",
    tier: "answer",
    label: "What is left today",
    screens: Object.freeze(["ask", "home", "week"]),
    barExposed: true,
    executorKind: "answer",
    summary: "Compute remaining calories and protein for a day."
  }),
  explain_number: Object.freeze({
    id: "explain_number",
    tier: "answer",
    label: "Explain target numbers",
    screens: Object.freeze(["ask", "you", "week"]),
    barExposed: true,
    executorKind: "answer",
    summary: "Explain calorie or protein targets from plain code."
  }),
  canteen_options: Object.freeze({
    id: "canteen_options",
    tier: "answer",
    label: "Canteen options under budget",
    screens: Object.freeze(["ask", "canteen"]),
    barExposed: true,
    executorKind: "answer",
    summary: "List safe canteen options under a rupee budget."
  }),
  week_summary: Object.freeze({
    id: "week_summary",
    tier: "answer",
    label: "Week summary",
    screens: Object.freeze(["ask", "week"]),
    barExposed: true,
    executorKind: "answer",
    summary: "Summarize 7-day logged meals, averages, or water."
  }),
  compare_weeks: Object.freeze({
    id: "compare_weeks",
    tier: "answer",
    label: "Compare with last week",
    screens: Object.freeze(["ask", "week"]),
    barExposed: true,
    executorKind: "answer",
    summary: "Compare this week's logged totals and averages with last week."
  }),
  dish_nutrition: Object.freeze({
    id: "dish_nutrition",
    tier: "answer",
    label: "Dish nutrition estimate",
    screens: Object.freeze(["ask", "home", "menu"]),
    barExposed: true,
    executorKind: "answer",
    summary: "Look up estimated calories, protein, carbs, and fat for a dish from the table."
  }),
  general_food_answer: Object.freeze({
    id: "general_food_answer",
    tier: "answer",
    label: "General food question",
    screens: Object.freeze(["ask"]),
    barExposed: true,
    executorKind: "answer",
    summary: "Short general food answer marked as an estimate."
  }),
  data_answer: Object.freeze({
    id: "data_answer",
    tier: "answer",
    label: "Answer from your data",
    screens: Object.freeze(["ask"]),
    barExposed: true,
    executorKind: "answer",
    summary: "Short direct answer built strictly from phone-local read tool results."
  }),
  medical_refusal: Object.freeze({
    id: "medical_refusal",
    tier: "answer",
    label: "Medical refusal",
    screens: Object.freeze(["ask"]),
    barExposed: true,
    executorKind: "answer",
    summary: "Exact refusal: I can't give medical advice. Please ask a doctor."
  }),
  other_topic: Object.freeze({
    id: "other_topic",
    tier: "answer",
    label: "Off-topic reply",
    screens: Object.freeze(["ask"]),
    barExposed: true,
    executorKind: "answer",
    summary: "One-line reply stating what Plate Copilot can do."
  }),

  // ── Sensitive page redirect & meta tools ─────────────────────────────
  open_sensitive_page: Object.freeze({
    id: "open_sensitive_page",
    tier: "open_sensitive_page",
    label: "Open sensitive page",
    screens: Object.freeze(["wipe", "menu", "account", "allergies", "you"]),
    barExposed: true,
    executorKind: "action",
    summary: "Open wipe, menu, account, allergies, or body-details page instead of acting from server."
  }),
  ask_clarification: Object.freeze({
    id: "ask_clarification",
    tier: "meta",
    label: "Ask one question",
    screens: Object.freeze(["ask"]),
    barExposed: true,
    executorKind: "meta",
    summary: "Ask one short clarifying question with tappable options."
  }),
  cant_do: Object.freeze({
    id: "cant_do",
    tier: "meta",
    label: "Can't do template",
    screens: Object.freeze(["ask"]),
    barExposed: true,
    executorKind: "meta",
    summary: "Show a hardcoded plain reason and the nearest working action."
  }),

  // ── Local-only private actions (phone-only, NEVER sent to Gemini) ────
  set_weight_local: Object.freeze({
    id: "set_weight_local",
    tier: "confirm",
    label: "Update weight on phone",
    screens: Object.freeze(["you"]),
    barExposed: false,
    localOnly: true,
    executorKind: "local_privacy",
    summary: "Update profile.weightKg locally on the phone without sending to Gemini."
  }),
  add_allergy_local: Object.freeze({
    id: "add_allergy_local",
    tier: "confirm",
    label: "Add allergy on phone",
    screens: Object.freeze(["allergies"]),
    barExposed: false,
    localOnly: true,
    executorKind: "local_privacy",
    summary: "Add an allergen locally on the phone without sending to Gemini."
  }),
  remove_allergy_local: Object.freeze({
    id: "remove_allergy_local",
    tier: "confirm",
    label: "Remove allergy on phone",
    screens: Object.freeze(["allergies"]),
    barExposed: false,
    localOnly: true,
    executorKind: "local_privacy",
    summary: "Remove an allergen locally on the phone without sending to Gemini."
  }),
  set_height_local: Object.freeze({
    id: "set_height_local",
    tier: "confirm",
    label: "Update height on phone",
    screens: Object.freeze(["you"]),
    barExposed: false,
    localOnly: true,
    executorKind: "local_privacy",
    summary: "Update height locally on the phone without sending to Gemini."
  }),
  set_age_local: Object.freeze({
    id: "set_age_local",
    tier: "confirm",
    label: "Update age on phone",
    screens: Object.freeze(["you"]),
    barExposed: false,
    localOnly: true,
    executorKind: "local_privacy",
    summary: "Update age locally on the phone without sending to Gemini."
  })
});

export const READ_TOOLS = Object.freeze({
  get_day_meals: Object.freeze({
    id: "get_day_meals",
    label: "Day's logged meals",
    localOnly: true,
    executorKind: "read",
    summary: "Read logged meals and totals for a specific dayKey (or today/yesterday)."
  }),
  get_week_totals: Object.freeze({
    id: "get_week_totals",
    label: "Week totals by day",
    localOnly: true,
    executorKind: "read",
    summary: "Read 7-day meal and water totals by day (optionally comparing with previous week)."
  }),
  get_day_plan: Object.freeze({
    id: "get_day_plan",
    label: "Day's meal plan",
    localOnly: true,
    executorKind: "read",
    summary: "Read the saved plan for a day (post-filtered against local allergies, dislikes, diet)."
  }),
  get_day_menu: Object.freeze({
    id: "get_day_menu",
    label: "Day's mess menu",
    localOnly: true,
    executorKind: "read",
    summary: "Read the mess menu for a day (post-filtered against local allergies, dislikes, diet)."
  }),
  get_favourites: Object.freeze({
    id: "get_favourites",
    label: "Saved favourites",
    localOnly: true,
    executorKind: "read",
    summary: "Read saved favourite meals."
  }),
  get_water: Object.freeze({
    id: "get_water",
    label: "Day's water",
    localOnly: true,
    executorKind: "read",
    summary: "Read water logged and daily goal for a day."
  }),
  get_canteen_items: Object.freeze({
    id: "get_canteen_items",
    label: "Canteen items",
    localOnly: true,
    executorKind: "read",
    summary: "Read saved canteen items and rupee prices (post-filtered against preferences)."
  }),
  get_targets_left: Object.freeze({
    id: "get_targets_left",
    label: "Targets remaining",
    localOnly: true,
    executorKind: "read",
    summary: "Read calories and protein target vs eaten vs remaining (never body details)."
  }),
  get_dish_nutrition: Object.freeze({
    id: "get_dish_nutrition",
    label: "Dish nutrition lookup",
    localOnly: true,
    executorKind: "read",
    summary: "Look up dish nutrition from data/dishesTable.js and data/dishMatch.js."
  }),
  get_saved_products: Object.freeze({
    id: "get_saved_products",
    label: "Saved packaged products",
    localOnly: true,
    executorKind: "read",
    summary: "Read the person's remembered packaged foods (names, brands, units) saved on this phone."
  })
});

export const READ_TOOL_NAMES = Object.freeze(Object.keys(READ_TOOLS));

/**
 * Return every action ID exposed as a tool in the command bar (excludes local-only
 * private actions and the explicit sensitive-page exclusions).
 * @returns {string[]}
 */
export function getBarActionIds() {
  return Object.values(APP_ACTIONS)
    .filter((spec) => spec.barExposed === true && !EXCLUDED_FROM_BAR_ACTIONS[spec.id])
    .map((spec) => spec.id);
}

/**
 * Return screen-to-action mapping for all registered UI actions (or the list
 * of actions for a single screen when `screenId` is passed).
 * @param {string} [screenId]
 * @returns {Record<string, string[]> | string[]}
 */
export function getScreenActions(screenId) {
  const byScreen = {};
  const add = (screen, id) => {
    if (!byScreen[screen]) byScreen[screen] = [];
    if (!byScreen[screen].includes(id)) byScreen[screen].push(id);
  };

  for (const spec of Object.values(APP_ACTIONS)) {
    for (const screen of spec.screens || []) {
      add(screen, spec.id);
    }
  }
  for (const excl of Object.values(EXCLUDED_FROM_BAR_ACTIONS)) {
    for (const screen of excl.screens || []) {
      add(screen, excl.id);
    }
  }

  if (typeof screenId === "string" && screenId.trim()) {
    return byScreen[screenId.trim()] ? [...byScreen[screenId.trim()]] : [];
  }
  return byScreen;
}

/**
 * Look up an action, exclusion, or read tool spec by ID.
 * @param {string} id
 * @returns {object | null}
 */
export function getActionSpec(id) {
  if (typeof id !== "string" || !id.trim()) return null;
  const key = id.trim();
  if (Object.hasOwn(APP_ACTIONS, key)) return APP_ACTIONS[key];
  if (Object.hasOwn(READ_TOOLS, key)) return READ_TOOLS[key];
  if (Object.hasOwn(EXCLUDED_FROM_BAR_ACTIONS, key)) return EXCLUDED_FROM_BAR_ACTIONS[key];
  return null;
}
