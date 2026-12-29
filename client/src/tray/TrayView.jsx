import React, { useEffect, useMemo, useRef, useState } from "react";
import { normalizePortionUnit } from "../../../data/portionLimits.js";
import { formatTrayAriaLabel } from "./trayAria.js";
import "./tray.css";

function isSaveDataEnabled() {
  if (typeof navigator === "undefined") return false;
  return Boolean(navigator.connection?.saveData);
}

function hasWebGLSupport() {
  if (typeof document === "undefined") return false;
  try {
    const test = document.createElement("canvas");
    const gl = test.getContext("webgl2") || test.getContext("webgl") || test.getContext("experimental-webgl");
    return Boolean(gl);
  } catch {
    return false;
  }
}

const VISUAL_COUNT_UNITS = new Set(["pieces", "slice"]);

export function buildItemsKey(items, suggestedDish) {
  const safe = Array.isArray(items) ? items : [];
  const parts = safe.map((it) => {
    const name = String(it?.dish || it?.item || it?.name || "").trim().toLowerCase();
    const unit = normalizePortionUnit(it?.unit || "");
    const rawQty = Number(it?.count ?? it?.quantity ?? 1);
    const visualCount =
      !unit || VISUAL_COUNT_UNITS.has(unit)
        ? Math.max(1, Math.round(Number.isFinite(rawQty) ? rawQty : 1))
        : 1;
    const sug = it?.suggested ? "1" : "0";
    const cat = String(it?.category || "").trim().toLowerCase();
    const r = it?.shapeRecipe;
    const recipeKey = r
      ? `${r.baseShape || ""}:${(r.colors || []).join(",")}:${r.surface || ""}:${(r.toppings || []).map((t) => `${t.kind}${t.color}${t.amount}`).join(",")}`
      : "";
    return `${name}:${visualCount}:${sug}:${cat}:${recipeKey}`;
  });
  return `${parts.join("|")}__${String(suggestedDish || "").trim().toLowerCase()}`;
}

export function TrayView({
  items = [],
  suggestedDish = "",
  animationTrigger = "load",
  forceStill = false,
  height = "var(--pc-tray-h, 234px)",
  width = "var(--pc-tray-w, 342px)",
  onTapTray,
  interactive = true,
  allowVerticalDrag = false,
  className = "",
  style
}) {
  const boxRef = useRef(null);
  const canvasRef = useRef(null);
  const controllerRef = useRef(null);
  const latestPropsRef = useRef({ items, suggestedDish, animationTrigger, onTapTray });
  latestPropsRef.current = { items, suggestedDish, animationTrigger, onTapTray };

  const [ready, setReady] = useState(false);
  const [fallback, setFallback] = useState(() => isSaveDataEnabled() || !hasWebGLSupport());
  const useStillOnly = forceStill || fallback;

  const ariaLabel = useMemo(() => formatTrayAriaLabel(items), [items]);
  const itemsKey = useMemo(() => buildItemsKey(items, suggestedDish), [items, suggestedDish]);
  const prevKeyRef = useRef(itemsKey);
  const prevTriggerRef = useRef(animationTrigger);

  // Lazy-load Three.js controller after first paint so `three` splits into its own async chunk
  useEffect(() => {
    if (useStillOnly) return undefined;
    let cancelled = false;
    let rafId = 0;

    rafId = requestAnimationFrame(() => {
      import("./trayController.js")
        .then(({ mountTrayController }) => {
          if (cancelled || !canvasRef.current) return;
          const p = latestPropsRef.current;
          prevKeyRef.current = buildItemsKey(p.items, p.suggestedDish);
          prevTriggerRef.current = p.animationTrigger;
          controllerRef.current = mountTrayController(canvasRef.current, {
            items: p.items,
            suggestedDish: p.suggestedDish,
            animationTrigger: p.animationTrigger,
            interactive,
            allowVerticalDrag,
            hitTarget: boxRef.current,
            onReady: () => {
              if (!cancelled) setReady(true);
            },
            onFallback: () => {
              if (!cancelled) {
                setReady(false);
                setFallback(true);
              }
            },
            onTap: () => {
              latestPropsRef.current.onTapTray?.();
            }
          });
        })
        .catch(() => {
          if (!cancelled) setFallback(true);
        });
    });

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (controllerRef.current) {
        controllerRef.current.dispose();
        controllerRef.current = null;
      }
      setReady(false);
    };
  }, [useStillOnly, interactive, allowVerticalDrag]);

  // Update tray food only when items, suggestedDish, or animationTrigger genuinely changes
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) {
      prevKeyRef.current = itemsKey;
      prevTriggerRef.current = animationTrigger;
      return;
    }
    const keyChanged = prevKeyRef.current !== itemsKey;
    const triggerChanged = prevTriggerRef.current !== animationTrigger;
    if (!keyChanged && !triggerChanged) return;
    prevKeyRef.current = itemsKey;
    prevTriggerRef.current = animationTrigger;
    const trigger = animationTrigger === null ? null : (animationTrigger ?? (keyChanged ? "load" : null));
    ctrl.update(items, suggestedDish, trigger);
  }, [itemsKey, items, suggestedDish, animationTrigger]);

  const touchClass = allowVerticalDrag ? "pc-tray-box--full" : "pc-tray-box--home";
  const boxStyle = {
    width,
    height,
    maxWidth: "100%",
    ...style
  };

  return (
    <div
      ref={boxRef}
      className={`pc-tray-box ${touchClass} ${interactive ? "pc-tray-box--interactive" : ""} ${className}`.trim()}
      style={boxStyle}
      role="img"
      aria-label={ariaLabel}
      onClick={!ready && onTapTray ? onTapTray : undefined}
    >
      <img
        src="/tray/empty.webp"
        alt=""
        aria-hidden="true"
        className={`pc-tray-fallback ${ready && !useStillOnly ? "pc-tray-fallback--hidden" : ""}`.trim()}
        draggable={false}
      />
      {!useStillOnly && (
        <canvas
          ref={canvasRef}
          className="pc-tray-canvas"
          aria-hidden="true"
        />
      )}
    </div>
  );
}
