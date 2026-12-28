/**
 * Pure visual mapping, well layout, and accessibility helpers for the 3D steel mess tray.
 * Safe to import in Node tests (no DOM, WebGL, or three.js imports).
 */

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

export const MAX_BREAD_COUNT = 5;
export const MAX_EGG_COUNT = 5;
export const MAX_SMALL_PIECE_COUNT = 5;
export const MAX_COUNTED_PIECE_COUNT = 5;

const BIG_AREA_COUNTED_KINDS = new Set([
  "idli",
  "samosa",
  "vada",
  "kachori",
  "fried_snack",
  "puff"
]);

/**
 * Pure deterministic layout offsets for 1-5 counted pieces inside the BIG compartment
 * (or half-width left/right slot when paired with another BIG-area item).
 * Coordinates are [dx, dz, rotY] relative to the slot center.
 */
export function getBigCountedOffsets(count, hasCompanion = false) {
  const n = Math.min(MAX_COUNTED_PIECE_COUNT, Math.max(1, Math.round(Number(count) || 1)));
  const sx = hasCompanion ? 0.52 : 1;
  const sz = hasCompanion ? 0.88 : 1;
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

export const UNKNOWN_CURRY_VISUAL = Object.freeze({
  kind: "unknown_curry",
  color: 0x7c5b43,
  accentColor: 0x624530,
  isDrink: false,
  isBread: false,
  isBigArea: false,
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
 * Deterministically maps any dish name to a 3D visual descriptor.
 * Unknown dishes map to a plain curry in neutral brown.
 */
export function mapDishToVisual(dishName) {
  const n = normalizeName(dishName);
  if (!n) return { ...UNKNOWN_CURRY_VISUAL };

  // 1. Drinks -> steel glass standing beside the tray (check BEFORE solid foods like mango/banana/butter)
  if (hasAny(n, ["black coffee", "americano"])) {
    return makeVisual({ kind: "coffee", color: 0x2a1810, accentColor: 0x422618, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["black tea", "lemon tea"])) {
    return makeVisual({ kind: "tea", color: 0x6a2c10, accentColor: 0x8f4318, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["cold coffee", "iced coffee"])) {
    return makeVisual({ kind: "coffee", color: 0x7c5236, accentColor: 0x5c3821, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["coffee", "filter coffee"])) {
    return makeVisual({ kind: "coffee", color: 0x643c22, accentColor: 0x875636, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["chai", "tea"])) {
    return makeVisual({ kind: "tea", color: 0x9b643b, accentColor: 0xbe8558, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["buttermilk", "chaas", "chaach", "mattha"])) {
    return makeVisual({ kind: "buttermilk", color: 0xf1eee2, accentColor: 0x4d7d34, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["lassi"])) {
    return makeVisual({ kind: "lassi", color: 0xf6f2e8, accentColor: 0xe6dcc5, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["mango shake", "mango milkshake", "mango juice"])) {
    return makeVisual({ kind: "juice", color: 0xf2b528, accentColor: 0xd99610, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["banana shake", "banana milkshake"])) {
    return makeVisual({ kind: "milk", color: 0xefe5bd, accentColor: 0xd9cca0, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["nimbu pani", "lemonade", "shikanji", "juice", "lime water"])) {
    return makeVisual({ kind: "juice", color: 0xebdf7f, accentColor: 0xd8c852, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["shake", "milkshake", "smoothie"])) {
    return makeVisual({ kind: "milk", color: 0xeed9b0, accentColor: 0xd9bf90, isDrink: true, slotPriority: 90 });
  }
  if (hasAny(n, ["milk", "doodh"]) && !hasAny(n, ["oats", "cornflakes", "porridge", "kheer", "payasam", "seviyan", "chocolate"])) {
    return makeVisual({ kind: "milk", color: 0xf7f5ee, accentColor: 0xede8dc, isDrink: true, slotPriority: 90 });
  }

  // 2. Condiments & small amounts (check BEFORE fruits/paneer/tomato/coconut)
  if (hasAny(n, ["coconut chutney", "nariyal chutney"])) {
    return makeVisual({ kind: "chutney", color: 0xeeece0, accentColor: 0x3b2a1e, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["green chutney", "mint chutney", "pudina chutney", "dhaniya chutney"])) {
    return makeVisual({ kind: "chutney", color: 0x3c7d2c, accentColor: 0x26581c, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["tamarind chutney", "imli chutney", "meethi chutney"])) {
    return makeVisual({ kind: "chutney", color: 0x5c2214, accentColor: 0x3d140a, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["chutney"])) {
    return makeVisual({ kind: "chutney", color: 0x4b7f30, accentColor: 0x2e581a, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["ketchup", "tomato sauce"])) {
    return makeVisual({ kind: "chutney", color: 0xb61d14, accentColor: 0x82100a, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["pickle", "achar", "achaar"])) {
    return makeVisual({ kind: "pickle", color: 0x8e2e0d, accentColor: 0xd48e1a, isSmallCondiment: true, slotPriority: 4 });
  }
  if (hasAny(n, ["peanut butter"])) {
    return makeVisual({ kind: "chutney", color: 0xa66a2e, accentColor: 0x7a4a1a, isSmallCondiment: true, slotPriority: 6 });
  }
  if (hasAny(n, ["jam", "fruit jam"]) && !hasAny(n, ["toast", "bread", "gulab"])) {
    return makeVisual({ kind: "chutney", color: 0x9b1838, accentColor: 0x6e0e25, isSmallCondiment: true, slotPriority: 5 });
  }
  if (hasAny(n, ["butter"]) && !hasAny(n, ["chapati", "roti", "naan", "toast", "bread", "paneer", "chicken", "masala", "pav", "paratha", "peanut"])) {
    return makeVisual({ kind: "butter", color: 0xf4dc76, accentColor: 0xe3c24b, isSmallCondiment: true, slotPriority: 5 });
  }

  // 3. Sweets (check BEFORE rice/curd/fruit so "rice kheer", "fruit custard", "suji halwa" land here)
  if (hasAny(n, ["gulab jamun", "gulab jamoon"])) {
    return makeVisual({ kind: "gulab_jamun", color: 0x5c2410, accentColor: 0xc28a36, isSweet: true, slotPriority: 14 });
  }
  if (hasAny(n, ["rasgulla", "rosogolla"])) {
    return makeVisual({ kind: "rasgulla", color: 0xf5f1e6, accentColor: 0xded3bc, isSweet: true, slotPriority: 14 });
  }
  if (hasAny(n, ["jalebi"])) {
    return makeVisual({ kind: "jalebi", color: 0xe87b12, accentColor: 0xf2a51a, isSweet: true, slotPriority: 14 });
  }
  if (hasAny(n, ["besan laddu", "besan ladoo"])) {
    return makeVisual({ kind: "laddu", color: 0xdca030, accentColor: 0xbe7e18, isSweet: true, slotPriority: 14 });
  }
  if (hasAny(n, ["laddu", "ladoo", "boondi laddu", "motichoor"])) {
    return makeVisual({ kind: "laddu", color: 0xe88b1c, accentColor: 0xc86a0e, isSweet: true, slotPriority: 14 });
  }
  if (hasAny(n, ["gajar halwa", "carrot halwa"])) {
    return makeVisual({ kind: "halwa", color: 0xc84e18, accentColor: 0xede5d2, isSweet: true, slotPriority: 15 });
  }
  if (hasAny(n, ["halwa", "sheera", "rava kesari"])) {
    return makeVisual({ kind: "halwa", color: 0xdca034, accentColor: 0xede5d2, isSweet: true, slotPriority: 15 });
  }
  if (hasAny(n, ["kheer", "payasam", "seviyan"])) {
    return makeVisual({ kind: "kheer", color: 0xf4ead4, accentColor: 0xbf8634, isSweet: true, slotPriority: 15 });
  }
  if (hasAny(n, ["custard"])) {
    return makeVisual({ kind: "custard", color: 0xf5d66b, accentColor: 0xd64f30, isSweet: true, slotPriority: 15 });
  }
  if (hasAny(n, ["ice cream"])) {
    return makeVisual({ kind: "ice_cream", color: 0xf7f1e1, accentColor: 0xe6dac0, isSweet: true, slotPriority: 14 });
  }

  // 4. Fruits (whole / sliced fruit)
  if (hasAny(n, ["banana", "kela"])) {
    return makeVisual({ kind: "banana", color: 0xf0c934, accentColor: 0x6b471e, slotPriority: 18 });
  }
  if (hasAny(n, ["apple", "seb"])) {
    return makeVisual({ kind: "fruit", color: 0xc92c28, accentColor: 0x5c361a, slotPriority: 18 });
  }
  if (hasAny(n, ["orange", "santra", "mango", "papaya", "guava", "pear", "fruit"])) {
    return makeVisual({ kind: "fruit", color: 0xe68422, accentColor: 0x4f7c2c, slotPriority: 18 });
  }

  // 5. Curd & Raita -> large round well (well 4)
  if (hasAny(n, ["boondi raita", "raita"])) {
    return makeVisual({ kind: "raita", color: 0xf2efe4, accentColor: 0xd6a03c, isCurdLike: true, slotPriority: 80 });
  }
  if (hasAny(n, ["curd", "dahi", "yogurt", "yoghurt"]) && !hasAny(n, ["curd rice", "dahi chawal"])) {
    return makeVisual({ kind: "curd", color: 0xf4f1e8, accentColor: 0xe8e2d2, isCurdLike: true, slotPriority: 80 });
  }

  // 6. Salad & Sprouts
  if (hasAny(n, ["sprouts", "moong sprouts", "kala chana sprouts"])) {
    return makeVisual({ kind: "salad", color: 0x8ea848, accentColor: 0xc94238, isSalad: true, slotPriority: 22 });
  }
  if (hasAny(n, ["salad", "kachumber"])) {
    return makeVisual({ kind: "salad", color: 0x5a9a36, accentColor: 0xd63e2f, isSalad: true, slotPriority: 22 });
  }

  // 7. Combo meals & rolls / wraps / sandwiches / bread slices (check BEFORE paneer/egg/chicken/chole)
  if (hasAny(n, ["chole bhature", "chhole bhature"])) {
    return makeVisual({ kind: "puri", color: 0xd49448, accentColor: 0x8a4818, isBread: true, isBigArea: true, slotPriority: 68 });
  }
  if (hasAny(n, ["pav bhaji", "pao bhaji"])) {
    return makeVisual({ kind: "pav_bhaji", color: 0xc44818, accentColor: 0xe8bc7a, isBigArea: true, slotPriority: 68 });
  }
  if (hasAny(n, ["misal pav", "usal pav"])) {
    return makeVisual({ kind: "pav_bhaji", color: 0xb63612, accentColor: 0xe6bb78, isBigArea: true, slotPriority: 66 });
  }
  if (hasAny(n, ["roll", "kathi roll", "wrap"])) {
    return makeVisual({ kind: "roll", color: 0xd49c54, accentColor: 0x9b441e, isBigArea: true, slotPriority: 66 });
  }
  if (hasAny(n, ["burger"])) {
    return makeVisual({ kind: "burger", color: 0xd28b3e, accentColor: 0x5a8c2f, isBigArea: true, slotPriority: 66 });
  }
  if (hasAny(n, ["bread pakora", "bread pakoda"])) {
    return makeVisual({ kind: "samosa", color: 0xc98b2c, accentColor: 0x8a5412, isBigArea: true, slotPriority: 42 });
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
    return makeVisual({ kind: "bread_toast", color: 0xdcb070, accentColor: 0x5c9638, isBread: true, isBigArea: true, slotPriority: 64 });
  }
  if (hasAny(n, ["bread", "toast"])) {
    return makeVisual({ kind: "bread", color: 0xd9a864, accentColor: 0xb07c3c, isBread: true, isBigArea: true, slotPriority: 64 });
  }
  if (hasAny(n, ["cheese slice", "cheese cube", "processed cheese"])) {
    return makeVisual({ kind: "butter", color: 0xf2cb4d, accentColor: 0xdcb030, isSmallCondiment: true, slotPriority: 8 });
  }

  // 8. Flatbreads -> BIG area (real count up to 5)
  if (hasAny(n, ["puri", "poori", "bhatura", "bhature", "bhatoora"])) {
    return makeVisual({ kind: "puri", color: 0xd79a4c, accentColor: 0x9e6322, isBread: true, isBigArea: true, slotPriority: 70 });
  }
  if (hasAny(n, ["paratha", "thepla", "lachha", "laccha"])) {
    return makeVisual({ kind: "paratha", color: 0xcf8e42, accentColor: 0x6e3a16, isBread: true, isBigArea: true, slotPriority: 70 });
  }
  if (hasAny(n, ["dosa"])) {
    return makeVisual({ kind: "dosa", color: 0xcf8d38, accentColor: 0x7e4814, isBread: true, isBigArea: true, slotPriority: 72 });
  }
  if (hasAny(n, ["uttapam", "uthappam", "chilla", "cheela", "gram flour pancake"])) {
    return makeVisual({ kind: "uttapam", color: 0xdcb068, accentColor: 0xc4482a, isBread: true, isBigArea: true, slotPriority: 70 });
  }
  if (hasAny(n, ["naan", "kulcha"])) {
    return makeVisual({ kind: "naan", color: 0xe6c792, accentColor: 0x7a481e, isBread: true, isBigArea: true, slotPriority: 70 });
  }
  if (hasAny(n, ["chapati", "roti", "phulka", "fulka", "bhakri"])) {
    return makeVisual({ kind: "chapati", color: 0xd9a663, accentColor: 0x4a2610, isBread: true, isBigArea: true, slotPriority: 70 });
  }

  // 9. Breakfast & South Indian solids & Rice dishes -> BIG area
  if (hasAny(n, ["idli"])) {
    return makeVisual({ kind: "idli", color: 0xf4f0e4, accentColor: 0xe2dac8, isBigArea: true, slotPriority: 72 });
  }
  if (hasAny(n, ["biryani"])) {
    return makeVisual({ kind: "biryani", color: 0xdf9e34, accentColor: 0x8f3a12, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["peas pulao", "matar pulao", "mattar pulao", "pulao", "pulav"])) {
    return makeVisual({ kind: "pulao", color: 0xefe2be, accentColor: 0x5c8f32, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["lemon rice", "chitranna"])) {
    return makeVisual({ kind: "poha", color: 0xe8bc26, accentColor: 0x9b5a22, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["tamarind rice", "puliyogare", "pulihora"])) {
    return makeVisual({ kind: "biryani", color: 0x9b5220, accentColor: 0x4d220a, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["tomato rice", "tamatar chawal"])) {
    return makeVisual({ kind: "biryani", color: 0xcf5428, accentColor: 0x588228, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["curd rice", "dahi chawal", "thayir sadam"])) {
    return makeVisual({ kind: "rice", color: 0xf5f2e8, accentColor: 0x4f7e2d, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["schezwan"])) {
    return makeVisual({ kind: "biryani", color: 0xb8381c, accentColor: 0x55842c, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["fried rice"])) {
    return makeVisual({ kind: "pulao", color: 0xe6d4a8, accentColor: 0xd46a20, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["jeera rice", "cumin rice"])) {
    return makeVisual({ kind: "rice", color: 0xf3ecd8, accentColor: 0x583c1c, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["khichdi", "pongal"])) {
    return makeVisual({ kind: "upma", color: 0xe5be4e, accentColor: 0x4f7d2d, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["poha"])) {
    return makeVisual({ kind: "poha", color: 0xe0a81c, accentColor: 0xa65a26, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["upma", "sevai", "vermicelli"])) {
    return makeVisual({ kind: "upma", color: 0xebd9a8, accentColor: 0x588630, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["daliya", "dalia", "oats", "porridge", "cornflakes"])) {
    return makeVisual({ kind: "oats", color: 0xe6d8bc, accentColor: 0xbd9c68, isBigArea: true, slotPriority: 62 });
  }
  if (hasAny(n, ["rice", "chawal"])) {
    return makeVisual({ kind: "rice", color: 0xf3ecd8, accentColor: 0xe2d9c2, isBigArea: true, slotPriority: 65 });
  }
  if (hasAny(n, ["chowmein", "noodles", "maggi", "pasta", "macaroni"])) {
    const isWhite = hasAny(n, ["white sauce", "macaroni"]);
    const isRed = hasAny(n, ["red sauce", "masala pasta"]);
    return makeVisual({
      kind: "noodles",
      color: isWhite ? 0xf2e9d0 : isRed ? 0xcf4a24 : 0xdcb45a,
      accentColor: isRed ? 0x55842c : 0xa6541e,
      isBigArea: true,
      slotPriority: 64
    });
  }

  // 10. Fried & dry snacks -> BIG area at natural size (real count up to 5)
  if (hasAny(n, ["medu vada", "uzhunnu vada", "sambar vada", "vada"]) && !hasAny(n, ["batata vada", "aloo vada"])) {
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
  if (hasAny(n, ["pakora", "pakoda", "bhajiya", "kanda bhaji", "bhaji", "bonda", "batata vada", "aloo vada", "cutlet", "tikki"])) {
    return makeVisual({ kind: "fried_snack", color: 0xb87624, accentColor: 0x784610, isBigArea: true, slotPriority: 60 });
  }
  if (hasAny(n, ["french fries", "finger chips", "fries"])) {
    return makeVisual({ kind: "fries", color: 0xe6b83e, accentColor: 0xb8841c, slotPriority: 38 });
  }
  if (hasAny(n, ["dhokla"])) {
    return makeVisual({ kind: "dhokla", color: 0xf0ca36, accentColor: 0x427c28, slotPriority: 40 });
  }
  if (hasAny(n, ["momos"])) {
    return makeVisual({ kind: "idli", color: 0xf2eee2, accentColor: 0xd9cbb4, slotPriority: 40 });
  }
  if (hasAny(n, ["papad"])) {
    return makeVisual({ kind: "papad", color: 0xe2c484, accentColor: 0x9b7034, slotPriority: 16 });
  }
  if (hasAny(n, ["bhel", "bhelpuri", "jhalmuri", "peanuts", "singdana", "moongfali"])) {
    return makeVisual({ kind: "snack_mix", color: 0xc89a4c, accentColor: 0x8f4c1c, slotPriority: 24 });
  }

  // 11. Eggs (boiled eggs, egg curry, omelette, bhurji)
  if (hasAny(n, ["egg curry", "anda curry"])) {
    return makeVisual({ kind: "eggcurry", color: 0x8f2203, accentColor: 0xfaf6ea, isEgg: true, slotPriority: 60 });
  }
  if (hasAny(n, ["omelette", "egg bhurji", "anda bhurji", "scrambled egg"])) {
    return makeVisual({ kind: "omelette", color: 0xeec44c, accentColor: 0xb86e1c, isEgg: true, slotPriority: 58 });
  }
  if (hasAny(n, ["boiled egg", "egg", "anda"])) {
    return makeVisual({ kind: "egg", color: 0xfbf8f0, accentColor: 0xf2a516, isEgg: true, slotPriority: 58 });
  }

  // 12. Paneer dishes
  if (hasAny(n, ["palak paneer", "saag paneer"])) {
    return makeVisual({ kind: "palak_paneer", color: 0x2f6324, accentColor: 0xeed9b0, slotPriority: 58 });
  }
  if (hasAny(n, ["paneer bhurji", "scrambled paneer"])) {
    return makeVisual({ kind: "omelette", color: 0xe6c87a, accentColor: 0xc45824, slotPriority: 56 });
  }
  if (hasAny(n, ["chilli paneer", "paneer tikka", "raw paneer", "plain paneer", "cottage cheese"])) {
    return makeVisual({ kind: "paneer_dry", color: 0x9c3210, accentColor: 0xedc88c, slotPriority: 56 });
  }
  if (hasAny(n, ["paneer"])) {
    return makeVisual({ kind: "paneer", color: 0xa62a04, accentColor: 0xeec27e, slotPriority: 60 });
  }

  // 13. Meat & fish dishes
  if (hasAny(n, ["chicken tikka", "tandoori chicken", "fish fry", "chilli chicken"])) {
    return makeVisual({ kind: "chicken_dry", color: 0xa63c12, accentColor: 0xd97a32, slotPriority: 60 });
  }
  if (hasAny(n, ["butter chicken", "murgh makhani"])) {
    return makeVisual({ kind: "meat_curry", color: 0xc44816, accentColor: 0xedd2a4, slotPriority: 62 });
  }
  if (hasAny(n, ["chicken", "murgh", "fish", "machli"])) {
    return makeVisual({ kind: "meat_curry", color: 0x912c0a, accentColor: 0xd8a878, slotPriority: 62 });
  }

  // 14. Dals & Sambar / Kadhi / Rasam
  if (hasAny(n, ["dal makhani", "kaali dal", "black dal", "urad dal"])) {
    return makeVisual({ kind: "dal_dark", color: 0x4d2214, accentColor: 0xede6d6, slotPriority: 48 });
  }
  if (hasAny(n, ["dal palak", "spinach dal"])) {
    return makeVisual({ kind: "palak", color: 0x426e22, accentColor: 0xe0aa26, slotPriority: 48 });
  }
  if (hasAny(n, ["kadhi"])) {
    return makeVisual({ kind: "kadhi", color: 0xe8bc26, accentColor: 0xc47e18, slotPriority: 48 });
  }
  if (hasAny(n, ["sambar", "sambhar"])) {
    return makeVisual({ kind: "sambar", color: 0xb25414, accentColor: 0xd88824, slotPriority: 50 });
  }
  if (hasAny(n, ["rasam"])) {
    return makeVisual({ kind: "rasam", color: 0x9a2a10, accentColor: 0x3f7a2c, slotPriority: 46 });
  }
  if (hasAny(n, ["dal", "lentil"])) {
    return makeVisual({ kind: "dal", color: 0xdca300, accentColor: 0xf2c230, slotPriority: 48 });
  }

  // 15. Beans & Legumes (Rajma, Chole, Kala Chana, Sukha Chana, Soya)
  if (hasAny(n, ["rajma", "kidney bean"])) {
    return makeVisual({ kind: "rajma", color: 0x6f2214, accentColor: 0x8f2e1c, slotPriority: 54 });
  }
  if (hasAny(n, ["chole", "chhole", "kabuli chana", "chickpea"])) {
    return makeVisual({ kind: "chole", color: 0x8c4d1a, accentColor: 0xc89a4c, slotPriority: 54 });
  }
  if (hasAny(n, ["kala chana", "black chana", "desi chana", "sukha chana", "chana masala", "chana"])) {
    return makeVisual({ kind: "chole", color: 0x5c3618, accentColor: 0x4a2c14, slotPriority: 52 });
  }
  if (hasAny(n, ["soya", "nutrela"])) {
    return makeVisual({ kind: "veg", color: 0x8c3a14, accentColor: 0xc48e54, slotPriority: 54 });
  }

  // 16. Sabzis & Curries
  if (hasAny(n, ["aloo palak", "palak", "spinach", "saag"])) {
    return makeVisual({ kind: "palak", color: 0x336222, accentColor: 0xd8a84e, slotPriority: 38 });
  }
  if (hasAny(n, ["bhindi", "okra", "karela", "bitter gourd", "cabbage", "patta gobhi", "lauki", "ghiya", "turai", "tori", "tinda", "shimla", "capsicum", "methi", "fenugreek"])) {
    return makeVisual({ kind: "green_veg", color: 0x4f7828, accentColor: 0x7aa03e, slotPriority: 36 });
  }
  if (hasAny(n, ["baingan", "brinjal", "eggplant"])) {
    return makeVisual({ kind: "veg", color: 0x6e4220, accentColor: 0xa66e34, slotPriority: 36 });
  }
  if (hasAny(n, ["aloo gobi", "aloo gobhi", "aloo jeera", "jeera aloo", "methi aloo", "dum aloo", "aloo matar", "aloo sabzi", "aloo", "potato", "potatoes"])) {
    return makeVisual({ kind: "veg", color: 0x9c5e18, accentColor: 0xdca444, slotPriority: 36 });
  }
  if (hasAny(n, ["kofta", "korma", "kurma", "manchurian", "mushroom", "kathal", "gatte", "besan gatta", "kootu", "mix veg", "mixed vegetable", "veg", "sabzi", "curry", "masala"])) {
    return makeVisual({ kind: "veg", color: 0x7d420a, accentColor: 0xd98324, slotPriority: 36 });
  }

  // Unknown dish -> plain curry in neutral brown
  return { ...UNKNOWN_CURRY_VISUAL };
}

function getItemName(item) {
  return String(item?.dish || item?.item || item?.name || "").trim();
}

function getItemCount(item, visual) {
  const raw = item?.count ?? item?.quantity;
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) {
    if (visual.isBread) {
      return Math.min(MAX_BREAD_COUNT, Math.max(1, Math.round(num)));
    }
    if (visual.isEgg && visual.kind === "egg") {
      return Math.min(MAX_EGG_COUNT, Math.max(1, Math.round(num)));
    }
    if (["samosa", "vada", "kachori", "puff", "fried_snack", "gulab_jamun", "rasgulla", "laddu", "idli", "banana", "dhokla"].includes(visual.kind)) {
      return Math.min(MAX_COUNTED_PIECE_COUNT, Math.max(1, Math.round(num)));
    }
    return num;
  }
  if (visual.isBread) {
    if (visual.kind === "dosa" || visual.kind === "uttapam" || visual.kind === "roll" || visual.kind === "burger") {
      return 1;
    }
    return 1;
  }
  if (visual.kind === "egg" || visual.kind === "idli" || visual.kind === "gulab_jamun" || visual.kind === "rasgulla") {
    return 2;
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

/**
 * Assigns meal items to the 5 steel wells, big compartment, and side glass deterministically.
 * - Big curry first (well 0 -> well 1 -> well 2 -> well 3)
 * - Curd / raita in large round well (well 4)
 * - Bread shows real count up to 5
 * - Drinks stand in the steel glass beside the tray
 * - Extra items that exceed tray capacity go into `overflow` gracefully
 */
export function buildTrayLayout(items = [], suggestedDish = "") {
  const safeItems = Array.isArray(items) ? items : [];
  const suggestedNorm = normalizeName(suggestedDish);

  const normalized = [];
  for (let i = 0; i < safeItems.length; i += 1) {
    const raw = safeItems[i];
    const name = getItemName(raw);
    if (!name) continue;
    const visual = mapDishToVisual(name);
    const count = getItemCount(raw, visual);
    const suggested = matchesSuggested(raw, name, suggestedNorm);
    normalized.push({
      originalIndex: i,
      dish: name,
      label: name,
      visual,
      count,
      suggested
    });
  }

  const drinks = [];
  const bigCandidates = [];
  const curdCandidates = [];
  const wellCandidates = [];

  for (const entry of normalized) {
    if (entry.visual.isDrink) {
      drinks.push(entry);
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
  if (drinks.length > 0) {
    const d = drinks[0];
    glass = {
      kind: d.visual.kind,
      dish: d.dish,
      label: d.dish,
      visual: d.visual,
      count: d.count,
      suggested: d.suggested
    };
    for (let i = 1; i < drinks.length; i += 1) {
      overflow.push({ dish: drinks[i].dish, count: drinks[i].count });
    }
  }

  // 2. Place BIG area (prefer up to 1 bread + 1 rice/grain; if only 1, it takes full area)
  const bigArea = [];
  const breads = bigCandidates.filter((c) => c.visual.isBread);
  const nonBreads = bigCandidates.filter((c) => !c.visual.isBread);

  if (breads.length > 0 && nonBreads.length > 0) {
    const b = breads[0];
    const r = nonBreads[0];
    bigArea.push({
      kind: b.visual.kind,
      dish: b.dish,
      label: b.dish,
      visual: b.visual,
      count: b.count,
      suggested: b.suggested,
      slot: "left"
    });
    bigArea.push({
      kind: r.visual.kind,
      dish: r.dish,
      label: r.dish,
      visual: r.visual,
      count: r.count,
      suggested: r.suggested,
      slot: "right"
    });
    for (let i = 1; i < breads.length; i += 1) {
      overflow.push({ dish: breads[i].dish, count: breads[i].count });
    }
    for (let i = 1; i < nonBreads.length; i += 1) {
      overflow.push({ dish: nonBreads[i].dish, count: nonBreads[i].count });
    }
  } else if (bigCandidates.length > 0) {
    // Allow pairing a dry snack / idli with a grain or second snack (e.g. idli + vada, poha + samosa)
    const canSplitPair =
      bigCandidates.length >= 2 &&
      breads.length === 0 &&
      (BIG_AREA_COUNTED_KINDS.has(bigCandidates[0].visual.kind) ||
        BIG_AREA_COUNTED_KINDS.has(bigCandidates[1].visual.kind));

    if (canSplitPair) {
      const left = bigCandidates[0];
      const right = bigCandidates[1];
      bigArea.push({
        kind: left.visual.kind,
        dish: left.dish,
        label: left.dish,
        visual: left.visual,
        count: left.count,
        suggested: left.suggested,
        slot: "left"
      });
      bigArea.push({
        kind: right.visual.kind,
        dish: right.dish,
        label: right.dish,
        visual: right.visual,
        count: right.count,
        suggested: right.suggested,
        slot: "right"
      });
      for (let i = 2; i < bigCandidates.length; i += 1) {
        overflow.push({ dish: bigCandidates[i].dish, count: bigCandidates[i].count });
      }
    } else {
      const first = bigCandidates[0];
      bigArea.push({
        kind: first.visual.kind,
        dish: first.dish,
        label: first.dish,
        visual: first.visual,
        count: first.count,
        suggested: first.suggested,
        slot: "full"
      });
      for (let i = 1; i < bigCandidates.length; i += 1) {
        overflow.push({ dish: bigCandidates[i].dish, count: bigCandidates[i].count });
      }
    }
  }

  // 3. Place curd/raita in the large round well (well 4)
  if (curdCandidates.length > 0) {
    const c = curdCandidates[0];
    wells.push({
      wellIndex: 4,
      kind: c.visual.kind,
      dish: c.dish,
      label: c.dish,
      visual: c.visual,
      count: c.count,
      suggested: c.suggested,
      isSmallCondiment: false
    });
    usedWells.add(4);
    for (let i = 1; i < curdCandidates.length; i += 1) {
      wellCandidates.push(curdCandidates[i]);
    }
  }

  // 4. Sort remaining well items: big/protein curry first, dals, sabzis, eggs, snacks, sweets, condiments
  // Stable tie-breaker by original index
  wellCandidates.sort((a, b) => {
    const pd = b.visual.slotPriority - a.visual.slotPriority;
    if (pd !== 0) return pd;
    return a.originalIndex - b.originalIndex;
  });

  // If well 4 is free and we have boiled eggs (no curd), prefer the large well 4 for clean 1-5 layout
  if (!usedWells.has(4) && curdCandidates.length === 0) {
    const eggIdx = wellCandidates.findIndex((c) => c.visual.kind === "egg");
    if (eggIdx !== -1 && (wellCandidates[eggIdx].count >= 3 || (bigArea.length > 0 && wellCandidates.length <= 2))) {
      const [eggItem] = wellCandidates.splice(eggIdx, 1);
      wells.push({
        wellIndex: 4,
        kind: eggItem.visual.kind,
        dish: eggItem.dish,
        label: eggItem.dish,
        visual: eggItem.visual,
        count: eggItem.count,
        suggested: eggItem.suggested,
        isSmallCondiment: false
      });
      usedWells.add(4);
    }
  }

  // Fill top row wells 0, 1, 2, 3 first, then well 4 if still open
  const wellOrder = [0, 1, 2, 3, 4].filter((idx) => !usedWells.has(idx));
  for (const item of wellCandidates) {
    const nextWell = wellOrder.shift();
    if (nextWell === undefined) {
      overflow.push({ dish: item.dish, count: item.count });
      continue;
    }
    wells.push({
      wellIndex: nextWell,
      kind: item.visual.kind,
      dish: item.dish,
      label: item.dish,
      visual: item.visual,
      count: item.count,
      suggested: item.suggested,
      isSmallCondiment: Boolean(item.visual.isSmallCondiment)
    });
    usedWells.add(nextWell);
  }

  // Keep wells sorted by wellIndex for deterministic rendering order
  wells.sort((a, b) => a.wellIndex - b.wellIndex);

  return {
    wells,
    bigArea,
    glass,
    overflow,
    totalPlaced: wells.length + bigArea.length + (glass ? 1 : 0)
  };
}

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
    const visual = mapDishToVisual(name);
    const lower = name.toLowerCase();
    const rawCount = item?.count ?? item?.quantity;
    const num = Number(rawCount);
    const unit = String(item?.unit || "").toLowerCase();
    const isCountable =
      visual.isBread ||
      visual.kind === "egg" ||
      visual.kind === "idli" ||
      visual.kind === "samosa" ||
      visual.kind === "vada" ||
      visual.kind === "kachori" ||
      visual.kind === "puff" ||
      visual.kind === "fried_snack" ||
      visual.kind === "banana" ||
      visual.kind === "gulab_jamun" ||
      visual.kind === "rasgulla" ||
      visual.kind === "laddu" ||
      unit === "pieces" ||
      unit === "piece" ||
      unit === "slice" ||
      unit === "slices";

    if (isCountable && Number.isFinite(num) && num >= 1) {
      const capFive =
        visual.isBread ||
        visual.kind === "egg" ||
        visual.kind === "idli" ||
        visual.kind === "samosa" ||
        visual.kind === "vada" ||
        visual.kind === "kachori" ||
        visual.kind === "puff" ||
        visual.kind === "fried_snack";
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
