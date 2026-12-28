import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");
const tokensPath = path.join(clientRoot, "src/styles/tokens.css");
const globalPath = path.join(clientRoot, "src/styles/global.css");
const uiCssPath = path.join(clientRoot, "src/ui/ui.css");
const uiIndexPath = path.join(clientRoot, "src/ui/index.js");

const readText = (filePath) => fs.readFileSync(filePath, "utf8");

test("tokens.css defines exact storyboard hex palette and self-hosted fonts only", () => {
  const css = readText(tokensPath);

  assert.match(css, /@import\s+["']@fontsource-variable\/schibsted-grotesk["']/);
  assert.match(css, /@import\s+["']@fontsource\/mukta\/400\.css["']/);
  assert.match(css, /@import\s+["']@fontsource\/mukta\/500\.css["']/);
  assert.match(css, /@import\s+["']@fontsource\/mukta\/600\.css["']/);
  assert.match(css, /@import\s+["']@fontsource\/mukta\/700\.css["']/);

  assert.match(css, /--ink:\s*#17201C\b/i);
  assert.match(css, /--muted:\s*#5A655F\b/i);
  assert.match(css, /--line:\s*#DCE1DE\b/i);
  assert.match(css, /--soft:\s*#F0F3F1\b/i);
  assert.match(css, /--page:\s*#FFFFFF\b/i);
  assert.match(css, /--danger:\s*#A92A1E\b/i);
  assert.match(css, /--marker:\s*#FFE04D\b/i);

  assert.match(
    css,
    /--font-sans:\s*'Schibsted Grotesk Variable',\s*'Schibsted Grotesk',\s*'Mukta',\s*system-ui,\s*sans-serif/
  );

  // Zero external font URLs or CDNs
  assert.doesNotMatch(css, /https?:\/\//i);
  assert.doesNotMatch(css, /fonts\.googleapis\.com/i);
  assert.doesNotMatch(css, /fonts\.gstatic\.com/i);
});

test("tokens.css includes responsive fit rules for 360x740 and 320x640 screens", () => {
  const css = readText(tokensPath);

  assert.match(css, /@media\s*\(max-height:\s*760px\)/);
  assert.match(css, /@media\s*\(max-height:\s*660px\)/);
  assert.match(css, /@media\s*\(max-width:\s*350px\)/);

  // Tray shrinks progressively on shorter viewports
  assert.match(css, /--pc-tray-h:\s*229px/);
  assert.match(css, /--pc-tray-h:\s*176px/);
  assert.match(css, /--pc-tray-h:\s*136px/);
});

test("ui.css implements exact marker, button, and command bar storyboard rules", () => {
  const css = readText(uiCssPath);

  // Marker flat highlight with uneven corners
  assert.match(css, /\.pc-marker\s*\{[^}]*background:\s*var\(--marker\)/s);
  assert.match(css, /\.pc-marker\s*\{[^}]*padding:\s*1px 9px 3px/s);
  assert.match(css, /\.pc-marker\s*\{[^}]*margin-left:\s*-9px/s);
  assert.match(css, /\.pc-marker\s*\{[^}]*border-radius:\s*3px 10px 4px 9px/s);
  assert.match(css, /box-decoration-break:\s*clone/);

  // Buttons: 54px min-height, 14px radius, 17px bold
  assert.match(css, /\.pc-btn\s*\{[^}]*min-height:\s*var\(--pc-btn-h,\s*54px\)/s);
  assert.match(css, /\.pc-btn\s*\{[^}]*border-radius:\s*14px/s);
  assert.match(css, /\.pc-btn\s*\{[^}]*font-size:\s*17px/s);
  assert.match(css, /\.pc-btn\s*\{[^}]*font-weight:\s*700/s);

  // CommandBar idle & input styling
  assert.match(css, /\.pc-command-bar-idle\s*\{[^}]*border-radius:\s*28px/s);
  assert.match(css, /\.pc-command-bar-idle\s*\{[^}]*background:\s*var\(--soft\)/s);
  assert.match(css, /\.pc-camera-btn\s*\{[^}]*border-radius:\s*28px/s);
  assert.match(css, /\.pc-command-bar-input\s*\{[^}]*border:\s*2px solid var\(--ink\)/s);
  assert.match(css, /\.pc-send-btn\s*\{[^}]*width:\s*44px/s);

  // Zero gradients, shadows, or external URLs in shared UI styles
  assert.doesNotMatch(css, /linear-gradient|radial-gradient/i);
  assert.doesNotMatch(css, /box-shadow\s*:(?!\s*none)/i);
  assert.doesNotMatch(css, /https?:\/\//i);
});

test("global.css has zero external font URLs and aligns root palette to storyboard", () => {
  const css = readText(globalPath);

  assert.doesNotMatch(css, /https?:\/\//i);
  assert.doesNotMatch(css, /fonts\.googleapis\.com/i);
  assert.match(css, /color:\s*var\(--ink\)/);
  assert.match(css, /background-color:\s*var\(--page\)/);
  assert.doesNotMatch(css, /\.pc-(screen|topbar|marker|dish-row|btn|command|disclaimer)\b/);
});

test("client/src/ui/index.js exports all contracted UI components and icons", () => {
  const indexSrc = readText(uiIndexPath);

  const requiredExports = [
    "ScreenFrame",
    "TopBar",
    "DishRow",
    "Marker",
    "Button",
    "ButtonRow",
    "Sentence",
    "CommandBar",
    "Disclaimer",
    "DEFAULT_DISCLAIMER",
    "MenuIcon",
    "BackIcon",
    "CloseIcon",
    "CheckIcon",
    "MicIcon",
    "CameraIcon",
    "SendIcon",
    "ChevronRightIcon",
    "PlusIcon",
    "MinusIcon",
  ];

  for (const name of requiredExports) {
    assert.match(
      indexSrc,
      new RegExp(`\\b${name}\\b`),
      `Expected client/src/ui/index.js to export ${name}`
    );
  }

  // Verify every referenced component file exists and contains no external URLs
  const uiDir = path.join(clientRoot, "src/ui");
  const files = fs.readdirSync(uiDir);
  for (const file of files) {
    const content = readText(path.join(uiDir, file));
    assert.doesNotMatch(
      content,
      /https?:\/\//i,
      `External URL found in client/src/ui/${file}`
    );
  }

  // Verify Disclaimer includes exact mandatory copy
  const disclaimerSrc = readText(path.join(uiDir, "Disclaimer.jsx"));
  assert.match(
    disclaimerSrc,
    /Estimates only\. General meal planning, not medical advice\./
  );

  // Verify Icons exports all 10 named functions with aria-hidden
  const iconsSrc = readText(path.join(uiDir, "Icons.jsx"));
  const iconNames = [
    "MenuIcon",
    "BackIcon",
    "CloseIcon",
    "CheckIcon",
    "MicIcon",
    "CameraIcon",
    "SendIcon",
    "ChevronRightIcon",
    "PlusIcon",
    "MinusIcon",
  ];
  for (const name of iconNames) {
    assert.match(iconsSrc, new RegExp(`export function ${name}\\b`));
  }
  const ariaHiddenMatches = iconsSrc.match(/aria-hidden="true"/g) || [];
  assert.equal(ariaHiddenMatches.length, iconNames.length);
});

test("F12: global.css and ui.css disable tabular-nums so commas and full stops never widen", () => {
  const globalCss = readText(globalPath);
  const uiCss = readText(uiCssPath);
  const indexHtml = readText(path.join(clientRoot, "index.html"));

  // No fixed-width tabular-nums anywhere in global.css or ui.css
  assert.doesNotMatch(globalCss, /tabular-nums/i);
  assert.doesNotMatch(uiCss, /tabular-nums/i);

  // body and .num enforce proportional figures and disable OpenType tnum globally
  assert.match(
    globalCss,
    /body\s*\{[^}]*font-variant-numeric:\s*proportional-nums;[^}]*font-feature-settings:\s*"tnum"\s*0,\s*"pnum"\s*1;/s
  );
  assert.match(
    globalCss,
    /\.num\s*\{[^}]*font-variant-numeric:\s*proportional-nums;[^}]*font-feature-settings:\s*"tnum"\s*0,\s*"pnum"\s*1;/s
  );

  // Shared UI value/portion rows use proportional figures
  assert.match(
    uiCss,
    /\.pc-dish-row-portion\s*\{[^}]*font-variant-numeric:\s*proportional-nums;/s
  );
  assert.match(
    uiCss,
    /\.pc-list-row-value\s*\{[^}]*font-variant-numeric:\s*proportional-nums;/s
  );

  // index.html has zero external font or CDN references
  assert.doesNotMatch(indexHtml, /https?:\/\//i);
  assert.doesNotMatch(indexHtml, /fonts\.googleapis\.com/i);
  assert.doesNotMatch(indexHtml, /fonts\.gstatic\.com/i);
});

test("F12: self-hosted fontsource unicode-ranges cover punctuation, digits, ₹, NBSP, and Devanagari", () => {
  const schibstedCss = readText(
    path.resolve(clientRoot, "../node_modules/@fontsource-variable/schibsted-grotesk/index.css")
  );
  // Latin subset includes ASCII space (U+20), comma (U+2C), period (U+2E), digits (U+30-39), NBSP (U+A0)
  assert.match(schibstedCss, /unicode-range:[^;]*U\+20-7E/);
  assert.match(schibstedCss, /unicode-range:[^;]*U\+A0-AC/);
  // Latin-ext subset includes Indian Rupee sign ₹ (U+20B9)
  assert.match(schibstedCss, /unicode-range:[^;]*U\+20B9-20BA/);

  // Mukta 400-700 all cover Devanagari range (दाल, पनीर, चावल, रोटी)
  for (const weight of [400, 500, 600, 700]) {
    const muktaCss = readText(
      path.resolve(clientRoot, `../node_modules/@fontsource/mukta/${weight}.css`)
    );
    assert.match(muktaCss, /unicode-range:[^;]*U\+900-977/);
    assert.match(muktaCss, /unicode-range:[^;]*U\+20B9/);
  }
});

test("Round 5: DishRow wraps long names at 320px and ScreenFrame supports optional persistent bottomBar", () => {
  const uiCss = readText(uiCssPath);
  const screenFrameSrc = readText(path.join(clientRoot, "src/ui/ScreenFrame.jsx"));
  assert.match(uiCss, /\.pc-dish-row-name\s*\{[^}]*overflow-wrap:\s*anywhere/s);
  assert.match(uiCss, /\.pc-dish-row-main\s*\{[^}]*min-width:\s*0/s);
  assert.match(screenFrameSrc, /bottomBar/);
});
