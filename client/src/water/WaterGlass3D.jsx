import React, { useEffect, useId, useRef, useState } from "react";
import {
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  FrontSide,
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
  TorusGeometry,
  Vector2,
  WebGLRenderer
} from "three";
import {
  DEFAULT_WATER_GOAL_ML,
  formatWaterOfGoal,
  MAX_WATER_ML
} from "../lib/water.js";
import {
  buildQuarterLitreMarks,
  clientYToWaterMl,
  computeFillRatio,
  computeGlassMaxMl,
  computeTumblerLiquidDimensions,
  formatSpokenWaterValue,
  getTumblerInnerRadiusAtY,
  snapWaterMl,
  stepWaterMl,
  TUMBLER_LIQUID_MAX_Y,
  TUMBLER_LIQUID_MIN_Y,
  WATER_GLASS_COLORS,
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
    const gr = ctx.createRadialGradient(64, 64, 10, 64, 64, 58);
    gr.addColorStop(0, "rgba(24, 54, 78, 0.24)");
    gr.addColorStop(0.45, "rgba(56, 138, 196, 0.14)");
    gr.addColorStop(0.75, "rgba(24, 54, 78, 0.05)");
    gr.addColorStop(1, "rgba(24, 54, 78, 0)");
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function makeWaterColumnTexture() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext("2d");
  if (ctx) {
    const gr = ctx.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, "#6ECBFF");
    gr.addColorStop(0.28, "#44B2F2");
    gr.addColorStop(0.75, "#2B96DF");
    gr.addColorStop(1, "#1D7DC4");
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 64, 256);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function makeGlassSheenTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 256, 256);
    // Subtle vertical studio softbox streaks + crisp side glass refraction tint
    const edgeGr = ctx.createLinearGradient(0, 0, 256, 0);
    edgeGr.addColorStop(0, "rgba(88, 132, 160, 0.34)");
    edgeGr.addColorStop(0.08, "rgba(180, 218, 240, 0.14)");
    edgeGr.addColorStop(0.24, "rgba(255, 255, 255, 0.42)");
    edgeGr.addColorStop(0.32, "rgba(255, 255, 255, 0.04)");
    edgeGr.addColorStop(0.5, "rgba(255, 255, 255, 0.0)");
    edgeGr.addColorStop(0.76, "rgba(255, 255, 255, 0.03)");
    edgeGr.addColorStop(0.84, "rgba(255, 255, 255, 0.24)");
    edgeGr.addColorStop(0.93, "rgba(180, 218, 240, 0.12)");
    edgeGr.addColorStop(1, "rgba(88, 132, 160, 0.34)");
    ctx.fillStyle = edgeGr;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function makeQuarterMarksTexture(maxMl) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 512, 512);
    const marks = buildQuarterLitreMarks(maxMl, WATER_STEP_ML);
    const centerX = 256;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.lineCap = "round";

    for (const mark of marks) {
      const y = Math.round(512 - mark.fillRatio * 476 - 18);
      const tickLen = mark.isLitre ? 58 : mark.isHalfLitre ? 42 : 26;
      const xStart = centerX - Math.round(tickLen * 0.5);
      const xEnd = centerX + Math.round(tickLen * 0.5);

      // Subtle white etched halo so ticks read cleanly over bright blue water and white studio
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = mark.isLitre ? 5.5 : 4;
      ctx.beginPath();
      ctx.moveTo(xStart, y);
      ctx.lineTo(xEnd, y);
      ctx.stroke();

      ctx.strokeStyle = mark.isLitre
        ? "rgba(33, 62, 82, 0.92)"
        : "rgba(47, 78, 99, 0.72)";
      ctx.lineWidth = mark.isLitre ? 3.2 : 2.2;
      ctx.beginPath();
      ctx.moveTo(xStart, y);
      ctx.lineTo(xEnd, y);
      ctx.stroke();

      if (mark.label) {
        const fontSize = mark.isLitre ? 25 : 21;
        ctx.font = `${mark.isLitre ? 700 : 600} ${fontSize}px system-ui, -apple-system, sans-serif`;
        const lx = xEnd + 10;
        ctx.lineWidth = 5;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
        ctx.strokeText(mark.label, lx, y + 1);
        ctx.fillStyle = mark.isLitre ? "#1E3A4D" : "#34566D";
        ctx.fillText(mark.label, lx, y + 1);
      }
    }
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createStudioScene() {
  const sc = new Scene();
  // Bright airy white studio box so clear glass never looks dark or muddy
  sc.add(
    new Mesh(
      new BoxGeometry(30, 16, 30),
      new MeshBasicMaterial({ color: 0xf4f7f9, side: BackSide })
    )
  );
  const addPanel = (w, h, x, y, z, rx, ry, r, g, b) => {
    const m = new Mesh(
      new PlaneGeometry(w, h),
      new MeshBasicMaterial({
        color: new Color(r, g, b),
        side: DoubleSide
      })
    );
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    sc.add(m);
  };
  // Soft white & pale-sky studio softboxes for crisp clear-glass highlights
  addPanel(10, 4, -5.5, 7.6, -6, Math.PI / 2, 0, 2.2, 2.28, 2.38);
  addPanel(8, 5, 6.5, 6.5, -2, Math.PI / 2, -0.25, 1.9, 2.0, 2.15);
  addPanel(18, 6, 0, 2.5, -14, 0, 0, 1.45, 1.55, 1.65);
  addPanel(5, 10, -14, 2.5, 3, 0, Math.PI / 2, 2.0, 2.1, 2.2);
  addPanel(5, 10, 14, 2.5, 3, 0, -Math.PI / 2, 1.45, 1.62, 1.78);
  const floor = new Mesh(
    new PlaneGeometry(30, 30),
    new MeshBasicMaterial({ color: 0xf8fafc })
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

function createWaterSurfaceGeometry(rings = 12, seg = 40) {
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
    const edgeFade = 1 - t ** 3 * 0.55;
    for (let j = 0; j < seg; j += 1) {
      const a = (j / seg) * Math.PI * 2;
      const x = Math.cos(a) * q;
      const z = Math.sin(a) * q;
      const slowSwell =
        Math.sin(x * 3.8 + phase * 1.65) * 0.6 +
        Math.cos(z * 3.1 - phase * 1.2) * 0.35;
      const ripple = Math.sin(q * 9.5 - phase * 2.15) * 0.45 * (1 - t * 0.4);
      const wave = waveAmp > 0 ? edgeFade * waveAmp * (slowSwell + ripple) : 0;
      arr[ptr] = x;
      arr[ptr + 1] = yBase + wave;
      arr[ptr + 2] = z;
      ptr += 3;
    }
  }

  attr.needsUpdate = true;
  geo.computeVertexNormals();
}

function createWaterWallGeometry(seg = 40) {
  const positions = new Float32Array((seg + 1) * 2 * 3);
  const uvs = new Float32Array((seg + 1) * 2 * 2);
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
  geo.setAttribute("uv", new BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return { geo, seg };
}

function updateWaterWallGeometry(wallObj, dims, phase = 0, waveAmp = 0) {
  const { geo, seg } = wallObj;
  const posAttr = geo.getAttribute("position");
  const uvAttr = geo.getAttribute("uv");
  const arr = posAttr.array;
  const uvArr = uvAttr.array;
  let ptr = 0;
  let uptr = 0;
  for (let j = 0; j <= seg; j += 1) {
    const u = j / seg;
    const a = u * Math.PI * 2;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const topX = cos * dims.topRadius;
    const topZ = sin * dims.topRadius;
    const edgeWave =
      waveAmp > 0
        ? waveAmp *
          0.45 *
          (Math.sin(topX * 3.8 + phase * 1.65) * 0.6 +
            Math.cos(topZ * 3.1 - phase * 1.2) * 0.35 +
            Math.sin(dims.topRadius * 9.5 - phase * 2.15) * 0.27)
        : 0;

    arr[ptr] = topX;
    arr[ptr + 1] = dims.surfaceY + edgeWave;
    arr[ptr + 2] = topZ;
    ptr += 3;
    arr[ptr] = cos * dims.bottomRadius;
    arr[ptr + 1] = dims.bottomY;
    arr[ptr + 2] = sin * dims.bottomRadius;
    ptr += 3;

    uvArr[uptr] = u;
    uvArr[uptr + 1] = 1;
    uptr += 2;
    uvArr[uptr] = u;
    uvArr[uptr + 1] = 0;
    uptr += 2;
  }
  posAttr.needsUpdate = true;
  uvAttr.needsUpdate = true;
  geo.computeVertexNormals();
}

function mountWaterGlass3D(
  canvas,
  { initialFill = 0, initialMaxMl = DEFAULT_WATER_GOAL_ML, onReady, onFallback } = {}
) {
  let dead = false;
  let rafId = 0;

  let targetFill = Math.max(0, Math.min(1, initialFill));
  let currentFill = targetFill;
  let currentMaxMl = initialMaxMl;
  let sloshAmount = 0;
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
    return { setFill() {}, setMaxMl() {}, dispose() {} };
  }

  renderer.setPixelRatio(dpr);
  renderer.setSize(init.w, init.h, false);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.06;

  const scene = new Scene();

  // Bright studio environment for clear drinking glass reflections
  const pmrem = new PMREMGenerator(renderer);
  const studio = createStudioScene();
  const envTarget = pmrem.fromScene(studio, 0.03);
  scene.environment = envTarget.texture;
  disposeStudioScene(studio);
  pmrem.dispose();

  const keyLight = new DirectionalLight(0xffffff, 1.85);
  keyLight.position.set(-3.5, 6.5, 5.5);
  scene.add(keyLight);

  const fillLight = new DirectionalLight(0xd9efff, 0.9);
  fillLight.position.set(4.5, 3.0, 4.0);
  scene.add(fillLight);

  const hemiLight = new HemisphereLight(0xffffff, 0xe3eff7, 0.92);
  scene.add(hemiLight);

  const root = new Group();
  scene.add(root);

  // Soft cool contact shadow under the clear glass base
  const shadowGeo = new PlaneGeometry(1.65, 1.65);
  const shadowTex = makeGlassShadowTexture();
  const shadowMat = new MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false
  });
  const shadowMesh = new Mesh(shadowGeo, shadowMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.set(0.03, -0.01, -0.02);
  shadowMesh.renderOrder = -2;
  root.add(shadowMesh);

  // Glass outer profile (flared clear drinking glass)
  const outerProfile = [
    [0.37, 0],
    [0.42, 0.04],
    [0.56, 1.24]
  ].map((p) => new Vector2(p[0], p[1]));

  // Thick solid glass base slab with gentle sky tint
  const baseSlabGeo = new CylinderGeometry(0.415, 0.405, 0.095, 44);
  const baseSlabMat = new MeshPhysicalMaterial({
    color: 0xd9eefb,
    roughness: 0.08,
    metalness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    envMapIntensity: 1.25
  });
  const baseSlabMesh = new Mesh(baseSlabGeo, baseSlabMat);
  baseSlabMesh.position.y = 0.048;
  baseSlabMesh.renderOrder = 0;
  root.add(baseSlabMesh);

  // Subtle base refraction ring so the glass clearly rests on white background
  const baseEdgeGeo = new RingGeometry(0.36, 0.41, 44);
  const baseEdgeMat = new MeshBasicMaterial({
    color: 0x8bb6d0,
    transparent: true,
    opacity: 0.42,
    side: DoubleSide,
    depthWrite: false
  });
  const baseEdgeMesh = new Mesh(baseEdgeGeo, baseEdgeMat);
  baseEdgeMesh.rotation.x = -Math.PI / 2;
  baseEdgeMesh.position.y = 0.008;
  baseEdgeMesh.renderOrder = 0;
  root.add(baseEdgeMesh);

  // Back clear glass wall (renders behind water)
  const backGlassGeo = new LatheGeometry(outerProfile, 44);
  const backGlassMat = new MeshPhysicalMaterial({
    color: WATER_GLASS_COLORS.glassTintHex,
    roughness: 0.06,
    metalness: 0.04,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    transparent: true,
    opacity: 0.24,
    side: BackSide,
    depthWrite: false,
    envMapIntensity: 1.15
  });
  const backGlassMesh = new Mesh(backGlassGeo, backGlassMat);
  backGlassMesh.renderOrder = 0;
  root.add(backGlassMesh);

  // Water bottom disc (gives bright blue depth at low fill levels)
  const waterBottomGeo = new CircleGeometry(1, 40);
  const waterBottomMat = new MeshBasicMaterial({
    color: WATER_GLASS_COLORS.waterBottomHex,
    transparent: true,
    opacity: 0.78,
    side: DoubleSide,
    depthWrite: false
  });
  const waterBottomMesh = new Mesh(waterBottomGeo, waterBottomMat);
  waterBottomMesh.rotation.x = -Math.PI / 2;
  waterBottomMesh.renderOrder = 1;
  root.add(waterBottomMesh);

  // Bright blue-tinted water column wall with vertical gradient
  const waterWallObj = createWaterWallGeometry(40);
  const waterWallTex = makeWaterColumnTexture();
  const waterWallMat = new MeshPhysicalMaterial({
    map: waterWallTex,
    color: 0xffffff,
    emissive: new Color(0x166ba6),
    emissiveIntensity: 0.2,
    roughness: 0.08,
    metalness: 0.02,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
    transparent: true,
    opacity: 0.84,
    side: FrontSide,
    depthWrite: false,
    envMapIntensity: 0.85
  });
  const waterWallMesh = new Mesh(waterWallObj.geo, waterWallMat);
  waterWallMesh.renderOrder = 2;
  root.add(waterWallMesh);

  // Luminous cyan-blue water top surface with slow gentle wave
  const waterTopObj = createWaterSurfaceGeometry(12, 40);
  const waterTopMat = new MeshPhysicalMaterial({
    color: WATER_GLASS_COLORS.waterTopHex,
    emissive: new Color(0x1e7ab8),
    emissiveIntensity: 0.24,
    roughness: 0.06,
    metalness: 0.04,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    transparent: true,
    opacity: 0.9,
    side: DoubleSide,
    depthWrite: false,
    envMapIntensity: 1.25
  });
  const waterTopMesh = new Mesh(waterTopObj.geo, waterTopMat);
  waterTopMesh.renderOrder = 3;
  root.add(waterTopMesh);

  // Crisp bright meniscus ring hugging the water surface edge
  const meniscusGeo = new RingGeometry(0.92, 1.0, 44);
  const meniscusMat = new MeshBasicMaterial({
    color: WATER_GLASS_COLORS.meniscusHex,
    transparent: true,
    opacity: 0.94,
    side: DoubleSide,
    depthWrite: false
  });
  const meniscusMesh = new Mesh(meniscusGeo, meniscusMat);
  meniscusMesh.rotation.x = -Math.PI / 2;
  meniscusMesh.renderOrder = 4;
  root.add(meniscusMesh);

  // Front clear glass wall with soft studio sheen & edge tint (NEVER hides water!)
  const frontGlassGeo = new LatheGeometry(outerProfile, 44);
  const glassSheenTex = makeGlassSheenTexture();
  const frontGlassMat = new MeshPhysicalMaterial({
    map: glassSheenTex,
    color: 0xffffff,
    roughness: 0.04,
    metalness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    transparent: true,
    opacity: 0.42,
    side: FrontSide,
    depthWrite: false,
    envMapIntensity: 1.35
  });
  const frontGlassMesh = new Mesh(frontGlassGeo, frontGlassMat);
  frontGlassMesh.renderOrder = 5;
  root.add(frontGlassMesh);

  // Crisp top drinking glass rim (outer lip + subtle dark edge accent for white background)
  const rimGeo = new TorusGeometry(0.562, 0.018, 12, 48);
  const rimMat = new MeshPhysicalMaterial({
    color: WATER_GLASS_COLORS.glassRimHex,
    roughness: 0.1,
    metalness: 0.12,
    clearcoat: 1,
    transparent: true,
    opacity: 0.85,
    envMapIntensity: 1.2
  });
  const rimMesh = new Mesh(rimGeo, rimMat);
  rimMesh.rotation.x = Math.PI / 2;
  rimMesh.position.y = 1.242;
  rimMesh.renderOrder = 6;
  root.add(rimMesh);

  const rimOutlineGeo = new TorusGeometry(0.575, 0.006, 8, 48);
  const rimOutlineMat = new MeshBasicMaterial({
    color: 0x587a90,
    transparent: true,
    opacity: 0.48
  });
  const rimOutlineMesh = new Mesh(rimOutlineGeo, rimOutlineMat);
  rimOutlineMesh.rotation.x = Math.PI / 2;
  rimOutlineMesh.position.y = 1.244;
  rimOutlineMesh.renderOrder = 6;
  root.add(rimOutlineMesh);

  // Curved front arc for quarter-litre etched graduation marks aligned 1:1 to liquid height
  const markBottomR = getTumblerInnerRadiusAtY(TUMBLER_LIQUID_MIN_Y) + 0.048;
  const markTopR = getTumblerInnerRadiusAtY(TUMBLER_LIQUID_MAX_Y) + 0.048;
  const markHeight = TUMBLER_LIQUID_MAX_Y - TUMBLER_LIQUID_MIN_Y;
  const markArcAngle = Math.PI * 0.62;
  const marksGeo = new CylinderGeometry(
    markTopR,
    markBottomR,
    markHeight,
    28,
    1,
    true,
    -markArcAngle * 0.5,
    markArcAngle
  );
  // Flip V range padding slightly so marks match exact tick heights without edge clipping
  const markPad = 18 / 512;
  const markUv = marksGeo.getAttribute("uv");
  for (let i = 0; i < markUv.count; i += 1) {
    const v = markUv.getY(i);
    markUv.setY(i, markPad + v * (1 - markPad * 2));
  }
  markUv.needsUpdate = true;

  let marksTex = makeQuarterMarksTexture(currentMaxMl);
  const marksMat = new MeshBasicMaterial({
    map: marksTex,
    transparent: true,
    opacity: 0.96,
    side: FrontSide,
    depthWrite: false
  });
  const marksMesh = new Mesh(marksGeo, marksMat);
  marksMesh.position.y = (TUMBLER_LIQUID_MIN_Y + TUMBLER_LIQUID_MAX_Y) * 0.5;
  marksMesh.renderOrder = 7;
  root.add(marksMesh);

  // Studio 3/4 camera: shows full clear column, every 0.25 L mark, AND slow top wave clearly
  const camera = new PerspectiveCamera(30, init.w / init.h, 0.1, 40);
  camera.position.set(0, 1.92, 3.85);
  camera.lookAt(0, 0.6, 0);

  let firstRendered = false;
  let lastTime = performance.now();

  const applyWaterPose = (fill, timeS, waveAmp) => {
    const dims = computeTumblerLiquidDimensions(fill);
    waterBottomMesh.visible = dims.visible;
    waterWallMesh.visible = dims.visible;
    waterTopMesh.visible = dims.visible;
    meniscusMesh.visible = dims.visible;
    if (!dims.visible) return;

    waterBottomMesh.position.y = dims.bottomY + 0.002;
    waterBottomMesh.scale.set(dims.bottomRadius, dims.bottomRadius, 1);

    updateWaterWallGeometry(waterWallObj, dims, timeS, waveAmp);
    updateWaterSurfaceGeometry(
      waterTopObj,
      dims.topRadius,
      dims.surfaceY,
      timeS,
      waveAmp
    );
    const tiltX = waveAmp > 0 ? Math.sin(timeS * 1.4) * waveAmp * 0.35 : 0;
    const tiltZ = waveAmp > 0 ? Math.cos(timeS * 1.65) * waveAmp * 0.3 : 0;
    meniscusMesh.position.y = dims.surfaceY + 0.006;
    meniscusMesh.rotation.set(-Math.PI / 2 + tiltX, tiltZ, 0);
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
      sloshAmount = 0;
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
      sloshAmount = Math.min(1, sloshAmount + Math.abs(diff) * 4.5);
    } else {
      currentFill = targetFill;
    }

    sloshAmount = Math.max(0, sloshAmount - dt * 0.9);
    const ambientAmp = currentFill > 0.004 ? 0.022 : 0;
    const waveAmp = ambientAmp + sloshAmount * 0.032;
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
      (currentFill > 0.004 || Math.abs(targetFill - currentFill) > 0.0005 || sloshAmount > 0.01)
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
        sloshAmount = Math.min(1, sloshAmount + 0.58);
      }
      targetFill = clamped;
      dragging = Boolean(isDrag);
      schedule();
    },
    setMaxMl(nextMaxMl) {
      if (nextMaxMl === currentMaxMl || !Number.isFinite(nextMaxMl) || nextMaxMl <= 0) return;
      currentMaxMl = nextMaxMl;
      const oldTex = marksTex;
      marksTex = makeQuarterMarksTexture(currentMaxMl);
      marksMat.map = marksTex;
      marksMat.needsUpdate = true;
      oldTex.dispose();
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
      baseSlabGeo.dispose();
      baseSlabMat.dispose();
      baseEdgeGeo.dispose();
      baseEdgeMat.dispose();
      backGlassGeo.dispose();
      backGlassMat.dispose();
      frontGlassGeo.dispose();
      frontGlassMat.dispose();
      glassSheenTex.dispose();
      rimGeo.dispose();
      rimMat.dispose();
      rimOutlineGeo.dispose();
      rimOutlineMat.dispose();
      marksGeo.dispose();
      marksMat.dispose();
      marksTex.dispose();
      waterBottomGeo.dispose();
      waterBottomMat.dispose();
      waterWallObj.geo.dispose();
      waterWallMat.dispose();
      waterWallTex.dispose();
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

  const glassGradId = useId();
  const waterGradId = useId();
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
      initialMaxMl: maxMl,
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

  useEffect(() => {
    glCtrlRef.current?.setMaxMl(maxMl);
  }, [maxMl]);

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
  const svgBottomY = 172;
  const svgSpanH = 132;
  const svgWaterY = svgBottomY - visualFill * svgSpanH;
  const quarterMarks = buildQuarterLitreMarks(maxMl, WATER_STEP_ML);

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
              <linearGradient id={glassGradId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#CBE5F6" stopOpacity="0.6" />
                <stop offset="18%" stopColor="#FFFFFF" stopOpacity="0.92" />
                <stop offset="76%" stopColor="#F2F8FC" stopOpacity="0.68" />
                <stop offset="100%" stopColor="#C1DFF2" stopOpacity="0.62" />
              </linearGradient>
              <linearGradient id={waterGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={WATER_GLASS_COLORS.waterBrightCss} />
                <stop offset="55%" stopColor={WATER_GLASS_COLORS.waterMidCss} />
                <stop offset="100%" stopColor={WATER_GLASS_COLORS.waterBottomCss} />
              </linearGradient>
              <clipPath id={clipId}>
                <path d="M36 30 L144 30 L129 172 L51 172 Z" />
              </clipPath>
            </defs>

            {/* Soft cool contact shadow */}
            <ellipse cx="92" cy="191" rx="52" ry="9" fill="#2A5876" fillOpacity="0.14" />

            {/* Clear drinking glass body */}
            <path
              d="M32 28 L148 28 L133 178 Q132 187 123 187 L57 187 Q48 187 47 178 Z"
              fill={`url(#${glassGradId})`}
              stroke={WATER_GLASS_COLORS.glassEdgeCss}
              strokeWidth="2"
              strokeLinejoin="round"
            />

            {/* Thick clear base slab */}
            <path
              d="M50 172 L130 172 L129 179 Q128 184 121 184 L59 184 Q52 184 51 179 Z"
              fill="#BFE0F4"
              fillOpacity="0.52"
            />

            {/* Bright blue-tinted water fill with animated slow wave */}
            {visualFill > 0.004 && (
              <g clipPath={`url(#${clipId})`}>
                <g
                  className="pc-water-line-fill"
                  style={{ transform: `translateY(${svgWaterY.toFixed(1)}px)` }}
                >
                  <g className="pc-water-glass-wave-path">
                    <path
                      d="M0 4 Q28 -3 56 4 T112 4 T168 4 T224 4 L224 190 L0 190 Z"
                      fill={`url(#${waterGradId})`}
                      fillOpacity="0.88"
                    />
                    <path
                      d="M0 4 Q28 -3 56 4 T112 4 T168 4 T224 4"
                      fill="none"
                      stroke={WATER_GLASS_COLORS.meniscusCss}
                      strokeWidth="2.8"
                    />
                    <path
                      d="M0 6.5 Q28 -0.5 56 6.5 T112 6.5 T168 6.5 T224 6.5"
                      fill="none"
                      stroke={WATER_GLASS_COLORS.waterTopCss}
                      strokeOpacity="0.8"
                      strokeWidth="1.8"
                    />
                  </g>
                </g>
              </g>
            )}

            {/* Vertical glossy glass reflection streak */}
            <path
              d="M46 42 L57 166"
              stroke="#FFFFFF"
              strokeOpacity="0.8"
              strokeWidth="4.5"
              strokeLinecap="round"
            />
            <path
              d="M132 42 L121 166"
              stroke="#FFFFFF"
              strokeOpacity="0.45"
              strokeWidth="2.2"
              strokeLinecap="round"
            />

            {/* Etched quarter-litre graduation marks */}
            {quarterMarks.map((mark) => {
              const y = svgBottomY - mark.fillRatio * svgSpanH;
              const t = (svgBottomY - y) / (svgBottomY - 30);
              const rightWallX = 129 + t * (144 - 129);
              const tickLen = mark.isLitre ? 18 : mark.isHalfLitre ? 13 : 8;
              const x1 = rightWallX - tickLen - 6;
              const x2 = rightWallX - 6;
              return (
                <g key={mark.ml}>
                  <line
                    x1={x1}
                    y1={y}
                    x2={x2}
                    y2={y}
                    stroke="#FFFFFF"
                    strokeOpacity="0.85"
                    strokeWidth={mark.isLitre ? "3.2" : "2.4"}
                    strokeLinecap="round"
                  />
                  <line
                    x1={x1}
                    y1={y}
                    x2={x2}
                    y2={y}
                    stroke={WATER_GLASS_COLORS.markCss}
                    strokeOpacity={mark.isLitre ? "0.92" : "0.7"}
                    strokeWidth={mark.isLitre ? "1.8" : "1.3"}
                    strokeLinecap="round"
                  />
                  {mark.label && (
                    <text
                      x={rightWallX + 8}
                      y={y + 3.5}
                      fontSize={mark.isLitre ? "10" : "9"}
                      fontWeight={mark.isLitre ? "700" : "600"}
                      fill={WATER_GLASS_COLORS.markCss}
                    >
                      {mark.label}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Crisp clear glass top rim */}
            <ellipse
              cx="90"
              cy="28"
              rx="58"
              ry="9.5"
              fill="#FFFFFF"
              fillOpacity="0.34"
              stroke={WATER_GLASS_COLORS.glassEdgeCss}
              strokeWidth="2.1"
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
