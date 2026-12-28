import { buildTrayLayout } from "./dishMapper.js";
import {
  TRAY_DEFAULT_RY,
  buildTraySceneGroup,
  computeTrayCanvasDimensions,
  countGroupTriangles,
  createResourcePool,
  createTrayStage,
  stepTrayTurn
} from "./trayModel.js";

const DEFAULT_RX = 0;
const DROP_HEIGHT = 2.1;
const LIFT_HEIGHT = 2.4;
const DROP_DUR_S = 0.28;
const SWAP_OUT_DUR_S = 0.22;
const SWAP_IN_DELAY_S = 0.16;
const ATE_DUR_S = 0.3;
const MAX_TOTAL_ANIM_S = 0.66; // strictly under 700ms
const LOW_FPS_THRESHOLD_MS = 50; // < 20 fps
const LOW_FPS_DURATION_MS = 2000;

function isReducedMotion() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function disposeTempGroup(group) {
  // Geometries/materials/textures are owned and reused by ResourcePool;
  // here we only release per-group InstancedMesh GPU instance matrices if any.
  group.traverse((obj) => {
    if (obj.isInstancedMesh && typeof obj.dispose === "function") {
      obj.dispose();
    }
  });
}

function updateDevStats(stage, triangles, avgFrameMs) {
  if (!import.meta.env?.DEV || typeof window === "undefined") return;
  window.__trayStats = {
    triangles,
    drawCalls: stage.renderer.info.render.calls,
    avgFrameMs: Number(avgFrameMs.toFixed(2))
  };
}

/**
 * Mounts the demand-driven Three.js steel mess tray controller on a `<canvas>`.
 * Handles drag-to-turn with spring-back, drop/swap/ate animations under 700ms,
 * reduced motion, shadowMap.autoUpdate=false, resource reuse, context loss,
 * and automatic fallback callback on <20fps for 2s.
 */
export function mountTrayController(
  canvas,
  {
    items = [],
    suggestedDish = "",
    animationTrigger = "load",
    interactive = true,
    allowVerticalDrag = false,
    hitTarget = null,
    onReady,
    onFallback,
    onTap
  } = {}
) {
  const boxEl = hitTarget || canvas.parentElement || canvas;

  const measureSizes = () => {
    const boxRect = boxEl.getBoundingClientRect();
    const boxW = Math.max(1, boxRect.width || boxEl.clientWidth || 342);
    const boxH = Math.max(1, boxRect.height || boxEl.clientHeight || 234);
    const canvasRect = canvas.getBoundingClientRect();
    const expected = computeTrayCanvasDimensions(boxW, boxH);
    const canvasW = canvasRect.width > 0 ? canvasRect.width : expected.canvasWidth;
    const canvasH = canvasRect.height > 0 ? canvasRect.height : expected.canvasHeight;
    return { boxW, boxH, canvasW, canvasH };
  };

  const initSizes = measureSizes();
  const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);

  const pool = createResourcePool();
  const stage = createTrayStage(canvas, initSizes.canvasW, initSizes.canvasH, {
    dpr,
    boxWidth: initSizes.boxW,
    boxHeight: initSizes.boxH
  });

  let dead = false;
  let rafId = 0;
  let currentGroup = null;
  let exitingGroup = null;
  let currentLayout = null;
  let currentTriangles = 0;
  let currentTrigger = null;
  let animStart = 0;
  let animActive = false;
  let firstFrameDone = false;

  // Rotation & spring state
  let ry = TRAY_DEFAULT_RY;
  let rx = DEFAULT_RX;

  // Drag / tap detection state
  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let movedTotal = 0;
  let dragMode = null; // null | "rotate" | "scroll"
  let isDragging = false;

  // Performance monitor (< 20 fps for 2s triggers fallback)
  let frameSamples = [];
  let lowFpsAccumMs = 0;
  let lastRenderTime = 0;
  let avgFrameMs = 16.6;

  // Keep reference to shadow needsUpdate after animation settles
  let shadowRefreshNeeded = false;

  const scheduleFrame = () => {
    if (dead || rafId) return;
    rafId = requestAnimationFrame(draw);
  };

  const applyStaticFoodPose = (group) => {
    const entries = group.userData.foodEntries || [];
    for (let i = 0; i < entries.length; i += 1) {
      const f = entries[i];
      f.visible = true;
      f.position.y = f.userData.baseY;
    }
  };

  const getStagger = (count, dur) => {
    if (count <= 1) return 0;
    return Math.min(0.065, Math.max(0.02, (MAX_TOTAL_ANIM_S - dur) / (count - 1)));
  };

  const draw = (now) => {
    rafId = 0;
    if (dead) return;

    const calm = isReducedMotion();
    const t0 = performance.now();
    let keepRunning = false;

    const elapsedS = (now - animStart) / 1000;

    if (currentGroup) {
      currentGroup.rotation.set(rx, ry, 0);
      const entries = currentGroup.userData.foodEntries || [];

      if (calm || !animActive) {
        if (currentTrigger === "ate") {
          for (let i = 0; i < entries.length; i += 1) {
            entries[i].visible = false;
          }
        } else {
          applyStaticFoodPose(currentGroup);
        }
        animActive = false;
      } else if (currentTrigger === "ate") {
        const stagger = getStagger(entries.length, ATE_DUR_S);
        let anyMoving = false;
        for (let i = 0; i < entries.length; i += 1) {
          const f = entries[i];
          const p = Math.min(1, Math.max(0, (elapsedS - i * stagger) / ATE_DUR_S));
          if (p < 1) anyMoving = true;
          const eased = p * p * p;
          f.visible = p < 0.99;
          f.position.y = f.userData.baseY + eased * LIFT_HEIGHT;
        }
        if (anyMoving) {
          keepRunning = true;
        } else {
          animActive = false;
          shadowRefreshNeeded = true;
        }
      } else if (currentTrigger === "swap") {
        const prevKeys = currentGroup.userData.unchangedKeys || new Set();
        const swapTargets = entries.filter((f) => !prevKeys.has(f.userData.itemKey));
        const stagger = getStagger(swapTargets.length, DROP_DUR_S + SWAP_IN_DELAY_S);
        let anyMoving = false;
        let idx = 0;
        for (let i = 0; i < entries.length; i += 1) {
          const f = entries[i];
          if (prevKeys.has(f.userData.itemKey)) {
            f.visible = true;
            f.position.y = f.userData.baseY;
            continue;
          }
          const delay = SWAP_IN_DELAY_S + idx * stagger;
          idx += 1;
          const p = Math.min(1, Math.max(0, (elapsedS - delay) / DROP_DUR_S));
          if (p < 1) anyMoving = true;
          const eased = 1 - (1 - p) ** 3;
          f.visible = p > 0;
          f.position.y = f.userData.baseY + (1 - eased) * DROP_HEIGHT;
        }
        if (anyMoving) {
          keepRunning = true;
        } else {
          animActive = false;
          shadowRefreshNeeded = true;
        }
      } else {
        // load / log: sequential drop-in strictly under 700ms
        const stagger = getStagger(entries.length, DROP_DUR_S);
        let anyMoving = false;
        for (let i = 0; i < entries.length; i += 1) {
          const f = entries[i];
          const p = Math.min(1, Math.max(0, (elapsedS - i * stagger) / DROP_DUR_S));
          if (p < 1) anyMoving = true;
          const eased = 1 - (1 - p) ** 3;
          f.visible = p > 0;
          f.position.y = f.userData.baseY + (1 - eased) * DROP_HEIGHT;
        }
        if (anyMoving) {
          keepRunning = true;
        } else {
          animActive = false;
          shadowRefreshNeeded = true;
        }
      }
    }

    // Handle lifting out removed items during "swap"
    if (exitingGroup) {
      exitingGroup.rotation.set(rx, ry, 0);
      if (calm || elapsedS >= SWAP_OUT_DUR_S) {
        stage.scene.remove(exitingGroup);
        disposeTempGroup(exitingGroup);
        exitingGroup = null;
      } else {
        const p = Math.min(1, Math.max(0, elapsedS / SWAP_OUT_DUR_S));
        const eased = p * p;
        const exits = exitingGroup.userData.foodEntries || [];
        for (let i = 0; i < exits.length; i += 1) {
          const f = exits[i];
          f.visible = p < 0.98;
          f.position.y = f.userData.baseY + eased * LIFT_HEIGHT;
        }
        keepRunning = true;
      }
    }

    // Spring-back when not actively dragging
    if (!isDragging && (Math.abs(ry - TRAY_DEFAULT_RY) > 0.002 || Math.abs(rx - DEFAULT_RX) > 0.002)) {
      if (calm) {
        ry = TRAY_DEFAULT_RY;
        rx = DEFAULT_RX;
      } else {
        ry += (TRAY_DEFAULT_RY - ry) * 0.11;
        rx += (DEFAULT_RX - rx) * 0.11;
        keepRunning = true;
      }
      if (currentGroup) currentGroup.rotation.set(rx, ry, 0);
    }

    if (shadowRefreshNeeded && !keepRunning) {
      stage.renderer.shadowMap.needsUpdate = true;
      shadowRefreshNeeded = false;
    }

    // Move dynamic procedural floor shadows smoothly with tray tilt & rotation (zero shadow-map redraw)
    stage.updateShadows(rx, ry, Boolean(currentLayout?.glass));

    stage.render();

    if (!firstFrameDone) {
      firstFrameDone = true;
      onReady?.();
    }

    // Frame timing & slow-FPS fallback (< 20 fps for 2 seconds of continuous animation)
    const frameDurMs = performance.now() - t0;
    const deltaMs = lastRenderTime ? now - lastRenderTime : frameDurMs;
    lastRenderTime = now;

    if (keepRunning) {
      const effectiveMs = Math.max(frameDurMs, deltaMs > 0 && deltaMs < 1000 ? deltaMs : frameDurMs);
      frameSamples.push(effectiveMs);
      if (frameSamples.length > 30) frameSamples.shift();
      avgFrameMs = frameSamples.reduce((a, b) => a + b, 0) / frameSamples.length;

      if (effectiveMs > LOW_FPS_THRESHOLD_MS) {
        lowFpsAccumMs += effectiveMs;
        if (lowFpsAccumMs >= LOW_FPS_DURATION_MS) {
          updateDevStats(stage, currentTriangles, avgFrameMs);
          onFallback?.("low_fps");
          return;
        }
      } else {
        lowFpsAccumMs = Math.max(0, lowFpsAccumMs - 250);
      }
    } else {
      lastRenderTime = 0;
      lowFpsAccumMs = 0;
    }

    updateDevStats(stage, currentTriangles, avgFrameMs);

    if (keepRunning) {
      scheduleFrame();
    }
  };

  const setMeal = (nextItems = [], nextSuggestedDish = "", trigger = "load") => {
    if (dead) return;
    const prevGroup = currentGroup;
    const prevKeys = new Set();
    if (prevGroup) {
      for (const f of prevGroup.userData.foodEntries || []) {
        prevKeys.add(f.userData.itemKey);
      }
    }

    // Clean up any leftover exiting group
    if (exitingGroup) {
      stage.scene.remove(exitingGroup);
      disposeTempGroup(exitingGroup);
      exitingGroup = null;
    }

    const layout = buildTrayLayout(nextItems, nextSuggestedDish);
    const nextGroup = buildTraySceneGroup(layout, pool);
    nextGroup.rotation.set(rx, ry, 0);

    const nextKeys = new Set((nextGroup.userData.foodEntries || []).map((f) => f.userData.itemKey));
    const calm = isReducedMotion();

    if (trigger === "swap" && prevGroup && !calm) {
      // Collect removed food meshes into a tiny exiting group so unchanged items stay put
      const unchangedKeys = new Set();
      for (const k of nextKeys) {
        if (prevKeys.has(k)) unchangedKeys.add(k);
      }
      nextGroup.userData.unchangedKeys = unchangedKeys;

      const removed = (prevGroup.userData.foodEntries || []).filter((f) => !nextKeys.has(f.userData.itemKey));
      if (removed.length > 0) {
        const tempExit = prevGroup;
        // Hide tray chrome and kept food on exiting group, keep ONLY removed food lifting away
        tempExit.children.forEach((child) => {
          if (!removed.includes(child)) {
            child.visible = false;
          }
        });
        tempExit.userData.foodEntries = removed;
        exitingGroup = tempExit;
      } else {
        stage.scene.remove(prevGroup);
        disposeTempGroup(prevGroup);
      }
    } else if (prevGroup) {
      stage.scene.remove(prevGroup);
      disposeTempGroup(prevGroup);
    }

    currentGroup = nextGroup;
    currentLayout = layout;
    currentTrigger = trigger;
    stage.scene.add(nextGroup);
    stage.updateCameraForGlass(Boolean(layout.glass));
    stage.updateShadows(rx, ry, Boolean(layout.glass));

    currentTriangles = countGroupTriangles(nextGroup) + (exitingGroup ? countGroupTriangles(exitingGroup) : 0);

    // Shadows updated once per change
    stage.renderer.shadowMap.needsUpdate = true;
    shadowRefreshNeeded = false;

    animStart = performance.now();
    if (calm) {
      animActive = false;
      if (trigger === "ate") {
        for (const f of nextGroup.userData.foodEntries || []) f.visible = false;
      } else {
        applyStaticFoodPose(nextGroup);
      }
    } else if (trigger === null || trigger === undefined) {
      animActive = false;
      applyStaticFoodPose(nextGroup);
    } else {
      animActive = true;
    }

    scheduleFrame();
  };

  // Pointer & touch handling
  const onPointerDown = (e) => {
    if (!interactive || dead) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    pointerId = e.pointerId;
    startX = lastX = e.clientX;
    startY = lastY = e.clientY;
    movedTotal = 0;
    dragMode = allowVerticalDrag ? "rotate" : null;
    isDragging = allowVerticalDrag;
    if (allowVerticalDrag) {
      boxEl.setPointerCapture?.(e.pointerId);
    }
  };

  const onPointerMove = (e) => {
    if (!interactive || dead || e.pointerId !== pointerId) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    const totalDx = Math.abs(e.clientX - startX);
    const totalDy = Math.abs(e.clientY - startY);
    movedTotal = Math.max(movedTotal, Math.hypot(totalDx, totalDy));

    if (!dragMode) {
      if (totalDx < 5 && totalDy < 5) return;
      if (totalDy > totalDx * 1.15 && e.pointerType === "touch") {
        dragMode = "scroll";
        isDragging = false;
        return;
      }
      dragMode = "rotate";
      isDragging = true;
      boxEl.setPointerCapture?.(e.pointerId);
    }

    if (dragMode === "scroll") return;

    // Prevent horizontal meal-swipe parent from fighting the tray turn
    e.stopPropagation();
    ry = stepTrayTurn(ry, dx * 0.008);
    if (allowVerticalDrag) {
      rx = Math.max(-0.45, Math.min(0.35, rx + dy * 0.005));
    }
    lastX = e.clientX;
    lastY = e.clientY;
    scheduleFrame();
  };

  const onPointerUp = (e) => {
    if (e.pointerId !== pointerId) return;
    const wasTap = movedTotal < 6;
    const wasDrag = dragMode === "rotate" && movedTotal >= 6;
    pointerId = null;
    dragMode = null;
    isDragging = false;
    if (wasDrag) {
      e.stopPropagation();
      scheduleFrame();
    } else if (wasTap && onTap) {
      onTap();
    }
  };

  const onPointerCancel = (e) => {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    dragMode = null;
    isDragging = false;
    scheduleFrame();
  };

  const onContextLost = (e) => {
    e.preventDefault();
    if (!dead) onFallback?.("context_lost");
  };

  boxEl.addEventListener("pointerdown", onPointerDown);
  boxEl.addEventListener("pointermove", onPointerMove);
  boxEl.addEventListener("pointerup", onPointerUp);
  boxEl.addEventListener("pointercancel", onPointerCancel);
  canvas.addEventListener("webglcontextlost", onContextLost, false);

  const resize = () => {
    if (dead) return;
    const nextSizes = measureSizes();
    const nextDpr = Math.min(2, window.devicePixelRatio || 1);
    stage.resize(nextSizes.canvasW, nextSizes.canvasH, nextDpr, {
      boxWidth: nextSizes.boxW,
      boxHeight: nextSizes.boxH
    });
    scheduleFrame();
  };

  let ro = null;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(resize);
    ro.observe(boxEl);
    if (canvas !== boxEl) ro.observe(canvas);
  }

  // Initial meal load
  setMeal(items, suggestedDish, animationTrigger);

  return {
    update: setMeal,
    resize,
    getLayout: () => currentLayout,
    getStats: () => ({
      triangles: currentTriangles,
      drawCalls: stage.renderer.info.render.calls,
      avgFrameMs: Number(avgFrameMs.toFixed(2))
    }),
    dispose() {
      dead = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      ro?.disconnect();
      boxEl.removeEventListener("pointerdown", onPointerDown);
      boxEl.removeEventListener("pointermove", onPointerMove);
      boxEl.removeEventListener("pointerup", onPointerUp);
      boxEl.removeEventListener("pointercancel", onPointerCancel);
      canvas.removeEventListener("webglcontextlost", onContextLost, false);
      if (currentGroup) {
        stage.scene.remove(currentGroup);
        disposeTempGroup(currentGroup);
        currentGroup = null;
      }
      if (exitingGroup) {
        stage.scene.remove(exitingGroup);
        disposeTempGroup(exitingGroup);
        exitingGroup = null;
      }
      pool.dispose();
      stage.dispose();
    }
  };
}
