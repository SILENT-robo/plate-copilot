/**
 * Pure bread-stack configuration and crisp 2D canvas fallback renderer.
 * Safe to import in Node tests (zero Three.js or DOM requirement for pure helpers).
 */

export const MAX_STACK_BREADS = 20;

const DEFAULT_STYLE = {
  kind: "chapati",
  label: "chapati",
  shape: "disc",
  base: "#d9a663",
  light: "rgba(236, 196, 132, 0.52)",
  mid: "rgba(196, 146, 84, 0.36)",
  edge: "#b37e40",
  spot: "rgba(74, 38, 16, 0.92)",
  spotSoft: "rgba(110, 60, 26, 0.62)",
  spotCount: 24,
  thickness: 0.055,
  stepY: 0.092,
  radius: 1.0,
  ovalX: 1.0,
  puff: 0
};

/**
 * Clamp a reported bread count to an integer between 0 and MAX_STACK_BREADS (20).
 * @param {number} count
 * @returns {number}
 */
export function clampBreadCount(count) {
  const num = Number(count);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(MAX_STACK_BREADS, Math.max(1, Math.round(num)));
}

/**
 * Map a bread dish name to visual styling matching t-tower.webp and trayModel.js.
 * @param {string} [breadName]
 */
export function getBreadStackStyle(breadName = "chapati") {
  const n = String(breadName || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (/\b(parath?a|thepla|lachha|laccha|aloo\s+paratha|gobi\s+paratha|paneer\s+paratha)\b/.test(n)) {
    return {
      ...DEFAULT_STYLE,
      kind: "paratha",
      label: n || "paratha",
      base: "#cf8e42",
      light: "rgba(232, 178, 100, 0.55)",
      mid: "rgba(176, 112, 48, 0.42)",
      edge: "#9d6228",
      spot: "rgba(92, 46, 16, 0.95)",
      spotSoft: "rgba(128, 68, 28, 0.62)",
      spotCount: 28,
      thickness: 0.072,
      stepY: 0.112
    };
  }

  if (/\b(naan|kulcha|bhatur[ae])\b/.test(n)) {
    return {
      ...DEFAULT_STYLE,
      kind: "naan",
      label: n || "naan",
      base: "#e6c792",
      light: "rgba(250, 232, 192, 0.55)",
      mid: "rgba(202, 162, 102, 0.36)",
      edge: "#c39d62",
      spot: "rgba(86, 48, 20, 0.88)",
      spotSoft: "rgba(120, 72, 30, 0.56)",
      spotCount: 20,
      thickness: 0.085,
      stepY: 0.118,
      ovalX: 1.12
    };
  }

  if (/\b(puri|poori)\b/.test(n)) {
    return {
      ...DEFAULT_STYLE,
      kind: "puri",
      label: n || "puri",
      base: "#d79a4c",
      light: "rgba(242, 196, 120, 0.55)",
      mid: "rgba(190, 126, 52, 0.40)",
      edge: "#aa6e28",
      spot: "rgba(138, 78, 24, 0.72)",
      spotSoft: "rgba(164, 98, 36, 0.48)",
      spotCount: 14,
      thickness: 0.08,
      stepY: 0.13,
      radius: 0.86,
      puff: 0.16
    };
  }

  if (/\bidli\b/.test(n)) {
    return {
      ...DEFAULT_STYLE,
      kind: "idli",
      label: n || "idli",
      shape: "idli",
      base: "#f4f0e4",
      light: "rgba(255, 253, 246, 0.7)",
      mid: "rgba(226, 218, 198, 0.5)",
      edge: "#d7ceb8",
      spot: "rgba(200, 192, 174, 0.3)",
      spotSoft: "rgba(216, 208, 190, 0.2)",
      spotCount: 6,
      thickness: 0.22,
      stepY: 0.24,
      radius: 0.84
    };
  }

  if (/\b(bread|toast|slice|pav)\b/.test(n)) {
    return {
      ...DEFAULT_STYLE,
      kind: "bread",
      label: n || "bread",
      shape: "slice",
      base: "#ebd8b3",
      light: "rgba(252, 242, 218, 0.55)",
      mid: "rgba(218, 194, 152, 0.42)",
      edge: "#b27c3d",
      spot: "rgba(148, 98, 44, 0.45)",
      spotSoft: "rgba(176, 122, 62, 0.3)",
      spotCount: 8,
      thickness: 0.16,
      stepY: 0.168,
      radius: 0.94
    };
  }

  if (/\bdosa\b/.test(n)) {
    return {
      ...DEFAULT_STYLE,
      kind: "dosa",
      label: n || "dosa",
      shape: "disc",
      base: "#cf8d38",
      light: "rgba(232, 174, 88, 0.45)",
      mid: "rgba(176, 112, 38, 0.4)",
      edge: "#9b5d1c",
      spot: "rgba(116, 60, 16, 0.8)",
      spotSoft: "rgba(146, 80, 26, 0.5)",
      spotCount: 24,
      thickness: 0.045,
      stepY: 0.082,
      radius: 1.04
    };
  }

  return { ...DEFAULT_STYLE, label: n || "chapati" };
}

function makeRng(initialSeed = 17) {
  let s = initialSeed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/**
 * Deterministic slice transform array for both 3D and 2D bread stack renderers.
 * @param {number} count
 * @param {string} [breadName]
 */
export function buildBreadStackSlices(count, breadName = "chapati") {
  const safeCount = clampBreadCount(count);
  const style = getBreadStackStyle(breadName);
  const rnd = makeRng(17 + safeCount * 13);

  const slices = [];
  for (let i = 0; i < safeCount; i += 1) {
    const t = safeCount > 1 ? i / (safeCount - 1) : 1;
    // Slight natural tower wobble matching t-tower.webp
    const xOffset = (rnd() - 0.5) * 0.14 + Math.sin(i * 0.9) * 0.045;
    const zOffset = (rnd() - 0.5) * 0.1 + Math.cos(i * 0.7) * 0.03;
    const rotY = (rnd() - 0.5) * Math.PI * 2;
    const tiltX = (rnd() - 0.5) * 0.075;
    const tiltZ = (rnd() - 0.5) * 0.085;
    const shade = 0.88 + 0.12 * (0.4 + 0.6 * t) - (i % 3 === 0 ? 0.045 : 0);
    slices.push({
      index: i,
      y: i * style.stepY,
      xOffset,
      zOffset,
      rotY,
      tiltX,
      tiltZ,
      shade,
      seedOffset: i * 1.37
    });
  }

  return {
    count: safeCount,
    style,
    slices,
    totalHeight: safeCount > 0 ? (safeCount - 1) * style.stepY + style.thickness : 0
  };
}

/**
 * Accessible description for the bread stack.
 * @param {number} count
 * @param {string} [breadName]
 * @returns {string}
 */
export function buildBreadStackAriaLabel(count, breadName = "chapati") {
  const safeCount = clampBreadCount(count);
  const style = getBreadStackStyle(breadName);
  const name = style.label || "chapati";
  if (safeCount === 0) return "No bread stack";
  return `A stack of ${safeCount} ${name}`;
}

/**
 * Clean 2D canvas fallback matching t-tower.webp lighting, wavy rim, toasted spots,
 * and warm cast shadow on a transparent background.
 */
export function drawBreadStack2D(canvas, { count = 1, breadName = "chapati", width = 342, height = 242 } = {}) {
  if (!canvas || typeof canvas.getContext !== "function") return false;
  const config = buildBreadStackSlices(count, breadName);
  if (config.count === 0) return false;

  const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));

  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const { style, slices } = config;
  const cx = width * 0.48;
  const rx = Math.min(width * 0.34, height * 0.46) * style.radius * style.ovalX;
  const ry = rx * (style.shape === "slice" ? 0.42 : 0.30);

  const padTop = Math.max(10, height * 0.08);
  const padBottom = Math.max(12, height * 0.10);
  const topYMin = padTop + ry + 6;
  const bottomYMax = height - padBottom - ry;
  const availableStackH = Math.max(0, bottomYMax - topYMin);
  const maxStep = style.shape === "idli" ? 16 : 11;
  const stepPx = config.count <= 1 ? 0 : Math.min(maxStep, availableStackH / Math.max(1, config.count - 1));
  const actualStackH = stepPx * Math.max(0, config.count - 1);
  const bottomY = bottomYMax - (availableStackH - actualStackH) * 0.5;
  const thicknessPx = Math.max(
    style.shape === "idli" ? 12 : 5,
    Math.min(18, style.shape === "slice" ? 12 : style.shape === "idli" ? 16 : 7.5 + actualStackH * 0.01)
  );

  // Soft cast shadow on ground (warm dark tint that looks crisp on yellow Report card)
  ctx.save();
  ctx.translate(cx + rx * 0.24, bottomY + ry * 0.42);
  ctx.scale(1.06, 0.36);
  const shGrad = ctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx * 1.15);
  shGrad.addColorStop(0, "rgba(23, 32, 28, 0.22)");
  shGrad.addColorStop(0.65, "rgba(23, 32, 28, 0.12)");
  shGrad.addColorStop(1, "rgba(23, 32, 28, 0)");
  ctx.fillStyle = shGrad;
  ctx.beginPath();
  ctx.arc(0, 0, rx * 1.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const drawWavyPath = (ox, oy, radX, radY, phase, isSlice) => {
    ctx.beginPath();
    if (isSlice) {
      const x0 = ox - radX;
      const y0 = oy - radY;
      const w = radX * 2;
      const h = radY * 2;
      const cr = Math.min(12, h * 0.28);
      ctx.roundRect(x0, y0, w, h, cr);
      return;
    }
    const segs = 36;
    for (let j = 0; j <= segs; j += 1) {
      const a = (j / segs) * Math.PI * 2;
      const wobble =
        1 +
        0.025 * Math.sin(a * 3 + phase) +
        0.018 * Math.sin(a * 7 + phase * 1.3);
      const px = ox + Math.cos(a) * radX * wobble;
      const py = oy + Math.sin(a) * radY * wobble + Math.sin(a * 4 + phase) * 3.0;
      if (j === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  };

  for (let i = 0; i < slices.length; i += 1) {
    const sl = slices[i];
    const sy = bottomY - i * stepPx;
    const sx = cx + sl.xOffset * rx * 0.42;
    const isTop = i === slices.length - 1;
    const isSlice = style.shape === "slice";
    const rnd = makeRng(211 + i * 37);

    // Side edge thickness
    ctx.save();
    drawWavyPath(sx, sy + thicknessPx * 0.55, rx * 0.99, ry * 0.98, sl.seedOffset, isSlice);
    ctx.fillStyle = style.edge;
    ctx.fill();
    ctx.restore();

    // Top face with warm shading gradient
    ctx.save();
    drawWavyPath(sx, sy, rx, ry, sl.seedOffset, isSlice);
    const faceGrad = ctx.createLinearGradient(sx - rx, sy - ry, sx + rx, sy + ry);
    faceGrad.addColorStop(0, isTop ? style.base : style.base);
    faceGrad.addColorStop(0.65, style.base);
    faceGrad.addColorStop(1, style.edge);
    ctx.fillStyle = faceGrad;
    ctx.fill();

    // Soft rim highlight on non-idli layers so every chapati edge reads crisply
    if (!isTop) {
      ctx.strokeStyle = "rgba(255, 232, 186, 0.42)";
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }

    // Subtle dark occlusion band between layers for depth
    if (!isTop) {
      ctx.save();
      ctx.clip();
      ctx.fillStyle = "rgba(80, 44, 18, 0.14)";
      ctx.fillRect(sx - rx * 1.2, sy - ry * 1.2, rx * 2.4, ry * 2.4);
      ctx.restore();
    }

    // Toasted spots on top and visible front edges
    ctx.save();
    ctx.clip();
    const spots = isTop ? style.spotCount : Math.max(4, Math.round(style.spotCount * 0.3));
    for (let s = 0; s < spots; s += 1) {
      const a = rnd() * Math.PI * 2;
      const dist = isTop ? Math.sqrt(rnd()) * 0.85 : 0.45 + rnd() * 0.5;
      const spX = sx + Math.cos(a) * rx * dist;
      const spY = sy + Math.sin(a) * ry * dist;
      const spR = (isTop ? 3.5 : 2.8) + rnd() * (isTop ? 6.5 : 4.2);
      ctx.save();
      ctx.translate(spX, spY);
      ctx.scale(1.15, 0.52);
      const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, spR);
      sg.addColorStop(0, style.spot);
      sg.addColorStop(0.55, style.spotSoft);
      sg.addColorStop(1, "rgba(180, 120, 60, 0)");
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(0, 0, spR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
    ctx.restore();
  }

  return true;
}
