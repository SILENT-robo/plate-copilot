/**
 * Procedural low-poly Three.js builder for validated ShapeRecipes.
 * Zero external assets, textures, fonts, CDNs, or text/logos on packs.
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Mesh,
  MeshPhysicalMaterial,
  Object3D,
  Path,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector2
} from "three";

export const CM_TO_WORLD = 0.125;

export const RECIPE_BASE_SHAPES = Object.freeze([
  "round_biscuit",
  "square_biscuit",
  "cream_sandwich",
  "bar",
  "cube",
  "ball",
  "cone",
  "cylinder",
  "bottle",
  "can",
  "cup",
  "bowl",
  "packet",
  "stick",
  "roll",
  "wedge",
  "slice",
  "disc",
  "ring",
  "chips_pile",
  "noodles",
  "grains",
  "liquid",
  "leaf_pile",
  "lump"
]);

export const RECIPE_SURFACES = Object.freeze([
  "smooth",
  "crumbly",
  "glossy",
  "fried",
  "frosted"
]);

export const RECIPE_TOPPING_KINDS = Object.freeze([
  "holes",
  "seeds",
  "chocolate_chips",
  "cream_layer",
  "drizzle",
  "herbs",
  "sugar"
]);

const BASE_SHAPE_SET = new Set(RECIPE_BASE_SHAPES);
const SURFACE_SET = new Set(RECIPE_SURFACES);
const TOPPING_SET = new Set(RECIPE_TOPPING_KINDS);

const FLAT_STACKABLE_SHAPES = new Set([
  "round_biscuit",
  "square_biscuit",
  "cream_sandwich",
  "slice",
  "disc",
  "bar",
  "wedge"
]);

const SINGLE_MASS_SHAPES = new Set([
  "chips_pile",
  "noodles",
  "grains",
  "liquid",
  "leaf_pile",
  "bowl"
]);

const SURFACE_PRESETS = Object.freeze({
  smooth: Object.freeze({
    roughness: 0.42,
    clearcoat: 0.18,
    ccr: 0.34,
    metalness: 0,
    sheen: 0,
    env: 0.42,
    noiseMode: null
  }),
  crumbly: Object.freeze({
    roughness: 0.88,
    clearcoat: 0,
    ccr: 0.8,
    metalness: 0,
    sheen: 0.08,
    env: 0.22,
    noiseMode: "crumbly"
  }),
  glossy: Object.freeze({
    roughness: 0.13,
    clearcoat: 0.9,
    ccr: 0.1,
    metalness: 0.04,
    sheen: 0,
    env: 0.68,
    noiseMode: null
  }),
  fried: Object.freeze({
    roughness: 0.56,
    clearcoat: 0.28,
    ccr: 0.38,
    metalness: 0,
    sheen: 0,
    env: 0.36,
    noiseMode: "fried"
  }),
  frosted: Object.freeze({
    roughness: 0.66,
    clearcoat: 0.22,
    ccr: 0.56,
    metalness: 0,
    sheen: 0.62,
    env: 0.46,
    noiseMode: "frosted"
  })
});

const TOPPING_COUNTS = Object.freeze({
  light: 5,
  medium: 10,
  heavy: 18
});

export function getSurfaceMaterialOptions(surface) {
  const key = SURFACE_SET.has(surface) ? surface : "smooth";
  return { ...SURFACE_PRESETS[key], surface: key };
}

/**
 * Deterministic 32-bit FNV-1a hash for item name + recipe.
 */
export function hashRecipeSeed(itemName = "", recipe = {}) {
  const str = JSON.stringify({
    n: String(itemName || "").trim().toLowerCase(),
    b: recipe?.baseShape || "",
    s: recipe?.sizeCm || {},
    c: Array.isArray(recipe?.colors) ? recipe.colors : [],
    f: recipe?.surface || "",
    t: Array.isArray(recipe?.toppings) ? recipe.toppings : []
  });
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) || 1;
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseHexColor(value, fallback = 0xd8b478) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value & 0xffffff;
  }
  if (typeof value === "string") {
    const clean = value.trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{6}$/.test(clean)) {
      return parseInt(clean, 16);
    }
  }
  return fallback;
}

function shiftColor(hex, factor = 1) {
  const r = Math.min(255, Math.max(0, Math.round(((hex >> 16) & 255) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((hex >> 8) & 255) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((hex & 255) * factor)));
  return (r << 16) | (g << 8) | b;
}

function luminance(hex) {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function canUseCanvas() {
  return typeof document !== "undefined" && typeof document.createElement === "function";
}

function getSurfaceNoiseTexture(pool, noiseMode, seedTag) {
  if (!noiseMode || !canUseCanvas() || !pool?.getTex) return null;
  const key = `recipe:noise:${noiseMode}:${seedTag}`;
  return pool.getTex(key, () => {
    const size = 96;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext?.("2d");
    if (ctx) {
      const rnd = makeRng(hashRecipeSeed(noiseMode, { colors: [String(seedTag)] }));
      // Neutral base so multiplying with material.color preserves the exact hue
      ctx.fillStyle = "#f2f2f2";
      ctx.fillRect(0, 0, size, size);
      const count = noiseMode === "crumbly" ? 210 : noiseMode === "fried" ? 140 : 120;
      for (let i = 0; i < count; i += 1) {
        const x = rnd() * size;
        const y = rnd() * size;
        const rad = 1 + rnd() * (noiseMode === "fried" ? 4.2 : 2.6);
        if (noiseMode === "crumbly") {
          ctx.fillStyle = rnd() > 0.45 ? "rgba(185,175,160,0.55)" : "rgba(255,255,255,0.5)";
        } else if (noiseMode === "fried") {
          ctx.fillStyle = rnd() > 0.4 ? "rgba(170,128,82,0.48)" : "rgba(255,244,210,0.48)";
        } else {
          ctx.fillStyle = rnd() > 0.35 ? "rgba(255,255,255,0.72)" : "rgba(220,224,232,0.35)";
        }
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const tex = new CanvasTexture(c);
    tex.colorSpace = SRGBColorSpace;
    return tex;
  });
}

function getRecipeMaterial(pool, colorHex, surface = "smooth", extra = {}) {
  const preset = getSurfaceMaterialOptions(surface);
  const useNoise = Boolean(preset.noiseMode && extra.allowNoise !== false && canUseCanvas());
  const tex = useNoise ? getSurfaceNoiseTexture(pool, preset.noiseMode, extra.seedTag ?? 1) : null;
  const roughness = extra.roughness ?? preset.roughness;
  const clearcoat = extra.clearcoat ?? preset.clearcoat;
  const ccr = extra.ccr ?? preset.ccr;
  const metalness = extra.metalness ?? preset.metalness;
  const sheen = extra.sheen ?? preset.sheen;
  const env = extra.env ?? preset.env;

  if (!tex && metalness === 0 && sheen === 0 && pool?.getFoodMat && !extra.forceUnique) {
    return pool.getFoodMat(colorHex, { roughness, clearcoat, ccr, env, metalness });
  }
  const key = `recipeMat:${colorHex}:${preset.surface}:${roughness.toFixed(2)}:${clearcoat.toFixed(2)}:${metalness.toFixed(2)}:${sheen.toFixed(2)}:${tex ? extra.seedTag ?? 1 : "flat"}`;
  if (pool?.getMat) {
    return pool.getMat(
      key,
      () =>
        new MeshPhysicalMaterial({
          color: colorHex,
          map: tex || null,
          roughness,
          clearcoat,
          clearcoatRoughness: ccr,
          metalness,
          sheen,
          sheenRoughness: 0.72,
          side: DoubleSide,
          envMapIntensity: env
        })
    );
  }
  return new MeshPhysicalMaterial({
    color: colorHex,
    map: tex || null,
    roughness,
    clearcoat,
    clearcoatRoughness: ccr,
    metalness,
    sheen,
    sheenRoughness: 0.72,
    side: DoubleSide,
    envMapIntensity: env
  });
}

function normalizeRecipe(raw) {
  const baseShape = BASE_SHAPE_SET.has(raw?.baseShape) ? raw.baseShape : "lump";
  const surface = SURFACE_SET.has(raw?.surface) ? raw.surface : "smooth";
  const rawW = Number(raw?.sizeCm?.width);
  const rawH = Number(raw?.sizeCm?.height);
  const rawD = Number(raw?.sizeCm?.depth);
  const clampCm = (v, def) => (Number.isFinite(v) ? Math.min(24, Math.max(0.5, v)) : def);
  const sizeCm = {
    width: clampCm(rawW, 6),
    height: clampCm(rawH, 2),
    depth: clampCm(rawD, clampCm(rawW, 6))
  };
  const colorsIn = Array.isArray(raw?.colors) ? raw.colors : [];
  const c0 = parseHexColor(colorsIn[0], 0xd8b478);
  const c1 = colorsIn.length > 1 ? parseHexColor(colorsIn[1], shiftColor(c0, 0.78)) : shiftColor(c0, 0.78);
  const c2 = colorsIn.length > 2 ? parseHexColor(colorsIn[2], shiftColor(c0, 1.15)) : shiftColor(c0, 1.16);

  const toppingsIn = Array.isArray(raw?.toppings) ? raw.toppings : [];
  const toppings = [];
  for (let i = 0; i < Math.min(3, toppingsIn.length); i += 1) {
    const t = toppingsIn[i];
    if (!t || !TOPPING_SET.has(t.kind)) continue;
    const amount = t.amount === "light" || t.amount === "heavy" ? t.amount : "medium";
    toppings.push({
      kind: t.kind,
      color: parseHexColor(t.color, shiftColor(c0, 0.55)),
      amount
    });
  }

  return {
    baseShape,
    surface,
    sizeCm,
    colors: [c0, c1, c2],
    hasSecondColor: colorsIn.length > 1,
    hasThirdColor: colorsIn.length > 2,
    toppings,
    placement: raw?.placement || null
  };
}

function roundedRectShape(w, h, r, Ctor = Shape) {
  const s = new Ctor();
  const hw = w / 2;
  const hh = h / 2;
  const cr = Math.min(r, hw * 0.9, hh * 0.9);
  s.moveTo(-hw + cr, -hh);
  s.lineTo(hw - cr, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  s.lineTo(hw, hh - cr);
  s.quadraticCurveTo(hw, hh, hw - cr, hh);
  s.lineTo(-hw + cr, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  s.lineTo(-hw, -hh + cr);
  s.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  return s;
}

function createRoundedSlabGeo(w, h, d, rFrac = 0.16, bevelFrac = 0.18) {
  const bevel = Math.min(w, d, h) * bevelFrac;
  const innerW = Math.max(0.03, w - bevel * 2);
  const innerD = Math.max(0.03, d - bevel * 2);
  const coreH = Math.max(0.02, h - bevel * 2);
  const s = roundedRectShape(innerW, innerD, Math.max(0.01, Math.min(innerW, innerD) * rFrac));
  const geo = new ExtrudeGeometry(s, {
    depth: coreH,
    bevelEnabled: bevel > 0.004,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 6
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

function createCurvedTubeGeo(points, radialSegs = 6) {
  const count = points.length;
  const pos = [];
  const idx = [];
  const tangents = [];
  for (let i = 0; i < count; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[Math.min(count - 1, i + 1)];
    let tx = p1[0] - p0[0];
    let ty = p1[1] - p0[1];
    let tz = p1[2] - p0[2];
    const len = Math.hypot(tx, ty, tz) || 1;
    tangents.push([tx / len, ty / len, tz / len]);
  }
  const [t0x, t0y, t0z] = tangents[0];
  let refX = Math.abs(t0y) < 0.9 ? 0 : 1;
  let refY = Math.abs(t0y) < 0.9 ? 1 : 0;
  let nx = refY * t0z;
  let ny = -refX * t0z;
  let nz = refX * t0y - refY * t0x;
  let nLen = Math.hypot(nx, ny, nz) || 1;
  nx /= nLen;
  ny /= nLen;
  nz /= nLen;

  for (let i = 0; i < count; i += 1) {
    const [px, py, pz, pr] = points[i];
    const [tx, ty, tz] = tangents[i];
    if (i > 0) {
      const dot = nx * tx + ny * ty + nz * tz;
      nx -= dot * tx;
      ny -= dot * ty;
      nz -= dot * tz;
      nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;
    }
    const bx = ty * nz - tz * ny;
    const by = tz * nx - tx * nz;
    const bz = tx * ny - ty * nx;
    for (let j = 0; j < radialSegs; j += 1) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a) * pr;
      const sa = Math.sin(a) * pr;
      pos.push(px + ca * nx + sa * bx, py + ca * ny + sa * by, pz + ca * nz + sa * bz);
    }
  }
  for (let i = 0; i < count - 1; i += 1) {
    const r0 = i * radialSegs;
    const r1 = (i + 1) * radialSegs;
    for (let j = 0; j < radialSegs; j += 1) {
      const jn = (j + 1) % radialSegs;
      idx.push(r0 + j, r1 + j, r0 + jn);
      idx.push(r0 + jn, r1 + j, r1 + jn);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function createWavyChipGeo(rx, rz, thick = 0.014) {
  const seg = 10;
  const pos = [0, thick * 0.6, 0, 0, -thick * 0.5, 0];
  const idx = [];
  for (let i = 0; i < seg; i += 1) {
    const a = (i / seg) * Math.PI * 2;
    const x = Math.cos(a) * rx;
    const z = Math.sin(a) * rz;
    const y = Math.sin(a * 2) * rx * 0.24;
    pos.push(x, y, z);
  }
  for (let i = 0; i < seg; i += 1) {
    const curr = 2 + i;
    const next = 2 + ((i + 1) % seg);
    idx.push(0, next, curr);
    idx.push(1, curr, next);
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function createPillowPacketGeo(w, h, d) {
  const segX = 10;
  const segY = 12;
  const pos = [];
  const idx = [];
  const hw = w / 2;
  const hh = h / 2;

  for (let side = 0; side < 2; side += 1) {
    const zSign = side === 0 ? 1 : -1;
    for (let iy = 0; iy <= segY; iy += 1) {
      const ty = iy / segY;
      const y = (ty - 0.5) * h;
      const isSeal = ty < 0.1 || ty > 0.9;
      const ny = isSeal ? 0 : Math.sin(((ty - 0.1) / 0.8) * Math.PI);
      const crimp = isSeal ? (ty < 0.1 ? (0.1 - ty) : (ty - 0.9)) * 0.08 : 0;
      for (let ix = 0; ix <= segX; ix += 1) {
        const tx = ix / segX;
        const x = (tx - 0.5) * w;
        const nx = Math.sin(tx * Math.PI);
        const ridge = isSeal ? Math.sin(tx * Math.PI * 14) * 0.008 : 0;
        const z = zSign * (d * 0.5 * Math.pow(Math.max(0, nx), 0.65) * Math.pow(Math.max(0, ny), 0.55) + 0.006 + ridge - crimp);
        pos.push(x, y, z);
      }
    }
  }

  const rowStride = segX + 1;
  const faceVerts = (segY + 1) * rowStride;
  for (let side = 0; side < 2; side += 1) {
    const off = side * faceVerts;
    for (let iy = 0; iy < segY; iy += 1) {
      for (let ix = 0; ix < segX; ix += 1) {
        const a = off + iy * rowStride + ix;
        const b = a + 1;
        const c = a + rowStride;
        const dIdx = c + 1;
        if (side === 0) {
          idx.push(a, b, c, b, dIdx, c);
        } else {
          idx.push(a, c, b, b, c, dIdx);
        }
      }
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function createWedgeGeo(w, h, d) {
  const s = new Shape();
  s.moveTo(-w * 0.5, -d * 0.45);
  s.lineTo(w * 0.5, -d * 0.45);
  s.lineTo(0, d * 0.55);
  s.closePath();
  const bevel = Math.min(w, h, d) * 0.07;
  const geo = new ExtrudeGeometry(s, {
    depth: Math.max(0.04, h - bevel * 2),
    bevelEnabled: bevel > 0.004,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 4
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

function createSliceGeo(w, h, d) {
  const s = new Shape();
  const hw = w * 0.5;
  const hd = d * 0.5;
  const r = Math.min(w, d) * 0.14;
  s.moveTo(-hw + r, -hd);
  s.lineTo(hw - r, -hd);
  s.quadraticCurveTo(hw, -hd, hw, -hd + r);
  s.lineTo(hw, hd * 0.52);
  s.quadraticCurveTo(hw * 0.92, hd * 1.05, 0, hd);
  s.quadraticCurveTo(-hw * 0.92, hd * 1.05, -hw, hd * 0.52);
  s.lineTo(-hw, -hd + r);
  s.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
  const bevel = Math.min(w, h, d) * 0.12;
  const geo = new ExtrudeGeometry(s, {
    depth: Math.max(0.03, h - bevel * 2),
    bevelEnabled: bevel > 0.004,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 6
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

function attachToppings(pieceGroup, recipe, dims, rnd, pool) {
  if (!recipe.toppings.length) return;
  const { w, h, d, shape } = dims;
  const isRound =
    shape === "round_biscuit" ||
    shape === "cream_sandwich" ||
    shape === "disc" ||
    shape === "ball" ||
    shape === "ring" ||
    shape === "cup" ||
    shape === "bowl" ||
    shape === "cone";
  const topY = dims.topY ?? h * 0.5;
  const spreadX = Math.max(0.06, w * 0.36);
  const spreadZ = Math.max(0.06, d * 0.36);

  for (const topping of recipe.toppings) {
    const n = TOPPING_COUNTS[topping.amount] ?? 10;
    const tColor = topping.color;

    if (topping.kind === "cream_layer") {
      // Distinct band/dollop depending on base shape
      if (shape === "cream_sandwich") {
        // Cream sandwich already builds the middle cream layer using toppings color if provided
        continue;
      }
      const creamMat = getRecipeMaterial(pool, tColor, "smooth", { roughness: 0.34, clearcoat: 0.25, allowNoise: false });
      const layerH = Math.max(0.024, Math.min(0.09, h * 0.28));
      let layerGeo;
      if (isRound) {
        layerGeo = new CylinderGeometry(w * 0.44, w * 0.46, layerH, 16);
      } else if (shape === "wedge") {
        layerGeo = createWedgeGeo(w * 0.96, layerH, d * 0.96);
      } else {
        layerGeo = createRoundedSlabGeo(w * 0.94, layerH, d * 0.94, 0.14, 0.15);
      }
      const layer = new Mesh(layerGeo, creamMat);
      layer.position.y = topY + layerH * 0.35;
      layer.userData.toppingKind = "cream_layer";
      pieceGroup.add(layer);
      continue;
    }

    if (topping.kind === "holes") {
      const holeMat = getRecipeMaterial(pool, tColor, "smooth", { roughness: 0.92, clearcoat: 0, env: 0.1, allowNoise: false });
      const holeR = Math.max(0.014, Math.min(w, d) * 0.045);
      const holeGeo = pool?.getGeo
        ? pool.getGeo(`recipe:hole:${holeR.toFixed(3)}`, () => new CylinderGeometry(holeR, holeR, 0.012, 7))
        : new CylinderGeometry(holeR, holeR, 0.012, 7);
      const im = new InstancedMesh(holeGeo, holeMat, n);
      const dummy = new Object3D();
      const cols = Math.max(2, Math.ceil(Math.sqrt(n)));
      const rows = Math.max(1, Math.ceil(n / cols));
      let placed = 0;
      for (let r = 0; r < rows && placed < n; r += 1) {
        for (let c = 0; c < cols && placed < n; c += 1) {
          const u = cols === 1 ? 0 : (c / (cols - 1) - 0.5) * 1.45;
          const v = rows === 1 ? 0 : (r / (rows - 1) - 0.5) * 1.45;
          let x = u * spreadX;
          let z = v * spreadZ;
          if (isRound && Math.hypot(x / spreadX, z / spreadZ) > 0.92) {
            x *= 0.68;
            z *= 0.68;
          }
          dummy.position.set(x, topY + 0.004, z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          im.setMatrixAt(placed, dummy.matrix);
          placed += 1;
        }
      }
      im.count = placed;
      im.userData.toppingKind = "holes";
      pieceGroup.add(im);
      continue;
    }

    if (topping.kind === "drizzle") {
      const drMat = getRecipeMaterial(pool, tColor, "glossy", { allowNoise: false });
      const strands = topping.amount === "light" ? 2 : topping.amount === "heavy" ? 5 : 3;
      const thick = Math.max(0.012, Math.min(w, d) * 0.036);
      const group = new Group();
      group.userData.toppingKind = "drizzle";
      for (let i = 0; i < strands; i += 1) {
        const zOff = strands === 1 ? 0 : (i / (strands - 1) - 0.5) * spreadZ * 1.5;
        const pts = [];
        for (let k = 0; k <= 4; k += 1) {
          const t = k / 4;
          const x = (t - 0.5) * spreadX * 1.75;
          const z = zOff + Math.sin(t * Math.PI * 2 + i) * thick * 1.4;
          pts.push([x, topY + thick * 0.45, z, thick * 0.72]);
        }
        const strand = new Mesh(createCurvedTubeGeo(pts, 5), drMat);
        group.add(strand);
      }
      pieceGroup.add(group);
      continue;
    }

    // Scattered toppings: seeds, chocolate_chips, herbs, sugar
    let geo;
    let matOpts;
    let flat = false;
    let sy = 1;
    let sx = 1;
    if (topping.kind === "seeds") {
      geo = new SphereGeometry(Math.max(0.014, Math.min(w, d) * 0.038), 5, 4);
      matOpts = { roughness: 0.52, clearcoat: 0.14, allowNoise: false };
      sx = 1.6;
      sy = 0.45;
      flat = true;
    } else if (topping.kind === "chocolate_chips") {
      geo = new ConeGeometry(Math.max(0.02, Math.min(w, d) * 0.068), Math.max(0.022, Math.min(w, d) * 0.06), 6);
      matOpts = { roughness: 0.22, clearcoat: 0.58, allowNoise: false };
    } else if (topping.kind === "herbs") {
      geo = new CylinderGeometry(Math.max(0.018, Math.min(w, d) * 0.055), Math.max(0.018, Math.min(w, d) * 0.055), 0.008, 5);
      matOpts = { roughness: 0.72, clearcoat: 0, allowNoise: false };
      flat = true;
    } else {
      // sugar crystals
      geo = new BoxGeometry(Math.max(0.011, Math.min(w, d) * 0.03), Math.max(0.011, Math.min(w, d) * 0.03), Math.max(0.011, Math.min(w, d) * 0.03));
      matOpts = { roughness: 0.16, clearcoat: 0.85, metalness: 0.08, allowNoise: false };
    }
    const mat = getRecipeMaterial(pool, tColor, topping.kind === "sugar" ? "glossy" : "smooth", matOpts);
    const im = new InstancedMesh(geo, mat, n);
    const dummy = new Object3D();
    for (let i = 0; i < n; i += 1) {
      let x;
      let z;
      if (isRound) {
        const a = rnd() * Math.PI * 2;
        const rad = Math.sqrt(rnd()) * 0.92;
        x = Math.cos(a) * rad * spreadX;
        z = Math.sin(a) * rad * spreadZ;
      } else {
        x = (rnd() - 0.5) * spreadX * 1.7;
        z = (rnd() - 0.5) * spreadZ * 1.7;
      }
      if (shape === "ring") {
        const dist = Math.hypot(x, z) || 0.01;
        const target = Math.min(spreadX, spreadZ) * 0.86;
        x = (x / dist) * target;
        z = (z / dist) * target;
      }
      if (shape === "wedge") {
        const tz = (z + d * 0.45) / d;
        x *= Math.max(0.2, 1 - tz * 0.7);
      }
      dummy.position.set(x, topY + (topping.kind === "chocolate_chips" ? 0.014 : 0.008), z);
      if (flat) {
        dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
      } else {
        dummy.rotation.set((rnd() - 0.5) * 0.4, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.4);
      }
      const sc = 0.78 + rnd() * 0.48;
      dummy.scale.set(sc * sx, sc * sy, sc);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    im.userData.toppingKind = topping.kind;
    pieceGroup.add(im);
  }
}

function buildSingleShapePiece(pool, recipe, dims, rnd, seedTag) {
  const g = new Group();
  const { w, h, d } = dims;
  const [c0, c1, c2] = recipe.colors;
  const surface = recipe.surface;
  const shape = recipe.baseShape;

  const primaryMat = getRecipeMaterial(pool, c0, surface, { seedTag });
  const secondaryMat = getRecipeMaterial(pool, c1, surface === "crumbly" ? "smooth" : surface, { seedTag: seedTag + 3 });
  const tertiaryMat = getRecipeMaterial(pool, c2, "smooth", { seedTag: seedTag + 7, allowNoise: false });

  let topY = h * 0.5;

  switch (shape) {
    case "round_biscuit": {
      const r = Math.min(w, d) * 0.5;
      const body = new Mesh(new CylinderGeometry(r * 0.96, r, h, 18), primaryMat);
      body.castShadow = true;
      body.receiveShadow = true;
      const rim = new Mesh(new TorusGeometry(r * 0.94, Math.max(0.012, h * 0.34), 6, 18), primaryMat);
      rim.rotation.x = Math.PI / 2;
      rim.scale.set(1, 1, 0.7);
      g.add(body, rim);
      topY = h * 0.5;
      break;
    }

    case "square_biscuit": {
      const slab = new Mesh(createRoundedSlabGeo(w, h, d, 0.16, 0.2), primaryMat);
      slab.castShadow = true;
      slab.receiveShadow = true;
      g.add(slab);
      topY = h * 0.5;
      break;
    }

    case "cream_sandwich": {
      const creamTopping = recipe.toppings.find((t) => t.kind === "cream_layer");
      const creamHex = creamTopping ? creamTopping.color : (recipe.hasSecondColor ? c1 : (luminance(c0) < 0.35 ? 0xf7f3ea : 0x5c341f));
      const creamMat = getRecipeMaterial(pool, creamHex, "smooth", { roughness: 0.34, clearcoat: 0.24, allowNoise: false });
      const waferH = h * 0.34;
      const creamH = h * 0.34;
      const aspect = Math.max(w, d) / Math.max(0.01, Math.min(w, d));
      const isRectangular = aspect > 1.25;
      let waferGeo;
      let creamGeo;
      if (isRectangular) {
        waferGeo = createRoundedSlabGeo(w, waferH, d, 0.12, 0.16);
        creamGeo = createRoundedSlabGeo(w * 0.92, creamH, d * 0.92, 0.12, 0.1);
      } else {
        const r = Math.min(w, d) * 0.5;
        waferGeo = new CylinderGeometry(r * 0.97, r, waferH, 16);
        creamGeo = new CylinderGeometry(r * 0.9, r * 0.9, creamH, 16);
      }
      const bot = new Mesh(waferGeo, primaryMat);
      bot.position.y = -creamH * 0.5 - waferH * 0.5;
      const mid = new Mesh(creamGeo, creamMat);
      mid.position.y = 0;
      const top = new Mesh(waferGeo, primaryMat);
      top.position.y = creamH * 0.5 + waferH * 0.5;
      bot.castShadow = top.castShadow = true;
      bot.receiveShadow = top.receiveShadow = true;
      g.add(bot, mid, top);
      topY = creamH * 0.5 + waferH;
      break;
    }

    case "bar": {
      const base = new Mesh(createRoundedSlabGeo(w, h, d, 0.1, 0.18), primaryMat);
      base.castShadow = true;
      base.receiveShadow = true;
      g.add(base);
      // Molded segment grooves on longer bars (chocolate / protein bar look)
      const segs = Math.max(2, Math.min(5, Math.round(w / Math.max(0.12, d * 0.85))));
      const segW = (w * 0.88) / segs - 0.018;
      if (segW > 0.04) {
        const segGeo = createRoundedSlabGeo(segW, h * 0.34, d * 0.84, 0.16, 0.16);
        const segMat = recipe.hasSecondColor && surface === "frosted" ? secondaryMat : primaryMat;
        for (let i = 0; i < segs; i += 1) {
          const sx = ((i + 0.5) / segs - 0.5) * w * 0.88;
          const m = new Mesh(segGeo, segMat);
          m.position.set(sx, h * 0.42, 0);
          g.add(m);
        }
        topY = h * 0.59;
      } else {
        topY = h * 0.5;
      }
      break;
    }

    case "cube": {
      const cube = new Mesh(createRoundedSlabGeo(w, h, d, 0.14, 0.16), primaryMat);
      cube.castShadow = true;
      cube.receiveShadow = true;
      g.add(cube);
      if (recipe.hasSecondColor) {
        const cap = new Mesh(createRoundedSlabGeo(w * 0.96, h * 0.22, d * 0.96, 0.14, 0.12), secondaryMat);
        cap.position.y = h * 0.4;
        g.add(cap);
        topY = h * 0.51;
      }
      break;
    }

    case "ball": {
      const rx = w * 0.5;
      const ry = h * 0.5;
      const rz = d * 0.5;
      const sph = new Mesh(new SphereGeometry(1, 14, 10), primaryMat);
      sph.scale.set(rx, ry, rz);
      sph.castShadow = true;
      sph.receiveShadow = true;
      g.add(sph);
      topY = ry * 0.92;
      break;
    }

    case "cone": {
      const r = Math.min(w, d) * 0.48;
      const coneH = Math.max(0.28, h * 0.72);
      const coneMat = recipe.hasSecondColor ? secondaryMat : getRecipeMaterial(pool, 0xd49c56, "crumbly", { seedTag });
      const coneMesh = new Mesh(new ConeGeometry(r, coneH, 14, 1, false), coneMat);
      coneMesh.rotation.x = Math.PI; // point down
      coneMesh.position.y = -h * 0.14;
      coneMesh.castShadow = true;
      coneMesh.receiveShadow = true;
      g.add(coneMesh);
      const scoopR = r * 1.02;
      const scoop = new Mesh(new SphereGeometry(scoopR, 14, 10), primaryMat);
      scoop.scale.set(1, 0.85, 1);
      scoop.position.y = coneH * 0.36;
      scoop.castShadow = true;
      g.add(scoop);
      const rim = new Mesh(new TorusGeometry(r * 0.96, r * 0.12, 6, 14), coneMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = coneH * 0.34;
      g.add(rim);
      topY = coneH * 0.36 + scoopR * 0.82;
      break;
    }

    case "cylinder": {
      const r = Math.min(w, d) * 0.5;
      const cyl = new Mesh(new CylinderGeometry(r, r, h, 16), primaryMat);
      cyl.castShadow = true;
      cyl.receiveShadow = true;
      g.add(cyl);
      if (recipe.hasSecondColor) {
        const band = new Mesh(new CylinderGeometry(r * 1.01, r * 1.01, h * 0.36, 16), secondaryMat);
        g.add(band);
      }
      topY = h * 0.5;
      break;
    }

    case "bottle": {
      // Plain solid/banded bottle profile — ZERO text, brand names, or logos
      const r = Math.min(w, d) * 0.5;
      const pts = [
        [0, 0],
        [r * 0.86, 0],
        [r, h * 0.08],
        [r, h * 0.62],
        [r * 0.72, h * 0.76],
        [r * 0.36, h * 0.84],
        [r * 0.36, h * 0.92],
        [r * 0.42, h * 0.93],
        [r * 0.42, h],
        [0, h]
      ].map(([x, y]) => new Vector2(x, y));
      const bodyGeo = new LatheGeometry(pts, 18);
      const body = new Mesh(bodyGeo, getRecipeMaterial(pool, c0, surface === "crumbly" ? "glossy" : surface, { allowNoise: false }));
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);
      // Plain horizontal color band label (solid color only!)
      const bandColor = recipe.hasSecondColor ? c1 : shiftColor(c0, 0.72);
      const band = new Mesh(
        new CylinderGeometry(r * 1.015, r * 1.015, h * 0.32, 18, 1, true),
        getRecipeMaterial(pool, bandColor, "smooth", { roughness: 0.48, clearcoat: 0.12, allowNoise: false })
      );
      band.position.y = h * 0.38;
      g.add(band);
      if (recipe.hasThirdColor) {
        const stripe = new Mesh(
          new CylinderGeometry(r * 1.022, r * 1.022, h * 0.06, 18, 1, true),
          getRecipeMaterial(pool, c2, "smooth", { roughness: 0.48, clearcoat: 0.12, allowNoise: false })
        );
        stripe.position.y = h * 0.48;
        g.add(stripe);
      }
      // Cap
      const capHex = recipe.hasThirdColor ? c2 : bandColor;
      const cap = new Mesh(
        new CylinderGeometry(r * 0.44, r * 0.44, h * 0.11, 14),
        getRecipeMaterial(pool, capHex, "smooth", { roughness: 0.35, clearcoat: 0.25, allowNoise: false })
      );
      cap.position.y = h * 0.96;
      cap.castShadow = true;
      g.add(cap);
      topY = h;
      break;
    }

    case "can": {
      // Plain solid/banded aluminum beverage can — ZERO text, brand names, or logos
      const r = Math.min(w, d) * 0.5;
      const pts = [
        [0, 0],
        [r * 0.8, 0],
        [r * 0.94, h * 0.06],
        [r, h * 0.12],
        [r, h * 0.86],
        [r * 0.88, h * 0.96],
        [r * 0.91, h],
        [r * 0.82, h],
        [r * 0.78, h * 0.96],
        [0, h * 0.96]
      ].map(([x, y]) => new Vector2(x, y));
      const body = new Mesh(
        new LatheGeometry(pts, 20),
        getRecipeMaterial(pool, c0, "glossy", { metalness: 0.42, roughness: 0.24, allowNoise: false })
      );
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);
      // Plain metal top lid + tab hint
      const lidMat = getRecipeMaterial(pool, 0xd4d8dc, "smooth", { metalness: 0.85, roughness: 0.22, allowNoise: false });
      const lid = new Mesh(new CylinderGeometry(r * 0.82, r * 0.82, 0.018, 18), lidMat);
      lid.position.y = h * 0.96;
      const tab = new Mesh(new BoxGeometry(r * 0.28, 0.02, r * 0.44), lidMat);
      tab.position.set(0, h * 0.98, r * 0.08);
      g.add(lid, tab);
      if (recipe.hasSecondColor) {
        const band = new Mesh(
          new CylinderGeometry(r * 1.01, r * 1.01, h * 0.28, 20, 1, true),
          getRecipeMaterial(pool, c1, "smooth", { roughness: 0.34, metalness: 0.25, allowNoise: false })
        );
        band.position.y = h * 0.5;
        g.add(band);
      }
      topY = h;
      break;
    }

    case "cup": {
      const rTop = Math.min(w, d) * 0.5;
      const rBot = rTop * 0.74;
      const shellPts = [
        [0, 0],
        [rBot, 0],
        [rTop, h * 0.92],
        [rTop * 1.05, h * 0.96],
        [rTop * 1.0, h],
        [rTop * 0.9, h * 0.92],
        [rBot * 0.88, h * 0.08],
        [0, h * 0.08]
      ].map(([x, y]) => new Vector2(x, y));
      const cupMat = getRecipeMaterial(pool, recipe.hasSecondColor ? c1 : 0xf4f0e8, "smooth", { allowNoise: false });
      const cup = new Mesh(new LatheGeometry(shellPts, 18), cupMat);
      cup.castShadow = true;
      cup.receiveShadow = true;
      g.add(cup);
      const fillR = rTop * 0.89;
      const fill = new Mesh(new SphereGeometry(fillR, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), primaryMat);
      fill.scale.set(1, 0.38, 1);
      fill.position.y = h * 0.82;
      g.add(fill);
      topY = h * 0.82 + fillR * 0.34;
      break;
    }

    case "bowl": {
      const rTop = Math.min(w, d) * 0.5;
      const rBot = rTop * 0.58;
      const shellPts = [
        [0, 0],
        [rBot, 0],
        [rTop * 0.94, h * 0.45],
        [rTop, h * 0.95],
        [rTop * 1.04, h],
        [rTop * 0.92, h * 0.95],
        [rBot * 0.88, h * 0.14],
        [0, h * 0.14]
      ].map(([x, y]) => new Vector2(x, y));
      const bowlMat = getRecipeMaterial(pool, recipe.hasSecondColor ? c1 : 0xe9e6df, "smooth", { allowNoise: false });
      const bowl = new Mesh(new LatheGeometry(shellPts, 20), bowlMat);
      bowl.castShadow = true;
      bowl.receiveShadow = true;
      g.add(bowl);
      const content = new Mesh(new CircleGeometry(rTop * 0.9, 18), primaryMat);
      content.rotation.x = -Math.PI / 2;
      content.position.y = h * 0.82;
      g.add(content);
      topY = h * 0.84;
      break;
    }

    case "packet": {
      // Plain solid + color-band pillow pouch — ZERO text, brand names, or logos
      const pktH = Math.max(h, d * 1.05);
      const pktD = Math.min(d, h * 0.52);
      const pktGeo = createPillowPacketGeo(w, pktH, Math.max(0.14, pktD));
      const pktMat = getRecipeMaterial(pool, c0, surface === "crumbly" ? "glossy" : surface, {
        roughness: 0.28,
        clearcoat: 0.45,
        metalness: 0.08,
        allowNoise: false
      });
      const body = new Mesh(pktGeo, pktMat);
      body.rotation.x = -Math.PI / 2; // rests flat on the tray
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);
      if (recipe.hasSecondColor) {
        const band = new Mesh(
          new BoxGeometry(w * 0.96, pktH * 0.24, Math.max(0.16, pktD * 0.92)),
          getRecipeMaterial(pool, c1, "smooth", { roughness: 0.34, allowNoise: false })
        );
        band.rotation.x = -Math.PI / 2;
        g.add(band);
      }
      if (recipe.hasThirdColor) {
        const stripe = new Mesh(
          new BoxGeometry(w * 0.94, pktH * 0.08, Math.max(0.17, pktD * 0.96)),
          tertiaryMat
        );
        stripe.rotation.x = -Math.PI / 2;
        stripe.position.z = -pktH * 0.14;
        stripe.position.y = 0.01;
        g.add(stripe);
      }
      topY = pktD * 0.55;
      break;
    }

    case "stick": {
      const len = Math.max(w, d);
      const thick = Math.max(0.055, Math.min(h, Math.min(w, d)));
      const pts = [
        [-len * 0.48, 0, thick * 0.12, thick * 0.42],
        [-len * 0.18, thick * 0.18, -thick * 0.15, thick * 0.5],
        [len * 0.18, -thick * 0.1, thick * 0.18, thick * 0.48],
        [len * 0.48, thick * 0.05, -thick * 0.1, thick * 0.38]
      ];
      const stick = new Mesh(createCurvedTubeGeo(pts, 6), primaryMat);
      stick.castShadow = true;
      stick.receiveShadow = true;
      g.add(stick);
      topY = thick * 0.52;
      break;
    }

    case "roll": {
      const len = Math.max(w, d);
      const r = Math.max(0.09, Math.min(h, Math.min(w, d)) * 0.5);
      const body = new Mesh(new CylinderGeometry(r, r * 0.95, len, 14), primaryMat);
      body.rotation.z = Math.PI / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);
      // Filling peek on both ends
      const endGeo = new CylinderGeometry(r * 0.72, r * 0.72, 0.04, 12);
      const end1 = new Mesh(endGeo, secondaryMat);
      end1.rotation.z = Math.PI / 2;
      end1.position.x = len * 0.49;
      const end2 = new Mesh(endGeo, secondaryMat);
      end2.rotation.z = Math.PI / 2;
      end2.position.x = -len * 0.49;
      g.add(end1, end2);
      topY = r;
      break;
    }

    case "wedge": {
      const wedge = new Mesh(createWedgeGeo(w, h, d), primaryMat);
      wedge.castShadow = true;
      wedge.receiveShadow = true;
      g.add(wedge);
      // Back crust edge in secondary color (pizza slice / cake sponge edge)
      const crustH = h * 1.18;
      const crust = new Mesh(createRoundedSlabGeo(w * 0.98, crustH, Math.max(0.06, d * 0.18), 0.35, 0.25), secondaryMat);
      crust.position.set(0, h * 0.08, -d * 0.42);
      crust.castShadow = true;
      g.add(crust);
      topY = h * 0.5;
      break;
    }

    case "slice": {
      const slice = new Mesh(createSliceGeo(w, h, d), primaryMat);
      slice.castShadow = true;
      slice.receiveShadow = true;
      g.add(slice);
      if (recipe.hasSecondColor) {
        const edge = new Mesh(createRoundedSlabGeo(w * 0.92, h * 0.22, d * 0.88, 0.18, 0.15), secondaryMat);
        edge.position.y = h * 0.44;
        g.add(edge);
        topY = h * 0.55;
      } else {
        topY = h * 0.5;
      }
      break;
    }

    case "disc": {
      const r = Math.min(w, d) * 0.5;
      const disc = new Mesh(new CylinderGeometry(r, r * 0.96, h, 20), primaryMat);
      disc.castShadow = true;
      disc.receiveShadow = true;
      g.add(disc);
      topY = h * 0.5;
      break;
    }

    case "ring": {
      const major = Math.min(w, d) * 0.34;
      const tube = Math.max(0.045, Math.min(h * 0.5, major * 0.48));
      const torus = new Mesh(new TorusGeometry(major, tube, 10, 18), primaryMat);
      torus.rotation.x = Math.PI / 2;
      torus.castShadow = true;
      torus.receiveShadow = true;
      g.add(torus);
      topY = tube * 0.9;
      break;
    }

    case "chips_pile": {
      const moundR = Math.min(w, d) * 0.46;
      const mound = new Mesh(new SphereGeometry(moundR * 0.82, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), secondaryMat);
      mound.scale.set(w / Math.max(0.1, moundR * 2), h / Math.max(0.1, moundR * 1.1), d / Math.max(0.1, moundR * 2));
      g.add(mound);
      const chipGeo = createWavyChipGeo(Math.max(0.12, moundR * 0.36), Math.max(0.09, moundR * 0.28), 0.015);
      const chipCount = 16;
      const im = new InstancedMesh(chipGeo, primaryMat, chipCount);
      const dummy = new Object3D();
      for (let i = 0; i < chipCount; i += 1) {
        const a = (i / chipCount) * Math.PI * 2 + rnd() * 0.5;
        const rad = Math.sqrt(rnd()) * moundR * 0.82;
        const px = Math.cos(a) * rad * (w / Math.max(0.1, Math.min(w, d)));
        const pz = Math.sin(a) * rad * (d / Math.max(0.1, Math.min(w, d)));
        const py = Math.max(0.03, (1 - (rad / moundR) ** 2) * h * 0.86);
        dummy.position.set(px, py, pz);
        dummy.rotation.set((rnd() - 0.5) * 1.1, rnd() * Math.PI * 2, (rnd() - 0.5) * 1.1);
        dummy.scale.setScalar(0.8 + rnd() * 0.42);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      }
      im.castShadow = true;
      g.add(im);
      topY = h * 0.88;
      break;
    }

    case "noodles": {
      const moundR = Math.min(w, d) * 0.46;
      const base = new Mesh(new SphereGeometry(moundR * 0.86, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), primaryMat);
      base.scale.set(1, h / Math.max(0.1, moundR), 1);
      g.add(base);
      const strandCount = 14;
      const strandR = Math.max(0.018, moundR * 0.06);
      for (let i = 0; i < strandCount; i += 1) {
        const a0 = (i / strandCount) * Math.PI * 2 + rnd() * 0.35;
        const pts = [];
        for (let k = 0; k <= 5; k += 1) {
          const t = k / 5;
          const ang = a0 + t * 2.2;
          const rad = (0.18 + Math.sin(t * Math.PI) * 0.65) * moundR;
          const wave = Math.sin(t * Math.PI * 3 + i) * 0.05;
          const py = Math.max(0.03, (1 - (rad / moundR) * 0.65) * h * 0.92 + wave);
          pts.push([Math.cos(ang) * rad, py, Math.sin(ang) * rad, strandR]);
        }
        const strand = new Mesh(createCurvedTubeGeo(pts, 5), i % 3 === 0 ? secondaryMat : primaryMat);
        strand.castShadow = true;
        g.add(strand);
      }
      topY = h * 0.92;
      break;
    }

    case "grains": {
      const moundR = Math.min(w, d) * 0.46;
      const base = new Mesh(new SphereGeometry(moundR * 0.88, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), primaryMat);
      base.scale.set(w / Math.max(0.1, moundR * 2), h / Math.max(0.1, moundR * 1.15), d / Math.max(0.1, moundR * 2));
      g.add(base);
      const grainGeo = new CylinderGeometry(0.014, 0.014, 0.095, 5);
      const grainCount = 48;
      const im = new InstancedMesh(grainGeo, secondaryMat, grainCount);
      const dummy = new Object3D();
      for (let i = 0; i < grainCount; i += 1) {
        const a = rnd() * Math.PI * 2;
        const rad = Math.sqrt(rnd()) * moundR * 0.86;
        const px = Math.cos(a) * rad;
        const pz = Math.sin(a) * rad;
        const py = Math.max(0.02, (1 - (rad / moundR) ** 2) * h * 0.84 + 0.015);
        dummy.position.set(px, py, pz);
        dummy.rotation.set(Math.PI / 2 + (rnd() - 0.5) * 0.6, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.6);
        dummy.scale.setScalar(0.8 + rnd() * 0.5);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      }
      g.add(im);
      topY = h * 0.85;
      break;
    }

    case "liquid": {
      const r = Math.min(w, d) * 0.48;
      const poolDisc = new Mesh(
        new CylinderGeometry(r, r, Math.max(0.08, h * 0.3), 18),
        getRecipeMaterial(pool, c0, "glossy", { allowNoise: false })
      );
      poolDisc.receiveShadow = true;
      g.add(poolDisc);
      topY = Math.max(0.04, h * 0.15);
      break;
    }

    case "leaf_pile": {
      const moundR = Math.min(w, d) * 0.46;
      const leafGeo = createWavyChipGeo(moundR * 0.42, moundR * 0.28, 0.012);
      const countLeaves = 14;
      const im = new InstancedMesh(leafGeo, primaryMat, countLeaves);
      const dummy = new Object3D();
      for (let i = 0; i < countLeaves; i += 1) {
        const a = (i / countLeaves) * Math.PI * 2 + rnd() * 0.4;
        const rad = Math.sqrt(rnd()) * moundR * 0.65;
        const py = 0.04 + (1 - rad / moundR) * h * 0.65;
        dummy.position.set(Math.cos(a) * rad, py, Math.sin(a) * rad);
        dummy.rotation.set((rnd() - 0.5) * 0.9, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.9);
        dummy.scale.setScalar(0.75 + rnd() * 0.5);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      }
      im.castShadow = true;
      g.add(im);
      topY = h * 0.72;
      break;
    }

    case "lump":
    default: {
      const rx = w * 0.46;
      const ry = h * 0.46;
      const rz = d * 0.46;
      const main = new Mesh(new SphereGeometry(1, 12, 9), primaryMat);
      main.scale.set(rx, ry, rz);
      main.castShadow = true;
      main.receiveShadow = true;
      g.add(main);
      const lobeCount = 3;
      for (let i = 0; i < lobeCount; i += 1) {
        const a = (i / lobeCount) * Math.PI * 2 + rnd() * 0.6;
        const lobe = new Mesh(new SphereGeometry(1, 8, 7), i === 0 ? primaryMat : secondaryMat);
        lobe.scale.set(rx * 0.56, ry * 0.54, rz * 0.52);
        lobe.position.set(Math.cos(a) * rx * 0.42, -ry * 0.08 + rnd() * ry * 0.16, Math.sin(a) * rz * 0.42);
        lobe.castShadow = true;
        g.add(lobe);
      }
      topY = ry * 0.92;
      break;
    }
  }

  attachToppings(g, recipe, { w, h, d, shape, topY }, rnd, pool);
  return g;
}

function getArrangementOffsets(count, w, d, shape) {
  const n = Math.max(1, Math.round(Number(count) || 1));
  const isStackable = FLAT_STACKABLE_SHAPES.has(shape);
  const gapX = w * 0.96;
  const gapZ = d * 0.92;

  if (SINGLE_MASS_SHAPES.has(shape)) {
    return [[0, 0, 0, 0]];
  }
  if (n === 1) {
    return [[0, 0, 0, 0.22]];
  }
  if (n === 2) {
    return [
      [-gapX * 0.54, 0, 0.04, -0.14],
      [gapX * 0.54, 0, -0.04, 0.18]
    ];
  }
  if (n === 3) {
    return [
      [-gapX * 0.62, 0, gapZ * 0.22, -0.22],
      [gapX * 0.62, 0, gapZ * 0.2, 0.24],
      [0, 0, -gapZ * 0.34, 0.08]
    ];
  }
  if (n === 4) {
    return [
      [-gapX * 0.54, 0, -gapZ * 0.46, -0.15],
      [gapX * 0.54, 0, -gapZ * 0.44, 0.18],
      [-gapX * 0.52, 0, gapZ * 0.46, 0.12],
      [gapX * 0.52, 0, gapZ * 0.44, -0.2]
    ];
  }
  if (n === 5) {
    if (isStackable) {
      // Fan 5 flat biscuits/slices cleanly in two offset rows so all 5 remain clearly visible
      return [
        [-gapX * 0.78, 0, -gapZ * 0.38, -0.24],
        [0, 0, -gapZ * 0.36, 0.06],
        [gapX * 0.78, 0, -gapZ * 0.38, 0.2],
        [-gapX * 0.42, 0, gapZ * 0.4, 0.14],
        [gapX * 0.42, 0, gapZ * 0.4, -0.16]
      ];
    }
    return [
      [-gapX * 0.74, 0, -gapZ * 0.42, -0.18],
      [gapX * 0.74, 0, -gapZ * 0.42, 0.24],
      [0, 0, 0, 0.05],
      [-gapX * 0.72, 0, gapZ * 0.42, 0.16],
      [gapX * 0.72, 0, gapZ * 0.42, -0.12]
    ];
  }

  // count > 5: render a neat pile / stack
  if (isStackable) {
    const stackH = Math.min(7, n);
    const out = [];
    const stepY = shape === "bar" ? 0.13 : 0.14;
    for (let i = 0; i < stackH; i += 1) {
      const fanX = (i - (stackH - 1) / 2) * (w * 0.08);
      const fanZ = ((i % 2) - 0.5) * (d * 0.06);
      out.push([fanX, i * stepY, fanZ, (i - 2) * 0.12]);
    }
    return out;
  }

  // Neat 2-tier pile (5 bottom + up to 3 resting cleanly on top)
  const topCount = Math.min(3, Math.max(1, n - 5));
  const out = [
    [-gapX * 0.56, 0, -gapZ * 0.38, -0.2],
    [gapX * 0.56, 0, -gapZ * 0.38, 0.22],
    [-gapX * 0.56, 0, gapZ * 0.38, 0.18],
    [gapX * 0.56, 0, gapZ * 0.38, -0.16],
    [0, 0, 0, 0.05]
  ];
  for (let i = 0; i < topCount; i += 1) {
    const a = (i / topCount) * Math.PI * 2 + 0.4;
    out.push([Math.cos(a) * gapX * 0.28, 0.26, Math.sin(a) * gapZ * 0.24, a]);
  }
  return out;
}

function computeGroupBounds(root) {
  root.updateMatrixWorld(true);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxR = 0;

  const push = (x, y, z) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    const r = Math.hypot(x, z);
    if (r > maxR) maxR = r;
  };

  const pushM = (x, y, z, m) => {
    push(
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14]
    );
  };

  const walk = (obj) => {
    if (!obj || obj.visible === false) return;
    if (obj.isMesh && obj.geometry) {
      const geo = obj.geometry;
      const mw = obj.matrixWorld.elements;
      if (obj.isInstancedMesh) {
        if (!geo.boundingBox) geo.computeBoundingBox();
        const bb = geo.boundingBox;
        if (bb) {
          const corners = [
            [bb.min.x, bb.min.y, bb.min.z],
            [bb.max.x, bb.min.y, bb.min.z],
            [bb.min.x, bb.max.y, bb.min.z],
            [bb.max.x, bb.max.y, bb.min.z],
            [bb.min.x, bb.min.y, bb.max.z],
            [bb.max.x, bb.min.y, bb.max.z],
            [bb.min.x, bb.max.y, bb.max.z],
            [bb.max.x, bb.max.y, bb.max.z]
          ];
          const imArr = obj.instanceMatrix.array;
          for (let i = 0; i < obj.count; i += 1) {
            const o = i * 16;
            for (let c = 0; c < 8; c += 1) {
              const [lx, ly, lz] = corners[c];
              pushM(
                imArr[o] * lx + imArr[o + 4] * ly + imArr[o + 8] * lz + imArr[o + 12],
                imArr[o + 1] * lx + imArr[o + 5] * ly + imArr[o + 9] * lz + imArr[o + 13],
                imArr[o + 2] * lx + imArr[o + 6] * ly + imArr[o + 10] * lz + imArr[o + 14],
                mw
              );
            }
          }
        }
      } else {
        const pAttr = geo.attributes?.position;
        if (pAttr) {
          for (let i = 0; i < pAttr.count; i += 1) {
            pushM(pAttr.getX(i), pAttr.getY(i), pAttr.getZ(i), mw);
          }
        }
      }
    }
    if (Array.isArray(obj.children)) {
      for (let i = 0; i < obj.children.length; i += 1) walk(obj.children[i]);
    }
  };

  walk(root);
  return { minX, maxX, minY, maxY, minZ, maxZ, maxR };
}

function fitAndGroundRecipeGroup(root, inner, slotInfo) {
  const area = slotInfo?.area || "big";
  const yBase = Number.isFinite(slotInfo?.yBase)
    ? slotInfo.yBase
    : area === "beside_tray"
      ? -0.5
      : area === "well"
        ? -0.44
        : -0.34;

  const b0 = computeGroupBounds(root);
  if (!Number.isFinite(b0.minY)) return root;

  const cx = (b0.minX + b0.maxX) * 0.5;
  const cz = (b0.minZ + b0.maxZ) * 0.5;
  const spanX = Math.max(1e-5, (b0.maxX - b0.minX) * 0.5);
  const spanZ = Math.max(1e-5, (b0.maxZ - b0.minZ) * 0.5);
  const totalH = Math.max(1e-5, b0.maxY - b0.minY);

  if (area === "well") {
    const r = Number.isFinite(slotInfo?.radius) ? slotInfo.radius : 0.62;
    const maxR = Math.max(0.2, r * 0.86);
    inner.position.x -= cx;
    inner.position.z -= cz;
    const b1 = computeGroupBounds(root);
    const maxAxis = Math.max(1e-5, (b1.maxX - b1.minX) * 0.5, (b1.maxZ - b1.minZ) * 0.5);
    const maxH = 1.05;
    const s = Math.min(1, maxR / Math.max(1e-5, b1.maxR), maxR / maxAxis, maxH / totalH);
    if (s < 1) {
      inner.scale.multiplyScalar(s);
      inner.position.x *= s;
      inner.position.z *= s;
    }
  } else if (area === "beside_tray") {
    const maxR = Number.isFinite(slotInfo?.radius) ? slotInfo.radius : 0.52;
    const maxH = 2.45;
    inner.position.x -= cx;
    inner.position.z -= cz;
    const b1 = computeGroupBounds(root);
    const maxAxis = Math.max(1e-5, (b1.maxX - b1.minX) * 0.5, (b1.maxZ - b1.minZ) * 0.5);
    const s = Math.min(1, maxR / Math.max(1e-5, b1.maxR), maxR / maxAxis, maxH / totalH);
    if (s < 1) {
      inner.scale.multiplyScalar(s);
      inner.position.x *= s;
      inner.position.z *= s;
    }
  } else if (Number(slotInfo?.totalSlots) >= 4) {
    const halfW = Number.isFinite(slotInfo?.halfWidth) ? slotInfo.halfWidth : 1.72;
    const halfD = Number.isFinite(slotInfo?.halfDepth) ? slotInfo.halfDepth : 0.86;
    const targetX = Math.max(0.2, halfW * 0.85);
    const targetZ = Math.max(0.2, halfD * 0.85);
    const maxH = 1.15;
    const s = Math.min(targetX / spanX, targetZ / spanZ, maxH / totalH);
    inner.scale.multiplyScalar(s);
    inner.position.x = -cx * s;
    inner.position.z = -cz * s;
  } else {
    const limX = Math.max(0.25, (Number.isFinite(slotInfo?.halfWidth) ? slotInfo.halfWidth : 1.72) - 0.04);
    const limZ = Math.max(0.25, (Number.isFinite(slotInfo?.halfDepth) ? slotInfo.halfDepth : 0.86) - 0.04);
    const maxH = 1.35;
    const s = Math.min(1, limX / spanX, limZ / spanZ, maxH / totalH);
    inner.scale.multiplyScalar(s);
    inner.position.x = -cx * s;
    inner.position.z = -cz * s;
  }

  const bFinal = computeGroupBounds(root);
  if (Number.isFinite(bFinal.minY)) {
    inner.position.y += yBase - bFinal.minY;
    root.updateMatrixWorld(true);
  }
  return root;
}

/**
 * Builds a liquid surface inside the steel glass matching a ShapeRecipe's colors & toppings.
 */
export function buildRecipeLiquidInGlass(pool, rawRecipe, slotInfo = {}, itemName = "") {
  const recipe = normalizeRecipe(rawRecipe);
  const seed = hashRecipeSeed(itemName, recipe);
  const rnd = makeRng(seed);
  const r = Number.isFinite(slotInfo?.radius) ? slotInfo.radius : 0.46;
  const y = Number.isFinite(slotInfo?.yBase) ? slotInfo.yBase : 1.12;

  const g = new Group();
  g.userData.recipeBaseShape = "liquid";
  g.userData.recipeSeed = seed;

  const liqMat = getRecipeMaterial(pool, recipe.colors[0], "glossy", {
    roughness: 0.12,
    clearcoat: 0.92,
    allowNoise: false
  });
  const liq = new Mesh(new CircleGeometry(r, 24), liqMat);
  liq.rotation.x = -Math.PI / 2;
  liq.position.y = y;
  g.add(liq);

  // Add subtle foam/cream ring when frosted or secondary color is bright/creamy
  if (recipe.surface === "frosted" || (recipe.hasSecondColor && luminance(recipe.colors[1]) > 0.72)) {
    const foamMat = getRecipeMaterial(pool, recipe.colors[1], "crumbly", {
      roughness: 0.65,
      clearcoat: 0.12,
      allowNoise: false
    });
    const foam = new Mesh(new TorusGeometry(r * 0.78, r * 0.12, 6, 20), foamMat);
    foam.rotation.x = Math.PI / 2;
    foam.scale.set(1, 1, 0.35);
    foam.position.y = y + 0.008;
    g.add(foam);
  }

  // Tiny fizz/sparkle ring for soda/cold drinks (glossy + dark color or second color)
  if (recipe.toppings.length > 0) {
    attachToppings(
      g,
      recipe,
      { w: r * 1.9, h: 0.04, d: r * 1.9, shape: "liquid", topY: y + 0.01 },
      rnd,
      pool
    );
  }

  return g;
}

/**
 * Builds a crisp, grounded, compartment-clamped 3D Group for ANY validated ShapeRecipe.
 */
export function buildRecipeFoodMesh(pool, rawRecipe, { count = 1, itemName = "", slotInfo = {} } = {}) {
  const recipe = normalizeRecipe(rawRecipe);
  if (slotInfo?.area === "glass" || recipe.baseShape === "liquid") {
    return buildRecipeLiquidInGlass(pool, rawRecipe, slotInfo, itemName);
  }

  const seed = hashRecipeSeed(itemName, recipe);
  const rnd = makeRng(seed);
  const rawCount = Math.max(1, Math.round(Number(count) || 1));

  // Scale real cm dimensions proportionally into tray world units with gentle readability floor
  const w = Math.max(0.28, Math.min(2.4, recipe.sizeCm.width * CM_TO_WORLD));
  const h = Math.max(0.09, Math.min(2.45, recipe.sizeCm.height * CM_TO_WORLD));
  const d = Math.max(0.28, Math.min(2.4, recipe.sizeCm.depth * CM_TO_WORLD));
  const dims = { w, h, d };

  const root = new Group();
  const inner = new Group();
  root.add(inner);

  const offsets = getArrangementOffsets(rawCount, w, d, recipe.baseShape);
  const effectiveCount = offsets.length;
  const stackMode = rawCount > 5 && !SINGLE_MASS_SHAPES.has(recipe.baseShape);

  for (let i = 0; i < effectiveCount; i += 1) {
    const [dx, dy, dz, baseRy] = offsets[i];
    const piece = buildSingleShapePiece(pool, recipe, dims, rnd, (seed + i) % 17);
    const jitterRy = effectiveCount > 1 ? (rnd() - 0.5) * 0.22 : (rnd() - 0.5) * 0.14;
    piece.position.set(dx, dy * (h + 0.08) + (dy > 0 && FLAT_STACKABLE_SHAPES.has(recipe.baseShape) ? 0 : 0), dz);
    if (stackMode && FLAT_STACKABLE_SHAPES.has(recipe.baseShape)) {
      piece.position.y = i * Math.max(h * 0.96, 0.075);
    } else if (stackMode && dy > 0) {
      piece.position.y = Math.max(h * 0.85, 0.24);
    }
    if (recipe.baseShape !== "bottle" && recipe.baseShape !== "can") {
      piece.rotation.y = baseRy + jitterRy;
    }
    piece.userData.isRecipePiece = true;
    inner.add(piece);
  }

  root.userData.recipeBaseShape = recipe.baseShape;
  root.userData.recipeSurface = recipe.surface;
  root.userData.recipeSeed = seed;
  root.userData.recipePieceCount = effectiveCount;
  root.userData.recipeIsPile = stackMode;

  return fitAndGroundRecipeGroup(root, inner, slotInfo);
}
