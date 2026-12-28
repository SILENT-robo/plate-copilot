import { useRef } from "react";

export function blurActiveKeyboard(inputEl = null) {
  if (inputEl && typeof inputEl.blur === "function") {
    inputEl.blur();
  }
  if (
    typeof document !== "undefined" &&
    document.activeElement &&
    typeof document.activeElement.blur === "function"
  ) {
    document.activeElement.blur();
  }
}

function isFiniteCoord(v) {
  return typeof v === "number" && Number.isFinite(v);
}

let clearActiveClickGuard = null;

function armOneTimeClickGuard(timeoutMs = 500) {
  if (clearActiveClickGuard) {
    clearActiveClickGuard();
  }
  if (
    typeof document === "undefined" ||
    !document ||
    typeof document.addEventListener !== "function" ||
    typeof document.removeEventListener !== "function"
  ) {
    return;
  }

  const targetDoc = document;
  let active = true;
  let timerId = null;

  const cleanup = () => {
    if (!active) return;
    active = false;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    targetDoc.removeEventListener("click", onDocumentClick, true);
    targetDoc.removeEventListener("pointerdown", onDocumentPointerDown, true);
    if (clearActiveClickGuard === cleanup) {
      clearActiveClickGuard = null;
    }
  };

  const onDocumentClick = (e) => {
    try {
      e?.preventDefault?.();
      e?.stopImmediatePropagation?.();
    } finally {
      cleanup();
    }
  };

  const onDocumentPointerDown = () => {
    cleanup();
  };

  targetDoc.addEventListener("click", onDocumentClick, true);
  targetDoc.addEventListener("pointerdown", onDocumentPointerDown, true);
  timerId = setTimeout(cleanup, timeoutMs);
  clearActiveClickGuard = cleanup;
}

export function createFirstTapController({
  onActivate,
  isDisabled = () => false,
  isSubmitButton = false,
  moveThresholdPx = 16,
  dedupWindowMs = 500,
  now = () => Date.now()
} = {}) {
  let activePointer = null;
  let suppressClickUntil = 0;

  return {
    onPointerDown(e) {
      if (isDisabled()) return;
      if (typeof e?.button === "number" && e.button > 0) return;
      suppressClickUntil = 0;
      e?.preventDefault?.();
      activePointer = {
        id: e?.pointerId ?? "default",
        x: isFiniteCoord(e?.clientX) ? e.clientX : null,
        y: isFiniteCoord(e?.clientY) ? e.clientY : null,
        moved: false
      };
    },
    onPointerMove(e) {
      if (!activePointer) return;
      if ((e?.pointerId ?? "default") !== activePointer.id) return;
      if (
        activePointer.x !== null &&
        activePointer.y !== null &&
        isFiniteCoord(e?.clientX) &&
        isFiniteCoord(e?.clientY) &&
        Math.hypot(e.clientX - activePointer.x, e.clientY - activePointer.y) > moveThresholdPx
      ) {
        activePointer.moved = true;
      }
    },
    onPointerCancel() {
      activePointer = null;
    },
    onPointerUp(e) {
      if (!activePointer) return;
      const matched = (e?.pointerId ?? "default") === activePointer.id && !activePointer.moved;
      activePointer = null;
      if (!matched || isDisabled()) return;
      suppressClickUntil = now() + dedupWindowMs;
      armOneTimeClickGuard(dedupWindowMs);
      onActivate?.(e);
    },
    onClick(e) {
      if (suppressClickUntil > now()) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        return;
      }
      suppressClickUntil = 0;
      if (isDisabled()) {
        e?.preventDefault?.();
        return;
      }
      if (!isSubmitButton) {
        onActivate?.(e);
      }
    },
    shouldSuppressSubmit() {
      return suppressClickUntil > now();
    }
  };
}

export function createFormSendController({
  getValue = () => "",
  isDisabled = () => false,
  onSubmit,
  blurInput = blurActiveKeyboard,
  now = () => Date.now()
} = {}) {
  const canSend = () => !isDisabled() && String(getValue?.() ?? "").trim().length > 0;

  const submitNow = () => {
    if (!canSend()) return;
    blurInput?.();
    onSubmit?.(getValue());
  };

  const controller = createFirstTapController({
    onActivate: submitNow,
    isDisabled: () => !canSend(),
    isSubmitButton: true,
    now
  });

  return {
    handleFormSubmit(e) {
      e?.preventDefault?.();
      if (controller.shouldSuppressSubmit()) return;
      submitNow();
    },
    sendButtonProps: {
      onPointerDown: controller.onPointerDown,
      onPointerMove: controller.onPointerMove,
      onPointerCancel: controller.onPointerCancel,
      onPointerUp: controller.onPointerUp,
      onClick: controller.onClick
    }
  };
}

export function useFirstTap({
  onActivate,
  disabled = false,
  isSubmitButton = false,
  blurOnActivate = false
} = {}) {
  const latestRef = useRef({ onActivate, disabled, blurOnActivate });
  latestRef.current = { onActivate, disabled, blurOnActivate };

  const controllerRef = useRef(null);
  if (!controllerRef.current) {
    controllerRef.current = createFirstTapController({
      onActivate: (e) => {
        if (latestRef.current.blurOnActivate) {
          blurActiveKeyboard();
        }
        latestRef.current.onActivate?.(e);
      },
      isDisabled: () => Boolean(latestRef.current.disabled),
      isSubmitButton
    });
  }

  return controllerRef.current;
}
