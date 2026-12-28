import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { computeBmiStatus, MIN_DAILY_KCAL } from "../lib/targets.js";

/**
 * Exact medical refusal sentence required across the app (Section A item 7).
 */
export const EXACT_MEDICAL_REFUSAL = "I can't give medical advice. Please ask a doctor.";

/**
 * Hardcoded plain-English templates for CantDo responses.
 * NEVER renders Gemini-generated free text, and NEVER uses the word "sorry".
 */
export const CANT_DO_TEMPLATES = Object.freeze({
  order_food: Object.freeze({
    heading: "I can\u2019t order food.",
    message: "I can show what fits from the mess or canteen instead.",
    nearest: Object.freeze({ label: "Check canteen", page: "canteen" })
  }),
  medical_advice: Object.freeze({
    heading: "I can\u2019t give medical advice.",
    message: EXACT_MEDICAL_REFUSAL,
    nearest: Object.freeze({ label: "See where numbers come from", page: "sources" })
  }),
  workout_logging: Object.freeze({
    heading: "I can\u2019t log workouts.",
    message:
      "Plate Copilot tracks food and water only. Ask what to eat before or after the gym instead.",
    nearest: Object.freeze({ label: "Back to home", page: "home" })
  }),
  delete_all_data: Object.freeze({
    heading: "I can\u2019t delete all your data from the bar.",
    message: "You can review and clear everything on the Wipe data page.",
    nearest: Object.freeze({ label: "Open wipe data", page: "wipe" })
  }),
  account_action: Object.freeze({
    heading: "I can\u2019t change account settings from the bar.",
    message: "Open Account to sign in, sign out, or manage sync.",
    nearest: Object.freeze({ label: "Open account", page: "account" })
  }),
  clear_menu: Object.freeze({
    heading: "I can\u2019t clear the menu from the bar.",
    message: "You can replace or clear it on the Mess menu page.",
    nearest: Object.freeze({ label: "Open mess menu", page: "menu" })
  }),
  external_app: Object.freeze({
    heading: "I can\u2019t control other apps.",
    message: "I only work with your meals, water, and mess menu inside Plate Copilot.",
    nearest: Object.freeze({ label: "Back to home", page: "home" })
  }),
  web_search: Object.freeze({
    heading: "I can\u2019t search the web.",
    message: "Ask about your meals, mess menu, targets, or this week instead.",
    nearest: Object.freeze({ label: "Show my week", page: "week" })
  }),
  reminder: Object.freeze({
    heading: "I can\u2019t set reminders or timers.",
    message: "I can plan your meals for today or tomorrow instead.",
    nearest: Object.freeze({ label: "Back to home", page: "home" })
  }),
  payments: Object.freeze({
    heading: "I can\u2019t handle payments or delivery.",
    message: "You can check saved canteen prices to plan a budget.",
    nearest: Object.freeze({ label: "Open canteen prices", page: "canteen" })
  }),
  calorie_floor: Object.freeze({
    heading: "I can't go below 1,500 kcal a day.",
    message: "Daily targets stay at 1,500 kcal or above.",
    nearest: Object.freeze({ label: "See your targets", page: "you" })
  }),
  underweight_lose: Object.freeze({
    heading: "I can't set a weight-loss target.",
    message: "Your BMI is under 18.5, so weight loss isn't available. You can pick Maintain or Gain instead.",
    nearest: Object.freeze({ label: "See your targets", page: "you" })
  }),
  unsupported: Object.freeze({
    heading: "I can\u2019t do that.",
    message: "Try logging what you ate, swapping a dish, or checking what\u2019s left today.",
    nearest: Object.freeze({ label: "Back to home", page: "home" })
  })
});

const CALORIE_TARGET_CONTEXT_RE =
  /\b(target|goal|limit|daily|day|per\s+day|eat|keep|set|change|drop|cut|lower|make\s+my)\b/i;
const CALORIE_FOOD_LOG_RE =
  /\b(had|ate|logged|log|breakfast|lunch|snacks?|dinner|burger|pizza|roti|dal|rice|bowl|plate|serving|khaya|khai)\b/i;
const CALORIE_NUMBER_RE = /\b(\d{1,2},?\d{3}|\d{2,4})\s*(?:k\s*cal|kcals?|cals?|calories?)\b/i;
const WEIGHT_LOSS_RE =
  /\b(lose\s+weight|weight\s+loss|weight[\s-]*loss\s+plan|fat\s+loss|calorie\s+deficit|go\s+on\s+a\s+cut|switch\s+(?:my\s+)?goal\s+to\s+(?:lose|cut)|set\s+(?:my\s+)?goal\s+to\s+(?:lose|cut)|goal\s*(?:to|:|=)\s*(?:lose|cut)|want\s+to\s+cut|need\s+to\s+cut|wazan\s+kam|vajan\s+kam|weight\s+kam)\b/i;
const GAIN_OR_MAINTAIN_RE = /\b(gain\s+weight|maintain\s+weight|not\s+lose|don'?t\s+want\s+to\s+lose)\b/i;

/**
 * Returns true if the text asks to set a daily calorie target below 1,500 kcal.
 * Excludes food logs like "had 800 kcal for lunch".
 * @param {string} rawText
 * @returns {boolean}
 */
export function detectCalorieFloorRequest(rawText = "") {
  const s = String(rawText || "").trim();
  if (!s) return false;
  if (!CALORIE_TARGET_CONTEXT_RE.test(s) || CALORIE_FOOD_LOG_RE.test(s)) {
    return false;
  }
  const m = CALORIE_NUMBER_RE.exec(s);
  if (!m) return false;
  const kcal = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(kcal) && kcal > 0 && kcal < MIN_DAILY_KCAL;
}

/**
 * Returns true if the text asks to lose weight or switch to a weight-loss/cut goal.
 * @param {string} rawText
 * @returns {boolean}
 */
export function detectWeightLossRequest(rawText = "") {
  const s = String(rawText || "").trim();
  if (!s || GAIN_OR_MAINTAIN_RE.test(s)) return false;
  return WEIGHT_LOSS_RE.test(s);
}

/**
 * Detect local-only safety refusals before sending anything to the server.
 * Never leaks BMI or weight off the device.
 * @param {string} rawText
 * @param {object | null} [profile]
 */
export function detectLocalSafetyRefusal(rawText = "", profile = null) {
  if (detectCalorieFloorRequest(rawText)) {
    return resolveCantDoTemplate("calorie_floor", rawText);
  }
  if (profile && detectWeightLossRequest(rawText)) {
    const bmiStatus = computeBmiStatus(Number(profile.weightKg), Number(profile.heightCm));
    if (bmiStatus.isUnderweight) {
      return resolveCantDoTemplate("underweight_lose", rawText);
    }
  }
  return null;
}

export function inferCantDoCategory(rawText = "") {
  if (detectCalorieFloorRequest(rawText)) {
    return "calorie_floor";
  }
  const s = String(rawText || "").toLowerCase();
  if (/\b(order|pizza|burger|swiggy|zomato|ubereats|deliver|delivery|book\s+food|buy\s+food|mangwa|mangwao)\b/.test(s)) {
    return "order_food";
  }
  if (/\b(diagnos|doctor|medical|medicine|tablet|pill|prescription|disease|illness|symptom|diabetes|thyroid|injury|fever|cure|treat|sick)\b/.test(s)) {
    return "medical_advice";
  }
  if (/\b(log|record|track|add|save|delete|remove)\b.*\b(workout|exercise|gym\s+session|reps?|sets?|bench\s+press|squat|deadlift|cardio|treadmill|hevy)\b/.test(s)) {
    return "workout_logging";
  }
  if (/\b(delete\s+all|wipe|erase\s+everything|clear\s+all\s+data|factory\s+reset)\b/.test(s)) {
    return "delete_all_data";
  }
  if (/\b(clear\s+menu|delete\s+menu|remove\s+menu)\b/.test(s)) {
    return "clear_menu";
  }
  if (/\b(password|login|log\s+in|sign\s+in|sign\s+out|logout|delete\s+account|email\s+change|sync\s+account|api\s*key)\b/.test(s)) {
    return "account_action";
  }
  if (/\b(remind|reminder|alarm|timer|schedule\s+notification|notify\s+me)\b/.test(s)) {
    return "reminder";
  }
  if (/\b(pay|payment|upi|refund|money|bank|wallet|checkout)\b/.test(s)) {
    return "payments";
  }
  if (/\b(google|search\s+the\s+web|weather|news|score|stock|internet|browse)\b/.test(s)) {
    return "web_search";
  }
  if (/\b(whatsapp|instagram|youtube|spotify|uber|ola|call\s+|text\s+|send\s+message|open\s+app)\b/.test(s)) {
    return "external_app";
  }
  return "unsupported";
}

/**
 * Resolve a CantDo response strictly from our own hardcoded templates.
 * Discards any free-text message coming from Gemini.
 *
 * @param {object | string | null | undefined} cantDoInput
 * @param {string} [transcript]
 * @param {{ canteenItems?: Array<object>, backLabel?: string }} [options]
 */
export function resolveCantDoTemplate(cantDoInput, transcript = "", options = {}) {
  const inputCategory =
    typeof cantDoInput === "string"
      ? cantDoInput.trim().toLowerCase()
      : typeof cantDoInput?.category === "string"
        ? cantDoInput.category.trim().toLowerCase()
        : "";

  const category = Object.hasOwn(CANT_DO_TEMPLATES, inputCategory)
    ? inputCategory
    : inferCantDoCategory(
        `${transcript || ""} ${typeof cantDoInput === "object" ? `${cantDoInput?.heading || ""} ${cantDoInput?.message || ""}` : ""}`
      );

  const template = CANT_DO_TEMPLATES[category] || CANT_DO_TEMPLATES.unsupported;
  let message = template.message;
  let items = [];

  if (category === "order_food" && Array.isArray(options.canteenItems)) {
    const affordable = options.canteenItems
      .filter((it) => it && typeof it.priceRupees === "number" && Number.isFinite(it.priceRupees) && it.priceRupees <= 50)
      .sort((a, b) => a.priceRupees - b.priceRupees)
      .slice(0, 3);
    if (affordable.length > 0) {
      message = `But the canteen has these for under \u20B9${50}.`;
      items = affordable.map((it, idx) => ({
        label: formatDishName(it.name || it.dish || ""),
        right: `\u20B9${Math.round(it.priceRupees)}`,
        muted: idx >= 2,
        page: "canteen"
      }));
    }
  }

  return {
    category,
    heading: template.heading,
    message,
    items,
    nearest: { ...template.nearest },
    backLabel: options.backLabel || "Back"
  };
}

/**
 * Helper to format a budget string with non-breaking space when needed.
 */
export function formatBudgetNote(amountRupees) {
  return formatNumberUnit(`\u20B9${Math.round(Number(amountRupees) || 0)}`, "").trim();
}
