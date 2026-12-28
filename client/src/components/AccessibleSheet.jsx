import React, { useEffect, useId, useRef } from "react";
import { CloseIcon } from "./Icons.jsx";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]'
].join(", ");

let nextSheetToken = 1;

function getFocusableElements(container) {
  if (!container) return [];
  const candidates = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") {
      return false;
    }
    if (el.offsetParent !== null) return true;
    return typeof el.getClientRects === "function" && el.getClientRects().length > 0;
  });
}

function resolveElement(target) {
  if (!target) return null;
  if (typeof target === "object" && "current" in target) {
    return target.current || null;
  }
  return target;
}

/**
 * Reusable accessible bottom-sheet / modal dialog wrapper.
 * - Closes on Escape, browser Back (popstate), backdrop click, and Close button (aria-label="Close").
 * - Traps Tab / Shift+Tab focus inside the sheet panel.
 * - Restores focus to the triggering element on close.
 */
export function AccessibleSheet({
  isOpen = true,
  onClose,
  title,
  titleId: titleIdProp,
  ariaLabel,
  children,
  className = "",
  showHandle = true,
  closeOnBackdrop = true,
  initialFocusRef,
  restoreFocusTo
}) {
  const autoTitleId = useId();
  const titleId = title ? titleIdProp || autoTitleId : undefined;
  const panelRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || typeof document === "undefined") {
      return undefined;
    }

    const triggerElement =
      resolveElement(restoreFocusTo) ||
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);

    const token = `sheet-${nextSheetToken++}`;
    let pushedHistory = false;
    let closedByPopstate = false;

    if (typeof window !== "undefined" && window.history?.pushState) {
      try {
        const nextState =
          window.history.state && typeof window.history.state === "object"
            ? { ...window.history.state, __plateCopilotSheet: token }
            : { __plateCopilotSheet: token };
        window.history.pushState(nextState, "");
        pushedHistory = true;
      } catch {
        pushedHistory = false;
      }
    }

    const focusInitialElement = () => {
      const panel = panelRef.current;
      if (!panel) return;
      const explicitTarget = resolveElement(initialFocusRef);
      if (explicitTarget && panel.contains(explicitTarget) && typeof explicitTarget.focus === "function") {
        explicitTarget.focus();
        return;
      }
      const focusables = getFocusableElements(panel);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        panel.focus();
      }
    };

    const rafId =
      typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(focusInitialElement)
        : null;
    if (rafId === null) {
      focusInitialElement();
    }

    const handleKeyDown = (event) => {
      const panel = panelRef.current;
      if (!panel) return;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current?.();
        return;
      }

      if (event.key === "Tab") {
        const focusables = getFocusableElements(panel);
        if (focusables.length === 0) {
          event.preventDefault();
          panel.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        const isInside = panel.contains(active);

        if (event.shiftKey) {
          if (!isInside || active === first || active === panel) {
            event.preventDefault();
            last.focus();
          }
        } else if (!isInside || active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    const handlePopState = () => {
      if (!pushedHistory) return;
      const currentToken = window.history.state?.__plateCopilotSheet;
      if (currentToken !== token) {
        closedByPopstate = true;
        onCloseRef.current?.();
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    if (typeof window !== "undefined" && pushedHistory) {
      window.addEventListener("popstate", handlePopState);
    }

    return () => {
      if (rafId !== null && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(rafId);
      }
      document.removeEventListener("keydown", handleKeyDown, true);
      if (typeof window !== "undefined" && pushedHistory) {
        window.removeEventListener("popstate", handlePopState);
        if (!closedByPopstate && window.history.state?.__plateCopilotSheet === token) {
          try {
            window.history.back();
          } catch {
            // Ignore history errors on teardown
          }
        }
      }

      if (
        triggerElement &&
        typeof triggerElement.focus === "function" &&
        triggerElement.isConnected !== false
      ) {
        try {
          triggerElement.focus();
        } catch {
          // Ignore focus restore errors if element is no longer focusable
        }
      }
    };
  }, [isOpen, initialFocusRef, restoreFocusTo]);

  if (!isOpen) return null;

  const handleBackdropClick = (event) => {
    if (!closeOnBackdrop) return;
    if (event.target === event.currentTarget) {
      onClose?.();
    }
  };

  return (
    <div className="sheet-backdrop" onClick={handleBackdropClick}>
      <div
        ref={panelRef}
        className={`sheet-panel${className ? ` ${className}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-label={title ? undefined : ariaLabel || "Dialog"}
        tabIndex={-1}
      >
        {showHandle && <div className="sheet-handle" aria-hidden="true" />}

        <div className="sheet-header">
          {title ? (
            <h2 id={titleId} className="sheet-title">
              {title}
            </h2>
          ) : (
            <span />
          )}
          <button
            type="button"
            className="btn btn-secondary"
            aria-label="Close"
            onClick={() => onClose?.()}
            style={{ minWidth: "44px", minHeight: "44px", padding: "8px" }}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        {children}
      </div>
    </div>
  );
}
