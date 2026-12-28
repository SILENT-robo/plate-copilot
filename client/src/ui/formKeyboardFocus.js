/**
 * Pure + DOM helpers for hiding the bottom command bar while a form field has
 * focus on form-owning pages, and scrolling the form's action button above the
 * mobile software keyboard.
 */

export const FORM_PAGES_HIDE_BAR_ON_FOCUS = new Set([
  "canteen",
  "menu",
  "you",
  "allergies",
  "favourites",
  "account"
]);

const NON_TEXT_INPUT_TYPES = new Set([
  "hidden",
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "file",
  "range",
  "color",
  "image"
]);

/**
 * Return true if the bottom command bar should hide for this page + focus state.
 * @param {string} page
 * @param {boolean} isFormFieldFocused
 * @returns {boolean}
 */
export function shouldHideCommandBarForPage(page, isFormFieldFocused) {
  return Boolean(isFormFieldFocused && FORM_PAGES_HIDE_BAR_ON_FOCUS.has(page));
}

/**
 * Return true if `el` is an editable form field inside `container` (and not inside the command bar).
 * @param {any} el
 * @param {any} container
 * @returns {boolean}
 */
export function isFormFieldElement(el, container) {
  if (!el || !container) return false;
  if (typeof container.contains === "function" && !container.contains(el)) {
    return false;
  }
  if (typeof el.closest === "function" && el.closest(".pc-command-bar")) {
    return false;
  }
  if (el.isContentEditable) return true;
  const tag = String(el.tagName || "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = String(el.type || "text").trim().toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

/**
 * Find the primary visible, enabled action button associated with the focused field.
 * @param {any} focusedEl
 * @param {any} container
 * @returns {any | null}
 */
export function findFormActionButton(focusedEl, container) {
  if (!focusedEl || !container) return null;
  const closest = typeof focusedEl.closest === "function" ? focusedEl.closest.bind(focusedEl) : () => null;
  const scope =
    closest("form") ||
    closest(".pc-canteen-form, .pc-account-form, .pc-fav-row, .pc-section, .pc-card") ||
    container;

  const buttons = typeof scope?.querySelectorAll === "function"
    ? [...scope.querySelectorAll("button")]
    : [];

  const usable = buttons.filter((btn) => {
    if (!btn || btn.disabled) return false;
    if (btn.offsetParent === null && typeof btn.getBoundingClientRect !== "function") return false;
    return true;
  });
  if (usable.length === 0) return null;

  const submitBtn = usable.find((b) => {
    const t = String(b.type || b.getAttribute?.("type") || "").toLowerCase();
    return t === "submit";
  });
  if (submitBtn) return submitBtn;

  const primaryBtn = usable.find((b) => {
    const cls = String(b.className || "");
    return /pc-btn-primary|pc-canteen-add-btn|primary/i.test(cls);
  });
  if (primaryBtn) return primaryBtn;

  return usable[usable.length - 1];
}

/**
 * Scroll the form's action button comfortably above the software keyboard viewport.
 * @param {any} focusedEl
 * @param {any} container
 * @param {{ win?: any, marginPx?: number }} [options]
 * @returns {boolean}
 */
export function scrollFormButtonIntoView(
  focusedEl,
  container,
  { win = typeof window !== "undefined" ? window : null, marginPx = 16 } = {}
) {
  const btn = findFormActionButton(focusedEl, container);
  if (!btn || !win) return false;

  const visibleBottom = Number(win.visualViewport?.height || win.innerHeight || 0);
  if (!(visibleBottom > 0) || typeof btn.getBoundingClientRect !== "function") {
    btn.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    return true;
  }

  const rect = btn.getBoundingClientRect();
  const safeBottom = visibleBottom - marginPx;

  // Try scrolling the nearest scrollable ancestor first so the button clears the keyboard cleanly
  let node = focusedEl?.parentElement || btn.parentElement || null;
  while (node) {
    const style = typeof win.getComputedStyle === "function" ? win.getComputedStyle(node) : null;
    const overflowY = String(style?.overflowY || "");
    const canScroll =
      (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
      Number(node.scrollHeight) > Number(node.clientHeight) + 2;
    if (canScroll) {
      const containerRect = typeof node.getBoundingClientRect === "function"
        ? node.getBoundingClientRect()
        : { top: 0, bottom: visibleBottom };
      const limitBottom = Math.min(safeBottom, Number(containerRect.bottom || visibleBottom) - marginPx);
      if (rect.bottom > limitBottom) {
        const delta = Math.ceil(rect.bottom - limitBottom);
        node.scrollTop = Number(node.scrollTop || 0) + delta;
        return true;
      }
      if (rect.top < Number(containerRect.top || 0) + marginPx) {
        const delta = Math.floor(rect.top - (Number(containerRect.top || 0) + marginPx));
        node.scrollTop = Math.max(0, Number(node.scrollTop || 0) + delta);
        return true;
      }
      return true;
    }
    node = node.parentElement || null;
  }

  if (rect.bottom > safeBottom) {
    btn.scrollIntoView?.({ block: "end", inline: "nearest" });
  } else {
    btn.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }
  return true;
}

/**
 * Attach focusin/focusout + visualViewport resize listeners to hide the bottom
 * command bar while a form field has focus and keep the action button above the keyboard.
 * Uses a short blur settle delay (150ms) so tapping Add/Save fires before the bar reappears.
 */
export function attachFormKeyboardFocusHandlers(
  container,
  {
    onFocusChange,
    win = typeof window !== "undefined" ? window : null,
    doc = typeof document !== "undefined" ? document : null,
    blurDelayMs = 150
  } = {}
) {
  if (!container || typeof container.addEventListener !== "function") {
    return () => {};
  }

  let focusedField = null;
  let blurTimer = 0;
  let rafId = 0;
  let settleTimer = 0;

  const clearTimers = () => {
    if (blurTimer) {
      clearTimeout(blurTimer);
      blurTimer = 0;
    }
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = 0;
    }
    if (rafId && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const scheduleScroll = (field) => {
    if (!field) return;
    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        scrollFormButtonIntoView(field, container, { win });
      });
    } else {
      scrollFormButtonIntoView(field, container, { win });
    }
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = 0;
      if (focusedField) {
        scrollFormButtonIntoView(focusedField, container, { win });
      }
    }, 180);
  };

  const onFocusIn = (e) => {
    const target = e?.target;
    if (!isFormFieldElement(target, container)) return;
    if (blurTimer) {
      clearTimeout(blurTimer);
      blurTimer = 0;
    }
    focusedField = target;
    onFocusChange?.(true);
    scheduleScroll(target);
  };

  const onFocusOut = () => {
    if (blurTimer) clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      blurTimer = 0;
      const active = doc?.activeElement;
      if (active && isFormFieldElement(active, container)) {
        focusedField = active;
        onFocusChange?.(true);
        return;
      }
      focusedField = null;
      onFocusChange?.(false);
    }, blurDelayMs);
  };

  const onViewportResize = () => {
    if (focusedField && isFormFieldElement(focusedField, container)) {
      scrollFormButtonIntoView(focusedField, container, { win });
    }
  };

  container.addEventListener("focusin", onFocusIn);
  container.addEventListener("focusout", onFocusOut);
  win?.visualViewport?.addEventListener?.("resize", onViewportResize);

  return () => {
    clearTimers();
    container.removeEventListener("focusin", onFocusIn);
    container.removeEventListener("focusout", onFocusOut);
    win?.visualViewport?.removeEventListener?.("resize", onViewportResize);
  };
}
