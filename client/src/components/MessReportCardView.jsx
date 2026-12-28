import React, { useState } from "react";
import { CloseIcon } from "./Icons.jsx";

function ChapatiStackIllustration() {
  const layers = [
    { cy: 132, rx: 94, ry: 22, rotate: -1.5, fill: "#C98D4E", rim: "#9E642A" },
    { cy: 118, rx: 96, ry: 22, rotate: 1.8, fill: "#D49B5C", rim: "#A66A2F" },
    { cy: 104, rx: 93, ry: 22, rotate: -2.2, fill: "#CF9454", rim: "#A2672C" },
    { cy: 90, rx: 95, ry: 22, rotate: 1.2, fill: "#DBA568", rim: "#AB7135" },
    { cy: 76, rx: 92, ry: 22, rotate: -1.0, fill: "#D79E60", rim: "#A86D32" },
    { cy: 62, rx: 94, ry: 22, rotate: 0.6, fill: "#E5B47A", rim: "#B5793C" }
  ];

  const speckles = [
    { cx: 84, cy: 58, rx: 10, ry: 4.5, op: 0.35 },
    { cx: 146, cy: 55, rx: 12, ry: 5, op: 0.32 },
    { cx: 116, cy: 67, rx: 9, ry: 3.5, op: 0.28 },
    { cx: 68, cy: 66, rx: 6, ry: 2.8, op: 0.24 },
    { cx: 168, cy: 64, rx: 7, ry: 3, op: 0.26 },
    { cx: 100, cy: 54, rx: 5, ry: 2.2, op: 0.22 },
    { cx: 132, cy: 62, rx: 4.5, ry: 2, op: 0.22 }
  ];

  return (
    <svg
      width="240"
      height="168"
      viewBox="0 0 240 168"
      fill="none"
      aria-hidden="true"
      style={{ display: "block", margin: "0 auto", maxWidth: "100%" }}
    >
      <ellipse cx="120" cy="148" rx="92" ry="12" fill="#D9BF2B" />

      {layers.map((layer, index) => (
        <g key={index} transform={`rotate(${layer.rotate} 120 ${layer.cy})`}>
          <ellipse
            cx="120"
            cy={layer.cy + 5}
            rx={layer.rx}
            ry={layer.ry}
            fill={layer.rim}
          />
          <ellipse
            cx="120"
            cy={layer.cy}
            rx={layer.rx}
            ry={layer.ry}
            fill={layer.fill}
            stroke="#8B5420"
            strokeWidth="1.2"
          />
        </g>
      ))}

      <g transform="rotate(0.6 120 62)">
        {speckles.map((spot, idx) => (
          <ellipse
            key={idx}
            cx={spot.cx}
            cy={spot.cy}
            rx={spot.rx}
            ry={spot.ry}
            fill="#8D521B"
            opacity={spot.op}
          />
        ))}
        <circle cx="96" cy="64" r="1.8" fill="#5D3310" opacity="0.55" />
        <circle cx="152" cy="61" r="1.6" fill="#5D3310" opacity="0.5" />
        <circle cx="125" cy="53" r="1.4" fill="#5D3310" opacity="0.45" />
        <circle cx="77" cy="60" r="1.2" fill="#5D3310" opacity="0.45" />
      </g>
    </svg>
  );
}

function getHeadlineLines(rawHeadline) {
  if (Array.isArray(rawHeadline)) {
    return rawHeadline.map((line) => String(line || "").trim()).filter(Boolean);
  }
  if (typeof rawHeadline === "string" && rawHeadline.trim()) {
    return rawHeadline
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }
  return ["Your week.", "One mess."];
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function MessReportCardView({ reportCard, onClose, onShareImage }) {
  const [shareStatus, setShareStatus] = useState("");
  const [isSharing, setIsSharing] = useState(false);

  const headlineLines = getHeadlineLines(reportCard?.cardHeadline);
  const stats = [
    { label: "Best plate", value: reportCard?.bestPlate || "—" },
    { label: "Most eaten", value: reportCard?.mostEaten || "—" },
    { label: "Never touched", value: reportCard?.neverTouched || "—" },
    {
      label: "Fried snack evenings",
      value:
        reportCard?.friedSnackEvenings === 0 || reportCard?.friedSnackEvenings
          ? String(reportCard.friedSnackEvenings)
          : "—"
    }
  ];

  const handleShare = async () => {
    if (isSharing) return;
    setIsSharing(true);
    setShareStatus("Sharing...");

    try {
      if (onShareImage) {
        await onShareImage();
        setShareStatus("");
        return;
      }

      const mod = await import("../lib/messReportCard.js");
      const output = await mod.renderReportCardPng(reportCard);
      const blob = output instanceof Blob ? output : output?.blob;
      if (!(blob instanceof Blob)) {
        throw new Error("Could not generate report card image.");
      }

      const filename = "mess-report-card.png";
      const file =
        typeof File === "function"
          ? new File([blob], filename, { type: "image/png" })
          : null;

      if (
        file &&
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          files: [file],
          title: "Mess report card"
        });
        setShareStatus("");
      } else {
        triggerDownload(blob, filename);
        setShareStatus("Saved image");
      }
    } catch (err) {
      if (err?.name === "AbortError") {
        setShareStatus("");
      } else {
        setShareStatus("Could not share image");
      }
    } finally {
      setIsSharing(false);
    }
  };

  return (
    <div
      className="pc-report-card-bg"
      style={{
        width: "100%",
        minHeight: "100dvh",
        background: "#F6DC43",
        color: "#1A1A1A"
      }}
    >
      <div
        className="pc-report-card-inner"
        style={{
          width: "100%",
          maxWidth: "var(--container-max, 600px)",
          minHeight: "100dvh",
          margin: "0 auto",
          padding: "12px 20px calc(24px + env(safe-area-inset-bottom, 0px))",
          display: "flex",
          flexDirection: "column",
          boxSizing: "border-box"
        }}
      >
        <header
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: "18px"
          }}
        >
          <span style={{ fontSize: "15px", fontWeight: 600, color: "#1A1A1A" }}>
            Mess report card
          </span>
          <button
            type="button"
            onClick={() => onClose?.()}
            aria-label="Close report card"
            style={{
              minWidth: "44px",
              minHeight: "44px",
              marginRight: "-10px",
              border: "none",
              background: "transparent",
              color: "#1A1A1A",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              borderRadius: "999px",
              padding: 0
            }}
          >
            <CloseIcon size={22} />
          </button>
        </header>

        <h1
          style={{
            margin: "0 0 18px",
            fontSize: "clamp(36px, 11vw, 50px)",
            fontWeight: 800,
            lineHeight: 0.98,
            letterSpacing: "-0.03em",
            color: "#1A1A1A"
          }}
        >
          {headlineLines.map((line, idx) => (
            <span key={idx} style={{ display: "block" }}>
              {line}
            </span>
          ))}
        </h1>

        <div style={{ margin: "12px 0 24px" }}>
          <ChapatiStackIllustration />
        </div>

        <dl
          style={{
            margin: "0 0 24px",
            display: "flex",
            flexDirection: "column",
            gap: "12px"
          }}
        >
          {stats.map((row) => (
            <div
              key={row.label}
              style={{
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                gap: "16px"
              }}
            >
              <dt
                style={{
                  fontSize: "14px",
                  fontWeight: 500,
                  color: "#1A1A1A",
                  opacity: 0.78
                }}
              >
                {row.label}
              </dt>
              <dd
                style={{
                  margin: 0,
                  fontSize: "15px",
                  fontWeight: 700,
                  color: "#1A1A1A",
                  textAlign: "right",
                  fontVariantNumeric: "tabular-nums"
                }}
              >
                {row.value}
              </dd>
            </div>
          ))}
        </dl>

        <div style={{ marginTop: "auto", paddingTop: "8px" }}>
          <button
            type="button"
            onClick={handleShare}
            disabled={isSharing}
            style={{
              width: "100%",
              minHeight: "52px",
              borderRadius: "12px",
              border: "none",
              background: "#1A1A1A",
              color: "#FFFFFF",
              fontSize: "16px",
              fontWeight: 700,
              cursor: isSharing ? "wait" : "pointer",
              opacity: isSharing ? 0.85 : 1,
              fontFamily: "inherit"
            }}
          >
            {shareStatus || "Send to the hostel group"}
          </button>

          <p
            style={{
              margin: "12px 0 0",
              textAlign: "center",
              fontSize: "12px",
              lineHeight: 1.35,
              color: "#1A1A1A",
              opacity: 0.72
            }}
          >
            No weight, targets or allergies in the picture.
          </p>
        </div>
      </div>
    </div>
  );
}

export default MessReportCardView;
