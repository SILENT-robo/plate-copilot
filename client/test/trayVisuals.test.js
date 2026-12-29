import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  MAX_STACK_BREADS,
  buildBreadStackAriaLabel,
  buildBreadStackSlices,
  clampBreadCount,
  drawBreadStack2D,
  getBreadStackStyle
} from "../src/tray/breadStackConfig.js";
import {
  BIG,
  GLASS_POS,
  MAX_BREAD_COUNT,
  MAX_COUNTED_PIECE_COUNT,
  MAX_EGG_COUNT,
  UNKNOWN_CURRY_VISUAL,
  WELLS,
  buildTrayAriaLabel,
  buildTrayLayout,
  getBigCountedOffsets,
  getBigSlotBounds,
  getSharedWellSubPosition,
  mapDishToVisual
} from "../src/tray/dishMapper.js";
import { DRY_FOOD_KINDS } from "../src/tray/foodModelsDry.js";
import { WET_FOOD_KINDS, buildWetFoodMesh } from "../src/tray/foodModelsWet.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const csvPath = path.resolve(__dirname, "../../data/dishes.csv");

function parseDishesCsv() {
  const raw = fs.readFileSync(csvPath, "utf8").trim();
  const lines = raw.split(/\r?\n/);
  const headers = lines[0].split(",").map((h) => h.trim());
  const dishIdx = headers.indexOf("dish");
  const otherIdx = headers.indexOf("other_names");
  assert.ok(dishIdx >= 0, "data/dishes.csv must have a dish column");
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(",");
    const dish = (cols[dishIdx] || "").trim();
    if (!dish) continue;
    const otherNames = otherIdx >= 0 && cols[otherIdx]
      ? cols[otherIdx].split("|").map((s) => s.trim()).filter(Boolean)
      : [];
    rows.push({ dish, otherNames });
  }
  return rows;
}

test("mapDishToVisual covers every single dish row and alias in data/dishes.csv", () => {
  const rows = parseDishesCsv();
  assert.ok(rows.length >= 172, `expected >= 172 dishes (including Fryums), found ${rows.length}`);
  assert.ok(rows.some((r) => r.dish.toLowerCase() === "fryums"), "expected Fryums in data/dishes.csv");

  const unmapped = [];
  const unhandledKinds = [];
  for (const row of rows) {
    const v = mapDishToVisual(row.dish);
    assert.equal(typeof v.kind, "string", `missing kind for ${row.dish}`);
    assert.equal(typeof v.color, "number", `missing color for ${row.dish}`);
    if (v.kind === "unknown_curry") {
      unmapped.push(row.dish);
    } else if (!WET_FOOD_KINDS.has(v.kind) && !DRY_FOOD_KINDS.has(v.kind)) {
      unhandledKinds.push(`${row.dish} -> ${v.kind}`);
    }
    for (const alias of row.otherNames) {
      const av = mapDishToVisual(alias);
      assert.equal(typeof av.kind, "string");
      assert.equal(typeof av.color, "number");
      if (av.kind === "unknown_curry") {
        unmapped.push(`${row.dish} (alias: ${alias})`);
      } else if (!WET_FOOD_KINDS.has(av.kind) && !DRY_FOOD_KINDS.has(av.kind)) {
        unhandledKinds.push(`${row.dish} (alias: ${alias}) -> ${av.kind}`);
      }
    }
  }

  assert.deepEqual(unmapped, [], `unmapped dishes in data/dishes.csv: ${unmapped.join(", ")}`);
  assert.deepEqual(unhandledKinds, [], `kinds missing 3D builder: ${unhandledKinds.join(", ")}`);
});

test("unknown dishes fall back to plain curry in neutral brown", () => {
  for (const mystery of ["Quantum Space Goo", "Xyzzy Platter", "paper", "", null, undefined]) {
    const v = mapDishToVisual(mystery);
    assert.equal(v.kind, "unknown_curry");
    assert.equal(v.color, UNKNOWN_CURRY_VISUAL.color);
    assert.equal(v.isDrink, false);
    assert.equal(v.isBread, false);
    assert.equal(v.isSmallCondiment, false);
  }
});

test("all newly added foods from the brief and common mess dishes map to distinct 3D kinds", () => {
  assert.equal(mapDishToVisual("Idli").kind, "idli");
  assert.equal(mapDishToVisual("Puri").kind, "puri");
  assert.equal(mapDishToVisual("Aloo Paratha").kind, "aloo_paratha");
  assert.equal(mapDishToVisual("Gobi Paratha").kind, "gobi_paratha");
  assert.equal(mapDishToVisual("Paneer Paratha").kind, "paneer_paratha");
  assert.equal(mapDishToVisual("Methi Paratha").kind, "methi_paratha");
  assert.equal(mapDishToVisual("Laccha Paratha").kind, "laccha_paratha");
  assert.equal(mapDishToVisual("Triangle Paratha").kind, "plain_paratha");
  assert.equal(mapDishToVisual("Triangle Paratha").variant, "triangle");
  assert.equal(mapDishToVisual("Papad").kind, "papad");
  assert.equal(mapDishToVisual("Fried Papad").kind, "fried_papad");
  assert.equal(mapDishToVisual("Fryums").kind, "fryums");
  assert.equal(mapDishToVisual("Masala Dosa").kind, "masala_dosa");
  assert.equal(mapDishToVisual("Plain Dosa").kind, "dosa");
  assert.equal(mapDishToVisual("Uttapam").kind, "uttapam");
  assert.equal(mapDishToVisual("Samosa").kind, "samosa");
  assert.equal(mapDishToVisual("Medu Vada").kind, "vada");
  assert.equal(mapDishToVisual("Medu Vada in Sambar").kind, "vada_sambar");
  assert.equal(mapDishToVisual("Vada Pav").kind, "vada_pav");
  assert.equal(mapDishToVisual("Bread Pakora").kind, "bread_pakora");
  assert.equal(mapDishToVisual("Veg Cutlet").kind, "cutlet");
  assert.equal(mapDishToVisual("Banana").kind, "banana");
  assert.equal(mapDishToVisual("Apple").kind, "apple");
  assert.equal(mapDishToVisual("Cut Fruit").kind, "cut_fruit");
  assert.equal(mapDishToVisual("Gulab Jamun").kind, "gulab_jamun");
  assert.equal(mapDishToVisual("Rasgulla").kind, "rasgulla");
  assert.equal(mapDishToVisual("Jalebi").kind, "jalebi");
  assert.equal(mapDishToVisual("Barfi").kind, "barfi");
  assert.equal(mapDishToVisual("Fruit Custard").kind, "fruit_custard");
  assert.equal(mapDishToVisual("Sevai").kind, "sevai");
  assert.equal(mapDishToVisual("Green Salad").kind, "salad");
  assert.equal(mapDishToVisual("Coconut Chutney").kind, "coconut_chutney");
  assert.equal(mapDishToVisual("Green Chutney").kind, "green_chutney");
  assert.equal(mapDishToVisual("Red Chutney").kind, "red_chutney");
  assert.equal(mapDishToVisual("Imli Chutney").kind, "imli_chutney");
  assert.equal(mapDishToVisual("Mango Pickle").kind, "pickle");
  assert.equal(mapDishToVisual("Butter").kind, "butter");
  assert.equal(mapDishToVisual("Fruit Jam").kind, "jam");
  for (const cond of ["Coconut Chutney", "Green Chutney", "Red Chutney", "Imli Chutney", "Mango Pickle", "Butter", "Fruit Jam"]) {
    assert.equal(mapDishToVisual(cond).isSmallCondiment, true, `${cond} must be a small condiment`);
  }

  // Distinct dals & paneers & sabzis & meats
  assert.equal(mapDishToVisual("Plain Dal").kind, "dal_plain");
  assert.equal(mapDishToVisual("Dal Tadka").kind, "dal_tadka");
  assert.equal(mapDishToVisual("Dal Makhani").kind, "dal_makhani");
  assert.equal(mapDishToVisual("Palak Paneer").kind, "palak_paneer");
  assert.equal(mapDishToVisual("Matar Paneer").kind, "matar_paneer");
  assert.equal(mapDishToVisual("Butter Paneer").kind, "butter_paneer");
  assert.equal(mapDishToVisual("Dry Paneer").kind, "paneer_dry");
  assert.equal(mapDishToVisual("Chilli Paneer").kind, "chilli_paneer");
  assert.equal(mapDishToVisual("Beans").kind, "beans");
  assert.equal(mapDishToVisual("Beetroot").kind, "beetroot");
  assert.equal(mapDishToVisual("Bhindi").kind, "bhindi");
  assert.equal(mapDishToVisual("Baingan Bharta").kind, "baingan");
  assert.equal(mapDishToVisual("Lauki").kind, "lauki");
  assert.equal(mapDishToVisual("Cabbage").kind, "cabbage");
  assert.equal(mapDishToVisual("Soya Chunks").kind, "soya_chunks");
  assert.equal(mapDishToVisual("Malai Kofta").kind, "malai_kofta");
  assert.equal(mapDishToVisual("Egg Curry").kind, "egg_curry");
  assert.equal(mapDishToVisual("Omelette").kind, "omelette");
  assert.equal(mapDishToVisual("Egg Bhurji").kind, "egg_bhurji");
  assert.equal(mapDishToVisual("Boiled Egg").kind, "boiled_egg");
  assert.equal(mapDishToVisual("Chicken Curry").kind, "chicken_curry");
  assert.equal(mapDishToVisual("Dry Chicken").kind, "chicken_dry");
  assert.equal(mapDishToVisual("Fried Chicken").kind, "fried_chicken");
  assert.equal(mapDishToVisual("Fish Curry").kind, "fish_curry");
  assert.equal(mapDishToVisual("Fish Fry").kind, "fish_fry");
  assert.equal(mapDishToVisual("Veg Pulao").kind, "pulao");
  assert.equal(mapDishToVisual("Veg Biryani").kind, "biryani");
  assert.equal(mapDishToVisual("Khichdi").kind, "khichdi");
  assert.equal(mapDishToVisual("Curd Rice").kind, "curd_rice");
  assert.equal(mapDishToVisual("Lemon Rice").kind, "lemon_rice");
  assert.equal(mapDishToVisual("Upma").kind, "upma");
  assert.equal(mapDishToVisual("Vermicelli").kind, "vermicelli");
  assert.equal(mapDishToVisual("Bread Slice").kind, "bread");
  assert.equal(mapDishToVisual("Butter Toast").kind, "bread_toast");

  // Spelling-tolerant matching via shared data/dishMatch.js
  assert.equal(mapDishToVisual("Aloo parata").kind, "aloo_paratha");
  assert.equal(mapDishToVisual("Gobi parata").kind, "gobi_paratha");
  assert.equal(mapDishToVisual("Chhole").kind, "chole");
  assert.equal(mapDishToVisual("Sambhar").kind, "sambar");
  assert.equal(mapDishToVisual("Dal Makhni").kind, "dal_makhani");
  assert.equal(mapDishToVisual("Mutter Panir").kind, "matar_paneer");
  assert.equal(mapDishToVisual("Dahi").kind, "curd");
  assert.equal(mapDishToVisual("Mix Subji").kind, "mix_veg");

  for (const drink of ["Tea", "Chai", "Black Tea", "Milk", "Sweet Lassi", "Buttermilk", "Coffee", "Black Coffee", "Cold Coffee", "Nimbu Pani", "Banana Shake", "Mango Shake", "Mango Juice"]) {
    assert.equal(mapDishToVisual(drink).isDrink, true, `${drink} should be mapped to steel glass`);
  }
});

test("buildTrayLayout places big curry first, curd in well 4, bread count capped at 5, and drinks in glass", () => {
  const layout = buildTrayLayout(
    [
      { dish: "Mango Pickle", count: 1 },
      { dish: "Yellow Dal", count: 1 },
      { dish: "Paneer Butter Masala", count: 1 },
      { dish: "Curd", count: 1 },
      { dish: "Chapati", count: 7 },
      { dish: "Steamed Rice", count: 1 },
      { dish: "Sweet Lassi", count: 1 }
    ],
    "Paneer Butter Masala"
  );

  // Curd ALWAYS in well 4 (large round well)
  const well4 = layout.wells.find((w) => w.wellIndex === 4);
  assert.equal(well4?.kind, "curd");

  // Big curry (Butter Paneer, priority 60) in well 0 before Dal (48) before Pickle (4)
  assert.equal(layout.wells[0].wellIndex, 0);
  assert.equal(layout.wells[0].kind, "butter_paneer");
  assert.equal(layout.wells[0].suggested, true);
  assert.equal(layout.wells[1].wellIndex, 1);
  assert.equal(layout.wells[1].kind, "dal_plain");
  assert.equal(layout.wells[1].suggested, false);
  assert.equal(layout.wells[2].wellIndex, 2);
  assert.equal(layout.wells[2].kind, "pickle");
  assert.equal(layout.wells[2].isSmallCondiment, true);

  // Bread + rice share BIG compartment, bread capped at 5
  assert.equal(layout.bigArea.length, 2);
  assert.equal(layout.bigArea[0].slot, "left");
  assert.equal(layout.bigArea[0].kind, "chapati");
  assert.equal(layout.bigArea[0].count, MAX_BREAD_COUNT);
  assert.equal(layout.bigArea[1].slot, "right");
  assert.equal(layout.bigArea[1].kind, "rice");

  // Steel glass placed beside tray
  assert.ok(layout.glass);
  assert.equal(layout.glass.kind, "lassi");
  assert.equal(layout.overflow.length, 0);
  assert.equal(WELLS.length, 5);
  assert.equal(BIG.length, 4);
  assert.equal(GLASS_POS.length, 2);
});

test("buildTrayLayout shares wells cleanly for >6 foods and overflows truly excessive items gracefully", () => {
  // 10-food full hostel thali: 3 dry foods in BIG + 6 wet/side items in 5 wells (condiments share a well) + 1 drink
  const thali = buildTrayLayout([
    { dish: "Chapati", count: 3 },
    { dish: "Steamed Rice" },
    { dish: "Fryums" },
    { dish: "Paneer Butter Masala" },
    { dish: "Dal Tadka" },
    { dish: "Aloo Gobi" },
    { dish: "Curd" },
    { dish: "Mango Pickle" },
    { dish: "Green Chutney" },
    { dish: "Sweet Lassi" }
  ]);
  assert.equal(thali.bigArea.length, 3, "3 dry items should share BIG compartment cleanly");
  assert.deepEqual(thali.bigArea.map((b) => b.slot), ["left", "center", "right"]);
  assert.equal(thali.wells.length, 6, "all 6 well items should fit via shared condiment well");
  assert.equal(thali.overflow.length, 0, "10-food thali should place every item with 0 overflow");
  const pickleEntry = thali.wells.find((w) => w.kind === "pickle");
  const chutneyEntry = thali.wells.find((w) => w.kind === "green_chutney");
  assert.equal(pickleEntry.wellIndex, chutneyEntry.wellIndex, "condiments should share one well");
  assert.equal(pickleEntry.subTotal, 2);
  assert.notEqual(pickleEntry.subSlot, chutneyEntry.subSlot);

  // Verify shared well sub-slot math never overlaps or spills outside well radius
  for (const r of [0.62, 0.86]) {
    for (const total of [1, 2, 3]) {
      const limit = total === 1 ? r : r * 0.94;
      const subs = [];
      for (let i = 0; i < total; i += 1) {
        const sub = getSharedWellSubPosition(r, i, total);
        const maxReach = Math.hypot(sub.dx, sub.dz) + sub.radius;
        assert.ok(maxReach <= limit + 1e-6, `shared sub-slot spilled well: ${maxReach} > ${limit}`);
        for (const prev of subs) {
          const dist = Math.hypot(sub.dx - prev.dx, sub.dz - prev.dz);
          assert.ok(dist >= sub.radius + prev.radius - 1e-6, `shared sub-slots overlapped: ${dist}`);
        }
        subs.push(sub);
      }
    }
  }

  // Verify BIG 1/2/3-slot bounds strictly fit inside BIG [1.02, 0.62, 3.75, 2.0]
  for (const slots of [["full"], ["left", "right"], ["left", "center", "right"]]) {
    const rects = slots.map((s) => getBigSlotBounds(s, slots.length));
    for (const b of rects) {
      assert.ok(b.cx - b.halfWidth >= BIG[0] - BIG[2] / 2 + 0.05);
      assert.ok(b.cx + b.halfWidth <= BIG[0] + BIG[2] / 2 - 0.05);
      assert.ok(b.cz - b.halfDepth >= BIG[1] - BIG[3] / 2 + 0.05);
      assert.ok(b.cz + b.halfDepth <= BIG[1] + BIG[3] / 2 - 0.05);
    }
  }

  // Truly excessive meal (15 items + 2 drinks + 4 breads) never crashes or duplicates (wellIndex, subSlot)
  const huge = buildTrayLayout([
    { dish: "Paneer Butter Masala" },
    { dish: "Dal Tadka" },
    { dish: "Mix Veg" },
    { dish: "Aloo Gobi" },
    { dish: "Bhindi" },
    { dish: "Beetroot" },
    { dish: "Rajma" },
    { dish: "Chole" },
    { dish: "Sambar" },
    { dish: "Green Salad" },
    { dish: "Mango Pickle" },
    { dish: "Curd" },
    { dish: "Chapati", count: 3 },
    { dish: "Paratha", count: 2 },
    { dish: "Steamed Rice" },
    { dish: "Papad" },
    { dish: "Tea" },
    { dish: "Milk" }
  ]);
  const usedKeys = new Set(huge.wells.map((w) => `${w.wellIndex}:${w.subSlot}`));
  assert.equal(usedKeys.size, huge.wells.length, "no duplicate (wellIndex, subSlot) pairs");
  assert.ok(huge.glass);
  assert.equal(huge.overflow.length, 0, "all items including >12 share wells with zero overflow");
  assert.equal(huge.totalPlaced, 18, "all 18 items should be placed on the tray");
});

test("buildTrayLayout handles empty tray and never invents food", () => {
  const empty = buildTrayLayout([]);
  assert.deepEqual(empty.wells, []);
  assert.deepEqual(empty.bigArea, []);
  assert.equal(empty.glass, null);
  assert.deepEqual(empty.overflow, []);
  assert.equal(empty.totalPlaced, 0);
});

test("buildTrayAriaLabel produces natural accessible descriptions", () => {
  assert.equal(buildTrayAriaLabel([]), "Empty steel tray");
  assert.equal(buildTrayAriaLabel([{ dish: "Curd" }]), "Tray with curd");
  assert.equal(
    buildTrayAriaLabel([{ dish: "Chapati", count: 3 }, { dish: "Curd" }]),
    "Tray with 3 chapati and curd"
  );
  assert.equal(
    buildTrayAriaLabel([
      { dish: "Chapati", count: 3 },
      { dish: "Paneer Curry" },
      { dish: "Dal" },
      { dish: "Curd" }
    ]),
    "Tray with 3 chapati, paneer curry, dal and curd"
  );
  assert.equal(
    buildTrayAriaLabel([{ dish: "Chapati", count: 8 }, { dish: "Dal" }]),
    "Tray with 5 chapati and dal"
  );
});

test("3D tray triangle budget stays strictly under 60,000 triangles even for heaviest meals", async () => {
  const prevDoc = globalThis.document;
  const noopCtx = {
    fillStyle: "",
    fillRect() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    beginPath() {},
    arc() {},
    fill() {},
    createRadialGradient() {
      return { addColorStop() {} };
    }
  };
  globalThis.document = {
    createElement() {
      return { width: 256, height: 256, getContext: () => noopCtx };
    }
  };

  try {
    const { buildTraySceneGroup, createResourcePool, countGroupTriangles } = await import("../src/tray/trayModel.js");
    const scenarios = [
      { name: "Empty", items: [] },
      {
        name: "Dinner",
        items: [
          { dish: "Curd" },
          { dish: "Paneer Butter Masala" },
          { dish: "Yellow Dal" },
          { dish: "Chapati", count: 3 }
        ]
      },
      {
        name: "Breakfast Poha + Eggs",
        items: [{ dish: "Poha" }, { dish: "Boiled Egg", count: 2 }]
      },
      {
        name: "Heaviest Full Meal",
        items: [
          { dish: "Paneer Butter Masala" },
          { dish: "Egg Curry" },
          { dish: "Rajma" },
          { dish: "Mix Veg" },
          { dish: "Curd" },
          { dish: "Chapati", count: 5 },
          { dish: "Veg Biryani" },
          { dish: "Sweet Lassi" }
        ]
      }
    ];

    const pool = createResourcePool();
    for (const s of scenarios) {
      const layout = buildTrayLayout(s.items, s.items[0]?.dish || "");
      const group = buildTraySceneGroup(layout, pool);
      const tris = countGroupTriangles(group);
      assert.ok(tris > 0 && tris < 60000, `${s.name} exceeded 60k triangles: ${tris}`);
      console.log(`  [tray budget] ${s.name}: ${tris.toLocaleString()} triangles`);
    }
    pool.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test("3D tray camera framing puts steel tray at ~1.36:1 rim ratio with unclipped shadow & glass", async () => {
  const { PerspectiveCamera, Vector3 } = await import("three");
  const {
    TRAY_DEFAULT_RY,
    TRAY_SHADOW_PLANE_D,
    TRAY_SHADOW_PLANE_W,
    computeTrayCameraParams,
    computeTrayShadowTransforms
  } = await import("../src/tray/trayModel.js");

  const makeCam = (w, h, hasGlass) => {
    const camParams = computeTrayCameraParams(w, h, { hasGlass });
    const cam = new PerspectiveCamera(camParams.fov, camParams.aspect, 0.1, 100);
    cam.position.set(...camParams.position);
    cam.lookAt(...camParams.target);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
    if (camParams.yScale && camParams.yScale !== 1) {
      cam.projectionMatrix.elements[5] *= camParams.yScale;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    return { cam, camParams };
  };

  const rotateXYZ = (x, y, z, rx, ry) => {
    // Matches Three.js group.rotation.set(rx, ry, 0) default Euler XYZ order
    const cosY = Math.cos(ry);
    const sinY = Math.sin(ry);
    const cosX = Math.cos(rx);
    const sinX = Math.sin(rx);
    const x1 = x * cosY + z * sinY;
    const z1 = -x * sinY + z * cosY;
    const y2 = y * cosX - z1 * sinX;
    const z2 = y * sinX + z1 * cosX;
    return new Vector3(x1, y2, z2);
  };

  const sampleRoundedRect = (halfW, halfD, cr, y, transformFn) => {
    const pts = [];
    const corners = [
      [halfW - cr, halfD - cr, 0, Math.PI / 2],
      [-halfW + cr, halfD - cr, Math.PI / 2, Math.PI],
      [-halfW + cr, -halfD + cr, Math.PI, Math.PI * 1.5],
      [halfW - cr, -halfD + cr, Math.PI * 1.5, Math.PI * 2]
    ];
    for (const [cx, cz, a0, a1] of corners) {
      for (let i = 0; i <= 8; i += 1) {
        const a = a0 + (a1 - a0) * (i / 8);
        pts.push(transformFn(cx + Math.cos(a) * cr, y, cz + Math.sin(a) * cr));
      }
    }
    return pts;
  };

  const bboxOf = (pts, cam, w, h) => {
    const px = pts.map((v) => {
      const p = v.clone().project(cam);
      return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
    });
    const minX = Math.min(...px.map((p) => p.x));
    const maxX = Math.max(...px.map((p) => p.x));
    const minY = Math.min(...px.map((p) => p.y));
    const maxY = Math.max(...px.map((p) => p.y));
    return { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY, ratio: (maxX - minX) / (maxY - minY) };
  };

  const projectAll = (w, h, hasGlass, rx = 0, ry = TRAY_DEFAULT_RY) => {
    const { cam, camParams } = makeCam(w, h, hasGlass);
    const rimPts = sampleRoundedRect(3.41, 2.31, 0.65, 0.2, (x, y, z) => rotateXYZ(x, y, z, rx, ry));
    const rim = bboxOf(rimPts, cam, w, h);

    // Visible outer penumbra of tray shadow (inset 12px on 256x192 texture -> 232/256 x 168/192 of plane)
    const sh = computeTrayShadowTransforms({ rx, ry, hasGlass }).tray;
    const shHalfW = ((TRAY_SHADOW_PLANE_W * (232 / 256)) / 2) * sh.scaleX;
    const shHalfD = ((TRAY_SHADOW_PLANE_D * (168 / 192)) / 2) * sh.scaleZ;
    const shPts = sampleRoundedRect(shHalfW, shHalfD, 0.85, sh.y, (x, y, z) => {
      const r = rotateXYZ(x, 0, z, 0, sh.rotY);
      return new Vector3(r.x + sh.x, y, r.z + sh.z);
    });
    const shadow = bboxOf(shPts, cam, w, h);

    let glass = null;
    if (hasGlass) {
      const [gx, gz] = GLASS_POS;
      const gPts = [];
      for (const dx of [-0.56, 0.56]) {
        for (const dz of [-0.56, 0.56]) {
          for (const y of [-0.5, 0.9]) {
            gPts.push(rotateXYZ(gx + dx, y, gz + dz, rx, ry));
          }
        }
      }
      glass = bboxOf(gPts, cam, w, h);
    }

    const dy = camParams.position[1] - camParams.target[1];
    const dh = Math.hypot(camParams.position[0] - camParams.target[0], camParams.position[2] - camParams.target[2]);
    const elevDeg = (Math.atan2(dy, dh) * 180) / Math.PI;
    return { rim, shadow, glass, elevDeg, camParams };
  };

  // D7: Raised camera + vertical projection matches storyboard t-dinner.webp (~1.36:1 rim ratio, not ~1.6:1)
  const main = projectAll(342, 234, false);
  console.log(
    `  [tray framing] Main 342x234: rim=${main.rim.width.toFixed(1)}x${main.rim.height.toFixed(1)} ratio=${main.rim.ratio.toFixed(3)} elev=${main.elevDeg.toFixed(1)}deg x=[${main.rim.minX.toFixed(1)},${main.rim.maxX.toFixed(1)}] y=[${main.rim.minY.toFixed(1)},${main.rim.maxY.toFixed(1)}]`
  );
  console.log(
    `  [tray shadow]  Main 342x234: x=[${main.shadow.minX.toFixed(1)},${main.shadow.maxX.toFixed(1)}] y=[${main.shadow.minY.toFixed(1)},${main.shadow.maxY.toFixed(1)}]`
  );
  assert.ok(main.elevDeg >= 58, `expected raised camera >= 58deg, got ${main.elevDeg.toFixed(1)}deg`);
  assert.ok(
    main.rim.ratio >= 1.3 && main.rim.ratio <= 1.43,
    `expected rim width/height ratio ~1.36 matching t-dinner.webp, got ${main.rim.ratio.toFixed(3)}`
  );
  assert.ok(main.rim.width >= 278 && main.rim.width <= 314, `expected tray width ~288-306px, got ${main.rim.width.toFixed(1)}px`);

  // D8: Entire visible soft grey shadow sits inside canvas with zero cut edge on any side
  assert.ok(
    main.shadow.minX >= 0 && main.shadow.maxX <= 342 && main.shadow.minY >= 0 && main.shadow.maxY <= 234,
    `tray shadow clipped in Main 342x234: x=[${main.shadow.minX.toFixed(1)}, ${main.shadow.maxX.toFixed(1)}], y=[${main.shadow.minY.toFixed(1)}, ${main.shadow.maxY.toFixed(1)}]`
  );

  // Storyboard 306x229 box and full-screen TrayScreen 342x300
  const sb = projectAll(306, 229, false);
  console.log(
    `  [tray framing] Storyboard 306x229: rim=${sb.rim.width.toFixed(1)}x${sb.rim.height.toFixed(1)} ratio=${sb.rim.ratio.toFixed(3)} shX=[${sb.shadow.minX.toFixed(1)},${sb.shadow.maxX.toFixed(1)}] shY=[${sb.shadow.minY.toFixed(1)},${sb.shadow.maxY.toFixed(1)}]`
  );
  assert.ok(sb.rim.ratio >= 1.3 && sb.rim.ratio <= 1.43, `expected ~1.36 ratio at 306x229, got ${sb.rim.ratio.toFixed(3)}`);
  assert.ok(
    sb.shadow.minX >= 0 && sb.shadow.maxX <= 306 && sb.shadow.minY >= 0 && sb.shadow.maxY <= 229,
    `tray shadow clipped at 306x229: x=[${sb.shadow.minX.toFixed(1)}, ${sb.shadow.maxX.toFixed(1)}], y=[${sb.shadow.minY.toFixed(1)}, ${sb.shadow.maxY.toFixed(1)}]`
  );

  const trayScreen = projectAll(342, 300, false);
  console.log(
    `  [tray framing] TrayScreen 342x300: rim=${trayScreen.rim.width.toFixed(1)}x${trayScreen.rim.height.toFixed(1)} ratio=${trayScreen.rim.ratio.toFixed(3)} shX=[${trayScreen.shadow.minX.toFixed(1)},${trayScreen.shadow.maxX.toFixed(1)}] shY=[${trayScreen.shadow.minY.toFixed(1)},${trayScreen.shadow.maxY.toFixed(1)}]`
  );
  assert.ok(trayScreen.rim.ratio >= 1.3 && trayScreen.rim.ratio <= 1.43);
  assert.ok(
    trayScreen.shadow.minX >= 0 && trayScreen.shadow.maxX <= 342 && trayScreen.shadow.minY >= 0 && trayScreen.shadow.maxY <= 300,
    `tray shadow clipped on TrayScreen 342x300: x=[${trayScreen.shadow.minX.toFixed(1)}, ${trayScreen.shadow.maxX.toFixed(1)}], y=[${trayScreen.shadow.minY.toFixed(1)}, ${trayScreen.shadow.maxY.toFixed(1)}]`
  );

  // With side glass
  const withGlass = projectAll(342, 234, true);
  console.log(
    `  [tray framing] With glass 342x234: rim=${withGlass.rim.width.toFixed(1)}x${withGlass.rim.height.toFixed(1)} x=[${withGlass.rim.minX.toFixed(1)},${withGlass.glass.maxX.toFixed(1)}] y=[${Math.min(withGlass.rim.minY, withGlass.glass.minY).toFixed(1)},${Math.max(withGlass.rim.maxY, withGlass.glass.maxY).toFixed(1)}]`
  );
  assert.ok(withGlass.rim.minX >= 4 && withGlass.glass.maxX <= 338, "glass or tray clipped horizontally");
  assert.ok(
    withGlass.rim.minY >= 4 && withGlass.glass.minY >= 4 && withGlass.rim.maxY <= 230 && withGlass.glass.maxY <= 230,
    "glass or tray clipped vertically"
  );

  // Still projects cleanly when dragged horizontally and vertically on TrayScreen
  for (const [rx, ry] of [
    [0, -0.55],
    [0, 0.45],
    [-0.35, TRAY_DEFAULT_RY],
    [0.35, TRAY_DEFAULT_RY]
  ]) {
    const dragged = projectAll(342, 300, false, rx, ry);
    assert.ok(Number.isFinite(dragged.rim.width) && dragged.rim.width > 120);
    assert.ok(Number.isFinite(dragged.rim.height) && dragged.rim.height > 100);
    assert.ok(dragged.rim.ratio > 0.8 && dragged.rim.ratio < 2.2, `dragged (${rx}, ${ry}) distorted: ${dragged.rim.ratio}`);
  }
});

test("BreadStack helpers clamp count to 20, style each bread type, and draw clean 2D fallback", () => {
  assert.equal(clampBreadCount(0), 0);
  assert.equal(clampBreadCount(-5), 0);
  assert.equal(clampBreadCount(NaN), 0);
  assert.equal(clampBreadCount(1), 1);
  assert.equal(clampBreadCount(17), 17);
  assert.equal(clampBreadCount(42), MAX_STACK_BREADS);
  assert.equal(MAX_STACK_BREADS, 20);

  const chapatiStyle = getBreadStackStyle("Chapati");
  const parathaStyle = getBreadStackStyle("Aloo Paratha");
  const naanStyle = getBreadStackStyle("Butter Naan");
  const puriStyle = getBreadStackStyle("Puri");
  const idliStyle = getBreadStackStyle("Idli");
  const breadStyle = getBreadStackStyle("Bread Slice");
  assert.equal(chapatiStyle.kind, "chapati");
  assert.equal(parathaStyle.kind, "paratha");
  assert.equal(naanStyle.kind, "naan");
  assert.equal(puriStyle.kind, "puri");
  assert.equal(idliStyle.shape, "idli");
  assert.equal(breadStyle.shape, "slice");

  const stack17 = buildBreadStackSlices(17, "chapati");
  assert.equal(stack17.count, 17);
  assert.equal(stack17.slices.length, 17);
  assert.ok(stack17.totalHeight > 0);
  assert.ok(stack17.slices[16].y > stack17.slices[0].y);

  const stackCapped = buildBreadStackSlices(35, "paratha");
  assert.equal(stackCapped.count, 20);
  assert.equal(stackCapped.slices.length, 20);

  assert.equal(buildBreadStackAriaLabel(17, "chapati"), "A stack of 17 chapati");
  assert.equal(buildBreadStackAriaLabel(25, "paratha"), "A stack of 20 paratha");
  assert.equal(buildBreadStackAriaLabel(0, "chapati"), "No bread stack");

  const mockCtx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    translate() {},
    scale() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    arc() {},
    roundRect() {},
    fill() {},
    stroke() {},
    clip() {},
    fillRect() {},
    createRadialGradient() {
      return { addColorStop() {} };
    },
    createLinearGradient() {
      return { addColorStop() {} };
    }
  };
  const mockCanvas = { width: 0, height: 0, getContext: () => mockCtx };
  assert.equal(drawBreadStack2D(mockCanvas, { count: 17, breadName: "chapati", width: 342, height: 242 }), true);
  assert.ok(mockCanvas.width >= 342 && mockCanvas.height >= 242);
  assert.equal(drawBreadStack2D(mockCanvas, { count: 0, breadName: "chapati" }), false);
});

test("computeTrayShadowTransforms tracks rotation, tilt, and side glass with zero shadow-map redraws", async () => {
  const { TRAY_DEFAULT_RY, computeTrayShadowTransforms } = await import("../src/tray/trayModel.js");

  const rest = computeTrayShadowTransforms({ rx: 0, ry: TRAY_DEFAULT_RY, hasGlass: false });
  assert.equal(rest.glass, null);
  assert.equal(rest.tray.rotY, TRAY_DEFAULT_RY);
  assert.equal(rest.tray.scaleZ, 1);
  assert.ok(rest.tray.x > 0 && rest.tray.z < 0, "shadow offsets opposite sun (-4, 8, 3)");

  // Rotating horizontally updates tray shadow rotation and moves glass shadow along arc
  const rotatedNoGlass = computeTrayShadowTransforms({ rx: 0, ry: 0.45, hasGlass: false });
  assert.equal(rotatedNoGlass.tray.rotY, 0.45);

  const restGlass = computeTrayShadowTransforms({ rx: 0, ry: TRAY_DEFAULT_RY, hasGlass: true });
  const rotGlass = computeTrayShadowTransforms({ rx: 0, ry: 0.45, hasGlass: true });
  assert.ok(restGlass.glass && rotGlass.glass);
  assert.notEqual(restGlass.glass.x, rotGlass.glass.x);
  assert.notEqual(restGlass.glass.z, rotGlass.glass.z);

  // Tilting foreshortens Z scale, shifts along Z, and subtly fades shadow opacity
  const tiltedForward = computeTrayShadowTransforms({ rx: 0.35, ry: TRAY_DEFAULT_RY, hasGlass: true });
  const tiltedBack = computeTrayShadowTransforms({ rx: -0.35, ry: TRAY_DEFAULT_RY, hasGlass: true });
  assert.ok(tiltedForward.tray.scaleZ < restGlass.tray.scaleZ);
  assert.ok(tiltedForward.tray.opacity < restGlass.tray.opacity);
  assert.notEqual(tiltedForward.tray.z, tiltedBack.tray.z);
  assert.notEqual(tiltedForward.glass.z, tiltedBack.glass.z);

  // D8: Rest shadow opacity is clearly visible soft grey (stronger than previous faint 0.46)
  assert.ok(rest.tray.opacity >= 0.6, `expected stronger tray shadow opacity >= 0.6, got ${rest.tray.opacity}`);
  assert.ok(restGlass.glass.opacity >= 0.52, `expected stronger glass shadow opacity >= 0.52, got ${restGlass.glass.opacity}`);
});

test("D9: counted foods render real counts 1-5 and dry snacks sit in BIG area at natural size", async () => {
  assert.equal(MAX_EGG_COUNT, 5);
  assert.equal(MAX_COUNTED_PIECE_COUNT, 5);

  // Dry snacks MUST map to the BIG compartment
  for (const snack of ["Samosa", "Onion Pakora", "Kachori", "Medu Vada", "Veg Cutlet", "Veg Puff", "Aloo Tikki", "Bread Pakora"]) {
    const v = mapDishToVisual(snack);
    assert.equal(v.isBigArea, true, `${snack} should go in BIG area, not a tiny round well`);
    const layout = buildTrayLayout([{ dish: snack, count: 4 }, { dish: "Green Chutney" }]);
    assert.equal(layout.bigArea.length, 1, `${snack} should be placed in bigArea`);
    assert.equal(layout.bigArea[0].count, 4, `${snack} should keep real count 4`);
    assert.equal(layout.wells.some((w) => w.dish === snack), false, `${snack} must not sit in a small well`);
  }

  // Real counts 1..5 preserved (and >5 capped at 5) for idli, puri, samosa, vada, egg, chapati
  for (const dish of ["Idli", "Puri", "Samosa", "Medu Vada", "Boiled Egg", "Chapati"]) {
    for (const n of [1, 2, 3, 4, 5]) {
      const layout = buildTrayLayout([{ dish, count: n }]);
      const entry = layout.bigArea[0] || layout.wells[0];
      assert.equal(entry?.count, n, `${dish} with count ${n} should show ${n}, got ${entry?.count}`);
    }
    const over = buildTrayLayout([{ dish, count: 8 }]);
    const overEntry = over.bigArea[0] || over.wells[0];
    assert.equal(overEntry?.count, 5, `${dish} with count 8 should cap at 5`);
  }

  // Aria labels reflect real count up to 5
  assert.equal(buildTrayAriaLabel([{ dish: "Idli", count: 4 }]), "Tray with 4 idli");
  assert.equal(buildTrayAriaLabel([{ dish: "Samosa", count: 7 }]), "Tray with 5 samosa");
  assert.equal(buildTrayAriaLabel([{ dish: "Boiled Egg", count: 5 }]), "Tray with 5 boiled egg");

  // Offset helper gives clean non-overlapping positions inside BIG bounds for 1..5
  for (const hasCompanion of [false, true]) {
    for (let n = 1; n <= 5; n += 1) {
      const pts = getBigCountedOffsets(n, hasCompanion);
      assert.equal(pts.length, n);
      const maxAbsX = hasCompanion ? 0.85 : 1.5;
      for (let i = 0; i < pts.length; i += 1) {
        const [dx, dz] = pts[i];
        assert.ok(Math.abs(dx) <= maxAbsX && Math.abs(dz) <= 0.72, `offset out of bounds for n=${n}: (${dx}, ${dz})`);
        for (let j = i + 1; j < pts.length; j += 1) {
          const dist = Math.hypot(dx - pts[j][0], dz - pts[j][1]);
          assert.ok(dist >= (hasCompanion ? 0.3 : 0.6), `offsets too close for n=${n}: ${dist.toFixed(2)}`);
        }
      }
    }
  }

  // Pairing idli + vada puts both in BIG area side-by-side instead of overflowing one
  const combo = buildTrayLayout([{ dish: "Idli", count: 3 }, { dish: "Medu Vada", count: 2 }, { dish: "Sambar" }]);
  assert.equal(combo.bigArea.length, 2);
  assert.equal(combo.bigArea[0].kind, "idli");
  assert.equal(combo.bigArea[0].count, 3);
  assert.equal(combo.bigArea[1].kind, "vada");
  assert.equal(combo.bigArea[1].count, 2);
  assert.equal(combo.overflow.length, 0);

  // Verify actual 3D mesh counts in buildTraySceneGroup for 1..5 pieces
  const prevDoc = globalThis.document;
  const noopCtx = {
    fillStyle: "",
    fillRect() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    beginPath() {},
    arc() {},
    fill() {},
    createRadialGradient() {
      return { addColorStop() {} };
    }
  };
  globalThis.document = {
    createElement() {
      return { width: 256, height: 256, getContext: () => noopCtx };
    }
  };
  try {
    const { buildTraySceneGroup, createResourcePool, countGroupTriangles } = await import("../src/tray/trayModel.js");
    const pool = createResourcePool();
    const countPieceChildren = (entry) => {
      const container =
        entry.children.length === 1 && entry.children[0].isGroup ? entry.children[0] : entry;
      return container.children.length;
    };
    for (const dish of ["Idli", "Puri", "Samosa", "Medu Vada", "Boiled Egg"]) {
      for (const n of [1, 2, 3, 4, 5]) {
        const layout = buildTrayLayout([{ dish, count: n }]);
        const group = buildTraySceneGroup(layout, pool);
        assert.equal(group.userData.foodEntries.length, 1);
        const pieceCount = countPieceChildren(group.userData.foodEntries[0]);
        assert.ok(
          pieceCount >= n,
          `expected >= ${n} 3D piece meshes for ${n}x ${dish}, got ${pieceCount}`
        );
        const tris = countGroupTriangles(group);
        assert.ok(tris > 0 && tris < 60000, `${n}x ${dish} exceeded 60k tris: ${tris}`);
      }
    }
    // Boiled eggs prefer large well 4 when curd is absent (even for 1 or 2 eggs)
    const eggSolo = buildTrayLayout([{ dish: "Boiled Egg", count: 2 }]);
    assert.equal(eggSolo.wells[0]?.wellIndex, 4, "2 boiled eggs should use large well 4 when curd is absent");

    // Boiled eggs with curd occupying well 4 still show all 5 eggs in a small round well
    const eggWithCurd = buildTrayLayout([{ dish: "Curd" }, { dish: "Boiled Egg", count: 5 }]);
    const eggGroup = buildTraySceneGroup(eggWithCurd, pool);
    const eggEntry = eggGroup.userData.foodEntries.find((e) => e.userData.dish === "Boiled Egg");
    assert.ok(eggEntry, "egg entry should exist alongside curd");
    assert.ok(countPieceChildren(eggEntry) >= 5, "all 5 eggs should render even in a small round well");
    pool.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test("every kind in WET_FOOD_KINDS builds grounded, in-bounds 3D meshes and all 173 CSV dishes build & dispose cleanly", async () => {
  const { Box3 } = await import("three");
  const { buildTraySceneGroup, createResourcePool, countGroupTriangles } = await import("../src/tray/trayModel.js");

  const pool = createResourcePool();
  const drinkKinds = new Set([
    "milk", "tea", "black_tea", "coffee", "black_coffee", "cold_coffee", "lassi", "buttermilk", "juice"
  ]);

  for (const kind of WET_FOOD_KINDS) {
    const isDrink = drinkKinds.has(kind);
    const slotInfo = isDrink
      ? { area: "glass", radius: 0.46, yBase: 1.12 }
      : { area: "well", radius: 0.62, yBase: -0.46 };
    const mesh = buildWetFoodMesh(pool, { kind, color: 0x9c5e18, accentColor: 0xe0b248 }, 1, slotInfo);
    assert.ok(mesh && mesh.children.length > 0, `empty mesh for wet kind ${kind}`);
    const box = new Box3().setFromObject(mesh);
    assert.ok(Number.isFinite(box.min.x) && Number.isFinite(box.max.y), `non-finite bounds for ${kind}`);
    assert.ok(box.min.y >= slotInfo.yBase - 0.03, `${kind} sank below yBase: ${box.min.y}`);
    const maxR = Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z));
    assert.ok(maxR <= slotInfo.radius * 1.03, `${kind} spilled outside radius: ${maxR.toFixed(3)} > ${slotInfo.radius}`);
    const tris = countGroupTriangles(mesh);
    assert.ok(tris > 0 && tris < 8000, `${kind} exceeded per-dish triangle budget: ${tris}`);
  }

  // Build full 3D scenes across all 173 CSV dishes in realistic 9-item trays (testing >6 sharing & triangle budget)
  const rows = parseDishesCsv();
  for (let i = 0; i < rows.length; i += 9) {
    const batch = rows.slice(i, i + 9).map((r) => ({ dish: r.dish, count: 2 }));
    const layout = buildTrayLayout(batch, batch[0]?.dish || "");
    const group = buildTraySceneGroup(layout, pool);
    const tris = countGroupTriangles(group);
    assert.ok(tris > 0 && tris < 60000, `batch ${i} exceeded 60k tris: ${tris}`);
  }

  // 10-food thali with shared wells & 3 BIG slots stays well under 60k triangles
  const tenFoodLayout = buildTrayLayout([
    { dish: "Aloo parata", count: 2 },
    { dish: "Jeera Rice" },
    { dish: "Fryums" },
    { dish: "Paneer Butter Masala" },
    { dish: "Dal Tadka" },
    { dish: "Bhindi Masala" },
    { dish: "Curd" },
    { dish: "Mango Pickle" },
    { dish: "Green Chutney" },
    { dish: "Sweet Lassi" }
  ]);
  const tenFoodGroup = buildTraySceneGroup(tenFoodLayout, pool);
  assert.equal(tenFoodGroup.userData.foodEntries.length, 10);
  const tenTris = countGroupTriangles(tenFoodGroup);
  assert.ok(tenTris > 0 && tenTris < 60000, `10-food thali exceeded 60k tris: ${tenTris}`);

  pool.dispose();
});

test("turn limit keeps drag 1:1 within ±20deg with soft monotonic resistance capped under ±28deg", async () => {
  const {
    TRAY_DEFAULT_RY,
    TRAY_MAX_TURN_RAD,
    TRAY_SOFT_TURN_RAD,
    applyTrayTurnResistance,
    stepTrayTurn
  } = await import("../src/tray/trayModel.js");

  assert.ok(Math.abs((TRAY_SOFT_TURN_RAD * 180) / Math.PI - 20) < 1e-9);
  assert.ok(Math.abs((TRAY_MAX_TURN_RAD * 180) / Math.PI - 28) < 1e-9);

  // Exact 1:1 linear response inside ±20 deg
  for (const frac of [-1, -0.5, -0.1, 0, 0.1, 0.5, 1]) {
    const raw = frac * TRAY_SOFT_TURN_RAD;
    assert.equal(applyTrayTurnResistance(raw), raw);
  }

  // Strictly monotonic & strictly bounded under ±28 deg even for huge drags
  let prevPos = applyTrayTurnResistance(TRAY_SOFT_TURN_RAD);
  for (const extra of [0.05, 0.15, 0.3, 0.6, 1.5, 5, 10]) {
    const pos = applyTrayTurnResistance(TRAY_SOFT_TURN_RAD + extra);
    const neg = applyTrayTurnResistance(-(TRAY_SOFT_TURN_RAD + extra));
    assert.ok(pos > prevPos, `expected monotonic increase at +${extra}`);
    assert.ok(pos < TRAY_MAX_TURN_RAD, `expected pos < max (${pos} vs ${TRAY_MAX_TURN_RAD})`);
    assert.equal(neg, -pos, "expected odd symmetry");
    prevPos = pos;
  }

  // Resistance is softer than 1:1 past 20 deg
  const beyond = applyTrayTurnResistance(TRAY_SOFT_TURN_RAD + 0.1);
  assert.ok(beyond - TRAY_SOFT_TURN_RAD < 0.1, "expected soft resistance past 20deg");

  // Repeated large drags remain strictly bounded inside [rest - 28deg, rest + 28deg]
  let ryPos = TRAY_DEFAULT_RY;
  let ryNeg = TRAY_DEFAULT_RY;
  for (let i = 0; i < 200; i += 1) {
    ryPos = stepTrayTurn(ryPos, 0.05);
    ryNeg = stepTrayTurn(ryNeg, -0.05);
    assert.ok(ryPos <= TRAY_DEFAULT_RY + TRAY_MAX_TURN_RAD && ryPos >= TRAY_DEFAULT_RY);
    assert.ok(ryNeg >= TRAY_DEFAULT_RY - TRAY_MAX_TURN_RAD && ryNeg <= TRAY_DEFAULT_RY);
  }

  // Path-independence: 10 steps of 0.05 equals 1 step of 0.50
  let stepped = TRAY_DEFAULT_RY;
  for (let i = 0; i < 10; i += 1) {
    stepped = stepTrayTurn(stepped, 0.05);
  }
  const single = stepTrayTurn(TRAY_DEFAULT_RY, 0.5);
  assert.ok(
    Math.abs(stepped - single) < 1e-12,
    `expected path-independent turn step: stepped=${stepped}, single=${single}`
  );

  // Reversing direction near the limit moves 1:1 immediately
  const nearMax = stepTrayTurn(TRAY_DEFAULT_RY, 0.8);
  const backStep = 0.05;
  const reversed = stepTrayTurn(nearMax, -backStep);
  assert.ok(
    Math.abs(nearMax - reversed - backStep) < 1e-12,
    `expected immediate 1:1 reverse response near limit: diff=${nearMax - reversed}`
  );
});

test("oversized canvas keeps resting tray pixel-identical and prevents clipping at extreme angles across all app sizes (390, 360, 320 px)", async () => {
  const { PerspectiveCamera, Vector3 } = await import("three");
  const {
    TRAY_DEFAULT_RY,
    TRAY_MAX_TURN_RAD,
    TRAY_SHADOW_PLANE_D,
    TRAY_SHADOW_PLANE_W,
    computeTrayCameraParams,
    computeTrayCanvasDimensions,
    computeTrayShadowTransforms
  } = await import("../src/tray/trayModel.js");

  const makeCam = (boxW, boxH, hasGlass, canvasW, canvasH) => {
    const camParams = computeTrayCameraParams(boxW, boxH, {
      hasGlass,
      canvasWidth: canvasW,
      canvasHeight: canvasH
    });
    const cam = new PerspectiveCamera(camParams.fov, camParams.aspect, 0.1, 100);
    cam.position.set(...camParams.position);
    cam.lookAt(...camParams.target);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
    if (camParams.yScale && camParams.yScale !== 1) {
      cam.projectionMatrix.elements[5] *= camParams.yScale;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    return cam;
  };

  const rotateXYZ = (x, y, z, rx, ry) => {
    const cosY = Math.cos(ry);
    const sinY = Math.sin(ry);
    const cosX = Math.cos(rx);
    const sinX = Math.sin(rx);
    const x1 = x * cosY + z * sinY;
    const z1 = -x * sinY + z * cosY;
    const y2 = y * cosX - z1 * sinX;
    const z2 = y * sinX + z1 * cosX;
    return new Vector3(x1, y2, z2);
  };

  const sampleRoundedRect = (halfW, halfD, cr, y, transformFn) => {
    const pts = [];
    const corners = [
      [halfW - cr, halfD - cr, 0, Math.PI / 2],
      [-halfW + cr, halfD - cr, Math.PI / 2, Math.PI],
      [-halfW + cr, -halfD + cr, Math.PI, Math.PI * 1.5],
      [halfW - cr, -halfD + cr, Math.PI * 1.5, Math.PI * 2]
    ];
    for (const [cx, cz, a0, a1] of corners) {
      for (let i = 0; i <= 8; i += 1) {
        const a = a0 + (a1 - a0) * (i / 8);
        pts.push(transformFn(cx + Math.cos(a) * cr, y, cz + Math.sin(a) * cr));
      }
    }
    return pts;
  };

  const sampleCircle = (cx, cz, rxScale, rzScale, y, n = 24) => {
    const pts = [];
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * Math.PI * 2;
      pts.push(new Vector3(cx + Math.cos(a) * rxScale, y, cz + Math.sin(a) * rzScale));
    }
    return pts;
  };

  const collectPoints = (hasGlass, rx, ry) => {
    const rimTop = sampleRoundedRect(3.41, 2.31, 0.65, 0.2, (x, y, z) => rotateXYZ(x, y, z, rx, ry));
    const rimBase = sampleRoundedRect(3.41, 2.31, 0.65, -0.46, (x, y, z) => rotateXYZ(x, y, z, rx, ry));

    const tr = computeTrayShadowTransforms({ rx, ry, hasGlass });
    const sh = tr.tray;
    const shHalfW = ((TRAY_SHADOW_PLANE_W * (232 / 256)) / 2) * sh.scaleX;
    const shHalfD = ((TRAY_SHADOW_PLANE_D * (168 / 192)) / 2) * sh.scaleZ;
    const trayShadowPts = sampleRoundedRect(shHalfW, shHalfD, 0.85, sh.y, (x, y, z) => {
      const r = rotateXYZ(x, 0, z, 0, sh.rotY);
      return new Vector3(r.x + sh.x, y, r.z + sh.z);
    });

    const pts = [...rimTop, ...rimBase, ...trayShadowPts];
    if (hasGlass && tr.glass) {
      const [gx, gz] = GLASS_POS;
      for (const y of [-0.5, 0.9]) {
        for (let i = 0; i < 16; i += 1) {
          const a = (i / 16) * Math.PI * 2;
          pts.push(rotateXYZ(gx + Math.cos(a) * 0.56, y, gz + Math.sin(a) * 0.56, rx, ry));
        }
      }
      const gShR = (2.05 / 2) * (58 / 64);
      pts.push(...sampleCircle(tr.glass.x, tr.glass.z, gShR * tr.glass.scaleX, gShR * tr.glass.scaleZ, tr.glass.y, 16));
    }
    return pts;
  };

  const projectPoints = (pts, cam, w, h) =>
    pts.map((v) => {
      const p = v.clone().project(cam);
      return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
    });

  const sizes = [
    // Home 390px
    { name: "Home 390 default", w: 342, h: 234, scrollBleedTop: 28, padX: 24 },
    { name: "Home 390 swap", w: 342, h: 226, scrollBleedTop: 28, padX: 24 },
    { name: "Home 390 add", w: 342, h: 246, scrollBleedTop: 28, padX: 24 },
    { name: "Home 390 add-long/allergy/oldmenu", w: 342, h: 214, scrollBleedTop: 28, padX: 24 },
    { name: "Home 390 adjust/offline", w: 342, h: 230, scrollBleedTop: 28, padX: 24 },
    { name: "Home 390 done", w: 342, h: 238, scrollBleedTop: 28, padX: 24 },
    // Home 360px tall
    { name: "Home 360 tall default", w: 312, h: 234, scrollBleedTop: 28, padX: 24 },
    { name: "Home 360 tall add", w: 312, h: 246, scrollBleedTop: 28, padX: 24 },
    { name: "Home 360 tall allergy", w: 312, h: 214, scrollBleedTop: 28, padX: 24 },
    // Home 360x740 short
    { name: "Home 360x740 default", w: 274, h: 180, scrollBleedTop: 22, padX: 20 },
    { name: "Home 360x740 add", w: 280, h: 186, scrollBleedTop: 22, padX: 20 },
    { name: "Home 360x740 allergy", w: 234, h: 154, scrollBleedTop: 22, padX: 20 },
    { name: "Home 360x740 done", w: 296, h: 198, scrollBleedTop: 22, padX: 20 },
    // Home 320px
    { name: "Home 320 default", w: 204, h: 136, scrollBleedTop: 18, padX: 16 },
    { name: "Home 320 add", w: 214, h: 142, scrollBleedTop: 18, padX: 16 },
    { name: "Home 320 allergy", w: 174, h: 116, scrollBleedTop: 18, padX: 16 },
    // TrayScreen (allowVerticalDrag)
    { name: "TrayScreen 390", w: 342, h: 300, allowVertical: true },
    { name: "TrayScreen 360 tall", w: 312, h: 300, allowVertical: true },
    { name: "TrayScreen 360 short", w: 312, h: 240, allowVertical: true },
    { name: "TrayScreen 320 tall", w: 288, h: 300, allowVertical: true },
    { name: "TrayScreen 320 short", w: 288, h: 190, allowVertical: true },
    // Onboarding
    { name: "Welcome 390", w: 342, h: 256 },
    { name: "Welcome 360", w: 312, h: 256 },
    { name: "Welcome short", w: 270, h: 202 },
    { name: "Welcome 320", w: 224, h: 168 },
    { name: "MenuAsk 390", w: 330, h: 247 },
    { name: "MenuAsk short", w: 258, h: 194 },
    { name: "MenuAsk 320", w: 212, h: 159 },
    // AgentFlow
    { name: "Agent 390", w: 318, h: 238, scrollBleedTop: 20, padX: 16 },
    { name: "Agent 360", w: 312, h: 238, scrollBleedTop: 20, padX: 16 },
    { name: "Agent short", w: 260, h: 184, scrollBleedTop: 20, padX: 16 },
    { name: "Agent 320", w: 220, h: 148, scrollBleedTop: 20, padX: 16 },
    // ReportScreen / defaults
    { name: "Report 390", w: 306, h: 229 },
    { name: "Report 320", w: 288, h: 229 },
    { name: "Token 360", w: 235, h: 176 },
    { name: "Token 320", w: 181, h: 136 }
  ];

  const failures = [];
  for (const s of sizes) {
    const dims = computeTrayCanvasDimensions(s.w, s.h);
    for (const hasGlass of [false, true]) {
      const baseCam = makeCam(s.w, s.h, hasGlass, s.w, s.h);
      const bledCam = makeCam(s.w, s.h, hasGlass, dims.canvasWidth, dims.canvasHeight);

      // 1. Resting picture must stay pixel-identical in layout-box coordinates
      const restPts = collectPoints(hasGlass, 0, TRAY_DEFAULT_RY);
      const basePx = projectPoints(restPts, baseCam, s.w, s.h);
      const bledPx = projectPoints(restPts, bledCam, dims.canvasWidth, dims.canvasHeight);
      for (let i = 0; i < basePx.length; i += 1) {
        const dx = Math.abs(bledPx[i].x - dims.bleedX - basePx[i].x);
        const dy = Math.abs(bledPx[i].y - dims.bleedY - basePx[i].y);
        assert.ok(
          dx < 1e-6 && dy < 1e-6,
          `${s.name} glass=${hasGlass} resting pt ${i} shifted by (${dx}, ${dy})`
        );
      }

      // 2. Every corner of tray, shadow, and glass must stay strictly inside the oversized canvas at extreme angles
      const angles = [
        [0, TRAY_DEFAULT_RY - TRAY_MAX_TURN_RAD],
        [0, TRAY_DEFAULT_RY + TRAY_MAX_TURN_RAD],
        [0, 0],
        [0, TRAY_DEFAULT_RY]
      ];
      if (s.allowVertical) {
        for (const rx of [-0.45, 0.35]) {
          angles.push(
            [rx, TRAY_DEFAULT_RY],
            [rx, TRAY_DEFAULT_RY - TRAY_MAX_TURN_RAD],
            [rx, TRAY_DEFAULT_RY + TRAY_MAX_TURN_RAD]
          );
        }
      }

      for (const [rx, ry] of angles) {
        const pts = collectPoints(hasGlass, rx, ry);
        const px = projectPoints(pts, bledCam, dims.canvasWidth, dims.canvasHeight);
        const minX = Math.min(...px.map((p) => p.x));
        const maxX = Math.max(...px.map((p) => p.x));
        const minY = Math.min(...px.map((p) => p.y));
        const maxY = Math.max(...px.map((p) => p.y));

        if (minX < 1 || maxX > dims.canvasWidth - 1 || minY < 1 || maxY > dims.canvasHeight - 1) {
          failures.push(
            `${s.name} glass=${hasGlass} rx=${rx.toFixed(2)} ry=${ry.toFixed(3)}: canvas=${dims.canvasWidth.toFixed(1)}x${dims.canvasHeight.toFixed(1)} bounds=[${minX.toFixed(1)},${maxX.toFixed(1)}] x [${minY.toFixed(1)},${maxY.toFixed(1)}]`
          );
        }

        if (s.scrollBleedTop !== undefined && rx === 0) {
          const boxMinY = minY - dims.bleedY;
          const boxMinX = minX - dims.bleedX;
          const boxMaxX = maxX - dims.bleedX;
          if (boxMinY < -s.scrollBleedTop + 1 || boxMinX < -s.padX || boxMaxX > s.w + s.padX) {
            failures.push(
              `${s.name} glass=${hasGlass} ry=${ry.toFixed(3)} scrollport clip: boxMinY=${boxMinY.toFixed(1)} (limit ${-s.scrollBleedTop + 1}), boxX=[${boxMinX.toFixed(1)},${boxMaxX.toFixed(1)}] (limit [${-s.padX},${s.w + s.padX}])`
            );
          }
        }
      }
    }
  }

  assert.deepEqual(failures, [], `Tray clipping detected:\n${failures.join("\n")}`);
});

test("tray CSS keeps oversized canvas pointer-transparent and preserves vertical scroll and header taps", () => {
  const trayCss = fs.readFileSync(path.resolve(__dirname, "../src/tray/tray.css"), "utf8");
  const homeCss = fs.readFileSync(path.resolve(__dirname, "../src/home/home.css"), "utf8");
  const agentCss = fs.readFileSync(path.resolve(__dirname, "../src/agent/agent.css"), "utf8");

  assert.match(trayCss, /\.pc-tray-canvas\s*\{[^}]*pointer-events:\s*none;/s);
  assert.match(trayCss, /\.pc-tray-canvas\s*\{[^}]*left:\s*-5%;[^}]*top:\s*-30%;[^}]*width:\s*110%;[^}]*height:\s*160%;/s);
  assert.match(trayCss, /\.pc-tray-box--home\s*\{[^}]*touch-action:\s*pan-y;/s);
  assert.match(trayCss, /\.pc-tray-box--full\s*\{[^}]*touch-action:\s*none;/s);

  assert.match(homeCss, /\.pc-home-header\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*2;/s);
  assert.match(homeCss, /\.pc-home-tray-wrap\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*1;/s);
  assert.match(homeCss, /\.pc-home-scroll\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*2;/s);
  assert.match(homeCss, /\.pc-home-scroll\s*\{[^}]*overflow-y:\s*auto;/s);

  assert.match(agentCss, /\.pc-agent-quote-bar\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*2;/s);
});

test("Round 6: mixed mess + outside + packaged meals render together with recipe geometry and beside-tray placement", async () => {
  const { Box3 } = await import("three");
  const { getBesideTrayPosition, resolveItemShapeRecipe } = await import("../src/tray/dishMapper.js");
  const { formatTrayAriaLabel } = await import("../src/tray/trayAria.js");
  const { buildTraySceneGroup, createResourcePool, countGroupTriangles } = await import("../src/tray/trayModel.js");

  // 1. Unknown non-mess / packaged items NEVER fall back to brown curry
  const nonMessSamples = [
    { dish: "Mystery Biscuit" },
    { dish: "Zingy Chips" },
    { dish: "Alpha Cola", category: "beverages" },
    { dish: "Random Pack", nutritionSource: "open-food-facts" },
    { dish: "Unknown Snack", nutritionSource: "gemini-estimate" }
  ];
  for (const item of nonMessSamples) {
    const recipe = resolveItemShapeRecipe(item, item.dish, mapDishToVisual(item.dish));
    assert.ok(recipe, `${item.dish} should resolve a non-brown-curry ShapeRecipe`);
    assert.notEqual(recipe.colors[0].toLowerCase(), "#7c5b43", `${item.dish} must not use brown curry color`);
    const lay = buildTrayLayout([item]);
    const all = [...lay.wells, ...lay.bigArea, ...(lay.glass ? [lay.glass] : []), ...lay.besideTray];
    assert.equal(all.length, 1);
    assert.equal(all[0].kind, "recipe_shape", `${item.dish} should render via recipeGeometry`);
  }

  // 2. Handmade packaged foods (Parle-G, Oreo, Cold drink, Whey shake) resolve without brown curry
  const mixedItems = [
    { dish: "Chapati", count: 3 },
    { dish: "Paneer Butter Masala" },
    { dish: "Curd" },
    { dish: "Parle-G", count: 3 },
    { dish: "Whey shake" },
    { dish: "Cold drink" },
    {
      dish: "Custom Protein Cookie",
      count: 2,
      shapeRecipe: {
        baseShape: "round_biscuit",
        sizeCm: { width: 7, height: 1.2, depth: 7 },
        colors: ["#9C6B3B", "#3B2418"],
        surface: "crumbly",
        toppings: [{ kind: "chocolate_chips", color: "#2D1A10", amount: "medium" }],
        brandName: "MUST_STRIP",
        url: "https://example.com"
      }
    }
  ];

  const layout = buildTrayLayout(mixedItems, "Parle-G");
  assert.ok(layout.wells.some((w) => w.kind === "butter_paneer"), "mess curry preserved");
  assert.ok(layout.wells.some((w) => w.kind === "curd" && w.wellIndex === 4), "curd preserved in well 4");
  assert.ok(layout.bigArea.some((b) => b.kind === "chapati" && b.count === 3), "chapati preserved");
  assert.ok(layout.bigArea.some((b) => b.dish === "Parle-G" && b.count === 3 && b.recipe?.baseShape === "square_biscuit"));
  assert.ok(layout.bigArea.some((b) => b.dish === "Custom Protein Cookie" && b.count === 2 && b.recipe?.source === "gemini"));
  assert.ok(layout.glass && layout.glass.dish === "Whey shake" && layout.glass.recipe?.baseShape === "liquid");
  assert.equal(layout.besideTray.length, 1);
  assert.equal(layout.besideTray[0].dish, "Cold drink");
  assert.equal(layout.besideTray[0].recipe?.baseShape, "bottle");

  // Extra injected fields must be stripped by validation
  const customEntry = layout.bigArea.find((b) => b.dish === "Custom Protein Cookie");
  assert.equal(customEntry.recipe.brandName, undefined);
  assert.equal(customEntry.recipe.url, undefined);

  // Beside-tray bottle does NOT clip tray (x > 3.41) or glass ([4.18, 0.42])
  const [bx, bz] = getBesideTrayPosition(0, true);
  assert.ok(bx - 0.52 > 3.41, `bottle clips tray edge: x=${bx}`);
  const distToGlass = Math.hypot(bx - GLASS_POS[0], bz - GLASS_POS[1]);
  assert.ok(distToGlass >= 1.15, `bottle too close to steel glass: dist=${distToGlass.toFixed(2)}`);

  // Aria labels describe mixed meals naturally
  const aria = buildTrayAriaLabel(mixedItems);
  const slimAria = formatTrayAriaLabel(mixedItems);
  assert.match(aria, /3 chapati/i);
  assert.match(aria, /3 parle-g/i);
  assert.match(aria, /cold drink/i);
  assert.match(slimAria, /3 chapati/i);
  assert.match(slimAria, /3 parle-g/i);

  // Full 3D scene builds cleanly, grounds bottle on y = -0.5, stays under 60k triangles
  const pool = createResourcePool();
  const group = buildTraySceneGroup(layout, pool);
  assert.equal(group.userData.hasSideItem, true);
  const bottleObj = group.userData.foodEntries.find((e) => e.userData.dish === "Cold drink");
  assert.ok(bottleObj, "cold drink bottle should be in foodEntries");
  const bottleBox = new Box3().setFromObject(bottleObj);
  assert.ok(Math.abs(bottleBox.min.y - -0.5) < 0.05, `bottle not grounded on floor y=-0.5: ${bottleBox.min.y}`);
  const tris = countGroupTriangles(group);
  assert.ok(tris > 0 && tris < 60000, `mixed meal exceeded 60k triangles: ${tris}`);

  // Bottle-only meal (no steel glass) still marks hasSideItem = true and uses glass floor spot
  const bottleOnly = buildTrayLayout([{ dish: "Cold drink" }]);
  assert.equal(bottleOnly.glass, null);
  assert.equal(bottleOnly.besideTray.length, 1);
  assert.deepEqual(bottleOnly.besideTray[0].position, GLASS_POS);
  const bottleOnlyGroup = buildTraySceneGroup(bottleOnly, pool);
  assert.equal(bottleOnlyGroup.userData.hasSideItem, true);

  pool.dispose();
});

test("wet dishes with bad saved Gemini recipes render as curries in steel wells while exceptions stay unchanged", async () => {
  const { buildTraySceneGroup, createResourcePool, countGroupTriangles } = await import("../src/tray/trayModel.js");

  const brownGravyCurry = {
    dish: "Brown gravy curry",
    unit: "katori",
    quantity: 1.5,
    source: "gemini",
    shapeRecipe: {
      baseShape: "liquid",
      sizeCm: { width: 6.8, height: 10.5, depth: 6.8 },
      colors: ["#6B3E26"],
      surface: "glossy",
      toppings: [],
      placement: "glass",
      source: "gemini"
    }
  };

  const paneerCurry = {
    dish: "Paneer curry",
    unit: "katori",
    quantity: 1,
    source: "gemini",
    shapeRecipe: {
      baseShape: "cube",
      sizeCm: { width: 3, height: 3, depth: 3 },
      colors: ["#FDF5E6"],
      surface: "smooth",
      toppings: [],
      placement: "tray_main",
      source: "gemini"
    }
  };

  const masalaGravy = {
    dish: "Masala gravy",
    unit: "katori",
    quantity: 1,
    shapeRecipe: {
      baseShape: "liquid",
      sizeCm: { width: 6.8, height: 10.5, depth: 6.8 },
      colors: ["#A04818"],
      surface: "glossy",
      toppings: [],
      placement: "glass",
      source: "gemini"
    }
  };

  const whiteGravy = {
    dish: "White gravy",
    unit: "katori",
    quantity: 1,
    shapeRecipe: {
      baseShape: "liquid",
      sizeCm: { width: 6.8, height: 10.5, depth: 6.8 },
      colors: ["#F4EFE0"],
      surface: "smooth",
      toppings: [],
      placement: "glass",
      source: "gemini"
    }
  };

  const soyaButterMasala = {
    dish: "Soya chunk butter masala",
    unit: "katori",
    quantity: 1,
    shapeRecipe: {
      baseShape: "lump",
      sizeCm: { width: 6, height: 4, depth: 6 },
      colors: ["#B84418"],
      surface: "smooth",
      toppings: [],
      placement: "tray_main",
      source: "gemini"
    }
  };

  const babycornPasanda = {
    dish: "Babycorn pasanda",
    unit: "katori",
    quantity: 1,
    shapeRecipe: {
      baseShape: "cylinder",
      sizeCm: { width: 5, height: 7, depth: 5 },
      colors: ["#0000FF"], // nonsensible food color -> fallback to neutral brown
      surface: "smooth",
      toppings: [],
      placement: "tray_main",
      source: "gemini"
    }
  };

  const rasamKatori = {
    dish: "Rasam",
    unit: "katori",
    quantity: 1,
    shapeRecipe: {
      baseShape: "liquid",
      sizeCm: { width: 6.8, height: 10.5, depth: 6.8 },
      colors: ["#9E2A12"],
      surface: "glossy",
      toppings: [],
      placement: "glass",
      source: "gemini"
    }
  };

  // Every single wet dish lands in a well (never glass, never bigArea)
  for (const item of [
    brownGravyCurry,
    paneerCurry,
    masalaGravy,
    whiteGravy,
    soyaButterMasala,
    babycornPasanda,
    rasamKatori
  ]) {
    const lay = buildTrayLayout([item]);
    assert.equal(lay.glass, null, `${item.dish} must NOT go in glass`);
    assert.equal(lay.bigArea.length, 0, `${item.dish} must NOT go on big area`);
    assert.equal(lay.besideTray.length, 0, `${item.dish} must NOT go beside tray`);
    assert.equal(lay.wells.length, 1, `${item.dish} must go in a well`);
    assert.equal(lay.wells[0].recipe, null, `${item.dish} must use tray curry model, not attached recipe`);
  }

  // Exact visual details for reported and unknown curries
  const brownLay = buildTrayLayout([brownGravyCurry]);
  assert.equal(brownLay.wells[0].kind, "unknown_curry");
  assert.equal(brownLay.wells[0].visual.color, 0x6b3e26);

  const paneerLay = buildTrayLayout([paneerCurry]);
  assert.equal(paneerLay.wells[0].kind, "butter_paneer");
  assert.equal(paneerLay.wells[0].visual.color, 0xc84414);

  const whiteLay = buildTrayLayout([whiteGravy]);
  assert.equal(whiteLay.wells[0].kind, "unknown_curry");
  assert.equal(whiteLay.wells[0].visual.color, 0xf4efe0);

  const soyaLay = buildTrayLayout([soyaButterMasala]);
  assert.equal(soyaLay.wells[0].kind, "soya_chunks");

  const pasandaLay = buildTrayLayout([babycornPasanda]);
  assert.equal(pasandaLay.wells[0].kind, "unknown_curry");
  assert.equal(pasandaLay.wells[0].visual.color, UNKNOWN_CURRY_VISUAL.color);

  const rasamLay = buildTrayLayout([rasamKatori]);
  assert.equal(rasamLay.wells[0].kind, "rasam");

  // Rasam in glass or cup stays in the glass
  for (const unit of ["glass", "cup"]) {
    const rasamDrink = buildTrayLayout([{ dish: "Rasam", unit, quantity: 1 }]);
    assert.ok(rasamDrink.glass, `Rasam in ${unit} should be in glass`);
    assert.equal(rasamDrink.glass.kind, "rasam");
    assert.equal(rasamDrink.wells.length, 0);
  }

  // Exceptions stay completely unchanged
  for (const [dish, expectedKind] of [
    ["Tea", "tea"],
    ["Buttermilk", "buttermilk"],
    ["Cold coffee", "cold_coffee"],
    ["Masala chai", "tea"]
  ]) {
    const lay = buildTrayLayout([{ dish, unit: "cup", quantity: 1 }]);
    assert.ok(lay.glass, `${dish} must stay in glass`);
    assert.equal(lay.glass.kind, expectedKind);
    assert.equal(lay.wells.length, 0);
  }

  const thumsUp = buildTrayLayout([{ dish: "Thums Up", unit: "bottle", quantity: 1 }]);
  assert.equal(thumsUp.besideTray.length, 1);
  assert.equal(thumsUp.besideTray[0].recipe?.baseShape, "bottle");
  assert.equal(thumsUp.wells.length, 0);

  const paneerTikka = buildTrayLayout([{ dish: "Paneer tikka", unit: "pieces", quantity: 4 }]);
  assert.equal(paneerTikka.wells.length, 1);
  assert.equal(paneerTikka.wells[0].kind, "paneer_tikka");

  const masalaDosa = buildTrayLayout([{ dish: "Masala dosa", unit: "pieces", quantity: 1 }]);
  assert.equal(masalaDosa.bigArea.length, 1);
  assert.equal(masalaDosa.bigArea[0].kind, "masala_dosa");

  const jeeraRiceKatori = buildTrayLayout([{ dish: "Jeera rice", unit: "katori", quantity: 1.5 }]);
  assert.equal(jeeraRiceKatori.bigArea.length, 1);
  assert.equal(jeeraRiceKatori.bigArea[0].kind, "jeera_rice");

  const cutFruitKatori = buildTrayLayout([{ dish: "Cut fruit", unit: "katori", quantity: 1 }]);
  assert.equal(cutFruitKatori.wells.length, 1);
  assert.equal(cutFruitKatori.wells[0].kind, "cut_fruit");

  const masalaPeanuts = buildTrayLayout([{ dish: "Masala peanuts", unit: "handful", quantity: 1 }]);
  assert.equal(masalaPeanuts.wells.length, 1);
  assert.equal(masalaPeanuts.wells[0].kind, "peanuts");

  const masalaOats = buildTrayLayout([{ dish: "Masala oats", unit: "katori", quantity: 1 }]);
  assert.equal(masalaOats.bigArea.length, 1);
  assert.equal(masalaOats.bigArea[0].kind, "oats");

  // Full plate of 7 dishes places every dish cleanly with zero overflow
  const sevenDishLayout = buildTrayLayout([
    brownGravyCurry,
    paneerCurry,
    soyaButterMasala,
    babycornPasanda,
    rasamKatori,
    { dish: "Chapati", unit: "pieces", count: 3, quantity: 3 },
    { dish: "Jeera rice", unit: "katori", quantity: 1 }
  ]);
  assert.equal(sevenDishLayout.overflow.length, 0);
  assert.equal(sevenDishLayout.totalPlaced, 7);
  assert.equal(sevenDishLayout.wells.length, 5);
  assert.equal(sevenDishLayout.bigArea.length, 2);
  assert.equal(sevenDishLayout.glass, null);

  const pool = createResourcePool();
  const group = buildTraySceneGroup(sevenDishLayout, pool);
  assert.equal(group.userData.foodEntries.length, 7);
  const tris = countGroupTriangles(group);
  assert.ok(tris > 0 && tris < 60000, `7-dish tray exceeded 60k triangles: ${tris}`);
  pool.dispose();
});

test("follow-up: photographed dinner with late Gemini recipes keeps exact same tray, no second drop, 0 shape fetches, and every dish drawn", async () => {
  const { resolveItemShapeRecipe, hasOwnTrayModel, shouldRequestFoodShapeRecipe } = await import("../src/tray/dishMapper.js");
  const { buildTraySceneGroup, createResourcePool, countGroupTriangles } = await import("../src/tray/trayModel.js");
  const { classifyMealUpdate, computeLayoutSignature } = await import("../src/tray/trayController.js");
  const { clearFoodShapeCache, requestFoodShapeRecipe } = await import("../src/lib/shapeClient.js");
  const { hydrateMissingShapeRecipesTask } = await import("../src/app/deferredActions.js");

  const dinnerBefore = [
    { id: "d1", item: "Mint chapathi", unit: "pieces", count: 2, quantity: 2, source: "gemini", nutritionSource: "gemini-estimate" },
    { id: "d2", item: "Jeera rice", unit: "katori", quantity: 1, source: "gemini", nutritionSource: "gemini-estimate" },
    { id: "d3", item: "Papad", unit: "pieces", count: 1, quantity: 1, source: "gemini", nutritionSource: "gemini-estimate" },
    { id: "d4", item: "Yellow dal", unit: "katori", quantity: 1, source: "gemini", nutritionSource: "gemini-estimate" },
    { id: "d5", item: "Curd", unit: "katori", quantity: 1, source: "gemini", nutritionSource: "gemini-estimate" },
    { id: "d6", item: "Beetroot sabzi", unit: "katori", quantity: 1, source: "gemini", nutritionSource: "gemini-estimate" },
    { id: "d7", item: "Sweet corn salad", unit: "katori", quantity: 1, source: "gemini", nutritionSource: "gemini-estimate" }
  ];

  const lateRecipesByName = {
    "Mint chapathi": {
      baseShape: "leaf_pile",
      sizeCm: { width: 12, height: 3, depth: 12 },
      colors: ["#3E7A28"],
      surface: "crumbly",
      toppings: [],
      placement: "tray_main",
      source: "gemini"
    },
    "Beetroot sabzi": {
      baseShape: "lump",
      sizeCm: { width: 8, height: 4, depth: 8 },
      colors: ["#7A1238"],
      surface: "crumbly",
      toppings: [],
      placement: "tray_main",
      source: "gemini"
    },
    "Sweet corn salad": {
      baseShape: "grains",
      sizeCm: { width: 11, height: 4, depth: 11 },
      colors: ["#E8C236"],
      surface: "smooth",
      toppings: [],
      placement: "tray_main",
      source: "gemini"
    }
  };

  const dinnerAfter = dinnerBefore.map((it) =>
    lateRecipesByName[it.item] ? { ...it, shapeRecipe: lateRecipesByName[it.item] } : { ...it }
  );

  // Every dish in the dinner has its own tray model and never requests /api/food-shape
  for (const it of dinnerBefore) {
    assert.equal(hasOwnTrayModel(it.item), true, `${it.item} must have its own tray model`);
    assert.equal(shouldRequestFoodShapeRecipe(it), false, `${it.item} must NOT request /api/food-shape`);
  }

  clearFoodShapeCache();
  let fetchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error("unexpected /api/food-shape fetch");
  };
  try {
    for (const it of dinnerBefore) {
      const r = await requestFoodShapeRecipe({ name: it.item, fetchImpl: globalThis.fetch });
      assert.equal(r, null, `${it.item} must return null with 0 fetches`);
    }
    await hydrateMissingShapeRecipesTask({
      items: dinnerBefore,
      mealId: "meal-dinner-1",
      deviceId: "test-device",
      requestedKeys: new Set(),
      persistState: () => {
        throw new Error("must not persist late recipe for modeled dinner items");
      }
    });
    assert.equal(fetchCalls, 0, "0 /api/food-shape fetches for reported dinner");
  } finally {
    globalThis.fetch = origFetch;
    clearFoodShapeCache();
  }

  // Exact same tray before and after late recipes; no second drop; every dish has a mesh
  const layoutBefore = buildTrayLayout(dinnerBefore);
  const layoutAfter = buildTrayLayout(dinnerAfter);
  assert.equal(layoutBefore.overflow.length, 0);
  assert.equal(layoutAfter.overflow.length, 0);
  assert.equal(layoutBefore.totalPlaced, dinnerBefore.length);
  assert.equal(layoutAfter.totalPlaced, dinnerAfter.length);
  assert.equal(computeLayoutSignature(layoutBefore), computeLayoutSignature(layoutAfter));
  assert.equal(classifyMealUpdate(layoutBefore, layoutAfter, "load"), "noop");

  const beetrootEntry = layoutAfter.wells.find((w) => w.dish === "Beetroot sabzi");
  const saladEntry = layoutAfter.wells.find((w) => w.dish === "Sweet corn salad");
  const mintEntry = layoutAfter.bigArea.find((b) => b.dish === "Mint chapathi");
  assert.ok(beetrootEntry && beetrootEntry.kind === "beetroot" && beetrootEntry.recipe === null);
  assert.ok(saladEntry && saladEntry.kind === "salad" && saladEntry.recipe === null);
  assert.ok(mintEntry && mintEntry.kind === "chapati" && mintEntry.recipe === null && mintEntry.visual.tint === "herb_green");

  // Also ensure Mint chapathi ignores lump recipe too
  assert.equal(resolveItemShapeRecipe({ shapeRecipe: lateRecipesByName["Beetroot sabzi"] }, "Mint chapathi", mapDishToVisual("Mint chapathi")), null);

  const pool = createResourcePool();
  const groupBefore = buildTraySceneGroup(layoutBefore, pool);
  const groupAfter = buildTraySceneGroup(layoutAfter, pool);
  assert.equal(groupBefore.userData.foodEntries.length, dinnerBefore.length);
  assert.equal(groupAfter.userData.foodEntries.length, dinnerAfter.length);
  for (const entry of groupAfter.userData.foodEntries) {
    assert.ok(countGroupTriangles(entry) > 0, `expected triangles for ${entry.userData.dish}`);
  }
  pool.dispose();
});

test("follow-up: Mint chapathi, prefixed breads, and sabzi/poriyal/salad/rice always use own tray model", async () => {
  const { resolveItemShapeRecipe } = await import("../src/tray/dishMapper.js");
  const { buildTraySceneGroup, createResourcePool, countGroupTriangles } = await import("../src/tray/trayModel.js");

  const leafRecipe = {
    baseShape: "leaf_pile",
    sizeCm: { width: 10, height: 4, depth: 10 },
    colors: ["#3C7E26"],
    surface: "smooth",
    toppings: [],
    placement: "tray_main",
    source: "gemini"
  };
  const lumpRecipe = {
    baseShape: "lump",
    sizeCm: { width: 8, height: 4, depth: 8 },
    colors: ["#3C7E26"],
    surface: "crumbly",
    toppings: [],
    placement: "tray_main",
    source: "gemini"
  };
  const grainsRecipe = {
    baseShape: "grains",
    sizeCm: { width: 12, height: 4, depth: 12 },
    colors: ["#E6C230"],
    surface: "smooth",
    toppings: [],
    placement: "tray_main",
    source: "gemini"
  };

  // Mint chapathi with leaf_pile AND with lump draws chapatis (tinted herb_green)
  const pool = createResourcePool();
  for (const badRecipe of [leafRecipe, lumpRecipe]) {
    const lay = buildTrayLayout([{ dish: "Mint chapathi", count: 2, shapeRecipe: badRecipe }]);
    assert.equal(lay.bigArea.length, 1);
    assert.equal(lay.bigArea[0].kind, "chapati");
    assert.equal(lay.bigArea[0].recipe, null);
    assert.equal(lay.bigArea[0].visual.isBread, true);
    assert.equal(lay.bigArea[0].visual.tint, "herb_green");
    const grp = buildTraySceneGroup(lay, pool);
    assert.equal(grp.userData.foodEntries.length, 1);
    assert.equal(grp.userData.foodEntries[0].userData.recipeBaseShape, undefined, "must draw chapati mesh, never recipe_shape");
    assert.ok(countGroupTriangles(grp.userData.foodEntries[0]) > 0);
  }
  pool.dispose();

  // Prefixed breads & spellings
  const breadCases = [
    ["Pudina roti", "chapati", "herb_green"],
    ["Methi chapatti", "chapati", "methi_green"],
    ["Palak paratha", "plain_paratha", "spinach_green"],
    ["Pudina parotta", "plain_paratha", "herb_green"],
    ["Ragi dosa", "dosa", "ragi"],
    ["Butter dosa", "dosa", "butter"],
    ["Butter kulcha", "kulcha", "butter"],
    ["Butter phulka", "butter_chapati", undefined],
    ["Ragi poori", "puri", "ragi"],
    ["Methi thepla", "methi_paratha", undefined],
    ["Palak uttapam", "uttapam", "spinach_green"],
    ["Beetroot chapati", "chapati", "beetroot"],
    ["Mint naan", "naan", "herb_green"],
    ["Ragi bhatura", "bhatura", "ragi"]
  ];
  for (const [name, expectedKind, expectedTint] of breadCases) {
    const v = mapDishToVisual(name);
    assert.equal(v.kind, expectedKind, `${name} kind`);
    assert.equal(v.isBread, true, `${name} must be bread`);
    assert.equal(v.tint, expectedTint, `${name} tint`);
    assert.equal(resolveItemShapeRecipe({ shapeRecipe: lumpRecipe }, name, v), null, `${name} must ignore lump recipe`);
    assert.equal(resolveItemShapeRecipe({ shapeRecipe: leafRecipe }, name, v), null, `${name} must ignore leaf_pile recipe`);
  }

  // Sabzi, poriyal, salad, and rice names never turn into heaps
  const sideCases = [
    ["Beetroot sabzi", "beetroot"],
    ["Carrot poriyal", "mix_veg"],
    ["Beans poriyal", "beans"],
    ["Cabbage poriyal", "cabbage"],
    ["Sweet corn salad", "salad"],
    ["Mint rice", "rice"],
    ["Butter rice", "rice"],
    ["Mango rice", "rice"],
    ["Sambar sadam", "rice"],
    ["Raw banana poriyal", "mix_veg"]
  ];
  for (const [name, expectedKind] of sideCases) {
    const v = mapDishToVisual(name);
    assert.equal(v.kind, expectedKind, `${name} kind`);
    assert.equal(resolveItemShapeRecipe({ shapeRecipe: lumpRecipe }, name, v), null, `${name} must ignore lump`);
    assert.equal(resolveItemShapeRecipe({ shapeRecipe: leafRecipe }, name, v), null, `${name} must ignore leaf_pile`);
    assert.equal(resolveItemShapeRecipe({ shapeRecipe: grainsRecipe }, name, v), null, `${name} must ignore grains`);
  }

  // Packaged variant overrides still work
  for (const pkgName of ["Packet milk", "Whey shake", "Ice cream cone"]) {
    const v = mapDishToVisual(pkgName);
    const r = resolveItemShapeRecipe({ dish: pkgName }, pkgName, v);
    assert.ok(r && r.source === "table", `${pkgName} should keep packaged variant override`);
  }
});

test("follow-up: unknown food with late recipe changes alone without re-dropping other dishes", async () => {
  const { classifyMealUpdate, computeLayoutSignature } = await import("../src/tray/trayController.js");
  const { buildTrayEntryMesh, buildTraySceneGroup, createResourcePool } = await import("../src/tray/trayModel.js");

  const baseMeal = [
    { dish: "Chapati", count: 2 },
    { dish: "Yellow Dal", quantity: 1, unit: "katori" },
    { dish: "Custom Protein Cookie", count: 1, nutritionSource: "gemini-estimate" }
  ];
  const updatedMealBar = [
    { dish: "Chapati", count: 2 },
    { dish: "Yellow Dal", quantity: 1, unit: "katori" },
    {
      dish: "Custom Protein Cookie",
      count: 1,
      nutritionSource: "gemini-estimate",
      shapeRecipe: {
        baseShape: "bar",
        sizeCm: { width: 10, height: 1.8, depth: 3.8 },
        colors: ["#5A3A22"],
        surface: "smooth",
        toppings: [],
        placement: "tray_main",
        source: "gemini"
      }
    }
  ];

  const layBefore = buildTrayLayout(baseMeal);
  const layAfterBar = buildTrayLayout(updatedMealBar);
  assert.notEqual(computeLayoutSignature(layBefore), computeLayoutSignature(layAfterBar));
  assert.equal(classifyMealUpdate(layBefore, layAfterBar, "load"), "patch");

  // Verify patching replaces ONLY the unknown food mesh and preserves other object references
  const pool = createResourcePool();
  const group = buildTraySceneGroup(layBefore, pool);
  const chapatiBefore = group.userData.foodEntries.find((e) => e.userData.dish === "Chapati");
  const dalBefore = group.userData.foodEntries.find((e) => e.userData.dish === "Yellow Dal");
  const cookieBefore = group.userData.foodEntries.find((e) => e.userData.dish === "Custom Protein Cookie");
  assert.ok(chapatiBefore && dalBefore && cookieBefore);

  const cookieEntryAfter = layAfterBar.bigArea.find((b) => b.dish === "Custom Protein Cookie");
  const builtAfter = buildTrayEntryMesh("big", cookieEntryAfter, layAfterBar, pool);
  const cookieIdx = group.userData.foodEntries.indexOf(cookieBefore);
  group.remove(cookieBefore);
  group.add(builtAfter.mesh);
  group.userData.foodEntries[cookieIdx] = builtAfter.mesh;

  assert.equal(group.userData.foodEntries.find((e) => e.userData.dish === "Chapati"), chapatiBefore);
  assert.equal(group.userData.foodEntries.find((e) => e.userData.dish === "Yellow Dal"), dalBefore);
  assert.notEqual(group.userData.foodEntries[cookieIdx], cookieBefore);
  assert.equal(group.userData.foodEntries[cookieIdx].userData.recipeBaseShape, "bar");

  // Cross-area late recipe (moves unknown food to beside_tray bottle) still classifies as "patch"
  const updatedMealBottle = [
    { dish: "Chapati", count: 2 },
    { dish: "Yellow Dal", quantity: 1, unit: "katori" },
    {
      dish: "Custom Protein Cookie",
      count: 1,
      nutritionSource: "gemini-estimate",
      shapeRecipe: {
        baseShape: "bottle",
        sizeCm: { width: 6.4, height: 20, depth: 6.4 },
        colors: ["#2C6EAA"],
        surface: "glossy",
        toppings: [],
        placement: "beside_tray",
        source: "gemini"
      }
    }
  ];
  const layAfterBottle = buildTrayLayout(updatedMealBottle);
  assert.equal(layAfterBottle.besideTray.length, 1);
  assert.equal(classifyMealUpdate(layBefore, layAfterBottle, "load"), "patch");
  pool.dispose();
});

test("follow-up property test: 120 random mess plates (1 to 12+ dishes, with/without recipes) draw every dish once", async () => {
  const { Box3 } = await import("three");
  const { buildTraySceneGroup, createResourcePool, countGroupTriangles } = await import("../src/tray/trayModel.js");

  const dishPool = [
    "Chapati", "Mint chapathi", "Aloo Paratha", "Butter Naan", "Butter dosa", "Ragi dosa",
    "Steamed Rice", "Jeera Rice", "Veg Pulao", "Papad", "Fryums", "Idli", "Samosa",
    "Paneer Butter Masala", "Yellow Dal", "Dal Makhani", "Rajma", "Chole", "Sambar",
    "Beetroot sabzi", "Bhindi Masala", "Aloo Gobi", "Carrot poriyal", "Cabbage poriyal",
    "Curd", "Boondi Raita", "Boiled Egg", "Sweet corn salad", "Green Salad",
    "Mango Pickle", "Green Chutney", "Coconut Chutney", "Gulab Jamun", "Banana",
    "Tea", "Buttermilk", "Sweet Lassi", "Cold drink", "Parle-G", "Custom Mystery Bite"
  ];
  const randomRecipes = [
    { baseShape: "lump", sizeCm: { width: 7, height: 4, depth: 7 }, colors: ["#7A1238"], surface: "crumbly", toppings: [], source: "gemini" },
    { baseShape: "grains", sizeCm: { width: 11, height: 4, depth: 11 }, colors: ["#E8C236"], surface: "smooth", toppings: [], source: "gemini" },
    { baseShape: "leaf_pile", sizeCm: { width: 10, height: 4, depth: 10 }, colors: ["#3E7A28"], surface: "smooth", toppings: [], source: "gemini" },
    { baseShape: "liquid", sizeCm: { width: 6.5, height: 10, depth: 6.5 }, colors: ["#A0522D"], surface: "glossy", toppings: [], source: "gemini" },
    { baseShape: "bottle", sizeCm: { width: 6.4, height: 20, depth: 6.4 }, colors: ["#2B6CB0"], surface: "glossy", toppings: [], source: "gemini" }
  ];

  let seed = 1337;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  const plates = [];
  for (let i = 0; i < 116; i += 1) {
    const size = 1 + (i % 12);
    const plate = [];
    for (let j = 0; j < size; j += 1) {
      const dish = dishPool[Math.floor(rnd() * dishPool.length)];
      const withRecipe = rnd() < 0.45;
      plate.push({
        dish,
        count: 1 + Math.floor(rnd() * 3),
        ...(withRecipe ? { source: "gemini", shapeRecipe: randomRecipes[Math.floor(rnd() * randomRecipes.length)] } : {})
      });
    }
    plates.push({ name: `random-${i}-n${size}`, items: plate });
  }

  // Stress edge cases: 12 dry/big, 12 wet/wells, 12 drinks+bottles, and 15 items (>12)
  plates.push({
    name: "stress-12-big",
    items: [
      "Chapati", "Aloo Paratha", "Butter Naan", "Mint chapathi", "Jeera Rice", "Steamed Rice",
      "Veg Pulao", "Papad", "Fryums", "Idli", "Samosa", "Ragi dosa"
    ].map((dish) => ({ dish }))
  });
  plates.push({
    name: "stress-12-wet",
    items: [
      "Paneer Butter Masala", "Yellow Dal", "Dal Makhani", "Rajma", "Chole", "Sambar",
      "Beetroot sabzi", "Bhindi Masala", "Aloo Gobi", "Carrot poriyal", "Curd", "Mango Pickle"
    ].map((dish) => ({ dish }))
  });
  plates.push({
    name: "stress-12-drinks",
    items: [
      "Tea", "Buttermilk", "Sweet Lassi", "Milk", "Coffee", "Cold Coffee",
      "Cold drink", "Cold drink", "Lemonade", "Mango Shake", "Chapati", "Curd"
    ].map((dish) => ({ dish }))
  });
  plates.push({
    name: "stress-15-mixed",
    items: [
      "Chapati", "Jeera Rice", "Papad", "Fryums", "Paneer Butter Masala", "Yellow Dal",
      "Dal Makhani", "Beetroot sabzi", "Aloo Gobi", "Sweet corn salad", "Curd",
      "Mango Pickle", "Green Chutney", "Coconut Chutney", "Tea"
    ].map((dish) => ({ dish }))
  });

  const pool = createResourcePool();
  for (const plate of plates) {
    const layout = buildTrayLayout(plate.items);
    assert.equal(layout.overflow.length, 0, `${plate.name}: unexpected overflow ${JSON.stringify(layout.overflow)}`);
    assert.equal(layout.totalPlaced, plate.items.length, `${plate.name}: totalPlaced mismatch`);

    const slotSet = new Set();
    for (const w of layout.wells) {
      const k = `well:${w.wellIndex}:${w.subSlot}`;
      assert.equal(slotSet.has(k), false, `${plate.name}: duplicate slot ${k}`);
      slotSet.add(k);
    }
    for (const b of layout.bigArea) {
      const k = `big:${b.slot}`;
      assert.equal(slotSet.has(k), false, `${plate.name}: duplicate slot ${k}`);
      slotSet.add(k);
    }
    if (layout.glass) {
      slotSet.add("glass");
    }
    for (const b of layout.besideTray) {
      const k = `beside:${b.besideIndex}`;
      assert.equal(slotSet.has(k), false, `${plate.name}: duplicate slot ${k}`);
      slotSet.add(k);
    }
    assert.equal(slotSet.size, plate.items.length, `${plate.name}: unique slot count mismatch`);

    const group = buildTraySceneGroup(layout, pool);
    assert.equal(group.userData.foodEntries.length, plate.items.length, `${plate.name}: foodEntries mismatch`);

    const expectedNames = plate.items.map((x) => x.dish.toLowerCase()).sort();
    const drawnNames = group.userData.foodEntries.map((e) => e.userData.dish.toLowerCase()).sort();
    assert.deepEqual(drawnNames, expectedNames, `${plate.name}: drawn dishes must match input 1-to-1`);

    for (const entry of group.userData.foodEntries) {
      const entryTris = countGroupTriangles(entry);
      assert.ok(entryTris > 0, `${plate.name}: 0 triangles for ${entry.userData.dish}`);
      const box = new Box3().setFromObject(entry);
      assert.ok(
        Number.isFinite(box.min.x) && Number.isFinite(box.max.y) && Number.isFinite(box.max.z),
        `${plate.name}: non-finite Box3 for ${entry.userData.dish}`
      );
    }

    const totalTris = countGroupTriangles(group);
    assert.ok(totalTris > 0 && totalTris < 60000, `${plate.name}: exceeded 60k tris (${totalTris})`);
  }
  pool.dispose();
});

test("3D tray polish: Plate 1 (chickpeas/roti/rice/pakora) uses wells cleanly, no 4th big slot, multi-piece chickpeas heap", async () => {
  const { Box3 } = await import("three");
  const { buildTraySceneGroup, createResourcePool, countGroupTriangles } = await import("../src/tray/trayModel.js");

  const countInstancedPieces = (obj) => {
    let total = 0;
    obj.traverse((child) => {
      if (child.isInstancedMesh) {
        total += child.count;
      }
    });
    return total;
  };

  const badBallRecipe = {
    baseShape: "ball",
    sizeCm: { width: 4.5, height: 4.2, depth: 4.5 },
    colors: ["#E88A1A"],
    surface: "smooth",
    toppings: [],
    placement: "tray_main",
    source: "gemini"
  };

  const plate1 = [
    { dish: "Curd", unit: "katori", quantity: 1 },
    { dish: "Boiled chickpeas (120 g)", unit: "grams", quantity: 120, count: 120, shapeRecipe: badBallRecipe },
    { dish: "Rajma", unit: "katori", quantity: 1 },
    { dish: "Roti", unit: "pieces", quantity: 2, count: 2 },
    { dish: "Jeera rice", unit: "katori", quantity: 1.5 },
    { dish: "Dry sabzi", unit: "katori", quantity: 0.5 },
    { dish: "Pakora", unit: "pieces", quantity: 4, count: 4 }
  ];

  const layout1 = buildTrayLayout(plate1);
  assert.equal(layout1.overflow.length, 0);
  assert.equal(layout1.totalPlaced, 7);
  assert.equal(layout1.bigArea.length, 3, "Plate 1 should use 3 BIG slots (no 4th big slot)");
  assert.deepEqual(layout1.bigArea.map((b) => b.slot), ["left", "center", "right"]);
  assert.deepEqual(layout1.bigArea.map((b) => b.kind), ["chapati", "jeera_rice", "pakora"]);

  const chickpeasEntry = layout1.wells.find((w) => w.dish === "Boiled chickpeas (120 g)");
  assert.ok(chickpeasEntry, "Boiled chickpeas must land in a well");
  assert.equal(chickpeasEntry.kind, "chickpeas");
  assert.equal(chickpeasEntry.recipe, null, "Boiled chickpeas must ignore bad ball shapeRecipe");
  assert.equal(layout1.wells.find((w) => w.kind === "curd")?.wellIndex, 4);

  const pool = createResourcePool();
  const group1 = buildTraySceneGroup(layout1, pool);
  assert.equal(group1.userData.foodEntries.length, 7);
  const cpMesh = group1.userData.foodEntries.find((e) => e.userData.dish === "Boiled chickpeas (120 g)");
  assert.ok(cpMesh);
  assert.ok(countInstancedPieces(cpMesh) >= 35, `chickpeas should be a multi-piece heap, got ${countInstancedPieces(cpMesh)}`);
  const totalTris1 = countGroupTriangles(group1);
  assert.ok(totalTris1 > 0 && totalTris1 < 60000, `Plate 1 exceeded 60k tris: ${totalTris1}`);

  // Roti and Jeera rice keep full 3-slot sizes (not shrunk into tiny 4-slot corners)
  const rotiMesh = group1.userData.foodEntries.find((e) => e.userData.dish === "Roti");
  const riceMesh = group1.userData.foodEntries.find((e) => e.userData.dish === "Jeera rice");
  const rotiSize = new Box3().setFromObject(rotiMesh).getSize(new (await import("three")).Vector3());
  const riceSize = new Box3().setFromObject(riceMesh).getSize(new (await import("three")).Vector3());
  assert.ok(rotiSize.x > 0.9 && rotiSize.z > 0.9, `Roti unexpectedly tiny: ${rotiSize.x.toFixed(2)}x${rotiSize.z.toFixed(2)}`);
  assert.ok(riceSize.x > 0.9 && riceSize.z > 0.9, `Jeera rice unexpectedly tiny: ${riceSize.x.toFixed(2)}x${riceSize.z.toFixed(2)}`);

  // Adding a 4th well-fitting BIG item (Fryums) moves it into the 4th empty small well (well 3)
  const plate1PlusFryums = [...plate1, { dish: "Fryums", unit: "handful", quantity: 1 }];
  const layPlus = buildTrayLayout(plate1PlusFryums);
  assert.equal(layPlus.overflow.length, 0);
  assert.equal(layPlus.bigArea.length, 3, "Fryums should move to empty well 3 before opening a 4th BIG slot");
  assert.equal(layPlus.wells.find((w) => w.kind === "fryums")?.wellIndex, 3);
  assert.deepEqual(layPlus.bigArea.map((b) => b.kind), ["chapati", "jeera_rice", "pakora"]);
  pool.dispose();
});

test("3D tray polish: Plate 2 draws Sweet boondi as loose orange boondi heap in a well; Laddoo stays a ball", async () => {
  const { buildTraySceneGroup, createResourcePool, countGroupTriangles } = await import("../src/tray/trayModel.js");

  const countInstancedPieces = (obj) => {
    let total = 0;
    obj.traverse((child) => {
      if (child.isInstancedMesh) {
        total += child.count;
      }
    });
    return total;
  };

  const badBallRecipe = {
    baseShape: "ball",
    sizeCm: { width: 4.5, height: 4.2, depth: 4.5 },
    colors: ["#EE7B12"],
    surface: "smooth",
    toppings: [],
    placement: "tray_main",
    source: "gemini"
  };

  const plate2 = [
    { dish: "Roti", unit: "pieces", quantity: 2, count: 2 },
    { dish: "Steamed rice", unit: "katori", quantity: 1 },
    { dish: "Yellow dal", unit: "katori", quantity: 1 },
    { dish: "Curd", unit: "katori", quantity: 1 },
    { dish: "Sweet boondi 50 g", unit: "grams", quantity: 50, count: 50, shapeRecipe: badBallRecipe },
    { dish: "Rajma", unit: "katori", quantity: 1 },
    { dish: "Chicken curry", unit: "katori", quantity: 1 }
  ];

  const layout2 = buildTrayLayout(plate2);
  assert.equal(layout2.overflow.length, 0);
  assert.equal(layout2.totalPlaced, 7);
  assert.equal(layout2.bigArea.length, 2);
  assert.deepEqual(layout2.bigArea.map((b) => b.slot), ["left", "right"]);
  assert.equal(layout2.wells.length, 5);
  assert.equal(layout2.wells.find((w) => w.kind === "curd")?.wellIndex, 4);
  for (const w of layout2.wells) {
    assert.equal(w.subTotal, 1, `well ${w.wellIndex} should hold 1 item`);
  }

  const boondiEntry = layout2.wells.find((w) => w.dish === "Sweet boondi 50 g");
  assert.ok(boondiEntry, "Sweet boondi must be placed in a well");
  assert.equal(boondiEntry.kind, "boondi");
  assert.equal(boondiEntry.visual.variant, "sweet");
  assert.equal(boondiEntry.recipe, null, "Sweet boondi must ignore bad ball shapeRecipe");

  const pool = createResourcePool();
  const group2 = buildTraySceneGroup(layout2, pool);
  assert.equal(group2.userData.foodEntries.length, 7);
  const boondiMesh = group2.userData.foodEntries.find((e) => e.userData.dish === "Sweet boondi 50 g");
  assert.ok(boondiMesh);
  const boondiPieces = countInstancedPieces(boondiMesh);
  assert.ok(boondiPieces >= 35, `Sweet boondi should be loose multi-piece heap, got ${boondiPieces}`);

  // Confirm orange color on boondi instanced pearls
  let hasOrangePearl = false;
  boondiMesh.traverse((child) => {
    if (child.isInstancedMesh && child.material?.color) {
      const { r, g, b } = child.material.color;
      if (r > 0.7 && g > 0.25 && g < 0.75 && b < 0.25) {
        hasOrangePearl = true;
      }
    }
  });
  assert.equal(hasOrangePearl, true, "Sweet boondi pearls must be bright orange");
  assert.ok(countGroupTriangles(group2) < 60000);

  // Laddoo variants stay a ball; Boondi Raita stays raita in well 4
  for (const name of ["Laddoo", "Boondi Laddoo", "Besan Laddu", "Motichoor Ladoo"]) {
    assert.equal(mapDishToVisual(name).kind, "laddu", `${name} must stay laddu`);
  }
  const raitaLay = buildTrayLayout([{ dish: "Boondi Raita" }]);
  assert.equal(raitaLay.wells[0]?.kind, "raita");
  assert.equal(raitaLay.wells[0]?.wellIndex, 4);

  pool.dispose();
});

test("3D tray polish: Rule 1 (empty wells before 4th big slot), Rule 2 (85% fill for 4-6 big slots), and up-to-3 invariance", async () => {
  const { Box3, Vector3 } = await import("three");
  const { buildTraySceneGroup, createResourcePool, countGroupTriangles } = await import("../src/tray/trayModel.js");

  // Rule 1: 4 BIG items with free well -> well-fitting item moves to empty well; Roti & Jeera rice stay in BIG
  const movableLay = buildTrayLayout([
    { dish: "Roti", count: 2 },
    { dish: "Jeera rice" },
    { dish: "Pakora", count: 4 },
    { dish: "Fryums" },
    { dish: "Curd" },
    { dish: "Rajma" }
  ]);
  assert.equal(movableLay.bigArea.length, 3);
  assert.ok(movableLay.bigArea.some((b) => b.kind === "chapati"));
  assert.ok(movableLay.bigArea.some((b) => b.kind === "jeera_rice"));
  assert.ok(movableLay.wells.some((w) => w.kind === "fryums"));

  // Up-to-3 BIG invariance: 3 BIG items stay in BIG even when wells are empty
  const threeLay = buildTrayLayout([
    { dish: "Chapati", count: 2 },
    { dish: "Jeera rice" },
    { dish: "Fryums" },
    { dish: "Curd" },
    { dish: "Rajma" }
  ]);
  assert.equal(threeLay.bigArea.length, 3);
  assert.deepEqual(threeLay.bigArea.map((b) => b.kind), ["chapati", "jeera_rice", "fryums"]);

  // Rule 2: 4 items that must stay in BIG stay in BIG even with empty wells and fill ~85% of their slot
  const fourMustBig = buildTrayLayout([
    { dish: "Roti", count: 2 },
    { dish: "Aloo Paratha", count: 2 },
    { dish: "Jeera rice" },
    { dish: "Steamed rice" }
  ]);
  assert.equal(fourMustBig.bigArea.length, 4);
  assert.equal(fourMustBig.wells.length, 0);

  const computeExactWorldBounds = (root) => {
    root.updateMatrixWorld(true);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const pushWorld = (x, y, z, m) => {
      const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
      const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;
      if (wz < minZ) minZ = wz;
      if (wz > maxZ) maxZ = wz;
    };
    root.traverse((obj) => {
      if (!obj?.isMesh || !obj.geometry || obj.visible === false) return;
      const geo = obj.geometry;
      const mw = obj.matrixWorld.elements;
      if (obj.isInstancedMesh) {
        if (!geo.boundingBox) geo.computeBoundingBox();
        const bb = geo.boundingBox;
        if (!bb) return;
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
        const arr = obj.instanceMatrix.array;
        for (let i = 0; i < obj.count; i += 1) {
          const o = i * 16;
          for (let c = 0; c < 8; c += 1) {
            const [lx, ly, lz] = corners[c];
            pushWorld(
              arr[o] * lx + arr[o + 4] * ly + arr[o + 8] * lz + arr[o + 12],
              arr[o + 1] * lx + arr[o + 5] * ly + arr[o + 9] * lz + arr[o + 13],
              arr[o + 2] * lx + arr[o + 6] * ly + arr[o + 10] * lz + arr[o + 14],
              mw
            );
          }
        }
      } else {
        const pos = geo.attributes?.position;
        if (!pos) return;
        for (let i = 0; i < pos.count; i += 1) {
          pushWorld(pos.getX(i), pos.getY(i), pos.getZ(i), mw);
        }
      }
    });
    return { minX, maxX, minY, maxY, minZ, maxZ, sizeX: maxX - minX, sizeZ: maxZ - minZ };
  };

  const pool = createResourcePool();
  const assertSlotsFill85 = (layout, label) => {
    const group = buildTraySceneGroup(layout, pool);
    const total = layout.bigArea.length;
    for (const b of layout.bigArea) {
      const bounds = getBigSlotBounds(b.slot, total);
      const mesh = group.userData.foodEntries.find((e) => e.userData.slotId === `big:${b.slot}`);
      assert.ok(mesh, `${label}: missing mesh for big:${b.slot}`);
      const box = computeExactWorldBounds(mesh);
      const fracX = (box.sizeX * 0.5) / bounds.halfWidth;
      const fracZ = (box.sizeZ * 0.5) / bounds.halfDepth;
      const maxFrac = Math.max(fracX, fracZ);
      assert.ok(
        maxFrac >= 0.78 && maxFrac <= 0.90,
        `${label} ${b.dish} (${b.slot}/${total}) fill ratio out of range: maxFrac=${maxFrac.toFixed(3)} (x=${fracX.toFixed(3)}, z=${fracZ.toFixed(3)})`
      );
      assert.ok(box.minX >= bounds.cx - bounds.halfWidth - 0.01 && box.maxX <= bounds.cx + bounds.halfWidth + 0.01);
      assert.ok(box.minZ >= bounds.cz - bounds.halfDepth - 0.01 && box.maxZ <= bounds.cz + bounds.halfDepth + 0.01);
      assert.ok(Math.abs(box.minY - -0.34) < 0.05, `${label} ${b.dish} not grounded: minY=${box.minY.toFixed(3)}`);
    }
    assert.ok(countGroupTriangles(group) < 60000, `${label} exceeded 60k tris`);
  };

  assertSlotsFill85(fourMustBig, "fourMustBig");

  // 4 BIG items when all 5 wells are full (includes a small custom recipe snack)
  const fullWells = [
    { dish: "Curd" },
    { dish: "Rajma" },
    { dish: "Yellow dal" },
    { dish: "Chicken curry" },
    { dish: "Bhindi Masala" }
  ];
  const fourWithFullWells = buildTrayLayout([
    ...fullWells,
    { dish: "Roti", count: 2 },
    { dish: "Jeera rice" },
    { dish: "Pakora", count: 4 },
    {
      dish: "Mini Cookie Bite",
      count: 1,
      shapeRecipe: {
        baseShape: "round_biscuit",
        sizeCm: { width: 3.5, height: 0.7, depth: 3.5 },
        colors: ["#D6A25E"],
        surface: "crumbly",
        toppings: [],
        source: "gemini"
      }
    }
  ]);
  assert.equal(fourWithFullWells.bigArea.length, 4);
  assertSlotsFill85(fourWithFullWells, "fourWithFullWells");

  // 5 and 6 BIG items when all 5 wells are full
  const fiveBig = buildTrayLayout([
    ...fullWells,
    { dish: "Roti", count: 2 },
    { dish: "Jeera rice" },
    { dish: "Pakora", count: 4 },
    { dish: "Fryums" },
    { dish: "Papad", count: 1 }
  ]);
  assert.equal(fiveBig.bigArea.length, 5);
  assertSlotsFill85(fiveBig, "fiveBig");

  const sixBig = buildTrayLayout([
    ...fullWells,
    { dish: "Roti", count: 2 },
    { dish: "Jeera rice" },
    { dish: "Pakora", count: 4 },
    { dish: "Fryums" },
    { dish: "Papad", count: 1 },
    { dish: "Samosa", count: 2 }
  ]);
  assert.equal(sixBig.bigArea.length, 6);
  assertSlotsFill85(sixBig, "sixBig");

  pool.dispose();
});

test("3D tray polish: Rule 3 maps chickpeas, chana, sprouts, peanuts, corn, and boondi to multi-piece heaps in wells", async () => {
  const { buildTraySceneGroup, createResourcePool } = await import("../src/tray/trayModel.js");

  const countInstancedPieces = (obj) => {
    let total = 0;
    obj.traverse((child) => {
      if (child.isInstancedMesh) {
        total += child.count;
      }
    });
    return total;
  };

  const heapCases = [
    ["Boiled chickpeas", "chickpeas"],
    ["Chana", "chickpeas"],
    ["Boiled chana", "chickpeas"],
    ["Sukha chana", "chickpeas"],
    ["Sprouts", "sprouts"],
    ["Moong sprouts", "sprouts"],
    ["Roasted Peanuts", "peanuts"],
    ["Sweet corn", "corn"],
    ["Boiled corn", "corn"],
    ["Sweet boondi", "boondi"],
    ["Boondi", "boondi"]
  ];

  const pool = createResourcePool();
  for (const [dish, expectedKind] of heapCases) {
    const v = mapDishToVisual(dish);
    assert.equal(v.kind, expectedKind, `${dish} should map to ${expectedKind}`);
    assert.equal(v.isBigArea, false, `${dish} should prefer a well`);
    const lay = buildTrayLayout([{ dish, unit: "katori", quantity: 1 }]);
    assert.equal(lay.wells.length, 1, `${dish} should sit in a well when one is free`);
    assert.equal(lay.bigArea.length, 0, `${dish} should not sit in BIG when a well is free`);
    const grp = buildTraySceneGroup(lay, pool);
    const pieces = countInstancedPieces(grp.userData.foodEntries[0]);
    assert.ok(pieces >= 30, `${dish} should draw a heap of >= 30 pieces, got ${pieces}`);
  }
  pool.dispose();

  // Non-regressions
  assert.equal(mapDishToVisual("Sweet corn salad").kind, "salad");
  assert.equal(mapDishToVisual("Sweet corn soup").kind, "rasam");
  assert.equal(mapDishToVisual("Babycorn pasanda").kind, "unknown_curry");
  assert.equal(mapDishToVisual("Chole").kind, "chole");
  assert.equal(mapDishToVisual("Chhole").kind, "chole");
  assert.equal(mapDishToVisual("Chana masala").kind, "chole");
});
