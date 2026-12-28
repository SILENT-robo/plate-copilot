import React, { useMemo, useState } from "react";
import { ScaleIcon, UserIcon } from "../components/Icons.jsx";
import { formatShortDate, MEAL_LABELS, MEAL_TYPES } from "../lib/dayBoundary.js";
import { formatNumber } from "../lib/nutrition.js";
import {
  computeSevenDayOverview,
  computeWeeklyFoodGroups
} from "../lib/weekStats.js";
import "./ProgressTab.css";

const SUB_TABS = [
  { id: "overview", label: "Overview" },
  { id: "nutrients", label: "Nutrients" },
  { id: "report", label: "Weekly Report" }
];

function getEntryKg(entry) {
  if (!entry || typeof entry !== "object") return null;
  const val = typeof entry.weightKg === "number" ? entry.weightKg : entry.kg;
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : null;
}

function formatWeightKg(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function CaloriesBarChart({ days, targetKcal }) {
  const width = 320;
  const height = 164;
  const padTop = 18;
  const padRight = 10;
  const padBottom = 28;
  const padLeft = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const validTarget =
    typeof targetKcal === "number" && Number.isFinite(targetKcal) && targetKcal > 0
      ? targetKcal
      : null;

  const maxData = Math.max(0, ...days.map((d) => d.kcal || 0));
  const rawMax = Math.max(maxData, validTarget || 0, 1000);
  const yMax = Math.ceil(rawMax / 500) * 500;

  const slotW = plotW / Math.max(days.length, 1);
  const barW = Math.min(26, slotW * 0.58);
  const baseY = padTop + plotH;

  const targetY =
    validTarget !== null ? baseY - Math.min(1, validTarget / yMax) * plotH : null;

  return (
    <div className="progress-chart-wrap">
      <svg
        className="progress-chart-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="7-day calories bar chart"
      >
        {/* Horizontal gridlines */}
        {[0, 0.5, 1].map((frac) => {
          const y = baseY - frac * plotH;
          const label = formatNumber(yMax * frac);
          return (
            <g key={frac}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke={frac === 0 ? "#cbd5e1" : "#e6ebf2"}
                strokeWidth={frac === 0 ? "1.2" : "1"}
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                fontSize="9.5"
                fill="#526071"
              >
                {label}
              </text>
            </g>
          );
        })}

        {/* Bars */}
        {days.map((day, idx) => {
          const val = Math.max(0, Number(day.kcal) || 0);
          const barH = val > 0 ? Math.max(3, (val / yMax) * plotH) : 0;
          const x = padLeft + idx * slotW + (slotW - barW) / 2;
          const y = baseY - barH;
          const isOver = validTarget !== null && val > validTarget;
          const dayLabel = day.shortDay ? day.shortDay.slice(0, 1) : "";
          return (
            <g key={day.dayKey || idx}>
              <title>
                {day.shortDay}: {formatNumber(val)} kcal
              </title>
              {barH > 0 ? (
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={barH}
                  rx="4"
                  fill={isOver ? "#e59a00" : "#0066ee"}
                />
              ) : (
                <rect
                  x={x}
                  y={baseY - 2}
                  width={barW}
                  height={2}
                  rx="1"
                  fill="#dbe2ec"
                />
              )}
              <text
                x={padLeft + idx * slotW + slotW / 2}
                y={height - 10}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="700"
                fill="#526071"
              >
                {dayLabel}
              </text>
            </g>
          );
        })}

        {/* Dashed Target Line */}
        {targetY !== null && (
          <g>
            <line
              x1={padLeft}
              y1={targetY}
              x2={width - padRight}
              y2={targetY}
              stroke="#0f172a"
              strokeWidth="1.4"
              strokeDasharray="4 3"
              strokeOpacity="0.65"
            />
            <text
              x={width - padRight}
              y={Math.max(10, targetY - 4)}
              textAnchor="end"
              fontSize="9"
              fontWeight="700"
              fill="#0f172a"
            >
              Goal {formatNumber(validTarget)}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}

function WeightLineChart({ entries }) {
  const width = 320;
  const height = 148;
  const padTop = 18;
  const padRight = 14;
  const padBottom = 26;
  const padLeft = 40;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const weights = entries.map((e) => e.weightKg);
  const rawMin = Math.min(...weights);
  const rawMax = Math.max(...weights);
  const span = rawMax - rawMin;
  const yMin = span < 1 ? Math.max(0, Math.floor(rawMin - 1)) : Math.floor(rawMin - 0.5);
  const yMax = span < 1 ? Math.ceil(rawMax + 1) : Math.ceil(rawMax + 0.5);
  const ySpan = Math.max(1, yMax - yMin);

  const points = entries.map((entry, idx) => {
    const x =
      entries.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (entries.length - 1)) * plotW;
    const y = padTop + plotH - ((entry.weightKg - yMin) / ySpan) * plotH;
    return { ...entry, x, y };
  });

  const linePath = points
    .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");

  const areaPath =
    points.length > 1
      ? `${linePath} L${points[points.length - 1].x.toFixed(1)},${(padTop + plotH).toFixed(1)} L${points[0].x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
      : "";

  const firstLabel = formatShortDate(entries[0].dateKey);
  const lastLabel = formatShortDate(entries[entries.length - 1].dateKey);

  return (
    <div className="progress-chart-wrap">
      <svg
        className="progress-chart-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Weight progress line chart"
      >
        {[0, 0.5, 1].map((frac) => {
          const y = padTop + plotH - frac * plotH;
          const val = yMin + frac * ySpan;
          return (
            <g key={frac}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke={frac === 0 ? "#cbd5e1" : "#e6ebf2"}
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                fontSize="9.5"
                fill="#526071"
              >
                {formatWeightKg(val)}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill="#0066ee" fillOpacity="0.1" />}

        {points.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke="#0066ee"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {points.map((pt, idx) => (
          <g key={pt.id || `${pt.dateKey}-${idx}`}>
            <title>
              {formatShortDate(pt.dateKey)}: {formatWeightKg(pt.weightKg)} kg
            </title>
            <circle
              cx={pt.x}
              cy={pt.y}
              r={idx === points.length - 1 ? 4.5 : 3.2}
              fill="#ffffff"
              stroke="#0066ee"
              strokeWidth="2.2"
            />
          </g>
        ))}

        <text x={padLeft} y={height - 8} textAnchor="start" fontSize="9.5" fill="#526071">
          {firstLabel}
        </text>
        {entries.length > 1 && (
          <text
            x={width - padRight}
            y={height - 8}
            textAnchor="end"
            fontSize="9.5"
            fill="#526071"
          >
            {lastLabel}
          </text>
        )}
      </svg>
    </div>
  );
}

export function ProgressTab({
  meals,
  targets,
  waterByDate,
  weightLog = [],
  todayKey,
  onOpenMore,
  onOpenWeight
}) {
  const [activeSubTab, setActiveSubTab] = useState("overview");

  const overview = useMemo(
    () => computeSevenDayOverview(meals, targets, waterByDate, todayKey),
    [meals, targets, waterByDate, todayKey]
  );

  const foodGroups = useMemo(
    () => computeWeeklyFoodGroups(meals, todayKey),
    [meals, todayKey]
  );

  const sortedWeights = useMemo(() => {
    if (!Array.isArray(weightLog) || weightLog.length === 0) return [];
    const normalized = weightLog
      .map((entry) => {
        const weightKg = getEntryKg(entry);
        const dateKey = typeof entry?.dateKey === "string" ? entry.dateKey : "";
        if (weightKg === null || !dateKey) return null;
        return {
          id: entry.id || `${dateKey}-${weightKg}`,
          dateKey,
          weightKg
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    return normalized.slice(-14);
  }, [weightLog]);

  const latestWeight = sortedWeights.length > 0 ? sortedWeights[sortedWeights.length - 1] : null;

  const weakestInsight = useMemo(() => {
    if (!overview.weakestMeal) return "";
    const { mealType } = overview.weakestMeal;
    const stats = overview.mealSlotStats?.[mealType];
    const label = MEAL_LABELS[mealType] || mealType;
    if (!stats) return "";
    if (stats.daysLogged === 0) {
      return `${label} wasn't logged in the last 7 days — quickest win for hitting protein.`;
    }
    if (stats.daysLogged <= 4) {
      return `${label} was logged on ${stats.daysLogged} of 7 days — quickest win for hitting protein.`;
    }
    return `${label} averaged ${formatNumber(stats.avgProtein)} g protein across ${stats.daysLogged} days — an easy spot to boost protein.`;
  }, [overview]);

  const hasTargets =
    targets && typeof targets.kcal === "number" && Number.isFinite(targets.kcal) && targets.kcal > 0;

  const macroRows = [
    {
      key: "carbs",
      label: "Carbs",
      avg: overview.avgCarbs,
      goal: hasTargets && Number.isFinite(targets.carbs) ? Math.round(targets.carbs) : null,
      color: "var(--color-carbs)"
    },
    {
      key: "fat",
      label: "Fat",
      avg: overview.avgFat,
      goal: hasTargets && Number.isFinite(targets.fat) ? Math.round(targets.fat) : null,
      color: "var(--color-fat)"
    },
    {
      key: "protein",
      label: "Protein",
      avg: overview.avgProtein,
      goal: hasTargets && Number.isFinite(targets.protein) ? Math.round(targets.protein) : null,
      color: "var(--color-protein)"
    }
  ];

  const reportRows = [
    {
      key: "vegetables",
      title: "Vegetables",
      count: foodGroups.vegetables,
      desc: "Sabzi, greens, salads, and mixed veg logged.",
      badgeClass: "report-badge-veg"
    },
    {
      key: "fruits",
      title: "Fresh fruits",
      count: foodGroups.fruits,
      desc: "Whole fruits logged across the week.",
      badgeClass: "report-badge-fruit"
    },
    {
      key: "protein",
      title: "Protein foods",
      count: foodGroups.protein,
      desc: "Dal, paneer, eggs, sprouts, curd, meat, and soy.",
      badgeClass: "report-badge-protein"
    },
    {
      key: "treats",
      title: "Mess treats & fried",
      count: foodGroups.treats,
      desc: "Fried snacks, sweets, and packaged treats.",
      badgeClass: "report-badge-treats"
    }
  ];

  return (
    <div className="progress-tab">
      <header className="mfp-header">
        <h1 className="mfp-header-title">Progress</h1>
        {onOpenMore && (
          <button
            type="button"
            className="mfp-avatar-btn"
            aria-label="Open profile and settings"
            onClick={onOpenMore}
          >
            <UserIcon size={20} />
          </button>
        )}
      </header>

      <div className="progress-subtabs" role="tablist" aria-label="Progress views">
        {SUB_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`progress-tab-${tab.id}`}
            aria-selected={activeSubTab === tab.id}
            aria-controls={`progress-panel-${tab.id}`}
            className="progress-subtab"
            onClick={() => setActiveSubTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeSubTab === "overview" && (
        <div
          id="progress-panel-overview"
          role="tabpanel"
          aria-labelledby="progress-tab-overview"
          className="progress-panel"
        >
          {/* Calories (7-day) */}
          <section className="progress-card" aria-labelledby="progress-cal-title">
            <div className="progress-card-head">
              <div>
                <h2 id="progress-cal-title" className="progress-card-title">
                  Calories (7-day)
                </h2>
                <p className="progress-card-sub">
                  {overview.loggedDaysCount > 0
                    ? `Average across ${overview.loggedDaysCount} logged ${
                        overview.loggedDaysCount === 1 ? "day" : "days"
                      }`
                    : "No meals logged in the last 7 days"}
                </p>
              </div>
              <div className="progress-big-stat num">
                <span className="progress-big-value">{formatNumber(overview.avgKcal)}</span>
                <span className="progress-big-unit">kcal avg</span>
              </div>
            </div>

            <CaloriesBarChart
              days={overview.days}
              targetKcal={hasTargets ? targets.kcal : null}
            />

            {overview.loggedDaysCount === 0 && (
              <p className="progress-empty-hint">
                Log meals on Today to see your 7-day calorie trend.
              </p>
            )}
          </section>

          {/* Your week: meal slots */}
          <section className="progress-card" aria-labelledby="progress-slots-title">
            <div className="progress-card-head">
              <div>
                <h2 id="progress-slots-title" className="progress-card-title">
                  Your week: meal slots
                </h2>
                <p className="progress-card-sub">Days logged and averages per meal</p>
              </div>
            </div>

            <ul className="progress-slots-list">
              {MEAL_TYPES.map((type) => {
                const stats = overview.mealSlotStats?.[type] || {
                  daysLogged: 0,
                  avgKcal: 0,
                  avgProtein: 0
                };
                const isWeakest = overview.weakestMeal?.mealType === type;
                const fillPct = Math.min(100, Math.round((stats.daysLogged / 7) * 100));

                return (
                  <li
                    key={type}
                    className={`progress-slot-row${isWeakest ? " progress-slot-row-weak" : ""}`}
                  >
                    <span className="progress-slot-name">{MEAL_LABELS[type]}</span>
                    <span className="progress-slot-days num">{stats.daysLogged} / 7 days</span>
                    <div className="progress-slot-track" aria-hidden="true">
                      <div className="progress-slot-fill" style={{ width: `${fillPct}%` }} />
                    </div>
                    <div className="progress-slot-stats num">
                      <span>
                        {stats.daysLogged > 0
                          ? `Avg ${formatNumber(stats.avgKcal)} kcal · ${formatNumber(stats.avgProtein)} g protein`
                          : "Not logged this week"}
                      </span>
                      {isWeakest && <span>Quickest win</span>}
                    </div>
                  </li>
                );
              })}
            </ul>

            {weakestInsight && (
              <div className="progress-insight-box" role="status">
                {weakestInsight}
              </div>
            )}
          </section>

          {/* Weight */}
          <section className="progress-card" aria-labelledby="progress-weight-title">
            <div className="progress-card-head">
              <div>
                <h2 id="progress-weight-title" className="progress-card-title">
                  Weight
                </h2>
                <p className="progress-card-sub">
                  {latestWeight
                    ? `Latest on ${formatShortDate(latestWeight.dateKey)}`
                    : "Track check-ins privately"}
                </p>
              </div>
              {latestWeight && (
                <div className="progress-big-stat num">
                  <span className="progress-big-value">
                    {formatWeightKg(latestWeight.weightKg)}
                  </span>
                  <span className="progress-big-unit">kg</span>
                </div>
              )}
            </div>

            {sortedWeights.length > 0 ? (
              <>
                <WeightLineChart entries={sortedWeights} />
                {onOpenWeight && (
                  <div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={onOpenWeight}
                    >
                      <ScaleIcon size={18} />
                      <span>Log weight</span>
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="progress-weight-empty">
                <p className="progress-empty-hint">No weight check-ins logged yet.</p>
                {onOpenWeight && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={onOpenWeight}
                  >
                    <ScaleIcon size={18} />
                    <span>Log weight (stored locally)</span>
                  </button>
                )}
              </div>
            )}

            <p className="progress-local-note">Stored only on this device.</p>
          </section>

          {/* Macros (7-day avg) */}
          <section className="progress-card" aria-labelledby="progress-macros-title">
            <div className="progress-card-head">
              <div>
                <h2 id="progress-macros-title" className="progress-card-title">
                  Macros (7-day avg)
                </h2>
                <p className="progress-card-sub">
                  {hasTargets ? "Compared to your daily targets" : "Set targets to compare goals"}
                </p>
              </div>
            </div>

            <div className="progress-macro-list">
              {macroRows.map((row) => {
                const maxVal = row.goal && row.goal > 0 ? row.goal : Math.max(row.avg, 1);
                const pct = row.goal
                  ? Math.min(100, Math.round((row.avg / maxVal) * 100))
                  : row.avg > 0
                    ? 100
                    : 0;

                return (
                  <div key={row.key} className="progress-macro-item">
                    <div className="progress-macro-head">
                      <span className="progress-macro-label">
                        <span
                          className="progress-macro-dot"
                          style={{ backgroundColor: row.color }}
                          aria-hidden="true"
                        />
                        {row.label}
                      </span>
                      <span className="progress-macro-val num">
                        {formatNumber(row.avg)} g
                        {row.goal !== null && (
                          <span className="progress-macro-target">
                            {" "}
                            / {formatNumber(row.goal)} g
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="progress-bar-track" aria-hidden="true">
                      <div
                        className="progress-bar-fill"
                        style={{ width: `${pct}%`, backgroundColor: row.color }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {activeSubTab === "nutrients" && (
        <div
          id="progress-panel-nutrients"
          role="tabpanel"
          aria-labelledby="progress-tab-nutrients"
          className="progress-panel"
        >
          <section className="progress-card" aria-labelledby="progress-nutrients-title">
            <div className="progress-card-head">
              <div>
                <h2 id="progress-nutrients-title" className="progress-card-title">
                  7-day nutrient averages
                </h2>
                <p className="progress-card-sub">
                  {overview.loggedDaysCount > 0
                    ? `Meals averaged over ${overview.loggedDaysCount} logged ${
                        overview.loggedDaysCount === 1 ? "day" : "days"
                      }`
                    : "Log meals to populate your nutrient averages"}
                </p>
              </div>
            </div>

            <div className="progress-table-wrap">
              <table className="progress-table">
                <thead>
                  <tr>
                    <th scope="col">Nutrient</th>
                    <th scope="col">Avg</th>
                    <th scope="col">Goal</th>
                    <th scope="col">Left</th>
                  </tr>
                </thead>
                <tbody className="num">
                  {overview.nutrientsTable.map((row) => {
                    const hasGoal = typeof row.goal === "number" && Number.isFinite(row.goal);
                    const hasLeft = typeof row.left === "number" && Number.isFinite(row.left);
                    const isOver = hasLeft && row.left < 0;

                    return (
                      <tr key={row.key}>
                        <td>{row.label}</td>
                        <td>
                          {formatNumber(row.avg)}{" "}
                          <span className="progress-unit-muted">{row.unit}</span>
                        </td>
                        <td>
                          {hasGoal ? (
                            <>
                              {formatNumber(row.goal)}{" "}
                              <span className="progress-unit-muted">{row.unit}</span>
                            </>
                          ) : (
                            <span className="progress-unit-muted">—</span>
                          )}
                        </td>
                        <td>
                          {hasLeft ? (
                            <span
                              className={isOver ? "progress-left-over" : "progress-left-under"}
                            >
                              {formatNumber(Math.abs(row.left))}{" "}
                              <span className="progress-unit-muted">
                                {row.unit}
                                {isOver ? " over" : ""}
                              </span>
                            </span>
                          ) : (
                            <span className="progress-unit-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {activeSubTab === "report" && (
        <div
          id="progress-panel-report"
          role="tabpanel"
          aria-labelledby="progress-tab-report"
          className="progress-panel"
        >
          <section className="progress-card" aria-labelledby="progress-report-title">
            <div className="report-header">
              <h2 id="progress-report-title" className="progress-card-title">
                My Weekly Report
              </h2>
              <span className="report-range">{foodGroups.rangeLabel}</span>
            </div>

            <ul className="report-list">
              {reportRows.map((row) => (
                <li key={row.key} className="report-row">
                  <span
                    className={`report-badge ${row.badgeClass} num`}
                    aria-label={`${formatNumber(row.count)} logged`}
                  >
                    {formatNumber(row.count)}
                  </span>
                  <div className="report-row-text">
                    <span className="report-row-title">{row.title}</span>
                    <span className="report-row-desc">{row.desc}</span>
                  </div>
                </li>
              ))}
            </ul>

            <p className="progress-local-note num">
              {foodGroups.totalItems > 0
                ? `Counted from ${formatNumber(foodGroups.totalItems)} logged ${
                    foodGroups.totalItems === 1 ? "dish" : "dishes"
                  } this week.`
                : "No dishes logged yet this week. Counts update automatically as you log meals."}
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
