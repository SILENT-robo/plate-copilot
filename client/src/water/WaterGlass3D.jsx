import React, { useEffect, useId, useRef, useState } from "react";
import {
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  RingGeometry,
  Scene,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer
} from "three";
import {
  DEFAULT_WATER_GOAL_ML,
  formatWaterOfGoal,
  MAX_WATER_ML
} from "../lib/water.js";
import {
  clientYToWaterMl,
  computeFillRatio,
  computeGlassMaxMl,
  computeTumblerLiquidDimensions,
  formatSpokenWaterValue,
  snapWaterMl,
  stepWaterMl,
  WATER_STEP_ML
} from "./waterGlassLogic.js";
import "./water.css";

function isReducedMotion() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isSaveDataEnabled() {
  if (typeof navigator === "undefined") return false;
  return Boolean(navigator.connection?.saveData);
}

function hasWebGLSupport() {
  if (typeof document === "undefined") return false;
  try {
    const test = document.createElement("canvas");
    const gl =
      test.getContext("webgl2") ||
      test.getContext("webgl") ||
      test.getContext("experimental-webgl");
    return Boolean(gl);
  } catch {
    return false;
  }
}

function triggerStepVibration() {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(8);
    }
  } catch {
    // Ignore unsupported vibration environments
  }
}

function makeGlassShadowTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);
    const gr = ctx.createRadialGradient(64, 64, 8, 64, 64, 58);
    gr.addColorStop(0, "rgba(23, 32, 28, 0.42)");
    gr.addColorStop(0.5, "rgba(23, 32, 28, 0.22)");
    gr.addColorStop(0.8, "rgba(23, 32, 28, 0.07)");
    gr.addColorStop(1, "rgba(23, 32, 28, 0)");
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function createStudioScene() {
  const sc = new Scene();
  sc.add(
    new Mesh(
      new BoxGeometry(30, 16, 30),
      new MeshBasicMaterial({ color: 0x5d6163, side: BackSide })
    )
  );
  const addPanel = (w, h, x, y, z, rx, ry, intensity) => {
    const m = new Mesh(
      new PlaneGeometry(w, h),
      new MeshBasicMaterial({
        color: new Color(intensity, intensity, intensity * 0.98),
        side: DoubleSide
      })
    );
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    sc.add(m);
  };
  addPanel(7, 2.2, -4.5, 7.6, -8.6, Math.PI / 2, 0, 4.2);
  addPanel(16, 3, 0, 7.7, -3.2, Math.PI / 2, 0, 1.05);
  addPanel(4, 4, 5, 7.6, -6.5, Math.PI / 2, 0, 1.7);
  addPanel(3, 8, 9, 7.4, 1, Math.PI / 2, 0, 5);
  addPanel(14, 5, 0, 3, -14, 0, 0, 3.2);
  addPanel(5, 9, -14, 3, 2, 0, Math.PI / 2, 2.4);
  const floor = new Mesh(
    new PlaneGeometry(30, 30),
    new MeshBasicMaterial({ color: 0x8a8780 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -7;
  sc.add(floor);
  return sc;
}

function disposeStudioScene(sc) {
  sc.traverse((obj) => {
    obj.geometry?.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material.dispose();
    }
  });
}

function createWaterSurfaceGeometry(rings = 10, seg = 36) {
  const vertexCount = (rings + 1) * seg;
  const positions = new Float32Array(vertexCount * 3);
  const indices = [];

  for (let i = 0; i < rings; i += 1) {
    for (let j = 0; j < seg; j += 1) {
      const a = i * seg + j;
      const b = i * seg + ((j + 1) % seg);
      const c = a + seg;
      const d = b + seg;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(positions, 3));
  geo.setIndex(indices);
  return { geo, rings, seg };
}

function updateWaterSurfaceGeometry(surfaceObj, radius, yBase, phase, waveAmp) {
  const { geo, rings, seg } = surfaceObj;
  const attr = geo.getAttribute("position");
  const arr = attr.array;
  let ptr = 0;

  for (let i = 0; i <= rings; i += 1) {
    const t = i / rings;
    const q = t * radius;
    const edgeFade = 1 - t ** 4;
    for (let j = 0; j < seg; j += 1) {
      const a = (j / seg) * Math.PI * 2;
      const x = Math.cos(a) * q;
      const z = Math.sin(a) * q;
      const wave =
        waveAmp > 0
          ? edgeFade *
            waveAmp *
            (Math.sin(q * 11 - phase * 2.6) * 0.65 +
              Math.sin(x * 7.2 + phase * 1.9) * Math.cos(z * 6.4 - phase * 1.4) * 0.35)
          : 0;
      arr[ptr] = x;
      arr[ptr + 1] = yBase + wave;
      arr[ptr + 2] = z;
      ptr += 3;
    }
  }

  attr.needsUpdate = true;
  geo.computeVertexNormals();
}

function createWaterWallGeometry(seg = 36) {
  const positions = new Float32Array((seg + 1) * 2 * 3);
  const indices = [];
  for (let j = 0; j < seg; j += 1) {
    const topA = j * 2;
    const botA = topA + 1;
    const topB = (j + 1) * 2;
    const botB = topB + 1;
    indices.push(topA, botA, topB, topB, botA, botB);
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(positions, 3));
  geo.setIndex(indices);
  return { geo, seg };
}

function updateWaterWallGeometry(wallObj, dims) {
  const { geo, seg } = wallObj;
  const attr = geo.getAttribute("position");
  const arr = attr.array;
  let ptr = 0;
  for (let j = 0; j <= seg; j += 1) {
    const a = (j / seg) * Math.PI * 2;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    arr[ptr] = cos * dims.topRadius;
    arr[ptr + 1] = dims.surfaceY;
    arr[ptr + 2] = sin * dims.topRadius;
    ptr += 3;
    arr[ptr] = cos * dims.bottomRadius;
    arr[ptr + 1] = dims.bottomY;
    arr[ptr + 2] = sin * dims.bottomRadius;
    ptr += 3;
  }
  attr.needsUpdate = true;
  geo.computeVertexNormals();
}

function mountWaterGlass3D(canvas, { initialFill = 0, onReady, onFallback } = {}) {
  let dead = false;
  let rafId = 0;

  let targetFill = Math.max(0, Math.min(1, initialFill));
  let currentFill = targetFill;
  let sloshEnergy = 0;
  let dragging = false;

  const box = canvas.parentElement || canvas;
  const measure = () => {
    const rect = box.getBoundingClientRect();
    return {
      w: Math.max(1, Math.round(rect.width || box.clientWidth || 220)),
      h: Math.max(1, Math.round(rect.height || box.clientHeight || 220))
    };
  };

  const init = measure();
  const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);

  let renderer;
  try {
    renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "default"
    });
  } catch {
    onFallback?.();
    return { setFill() {}, dispose() {} };
  }

  renderer.setPixelRatio(dpr);
  renderer.setSize(init.w, init.h, false);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 0.94;

  const scene = new Scene();

  // Studio PMREM lighting matching trayModel.js brushed steel reflections
  const pmrem = new PMREMGenerator(renderer);
  const studio = createStudioScene();
  const envTarget = pmrem.fromScene(studio, 0.02);
  scene.environment = envTarget.texture;
  disposeStudioScene(studio);
  pmrem.dispose();

  const keyLight = new DirectionalLight(0xfff0d8, 2.1);
  keyLight.position.set(-4, 8, 3);
  scene.add(keyLight);

  const hemiLight = new HemisphereLight(0xffffff, 0xb8a48a, 0.35);
  scene.add(hemiLight);

  const root = new Group();
  scene.add(root);

  // Soft contact shadow directly under the steel tumbler
  const shadowGeo = new PlaneGeometry(1.75, 1.75);
  const shadowTex = makeGlassShadowTexture();
  const shadowMat = new MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.62,
    depthWrite: false
  });
  const shadowMesh = new Mesh(shadowGeo, shadowMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.set(0.08, -0.01, -0.06);
  shadowMesh.renderOrder = -1;
  root.add(shadowMesh);

  // Flared stainless steel hostel tumbler matching trayModel.js buildSteelGlass
  const steelMat = new MeshPhysicalMaterial({
    color: 0xc9ced1,
    metalness: 1,
    roughness: 0.23,
    side: DoubleSide,
    envMapIntensity: 1.05
  });

  const tumblerProfile = [
    [0, 0],
    [0.39, 0],
    [0.44, 0.04],
    [0.56, 1.24],
    [0.60, 1.30],
    [0.56, 1.32],
    [0.54, 1.24],
    [0.40, 0.08],
    [0, 0.08]
  ].map((p) => new Vector2(p[0], p[1]));
  const tumblerGeo = new LatheGeometry(tumblerProfile, 44);
  const tumblerMesh = new Mesh(tumblerGeo, steelMat);
  root.add(tumblerMesh);

  // Translucent water column + dynamic wave surface inside the steel tumbler
  const waterWallObj = createWaterWallGeometry(36);
  const waterWallMat = new MeshPhysicalMaterial({
    color: 0x99aca8,
    roughness: 0.14,
    metalness: 0.06,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
    transparent: true,
    opacity: 0.68,
    side: DoubleSide,
    envMapIntensity: 0.85
  });
  const waterWallMesh = new Mesh(waterWallObj.geo, waterWallMat);
  waterWallMesh.renderOrder = 1;
  root.add(waterWallMesh);

  const waterTopObj = createWaterSurfaceGeometry(10, 36);
  const waterTopMat = new MeshPhysicalMaterial({
    color: 0xaabbb7,
    roughness: 0.1,
    metalness: 0.08,
    clearcoat: 0.98,
    clearcoatRoughness: 0.06,
    transparent: true,
    opacity: 0.78,
    side: DoubleSide,
    envMapIntensity: 1.0
  });
  const waterTopMesh = new Mesh(waterTopObj.geo, waterTopMat);
  waterTopMesh.renderOrder = 2;
  root.add(waterTopMesh);

  // Crisp meniscus highlight ring hugging the inner steel wall
  const meniscusGeo = new RingGeometry(0.955, 1.0, 44);
  const meniscusMat = new MeshBasicMaterial({
    color: 0xe6ecea,
    transparent: true,
    opacity: 0.58,
    side: DoubleSide,
    depthWrite: false
  });
  const meniscusMesh = new Mesh(meniscusGeo, meniscusMat);
  meniscusMesh.rotation.x = -Math.PI / 2;
  meniscusMesh.renderOrder = 3;
  root.add(meniscusMesh);

  // Elevated 3/4 studio camera (~46 deg) so the full steel silhouette AND every
  // 250 ml water level from bottom to rim are clearly visible at a glance
  const camera = new PerspectiveCamera(30, init.w / init.h, 0.1, 40);
  camera.position.set(0, 3.25, 3.0);
  camera.lookAt(0, 0.56, 0);

  let firstRendered = false;
  let lastTime = performance.now();

  const applyWaterPose = (fill, timeS, waveAmp) => {
    const dims = computeTumblerLiquidDimensions(fill);
    waterWallMesh.visible = dims.visible;
    waterTopMesh.visible = dims.visible;
    meniscusMesh.visible = dims.visible;
    if (!dims.visible) return;

    updateWaterWallGeometry(waterWallObj, dims);
    updateWaterSurfaceGeometry(
      waterTopObj,
      dims.topRadius,
      dims.surfaceY,
      timeS,
      waveAmp
    );
    meniscusMesh.position.y = dims.surfaceY + 0.004;
    meniscusMesh.scale.set(dims.topRadius, dims.topRadius, 1);
  };

  const schedule = () => {
    if (dead || rafId) return;
    rafId = requestAnimationFrame(draw);
  };

  const draw = (now) => {
    rafId = 0;
    if (dead) return;

    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    const calm = isReducedMotion();

    if (calm) {
      currentFill = targetFill;
      sloshEnergy = 0;
      applyWaterPose(currentFill, 0, 0);
      renderer.render(scene, camera);
      if (!firstRendered) {
        firstRendered = true;
        onReady?.();
      }
      return;
    }

    const followSpeed = dragging ? 22 : 12;
    const diff = targetFill - currentFill;
    if (Math.abs(diff) > 0.0005) {
      currentFill += diff * Math.min(1, dt * followSpeed);
      sloshEnergy = Math.min(1, sloshEnergy + Math.abs(diff) * 4.5);
    } else {
      currentFill = targetFill;
    }

    sloshEnergy = Math.max(0, sloshEnergy - dt * 0.95);
    const ambientAmp = currentFill > 0.004 ? 0.0085 : 0;
    const waveAmp = ambientAmp + sloshEnergy * 0.022;
    const timeS = now * 0.001;

    applyWaterPose(currentFill, timeS, waveAmp);
    renderer.render(scene, camera);

    if (!firstRendered) {
      firstRendered = true;
      onReady?.();
    }

    const hidden = typeof document !== "undefined" && document.hidden;
    if (
      !hidden &&
      (currentFill > 0.004 || Math.abs(targetFill - currentFill) > 0.0005 || sloshEnergy > 0.01)
    ) {
      schedule();
    }
  };

  const handleResize = () => {
    if (dead) return;
    const next = measure();
    const nextDpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
    renderer.setPixelRatio(nextDpr);
    renderer.setSize(next.w, next.h, false);
    camera.aspect = next.w / next.h;
    camera.updateProjectionMatrix();
    schedule();
  };

  let ro = null;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(handleResize);
    ro.observe(box);
  }

  const handleContextLost = (e) => {
    e.preventDefault();
    if (!dead) onFallback?.();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost, false);

  const handleVisibility = () => {
    if (!dead && !document.hidden) schedule();
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibility);
  }

  schedule();

  return {
    setFill(nextFill, isDrag = false) {
      const clamped = Math.max(0, Math.min(1, nextFill));
      if (Math.abs(clamped - targetFill) > 0.002 && !isReducedMotion()) {
        sloshEnergy = Math.min(1, sloshEnergy + 0.55);
      }
      targetFill = clamped;
      dragging = Boolean(isDrag);
      schedule();
    },
    dispose() {
      dead = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (ro) ro.disconnect();
      canvas.removeEventListener("webglcontextlost", handleContextLost, false);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
      tumblerGeo.dispose();
      steelMat.dispose();
      waterWallObj.geo.dispose();
      waterWallMat.dispose();
      waterTopObj.geo.dispose();
      waterTopMat.dispose();
      meniscusGeo.dispose();
      meniscusMat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
    }
  };
}

export function WaterGlass3D({
  ml = 0,
  goalMl = DEFAULT_WATER_GOAL_ML,
  onChangeMl
}) {
  const safeGoal =
    typeof goalMl === "number" && Number.isFinite(goalMl) && goalMl > 0
      ? Math.min(MAX_WATER_ML, Math.round(goalMl))
      : DEFAULT_WATER_GOAL_ML;
  const maxMl = computeGlassMaxMl(ml, safeGoal);
  const clampedMl =
    typeof ml === "number" && Number.isFinite(ml) && ml > 0
      ? Math.min(maxMl, Math.round(ml))
      : 0;

  const [ready3D, setReady3D] = useState(false);
  const [fallback, setFallback] = useState(
    () => isSaveDataEnabled() || !hasWebGLSupport()
  );
  const [dragState, setDragState] = useState(null);

  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const glCtrlRef = useRef(null);
  const pointerIdRef = useRef(null);
  const lastEmittedRef = useRef(clampedMl);
  const dragMaxRef = useRef(maxMl);

  const steelGradId = useId();
  const clipId = useId();

  lastEmittedRef.current = dragState ? dragState.ml : clampedMl;

  const visualFill = dragState
    ? dragState.fillRatio
    : computeFillRatio(clampedMl, maxMl);

  const displayedMl = dragState ? dragState.ml : clampedMl;

  useEffect(() => {
    if (fallback || !canvasRef.current) return undefined;
    let cancelled = false;

    const ctrl = mountWaterGlass3D(canvasRef.current, {
      initialFill: visualFill,
      onReady: () => {
        if (!cancelled) setReady3D(true);
      },
      onFallback: () => {
        if (!cancelled) {
          setReady3D(false);
          setFallback(true);
        }
      }
    });
    glCtrlRef.current = ctrl;

    return () => {
      cancelled = true;
      ctrl.dispose();
      glCtrlRef.current = null;
      setReady3D(false);
    };
  }, [fallback]);

  useEffect(() => {
    glCtrlRef.current?.setFill(visualFill, Boolean(dragState));
  }, [visualFill, dragState]);

  const emitWaterChange = (nextMl) => {
    const safeNext = Math.max(0, Math.min(MAX_WATER_ML, Math.round(nextMl)));
    if (safeNext === lastEmittedRef.current) return;
    lastEmittedRef.current = safeNext;
    triggerStepVibration();
    onChangeMl?.(safeNext);
  };

  const applyDragAtY = (clientY) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const res = clientYToWaterMl(clientY, rect, dragMaxRef.current);
    setDragState({ fillRatio: res.fillRatio, ml: res.snappedMl });
    emitWaterChange(res.snappedMl);
  };

  const handlePointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    pointerIdRef.current = e.pointerId;
    dragMaxRef.current = maxMl;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture
    }
    applyDragAtY(e.clientY);
  };

  const handlePointerMove = (e) => {
    if (pointerIdRef.current === null || e.pointerId !== pointerIdRef.current) return;
    applyDragAtY(e.clientY);
  };

  const handlePointerEnd = (e) => {
    if (pointerIdRef.current === null || e.pointerId !== pointerIdRef.current) return;
    pointerIdRef.current = null;
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // Ignore
    }
    setDragState(null);
  };

  const handleStep = (deltaSteps) => {
    const nextMl = stepWaterMl(clampedMl, deltaSteps, MAX_WATER_ML, WATER_STEP_ML);
    emitWaterChange(nextMl);
  };

  const handleSliderChange = (e) => {
    const raw = Number(e.target.value);
    const nextMl = snapWaterMl(raw, maxMl, WATER_STEP_ML);
    emitWaterChange(nextMl);
  };

  const spokenValue = formatSpokenWaterValue(displayedMl, safeGoal);
  const sliderPct = maxMl > 0 ? Math.min(100, Math.max(0, (displayedMl / maxMl) * 100)) : 0;
  const svgWaterY = 178 - visualFill * 140;

  return (
    <div className="pc-water-glass">
      <div className="pc-water-glass-readout">
        <span className="pc-water-glass-value">
          {formatWaterOfGoal(displayedMl, safeGoal)}
        </span>
      </div>

      <div
        ref={stageRef}
        className={`pc-water-glass-stage ${dragState ? "pc-water-glass-stage--dragging" : ""}`.trim()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        aria-hidden="true"
      >
        <div
          className={`pc-water-glass-fallback ${ready3D && !fallback ? "pc-water-glass-fallback--hidden" : ""}`.trim()}
        >
          <svg
            className="pc-water-glass-fallback-svg"
            viewBox="0 0 180 208"
            width="176"
            height="204"
            focusable="false"
          >
            <defs>
              <linearGradient id={steelGradId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#AEB6B9" />
                <stop offset="28%" stopColor="#E4E8E9" />
                <stop offset="62%" stopColor="#C9CED1" />
                <stop offset="100%" stopColor="#8E9893" />
              </linearGradient>
              <clipPath id={clipId}>
                <path d="M37 32 L143 32 L129 178 L51 178 Z" />
              </clipPath>
            </defs>

            <ellipse cx="94" cy="190" rx="52" ry="9" fill="#17201C" fillOpacity="0.14" />

            <path
              d="M31 28 L149 28 L134 180 Q133 188 124 188 L56 188 Q47 188 46 180 Z"
              fill={`url(#${steelGradId})`}
              stroke="#5A655F"
              strokeWidth="2"
              strokeLinejoin="round"
            />

            <path
              d="M38 33 L142 33 L128 177 L52 177 Z"
              fill="#FFFFFF"
              fillOpacity="0.54"
            />

            {visualFill > 0.004 && (
              <g clipPath={`url(#${clipId})`}>
                <g
                  className="pc-water-line-fill"
                  style={{ transform: `translateY(${svgWaterY.toFixed(1)}px)` }}
                >
                  <path
                    d="M20 4 Q55 -4 90 4 T160 4 L160 190 L20 190 Z"
                    fill="#8E9893"
                    fillOpacity="0.6"
                  />
                  <path
                    d="M20 4 Q55 -4 90 4 T160 4"
                    fill="none"
                    stroke="#17201C"
                    strokeOpacity="0.45"
                    strokeWidth="2"
                  />
                </g>
              </g>
            )}

            <ellipse
              cx="90"
              cy="28"
              rx="59"
              ry="10"
              fill="none"
              stroke="#17201C"
              strokeWidth="2.2"
            />
          </svg>
        </div>

        {!fallback && (
          <canvas
            ref={canvasRef}
            className="pc-water-glass-canvas"
          />
        )}
      </div>

      <div className="pc-water-glass-controls">
        <button
          type="button"
          className="pc-water-step-btn"
          aria-label="Remove 250 ml of water"
          disabled={clampedMl <= 0}
          onClick={() => handleStep(-1)}
        >
          <span aria-hidden="true">−</span>
        </button>

        <div className="pc-water-slider-wrap">
          <input
            type="range"
            className="pc-water-slider"
            min={0}
            max={maxMl}
            step={WATER_STEP_ML}
            value={displayedMl}
            aria-label="Water today"
            aria-valuetext={spokenValue}
            style={{ "--pc-water-pct": `${sliderPct}%` }}
            onChange={handleSliderChange}
          />
        </div>

        <button
          type="button"
          className="pc-water-step-btn"
          aria-label="Add 250 ml of water"
          disabled={clampedMl >= MAX_WATER_ML}
          onClick={() => handleStep(1)}
        >
          <span aria-hidden="true">+</span>
        </button>
      </div>
    </div>
  );
}

export default WaterGlass3D;
