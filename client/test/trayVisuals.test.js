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
    for (const dish of ["Idli", "Puri", "Samosa", "Medu Vada", "Boiled Egg"]) {
      for (const n of [1, 2, 3, 4, 5]) {
        const layout = buildTrayLayout([{ dish, count: n }]);
        const group = buildTraySceneGroup(layout, pool);
        assert.equal(group.userData.foodEntries.length, 1);
        assert.equal(
          group.userData.foodEntries[0].children.length,
          n,
          `expected ${n} 3D piece meshes for ${n}x ${dish}, got ${group.userData.foodEntries[0].children.length}`
        );
        const tris = countGroupTriangles(group);
        assert.ok(tris > 0 && tris < 60000, `${n}x ${dish} exceeded 60k tris: ${tris}`);
      }
    }
    // Boiled eggs with curd occupying well 4 still show all 5 eggs in a small round well
    const eggWithCurd = buildTrayLayout([{ dish: "Curd" }, { dish: "Boiled Egg", count: 5 }]);
    const eggGroup = buildTraySceneGroup(eggWithCurd, pool);
    const eggEntry = eggGroup.userData.foodEntries.find((e) => e.userData.dish === "Boiled Egg");
    assert.ok(eggEntry, "egg entry should exist alongside curd");
    assert.equal(eggEntry.children.length, 5, "all 5 eggs should render even in a small round well");
    pool.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});
