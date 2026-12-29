import assert from "node:assert/strict";
import test from "node:test";
import { DRY_FOOD_KINDS, buildDryFoodMesh } from "../src/tray/foodModelsDry.js";
import { countGroupTriangles, createResourcePool } from "../src/tray/trayModel.js";

function makeRng(seed = 42) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function inspectGroupBounds(root) {
  root.updateMatrixWorld(true);
  let meshCount = 0;
  let totalVertices = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxR = 0;

  const pushPt = (x, y, z) => {
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), `non-finite vertex (${x}, ${y}, ${z})`);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    const r = Math.hypot(x, z);
    if (r > maxR) maxR = r;
  };

  const pushWorld = (x, y, z, m) => {
    pushPt(
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14]
    );
  };

  const walk = (obj) => {
    if (!obj || obj.visible === false) return;
    if (obj.isMesh && obj.geometry) {
      meshCount += 1;
      const geo = obj.geometry;
      const pos = geo.attributes?.position;
      assert.ok(pos && pos.count > 0, "mesh must have position vertices");
      const mw = obj.matrixWorld.elements;
      if (obj.isInstancedMesh) {
        assert.ok(obj.count > 0, "InstancedMesh must have count > 0");
        totalVertices += pos.count * obj.count;
        if (!geo.boundingBox) geo.computeBoundingBox();
        const bb = geo.boundingBox;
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
            const ix = arr[o] * lx + arr[o + 4] * ly + arr[o + 8] * lz + arr[o + 12];
            const iy = arr[o + 1] * lx + arr[o + 5] * ly + arr[o + 9] * lz + arr[o + 13];
            const iz = arr[o + 2] * lx + arr[o + 6] * ly + arr[o + 10] * lz + arr[o + 14];
            pushWorld(ix, iy, iz, mw);
          }
        }
      } else {
        totalVertices += pos.count;
        for (let i = 0; i < pos.count; i += 1) {
          pushWorld(pos.getX(i), pos.getY(i), pos.getZ(i), mw);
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
  return {
    meshCount,
    totalVertices,
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
    maxR,
    width: maxX - minX,
    height: maxY - minY,
    depth: maxZ - minZ
  };
}

const REQUIRED_KINDS = [
  // Flatbreads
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
  // Crisp sides
  "papad",
  "fried_papad",
  "fryums",
  // Rice & grains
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
  // South Indian & tawa
  "dosa",
  "masala_dosa",
  "uttapam",
  "idli",
  "vada",
  "vada_sambar",
  "chilla",
  // Snacks & dry mains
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
  // Eggs & dry meats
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
  // Dry sweets, fruits & salad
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

test("DRY_FOOD_KINDS is a frozen Set covering all required dry food kinds", () => {
  assert.ok(DRY_FOOD_KINDS instanceof Set);
  assert.equal(Object.isFrozen(DRY_FOOD_KINDS), true);
  for (const kind of REQUIRED_KINDS) {
    assert.equal(DRY_FOOD_KINDS.has(kind), true, `missing required kind: ${kind}`);
  }
});

test("buildDryFoodMesh returns null for non-dry or invalid visual kinds", () => {
  const pool = createResourcePool();
  const slot = { area: "big", halfWidth: 1.76, halfDepth: 0.9, yBase: -0.34 };
  assert.equal(buildDryFoodMesh(pool, null, 1, slot, makeRng(1)), null);
  assert.equal(buildDryFoodMesh(pool, undefined, 1, slot, makeRng(1)), null);
  assert.equal(buildDryFoodMesh(pool, { kind: "unknown_curry" }, 1, slot, makeRng(1)), null);
  assert.equal(buildDryFoodMesh(pool, { kind: "dal_tadka" }, 1, slot, makeRng(1)), null);
  assert.equal(buildDryFoodMesh(pool, { kind: "palak_paneer" }, 1, slot, makeRng(1)), null);
  pool.dispose();
});

test("every kind in DRY_FOOD_KINDS builds valid, grounded, in-bounds meshes for counts 1 and 3 in BIG & well slots (no DOM)", () => {
  const prevDoc = globalThis.document;
  delete globalThis.document;

  const pool = createResourcePool();
  const bigFullSlot = { area: "big", halfWidth: 1.82, halfDepth: 0.96, hasCompanion: false, yBase: -0.34 };
  const bigSplitSlot = { area: "big", halfWidth: 0.9, halfDepth: 0.94, hasCompanion: true, yBase: -0.34 };
  const roundWellSlot = { area: "well", radius: 0.62, yBase: -0.44 };

  try {
    for (const kind of DRY_FOOD_KINDS) {
      for (const count of [1, 3]) {
        // 1. BIG full compartment
        const bigGroup = buildDryFoodMesh(pool, { kind }, count, bigFullSlot, makeRng(100 + count));
        assert.ok(bigGroup && bigGroup.isGroup, `expected THREE.Group for ${kind} (count=${count})`);
        const bb = inspectGroupBounds(bigGroup);
        assert.ok(bb.meshCount >= 1, `${kind} (count=${count}) produced 0 meshes`);
        assert.ok(bb.width > 0.05 && bb.height > 0.01 && bb.depth > 0.05, `${kind} degenerate bounds`);
        assert.ok(
          bb.minY >= bigFullSlot.yBase - 0.03 && bb.minY <= bigFullSlot.yBase + 0.03,
          `${kind} (count=${count}) not grounded on yBase=${bigFullSlot.yBase}: minY=${bb.minY.toFixed(4)}`
        );
        assert.ok(
          bb.minX >= -bigFullSlot.halfWidth - 0.01 && bb.maxX <= bigFullSlot.halfWidth + 0.01,
          `${kind} (count=${count}) spilled BIG X bounds: [${bb.minX.toFixed(3)}, ${bb.maxX.toFixed(3)}]`
        );
        assert.ok(
          bb.minZ >= -bigFullSlot.halfDepth - 0.01 && bb.maxZ <= bigFullSlot.halfDepth + 0.01,
          `${kind} (count=${count}) spilled BIG Z bounds: [${bb.minZ.toFixed(3)}, ${bb.maxZ.toFixed(3)}]`
        );
        const tris = countGroupTriangles(bigGroup);
        assert.ok(tris > 0 && tris < 15000, `${kind} (count=${count}) excessive triangles: ${tris}`);

        // 2. BIG split (with companion)
        const splitGroup = buildDryFoodMesh(pool, { kind }, count, bigSplitSlot, makeRng(200 + count));
        const sb = inspectGroupBounds(splitGroup);
        assert.ok(sb.meshCount >= 1);
        assert.ok(
          sb.minY >= bigSplitSlot.yBase - 0.03 && sb.minY <= bigSplitSlot.yBase + 0.03,
          `${kind} split not grounded: minY=${sb.minY.toFixed(4)}`
        );
        assert.ok(
          sb.minX >= -bigSplitSlot.halfWidth - 0.01 && sb.maxX <= bigSplitSlot.halfWidth + 0.01,
          `${kind} split spilled X: [${sb.minX.toFixed(3)}, ${sb.maxX.toFixed(3)}]`
        );
        assert.ok(
          sb.minZ >= -bigSplitSlot.halfDepth - 0.01 && sb.maxZ <= bigSplitSlot.halfDepth + 0.01,
          `${kind} split spilled Z: [${sb.minZ.toFixed(3)}, ${sb.maxZ.toFixed(3)}]`
        );

        // 3. Round well
        const wellGroup = buildDryFoodMesh(pool, { kind }, count, roundWellSlot, makeRng(300 + count));
        const wb = inspectGroupBounds(wellGroup);
        assert.ok(wb.meshCount >= 1);
        assert.ok(
          wb.minY >= roundWellSlot.yBase - 0.03 && wb.minY <= roundWellSlot.yBase + 0.03,
          `${kind} well not grounded: minY=${wb.minY.toFixed(4)}`
        );
        assert.ok(
          wb.maxR <= roundWellSlot.radius + 0.01,
          `${kind} spilled round well radius=${roundWellSlot.radius}: maxR=${wb.maxR.toFixed(3)}`
        );
      }
    }

    // Also test count=5 for counted items
    for (const kind of ["chapati", "puri", "idli", "vada", "samosa", "boiled_egg", "gulab_jamun", "barfi"]) {
      const g5 = buildDryFoodMesh(pool, { kind }, 5, bigFullSlot, makeRng(505));
      const b5 = inspectGroupBounds(g5);
      assert.ok(b5.meshCount >= 5, `expected >= 5 meshes for 5x ${kind}, got ${b5.meshCount}`);
      assert.ok(b5.minY >= bigFullSlot.yBase - 0.03 && b5.minY <= bigFullSlot.yBase + 0.03);
      assert.ok(b5.minX >= -bigFullSlot.halfWidth - 0.01 && b5.maxX <= bigFullSlot.halfWidth + 0.01);
      assert.ok(b5.minZ >= -bigFullSlot.halfDepth - 0.01 && b5.maxZ <= bigFullSlot.halfDepth + 0.01);
    }

    pool.dispose();
  } finally {
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test("visual variants & culinary distinctions: triangle paratha, papad vs fryums, masala dosa, vada sambar, and mocked-DOM CanvasTextures", () => {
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

  const pool = createResourcePool();
  const slot = { area: "big", halfWidth: 1.76, halfDepth: 0.9, yBase: -0.34 };

  try {
    // Folded triangle paratha vs round paratha
    const roundParatha = buildDryFoodMesh(pool, { kind: "plain_paratha" }, 2, slot, makeRng(11));
    const triParatha = buildDryFoodMesh(pool, { kind: "plain_paratha", variant: "triangle" }, 2, slot, makeRng(11));
    const rb = inspectGroupBounds(roundParatha);
    const tb = inspectGroupBounds(triParatha);
    assert.notEqual(rb.totalVertices, tb.totalVertices, "triangle paratha must use distinct folded triangle geometry");
    assert.ok(tb.minY >= slot.yBase - 0.03 && tb.minY <= slot.yBase + 0.03);

    // Whole papad vs wavy fried_papad vs cluster of small fryums
    const papad = buildDryFoodMesh(pool, { kind: "papad" }, 1, slot, makeRng(21));
    const friedPapad = buildDryFoodMesh(pool, { kind: "fried_papad" }, 1, slot, makeRng(21));
    const fryums = buildDryFoodMesh(pool, { kind: "fryums" }, 1, slot, makeRng(21));
    const pb = inspectGroupBounds(papad);
    const fpb = inspectGroupBounds(friedPapad);
    const frb = inspectGroupBounds(fryums);
    assert.equal(pb.meshCount, 1, "single papad should be 1 whole crisp disc");
    assert.ok(fpb.height > pb.height, "fried_papad should have deeper crisp wave than roasted papad");
    assert.ok(frb.meshCount >= 10, `fryums should be a cluster of many small curled pieces, got ${frb.meshCount}`);

    // Plain dosa vs masala dosa (visible aloo masala at ends)
    const plainDosa = buildDryFoodMesh(pool, { kind: "dosa" }, 1, slot, makeRng(31));
    const masalaDosa = buildDryFoodMesh(pool, { kind: "masala_dosa" }, 1, slot, makeRng(31));
    assert.ok(
      inspectGroupBounds(masalaDosa).meshCount > inspectGroupBounds(plainDosa).meshCount,
      "masala_dosa should include visible masala filling meshes"
    );

    // Vada vs vada_sambar
    const vada = buildDryFoodMesh(pool, { kind: "vada" }, 2, slot, makeRng(41));
    const vadaSambar = buildDryFoodMesh(pool, { kind: "vada_sambar" }, 2, { area: "well", radius: 0.62, yBase: -0.44 }, makeRng(41));
    assert.ok(
      inspectGroupBounds(vadaSambar).meshCount > inspectGroupBounds(vada).meshCount,
      "vada_sambar should include sambar pool and garnish in addition to vada"
    );

    // Exercise every textured kind under mocked DOM (exact noopCtx from trayVisuals.test.js)
    for (const kind of DRY_FOOD_KINDS) {
      const g = buildDryFoodMesh(pool, { kind }, 2, slot, makeRng(77));
      const b = inspectGroupBounds(g);
      assert.ok(b.meshCount >= 1 && b.minY >= slot.yBase - 0.03);
    }

    // Pool disposes every geometry, material, and CanvasTexture cleanly with zero errors
    pool.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test("boiled_egg renders real-sized peeled ovoids with whole/halved mix and velvety yolk", () => {
  const prevDoc = globalThis.document;
  delete globalThis.document;
  const pool = createResourcePool();
  const largeWell = { area: "well", radius: 0.72, yBase: -0.42 };
  const smallWell = { area: "well", radius: 0.52, yBase: -0.42 };

  try {
    // 1 egg: real-sized halved peeled egg (cup + cut face + yolk collar + domed yolk)
    const egg1 = buildDryFoodMesh(pool, { kind: "boiled_egg" }, 1, largeWell, makeRng(17));
    const b1 = inspectGroupBounds(egg1);
    const inner1 = egg1.children[0];
    assert.equal(inner1.children.length, 1);
    assert.equal(inner1.children[0].isGroup, true, "single boiled egg should be a halved peeled egg group");
    assert.ok(inner1.children[0].children.length >= 4, "halved egg should include cup, cut face, collar, and yolk dome");
    assert.ok(b1.width >= 0.55 || b1.depth >= 0.55, `boiled egg too small: ${b1.width.toFixed(3)} x ${b1.depth.toFixed(3)}`);
    assert.ok(b1.height >= 0.25, `halved boiled egg looks too flat like a fried egg: h=${b1.height.toFixed(3)}`);

    // 2 eggs: 1 halved + 1 whole peeled egg nestled in large well
    const egg2 = buildDryFoodMesh(pool, { kind: "boiled_egg" }, 2, largeWell, makeRng(17));
    const inner2 = egg2.children[0];
    assert.equal(inner2.children.length, 2);
    assert.equal(inner2.children[0].isGroup, true, "first egg should be halved");
    assert.equal(inner2.children[1].isMesh, true, "second egg should be whole peeled ovoid");

    // 5 eggs: 2 halved + 3 whole, grounded & strictly inside small and large wells
    for (const slot of [largeWell, smallWell]) {
      const egg5 = buildDryFoodMesh(pool, { kind: "boiled_egg" }, 5, slot, makeRng(17));
      const b5 = inspectGroupBounds(egg5);
      const inner5 = egg5.children[0];
      assert.equal(inner5.children.length, 5);
      const halvedCount = inner5.children.filter((c) => c.isGroup).length;
      const wholeCount = inner5.children.filter((c) => c.isMesh).length;
      assert.equal(halvedCount, 2);
      assert.equal(wholeCount, 3);
      assert.ok(b5.maxR <= slot.radius + 0.01);
      assert.ok(b5.minY >= slot.yBase - 0.03 && b5.minY <= slot.yBase + 0.03);
    }

    pool.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});
