import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShadowMaterial,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  WebGLRenderer
} from "three";
import { buildBreadStackSlices, computeBreadStackFrame } from "./breadStackConfig.js";

function makeRng(initialSeed = 7) {
  let s = initialSeed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function makeFlatbreadTexture(style, seed = 7) {
  const rnd = makeRng(seed);
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d");
  ctx.fillStyle = style.base;
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 140; i += 1) {
    const r = 4 + rnd() * 18;
    const x = rnd() * 256;
    const y = rnd() * 256;
    const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, rnd() > 0.5 ? style.light : style.mid);
    gr.addColorStop(1, "rgba(210,165,100,0)");
    ctx.fillStyle = gr;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  for (let i = 0; i < style.spotCount; i += 1) {
    const a = rnd() * Math.PI * 2;
    const q = rnd() * 108;
    const r = 2.6 + rnd() * 8.4;
    ctx.save();
    ctx.translate(128 + Math.cos(a) * q, 128 + Math.sin(a) * q);
    ctx.rotate(rnd() * Math.PI);
    ctx.scale(1, 0.52 + rnd() * 0.42);
    const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.45);
    gr.addColorStop(0, style.spot);
    gr.addColorStop(0.55, style.spotSoft);
    gr.addColorStop(1, "rgba(180,120,60,0)");
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Organic wavy disc matching docs/storyboard/tray/t-tower.webp
function createWavyDiscGeometry(radius = 1.0, rings = 10, seg = 38, seedOffset = 0, puffHeight = 0) {
  const pos = [];
  const uv = [];
  const idx = [];
  const ph = seedOffset * 1.7 + 0.5;

  for (let k = 0; k <= rings; k += 1) {
    const t = k / rings;
    for (let j = 0; j <= seg; j += 1) {
      const a = (j / seg) * Math.PI * 2;
      const q = t * radius * (1 + 0.032 * Math.sin(a * 3 + ph) + 0.02 * Math.sin(a * 7 + ph));
      const x = Math.cos(a) * q;
      const z = Math.sin(a) * q;
      let y =
        0.048 * Math.sin(x * 2.9 + ph) * Math.cos(z * 2.5 + ph * 0.6) +
        0.055 * t ** 2.4 * Math.sin(a * 4 + ph);
      if (puffHeight > 0) {
        y += puffHeight * Math.sqrt(Math.max(0, 1 - t * t));
      }
      pos.push(x, y, z);
      uv.push(0.5 + x / radius / 2.08, 0.5 + z / radius / 2.08);
    }
  }

  for (let k = 0; k < rings; k += 1) {
    for (let j = 0; j < seg; j += 1) {
      const a = k * (seg + 1) + j;
      const b = a + 1;
      const c = a + seg + 1;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function createBreadSliceGeometry(size = 1.6) {
  const s = new Shape();
  const hw = size / 2;
  const hh = (size * 0.88) / 2;
  const r = 0.16;
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  const geo = new ExtrudeGeometry(s, {
    depth: 0.13,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 8
  });
  geo.center();
  return geo;
}

function buildStackScene(canvas, { count, breadName, width, height, dpr = 1, preserveDrawingBuffer = false }) {
  const frame = computeBreadStackFrame({ count, breadName, width, height, pixelRatio: dpr });
  const config = frame.config;

  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    preserveDrawingBuffer,
    powerPreference: "default"
  });
  renderer.setPixelRatio(frame.pixelRatio);
  renderer.setSize(frame.width, frame.height, false);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 0.96;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new Scene();
  const sun = new DirectionalLight(0xfff1d8, 2.05);
  sun.position.set(-3.2, 6.2, 4.0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(512, 512);
  Object.assign(sun.shadow.camera, { left: -3.2, right: 3.2, top: 3.8, bottom: -1.8 });
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0004;
  scene.add(sun);

  const hemi = new HemisphereLight(0xffffff, 0xcab282, 0.72);
  scene.add(hemi);

  const floorGeo = new PlaneGeometry(12, 12);
  const floorMat = new ShadowMaterial({ opacity: 0.16 });
  const floor = new Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.04;
  floor.receiveShadow = true;
  scene.add(floor);

  const group = new Group();
  const disposables = { geos: [], mats: [], texs: [] };

  const { style, slices } = config;
  const texCount = style.shape === "idli" ? 1 : 3;
  for (let t = 0; t < texCount; t += 1) {
    disposables.texs.push(makeFlatbreadTexture(style, 11 + t * 19));
  }

  let baseGeos = [];
  if (style.shape === "idli") {
    const geo = new SphereGeometry(style.radius, 22, 14);
    geo.scale(1, 0.34, 1);
    baseGeos = [geo];
  } else if (style.shape === "slice") {
    baseGeos = [createBreadSliceGeometry(1.62 * style.radius)];
  } else {
    baseGeos = [
      createWavyDiscGeometry(style.radius, 10, 38, 0, style.puff),
      createWavyDiscGeometry(style.radius, 10, 38, 1.4, style.puff),
      createWavyDiscGeometry(style.radius, 10, 38, 2.8, style.puff)
    ];
  }
  disposables.geos.push(...baseGeos);

  const mats = [0.92, 0.98, 1.04].map((tint, idx) => {
    const m = new MeshStandardMaterial({
      map: disposables.texs[idx % disposables.texs.length],
      color: style.shape === "idli"
        ? new Color(0xf6f2e7).multiplyScalar(tint)
        : new Color(tint, tint * 0.99, tint * 0.97),
      roughness: style.shape === "idli" ? 0.85 : style.kind === "puri" ? 0.56 : 0.88,
      metalness: 0,
      side: DoubleSide
    });
    disposables.mats.push(m);
    return m;
  });

  for (let i = 0; i < slices.length; i += 1) {
    const sl = slices[i];
    const geo = baseGeos[i % baseGeos.length];
    const mat = mats[i % mats.length];
    const mesh = new Mesh(geo, mat);
    mesh.position.set(sl.xOffset, sl.y + style.thickness * 0.5, sl.zOffset);
    mesh.rotation.set(
      style.shape === "slice" ? -Math.PI / 2 + sl.tiltX * 0.4 : sl.tiltX,
      style.shape === "slice" ? sl.tiltZ * 2.2 : sl.rotY,
      style.shape === "slice" ? sl.tiltZ : sl.tiltZ
    );
    if (style.ovalX !== 1) {
      mesh.scale.x = style.ovalX;
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  scene.add(group);

  // Frame camera using the exact shared computeBreadStackFrame() used by 2D fallback
  const camera = new PerspectiveCamera(frame.fov, frame.aspect, 0.1, 60);
  camera.position.set(frame.cameraPos.x, frame.cameraPos.y, frame.cameraPos.z);
  camera.lookAt(frame.lookAt.x, frame.lookAt.y, frame.lookAt.z);
  camera.updateProjectionMatrix();

  renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, camera);

  const applyFrame = (nextW, nextH, nextDpr) => {
    const nextFrame = computeBreadStackFrame({
      count,
      breadName,
      width: nextW,
      height: nextH,
      pixelRatio: nextDpr
    });
    renderer.setPixelRatio(nextFrame.pixelRatio);
    renderer.setSize(nextFrame.width, nextFrame.height, false);
    camera.fov = nextFrame.fov;
    camera.aspect = nextFrame.aspect;
    camera.position.set(nextFrame.cameraPos.x, nextFrame.cameraPos.y, nextFrame.cameraPos.z);
    camera.lookAt(nextFrame.lookAt.x, nextFrame.lookAt.y, nextFrame.lookAt.z);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  };

  const dispose = () => {
    floorGeo.dispose();
    floorMat.dispose();
    for (const g of disposables.geos) g.dispose();
    for (const m of disposables.mats) m.dispose();
    for (const t of disposables.texs) t.dispose();
    if (sun.shadow?.map) sun.shadow.map.dispose();
    renderer.dispose();
  };

  return { renderer, scene, camera, group, config, applyFrame, dispose };
}

/**
 * Mount an interactive 3D bread stack on a visible `<canvas>`.
 * Supports gentle horizontal drag rotation with spring-back.
 */
export function mountBreadStackController(
  canvas,
  { count = 1, breadName = "chapati", width = 342, height = 242, pixelRatio = null, onReady, onFallback } = {}
) {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width || canvas.clientWidth || width));
  const h = Math.max(1, Math.round(rect.height || canvas.clientHeight || height));
  const dpr = pixelRatio ?? (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);

  let stage;
  try {
    stage = buildStackScene(canvas, { count, breadName, width: w, height: h, dpr });
  } catch {
    onFallback?.("webgl_error");
    return { resize() {}, dispose() {} };
  }

  let dead = false;
  let rafId = 0;
  let ry = 0;
  let dragging = false;
  let pointerId = null;
  let lastX = 0;

  onReady?.();

  const renderFrame = () => {
    rafId = 0;
    if (dead) return;
    if (!dragging && Math.abs(ry) > 0.004) {
      ry *= 0.88;
      rafId = requestAnimationFrame(renderFrame);
    } else if (!dragging) {
      ry = 0;
    }
    stage.group.rotation.y = ry;
    stage.renderer.render(stage.scene, stage.camera);
  };

  const onPointerDown = (e) => {
    if (dead) return;
    dragging = true;
    pointerId = e.pointerId;
    lastX = e.clientX;
    canvas.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e) => {
    if (!dragging || e.pointerId !== pointerId || dead) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    ry += dx * 0.012;
    stage.group.rotation.y = ry;
    stage.renderer.render(stage.scene, stage.camera);
  };

  const onPointerUp = (e) => {
    if (e.pointerId !== pointerId) return;
    dragging = false;
    pointerId = null;
    if (!rafId && Math.abs(ry) > 0.004) {
      rafId = requestAnimationFrame(renderFrame);
    }
  };

  const onContextLost = (e) => {
    e.preventDefault();
    if (!dead) onFallback?.("context_lost");
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("webglcontextlost", onContextLost, false);

  return {
    resize(nextW, nextH, nextDpr) {
      if (dead) return;
      stage.applyFrame(nextW, nextH, nextDpr ?? (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1));
    },
    dispose() {
      dead = true;
      if (rafId) cancelAnimationFrame(rafId);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("webglcontextlost", onContextLost, false);
      stage.dispose();
    }
  };
}

/**
 * Render a real 3D bread stack offscreen and return a PNG data URL (transparent background).
 * Cleans up all WebGL resources immediately.
 */
export function renderBreadStackFrameToDataUrl({ count = 1, breadName = "chapati", width = 684, height = 484 } = {}) {
  if (typeof document === "undefined") return null;
  const offscreen = document.createElement("canvas");
  offscreen.width = Math.max(1, Math.round(width));
  offscreen.height = Math.max(1, Math.round(height));

  let stage = null;
  try {
    stage = buildStackScene(offscreen, {
      count,
      breadName,
      width,
      height,
      dpr: 1,
      preserveDrawingBuffer: true
    });
    if (stage.config.count === 0) return null;
    return offscreen.toDataURL("image/png");
  } catch {
    return null;
  } finally {
    stage?.dispose();
  }
}
