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
    // Slight natural tower wobble matching t-tower.webp (single bread sits centered)
    const wobble = safeCount > 1 ? 1 : 0;
    const xOffset = ((rnd() - 0.5) * 0.14 + Math.sin(i * 0.9) * 0.045) * wobble;
    const zOffset = ((rnd() - 0.5) * 0.1 + Math.cos(i * 0.7) * 0.03) * wobble;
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
 * Single shared perspective framing function for BOTH the 2D still canvas and
 * the live 3D Three.js bread stack. Uses post-layout CSS box size and actual
 * device pixel ratio (up to 3, never capped at 2 so 1, 2, 2.625 are exact).
 */
export function computeBreadStackFrame({
  count = 1,
  breadName = "chapati",
  width = 342,
  height = 242,
  pixelRatio = 1
} = {}) {
  const config = buildBreadStackSlices(count, breadName);
  const safeW = Math.max(1, Math.round(Number(width) || 342));
  const safeH = Math.max(1, Math.round(Number(height) || 242));
  const rawDpr = Number(pixelRatio);
  const safeDpr = Number.isFinite(rawDpr) && rawDpr > 0 ? Math.min(3, Math.max(1, rawDpr)) : 1;
  const backingWidth = Math.max(1, Math.round(safeW * safeDpr));
  const backingHeight = Math.max(1, Math.round(safeH * safeDpr));

  const { style, slices } = config;
  const stackH = Math.max(0.28, config.totalHeight);
  const centerY = stackH * 0.5;
  const aspect = Math.max(0.2, safeW / Math.max(1, safeH));
  const fov = 32;
  const halfFovRad = ((fov / 2) * Math.PI) / 180;
  const tanHalfFov = Math.tan(halfFovRad);
  const elev = Math.atan2(0.42, 0.94);
  const cosE = Math.cos(elev);
  const sinE = Math.sin(elev);

  const rxWorld = style.radius * style.ovalX;
  const rzWorld = style.radius;
  const halfExtentY = (stackH * 0.5 + (style.puff || 0) + 0.08) * cosE + rzWorld * sinE;
  const halfExtentX = rxWorld * 1.1;
  const needDistH = (halfExtentY * 1.28) / tanHalfFov + rzWorld * 0.7;
  const needDistW = (halfExtentX * 1.22) / (tanHalfFov * aspect) + rzWorld * 0.7;
  const dist = Math.max(2.2, needDistH, needDistW);

  // Compute camera basis and one perspective foreshortening pass so the stack's
  // projected bounding box sits centered vertically in BOTH 2D and 3D.
  const makeBasis = (camP, tgt) => {
    const fdx = tgt.x - camP.x;
    const fdy = tgt.y - camP.y;
    const fdz = tgt.z - camP.z;
    const fLen = Math.hypot(fdx, fdy, fdz) || 1;
    const fwd = { x: fdx / fLen, y: fdy / fLen, z: fdz / fLen };
    const rLen = Math.hypot(-fwd.z, 0, fwd.x) || 1;
    const rgt = { x: -fwd.z / rLen, y: 0, z: fwd.x / rLen };
    const u = {
      x: rgt.y * fwd.z - rgt.z * fwd.y,
      y: rgt.z * fwd.x - rgt.x * fwd.z,
      z: rgt.x * fwd.y - rgt.y * fwd.x
    };
    return { fwd, rgt, u };
  };
  const makeProjector = (camP, basis) => (wx, wy, wz) => {
    const dx = wx - camP.x;
    const dy = wy - camP.y;
    const dz = wz - camP.z;
    const camX = dx * basis.rgt.x + dy * basis.rgt.y + dz * basis.rgt.z;
    const camY = dx * basis.u.x + dy * basis.u.y + dz * basis.u.z;
    const camZ = dx * basis.fwd.x + dy * basis.fwd.y + dz * basis.fwd.z;
    const depth = Math.max(0.1, camZ);
    const ndcX = camX / (depth * tanHalfFov * aspect);
    const ndcY = camY / (depth * tanHalfFov);
    return {
      px: (ndcX * 0.5 + 0.5) * safeW,
      py: (0.5 - ndcY * 0.5) * safeH,
      scale: (safeH * 0.5) / (depth * tanHalfFov)
    };
  };

  let cameraPos = {
    x: 0,
    y: centerY + dist * sinE,
    z: dist * cosE
  };
  let lookAt = { x: 0, y: centerY, z: 0 };
  let basis = makeBasis(cameraPos, lookAt);
  let projectPoint = makeProjector(cameraPos, basis);

  // Measure preliminary projected vertical center and compensate for near-rim foreshortening
  const preTop = projectPoint(0, stackH, -rzWorld).py;
  const preBot = projectPoint(0, 0, rzWorld).py;
  const preCenterY = (preTop + preBot) * 0.5;
  const midScale = projectPoint(0, centerY, 0).scale || 1;
  // Screen Y increases downward: if projected center is too low (> safeH/2), move camera/lookAt DOWN (-shift)
  const shiftWorldY = -((preCenterY - safeH * 0.5) / midScale) / Math.max(0.2, cosE);
  cameraPos = { x: 0, y: cameraPos.y + shiftWorldY, z: cameraPos.z };
  lookAt = { x: 0, y: lookAt.y + shiftWorldY, z: 0 };
  basis = makeBasis(cameraPos, lookAt);
  projectPoint = makeProjector(cameraPos, basis);

  // Compute projected 2D slice ellipses and overall projected bounding box
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const sliceFrames = slices.map((sl) => {
    const syWorld = sl.y + style.thickness * 0.5;
    const c = projectPoint(sl.xOffset, syWorld, sl.zOffset);
    const leftPt = projectPoint(sl.xOffset - rxWorld, syWorld, sl.zOffset);
    const rightPt = projectPoint(sl.xOffset + rxWorld, syWorld, sl.zOffset);
    const backPt = projectPoint(sl.xOffset, syWorld, sl.zOffset - rzWorld);
    const frontPt = projectPoint(sl.xOffset, syWorld, sl.zOffset + rzWorld);
    const topEdge = projectPoint(sl.xOffset, sl.y + style.thickness, sl.zOffset);
    const botEdge = projectPoint(sl.xOffset, sl.y, sl.zOffset);

    const rx = Math.max(4, Math.abs(rightPt.px - leftPt.px) * 0.5);
    const ry = Math.max(2, Math.abs(frontPt.py - backPt.py) * 0.5);
    const thicknessPx = Math.max(2, Math.abs(botEdge.py - topEdge.py));

    minX = Math.min(minX, c.px - rx);
    maxX = Math.max(maxX, c.px + rx);
    minY = Math.min(minY, c.py - ry - thicknessPx * 0.4);
    maxY = Math.max(maxY, c.py + ry + thicknessPx * 0.6);

    return {
      index: sl.index,
      sx: c.px,
      sy: c.py,
      rx,
      ry,
      thicknessPx,
      seedOffset: sl.seedOffset
    };
  });

  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = 0;
    minY = 0;
    maxY = 0;
  }

  const shadowCenter = projectPoint(0, -0.04, 0);
  const shadowRx = Math.max(4, shadowCenter.scale * rxWorld * 1.15);
  const shadowRy = Math.max(2, shadowRx * sinE * 0.9);

  return {
    config,
    width: safeW,
    height: safeH,
    pixelRatio: safeDpr,
    backingWidth,
    backingHeight,
    aspect,
    fov,
    elev,
    dist,
    centerY,
    cameraPos,
    lookAt,
    shadow: { x: shadowCenter.px, y: shadowCenter.py, rx: shadowRx, ry: shadowRy },
    bounds2d: {
      minX,
      maxX,
      minY,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
      centerX: (minX + maxX) * 0.5,
      centerY: (minY + maxY) * 0.5
    },
    sliceFrames
  };
}

/**
 * Clean 2D canvas fallback matching the live 3D stack size and placement exactly
 * using computeBreadStackFrame().
 */
export function drawBreadStack2D(canvas, { count = 1, breadName = "chapati", width = 342, height = 242, pixelRatio = null } = {}) {
  if (!canvas || typeof canvas.getContext !== "function") return false;
  const dpr = pixelRatio ?? (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  const frame = computeBreadStackFrame({ count, breadName, width, height, pixelRatio: dpr });
  if (frame.config.count === 0) return false;

  canvas.width = frame.backingWidth;
  canvas.height = frame.backingHeight;

  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  ctx.setTransform(frame.pixelRatio, 0, 0, frame.pixelRatio, 0, 0);
  ctx.clearRect(0, 0, frame.width, frame.height);

  const { style, slices } = frame.config;

  // Soft cast shadow on ground using exact projected floor coordinates
  ctx.save();
  ctx.translate(frame.shadow.x, frame.shadow.y);
  ctx.scale(1, Math.max(0.15, frame.shadow.ry / Math.max(1, frame.shadow.rx)));
  const shGrad = ctx.createRadialGradient(0, 0, frame.shadow.rx * 0.1, 0, 0, frame.shadow.rx);
  shGrad.addColorStop(0, "rgba(23, 32, 28, 0.22)");
  shGrad.addColorStop(0.65, "rgba(23, 32, 28, 0.12)");
  shGrad.addColorStop(1, "rgba(23, 32, 28, 0)");
  ctx.fillStyle = shGrad;
  ctx.beginPath();
  ctx.arc(0, 0, frame.shadow.rx, 0, Math.PI * 2);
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
    const sf = frame.sliceFrames[i];
    const { sx, sy, rx, ry, thicknessPx, seedOffset } = sf;
    const isTop = i === slices.length - 1;
    const isSlice = style.shape === "slice";
    const rnd = makeRng(211 + i * 37);

    // Side edge thickness
    ctx.save();
    drawWavyPath(sx, sy + thicknessPx * 0.55, rx * 0.99, ry * 0.98, seedOffset, isSlice);
    ctx.fillStyle = style.edge;
    ctx.fill();
    ctx.restore();

    // Top face with warm shading gradient
    ctx.save();
    drawWavyPath(sx, sy, rx, ry, seedOffset, isSlice);
    const faceGrad = ctx.createLinearGradient(sx - rx, sy - ry, sx + rx, sy + ry);
    faceGrad.addColorStop(0, style.base);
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
