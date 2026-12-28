import React, { useMemo, useState } from "react";
import { getLogicalDayKey } from "../lib/dayBoundary.js";
import { formatAllFourMacrosLine } from "../lib/nutrition.js";
import * as TrayMod from "../tray/index.js";
import {
  Button,
  CloseIcon,
  Disclaimer,
  ScreenFrame,
  TopBar
} from "../ui/index.js";
import { shareOrDownloadReportCard } from "./reportCanvas.js";
import { buildReportCardViewModel } from "./weekLogic.js";
import "./week.css";

function FallbackBreadSvg({ count = 6, breadName = "chapati" }) {
  const layers = Math.min(10, Math.max(1, count));
  const spacing = layers > 1 ? Math.min(14, 130 / (layers - 1)) : 0;
  const baseY = 184;
  return (
    <svg
      width="280"
      height="220"
      viewBox="0 0 280 220"
      role="img"
      aria-label={`A stack of ${count} ${breadName}`}
      style={{ display: "block", maxWidth: "100%", maxHeight: "100%", height: "100%", width: "auto" }}
    >
      <ellipse cx="140" cy={baseY + 18} rx="108" ry="16" fill="rgba(23,32,28,0.14)" />
      {Array.from({ length: layers }).map((_, i) => {
        const y = baseY - i * spacing;
        const wobble = (i % 2 === 0 ? -1 : 1) * 3;
        return (
          <g key={i}>
            <ellipse
              cx={140 + wobble}
              cy={y + 6}
              rx="98"
              ry="22"
              fill={i % 2 === 0 ? "#A6713A" : "#9A6631"}
            />
            <ellipse
              cx={140 + wobble}
              cy={y}
              rx="98"
              ry="22"
              fill={i === layers - 1 ? "#E8BE84" : "#D6A566"}
              stroke="rgba(92,54,18,0.25)"
              strokeWidth="1.2"
            />
          </g>
        );
      })}
    </svg>
  );
}

function renderSplitAverages(averages) {
  const full = `Averages a day: ${formatAllFourMacrosLine(averages)}`;
  const marker = "protein, ";
  const splitAt = full.indexOf(marker);
  if (splitAt === -1) return full;
  const first = full.slice(0, splitAt + "protein,".length);
  const second = full.slice(splitAt + marker.length);
  return (
    <>
      <span className="pc-report-avg-part">{first}</span>{" "}
      <span className="pc-report-avg-part">{second}</span>
    </>
  );
}

export function ReportScreen({
  reportCard = null,
  meals = [],
  menu = null,
  targets = null,
  profile = null,
  preferences = {},
  todayKey = getLogicalDayKey(new Date()),
  onClose
}) {
  const [shareStatus, setShareStatus] = useState("");
  const [isSharing, setIsSharing] = useState(false);

  const model = useMemo(
    () =>
      buildReportCardViewModel({
        reportCard,
        meals,
        menu,
        targets,
        profile,
        preferences,
        todayKey
      }),
    [reportCard, meals, menu, targets, profile, preferences, todayKey]
  );

  const BreadStackView = TrayMod.BreadStackView;
  const TrayView = TrayMod.TrayView;
  const renderBreadStackDataUrl = TrayMod.renderBreadStackDataUrl;

  const hasBread = (model.topBreadStackCount || 0) > 0;
  const headlineLines = Array.isArray(model.cardHeadline)
    ? model.cardHeadline
    : ["Your week.", "One mess."];

  const handleShare = async () => {
    if (isSharing) return;
    setIsSharing(true);
    setShareStatus("Preparing image…");
    try {
      let breadStackDataUrl = null;
      if (hasBread && typeof renderBreadStackDataUrl === "function") {
        try {
          breadStackDataUrl = await renderBreadStackDataUrl({
            count: model.topBreadStackCount,
            breadName: model.topBreadName || "chapati",
            width: 684,
            height: 484
          });
        } catch {
          breadStackDataUrl = null;
        }
      }

      const outcome = await shareOrDownloadReportCard({
        reportCard: model,
        breadStackDataUrl
      });
      if (outcome === "downloaded") {
        setShareStatus("Saved mess-report-card.png");
      } else {
        setShareStatus("");
      }
    } catch {
      setShareStatus("Could not make the picture.");
    } finally {
      setIsSharing(false);
    }
  };

  return (
    <div className="pc-report-screen-bg">
      <ScreenFrame screenKey="report" className="pc-report-screen">
        <TopBar
          title="Mess report card"
          right={
            <button
              type="button"
              className="pc-topbar-icon-btn"
              aria-label="Close report card"
              onClick={onClose}
            >
              <CloseIcon size={22} />
            </button>
          }
        />

        {model.needsMoreDays ? (
          <>
            <div className="pc-body" style={{ gap: "18px", justifyContent: "center" }}>
              <h1 className="pc-report-heading" style={{ fontSize: "40px", letterSpacing: "-1.4px" }}>
                A few more days first.
              </h1>
              <p className="pc-sentence pc-sentence--lg" style={{ color: "var(--ink)" }}>
                Your mess report card needs at least 3 logged days to be ready.
                {model.loggedDaysCount > 0
                  ? ` You have logged ${model.loggedDaysCount} ${
                      model.loggedDaysCount === 1 ? "day" : "days"
                    } so far.`
                  : " Log a few meals and come back."}
              </p>
            </div>
            <footer className="pc-footer">
              <Button variant="primary" onClick={onClose}>
                Back to this week
              </Button>
              <Disclaimer />
            </footer>
          </>
        ) : (
          <>
            <h1 className="pc-report-heading">
              {headlineLines.map((line, idx) => (
                <React.Fragment key={idx}>
                  {idx > 0 && <br />}
                  {line}
                </React.Fragment>
              ))}
            </h1>

            <div className="pc-report-visual">
              {hasBread ? (
                typeof BreadStackView === "function" ? (
                  <BreadStackView
                    count={model.topBreadStackCount}
                    breadName={model.topBreadName || "chapati"}
                    width="100%"
                    height="100%"
                    className="pc-report-bread-stack"
                  />
                ) : (
                  <FallbackBreadSvg
                    count={model.topBreadStackCount}
                    breadName={model.topBreadName || "chapati"}
                  />
                )
              ) : typeof TrayView === "function" ? (
                <TrayView
                  items={model.bestPlateItems || []}
                  width={306}
                  height={229}
                  interactive={false}
                />
              ) : null}
            </div>

            <dl className="pc-report-stats">
              <div className="pc-report-stat-row">
                <dt className="pc-report-stat-label">Best plate</dt>
                <dd className="pc-report-stat-value">{model.bestPlate}</dd>
              </div>
              <div className="pc-report-stat-row">
                <dt className="pc-report-stat-label">Most eaten</dt>
                <dd className="pc-report-stat-value">{model.mostEaten}</dd>
              </div>
              <div className="pc-report-stat-row">
                <dt className="pc-report-stat-label">Never touched</dt>
                <dd className="pc-report-stat-value">{model.neverTouched}</dd>
              </div>
              <div className="pc-report-stat-row">
                <dt className="pc-report-stat-label">Fried snack evenings</dt>
                <dd className="pc-report-stat-value">{model.friedSnackEvenings}</dd>
              </div>
            </dl>

            {model.dailyAverages && (
              <p className="pc-report-averages">
                {renderSplitAverages(model.dailyAverages)}
              </p>
            )}

            <footer className="pc-footer" style={{ paddingTop: "8px" }}>
              <Button variant="primary" onClick={handleShare} disabled={isSharing}>
                {shareStatus || "Send to the hostel group"}
              </Button>
              <p className="pc-report-privacy">
                No weight, targets or allergies in the picture.
              </p>
              <Disclaimer />
            </footer>
          </>
        )}
      </ScreenFrame>
    </div>
  );
}

export default ReportScreen;
