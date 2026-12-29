/**
 * Pure visual mapping, well layout, and accessibility helpers for the 3D steel mess tray.
 * Safe to import in Node tests (no DOM, WebGL, or three.js imports).
 */

import { matchDish } from "../../../data/dishMatch.js";
import {
  derivePlacement,
  findHandmadeShapeRecipe,
  getFallbackShapeRecipe,
  isWetBowlDishName,
  validateShapeRecipe
} from "../../../data/foodShapeRecipes.js";

export const WELLS = [
  [-2.35, -1.28, 0.62], // 0: top-left (main curry)
  [-0.86, -1.28, 0.62], // 1: top-second (dal / second curry)
  [0.72, -1.28, 0.62],  // 2: top-third (sabzi / third item)
  [2.3, -1.28, 0.62],   // 3: top-fourth (extra / condiment / sweet / salad)
  [-2.2, 0.52, 0.86]    // 4: bottom-left large round well (curd / raita / eggs)
];

// [centerX, centerZ, width, depth]
export const BIG = [1.02, 0.62, 3.75, 2.0];

// Steel glass center beside the tray (on the right, resting on floor plane y = -0.5)
export const GLASS_POS = [4.18, 0.42];

// Default standing position for bottles/cans beside the tray when glass is present
export const BESIDE_TRAY_POS = Object.freeze([4.22, -1.08]);

/**
 * Computes a clean, non-clipping floor position ([x, z] at y = -0.5) for a
 * packaged bottle or can beside the steel tray and optional steel glass.
 */
export function getBesideTrayPosition(slotIndex = 0, hasGlass = false) {
  if (!hasGlass && slotIndex === 0) {
    return [GLASS_POS[0], GLASS_POS[1]];
  }
  if (hasGlass) {
    return slotIndex === 0 ? [4.22, -1.08] : [4.22, 1.72];
  }
  return slotIndex === 1 ? [4.22, -1.08] : [4.22, 1.72];
}

export const MAX_BREAD_COUNT = 5;
export const MAX_EGG_COUNT = 5;
export const MAX_SMALL_PIECE_COUNT = 5;
export const MAX_COUNTED_PIECE_COUNT = 5;

const BIG_AREA_COUNTED_KINDS = new Set([
  "idli",
  "samosa",
  "vada",
  "kachori",
  "pakora",
  "bread_pakora",
  "cutlet",
  "bonda",
  "vada_pav",
  "puff",
  "momos",
  "dhokla",
  "papad",
  "fried_papad"
]);

const RICE_AND_MAIN_BIG_KINDS = new Set([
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
  "maggi",
  "chowmein",
  "pasta",
  "dosa",
  "masala_dosa",
  "uttapam",
  "chilla",
  "idli",
  "pav_bhaji",
  "misal_pav",
  "chole_bhature",
  "burger",
  "roll"
]);

const WELL_FITTING_BIG_KINDS = new Set([
  "chickpeas",
  "sprouts",
  "boondi",
  "peanuts",
  "corn",
  "fryums",
  "papad",
  "fried_papad",
  "pakora",
  "vada",
  "bonda",
  "cutlet",
  "samosa",
  "kachori",
  "bread_pakora",
  "puff",
  "momos",
  "dhokla",
  "fries",
  "bhel",
  "gulab_jamun",
  "rasgulla",
  "jalebi",
  "laddu",
  "barfi"
]);

const WELL_FITTING_RECIPE_SHAPES = new Set([
  "ball",
  "cube",
  "lump",
  "chips_pile",
  "leaf_pile",
  "round_biscuit",
  "square_biscuit",
  "cream_sandwich",
  "stick",
  "ring",
  "bar"
]);

function canMoveBigItemToWell(entry) {
  if (!entry?.visual) return false;
  if (entry.visual.isBread || RICE_AND_MAIN_BIG_KINDS.has(entry.visual.kind)) {
    return false;
  }
  return Boolean(
    WELL_FITTING_BIG_KINDS.has(entry.visual.kind) ||
      entry.visual.isDrySide ||
      entry.visual.isSweet ||
      entry.visual.isSalad ||
      entry.visual.isSmallCondiment ||
      (entry.recipe && WELL_FITTING_RECIPE_SHAPES.has(entry.recipe.baseShape))
  );
}

const COUNTABLE_WELL_KINDS = new Set([
  "boiled_egg",
  "gulab_jamun",
  "rasgulla",
  "laddu",
  "barfi",
  "jalebi",
  "banana",
  "apple",
  "whole_fruit",
  "vada_sambar"
]);

/**
 * Pure deterministic layout offsets for 1-5 counted pieces inside the BIG compartment
 * (or half-width / third-width slot when paired with companion BIG-area items).
 * Coordinates are [dx, dz, rotY] relative to the slot center.
 */
export function getBigCountedOffsets(count, hasCompanion = false, slotCount = hasCompanion ? 2 : 1) {
  const n = Math.min(MAX_COUNTED_PIECE_COUNT, Math.max(1, Math.round(Number(count) || 1)));
  const sx = slotCount >= 3 ? 0.34 : hasCompanion ? 0.52 : 1;
  const sz = slotCount >= 3 ? 0.82 : hasCompanion ? 0.88 : 1;
  let base;
  if (n === 1) {
    base = [[0, 0, 0.35]];
  } else if (n === 2) {
    base = [
      [-0.64, 0.05, 0.35],
      [0.64, -0.05, 2.2]
    ];
  } else if (n === 3) {
    base = [
      [-0.92, 0.16, 0.25],
      [0.02, -0.22, 2.1],
      [0.92, 0.16, 1.05]
    ];
  } else if (n === 4) {
    base = [
      [-0.68, -0.34, 0.3],
      [0.68, -0.32, 2.2],
      [-0.66, 0.34, 1.15],
      [0.66, 0.34, 2.9]
    ];
  } else {
    // Clean quincunx (dice-5) layout so all 5 pieces read clearly without overlap
    base = [
      [-1.08, -0.32, 0.3],
      [1.08, -0.32, 1.05],
      [0, 0, 2.1],
      [-1.08, 0.34, 2.8],
      [1.08, 0.34, 0.55]
    ];
  }
  return base.map(([dx, dz, ry]) => [
    Number((dx * sx).toFixed(4)),
    Number((dz * sz).toFixed(4)),
    ry
  ]);
}

/**
 * Pure bounds for a BIG compartment slot ("full", "left", "center", "right",
 * or 2x2 / 3x2 grid slots when 4-6 dry items share BIG).
 * Strictly fits inside BIG = [1.02, 0.62, 3.75, 2.0] with safe steel-wall margin.
 */
export function getBigSlotBounds(slot = "full", totalSlots = 1) {
  if (totalSlots >= 5) {
    const isBottom = String(slot).startsWith("bottom");
    const isCenter = String(slot).includes("center");
    const isRight = String(slot).includes("right");
    const hw = isCenter ? 0.52 : 0.55;
    const cx = isRight ? BIG[0] + 1.18 : isCenter ? BIG[0] : BIG[0] - 1.18;
    const cz = isBottom ? BIG[1] + 0.45 : BIG[1] - 0.45;
    return { cx, cz, halfWidth: hw, halfDepth: 0.42 };
  }
  if (totalSlots === 4) {
    const isBottom = String(slot).startsWith("bottom");
    const isRight = String(slot).includes("right");
    const cx = isRight ? BIG[0] + 0.88 : BIG[0] - 0.88;
    const cz = isBottom ? BIG[1] + 0.45 : BIG[1] - 0.45;
    return { cx, cz, halfWidth: 0.84, halfDepth: 0.42 };
  }
  const halfDepth = 0.86;
  if (totalSlots >= 3) {
    const hw = slot === "center" ? 0.54 : 0.58;
    const cx =
      slot === "left"
        ? BIG[0] - 1.18
        : slot === "right"
          ? BIG[0] + 1.18
          : BIG[0];
    return { cx, cz: BIG[1], halfWidth: hw, halfDepth };
  }
  if (totalSlots === 2 || slot === "left" || slot === "right") {
    const cx = slot === "right" ? BIG[0] + 0.88 : BIG[0] - 0.88;
    return { cx, cz: BIG[1], halfWidth: 0.86, halfDepth };
  }
  return { cx: BIG[0], cz: BIG[1], halfWidth: 1.72, halfDepth };
}

/**
 * Pure sub-slot position and sub-radius inside a shared round well (1, 2, 3, 4, or more items).
 * Mathematically guaranteed non-overlapping and strictly inside well wall (<= 0.90 * wellRadius).
 */
export function getSharedWellSubPosition(wellRadius, subSlot = 0, subTotal = 1) {
  if (subTotal <= 1) {
    return { dx: 0, dz: 0, radius: wellRadius };
  }
  if (subTotal === 2) {
    const subR = Number((wellRadius * 0.43).toFixed(4));
    const offset = Number((wellRadius * 0.44).toFixed(4));
    return {
      dx: subSlot === 0 ? -offset : offset,
      dz: 0,
      radius: subR
    };
  }
  if (subTotal === 3) {
    // 3 items in a clean equilateral triangle inside the well
    const subR = Number((wellRadius * 0.35).toFixed(4));
    const dist = wellRadius * 0.44;
    const angle = -Math.PI / 2 + (subSlot % 3) * ((Math.PI * 2) / 3);
    return {
      dx: Number((Math.cos(angle) * dist).toFixed(4)),
      dz: Number((Math.sin(angle) * dist).toFixed(4)),
      radius: subR
    };
  }
  if (subTotal === 4) {
    const subR = Number((wellRadius * 0.30).toFixed(4));
    const dist = wellRadius * 0.48;
    const angle = Math.PI / 4 + (subSlot % 4) * (Math.PI / 2);
    return {
      dx: Number((Math.cos(angle) * dist).toFixed(4)),
      dz: Number((Math.sin(angle) * dist).toFixed(4)),
      radius: subR
    };
  }
  const sinHalf = Math.sin(Math.PI / subTotal);
  const subR = Number((wellRadius * (0.86 / (1 + 1 / sinHalf))).toFixed(4));
  const dist = wellRadius * 0.86 - subR;
  const angle = -Math.PI / 2 + (subSlot % subTotal) * ((Math.PI * 2) / subTotal);
  return {
    dx: Number((Math.cos(angle) * dist).toFixed(4)),
    dz: Number((Math.sin(angle) * dist).toFixed(4)),
    radius: subR
  };
}

export const UNKNOWN_CURRY_VISUAL = Object.freeze({
  kind: "unknown_curry",
  color: 0x7c5b43,
  accentColor: 0x624530,
  isDrink: false,
  isBread: false,
  isBigArea: false,
  isDrySide: false,
  isCurdLike: false,
  isSmallCondiment: false,
  isEgg: false,
  isSweet: false,
  isSalad: false,
  slotPriority: 30
});

function normalizeName(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Lightweight phonetic spelling normalizer used as a fallback until shared matchDish
 * canonicalizes spelling variants (th/t, ee/i, aa/a, oo/u, double letters, etc.).
 */
function normalizeSpellingFallback(text) {
  return text
    .replace(/\b(?:paratas?|parottas?|parothas?|paranthas?|parathas)\b/g, "paratha")
    .replace(/\b(?:chapathis?|chapattis?|chappatis?|chappathis?|chapatis)\b/g, "chapati")
    .replace(/\b(?:rotis|rottis?)\b/g, "roti")
    .replace(/\b(?:phulkas|fulkas?)\b/g, "phulka")
    .replace(/\bnaans\b/g, "naan")
    .replace(/\bkulchas\b/g, "kulcha")
    .replace(/\b(?:pooris?|puris|poorees?)\b/g, "puri")
    .replace(/\b(?:bhaturas|bhature|bhatoora|bhatoore|batura|bature)\b/g, "bhatura")
    .replace(/\btheplas\b/g, "thepla")
    .replace(/\b(?:dosas|dosai|dhosas?)\b/g, "dosa")
    .replace(/\b(?:uttapams|uthappams?|uttappams?|utappams?|oothappams?)\b/g, "uttapam")
    .replace(/\bbhakris\b/g, "bhakri")
    .replace(/\b(?:chillas|cheelas?)\b/g, "chilla")
    .replace(/\bsambhar\b/g, "sambar")
    .replace(/\b(?:sabjis|sabzis|subjis?|subzis?|sabji)\b/g, "sabzi")
    .replace(/\bporiyals\b/g, "poriyal")
    .replace(/\bsalads\b/g, "salad")
    .replace(/\b(?:biriyani|briyani|biryaani)\b/g, "biryani")
    .replace(/\b(?:pulav|pulaw|pilaf|pilau)\b/g, "pulao")
    .replace(/\bdaal\b/g, "dal")
    .replace(/\bgobhi\b/g, "gobi")
    .replace(/\bmutter\b/g, "matar")
    .replace(/\bchhole\b/g, "chole")
    .replace(/\bpakoda\b/g, "pakora")
    .replace(/\b(?:laddoos?|ladoos?|laddus?)\b/g, "laddu")
    .replace(/\bburfi\b/g, "barfi")
    .replace(/\bpanir\b/g, "paneer")
    .replace(/\balu\b/g, "aloo")
    .replace(/\bpayasam\b/g, "kheer")
    .replace(/\bfryum\b/g, "fryums");
}

function detectBreadPrefixTint(rawSpelled) {
  if (!rawSpelled) return null;
  if (hasAny(rawSpelled, ["mint", "pudina", "coriander", "dhaniya", "hara"])) {
    return { tint: "herb_green", color: 0x8ea95c, accentColor: 0x2f6d24 };
  }
  if (hasAny(rawSpelled, ["palak", "spinach"])) {
    return { tint: "spinach_green", color: 0x6f9446, accentColor: 0x255a1c };
  }
  if (hasAny(rawSpelled, ["methi", "fenugreek"])) {
    return { tint: "methi_green", color: 0xc29542, accentColor: 0x3b7624 };
  }
  if (hasAny(rawSpelled, ["ragi", "nachni", "finger millet"])) {
    return { tint: "ragi", color: 0x8c5236, accentColor: 0x522c1a };
  }
  if (hasAny(rawSpelled, ["beetroot"])) {
    return { tint: "beetroot", color: 0xb64b6a, accentColor: 0x6e1836 };
  }
  if (hasAny(rawSpelled, ["jowar", "bajra", "millet", "multigrain"])) {
    return { tint: "millet", color: 0xb89c74, accentColor: 0x665038 };
  }
  if (hasAny(rawSpelled, ["butter", "ghee"])) {
    return { tint: "butter" };
  }
  return null;
}

const TINT_ALREADY_ENCODED_BY_KIND = Object.freeze({
  butter_chapati: new Set(["butter"]),
  butter_naan: new Set(["butter"]),
  methi_paratha: new Set(["methi_green"]),
  bhakri: new Set(["millet"]),
  missi_roti: new Set(["millet"])
});

function applyBreadTint(visual, rawSpelled) {
  if (!visual || !visual.isBread || visual.tint) return visual;
  const detected = detectBreadPrefixTint(rawSpelled);
  if (!detected) return visual;
  const encoded = TINT_ALREADY_ENCODED_BY_KIND[visual.kind];
  if (encoded && encoded.has(detected.tint)) return visual;
  return {
    ...visual,
    tint: detected.tint,
    ...(detected.color !== undefined ? { color: detected.color } : {}),
    ...(detected.accentColor !== undefined ? { accentColor: detected.accentColor } : {})
  };
}

function hasAny(text, terms) {
  for (let i = 0; i < terms.length; i += 1) {
    const term = terms[i];
    if (term.includes(" ")) {
      if (text.includes(term)) return true;
    } else {
      const re = new RegExp(`\\b${term}\\b`);
      if (re.test(text)) return true;
    }
  }
  return false;
}

function makeVisual(overrides) {
  return {
    kind: "unknown_curry",
    color: 0x7c5b43,
    accentColor: 0x624530,
    isDrink: false,
    isBread: false,
    isBigArea: false,
    isDrySide: false,
    isCurdLike: false,
    isSmallCondiment: false,
    isEgg: false,
    isSweet: false,
    isSalad: false,
    slotPriority: 30,
    ...overrides
  };
}

/**
 * Deterministically maps any dish name (including misspellings and aliases via shared `matchDish`)
 * to a specific 3D visual descriptor. Unknown dishes map to a plain curry in neutral brown.
 */
export function mapDishToVisual(dishName) {
  const rawNorm = normalizeName(dishName);
  if (!rawNorm) return { ...UNKNOWN_CURRY_VISUAL };

  const rawSpelled = normalizeSpellingFallback(rawNorm);

  // Preserve visual sub-variants that share a canonical row in dishes.csv
  // (e.g. "Triangle Paratha" -> Plain Paratha, "Dal Tadka" -> Yellow Dal, "Sambar Vada" -> Medu Vada, "Sevai" -> Semiya Upma)
  const isTriangleParatha = hasAny(rawSpelled, ["triangle paratha", "trikon paratha"]);
  if (isTriangleParatha) {
    return makeVisual({
      kind: "plain_paratha",
      variant: "triangle",
      color: 0xd29346,
      accentColor: 0x6e3a16,
      isBread: true,
      isBigArea: true,
      slotPriority: 70
    });
  }
  if (hasAny(rawSpelled, ["dal tadka", "dal tarka", "dal fry"])) {
    return makeVisual({ kind: "dal_tadka", color: 0xdca300, accentColor: 0xc82c0a, slotPriority: 48 });
  }
  if (hasAny(rawSpelled, ["medu vada in sambar", "vada in sambar", "sambar vada", "sambar wada"])) {
    return makeVisual({ kind: "vada_sambar", color: 0xb65012, accentColor: 0xa86420, slotPriority: 52 });
  }
  if (rawSpelled === "sevai" || hasAny(rawSpelled, ["sweet sevai", "milk sevai", "sevai kheer"])) {
    return makeVisual({ kind: "sevai", color: 0xf5ebd2, accentColor: 0xc8923c, isSweet: true, slotPriority: 15 });
  }

  // Canonicalize misspellings & aliases via shared fuzzy matcher (`data/dishMatch.js`)
  const matchedRow = matchDish(String(dishName));
  const n = matchedRow ? normalizeSpellingFallback(normalizeName(matchedRow.dish)) : rawSpelled;

  // 1. Drinks -> steel glass standing beside the tray (check BEFORE solid foods)
  if (hasAny(n, ["black coffee", "americano"])) {
    return makeVisual({ kind: "black_coffee", color: 0x28160e, accentColor: 0x422618, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["black tea", "lemon tea"])) {
    return makeVisual({ kind: "black_tea", color: 0x6e2a0e, accentColor: 0xebd838, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["cold coffee", "iced coffee"])) {
    return makeVisual({ kind: "cold_coffee", color: 0x825638, accentColor: 0xdcc7ab, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["coffee", "filter coffee"])) {
    return makeVisual({ kind: "coffee", color: 0x663a1e, accentColor: 0xb68456, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["chai", "tea"])) {
    return makeVisual({ kind: "tea", color: 0x9e6438, accentColor: 0xbe8558, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["buttermilk", "chaas", "chaach", "mattha"])) {
    return makeVisual({ kind: "buttermilk", color: 0xf0ede0, accentColor: 0x467e2c, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["lassi"])) {
    return makeVisual({ kind: "lassi", color: 0xf7f2e6, accentColor: 0xe6dcc5, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["mango shake", "mango milkshake", "mango juice"])) {
    return makeVisual({ kind: "juice", color: 0xf2b422, accentColor: 0xd99610, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["banana shake", "banana milkshake"])) {
    return makeVisual({ kind: "milk", color: 0xefe5bd, accentColor: 0xd9cca0, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["nimbu pani", "lemonade", "shikanji", "juice", "lime water"])) {
    return makeVisual({ kind: "juice", color: 0xebdf76, accentColor: 0xd8c852, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["shake", "milkshake", "smoothie"])) {
    return makeVisual({ kind: "milk", color: 0xeed9b0, accentColor: 0xd9bf90, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["milk", "doodh"]) && !hasAny(n, ["oats", "cornflakes", "porridge", "kheer", "seviyan", "sevai", "barfi", "chocolate"])) {
    return makeVisual({ kind: "milk", color: 0xf8f6ef, accentColor: 0xede8dc, isDrink: true, slotPriority: 90 });
  }

  // 2. Condiments & small amounts (small realistic portions, NEVER a full curry bowl)
  if (hasAny(n, ["coconut chutney", "nariyal chutney"])) {
    return makeVisual({ kind: "coconut_chutney", color: 0xf0ede0, accentColor: 0x201a14, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["red chutney", "garlic chutney", "tomato chutney", "schezwan chutney", "chilli chutney"])) {
    return makeVisual({ kind: "red_chutney", color: 0xb82214, accentColor: 0x7c1008, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["tamarind chutney", "imli chutney", "meethi chutney"])) {
    return makeVisual({ kind: "imli_chutney", color: 0x541e10, accentColor: 0x361006, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["green chutney", "mint chutney", "pudina chutney", "dhaniya chutney", "chutney"])) {
    return makeVisual({ kind: "green_chutney", color: 0x347c24, accentColor: 0x205216, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["ketchup", "tomato sauce"])) {
    return makeVisual({ kind: "ketchup", color: 0xc41a12, accentColor: 0x90100a, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["pickle", "achar", "achaar"])) {
    return makeVisual({ kind: "pickle", color: 0x8c280a, accentColor: 0xd68e1a, isSmallCondiment: true, slotPriority: 4 });
  }
  if (hasAny(n, ["peanut butter"])) {
    return makeVisual({ kind: "peanut_butter", color: 0xa86c2e, accentColor: 0x7e4e1c, isSmallCondiment: true, slotPriority: 6 });
  }
  if (hasAny(n, ["jam", "fruit jam"]) && !hasAny(n, ["toast", "bread", "gulab"])) {
    return makeVisual({ kind: "jam", color: 0x9e1436, accentColor: 0x6c0a22, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["cheese slice", "cheese cube", "processed cheese"])) {
    return makeVisual({ kind: "cheese_slice", color: 0xf4cb44, accentColor: 0xdcb030, isSmallCondiment: true, slotPriority: 8 });
  }
  if (hasAny(n, ["butter"]) && !hasAny(n, ["chapati", "roti", "naan", "toast", "bread", "paneer", "chicken", "masala", "pav", "paratha", "peanut", "dosa", "kulcha", "phulka", "uttapam", "puri", "bhatura", "thepla", "bhakri", "chilla", "rice", "pulao", "biryani", "khichdi", "corn", "dal", "sabzi", "poriyal", "curry", "salad"])) {
    return makeVisual({ kind: "butter", color: 0xf6e074, accentColor: 0xe3c24b, isSmallCondiment: true, slotPriority: 5 });
  }
  if (n === "ghee" || hasAny(n, ["desi ghee", "clarified butter"])) {
    return makeVisual({ kind: "butter", color: 0xf0c830, accentColor: 0xd4a618, isSmallCondiment: true, slotPriority: 5 });
  }
  if (n === "sugar" || hasAny(n, ["white sugar", "brown sugar", "cheeni", "chini"])) {
    return makeVisual({ kind: "coconut_chutney", color: 0xf7f5f0, accentColor: 0xe6e2d8, isSmallCondiment: true, slotPriority: 5 });
  }
  if (n === "veg soup" || hasAny(n, ["veg soup", "soup", "tomato soup", "sweet corn soup", "manchow soup"])) {
    return makeVisual({ kind: "rasam", color: 0xc8401e, accentColor: 0xe0682c, slotPriority: 42 });
  }
  if (n === "cake slice" || hasAny(n, ["cake slice", "cake", "pastry", "sponge cake", "fruit cake"])) {
    return makeVisual({ kind: "barfi", color: 0xd8a868, accentColor: 0xf4e4c4, isSweet: true, slotPriority: 15 });
  }

  // 3. Sweets (check BEFORE rice/curd/fruit/vermicelli so "rice kheer", "vermicelli kheer", "fruit custard", "suji halwa" land here)
  if (hasAny(n, ["gulab jamun", "gulab jamoon"])) {
    return makeVisual({ kind: "gulab_jamun", color: 0x5c2410, accentColor: 0xc28a36, isSweet: true, slotPriority: 14 });
  }
  if (hasAny(n, ["rasgulla", "rosogolla"])) {
    return makeVisual({ kind: "rasgulla", color: 0xf5f1e6, accentColor: 0xded3bc, isSweet: true, slotPriority: 14 });
  }
  if (hasAny(n, ["jalebi"])) {
    return makeVisual({ kind: "jalebi", color: 0xe87b12, accentColor: 0xf2a51a, isSweet: true, slotPriority: 14 });
  }
  if (hasAny(n, ["besan laddu"])) {
    return makeVisual({ kind: "laddu", color: 0xdca030, accentColor: 0xbe7e18, isSweet: true, slotPriority: 14 });
  }
  if (hasAny(n, ["laddu", "boondi laddu", "motichoor"])) {
    return makeVisual({ kind: "laddu", color: 0xe88b1c, accentColor: 0xc86a0e, isSweet: true, slotPriority: 14 });
  }
  if (hasAny(n, ["boondi", "bundi"]) && !hasAny(n, ["raita", "laddu", "curd", "dahi"])) {
    const isSweetBoondi =
      hasAny(rawSpelled, ["sweet", "meethi", "mithi", "prasad", "orange", "sugar"]) ||
      hasAny(n, ["sweet", "meethi", "mithi", "prasad"]);
    return makeVisual({
      kind: "boondi",
      variant: isSweetBoondi ? "sweet" : "savory",
      color: isSweetBoondi ? 0xee7b12 : 0xe6a824,
      accentColor: isSweetBoondi ? 0xf6a21e : 0xd08814,
      isSweet: isSweetBoondi,
      slotPriority: isSweetBoondi ? 14 : 16
    });
  }
  if (hasAny(n, ["barfi", "kaju katli", "katli", "peda"])) {
    return makeVisual({ kind: "barfi", color: 0xf2ead6, accentColor: 0xd6d9de, isSweet: true, slotPriority: 14 });
  }
  if (hasAny(n, ["gajar halwa", "carrot halwa"])) {
    return makeVisual({ kind: "gajar_halwa", color: 0xc84414, accentColor: 0xf6f0e2, isSweet: true, slotPriority: 15 });
  }
  if (hasAny(n, ["halwa", "sheera", "rava kesari"])) {
    return makeVisual({ kind: "halwa", color: 0xdc9a28, accentColor: 0xf6eedc, isSweet: true, slotPriority: 15 });
  }
  if (hasAny(n, ["vermicelli kheer", "seviyan kheer", "semiya kheer", "seviyan"])) {
    return makeVisual({ kind: "vermicelli_kheer", color: 0xf5ebd2, accentColor: 0xc8923c, isSweet: true, slotPriority: 15 });
  }
  if (n === "sevai" || hasAny(n, ["sweet sevai", "milk sevai", "sevai kheer"])) {
    return makeVisual({ kind: "sevai", color: 0xf5ebd2, accentColor: 0xc8923c, isSweet: true, slotPriority: 15 });
  }
  if (hasAny(n, ["kheer"])) {
    return makeVisual({ kind: "kheer", color: 0xf6eedc, accentColor: 0xdc4a0c, isSweet: true, slotPriority: 15 });
  }
  if (hasAny(n, ["custard"])) {
    return makeVisual({ kind: "fruit_custard", color: 0xf6da6c, accentColor: 0xd02c28, isSweet: true, slotPriority: 15 });
  }
  if (hasAny(n, ["ice cream"])) {
    return makeVisual({ kind: "ice_cream", color: 0xf8f2e4, accentColor: 0xe6dac0, isSweet: true, slotPriority: 14 });
  }

  // 4. Fruits (check AFTER sweets & avoid matching "apple gourd", "jackfruit", or drinks/chips/savory/dessert dishes)
  if (hasAny(n, ["cut fruit", "fruit salad", "sliced fruit", "mixed fruit"]) && !hasAny(n, ["custard", "ice cream", "cake", "jam", "juice", "shake", "smoothie", "drink", "soda"])) {
    return makeVisual({ kind: "cut_fruit", color: 0xe87a24, accentColor: 0xd42c28, slotPriority: 18 });
  }
  const isNotFruitProduct = hasAny(n, [
    "juice", "shake", "smoothie", "drink", "soda", "chips", "crisps", "cake", "custard", "jam", "pickle", "ice cream", "biscuit", "cookie", "bar", "candy", "jackfruit", "gourd", "tinda",
    "rice", "pulao", "biryani", "khichdi", "poha", "upma", "oats", "sabzi", "poriyal", "curry", "gravy", "dal", "raita", "chutney", "soup",
    "chapati", "roti", "phulka", "paratha", "naan", "kulcha", "puri", "bhatura", "thepla", "dosa", "uttapam", "chilla", "toast", "sandwich", "roll",
    "bhaji", "fry", "salad", "square", "tart", "pie", "pudding", "mousse", "dessert", "chia", "brownie", "muffin", "cupcake", "donut", "cheesecake"
  ]);
  if (!isNotFruitProduct) {
    if (hasAny(n, ["banana", "kela"])) {
      return makeVisual({ kind: "banana", color: 0xf0c934, accentColor: 0x6b471e, slotPriority: 18 });
    }
    if (hasAny(n, ["dragon fruit", "dragonfruit", "pitaya", "pitahaya"])) {
      return makeVisual({ kind: "cut_fruit", color: 0xd93878, accentColor: 0xf5f2eb, slotPriority: 18 });
    }
    if (hasAny(n, ["watermelon", "papaya", "papita", "muskmelon", "cantaloupe", "pineapple", "kiwi", "pomegranate", "anar"])) {
      return makeVisual({ kind: "cut_fruit", color: 0xe87a24, accentColor: 0xd42c28, slotPriority: 18 });
    }
    if (hasAny(n, ["apple", "seb"])) {
      return makeVisual({ kind: "apple", color: 0xc92c28, accentColor: 0x5c361a, slotPriority: 18 });
    }
    if (hasAny(n, ["orange", "santra", "mango", "aam", "guava", "amrood", "pear", "nashpati", "grapes", "angoor", "strawberry", "blueberry", "chikoo", "chickoo", "sapota", "mosambi", "kinnow", "lychee", "litchi", "custard apple", "sitaphal", "peach", "plum", "avocado", "fig", "anjeer", "jamun", "whole fruit", "fruit"])) {
      return makeVisual({ kind: "whole_fruit", color: 0xe68422, accentColor: 0x4f7c2c, slotPriority: 18 });
    }
  }

  // 5. Curd & Raita -> large round well (well 4)
  if (hasAny(n, ["boondi raita", "raita"])) {
    return makeVisual({ kind: "raita", color: 0xf3f0e5, accentColor: 0xdca234, isCurdLike: true, slotPriority: 80 });
  }
  if (hasAny(n, ["curd", "dahi", "yogurt", "yoghurt"]) && !hasAny(n, ["curd rice", "dahi chawal"])) {
    return makeVisual({ kind: "curd", color: 0xf6f3ea, accentColor: 0xe8e2d2, isCurdLike: true, slotPriority: 80 });
  }

  // 6. Salad & Sprouts (check BEFORE kala chana)
  if (hasAny(n, ["sprouts", "sprout", "moong sprouts", "kala chana sprouts", "sprouted moong", "sprouted chana", "sprouted"])) {
    return makeVisual({ kind: "sprouts", color: 0x8ea848, accentColor: 0xf2ead2, isSalad: true, slotPriority: 22 });
  }
  if (hasAny(n, ["salad", "salads", "kachumber", "kosambari"])) {
    return makeVisual({ kind: "salad", color: 0x5a9a36, accentColor: 0xd63e2f, isSalad: true, slotPriority: 22 });
  }

  // 7. Combo meals, rolls, wraps, sandwiches, burgers, vada pav, bread slices
  if (hasAny(n, ["chole bhature"])) {
    return makeVisual({ kind: "chole_bhature", color: 0xd49448, accentColor: 0x6c3614, isBread: true, isBigArea: true, slotPriority: 68 });
  }
  if (hasAny(n, ["vada pav", "vada pao"])) {
    return makeVisual({ kind: "vada_pav", color: 0xe6bd7a, accentColor: 0xb87624, isBigArea: true, slotPriority: 66 });
  }
  if (hasAny(n, ["pav bhaji", "pao bhaji"])) {
    return makeVisual({ kind: "pav_bhaji", color: 0xc44818, accentColor: 0xe8bc7a, isBigArea: true, slotPriority: 68 });
  }
  if (hasAny(n, ["misal pav", "usal pav"])) {
    return makeVisual({ kind: "misal_pav", color: 0xb63612, accentColor: 0xe6bb78, isBigArea: true, slotPriority: 66 });
  }
  if (hasAny(n, ["roll", "kathi roll", "wrap"])) {
    return makeVisual({ kind: "roll", color: 0xd49c54, accentColor: 0x9b441e, isBigArea: true, slotPriority: 66 });
  }
  if (hasAny(n, ["burger"])) {
    return makeVisual({ kind: "burger", color: 0xd28b3e, accentColor: 0x5a8c2f, isBigArea: true, slotPriority: 66 });
  }
  if (hasAny(n, ["bread pakora"])) {
    return makeVisual({ kind: "bread_pakora", color: 0xc98b2c, accentColor: 0x8a5412, isBigArea: true, slotPriority: 62 });
  }
  if (hasAny(n, ["bread omelette", "omelette bread"])) {
    return makeVisual({ kind: "bread_toast", color: 0xe3ba74, accentColor: 0xefc040, isBread: true, isBigArea: true, slotPriority: 66 });
  }
  if (hasAny(n, ["butter toast", "bread butter", "toast with butter"])) {
    return makeVisual({ kind: "bread_toast", color: 0xd49d56, accentColor: 0xf4dc76, isBread: true, isBigArea: true, slotPriority: 64 });
  }
  if (hasAny(n, ["jam toast", "bread jam", "toast with jam"])) {
    return makeVisual({ kind: "bread_toast", color: 0xd49d56, accentColor: 0x9e1c36, isBread: true, isBigArea: true, slotPriority: 64 });
  }
  if (hasAny(n, ["sandwich"])) {
    return makeVisual({ kind: "sandwich", color: 0xdcb070, accentColor: 0x5c9638, isBread: true, isBigArea: true, slotPriority: 64 });
  }
  if (hasAny(n, ["bread", "toast"])) {
    return makeVisual({ kind: "bread", color: 0xd9a864, accentColor: 0xb07c3c, isBread: true, isBigArea: true, slotPriority: 64 });
  }

  // 8. Flatbreads -> BIG area (real count up to 5)
  // Check specific parathas first!
  if (hasAny(n, ["aloo paratha", "potato paratha"])) {
    return applyBreadTint(makeVisual({ kind: "aloo_paratha", color: 0xcf8e42, accentColor: 0xe0b044, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["gobi paratha", "cauliflower paratha"])) {
    return applyBreadTint(makeVisual({ kind: "gobi_paratha", color: 0xd49848, accentColor: 0xeee2bc, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["paneer paratha", "cottage cheese paratha"])) {
    return applyBreadTint(makeVisual({ kind: "paneer_paratha", color: 0xd29446, accentColor: 0xf6f0e0, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["methi paratha", "thepla", "fenugreek paratha"])) {
    return applyBreadTint(makeVisual({ kind: "methi_paratha", color: 0xc6903a, accentColor: 0x3b7624, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["laccha paratha", "lachha paratha", "layered paratha", "laccha", "lachha"])) {
    return applyBreadTint(makeVisual({ kind: "laccha_paratha", color: 0xcf8c3c, accentColor: 0x7a4218, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["onion paratha", "pyaz paratha", "pyaaz paratha"])) {
    return applyBreadTint(makeVisual({ kind: "onion_paratha", color: 0xd09044, accentColor: 0x9c4e38, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["triangle paratha"])) {
    return applyBreadTint(makeVisual({ kind: "plain_paratha", variant: "triangle", color: 0xd29346, accentColor: 0x6e3a16, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["paratha"])) {
    return applyBreadTint(makeVisual({ kind: "plain_paratha", color: 0xd29346, accentColor: 0x6e3a16, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["puri bhaji"])) {
    return makeVisual({ kind: "aloo_sabzi", color: 0xb85818, accentColor: 0xe2b248, slotPriority: 40 });
  }
  if (hasAny(n, ["bhatura", "bhature", "bhatoora"])) {
    return applyBreadTint(makeVisual({ kind: "bhatura", color: 0xd9a054, accentColor: 0x9e6322, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["puri"])) {
    return applyBreadTint(makeVisual({ kind: "puri", color: 0xd79a4c, accentColor: 0x9e6322, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["masala dosa", "aloo masala dosa"])) {
    return applyBreadTint(makeVisual({ kind: "masala_dosa", color: 0xcf8d38, accentColor: 0xe5b832, isBread: true, isBigArea: true, slotPriority: 72 }), rawSpelled);
  }
  if (hasAny(n, ["dosa"])) {
    return applyBreadTint(makeVisual({ kind: "dosa", color: 0xcf8d38, accentColor: 0x7e4814, isBread: true, isBigArea: true, slotPriority: 72 }), rawSpelled);
  }
  if (hasAny(n, ["uttapam", "uthappam"])) {
    return applyBreadTint(makeVisual({ kind: "uttapam", color: 0xdcb068, accentColor: 0xc4482a, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["chilla", "cheela", "gram flour pancake"])) {
    return applyBreadTint(makeVisual({ kind: "chilla", color: 0xdca42e, accentColor: 0x3c7c24, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["butter naan", "garlic naan", "garlic butter naan"])) {
    return applyBreadTint(makeVisual({ kind: "butter_naan", color: 0xe6c48a, accentColor: 0x467e2c, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["naan"])) {
    return applyBreadTint(makeVisual({ kind: "naan", color: 0xe6c792, accentColor: 0x7a481e, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["kulcha"])) {
    return applyBreadTint(makeVisual({ kind: "kulcha", color: 0xe4c48e, accentColor: 0x427c28, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["missi roti", "besan roti"])) {
    return applyBreadTint(makeVisual({ kind: "missi_roti", color: 0xcf9b3c, accentColor: 0x5c3614, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["bhakri", "bajra roti"])) {
    return applyBreadTint(makeVisual({ kind: "bhakri", color: 0xb6a284, accentColor: 0x62503c, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["tandoori roti", "tandoori chapati"])) {
    return applyBreadTint(makeVisual({ kind: "tandoori_roti", color: 0xd29c56, accentColor: 0x3e1e0c, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["butter chapati", "butter roti", "ghee roti", "ghee chapati"])) {
    return applyBreadTint(makeVisual({ kind: "butter_chapati", color: 0xdca85e, accentColor: 0x5a3014, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }
  if (hasAny(n, ["chapati", "roti", "phulka", "fulka"])) {
    return applyBreadTint(makeVisual({ kind: "chapati", color: 0xd9a663, accentColor: 0x4a2610, isBread: true, isBigArea: true, slotPriority: 70 }), rawSpelled);
  }

  // 9. Crisp sides: Fryums & Papad (dry foods -> prefer BIG area side slot, or well if BIG full)
  if (hasAny(n, ["fryums", "papad pieces"])) {
    return makeVisual({ kind: "fryums", color: 0xead488, accentColor: 0xd8a848, isBigArea: true, isDrySide: true, slotPriority: 16 });
  }
  if (hasAny(n, ["fried papad", "tala papad"])) {
    return makeVisual({ kind: "fried_papad", color: 0xdca84e, accentColor: 0x9b6624, isBigArea: true, isDrySide: true, slotPriority: 16 });
  }
  if (hasAny(n, ["papad"])) {
    return makeVisual({ kind: "papad", color: 0xe2c484, accentColor: 0x8b6028, isBigArea: true, isDrySide: true, slotPriority: 16 });
  }

  // 10. Breakfast & South Indian solids & Rice dishes -> BIG area
  if (hasAny(n, ["idli"])) {
    return makeVisual({ kind: "idli", color: 0xf4f0e4, accentColor: 0xe2dac8, isBigArea: true, slotPriority: 72 });
  }
  if (hasAny(n, ["medu vada in sambar", "vada in sambar", "sambar vada"])) {
    return makeVisual({ kind: "vada_sambar", color: 0xb65012, accentColor: 0xa86420, slotPriority: 52 });
  }
  if (hasAny(n, ["biryani"])) {
    return makeVisual({ kind: "biryani", color: 0xdf9e34, accentColor: 0x8f3a12, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["peas pulao", "matar pulao", "mattar pulao"])) {
    return makeVisual({ kind: "peas_pulao", color: 0xf0e4c4, accentColor: 0x4ca028, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["pulao", "pulav"])) {
    return makeVisual({ kind: "pulao", color: 0xefe2be, accentColor: 0xe2741c, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["lemon rice", "chitranna", "nimbu chawal"])) {
    return makeVisual({ kind: "lemon_rice", color: 0xebc226, accentColor: 0x9b5a22, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["tamarind rice", "puliyogare", "pulihora"])) {
    return makeVisual({ kind: "tamarind_rice", color: 0x9b5220, accentColor: 0x4d220a, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["tomato rice", "tamatar chawal"])) {
    return makeVisual({ kind: "tomato_rice", color: 0xcf5428, accentColor: 0x588228, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["curd rice", "dahi chawal", "thayir sadam"])) {
    return makeVisual({ kind: "curd_rice", color: 0xf5f2e8, accentColor: 0x3b7a28, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["schezwan", "fried rice"])) {
    const isSchezwan = hasAny(n, ["schezwan"]);
    return makeVisual({
      kind: "fried_rice",
      color: isSchezwan ? 0xc24824 : 0xe6d4a8,
      accentColor: isSchezwan ? 0x4e8e28 : 0xd46a20,
      isBigArea: true,
      slotPriority: 65
    });
  }
  if (hasAny(n, ["jeera rice", "cumin rice"])) {
    return makeVisual({ kind: "jeera_rice", color: 0xf3ecd8, accentColor: 0x4a3014, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["khichdi"])) {
    return makeVisual({ kind: "khichdi", color: 0xe6be46, accentColor: 0x4a7a28, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["pongal"])) {
    return makeVisual({ kind: "pongal", color: 0xebd89a, accentColor: 0x32261c, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["poha", "flattened rice"])) {
    return makeVisual({ kind: "poha", color: 0xe2aa1e, accentColor: 0xa65a26, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["semiya upma", "vermicelli upma", "vermicelli"])) {
    return makeVisual({ kind: "vermicelli", color: 0xebd69c, accentColor: 0x4e822a, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["upma"])) {
    return makeVisual({ kind: "upma", color: 0xefe0b4, accentColor: 0x588630, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["daliya", "dalia", "broken wheat"])) {
    return makeVisual({ kind: "daliya", color: 0xd8be94, accentColor: 0xa8824e, isBigArea: true, slotPriority: 62 });
  }
  if (hasAny(n, ["cornflakes"])) {
    return makeVisual({ kind: "cornflakes", color: 0xf6f3ea, accentColor: 0xe0aa32, isBigArea: true, slotPriority: 62 });
  }
  if (hasAny(n, ["oats", "porridge"])) {
    return makeVisual({ kind: "oats", color: 0xe6d8bc, accentColor: 0xbd9c68, isBigArea: true, slotPriority: 62 });
  }
  if (hasAny(n, ["rice", "chawal", "sadam", "bhaat", "bhat", "bath"])) {
    return makeVisual({ kind: "rice", color: 0xf3ecd8, accentColor: 0xe2d9c2, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["maggi", "instant noodles"])) {
    return makeVisual({ kind: "maggi", color: 0xe4b838, accentColor: 0x4e8a28, isBigArea: true, slotPriority: 64 });
  }
  if (hasAny(n, ["chowmein", "noodles"])) {
    return makeVisual({ kind: "chowmein", color: 0xdcb052, accentColor: 0xa64e1c, isBigArea: true, slotPriority: 64 });
  }
  if (hasAny(n, ["pasta", "macaroni"])) {
    const isRed = hasAny(n, ["red sauce", "masala pasta"]);
    return makeVisual({
      kind: "pasta",
      color: isRed ? 0xcf4a24 : 0xf2e9d0,
      accentColor: isRed ? 0x55842c : 0xdcb860,
      isBigArea: true,
      slotPriority: 64
    });
  }

  // 11. Fried & dry snacks -> BIG area at natural size (real count up to 5)
  if (hasAny(n, ["medu vada", "uzhunnu vada", "vada"]) && !hasAny(n, ["batata vada", "aloo vada"])) {
    return makeVisual({ kind: "vada", color: 0xa86420, accentColor: 0x703e10, isBigArea: true, slotPriority: 64 });
  }
  if (hasAny(n, ["samosa"])) {
    return makeVisual({ kind: "samosa", color: 0xc98b32, accentColor: 0x8d5818, isBigArea: true, slotPriority: 64 });
  }
  if (hasAny(n, ["kachori"])) {
    return makeVisual({ kind: "kachori", color: 0xc6822c, accentColor: 0x844e14, isBigArea: true, slotPriority: 62 });
  }
  if (hasAny(n, ["puff", "puffs", "patties", "patty"])) {
    return makeVisual({ kind: "puff", color: 0xd49c48, accentColor: 0x9b641e, isBigArea: true, slotPriority: 62 });
  }
  if (hasAny(n, ["bonda", "batata vada", "aloo vada"])) {
    return makeVisual({ kind: "bonda", color: 0xc28024, accentColor: 0x824e12, isBigArea: true, slotPriority: 60 });
  }
  if (hasAny(n, ["cutlet", "tikki"])) {
    return makeVisual({ kind: "cutlet", color: 0xb06e22, accentColor: 0x784410, isBigArea: true, slotPriority: 60 });
  }
  if (hasAny(n, ["pakora", "bhajiya", "kanda bhaji", "bhaji"])) {
    return makeVisual({ kind: "pakora", color: 0xb87624, accentColor: 0x784610, isBigArea: true, slotPriority: 60 });
  }
  if (hasAny(n, ["french fries", "finger chips", "fries"])) {
    return makeVisual({ kind: "fries", color: 0xe6b83e, accentColor: 0xb8841c, isBigArea: true, isDrySide: true, slotPriority: 38 });
  }
  if (hasAny(n, ["dhokla"])) {
    return makeVisual({ kind: "dhokla", color: 0xf0ca36, accentColor: 0x427c28, isBigArea: true, slotPriority: 40 });
  }
  if (hasAny(n, ["momos"])) {
    return makeVisual({ kind: "momos", color: 0xf2eee2, accentColor: 0xd9cbb4, isBigArea: true, slotPriority: 40 });
  }
  if (hasAny(n, ["bhel", "bhelpuri", "jhalmuri"])) {
    return makeVisual({ kind: "bhel", color: 0xd4aa5a, accentColor: 0xb8341c, slotPriority: 24 });
  }
  if (hasAny(n, ["peanuts", "singdana", "moongfali", "roasted peanut", "boiled peanut", "salted peanut", "masala peanut"]) && !hasAny(n, ["peanut butter", "chikki"])) {
    return makeVisual({ kind: "peanuts", color: 0xba8444, accentColor: 0x8a5220, isSmallCondiment: true, slotPriority: 10 });
  }
  if (
    hasAny(n, ["sweet corn", "boiled corn", "steamed corn", "butter corn", "masala corn", "corn kernels", "american corn", "corn"]) &&
    !hasAny(n, ["baby corn", "babycorn", "pasanda", "curry", "gravy", "soup", "salad", "cornflakes", "popcorn", "flour", "starch", "bread", "roti", "chapati", "paratha", "chilla"])
  ) {
    return makeVisual({ kind: "corn", color: 0xf2c828, accentColor: 0xe2a814, slotPriority: 22 });
  }

  // 12. Eggs (egg curry, omelette, egg bhurji, boiled egg)
  if (hasAny(n, ["egg curry", "anda curry"])) {
    return makeVisual({ kind: "egg_curry", color: 0x8f2206, accentColor: 0xfaf6ea, isEgg: true, slotPriority: 60 });
  }
  if (hasAny(n, ["egg bhurji", "anda bhurji", "scrambled egg", "scrambled eggs"])) {
    return makeVisual({ kind: "egg_bhurji", color: 0xebb834, accentColor: 0xc24e1c, isEgg: true, slotPriority: 58 });
  }
  if (hasAny(n, ["omelette", "omlette"])) {
    return makeVisual({ kind: "omelette", color: 0xeec44c, accentColor: 0x488228, isEgg: true, slotPriority: 58 });
  }
  if (hasAny(n, ["boiled egg", "egg", "anda"])) {
    return makeVisual({ kind: "boiled_egg", color: 0xfbf8f0, accentColor: 0xf2a516, isEgg: true, slotPriority: 58 });
  }

  // 13. Paneer dishes (each gravy distinct!)
  if (hasAny(n, ["palak paneer", "saag paneer"])) {
    return makeVisual({ kind: "palak_paneer", color: 0x2a5e20, accentColor: 0xf5ecd6, slotPriority: 58 });
  }
  if (hasAny(n, ["matar paneer"])) {
    return makeVisual({ kind: "matar_paneer", color: 0xc44818, accentColor: 0xf4e8ce, slotPriority: 58 });
  }
  if (hasAny(n, ["paneer butter masala", "butter paneer", "paneer makhani", "shahi paneer"])) {
    return makeVisual({ kind: "butter_paneer", color: 0xc84414, accentColor: 0xf6e8ca, slotPriority: 60 });
  }
  if (hasAny(n, ["kadai paneer", "karahi paneer"])) {
    return makeVisual({ kind: "kadai_paneer", color: 0x9e3210, accentColor: 0xf2e2be, slotPriority: 59 });
  }
  if (hasAny(n, ["paneer do pyaza", "paneer pyaaza"])) {
    return makeVisual({ kind: "paneer_do_pyaza", color: 0xb23e14, accentColor: 0xe8d4c4, slotPriority: 59 });
  }
  if (hasAny(n, ["paneer bhurji", "scrambled paneer"])) {
    return makeVisual({ kind: "paneer_bhurji", color: 0xead48e, accentColor: 0xc45824, slotPriority: 56 });
  }
  if (hasAny(n, ["chilli paneer"])) {
    return makeVisual({ kind: "chilli_paneer", color: 0x6b1e10, accentColor: 0xdfa652, slotPriority: 57 });
  }
  if (hasAny(n, ["paneer tikka", "tandoori paneer"])) {
    return makeVisual({ kind: "paneer_tikka", color: 0xb63c12, accentColor: 0xecc480, slotPriority: 57 });
  }
  if (hasAny(n, ["dry paneer"])) {
    return makeVisual({ kind: "paneer_dry", color: 0xf8f5eb, accentColor: 0xe4dcc8, slotPriority: 56 });
  }
  if (hasAny(n, ["raw paneer", "plain paneer", "cottage cheese"])) {
    return makeVisual({ kind: "plain_paneer", color: 0xf8f5eb, accentColor: 0xe4dcc8, slotPriority: 56 });
  }
  if (hasAny(n, ["paneer"])) {
    return makeVisual({ kind: "butter_paneer", color: 0xc84414, accentColor: 0xf6e8ca, slotPriority: 60 });
  }

  // 14. Meat & fish dishes
  if (hasAny(n, ["fried chicken"])) {
    return makeVisual({ kind: "fried_chicken", color: 0xa65218, accentColor: 0xd48434, slotPriority: 60 });
  }
  if (hasAny(n, ["dry chicken", "chicken dry"])) {
    return makeVisual({ kind: "chicken_dry", color: 0x9e3c14, accentColor: 0xc86428, slotPriority: 60 });
  }
  if (hasAny(n, ["chilli chicken", "chicken manchurian"])) {
    return makeVisual({ kind: "chilli_chicken", color: 0x721e10, accentColor: 0xb8461c, slotPriority: 60 });
  }
  if (hasAny(n, ["chicken tikka", "tandoori chicken"])) {
    return makeVisual({ kind: "chicken_tikka", color: 0xb03a12, accentColor: 0xd9722a, slotPriority: 60 });
  }
  if (hasAny(n, ["butter chicken", "murgh makhani"])) {
    return makeVisual({ kind: "butter_chicken", color: 0xc84614, accentColor: 0xf8f3e6, slotPriority: 62 });
  }
  if (hasAny(n, ["kadai chicken", "karahi chicken"])) {
    return makeVisual({ kind: "kadai_chicken", color: 0x8a280a, accentColor: 0x3a8a22, slotPriority: 62 });
  }
  if (hasAny(n, ["fish fry", "fried fish"])) {
    return makeVisual({ kind: "fish_fry", color: 0xb85818, accentColor: 0xdc9c3c, slotPriority: 60 });
  }
  if (hasAny(n, ["fish", "machli"])) {
    return makeVisual({ kind: "fish_curry", color: 0xb83c10, accentColor: 0xe8cfa0, slotPriority: 62 });
  }
  if (hasAny(n, ["chicken", "murgh"])) {
    return makeVisual({ kind: "chicken_curry", color: 0x8a280a, accentColor: 0xc6824c, slotPriority: 62 });
  }

  // 15. Dals & Sambar / Kadhi / Rasam / Kootu (distinct!)
  if (hasAny(n, ["dal makhani", "kaali dal", "black dal", "urad dal"])) {
    return makeVisual({ kind: "dal_makhani", color: 0x461e12, accentColor: 0xf8f3e8, slotPriority: 48 });
  }
  if (hasAny(n, ["dal palak", "spinach dal"])) {
    return makeVisual({ kind: "dal_palak", color: 0x6e821c, accentColor: 0x23521a, slotPriority: 48 });
  }
  if (hasAny(n, ["masoor dal", "red lentil"])) {
    return makeVisual({ kind: "masoor_dal", color: 0xcf661e, accentColor: 0xe88a34, slotPriority: 48 });
  }
  if (hasAny(n, ["chana dal", "bengal gram"])) {
    return makeVisual({ kind: "chana_dal", color: 0xd09218, accentColor: 0xefc244, slotPriority: 48 });
  }
  if (hasAny(n, ["dal tadka", "dal fry"])) {
    return makeVisual({ kind: "dal_tadka", color: 0xdca300, accentColor: 0xc82c0a, slotPriority: 48 });
  }
  if (hasAny(n, ["kadhi"])) {
    return makeVisual({ kind: "kadhi", color: 0xefc426, accentColor: 0xb86e16, slotPriority: 48 });
  }
  if (hasAny(n, ["sambar"])) {
    return makeVisual({ kind: "sambar", color: 0xb65012, accentColor: 0x4c7e28, slotPriority: 50 });
  }
  if (hasAny(n, ["rasam"])) {
    return makeVisual({ kind: "rasam", color: 0xa02a10, accentColor: 0x3b7a28, slotPriority: 46 });
  }
  if (hasAny(n, ["kootu"])) {
    return makeVisual({ kind: "kootu", color: 0xa89b32, accentColor: 0xf4f0e4, slotPriority: 46 });
  }
  if (hasAny(n, ["plain dal", "yellow dal", "dal", "lentil"])) {
    return makeVisual({ kind: "dal_plain", color: 0xe2ad14, accentColor: 0xf4c838, slotPriority: 48 });
  }

  // 16. Beans & Legumes (Rajma, Chole, Kala Chana, Sukha Chana, Soya)
  if (hasAny(n, ["rajma", "kidney bean", "kidney beans"])) {
    return makeVisual({ kind: "rajma", color: 0x742214, accentColor: 0x8e2a18, slotPriority: 54 });
  }
  const isWetLegumeCurry =
    hasAny(rawSpelled, ["curry", "gravy", "masala", "chole", "chhole", "dal"]) &&
    !hasAny(rawSpelled, ["dry", "sukha", "boiled", "roasted", "steamed", "chaat", "salted"]);
  if (
    !isWetLegumeCurry &&
    hasAny(rawSpelled, [
      "boiled chickpeas",
      "boiled chickpea",
      "roasted chickpeas",
      "steamed chickpeas",
      "spiced chickpeas",
      "dry chickpeas",
      "chickpeas",
      "chickpea",
      "boiled kabuli chana",
      "white chana",
      "safed chana"
    ])
  ) {
    return makeVisual({ kind: "chickpeas", variant: "kabuli", color: 0xdcb874, accentColor: 0xc89e58, slotPriority: 26 });
  }
  if (
    hasAny(rawSpelled, [
      "sukha chana",
      "chana masala dry",
      "boiled chana",
      "roasted chana",
      "dry chana",
      "chana chaat",
      "boiled kala chana",
      "dry kala chana",
      "roasted kala chana",
      "salted chana"
    ]) ||
    (!isWetLegumeCurry && (rawSpelled === "chana" || rawSpelled === "desi chana" || rawSpelled === "black chana"))
  ) {
    return makeVisual({ kind: "chickpeas", variant: "chana", color: 0x6b3e1e, accentColor: 0x4e2b12, slotPriority: 26 });
  }
  if (hasAny(n, ["sukha chana", "chana masala dry"])) {
    return makeVisual({ kind: "chana", variant: "dry", color: 0x5c3416, accentColor: 0x3a2010, slotPriority: 52 });
  }
  if (hasAny(n, ["kala chana", "black chana", "desi chana"])) {
    return makeVisual({ kind: "kala_chana", color: 0x4b2914, accentColor: 0x3a2010, slotPriority: 52 });
  }
  if (hasAny(n, ["chole", "kabuli chana", "chickpea", "chana masala"])) {
    return makeVisual({ kind: "chole", color: 0x6c3614, accentColor: 0xd6a656, slotPriority: 54 });
  }
  if (hasAny(n, ["chana"])) {
    return makeVisual({ kind: "chana", color: 0x4b2914, accentColor: 0x3a2010, slotPriority: 52 });
  }
  if (hasAny(n, ["soya", "nutrela", "soybean"])) {
    return makeVisual({ kind: "soya_chunks", color: 0x8c3814, accentColor: 0xc28e54, slotPriority: 54 });
  }

  // 17. Sabzis (every single one distinct!)
  if (hasAny(n, ["beetroot"])) {
    return makeVisual({ kind: "beetroot", color: 0x6e0e32, accentColor: 0x9a1446, slotPriority: 36 });
  }
  if (hasAny(n, ["beans", "french bean", "green beans"])) {
    return makeVisual({ kind: "beans", color: 0x487624, accentColor: 0x3a8624, slotPriority: 36 });
  }
  if (hasAny(n, ["bhindi", "okra"])) {
    return makeVisual({ kind: "bhindi", color: 0x4c6820, accentColor: 0x3a7c22, slotPriority: 36 });
  }
  if (hasAny(n, ["karela", "bitter gourd"])) {
    return makeVisual({ kind: "karela", color: 0x4c4a1c, accentColor: 0x285418, slotPriority: 36 });
  }
  if (hasAny(n, ["cabbage", "patta gobi"])) {
    return makeVisual({ kind: "cabbage", color: 0xa4bd58, accentColor: 0xbad67a, slotPriority: 36 });
  }
  if (hasAny(n, ["lauki", "ghiya", "bottle gourd"])) {
    return makeVisual({ kind: "lauki", color: 0xc0aa4c, accentColor: 0xa6c878, slotPriority: 36 });
  }
  if (hasAny(n, ["turai", "tori", "ridge gourd"])) {
    return makeVisual({ kind: "turai", color: 0xc0aa4c, accentColor: 0x76a048, slotPriority: 36 });
  }
  if (hasAny(n, ["tinda", "apple gourd"])) {
    return makeVisual({ kind: "tinda", color: 0xb47c24, accentColor: 0x90b458, slotPriority: 36 });
  }
  if (hasAny(n, ["aloo baingan", "potato brinjal"])) {
    return makeVisual({ kind: "aloo_baingan", color: 0x6e4422, accentColor: 0x4c2444, slotPriority: 36 });
  }
  if (hasAny(n, ["baingan", "brinjal", "eggplant"])) {
    return makeVisual({ kind: "baingan", color: 0x6e4422, accentColor: 0xc4321a, slotPriority: 36 });
  }
  if (hasAny(n, ["aloo palak", "spinach potato", "palak", "spinach", "saag"])) {
    return makeVisual({ kind: "aloo_palak", color: 0x2e6022, accentColor: 0xdca43c, slotPriority: 38 });
  }
  if (hasAny(n, ["aloo gobi", "potato cauliflower", "gobi", "cauliflower"])) {
    return makeVisual({ kind: "aloo_gobi", color: 0xc88a1c, accentColor: 0xebd89c, slotPriority: 38 });
  }
  if (hasAny(n, ["aloo matar", "potato peas"])) {
    return makeVisual({ kind: "aloo_matar", color: 0xb53c14, accentColor: 0x4fa42c, slotPriority: 38 });
  }
  if (hasAny(n, ["aloo jeera", "jeera aloo", "cumin potatoes"])) {
    return makeVisual({ kind: "aloo_jeera", color: 0xc48c20, accentColor: 0x3a200e, slotPriority: 38 });
  }
  if (hasAny(n, ["dum aloo", "aloo dum"])) {
    return makeVisual({ kind: "dum_aloo", color: 0x9e2c10, accentColor: 0xcf842c, slotPriority: 38 });
  }
  if (hasAny(n, ["methi aloo", "fenugreek potato", "methi"])) {
    return makeVisual({ kind: "methi_aloo", color: 0xc48c20, accentColor: 0x285c1c, slotPriority: 38 });
  }
  if (hasAny(n, ["shimla mirch", "capsicum potato", "capsicum"])) {
    return makeVisual({ kind: "shimla_mirch", color: 0xc48c20, accentColor: 0x3d8a22, slotPriority: 38 });
  }
  if (hasAny(n, ["aloo sabzi", "aloo rasedar", "aloo", "potato", "potatoes"])) {
    return makeVisual({ kind: "aloo_sabzi", color: 0xb85818, accentColor: 0xe2b248, slotPriority: 36 });
  }
  if (hasAny(n, ["kofta"])) {
    return makeVisual({ kind: "malai_kofta", color: 0xdc8826, accentColor: 0xb66c1a, slotPriority: 42 });
  }
  if (hasAny(n, ["mushroom"])) {
    return makeVisual({ kind: "mushroom", color: 0x8e3a16, accentColor: 0xcbb496, slotPriority: 40 });
  }
  if (hasAny(n, ["korma", "kurma"])) {
    return makeVisual({ kind: "korma", color: 0xe2c47c, accentColor: 0x4fa02c, slotPriority: 40 });
  }
  if (hasAny(n, ["manchurian"])) {
    return makeVisual({ kind: "manchurian", color: 0x521e10, accentColor: 0x884218, slotPriority: 42 });
  }
  if (hasAny(n, ["gatte", "besan gatta", "gatta"])) {
    return makeVisual({ kind: "gatte", color: 0xcc7c1c, accentColor: 0xdfa838, slotPriority: 40 });
  }
  if (hasAny(n, ["kathal", "jackfruit"])) {
    return makeVisual({ kind: "kathal", color: 0x8a3210, accentColor: 0xb2722c, slotPriority: 40 });
  }
  if (hasAny(n, ["mix veg", "mixed vegetable", "veg jalfrezi", "jalfrezi", "sabzi", "poriyal", "thoran", "palya", "foogath", "shaak", "tarkari", "usili", "varuval"])) {
    return makeVisual({ kind: "mix_veg", color: 0x9a5618, accentColor: 0xe87418, slotPriority: 38 });
  }

  // Unknown dish -> plain curry in neutral brown
  return { ...UNKNOWN_CURRY_VISUAL };
}

const NON_MESS_NUTRITION_SOURCES = new Set([
  "open-food-facts",
  "from-packet",
  "gemini-estimate",
  "user-entry"
]);

const NON_MESS_KEYWORD_RE =
  /\b(biscuit|biscuits|cookie|cookies|cracker|crackers|rusk|khari|wafer|wafers|chip|chips|crisp|crisps|namkeen|bhujia|sev|mixture|nachos|popcorn|kurkure|puffcorn|noodle|noodles|ramen|chocolate|choco|protein\s+bar|energy\s+bar|granola\s+bar|chikki|fudge|toffee|candy|gummy|cake|pastry|brownie|muffin|cupcake|donut|doughnut|pizza|cola|soda|soft\s+drink|cold\s+drink|energy\s+drink|bottled?|can|tin|packet|pouch|sachet|tetra|whey|protein\s+shake|milkshake|shake|smoothie|drink|beverage|juice|squash|sharbat|bakery|snack|snacks)\b/i;

function getItemName(item) {
  return String(item?.dish || item?.item || item?.name || "").trim();
}

function shouldUseFallbackShapeRecipe(item, name) {
  if (!item || typeof item !== "object") return false;
  if (item.category && String(item.category).trim()) return true;
  if (item.brand && String(item.brand).trim()) return true;
  const ns = String(item.nutritionSource || "").trim().toLowerCase();
  if (NON_MESS_NUTRITION_SOURCES.has(ns)) return true;
  const src = String(item.source || "").trim().toLowerCase();
  if (src === "packaged" || src === "outside" || src === "off" || src === "packet" || src === "gemini") {
    return true;
  }
  return NON_MESS_KEYWORD_RE.test(name);
}

const PACKAGED_VARIANT_OVERRIDE_RE =
  /\b(packet\s+milk|milk\s+packet|tetra\s+milk|tetra\s+pack|whey|protein\s+shake|mass\s+gainer|amul\s+kool|amul\s+taaza|amul\s+gold|mother\s+dairy\s+milk|nandini\s+milk|ice\s+cream\s+cup|ice\s+cream\s+cone)\b/i;

const FRUIT_ITEM_RE =
  /\b(dragon\s*fruit|pitaya|pitahaya|apple|seb|banana|kela|mango|aam|orange|santra|papaya|papita|watermelon|muskmelon|cantaloupe|melon|pineapple|guava|amrood|pear|nashpati|pomegranate|anar|grapes?|angoor|kiwi|strawberr(?:y|ies)|blueberr(?:y|ies)|berries|chikoo|chickoo|sapota|mosambi|kinnow|custard\s+apple|sitaphal|lychee|litchi|peach|plum|apricot|cherry|avocado|fig|anjeer|jamun|ber|amla|pomelo|cut\s+fruit|fruit\s+salad|sliced\s+fruit|mixed\s+fruit|whole\s+fruit|fruit)\b/i;

const NOT_FRUIT_PRODUCT_RE =
  /\b(juice|shake|milkshake|drink|soda|water|lassi|smoothie|chips?|crisps?|cake|custard|jam|pickle|biscuit|cookie|bar|ice\s*cream|candy|jackfruit|gourd|tinda)\b/i;

const BAD_FRUIT_RECIPE_SHAPES = new Set(["liquid", "bottle", "can", "leaf_pile"]);

const BOWL_UNIT_SET = new Set(["katori", "katoris", "bowl", "bowls"]);
const GLASS_OR_CUP_UNIT_SET = new Set(["glass", "glasses", "cup", "cups"]);
const DRINK_UNIT_SET = new Set([
  "cup",
  "cups",
  "glass",
  "glasses",
  "ml",
  "bottle",
  "bottles",
  "can",
  "cans"
]);

const NON_WET_MESS_KINDS = new Set([
  "paneer_tikka",
  "chicken_tikka",
  "fried_chicken",
  "chicken_dry",
  "fish_fry",
  "paneer_dry",
  "plain_paneer",
  "omelette",
  "boiled_egg",
  "bhel",
  "peanuts",
  "chickpeas",
  "sprouts",
  "corn",
  "boondi",
  "gulab_jamun",
  "rasgulla",
  "jalebi",
  "laddu",
  "barfi",
  "banana",
  "apple",
  "cut_fruit",
  "whole_fruit",
  "salad"
]);

const EXPLICIT_DRINK_NAME_RE =
  /\b(?:tea|chai|coffee|milk|doodh|dudh|buttermilk|chaas|chaach|mattha|lassi|juice|water|soda|cola|coke|pepsi|sprite|thum(?:s|bs)\s+up|fanta|mirinda|limca|maaza|frooti|cold\s+drink|soft\s+drink|energy\s+drink|shake|milkshake|smoothie|lemonade|nimbu\s+pani|shikanji|sharbat)\b/i;

const SOLID_DRINK_WORD_EXCLUDE_RE =
  /\b(?:milk\s+cake|milk\s+barfi|milk\s+burfi|milk\s+bread|dairy\s+milk|tea\s+biscuit|coffee\s+cake|ice\s+cream)\b/i;

const NON_WET_NAME_EXCEPTION_RE =
  /\b(?:rice|chawal|pulao|pulav|biryani|khichdi|pongal|poha|upma|oats|daliya|dalia|cornflakes|muesli|quinoa|noodles?|maggi|maggie|yippee|ramen|chowmein|pasta|macaroni|roti|chapati|chapathi|phulka|fulka|parath?a|parotta|naan|kulcha|puri|poori|bhatur[ae]|bhakri|thepla|dosa|uttapam|uthappam|chilla|cheela|bread|toast|bun|pav|pao|sandwich|burger|roll|wrap|frankie|pizza|idli|vada|wada|samosa|kachori|pakor[ae]|pakod[ae]|bhajiya|bonda|cutlet|tikki|puffs?|patties|patty|momos?|dhokla|papad|papadum|fryums?|chips?|crisps?|kurkure|namkeen|bhujia|bhujiya|sev|mixture|peanuts?|singdana|moongfali|popcorn|biscuits?|cookies?|rusks?|khari|wafers?|chocolate|chikki|cake|pastry|brownie|muffin|doughnut|donut|fries|khakh?ra|mathri|makhana|bhel|bhelpuri|jhalmuri|chaat|salad|kachumber|sprouts|cut\s+fruit|fruit\s+salad|whole\s+fruit|fruit|apple|banana|mango|orange|papaya|watermelon|guava|grapes?|kiwi|pomegranate|dragon\s*fruit|pineapple|melon|muskmelon|pear|chikoo|lychee|omel+et+e|boiled\s+egg|fish\s+fry|fried\s+fish|fried\s+chicken|dry\s+chicken|chicken\s+dry|dry\s+paneer|raw\s+paneer|plain\s+paneer|paneer\s+tikka|tandoori\s+paneer|chicken\s+tikka|tandoori\s+chicken|gulab\s+jamun|rasgulla|jalebi|lad+u|ladoo|barfi|burfi|peda|garam\s+masala|chaat\s+masala|masala\s+powder|curry\s+powder|curry\s+leaves?|sambh?ar\s+powder|rasam\s+powder|spice\s+mix|seasoning)\b/i;

const EXPLICIT_WET_NAME_ALLOW_RE =
  /\b(?:kadhi|kadi|kheer|payasam|sambh?ar\s+vada|vada\s+in\s+sambh?ar|medu\s+vada\s+in\s+sambh?ar|(?:paneer|chicken)\s+tikka\s+(?:masala|gravy|curry))\b/i;

function isFruitItem(item, name) {
  if (item?.form === "fruit" || item?.category === "fruit") return true;
  if (!name) return false;
  return FRUIT_ITEM_RE.test(name) && !NOT_FRUIT_PRODUCT_RE.test(name);
}

function getItemUnits(item) {
  if (!item || typeof item !== "object") return [];
  return [item.unit, item.portionType, item.originalUnit]
    .filter((u) => typeof u === "string" && u.trim())
    .map((u) => u.trim().toLowerCase());
}

function isRasamInGlassOrCup(item, name) {
  if (!name || !/\brasam\b/i.test(name)) return false;
  return getItemUnits(item).some((u) => GLASS_OR_CUP_UNIT_SET.has(u));
}

function isExplicitDrinkName(name) {
  if (!name) return false;
  return EXPLICIT_DRINK_NAME_RE.test(name) && !SOLID_DRINK_WORD_EXCLUDE_RE.test(name);
}

function isDrinkForTray(item, name, messVisual) {
  if (isRasamInGlassOrCup(item, name)) return true;
  if (messVisual?.isDrink === true) return true;
  if (isExplicitDrinkName(name)) return true;
  const units = getItemUnits(item);
  if (
    units.some((u) => DRINK_UNIT_SET.has(u)) &&
    !isWetBowlDishName(name, item?.category || "")
  ) {
    return true;
  }
  return false;
}

function isNonWetTrayException(item, name, messVisual) {
  if (isFruitItem(item, name)) return true;
  if (
    messVisual &&
    (messVisual.isBigArea ||
      messVisual.isBread ||
      messVisual.isSalad ||
      NON_WET_MESS_KINDS.has(messVisual.kind))
  ) {
    return true;
  }
  if (!name) return false;
  if (EXPLICIT_WET_NAME_ALLOW_RE.test(name)) return false;
  return NON_WET_NAME_EXCEPTION_RE.test(name);
}

function isWetCurryForTray(item, name, messVisual) {
  if (isDrinkForTray(item, name, messVisual)) return false;
  if (isNonWetTrayException(item, name, messVisual)) return false;
  if (isWetBowlDishName(name, item?.category || "")) return true;
  return getItemUnits(item).some((u) => BOWL_UNIT_SET.has(u));
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  return { h: h * 60, s, l };
}

function isSensibleCurryFoodColor(hex) {
  if (typeof hex !== "string") return false;
  const clean = hex.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(clean)) return false;
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  const { h, s, l } = rgbToHsl(r, g, b);
  if (l < 0.08 || l > 0.965) return false;
  if (h >= 165 && h <= 325 && s > 0.18) return false;
  if (h >= 75 && h < 165 && (s > 0.78 || l > 0.72)) return false;
  if (s < 0.06 && l < 0.85) return false;
  return true;
}

function pickCurryColorFromRecipe(rawRecipe) {
  const first = rawRecipe?.colors?.[0];
  if (isSensibleCurryFoodColor(first)) {
    return parseInt(first.trim().slice(1), 16);
  }
  return UNKNOWN_CURRY_VISUAL.color;
}

function darkenHexInt(colorInt, factor = 0.8) {
  const r = Math.max(0, Math.min(255, Math.round(((colorInt >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((colorInt >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((colorInt & 255) * factor)));
  return (r << 16) | (g << 8) | b;
}

/**
 * Returns true if the tray has its own procedural 3D model for `name`.
 */
export function hasOwnTrayModel(name) {
  return mapDishToVisual(name).kind !== "unknown_curry";
}

/**
 * Returns true if we should ask /api/food-shape for this item.
 * Never requests shapes for handmade recipes, dishes with their own tray model,
 * or rasam in a glass/cup.
 */
export function shouldRequestFoodShapeRecipe(itemOrName) {
  const isObj = Boolean(itemOrName && typeof itemOrName === "object");
  const name = isObj ? getItemName(itemOrName) : String(itemOrName || "").trim();
  if (!name) return false;
  if (findHandmadeShapeRecipe(name)) return false;
  if (hasOwnTrayModel(name)) return false;
  if (isObj && isRasamInGlassOrCup(itemOrName, name)) return false;
  return true;
}

/**
 * Resolves a validated ShapeRecipe for an item when it has an explicit `shapeRecipe`,
 * matches a handmade packaged/outside recipe, or is an unknown non-mess food.
 * If `mapDishToVisual` gives any model of its own (`kind !== "unknown_curry"`),
 * that model is ALWAYS used regardless of any attached `shapeRecipe` (except
 * explicit packaged variant overrides like "packet milk" or "whey shake").
 */
export function resolveItemShapeRecipe(item, name, messVisual) {
  const resolvedVisual = messVisual || mapDishToVisual(name);
  if (isRasamInGlassOrCup(item, name)) {
    return null;
  }
  if (isWetCurryForTray(item, name, resolvedVisual)) {
    return null;
  }
  const handmade = findHandmadeShapeRecipe(name);
  if (resolvedVisual && resolvedVisual.kind !== "unknown_curry") {
    if (handmade && PACKAGED_VARIANT_OVERRIDE_RE.test(name)) {
      return handmade;
    }
    return null;
  }
  const fruit = isFruitItem(item, name);
  if (fruit) {
    if (
      item?.shapeRecipe &&
      typeof item.shapeRecipe === "object" &&
      !Array.isArray(item.shapeRecipe) &&
      !BAD_FRUIT_RECIPE_SHAPES.has(item.shapeRecipe.baseShape)
    ) {
      return validateShapeRecipe(item.shapeRecipe, name, "fruit");
    }
    return null;
  }
  if (item?.shapeRecipe && typeof item.shapeRecipe === "object" && !Array.isArray(item.shapeRecipe)) {
    return validateShapeRecipe(item.shapeRecipe, name, item.category || "");
  }
  if (handmade) {
    return handmade;
  }
  if (shouldUseFallbackShapeRecipe(item, name)) {
    return getFallbackShapeRecipe(name, item?.category || "");
  }
  return null;
}

function getItemCount(item, visual) {
  const raw = item?.count ?? item?.quantity;
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) {
    if (visual.isBread) {
      return Math.min(MAX_BREAD_COUNT, Math.max(1, Math.round(num)));
    }
    if (visual.kind === "boiled_egg") {
      return Math.min(MAX_EGG_COUNT, Math.max(1, Math.round(num)));
    }
    if (BIG_AREA_COUNTED_KINDS.has(visual.kind) || COUNTABLE_WELL_KINDS.has(visual.kind)) {
      return Math.min(MAX_COUNTED_PIECE_COUNT, Math.max(1, Math.round(num)));
    }
    return num;
  }
  if (visual.isBread) {
    return 1;
  }
  if (
    visual.kind === "boiled_egg" ||
    visual.kind === "idli" ||
    visual.kind === "gulab_jamun" ||
    visual.kind === "rasgulla"
  ) {
    return 2;
  }
  return 1;
}

function getRecipeItemCount(item) {
  const raw = item?.count ?? item?.quantity;
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) {
    return Math.max(1, Math.round(num));
  }
  return 1;
}

function matchesSuggested(item, itemName, suggestedNorm) {
  if (item?.suggested) return true;
  if (!suggestedNorm) return false;
  const nameNorm = normalizeName(itemName);
  if (!nameNorm) return false;
  return nameNorm === suggestedNorm || nameNorm.includes(suggestedNorm) || suggestedNorm.includes(nameNorm);
}

function makeRecipeVisualStub(recipe) {
  const placement = derivePlacement(recipe.baseShape);
  const firstColorHex = recipe.colors?.[0] || "#DFC9A4";
  const colorNum = parseInt(firstColorHex.replace(/^#/, ""), 16);
  const accentHex = recipe.colors?.[1] || firstColorHex;
  const accentNum = parseInt(accentHex.replace(/^#/, ""), 16);
  return {
    kind: "recipe_shape",
    baseShape: recipe.baseShape,
    color: Number.isFinite(colorNum) ? colorNum : 0xdfc9a4,
    accentColor: Number.isFinite(accentNum) ? accentNum : 0xccb185,
    isDrink: placement === "glass",
    isBesideTray: placement === "beside_tray",
    isBread: false,
    isBigArea: placement === "tray_main",
    isDrySide: placement === "tray_main",
    isCurdLike: false,
    isSmallCondiment: false,
    isEgg: false,
    isSweet: false,
    isSalad: false,
    slotPriority: placement === "tray_well" ? 34 : 50
  };
}

/**
 * Assigns meal items to the 5 steel wells, big compartment, side glass, and beside-tray floor slots.
 * - Preserves all existing mess dish visuals (curries, dals, chapatis, peeled eggs, etc.)
 * - Items with `shapeRecipe`, matching handmade recipes, or unknown non-mess foods render via `recipeGeometry.js`
 * - Drinks (`isDrink` or `placement === "glass"`) fill the steel glass beside the tray
 * - Bottles/cans (`placement === "beside_tray"`) stand neatly beside the tray on the floor plane
 * - Mixed meals (mess + outside + packaged together) render cleanly together
 */
export function buildTrayLayout(items = [], suggestedDish = "") {
  const safeItems = Array.isArray(items) ? items : [];
  const suggestedNorm = normalizeName(suggestedDish);

  const normalized = [];
  for (let i = 0; i < safeItems.length; i += 1) {
    const raw = safeItems[i];
    const name = getItemName(raw);
    if (!name) continue;
    const messVisual = mapDishToVisual(name);
    const recipe = resolveItemShapeRecipe(raw, name, messVisual);
    let visual;
    if (recipe) {
      visual = makeRecipeVisualStub(recipe);
    } else if (isRasamInGlassOrCup(raw, name)) {
      visual = { ...messVisual, isDrink: true, slotPriority: 90 };
    } else if (
      isWetCurryForTray(raw, name, messVisual) &&
      messVisual.kind === "unknown_curry"
    ) {
      const curryColor = pickCurryColorFromRecipe(raw?.shapeRecipe);
      visual = makeVisual({
        ...UNKNOWN_CURRY_VISUAL,
        color: curryColor,
        accentColor: darkenHexInt(curryColor)
      });
    } else {
      visual = messVisual;
    }
    const count = recipe ? getRecipeItemCount(raw) : getItemCount(raw, visual);
    const suggested = matchesSuggested(raw, name, suggestedNorm);
    normalized.push({
      originalIndex: i,
      dish: name,
      label: name,
      visual,
      recipe,
      count,
      suggested
    });
  }

  const drinks = [];
  const besideCandidates = [];
  const bigCandidates = [];
  const curdCandidates = [];
  const wellCandidates = [];

  for (const entry of normalized) {
    if (entry.visual.isDrink) {
      drinks.push(entry);
    } else if (entry.visual.isBesideTray) {
      besideCandidates.push(entry);
    } else if (entry.visual.isBigArea) {
      bigCandidates.push(entry);
    } else if (entry.visual.isCurdLike) {
      curdCandidates.push(entry);
    } else {
      wellCandidates.push(entry);
    }
  }

  const overflow = [];
  const wells = [];
  const usedWells = new Set();

  // 1. Place steel glass (first drink)
  let glass = null;
  const extraDrinks = [];
  if (drinks.length > 0) {
    const d = drinks[0];
    glass = {
      kind: d.visual.kind,
      dish: d.dish,
      label: d.dish,
      visual: d.visual,
      recipe: d.recipe || null,
      count: d.count,
      suggested: d.suggested
    };
    for (let i = 1; i < drinks.length; i += 1) {
      extraDrinks.push(drinks[i]);
    }
  }

  // 1b. Place bottles/cans neatly beside the tray (up to 2 without clipping tray or glass)
  // Extra drinks beyond the primary glass use free besideTray slots before spilling to wells.
  const besideTray = [];
  const maxBeside = 2;
  for (let i = 0; i < besideCandidates.length; i += 1) {
    const b = besideCandidates[i];
    if (besideTray.length < maxBeside) {
      const slotIdx = besideTray.length;
      besideTray.push({
        besideIndex: slotIdx,
        position: getBesideTrayPosition(slotIdx, Boolean(glass)),
        kind: b.visual.kind,
        dish: b.dish,
        label: b.dish,
        visual: b.visual,
        recipe: b.recipe,
        count: b.count,
        suggested: b.suggested
      });
    } else {
      bigCandidates.push(b);
    }
  }
  for (const d of extraDrinks) {
    if (besideTray.length < maxBeside) {
      const slotIdx = besideTray.length;
      besideTray.push({
        besideIndex: slotIdx,
        position: getBesideTrayPosition(slotIdx, Boolean(glass)),
        kind: d.visual.kind,
        dish: d.dish,
        label: d.dish,
        visual: d.visual,
        recipe: d.recipe || null,
        count: d.count,
        suggested: d.suggested
      });
    } else {
      wellCandidates.push(d);
    }
  }

  // 2. Place BIG area (dry foods: breads, grains, snacks, biscuits, papad/fryums)
  // Supports 1 ("full"), 2 ("left"+"right"), 3 ("left"+"center"+"right"),
  // 4 (2x2 grid), and 5-6 (3x2 grid); extras beyond 6 spill into shared wells (never overflow!).
  // Use empty wells before opening a 4th BIG slot by moving well-fitting items out.
  if (bigCandidates.length > 3) {
    const emptyWellCount = Math.max(0, WELLS.length - (curdCandidates.length + wellCandidates.length));
    if (emptyWellCount > 0) {
      const movableIndices = [];
      for (let i = 0; i < bigCandidates.length; i += 1) {
        if (canMoveBigItemToWell(bigCandidates[i])) {
          movableIndices.push(i);
        }
      }
      movableIndices.sort((a, b) => {
        const pd = bigCandidates[a].visual.slotPriority - bigCandidates[b].visual.slotPriority;
        if (pd !== 0) return pd;
        return bigCandidates[b].originalIndex - bigCandidates[a].originalIndex;
      });
      const moveLimit = Math.min(bigCandidates.length - 3, emptyWellCount);
      const movedSet = new Set(movableIndices.slice(0, moveLimit));
      if (movedSet.size > 0) {
        const keptBig = [];
        for (let i = 0; i < bigCandidates.length; i += 1) {
          if (movedSet.has(i)) {
            wellCandidates.push(bigCandidates[i]);
          } else {
            keptBig.push(bigCandidates[i]);
          }
        }
        bigCandidates.length = 0;
        bigCandidates.push(...keptBig);
      }
    }
  }

  const bigArea = [];
  const breads = bigCandidates.filter((c) => c.visual.isBread);
  const drySides = bigCandidates.filter((c) => !c.visual.isBread && c.visual.isDrySide);
  const mainNonBreads = bigCandidates.filter((c) => !c.visual.isBread && !c.visual.isDrySide);

  const chosenBig = [];
  const extraBig = [];

  if (breads.length > 0) {
    chosenBig.push(breads[0]);
    if (mainNonBreads.length > 0) {
      chosenBig.push(mainNonBreads[0]);
      for (let i = 1; i < mainNonBreads.length; i += 1) extraBig.push(mainNonBreads[i]);
    }
    if (drySides.length > 0) {
      chosenBig.push(drySides[0]);
      for (let i = 1; i < drySides.length; i += 1) extraBig.push(drySides[i]);
    }
    for (let i = 1; i < breads.length; i += 1) {
      if (chosenBig.length < 3) chosenBig.push(breads[i]);
      else extraBig.push(breads[i]);
    }
  } else {
    const ordered = [...mainNonBreads, ...drySides];
    for (const c of ordered) {
      if (chosenBig.length < 3) chosenBig.push(c);
      else extraBig.push(c);
    }
  }

  // Fill remaining BIG slots up to 6 so 1..12 items never drop off the tray
  while (chosenBig.length < 6 && extraBig.length > 0) {
    chosenBig.push(extraBig.shift());
  }

  const slotNames =
    chosenBig.length === 1
      ? ["full"]
      : chosenBig.length === 2
        ? ["left", "right"]
        : chosenBig.length === 3
          ? ["left", "center", "right"]
          : chosenBig.length === 4
            ? ["top-left", "top-right", "bottom-left", "bottom-right"]
            : chosenBig.length === 5
              ? ["top-left", "top-center", "top-right", "bottom-left", "bottom-right"]
              : ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"];

  for (let i = 0; i < chosenBig.length; i += 1) {
    const c = chosenBig[i];
    bigArea.push({
      kind: c.visual.kind,
      dish: c.dish,
      label: c.dish,
      visual: c.visual,
      recipe: c.recipe || null,
      count: c.count,
      suggested: c.suggested,
      slot: slotNames[i],
      totalBigSlots: chosenBig.length
    });
  }
  for (const extra of extraBig) {
    wellCandidates.push(extra);
  }

  // 3. Place curd/raita in the large round well (well 4)
  if (curdCandidates.length > 0) {
    const c = curdCandidates[0];
    wells.push({
      wellIndex: 4,
      subSlot: 0,
      subTotal: 1,
      kind: c.visual.kind,
      dish: c.dish,
      label: c.dish,
      visual: c.visual,
      recipe: c.recipe || null,
      count: c.count,
      suggested: c.suggested,
      isSmallCondiment: false
    });
    usedWells.add(4);
    for (let i = 1; i < curdCandidates.length; i += 1) {
      wellCandidates.push(curdCandidates[i]);
    }
  }

  // 4. Sort remaining well items: big/protein curry first, dals, sabzis, eggs, recipe cups/bowls, sweets, condiments
  wellCandidates.sort((a, b) => {
    const pd = b.visual.slotPriority - a.visual.slotPriority;
    if (pd !== 0) return pd;
    return a.originalIndex - b.originalIndex;
  });

  // If well 4 is free and we have boiled eggs (no curd), prefer the large well 4 for real-sized 1-5 peeled eggs
  if (!usedWells.has(4) && curdCandidates.length === 0) {
    const eggIdx = wellCandidates.findIndex((c) => c.visual.kind === "boiled_egg");
    if (eggIdx !== -1) {
      const [eggItem] = wellCandidates.splice(eggIdx, 1);
      wells.push({
        wellIndex: 4,
        subSlot: 0,
        subTotal: 1,
        kind: eggItem.visual.kind,
        dish: eggItem.dish,
        label: eggItem.dish,
        visual: eggItem.visual,
        recipe: eggItem.recipe || null,
        count: eggItem.count,
        suggested: eggItem.suggested,
        isSmallCondiment: false
      });
      usedWells.add(4);
    }
  }

  const openWells = [0, 1, 2, 3, 4].filter((idx) => !usedWells.has(idx));
  const needsSharing = wellCandidates.length > openWells.length;

  // 4a. When sharing is needed and >= 2 condiments exist, group up to 3 condiments in one well (preferring well 3)
  let sharedCondiments = [];
  let remainingCandidates = wellCandidates;
  if (needsSharing) {
    const condiments = wellCandidates.filter((c) => c.visual.isSmallCondiment);
    if (condiments.length >= 2 && openWells.length > 0) {
      sharedCondiments = condiments.slice(0, 3);
      const sharedSet = new Set(sharedCondiments);
      remainingCandidates = wellCandidates.filter((c) => !sharedSet.has(c));
    }
  }

  // Reserve a well (prefer well 3) for grouped condiments if any
  let condimentWellIdx = null;
  if (sharedCondiments.length >= 2) {
    const prefIdx = openWells.indexOf(3);
    condimentWellIdx = prefIdx !== -1 ? openWells.splice(prefIdx, 1)[0] : openWells.pop();
    usedWells.add(condimentWellIdx);
    for (let i = 0; i < sharedCondiments.length; i += 1) {
      const c = sharedCondiments[i];
      wells.push({
        wellIndex: condimentWellIdx,
        subSlot: i,
        subTotal: sharedCondiments.length,
        kind: c.visual.kind,
        dish: c.dish,
        label: c.dish,
        visual: c.visual,
        recipe: c.recipe || null,
        count: c.count,
        suggested: c.suggested,
        isSmallCondiment: true
      });
    }
  }

  // 4b. Fill remaining open wells 1-per-well
  const unplacedWellItems = [];
  for (const item of remainingCandidates) {
    const nextWell = openWells.shift();
    if (nextWell === undefined) {
      unplacedWellItems.push(item);
      continue;
    }
    wells.push({
      wellIndex: nextWell,
      subSlot: 0,
      subTotal: 1,
      kind: item.visual.kind,
      dish: item.dish,
      label: item.dish,
      visual: item.visual,
      recipe: item.recipe || null,
      count: item.count,
      suggested: item.suggested,
      isSmallCondiment: Boolean(item.visual.isSmallCondiment)
    });
    usedWells.add(nextWell);
  }

  // 4c. Share wells sensibly for any remaining items (never drop items from the tray!)
  const addToWell = (wellIdx, item) => {
    const group = wells.filter((w) => w.wellIndex === wellIdx);
    const nextTotal = group.length + 1;
    for (let i = 0; i < group.length; i += 1) {
      group[i].subSlot = i;
      group[i].subTotal = nextTotal;
    }
    wells.push({
      wellIndex: wellIdx,
      subSlot: group.length,
      subTotal: nextTotal,
      kind: item.visual.kind,
      dish: item.dish,
      label: item.dish,
      visual: item.visual,
      recipe: item.recipe || null,
      count: item.count,
      suggested: item.suggested,
      isSmallCondiment: Boolean(item.visual.isSmallCondiment)
    });
  };

  const pairOrder = [3, 2, 4, 1, 0];
  const tripleOrder = [4, 3, 2, 1, 0];
  for (const extra of unplacedWellItems) {
    // First check if a condiment can join a condiment well that has < 3 items
    if (extra.visual.isSmallCondiment) {
      const condTarget = wells.find(
        (w) => w.isSmallCondiment && wells.filter((x) => x.wellIndex === w.wellIndex).length < 3
      );
      if (condTarget) {
        addToWell(condTarget.wellIndex, extra);
        continue;
      }
    }

    // Round 2: pair side-by-side inside a single-occupancy well (3 -> 2 -> 4 -> 1 -> 0)
    let targetWellIdx = null;
    for (const candidateWell of pairOrder) {
      const occupants = wells.filter((w) => w.wellIndex === candidateWell);
      if (occupants.length === 1) {
        targetWellIdx = candidateWell;
        break;
      }
    }

    // Round 3: triple inside a 2-occupancy well (large well 4 first)
    if (targetWellIdx === null) {
      for (const candidateWell of tripleOrder) {
        const occupants = wells.filter((w) => w.wellIndex === candidateWell);
        if (occupants.length === 2) {
          targetWellIdx = candidateWell;
          break;
        }
      }
    }

    // Round 4: least-crowded well (for >12 item plates — smallest dishes share wells cleanly)
    if (targetWellIdx === null) {
      let minCount = Infinity;
      for (const candidateWell of tripleOrder) {
        const occCount = wells.filter((w) => w.wellIndex === candidateWell).length;
        if (occCount < minCount) {
          minCount = occCount;
          targetWellIdx = candidateWell;
        }
      }
    }

    addToWell(targetWellIdx, extra);
  }

  // Keep wells sorted by wellIndex then subSlot for deterministic rendering order
  wells.sort((a, b) => a.wellIndex - b.wellIndex || a.subSlot - b.subSlot);

  return {
    wells,
    bigArea,
    glass,
    besideTray,
    overflow,
    totalPlaced: wells.length + bigArea.length + (glass ? 1 : 0) + besideTray.length
  };
}

const COUNTABLE_RECIPE_SHAPES = new Set([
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
  "packet",
  "stick",
  "roll",
  "wedge",
  "slice",
  "disc",
  "ring",
  "lump"
]);

const COUNTABLE_EXTRA_UNITS = new Set([
  "pieces",
  "piece",
  "slice",
  "slices",
  "packet",
  "packets",
  "small_packet",
  "bottle",
  "bottles",
  "can",
  "cans",
  "bar",
  "bars",
  "cup",
  "cups"
]);

/**
 * Generates an accessible aria-label describing the tray contents.
 * Example: "Tray with 3 chapati, paneer curry, dal and curd"
 */
export function buildTrayAriaLabel(items = []) {
  const safeItems = Array.isArray(items) ? items : [];
  const parts = [];

  for (const item of safeItems) {
    const name = getItemName(item);
    if (!name) continue;
    const messVisual = mapDishToVisual(name);
    const recipe = resolveItemShapeRecipe(item, name, messVisual);
    const lower = name.toLowerCase();
    const rawCount = item?.count ?? item?.quantity;
    const num = Number(rawCount);
    const unit = String(item?.unit || "").toLowerCase();
    const isCountable =
      messVisual.isBread ||
      BIG_AREA_COUNTED_KINDS.has(messVisual.kind) ||
      COUNTABLE_WELL_KINDS.has(messVisual.kind) ||
      (recipe && COUNTABLE_RECIPE_SHAPES.has(recipe.baseShape)) ||
      COUNTABLE_EXTRA_UNITS.has(unit);

    if (isCountable && Number.isFinite(num) && num >= 1) {
      const capFive =
        messVisual.isBread ||
        messVisual.kind === "boiled_egg" ||
        BIG_AREA_COUNTED_KINDS.has(messVisual.kind);
      const capped = capFive ? Math.min(MAX_COUNTED_PIECE_COUNT, Math.round(num)) : Math.round(num);
      parts.push(`${capped} ${lower}`);
    } else {
      parts.push(lower);
    }
  }

  if (parts.length === 0) return "Empty steel tray";
  if (parts.length === 1) return `Tray with ${parts[0]}`;
  if (parts.length === 2) return `Tray with ${parts[0]} and ${parts[1]}`;
  return `Tray with ${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
