import assert from "node:assert/strict";
import test from "node:test";
import { Box3 } from "three";
import {
  BASE_SHAPES,
  HANDMADE_SHAPE_RECIPES,
  SURFACES,
  TOPPING_KINDS,
  getFallbackShapeRecipe
} from "../../data/foodShapeRecipes.js";
import {
  RECIPE_BASE_SHAPES,
  RECIPE_SURFACES,
  RECIPE_TOPPING_KINDS,
  buildRecipeFoodMesh,
  getSurfaceMaterialOptions,
  hashRecipeSeed
} from "../src/tray/recipeGeometry.js";
import { countGroupTriangles, createResourcePool } from "../src/tray/trayModel.js";

function withMockCanvas(fn) {
  const prevDoc = globalThis.document;
  const calls = [];
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    fillRect(...args) { calls.push(["fillRect", args]); },
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    beginPath() {},
    arc() {},
    fill() {},
    fillText(...args) { calls.push(["fillText", args]); },
    strokeText(...args) { calls.push(["strokeText", args]); },
    createRadialGradient() {
      return { addColorStop() {} };
    }
  };
  globalThis.document = {
    createElement() {
      return { width: 96, height: 96, getContext: () => ctx };
    }
  };
  try {
    return fn(calls);
  } finally {
    globalThis.document = prevDoc;
  }
}

test("recipeGeometry exports match exact data/foodShapeRecipes.js contract", () => {
  assert.deepEqual([...RECIPE_BASE_SHAPES], [...BASE_SHAPES]);
  assert.deepEqual([...RECIPE_SURFACES], [...SURFACES]);
  assert.deepEqual([...RECIPE_TOPPING_KINDS], [...TOPPING_KINDS]);
  assert.equal(BASE_SHAPES.length, 25);
  assert.equal(SURFACES.length, 5);
  assert.equal(TOPPING_KINDS.length, 7);
});

test("all 25 BASE_SHAPES build grounded, finite, bounded 3D meshes within triangle budget", () => {
  withMockCanvas(() => {
    const pool = createResourcePool();
    for (const baseShape of BASE_SHAPES) {
      const slotInfo =
        baseShape === "liquid"
          ? { area: "glass", radius: 0.46, yBase: 1.12 }
          : baseShape === "bottle" || baseShape === "can"
            ? { area: "beside_tray", radius: 0.5, yBase: -0.5 }
            : baseShape === "cup" || baseShape === "bowl"
              ? { area: "well", radius: 0.62, yBase: -0.44 }
              : { area: "big", halfWidth: 1.72, halfDepth: 0.86, yBase: -0.34 };

      const recipe = {
        baseShape,
        sizeCm: { width: 7, height: baseShape === "bottle" ? 20 : 4, depth: 7 },
        colors: ["#D6A25E", "#7C4D2B", "#F4EFE2"],
        surface: "smooth",
        toppings: []
      };

      const group = buildRecipeFoodMesh(pool, recipe, {
        count: 1,
        itemName: `test ${baseShape}`,
        slotInfo
      });

      assert.ok(group && group.children.length > 0, `empty mesh for ${baseShape}`);
      const box = new Box3().setFromObject(group);
      assert.ok(Number.isFinite(box.min.x) && Number.isFinite(box.max.y), `non-finite bounds for ${baseShape}`);

      if (slotInfo.area === "glass") {
        assert.ok(box.min.y >= slotInfo.yBase - 0.05, `${baseShape} fell below glass surface`);
      } else {
        assert.ok(
          Math.abs(box.min.y - slotInfo.yBase) < 0.06,
          `${baseShape} not grounded: minY=${box.min.y.toFixed(3)}, expected=${slotInfo.yBase}`
        );
      }

      if (slotInfo.area === "big") {
        assert.ok(Math.abs(box.min.x) <= slotInfo.halfWidth + 0.03, `${baseShape} clipped BIG left/right`);
        assert.ok(Math.abs(box.max.x) <= slotInfo.halfWidth + 0.03, `${baseShape} clipped BIG right`);
        assert.ok(Math.abs(box.min.z) <= slotInfo.halfDepth + 0.03, `${baseShape} clipped BIG front/back`);
        assert.ok(Math.abs(box.max.z) <= slotInfo.halfDepth + 0.03, `${baseShape} clipped BIG back`);
      } else if (slotInfo.area === "well" || slotInfo.area === "beside_tray") {
        const maxR = Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z));
        assert.ok(maxR <= slotInfo.radius + 0.03, `${baseShape} spilled radius: ${maxR.toFixed(3)} > ${slotInfo.radius}`);
      }

      const tris = countGroupTriangles(group);
      assert.ok(tris > 0 && tris < 6000, `${baseShape} triangle budget exceeded: ${tris}`);
    }
    pool.dispose();
  });
});

test("all 5 SURFACES have distinct physical material tuning and procedural noise without text", () => {
  const opts = SURFACES.map((s) => getSurfaceMaterialOptions(s));
  const roughnessSet = new Set(opts.map((o) => o.roughness));
  assert.equal(roughnessSet.size, 5, "all 5 surfaces should have distinct roughness values");

  const smooth = getSurfaceMaterialOptions("smooth");
  const crumbly = getSurfaceMaterialOptions("crumbly");
  const glossy = getSurfaceMaterialOptions("glossy");
  const fried = getSurfaceMaterialOptions("fried");
  const frosted = getSurfaceMaterialOptions("frosted");

  assert.ok(crumbly.roughness > smooth.roughness, "crumbly should be rougher than smooth");
  assert.ok(glossy.clearcoat > 0.7 && glossy.roughness < 0.2, "glossy should be slick and shiny");
  assert.ok(fried.noiseMode === "fried", "fried should use procedural fried noise");
  assert.ok(frosted.sheen > 0.4, "frosted should have soft sheen");
  assert.ok(crumbly.noiseMode === "crumbly", "crumbly should use procedural crumbly noise");

  withMockCanvas((calls) => {
    const pool = createResourcePool();
    for (const surface of SURFACES) {
      buildRecipeFoodMesh(
        pool,
        {
          baseShape: "round_biscuit",
          sizeCm: { width: 6, height: 1, depth: 6 },
          colors: ["#D6A25E"],
          surface,
          toppings: []
        },
        { count: 1, itemName: `surface-${surface}` }
      );
    }
    const textCalls = calls.filter(([name]) => name === "fillText" || name === "strokeText");
    assert.equal(textCalls.length, 0, "procedural surface textures must never draw text");
    pool.dispose();
  });
});

test("all 7 TOPPING_KINDS render cleanly and respect amount (light < medium < heavy) and color", () => {
  const pool = createResourcePool();
  for (const kind of TOPPING_KINDS) {
    const counts = {};
    for (const amount of ["light", "medium", "heavy"]) {
      const baseShape = kind === "cream_layer" ? "square_biscuit" : "round_biscuit";
      const g = buildRecipeFoodMesh(
        pool,
        {
          baseShape,
          sizeCm: { width: 6.5, height: 1.0, depth: 6.5 },
          colors: ["#D6A25E", "#C0883B"],
          surface: "crumbly",
          toppings: [{ kind, color: "#3A2010", amount }]
        },
        { count: 1, itemName: `${kind}-${amount}` }
      );
      let found = null;
      g.traverse((obj) => {
        if (obj.userData?.toppingKind === kind) found = obj;
      });
      assert.ok(found, `topping ${kind} (${amount}) missing from 3D group`);
      if (found.isInstancedMesh) {
        counts[amount] = found.count;
      } else if (found.isGroup) {
        counts[amount] = found.children.length;
      } else {
        counts[amount] = 1;
      }
    }
    if (kind !== "cream_layer") {
      assert.ok(
        counts.light < counts.medium && counts.medium < counts.heavy,
        `${kind} amount scaling broken: ${JSON.stringify(counts)}`
      );
    }
  }
  pool.dispose();
});

test("counts 1..5 render real piece counts; counts 6..8 render neat piles/stacks", () => {
  const pool = createResourcePool();

  // Flat stackable shape (round_biscuit)
  const biscuitRecipe = {
    baseShape: "round_biscuit",
    sizeCm: { width: 6.0, height: 0.8, depth: 6.0 },
    colors: ["#D6A25E"],
    surface: "crumbly",
    toppings: [{ kind: "holes", color: "#8F5E28", amount: "medium" }]
  };
  for (let n = 1; n <= 5; n += 1) {
    const g = buildRecipeFoodMesh(pool, biscuitRecipe, { count: n, itemName: "Marie" });
    assert.equal(g.userData.recipePieceCount, n, `expected exact ${n} biscuits`);
    assert.equal(g.userData.recipeIsPile, false);
  }
  for (const n of [6, 7, 8]) {
    const g = buildRecipeFoodMesh(pool, biscuitRecipe, { count: n, itemName: "Marie" });
    assert.equal(g.userData.recipeIsPile, true, `expected pile/stack for ${n} biscuits`);
    assert.ok(g.userData.recipePieceCount >= 6 && g.userData.recipePieceCount <= 7);
    const box = new Box3().setFromObject(g);
    const singleBox = new Box3().setFromObject(
      buildRecipeFoodMesh(pool, biscuitRecipe, { count: 1, itemName: "Marie" })
    );
    assert.ok(
      box.max.y - box.min.y > (singleBox.max.y - singleBox.min.y) * 2.5,
      `stack of ${n} biscuits should be noticeably taller than 1 biscuit`
    );
  }

  // Non-flat discrete shape (ball / momos)
  const ballRecipe = {
    baseShape: "ball",
    sizeCm: { width: 4.5, height: 3.5, depth: 4.5 },
    colors: ["#F2EAD9"],
    surface: "smooth",
    toppings: []
  };
  const pile8 = buildRecipeFoodMesh(pool, ballRecipe, { count: 8, itemName: "Dumpling" });
  assert.equal(pile8.userData.recipeIsPile, true);
  assert.equal(pile8.userData.recipePieceCount, 8);
  pool.dispose();
});

test("deterministic seeded output: same item name and recipe always produce identical seed and transforms", () => {
  const pool = createResourcePool();
  const recipe = {
    baseShape: "chips_pile",
    sizeCm: { width: 12, height: 4.5, depth: 12 },
    colors: ["#F2CF66", "#E5B23E"],
    surface: "fried",
    toppings: [{ kind: "herbs", color: "#B5532A", amount: "medium" }]
  };

  const s1 = hashRecipeSeed("Salted Chips", recipe);
  const s2 = hashRecipeSeed("salted chips", recipe);
  const s3 = hashRecipeSeed("Masala Chips", recipe);
  assert.equal(s1, s2);
  assert.notEqual(s1, s3);

  const g1 = buildRecipeFoodMesh(pool, recipe, { count: 1, itemName: "Salted Chips" });
  const g2 = buildRecipeFoodMesh(pool, recipe, { count: 1, itemName: "Salted Chips" });
  assert.equal(g1.userData.recipeSeed, g2.userData.recipeSeed);
  assert.equal(countGroupTriangles(g1), countGroupTriangles(g2));

  const dumpPositions = (root) => {
    const out = [];
    root.traverse((o) => {
      if (o.isMesh) {
        out.push([
          Number(o.position.x.toFixed(5)),
          Number(o.position.y.toFixed(5)),
          Number(o.position.z.toFixed(5)),
          Number(o.rotation.y.toFixed(5))
        ]);
      }
    });
    return out;
  };
  assert.deepEqual(dumpPositions(g1), dumpPositions(g2));
  pool.dispose();
});

test("plain packs (packet, bottle, can) use solid/banded colors only with zero text textures", () => {
  withMockCanvas((calls) => {
    const pool = createResourcePool();
    for (const baseShape of ["packet", "bottle", "can"]) {
      const g = buildRecipeFoodMesh(
        pool,
        {
          baseShape,
          sizeCm: { width: 7, height: baseShape === "packet" ? 13 : 19, depth: 5 },
          colors: ["#EBF0F2", "#3B78B5", "#C94136"],
          surface: "glossy",
          toppings: []
        },
        {
          count: 1,
          itemName: `BrandName ${baseShape}`,
          slotInfo: baseShape === "packet" ? { area: "big", halfWidth: 1.72, halfDepth: 0.86 } : { area: "beside_tray", radius: 0.5 }
        }
      );
      g.traverse((o) => {
        if (o.isMesh && o.material) {
          assert.equal(o.material.map, null, `${baseShape} must use plain solid/banded materials with no text texture`);
        }
      });
    }
    const textCalls = calls.filter(([name]) => name === "fillText" || name === "strokeText");
    assert.equal(textCalls.length, 0, "packs must never draw text");
    pool.dispose();
  });
});

test("all 29 HANDMADE_SHAPE_RECIPES build cleanly and stay well within triangle budget", () => {
  const entries = Object.values(HANDMADE_SHAPE_RECIPES);
  assert.equal(entries.length, 29);

  withMockCanvas(() => {
    const pool = createResourcePool();
    for (const entry of entries) {
      const r = entry.recipe;
      const slotInfo =
        r.placement === "glass"
          ? { area: "glass", radius: 0.46, yBase: 1.12 }
          : r.placement === "beside_tray"
            ? { area: "beside_tray", radius: 0.5, yBase: -0.5 }
            : r.placement === "tray_well"
              ? { area: "well", radius: 0.62, yBase: -0.44 }
              : { area: "big", halfWidth: 1.72, halfDepth: 0.86, yBase: -0.34 };
      const g = buildRecipeFoodMesh(pool, r, {
        count: r.baseShape.includes("biscuit") || r.baseShape === "cream_sandwich" ? 3 : 1,
        itemName: entry.label,
        slotInfo
      });
      const tris = countGroupTriangles(g);
      assert.ok(tris > 0 && tris < 6000, `${entry.id} exceeded triangle budget: ${tris}`);
    }
    pool.dispose();
  });
});

test("real size scaling stays proportional before clamping and fallback recipes are never dark brown curry", () => {
  const pool = createResourcePool();
  const small = buildRecipeFoodMesh(
    pool,
    { baseShape: "round_biscuit", sizeCm: { width: 4, height: 0.7, depth: 4 }, colors: ["#D6A25E"], surface: "crumbly", toppings: [] },
    { count: 1, itemName: "small", slotInfo: { area: "big", halfWidth: 1.72, halfDepth: 0.86 } }
  );
  const large = buildRecipeFoodMesh(
    pool,
    { baseShape: "round_biscuit", sizeCm: { width: 8, height: 0.9, depth: 8 }, colors: ["#D6A25E"], surface: "crumbly", toppings: [] },
    { count: 1, itemName: "large", slotInfo: { area: "big", halfWidth: 1.72, halfDepth: 0.86 } }
  );
  const sb = new Box3().setFromObject(small);
  const lb = new Box3().setFromObject(large);
  const smallW = sb.max.x - sb.min.x;
  const largeW = lb.max.x - lb.min.x;
  assert.ok(largeW > smallW * 1.7, `expected proportional scaling: ${largeW.toFixed(3)} vs ${smallW.toFixed(3)}`);

  for (const [name, cat] of [
    ["Mystery Biscuit", "biscuits"],
    ["Unknown Chips", "snacks"],
    ["FooBar Soda", "beverages"],
    ["Random Cake", "bakery"]
  ]) {
    const fb = getFallbackShapeRecipe(name, cat);
    assert.notEqual(fb.colors[0].toLowerCase(), "#7c5b43", `${name} must never fall back to brown curry`);
  }
  pool.dispose();
});
