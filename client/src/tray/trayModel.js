import {
  BackSide,
  BoxGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  NeutralToneMapping,
  Path,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  RingGeometry,
  Scene,
  Shape,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer
} from "three";
import {
  BIG,
  GLASS_POS,
  WELLS,
  getBigSlotBounds,
  getSharedWellSubPosition
} from "./dishMapper.js";
import { DRY_FOOD_KINDS, buildDryFoodMesh } from "./foodModelsDry.js";
import { WET_FOOD_KINDS, buildWetFoodMesh } from "./foodModelsWet.js";
import { buildRecipeFoodMesh } from "./recipeGeometry.js";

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

function addBigSlotRing(pool, slot, totalSlots = 1) {
  const ringMat = getYellowRingMaterial(pool);
  const bounds = getBigSlotBounds(slot, totalSlots);
  const w = Math.min(3.55, bounds.halfWidth * 2 + 0.08);
  const d = Math.min(1.78, bounds.halfDepth * 2 + 0.06);
  const r = Math.min(0.28, w * 0.22, d * 0.32);
  const key = `bigRing:${slot}:${totalSlots}`;
  const geo = pool.getGeo(key, () => {
    const outer = roundedRectShape(w, d, r);
    outer.holes.push(roundedRectShape(w - 0.16, d - 0.16, Math.max(0.1, r - 0.08), Path));
    return new ExtrudeGeometry(outer, { depth: 0.015, bevelEnabled: false, curveSegments: 12 });
  });
  const m = new Mesh(geo, ringMat);
  m.rotation.x = -Math.PI / 2;
  m.position.set(bounds.cx, -0.335, bounds.cz);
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

function buildWellFoodEntry(entry, wellRadius, pool, rnd) {
  const subTotal = entry.subTotal ?? 1;
  const subSlot = entry.subSlot ?? 0;
  const isShared = subTotal > 1;
  const sub = getSharedWellSubPosition(wellRadius, subSlot, subTotal);
  const isDrinkLike = Boolean(entry.visual?.isDrink || entry.recipe?.baseShape === "liquid");

  let mesh = null;
  if (entry.recipe) {
    mesh = buildRecipeFoodMesh(pool, entry.recipe, {
      count: entry.count,
      itemName: entry.dish,
      slotInfo: {
        area: "well",
        radius: isShared ? sub.radius * 0.92 : wellRadius * 0.88,
        yBase: isDrinkLike ? (isShared ? -0.14 : -0.08) : (isShared ? -0.34 : -0.44)
      }
    });
    return { mesh, dx: sub.dx, dz: sub.dz };
  }
  if (DRY_FOOD_KINDS.has(entry.kind)) {
    const drySlot = {
      area: "well",
      radius: isShared ? sub.radius * 0.92 : wellRadius * 0.84,
      yBase: isShared ? -0.32 : -0.42
    };
    mesh = buildDryFoodMesh(pool, entry.visual, entry.count, drySlot, rnd);
  }
  if (!mesh && WET_FOOD_KINDS.has(entry.kind)) {
    const wetSlot = {
      area: "well",
      radius: sub.radius,
      yBase: isDrinkLike ? (isShared ? -0.14 : -0.08) : -0.46,
      isSmallCondiment: Boolean(entry.isSmallCondiment),
      isShared
    };
    mesh = buildWetFoodMesh(pool, entry.visual, entry.count, wetSlot, rnd);
  }
  if (!mesh) {
    mesh = buildWetFoodMesh(
      pool,
      { ...entry.visual, kind: "unknown_curry" },
      entry.count,
      { area: "well", radius: sub.radius, yBase: -0.46, isShared },
      rnd
    );
  }

  return { mesh, dx: sub.dx, dz: sub.dz };
}

function buildBigAreaFoodEntry(entry, totalSlots, pool, rnd) {
  const bounds = getBigSlotBounds(entry.slot, totalSlots);
  const slotInfo = {
    area: "big",
    halfWidth: bounds.halfWidth,
    halfDepth: bounds.halfDepth,
    hasCompanion: totalSlots > 1,
    totalSlots,
    yBase: -0.34
  };

  let mesh = null;
  if (entry.recipe) {
    mesh = buildRecipeFoodMesh(pool, entry.recipe, {
      count: entry.count,
      itemName: entry.dish,
      slotInfo
    });
    mesh.position.set(bounds.cx, 0, bounds.cz);
    return mesh;
  }
  if (DRY_FOOD_KINDS.has(entry.kind)) {
    mesh = buildDryFoodMesh(pool, entry.visual, entry.count, slotInfo, rnd);
  }
  if (!mesh && WET_FOOD_KINDS.has(entry.kind)) {
    mesh = buildWetFoodMesh(
      pool,
      entry.visual,
      entry.count,
      { area: "well", radius: Math.min(bounds.halfWidth, bounds.halfDepth) * 0.85, yBase: -0.34 },
      rnd
    );
  }
  if (!mesh) {
    mesh = buildWetFoodMesh(
      pool,
      { ...entry.visual, kind: "unknown_curry" },
      entry.count,
      { area: "well", radius: 0.62, yBase: -0.34 },
      rnd
    );
  }

  mesh.position.set(bounds.cx, 0, bounds.cz);
  return mesh;
}

function buildSteelGlass(entry, pool, rnd) {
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

  const drinkObj = entry.recipe
    ? buildRecipeFoodMesh(pool, entry.recipe, {
        count: entry.count,
        itemName: entry.dish,
        slotInfo: { area: "glass", radius: 0.46, yBase: 1.12 }
      })
    : buildWetFoodMesh(
        pool,
        entry.visual,
        entry.count,
        { area: "glass", radius: 0.46, yBase: 1.12 },
        rnd
      );
  if (drinkObj) {
    g.add(drinkObj);
  }

  g.position.set(GLASS_POS[0], -0.5, GLASS_POS[1]);
  return g;
}

function buildBesideTrayItem(entry, pool, rnd) {
  const pos = Array.isArray(entry.position) ? entry.position : [GLASS_POS[0], GLASS_POS[1]];
  if ((entry.visual?.isDrink && !entry.recipe) || entry.recipe?.baseShape === "liquid") {
    const glassObj = buildSteelGlass(entry, pool, rnd);
    glassObj.position.set(pos[0], -0.5, pos[1]);
    glassObj.userData.isBesideTray = true;
    return glassObj;
  }
  const obj = buildRecipeFoodMesh(pool, entry.recipe, {
    count: entry.count,
    itemName: entry.dish,
    slotInfo: { area: "beside_tray", radius: 0.5, yBase: -0.5 }
  });
  obj.position.set(pos[0], 0, pos[1]);
  obj.userData.isBesideTray = true;
  return obj;
}

function addBesideRing(pool, pos) {
  const ringGeo = pool.getGeo("besideRing", () => new RingGeometry(0.54, 0.7, 32));
  const ring = new Mesh(ringGeo, getYellowRingMaterial(pool));
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(pos[0], -0.492, pos[1]);
  ring.userData.isRing = true;
  return ring;
}

export function getEntryVisualKey(entry) {
  const r = entry?.recipe;
  const rKey = r
    ? `${r.baseShape || ""}:${r.sizeCm ? `${r.sizeCm.width}x${r.sizeCm.height}x${r.sizeCm.depth}` : ""}:${(r.colors || []).join(",")}:${r.surface || ""}:${(r.toppings || []).map((t) => `${t.kind}:${t.color}:${t.amount}`).join(",")}`
    : "";
  const colorHex = typeof entry?.visual?.color === "number" ? entry.visual.color.toString(16) : "";
  const tint = entry?.visual?.tint || "";
  return `${entry?.kind || ""}:${colorHex}:${tint}:${entry?.count ?? 1}:${rKey}`;
}

export function buildTrayEntryMesh(bucket, entry, layout, pool, rnd = makeRng(7)) {
  if (bucket === "well") {
    const [x, z, r] = WELLS[entry.wellIndex];
    const { mesh: foodObj, dx, dz } = buildWellFoodEntry(entry, r, pool, rnd);
    foodObj.position.set(x + dx, 0, z + dz);
    const subTag = entry.subTotal > 1 ? `:${entry.subSlot}` : "";
    return {
      mesh: foodObj,
      slotId: `well:${entry.wellIndex}:${entry.subSlot}`,
      itemKey: `well:${entry.wellIndex}${subTag}:${getEntryVisualKey(entry)}:${entry.dish.toLowerCase()}`
    };
  }
  if (bucket === "big") {
    const totalBigSlots = Array.isArray(layout?.bigArea) ? layout.bigArea.length : 1;
    const bigObj = buildBigAreaFoodEntry(entry, totalBigSlots, pool, rnd);
    return {
      mesh: bigObj,
      slotId: `big:${entry.slot}`,
      itemKey: `big:${entry.slot}:${getEntryVisualKey(entry)}:${entry.dish.toLowerCase()}`
    };
  }
  if (bucket === "glass") {
    const glassObj = buildSteelGlass(entry, pool, rnd);
    return {
      mesh: glassObj,
      slotId: "glass",
      itemKey: `glass:${getEntryVisualKey(entry)}:${entry.dish.toLowerCase()}`
    };
  }
  const besideObj = buildBesideTrayItem(entry, pool, rnd);
  return {
    mesh: besideObj,
    slotId: `beside:${entry.besideIndex}`,
    itemKey: `beside:${entry.besideIndex}:${getEntryVisualKey(entry)}:${entry.dish.toLowerCase()}`
  };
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
  const registerFood = (obj, key, dish, slotId) => {
    obj.userData.baseY = obj.position.y;
    obj.userData.itemKey = key;
    obj.userData.slotId = slotId;
    obj.userData.dish = dish;
    g.add(obj);
    foodEntries.push(obj);
  };

  // Wells (including sensibly shared wells when > 6 foods are present)
  const ringedWells = new Set();
  for (const w of layout.wells) {
    const built = buildTrayEntryMesh("well", w, layout, pool, rnd);
    registerFood(built.mesh, built.itemKey, w.dish, built.slotId);
    if (w.suggested && !ringedWells.has(w.wellIndex)) {
      ringedWells.add(w.wellIndex);
      g.add(addWellRing(pool, w.wellIndex));
    }
  }

  // Big compartment (1 full, 2 left/right, 3 left/center/right, 4 2x2, or 5-6 3x2 dry slots)
  const totalBigSlots = layout.bigArea.length;
  for (const b of layout.bigArea) {
    const built = buildTrayEntryMesh("big", b, layout, pool, rnd);
    registerFood(built.mesh, built.itemKey, b.dish, built.slotId);
    if (b.suggested) {
      g.add(addBigSlotRing(pool, b.slot, totalBigSlots));
    }
  }

  // Side steel glass for drinks
  if (layout.glass) {
    const built = buildTrayEntryMesh("glass", layout.glass, layout, pool, rnd);
    registerFood(built.mesh, built.itemKey, layout.glass.dish, built.slotId);
    if (layout.glass.suggested) {
      g.add(addGlassRing(pool));
    }
  }

  // Bottles / cans standing neatly beside the tray on floor plane y = -0.5
  const besideList = Array.isArray(layout.besideTray) ? layout.besideTray : [];
  for (const b of besideList) {
    const built = buildTrayEntryMesh("beside", b, layout, pool, rnd);
    registerFood(built.mesh, built.itemKey, b.dish, built.slotId);
    if (b.suggested) {
      g.add(addBesideRing(pool, b.position));
    }
  }

  g.userData.hasSideItem = Boolean(layout.glass || besideList.length > 0);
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

  const sceneHasSideItem = () => {
    for (const child of scene.children) {
      if (child?.userData?.hasSideItem) return true;
    }
    return false;
  };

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
    currentHasGlass = Boolean(hasGlass || sceneHasSideItem());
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
