import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeBreadStackFrame } from "../src/tray/breadStackConfig.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

test("Item 7: shared computeBreadStackFrame handles 360, 390, 412 px and DPR 1, 2, 2.625 with exact backing size", () => {
  assert.equal(typeof computeBreadStackFrame, "function");

  const widths = [312, 342, 364]; // typical report card box widths inside 360, 390, 412 px phones
  const dprs = [1, 2, 2.625];
  const counts = [1, 4, 10, 20];

  for (const w of widths) {
    const h = Math.round(w * (242 / 342));
    for (const dpr of dprs) {
      for (const count of counts) {
        const frame = computeBreadStackFrame({ count, breadName: "chapati", width: w, height: h, pixelRatio: dpr });
        // Backing pixels MUST match exact DPR (never capped at 2 for 2.625!)
        assert.equal(frame.pixelRatio, dpr, `pixelRatio mismatch at w=${w} dpr=${dpr}`);
        assert.equal(frame.backingWidth, Math.round(w * dpr), `backingWidth at w=${w} dpr=${dpr}`);
        assert.equal(frame.backingHeight, Math.round(h * dpr), `backingHeight at w=${w} dpr=${dpr}`);

        // Camera must be centered horizontally (no upper-right shift)
        assert.equal(frame.cameraPos.x, 0, `cameraPos.x must be 0 at w=${w} count=${count}`);

        // Projected 2D bounds must be centered inside the box and fill a reasonable share (never ~1/3 tiny)
        const b = frame.bounds2d;
        assert.ok(b.minX >= -2 && b.maxX <= w + 2, `horizontal clip at w=${w} count=${count}: ${JSON.stringify(b)}`);
        assert.ok(b.minY >= -2 && b.maxY <= h + 2, `vertical clip at w=${w} count=${count}: ${JSON.stringify(b)}`);
        assert.ok(
          Math.abs(b.centerX - w / 2) <= (count === 1 ? 2 : 12),
          `horizontal center drift at w=${w} count=${count}: centerX=${b.centerX} vs ${w / 2}`
        );
        assert.ok(
          Math.abs(b.centerY - h / 2) <= (count === 1 ? 4 : 14),
          `vertical center drift at w=${w} count=${count}: centerY=${b.centerY} vs ${h / 2}`
        );
        // Either width or height should occupy at least 50% of the box (never tiny 1/3 off to a corner)
        const fillW = b.width / w;
        const fillH = b.height / h;
        assert.ok(
          Math.max(fillW, fillH) >= 0.5,
          `stack too small at w=${w} count=${count}: fillW=${fillW.toFixed(2)} fillH=${fillH.toFixed(2)}`
        );
      }
    }
  }
});

test("Item 7: week.css does not override .pc-bread-stack-layer canvas height to auto, and breadStack3d uses computeBreadStackFrame", () => {
  const weekCss = fs.readFileSync(path.join(clientRoot, "src/week/week.css"), "utf8");
  const bread3d = fs.readFileSync(path.join(clientRoot, "src/tray/breadStack3d.js"), "utf8");
  const breadView = fs.readFileSync(path.join(clientRoot, "src/tray/BreadStackView.jsx"), "utf8");

  assert.doesNotMatch(
    weekCss,
    /\.pc-report-visual\s+canvas[^{]*\{[^}]*height\s*:\s*auto/i,
    "week.css must not collapse .pc-report-visual canvas height to auto"
  );
  assert.match(bread3d, /computeBreadStackFrame/);
  assert.match(bread3d, /resize\s*\(/);
  assert.match(breadView, /useLayoutEffect/);
});
