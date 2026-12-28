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
  UNKNOWN_CURRY_VISUAL,
  WELLS,
  buildTrayAriaLabel,
  buildTrayLayout,
  mapDishToVisual
} from "../src/tray/dishMapper.js";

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
  assert.ok(rows.length >= 150, `expected >= 150 dishes, found ${rows.length}`);

  const unmapped = [];
  for (const row of rows) {
    const v = mapDishToVisual(row.dish);
    assert.equal(typeof v.kind, "string", `missing kind for ${row.dish}`);
    assert.equal(typeof v.color, "number", `missing color for ${row.dish}`);
    if (v.kind === "unknown_curry") {
      unmapped.push(row.dish);
    }
    for (const alias of row.otherNames) {
      const av = mapDishToVisual(alias);
      assert.equal(typeof av.kind, "string");
      assert.equal(typeof av.color, "number");
      if (av.kind === "unknown_curry") {
        unmapped.push(`${row.dish} (alias: ${alias})`);
      }
    }
  }

  assert.deepEqual(unmapped, [], `unmapped dishes in data/dishes.csv: ${unmapped.join(", ")}`);
});

test("unknown dishes fall back to plain curry in neutral brown", () => {
  for (const mystery of ["Quantum Space Goo", "Xyzzy Platter", "", null, undefined]) {
    const v = mapDishToVisual(mystery);
    assert.equal(v.kind, "unknown_curry");
    assert.equal(v.color, UNKNOWN_CURRY_VISUAL.color);
    assert.equal(v.isDrink, false);
    assert.equal(v.isBread, false);
    assert.equal(v.isSmallCondiment, false);
  }
});

test("all newly added foods from the brief map accurately", () => {
  assert.equal(mapDishToVisual("Idli").kind, "idli");
  assert.equal(mapDishToVisual("Puri").kind, "puri");
  assert.equal(mapDishToVisual("Aloo Paratha").kind, "paratha");
  assert.equal(mapDishToVisual("Masala Dosa").kind, "dosa");
  assert.equal(mapDishToVisual("Samosa").kind, "samosa");
  assert.equal(mapDishToVisual("Medu Vada").kind, "vada");
  assert.equal(mapDishToVisual("Banana").kind, "banana");
  assert.equal(mapDishToVisual("Apple").kind, "fruit");
  assert.equal(mapDishToVisual("Gulab Jamun").kind, "gulab_jamun");
  assert.equal(mapDishToVisual("Rasgulla").kind, "rasgulla");
  assert.equal(mapDishToVisual("Jalebi").kind, "jalebi");
  assert.equal(mapDishToVisual("Green Salad").kind, "salad");
  assert.equal(mapDishToVisual("Coconut Chutney").isSmallCondiment, true);
  assert.equal(mapDishToVisual("Green Chutney").isSmallCondiment, true);
  assert.equal(mapDishToVisual("Mango Pickle").isSmallCondiment, true);
  assert.equal(mapDishToVisual("Veg Pulao").kind, "pulao");
  assert.equal(mapDishToVisual("Veg Biryani").kind, "biryani");
  assert.equal(mapDishToVisual("Upma").kind, "upma");
  assert.equal(mapDishToVisual("Bread Slice").kind, "bread");
  assert.equal(mapDishToVisual("Butter Toast").kind, "bread_toast");

  for (const drink of ["Tea", "Chai", "Milk", "Sweet Lassi", "Buttermilk", "Coffee", "Cold Coffee", "Nimbu Pani", "Banana Shake", "Mango Shake"]) {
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

  // Big curry (Paneer, priority 60) in well 0 before Dal (48) before Pickle (4)
  assert.equal(layout.wells[0].wellIndex, 0);
  assert.equal(layout.wells[0].kind, "paneer");
  assert.equal(layout.wells[0].suggested, true);
  assert.equal(layout.wells[1].wellIndex, 1);
  assert.equal(layout.wells[1].kind, "dal");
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

test("buildTrayLayout overflows extra dishes gracefully without crashing or duplicating wells", () => {
  const layout = buildTrayLayout([
    { dish: "Paneer Butter Masala" },
    { dish: "Yellow Dal" },
    { dish: "Mix Veg" },
    { dish: "Aloo Gobi" },
    { dish: "Green Salad" },
    { dish: "Mango Pickle" },
    { dish: "Curd" },
    { dish: "Chapati", count: 3 },
    { dish: "Paratha", count: 2 },
    { dish: "Tea" },
    { dish: "Milk" }
  ]);

  assert.equal(layout.wells.length, 5);
  const used = new Set(layout.wells.map((w) => w.wellIndex));
  assert.equal(used.size, 5);
  assert.ok(layout.glass);
  // 2 extra well items + 1 extra bread + 1 extra drink = 4 overflow items
  assert.equal(layout.overflow.length, 4);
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

test("3D tray camera framing puts steel tray at ~306px width at 342x234 with shadow & glass unclipped", async () => {
  const { PerspectiveCamera, Vector3 } = await import("three");
  const { TRAY_DEFAULT_RY, computeTrayCameraParams } = await import("../src/tray/trayModel.js");

  const projectBounds = (w, h, hasGlass) => {
    const camParams = computeTrayCameraParams(w, h, { hasGlass });
    const cam = new PerspectiveCamera(camParams.fov, camParams.aspect, 0.1, 100);
    cam.position.set(...camParams.position);
    cam.lookAt(...camParams.target);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();

    const cosR = Math.cos(TRAY_DEFAULT_RY);
    const sinR = Math.sin(TRAY_DEFAULT_RY);
    const rotateY = (x, y, z) =>
      new Vector3(x * cosR + z * sinR, y, -x * sinR + z * cosR);

    const trayCorners = [];
    for (const x of [-3.41, 3.41]) {
      for (const z of [-2.31, 2.31]) {
        for (const y of [-0.46, 0.2]) {
          trayCorners.push(rotateY(x, y, z));
        }
      }
    }

    const toPx = (v) => {
      const p = v.clone().project(cam);
      return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
    };

    const trayPx = trayCorners.map(toPx);
    const minX = Math.min(...trayPx.map((p) => p.x));
    const maxX = Math.max(...trayPx.map((p) => p.x));
    const minY = Math.min(...trayPx.map((p) => p.y));
    const maxY = Math.max(...trayPx.map((p) => p.y));

    let glassMaxX = maxX;
    let glassMinY = minY;
    let glassMaxY = maxY;
    if (hasGlass) {
      const [gx, gz] = GLASS_POS;
      const glassPts = [];
      for (const dx of [-0.56, 0.56]) {
        for (const dz of [-0.56, 0.56]) {
          for (const y of [-0.5, 0.9]) {
            glassPts.push(rotateY(gx + dx, y, gz + dz));
          }
        }
      }
      const gPx = glassPts.map(toPx);
      glassMaxX = Math.max(...gPx.map((p) => p.x));
      glassMinY = Math.min(...gPx.map((p) => p.y));
      glassMaxY = Math.max(...gPx.map((p) => p.y));
    }

    return {
      width: maxX - minX,
      minX,
      maxX,
      minY,
      maxY,
      glassMaxX,
      glassMinY,
      glassMaxY
    };
  };

  const main = projectBounds(342, 234, false);
  console.log(`  [tray framing] Main 342x234: width=${main.width.toFixed(1)}px, x=[${main.minX.toFixed(1)}, ${main.maxX.toFixed(1)}], y=[${main.minY.toFixed(1)}, ${main.maxY.toFixed(1)}]`);
  assert.ok(main.width >= 294 && main.width <= 318, `expected tray width ~306px, got ${main.width.toFixed(1)}px`);
  assert.ok(main.minX >= 8 && main.maxX <= 334, `tray horizontal margin too tight: [${main.minX}, ${main.maxX}]`);
  assert.ok(main.minY >= 6 && main.maxY <= 228, `tray vertical margin too tight: [${main.minY}, ${main.maxY}]`);

  const withGlass = projectBounds(342, 234, true);
  console.log(`  [tray framing] With glass 342x234: trayW=${withGlass.width.toFixed(1)}px, x=[${withGlass.minX.toFixed(1)}, ${withGlass.glassMaxX.toFixed(1)}], y=[${Math.min(withGlass.minY, withGlass.glassMinY).toFixed(1)}, ${Math.max(withGlass.maxY, withGlass.glassMaxY).toFixed(1)}]`);
  assert.ok(withGlass.minX >= 4 && withGlass.glassMaxX <= 338, `glass or tray clipped horizontally: [${withGlass.minX}, ${withGlass.glassMaxX}]`);
  assert.ok(withGlass.minY >= 4 && withGlass.glassMinY >= 4 && withGlass.maxY <= 230 && withGlass.glassMaxY <= 230, "glass or tray clipped vertically");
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
});
