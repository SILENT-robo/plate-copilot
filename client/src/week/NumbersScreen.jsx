import React, { useEffect, useMemo, useRef, useState } from "react";
import { formatShortDate, getLogicalDayKey, MEAL_LABELS, MEAL_TYPES } from "../lib/dayBoundary.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { formatNumber } from "../lib/nutrition.js";
import {
  Button,
  ButtonRow,
  Disclaimer,
  ScreenFrame,
  TopBar
} from "../ui/index.js";
import { computeNumbersModel, formatWeightKg } from "./weekLogic.js";
import "./week.css";

function WeightTrendSvg({ chart }) {
  if (!chart || chart.entries.length === 0) return null;

  return (
    <svg
      className="pc-weight-chart-svg"
      viewBox={`0 0 ${chart.width} ${chart.height}`}
      role="img"
      aria-label="Weight trend chart"
    >
      {chart.yTicks.map((tick) => (
        <g key={tick.frac}>
          <line
            x1={chart.padLeft}
            y1={tick.y}
            x2={chart.width - chart.padRight}
            y2={tick.y}
            stroke="var(--line)"
            strokeWidth="1"
          />
          <text
            x={chart.padLeft - 8}
            y={tick.y + 4}
            textAnchor="end"
            fontSize="11"
            fontWeight="500"
            fill="var(--muted)"
          >
            {tick.label}
          </text>
        </g>
      ))}

      {chart.points.length > 1 && (
        <path
          d={chart.linePath}
          fill="none"
          stroke="var(--ink)"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {chart.points.map((pt, idx) => (
        <g key={pt.id || `${pt.dateKey}-${idx}`}>
          <title>
            {formatShortDate(pt.dateKey)}: {formatWeightKg(pt.weightKg)} kg
          </title>
          <circle
            cx={pt.x}
            cy={pt.y}
            r={idx === chart.points.length - 1 ? 5 : 3.5}
            fill="var(--ink)"
          />
        </g>
      ))}

      <text
        x={chart.padLeft}
        y={chart.height - 6}
        textAnchor="start"
        fontSize="11"
        fontWeight="500"
        fill="var(--muted)"
      >
        {chart.firstLabel}
      </text>
      {chart.entries.length > 1 && (
        <text
          x={chart.width - chart.padRight}
          y={chart.height - 6}
          textAnchor="end"
          fontSize="11"
          fontWeight="500"
          fill="var(--muted)"
        >
          {chart.lastLabel}
        </text>
      )}
    </svg>
  );
}

export function NumbersScreen({
  meals = [],
  targets = null,
  waterByDate = {},
  weightLog = [],
  todayKey = getLogicalDayKey(new Date()),
  initialFocus = null,
  onBack,
  onAddWeight
}) {
  const model = useMemo(
    () =>
      computeNumbersModel({
        meals,
        targets,
        waterByDate,
        weightLog,
        todayKey
      }),
    [meals, targets, waterByDate, weightLog, todayKey]
  );

  const latestWeight = model.weightChart.latest;
  const [isEditingWeight, setIsEditingWeight] = useState(initialFocus === "weight");
  const [weightInput, setWeightInput] = useState(
    latestWeight ? formatWeightKg(latestWeight.weightKg) : ""
  );
  const [weightError, setWeightError] = useState("");
  const weightSectionRef = useRef(null);
  const weightInputRef = useRef(null);

  useEffect(() => {
    if (initialFocus === "weight") {
      setIsEditingWeight(true);
      setWeightInput(latestWeight ? formatWeightKg(latestWeight.weightKg) : "");
      window.setTimeout(() => {
        weightSectionRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
        weightInputRef.current?.focus?.();
      }, 60);
    }
  }, [initialFocus]);

  const handleOpenWeightForm = () => {
    setWeightError("");
    setWeightInput(latestWeight ? formatWeightKg(latestWeight.weightKg) : "");
    setIsEditingWeight(true);
    window.setTimeout(() => {
      weightInputRef.current?.focus?.();
    }, 30);
  };

  const handleSaveWeight = (e) => {
    e?.preventDefault();
    const parsed = Number.parseFloat(String(weightInput).trim());
    if (!Number.isFinite(parsed) || parsed < 20 || parsed > 300) {
      setWeightError("Enter a weight between 20 and 300 kg.");
      return;
    }
    setWeightError("");
    onAddWeight?.(Math.round(parsed * 10) / 10, todayKey);
    setIsEditingWeight(false);
  };

  const subtitle =
    model.loggedDaysCount > 0
      ? `Averages over the ${model.loggedDaysCount} ${
          model.loggedDaysCount === 1 ? "day" : "days"
        } you logged.`
      : "No meals logged in the last 7 days.";

  const foodGroupRows = [
    { key: "vegetables", title: "Vegetables", sub: "Sabzi, greens, salads, and mixed veg", count: model.foodGroups.vegetables },
    { key: "fruits", title: "Fresh fruits", sub: "Whole fruits logged this week", count: model.foodGroups.fruits },
    { key: "protein", title: "Protein foods", sub: "Dal, paneer, eggs, sprouts, curd, meat, and soy", count: model.foodGroups.protein },
    { key: "treats", title: "Mess treats & fried", sub: "Fried snacks, sweets, and packaged treats", count: model.foodGroups.treats }
  ];

  return (
    <ScreenFrame screenKey={`numbers-${initialFocus || "all"}`} scrollBody={false}>
      <TopBar onBack={onBack} backLabel="Back" title="More numbers" />

      <div className="pc-body" style={{ gap: "20px" }}>
        <h1 className="pc-week-sr-only" tabIndex={-1} data-screen-heading="">
          More numbers
        </h1>

        <p className="pc-sentence pc-sentence--muted" style={{ fontSize: "15px" }}>
          {subtitle}
        </p>

        {/* Core storyboard Numbers list — exact visual rhythm of Numbers.png */}
        <div className="pc-list" aria-label="7-day summary numbers">
          {model.nutrientsTable.map((row) => (
            <div key={row.key} className="pc-list-row">
              <span className="pc-list-row-title">{row.label}</span>
              <span className="pc-list-row-value">{row.valueText}</span>
            </div>
          ))}

          <div className="pc-list-row">
            <span className="pc-list-row-title">Water</span>
            <span className="pc-list-row-value">{model.waterValueText}</span>
          </div>

          <div className="pc-list-row">
            <span className="pc-list-row-title">Vegetables</span>
            <span className="pc-list-row-value">
              {`${model.vegDaysCount} of ${formatNumberUnit(7, "days")}`}
            </span>
          </div>

          <div className="pc-list-row">
            <span className="pc-list-row-title">Fruit</span>
            <span className="pc-list-row-value">
              {`${model.fruitDaysCount} of ${formatNumberUnit(7, "days")}`}
            </span>
          </div>

          <button
            type="button"
            className="pc-list-row"
            onClick={handleOpenWeightForm}
            aria-label={
              latestWeight
                ? `Weight ${formatWeightKg(latestWeight.weightKg)} kg. Last added ${formatShortDate(latestWeight.dateKey)}. Tap to add or update.`
                : "Weight. Tap to add."
            }
          >
            <span className="pc-list-row-title">
              Weight
              {latestWeight && (
                <span className="pc-list-row-sub">
                  Last added {formatShortDate(latestWeight.dateKey)}
                </span>
              )}
            </span>
            <span className="pc-list-row-value">
              {latestWeight
                ? formatNumberUnit(formatWeightKg(latestWeight.weightKg), "kg")
                : "Add"}
            </span>
          </button>
        </div>

        {/* Weight trend + inline add/edit form */}
        <section
          ref={weightSectionRef}
          className="pc-numbers-section"
          aria-labelledby="pc-weight-heading"
        >
          <h2 id="pc-weight-heading" className="pc-numbers-section-title">
            Weight trend
          </h2>

          {model.weightChart.entries.length > 0 ? (
            <WeightTrendSvg chart={model.weightChart} />
          ) : (
            <p className="pc-sentence pc-sentence--muted" style={{ fontSize: "15px" }}>
              No weight check-ins logged yet.
            </p>
          )}

          {isEditingWeight ? (
            <form className="pc-weight-form" onSubmit={handleSaveWeight}>
              <label className="pc-field">
                <span>Weight for {formatShortDate(todayKey)} (kg)</span>
                <input
                  ref={weightInputRef}
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min="20"
                  max="300"
                  className="pc-input"
                  value={weightInput}
                  onChange={(e) => {
                    setWeightInput(e.target.value);
                    if (weightError) setWeightError("");
                  }}
                  placeholder="e.g. 68"
                />
              </label>
              {weightError && (
                <p
                  className="pc-sentence"
                  role="alert"
                  style={{ color: "var(--danger)", fontSize: "14px" }}
                >
                  {weightError}
                </p>
              )}
              <ButtonRow>
                <Button variant="primary" type="submit">
                  Save weight
                </Button>
                <Button variant="secondary" onClick={() => setIsEditingWeight(false)}>
                  Cancel
                </Button>
              </ButtonRow>
            </form>
          ) : (
            onAddWeight && (
              <div>
                <Button variant="secondary" onClick={handleOpenWeightForm}>
                  {latestWeight ? "Log weight" : "Add weight"}
                </Button>
              </div>
            )
          )}

          <p className="pc-weight-local-note">Stored only on this device.</p>
        </section>

        {/* Detailed averages vs targets table (from legacy ProgressTab Nutrients sub-tab) */}
        <section className="pc-numbers-section" aria-labelledby="pc-nutrients-detail-heading">
          <h2 id="pc-nutrients-detail-heading" className="pc-numbers-section-title">
            Avg, goal and left
          </h2>
          <table className="pc-numbers-table">
            <thead>
              <tr>
                <th scope="col">Nutrient</th>
                <th scope="col">Avg</th>
                <th scope="col">Goal</th>
                <th scope="col">Left</th>
              </tr>
            </thead>
            <tbody>
              {model.nutrientsTable.map((row) => (
                <tr key={row.key}>
                  <td>{row.label}</td>
                  <td>
                    {model.loggedDaysCount > 0
                      ? formatNumberUnit(formatNumber(row.avg), row.unit)
                      : "—"}
                  </td>
                  <td>
                    {row.goal !== null
                      ? formatNumberUnit(formatNumber(row.goal), row.unit)
                      : "—"}
                  </td>
                  <td>
                    {row.left !== null && model.loggedDaysCount > 0 ? (
                      <span className={row.left < 0 ? "pc-numbers-over" : undefined}>
                        {formatNumberUnit(formatNumber(Math.abs(row.left)), row.unit)}
                        {row.left < 0 ? " over" : ""}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* Meal slot breakdown (from legacy ProgressTab Overview sub-tab) */}
        <section className="pc-numbers-section" aria-labelledby="pc-slots-heading">
          <h2 id="pc-slots-heading" className="pc-numbers-section-title">
            Meal slots
          </h2>
          <div>
            {MEAL_TYPES.map((type) => {
              const stats = model.mealSlotStats[type];
              return (
                <div key={type} className="pc-numbers-slot-row">
                  <div className="pc-numbers-slot-head">
                    <span className="pc-numbers-slot-name">{MEAL_LABELS[type]}</span>
                    <span className="pc-numbers-slot-days">
                      {`${stats.daysLogged} / ${formatNumberUnit(7, "days")}`}
                    </span>
                  </div>
                  <span className="pc-numbers-slot-meta">
                    {stats.daysLogged > 0
                      ? `Avg ${formatNumberUnit(formatNumber(stats.avgKcal), "kcal")} · ${formatNumberUnit(formatNumber(stats.avgProtein), "g")} protein`
                      : "Not logged this week"}
                  </span>
                </div>
              );
            })}
          </div>
          {model.weakestInsight && (
            <p className="pc-numbers-insight">{model.weakestInsight}</p>
          )}
        </section>

        {/* Food groups dish counts (from legacy ProgressTab Weekly Report sub-tab) */}
        <section className="pc-numbers-section" aria-labelledby="pc-food-groups-heading">
          <h2 id="pc-food-groups-heading" className="pc-numbers-section-title">
            Food groups ({model.foodGroups.rangeLabel})
          </h2>
          <div className="pc-list">
            {foodGroupRows.map((row) => (
              <div key={row.key} className="pc-list-row">
                <span className="pc-list-row-title">
                  {row.title}
                  <span className="pc-list-row-sub">{row.sub}</span>
                </span>
                <span className="pc-list-row-value">{formatNumber(row.count)}</span>
              </div>
            ))}
          </div>
          <p className="pc-weight-local-note">
            {model.foodGroups.totalItems > 0
              ? `Counted from ${formatNumber(model.foodGroups.totalItems)} logged ${
                  model.foodGroups.totalItems === 1 ? "dish" : "dishes"
                } this week.`
              : "No dishes logged yet this week."}
          </p>
        </section>
      </div>

      <footer className="pc-footer">
        <Disclaimer />
      </footer>
    </ScreenFrame>
  );
}

export default NumbersScreen;
