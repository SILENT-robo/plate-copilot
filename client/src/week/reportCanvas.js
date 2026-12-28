import { formatAllFourMacrosLine } from "../lib/nutrition.js";
import { sanitizeReportCardPublicData } from "./weekLogic.js";

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src || typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawFallbackBreadStack(ctx, cx, cy, count = 6, maxHeight = 320) {
  const layers = Math.min(12, Math.max(1, count));
  const availH = Math.max(80, maxHeight - 96);
  const spacing = layers > 1 ? Math.min(18, availH / (layers - 1)) : 0;
  const startY = cy + Math.floor(((layers - 1) * spacing) / 2);

  ctx.save();
  // Ground shadow
  ctx.fillStyle = "rgba(23, 32, 28, 0.14)";
  ctx.beginPath();
  ctx.ellipse(cx, startY + 26, 168, 30, 0, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < layers; i += 1) {
    const y = startY - i * spacing;
    const wobble = (i % 2 === 0 ? -1 : 1) * 4;
    ctx.fillStyle = i % 2 === 0 ? "#A9753E" : "#9E6A34";
    ctx.beginPath();
    ctx.ellipse(cx + wobble, y + 9, 152, 34, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = i === layers - 1 ? "#E8BE84" : i % 2 === 0 ? "#D9A86A" : "#CFA063";
    ctx.beginPath();
    ctx.ellipse(cx + wobble, y, 152, 34, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(92, 54, 18, 0.24)";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Roasted spots on top bread
  const topY = startY - (layers - 1) * spacing;
  const spots = [
    { x: -64, y: -8, rx: 14, ry: 5, rot: -0.2 },
    { x: 22, y: -12, rx: 11, ry: 4.5, rot: 0.3 },
    { x: 68, y: -1, rx: 13, ry: 5, rot: -0.1 },
    { x: -12, y: 8, rx: 16, ry: 6, rot: 0.15 },
    { x: -82, y: 3, rx: 9, ry: 4, rot: 0.4 },
    { x: 18, y: 12, rx: 8, ry: 3.5, rot: -0.3 }
  ];
  ctx.fillStyle = "rgba(96, 52, 16, 0.46)";
  for (const s of spots) {
    ctx.beginPath();
    ctx.ellipse(cx + s.x, topY + s.y, s.rx, s.ry, s.rot, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawFallbackPlate(ctx, cx, cy) {
  ctx.save();
  ctx.fillStyle = "rgba(23, 32, 28, 0.12)";
  ctx.beginPath();
  ctx.ellipse(cx, cy + 56, 178, 38, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#D5DAD7";
  ctx.strokeStyle = "#17201C";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(cx, cy + 20, 170, 56, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Simple flat katori circles inside
  ctx.fillStyle = "#C68B49";
  ctx.beginPath();
  ctx.ellipse(cx - 64, cy + 16, 42, 18, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#E8B75D";
  ctx.beginPath();
  ctx.ellipse(cx + 22, cy + 8, 38, 16, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#F5F2EA";
  ctx.beginPath();
  ctx.ellipse(cx + 80, cy + 28, 32, 14, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const REPORT_CARD_APP_NAME = "Plate Copilot";
const REPORT_CARD_TAGLINE = "Built by a hostel student, for hostel students";

function measureTextWidth(ctx, text, fontPx) {
  if (typeof ctx.measureText === "function") {
    const measured = ctx.measureText(text);
    if (measured && Number.isFinite(measured.width)) return measured.width;
  }
  return String(text).length * fontPx * 0.55;
}

/**
 * Render a privacy-safe 1080×1350 shareable PNG of the Mess report card.
 * STRICT privacy: only allowlisted fields (never weight, targets, allergies, email, or notes).
 * @param {{ reportCard: object, breadStackDataUrl?: string | null }} params
 * @returns {Promise<Blob>}
 */
export async function renderReportCardCanvasBlob({ reportCard, breadStackDataUrl = null }) {
  if (typeof document === "undefined") {
    throw new Error("Canvas rendering requires a browser environment.");
  }

  const safeData = sanitizeReportCardPublicData(reportCard);
  const WIDTH = 1080;
  const HEIGHT = 1350;
  const PAD = 72;

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize 2D canvas context.");
  }

  // Signature #FFE04D background
  ctx.fillStyle = "#FFE04D";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const fontStack = "'Schibsted Grotesk Variable', 'Schibsted Grotesk', 'Mukta', system-ui, sans-serif";

  // Header
  ctx.fillStyle = "#17201C";
  ctx.textBaseline = "top";
  ctx.font = `700 34px ${fontStack}`;
  ctx.textAlign = "left";
  ctx.fillText("Mess report card", PAD, 68);

  if (safeData.rangeLabel) {
    ctx.font = `600 28px ${fontStack}`;
    ctx.textAlign = "right";
    ctx.fillText(String(safeData.rangeLabel), WIDTH - PAD, 72);
    ctx.textAlign = "left";
  }

  // 3-line bold headline
  const lines = Array.isArray(safeData.cardHeadline)
    ? safeData.cardHeadline.slice(0, 3)
    : ["Your week.", "One mess."];
  ctx.fillStyle = "#17201C";
  ctx.font = `800 104px ${fontStack}`;
  let y = 160;
  for (const line of lines) {
    ctx.fillText(String(line), PAD, y);
    y += 106;
  }

  // Center visual: real 3D image if provided, else crisp 2D fallback
  const visualTop = 510;
  const visualH = 340;
  const img = await loadImage(breadStackDataUrl);
  if (img) {
    const scale = Math.min((WIDTH - PAD * 2) / img.width, visualH / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    ctx.drawImage(img, (WIDTH - drawW) / 2, visualTop + (visualH - drawH) / 2, drawW, drawH);
  } else if ((safeData.topBreadStackCount || 0) > 0) {
    drawFallbackBreadStack(ctx, WIDTH / 2, visualTop + visualH / 2 + 6, safeData.topBreadStackCount, visualH);
  } else {
    drawFallbackPlate(ctx, WIDTH / 2, visualTop + visualH / 2 + 6);
  }

  // Strictly privacy-safe stat rows
  const rows = [
    ["Best plate", String(safeData.bestPlate || "—")],
    ["Most eaten", String(safeData.mostEaten || "—")],
    ["Never touched", String(safeData.neverTouched || "None")],
    ["Fried snack evenings", String(safeData.friedSnackEvenings || "0 of 7")]
  ];

  let rowY = 856;
  const rowStep = 64;
  for (const [label, value] of rows) {
    ctx.fillStyle = "#17201C";
    ctx.font = `500 36px ${fontStack}`;
    ctx.textAlign = "left";
    ctx.fillText(label, PAD, rowY);

    ctx.font = `800 36px ${fontStack}`;
    ctx.textAlign = "right";
    ctx.fillText(value, WIDTH - PAD, rowY);

    rowY += rowStep;
  }

  if (safeData.dailyAverages) {
    const avgLine = `Averages a day: ${formatAllFourMacrosLine(safeData.dailyAverages)}`;
    const avgFontPx = 26;
    ctx.fillStyle = "rgba(23, 32, 28, 0.78)";
    ctx.font = `600 ${avgFontPx}px ${fontStack}`;
    ctx.textAlign = "center";
    const maxW = WIDTH - PAD * 2;
    const marker = "protein, ";
    const splitAt = avgLine.indexOf(marker);
    if (measureTextWidth(ctx, avgLine, avgFontPx) > maxW && splitAt !== -1) {
      const first = avgLine.slice(0, splitAt + "protein,".length);
      const second = avgLine.slice(splitAt + marker.length);
      ctx.fillText(first, WIDTH / 2, rowY + 12);
      ctx.fillText(second, WIDTH / 2, rowY + 44);
    } else {
      ctx.fillText(avgLine, WIDTH / 2, rowY + 18);
    }
  }

  // Subtle divider above brand + privacy footer
  ctx.fillStyle = "rgba(23, 32, 28, 0.16)";
  ctx.fillRect(PAD, HEIGHT - 156, WIDTH - PAD * 2, 2);

  // Brand name and small tagline beside it
  const brandY = HEIGHT - 132;
  const sepText = " · ";
  const brandFont = `700 26px ${fontStack}`;
  const tagFont = `500 22px ${fontStack}`;

  ctx.textAlign = "left";
  ctx.font = brandFont;
  const brandW = measureTextWidth(ctx, REPORT_CARD_APP_NAME, 26);
  ctx.font = tagFont;
  const sepW = measureTextWidth(ctx, sepText, 22);
  const tagW = measureTextWidth(ctx, REPORT_CARD_TAGLINE, 22);
  const totalW = brandW + sepW + tagW;
  const startX = Math.max(PAD, (WIDTH - totalW) / 2);

  ctx.fillStyle = "#17201C";
  ctx.font = brandFont;
  ctx.fillText(REPORT_CARD_APP_NAME, startX, brandY);

  ctx.font = tagFont;
  ctx.fillStyle = "rgba(23, 32, 28, 0.55)";
  ctx.fillText(sepText, startX + brandW, brandY + 3);

  ctx.fillStyle = "rgba(23, 32, 28, 0.78)";
  ctx.fillText(REPORT_CARD_TAGLINE, startX + brandW + sepW, brandY + 3);

  // Footer privacy statement
  ctx.textAlign = "center";
  ctx.fillStyle = "#17201C";
  ctx.font = `600 24px ${fontStack}`;
  ctx.fillText("No weight, targets or allergies in the picture.", WIDTH / 2, HEIGHT - 72);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("Failed to export report card PNG."));
      }
    }, "image/png");
  });
}

function triggerDownload(blob, filename = "mess-report-card.png") {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Generate report card PNG and share via Web Share API when supported, else download.
 * @param {{ reportCard: object, breadStackDataUrl?: string | null }} params
 * @returns {Promise<"shared" | "downloaded" | "cancelled">}
 */
export async function shareOrDownloadReportCard({ reportCard, breadStackDataUrl = null }) {
  const blob = await renderReportCardCanvasBlob({ reportCard, breadStackDataUrl });
  const filename = "mess-report-card.png";
  const file =
    typeof File === "function" ? new File([blob], filename, { type: "image/png" }) : null;

  if (
    file &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        files: [file],
        title: "Mess report card"
      });
      return "shared";
    } catch (err) {
      if (err?.name === "AbortError") {
        return "cancelled";
      }
      triggerDownload(blob, filename);
      return "downloaded";
    }
  }

  triggerDownload(blob, filename);
  return "downloaded";
}
