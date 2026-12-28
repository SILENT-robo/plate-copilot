import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  buildBreadStackAriaLabel,
  clampBreadCount,
  drawBreadStack2D
} from "./breadStackConfig.js";
import "./tray.css";

function isSaveDataEnabled() {
  if (typeof navigator === "undefined") return false;
  return Boolean(navigator.connection?.saveData);
}

function isReducedMotion() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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

/**
 * Render a bread stack (up to 20 breads) to a transparent PNG data URL for
 * the shareable Report Card canvas.
 * Uses Three.js dynamically when available, falling back cleanly to 2D canvas.
 * @param {{ count: number, breadName?: string, width?: number, height?: number }} opts
 * @returns {Promise<string | null>}
 */
export async function renderBreadStackDataUrl({
  count = 0,
  breadName = "chapati",
  width = 684,
  height = 484
} = {}) {
  const safeCount = clampBreadCount(count);
  if (safeCount === 0 || typeof document === "undefined") return null;

  const allow3D = !isSaveDataEnabled() && !isReducedMotion() && hasWebGLSupport();
  if (allow3D) {
    try {
      const { renderBreadStackFrameToDataUrl } = await import("./breadStack3d.js");
      const url = renderBreadStackFrameToDataUrl({ count: safeCount, breadName, width, height });
      if (url) return url;
    } catch {
      // Fall through to 2D fallback canvas
    }
  }

  try {
    const fallbackCanvas = document.createElement("canvas");
    const ok = drawBreadStack2D(fallbackCanvas, { count: safeCount, breadName, width, height });
    return ok ? fallbackCanvas.toDataURL("image/png") : null;
  } catch {
    return null;
  }
}

/**
 * 3D bread stack component matching docs/storyboard/tray/t-tower.webp.
 * Renders a crisp 2D fallback immediately, then upgrades dynamically to Three.js
 * after first paint when WebGL is available, data saver is off, and reduced motion is off.
 */
export function BreadStackView({
  count = 1,
  breadName = "chapati",
  width = 342,
  height = 242,
  className = "",
  style
}) {
  const safeCount = clampBreadCount(count);
  const containerRef = useRef(null);
  const canvas2dRef = useRef(null);
  const canvas3dRef = useRef(null);
  const ctrlRef = useRef(null);
  const [ready3d, setReady3d] = useState(false);
  const [useFallbackOnly, setUseFallbackOnly] = useState(
    () => isSaveDataEnabled() || isReducedMotion() || !hasWebGLSupport()
  );

  const defaultW = typeof width === "number" && Number.isFinite(width) && width > 0 ? width : 342;
  const defaultH = typeof height === "number" && Number.isFinite(height) && height > 0 ? height : 242;
  const getCurrentDpr = () => (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  const [measured, setMeasured] = useState(() => ({
    width: defaultW,
    height: defaultH,
    pixelRatio: getCurrentDpr(),
    ready: false
  }));

  const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

  useIsoLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const readBox = () => {
      const rect = el.getBoundingClientRect();
      const dpr = getCurrentDpr();
      if (rect.width >= 1 && rect.height >= 1) {
        const w = Math.round(rect.width);
        const h = Math.round(rect.height);
        setMeasured((prev) =>
          prev.ready && prev.width === w && prev.height === h && prev.pixelRatio === dpr
            ? prev
            : { width: w, height: h, pixelRatio: dpr, ready: true }
        );
      }
    };
    readBox();

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(readBox) : null;
    if (ro) ro.observe(el);

    if (typeof window !== "undefined") {
      window.addEventListener("resize", readBox);
    }
    return () => {
      ro?.disconnect();
      if (typeof window !== "undefined") {
        window.removeEventListener("resize", readBox);
      }
    };
  }, [width, height]);

  const numericW = measured.width > 0 ? measured.width : defaultW;
  const numericH = measured.height > 0 ? measured.height : defaultH;
  const pixelRatio = measured.pixelRatio || 1;
  const ariaLabel = useMemo(
    () => buildBreadStackAriaLabel(safeCount, breadName),
    [safeCount, breadName]
  );

  // Draw crisp 2D canvas stack immediately using post-layout box size and exact pixelRatio
  useIsoLayoutEffect(() => {
    if (safeCount === 0 || !canvas2dRef.current) return;
    drawBreadStack2D(canvas2dRef.current, {
      count: safeCount,
      breadName,
      width: numericW,
      height: numericH,
      pixelRatio
    });
  }, [safeCount, breadName, numericW, numericH, pixelRatio]);

  // Dynamically load Three.js bread stack once post-layout box is measured
  useEffect(() => {
    if (safeCount === 0 || useFallbackOnly || !measured.ready) return undefined;
    let cancelled = false;
    const rafId = requestAnimationFrame(() => {
      import("./breadStack3d.js")
        .then(({ mountBreadStackController }) => {
          if (cancelled || !canvas3dRef.current) return;
          const ctrl = mountBreadStackController(canvas3dRef.current, {
            count: safeCount,
            breadName,
            width: numericW,
            height: numericH,
            pixelRatio,
            onReady: () => {
              if (!cancelled) setReady3d(true);
            },
            onFallback: () => {
              if (!cancelled) {
                setReady3d(false);
                setUseFallbackOnly(true);
              }
            }
          });
          ctrlRef.current = ctrl;
        })
        .catch(() => {
          if (!cancelled) setUseFallbackOnly(true);
        });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      ctrlRef.current?.dispose();
      ctrlRef.current = null;
      setReady3d(false);
    };
  }, [safeCount, breadName, useFallbackOnly, measured.ready]);

  // Re-frame existing live 3D stack smoothly whenever box size or pixelRatio changes
  useEffect(() => {
    if (ctrlRef.current && measured.ready) {
      ctrlRef.current.resize?.(numericW, numericH, pixelRatio);
    }
  }, [numericW, numericH, pixelRatio, measured.ready]);

  if (safeCount === 0) return null;

  return (
    <div
      ref={containerRef}
      className={`pc-bread-stack ${className}`.trim()}
      style={{
        width: typeof width === "number" ? `${width}px` : width,
        height: typeof height === "number" ? `${height}px` : height,
        maxWidth: "100%",
        maxHeight: "100%",
        ...style
      }}
      role="img"
      aria-label={ariaLabel}
    >
      <canvas
        ref={canvas2dRef}
        className={`pc-bread-stack-layer ${ready3d && !useFallbackOnly ? "pc-bread-stack-layer--hidden" : ""}`.trim()}
        aria-hidden="true"
      />
      {!useFallbackOnly ? (
        <canvas
          ref={canvas3dRef}
          className="pc-bread-stack-layer pc-bread-stack-canvas3d"
          aria-hidden="true"
        />
      ) : null}
    </div>
  );
}
