import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  Mesh,
  Object3D,
  Shape,
  SphereGeometry,
  TorusGeometry
} from "three";

export const WET_FOOD_KINDS = Object.freeze(
  new Set([
    // Dals & legumes
    "dal_plain",
    "dal_tadka",
    "dal_makhani",
    "masoor_dal",
    "chana_dal",
    "dal_palak",
    "chole",
    "rajma",
    "chana",
    "kala_chana",
    "sambar",
    "rasam",
    "kadhi",
    "kootu",
    // Paneer gravies
    "palak_paneer",
    "matar_paneer",
    "butter_paneer",
    "kadai_paneer",
    "paneer_do_pyaza",
    "chilli_paneer",
    "paneer_dry",
    "plain_paneer",
    // Sabzis
    "aloo_gobi",
    "aloo_matar",
    "aloo_jeera",
    "dum_aloo",
    "aloo_palak",
    "aloo_sabzi",
    "methi_aloo",
    "shimla_mirch",
    "bhindi",
    "baingan",
    "aloo_baingan",
    "lauki",
    "turai",
    "tinda",
    "cabbage",
    "beans",
    "beetroot",
    "soya_chunks",
    "mix_veg",
    "malai_kofta",
    "mushroom",
    "karela",
    "korma",
    "manchurian",
    "gatte",
    "kathal",
    // Egg & meat curries
    "egg_curry",
    "chicken_curry",
    "butter_chicken",
    "kadai_chicken",
    "fish_curry",
    // Wet sweets
    "kheer",
    "sevai",
    "vermicelli_kheer",
    "halwa",
    "gajar_halwa",
    "fruit_custard",
    "ice_cream",
    // Condiments
    "pickle",
    "green_chutney",
    "red_chutney",
    "ketchup",
    "imli_chutney",
    "coconut_chutney",
    "butter",
    "jam",
    "peanut_butter",
    "cheese_slice",
    // Dairy
    "curd",
    "raita",
    // Drinks (in steel glass)
    "milk",
    "tea",
    "black_tea",
    "coffee",
    "black_coffee",
    "cold_coffee",
    "lassi",
    "buttermilk",
    "juice",
    // Fallback neutral wet curry
    "unknown_curry"
  ])
);

const DRINK_KINDS = new Set([
  "milk",
  "tea",
  "black_tea",
  "coffee",
  "black_coffee",
  "cold_coffee",
  "lassi",
  "buttermilk",
  "juice"
]);

function makeDefaultRnd(seed = 19) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function roundedRectShape(w, h, r) {
  const s = new Shape();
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

function createSurfaceGeometry(r, amp, freq = 5, rings = 10, seg = 28) {
  const geo = new BufferGeometry();
  const pos = [];
  const idx = [];
  for (let i = 0; i <= rings; i += 1) {
    const q = (i / rings) * r;
    const e = 1 - (q / r) ** 6;
    const rimDip = (q / r) ** 10 * Math.min(0.045, r * 0.08);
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

function createRoundedCubeGeometry(size, bevel = size * 0.14) {
  const inner = Math.max(0.02, size - bevel * 2);
  const shape = roundedRectShape(inner, inner, bevel * 0.6);
  const geo = new ExtrudeGeometry(shape, {
    depth: inner * 0.72,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 5
  });
  geo.center();
  return geo;
}

function addBits(g, n, spreadR, geo, mat, y, rnd, scaleRange = [0.8, 1.2], opts = {}) {
  if (n <= 0) return null;
  const im = new InstancedMesh(geo, mat, n);
  const dummy = new Object3D();
  const sxMul = opts.sx ?? 1;
  const syMul = opts.sy ?? 1;
  const szMul = opts.sz ?? 1;
  const yJitter = opts.yJitter ?? 0.018;
  const flatRot = Boolean(opts.flat);
  for (let i = 0; i < n; i += 1) {
    const a = rnd() * Math.PI * 2;
    const q = Math.sqrt(rnd()) * spreadR;
    dummy.position.set(Math.cos(a) * q, y + rnd() * yJitter, Math.sin(a) * q);
    if (flatRot) {
      dummy.rotation.set((rnd() - 0.5) * 0.35, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.35);
    } else {
      dummy.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    }
    const sc = scaleRange[0] + rnd() * (scaleRange[1] - scaleRange[0]);
    dummy.scale.set(sc * sxMul, sc * syMul, sc * szMul);
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
  }
  im.castShadow = Boolean(opts.castShadow);
  g.add(im);
  return im;
}

function addCoriander(g, pool, n, spreadR, y, rnd, color = 0x3b7a28) {
  const geo = pool.getGeo("wet:leaf", () => new CylinderGeometry(0.042, 0.042, 0.008, 5));
  const mat = pool.getFoodMat(color, { clearcoat: 0, roughness: 0.68 });
  return addBits(g, n, spreadR, geo, mat, y, rnd, [0.75, 1.15], { flat: true, yJitter: 0.01 });
}

function addCreamSwirl(g, pool, r, y, color = 0xf7f2e6, thickness = 0.022) {
  const outerGeo = pool.getGeo(`wet:swirl1:${r.toFixed(3)}:${thickness.toFixed(3)}`, () =>
    new TorusGeometry(r * 0.42, thickness, 6, 20, Math.PI * 1.45)
  );
  const innerGeo = pool.getGeo(`wet:swirl2:${r.toFixed(3)}:${thickness.toFixed(3)}`, () =>
    new TorusGeometry(r * 0.21, thickness * 0.85, 6, 16, Math.PI * 1.3)
  );
  const mat = pool.getFoodMat(color, { roughness: 0.28, clearcoat: 0.42 });
  const outer = new Mesh(outerGeo, mat);
  outer.rotation.x = Math.PI / 2;
  outer.position.y = y;
  const inner = new Mesh(innerGeo, mat);
  inner.rotation.x = Math.PI / 2;
  inner.rotation.z = 2.1;
  inner.position.y = y + 0.003;
  g.add(outer, inner);
}

function addPaneerCubes(g, pool, r, y, rnd, count = 6, color = 0xf4ead2, sizeFrac = 0.29, matOpts = {}) {
  const sz = Math.max(0.08, r * sizeFrac);
  const geo = pool.getGeo(`wet:cube:${sz.toFixed(3)}`, () => createRoundedCubeGeometry(sz));
  const mat = pool.getFoodMat(color, { clearcoat: 0.16, roughness: 0.48, ...matOpts });
  for (let i = 0; i < count; i += 1) {
    const a = (i / count) * Math.PI * 2 + 0.45;
    const dist = count === 1 ? 0 : r * (i % 3 === 0 ? 0.18 : 0.46);
    const m = new Mesh(geo, mat);
    m.position.set(Math.cos(a) * dist, y + rnd() * 0.032, Math.sin(a) * dist);
    m.rotation.set((rnd() - 0.5) * 0.4, rnd() * Math.PI, (rnd() - 0.5) * 0.4);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
}

function buildDrinkInGlass(pool, visual, slotInfo, rnd) {
  const g = new Group();
  const kind = visual.kind;
  const r = slotInfo.radius ?? 0.46;
  const y = slotInfo.yBase ?? 1.12;

  const isClear = kind === "juice" || kind === "black_tea" || kind === "black_coffee";
  const liqGeo = pool.getGeo(`wet:glassLiq:${r.toFixed(3)}`, () => new CircleGeometry(r, 26));
  const liqMat = pool.getFoodMat(visual.color, {
    roughness: isClear ? 0.1 : 0.18,
    clearcoat: isClear ? 0.96 : 0.72,
    ccr: 0.12
  });
  const liq = new Mesh(liqGeo, liqMat);
  liq.rotation.x = -Math.PI / 2;
  liq.position.y = y;
  g.add(liq);

  if (kind === "lassi") {
    // Frothy raised white foam dome + saffron & pistachio specks
    const foamGeo = pool.getGeo(`wet:lassiFoam:${r.toFixed(3)}`, () =>
      new SphereGeometry(r * 0.96, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2)
    );
    const foam = new Mesh(foamGeo, pool.getFoodMat(0xfaf6ec, { roughness: 0.55, clearcoat: 0.2 }));
    foam.scale.set(1, 0.22, 1);
    foam.position.y = y - 0.005;
    g.add(foam);
    const pistGeo = pool.getGeo("wet:pistBit", () => new SphereGeometry(0.022, 5, 4));
    addBits(g, 5, r * 0.45, pistGeo, pool.getFoodMat(0x6ea334, { roughness: 0.6, clearcoat: 0 }), y + 0.085, rnd, [0.8, 1.2], { sy: 0.45 });
    const safGeo = pool.getGeo("wet:safBit", () => new BoxGeometry(0.055, 0.008, 0.012));
    addBits(g, 3, r * 0.35, safGeo, pool.getFoodMat(0xdc4a0c, { roughness: 0.5, clearcoat: 0.1 }), y + 0.09, rnd, [0.85, 1.15], { flat: true });
  } else if (kind === "cold_coffee") {
    // Frothy pale-mocha foam ring + cocoa dust
    const foamGeo = pool.getGeo(`wet:ccFoam:${r.toFixed(3)}`, () =>
      new SphereGeometry(r * 0.94, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2)
    );
    const foam = new Mesh(foamGeo, pool.getFoodMat(0xdcc7ab, { roughness: 0.6, clearcoat: 0.18 }));
    foam.scale.set(1, 0.16, 1);
    foam.position.y = y - 0.004;
    g.add(foam);
    const dustGeo = pool.getGeo("wet:cocoaDust", () => new CircleGeometry(0.018, 5));
    addBits(g, 10, r * 0.55, dustGeo, pool.getFoodMat(0x3a2012, { roughness: 0.85, clearcoat: 0 }), y + 0.068, rnd, [0.7, 1.3], { flat: true });
  } else if (kind === "coffee") {
    // Warm filter coffee crema ring around rim
    const cremaGeo = pool.getGeo(`wet:crema:${r.toFixed(3)}`, () => new TorusGeometry(r * 0.72, 0.04, 6, 22));
    const crema = new Mesh(cremaGeo, pool.getFoodMat(0xb68456, { roughness: 0.45, clearcoat: 0.25 }));
    crema.rotation.x = Math.PI / 2;
    crema.scale.set(1, 1, 0.35);
    crema.position.y = y + 0.006;
    g.add(crema);
  } else if (kind === "buttermilk") {
    // Coriander + roasted jeera flecks floating on pale chaas
    const herbGeo = pool.getGeo("wet:chaasHerb", () => new CircleGeometry(0.024, 5));
    const jeeraGeo = pool.getGeo("wet:chaasJeera", () => new BoxGeometry(0.036, 0.008, 0.014));
    addBits(g, 8, r * 0.68, herbGeo, pool.getFoodMat(0x467e2c, { roughness: 0.6, clearcoat: 0 }), y + 0.005, rnd, [0.8, 1.2], { flat: true, yJitter: 0.003 });
    addBits(g, 7, r * 0.64, jeeraGeo, pool.getFoodMat(0x4a3016, { roughness: 0.7, clearcoat: 0 }), y + 0.006, rnd, [0.8, 1.15], { flat: true, yJitter: 0.003 });
  } else if (kind === "black_tea" || kind === "juice") {
    // Citrus slice / mango highlight
    const sliceGeo = pool.getGeo("wet:citrusSlice", () => new CylinderGeometry(r * 0.34, r * 0.34, 0.018, 12, 1, false, 0, Math.PI));
    const sliceColor = kind === "black_tea" || visual.color > 0xe5d060 ? 0xf2de3c : 0xffbe2e;
    const slice = new Mesh(sliceGeo, pool.getFoodMat(sliceColor, { roughness: 0.35, clearcoat: 0.45 }));
    slice.position.set(r * 0.14, y + 0.008, -r * 0.08);
    slice.rotation.y = 0.6;
    g.add(slice);
  }

  return g;
}

/**
 * Builds a procedural 3D mesh group for any wet food, gravy, dal, sabzi, wet sweet,
 * condiment, dairy, or drink in `WET_FOOD_KINDS`.
 *
 * @param {ReturnType<import("./trayModel.js").createResourcePool>} pool
 * @param {{ kind: string, color: number, accentColor?: number, isSmallCondiment?: boolean, variant?: string }} visual
 * @param {number} count
 * @param {{ area?: "well" | "big" | "glass", radius?: number, yBase?: number, ySurface?: number, isSmallCondiment?: boolean, isShared?: boolean }} slotInfo
 * @param {() => number} [rnd]
 * @returns {Group | null}
 */
export function buildWetFoodMesh(pool, visual, count = 1, slotInfo = {}, rnd = makeDefaultRnd(19)) {
  const kind = visual?.kind;
  if (!kind || !WET_FOOD_KINDS.has(kind)) {
    return null;
  }

  if (slotInfo.area === "glass" || DRINK_KINDS.has(kind)) {
    return buildDrinkInGlass(pool, visual, slotInfo, rnd);
  }

  const g = new Group();
  const wellR = slotInfo.radius ?? 0.62;
  const isCondiment = Boolean(slotInfo.isSmallCondiment || visual.isSmallCondiment);
  const isShared = Boolean(slotInfo.isShared);

  // Surface radius stays safely inside the steel wall; condiments are realistic small portions
  const r = isShared ? wellR * 0.92 : isCondiment ? wellR * 0.58 : wellR * 0.95;

  // Vertical placement: rests cleanly inside the steel well (floor at -0.46, rim at +0.04)
  let baseY;
  if (Number.isFinite(slotInfo.ySurface)) {
    baseY = slotInfo.ySurface;
  } else if (Number.isFinite(slotInfo.yBase) && slotInfo.yBase > -0.35) {
    baseY = slotInfo.yBase + (isCondiment ? 0.04 : 0.08);
  } else {
    baseY = isCondiment ? -0.22 : isShared ? -0.15 : -0.06;
  }

  const addSurface = (color, amp = 0.018, freq = 5, matOpts = {}, customR = r) => {
    const safeR = Math.min(r, customR);
    const key = `wet:surf:${safeR.toFixed(3)}:${amp.toFixed(3)}:${freq}`;
    const geo = pool.getGeo(key, () => createSurfaceGeometry(safeR, amp, freq));
    const m = new Mesh(geo, pool.getFoodMat(color, matOpts));
    m.receiveShadow = true;
    m.position.y = baseY;
    g.add(m);
    return m;
  };

  // --- 1. DALS & LEGUMES ---
  if (kind === "dal_plain") {
    addSurface(0xe2ad14, 0.01, 3.8, { roughness: 0.36, clearcoat: 0.42 });
    const grainGeo = pool.getGeo("wet:dalGrain", () => new SphereGeometry(0.022, 5, 4));
    addBits(g, 24, r * 0.72, grainGeo, pool.getFoodMat(0xf4c838, { roughness: 0.42 }), baseY + 0.004, rnd, [0.7, 1.1], { sy: 0.45 });
    return g;
  }

  if (kind === "dal_tadka") {
    addSurface(0xdca300, 0.013, 4.2, { roughness: 0.32, clearcoat: 0.55 });
    // Distinct red chilli-ghee tadka swirl + cumin seeds + dried red chilli + coriander
    addCreamSwirl(g, pool, r * 0.88, baseY + 0.012, 0xc82c0a, Math.max(0.016, r * 0.036));
    const jeeraGeo = pool.getGeo("wet:jeera", () => new BoxGeometry(0.044, 0.012, 0.016));
    addBits(g, 14, r * 0.68, jeeraGeo, pool.getFoodMat(0x3a200e, { roughness: 0.6, clearcoat: 0.1 }), baseY + 0.018, rnd, [0.85, 1.2], { flat: true });
    const chilliGeo = pool.getGeo("wet:redChilli", () => new TorusGeometry(r * 0.16, 0.022, 6, 12, Math.PI * 0.75));
    const chilli = new Mesh(chilliGeo, pool.getFoodMat(0xa81608, { roughness: 0.3, clearcoat: 0.65 }));
    chilli.rotation.set(Math.PI / 2, 0, 0.6);
    chilli.position.set(r * 0.12, baseY + 0.024, -r * 0.06);
    g.add(chilli);
    addCoriander(g, pool, 8, r * 0.66, baseY + 0.024, rnd);
    return g;
  }

  if (kind === "dal_makhani") {
    addSurface(0x461e12, 0.018, 4.4, { roughness: 0.28, clearcoat: 0.6 });
    const lentilGeo = pool.getGeo("wet:uradBit", () => new SphereGeometry(0.026, 6, 4));
    addBits(g, 18, r * 0.72, lentilGeo, pool.getFoodMat(0x2f120a, { roughness: 0.35 }), baseY + 0.008, rnd, [0.8, 1.15], { sy: 0.55 });
    addCreamSwirl(g, pool, r * 0.9, baseY + 0.018, 0xf8f3e8, Math.max(0.018, r * 0.04));
    addCoriander(g, pool, 5, r * 0.52, baseY + 0.026, rnd);
    return g;
  }

  if (kind === "masoor_dal") {
    addSurface(0xcf661e, 0.013, 4.2, { roughness: 0.36, clearcoat: 0.45 });
    const speckGeo = pool.getGeo("wet:masoorSpeck", () => new SphereGeometry(0.026, 5, 4));
    addBits(g, 28, r * 0.74, speckGeo, pool.getFoodMat(0xe88a34, { roughness: 0.45 }), baseY + 0.008, rnd, [0.75, 1.15], { sy: 0.5 });
    addCoriander(g, pool, 7, r * 0.64, baseY + 0.02, rnd);
    return g;
  }

  if (kind === "chana_dal") {
    addSurface(0xd09218, 0.02, 5.2, { roughness: 0.42, clearcoat: 0.35 });
    // Visible flat split gram lentil halves
    const splitGeo = pool.getGeo("wet:splitGram", () => new CylinderGeometry(0.042, 0.042, 0.016, 7));
    addBits(g, 26, r * 0.72, splitGeo, pool.getFoodMat(0xefc244, { roughness: 0.5, clearcoat: 0.15 }), baseY + 0.012, rnd, [0.8, 1.15], { flat: true });
    const jeeraGeo = pool.getGeo("wet:jeera", () => new BoxGeometry(0.044, 0.012, 0.016));
    addBits(g, 8, r * 0.62, jeeraGeo, pool.getFoodMat(0x3a200e), baseY + 0.02, rnd, [0.8, 1.1], { flat: true });
    addCoriander(g, pool, 6, r * 0.64, baseY + 0.022, rnd);
    return g;
  }

  if (kind === "dal_palak") {
    addSurface(0x6e821c, 0.018, 5, { roughness: 0.4, clearcoat: 0.35 });
    const spinGeo = pool.getGeo("wet:spinLeaf", () => new BoxGeometry(0.09, 0.012, 0.045));
    addBits(g, 20, r * 0.72, spinGeo, pool.getFoodMat(0x23521a, { roughness: 0.62, clearcoat: 0.08 }), baseY + 0.014, rnd, [0.8, 1.25], { flat: true });
    const grainGeo = pool.getGeo("wet:dalGrain", () => new SphereGeometry(0.022, 5, 4));
    addBits(g, 18, r * 0.7, grainGeo, pool.getFoodMat(0xe8b622), baseY + 0.01, rnd);
    return g;
  }

  if (kind === "chole") {
    addSurface(0x6c3614, 0.022, 5.8, { roughness: 0.38, clearcoat: 0.42 });
    const peaGeo = pool.getGeo("wet:chickpea", () => new SphereGeometry(0.056, 8, 6));
    addBits(g, 18, r * 0.7, peaGeo, pool.getFoodMat(0xd6a656, { roughness: 0.45, clearcoat: 0.18 }), baseY + 0.018, rnd, [0.85, 1.18], { sy: 0.85, castShadow: true });
    addCoriander(g, pool, 6, r * 0.62, baseY + 0.038, rnd);
    return g;
  }

  if (kind === "rajma") {
    addSurface(0x742214, 0.024, 5.8, { roughness: 0.34, clearcoat: 0.48 });
    const beanGeo = pool.getGeo("wet:kidneyBean", () => new SphereGeometry(0.055, 8, 6));
    addBits(g, 16, r * 0.7, beanGeo, pool.getFoodMat(0x8e2a18, { roughness: 0.28, clearcoat: 0.55 }), baseY + 0.018, rnd, [0.85, 1.15], { sx: 1.45, sy: 0.72, sz: 0.85, flat: true, castShadow: true });
    addCoriander(g, pool, 6, r * 0.62, baseY + 0.036, rnd);
    return g;
  }

  if (kind === "chana" || kind === "kala_chana") {
    const isDry = kind === "chana" && visual.variant === "dry";
    addSurface(isDry ? 0x5c3416 : 0x4b2914, 0.028, 6.2, { roughness: isDry ? 0.55 : 0.42, clearcoat: isDry ? 0.18 : 0.35 });
    const chanaGeo = pool.getGeo("wet:kalaChana", () => new SphereGeometry(0.048, 7, 6));
    addBits(g, 22, r * 0.72, chanaGeo, pool.getFoodMat(0x3a2010, { roughness: 0.42, clearcoat: 0.2 }), baseY + 0.02, rnd, [0.85, 1.15], { sy: 0.85, castShadow: true });
    const tomGeo = pool.getGeo("wet:tomDice", () => new BoxGeometry(0.055, 0.035, 0.055));
    addBits(g, 5, r * 0.55, tomGeo, pool.getFoodMat(0xc8341c, { roughness: 0.35 }), baseY + 0.032, rnd);
    addCoriander(g, pool, 6, r * 0.62, baseY + 0.038, rnd);
    return g;
  }

  if (kind === "sambar") {
    addSurface(0xb65012, 0.014, 5, { roughness: 0.24, clearcoat: 0.68 });
    // Drumstick segments + carrot chunks + onion + curry leaves
    const drumGeo = pool.getGeo("wet:drumstick", () => new CylinderGeometry(0.044, 0.044, 0.17, 6));
    addBits(g, 3, r * 0.52, drumGeo, pool.getFoodMat(0x4c7e28, { roughness: 0.55, clearcoat: 0.2 }), baseY + 0.018, rnd, [0.9, 1.1], { flat: true, castShadow: true });
    const carGeo = pool.getGeo("wet:sambarCar", () => createRoundedCubeGeometry(0.095));
    addBits(g, 6, r * 0.64, carGeo, pool.getFoodMat(0xe87b18, { roughness: 0.45, clearcoat: 0.3 }), baseY + 0.014, rnd, [0.8, 1.15]);
    addCoriander(g, pool, 7, r * 0.66, baseY + 0.024, rnd, 0x265a1a);
    return g;
  }

  if (kind === "rasam") {
    addSurface(0xa02a10, 0.008, 4, { roughness: 0.14, clearcoat: 0.88 });
    const pepGeo = pool.getGeo("wet:pepper", () => new SphereGeometry(0.02, 5, 4));
    addBits(g, 12, r * 0.66, pepGeo, pool.getFoodMat(0x1f1612, { roughness: 0.6 }), baseY + 0.01, rnd);
    const tomGeo = pool.getGeo("wet:tomDice", () => new BoxGeometry(0.055, 0.035, 0.055));
    addBits(g, 5, r * 0.55, tomGeo, pool.getFoodMat(0xd43818, { roughness: 0.28, clearcoat: 0.6 }), baseY + 0.008, rnd);
    addCoriander(g, pool, 8, r * 0.66, baseY + 0.016, rnd);
    return g;
  }

  if (kind === "kadhi") {
    addSurface(0xefc426, 0.016, 4.5, { roughness: 0.34, clearcoat: 0.48 });
    // Plump golden besan pakora balls floating on top
    const pakGeo = pool.getGeo(`wet:kadhiPak:${r.toFixed(3)}`, () => new SphereGeometry(Math.max(0.09, r * 0.24), 10, 8));
    const pakMat = pool.getFoodMat(0xb86e16, { roughness: 0.68, clearcoat: 0.12 });
    const pakPositions = [
      [-r * 0.32, -r * 0.18],
      [r * 0.3, -r * 0.16],
      [0.02 * r, r * 0.28]
    ];
    for (let i = 0; i < pakPositions.length; i += 1) {
      const [px, pz] = pakPositions[i];
      const m = new Mesh(pakGeo, pakMat);
      m.scale.set(1.12, 0.78, 0.96);
      m.position.set(px, baseY + 0.035, pz);
      m.rotation.y = i * 1.3;
      m.castShadow = true;
      g.add(m);
    }
    const tadkaGeo = pool.getGeo("wet:tadkaDot", () => new SphereGeometry(0.024, 5, 4));
    addBits(g, 8, r * 0.68, tadkaGeo, pool.getFoodMat(0xc0280a, { roughness: 0.3, clearcoat: 0.6 }), baseY + 0.014, rnd);
    addCoriander(g, pool, 6, r * 0.64, baseY + 0.022, rnd, 0x2a5e1e);
    return g;
  }

  if (kind === "kootu") {
    addSurface(0xa89b32, 0.024, 5.5, { roughness: 0.48, clearcoat: 0.24 });
    const vegGeo = pool.getGeo("wet:kootuVeg", () => createRoundedCubeGeometry(0.095));
    addBits(g, 9, r * 0.65, vegGeo, pool.getFoodMat(0xd4cf7e, { roughness: 0.55 }), baseY + 0.016, rnd);
    const cocoGeo = pool.getGeo("wet:cocoFleck", () => new BoxGeometry(0.04, 0.01, 0.02));
    addBits(g, 14, r * 0.68, cocoGeo, pool.getFoodMat(0xf4f0e4, { roughness: 0.7 }), baseY + 0.022, rnd, [0.8, 1.2], { flat: true });
    addCoriander(g, pool, 5, r * 0.58, baseY + 0.026, rnd, 0x285c1c);
    return g;
  }

  // --- 2. PANEER GRAVIES ---
  if (kind === "palak_paneer") {
    addSurface(0x2a5e20, 0.026, 5.6, { roughness: 0.44, clearcoat: 0.28 });
    addPaneerCubes(g, pool, r, baseY + 0.03, rnd, 6, 0xf5ecd6, 0.3);
    addCreamSwirl(g, pool, r * 0.55, baseY + 0.018, 0xf5f0e2, 0.014);
    return g;
  }

  if (kind === "matar_paneer") {
    addSurface(0xc44818, 0.025, 5.6, { roughness: 0.36, clearcoat: 0.45 });
    addPaneerCubes(g, pool, r, baseY + 0.032, rnd, 5, 0xf4e8ce, 0.28);
    const peaGeo = pool.getGeo("wet:pea", () => new SphereGeometry(0.046, 7, 5));
    addBits(g, 15, r * 0.7, peaGeo, pool.getFoodMat(0x4ea42c, { roughness: 0.36, clearcoat: 0.3 }), baseY + 0.022, rnd, [0.85, 1.15], { castShadow: true });
    addCoriander(g, pool, 6, r * 0.64, baseY + 0.038, rnd);
    return g;
  }

  if (kind === "butter_paneer") {
    addSurface(0xc84414, 0.022, 4.8, { roughness: 0.26, clearcoat: 0.65 });
    addPaneerCubes(g, pool, r, baseY + 0.03, rnd, 6, 0xf6e8ca, 0.29);
    addCreamSwirl(g, pool, r * 0.85, baseY + 0.022, 0xfaf4e8, Math.max(0.016, r * 0.035));
    addCoriander(g, pool, 5, r * 0.6, baseY + 0.034, rnd, 0x3b6e24);
    return g;
  }

  if (kind === "kadai_paneer" || kind === "paneer_do_pyaza") {
    addSurface(kind === "kadai_paneer" ? 0x9e3210 : 0xb23e14, 0.03, 6.2, { roughness: 0.38, clearcoat: 0.42 });
    addPaneerCubes(g, pool, r, baseY + 0.034, rnd, 5, 0xf2e2be, 0.28);
    const capGeo = pool.getGeo("wet:capSquare", () => new BoxGeometry(0.11, 0.03, 0.1));
    if (kind === "kadai_paneer") {
      addBits(g, 5, r * 0.64, capGeo, pool.getFoodMat(0x3a8a22, { roughness: 0.35, clearcoat: 0.35 }), baseY + 0.03, rnd, [0.85, 1.15], { flat: true });
      addBits(g, 4, r * 0.62, capGeo, pool.getFoodMat(0xc82418, { roughness: 0.32, clearcoat: 0.4 }), baseY + 0.032, rnd, [0.85, 1.15], { flat: true });
    }
    const onionCount = kind === "paneer_do_pyaza" ? 10 : 5;
    addBits(g, onionCount, r * 0.66, capGeo, pool.getFoodMat(0xe8d4c4, { roughness: 0.38, clearcoat: 0.35 }), baseY + 0.028, rnd, [0.85, 1.2], { flat: true });
    addCoriander(g, pool, 6, r * 0.62, baseY + 0.042, rnd);
    return g;
  }

  if (kind === "chilli_paneer") {
    addSurface(0x6b1e10, 0.024, 5.8, { roughness: 0.18, clearcoat: 0.85 });
    addPaneerCubes(g, pool, r, baseY + 0.034, rnd, 5, 0xdfa652, 0.29, { roughness: 0.25, clearcoat: 0.72 });
    const capGeo = pool.getGeo("wet:capSquare", () => new BoxGeometry(0.11, 0.03, 0.1));
    addBits(g, 6, r * 0.66, capGeo, pool.getFoodMat(0x3c8c22, { roughness: 0.24, clearcoat: 0.65 }), baseY + 0.032, rnd, [0.85, 1.15], { flat: true });
    addCoriander(g, pool, 7, r * 0.64, baseY + 0.042, rnd, 0x52a630);
    return g;
  }

  if (kind === "paneer_dry" || kind === "plain_paneer") {
    const dryY = Math.max((slotInfo.yBase ?? -0.46) + 0.14, baseY - 0.08);
    addPaneerCubes(g, pool, r, dryY, rnd, 6, 0xf8f5eb, 0.33, { roughness: 0.52, clearcoat: 0.08 });
    return g;
  }

  // --- 3. SABZIS ---
  if (kind === "aloo_gobi") {
    addSurface(0xc88a1c, 0.032, 6.8, { roughness: 0.56, clearcoat: 0.16 });
    const floretGeo = pool.getGeo("wet:gobiFloret", () => new SphereGeometry(0.085, 8, 6));
    addBits(g, 8, r * 0.62, floretGeo, pool.getFoodMat(0xebd89c, { roughness: 0.76, clearcoat: 0.04 }), baseY + 0.036, rnd, [0.85, 1.25], { sy: 0.78, castShadow: true });
    const potGeo = pool.getGeo("wet:potCube", () => createRoundedCubeGeometry(0.125));
    addBits(g, 7, r * 0.64, potGeo, pool.getFoodMat(0xdfa438, { roughness: 0.58, clearcoat: 0.12 }), baseY + 0.026, rnd, [0.85, 1.12], { castShadow: true });
    addCoriander(g, pool, 6, r * 0.62, baseY + 0.05, rnd);
    return g;
  }

  if (kind === "aloo_matar") {
    addSurface(0xb53c14, 0.026, 5.8, { roughness: 0.36, clearcoat: 0.45 });
    const potGeo = pool.getGeo("wet:potCube", () => createRoundedCubeGeometry(0.125));
    addBits(g, 7, r * 0.64, potGeo, pool.getFoodMat(0xdca43c, { roughness: 0.52, clearcoat: 0.18 }), baseY + 0.026, rnd, [0.85, 1.12], { castShadow: true });
    const peaGeo = pool.getGeo("wet:pea", () => new SphereGeometry(0.046, 7, 5));
    addBits(g, 14, r * 0.7, peaGeo, pool.getFoodMat(0x4fa42c, { roughness: 0.36, clearcoat: 0.3 }), baseY + 0.022, rnd);
    addCoriander(g, pool, 6, r * 0.64, baseY + 0.038, rnd);
    return g;
  }

  if (kind === "aloo_jeera" || kind === "methi_aloo" || kind === "shimla_mirch") {
    addSurface(0xc48c20, 0.036, 7, { roughness: 0.58, clearcoat: 0.15 });
    const potGeo = pool.getGeo("wet:potCube", () => createRoundedCubeGeometry(0.135));
    addBits(g, 10, r * 0.62, potGeo, pool.getFoodMat(0xdfa838, { roughness: 0.55, clearcoat: 0.14 }), baseY + 0.032, rnd, [0.85, 1.15], { castShadow: true });
    if (kind === "aloo_jeera") {
      const jeeraGeo = pool.getGeo("wet:jeera", () => new BoxGeometry(0.044, 0.012, 0.016));
      addBits(g, 20, r * 0.68, jeeraGeo, pool.getFoodMat(0x3a200e, { roughness: 0.6 }), baseY + 0.056, rnd, [0.85, 1.2], { flat: true });
    } else if (kind === "methi_aloo") {
      const methiGeo = pool.getGeo("wet:methiLeaf", () => new CylinderGeometry(0.038, 0.038, 0.01, 5));
      addBits(g, 24, r * 0.68, methiGeo, pool.getFoodMat(0x285c1c, { roughness: 0.7, clearcoat: 0 }), baseY + 0.052, rnd, [0.8, 1.2], { flat: true });
    } else {
      const capGeo = pool.getGeo("wet:capSquare", () => new BoxGeometry(0.11, 0.03, 0.1));
      addBits(g, 9, r * 0.64, capGeo, pool.getFoodMat(0x3d8a22, { roughness: 0.36, clearcoat: 0.3 }), baseY + 0.048, rnd, [0.85, 1.15], { flat: true });
    }
    addCoriander(g, pool, 6, r * 0.6, baseY + 0.06, rnd);
    return g;
  }

  if (kind === "dum_aloo") {
    addSurface(0x9e2c10, 0.022, 5.2, { roughness: 0.28, clearcoat: 0.6 });
    const babyGeo = pool.getGeo(`wet:babyPot:${r.toFixed(3)}`, () => new SphereGeometry(Math.max(0.08, r * 0.22), 10, 8));
    const babyMat = pool.getFoodMat(0xcf842c, { roughness: 0.42, clearcoat: 0.35 });
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * Math.PI * 2 + 0.5;
      const m = new Mesh(babyGeo, babyMat);
      m.scale.set(1.18, 0.82, 0.94);
      m.position.set(Math.cos(a) * r * 0.38, baseY + 0.032, Math.sin(a) * r * 0.38);
      m.rotation.y = a;
      m.castShadow = true;
      g.add(m);
    }
    addCoriander(g, pool, 6, r * 0.62, baseY + 0.04, rnd);
    return g;
  }

  if (kind === "aloo_palak") {
    addSurface(0x2e6022, 0.028, 6, { roughness: 0.46, clearcoat: 0.24 });
    const potGeo = pool.getGeo("wet:potCube", () => createRoundedCubeGeometry(0.125));
    addBits(g, 8, r * 0.62, potGeo, pool.getFoodMat(0xdca43c, { roughness: 0.54, clearcoat: 0.14 }), baseY + 0.03, rnd, [0.85, 1.15], { castShadow: true });
    return g;
  }

  if (kind === "aloo_sabzi") {
    addSurface(0xb85818, 0.022, 5.4, { roughness: 0.34, clearcoat: 0.48 });
    const potGeo = pool.getGeo("wet:potCube", () => createRoundedCubeGeometry(0.125));
    addBits(g, 8, r * 0.64, potGeo, pool.getFoodMat(0xe2b248, { roughness: 0.52, clearcoat: 0.18 }), baseY + 0.026, rnd, [0.85, 1.15], { castShadow: true });
    addCoriander(g, pool, 7, r * 0.64, baseY + 0.038, rnd);
    return g;
  }

  if (kind === "bhindi") {
    addSurface(0x4c6820, 0.032, 7.2, { roughness: 0.56, clearcoat: 0.18 });
    // Distinct sliced green okra rings with pale seed centers
    const ringGeo = pool.getGeo("wet:bhindiRing", () => new TorusGeometry(0.056, 0.024, 6, 8));
    const seedGeo = pool.getGeo("wet:bhindiCenter", () => new CylinderGeometry(0.036, 0.036, 0.022, 6));
    const ringMat = pool.getFoodMat(0x3a7c22, { roughness: 0.48, clearcoat: 0.22 });
    const seedMat = pool.getFoodMat(0xd4dfa4, { roughness: 0.6, clearcoat: 0.1 });
    const ringIm = new InstancedMesh(ringGeo, ringMat, 16);
    const seedIm = new InstancedMesh(seedGeo, seedMat, 16);
    const dummy = new Object3D();
    for (let i = 0; i < 16; i += 1) {
      const a = rnd() * Math.PI * 2;
      const q = Math.sqrt(rnd()) * r * 0.68;
      const px = Math.cos(a) * q;
      const pz = Math.sin(a) * q;
      const py = baseY + 0.026 + rnd() * 0.024;
      const rx = Math.PI / 2 + (rnd() - 0.5) * 0.5;
      const rz = rnd() * Math.PI * 2;
      dummy.position.set(px, py, pz);
      dummy.rotation.set(rx, 0, rz);
      dummy.scale.setScalar(0.85 + rnd() * 0.3);
      dummy.updateMatrix();
      ringIm.setMatrixAt(i, dummy.matrix);
      dummy.rotation.set((rnd() - 0.5) * 0.5, rz, 0);
      dummy.updateMatrix();
      seedIm.setMatrixAt(i, dummy.matrix);
    }
    ringIm.castShadow = true;
    g.add(ringIm, seedIm);
    return g;
  }

  if (kind === "baingan" || kind === "aloo_baingan") {
    addSurface(0x6e4422, 0.044, 7.6, { roughness: 0.52, clearcoat: 0.22 });
    if (kind === "aloo_baingan") {
      const potGeo = pool.getGeo("wet:potCube", () => createRoundedCubeGeometry(0.115));
      addBits(g, 6, r * 0.62, potGeo, pool.getFoodMat(0xdca63c, { roughness: 0.55 }), baseY + 0.028, rnd);
      const skinGeo = pool.getGeo("wet:bainganSkin", () => new BoxGeometry(0.11, 0.036, 0.08));
      addBits(g, 6, r * 0.64, skinGeo, pool.getFoodMat(0x4c2444, { roughness: 0.38, clearcoat: 0.35 }), baseY + 0.032, rnd, [0.85, 1.15], { flat: true });
    } else {
      const tomGeo = pool.getGeo("wet:tomDice", () => new BoxGeometry(0.055, 0.035, 0.055));
      addBits(g, 9, r * 0.66, tomGeo, pool.getFoodMat(0xc4321a, { roughness: 0.36 }), baseY + 0.032, rnd);
      const peaGeo = pool.getGeo("wet:pea", () => new SphereGeometry(0.042, 6, 5));
      addBits(g, 7, r * 0.62, peaGeo, pool.getFoodMat(0x4e9428), baseY + 0.028, rnd);
    }
    addCoriander(g, pool, 7, r * 0.62, baseY + 0.042, rnd);
    return g;
  }

  if (kind === "lauki" || kind === "turai" || kind === "tinda") {
    const gravyColor = kind === "tinda" ? 0xb47c24 : 0xc0aa4c;
    const gourdColor = kind === "turai" ? 0x76a048 : kind === "tinda" ? 0x90b458 : 0xa6c878;
    addSurface(gravyColor, 0.02, 5.2, { roughness: 0.3, clearcoat: 0.55 });
    const gourdGeo = pool.getGeo("wet:gourdCube", () => createRoundedCubeGeometry(0.115));
    addBits(g, 11, r * 0.66, gourdGeo, pool.getFoodMat(gourdColor, { roughness: 0.34, clearcoat: 0.42 }), baseY + 0.022, rnd, [0.85, 1.15], { castShadow: true });
    addCoriander(g, pool, 6, r * 0.62, baseY + 0.034, rnd);
    return g;
  }

  if (kind === "cabbage") {
    addSurface(0xa4bd58, 0.036, 7.2, { roughness: 0.58, clearcoat: 0.14 });
    // Shredded pale-green cabbage ribbons + green peas + mustard seeds
    const ribGeo = pool.getGeo("wet:cabRibbon", () => new BoxGeometry(0.2, 0.016, 0.042));
    addBits(g, 22, r * 0.66, ribGeo, pool.getFoodMat(0xbad67a, { roughness: 0.52, clearcoat: 0.16 }), baseY + 0.032, rnd, [0.8, 1.25], { flat: true, castShadow: true });
    const peaGeo = pool.getGeo("wet:pea", () => new SphereGeometry(0.044, 7, 5));
    addBits(g, 9, r * 0.64, peaGeo, pool.getFoodMat(0x469626), baseY + 0.038, rnd);
    const seedGeo = pool.getGeo("wet:mustard", () => new SphereGeometry(0.018, 5, 4));
    addBits(g, 10, r * 0.66, seedGeo, pool.getFoodMat(0x221c16, { roughness: 0.7 }), baseY + 0.046, rnd);
    return g;
  }

  if (kind === "beans") {
    addSurface(0x487624, 0.032, 6.8, { roughness: 0.54, clearcoat: 0.18 });
    // Cut slender green French bean segments
    const beanGeo = pool.getGeo("wet:frenchBean", () => new CylinderGeometry(0.03, 0.03, 0.19, 6));
    addBits(g, 20, r * 0.64, beanGeo, pool.getFoodMat(0x3a8624, { roughness: 0.44, clearcoat: 0.25 }), baseY + 0.032, rnd, [0.85, 1.2], { flat: true, castShadow: true });
    const cocoGeo = pool.getGeo("wet:cocoFleck", () => new BoxGeometry(0.04, 0.01, 0.02));
    addBits(g, 10, r * 0.62, cocoGeo, pool.getFoodMat(0xf4efe2, { roughness: 0.7 }), baseY + 0.046, rnd, [0.8, 1.15], { flat: true });
    return g;
  }

  if (kind === "beetroot") {
    addSurface(0x6e0e32, 0.032, 6.6, { roughness: 0.3, clearcoat: 0.55 });
    const beetGeo = pool.getGeo("wet:beetCube", () => createRoundedCubeGeometry(0.115));
    addBits(g, 14, r * 0.66, beetGeo, pool.getFoodMat(0x9a1446, { roughness: 0.28, clearcoat: 0.58 }), baseY + 0.028, rnd, [0.82, 1.15], { castShadow: true });
    const cocoGeo = pool.getGeo("wet:cocoFleck", () => new BoxGeometry(0.04, 0.01, 0.02));
    addBits(g, 9, r * 0.6, cocoGeo, pool.getFoodMat(0xf4e8ec, { roughness: 0.65 }), baseY + 0.044, rnd, [0.8, 1.1], { flat: true });
    return g;
  }

  if (kind === "soya_chunks") {
    addSurface(0x8c3814, 0.026, 5.8, { roughness: 0.4, clearcoat: 0.38 });
    // Spongy tan-brown textured soya nuggets
    const soyaGeo = pool.getGeo("wet:soyaChunk", () => new SphereGeometry(0.095, 8, 6));
    addBits(g, 9, r * 0.6, soyaGeo, pool.getFoodMat(0xc28e54, { roughness: 0.85, clearcoat: 0.04 }), baseY + 0.034, rnd, [0.85, 1.18], { sx: 1.18, sy: 0.82, sz: 0.92, castShadow: true });
    const peaGeo = pool.getGeo("wet:pea", () => new SphereGeometry(0.042, 6, 5));
    addBits(g, 7, r * 0.64, peaGeo, pool.getFoodMat(0x4c9628), baseY + 0.022, rnd);
    addCoriander(g, pool, 5, r * 0.6, baseY + 0.048, rnd);
    return g;
  }

  if (kind === "mix_veg") {
    addSurface(0x9a5618, 0.032, 6.8, { roughness: 0.46, clearcoat: 0.25 });
    const diceGeo = pool.getGeo("wet:mvDice", () => createRoundedCubeGeometry(0.105));
    addBits(g, 5, r * 0.64, diceGeo, pool.getFoodMat(0xe87418, { roughness: 0.45 }), baseY + 0.028, rnd, [0.85, 1.15]); // carrot
    addBits(g, 5, r * 0.62, diceGeo, pool.getFoodMat(0xdfa83c, { roughness: 0.55 }), baseY + 0.028, rnd, [0.85, 1.15]); // potato
    addBits(g, 4, r * 0.58, diceGeo, pool.getFoodMat(0xecdda4, { roughness: 0.72 }), baseY + 0.032, rnd, [0.85, 1.15]); // cauliflower
    const peaGeo = pool.getGeo("wet:pea", () => new SphereGeometry(0.044, 7, 5));
    addBits(g, 8, r * 0.68, peaGeo, pool.getFoodMat(0x4ba028), baseY + 0.026, rnd); // peas
    const beanGeo = pool.getGeo("wet:mvBean", () => new CylinderGeometry(0.026, 0.026, 0.14, 5));
    addBits(g, 5, r * 0.64, beanGeo, pool.getFoodMat(0x3a8222), baseY + 0.034, rnd, [0.85, 1.15], { flat: true }); // beans
    return g;
  }

  if (kind === "malai_kofta") {
    addSurface(0xdc8826, 0.018, 4.6, { roughness: 0.26, clearcoat: 0.62 });
    const koftaGeo = pool.getGeo(`wet:kofta:${r.toFixed(3)}`, () => new SphereGeometry(Math.max(0.1, r * 0.28), 12, 10));
    const koftaMat = pool.getFoodMat(0xb66c1a, { roughness: 0.58, clearcoat: 0.18 });
    for (const [kx, kz] of [
      [-r * 0.3, -r * 0.12],
      [r * 0.3, 0.14 * r],
      [-0.02 * r, 0.28 * r]
    ]) {
      const m = new Mesh(koftaGeo, koftaMat);
      m.scale.set(1.12, 0.85, 1.0);
      m.position.set(kx, baseY + 0.042, kz);
      m.castShadow = true;
      g.add(m);
    }
    addCreamSwirl(g, pool, r * 0.84, baseY + 0.022, 0xfaf4e8, 0.018);
    addCoriander(g, pool, 4, r * 0.58, baseY + 0.032, rnd);
    return g;
  }

  if (kind === "mushroom") {
    addSurface(0x8e3a16, 0.026, 5.8, { roughness: 0.36, clearcoat: 0.44 });
    // Sliced mushroom caps (domed pale cap + darker underside) + green peas
    const capGeo = pool.getGeo("wet:mushCap", () => new SphereGeometry(0.088, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2));
    const capMat = pool.getFoodMat(0xcbb496, { roughness: 0.48, clearcoat: 0.25 });
    const gillGeo = pool.getGeo("wet:mushGill", () => new CylinderGeometry(0.072, 0.032, 0.045, 8));
    const gillMat = pool.getFoodMat(0x5e4632, { roughness: 0.72, clearcoat: 0.05 });
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * Math.PI * 2 + 0.4;
      const dist = r * (i === 0 ? 0.14 : 0.46);
      const sub = new Group();
      const cap = new Mesh(capGeo, capMat);
      cap.scale.set(1.15, 0.72, 0.85);
      const gill = new Mesh(gillGeo, gillMat);
      gill.position.y = -0.02;
      sub.add(cap, gill);
      sub.position.set(Math.cos(a) * dist, baseY + 0.034, Math.sin(a) * dist);
      sub.rotation.set((rnd() - 0.5) * 0.6, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.6);
      sub.castShadow = true;
      g.add(sub);
    }
    const peaGeo = pool.getGeo("wet:pea", () => new SphereGeometry(0.044, 7, 5));
    addBits(g, 11, r * 0.68, peaGeo, pool.getFoodMat(0x4ea02a), baseY + 0.02, rnd);
    addCoriander(g, pool, 5, r * 0.62, baseY + 0.036, rnd);
    return g;
  }

  if (kind === "karela") {
    addSurface(0x4c4a1c, 0.034, 7, { roughness: 0.62, clearcoat: 0.14 });
    const karGeo = pool.getGeo("wet:karelaRing", () => new TorusGeometry(0.072, 0.026, 6, 9));
    addBits(g, 12, r * 0.64, karGeo, pool.getFoodMat(0x285418, { roughness: 0.64, clearcoat: 0.12 }), baseY + 0.032, rnd, [0.85, 1.15], { flat: true, castShadow: true });
    const onionGeo = pool.getGeo("wet:karOnion", () => new BoxGeometry(0.14, 0.014, 0.034));
    addBits(g, 10, r * 0.66, onionGeo, pool.getFoodMat(0x8e5624, { roughness: 0.45, clearcoat: 0.25 }), baseY + 0.036, rnd, [0.8, 1.2], { flat: true });
    return g;
  }

  if (kind === "korma") {
    addSurface(0xe2c47c, 0.02, 4.8, { roughness: 0.28, clearcoat: 0.56 });
    const diceGeo = pool.getGeo("wet:mvDice", () => createRoundedCubeGeometry(0.105));
    addBits(g, 4, r * 0.6, diceGeo, pool.getFoodMat(0xe87c1e), baseY + 0.022, rnd, [0.8, 1.05]);
    addBits(g, 4, r * 0.58, diceGeo, pool.getFoodMat(0xf4ecd6), baseY + 0.024, rnd, [0.8, 1.05]);
    const peaGeo = pool.getGeo("wet:pea", () => new SphereGeometry(0.042, 6, 5));
    addBits(g, 8, r * 0.64, peaGeo, pool.getFoodMat(0x4fa02c), baseY + 0.02, rnd);
    const cashGeo = pool.getGeo("wet:cashew", () => new TorusGeometry(0.042, 0.018, 5, 8, Math.PI));
    addBits(g, 4, r * 0.56, cashGeo, pool.getFoodMat(0xf5e8c8, { roughness: 0.42 }), baseY + 0.028, rnd, [0.9, 1.15], { flat: true });
    return g;
  }

  if (kind === "manchurian") {
    addSurface(0x521e10, 0.02, 5.2, { roughness: 0.16, clearcoat: 0.86 });
    const ballGeo = pool.getGeo(`wet:manchBall:${r.toFixed(3)}`, () => new SphereGeometry(Math.max(0.08, r * 0.22), 10, 8));
    const ballMat = pool.getFoodMat(0x884218, { roughness: 0.45, clearcoat: 0.48 });
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * Math.PI * 2 + 0.45;
      const m = new Mesh(ballGeo, ballMat);
      m.position.set(Math.cos(a) * r * 0.38, baseY + 0.036, Math.sin(a) * r * 0.38);
      m.castShadow = true;
      g.add(m);
    }
    addCoriander(g, pool, 8, r * 0.64, baseY + 0.038, rnd, 0x56aa32);
    return g;
  }

  if (kind === "gatte") {
    addSurface(0xcc7c1c, 0.022, 5.2, { roughness: 0.34, clearcoat: 0.45 });
    const gattaGeo = pool.getGeo("wet:gattaDisc", () => new CylinderGeometry(0.072, 0.072, 0.068, 10));
    addBits(g, 7, r * 0.62, gattaGeo, pool.getFoodMat(0xdfa838, { roughness: 0.6, clearcoat: 0.12 }), baseY + 0.026, rnd, [0.85, 1.12], { flat: true, castShadow: true });
    addCoriander(g, pool, 6, r * 0.62, baseY + 0.038, rnd);
    return g;
  }

  if (kind === "kathal") {
    addSurface(0x8a3210, 0.028, 6.2, { roughness: 0.4, clearcoat: 0.38 });
    const chunkGeo = pool.getGeo("wet:kathalChunk", () => createRoundedCubeGeometry(0.13));
    addBits(g, 8, r * 0.6, chunkGeo, pool.getFoodMat(0xb2722c, { roughness: 0.7, clearcoat: 0.12 }), baseY + 0.03, rnd, [0.85, 1.2], { sx: 1.22, sy: 0.76, castShadow: true });
    addCoriander(g, pool, 6, r * 0.62, baseY + 0.044, rnd);
    return g;
  }

  // --- 4. EGG & MEAT CURRIES ---
  if (kind === "egg_curry") {
    addSurface(0x8f2206, 0.024, 5.6, { roughness: 0.3, clearcoat: 0.56 });
    const whiteGeo = pool.getGeo(`wet:eggHalfW:${r.toFixed(3)}`, () =>
      new SphereGeometry(r * 0.35, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2)
    );
    const yolkGeo = pool.getGeo(`wet:eggHalfY:${r.toFixed(3)}`, () =>
      new SphereGeometry(r * 0.17, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2)
    );
    const whiteMat = pool.getFoodMat(0xfaf6ea, { clearcoat: 0.48, roughness: 0.34 });
    const yolkMat = pool.getFoodMat(0xf2a516, { clearcoat: 0.35, roughness: 0.38 });
    for (const [ex, ez, ry] of [
      [-r * 0.32, -r * 0.16, 0.45],
      [r * 0.34, r * 0.18, 2.05]
    ]) {
      const w = new Mesh(whiteGeo, whiteMat);
      w.scale.set(1.24, 0.55, 0.96);
      w.position.set(ex, baseY - 0.02, ez);
      w.rotation.y = ry;
      w.castShadow = true;
      const yk = new Mesh(yolkGeo, yolkMat);
      yk.scale.y = 0.56;
      yk.position.set(ex, baseY + 0.068, ez);
      g.add(w, yk);
    }
    addCoriander(g, pool, 6, r * 0.68, baseY + 0.024, rnd);
    return g;
  }

  if (kind === "chicken_curry" || kind === "butter_chicken" || kind === "kadai_chicken") {
    const gravyColor = kind === "butter_chicken" ? 0xc84614 : 0x8a280a;
    addSurface(gravyColor, 0.026, 5.6, {
      roughness: kind === "butter_chicken" ? 0.26 : 0.36,
      clearcoat: kind === "butter_chicken" ? 0.65 : 0.45
    });
    const pieceGeo = pool.getGeo(`wet:meatPiece:${r.toFixed(3)}`, () => new SphereGeometry(Math.max(0.085, r * 0.22), 10, 8));
    const pieceColor = kind === "butter_chicken" ? 0xbc4e1e : 0xc6824c;
    const pieceMat = pool.getFoodMat(pieceColor, { roughness: 0.46, clearcoat: 0.28 });
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * Math.PI * 2 + 0.35;
      const dist = r * (i === 0 ? 0.12 : 0.44);
      const m = new Mesh(pieceGeo, pieceMat);
      m.scale.set(1.28, 0.78, 0.94);
      m.position.set(Math.cos(a) * dist, baseY + 0.036, Math.sin(a) * dist);
      m.rotation.set((rnd() - 0.5) * 0.4, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.4);
      m.castShadow = true;
      g.add(m);
    }
    if (kind === "butter_chicken") {
      addCreamSwirl(g, pool, r * 0.82, baseY + 0.022, 0xf8f3e6, 0.017);
    } else if (kind === "kadai_chicken") {
      const capGeo = pool.getGeo("wet:capSquare", () => new BoxGeometry(0.11, 0.03, 0.1));
      addBits(g, 5, r * 0.64, capGeo, pool.getFoodMat(0x3a8a22), baseY + 0.034, rnd, [0.85, 1.1], { flat: true });
      addBits(g, 4, r * 0.62, capGeo, pool.getFoodMat(0xc82418), baseY + 0.036, rnd, [0.85, 1.1], { flat: true });
    }
    addCoriander(g, pool, 6, r * 0.64, baseY + 0.044, rnd);
    return g;
  }

  if (kind === "fish_curry") {
    addSurface(0xb83c10, 0.018, 5, { roughness: 0.22, clearcoat: 0.72 });
    const steakGeo = pool.getGeo(`wet:fishSteak:${r.toFixed(3)}`, () => new CylinderGeometry(r * 0.26, r * 0.28, 0.085, 12));
    const steakMat = pool.getFoodMat(0xe8cfa0, { roughness: 0.42, clearcoat: 0.32 });
    const rimGeo = pool.getGeo(`wet:fishRim:${r.toFixed(3)}`, () => new TorusGeometry(r * 0.26, 0.02, 6, 12));
    const rimMat = pool.getFoodMat(0xa04c18, { roughness: 0.45, clearcoat: 0.35 });
    for (const [fx, fz, ry] of [
      [-r * 0.28, -r * 0.14, 0.4],
      [r * 0.28, r * 0.16, -0.5]
    ]) {
      const sub = new Group();
      const s = new Mesh(steakGeo, steakMat);
      s.scale.set(1.28, 1, 0.8);
      const rm = new Mesh(rimGeo, rimMat);
      rm.rotation.x = Math.PI / 2;
      rm.scale.set(1.28, 0.8, 1);
      rm.position.y = 0.01;
      sub.add(s, rm);
      sub.position.set(fx, baseY + 0.024, fz);
      sub.rotation.y = ry;
      sub.castShadow = true;
      g.add(sub);
    }
    addCoriander(g, pool, 6, r * 0.66, baseY + 0.028, rnd, 0x2a5e1e);
    return g;
  }

  // --- 5. WET SWEETS ---
  if (kind === "kheer") {
    addSurface(0xf6eedc, 0.022, 4.4, { roughness: 0.28, clearcoat: 0.56 });
    const riceGeo = pool.getGeo("wet:kheerRice", () => new SphereGeometry(0.024, 5, 4));
    addBits(g, 20, r * 0.68, riceGeo, pool.getFoodMat(0xfdfaf0, { roughness: 0.38 }), baseY + 0.01, rnd, [0.8, 1.15], { sx: 1.5, sy: 0.5 });
    const pistGeo = pool.getGeo("wet:pistBit", () => new SphereGeometry(0.026, 5, 4));
    addBits(g, 8, r * 0.58, pistGeo, pool.getFoodMat(0x6aa034, { roughness: 0.55 }), baseY + 0.022, rnd, [0.8, 1.2], { sy: 0.45 });
    const safGeo = pool.getGeo("wet:safBit", () => new BoxGeometry(0.06, 0.008, 0.012));
    addBits(g, 5, r * 0.5, safGeo, pool.getFoodMat(0xdc4a0c, { roughness: 0.45 }), baseY + 0.026, rnd, [0.85, 1.2], { flat: true });
    return g;
  }

  if (kind === "sevai" || kind === "vermicelli_kheer") {
    addSurface(0xf5ebd2, 0.02, 4.4, { roughness: 0.28, clearcoat: 0.54 });
    const strandGeo = pool.getGeo("wet:sevaiStrand", () => new CylinderGeometry(0.012, 0.012, 0.24, 5));
    addBits(g, 22, r * 0.64, strandGeo, pool.getFoodMat(0xc8923c, { roughness: 0.48, clearcoat: 0.2 }), baseY + 0.018, rnd, [0.85, 1.2], { flat: true });
    const nutGeo = pool.getGeo("wet:almondSliver", () => new BoxGeometry(0.055, 0.012, 0.028));
    addBits(g, 6, r * 0.54, nutGeo, pool.getFoodMat(0xf4ead4), baseY + 0.028, rnd, [0.85, 1.15], { flat: true });
    return g;
  }

  if (kind === "halwa" || kind === "gajar_halwa") {
    const isCarrot = kind === "gajar_halwa";
    addSurface(isCarrot ? 0xc84414 : 0xdc9a28, 0.06, 6.2, { roughness: 0.42, clearcoat: 0.52 });
    const granGeo = pool.getGeo("wet:halwaGran", () => new SphereGeometry(0.032, 6, 4));
    addBits(
      g,
      20,
      r * 0.66,
      granGeo,
      pool.getFoodMat(isCarrot ? 0xe05c1c : 0xeab438, { roughness: 0.5, clearcoat: 0.4 }),
      baseY + 0.024,
      rnd,
      [0.75, 1.25]
    );
    if (isCarrot) {
      // White khoya crumbs + pistachio slivers
      addBits(g, 9, r * 0.58, granGeo, pool.getFoodMat(0xf6f0e2, { roughness: 0.55 }), baseY + 0.034, rnd, [0.7, 1.1]);
    }
    const nutGeo = pool.getGeo("wet:almondSliver", () => new BoxGeometry(0.062, 0.014, 0.032));
    addBits(g, 6, r * 0.54, nutGeo, pool.getFoodMat(0xf6eedc, { roughness: 0.45 }), baseY + 0.044, rnd, [0.85, 1.2], { flat: true });
    return g;
  }

  if (kind === "fruit_custard") {
    addSurface(0xf6da6c, 0.022, 4.2, { roughness: 0.24, clearcoat: 0.62 });
    const fruitGeo = pool.getGeo("wet:custFruit", () => createRoundedCubeGeometry(0.085));
    addBits(g, 4, r * 0.6, fruitGeo, pool.getFoodMat(0xd02c28, { roughness: 0.28, clearcoat: 0.5 }), baseY + 0.024, rnd); // apple/pom
    addBits(g, 4, r * 0.6, fruitGeo, pool.getFoodMat(0x68a832, { roughness: 0.3, clearcoat: 0.45 }), baseY + 0.024, rnd); // grape
    addBits(g, 3, r * 0.56, fruitGeo, pool.getFoodMat(0xec8e18, { roughness: 0.3, clearcoat: 0.45 }), baseY + 0.024, rnd); // mango
    addBits(g, 3, r * 0.56, fruitGeo, pool.getFoodMat(0xf4e8b4, { roughness: 0.38 }), baseY + 0.024, rnd); // banana
    return g;
  }

  if (kind === "ice_cream") {
    const scoopR = r * 0.62;
    const scoopGeo = pool.getGeo(`wet:iceScoop:${scoopR.toFixed(3)}`, () => new SphereGeometry(scoopR, 18, 14));
    const scoopMat = pool.getFoodMat(0xf8f2e4, { roughness: 0.55, clearcoat: 0.22 });
    const scoop = new Mesh(scoopGeo, scoopMat);
    scoop.scale.set(1, 0.88, 1);
    scoop.position.y = baseY + scoopR * 0.35;
    scoop.castShadow = true;
    g.add(scoop);
    const skirtGeo = pool.getGeo(`wet:iceSkirt:${scoopR.toFixed(3)}`, () => new TorusGeometry(scoopR * 0.88, scoopR * 0.16, 7, 18));
    const skirt = new Mesh(skirtGeo, scoopMat);
    skirt.rotation.x = Math.PI / 2;
    skirt.position.y = baseY + 0.02;
    g.add(skirt);
    return g;
  }

  // --- 6. CONDIMENTS (small realistic portions, NEVER a full curry bowl!) ---
  if (kind === "pickle") {
    addSurface(0x8c280a, 0.028, 5, { roughness: 0.18, clearcoat: 0.85 }, r);
    const chunkGeo = pool.getGeo("wet:pickleChunk", () => createRoundedCubeGeometry(Math.max(0.075, r * 0.32)));
    addBits(g, 4, r * 0.48, chunkGeo, pool.getFoodMat(0xd68e1a, { roughness: 0.26, clearcoat: 0.7 }), baseY + 0.028, rnd, [0.85, 1.15], { castShadow: true });
    return g;
  }

  if (kind === "green_chutney" || kind === "red_chutney" || kind === "ketchup" || kind === "imli_chutney" || kind === "jam" || kind === "peanut_butter") {
    const styleMap = {
      green_chutney: { color: 0x347c24, accent: 0x205216, rough: 0.46, cc: 0.28, amp: 0.044 },
      red_chutney: { color: 0xb82214, accent: 0x7c1008, rough: 0.34, cc: 0.48, amp: 0.042 },
      ketchup: { color: 0xc41a12, accent: 0x90100a, rough: 0.14, cc: 0.9, amp: 0.048 },
      imli_chutney: { color: 0x541e10, accent: 0x361006, rough: 0.18, cc: 0.84, amp: 0.032 },
      jam: { color: 0x9e1436, accent: 0x6c0a22, rough: 0.14, cc: 0.88, amp: 0.044 },
      peanut_butter: { color: 0xa86c2e, accent: 0x7e4e1c, rough: 0.42, cc: 0.25, amp: 0.048 }
    };
    const st = styleMap[kind];
    addSurface(st.color, st.amp, 4.4, { roughness: st.rough, clearcoat: st.cc }, r);
    if (kind === "green_chutney" || kind === "red_chutney") {
      const speckGeo = pool.getGeo("wet:chutSpeck", () => new SphereGeometry(0.018, 5, 4));
      addBits(g, 8, r * 0.56, speckGeo, pool.getFoodMat(st.accent, { roughness: 0.6 }), baseY + 0.022, rnd);
    }
    return g;
  }

  if (kind === "coconut_chutney") {
    addSurface(0xf0ede0, 0.044, 4.8, { roughness: 0.54, clearcoat: 0.2 }, r);
    const seedGeo = pool.getGeo("wet:mustard", () => new SphereGeometry(0.018, 5, 4));
    addBits(g, 8, r * 0.56, seedGeo, pool.getFoodMat(0x201a14, { roughness: 0.7 }), baseY + 0.026, rnd);
    addCoriander(g, pool, 2, r * 0.34, baseY + 0.034, rnd, 0x265c1c);
    return g;
  }

  if (kind === "butter" || kind === "cheese_slice") {
    const isCheese = kind === "cheese_slice";
    const w = Math.max(0.2, r * (isCheese ? 1.12 : 0.92));
    const h = isCheese ? 0.036 : 0.095;
    const d = Math.max(0.16, r * (isCheese ? 1.12 : 0.66));
    const patGeo = pool.getGeo(`wet:pat:${kind}:${w.toFixed(3)}`, () => new BoxGeometry(w, h, d));
    const patMat = pool.getFoodMat(isCheese ? 0xf4cb44 : 0xf6e074, {
      roughness: isCheese ? 0.38 : 0.28,
      clearcoat: isCheese ? 0.28 : 0.42
    });
    const pat = new Mesh(patGeo, patMat);
    pat.position.set(0, baseY + h * 0.55, 0);
    pat.rotation.y = 0.28;
    pat.castShadow = true;
    pat.receiveShadow = true;
    g.add(pat);
    return g;
  }

  // --- 7. DAIRY ---
  if (kind === "curd") {
    addSurface(0xf6f3ea, 0.072, 4.2, { roughness: 0.36, clearcoat: 0.38 });
    return g;
  }

  if (kind === "raita") {
    addSurface(0xf3f0e5, 0.064, 4.4, { roughness: 0.38, clearcoat: 0.34 });
    const boondiGeo = pool.getGeo("wet:boondi", () => new SphereGeometry(0.04, 6, 5));
    addBits(g, 18, r * 0.66, boondiGeo, pool.getFoodMat(0xdca234, { roughness: 0.52, clearcoat: 0.16 }), baseY + 0.032, rnd, [0.8, 1.2]);
    const spiceGeo = pool.getGeo("wet:spicePinch", () => new SphereGeometry(0.016, 4, 4));
    addBits(g, 8, r * 0.5, spiceGeo, pool.getFoodMat(0xb82e14, { roughness: 0.7 }), baseY + 0.046, rnd);
    addCoriander(g, pool, 6, r * 0.6, baseY + 0.044, rnd);
    return g;
  }

  // Fallback neutral brown curry (`unknown_curry`)
  addSurface(visual.color ?? 0x7c5b43, 0.025, 5.5, { roughness: 0.5, clearcoat: 0.25 });
  return g;
}
