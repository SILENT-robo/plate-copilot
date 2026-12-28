import { enforcePlanLimits } from "../home/homeLogic.js";

/**
 * Pure navigation, onboarding, and future-plan clamping helpers for App.
 */

export function getInitialOnboardingFlag(state) {
  if (!state?.ageConfirmed) return true;
  const hasProfile = Boolean(state.profile);
  const hasMeals = Array.isArray(state.meals) && state.meals.length > 0;
  return !state.setupDismissed && !hasProfile && !hasMeals;
}

export function getInitialOnboardingStep(state) {
  if (!state?.ageConfirmed) return "welcome";
  if (!state?.menu) return "menu-ask";
  return "you";
}

export function clampFuturePlans(plansByDate, todayKey, dailyTargetKcal) {
  const safePlans = plansByDate && typeof plansByDate === "object" ? plansByDate : {};
  const nextPlans = { ...safePlans };
  let changed = false;
  for (const [dateKey, plan] of Object.entries(safePlans)) {
    if (!dateKey || !plan || typeof plan !== "object") continue;
    if (dateKey < todayKey) continue;
    const clamped = enforcePlanLimits(plan, dailyTargetKcal);
    if (clamped?.changed && clamped.plan) {
      nextPlans[dateKey] = clamped.plan;
      changed = true;
    }
  }
  return { plansByDate: nextPlans, changed };
}

export function pushHistoryState(page) {
  try {
    if (typeof window !== "undefined" && window.history?.pushState) {
      window.history.pushState({ pcPage: page }, "");
    }
  } catch {
    // Ignore history restrictions in sandboxed frames
  }
}

/**
 * Map a canonical or legacy page ID to an explicit navigation descriptor.
 * Future days open the plan/menu view on Home; past days open the day log.
 * @param {string} rawPage
 * @param {{ selectedDayKey?: string, todayKey?: string, tomorrowKey?: string, section?: string, dayKey?: string, mealType?: string }} ctx
 * @returns {{ kind: "overlay" | "reset" | "push", page: string, dayKey?: string, mealType?: string, params?: object }}
 */
export function resolveAgentNavigation(
  rawPage,
  { selectedDayKey = "", todayKey = "", tomorrowKey = "", section = "", dayKey = "", mealType = "" } = {}
) {
  const page = String(rawPage || "").toLowerCase().trim();
  const slot = mealType ? String(mealType).toLowerCase().trim() : "";

  if (page === "camera") return { kind: "overlay", page: "camera" };
  if (page === "ask") return { kind: "overlay", page: "ask" };
  if (page === "home") return { kind: "reset", page: "home", dayKey: todayKey, ...(slot ? { mealType: slot } : {}) };
  if (page === "tomorrow") return { kind: "reset", page: "home", dayKey: tomorrowKey, ...(slot ? { mealType: slot } : {}) };

  if (page === "tray") return { kind: "push", page: "tray" };
  if (page === "week") {
    return {
      kind: "push",
      page: "week",
      params: { section: section === "today" ? "today" : "week" }
    };
  }
  if (page === "day") {
    const resolvedDayKey = dayKey || selectedDayKey || todayKey;
    if (todayKey && resolvedDayKey && resolvedDayKey > todayKey) {
      return {
        kind: "reset",
        page: "home",
        dayKey: resolvedDayKey,
        ...(slot ? { mealType: slot } : {})
      };
    }
    if (todayKey && resolvedDayKey === todayKey && slot) {
      return {
        kind: "reset",
        page: "home",
        dayKey: todayKey,
        mealType: slot
      };
    }
    return {
      kind: "push",
      page: "day",
      params: { dayKey: resolvedDayKey, ...(slot ? { mealType: slot } : {}) }
    };
  }
  if (page === "report" || page === "report-card" || page === "report_card") {
    return { kind: "push", page: "report" };
  }
  if (page === "progress") {
    return {
      kind: "push",
      page: "week",
      params: { section: section === "week" ? "week" : "today" }
    };
  }
  if (page === "more" || page === "settings") return { kind: "push", page: "more" };
  if (page === "menu" || page === "mess_menu" || page === "clear_menu") return { kind: "push", page: "menu" };
  if (page === "menu-upload" || page === "menu_upload") return { kind: "push", page: "menu-upload" };
  if (page === "you" || page === "profile" || page === "body_details") return { kind: "push", page: "you" };
  if (page === "allergies" || page === "dislikes") return { kind: "push", page: "allergies" };
  if (page === "favourites" || page === "favorites") return { kind: "push", page: "favourites" };
  if (page === "canteen") return { kind: "push", page: "canteen" };
  if (page === "sources") return { kind: "push", page: "sources" };
  if (page === "account") return { kind: "push", page: "account" };
  if (page === "wipe" || page === "delete_all_data") return { kind: "push", page: "wipe" };

  return { kind: "reset", page: "home", dayKey: todayKey };
}
