import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  RingGeometry,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector2
} from "three";
import { getBigCountedOffsets } from "./dishMapper.js";

const DRY_KIND_LIST = [
  // Flatbreads (19)
  "chapati",
  "butter_chapati",
  "tandoori_roti",
  "naan",
  "butter_naan",
  "plain_paratha",
  "aloo_paratha",
  "gobi_paratha",
  "paneer_paratha",
  "methi_paratha",
  "laccha_paratha",
  "onion_paratha",
  "puri",
  "bhatura",
  "kulcha",
  "missi_roti",
  "bhakri",
  "bread",
  "bread_toast",

  // Crisp sides (3)
  "papad",
  "fried_papad",
  "fryums",

  // Rice & grains (18)
  "rice",
  "jeera_rice",
  "pulao",
  "peas_pulao",
  "biryani",
  "khichdi",
  "curd_rice",
  "lemon_rice",
  "tamarind_rice",
  "tomato_rice",
  "fried_rice",
  "poha",
  "upma",
  "vermicelli",
  "pongal",
  "daliya",
  "oats",
  "cornflakes",

  // South Indian & tawa (7)
  "dosa",
  "masala_dosa",
  "uttapam",
  "idli",
  "vada",
  "vada_sambar",
  "chilla",

  // Snacks & dry mains (22)
  "samosa",
  "kachori",
  "pakora",
  "bread_pakora",
  "cutlet",
  "vada_pav",
  "bonda",
  "sandwich",
  "burger",
  "roll",
  "momos",
  "fries",
  "dhokla",
  "bhel",
  "peanuts",
  "chickpeas",
  "sprouts",
  "corn",
  "boondi",
  "chowmein",
  "maggi",
  "pasta",
  "pav_bhaji",
  "misal_pav",
  "chole_bhature",
  "puff",

  // Eggs & dry meats (10)
  "boiled_egg",
  "omelette",
  "egg_bhurji",
  "paneer_bhurji",
  "paneer_tikka",
  "chicken_dry",
  "chicken_tikka",
  "fried_chicken",
  "chilli_chicken",
  "fish_fry",

  // Dry sweets, fruits & salad (10)
  "gulab_jamun",
  "rasgulla",
  "jalebi",
  "laddu",
  "barfi",
  "banana",
  "apple",
  "whole_fruit",
  "cut_fruit",
  "salad"
];

export const DRY_FOOD_KINDS = Object.freeze(new Set(DRY_KIND_LIST));

// Deterministic fallback PRNG when caller omits rnd
function makeRng(initialSeed = 17) {
  let s = initialSeed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function clampCount(count, max = 5) {
  const n = Number(count);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(max, Math.max(1, Math.round(n)));
}

function canUseCanvas() {
  return typeof document !== "undefined" && typeof document.createElement === "function";
}

function getOptionalTex(pool, key, drawFn, size = 256) {
  if (!canUseCanvas()) return null;
  return pool.getTex(key, () => {
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext?.("2d");
    if (ctx) {
      drawFn(ctx, size);
    }
    const tex = new CanvasTexture(c);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  });
}

function roundedRectShape(w, h, r, Ctor = Shape) {
  const s = new Ctor();
  const x = -w / 2;
  const y = -h / 2;
  const cr = Math.min(r, w / 2 - 0.001, h / 2 - 0.001);
  s.moveTo(x + cr, y);
  s.lineTo(x + w - cr, y);
  s.quadraticCurveTo(x + w, y, x + w, y + cr);
  s.lineTo(x + w, y + h - cr);
  s.quadraticCurveTo(x + w, y + h, x + w - cr, y + h);
  s.lineTo(x + cr, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - cr);
  s.lineTo(x, y + cr);
  s.quadraticCurveTo(x, y, x + cr, y);
  return s;
}

function createRoundedCubeGeometry(size, bevel = size * 0.14, depthFactor = 0.72) {
  const inner = Math.max(0.02, size - bevel * 2);
  const shape = roundedRectShape(inner, inner, bevel * 0.6);
  const geo = new ExtrudeGeometry(shape, {
    depth: inner * depthFactor,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 6
  });
  geo.center();
  return geo;
}

// Tapered 5-sided smooth rice/grain geometry (10 triangles per instance)
function createGrainGeometry(radius = 0.024, halfLen = 0.056) {
  const seg = 5;
  const positions = [0, halfLen, 0, 0, -halfLen, 0];
  const indices = [];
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

// Flattened oval poha/cornflake chip geometry
function createFlakeGeometry(rx = 0.052, rz = 0.036, thick = 0.011, curl = 0.012) {
  const seg = 6;
  const positions = [0, curl, 0, 0, -thick + curl * 0.5, 0];
  const indices = [];
  for (let i = 0; i < seg; i += 1) {
    const a = (i / seg) * Math.PI * 2;
    const x = Math.cos(a) * rx;
    const z = Math.sin(a) * rz;
    const y = curl * Math.cos(a * 2) * 0.6;
    positions.push(x, y, z);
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

/**
 * Procedural swept tube along a 3D polyline of [x, y, z, radius] points.
 * Uses parallel transport frames for smooth twist-free curves (jalebi, banana, noodles, pasta, fryums).
 */
function createCurvedTubeGeometry(points, radialSegs = 7, capped = true) {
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
    const len = Math.hypot(tx, ty, tz);
    if (len < 1e-6) {
      tx = 1;
      ty = 0;
      tz = 0;
    } else {
      tx /= len;
      ty /= len;
      tz /= len;
    }
    tangents.push([tx, ty, tz]);
  }

  // Initial normal perpendicular to tangent[0]
  const [t0x, t0y, t0z] = tangents[0];
  let refX = Math.abs(t0y) < 0.9 ? 0 : 1;
  let refY = Math.abs(t0y) < 0.9 ? 1 : 0;
  let refZ = 0;
  let nx = refY * t0z - refZ * t0y;
  let ny = refZ * t0x - refX * t0z;
  let nz = refX * t0y - refY * t0x;
  let nLen = Math.hypot(nx, ny, nz) || 1;
  nx /= nLen;
  ny /= nLen;
  nz /= nLen;

  for (let i = 0; i < count; i += 1) {
    const [px, py, pz, pr] = points[i];
    const [tx, ty, tz] = tangents[i];
    if (i > 0) {
      // Project previous normal orthogonal to current tangent
      const dot = nx * tx + ny * ty + nz * tz;
      nx -= dot * tx;
      ny -= dot * ty;
      nz -= dot * tz;
      nLen = Math.hypot(nx, ny, nz);
      if (nLen < 1e-5) {
        refX = Math.abs(ty) < 0.9 ? 0 : 1;
        refY = Math.abs(ty) < 0.9 ? 1 : 0;
        refZ = 0;
        nx = refY * tz - refZ * ty;
        ny = refZ * tx - refX * tz;
        nz = refX * ty - refY * tx;
        nLen = Math.hypot(nx, ny, nz) || 1;
      }
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;
    }
    // Binormal = T x N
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

  if (capped && count >= 2) {
    const startCenter = pos.length / 3;
    pos.push(points[0][0], points[0][1], points[0][2]);
    for (let j = 0; j < radialSegs; j += 1) {
      const jn = (j + 1) % radialSegs;
      idx.push(startCenter, jn, j);
    }
    const endCenter = pos.length / 3;
    const lastRing = (count - 1) * radialSegs;
    pos.push(points[count - 1][0], points[count - 1][1], points[count - 1][2]);
    for (let j = 0; j < radialSegs; j += 1) {
      const jn = (j + 1) % radialSegs;
      idx.push(endCenter, lastRing + j, lastRing + jn);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Organic flatbread / papad / paratha disc with optional puff, teardrop, wave, spiral ridges, or bumps
function createOrganicDiscGeometry({
  radius = 0.94,
  rings = 12,
  seg = 36,
  seedOffset = 0,
  puffHeight = 0,
  scaleX = 1,
  scaleZ = 1,
  teardrop = 0,
  waveAmp = 0.024,
  waveFreq = 4,
  spiralAmp = 0,
  spiralTurns = 4.5,
  bumpAmp = 0,
  edgeThickness = 0
} = {}) {
  const pos = [];
  const uv = [];
  const idx = [];
  const ph = seedOffset * 1.9 + 0.7;

  const evalPoint = (t, a) => {
    const organic = 1 + 0.018 * Math.sin(a * 3 + ph) + 0.012 * Math.sin(a * 7 + ph);
    let q = t * radius * organic;
    let x = Math.cos(a) * q * scaleX;
    let z = Math.sin(a) * q * scaleZ;
    if (teardrop > 0) {
      // Narrow one end (+X) smoothly like a hand-stretched tandoor naan
      const nx = x / Math.max(0.01, radius * scaleX);
      const pinch = 1 - teardrop * Math.max(0, nx) * 0.55;
      z *= pinch;
      if (nx > 0) x *= 1 + teardrop * 0.25 * nx;
    }
    let y =
      waveAmp * 0.85 * Math.sin(x * 3.1 + ph) * Math.cos(z * 2.7) +
      waveAmp * t * t * Math.sin(a * waveFreq + ph);
    if (puffHeight > 0) {
      y += puffHeight * Math.sqrt(Math.max(0, 1 - t * t));
    }
    if (spiralAmp > 0) {
      const ridge = Math.sin(t * Math.PI * 2 * spiralTurns + a * 0.5);
      y += spiralAmp * (0.5 + 0.5 * ridge) * (0.25 + 0.75 * t);
    }
    if (bumpAmp > 0) {
      const dome = Math.max(0, 1 - t * t * 0.85);
      y +=
        bumpAmp *
        dome *
        (0.55 + 0.45 * Math.sin(x * 6.8 + ph) * Math.cos(z * 6.2 - ph) + 0.3 * Math.sin((x + z) * 9.5));
    }
    return [x, y, z];
  };

  for (let k = 0; k <= rings; k += 1) {
    const t = k / rings;
    for (let j = 0; j <= seg; j += 1) {
      const a = (j / seg) * Math.PI * 2;
      const [x, y, z] = evalPoint(t, a);
      pos.push(x, y, z);
      uv.push(0.5 + x / (radius * scaleX * 2.15), 0.5 + z / (radius * scaleZ * 2.15));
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

  // Optional crisp rim skirt for thicker flatbreads (tandoori roti, kulcha, bhakri, uttapam)
  if (edgeThickness > 0) {
    const rimTopStart = rings * (seg + 1);
    const rimBotStart = pos.length / 3;
    for (let j = 0; j <= seg; j += 1) {
      const a = (j / seg) * Math.PI * 2;
      const [x, y, z] = evalPoint(1, a);
      pos.push(x * 0.985, y - edgeThickness, z * 0.985);
      uv.push(0.5 + x / (radius * scaleX * 2.15), 0.5 + z / (radius * scaleZ * 2.15));
    }
    for (let j = 0; j < seg; j += 1) {
      const t0 = rimTopStart + j;
      const t1 = rimTopStart + j + 1;
      const b0 = rimBotStart + j;
      const b1 = rimBotStart + j + 1;
      idx.push(t0, b0, t1, t1, b0, b1);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Folded triangle paratha geometry with gently rounded corners & layered beveled rim
function createTriangleParathaGeometry(radius = 0.92, thickness = 0.055) {
  const s = new Shape();
  const pts = [
    [0, radius * 0.95],
    [-radius * 0.92, -radius * 0.68],
    [radius * 0.92, -radius * 0.68]
  ];
  const r = radius * 0.24;
  for (let i = 0; i < 3; i += 1) {
    const prev = pts[(i + 2) % 3];
    const curr = pts[i];
    const next = pts[(i + 1) % 3];
    const d1x = prev[0] - curr[0];
    const d1y = prev[1] - curr[1];
    const l1 = Math.hypot(d1x, d1y);
    const d2x = next[0] - curr[0];
    const d2y = next[1] - curr[1];
    const l2 = Math.hypot(d2x, d2y);
    const pStart = [curr[0] + (d1x / l1) * r, curr[1] + (d1y / l1) * r];
    const pEnd = [curr[0] + (d2x / l2) * r, curr[1] + (d2y / l2) * r];
    if (i === 0) s.moveTo(pStart[0], pStart[1]);
    else s.lineTo(pStart[0], pStart[1]);
    s.quadraticCurveTo(curr[0], curr[1], pEnd[0], pEnd[1]);
  }
  s.closePath();

  const geo = new ExtrudeGeometry(s, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.32,
    bevelSize: radius * 0.04,
    bevelSegments: 2,
    curveSegments: 8
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  // Normalize UVs into [0.05, 0.95] so CanvasTexture maps cleanly across triangle
  const posAttr = geo.attributes.position;
  const uvArr = new Float32Array(posAttr.count * 2);
  for (let i = 0; i < posAttr.count; i += 1) {
    uvArr[i * 2] = 0.5 + posAttr.getX(i) / (radius * 2.2);
    uvArr[i * 2 + 1] = 0.5 + posAttr.getZ(i) / (radius * 2.2);
  }
  geo.setAttribute("uv", new BufferAttribute(uvArr, 2));
  geo.computeVertexNormals();
  return geo;
}

// Right-triangle prism for bread pakora & grilled sandwich halves
function createTrianglePrismGeometry(width = 0.78, depth = 0.72, height = 0.18, bevel = 0.02) {
  const s = new Shape();
  const hw = width / 2;
  const hd = depth / 2;
  s.moveTo(-hw, -hd);
  s.lineTo(hw, -hd);
  s.lineTo(-hw, hd);
  s.closePath();
  const geo = new ExtrudeGeometry(s, {
    depth: height,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 4
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  const posAttr = geo.attributes.position;
  const uvArr = new Float32Array(posAttr.count * 2);
  for (let i = 0; i < posAttr.count; i += 1) {
    uvArr[i * 2] = 0.5 + posAttr.getX(i) / Math.max(0.1, width * 1.1);
    uvArr[i * 2 + 1] = 0.5 + posAttr.getZ(i) / Math.max(0.1, depth * 1.1);
  }
  geo.setAttribute("uv", new BufferAttribute(uvArr, 2));
  geo.computeVertexNormals();
  return geo;
}

// Procedural flatbread / griddle texture using ONLY methods supported by trayVisuals.test.js noopCtx
function drawFlatbreadCanvas(
  ctx,
  size,
  {
    base = "#d9a663",
    light = "rgba(236,196,132,.5)",
    mid = "rgba(196,146,84,.35)",
    spot = "rgba(74,38,16,.95)",
    spotHalo = "rgba(110,60,26,.65)",
    spotCount = 26,
    flecks = [],
    spiral = false,
    grillLines = false,
    seed = 7
  }
) {
  const rnd = makeRng(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 140; i += 1) {
    const r = 3 + rnd() * 16;
    const x = rnd() * size;
    const y = rnd() * size;
    const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, rnd() > 0.5 ? light : mid);
    gr.addColorStop(1, "rgba(210,165,100,0)");
    ctx.fillStyle = gr;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  if (spiral) {
    // Concentric golden-brown flaky layers for laccha paratha
    const gr = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size * 0.48);
    const stops = 16;
    for (let i = 0; i <= stops; i += 1) {
      const t = i / stops;
      gr.addColorStop(t, i % 2 === 0 ? "rgba(136,74,22,0.55)" : "rgba(240,196,118,0.28)");
    }
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, size, size);
  }

  for (let i = 0; i < spotCount; i += 1) {
    const a = rnd() * 6.283;
    const q = rnd() * (size * 0.42);
    const r = 2.4 + rnd() * 7.5;
    ctx.save();
    ctx.translate(size / 2 + Math.cos(a) * q, size / 2 + Math.sin(a) * q);
    ctx.rotate(rnd() * 3.14);
    ctx.scale(1, 0.55 + rnd() * 0.4);
    const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.5);
    gr.addColorStop(0, spot);
    gr.addColorStop(0.55, spotHalo);
    gr.addColorStop(1, "rgba(180,120,60,0)");
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  for (const fleck of flecks) {
    const { color, count = 40, minR = 1.6, maxR = 4.2, elongated = false } = fleck;
    ctx.fillStyle = color;
    for (let i = 0; i < count; i += 1) {
      const a = rnd() * 6.283;
      const q = Math.sqrt(rnd()) * (size * 0.45);
      const r = minR + rnd() * (maxR - minR);
      ctx.save();
      ctx.translate(size / 2 + Math.cos(a) * q, size / 2 + Math.sin(a) * q);
      ctx.rotate(rnd() * 3.14);
      if (elongated) ctx.scale(1.9, 0.55);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  if (grillLines) {
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(-0.68);
    ctx.fillStyle = "rgba(92,48,16,0.72)";
    for (let k = -4; k <= 4; k += 1) {
      ctx.fillRect(-size, k * 28 - 4, size * 2, 7);
    }
    ctx.restore();
  }
}

// Compute exact world-space bounding box of a Group (vertex-exact for Mesh, 8-corner AABB for InstancedMesh)
function computeGroupBounds(root) {
  root.updateMatrixWorld(true);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxR = 0;

  const pushPoint = (x, y, z) => {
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

  const pushTransformed = (x, y, z, m) => {
    const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
    pushPoint(wx, wy, wz);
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
            const i0 = imArr[o], i1 = imArr[o + 1], i2 = imArr[o + 2];
            const i4 = imArr[o + 4], i5 = imArr[o + 5], i6 = imArr[o + 6];
            const i8 = imArr[o + 8], i9 = imArr[o + 9], i10 = imArr[o + 10];
            const i12 = imArr[o + 12], i13 = imArr[o + 13], i14 = imArr[o + 14];
            for (let c = 0; c < 8; c += 1) {
              const [lx, ly, lz] = corners[c];
              const ix = i0 * lx + i4 * ly + i8 * lz + i12;
              const iy = i1 * lx + i5 * ly + i9 * lz + i13;
              const iz = i2 * lx + i6 * ly + i10 * lz + i14;
              pushTransformed(ix, iy, iz, mw);
            }
          }
        }
      } else {
        const posAttr = geo.attributes?.position;
        if (posAttr) {
          for (let i = 0; i < posAttr.count; i += 1) {
            pushTransformed(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i), mw);
          }
        }
      }
    }
    if (Array.isArray(obj.children)) {
      for (let i = 0; i < obj.children.length; i += 1) {
        walk(obj.children[i]);
      }
    }
  };

  walk(root);
  return { minX, maxX, minY, maxY, minZ, maxZ, maxR };
}

function normalizeSlot(slotInfo) {
  const area = slotInfo?.area === "well" ? "well" : "big";
  const hasCompanion = Boolean(slotInfo?.hasCompanion);
  const totalSlots = Number.isFinite(slotInfo?.totalSlots)
    ? Math.max(1, Math.round(slotInfo.totalSlots))
    : hasCompanion
      ? 2
      : 1;
  const yBase = Number.isFinite(slotInfo?.yBase) ? slotInfo.yBase : -0.34;
  if (area === "well") {
    const radius = Number.isFinite(slotInfo?.radius) && slotInfo.radius > 0 ? slotInfo.radius : 0.62;
    const halfWidth = Number.isFinite(slotInfo?.halfWidth) ? slotInfo.halfWidth : radius * 0.88;
    const halfDepth = Number.isFinite(slotInfo?.halfDepth) ? slotInfo.halfDepth : radius * 0.88;
    return { area, hasCompanion, totalSlots, radius, halfWidth, halfDepth, yBase };
  }
  const halfWidth = Number.isFinite(slotInfo?.halfWidth)
    ? slotInfo.halfWidth
    : hasCompanion
      ? 0.88
      : 1.76;
  const halfDepth = Number.isFinite(slotInfo?.halfDepth) ? slotInfo.halfDepth : 0.90;
  return { area, hasCompanion, totalSlots, radius: Math.min(halfWidth, halfDepth), halfWidth, halfDepth, yBase };
}

/**
 * Guarantees every food mesh fits strictly inside its compartment bounds
 * (never spilling out of the BIG well or round well) and rests cleanly on y = slot.yBase
 * (zero floating, zero sinking through the steel floor).
 */
function fitAndGroundGroup(root, inner, slot) {
  const b0 = computeGroupBounds(root);
  if (!Number.isFinite(b0.minY)) return root;

  const cx = (b0.minX + b0.maxX) * 0.5;
  const cz = (b0.minZ + b0.maxZ) * 0.5;
  const spanX = (b0.maxX - b0.minX) * 0.5;
  const spanZ = (b0.maxZ - b0.minZ) * 0.5;

  if (slot.area === "well") {
    const maxAllowedR = Math.max(0.18, Math.min(slot.radius * 0.88, slot.halfWidth, slot.halfDepth));
    // Center in the round well first
    inner.position.x -= cx;
    inner.position.z -= cz;
    const b1 = computeGroupBounds(root);
    if (b1.maxR > maxAllowedR && b1.maxR > 1e-5) {
      const s = maxAllowedR / b1.maxR;
      inner.scale.multiplyScalar(s);
      inner.position.x *= s;
      inner.position.z *= s;
    }
  } else if (slot.totalSlots >= 4) {
    const targetX = Math.max(0.2, slot.halfWidth * 0.85);
    const targetZ = Math.max(0.2, slot.halfDepth * 0.85);
    const totalH = Math.max(1e-5, b0.maxY - b0.minY);
    const maxH = 1.15;
    const s = Math.min(
      targetX / Math.max(1e-5, spanX),
      targetZ / Math.max(1e-5, spanZ),
      maxH / totalH
    );
    inner.scale.multiplyScalar(s);
    inner.position.x = -cx * s;
    inner.position.z = -cz * s;
  } else {
    const limX = Math.max(0.2, slot.halfWidth - 0.03);
    const limZ = Math.max(0.2, slot.halfDepth - 0.03);
    const s = Math.min(1, limX / Math.max(1e-5, spanX), limZ / Math.max(1e-5, spanZ));
    if (s < 1) {
      inner.scale.multiplyScalar(s);
      inner.position.x = -cx * s;
      inner.position.z = -cz * s;
    } else {
      // Shift only if exceeding wall bounds
      if (b0.maxX > limX) inner.position.x -= b0.maxX - limX;
      else if (b0.minX < -limX) inner.position.x += -limX - b0.minX;
      if (b0.maxZ > limZ) inner.position.z -= b0.maxZ - limZ;
      else if (b0.minZ < -limZ) inner.position.z += -limZ - b0.minZ;
    }
  }

  // Exact vertical grounding to y = slot.yBase
  const bFinal = computeGroupBounds(root);
  if (Number.isFinite(bFinal.minY)) {
    inner.position.y += slot.yBase - bFinal.minY;
    root.updateMatrixWorld(true);
  }
  return root;
}

// Compute clean 1..5 piece layout offsets adapted to either BIG area or round well
function getPieceOffsets(count, slot) {
  const n = clampCount(count);
  if (slot.area === "well") {
    const r = slot.radius * 0.42;
    if (n === 1) return [[0, 0, 0.3]];
    if (n === 2) return [[-r * 0.85, -r * 0.25, 0.4], [r * 0.85, r * 0.25, 2.2]];
    if (n === 3) {
      return [
        [-r * 0.9, -r * 0.45, 0.3],
        [r * 0.9, -r * 0.35, 2.1],
        [0, r * 0.85, 1.1]
      ];
    }
    if (n === 4) {
      return [
        [-r * 0.78, -r * 0.72, 0.3],
        [r * 0.78, -r * 0.72, 2.1],
        [-r * 0.78, r * 0.72, 1.2],
        [r * 0.78, r * 0.72, 2.9]
      ];
    }
    return [
      [-r * 0.86, -r * 0.76, 0.3],
      [r * 0.86, -r * 0.76, 1.1],
      [-r * 0.86, r * 0.76, 2.7],
      [r * 0.86, r * 0.76, 0.5],
      [0, 0, 2.0]
    ];
  }

  if (slot.area === "big" && slot.totalSlots >= 4) {
    const hw = slot.halfWidth;
    const hd = slot.halfDepth;
    if (n === 1) return [[0, 0, 0.35]];
    if (n === 2) {
      return [
        [-hw * 0.42, 0.02, 0.35],
        [hw * 0.42, -0.02, 2.2]
      ];
    }
    if (n === 3) {
      return [
        [-hw * 0.54, hd * 0.14, 0.25],
        [0, -hd * 0.16, 2.1],
        [hw * 0.54, hd * 0.14, 1.05]
      ];
    }
    if (n === 4) {
      return [
        [-hw * 0.42, -hd * 0.36, 0.3],
        [hw * 0.42, -hd * 0.34, 2.2],
        [-hw * 0.4, hd * 0.36, 1.15],
        [hw * 0.4, hd * 0.36, 2.9]
      ];
    }
    return [
      [-hw * 0.56, -hd * 0.34, 0.3],
      [hw * 0.56, -hd * 0.34, 1.05],
      [0, 0, 2.1],
      [-hw * 0.56, hd * 0.36, 2.8],
      [hw * 0.56, hd * 0.36, 0.55]
    ];
  }

  // Scale getBigCountedOffsets proportionally to slot halfWidth/halfDepth
  const raw = getBigCountedOffsets(n, slot.hasCompanion);
  const refHW = slot.hasCompanion ? 0.88 : 1.76;
  const refHD = 0.90;
  const fx = Math.min(1.05, slot.halfWidth / refHW);
  const fz = Math.min(1.05, slot.halfDepth / refHD);
  return raw.map(([dx, dz, ry]) => [dx * fx, dz * fz, ry]);
}

function addInstancedScatter(parent, count, rx, rz, yFn, geo, mat, rnd, scaleRange = [0.8, 1.2], castShadow = false) {
  const im = new InstancedMesh(geo, mat, count);
  const dummy = new Object3D();
  for (let i = 0; i < count; i += 1) {
    const a = rnd() * Math.PI * 2;
    const q = Math.sqrt(rnd());
    const x = Math.cos(a) * q * rx;
    const z = Math.sin(a) * q * rz;
    const y = yFn(q, x, z);
    dummy.position.set(x, y, z);
    dummy.rotation.set(rnd() * 3.1, rnd() * 6.2, rnd() * 3.1);
    const sc = scaleRange[0] + rnd() * (scaleRange[1] - scaleRange[0]);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
  }
  im.castShadow = castShadow;
  im.receiveShadow = true;
  parent.add(im);
  return im;
}

function addCorianderBits(parent, pool, count, rx, rz, yFn, rnd) {
  const geo = pool.getGeo("dry:leafBit", () => new CylinderGeometry(0.042, 0.042, 0.008, 5));
  const mat = pool.getFoodMat(0x3a7a26, { clearcoat: 0, roughness: 0.65 });
  return addInstancedScatter(parent, count, rx, rz, yFn, geo, mat, rnd, [0.75, 1.25]);
}

// ---------------------------------------------------------------------------
// 1. FLATBREAD BUILDERS
// ---------------------------------------------------------------------------

const FLATBREAD_SPECS = {
  chapati: {
    baseHex: 0xd9a663,
    base: "#d9a663",
    light: "rgba(238,198,136,.52)",
    mid: "rgba(194,144,82,.35)",
    spot: "rgba(74,38,16,.95)",
    spotCount: 28,
    roughness: 0.86,
    clearcoat: 0,
    seed: 7
  },
  butter_chapati: {
    baseHex: 0xdfb05a,
    base: "#dfb05a",
    light: "rgba(248,214,126,.65)",
    mid: "rgba(212,158,70,.38)",
    spot: "rgba(84,44,18,.9)",
    spotCount: 24,
    roughness: 0.42,
    clearcoat: 0.68,
    ccr: 0.22,
    seed: 11
  },
  tandoori_roti: {
    baseHex: 0xcfa062,
    base: "#cfa062",
    light: "rgba(228,186,126,.45)",
    mid: "rgba(170,118,60,.42)",
    spot: "rgba(38,20,10,.98)",
    spotHalo: "rgba(88,46,20,.78)",
    spotCount: 38,
    roughness: 0.9,
    edgeThickness: 0.045,
    bumpAmp: 0.018,
    seed: 15
  },
  naan: {
    baseHex: 0xead09c,
    base: "#ead09c",
    light: "rgba(252,238,202,.58)",
    mid: "rgba(206,166,104,.36)",
    spot: "rgba(66,34,14,.95)",
    spotCount: 22,
    roughness: 0.78,
    teardrop: 0.34,
    scaleX: 1.18,
    scaleZ: 0.84,
    bumpAmp: 0.032,
    edgeThickness: 0.038,
    seed: 23
  },
  butter_naan: {
    baseHex: 0xedd396,
    base: "#edd396",
    light: "rgba(252,236,178,.68)",
    mid: "rgba(214,174,98,.38)",
    spot: "rgba(74,38,14,.92)",
    spotCount: 20,
    flecks: [
      { color: "rgba(44,112,32,0.88)", count: 48, minR: 1.8, maxR: 3.6, elongated: true },
      { color: "rgba(246,238,204,0.85)", count: 28, minR: 1.4, maxR: 2.8 }
    ],
    roughness: 0.36,
    clearcoat: 0.74,
    ccr: 0.2,
    teardrop: 0.34,
    scaleX: 1.18,
    scaleZ: 0.84,
    bumpAmp: 0.032,
    edgeThickness: 0.038,
    seed: 29
  },
  plain_paratha: {
    baseHex: 0xd19042,
    base: "#d19042",
    light: "rgba(236,184,104,.55)",
    mid: "rgba(176,112,48,.4)",
    spot: "rgba(92,46,16,.95)",
    spotCount: 30,
    roughness: 0.54,
    clearcoat: 0.3,
    edgeThickness: 0.032,
    seed: 13
  },
  aloo_paratha: {
    baseHex: 0xcf8b3c,
    base: "#cf8b3c",
    light: "rgba(238,186,98,.56)",
    mid: "rgba(182,116,44,.42)",
    spot: "rgba(94,46,14,.94)",
    spotCount: 28,
    flecks: [
      { color: "rgba(232,184,48,0.82)", count: 55, minR: 2.2, maxR: 5.0 },
      { color: "rgba(178,52,20,0.72)", count: 24, minR: 1.4, maxR: 2.8 },
      { color: "rgba(52,110,34,0.78)", count: 26, minR: 1.5, maxR: 3.0 }
    ],
    roughness: 0.52,
    clearcoat: 0.34,
    bumpAmp: 0.038,
    edgeThickness: 0.044,
    butterPat: true,
    seed: 37
  },
  gobi_paratha: {
    baseHex: 0xd49d54,
    base: "#d49d54",
    light: "rgba(244,210,148,.58)",
    mid: "rgba(186,126,56,.38)",
    spot: "rgba(96,50,18,.9)",
    spotCount: 24,
    flecks: [
      { color: "rgba(248,242,222,0.88)", count: 72, minR: 2.0, maxR: 4.8 },
      { color: "rgba(54,114,34,0.76)", count: 22, minR: 1.4, maxR: 2.8 }
    ],
    roughness: 0.56,
    clearcoat: 0.28,
    bumpAmp: 0.034,
    edgeThickness: 0.042,
    seed: 41
  },
  paneer_paratha: {
    baseHex: 0xd69a4e,
    base: "#d69a4e",
    light: "rgba(244,204,132,.56)",
    mid: "rgba(184,120,48,.4)",
    spot: "rgba(94,48,16,.9)",
    spotCount: 24,
    flecks: [
      { color: "rgba(255,252,244,0.92)", count: 70, minR: 2.2, maxR: 4.8 },
      { color: "rgba(202,94,30,0.68)", count: 22, minR: 1.5, maxR: 3.0 },
      { color: "rgba(50,110,32,0.75)", count: 22, minR: 1.4, maxR: 2.8 }
    ],
    roughness: 0.54,
    clearcoat: 0.3,
    bumpAmp: 0.036,
    edgeThickness: 0.044,
    seed: 43
  },
  methi_paratha: {
    baseHex: 0xc9963a,
    base: "#c9963a",
    light: "rgba(226,184,84,.52)",
    mid: "rgba(166,118,40,.4)",
    spot: "rgba(86,48,14,.9)",
    spotCount: 24,
    flecks: [
      { color: "rgba(38,104,28,0.92)", count: 110, minR: 1.8, maxR: 4.4, elongated: true },
      { color: "rgba(66,136,42,0.82)", count: 55, minR: 1.5, maxR: 3.2 }
    ],
    roughness: 0.62,
    clearcoat: 0.22,
    edgeThickness: 0.032,
    seed: 47
  },
  laccha_paratha: {
    baseHex: 0xd4923e,
    base: "#d4923e",
    light: "rgba(244,196,114,.58)",
    mid: "rgba(176,108,38,.45)",
    spot: "rgba(86,42,12,.92)",
    spotCount: 22,
    spiral: true,
    spiralAmp: 0.042,
    spiralTurns: 4.8,
    roughness: 0.46,
    clearcoat: 0.42,
    edgeThickness: 0.046,
    seed: 53
  },
  onion_paratha: {
    baseHex: 0xcf8e40,
    base: "#cf8e40",
    light: "rgba(236,184,104,.55)",
    mid: "rgba(178,112,44,.42)",
    spot: "rgba(92,46,16,.92)",
    spotCount: 26,
    flecks: [
      { color: "rgba(196,118,148,0.86)", count: 62, minR: 1.8, maxR: 4.2, elongated: true },
      { color: "rgba(242,226,232,0.8)", count: 32, minR: 1.6, maxR: 3.4, elongated: true },
      { color: "rgba(52,110,34,0.75)", count: 22, minR: 1.4, maxR: 2.6 }
    ],
    roughness: 0.54,
    clearcoat: 0.3,
    bumpAmp: 0.032,
    edgeThickness: 0.04,
    seed: 59
  },
  kulcha: {
    baseHex: 0xe6c890,
    base: "#e6c890",
    light: "rgba(252,236,196,.55)",
    mid: "rgba(202,162,98,.38)",
    spot: "rgba(84,46,18,.88)",
    spotCount: 20,
    flecks: [
      { color: "rgba(42,108,30,0.9)", count: 44, minR: 1.8, maxR: 3.8, elongated: true },
      { color: "rgba(28,24,20,0.88)", count: 42, minR: 1.2, maxR: 2.2 },
      { color: "rgba(250,244,220,0.9)", count: 32, minR: 1.1, maxR: 2.0 }
    ],
    roughness: 0.66,
    clearcoat: 0.2,
    scaleX: 1.18,
    scaleZ: 0.84,
    bumpAmp: 0.025,
    edgeThickness: 0.055,
    seed: 61
  },
  missi_roti: {
    baseHex: 0xcc9634,
    base: "#cc9634",
    light: "rgba(232,188,82,.52)",
    mid: "rgba(176,120,34,.42)",
    spot: "rgba(88,46,14,.92)",
    spotCount: 26,
    flecks: [
      { color: "rgba(46,104,28,0.84)", count: 38, minR: 1.6, maxR: 3.2 },
      { color: "rgba(182,56,22,0.75)", count: 24, minR: 1.3, maxR: 2.4 }
    ],
    roughness: 0.82,
    edgeThickness: 0.038,
    seed: 67
  },
  bhakri: {
    baseHex: 0xa8977e,
    base: "#a8977e",
    light: "rgba(198,184,160,.5)",
    mid: "rgba(136,120,98,.45)",
    spot: "rgba(62,50,38,.92)",
    spotHalo: "rgba(96,82,66,.65)",
    spotCount: 30,
    flecks: [
      { color: "rgba(86,74,60,0.62)", count: 95, minR: 1.0, maxR: 2.4 },
      { color: "rgba(218,208,190,0.5)", count: 65, minR: 1.0, maxR: 2.2 }
    ],
    roughness: 0.94,
    edgeThickness: 0.06,
    seed: 71
  }
};

const FLATBREAD_TINT_SPECS = Object.freeze({
  herb_green: {
    baseHex: 0x8ea95c,
    base: "#8ea95c",
    light: "rgba(176,204,116,.52)",
    mid: "rgba(104,138,62,.38)",
    flecks: [
      { color: "rgba(42,102,32,0.88)", count: 80, minR: 1.4, maxR: 3.6, elongated: true },
      { color: "rgba(68,128,46,0.72)", count: 40, minR: 1.2, maxR: 2.8 }
    ]
  },
  spinach_green: {
    baseHex: 0x6f9446,
    base: "#6f9446",
    light: "rgba(146,184,96,.48)",
    mid: "rgba(74,110,44,.4)",
    flecks: [
      { color: "rgba(32,78,24,0.86)", count: 90, minR: 1.4, maxR: 3.5, elongated: true }
    ]
  },
  methi_green: {
    baseHex: 0xc29542,
    base: "#c29542",
    light: "rgba(222,184,92,.52)",
    mid: "rgba(156,112,38,.4)",
    flecks: [
      { color: "rgba(38,104,28,0.92)", count: 95, minR: 1.6, maxR: 4.0, elongated: true }
    ]
  },
  ragi: {
    baseHex: 0x8c5236,
    base: "#8c5236",
    light: "rgba(166,108,76,.45)",
    mid: "rgba(104,58,36,.42)",
    flecks: [
      { color: "rgba(62,32,20,0.68)", count: 85, minR: 1.0, maxR: 2.4 }
    ]
  },
  beetroot: {
    baseHex: 0xb64b6a,
    base: "#b64b6a",
    light: "rgba(218,122,148,.48)",
    mid: "rgba(138,44,72,.4)"
  },
  millet: {
    baseHex: 0xb89c74,
    base: "#b89c74",
    light: "rgba(212,188,150,.48)",
    mid: "rgba(142,118,86,.42)",
    flecks: [
      { color: "rgba(86,70,48,0.58)", count: 75, minR: 1.0, maxR: 2.4 }
    ]
  },
  butter: {
    roughness: 0.42,
    clearcoat: 0.65,
    ccr: 0.22
  }
});

function applyFlatbreadTintSpec(baseSpec, tint) {
  if (!tint || !FLATBREAD_TINT_SPECS[tint]) return baseSpec;
  const ov = FLATBREAD_TINT_SPECS[tint];
  const mergedFlecks = ov.flecks
    ? [...(baseSpec.flecks || []), ...ov.flecks]
    : baseSpec.flecks;
  return {
    ...baseSpec,
    ...ov,
    ...(mergedFlecks ? { flecks: mergedFlecks } : {})
  };
}

function getFlatbreadMat(pool, key, spec, variantIndex = 0) {
  const tex = getOptionalTex(pool, `dry:fbTex:${key}`, (ctx, sz) => drawFlatbreadCanvas(ctx, sz, spec));
  const tint = 1 - 0.06 * (2 - (variantIndex % 3));
  const matKey = `dry:fbMat:${key}:${variantIndex % 3}:${tex ? "t" : "nt"}`;
  return pool.getMat(matKey, () => {
    const col = tex
      ? new Color(tint, tint, tint)
      : new Color(spec.baseHex).multiplyScalar(tint);
    if (spec.clearcoat && spec.clearcoat > 0) {
      return new MeshPhysicalMaterial({
        map: tex || null,
        color: col,
        roughness: spec.roughness ?? 0.55,
        clearcoat: spec.clearcoat,
        clearcoatRoughness: spec.ccr ?? 0.28,
        side: DoubleSide,
        envMapIntensity: 0.42
      });
    }
    return new MeshStandardMaterial({
      map: tex || null,
      color: col,
      roughness: spec.roughness ?? 0.85,
      side: DoubleSide,
      envMapIntensity: 0.34
    });
  });
}

function buildFlatbreadModel(pool, visual, count, slot, rnd) {
  const g = new Group();
  const kind = visual.kind;
  const n = clampCount(count);

  // Puffed puris & large oval bhaturas spread neatly as 1..5 domes
  if (kind === "puri" || kind === "bhatura") {
    const isBhatura = kind === "bhatura";
    const baseSpec = isBhatura
      ? {
          baseHex: 0xe3b66c,
          base: "#e3b66c",
          light: "rgba(250,222,158,.58)",
          mid: "rgba(198,144,72,.4)",
          spot: "rgba(136,78,24,.72)",
          spotCount: 18,
          roughness: 0.46,
          clearcoat: 0.28,
          seed: 79
        }
      : {
          baseHex: 0xd99846,
          base: "#d99846",
          light: "rgba(244,198,118,.55)",
          mid: "rgba(190,124,48,.42)",
          spot: "rgba(138,78,24,.75)",
          spotCount: 16,
          roughness: 0.48,
          clearcoat: 0.28,
          seed: 19
        };
    const spec = applyFlatbreadTintSpec(baseSpec, visual.tint);
    const matKey = visual.tint ? `${kind}:${visual.tint}` : kind;

    const offsets = getPieceOffsets(n, slot);
    const baseRadius = isBhatura ? 0.84 : 0.72;
    const puffH = isBhatura ? 0.34 : 0.27;
    const pieceScale =
      slot.area === "well"
        ? n >= 4
          ? 0.34
          : 0.44
        : slot.hasCompanion
          ? n >= 4
            ? 0.44
            : 0.56
          : n >= 5
            ? 0.58
            : n === 4
              ? 0.64
              : isBhatura
                ? 0.82
                : 0.72;

    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const geoKey = `dry:puff:${kind}:${i % 2}`;
      const geo = pool.getGeo(geoKey, () =>
        createOrganicDiscGeometry({
          radius: baseRadius,
          rings: 11,
          seg: 32,
          seedOffset: i % 2,
          puffHeight: puffH,
          scaleX: isBhatura ? 1.22 : 1,
          scaleZ: isBhatura ? 0.86 : 1,
          waveAmp: 0.014
        })
      );
      const m = new Mesh(geo, getFlatbreadMat(pool, matKey, spec, i));
      m.scale.setScalar(pieceScale);
      m.position.set(dx, (i % 2) * 0.015, dz);
      m.rotation.y = ry;
      m.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.025;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  // Bread slices & butter/jam toast
  if (kind === "bread" || kind === "bread_toast") {
    const isToast = kind === "bread_toast";
    const crustGeo = pool.getGeo("dry:breadCrust", () => {
      const s = roundedRectShape(1.12, 1.02, 0.13);
      return new ExtrudeGeometry(s, {
        depth: 0.105,
        bevelEnabled: true,
        bevelThickness: 0.018,
        bevelSize: 0.018,
        bevelSegments: 2,
        curveSegments: 8
      });
    });
    const crumbGeo = pool.getGeo("dry:breadCrumb", () => {
      const s = roundedRectShape(0.98, 0.88, 0.09);
      return new ExtrudeGeometry(s, {
        depth: 0.114,
        bevelEnabled: true,
        bevelThickness: 0.014,
        bevelSize: 0.012,
        bevelSegments: 1,
        curveSegments: 6
      });
    });
    const spreadGeo = pool.getGeo("dry:breadSpread", () => {
      const s = roundedRectShape(0.84, 0.74, 0.08);
      return new ExtrudeGeometry(s, { depth: 0.016, bevelEnabled: false, curveSegments: 6 });
    });

    const crustMat = pool.getFoodMat(isToast ? 0x7c471b : 0x9c652e, { roughness: 0.82, clearcoat: 0 });
    const crumbColor = isToast ? (visual.color ?? 0xd2974e) : 0xf2e4c6;
    const crumbMat = pool.getFoodMat(crumbColor, { roughness: 0.86, clearcoat: 0 });
    const spreadMat = pool.getFoodMat(visual.accentColor ?? 0xf4dc76, { roughness: 0.28, clearcoat: 0.55 });

    const sliceScale = slot.area === "well" ? 0.55 : slot.hasCompanion ? 0.76 : 0.92;
    let stepX = (slot.hasCompanion ? 0.12 : 0.24) * sliceScale;
    if (slot.area === "big" && slot.totalSlots >= 4 && n >= 2) {
      const halfSlice = 0.58 * sliceScale;
      const slotRatio = slot.halfWidth / Math.max(0.1, slot.halfDepth);
      const desiredHalfX = halfSlice * Math.min(slotRatio, 1 + 0.65 * (n - 1));
      stepX = Math.min(halfSlice * 1.25, Math.max(0.14, (2 * (desiredHalfX - halfSlice)) / (n - 1)));
    }
    const startX = -((n - 1) * stepX) * 0.5;

    for (let i = 0; i < n; i += 1) {
      const slice = new Group();
      const crust = new Mesh(crustGeo, crustMat);
      crust.rotation.x = -Math.PI / 2;
      crust.castShadow = true;
      crust.receiveShadow = true;
      const crumb = new Mesh(crumbGeo, crumbMat);
      crumb.rotation.x = -Math.PI / 2;
      crumb.position.y = 0.002;
      crumb.receiveShadow = true;
      slice.add(crust, crumb);

      if (isToast && i === n - 1) {
        const sp = new Mesh(spreadGeo, spreadMat);
        sp.rotation.x = -Math.PI / 2;
        sp.position.y = 0.122;
        slice.add(sp);
      }

      slice.scale.setScalar(sliceScale);
      slice.position.set(startX + i * stepX, i * 0.115 * sliceScale, i % 2 ? 0.05 : -0.04);
      slice.rotation.y = 0.08 * (i - (n - 1) / 2);
      g.add(slice);
    }
    return g;
  }

  // Standard & stuffed flatbreads, naans, kulcha, missi roti, bhakri, triangle paratha
  const spec = applyFlatbreadTintSpec(FLATBREAD_SPECS[kind] || FLATBREAD_SPECS.chapati, visual.tint);
  const matKey = visual.tint ? `${kind}:${visual.tint}` : kind;
  const isTriangle = visual.variant === "triangle";
  const baseScale = slot.area === "well" ? 0.52 : slot.hasCompanion ? 0.76 : 0.92;
  let stepX = slot.area === "well" ? 0.06 : slot.hasCompanion ? (n > 3 ? 0.12 : 0.18) : n > 3 ? 0.24 : 0.34;
  if (slot.area === "big" && slot.totalSlots >= 4 && n >= 2) {
    const discR = 0.92 * (spec.scaleX ?? 1) * baseScale;
    const slotRatio = slot.halfWidth / Math.max(0.1, slot.halfDepth);
    const desiredHalfX = discR * Math.min(slotRatio, 1 + 0.65 * (n - 1));
    stepX = Math.min(discR * 1.25, Math.max(0.14, (2 * (desiredHalfX - discR)) / (n - 1)));
  }
  const startX = -((n - 1) * stepX) * 0.5;
  const layerStepY = (spec.edgeThickness ? 0.085 : 0.072) * baseScale;

  for (let i = 0; i < n; i += 1) {
    const geoKey = isTriangle ? `dry:triParatha:${kind}` : `dry:disc:${kind}:${i % 2}`;
    const geo = pool.getGeo(geoKey, () => {
      if (isTriangle) {
        return createTriangleParathaGeometry(0.92, 0.052);
      }
      return createOrganicDiscGeometry({
        radius: 0.92,
        rings: spec.spiralAmp ? 16 : 11,
        seg: 34,
        seedOffset: i % 2,
        scaleX: spec.scaleX ?? 1,
        scaleZ: spec.scaleZ ?? 1,
        teardrop: spec.teardrop ?? 0,
        spiralAmp: spec.spiralAmp ?? 0,
        spiralTurns: spec.spiralTurns ?? 4.5,
        bumpAmp: spec.bumpAmp ?? 0,
        edgeThickness: spec.edgeThickness ?? 0
      });
    });

    const m = new Mesh(geo, getFlatbreadMat(pool, matKey, spec, i));
    m.scale.setScalar(baseScale);
    const px = startX + i * stepX;
    const py = i * layerStepY;
    const pz = i % 2 ? 0.05 : -0.04;
    m.position.set(px, py, pz);
    m.rotation.y = isTriangle ? 0.22 * (i - (n - 1) / 2) : i * 0.95;
    m.rotation.z = 0.015 * (i - (n - 1) / 2);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);

    // Extra 3D cues on top flatbread for instant recognition
    if (i === n - 1) {
      if (spec.butterPat) {
        const patGeo = pool.getGeo("dry:butterPat", () => createRoundedCubeGeometry(0.24, 0.03, 0.36));
        const patMat = pool.getFoodMat(0xf5dc6c, { roughness: 0.26, clearcoat: 0.65 });
        const pat = new Mesh(patGeo, patMat);
        pat.position.set(px + 0.04, py + 0.075 * baseScale, pz);
        pat.rotation.y = 0.45;
        pat.scale.setScalar(baseScale);
        pat.castShadow = true;
        g.add(pat);
      }
      if (kind === "butter_naan" || kind === "kulcha") {
        addCorianderBits(
          g,
          pool,
          10,
          0.46 * baseScale,
          0.34 * baseScale,
          () => py + 0.048 * baseScale,
          rnd
        ).position.set(px, 0, pz);
      }
      if (kind === "laccha_paratha" && !isTriangle) {
        // Subtle crisp raised spiral ridge coil on top laccha paratha
        const spiralGeo = pool.getGeo("dry:lacchaSpiral", () => {
          const pts = [];
          const steps = 42;
          for (let s = 0; s <= steps; s += 1) {
            const t = s / steps;
            const a = t * Math.PI * 2 * 3.2;
            const rr = 0.1 + t * 0.68;
            pts.push([Math.cos(a) * rr, 0, Math.sin(a) * rr, 0.018]);
          }
          return createCurvedTubeGeometry(pts, 5, true);
        });
        const ridge = new Mesh(spiralGeo, pool.getFoodMat(0xa8601c, { roughness: 0.55, clearcoat: 0.3 }));
        ridge.scale.setScalar(baseScale);
        ridge.position.set(px, py + 0.045 * baseScale, pz);
        g.add(ridge);
      }
    }
  }
  return g;
}

// ---------------------------------------------------------------------------
// 2. CRISP SIDES (papad, fried_papad, fryums)
// ---------------------------------------------------------------------------

function buildCrispSideModel(pool, visual, count, slot, rnd) {
  const g = new Group();
  const kind = visual.kind;
  const n = clampCount(count);

  if (kind === "papad" || kind === "fried_papad") {
    const isFried = kind === "fried_papad";
    const spec = isFried
      ? {
          baseHex: 0xdca444,
          base: "#dca444",
          light: "rgba(248,216,132,.62)",
          mid: "rgba(194,132,42,.42)",
          spot: "rgba(124,68,18,.82)",
          spotCount: 38,
          flecks: [{ color: "rgba(248,226,154,0.65)", count: 55, minR: 1.4, maxR: 3.4 }],
          roughness: 0.64,
          clearcoat: 0.24,
          seed: 83
        }
      : {
          baseHex: 0xe3c888,
          base: "#e3c888",
          light: "rgba(248,232,182,.52)",
          mid: "rgba(196,162,96,.38)",
          spot: "rgba(62,34,14,.92)",
          spotCount: 44,
          flecks: [{ color: "rgba(52,32,14,0.8)", count: 65, minR: 0.9, maxR: 2.0 }],
          roughness: 0.88,
          clearcoat: 0,
          seed: 89
        };

    const discScale = slot.area === "well" ? 0.56 : slot.hasCompanion ? 0.78 : 0.94;
    const stepX = slot.area === "well" ? 0.05 : 0.16 * discScale;
    const startX = -((n - 1) * stepX) * 0.5;

    for (let i = 0; i < n; i += 1) {
      const geoKey = `dry:papad:${kind}:${i % 2}`;
      const geo = pool.getGeo(geoKey, () =>
        createOrganicDiscGeometry({
          radius: 0.9,
          rings: 12,
          seg: 36,
          seedOffset: i % 2,
          waveAmp: isFried ? 0.095 : 0.045,
          waveFreq: isFried ? 5 : 4
        })
      );
      const m = new Mesh(geo, getFlatbreadMat(pool, kind, spec, i));
      m.scale.setScalar(discScale);
      m.position.set(startX + i * stepX, i * 0.075 * discScale, i % 2 ? 0.04 : -0.04);
      m.rotation.set(0.06, i * 1.05, 0.09 * (i % 2 === 0 ? 1 : -1));
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  // fryums: distinct cluster of small curled tubular arcs + mini crispy wheels
  const curlGeo = pool.getGeo("dry:fryumCurl", () => {
    const pts = [];
    const steps = 12;
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps;
      const a = t * Math.PI * 1.55;
      pts.push([Math.cos(a) * 0.11, (t - 0.5) * 0.06, Math.sin(a) * 0.11, 0.042]);
    }
    return createCurvedTubeGeometry(pts, 6, true);
  });
  const tubeGeo = pool.getGeo("dry:fryumTube", () => new CylinderGeometry(0.048, 0.048, 0.24, 8, 1, true));
  const wheelGeo = pool.getGeo("dry:fryumWheel", () => new TorusGeometry(0.095, 0.026, 6, 12));

  const matA = pool.getFoodMat(0xecd18b, { roughness: 0.72, clearcoat: 0.14 });
  const matB = pool.getFoodMat(0xe2bc64, { roughness: 0.68, clearcoat: 0.18 });
  const matC = pool.getFoodMat(0xf2dca0, { roughness: 0.76, clearcoat: 0.1 });

  const totalPieces = Math.min(22, 8 + n * 3);
  const spreadX = slot.area === "well" ? slot.radius * 0.55 : slot.hasCompanion ? 0.56 : 0.92;
  const spreadZ = slot.area === "well" ? slot.radius * 0.55 : 0.56;
  const scBase = slot.area === "well" ? 0.78 : 1.0;

  for (let i = 0; i < totalPieces; i += 1) {
    const a = rnd() * Math.PI * 2;
    const q = Math.sqrt(rnd());
    const x = Math.cos(a) * q * spreadX;
    const z = Math.sin(a) * q * spreadZ;
    const layerY = (1 - q * 0.7) * 0.14 * scBase + rnd() * 0.05;
    const kindIdx = i % 3;
    const geo = kindIdx === 0 ? curlGeo : kindIdx === 1 ? wheelGeo : tubeGeo;
    const mat = kindIdx === 0 ? matA : kindIdx === 1 ? matB : matC;
    const m = new Mesh(geo, mat);
    m.position.set(x, layerY, z);
    m.rotation.set(rnd() * 3.1, rnd() * 6.2, rnd() * 3.1);
    m.scale.setScalar(scBase * (0.85 + rnd() * 0.3));
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

// ---------------------------------------------------------------------------
// 3. RICE & GRAIN MOUNDS (18 kinds)
// ---------------------------------------------------------------------------

function buildGrainMoundCore(pool, { rx, rz, h, baseColor, grainColor, grainCount, useFlakes = false, matOpts = {}, rnd }) {
  const g = new Group();
  const domeGeo = pool.getGeo("dry:grainDome", () => new SphereGeometry(1, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2));
  const domeMat = pool.getFoodMat(baseColor, { clearcoat: 0, roughness: 0.86, ...matOpts });
  const dome = new Mesh(domeGeo, domeMat);
  dome.scale.set(rx * 0.94, h * 0.92, rz * 0.94);
  dome.castShadow = true;
  dome.receiveShadow = true;
  g.add(dome);

  if (grainCount > 0) {
    const grainGeo = useFlakes
      ? pool.getGeo("dry:pohaFlake", () => createFlakeGeometry(0.052, 0.036, 0.012, 0.012))
      : pool.getGeo("dry:riceGrain", () => createGrainGeometry(0.024, 0.056));
    const grainMat = pool.getFoodMat(grainColor ?? baseColor, { clearcoat: 0.08, roughness: 0.58, ...matOpts });
    const im = new InstancedMesh(grainGeo, grainMat, grainCount);
    const dummy = new Object3D();
    for (let i = 0; i < grainCount; i += 1) {
      const a = rnd() * Math.PI * 2;
      const q = Math.sqrt(rnd()) * 1.01;
      const y = h * Math.sqrt(Math.max(0, 1 - Math.min(0.99, q * q))) + rnd() * 0.018;
      dummy.position.set(Math.cos(a) * q * rx, y, Math.sin(a) * q * rz);
      dummy.rotation.set(
        useFlakes ? (rnd() - 0.5) * 0.8 : Math.PI / 2 + (rnd() - 0.5) * 0.85,
        rnd() * 6.28,
        (rnd() - 0.5) * 1.0
      );
      dummy.scale.setScalar(0.85 + rnd() * 0.3);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    im.castShadow = true;
    im.receiveShadow = true;
    g.add(im);
  }

  return g;
}

function buildRiceOrGrainModel(pool, visual, count, slot, rnd) {
  const g = new Group();
  const kind = visual.kind;
  const n = clampCount(count);
  const scaleVol = 1 + Math.min(2, n - 1) * 0.08;
  const isWell = slot.area === "well";
  const isCompactBig = slot.area === "big" && slot.totalSlots >= 4;
  const rz = isCompactBig
    ? slot.halfDepth * 0.85
    : (isWell ? slot.radius * 0.82 : 0.76) * Math.min(1.05, scaleVol);
  const rx = isCompactBig
    ? Math.min(slot.halfWidth * 0.85, rz * 1.75)
    : (isWell ? slot.radius * 0.82 : slot.hasCompanion ? 0.74 : 1.38) * Math.min(1.06, scaleVol);
  const h = isCompactBig
    ? Math.min(0.38, rz * 1.02)
    : (isWell ? 0.36 : 0.52) * Math.min(1.12, scaleVol);
  const domeTopY = (q) => h * Math.sqrt(Math.max(0, 1 - Math.min(0.96, q * q))) + 0.025;
  const baseGrains = isWell ? 280 : isCompactBig ? 280 : slot.hasCompanion ? 440 : 620;

  if (kind === "cornflakes") {
    // White milk pool + crispy irregular golden cornflake chips
    const milkGeo = pool.getGeo("dry:milkPool", () => new CylinderGeometry(1, 0.94, 0.14, 24));
    const milkMat = pool.getFoodMat(0xf8f6f0, { roughness: 0.18, clearcoat: 0.82 });
    const milk = new Mesh(milkGeo, milkMat);
    milk.scale.set(rx * 0.96, 1, rz * 0.96);
    milk.position.y = 0.07;
    milk.receiveShadow = true;
    g.add(milk);

    const flakeGeo = pool.getGeo("dry:cornFlake", () => createFlakeGeometry(0.11, 0.085, 0.016, 0.028));
    const flakeMat = pool.getFoodMat(0xe6b030, { roughness: 0.58, clearcoat: 0.15 });
    addInstancedScatter(g, isWell ? 28 : 44, rx * 0.84, rz * 0.84, () => 0.135 + rnd() * 0.05, flakeGeo, flakeMat, rnd, [0.75, 1.35], true);
    return g;
  }

  if (kind === "vermicelli") {
    // Soft pale-gold base mound draped with fine intertwined semiya strands
    const base = buildGrainMoundCore(pool, { rx, rz, h: h * 0.82, baseColor: 0xe9d498, grainCount: 0, rnd });
    g.add(base);
    const strandGeo = pool.getGeo("dry:semiyaStrand", () => {
      const pts = [];
      for (let s = 0; s <= 10; s += 1) {
        const t = s / 10;
        const x = (t - 0.5) * 0.42;
        const z = Math.sin(t * Math.PI * 2.4) * 0.065;
        const y = Math.cos(t * Math.PI * 1.6) * 0.025;
        pts.push([x, y, z, 0.015]);
      }
      return createCurvedTubeGeometry(pts, 5, false);
    });
    const strandMat = pool.getFoodMat(0xf0da9c, { roughness: 0.62, clearcoat: 0.12 });
    const countStrands = isWell ? 36 : 58;
    addInstancedScatter(g, countStrands, rx * 0.78, rz * 0.78, (q) => h * 0.82 * Math.sqrt(Math.max(0, 1 - q * q)) + 0.015, strandGeo, strandMat, rnd, [0.8, 1.25], true);
    const seedGeo = pool.getGeo("dry:mustardSeed", () => new SphereGeometry(0.022, 5, 4));
    addInstancedScatter(g, 20, rx * 0.8, rz * 0.8, domeTopY, seedGeo, pool.getFoodMat(0x221b14, { roughness: 0.7 }), rnd);
    addCorianderBits(g, pool, 12, rx * 0.76, rz * 0.76, domeTopY, rnd);
    return g;
  }

  // Standard grain-mound varieties
  const palette = {
    rice: { base: 0xf5f1e6, grain: 0xf8f5ec },
    jeera_rice: { base: 0xf3ecd8, grain: 0xf6f0de },
    pulao: { base: 0xefe1bc, grain: 0xf2e6c6 },
    peas_pulao: { base: 0xf1e6c8, grain: 0xf4ebd2 },
    biryani: { base: 0xe6a83a, grain: 0xf4ecd8 },
    khichdi: { base: 0xe6bc3c, grain: 0xebc64e, matOpts: { roughness: 0.44, clearcoat: 0.45 }, grainFactor: 0.45 },
    curd_rice: { base: 0xf5f2ea, grain: 0xf8f6f0, matOpts: { roughness: 0.38, clearcoat: 0.4 }, grainFactor: 0.38 },
    lemon_rice: { base: 0xecc31e, grain: 0xf2cc2c },
    tamarind_rice: { base: 0x8f4618, grain: 0x9e5020 },
    tomato_rice: { base: 0xd04c24, grain: 0xdc5a30 },
    fried_rice: { base: visual.color ?? 0xe4cfa0, grain: visual.color ?? 0xead8ae },
    poha: { base: 0xe0a81c, grain: 0xeab62a, useFlakes: true, grainFactor: 0.72 },
    upma: { base: 0xefe0ba, grain: 0xf4e8c8, grainFactor: 0.36 },
    pongal: { base: 0xecd588, grain: 0xf2de98, matOpts: { roughness: 0.36, clearcoat: 0.52 }, grainFactor: 0.3 },
    daliya: { base: 0xc9a472, grain: 0xd4b282, matOpts: { roughness: 0.52, clearcoat: 0.25 }, grainFactor: 0.42 },
    oats: { base: 0xe2d4b6, grain: 0xebe0c6, useFlakes: true, matOpts: { roughness: 0.5, clearcoat: 0.25 }, grainFactor: 0.35 }
  };

  const cfg = palette[kind] || palette.rice;
  const gCount = Math.round(baseGrains * (cfg.grainFactor ?? 1));
  const mound = buildGrainMoundCore(pool, {
    rx,
    rz,
    h,
    baseColor: cfg.base,
    grainColor: cfg.grain,
    grainCount: gCount,
    useFlakes: Boolean(cfg.useFlakes),
    matOpts: cfg.matOpts || {},
    rnd
  });
  g.add(mound);

  const peaGeo = pool.getGeo("dry:pea", () => new SphereGeometry(0.044, 7, 5));
  const cubeBitGeo = pool.getGeo("dry:vegBit", () => new BoxGeometry(0.072, 0.064, 0.072));
  const seedGeo = pool.getGeo("dry:mustardSeed", () => new SphereGeometry(0.022, 5, 4));
  const peanutGeo = pool.getGeo("dry:peanutKernel", () => {
    const geo = new SphereGeometry(0.046, 7, 5);
    geo.scale(1.45, 0.78, 0.85);
    return geo;
  });
  const jeeraGeo = pool.getGeo("dry:jeeraSeed", () => createGrainGeometry(0.014, 0.046));

  if (kind === "jeera_rice") {
    addInstancedScatter(g, 48, rx * 0.86, rz * 0.86, domeTopY, jeeraGeo, pool.getFoodMat(0x3a220e, { roughness: 0.75 }), rnd, [0.9, 1.3]);
    addCorianderBits(g, pool, 10, rx * 0.78, rz * 0.78, domeTopY, rnd);
  } else if (kind === "pulao") {
    addInstancedScatter(g, 20, rx * 0.84, rz * 0.84, domeTopY, cubeBitGeo, pool.getFoodMat(0xdf6818, { roughness: 0.5 }), rnd);
    addInstancedScatter(g, 22, rx * 0.84, rz * 0.84, domeTopY, peaGeo, pool.getFoodMat(0x4a8c28, { roughness: 0.45 }), rnd);
    addInstancedScatter(g, 18, rx * 0.84, rz * 0.84, domeTopY, jeeraGeo, pool.getFoodMat(0x3e2410, { roughness: 0.7 }), rnd);
    addCorianderBits(g, pool, 10, rx * 0.78, rz * 0.78, domeTopY, rnd);
  } else if (kind === "peas_pulao") {
    addInstancedScatter(g, 48, rx * 0.86, rz * 0.86, domeTopY, peaGeo, pool.getFoodMat(0x448e22, { roughness: 0.42, clearcoat: 0.25 }), rnd, [0.9, 1.25]);
    addInstancedScatter(g, 14, rx * 0.82, rz * 0.82, domeTopY, jeeraGeo, pool.getFoodMat(0x3a220e), rnd);
  } else if (kind === "biryani") {
    // Second layer of rich saffron-orange grains + caramelized brown onion slivers + mint
    const grainGeo = pool.getGeo("dry:riceGrain", () => createGrainGeometry(0.024, 0.056));
    addInstancedScatter(g, Math.round(baseGrains * 0.42), rx * 0.94, rz * 0.94, (q) => domeTopY(q) - 0.006, grainGeo, pool.getFoodMat(0xe2861a, { roughness: 0.52, clearcoat: 0.18 }), rnd, [0.9, 1.15]);
    const onionGeo = pool.getGeo("dry:biryaniOnion", () => createGrainGeometry(0.018, 0.088));
    addInstancedScatter(g, 24, rx * 0.8, rz * 0.8, domeTopY, onionGeo, pool.getFoodMat(0x5c2b0e, { roughness: 0.4, clearcoat: 0.35 }), rnd);
    addCorianderBits(g, pool, 18, rx * 0.78, rz * 0.78, domeTopY, rnd);
  } else if (kind === "khichdi") {
    // Glossy ghee tadka pool + cumin + red chilli speck + coriander
    const tadkaGeo = pool.getGeo("dry:tadkaPool", () => new CircleGeometry(0.28, 16));
    const tadka = new Mesh(tadkaGeo, pool.getFoodMat(0xdc8814, { roughness: 0.18, clearcoat: 0.85 }));
    tadka.rotation.x = -Math.PI / 2;
    tadka.position.y = h * 0.95;
    g.add(tadka);
    addInstancedScatter(g, 24, rx * 0.75, rz * 0.75, domeTopY, jeeraGeo, pool.getFoodMat(0x40240e), rnd);
    addCorianderBits(g, pool, 12, rx * 0.72, rz * 0.72, domeTopY, rnd);
  } else if (kind === "curd_rice") {
    addInstancedScatter(g, 26, rx * 0.8, rz * 0.8, domeTopY, seedGeo, pool.getFoodMat(0x1c1714, { roughness: 0.6 }), rnd);
    // Ruby pomegranate arils
    const pomGeo = pool.getGeo("dry:pomDot", () => new SphereGeometry(0.036, 7, 5));
    addInstancedScatter(g, 18, rx * 0.76, rz * 0.76, domeTopY, pomGeo, pool.getFoodMat(0xc21830, { roughness: 0.22, clearcoat: 0.8 }), rnd);
    addCorianderBits(g, pool, 12, rx * 0.75, rz * 0.75, domeTopY, rnd);
  } else if (kind === "lemon_rice") {
    addInstancedScatter(g, 24, rx * 0.82, rz * 0.82, domeTopY, peanutGeo, pool.getFoodMat(0x9b541e, { roughness: 0.52, clearcoat: 0.2 }), rnd);
    addInstancedScatter(g, 26, rx * 0.84, rz * 0.84, domeTopY, seedGeo, pool.getFoodMat(0x201a14), rnd);
    addCorianderBits(g, pool, 14, rx * 0.78, rz * 0.78, domeTopY, rnd);
  } else if (kind === "tamarind_rice") {
    addInstancedScatter(g, 24, rx * 0.82, rz * 0.82, domeTopY, peanutGeo, pool.getFoodMat(0xb67234, { roughness: 0.52 }), rnd);
    addInstancedScatter(g, 26, rx * 0.82, rz * 0.82, domeTopY, seedGeo, pool.getFoodMat(0xf0e4c8), rnd, [0.7, 1.0]);
    addCorianderBits(g, pool, 12, rx * 0.78, rz * 0.78, domeTopY, rnd);
  } else if (kind === "tomato_rice") {
    addInstancedScatter(g, 18, rx * 0.82, rz * 0.82, domeTopY, cubeBitGeo, pool.getFoodMat(0xb62814, { roughness: 0.35, clearcoat: 0.4 }), rnd);
    addInstancedScatter(g, 18, rx * 0.82, rz * 0.82, domeTopY, seedGeo, pool.getFoodMat(0x241c14), rnd);
    addCorianderBits(g, pool, 14, rx * 0.78, rz * 0.78, domeTopY, rnd);
  } else if (kind === "fried_rice") {
    addInstancedScatter(g, 22, rx * 0.84, rz * 0.84, domeTopY, cubeBitGeo, pool.getFoodMat(0xe06618), rnd);
    addInstancedScatter(g, 20, rx * 0.84, rz * 0.84, domeTopY, cubeBitGeo, pool.getFoodMat(0xf2d878), rnd, [0.7, 1.0]);
    addCorianderBits(g, pool, 22, rx * 0.84, rz * 0.84, domeTopY, rnd);
  } else if (kind === "poha") {
    addInstancedScatter(g, 24, rx * 0.82, rz * 0.82, domeTopY, peanutGeo, pool.getFoodMat(0x9e5420, { roughness: 0.52 }), rnd);
    // Fine golden sev strands on top
    const sevGeo = pool.getGeo("dry:sevStrand", () => new CylinderGeometry(0.011, 0.011, 0.14, 5));
    addInstancedScatter(g, 30, rx * 0.68, rz * 0.68, (q) => domeTopY(q) + 0.015, sevGeo, pool.getFoodMat(0xe8ac24, { roughness: 0.6 }), rnd);
    addCorianderBits(g, pool, 18, rx * 0.78, rz * 0.78, domeTopY, rnd);
  } else if (kind === "upma") {
    addInstancedScatter(g, 28, rx * 0.84, rz * 0.84, domeTopY, seedGeo, pool.getFoodMat(0x221b14), rnd);
    addInstancedScatter(g, 18, rx * 0.8, rz * 0.8, domeTopY, cubeBitGeo, pool.getFoodMat(0xe06818), rnd, [0.75, 1.05]);
    addCorianderBits(g, pool, 14, rx * 0.76, rz * 0.76, domeTopY, rnd);
  } else if (kind === "pongal") {
    // Whole black peppercorns + golden roasted cashew halves
    const pepperGeo = pool.getGeo("dry:peppercorn", () => new SphereGeometry(0.03, 6, 5));
    addInstancedScatter(g, 16, rx * 0.78, rz * 0.78, domeTopY, pepperGeo, pool.getFoodMat(0x1f1a16, { roughness: 0.5 }), rnd);
    const cashewGeo = pool.getGeo("dry:cashew", () => {
      const pts = [
        [-0.06, 0, -0.02, 0.028],
        [0, 0, 0.03, 0.036],
        [0.065, 0, -0.01, 0.024]
      ];
      return createCurvedTubeGeometry(pts, 6, true);
    });
    addInstancedScatter(g, 10, rx * 0.7, rz * 0.7, domeTopY, cashewGeo, pool.getFoodMat(0xd69640, { roughness: 0.42, clearcoat: 0.3 }), rnd);
    addCorianderBits(g, pool, 10, rx * 0.72, rz * 0.72, domeTopY, rnd);
  } else if (kind === "daliya" || kind === "oats") {
    const bitColor = kind === "daliya" ? 0x9c7244 : 0xcfb88c;
    addInstancedScatter(g, 24, rx * 0.8, rz * 0.8, domeTopY, seedGeo, pool.getFoodMat(bitColor, { roughness: 0.7 }), rnd, [0.9, 1.5]);
  }

  return g;
}

// ---------------------------------------------------------------------------
// 4. SOUTH INDIAN & TAWA (7 kinds)
// ---------------------------------------------------------------------------

function buildSouthIndianModel(pool, visual, count, slot, rnd) {
  const g = new Group();
  const kind = visual.kind;
  const n = clampCount(count);

  if (kind === "dosa" || kind === "masala_dosa") {
    const isMasala = kind === "masala_dosa";
    const rollCount = Math.min(2, n);
    const rollLen = slot.area === "well" ? slot.radius * 1.45 : slot.hasCompanion ? 1.56 : 2.85;
    const rBig = slot.area === "well" ? 0.19 : 0.30;
    const rSmall = slot.area === "well" ? 0.12 : 0.18;

    const dosaSpec = applyFlatbreadTintSpec({
      baseHex: 0xcf8b34,
      base: "#cf8b34",
      light: "rgba(238,182,92,.48)",
      mid: "rgba(176,108,34,.42)",
      spot: "rgba(112,56,14,.84)",
      spotCount: 34,
      roughness: 0.58,
      clearcoat: 0.18,
      seed: 31
    }, visual.tint);
    const dosaMatKey = visual.tint ? `dosa:${visual.tint}` : "dosa";
    const dosaMat = getFlatbreadMat(pool, dosaMatKey, dosaSpec, 0);
    const geoKey = `dry:dosa:${rollLen.toFixed(2)}:${rBig.toFixed(2)}`;
    const dosaGeo = pool.getGeo(geoKey, () => new CylinderGeometry(rBig, rSmall, rollLen, 22, 1, false));

    for (let i = 0; i < rollCount; i += 1) {
      const sub = new Group();
      const m = new Mesh(dosaGeo, dosaMat);
      m.rotation.z = Math.PI / 2;
      m.castShadow = true;
      m.receiveShadow = true;
      sub.add(m);

      if (isMasala) {
        const masGeo = pool.getGeo(`dry:dosaMasala:${rBig.toFixed(2)}`, () => new SphereGeometry(rBig * 0.68, 12, 10));
        const masMat = pool.getFoodMat(0xe8b82c, { roughness: 0.65, clearcoat: 0.15 });
        const end1 = new Mesh(masGeo, masMat);
        end1.scale.set(0.85, 0.72, 0.78);
        end1.position.set(-rollLen * 0.49, 0, 0);
        const end2 = new Mesh(masGeo, masMat);
        end2.scale.set(0.75, 0.62, 0.68);
        end2.position.set(rollLen * 0.49, 0, 0);
        sub.add(end1, end2);
      }

      sub.position.set(0, rBig, rollCount === 2 ? (i === 0 ? -0.34 : 0.34) : 0);
      sub.rotation.y = rollCount === 2 ? (i === 0 ? 0.08 : -0.08) : 0.12;
      g.add(sub);
    }
    return g;
  }

  if (kind === "uttapam" || kind === "chilla") {
    const isChilla = kind === "chilla";
    const baseSpec = isChilla
      ? {
          baseHex: 0xddb23a,
          base: "#ddb23a",
          light: "rgba(244,212,102,.52)",
          mid: "rgba(186,136,34,.4)",
          spot: "rgba(126,74,18,.82)",
          spotCount: 24,
          flecks: [
            { color: "rgba(44,112,28,0.88)", count: 55, minR: 1.6, maxR: 3.4 },
            { color: "rgba(244,234,218,0.75)", count: 28, minR: 1.4, maxR: 2.8 }
          ],
          roughness: 0.68,
          edgeThickness: 0.032,
          seed: 97
        }
      : {
          baseHex: 0xe2c480,
          base: "#e2c480",
          light: "rgba(248,232,184,.54)",
          mid: "rgba(196,158,92,.36)",
          spot: "rgba(146,96,36,.65)",
          spotCount: 18,
          roughness: 0.78,
          edgeThickness: 0.075,
          seed: 101
        };
    const spec = applyFlatbreadTintSpec(baseSpec, visual.tint);
    const utMatKey = visual.tint ? `${kind}:${visual.tint}` : kind;

    const baseScale = slot.area === "well" ? 0.52 : slot.hasCompanion ? 0.76 : 0.90;
    const stepX = slot.area === "well" ? 0.05 : slot.hasCompanion ? 0.16 : 0.28;
    const startX = -((n - 1) * stepX) * 0.5;
    const mat = getFlatbreadMat(pool, utMatKey, spec, 0);

    for (let i = 0; i < n; i += 1) {
      const geo = pool.getGeo(`dry:${kind}Disc:${i % 2}`, () =>
        createOrganicDiscGeometry({
          radius: 0.88,
          rings: 10,
          seg: 32,
          seedOffset: i % 2,
          waveAmp: 0.014,
          edgeThickness: spec.edgeThickness
        })
      );
      const m = new Mesh(geo, mat);
      m.scale.setScalar(baseScale);
      const px = startX + i * stepX;
      const py = i * 0.1 * baseScale;
      m.position.set(px, py, i % 2 ? 0.04 : -0.04);
      m.rotation.y = i * 0.8;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);

      if (!isChilla && i === n - 1) {
        // Studded diced tomato, white onion & green chilli on top uttapam
        const topBit = pool.getGeo("dry:utBit", () => new BoxGeometry(0.082, 0.056, 0.082));
        const yTop = () => py + 0.045 * baseScale;
        addInstancedScatter(g, 14, 0.58 * baseScale, 0.58 * baseScale, yTop, topBit, pool.getFoodMat(0xd43624), rnd).position.set(px, 0, m.position.z);
        addInstancedScatter(g, 14, 0.58 * baseScale, 0.58 * baseScale, yTop, topBit, pool.getFoodMat(0xf4eef2), rnd).position.set(px, 0, m.position.z);
        addCorianderBits(g, pool, 12, 0.56 * baseScale, 0.56 * baseScale, yTop, rnd).position.set(px, 0, m.position.z);
      }
    }
    return g;
  }

  if (kind === "idli") {
    const idGeo = pool.getGeo("dry:idli", () => new SphereGeometry(0.44, 18, 12));
    const idMat = pool.getFoodMat(0xf5f2e6, { roughness: 0.82, clearcoat: 0.04 });
    const offsets = getPieceOffsets(n, slot);
    const sc =
      slot.area === "well"
        ? n >= 4
          ? 0.42
          : 0.56
        : slot.hasCompanion
          ? n >= 4
            ? 0.54
            : 0.66
          : n >= 5
            ? 0.8
            : n === 4
              ? 0.88
              : 0.96;
    for (const [dx, dz] of offsets) {
      const m = new Mesh(idGeo, idMat);
      m.scale.set(sc, 0.46 * sc, sc);
      m.position.set(dx, 0.44 * 0.46 * sc, dz);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "vada") {
    const vadaGeo = pool.getGeo("dry:vada", () => new TorusGeometry(0.27, 0.132, 12, 22));
    const vadaMat = pool.getFoodMat(0xa8601e, { roughness: 0.66, clearcoat: 0.12 });
    const offsets = getPieceOffsets(n, slot);
    const sc =
      slot.area === "well"
        ? n >= 4
          ? 0.46
          : 0.62
        : slot.hasCompanion
          ? n >= 4
            ? 0.56
            : 0.68
          : n >= 5
            ? 0.8
            : n === 4
              ? 0.88
              : 0.98;
    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const m = new Mesh(vadaGeo, vadaMat);
      m.scale.setScalar(sc);
      m.rotation.set(Math.PI / 2 + (i % 2 === 0 ? 0.06 : -0.06), 0, ry);
      m.position.set(dx, 0.14 * sc, dz);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  // vada_sambar: medu vada nestled in rich orange-brown sambar pool
  const poolR = slot.area === "well" ? slot.radius * 0.84 : slot.hasCompanion ? 0.72 : 0.84;
  const sambGeo = pool.getGeo("dry:sambarBase", () => new CylinderGeometry(1, 0.92, 0.16, 26));
  const sambMat = pool.getFoodMat(0xb55214, { roughness: 0.26, clearcoat: 0.68 });
  const poolMesh = new Mesh(sambGeo, sambMat);
  poolMesh.scale.set(poolR, 1, poolR);
  poolMesh.position.y = 0.08;
  poolMesh.receiveShadow = true;
  g.add(poolMesh);

  const vadaGeo = pool.getGeo("dry:vada", () => new TorusGeometry(0.27, 0.132, 12, 22));
  const vadaMat = pool.getFoodMat(0xa65c1a, { roughness: 0.52, clearcoat: 0.35 });
  const vCount = Math.min(3, n);
  const vScale = vCount === 1 ? poolR * 1.12 : poolR * 0.74;
  for (let i = 0; i < vCount; i += 1) {
    const a = (i / vCount) * Math.PI * 2 + 0.5;
    const dist = vCount === 1 ? 0 : poolR * 0.36;
    const m = new Mesh(vadaGeo, vadaMat);
    m.scale.setScalar(vScale);
    m.rotation.set(Math.PI / 2 + 0.12, 0, a);
    m.position.set(Math.cos(a) * dist, 0.16, Math.sin(a) * dist);
    m.castShadow = true;
    g.add(m);
  }
  const vegGeo = pool.getGeo("dry:vegBit", () => new BoxGeometry(0.072, 0.064, 0.072));
  addInstancedScatter(g, 8, poolR * 0.75, poolR * 0.75, () => 0.165, vegGeo, pool.getFoodMat(0xdc8822), rnd);
  addCorianderBits(g, pool, 8, poolR * 0.72, poolR * 0.72, () => 0.172, rnd);
  return g;
}

// ---------------------------------------------------------------------------
// 5. SNACKS & DRY MAINS (22 kinds)
// ---------------------------------------------------------------------------

function buildSnackOrDryMainModel(pool, visual, count, slot, rnd) {
  const g = new Group();
  const kind = visual.kind;
  const n = clampCount(count);
  const isWell = slot.area === "well";

  if (kind === "samosa") {
    const samGeo = pool.getGeo("dry:samosa", () => new CylinderGeometry(0.035, 0.44, 0.52, 3));
    const rimGeo = pool.getGeo("dry:samosaRim", () => new CylinderGeometry(0.45, 0.46, 0.055, 3));
    const samMat = pool.getFoodMat(0xc9882c, { roughness: 0.62, clearcoat: 0.14 });
    const rimMat = pool.getFoodMat(0xa86b1c, { roughness: 0.72, clearcoat: 0.08 });
    const offsets = getPieceOffsets(n, slot);
    const sc = isWell ? (n >= 4 ? 0.42 : 0.56) : slot.hasCompanion ? (n >= 4 ? 0.52 : 0.64) : n >= 5 ? 0.76 : 0.9;
    for (const [dx, dz, ry] of offsets) {
      const sub = new Group();
      const body = new Mesh(samGeo, samMat);
      body.castShadow = true;
      const rim = new Mesh(rimGeo, rimMat);
      rim.position.y = -0.24;
      sub.add(body, rim);
      sub.position.set(dx, 0.28 * sc, dz);
      sub.rotation.set(0.5, ry, 0.22);
      sub.scale.set(sc * 1.08, sc, sc * 0.8);
      g.add(sub);
    }
    return g;
  }

  if (kind === "kachori") {
    const kGeo = pool.getGeo("dry:kachori", () => {
      const pts = [
        [0, 0.17],
        [0.12, 0.21],
        [0.28, 0.2],
        [0.37, 0.11],
        [0.38, 0.02],
        [0.32, -0.08],
        [0, -0.1]
      ].map((p) => new Vector2(p[0], p[1]));
      return new LatheGeometry(pts, 20);
    });
    const kMat = pool.getFoodMat(0xc67e24, { roughness: 0.56, clearcoat: 0.16 });
    const offsets = getPieceOffsets(n, slot);
    const sc = isWell ? (n >= 4 ? 0.48 : 0.62) : slot.hasCompanion ? (n >= 4 ? 0.56 : 0.68) : n >= 5 ? 0.8 : 0.94;
    for (const [dx, dz, ry] of offsets) {
      const m = new Mesh(kGeo, kMat);
      m.position.set(dx, 0.12 * sc, dz);
      m.rotation.y = ry;
      m.scale.setScalar(sc);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "pakora") {
    // Irregular bumpy multi-lobe golden-brown fritters
    const nubGeo = pool.getGeo("dry:pakoraNub", () => new SphereGeometry(0.16, 8, 6));
    const pakMat = pool.getFoodMat(0xb86e1e, { roughness: 0.78, clearcoat: 0.08 });
    const darkMat = pool.getFoodMat(0x9a5414, { roughness: 0.82, clearcoat: 0.05 });
    const pieceCount = Math.max(2, n);
    const offsets = getPieceOffsets(pieceCount, slot);
    const sc = isWell ? 0.52 : slot.hasCompanion ? 0.68 : 0.9;
    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const fritter = new Group();
      const lobes = [
        [0, 0, 0, 1.15, 0.85, 1.05],
        [0.13, 0.04, 0.07, 0.82, 0.72, 0.88],
        [-0.12, 0.05, -0.06, 0.78, 0.7, 0.75],
        [0.03, 0.1, -0.1, 0.68, 0.65, 0.72]
      ];
      for (let k = 0; k < lobes.length; k += 1) {
        const [lx, ly, lz, sx, sy, sz] = lobes[k];
        const m = new Mesh(nubGeo, k === 3 ? darkMat : pakMat);
        m.position.set(lx, ly, lz);
        m.scale.set(sx, sy, sz);
        m.castShadow = true;
        fritter.add(m);
      }
      fritter.position.set(dx, 0.14 * sc, dz);
      fritter.rotation.set((rnd() - 0.5) * 0.3, ry, (rnd() - 0.5) * 0.3);
      fritter.scale.setScalar(sc);
      g.add(fritter);
    }
    return g;
  }

  if (kind === "bread_pakora") {
    // Diagonal triangular battered bread slice with stuffed aloo edge
    const outerGeo = pool.getGeo("dry:breadPakOuter", () => createTrianglePrismGeometry(0.86, 0.78, 0.2, 0.025));
    const breadEdgeGeo = pool.getGeo("dry:breadPakEdge", () => new BoxGeometry(0.96, 0.15, 0.045));
    const stuffGeo = pool.getGeo("dry:breadPakStuff", () => new BoxGeometry(0.92, 0.055, 0.052));
    const batterMat = pool.getFoodMat(0xc88424, { roughness: 0.72, clearcoat: 0.12 });
    const crumbMat = pool.getFoodMat(0xf0e0ba, { roughness: 0.85, clearcoat: 0 });
    const alooMat = pool.getFoodMat(0xdf9c1e, { roughness: 0.68, clearcoat: 0.1 });

    const offsets = getPieceOffsets(n, slot);
    const sc = isWell ? 0.52 : slot.hasCompanion ? 0.66 : n >= 4 ? 0.76 : 0.92;
    for (const [dx, dz, ry] of offsets) {
      const sub = new Group();
      const body = new Mesh(outerGeo, batterMat);
      body.castShadow = true;
      // Show pale bread & yellow aloo masala along the diagonal hypotenuse cut face
      const edge = new Mesh(breadEdgeGeo, crumbMat);
      edge.rotation.y = Math.atan2(0.78, 0.86);
      edge.position.set(0.02, 0, 0.02);
      const stuff = new Mesh(stuffGeo, alooMat);
      stuff.rotation.y = Math.atan2(0.78, 0.86);
      stuff.position.set(0.03, 0, 0.03);
      sub.add(body, edge, stuff);
      sub.position.set(dx, 0.12 * sc, dz);
      sub.rotation.y = ry;
      sub.scale.setScalar(sc);
      g.add(sub);
    }
    return g;
  }

  if (kind === "cutlet") {
    const cutGeo = pool.getGeo("dry:cutlet", () => new CylinderGeometry(0.32, 0.34, 0.16, 18));
    const cutMat = pool.getFoodMat(0xb66c20, { roughness: 0.82, clearcoat: 0.06 });
    const offsets = getPieceOffsets(n, slot);
    const sc = isWell ? 0.52 : slot.hasCompanion ? 0.66 : n >= 4 ? 0.78 : 0.92;
    for (const [dx, dz, ry] of offsets) {
      const m = new Mesh(cutGeo, cutMat);
      m.scale.set(1.24 * sc, sc, 0.84 * sc);
      m.position.set(dx, 0.08 * sc, dz);
      m.rotation.y = ry;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "vada_pav") {
    const pavCount = Math.min(3, n);
    const bunGeo = pool.getGeo("dry:pavHalf", () => createRoundedCubeGeometry(0.68, 0.08, 0.36));
    const vadaBallGeo = pool.getGeo("dry:batataVada", () => new SphereGeometry(0.24, 14, 10));
    const chutneyGeo = pool.getGeo("dry:vpChutney", () => new CylinderGeometry(0.22, 0.22, 0.025, 14));
    const chilliGeo = pool.getGeo("dry:friedChilli", () => {
      const pts = [[-0.16, 0, 0, 0.032], [0, 0.02, 0.03, 0.028], [0.16, 0, -0.02, 0.012]];
      return createCurvedTubeGeometry(pts, 6, true);
    });
    const topBunMat = pool.getFoodMat(0xd69648, { roughness: 0.68, clearcoat: 0.1 });
    const botBunMat = pool.getFoodMat(0xebd2a6, { roughness: 0.84, clearcoat: 0 });
    const vadaMat = pool.getFoodMat(0xc8841e, { roughness: 0.72, clearcoat: 0.1 });
    const greenMat = pool.getFoodMat(0x3a7f24, { roughness: 0.45, clearcoat: 0.3 });
    const redMat = pool.getFoodMat(0xb82c16, { roughness: 0.55 });
    const chilliMat = pool.getFoodMat(0x4a7a22, { roughness: 0.4, clearcoat: 0.35 });

    const offsets = getPieceOffsets(pavCount, slot);
    const sc = isWell ? 0.58 : slot.hasCompanion ? 0.72 : pavCount >= 3 ? 0.82 : 0.96;
    for (const [dx, dz, ry] of offsets) {
      const vp = new Group();
      const bot = new Mesh(bunGeo, botBunMat);
      bot.rotation.x = -Math.PI / 2;
      bot.position.y = 0.11;
      const greenCh = new Mesh(chutneyGeo, greenMat);
      greenCh.position.set(0.05, 0.22, 0.05);
      const redCh = new Mesh(chutneyGeo, redMat);
      redCh.scale.set(0.85, 1, 0.85);
      redCh.position.set(-0.06, 0.225, -0.04);
      const vadaBall = new Mesh(vadaBallGeo, vadaMat);
      vadaBall.scale.set(1.12, 0.62, 1.08);
      vadaBall.position.set(0.06, 0.32, 0.02);
      vadaBall.castShadow = true;
      const top = new Mesh(bunGeo, topBunMat);
      top.rotation.set(-Math.PI / 2 + 0.16, 0, 0);
      top.position.set(0, 0.48, -0.03);
      top.castShadow = true;
      const chilli = new Mesh(chilliGeo, chilliMat);
      chilli.position.set(0.32, 0.1, 0.26);
      chilli.rotation.y = 0.6;
      vp.add(bot, greenCh, redCh, vadaBall, top, chilli);
      vp.position.set(dx, 0, dz);
      vp.rotation.y = ry * 0.4;
      vp.scale.setScalar(sc);
      g.add(vp);
    }
    return g;
  }

  if (kind === "bonda") {
    const bondaGeo = pool.getGeo("dry:bonda", () => new SphereGeometry(0.29, 14, 10));
    const bondaMat = pool.getFoodMat(0xc47e22, { roughness: 0.72, clearcoat: 0.1 });
    const offsets = getPieceOffsets(n, slot);
    const sc = isWell ? 0.54 : slot.hasCompanion ? 0.68 : n >= 4 ? 0.82 : 0.94;
    for (const [dx, dz, ry] of offsets) {
      const m = new Mesh(bondaGeo, bondaMat);
      m.scale.set(1.04 * sc, 0.88 * sc, 0.98 * sc);
      m.position.set(dx, 0.26 * sc, dz);
      m.rotation.y = ry;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "sandwich") {
    // Triangular grilled stacked bread slices with visible green/tomato/cheese filling & grill marks
    const sliceGeo = pool.getGeo("dry:sandTri", () => createTrianglePrismGeometry(0.96, 0.88, 0.085, 0.014));
    const fillGeo = pool.getGeo("dry:sandFill", () => createTrianglePrismGeometry(0.9, 0.82, 0.04, 0.006));
    const grillSpec = {
      baseHex: 0xd69d52,
      base: "#d69d52",
      light: "rgba(242,202,130,.5)",
      mid: "rgba(182,120,48,.4)",
      spot: "rgba(116,64,22,.6)",
      spotCount: 10,
      grillLines: true,
      roughness: 0.76,
      seed: 109
    };
    const topMat = getFlatbreadMat(pool, "sandwich", grillSpec, 0);
    const greenMat = pool.getFoodMat(0x4b942c, { roughness: 0.5 });
    const tomMat = pool.getFoodMat(0xd43022, { roughness: 0.35, clearcoat: 0.35 });
    const cheeseMat = pool.getFoodMat(0xf4cf48, { roughness: 0.4, clearcoat: 0.25 });

    const halves = Math.min(4, Math.max(2, n * 2));
    const offsets = getPieceOffsets(halves, slot);
    const sc = isWell ? 0.48 : slot.hasCompanion ? 0.64 : halves >= 4 ? 0.74 : 0.92;
    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const sw = new Group();
      const b1 = new Mesh(sliceGeo, topMat);
      b1.position.y = 0.05;
      const f1 = new Mesh(fillGeo, greenMat);
      f1.position.y = 0.115;
      const f2 = new Mesh(fillGeo, i % 2 === 0 ? tomMat : cheeseMat);
      f2.position.y = 0.155;
      const b2 = new Mesh(sliceGeo, topMat);
      b2.position.y = 0.22;
      b2.castShadow = true;
      sw.add(b1, f1, f2, b2);
      sw.position.set(dx, 0, dz);
      sw.rotation.y = ry;
      sw.scale.setScalar(sc);
      g.add(sw);
    }
    return g;
  }

  if (kind === "burger") {
    const bCount = Math.min(2, n);
    const botBunGeo = pool.getGeo("dry:burgerBot", () => new CylinderGeometry(0.58, 0.54, 0.16, 20));
    const pattyGeo = pool.getGeo("dry:burgerPatty", () => new CylinderGeometry(0.6, 0.6, 0.16, 20));
    const cheeseGeo = pool.getGeo("dry:burgerCheese", () => new BoxGeometry(0.92, 0.032, 0.92));
    const lettuceGeo = pool.getGeo("dry:burgerLettuce", () => new CylinderGeometry(0.64, 0.64, 0.05, 16));
    const topBunGeo = pool.getGeo("dry:burgerTop", () => new SphereGeometry(0.6, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2));
    const sesameGeo = pool.getGeo("dry:sesame", () => createGrainGeometry(0.018, 0.032));

    const bunMat = pool.getFoodMat(0xd2893a, { roughness: 0.58, clearcoat: 0.18 });
    const pattyMat = pool.getFoodMat(0x5b3214, { roughness: 0.82, clearcoat: 0 });
    const cheeseMat = pool.getFoodMat(0xf2bc2c, { roughness: 0.36, clearcoat: 0.3 });
    const lettuceMat = pool.getFoodMat(0x569a2c, { roughness: 0.52 });
    const sesameMat = pool.getFoodMat(0xf7efd8, { roughness: 0.6 });

    const offsets = getPieceOffsets(bCount, slot);
    const sc = isWell ? 0.68 : slot.hasCompanion ? 0.82 : bCount === 2 ? 0.88 : 1.05;
    for (const [dx, dz] of offsets) {
      const bg = new Group();
      const bot = new Mesh(botBunGeo, bunMat);
      bot.position.y = 0.08;
      const patty = new Mesh(pattyGeo, pattyMat);
      patty.position.y = 0.24;
      const cheese = new Mesh(cheeseGeo, cheeseMat);
      cheese.position.y = 0.335;
      cheese.rotation.y = 0.35;
      const lettuce = new Mesh(lettuceGeo, lettuceMat);
      lettuce.position.y = 0.38;
      const top = new Mesh(topBunGeo, bunMat);
      top.scale.set(1, 0.72, 1);
      top.position.y = 0.4;
      top.castShadow = true;
      bg.add(bot, patty, cheese, lettuce, top);
      addInstancedScatter(bg, 16, 0.42, 0.42, (q) => 0.4 + 0.43 * Math.sqrt(Math.max(0, 1 - q * q * 0.82)), sesameGeo, sesameMat, rnd);
      bg.position.set(dx, 0, dz);
      bg.scale.setScalar(sc);
      g.add(bg);
    }
    return g;
  }

  if (kind === "roll") {
    const rollCount = Math.min(3, Math.max(2, n));
    const rollGeo = pool.getGeo("dry:rollBody", () => new CylinderGeometry(0.25, 0.25, 1.38, 18));
    const fillGeo = pool.getGeo("dry:rollFill", () => new SphereGeometry(0.21, 12, 8));
    const rollSpec = FLATBREAD_SPECS.plain_paratha;
    const rollMat = getFlatbreadMat(pool, "plain_paratha", rollSpec, 0);
    const fillMat = pool.getFoodMat(visual.accentColor ?? 0xb84218, { roughness: 0.45, clearcoat: 0.3 });
    const greenFillMat = pool.getFoodMat(0x4a8e28, { roughness: 0.5 });

    const sc = isWell ? 0.52 : slot.hasCompanion ? 0.74 : 0.96;
    for (let i = 0; i < rollCount; i += 1) {
      const sub = new Group();
      const body = new Mesh(rollGeo, rollMat);
      body.rotation.z = Math.PI / 2;
      body.castShadow = true;
      const f1 = new Mesh(fillGeo, fillMat);
      f1.position.set(0.69, 0, 0);
      f1.scale.set(0.45, 0.85, 0.85);
      const f2 = new Mesh(fillGeo, greenFillMat);
      f2.position.set(0.72, 0.04, 0.04);
      f2.scale.set(0.32, 0.48, 0.48);
      const f3 = new Mesh(fillGeo, fillMat);
      f3.position.set(-0.69, 0, 0);
      f3.scale.set(0.45, 0.85, 0.85);
      sub.add(body, f1, f2, f3);
      const spreadZ = rollCount === 2 ? (i === 0 ? -0.32 : 0.32) : (i - 1) * 0.42;
      sub.position.set((i % 2 === 0 ? -0.1 : 0.1) * sc, 0.25 * sc, spreadZ * sc);
      sub.rotation.y = i % 2 === 0 ? 0.12 : -0.14;
      sub.scale.setScalar(sc);
      g.add(sub);
    }
    return g;
  }

  if (kind === "momos") {
    // Pleated white crescent dumplings
    const bodyGeo = pool.getGeo("dry:momoBody", () => {
      const pts = [
        [-0.24, 0.04, -0.06, 0.09],
        [-0.12, 0.07, 0.04, 0.16],
        [0, 0.08, 0.07, 0.18],
        [0.12, 0.07, 0.04, 0.16],
        [0.24, 0.04, -0.06, 0.09]
      ];
      return createCurvedTubeGeometry(pts, 10, true);
    });
    const pleatGeo = pool.getGeo("dry:momoPleat", () => {
      const pts = [];
      for (let s = 0; s <= 12; s += 1) {
        const t = s / 12;
        const x = (t - 0.5) * 0.44;
        const z = 0.06 - (t - 0.5) * (t - 0.5) * 0.44 + Math.sin(t * Math.PI * 6) * 0.018;
        const y = 0.23 - Math.abs(t - 0.5) * 0.12;
        pts.push([x, y, z, 0.032]);
      }
      return createCurvedTubeGeometry(pts, 6, true);
    });
    const momoMat = pool.getFoodMat(0xf4f0e6, { roughness: 0.72, clearcoat: 0.1 });
    const pleatMat = pool.getFoodMat(0xe7dfd0, { roughness: 0.76, clearcoat: 0.06 });

    const mCount = Math.max(3, n);
    const offsets = getPieceOffsets(mCount, slot);
    const sc = isWell ? 0.62 : slot.hasCompanion ? 0.8 : 1.04;
    for (const [dx, dz, ry] of offsets) {
      const mo = new Group();
      const body = new Mesh(bodyGeo, momoMat);
      body.castShadow = true;
      const pleat = new Mesh(pleatGeo, pleatMat);
      mo.add(body, pleat);
      mo.position.set(dx, 0.08 * sc, dz);
      mo.rotation.y = ry;
      mo.scale.setScalar(sc);
      g.add(mo);
    }
    return g;
  }

  if (kind === "fries") {
    const stickGeo = pool.getGeo("dry:fryStick", () => new BoxGeometry(0.078, 0.072, 0.68));
    const stickMat = pool.getFoodMat(0xe8ba38, { roughness: 0.62, clearcoat: 0.1 });
    const stickCount = isWell ? 14 : 22;
    const spreadX = isWell ? slot.radius * 0.46 : slot.hasCompanion ? 0.48 : 0.76;
    const spreadZ = isWell ? slot.radius * 0.46 : 0.42;
    const sc = isWell ? 0.78 : 1.05;
    for (let i = 0; i < stickCount; i += 1) {
      const m = new Mesh(stickGeo, stickMat);
      m.position.set((rnd() - 0.5) * spreadX * 1.4, 0.04 + (i % 5) * 0.045, (rnd() - 0.5) * spreadZ * 1.4);
      m.rotation.set((rnd() - 0.5) * 0.42, rnd() * Math.PI, (rnd() - 0.5) * 0.35);
      m.scale.setScalar(sc * (0.85 + rnd() * 0.25));
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "dhokla") {
    const cubeGeo = pool.getGeo("dry:dhoklaCube", () => createRoundedCubeGeometry(0.42, 0.04, 0.64));
    const dhokMat = pool.getFoodMat(0xf0cc28, { roughness: 0.84, clearcoat: 0.04 });
    const seedGeo = pool.getGeo("dry:mustardSeed", () => new SphereGeometry(0.022, 5, 4));
    const seedMat = pool.getFoodMat(0x1f1a16, { roughness: 0.65 });
    const dCount = Math.max(2, n);
    const offsets = getPieceOffsets(dCount, slot);
    const sc = isWell ? 0.56 : slot.hasCompanion ? 0.74 : 0.94;
    for (const [dx, dz, ry] of offsets) {
      const sub = new Group();
      const m = new Mesh(cubeGeo, dhokMat);
      m.rotation.x = -Math.PI / 2;
      m.castShadow = true;
      m.receiveShadow = true;
      sub.add(m);
      addInstancedScatter(sub, 5, 0.14, 0.14, () => 0.155, seedGeo, seedMat, rnd);
      addCorianderBits(sub, pool, 3, 0.13, 0.13, () => 0.16, rnd);
      sub.position.set(dx, 0.15 * sc, dz);
      sub.rotation.y = ry * 0.5;
      sub.scale.setScalar(sc);
      g.add(sub);
    }
    return g;
  }

  if (kind === "bhel") {
    const rx = isWell ? slot.radius * 0.8 : slot.hasCompanion ? 0.72 : 1.15;
    const rz = isWell ? slot.radius * 0.8 : 0.72;
    const h = isWell ? 0.34 : 0.44;
    const domeTopY = (q) => h * Math.sqrt(Math.max(0, 1 - Math.min(0.96, q * q))) + 0.025;
    g.add(buildGrainMoundCore(pool, { rx, rz, h, baseColor: 0xeee2c4, grainColor: 0xf4ead0, grainCount: isWell ? 180 : 320, rnd }));
    const sevGeo = pool.getGeo("dry:sevStrand", () => new CylinderGeometry(0.011, 0.011, 0.14, 5));
    addInstancedScatter(g, 42, rx * 0.82, rz * 0.82, (q) => domeTopY(q) + 0.012, sevGeo, pool.getFoodMat(0xe6a824), rnd);
    const bitGeo = pool.getGeo("dry:vegBit", () => new BoxGeometry(0.072, 0.064, 0.072));
    addInstancedScatter(g, 18, rx * 0.8, rz * 0.8, domeTopY, bitGeo, pool.getFoodMat(0xc4281c, { clearcoat: 0.4 }), rnd, [0.65, 1.0]);
    addCorianderBits(g, pool, 18, rx * 0.8, rz * 0.8, domeTopY, rnd);
    return g;
  }

  if (kind === "peanuts") {
    const nutGeo = pool.getGeo("dry:peanutKernel", () => {
      const geo = new SphereGeometry(0.046, 7, 5);
      geo.scale(1.45, 0.78, 0.85);
      return geo;
    });
    const matA = pool.getFoodMat(0xa86028, { roughness: 0.62, clearcoat: 0.14 });
    const matB = pool.getFoodMat(0x883e1c, { roughness: 0.56, clearcoat: 0.18 });
    const spreadR = isWell ? slot.radius * 0.64 : slot.hasCompanion ? 0.54 : 0.74;
    const nutCount = isWell ? 26 : 38;
    const baseDome = new Mesh(
      pool.getGeo("dry:grainDome", () => new SphereGeometry(1, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2)),
      matA
    );
    baseDome.scale.set(spreadR * 0.88, 0.16, spreadR * 0.88);
    g.add(baseDome);
    addInstancedScatter(g, Math.ceil(nutCount * 0.6), spreadR, spreadR, (q) => 0.18 * Math.sqrt(Math.max(0, 1 - q * q)) + 0.03, nutGeo, matA, rnd, [1.0, 1.35], true);
    addInstancedScatter(g, Math.floor(nutCount * 0.4), spreadR, spreadR, (q) => 0.18 * Math.sqrt(Math.max(0, 1 - q * q)) + 0.03, nutGeo, matB, rnd, [1.0, 1.35], true);
    return g;
  }

  if (kind === "chowmein" || kind === "maggi") {
    const isMaggi = kind === "maggi";
    const rx = isWell ? slot.radius * 0.82 : slot.hasCompanion ? 0.74 : 1.28;
    const rz = isWell ? slot.radius * 0.82 : 0.76;
    const h = isWell ? 0.36 : 0.48;
    const domeTopY = (q) => h * Math.sqrt(Math.max(0, 1 - Math.min(0.95, q * q))) + 0.02;
    const noodleCol = isMaggi ? 0xecc22c : 0xdcb054;
    const base = buildGrainMoundCore(pool, { rx, rz, h: h * 0.86, baseColor: noodleCol, grainCount: 0, rnd });
    g.add(base);

    const waveGeo = pool.getGeo(`dry:noodleWave:${isMaggi ? "m" : "c"}`, () => {
      const pts = [];
      const steps = 12;
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        const x = (t - 0.5) * 0.54;
        const z = Math.sin(t * Math.PI * (isMaggi ? 3.8 : 2.2)) * (isMaggi ? 0.08 : 0.09);
        const y = Math.cos(t * Math.PI * 1.8) * 0.03;
        pts.push([x, y, z, isMaggi ? 0.022 : 0.024]);
      }
      return createCurvedTubeGeometry(pts, 6, false);
    });
    const waveMat = pool.getFoodMat(noodleCol, { roughness: 0.46, clearcoat: 0.32 });
    addInstancedScatter(g, isWell ? 34 : 56, rx * 0.78, rz * 0.78, domeTopY, waveGeo, waveMat, rnd, [0.8, 1.25], true);

    const bitGeo = pool.getGeo("dry:vegBit", () => new BoxGeometry(0.072, 0.064, 0.072));
    const peaGeo = pool.getGeo("dry:pea", () => new SphereGeometry(0.044, 7, 5));
    addInstancedScatter(g, 16, rx * 0.8, rz * 0.8, domeTopY, bitGeo, pool.getFoodMat(isMaggi ? 0xd9561e : 0xe06818), rnd);
    addInstancedScatter(g, 16, rx * 0.8, rz * 0.8, domeTopY, peaGeo, pool.getFoodMat(0x468a26), rnd);
    addCorianderBits(g, pool, 14, rx * 0.78, rz * 0.78, domeTopY, rnd);
    return g;
  }

  if (kind === "pasta") {
    const rx = isWell ? slot.radius * 0.82 : slot.hasCompanion ? 0.74 : 1.22;
    const rz = isWell ? slot.radius * 0.82 : 0.74;
    const h = isWell ? 0.34 : 0.44;
    const sauceCol = visual.color ?? 0xf0e4c6;
    const domeTopY = (q) => h * Math.sqrt(Math.max(0, 1 - Math.min(0.95, q * q))) + 0.025;
    g.add(buildGrainMoundCore(pool, { rx, rz, h: h * 0.76, baseColor: sauceCol, grainCount: 0, matOpts: { roughness: 0.34, clearcoat: 0.55 }, rnd }));

    const macGeo = pool.getGeo("dry:macaroni", () => {
      const pts = [];
      for (let s = 0; s <= 8; s += 1) {
        const a = (s / 8) * Math.PI * 0.95;
        pts.push([Math.cos(a) * 0.11, 0, Math.sin(a) * 0.11, 0.046]);
      }
      return createCurvedTubeGeometry(pts, 7, true);
    });
    const macMat = pool.getFoodMat(sauceCol, { roughness: 0.36, clearcoat: 0.48 });
    addInstancedScatter(g, isWell ? 24 : 40, rx * 0.8, rz * 0.8, domeTopY, macGeo, macMat, rnd, [0.85, 1.2], true);
    addCorianderBits(g, pool, 12, rx * 0.76, rz * 0.76, domeTopY, rnd);
    return g;
  }

  if (kind === "pav_bhaji" || kind === "misal_pav") {
    const isMisal = kind === "misal_pav";
    const sc = isWell ? 0.48 : slot.hasCompanion ? 0.62 : 1.0;
    const bhajiGeo = pool.getGeo("dry:bhajiMound", () => new SphereGeometry(0.72, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2));
    const bhajiMat = pool.getFoodMat(isMisal ? 0xb43012 : 0xc64416, { roughness: 0.34, clearcoat: 0.48 });
    const bhaji = new Mesh(bhajiGeo, bhajiMat);
    bhaji.scale.set(1.02 * sc, 0.52 * sc, 0.92 * sc);
    bhaji.position.set(-0.72 * sc, 0, 0);
    bhaji.castShadow = true;
    g.add(bhaji);

    if (isMisal) {
      // Crunchy golden farsan/sev + white onion on top of misal
      const sevGeo = pool.getGeo("dry:sevStrand", () => new CylinderGeometry(0.011, 0.011, 0.14, 5));
      addInstancedScatter(g, 32, 0.5 * sc, 0.48 * sc, (q) => 0.38 * sc * Math.sqrt(Math.max(0, 1 - q * q)) + 0.02, sevGeo, pool.getFoodMat(0xe6a828), rnd).position.set(-0.72 * sc, 0, 0);
      const onionBit = pool.getGeo("dry:vegBit", () => new BoxGeometry(0.072, 0.064, 0.072));
      addInstancedScatter(g, 12, 0.46 * sc, 0.44 * sc, (q) => 0.39 * sc * Math.sqrt(Math.max(0, 1 - q * q)) + 0.02, onionBit, pool.getFoodMat(0xf4eff4), rnd).position.set(-0.72 * sc, 0, 0);
    } else {
      // Melting square yellow butter pat on bhaji + coriander
      const patGeo = pool.getGeo("dry:butterPat", () => createRoundedCubeGeometry(0.24, 0.03, 0.36));
      const pat = new Mesh(patGeo, pool.getFoodMat(0xf6de6e, { roughness: 0.22, clearcoat: 0.72 }));
      pat.position.set(-0.72 * sc, 0.38 * sc, 0);
      pat.scale.setScalar(1.05 * sc);
      g.add(pat);
      addCorianderBits(g, pool, 10, 0.46 * sc, 0.44 * sc, (q) => 0.37 * sc * Math.sqrt(Math.max(0, 1 - q * q)) + 0.02, rnd).position.set(-0.72 * sc, 0, 0);
    }

    // Two buttered golden square pav buns alongside
    const pavGeo = pool.getGeo("dry:pavBun", () => createRoundedCubeGeometry(0.64, 0.09, 0.68));
    const pavMat = pool.getFoodMat(0xe2b268, { roughness: 0.66, clearcoat: 0.16 });
    for (let i = 0; i < 2; i += 1) {
      const p = new Mesh(pavGeo, pavMat);
      p.scale.setScalar(sc);
      p.position.set(0.74 * sc, 0.24 * sc, (i === 0 ? -0.36 : 0.36) * sc);
      p.rotation.y = i === 0 ? 0.08 : -0.1;
      p.castShadow = true;
      p.receiveShadow = true;
      g.add(p);
    }
    return g;
  }

  if (kind === "chole_bhature") {
    const sc = isWell ? 0.46 : slot.hasCompanion ? 0.62 : 1.0;
    // Large puffed oval golden bhatura on the left
    const bhSpec = {
      baseHex: 0xe3b66c,
      base: "#e3b66c",
      light: "rgba(250,222,158,.58)",
      mid: "rgba(198,144,72,.4)",
      spot: "rgba(136,78,24,.72)",
      spotCount: 18,
      roughness: 0.46,
      clearcoat: 0.28,
      seed: 79
    };
    const bhGeo = pool.getGeo("dry:cbBhatura", () =>
      createOrganicDiscGeometry({ radius: 0.78, rings: 11, seg: 32, puffHeight: 0.34, scaleX: 1.18, scaleZ: 0.88 })
    );
    const bh = new Mesh(bhGeo, getFlatbreadMat(pool, "bhatura", bhSpec, 0));
    bh.scale.setScalar(sc);
    bh.position.set(-0.62 * sc, 0.04, 0);
    bh.rotation.y = 0.15;
    bh.castShadow = true;
    g.add(bh);

    // Rich dark spiced chole mound on the right with chickpea beans
    const chGeo = pool.getGeo("dry:bhajiMound", () => new SphereGeometry(0.72, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2));
    const ch = new Mesh(chGeo, pool.getFoodMat(0x783e16, { roughness: 0.38, clearcoat: 0.42 }));
    ch.scale.set(0.92 * sc, 0.52 * sc, 0.9 * sc);
    ch.position.set(0.84 * sc, 0, 0);
    g.add(ch);
    const beanGeo = pool.getGeo("dry:chickpea", () => new SphereGeometry(0.056, 7, 5));
    addInstancedScatter(g, 20, 0.52 * sc, 0.5 * sc, (q) => 0.36 * sc * Math.sqrt(Math.max(0, 1 - q * q)) + 0.02, beanGeo, pool.getFoodMat(0xc49044, { roughness: 0.42 }), rnd).position.set(0.84 * sc, 0, 0);
    addCorianderBits(g, pool, 10, 0.46 * sc, 0.44 * sc, (q) => 0.38 * sc * Math.sqrt(Math.max(0, 1 - q * q)) + 0.02, rnd).position.set(0.84 * sc, 0, 0);
    return g;
  }

  // puff (flaky rectangular layered pastry patty)
  const puffGeo = pool.getGeo("dry:puff", () => createRoundedCubeGeometry(0.58, 0.06, 0.5));
  const puffMat = pool.getFoodMat(0xd89d46, { roughness: 0.62, clearcoat: 0.12 });
  const offsets = getPieceOffsets(n, slot);
  const sc = isWell ? 0.52 : slot.hasCompanion ? 0.66 : n >= 4 ? 0.78 : 0.94;
  for (const [dx, dz, ry] of offsets) {
    const m = new Mesh(puffGeo, puffMat);
    m.scale.set(1.32 * sc, 0.58 * sc, 0.88 * sc);
    m.position.set(dx, 0.16 * sc, dz);
    m.rotation.y = ry * 0.4;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

// ---------------------------------------------------------------------------
// 6. EGGS & DRY MEATS (10 kinds)
// ---------------------------------------------------------------------------

function createBoiledEggGeometries(pool) {
  const halfLen = 0.36;
  const maxR = 0.255;
  const segs = 20;

  const evalEggRadius = (t) => {
    const sinVal = Math.sin(t * Math.PI);
    // Asymmetric hen's egg profile: narrower at t -> 0 (-X), plumper at t -> 1 (+X)
    return maxR * sinVal * (1 - 0.14 * Math.cos(t * Math.PI));
  };

  const makeProfilePoints = () => {
    const pts = [];
    for (let i = 0; i <= segs; i += 1) {
      const t = i / segs;
      const y = (t * 2 - 1) * halfLen;
      const r = i === 0 || i === segs ? 0 : evalEggRadius(t);
      pts.push(new Vector2(r, y));
    }
    return pts;
  };

  const wholeGeo = pool.getGeo("dry:peeledEggWhole", () => {
    const geo = new LatheGeometry(makeProfilePoints(), 26);
    geo.rotateZ(-Math.PI / 2);
    // Gently flattened on underside so it rests naturally on a flat tray
    geo.scale(1, 0.94, 1);
    geo.computeVertexNormals();
    return geo;
  });

  const halfCupGeo = pool.getGeo("dry:peeledEggHalfCup", () => {
    const geo = new LatheGeometry(makeProfilePoints(), 24, 0, Math.PI);
    // Maps old +X (sin(phi) >= 0) to -Y (rounded back down) and cut face to flat Y=0 plane
    geo.rotateZ(-Math.PI / 2);
    geo.scale(1, 0.96, 1);
    geo.computeVertexNormals();
    return geo;
  });

  const cutFaceGeo = pool.getGeo("dry:peeledEggCutFace", () => {
    const s = new Shape();
    for (let i = 0; i <= segs; i += 1) {
      const t = i / segs;
      const x = (t * 2 - 1) * halfLen;
      const z = i === 0 || i === segs ? 0 : evalEggRadius(t);
      if (i === 0) s.moveTo(x, z);
      else s.lineTo(x, z);
    }
    for (let i = segs - 1; i >= 0; i -= 1) {
      const t = i / segs;
      const x = (t * 2 - 1) * halfLen;
      const z = i === 0 || i === segs ? 0 : -evalEggRadius(t);
      s.lineTo(x, z);
    }
    s.closePath();
    const geo = new ExtrudeGeometry(s, {
      depth: 0.012,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.006,
      bevelSegments: 2,
      curveSegments: 8
    });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, -0.012, 0);
    geo.computeVertexNormals();
    return geo;
  });

  const yolkRingGeo = pool.getGeo("dry:peeledEggYolkRing", () => new RingGeometry(0.118, 0.148, 22));
  const yolkGeo = pool.getGeo(
    "dry:peeledEggYolk",
    () => new SphereGeometry(0.138, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2)
  );

  return { wholeGeo, halfCupGeo, cutFaceGeo, yolkRingGeo, yolkGeo };
}

function getBoiledEggOffsets(count, slot) {
  const n = clampCount(count);
  if (slot.area === "well") {
    const largeWell = slot.radius >= 0.65;
    const spread = largeWell ? slot.radius * 0.44 : slot.radius * 0.42;
    if (n === 1) return [[0, 0, 0.28]];
    if (n === 2) {
      return [
        [0, spread * 0.72, 0.2],
        [0, -spread * 0.72, -0.35]
      ];
    }
    if (n === 3) {
      return [
        [0, spread * 0.85, 0.18],
        [-spread * 0.88, -spread * 0.56, 0.75],
        [spread * 0.88, -spread * 0.56, -0.68]
      ];
    }
    if (n === 4) {
      return [
        [-spread * 0.72, spread * 0.72, 0.35],
        [spread * 0.72, spread * 0.72, -0.4],
        [-spread * 0.72, -spread * 0.72, -0.25],
        [spread * 0.72, -spread * 0.72, 0.5]
      ];
    }
    return [
      [-spread * 0.78, spread * 0.76, 0.3],
      [spread * 0.78, spread * 0.76, -0.35],
      [-spread * 0.86, -spread * 0.56, 0.65],
      [spread * 0.86, -spread * 0.56, -0.58],
      [0, -spread * 0.08, 1.45]
    ];
  }
  return getPieceOffsets(n, slot);
}

function buildEggOrDryMeatModel(pool, visual, count, slot, rnd) {
  const g = new Group();
  const kind = visual.kind;
  const n = clampCount(count);
  const isWell = slot.area === "well";

  if (kind === "boiled_egg") {
    const { wholeGeo, halfCupGeo, cutFaceGeo, yolkRingGeo, yolkGeo } = createBoiledEggGeometries(pool);
    // Smooth matte peeled egg-white albumen with subtle organic sheen
    const whiteMat = pool.getFoodMat(0xfaf5eb, { roughness: 0.48, clearcoat: 0.16, ccr: 0.25 });
    const cutMat = pool.getFoodMat(0xf6f0e2, { roughness: 0.52, clearcoat: 0.08 });
    // Soft cooked-egg yolk transition collar and velvety golden hard-boiled yolk dome
    const ringMat = pool.getFoodMat(0xe8d08e, { roughness: 0.74, clearcoat: 0.04 });
    const yolkMat = pool.getFoodMat(0xf2b422, { roughness: 0.72, clearcoat: 0.04 });

    const offsets = getBoiledEggOffsets(n, slot);
    const largeWell = isWell && slot.radius >= 0.65;
    const sc = isWell
      ? largeWell
        ? n === 1
          ? 1.06
          : n === 2
            ? 0.96
            : n === 3
              ? 0.86
              : n === 4
                ? 0.78
                : 0.72
        : n === 1
          ? 0.94
          : n === 2
            ? 0.78
            : n === 3
              ? 0.7
              : 0.62
      : slot.hasCompanion
        ? n >= 4
          ? 0.82
          : 0.94
        : 1.06;

    // Show clean halved peeled eggs alongside whole peeled eggs when count > 1
    const halfCount = n <= 3 ? 1 : 2;

    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      if (i < halfCount) {
        const half = new Group();
        const bowl = new Mesh(halfCupGeo, whiteMat);
        bowl.castShadow = true;
        bowl.receiveShadow = true;
        const cutFace = new Mesh(cutFaceGeo, cutMat);
        cutFace.receiveShadow = true;
        const yolkCollar = new Mesh(yolkRingGeo, ringMat);
        yolkCollar.rotation.x = -Math.PI / 2;
        yolkCollar.scale.set(1.06, 0.96, 1);
        yolkCollar.position.set(0.055, 0.009, 0);
        const yolk = new Mesh(yolkGeo, yolkMat);
        yolk.scale.set(1.06, 0.78, 0.96);
        yolk.position.set(0.055, 0.006, 0);
        yolk.castShadow = true;
        half.add(bowl, cutFace, yolkCollar, yolk);
        half.position.set(dx, 0.25 * sc, dz);
        half.rotation.set(0.1, ry, 0);
        half.scale.setScalar(sc);
        g.add(half);
      } else {
        const egg = new Mesh(wholeGeo, whiteMat);
        egg.position.set(dx, 0.24 * sc, dz);
        egg.rotation.set(0, ry, 0.04);
        egg.scale.setScalar(sc);
        egg.castShadow = true;
        egg.receiveShadow = true;
        g.add(egg);
      }
    }
    return g;
  }

  if (kind === "omelette") {
    // Folded half-moon golden omelette with onion/tomato/coriander flecks
    const halfMoonGeo = pool.getGeo("dry:omeletteFold", () => {
      const s = new Shape();
      s.absarc(0, 0, 0.84, 0, Math.PI, false);
      s.closePath();
      const geo = new ExtrudeGeometry(s, {
        depth: 0.14,
        bevelEnabled: true,
        bevelThickness: 0.045,
        bevelSize: 0.045,
        bevelSegments: 2,
        curveSegments: 18
      });
      geo.rotateX(-Math.PI / 2);
      geo.center();
      return geo;
    });
    const omMat = pool.getFoodMat(0xeec23c, { roughness: 0.56, clearcoat: 0.16 });
    const omCount = Math.min(3, n);
    const sc = isWell ? 0.54 : slot.hasCompanion ? 0.78 : omCount >= 2 ? 0.82 : 1.05;
    const bitGeo = pool.getGeo("dry:vegBit", () => new BoxGeometry(0.072, 0.064, 0.072));

    for (let i = 0; i < omCount; i += 1) {
      const sub = new Group();
      const m = new Mesh(halfMoonGeo, omMat);
      m.castShadow = true;
      m.receiveShadow = true;
      sub.add(m);
      if (i === omCount - 1) {
        addInstancedScatter(sub, 10, 0.55, 0.26, () => 0.115, bitGeo, pool.getFoodMat(0xd43824), rnd).position.set(0, 0, -0.06);
        addInstancedScatter(sub, 10, 0.55, 0.26, () => 0.115, bitGeo, pool.getFoodMat(0xf4eff2), rnd).position.set(0, 0, -0.06);
        addCorianderBits(sub, pool, 10, 0.52, 0.24, () => 0.12, rnd).position.set(0, 0, -0.06);
      }
      sub.position.set((i - (omCount - 1) / 2) * 0.26 * sc, 0.11 * sc + i * 0.14 * sc, (i % 2 ? 0.08 : -0.06) * sc);
      sub.rotation.y = 0.25 * (i - (omCount - 1) / 2);
      sub.scale.setScalar(sc);
      g.add(sub);
    }
    return g;
  }

  if (kind === "egg_bhurji" || kind === "paneer_bhurji") {
    const isPaneer = kind === "paneer_bhurji";
    const rx = isWell ? slot.radius * 0.8 : slot.hasCompanion ? 0.72 : 1.1;
    const rz = isWell ? slot.radius * 0.8 : 0.7;
    const h = isWell ? 0.34 : 0.42;
    const domeTopY = (q) => h * Math.sqrt(Math.max(0, 1 - Math.min(0.95, q * q))) + 0.02;
    const baseCol = isPaneer ? 0xe8cc7c : 0xe8b42c;
    g.add(buildGrainMoundCore(pool, { rx, rz, h: h * 0.8, baseColor: baseCol, grainCount: 0, matOpts: { roughness: 0.62 }, rnd }));

    const curdGeo = pool.getGeo("dry:bhurjiCurd", () => new SphereGeometry(0.075, 7, 5));
    const mat1 = pool.getFoodMat(isPaneer ? 0xf6eed8 : 0xf2c638, { roughness: 0.68, clearcoat: 0.12 });
    const mat2 = pool.getFoodMat(isPaneer ? 0xdca246 : 0xdc941c, { roughness: 0.62, clearcoat: 0.16 });
    addInstancedScatter(g, isWell ? 36 : 56, rx * 0.85, rz * 0.85, domeTopY, curdGeo, mat1, rnd, [0.75, 1.35], true);
    addInstancedScatter(g, isWell ? 22 : 34, rx * 0.82, rz * 0.82, domeTopY, curdGeo, mat2, rnd, [0.7, 1.2]);
    const bitGeo = pool.getGeo("dry:vegBit", () => new BoxGeometry(0.072, 0.064, 0.072));
    addInstancedScatter(g, 16, rx * 0.78, rz * 0.78, domeTopY, bitGeo, pool.getFoodMat(0xd43822), rnd);
    addCorianderBits(g, pool, 14, rx * 0.76, rz * 0.76, domeTopY, rnd);
    return g;
  }

  if (kind === "paneer_tikka") {
    const cubeGeo = pool.getGeo("dry:tikkaCube", () => createRoundedCubeGeometry(0.32, 0.045));
    const charGeo = pool.getGeo("dry:tikkaChar", () => new SphereGeometry(0.055, 6, 5));
    const capGeo = pool.getGeo("dry:capsicum", () => new BoxGeometry(0.24, 0.045, 0.22));
    const tikkaMat = pool.getFoodMat(0xcc4616, { roughness: 0.56, clearcoat: 0.24 });
    const charMat = pool.getFoodMat(0x2c1408, { roughness: 0.88, clearcoat: 0 });
    const greenMat = pool.getFoodMat(0x3a8226, { roughness: 0.44, clearcoat: 0.28 });

    const pCount = Math.max(4, Math.min(5, n + 2));
    const offsets = getPieceOffsets(pCount, slot);
    const sc = isWell ? 0.58 : slot.hasCompanion ? 0.78 : 1.02;
    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const sub = new Group();
      const cube = new Mesh(cubeGeo, tikkaMat);
      cube.castShadow = true;
      const char1 = new Mesh(charGeo, charMat);
      char1.position.set(0.11, 0.1, 0.08);
      const char2 = new Mesh(charGeo, charMat);
      char2.position.set(-0.1, 0.1, -0.09);
      sub.add(cube, char1, char2);
      sub.position.set(dx, 0.15 * sc, dz);
      sub.rotation.set((rnd() - 0.5) * 0.25, ry, (rnd() - 0.5) * 0.25);
      sub.scale.setScalar(sc);
      g.add(sub);

      if (i % 2 === 0) {
        const cap = new Mesh(capGeo, greenMat);
        cap.position.set(dx + 0.16 * sc, 0.06 * sc, dz - 0.12 * sc);
        cap.rotation.set(0.2, ry + 0.7, 0.1);
        cap.scale.setScalar(sc);
        g.add(cap);
      }
    }
    return g;
  }

  if (kind === "chicken_dry" || kind === "chicken_tikka" || kind === "fried_chicken" || kind === "chilli_chicken") {
    const isChilli = kind === "chilli_chicken";
    const isFried = kind === "fried_chicken";
    const isTikka = kind === "chicken_tikka";

    const mainCol = isChilli ? 0x7c1d10 : isFried ? 0xba6e20 : isTikka ? 0xc43c14 : 0x903212;
    const matOpts = isChilli
      ? { roughness: 0.22, clearcoat: 0.88 }
      : isFried
        ? { roughness: 0.8, clearcoat: 0.06 }
        : { roughness: 0.54, clearcoat: 0.22 };
    const pieceGeo = pool.getGeo("dry:chickenChunk", () => new SphereGeometry(0.24, 10, 8));
    const pieceMat = pool.getFoodMat(mainCol, matOpts);
    const charMat = pool.getFoodMat(0x2a1208, { roughness: 0.9, clearcoat: 0 });
    const charGeo = pool.getGeo("dry:tikkaChar", () => new SphereGeometry(0.055, 6, 5));

    const pCount = Math.max(4, Math.min(5, n + 2));
    const offsets = getPieceOffsets(pCount, slot);
    const sc = isWell ? 0.56 : slot.hasCompanion ? 0.76 : 0.98;
    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const chunk = new Group();
      const body = new Mesh(pieceGeo, pieceMat);
      body.scale.set(1.28, 0.76, 0.92);
      body.castShadow = true;
      chunk.add(body);
      if (isFried) {
        const nub = new Mesh(pieceGeo, pieceMat);
        nub.scale.set(0.68, 0.62, 0.68);
        nub.position.set(0.14, 0.06, 0.08);
        chunk.add(nub);
      }
      if (isTikka || kind === "chicken_dry") {
        const ch = new Mesh(charGeo, charMat);
        ch.position.set(0.08, 0.14, 0.04);
        chunk.add(ch);
      }
      chunk.position.set(dx, 0.18 * sc, dz);
      chunk.rotation.set((rnd() - 0.5) * 0.3, ry, (rnd() - 0.5) * 0.3);
      chunk.scale.setScalar(sc);
      g.add(chunk);
    }

    if (isChilli) {
      const capGeo = pool.getGeo("dry:capsicum", () => new BoxGeometry(0.24, 0.045, 0.22));
      addInstancedScatter(g, 8, (isWell ? slot.radius * 0.55 : 0.65), (isWell ? slot.radius * 0.55 : 0.5), () => 0.12, capGeo, pool.getFoodMat(0x3a8224, { clearcoat: 0.5 }), rnd, [0.7 * sc, 1.0 * sc]);
    } else {
      addCorianderBits(g, pool, 8, (isWell ? slot.radius * 0.55 : 0.68), (isWell ? slot.radius * 0.55 : 0.48), () => 0.28 * sc, rnd);
    }
    return g;
  }

  // fish_fry: golden spiced flat tapered fish fillet + sear lines + lemon wedge
  const filletGeo = pool.getGeo("dry:fishFillet", () => {
    const s = new Shape();
    s.moveTo(-0.78, 0);
    s.quadraticCurveTo(-0.25, 0.42, 0.46, 0.24);
    s.quadraticCurveTo(0.82, 0.12, 0.88, 0);
    s.quadraticCurveTo(0.82, -0.12, 0.46, -0.24);
    s.quadraticCurveTo(-0.25, -0.42, -0.78, 0);
    const geo = new ExtrudeGeometry(s, {
      depth: 0.13,
      bevelEnabled: true,
      bevelThickness: 0.032,
      bevelSize: 0.03,
      bevelSegments: 2,
      curveSegments: 14
    });
    geo.rotateX(-Math.PI / 2);
    geo.center();
    return geo;
  });
  const fishSpec = {
    baseHex: 0xc2641c,
    base: "#c2641c",
    light: "rgba(232,148,58,.5)",
    mid: "rgba(156,64,18,.45)",
    spot: "rgba(74,28,8,.88)",
    spotCount: 22,
    grillLines: true,
    roughness: 0.56,
    clearcoat: 0.22,
    seed: 127
  };
  const fishMat = getFlatbreadMat(pool, "fish_fry", fishSpec, 0);
  const fCount = Math.min(2, n);
  const sc = isWell ? 0.54 : slot.hasCompanion ? 0.78 : 1.04;
  for (let i = 0; i < fCount; i += 1) {
    const m = new Mesh(filletGeo, fishMat);
    m.scale.setScalar(sc);
    m.position.set(0, 0.1 * sc, fCount === 2 ? (i === 0 ? -0.34 : 0.34) * sc : 0);
    m.rotation.y = i === 0 ? 0.12 : -0.14;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  // Lemon wedge garnish
  const lemGeo = pool.getGeo("dry:lemonWedge", () => new CylinderGeometry(0.18, 0.18, 0.09, 12, 1, false, 0, Math.PI));
  const lem = new Mesh(lemGeo, pool.getFoodMat(0xf2d62e, { roughness: 0.35, clearcoat: 0.35 }));
  lem.scale.setScalar(sc);
  lem.position.set(0.58 * sc, 0.08 * sc, 0.38 * sc);
  lem.rotation.set(0.35, 0.8, 0.2);
  g.add(lem);
  return g;
}

// ---------------------------------------------------------------------------
// 7. DRY SWEETS, FRUITS & SALAD (10 kinds)
// ---------------------------------------------------------------------------

function buildSweetFruitOrSaladModel(pool, visual, count, slot, rnd) {
  const g = new Group();
  const kind = visual.kind;
  const n = clampCount(count);
  const isWell = slot.area === "well";

  if (kind === "gulab_jamun" || kind === "rasgulla") {
    const isGJ = kind === "gulab_jamun";
    if (isWell) {
      const syrGeo = pool.getGeo("dry:syrupPool", () => new CylinderGeometry(1, 0.94, 0.09, 22));
      const syr = new Mesh(syrGeo, pool.getFoodMat(isGJ ? 0xbd8224 : 0xebe6d6, { roughness: 0.16, clearcoat: 0.9 }));
      syr.scale.set(slot.radius * 0.82, 1, slot.radius * 0.82);
      syr.position.y = 0.045;
      g.add(syr);
    }
    const ballGeo = pool.getGeo("dry:sweetBall", () => new SphereGeometry(0.24, 16, 12));
    const ballMat = pool.getFoodMat(isGJ ? 0x5a220e : 0xf6f2e8, {
      roughness: isGJ ? 0.18 : 0.72,
      clearcoat: isGJ ? 0.9 : 0.1
    });
    const offsets = getPieceOffsets(n, slot);
    const sc = isWell ? (n >= 4 ? 0.62 : 0.84) : slot.hasCompanion ? 0.82 : 1.02;
    for (const [dx, dz] of offsets) {
      const m = new Mesh(ballGeo, ballMat);
      m.scale.setScalar(sc);
      m.position.set(dx, 0.24 * sc, dz);
      m.castShadow = true;
      g.add(m);
    }
    if (isGJ) {
      addCorianderBits(g, pool, 6, (isWell ? slot.radius * 0.48 : 0.45), (isWell ? slot.radius * 0.48 : 0.45), () => 0.47 * sc, rnd);
    }
    return g;
  }

  if (kind === "jalebi") {
    // True bright-orange concentric spiral coil geometry
    const coilGeo = pool.getGeo("dry:jalebiSpiral", () => {
      const pts = [];
      const steps = 44;
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        const a = t * Math.PI * 2 * 2.75;
        const rr = 0.045 + t * 0.28;
        pts.push([Math.cos(a) * rr, Math.sin(t * Math.PI * 4) * 0.012, Math.sin(a) * rr, 0.036]);
      }
      return createCurvedTubeGeometry(pts, 7, true);
    });
    const jMat = pool.getFoodMat(0xee7a10, { roughness: 0.2, clearcoat: 0.88 });
    const jCount = Math.min(4, Math.max(2, n));
    const offsets = getPieceOffsets(jCount, slot);
    const sc = isWell ? 0.66 : slot.hasCompanion ? 0.86 : 1.12;
    for (let i = 0; i < offsets.length; i += 1) {
      const [dx, dz, ry] = offsets[i];
      const m = new Mesh(coilGeo, jMat);
      m.scale.setScalar(sc);
      m.position.set(dx * 0.72, 0.045 * sc + (i % 2) * 0.045 * sc, dz * 0.72);
      m.rotation.set((i % 2 === 0 ? 1 : -1) * 0.08, ry, 0.06);
      m.castShadow = true;
      g.add(m);
    }
    return g;
  }

  if (kind === "laddu") {
    const ballGeo = pool.getGeo("dry:sweetBall", () => new SphereGeometry(0.24, 16, 12));
    const nubGeo = pool.getGeo("dry:boondiNub", () => new SphereGeometry(0.038, 6, 4));
    const ladColor = visual.color ?? 0xe88e1c;
    const ladMat = pool.getFoodMat(ladColor, { roughness: 0.76, clearcoat: 0.08 });
    const nubMat = pool.getFoodMat(visual.accentColor ?? 0xd47612, { roughness: 0.72, clearcoat: 0.1 });
    const offsets = getPieceOffsets(n, slot);
    const sc = isWell ? (n >= 4 ? 0.62 : 0.84) : slot.hasCompanion ? 0.84 : 1.04;
    for (const [dx, dz] of offsets) {
      const sub = new Group();
      const b = new Mesh(ballGeo, ladMat);
      b.castShadow = true;
      sub.add(b);
      // Granular boondi texture nubs across the upper hemisphere
      addInstancedScatter(sub, 14, 0.2, 0.2, (q) => 0.22 * Math.sqrt(Math.max(0, 1 - q * q * 0.8)), nubGeo, nubMat, rnd);
      sub.position.set(dx, 0.24 * sc, dz);
      sub.scale.setScalar(sc);
      g.add(sub);
    }
    return g;
  }

  if (kind === "barfi") {
    // Diamond-shaped creamy fudge piece with subtle metallic silver vark sheen on top
    const diamondGeo = pool.getGeo("dry:barfiDiamond", () => {
      const s = new Shape();
      s.moveTo(0, 0.28);
      s.lineTo(0.22, 0);
      s.lineTo(0, -0.28);
      s.lineTo(-0.22, 0);
      s.closePath();
      const geo = new ExtrudeGeometry(s, {
        depth: 0.14,
        bevelEnabled: true,
        bevelThickness: 0.018,
        bevelSize: 0.016,
        bevelSegments: 2,
        curveSegments: 4
      });
      geo.rotateX(-Math.PI / 2);
      geo.center();
      return geo;
    });
    const varkGeo = pool.getGeo("dry:barfiVark", () => {
      const s = new Shape();
      s.moveTo(0, 0.22);
      s.lineTo(0.17, 0);
      s.lineTo(0, -0.22);
      s.lineTo(-0.17, 0);
      s.closePath();
      const geo = new ExtrudeGeometry(s, { depth: 0.008, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      geo.center();
      return geo;
    });
    const barfiMat = pool.getFoodMat(visual.color ?? 0xf0e2c2, { roughness: 0.44, clearcoat: 0.22 });
    const varkMat = pool.getFoodMat(0xdce2e6, { roughness: 0.22, metalness: 0.86, clearcoat: 0.4, env: 0.9 });
    const pistaGeo = pool.getGeo("dry:pistaSpeck", () => new SphereGeometry(0.026, 5, 4));
    const pistaMat = pool.getFoodMat(0x5a9a32, { roughness: 0.55 });

    const offsets = getPieceOffsets(n, slot);
    const sc = isWell ? 0.68 : slot.hasCompanion ? 0.88 : 1.08;
    for (const [dx, dz, ry] of offsets) {
      const sub = new Group();
      const body = new Mesh(diamondGeo, barfiMat);
      body.castShadow = true;
      const vark = new Mesh(varkGeo, varkMat);
      vark.position.y = 0.092;
      const pista = new Mesh(pistaGeo, pistaMat);
      pista.scale.set(1.3, 0.45, 0.8);
      pista.position.set(0.02, 0.1, -0.02);
      sub.add(body, vark, pista);
      sub.position.set(dx, 0.09 * sc, dz);
      sub.rotation.y = ry * 0.4;
      sub.scale.setScalar(sc);
      g.add(sub);
    }
    return g;
  }

  if (kind === "banana") {
    // True curved crescent yellow banana with dark stem & tip
    const bodyGeo = pool.getGeo("dry:bananaCurve", () => {
      const pts = [];
      const steps = 14;
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        const a = (t - 0.5) * 1.45;
        const x = Math.sin(a) * 0.66;
        const z = (1 - Math.cos(a)) * 0.42 - 0.12;
        const taper = Math.sin(t * Math.PI);
        const r = 0.036 + taper * 0.088;
        pts.push([x, 0, z, r]);
      }
      return createCurvedTubeGeometry(pts, 10, true);
    });
    const tipGeo = pool.getGeo("dry:banTip", () => new SphereGeometry(0.044, 7, 5));
    const banMat = pool.getFoodMat(0xf0c82c, { roughness: 0.48, clearcoat: 0.18 });
    const tipMat = pool.getFoodMat(0x5c3a18, { roughness: 0.86, clearcoat: 0 });

    const bCount = Math.min(3, n);
    const sc = isWell ? 0.72 : slot.hasCompanion ? 0.92 : 1.18;
    for (let i = 0; i < bCount; i += 1) {
      const sub = new Group();
      const b = new Mesh(bodyGeo, banMat);
      b.castShadow = true;
      const t1 = new Mesh(tipGeo, tipMat);
      t1.position.set(-0.44, 0, 0.02);
      const t2 = new Mesh(tipGeo, tipMat);
      t2.scale.set(0.7, 0.7, 0.7);
      t2.position.set(0.44, 0, 0.02);
      sub.add(b, t1, t2);
      sub.position.set(0, 0.12 * sc + i * 0.04, (i - (bCount - 1) / 2) * 0.28 * sc);
      sub.rotation.set(0.1, 0.22 - i * 0.25, 0.04);
      sub.scale.setScalar(sc);
      g.add(sub);
    }
    return g;
  }

  if (kind === "apple" || kind === "whole_fruit") {
    const isApple = kind === "apple";
    const fruitGeo = pool.getGeo("dry:wholeFruit", () => {
      const pts = [
        [0, 0.04],
        [0.14, 0],
        [0.32, 0.1],
        [0.38, 0.28],
        [0.36, 0.48],
        [0.24, 0.62],
        [0.09, 0.64],
        [0, 0.56]
      ].map((p) => new Vector2(p[0], p[1]));
      return new LatheGeometry(pts, 20);
    });
    const stemGeo = pool.getGeo("dry:fruitStem", () => new CylinderGeometry(0.018, 0.024, 0.16, 6));
    const leafGeo = pool.getGeo("dry:fruitLeaf", () => {
      const s = new Shape();
      s.moveTo(0, 0);
      s.quadraticCurveTo(0.08, 0.06, 0.18, 0);
      s.quadraticCurveTo(0.08, -0.06, 0, 0);
      return new ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: false });
    });

    const fMat = pool.getFoodMat(isApple ? 0xc82622 : (visual.color ?? 0xe68422), {
      roughness: 0.28,
      clearcoat: 0.52
    });
    const stemMat = pool.getFoodMat(0x5a361a, { roughness: 0.85, clearcoat: 0 });
    const leafMat = pool.getFoodMat(0x468828, { roughness: 0.55, clearcoat: 0.15 });

    const fCount = Math.min(3, n);
    const offsets = getPieceOffsets(fCount, slot);
    const sc = isWell ? (fCount > 1 ? 0.64 : 0.88) : slot.hasCompanion ? 0.86 : 1.04;
    for (const [dx, dz, ry] of offsets) {
      const sub = new Group();
      const body = new Mesh(fruitGeo, fMat);
      body.castShadow = true;
      const stem = new Mesh(stemGeo, stemMat);
      stem.position.set(0.02, 0.64, 0);
      stem.rotation.z = -0.25;
      const leaf = new Mesh(leafGeo, leafMat);
      leaf.rotation.x = -Math.PI / 2 + 0.35;
      leaf.position.set(0.04, 0.68, 0);
      sub.add(body, stem, leaf);
      sub.position.set(dx, 0, dz);
      sub.rotation.y = ry;
      sub.scale.setScalar(sc);
      g.add(sub);
    }
    return g;
  }

  if (kind === "cut_fruit") {
    // Vibrant colourful wedges & cubes (papaya/mango orange, watermelon crimson, pineapple yellow, guava green)
    const cubeGeo = pool.getGeo("dry:fruitCube", () => createRoundedCubeGeometry(0.24, 0.03));
    const wedgeGeo = pool.getGeo("dry:fruitWedge", () => new CylinderGeometry(0.24, 0.24, 0.1, 12, 1, false, 0, Math.PI * 0.72));
    const mats = [
      pool.getFoodMat(0xec861c, { roughness: 0.32, clearcoat: 0.5 }), // papaya / mango
      pool.getFoodMat(0xd82834, { roughness: 0.3, clearcoat: 0.55 }),  // watermelon / apple
      pool.getFoodMat(0xf0cc36, { roughness: 0.36, clearcoat: 0.42 }), // pineapple / banana
      pool.getFoodMat(0x6da838, { roughness: 0.4, clearcoat: 0.35 })   // guava / kiwi
    ];
    const spreadX = isWell ? slot.radius * 0.52 : slot.hasCompanion ? 0.56 : 0.88;
    const spreadZ = isWell ? slot.radius * 0.52 : 0.54;
    const sc = isWell ? 0.68 : 0.98;
    const total = isWell ? 9 : 14;
    for (let i = 0; i < total; i += 1) {
      const a = (i / total) * Math.PI * 2 + rnd() * 0.4;
      const q = i < 3 ? 0.25 : 0.6 + rnd() * 0.38;
      const isWedge = i % 3 === 0;
      const m = new Mesh(isWedge ? wedgeGeo : cubeGeo, mats[i % mats.length]);
      m.position.set(Math.cos(a) * q * spreadX, (0.1 + (i % 3) * 0.065) * sc, Math.sin(a) * q * spreadZ);
      m.rotation.set((rnd() - 0.5) * 0.6, rnd() * 6.2, (rnd() - 0.5) * 0.6);
      m.scale.setScalar(sc * (0.85 + rnd() * 0.25));
      m.castShadow = true;
      g.add(m);
    }
    return g;
  }

  // salad: overlapping cucumber, tomato, onion rings & carrot slices + lemon wedge
  const sliceGeo = pool.getGeo("dry:saladSlice", () => new CylinderGeometry(0.22, 0.22, 0.046, 16));
  const innerCucGeo = pool.getGeo("dry:cucInner", () => new CylinderGeometry(0.18, 0.18, 0.049, 14));
  const onionRingGeo = pool.getGeo("dry:onionRing", () => new TorusGeometry(0.18, 0.032, 7, 16));
  const lemGeo = pool.getGeo("dry:lemonWedge", () => new CylinderGeometry(0.18, 0.18, 0.09, 12, 1, false, 0, Math.PI));

  const cucSkinMat = pool.getFoodMat(0x3a7a26, { roughness: 0.42, clearcoat: 0.24 });
  const cucInMat = pool.getFoodMat(0xcde6aa, { roughness: 0.38, clearcoat: 0.3 });
  const tomMat = pool.getFoodMat(0xd63424, { roughness: 0.28, clearcoat: 0.52 });
  const carMat = pool.getFoodMat(0xe67218, { roughness: 0.44, clearcoat: 0.22 });
  const oniMat = pool.getFoodMat(0xf0e6f2, { roughness: 0.45, clearcoat: 0.2 });
  const lemMat = pool.getFoodMat(0xf2d62e, { roughness: 0.34, clearcoat: 0.36 });

  const sc = isWell ? 0.72 : slot.hasCompanion ? 0.94 : 1.18;
  const spread = isWell ? 0.24 : 0.42;

  const placements = [
    ["cuc", -0.9, -0.45, 0.16, 0],
    ["tom", 0.55, -0.65, -0.18, 1],
    ["car", -0.3, 0.65, 0.2, 2],
    ["cuc", 0.85, 0.42, -0.14, 3],
    ["oni", -0.1, -0.05, 0.12, 4],
    ["tom", -0.7, 0.3, 0.22, 5],
    ["car", 0.35, -0.1, -0.12, 6],
    ["oni", 0.22, 0.52, 0.15, 7]
  ];

  for (const [type, ux, uz, tilt, idx] of placements) {
    const x = ux * spread;
    const z = uz * spread;
    const y = (0.04 + idx * 0.022) * sc;
    if (type === "cuc") {
      const sub = new Group();
      sub.add(new Mesh(sliceGeo, cucSkinMat), new Mesh(innerCucGeo, cucInMat));
      sub.position.set(x, y, z);
      sub.rotation.set(tilt * 0.7, idx * 0.7, tilt);
      sub.scale.setScalar(sc);
      sub.children[0].castShadow = true;
      g.add(sub);
    } else if (type === "oni") {
      const ring = new Mesh(onionRingGeo, oniMat);
      ring.position.set(x, y + 0.02, z);
      ring.rotation.set(Math.PI / 2 + tilt * 0.6, 0, idx);
      ring.scale.setScalar(sc);
      ring.castShadow = true;
      g.add(ring);
    } else {
      const m = new Mesh(sliceGeo, type === "tom" ? tomMat : carMat);
      m.position.set(x, y, z);
      m.rotation.set(tilt * 0.7, idx * 0.9, tilt);
      m.scale.setScalar((type === "car" ? 0.76 : 1) * sc);
      m.castShadow = true;
      g.add(m);
    }
  }

  const lemon = new Mesh(lemGeo, lemMat);
  lemon.position.set(0.65 * spread, 0.14 * sc, -0.15 * spread);
  lemon.rotation.set(0.45, 0.9, 0.25);
  lemon.scale.setScalar(sc);
  lemon.castShadow = true;
  g.add(lemon);
  return g;
}

// ---------------------------------------------------------------------------
// PUBLIC DISPATCHER
// ---------------------------------------------------------------------------

const FLATBREAD_SET = new Set([
  "chapati",
  "butter_chapati",
  "tandoori_roti",
  "naan",
  "butter_naan",
  "plain_paratha",
  "aloo_paratha",
  "gobi_paratha",
  "paneer_paratha",
  "methi_paratha",
  "laccha_paratha",
  "onion_paratha",
  "puri",
  "bhatura",
  "kulcha",
  "missi_roti",
  "bhakri",
  "bread",
  "bread_toast"
]);

const CRISP_SET = new Set(["papad", "fried_papad", "fryums"]);

const RICE_GRAIN_SET = new Set([
  "rice",
  "jeera_rice",
  "pulao",
  "peas_pulao",
  "biryani",
  "khichdi",
  "curd_rice",
  "lemon_rice",
  "tamarind_rice",
  "tomato_rice",
  "fried_rice",
  "poha",
  "upma",
  "vermicelli",
  "pongal",
  "daliya",
  "oats",
  "cornflakes"
]);

const SOUTH_INDIAN_SET = new Set([
  "dosa",
  "masala_dosa",
  "uttapam",
  "idli",
  "vada",
  "vada_sambar",
  "chilla"
]);

function addLayeredHeapPieces(parent, count, rx, rz, heapH, pieceR, geo, mat, rnd, opts = {}) {
  const n = Math.max(1, Math.round(count));
  const im = new InstancedMesh(geo, mat, n);
  const dummy = new Object3D();
  const sxMul = opts.sx ?? 1;
  const syMul = opts.sy ?? 1;
  const szMul = opts.sz ?? 1;
  const tier0End = Math.floor(n * 0.4);
  const tier1End = Math.floor(n * 0.78);
  const goldenAngle = 2.399963229728653;

  for (let i = 0; i < n; i += 1) {
    let q;
    let y;
    let a;
    if (i < tier0End) {
      const t = (i + 0.5) / Math.max(1, tier0End);
      a = t * Math.PI * 2 + (rnd() - 0.5) * 0.35;
      q = 0.65 + rnd() * 0.35;
      y = pieceR * 0.85 + rnd() * pieceR * 0.32;
    } else if (i < tier1End) {
      const idx = i - tier0End;
      a = idx * goldenAngle + (rnd() - 0.5) * 0.35;
      q = 0.28 + rnd() * 0.44;
      y = heapH * Math.sqrt(Math.max(0, 1 - Math.min(0.98, q * q))) * 0.86 + pieceR * 0.35 + rnd() * pieceR * 0.28;
    } else {
      const idx = i - tier1End;
      a = idx * goldenAngle + 0.7 + (rnd() - 0.5) * 0.4;
      q = Math.sqrt(rnd()) * 0.36;
      y = heapH * (0.76 + (1 - q / 0.36) * 0.24) + rnd() * pieceR * 0.35;
    }
    const x = Math.cos(a) * q * rx;
    const z = Math.sin(a) * q * rz;
    dummy.position.set(x, y, z);
    dummy.rotation.set(rnd() * Math.PI, rnd() * Math.PI * 2, rnd() * Math.PI);
    const sc = 0.88 + rnd() * 0.28;
    dummy.scale.set(sc * sxMul, sc * syMul, sc * szMul);
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
  }
  im.castShadow = Boolean(opts.castShadow);
  im.receiveShadow = true;
  parent.add(im);
  return im;
}

function buildSmallPieceHeapModel(pool, visual, slot, rnd) {
  const g = new Group();
  const kind = visual.kind;
  const variant = visual.variant || "";
  const isWell = slot.area === "well";
  const spreadX = isWell
    ? slot.radius * 0.72
    : slot.totalSlots >= 4
      ? slot.halfWidth * 0.76
      : slot.hasCompanion
        ? 0.62
        : 0.92;
  const spreadZ = isWell
    ? slot.radius * 0.72
    : slot.totalSlots >= 4
      ? slot.halfDepth * 0.76
      : 0.62;
  const heapH = isWell ? Math.min(0.28, slot.radius * 0.44) : slot.totalSlots >= 4 ? 0.24 : 0.30;
  const totalPieces = isWell ? 62 : 76;
  const domeTopY = (q) => heapH * Math.sqrt(Math.max(0, 1 - Math.min(0.96, q * q))) + 0.028;

  const addCore = (colorHex, matOpts = {}) => {
    const core = new Mesh(
      pool.getGeo("dry:grainDome", () => new SphereGeometry(1, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2)),
      pool.getFoodMat(colorHex, { clearcoat: 0, roughness: 0.82, ...matOpts })
    );
    core.scale.set(spreadX * 0.58, heapH * 0.48, spreadZ * 0.58);
    core.receiveShadow = true;
    g.add(core);
  };

  if (kind === "boondi") {
    const isSweet = variant === "sweet";
    const pearlGeo = pool.getGeo("dry:boondiPearl", () => new SphereGeometry(0.044, 6, 5));
    if (isSweet) {
      addCore(0xc85508, { roughness: 0.42, clearcoat: 0.35 });
      const matA = pool.getFoodMat(0xee7b12, { roughness: 0.28, clearcoat: 0.55 });
      const matB = pool.getFoodMat(0xf69e1c, { roughness: 0.26, clearcoat: 0.58 });
      const matC = pool.getFoodMat(0xdc620a, { roughness: 0.3, clearcoat: 0.52 });
      const nA = Math.round(totalPieces * 0.44);
      const nB = Math.round(totalPieces * 0.34);
      const nC = Math.max(8, totalPieces - nA - nB);
      addLayeredHeapPieces(g, nA, spreadX, spreadZ, heapH, 0.044, pearlGeo, matA, rnd, { castShadow: true });
      addLayeredHeapPieces(g, nB, spreadX, spreadZ, heapH, 0.044, pearlGeo, matB, rnd, { castShadow: true });
      addLayeredHeapPieces(g, nC, spreadX, spreadZ, heapH, 0.044, pearlGeo, matC, rnd);
      // Small pale melon-seed / pistachio flecks on top of sweet boondi
      const speckGeo = pool.getGeo("dry:boondiSpeck", () => new SphereGeometry(0.022, 5, 4));
      addInstancedScatter(g, 6, spreadX * 0.52, spreadZ * 0.52, domeTopY, speckGeo, pool.getFoodMat(0xf4ead2, { roughness: 0.55 }), rnd, [0.9, 1.25]);
    } else {
      addCore(0xb87612, { roughness: 0.72, clearcoat: 0.08 });
      const matA = pool.getFoodMat(0xe8aa24, { roughness: 0.62, clearcoat: 0.14 });
      const matB = pool.getFoodMat(0xd48e16, { roughness: 0.66, clearcoat: 0.12 });
      const nA = Math.round(totalPieces * 0.58);
      addLayeredHeapPieces(g, nA, spreadX, spreadZ, heapH, 0.044, pearlGeo, matA, rnd, { castShadow: true });
      addLayeredHeapPieces(g, totalPieces - nA, spreadX, spreadZ, heapH, 0.044, pearlGeo, matB, rnd);
    }
    return g;
  }

  if (kind === "chickpeas") {
    const isChana = variant === "chana";
    const peaR = isChana ? 0.052 : 0.056;
    const peaGeo = pool.getGeo(
      isChana ? "dry:chanaPiece" : "dry:chickpeaPiece",
      () => new SphereGeometry(peaR, 7, 5)
    );
    const sx = isChana ? 1.12 : 1.14;
    const sy = 0.92;
    const sz = isChana ? 0.95 : 0.96;
    if (isChana) {
      addCore(0x42230f, { roughness: 0.68, clearcoat: 0.08 });
      const matA = pool.getFoodMat(0x6b3e1e, { roughness: 0.52, clearcoat: 0.16 });
      const matB = pool.getFoodMat(0x4e2b12, { roughness: 0.56, clearcoat: 0.14 });
      const nA = Math.round(totalPieces * 0.58);
      addLayeredHeapPieces(g, nA, spreadX, spreadZ, heapH, peaR, peaGeo, matA, rnd, { sx, sy, sz, castShadow: true });
      addLayeredHeapPieces(g, totalPieces - nA, spreadX, spreadZ, heapH, peaR, peaGeo, matB, rnd, { sx, sy, sz });
    } else {
      addCore(0xa88248, { roughness: 0.65, clearcoat: 0.08 });
      const matA = pool.getFoodMat(0xdcb874, { roughness: 0.48, clearcoat: 0.18 });
      const matB = pool.getFoodMat(0xc79e58, { roughness: 0.52, clearcoat: 0.15 });
      const nA = Math.round(totalPieces * 0.6);
      addLayeredHeapPieces(g, nA, spreadX, spreadZ, heapH, peaR, peaGeo, matA, rnd, { sx, sy, sz, castShadow: true });
      addLayeredHeapPieces(g, totalPieces - nA, spreadX, spreadZ, heapH, peaR, peaGeo, matB, rnd, { sx, sy, sz });
    }
    addCorianderBits(g, pool, 6, spreadX * 0.6, spreadZ * 0.6, domeTopY, rnd);
    return g;
  }

  if (kind === "sprouts") {
    addCore(0x5e7628, { roughness: 0.72, clearcoat: 0.06 });
    const beanGeo = pool.getGeo("dry:sproutBean", () => new SphereGeometry(0.044, 6, 5));
    const matA = pool.getFoodMat(0x7c9c38, { roughness: 0.55, clearcoat: 0.14 });
    const matB = pool.getFoodMat(0x9cb44e, { roughness: 0.52, clearcoat: 0.16 });
    const nA = Math.round(totalPieces * 0.58);
    addLayeredHeapPieces(g, nA, spreadX, spreadZ, heapH, 0.044, beanGeo, matA, rnd, { sx: 1.25, sy: 0.82, sz: 0.85, castShadow: true });
    addLayeredHeapPieces(g, totalPieces - nA, spreadX, spreadZ, heapH, 0.044, beanGeo, matB, rnd, { sx: 1.25, sy: 0.82, sz: 0.85 });
    const tailGeo = pool.getGeo("dry:sproutTail", () => new CylinderGeometry(0.011, 0.008, 0.09, 5));
    addInstancedScatter(g, 28, spreadX * 0.86, spreadZ * 0.86, (q) => domeTopY(q) * 0.94, tailGeo, pool.getFoodMat(0xf2ead2, { roughness: 0.62, clearcoat: 0.08 }), rnd, [0.85, 1.25]);
    const tomGeo = pool.getGeo("dry:sproutTom", () => new BoxGeometry(0.056, 0.042, 0.056));
    addInstancedScatter(g, 8, spreadX * 0.72, spreadZ * 0.72, domeTopY, tomGeo, pool.getFoodMat(0xd43824, { roughness: 0.36, clearcoat: 0.35 }), rnd, [0.8, 1.15]);
    addCorianderBits(g, pool, 6, spreadX * 0.65, spreadZ * 0.65, domeTopY, rnd);
    return g;
  }

  if (kind === "corn") {
    addCore(0xc49412, { roughness: 0.56, clearcoat: 0.18 });
    const kernelGeo = pool.getGeo("dry:cornKernel", () => new SphereGeometry(0.048, 7, 5));
    const matA = pool.getFoodMat(0xf4cc28, { roughness: 0.34, clearcoat: 0.38 });
    const matB = pool.getFoodMat(0xe4b018, { roughness: 0.38, clearcoat: 0.32 });
    const nA = Math.round(totalPieces * 0.62);
    addLayeredHeapPieces(g, nA, spreadX, spreadZ, heapH, 0.048, kernelGeo, matA, rnd, { sx: 1.15, sy: 0.74, sz: 0.95, castShadow: true });
    addLayeredHeapPieces(g, totalPieces - nA, spreadX, spreadZ, heapH, 0.048, kernelGeo, matB, rnd, { sx: 1.15, sy: 0.74, sz: 0.95 });
    addCorianderBits(g, pool, 6, spreadX * 0.6, spreadZ * 0.6, domeTopY, rnd);
    return g;
  }

  // peanuts
  addCore(0x7c461a, { roughness: 0.76, clearcoat: 0.08 });
  const nutGeo = pool.getGeo("dry:peanutPiece", () => new SphereGeometry(0.048, 7, 5));
  const matA = pool.getFoodMat(0xa86028, { roughness: 0.58, clearcoat: 0.16 });
  const matB = pool.getFoodMat(0x883e1c, { roughness: 0.54, clearcoat: 0.18 });
  const nA = Math.round(totalPieces * 0.6);
  addLayeredHeapPieces(g, nA, spreadX, spreadZ, heapH, 0.048, nutGeo, matA, rnd, { sx: 1.45, sy: 0.78, sz: 0.85, castShadow: true });
  addLayeredHeapPieces(g, totalPieces - nA, spreadX, spreadZ, heapH, 0.048, nutGeo, matB, rnd, { sx: 1.45, sy: 0.78, sz: 0.85 });
  return g;
}

const SMALL_HEAP_SET = new Set(["chickpeas", "sprouts", "corn", "boondi", "peanuts"]);

const SNACK_DRY_SET = new Set([
  "samosa",
  "kachori",
  "pakora",
  "bread_pakora",
  "cutlet",
  "vada_pav",
  "bonda",
  "sandwich",
  "burger",
  "roll",
  "momos",
  "fries",
  "dhokla",
  "bhel",
  "chowmein",
  "maggi",
  "pasta",
  "pav_bhaji",
  "misal_pav",
  "chole_bhature",
  "puff"
]);

const EGG_MEAT_SET = new Set([
  "boiled_egg",
  "omelette",
  "egg_bhurji",
  "paneer_bhurji",
  "paneer_tikka",
  "chicken_dry",
  "chicken_tikka",
  "fried_chicken",
  "chilli_chicken",
  "fish_fry"
]);

const SWEET_FRUIT_SALAD_SET = new Set([
  "gulab_jamun",
  "rasgulla",
  "jalebi",
  "laddu",
  "barfi",
  "banana",
  "apple",
  "whole_fruit",
  "cut_fruit",
  "salad"
]);

/**
 * Builds a procedural 3D mesh group for any dry food kind in `DRY_FOOD_KINDS`.
 * Returns `null` when `visual.kind` is not handled by this module.
 *
 * @param {{ getGeo: Function, getMat: Function, getTex: Function, getFoodMat: Function }} pool
 * @param {{ kind: string, color?: number, accentColor?: number, variant?: string }} visual
 * @param {number} count
 * @param {{ area: "big" | "well", radius?: number, halfWidth?: number, halfDepth?: number, hasCompanion?: boolean, yBase: number }} slotInfo
 * @param {() => number} [rnd]
 * @returns {Group | null}
 */
export function buildDryFoodMesh(pool, visual, count = 1, slotInfo = { area: "big", yBase: -0.34 }, rnd = makeRng(17)) {
  if (!visual || !DRY_FOOD_KINDS.has(visual.kind)) {
    return null;
  }

  const slot = normalizeSlot(slotInfo);
  const rand = typeof rnd === "function" ? rnd : makeRng(17);
  const kind = visual.kind;
  let inner;

  if (FLATBREAD_SET.has(kind)) {
    inner = buildFlatbreadModel(pool, visual, count, slot, rand);
  } else if (CRISP_SET.has(kind)) {
    inner = buildCrispSideModel(pool, visual, count, slot, rand);
  } else if (RICE_GRAIN_SET.has(kind)) {
    inner = buildRiceOrGrainModel(pool, visual, count, slot, rand);
  } else if (SOUTH_INDIAN_SET.has(kind)) {
    inner = buildSouthIndianModel(pool, visual, count, slot, rand);
  } else if (SMALL_HEAP_SET.has(kind)) {
    inner = buildSmallPieceHeapModel(pool, visual, slot, rand);
  } else if (SNACK_DRY_SET.has(kind)) {
    inner = buildSnackOrDryMainModel(pool, visual, count, slot, rand);
  } else if (EGG_MEAT_SET.has(kind)) {
    inner = buildEggOrDryMeatModel(pool, visual, count, slot, rand);
  } else if (SWEET_FRUIT_SALAD_SET.has(kind)) {
    inner = buildSweetFruitOrSaladModel(pool, visual, count, slot, rand);
  } else {
    return null;
  }

  const root = new Group();
  root.name = `dry:${kind}`;
  root.add(inner);
  return fitAndGroundGroup(root, inner, slot);
}
