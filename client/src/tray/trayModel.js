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
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  InstancedMesh,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  Object3D,
  Path,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  RingGeometry,
  Scene,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  WebGLRenderer
} from "three";
import { BIG, GLASS_POS, WELLS, getBigCountedOffsets } from "./dishMapper.js";

// Deterministic PRNG matching storyboard tray-model.js
function makeRng(initialSeed = 7) {
  let s = initialSeed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function roundedRectShape(w, h, r, Ctor = Shape) {
  const s = new Ctor();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

// Tapered 5-sided smooth rice/poha grain (10 triangles per instance -> lush look, tiny tri budget)
function createGrainGeometry(radius = 0.024, halfLen = 0.056) {
  const seg = 5;
  const positions = [];
  const indices = [];

  // top tip (index 0) and bottom tip (index 1)
  positions.push(0, halfLen, 0);
  positions.push(0, -halfLen, 0);

  // middle ring (indices 2..seg+1)
  for (let i = 0; i < seg; i += 1) {
    const a = (i / seg) * Math.PI * 2;
    positions.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
  }

  for (let i = 0; i < seg; i += 1) {
    const curr = 2 + i;
    const next = 2 + ((i + 1) % seg);
    indices.push(0, next, curr);
    indices.push(1, curr, next);
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Smooth undulating well surface geometry
function createSurfaceGeometry(r, amp, freq = 5, rings = 14, seg = 40) {
  const geo = new BufferGeometry();
  const pos = [];
  const idx = [];
  for (let i = 0; i <= rings; i += 1) {
    const q = (i / rings) * r;
    const e = 1 - (q / r) ** 6;
    const rimDip = (q / r) ** 10 * 0.05;
    for (let j = 0; j < seg; j += 1) {
      const a = (j / seg) * Math.PI * 2;
      const x = Math.cos(a) * q;
      const z = Math.sin(a) * q;
      const y =
        e * amp * (Math.sin(x * freq + 1.3) * Math.cos(z * freq * 1.2) + 0.6 * Math.sin(x * freq * 2.1 + z * freq * 1.7)) -
        rimDip;
      pos.push(x, y, z);
    }
  }
  for (let i = 0; i < rings; i += 1) {
    for (let j = 0; j < seg; j += 1) {
      const a = i * seg + j;
      const b = i * seg + ((j + 1) % seg);
      const c = a + seg;
      const d = b + seg;
      idx.push(a, b, c, b, d, c);
    }
  }
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Flatbread disc geometry with slight organic ripple
function createDiscGeometry(radius = 0.98, rings = 12, seg = 40, seedOffset = 0, puffHeight = 0) {
  const pos = [];
  const uv = [];
  const idx = [];
  const ph = seedOffset * 1.9 + 0.7;

  for (let k = 0; k <= rings; k += 1) {
    const t = k / rings;
    for (let j = 0; j <= seg; j += 1) {
      const a = (j / seg) * Math.PI * 2;
      const q = t * radius * (1 + 0.018 * Math.sin(a * 3 + ph) + 0.012 * Math.sin(a * 7 + ph));
      const x = Math.cos(a) * q;
      const z = Math.sin(a) * q;
      let y = 0.032 * Math.sin(x * 3.1 + ph) * Math.cos(z * 2.7) + 0.024 * t ** 3 * Math.sin(a * 4 + ph);
      if (puffHeight > 0) {
        y += puffHeight * Math.sqrt(Math.max(0, 1 - t * t));
      }
      pos.push(x, y, z);
      uv.push(0.5 + x / radius / 2.1, 0.5 + z / radius / 2.1);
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

// Rounded cube for paneer/tofu/dhokla without importing extra examples/jsm modules
function createRoundedCubeGeometry(size, bevel = size * 0.14) {
  const inner = Math.max(0.02, size - bevel * 2);
  const shape = roundedRectShape(inner, inner, bevel * 0.6);
  const geo = new ExtrudeGeometry(shape, {
    depth: inner * 0.72,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 6
  });
  geo.center();
  return geo;
}

// Procedural flatbread CanvasTexture matching storyboard chapati look
function makeFlatbreadTexture({ base = "#d9a663", light = "rgba(236,196,132,.5)", mid = "rgba(196,146,84,.35)", spot = "rgba(74,38,16,.95)", spotCount = 26, seed = 7 }) {
  const rnd = makeRng(seed);
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 160; i += 1) {
    const r = 3 + rnd() * 16;
    const x = rnd() * 256;
    const y = rnd() * 256;
    const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, rnd() > 0.5 ? light : mid);
    gr.addColorStop(1, "rgba(210,165,100,0)");
    ctx.fillStyle = gr;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  for (let i = 0; i < spotCount; i += 1) {
    const a = rnd() * 6.28;
    const q = rnd() * 108;
    const r = 2.5 + rnd() * 8;
    ctx.save();
    ctx.translate(128 + Math.cos(a) * q, 128 + Math.sin(a) * q);
    ctx.rotate(rnd() * 3);
    ctx.scale(1, 0.55 + rnd() * 0.4);
    const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.5);
    gr.addColorStop(0, spot);
    gr.addColorStop(0.55, "rgba(110,60,26,.7)");
    gr.addColorStop(1, "rgba(180,120,60,0)");
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Reusable geometry/material/texture pool for the tray instance.
 * Calling dispose() releases every GPU resource cleanly.
 */
export function createResourcePool() {
  const geometries = new Map();
  const materials = new Map();
  const textures = new Map();

  const getGeo = (key, factory) => {
    if (!geometries.has(key)) {
      geometries.set(key, factory());
    }
    return geometries.get(key);
  };

  const getMat = (key, factory) => {
    if (!materials.has(key)) {
      materials.set(key, factory());
    }
    return materials.get(key);
  };

  const getTex = (key, factory) => {
    if (!textures.has(key)) {
      textures.set(key, factory());
    }
    return textures.get(key);
  };

  const getFoodMat = (color, opts = {}) => {
    const key = `food:${color}:${opts.roughness ?? 0.42}:${opts.clearcoat ?? 0.4}:${opts.env ?? 0.42}:${opts.ccr ?? 0.3}:${opts.metalness ?? 0}`;
    return getMat(
      key,
      () =>
        new MeshPhysicalMaterial({
          color,
          roughness: opts.roughness ?? 0.42,
          clearcoat: opts.clearcoat ?? 0.4,
          clearcoatRoughness: opts.ccr ?? 0.3,
          metalness: opts.metalness ?? 0,
          side: DoubleSide,
          envMapIntensity: opts.env ?? 0.42
        })
    );
  };

  const dispose = () => {
    for (const g of geometries.values()) g.dispose();
    for (const m of materials.values()) m.dispose();
    for (const t of textures.values()) t.dispose();
    geometries.clear();
    materials.clear();
    textures.clear();
  };

  return { getGeo, getMat, getTex, getFoodMat, dispose };
}

function getSteelMaterial(pool) {
  return pool.getMat(
    "steel",
    () =>
      new MeshPhysicalMaterial({
        color: 0xc9ced1,
        metalness: 1,
        roughness: 0.23,
        side: DoubleSide,
        envMapIntensity: 1.05
      })
  );
}

function getYellowRingMaterial(pool) {
  return pool.getMat(
    "yellowRing",
    () =>
      new MeshBasicMaterial({
        color: 0xffe04d,
        side: DoubleSide
      })
  );
}

function buildTrayMesh(pool) {
  const g = new Group();
  const steel = getSteelMaterial(pool);

  const topGeo = pool.getGeo("trayTop", () => {
    const s = roundedRectShape(6.5, 4.3, 0.5);
    for (const [x, z, r] of WELLS) {
      const p = new Path();
      p.absarc(x, -z, r, 0, Math.PI * 2, true);
      s.holes.push(p);
    }
    const q = roundedRectShape(BIG[2], BIG[3], 0.42, Path);
    const pts = q.getPoints(16).map((v) => new Vector2(v.x + BIG[0], v.y - BIG[1])).reverse();
    s.holes.push(new Path(pts));
    return new ExtrudeGeometry(s, {
      depth: 0.05,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.05,
      bevelSegments: 3,
      curveSegments: 28
    });
  });

  const top = new Mesh(topGeo, steel);
  top.rotation.x = -Math.PI / 2;
  top.castShadow = true;
  top.receiveShadow = true;
  g.add(top);

  const rimGeo = pool.getGeo("trayRim", () => {
    const rim = roundedRectShape(6.72, 4.52, 0.6);
    rim.holes.push(roundedRectShape(6.46, 4.26, 0.48, Path));
    return new ExtrudeGeometry(rim, {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.05,
      bevelSegments: 3,
      curveSegments: 24
    });
  });

  const rm = new Mesh(rimGeo, steel);
  rm.rotation.x = -Math.PI / 2;
  rm.position.y = 0.03;
  rm.castShadow = true;
  g.add(rm);

  for (let i = 0; i < WELLS.length; i += 1) {
    const [x, z, r] = WELLS[i];
    const wellGeo = pool.getGeo(`wellLathe:${r}`, () =>
      new LatheGeometry(
        [
          [0, -0.46],
          [r * 0.62, -0.46],
          [r * 0.82, -0.4],
          [r * 0.94, -0.2],
          [r * 1.0, 0.04],
          [r * 1.05, 0.1]
        ].map((p) => new Vector2(p[0], p[1])),
        40
      )
    );
    const cup = new Mesh(wellGeo, steel);
    cup.position.set(x, 0, z);
    cup.receiveShadow = true;
    g.add(cup);
  }

  const bigFloorGeo = pool.getGeo("bigFloor", () =>
    new ExtrudeGeometry(roundedRectShape(BIG[2] + 0.02, BIG[3] + 0.02, 0.42), {
      depth: 0.02,
      bevelEnabled: false,
      curveSegments: 16
    })
  );
  const fl = new Mesh(bigFloorGeo, steel);
  fl.rotation.x = -Math.PI / 2;
  fl.position.set(BIG[0], -0.36, BIG[1]);
  fl.receiveShadow = true;
  g.add(fl);

  const bigWallGeo = pool.getGeo("bigWall", () => {
    const wall = new Shape(roundedRectShape(BIG[2] + 0.06, BIG[3] + 0.06, 0.44).getPoints(16));
    wall.holes.push(new Path(roundedRectShape(BIG[2], BIG[3], 0.42).getPoints(16)));
    return new ExtrudeGeometry(wall, { depth: 0.42, bevelEnabled: false });
  });
  const wm = new Mesh(bigWallGeo, steel);
  wm.rotation.x = -Math.PI / 2;
  wm.position.set(BIG[0], -0.36, BIG[1]);
  g.add(wm);

  return g;
}

function addBits(g, n, r, geo, mat, y, rnd, scaleRange = [0.8, 1.2], castShadow = false) {
  const im = new InstancedMesh(geo, mat, n);
  const dummy = new Object3D();
  for (let i = 0; i < n; i += 1) {
    const a = rnd() * Math.PI * 2;
    const q = Math.sqrt(rnd()) * r;
    dummy.position.set(Math.cos(a) * q, y + rnd() * 0.02, Math.sin(a) * q);
    dummy.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    dummy.scale.setScalar(scaleRange[0] + rnd() * (scaleRange[1] - scaleRange[0]));
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
  }
  im.castShadow = castShadow;
  g.add(im);
  return im;
}

function addLeafBits(g, pool, n, r, y, rnd) {
  const geo = pool.getGeo("leaf", () => new CylinderGeometry(0.045, 0.045, 0.008, 5));
  const mat = pool.getFoodMat(0x3f7a2c, { clearcoat: 0, roughness: 0.65 });
  return addBits(g, n, r, geo, mat, y, rnd);
}

function addWellRing(pool, wellIndex) {
  const [x, z, r] = WELLS[wellIndex];
  const outerPad = wellIndex === 4 ? 0.19 : 0.15;
  const ringGeo = pool.getGeo(`ring:${r}:${outerPad}`, () => new RingGeometry(r + 0.015, r + outerPad, 40));
  const ring = new Mesh(ringGeo, getYellowRingMaterial(pool));
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(x, 0.108, z);
  ring.userData.isRing = true;
  return ring;
}

function addBigSlotRing(pool, slot) {
  const ringMat = getYellowRingMaterial(pool);
  const isFull = slot === "full";
  const w = isFull ? 3.55 : 1.72;
  const d = 1.78;
  const r = 0.28;
  const key = `bigRing:${slot}`;
  const geo = pool.getGeo(key, () => {
    const outer = roundedRectShape(w, d, r);
    outer.holes.push(roundedRectShape(w - 0.16, d - 0.16, Math.max(0.12, r - 0.08), Path));
    return new ExtrudeGeometry(outer, { depth: 0.015, bevelEnabled: false, curveSegments: 12 });
  });
  const m = new Mesh(geo, ringMat);
  m.rotation.x = -Math.PI / 2;
  const cx = isFull ? BIG[0] : slot === "left" ? BIG[0] - 0.9 : BIG[0] + 0.9;
  m.position.set(cx, -0.335, BIG[1]);
  m.userData.isRing = true;
  return m;
}

function addGlassRing(pool) {
  const ringGeo = pool.getGeo("glassRing", () => new RingGeometry(0.56, 0.72, 36));
  const ring = new Mesh(ringGeo, getYellowRingMaterial(pool));
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(GLASS_POS[0], -0.492, GLASS_POS[1]);
  ring.userData.isRing = true;
  return ring;
}

function buildWellFood(entry, r, pool, rnd) {
  const g = new Group();
  const { kind, visual, count, isSmallCondiment } = entry;
  const fillScale = isSmallCondiment ? 0.62 : 1;
  const baseY = isSmallCondiment ? -0.22 : -0.06;

  const addSurface = (color, amp = 0.018, freq = 5, matOpts = {}, customR = r * 0.95 * fillScale) => {
    const key = `surf:${customR.toFixed(3)}:${amp}:${freq}`;
    const geo = pool.getGeo(key, () => createSurfaceGeometry(customR, amp, freq));
    const m = new Mesh(geo, pool.getFoodMat(color, matOpts));
    m.receiveShadow = true;
    m.position.y = baseY;
    g.add(m);
    return m;
  };

  const addCubes = (n, color, size, yOff = 0, matOpts = {}) => {
    const geo = pool.getGeo(`cube:${size.toFixed(3)}`, () => createRoundedCubeGeometry(size));
    const mat = pool.getFoodMat(color, { clearcoat: 0.2, roughness: 0.52, ...matOpts });
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * Math.PI * 2 + 0.4;
      const q = r * (i % 3 ? 0.5 : 0.16);
      const m = new Mesh(geo, mat);
      m.position.set(Math.cos(a) * q, yOff + rnd() * 0.04, Math.sin(a) * q);
      m.rotation.set(rnd() * 0.45, rnd() * 3, rnd() * 0.45);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
  };

  if (kind === "unknown_curry") {
    addSurface(visual.color, 0.025, 5.5, { roughness: 0.5, clearcoat: 0.25 });
    return g;
  }

  if (kind === "dal") {
    addSurface(visual.color, 0.012, 4);
    const speckGeo = pool.getGeo("dalSpeck", () => new SphereGeometry(0.026, 6, 4));
    addBits(g, 32, r * 0.74, speckGeo, pool.getFoodMat(visual.accentColor), -0.055, rnd);
    addLeafBits(g, pool, 8, r * 0.7, -0.03, rnd);
    return g;
  }

  if (kind === "dal_dark") {
    addSurface(visual.color, 0.018, 4.5, { roughness: 0.36, clearcoat: 0.45 });
    const swirlGeo = pool.getGeo("swirl", () => new TorusGeometry(r * 0.32, 0.022, 6, 20, Math.PI * 1.4));
    const swirl = new Mesh(swirlGeo, pool.getFoodMat(visual.accentColor, { roughness: 0.35, clearcoat: 0.3 }));
    swirl.rotation.x = Math.PI / 2;
    swirl.position.y = -0.038;
    g.add(swirl);
    addLeafBits(g, pool, 5, r * 0.55, -0.025, rnd);
    return g;
  }

  if (kind === "kadhi") {
    addSurface(visual.color, 0.018, 4.8);
    addCubes(4, visual.accentColor, r * 0.28, -0.01, { roughness: 0.7, clearcoat: 0.05 });
    addLeafBits(g, pool, 6, r * 0.65, -0.025, rnd);
    return g;
  }

  if (kind === "sambar" || kind === "rasam") {
    addSurface(visual.color, 0.014, 5.2, { roughness: 0.28, clearcoat: 0.6 });
    if (kind === "sambar") {
      const bitGeo = pool.getGeo("vegChunk", () => createRoundedCubeGeometry(0.11));
      addBits(g, 9, r * 0.65, bitGeo, pool.getFoodMat(visual.accentColor), -0.055, rnd, [0.75, 1.15]);
    }
    addLeafBits(g, pool, 7, r * 0.65, -0.028, rnd);
    return g;
  }

  if (kind === "paneer" || kind === "palak_paneer" || kind === "paneer_dry") {
    if (kind !== "paneer_dry") {
      addSurface(visual.color, 0.03, 6);
    }
    addCubes(6, visual.accentColor, r * 0.34, kind === "paneer_dry" ? -0.14 : 0.0);
    addLeafBits(g, pool, 6, r * 0.7, -0.025, rnd);
    return g;
  }

  if (kind === "meat_curry" || kind === "chicken_dry") {
    if (kind === "meat_curry") {
      addSurface(visual.color, 0.028, 6);
    }
    const pieceGeo = pool.getGeo("meatPiece", () => new SphereGeometry(r * 0.21, 10, 8));
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      const q = r * (i === 0 ? 0.12 : 0.44);
      const m = new Mesh(pieceGeo, pool.getFoodMat(kind === "chicken_dry" ? 0xc2481a : visual.accentColor, { roughness: 0.48, clearcoat: 0.25 }));
      m.scale.set(1.25, 0.78, 0.95);
      m.position.set(Math.cos(a) * q, kind === "chicken_dry" ? -0.14 : -0.01, Math.sin(a) * q);
      m.rotation.set(rnd() * 0.4, rnd() * 3, rnd() * 0.4);
      m.castShadow = true;
      g.add(m);
    }
    addLeafBits(g, pool, 6, r * 0.65, -0.02, rnd);
    return g;
  }

  if (kind === "eggcurry") {
    addSurface(visual.color, 0.028, 6);
    const whiteGeo = pool.getGeo(`eggHalfW:${r}`, () => new SphereGeometry(r * 0.34, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2));
    const yolkGeo = pool.getGeo(`eggHalfY:${r}`, () => new SphereGeometry(r * 0.16, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2));
    const whiteMat = pool.getFoodMat(0xfaf6ea, { clearcoat: 0.5, roughness: 0.35 });
    const yolkMat = pool.getFoodMat(0xf2a516);
    for (const [x, z, ry] of [
      [-0.2, -0.1, 0.4],
      [0.22, 0.12, 2]
    ]) {
      const e = new Mesh(whiteGeo, whiteMat);
      e.scale.set(1.25, 0.55, 1);
      e.position.set(x, -0.09, z);
      e.rotation.y = ry;
      e.castShadow = true;
      const y = new Mesh(yolkGeo, yolkMat);
      y.scale.y = 0.55;
      y.position.set(x, 0, z);
      g.add(e, y);
    }
    addLeafBits(g, pool, 6, r * 0.7, -0.03, rnd);
    return g;
  }

  if (kind === "egg") {
    const eggCount = Math.min(5, Math.max(1, Math.round(count || 2)));
    const eggRadius = eggCount >= 4 ? r * 0.25 : r * 0.3;
    const eggGeo = pool.getGeo(`wholeEgg:${r}:${eggCount >= 4 ? "sm" : "lg"}`, () => new SphereGeometry(eggRadius, 18, 14));
    const eggMat = pool.getFoodMat(0xfbf8f0, { clearcoat: 0.25, roughness: 0.45 });
    const positions =
      eggCount === 1
        ? [[0, 0, -0.12, 0.4]]
        : eggCount === 2
          ? [
              [-0.28 * r, 0, -0.12, 0.5],
              [0.28 * r, 0.09 * r, -0.12, 2.1]
            ]
          : eggCount === 3
            ? [
                [-0.31 * r, -0.18 * r, -0.12, 0.3],
                [0.31 * r, -0.15 * r, -0.12, 2.2],
                [0.02 * r, 0.3 * r, -0.12, 1.1]
              ]
            : eggCount === 4
              ? [
                  [-0.32 * r, -0.28 * r, -0.12, 0.35],
                  [0.32 * r, -0.26 * r, -0.12, 2.1],
                  [-0.32 * r, 0.28 * r, -0.12, 1.8],
                  [0.32 * r, 0.28 * r, -0.12, 0.6]
                ]
              : [
                  [-0.35 * r, -0.3 * r, -0.13, 0.3],
                  [0.35 * r, -0.28 * r, -0.13, 2.2],
                  [-0.35 * r, 0.3 * r, -0.13, 1.7],
                  [0.35 * r, 0.3 * r, -0.13, 0.5],
                  [0, 0, -0.13 + 0.2 * r, 1.1]
                ];
    for (const [x, z, y, ry] of positions) {
      const e = new Mesh(eggGeo, eggMat);
      e.scale.set(1.24, 0.96, 0.98);
      e.position.set(x, y, z);
      e.rotation.y = ry;
      e.castShadow = true;
      g.add(e);
    }
    return g;
  }

  if (kind === "omelette") {
    addSurface(visual.color, 0.045, 7, { roughness: 0.65, clearcoat: 0.1 });
    const speckGeo = pool.getGeo("omSpeck", () => new SphereGeometry(0.035, 6, 4));
    addBits(g, 14, r * 0.68, speckGeo, pool.getFoodMat(visual.accentColor), -0.025, rnd);
    addLeafBits(g, pool, 7, r * 0.65, -0.02, rnd);
    return g;
  }

  if (kind === "curd" || kind === "raita") {
    addSurface(visual.color, 0.075, 4.4, { clearcoat: 0.3, roughness: 0.42 });
    if (kind === "raita") {
      const boondiGeo = pool.getGeo("boondi", () => new SphereGeometry(0.04, 6, 5));
      addBits(g, 16, r * 0.65, boondiGeo, pool.getFoodMat(visual.accentColor), -0.018, rnd, [0.8, 1.25]);
      addLeafBits(g, pool, 5, r * 0.6, -0.01, rnd);
    }
    return g;
  }

  if (kind === "rajma" || kind === "chole") {
    addSurface(visual.color, 0.026, 6.2);
    const beanGeo = pool.getGeo("bean", () => new SphereGeometry(0.055, 8, 6));
    const im = addBits(g, 16, r * 0.68, beanGeo, pool.getFoodMat(visual.accentColor, { roughness: 0.35 }), -0.042, rnd, [0.85, 1.2]);
    im.scale.y = 0.72;
    addLeafBits(g, pool, 6, r * 0.66, -0.02, rnd);
    return g;
  }

  if (kind === "palak" || kind === "green_veg" || kind === "veg") {
    addSurface(visual.color, 0.04, 7.5, { roughness: 0.46, clearcoat: 0.25 });
    const chunkGeo = pool.getGeo("sabziChunk", () => createRoundedCubeGeometry(0.12));
    const peaGeo = pool.getGeo("pea", () => new SphereGeometry(0.045, 7, 5));
    addBits(g, 11, r * 0.68, chunkGeo, pool.getFoodMat(visual.accentColor, { roughness: 0.6, clearcoat: 0.1 }), -0.048, rnd, [0.8, 1.1]);
    addBits(g, 10, r * 0.68, peaGeo, pool.getFoodMat(kind === "green_veg" ? 0x3b6020 : 0x5b8f2f), -0.045, rnd, [0.85, 1.15]);
    addLeafBits(g, pool, 5, r * 0.62, -0.02, rnd);
    return g;
  }

  if (kind === "chutney" || kind === "butter") {
    // Small condiment amount sitting cleanly inside the well
    addSurface(visual.color, 0.042, 4.2, { roughness: kind === "butter" ? 0.35 : 0.38, clearcoat: 0.35 });
    if (kind === "chutney") {
      const seedGeo = pool.getGeo("mustardSeed", () => new SphereGeometry(0.02, 5, 4));
      addBits(g, 8, r * 0.36, seedGeo, pool.getFoodMat(visual.accentColor, { roughness: 0.7 }), baseY + 0.015, rnd);
    }
    return g;
  }

  if (kind === "pickle") {
    addSurface(visual.color, 0.036, 5.2, { roughness: 0.26, clearcoat: 0.72 });
    const chunkGeo = pool.getGeo("pickleChunk", () => createRoundedCubeGeometry(0.11));
    addBits(g, 5, r * 0.32, chunkGeo, pool.getFoodMat(visual.accentColor, { clearcoat: 0.6 }), baseY + 0.028, rnd, [0.8, 1.15]);
    return g;
  }

  if (kind === "salad") {
    const sliceGeo = pool.getGeo("saladSlice", () => new CylinderGeometry(0.19, 0.19, 0.042, 16));
    const cucMat = pool.getFoodMat(0x5da43c, { roughness: 0.4, clearcoat: 0.25 });
    const tomMat = pool.getFoodMat(0xd63626, { roughness: 0.32, clearcoat: 0.45 });
    const oniMat = pool.getFoodMat(0xf0eaf0, { roughness: 0.45, clearcoat: 0.2 });
    const items = [
      [-0.18, -0.1, 0.2, cucMat],
      [0.14, -0.16, -0.18, tomMat],
      [0.18, 0.14, 0.26, cucMat],
      [-0.14, 0.18, -0.15, oniMat],
      [0.02, 0.0, 0.12, tomMat]
    ];
    for (let i = 0; i < items.length; i += 1) {
      const [x, z, rz, mat] = items[i];
      const m = new Mesh(sliceGeo, mat);
      m.position.set(x, -0.18 + i * 0.032, z);
      m.rotation.set(rz * 0.8, i * 0.9, rz);
      m.castShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "gulab_jamun" || kind === "rasgulla" || kind === "laddu") {
    const isSyrup = kind !== "laddu";
    if (isSyrup) {
      addSurface(kind === "gulab_jamun" ? 0xbd8428 : 0xebe6d6, 0.01, 4, { roughness: 0.2, clearcoat: 0.8 });
    }
    const pieceCount = Math.min(3, Math.max(1, Math.round(count || 2)));
    const ballGeo = pool.getGeo("sweetBall", () => new SphereGeometry(r * 0.3, 16, 12));
    const ballMat = pool.getFoodMat(visual.color, {
      roughness: kind === "gulab_jamun" ? 0.22 : 0.65,
      clearcoat: kind === "gulab_jamun" ? 0.85 : 0.1
    });
    const positions =
      pieceCount === 1
        ? [[0, 0]]
        : pieceCount === 2
          ? [
              [-0.19, -0.06],
              [0.2, 0.09]
            ]
          : [
              [-0.2, -0.13],
              [0.2, -0.1],
              [0.01, 0.2]
            ];
    for (const [x, z] of positions) {
      const m = new Mesh(ballGeo, ballMat);
      m.position.set(x, -0.06, z);
      m.castShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "jalebi") {
    const torusGeo = pool.getGeo("jalebiCoil", () => new TorusGeometry(0.17, 0.045, 7, 18));
    const jMat = pool.getFoodMat(visual.color, { roughness: 0.24, clearcoat: 0.8 });
    for (const [x, z, ry] of [
      [-0.12, -0.06, 0.2],
      [0.14, 0.08, -0.25],
      [0.02, -0.02, 0.4]
    ]) {
      const m = new Mesh(torusGeo, jMat);
      m.rotation.set(Math.PI / 2 + ry * 0.4, 0, ry);
      m.position.set(x, -0.14 + (x > 0 ? 0.06 : 0), z);
      m.castShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "halwa" || kind === "kheer" || kind === "custard" || kind === "ice_cream") {
    const amp = kind === "ice_cream" ? 0.15 : 0.04;
    addSurface(visual.color, amp, 4.8, { roughness: kind === "halwa" ? 0.55 : 0.32, clearcoat: kind === "kheer" ? 0.5 : 0.25 });
    const nutGeo = pool.getGeo("nutBit", () => new SphereGeometry(0.032, 6, 4));
    addBits(g, 10, r * 0.58, nutGeo, pool.getFoodMat(visual.accentColor), -0.02, rnd, [0.8, 1.3]);
    return g;
  }

  if (kind === "banana") {
    const banCount = Math.min(2, Math.max(1, Math.round(count || 1)));
    const banGeo = pool.getGeo("banana", () => new CylinderGeometry(0.09, 0.11, 0.72, 12));
    const banMat = pool.getFoodMat(visual.color, { roughness: 0.52, clearcoat: 0.12 });
    const tipGeo = pool.getGeo("banTip", () => new SphereGeometry(0.06, 8, 6));
    const tipMat = pool.getFoodMat(visual.accentColor, { roughness: 0.85, clearcoat: 0 });
    for (let i = 0; i < banCount; i += 1) {
      const sub = new Group();
      const b = new Mesh(banGeo, banMat);
      b.rotation.z = Math.PI / 2;
      b.scale.set(1, 1, 0.9);
      b.castShadow = true;
      const t1 = new Mesh(tipGeo, tipMat);
      t1.position.set(0.37, 0.02, 0);
      const t2 = new Mesh(tipGeo, tipMat);
      t2.position.set(-0.37, 0.02, 0);
      sub.add(b, t1, t2);
      sub.position.set(0, -0.08 + i * 0.13, i === 0 ? -0.06 : 0.14);
      sub.rotation.set(0.18, 0.35 - i * 0.5, 0.12);
      g.add(sub);
    }
    return g;
  }

  if (kind === "fruit") {
    const fGeo = pool.getGeo("fruit", () => new SphereGeometry(r * 0.48, 16, 12));
    const m = new Mesh(fGeo, pool.getFoodMat(visual.color, { roughness: 0.3, clearcoat: 0.45 }));
    m.scale.set(1, 0.92, 1);
    m.position.y = -0.02;
    m.castShadow = true;
    const stemGeo = pool.getGeo("stem", () => new CylinderGeometry(0.02, 0.024, 0.14, 6));
    const stem = new Mesh(stemGeo, pool.getFoodMat(visual.accentColor, { roughness: 0.85, clearcoat: 0 }));
    stem.position.set(0, r * 0.44, 0);
    stem.rotation.z = 0.25;
    g.add(m, stem);
    return g;
  }

  if (kind === "samosa") {
    const sCount = Math.min(5, Math.max(1, Math.round(count || 2)));
    const samGeo = pool.getGeo("samosaGeo", () => new CylinderGeometry(0.03, 0.32, 0.38, 3));
    const samMat = pool.getFoodMat(visual.color, { roughness: 0.65, clearcoat: 0.12 });
    const positions =
      sCount === 1
        ? [[0, 0, 0.4]]
        : sCount === 2
          ? [
              [-0.2, -0.04, 0.3],
              [0.2, 0.1, 2.1]
            ]
          : sCount === 3
            ? [
                [-0.22, -0.08, 0.3],
                [0.22, -0.06, 2.1],
                [0.02, 0.2, 1.2]
              ]
            : sCount === 4
              ? [
                  [-0.2, -0.2, 0.3],
                  [0.2, -0.2, 2.1],
                  [-0.2, 0.2, 1.2],
                  [0.2, 0.2, 2.9]
                ]
              : [
                  [-0.24, -0.22, 0.3],
                  [0.24, -0.22, 2.1],
                  [-0.24, 0.22, 1.2],
                  [0.24, 0.22, 2.9],
                  [0, 0, 0.8]
                ];
    for (let i = 0; i < positions.length; i += 1) {
      const [x, z, ry] = positions[i];
      const m = new Mesh(samGeo, samMat);
      m.position.set(x, -0.06 + (sCount === 5 && i === 4 ? 0.12 : 0), z);
      m.rotation.set(0.32, ry, 0.2);
      m.scale.setScalar(sCount >= 4 ? 0.78 : 1);
      m.castShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "vada") {
    const vCount = Math.min(5, Math.max(1, Math.round(count || 2)));
    const vadaGeo = pool.getGeo("vadaGeo", () => new TorusGeometry(0.18, 0.095, 10, 18));
    const vadaMat = pool.getFoodMat(visual.color, { roughness: 0.68, clearcoat: 0.1 });
    for (let i = 0; i < vCount; i += 1) {
      const m = new Mesh(vadaGeo, vadaMat);
      const a = (i / vCount) * Math.PI * 2 + 0.4;
      const dist = vCount === 1 ? 0 : 0.22;
      m.rotation.x = Math.PI / 2 + (i % 2 === 0 ? 0.12 : -0.1);
      m.position.set(Math.cos(a) * dist, -0.1 + i * 0.04, Math.sin(a) * dist);
      m.scale.setScalar(vCount >= 4 ? 0.78 : 1);
      m.castShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "fried_snack" || kind === "kachori" || kind === "puff" || kind === "dhokla" || kind === "snack_mix") {
    const geo =
      kind === "dhokla"
        ? pool.getGeo("dhoklaCube", () => createRoundedCubeGeometry(0.28))
        : kind === "snack_mix"
          ? pool.getGeo("peanutBit", () => new SphereGeometry(0.06, 7, 5))
          : kind === "puff"
            ? pool.getGeo("puffWell", () => createRoundedCubeGeometry(0.28))
            : pool.getGeo("pakora", () => new SphereGeometry(0.19, 10, 8));
    const mat = pool.getFoodMat(visual.color, { roughness: 0.7, clearcoat: 0.08 });
    const n = kind === "snack_mix" ? 22 : Math.min(5, Math.max(1, Math.round(count || 2)));
    if (kind === "snack_mix") {
      addBits(g, n, r * 0.62, geo, mat, -0.18, rnd, [0.85, 1.2], true);
    } else {
      for (let i = 0; i < n; i += 1) {
        const a = (i / n) * Math.PI * 2 + 0.5;
        const m = new Mesh(geo, mat);
        m.position.set(Math.cos(a) * 0.18, -0.1 + i * 0.04, Math.sin(a) * 0.16);
        m.rotation.set(rnd() * 0.3, rnd() * 2, rnd() * 0.3);
        m.scale.setScalar(n >= 4 ? 0.82 : 1);
        m.castShadow = true;
        g.add(m);
      }
      if (kind === "dhokla") {
        addLeafBits(g, pool, 6, r * 0.55, 0.06, rnd);
      }
    }
    return g;
  }

  if (kind === "fries") {
    const fGeo = pool.getGeo("fryStick", () => new BoxGeometry(0.07, 0.07, 0.58));
    const fMat = pool.getFoodMat(visual.color, { roughness: 0.65, clearcoat: 0.08 });
    for (let i = 0; i < 10; i += 1) {
      const m = new Mesh(fGeo, fMat);
      m.position.set((rnd() - 0.5) * 0.38, -0.18 + i * 0.032, (rnd() - 0.5) * 0.3);
      m.rotation.set(rnd() * 0.4, rnd() * Math.PI, rnd() * 0.35);
      m.castShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "papad") {
    const papGeo = pool.getGeo("papadGeo", () => new CylinderGeometry(r * 0.72, r * 0.72, 0.02, 24));
    const m = new Mesh(papGeo, pool.getFoodMat(visual.color, { roughness: 0.82, clearcoat: 0 }));
    m.position.y = -0.04;
    m.rotation.z = 0.22;
    m.castShadow = true;
    g.add(m);
    return g;
  }

  if (kind === "idli") {
    const idCount = Math.min(5, Math.max(1, Math.round(count || 2)));
    const idGeo = pool.getGeo("idliWell", () => new SphereGeometry(0.28, 16, 10));
    const idMat = pool.getFoodMat(0xf4f0e4, { roughness: 0.78, clearcoat: 0.05 });
    for (let i = 0; i < idCount; i += 1) {
      const m = new Mesh(idGeo, idMat);
      const a = (i / idCount) * Math.PI * 2;
      const dist = idCount === 1 ? 0 : 0.2;
      m.scale.set(idCount >= 4 ? 0.8 : 1, 0.46, idCount >= 4 ? 0.8 : 1);
      m.position.set(Math.cos(a) * dist, -0.12 + i * 0.06, Math.sin(a) * dist);
      m.castShadow = true;
      g.add(m);
    }
    return g;
  }

  // Fallback: plain neutral brown curry
  addSurface(visual.color, 0.025, 5.5, { roughness: 0.5, clearcoat: 0.25 });
  return g;
}

function buildGrainMound(pool, n, rx, rz, h, color, rnd, extraFn) {
  const g = new Group();
  const domeGeo = pool.getGeo("grainDome", () => new SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2));
  const domeMat = pool.getFoodMat(color, { clearcoat: 0, roughness: 0.88 });
  const dome = new Mesh(domeGeo, domeMat);
  dome.scale.set(rx * 0.95, h * 0.93, rz * 0.95);
  dome.receiveShadow = true;
  dome.castShadow = true;
  g.add(dome);

  const grainGeo = pool.getGeo("grain", () => createGrainGeometry(0.025, 0.058));
  const grainMat = pool.getFoodMat(color, { clearcoat: 0.1, roughness: 0.58 });
  const im = new InstancedMesh(grainGeo, grainMat, n);
  const dummy = new Object3D();
  for (let i = 0; i < n; i += 1) {
    const a = rnd() * Math.PI * 2;
    const q = Math.sqrt(rnd()) * 1.03;
    dummy.position.set(Math.cos(a) * q * rx, h * Math.sqrt(Math.max(0, 1 - q * q)) + rnd() * 0.02, Math.sin(a) * q * rz);
    dummy.rotation.set(Math.PI / 2 + (rnd() - 0.5) * 0.9, rnd() * 6, (rnd() - 0.5) * 1.1);
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
  }
  im.castShadow = true;
  im.receiveShadow = true;
  g.add(im);

  if (extraFn) extraFn(g);
  return g;
}

function buildFlatbreadStack(entry, hasCompanion, pool, rnd) {
  const g = new Group();
  const { kind, count, visual } = entry;
  const n = Math.min(5, Math.max(1, Math.round(count || 1)));
  const isParatha = kind === "paratha";
  const isPuri = kind === "puri";
  const isNaan = kind === "naan";
  const isUttapam = kind === "uttapam";

  const texKey = `fbTex:${kind}`;
  const tex = pool.getTex(texKey, () => {
    if (isParatha) {
      return makeFlatbreadTexture({ base: "#cf8e42", light: "rgba(232,178,100,.55)", mid: "rgba(176,112,48,.4)", spot: "rgba(92,46,16,.95)", spotCount: 30, seed: 13 });
    }
    if (isPuri) {
      return makeFlatbreadTexture({ base: "#d79a4c", light: "rgba(242,196,120,.55)", mid: "rgba(190,126,52,.4)", spot: "rgba(138,78,24,.75)", spotCount: 16, seed: 19 });
    }
    if (isNaan) {
      return makeFlatbreadTexture({ base: "#e6c792", light: "rgba(250,232,192,.55)", mid: "rgba(202,162,102,.35)", spot: "rgba(86,48,20,.9)", spotCount: 20, seed: 23 });
    }
    return makeFlatbreadTexture({ base: "#d9a663", seed: 7 });
  });

  const isRightSlot = entry.slot === "right";
  const slotCx = hasCompanion ? (isRightSlot ? BIG[0] + 0.88 : BIG[0] - 0.88) : BIG[0];

  // Spread puris cleanly in 1-5 distinct puffed golden mounds instead of a tight stack
  if (isPuri) {
    const offsets = getBigCountedOffsets(n, hasCompanion);
    const puriScale = hasCompanion ? (n >= 4 ? 0.44 : 0.56) : n >= 5 ? 0.62 : n === 4 ? 0.66 : 0.72;
    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const geo = pool.getGeo(`disc:puri:${i % 2}`, () => createDiscGeometry(0.78, 12, 40, i % 2, 0.28));
      const tint = 1 - 0.07 * (2 - (i % 3));
      const mat = pool.getMat(
        `fbMat:puri:${i % 3}`,
        () =>
          new MeshStandardMaterial({
            map: tex,
            color: new Color(tint, tint, tint),
            roughness: 0.52,
            side: DoubleSide,
            envMapIntensity: 0.32
          })
      );
      const m = new Mesh(geo, mat);
      m.scale.setScalar(puriScale);
      m.position.set(slotCx + dx, -0.22 + (i % 2) * 0.04, BIG[1] + dz);
      m.rotation.y = ry;
      m.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.03;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  const baseScale = hasCompanion ? 0.92 : 1.04;
  const stepX = hasCompanion ? (n > 3 ? 0.16 : 0.24) : n > 3 ? 0.28 : 0.38;
  const startX = BIG[0] + (hasCompanion ? -0.9 : -0.62) - (n > 3 ? 0.22 : 0);

  for (let i = 0; i < n; i += 1) {
    const geo = pool.getGeo(`disc:${kind}:${i % 2}`, () =>
      createDiscGeometry(isPuri ? 0.78 : 0.98, 12, 40, i % 2, isPuri ? 0.28 : 0)
    );
    const tint = 1 - 0.08 * (2 - (i % 3));
    const mat = pool.getMat(
      `fbMat:${kind}:${i % 3}`,
      () =>
        new MeshStandardMaterial({
          map: tex,
          color: new Color(tint, tint, tint),
          roughness: isPuri ? 0.52 : 0.88,
          side: DoubleSide,
          envMapIntensity: 0.32
        })
    );
    const m = new Mesh(geo, mat);
    m.scale.setScalar(baseScale);
    if (isNaan) m.scale.x *= 1.12;
    m.position.set(startX + i * stepX, -0.04 + i * 0.095, BIG[1] + (i % 2 ? 0.07 : -0.05));
    m.rotation.y = i * 1.1;
    m.rotation.z = 0.02 * i - 0.02;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);

    if (isUttapam && i === n - 1) {
      const topGeo = pool.getGeo("utTop", () => new SphereGeometry(0.05, 6, 4));
      addBits(g, 14, 0.62, topGeo, pool.getFoodMat(visual.accentColor), -0.04 + i * 0.095 + 0.05, rnd);
    }
  }
  return g;
}

function buildBreadSlices(entry, hasCompanion, pool) {
  const g = new Group();
  const n = Math.min(5, Math.max(1, Math.round(entry.count || 2)));
  const isToast = entry.kind === "bread_toast";

  const sliceGeo = pool.getGeo("breadSlice", () => {
    const s = roundedRectShape(1.18, 1.06, 0.12);
    return new ExtrudeGeometry(s, {
      depth: 0.11,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 2,
      curveSegments: 8
    });
  });

  const crumbMat = pool.getFoodMat(entry.visual.color, { roughness: 0.85, clearcoat: 0 });
  const spreadGeo = pool.getGeo("breadSpread", () => new BoxGeometry(0.88, 0.025, 0.78));
  const spreadMat = pool.getFoodMat(entry.visual.accentColor, { roughness: 0.35, clearcoat: 0.35 });

  const stepX = hasCompanion ? 0.14 : 0.28;
  const startX = BIG[0] + (hasCompanion ? -0.95 : -0.58);
  for (let i = 0; i < n; i += 1) {
    const m = new Mesh(sliceGeo, crumbMat);
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = 0.08 * (i - (n - 1) / 2);
    m.position.set(startX + i * stepX, -0.24 + i * 0.135, BIG[1] + (i % 2 ? 0.06 : -0.04));
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);

    if (isToast && i === n - 1) {
      const sp = new Mesh(spreadGeo, spreadMat);
      sp.position.set(m.position.x, m.position.y + 0.142, m.position.z);
      sp.rotation.y = m.rotation.z;
      g.add(sp);
    }
  }
  return g;
}

function buildDosa(entry, hasCompanion, pool) {
  const g = new Group();
  const dosaGeo = pool.getGeo(`dosaRoll:${hasCompanion ? "half" : "full"}`, () => new CylinderGeometry(0.32, 0.19, hasCompanion ? 1.7 : 2.95, 22, 1, false));
  const tex = pool.getTex("fbTex:dosa", () =>
    makeFlatbreadTexture({ base: "#cf8d38", light: "rgba(232,174,88,.45)", mid: "rgba(176,112,38,.4)", spot: "rgba(116,60,16,.8)", spotCount: 28, seed: 31 })
  );
  const dosaMat = pool.getMat(
    "dosaMat",
    () =>
      new MeshStandardMaterial({
        map: tex,
        roughness: 0.62,
        side: DoubleSide,
        envMapIntensity: 0.35
      })
  );
  const m = new Mesh(dosaGeo, dosaMat);
  m.rotation.z = Math.PI / 2;
  m.rotation.y = 0.14;
  m.position.set(hasCompanion ? BIG[0] - 0.85 : BIG[0], -0.06, BIG[1]);
  m.castShadow = true;
  m.receiveShadow = true;
  g.add(m);
  return g;
}

function buildIdliBig(entry, hasCompanion, pool) {
  const g = new Group();
  const n = Math.min(5, Math.max(1, Math.round(entry.count || 2)));
  const idGeo = pool.getGeo("idliBig", () => new SphereGeometry(0.46, 20, 12));
  const idMat = pool.getFoodMat(0xf4f0e4, { roughness: 0.8, clearcoat: 0.05 });
  const cx = hasCompanion ? (entry.slot === "right" ? BIG[0] + 0.88 : BIG[0] - 0.88) : BIG[0];
  const offsets = getBigCountedOffsets(n, hasCompanion);
  const scale = hasCompanion ? (n >= 4 ? 0.56 : 0.68) : n >= 5 ? 0.84 : n === 4 ? 0.9 : 1;
  for (let i = 0; i < offsets.length; i += 1) {
    const [dx, dz] = offsets[i];
    const m = new Mesh(idGeo, idMat);
    m.scale.set(scale, 0.44 * scale, scale);
    m.position.set(cx + dx, -0.14, BIG[1] + dz);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

function buildDrySnackBig(entry, hasCompanion, pool, rnd) {
  const g = new Group();
  const { kind, count, visual, slot } = entry;
  const n = Math.min(5, Math.max(1, Math.round(count || 2)));
  const cx = hasCompanion ? (slot === "right" ? BIG[0] + 0.88 : BIG[0] - 0.88) : BIG[0];
  const offsets = getBigCountedOffsets(n, hasCompanion);
  const scale = hasCompanion ? (n >= 4 ? 0.56 : 0.68) : n >= 5 ? 0.82 : n === 4 ? 0.9 : 1;

  if (kind === "samosa") {
    const samGeo = pool.getGeo("samosaBigGeo", () => new CylinderGeometry(0.035, 0.46, 0.56, 3));
    const samMat = pool.getFoodMat(visual.color, { roughness: 0.62, clearcoat: 0.14 });
    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const m = new Mesh(samGeo, samMat);
      m.position.set(cx + dx, -0.06, BIG[1] + dz);
      m.rotation.set(0.58, ry, 0.28);
      m.scale.set(scale * 1.08, scale, scale * 0.78);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "vada") {
    const vadaGeo = pool.getGeo("vadaBigGeo", () => new TorusGeometry(0.28, 0.135, 12, 24));
    const vadaMat = pool.getFoodMat(visual.color, { roughness: 0.66, clearcoat: 0.1 });
    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const m = new Mesh(vadaGeo, vadaMat);
      m.position.set(cx + dx, -0.14, BIG[1] + dz);
      m.rotation.set(Math.PI / 2 + (i % 2 === 0 ? 0.08 : -0.08), 0, ry);
      m.scale.setScalar(scale);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "kachori") {
    const kGeo = pool.getGeo("kachoriBigGeo", () => new SphereGeometry(0.38, 16, 12));
    const kMat = pool.getFoodMat(visual.color, { roughness: 0.58, clearcoat: 0.14 });
    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const m = new Mesh(kGeo, kMat);
      m.position.set(cx + dx, -0.12, BIG[1] + dz);
      m.rotation.y = ry;
      m.scale.set(1.06 * scale, 0.54 * scale, 1.02 * scale);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "puff") {
    const pGeo = pool.getGeo("puffBigGeo", () => createRoundedCubeGeometry(0.56));
    const pMat = pool.getFoodMat(visual.color, { roughness: 0.64, clearcoat: 0.1 });
    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const m = new Mesh(pGeo, pMat);
      m.position.set(cx + dx, -0.14, BIG[1] + dz);
      m.rotation.set(0, ry * 0.35, 0);
      m.scale.set(1.32 * scale, 0.48 * scale, 0.92 * scale);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  // pakora / bhajiya / bonda / cutlet / tikki
  const fGeo = pool.getGeo("pakoraBigGeo", () => new SphereGeometry(0.32, 12, 10));
  const fMat = pool.getFoodMat(visual.color, { roughness: 0.72, clearcoat: 0.08 });
  for (let i = 0; i < offsets.length; i += 1) {
    const [dx, dz, ry] = offsets[i];
    const m = new Mesh(fGeo, fMat);
    m.position.set(cx + dx, -0.14 + (rnd() - 0.5) * 0.02, BIG[1] + dz);
    m.rotation.set((rnd() - 0.5) * 0.25, ry, (rnd() - 0.5) * 0.25);
    m.scale.set(1.12 * scale, 0.6 * scale, 0.96 * scale);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

function buildRollOrBurger(entry, hasCompanion, pool) {
  const g = new Group();
  const cx = hasCompanion ? BIG[0] - 0.85 : BIG[0];
  if (entry.kind === "burger") {
    const bunGeo = pool.getGeo("burgerBun", () => new SphereGeometry(0.62, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2));
    const bunMat = pool.getFoodMat(entry.visual.color, { roughness: 0.65, clearcoat: 0.08 });
    const pattyGeo = pool.getGeo("patty", () => new CylinderGeometry(0.6, 0.6, 0.18, 18));
    const patty = new Mesh(pattyGeo, pool.getFoodMat(0x5c3416, { roughness: 0.78, clearcoat: 0 }));
    const lettuce = new Mesh(pool.getGeo("lettuce", () => new CylinderGeometry(0.63, 0.63, 0.05, 18)), pool.getFoodMat(0x5a9a2e));
    const topBun = new Mesh(bunGeo, bunMat);
    patty.position.set(cx, -0.12, BIG[1]);
    lettuce.position.set(cx, -0.01, BIG[1]);
    topBun.position.set(cx, 0.02, BIG[1]);
    topBun.castShadow = true;
    g.add(patty, lettuce, topBun);
  } else {
    const rollGeo = pool.getGeo("rollGeo", () => new CylinderGeometry(0.28, 0.28, 1.55, 16));
    const rollMat = pool.getFoodMat(entry.visual.color, { roughness: 0.72, clearcoat: 0.08 });
    for (let i = 0; i < 2; i += 1) {
      const m = new Mesh(rollGeo, rollMat);
      m.rotation.z = Math.PI / 2;
      m.rotation.y = i === 0 ? 0.12 : -0.16;
      m.position.set(cx + (i === 0 ? -0.15 : 0.2), -0.06, BIG[1] + (i === 0 ? -0.34 : 0.34));
      m.castShadow = true;
      g.add(m);
    }
  }
  return g;
}

function buildBigAreaFood(entry, hasBothSlots, pool, rnd) {
  const { kind, visual, slot } = entry;
  if (kind === "dosa") return buildDosa(entry, hasBothSlots, pool);
  if (kind === "idli") return buildIdliBig(entry, hasBothSlots, pool);
  if (kind === "samosa" || kind === "vada" || kind === "kachori" || kind === "puff" || kind === "fried_snack") {
    return buildDrySnackBig(entry, hasBothSlots, pool, rnd);
  }
  if (kind === "bread" || kind === "bread_toast") return buildBreadSlices(entry, hasBothSlots, pool);
  if (kind === "roll" || kind === "burger") return buildRollOrBurger(entry, hasBothSlots, pool);
  if (kind === "chapati" || kind === "paratha" || kind === "puri" || kind === "naan" || kind === "uttapam") {
    return buildFlatbreadStack(entry, hasBothSlots, pool, rnd);
  }
  if (kind === "pav_bhaji") {
    const g = new Group();
    const bhaji = new Mesh(
      pool.getGeo("bhajiMound", () => new SphereGeometry(0.75, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2)),
      pool.getFoodMat(visual.color, { roughness: 0.38, clearcoat: 0.35 })
    );
    bhaji.scale.set(1.05, 0.55, 0.95);
    bhaji.position.set(BIG[0] - 0.72, -0.3, BIG[1]);
    g.add(bhaji);
    const pavGeo = pool.getGeo("pavBun", () => createRoundedCubeGeometry(0.68));
    const pavMat = pool.getFoodMat(visual.accentColor, { roughness: 0.78, clearcoat: 0 });
    for (let i = 0; i < 2; i += 1) {
      const p = new Mesh(pavGeo, pavMat);
      p.position.set(BIG[0] + 0.78, -0.1, BIG[1] + (i === 0 ? -0.36 : 0.36));
      p.castShadow = true;
      g.add(p);
    }
    return g;
  }

  // Rice / Poha / Pulao / Biryani / Upma / Oats / Noodles
  const isSplit = hasBothSlots;
  const rx = isSplit ? 0.74 : 1.48;
  const rz = isSplit ? 0.8 : 0.84;
  const h = isSplit ? 0.66 : 0.6;
  const grainCount = isSplit ? 760 : 980;
  const cx = isSplit ? (slot === "left" ? BIG[0] - 0.92 : BIG[0] + 1.02) : BIG[0];

  const mound = buildGrainMound(pool, grainCount, rx, rz, h, visual.color, rnd, (g2) => {
    if (kind === "poha" || kind === "upma" || kind === "pulao" || kind === "biryani" || kind === "noodles") {
      const dotGeo = pool.getGeo("moundDot", () => new SphereGeometry(0.052, 6, 4));
      const leafGeo = pool.getGeo("moundLeaf", () => new CylinderGeometry(0.048, 0.048, 0.01, 5));
      const dotColor = visual.accentColor;
      const dotCount = kind === "poha" ? 30 : 22;
      const leafCount = kind === "poha" ? 22 : 16;

      const dotIm = new InstancedMesh(dotGeo, pool.getFoodMat(dotColor, { roughness: 0.55 }), dotCount);
      const leafIm = new InstancedMesh(leafGeo, pool.getFoodMat(0x3f7a2c, { clearcoat: 0 }), leafCount);
      const dummy = new Object3D();
      const fillTop = (im, count) => {
        for (let i = 0; i < count; i += 1) {
          const a = rnd() * Math.PI * 2;
          const q = Math.sqrt(rnd()) * 0.9;
          dummy.position.set(
            Math.cos(a) * q * (rx * 0.95),
            h * Math.sqrt(Math.max(0, 1 - q * q)) + 0.03,
            Math.sin(a) * q * (rz * 0.95)
          );
          dummy.rotation.set(rnd(), rnd() * 3, rnd());
          dummy.scale.setScalar(0.85 + rnd() * 0.35);
          dummy.updateMatrix();
          im.setMatrixAt(i, dummy.matrix);
        }
      };
      fillTop(dotIm, dotCount);
      fillTop(leafIm, leafCount);
      g2.add(dotIm, leafIm);
    }
  });
  mound.position.set(cx, -0.34, BIG[1]);
  return mound;
}

function buildSteelGlass(entry, pool) {
  const g = new Group();
  const steel = getSteelMaterial(pool);

  // Flared stainless steel hostel tumbler resting on floor y = -0.5
  const tumblerGeo = pool.getGeo("steelGlass", () =>
    new LatheGeometry(
      [
        [0, 0],
        [0.36, 0],
        [0.42, 0.04],
        [0.52, 1.32],
        [0.56, 1.38],
        [0.52, 1.4],
        [0.48, 1.32],
        [0.38, 0.08],
        [0, 0.08]
      ].map((p) => new Vector2(p[0], p[1])),
      32
    )
  );

  const cup = new Mesh(tumblerGeo, steel);
  cup.castShadow = true;
  cup.receiveShadow = true;
  g.add(cup);

  const liquidGeo = pool.getGeo("glassLiquid", () => new CircleGeometry(0.46, 28));
  const isTranslucent = entry.kind === "juice" || entry.kind === "tea";
  const liquidMat = pool.getFoodMat(entry.visual.color, {
    roughness: 0.14,
    clearcoat: isTranslucent ? 0.95 : 0.75,
    ccr: 0.12
  });
  const liq = new Mesh(liquidGeo, liquidMat);
  liq.rotation.x = -Math.PI / 2;
  liq.position.y = 1.12;
  g.add(liq);

  // Subtle buttermilk herb flecks or coffee crema rim
  if (entry.kind === "buttermilk") {
    const fleckGeo = pool.getGeo("chaasFleck", () => new CircleGeometry(0.024, 5));
    const fleckMat = pool.getFoodMat(0x4d7d34, { roughness: 0.6, clearcoat: 0 });
    const rnd = makeRng(41);
    for (let i = 0; i < 8; i += 1) {
      const a = rnd() * Math.PI * 2;
      const q = Math.sqrt(rnd()) * 0.32;
      const f = new Mesh(fleckGeo, fleckMat);
      f.rotation.x = -Math.PI / 2;
      f.position.set(Math.cos(a) * q, 1.124, Math.sin(a) * q);
      g.add(f);
    }
  }

  g.position.set(GLASS_POS[0], -0.5, GLASS_POS[1]);
  return g;
}

/**
 * Builds the full 3D tray group from a deterministic `buildTrayLayout()` result.
 * Stores animatable food entries in `group.userData.foodEntries`.
 */
export function buildTraySceneGroup(layout, pool) {
  const rnd = makeRng(7);
  const g = new Group();
  g.add(buildTrayMesh(pool));

  const foodEntries = [];
  const registerFood = (obj, key, dish) => {
    obj.userData.baseY = obj.position.y;
    obj.userData.itemKey = key;
    obj.userData.dish = dish;
    g.add(obj);
    foodEntries.push(obj);
  };

  // Wells
  for (const w of layout.wells) {
    const [x, z, r] = WELLS[w.wellIndex];
    const foodObj = buildWellFood(w, r, pool, rnd);
    foodObj.position.set(x, 0, z);
    registerFood(foodObj, `well:${w.wellIndex}:${w.kind}:${w.dish.toLowerCase()}`, w.dish);
    if (w.suggested) {
      const ring = addWellRing(pool, w.wellIndex);
      g.add(ring);
    }
  }

  // Big compartment
  const hasBothSlots = layout.bigArea.length > 1;
  for (const b of layout.bigArea) {
    const bigObj = buildBigAreaFood(b, hasBothSlots, pool, rnd);
    registerFood(bigObj, `big:${b.slot}:${b.kind}:${b.count}:${b.dish.toLowerCase()}`, b.dish);
    if (b.suggested) {
      g.add(addBigSlotRing(pool, b.slot));
    }
  }

  // Side steel glass for drinks
  if (layout.glass) {
    const glassObj = buildSteelGlass(layout.glass, pool);
    registerFood(glassObj, `glass:${layout.glass.kind}:${layout.glass.dish.toLowerCase()}`, layout.glass.dish);
    if (layout.glass.suggested) {
      g.add(addGlassRing(pool));
    }
  }

  g.userData.foodEntries = foodEntries;
  return g;
}

function createStudioScene() {
  const sc = new Scene();
  sc.add(new Mesh(new BoxGeometry(30, 16, 30), new MeshBasicMaterial({ color: 0x5d6163, side: BackSide })));
  const addPanel = (w, h, x, y, z, rx, ry, intensity) => {
    const m = new Mesh(
      new PlaneGeometry(w, h),
      new MeshBasicMaterial({ color: new Color(intensity, intensity, intensity * 0.98), side: DoubleSide })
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
  const f = new Mesh(new PlaneGeometry(30, 30), new MeshBasicMaterial({ color: 0x8a8780 }));
  f.rotation.x = -Math.PI / 2;
  f.position.y = -7;
  sc.add(f);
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

export const TRAY_DEFAULT_RY = -0.16;
export const TRAY_SOFT_TURN_RAD = (20 * Math.PI) / 180;
export const TRAY_MAX_TURN_RAD = (28 * Math.PI) / 180;
export const TRAY_CANVAS_BLEED_X = 0.05;
export const TRAY_CANVAS_BLEED_Y = 0.30;
export const TRAY_SHADOW_PLANE_W = 8.4;
export const TRAY_SHADOW_PLANE_D = 6.0;

/**
 * C1-smooth soft springy resistance past ±20°, asymptotically capped at ±28°.
 * @param {number} rawDeltaRad
 */
export function applyTrayTurnResistance(rawDeltaRad) {
  if (!Number.isFinite(rawDeltaRad) || rawDeltaRad === 0) return 0;
  const abs = Math.abs(rawDeltaRad);
  if (abs <= TRAY_SOFT_TURN_RAD) return rawDeltaRad;
  const H = TRAY_MAX_TURN_RAD - TRAY_SOFT_TURN_RAD;
  const excess = abs - TRAY_SOFT_TURN_RAD;
  return Math.sign(rawDeltaRad) * (TRAY_SOFT_TURN_RAD + (H * excess) / (H + excess));
}

/**
 * Incremental turn step around `TRAY_DEFAULT_RY` using the exact analytical
 * inverse/forward pair of `applyTrayTurnResistance`.
 * @param {number} currentRy
 * @param {number} rawStepRad
 */
export function stepTrayTurn(currentRy, rawStepRad) {
  const S = TRAY_SOFT_TURN_RAD;
  const M = TRAY_MAX_TURN_RAD;
  const H = M - S;
  const safeCurrent = Number.isFinite(currentRy) ? currentRy : TRAY_DEFAULT_RY;
  const delta = Math.max(-M, Math.min(M, safeCurrent - TRAY_DEFAULT_RY));
  if (!Number.isFinite(rawStepRad) || rawStepRad === 0) {
    return TRAY_DEFAULT_RY + delta;
  }

  const movingAway = delta === 0 || Math.sign(rawStepRad) === Math.sign(delta);
  let nextDelta;
  if (movingAway) {
    const absDelta = Math.abs(delta);
    const stepAbs = Math.abs(rawStepRad);
    const sign = Math.sign(rawStepRad);
    if (absDelta >= S) {
      const prevExcess = (H * (absDelta - S)) / Math.max(1e-6, M - absDelta);
      const nextExcess = prevExcess + stepAbs;
      nextDelta = sign * (S + (H * nextExcess) / (H + nextExcess));
    } else {
      const cand = absDelta + stepAbs;
      if (cand <= S) {
        nextDelta = sign * cand;
      } else {
        const excess = cand - S;
        nextDelta = sign * (S + (H * excess) / (H + excess));
      }
    }
  } else {
    // Moving back toward rest: 1:1 linear so reversing direction never feels sticky
    const cand = delta + rawStepRad;
    const crossedBeyondSoft = Math.sign(cand) === -Math.sign(delta) && Math.abs(cand) > S;
    nextDelta = crossedBeyondSoft ? applyTrayTurnResistance(cand) : cand;
  }

  nextDelta = Math.max(-M, Math.min(M, nextDelta));
  return TRAY_DEFAULT_RY + nextDelta;
}

/**
 * Computes the oversized visual canvas dimensions centered around a tray layout box.
 * @param {number} [boxWidth]
 * @param {number} [boxHeight]
 */
export function computeTrayCanvasDimensions(boxWidth = 342, boxHeight = 234) {
  const bw = Math.max(1, Number.isFinite(boxWidth) ? boxWidth : 342);
  const bh = Math.max(1, Number.isFinite(boxHeight) ? boxHeight : 234);
  const bleedX = bw * TRAY_CANVAS_BLEED_X;
  const bleedY = bh * TRAY_CANVAS_BLEED_Y;
  return {
    boxWidth: bw,
    boxHeight: bh,
    bleedX,
    bleedY,
    canvasWidth: bw * (1 + 2 * TRAY_CANVAS_BLEED_X),
    canvasHeight: bh * (1 + 2 * TRAY_CANVAS_BLEED_Y)
  };
}

/**
 * Pure camera framing helper for the steel mess tray.
 * Raised ~62 deg elevation with subtle vertical projection factor (yScale=1.10)
 * matches the approved storyboard silhouette in docs/storyboard/tray/t-dinner.webp
 * (~1.36:1 rim aspect ratio) while keeping the full tray and its soft grey shadow
 * unclipped inside 342x234 and 306x229 boxes.
 * When `canvasWidth`/`canvasHeight` differ from the layout box `(width, height)`,
 * `fov` and `aspect` expand to match the centered oversized canvas while keeping
 * every resting 3D point at the exact same layout-box pixel coordinate.
 * @param {number} width
 * @param {number} height
 * @param {{ hasGlass?: boolean, canvasWidth?: number, canvasHeight?: number }} [opts]
 */
export function computeTrayCameraParams(
  width = 342,
  height = 234,
  { hasGlass = false, canvasWidth, canvasHeight } = {}
) {
  const safeH = Math.max(1, height);
  const baseAspect = Math.max(0.1, width / safeH);
  const baseFov = 33;
  const yScale = 1.1;

  // Keep horizontal width + shadow margins comfortable across 342x234, 306x229, and taller 342x300
  const baseScale = baseAspect < 1.45 ? Math.max(0.97, 1.42 / baseAspect) : 0.97;

  const cW = Number.isFinite(canvasWidth) && canvasWidth > 0 ? canvasWidth : width;
  const cH = Number.isFinite(canvasHeight) && canvasHeight > 0 ? canvasHeight : height;
  const aspect = Math.max(0.1, cW / Math.max(1, cH));
  const fov =
    cH === height
      ? baseFov
      : (2 * Math.atan(Math.tan((baseFov * Math.PI) / 360) * (cH / safeH)) * 180) / Math.PI;

  if (hasGlass) {
    return {
      fov,
      aspect,
      yScale,
      position: [0.64, 10.75 * baseScale, 5.7 * baseScale],
      target: [0.6, -0.22, 0.24]
    };
  }

  return {
    fov,
    aspect,
    yScale,
    position: [-0.08, 9.25 * baseScale, 4.95 * baseScale],
    target: [-0.08, -0.22, 0.26]
  };
}

function drawRoundedRectPath2D(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Soft procedural rounded-rect contact/drop shadow matching the steel tray silhouette
 * in docs/storyboard/screens/Main.png and Tray.png.
 * Outer penumbra fades cleanly to alpha=0 well inside the canvas borders so there is
 * never a hard rectangular cut edge on any side.
 */
function makeTrayShadowTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 192;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, c.width, c.height);
    const layers = 16;
    for (let i = 0; i < layers; i += 1) {
      const t = i / (layers - 1); // 0 = outermost penumbra, 1 = inner core
      const insetX = 12 + t * 18;
      const insetY = 12 + t * 15;
      const alpha = 0.015 + t * t * 0.068;
      const rx = 28 - t * 6;
      ctx.fillStyle = `rgba(23, 32, 28, ${alpha.toFixed(4)})`;
      drawRoundedRectPath2D(
        ctx,
        insetX,
        insetY,
        c.width - insetX * 2,
        c.height - insetY * 2,
        Math.max(8, rx)
      );
      ctx.fill();
    }
    // Soft grey contact shadow directly under the steel tray body
    ctx.fillStyle = "rgba(23, 32, 28, 0.28)";
    drawRoundedRectPath2D(ctx, 32, 28, c.width - 64, c.height - 56, 20);
    ctx.fill();
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * Soft procedural circular contact/drop shadow for the side stainless steel glass.
 */
function makeGlassShadowTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);
    const gr = ctx.createRadialGradient(64, 64, 6, 64, 64, 58);
    gr.addColorStop(0, "rgba(23, 32, 28, 0.62)");
    gr.addColorStop(0.45, "rgba(23, 32, 28, 0.36)");
    gr.addColorStop(0.76, "rgba(23, 32, 28, 0.12)");
    gr.addColorStop(1, "rgba(23, 32, 28, 0)");
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * Pure dynamic floor shadow transform helper for the tray and side steel glass.
 * Matches key light at `(-4, 8, 3)` (horizontal shadow direction `(+x, -z)`)
 * and Three.js Euler `"XYZ"` rotation `group.rotation.set(rx, ry, 0)` with zero shadow-map redraws.
 * @param {{ rx?: number, ry?: number, hasGlass?: boolean }} [params]
 */
export function computeTrayShadowTransforms({
  rx = 0,
  ry = TRAY_DEFAULT_RY,
  hasGlass = false
} = {}) {
  const safeRx = Number.isFinite(rx) ? Math.max(-0.55, Math.min(0.45, rx)) : 0;
  const safeRy = Number.isFinite(ry) ? ry : TRAY_DEFAULT_RY;
  const cosY = Math.cos(safeRy);
  const sinY = Math.sin(safeRy);
  const cosX = Math.cos(safeRx);
  const sinX = Math.sin(safeRx);
  const absRx = Math.abs(safeRx);

  // Base sun shadow offset opposite sun (-4, 8, 3) -> (+x, -z)
  const lightShiftX = 0.24;
  const lightShiftZ = -0.22;

  // Under Euler XYZ, tray base center (0, -0.5, 0) shifts along z by -0.5 * sin(rx),
  // while tilting compresses its apparent depth along z by cos(rx).
  const trayBaseShiftZ = -0.5 * sinX;
  const tiltProjZ = sinX * 0.28;
  const tiltScaleZ = Math.max(0.74, cosX);
  const tiltFade = Math.max(0.68, 1 - absRx * 0.42);

  const tray = {
    x: lightShiftX + tiltProjZ * 0.22,
    y: -0.49,
    z: lightShiftZ + trayBaseShiftZ * 0.65 - tiltProjZ * 0.4,
    rotY: safeRy,
    scaleX: Number((1 + absRx * 0.025).toFixed(4)),
    scaleZ: Number(tiltScaleZ.toFixed(4)),
    opacity: Number((0.68 * tiltFade).toFixed(3))
  };

  if (!hasGlass) {
    return { tray, glass: null };
  }

  // Transform glass base center (GLASS_POS[0], -0.5, GLASS_POS[1]) through Ry then Rx
  const gxLocal = GLASS_POS[0];
  const gzLocal = GLASS_POS[1];
  const x1 = gxLocal * cosY + gzLocal * sinY;
  const z1 = -gxLocal * sinY + gzLocal * cosY;
  const y1 = -0.5;
  const z2 = y1 * sinX + z1 * cosX;

  const glass = {
    x: Number((x1 + lightShiftX * 1.12).toFixed(4)),
    y: -0.501,
    z: Number((z2 + lightShiftZ * 1.12).toFixed(4)),
    rotY: 0,
    scaleX: Number((1 + absRx * 0.06).toFixed(4)),
    scaleZ: Number((1.16 * tiltScaleZ).toFixed(4)),
    opacity: Number((0.58 * tiltFade).toFixed(3))
  };

  return { tray, glass };
}

function applyCameraParams(camera, params) {
  camera.fov = params.fov;
  camera.aspect = params.aspect;
  camera.position.set(...params.position);
  camera.lookAt(...params.target);
  camera.updateProjectionMatrix();
  if (params.yScale && params.yScale !== 1) {
    camera.projectionMatrix.elements[5] *= params.yScale;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }
}

export function createTrayStage(canvas, width, height, { dpr = 2, boxWidth, boxHeight } = {}) {
  let currentBoxW = Number.isFinite(boxWidth) && boxWidth > 0 ? boxWidth : width;
  let currentBoxH = Number.isFinite(boxHeight) && boxHeight > 0 ? boxHeight : height;
  let currentCanvasW = width;
  let currentCanvasH = height;

  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "default"
  });
  renderer.setPixelRatio(Math.min(2, dpr));
  renderer.setSize(Math.max(1, Math.round(currentCanvasW)), Math.max(1, Math.round(currentCanvasH)), false);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const studio = createStudioScene();
  const envTarget = pmrem.fromScene(studio, 0.02);
  scene.environment = envTarget.texture;
  disposeStudioScene(studio);
  pmrem.dispose();

  const sun = new DirectionalLight(0xfff0d8, 2.1);
  sun.position.set(-4, 8, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
  sun.shadow.radius = 6;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  const hemi = new HemisphereLight(0xffffff, 0xb8a48a, 0.35);
  scene.add(hemi);

  // Dynamic procedural contact/drop shadows on the table plane (zero shadow-map redraws on drag)
  const trayShadowGeo = new PlaneGeometry(TRAY_SHADOW_PLANE_W, TRAY_SHADOW_PLANE_D);
  const trayShadowTex = makeTrayShadowTexture();
  const trayShadowMat = new MeshBasicMaterial({
    map: trayShadowTex,
    transparent: true,
    opacity: 0.68,
    depthWrite: false
  });
  const trayShadow = new Mesh(trayShadowGeo, trayShadowMat);
  trayShadow.name = "trayDropShadow";
  trayShadow.rotation.x = -Math.PI / 2;
  trayShadow.renderOrder = -2;
  scene.add(trayShadow);

  const glassShadowGeo = new PlaneGeometry(2.05, 2.05);
  const glassShadowTex = makeGlassShadowTexture();
  const glassShadowMat = new MeshBasicMaterial({
    map: glassShadowTex,
    transparent: true,
    opacity: 0.58,
    depthWrite: false
  });
  const glassShadow = new Mesh(glassShadowGeo, glassShadowMat);
  glassShadow.name = "glassDropShadow";
  glassShadow.rotation.x = -Math.PI / 2;
  glassShadow.renderOrder = -1;
  glassShadow.visible = false;
  scene.add(glassShadow);

  const updateShadows = (rx = 0, ry = TRAY_DEFAULT_RY, hasGlass = currentHasGlass) => {
    const tr = computeTrayShadowTransforms({ rx, ry, hasGlass });
    trayShadow.position.set(tr.tray.x, tr.tray.y, tr.tray.z);
    trayShadow.rotation.set(-Math.PI / 2, 0, tr.tray.rotY);
    trayShadow.scale.set(tr.tray.scaleX, tr.tray.scaleZ, 1);
    trayShadowMat.opacity = tr.tray.opacity;

    if (tr.glass) {
      glassShadow.visible = true;
      glassShadow.position.set(tr.glass.x, tr.glass.y, tr.glass.z);
      glassShadow.scale.set(tr.glass.scaleX, tr.glass.scaleZ, 1);
      glassShadowMat.opacity = tr.glass.opacity;
    } else {
      glassShadow.visible = false;
    }
  };

  let currentHasGlass = false;
  updateShadows(0, TRAY_DEFAULT_RY, false);
  const initCam = computeTrayCameraParams(currentBoxW, currentBoxH, {
    hasGlass: false,
    canvasWidth: currentCanvasW,
    canvasHeight: currentCanvasH
  });
  const camera = new PerspectiveCamera(initCam.fov, initCam.aspect, 0.1, 100);
  applyCameraParams(camera, initCam);

  const updateCameraForGlass = (hasGlass) => {
    currentHasGlass = Boolean(hasGlass);
    const params = computeTrayCameraParams(currentBoxW, currentBoxH, {
      hasGlass: currentHasGlass,
      canvasWidth: currentCanvasW,
      canvasHeight: currentCanvasH
    });
    applyCameraParams(camera, params);
  };

  const render = () => {
    renderer.render(scene, camera);
  };

  const resize = (w, h, nextDpr, { boxWidth: nextBoxW, boxHeight: nextBoxH } = {}) => {
    currentCanvasW = w;
    currentCanvasH = h;
    currentBoxW = Number.isFinite(nextBoxW) && nextBoxW > 0 ? nextBoxW : w;
    currentBoxH = Number.isFinite(nextBoxH) && nextBoxH > 0 ? nextBoxH : h;
    renderer.setPixelRatio(Math.min(2, nextDpr));
    renderer.setSize(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), false);
    const params = computeTrayCameraParams(currentBoxW, currentBoxH, {
      hasGlass: currentHasGlass,
      canvasWidth: currentCanvasW,
      canvasHeight: currentCanvasH
    });
    applyCameraParams(camera, params);
  };

  const dispose = () => {
    trayShadowGeo.dispose();
    trayShadowMat.dispose();
    trayShadowTex.dispose();
    glassShadowGeo.dispose();
    glassShadowMat.dispose();
    glassShadowTex.dispose();
    envTarget.dispose();
    if (sun.shadow?.map) sun.shadow.map.dispose();
    renderer.dispose();
  };

  return {
    renderer,
    scene,
    camera,
    sun,
    trayShadow,
    glassShadow,
    updateShadows,
    updateCameraForGlass,
    render,
    resize,
    dispose
  };
}

/**
 * Counts rendered triangles inside a Three.js Object3D tree (including InstancedMesh counts).
 */
export function countGroupTriangles(root) {
  let total = 0;
  const walk = (obj) => {
    if (!obj || obj.visible === false) return;
    if (obj.isMesh && obj.geometry) {
      const geo = obj.geometry;
      const trisPer = geo.index
        ? geo.index.count / 3
        : (geo.attributes.position?.count || 0) / 3;
      total += obj.isInstancedMesh ? trisPer * obj.count : trisPer;
    }
    if (Array.isArray(obj.children)) {
      for (let i = 0; i < obj.children.length; i += 1) {
        walk(obj.children[i]);
      }
    }
  };
  walk(root);
  return Math.round(total);
}
