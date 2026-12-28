import React, { useEffect, useMemo, useRef } from "react";
import { getLogicalDayKey } from "../lib/dayBoundary.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import {
  Button,
  ButtonRow,
  Disclaimer,
  ScreenFrame,
  TopBar
} from "../ui/index.js";
import { WaterGlass3D } from "../water/index.js";
import { buildProgressModel } from "./progressLogic.js";
import "./week.css";

function ProgressBarBlock({ bar }) {
  return (
    <div className="pc-progress-bar-block">
      <span className="pc-progress-bar-label">{bar.label}</span>
      <span className="pc-week-bar-track" aria-hidden="true">
        {bar.barPct > 0 && (
          <span
            className="pc-week-bar-fill"
            style={{ width: `${bar.barPct}%` }}
          />
        )}
        {bar.hasTarget && bar.targetPct !== null && (
          <span
            className="pc-week-target-line"
            style={{ left: `${bar.targetPct}%` }}
          />
        )}
      </span>
    </div>
  );
}

export function WeekScreen({
  reportCard = null,
  meals = [],
  menu = null,
  targets = null,
  profile = null,
  preferences = {},
  waterByDate = {},
  workoutLogs = [],
  todayKey = getLogicalDayKey(new Date()),
  initialSection = "today",
  onBack,
  onSelectDay,
  onEditMeal,
  onSetWaterMl,
  onLogFirstMeal,
  onOpenReport,
  onOpenNumbers
}) {
  const model = useMemo(
    () =>
      buildProgressModel({
        reportCard,
        meals,
        menu,
        targets,
        profile,
        preferences,
        waterByDate,
        workoutLogs,
        todayKey
      }),
    [
      reportCard,
      meals,
      menu,
      targets,
      profile,
      preferences,
      waterByDate,
      workoutLogs,
      todayKey
    ]
  );

  const weekSectionRef = useRef(null);

  useEffect(() => {
    if (initialSection !== "week" || model.isEmpty) return undefined;
    const scrollToWeek = () => {
      weekSectionRef.current?.scrollIntoView?.({
        behavior: "auto",
        block: "start"
      });
    };
    scrollToWeek();
    const rafId =
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(scrollToWeek)
        : null;
    return () => {
      if (
        rafId !== null &&
        typeof window !== "undefined" &&
        typeof window.cancelAnimationFrame === "function"
      ) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [initialSection, model.isEmpty]);

  if (model.isEmpty) {
    return (
      <ScreenFrame screenKey="progress-empty">
        <TopBar onBack={onBack} backLabel="Back to home" title="Your progress" />

        <div className="pc-body pc-progress-body">
          <h1 className="pc-heading pc-progress-empty-heading">
            Nothing logged yet.
          </h1>
          <p className="pc-sentence pc-sentence--lg pc-sentence--muted">
            Today&apos;s meals, water, workouts, and your weekly protein bars and patterns will show up here once you start logging.
          </p>
          <div className="pc-spacer" />
        </div>

        <footer className="pc-footer">
          <ButtonRow>
            <Button variant="primary" onClick={() => onLogFirstMeal?.()}>
              Log your first meal
            </Button>
          </ButtonRow>
          <Disclaimer />
        </footer>
      </ScreenFrame>
    );
  }

  const { today, week } = model;

  return (
    <ScreenFrame screenKey={`progress-${initialSection}`}>
      <TopBar onBack={onBack} backLabel="Back to home" title="Your progress" />

      <div className="pc-body pc-progress-body">
        {/* ── Today ─────────────────────────────────────────── */}
        <section
          id="progress-today"
          className="pc-progress-section"
          aria-labelledby="progress-today-heading"
        >
          <h1 id="progress-today-heading" className="pc-progress-section-title">
            Today
          </h1>

          <div
            className="pc-progress-today-bars"
            aria-label="Today's calories and protein"
          >
            <ProgressBarBlock bar={today.kcalBar} />
            <ProgressBarBlock bar={today.proteinBar} />
          </div>

          <div
            className="pc-progress-meals"
            aria-label="Today's meals"
          >
            {today.slots.map((slot) => {
              if (slot.hasMeals) {
                return (
                  <button
                    key={slot.mealType}
                    type="button"
                    className="pc-day-slot pc-progress-meal-row"
                    onClick={() => onEditMeal?.(slot.primaryMeal)}
                    aria-label={`${slot.label}: ${slot.summaryText}, ${slot.protein} grams of protein. Tap to edit.`}
                  >
                    <span className="pc-day-slot-main">
                      <span className="pc-day-slot-label">{slot.label}</span>
                      <span className="pc-day-slot-dishes pc-progress-meal-dishes">
                        {slot.summaryText}
                      </span>
                    </span>
                    <span className="pc-day-slot-protein pc-progress-meal-protein">
                      {formatNumberUnit(slot.protein, "g")}
                    </span>
                  </button>
                );
              }

              return (
                <div key={slot.mealType} className="pc-progress-meal-empty">
                  <span className="pc-progress-meal-empty-label">
                    {slot.label}
                  </span>
                  <span className="pc-progress-meal-empty-val">
                    Nothing logged
                  </span>
                </div>
              );
            })}
          </div>

          <div className="pc-progress-subblock pc-progress-subblock--divided">
            <h2 className="pc-progress-subhead">Water</h2>
            <WaterGlass3D
              ml={today.waterMl}
              goalMl={today.waterGoalMl}
              onChangeMl={onSetWaterMl}
            />
          </div>

          <div className="pc-progress-subblock pc-progress-subblock--divided">
            <h2 className="pc-progress-subhead">Workouts</h2>
            {today.workouts.length > 0 ? (
              <div className="pc-list" aria-label="Today's workouts">
                {today.workouts.map((workout) => (
                  <div
                    key={workout.id}
                    className="pc-list-row pc-progress-workout-row"
                  >
                    <span className="pc-list-row-title pc-progress-workout-name">
                      {workout.name}
                    </span>
                    {workout.metaLabel && (
                      <span className="pc-list-row-value pc-progress-workout-meta">
                        {workout.metaLabel}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p
                className="pc-sentence pc-sentence--muted"
                style={{ fontSize: "15px" }}
              >
                No workouts logged today
              </p>
            )}
          </div>
        </section>

        {/* ── This week ─────────────────────────────────────── */}
        <section
          id="progress-week"
          ref={weekSectionRef}
          className="pc-progress-section pc-progress-section--divided"
          aria-labelledby="progress-week-heading"
        >
          <span className="pc-progress-kicker">This week</span>

          <h2
            id="progress-week-heading"
            className="pc-heading pc-progress-week-heading"
          >
            {week.heading}
          </h2>

          <div
            className="pc-week-bars"
            role="list"
            aria-label="Daily protein intake for the last 7 days"
          >
            {week.bars.rows.map((day) => (
              <button
                key={day.dayKey}
                type="button"
                role="listitem"
                className="pc-week-bar-row"
                onClick={() => onSelectDay?.(day.dayKey)}
                aria-label={
                  day.protein > 0
                    ? `${day.shortDay}: ${day.protein} grams of protein. Tap to open.`
                    : `${day.shortDay}: no protein logged. Tap to open.`
                }
              >
                <span className="pc-week-bar-day">{day.shortDay}</span>
                <span className="pc-week-bar-track" aria-hidden="true">
                  {day.barPct > 0 && (
                    <span
                      className="pc-week-bar-fill"
                      style={{ width: `${day.barPct}%` }}
                    />
                  )}
                  {week.bars.hasTarget && week.bars.targetPct !== null && (
                    <span
                      className="pc-week-target-line"
                      style={{ left: `${week.bars.targetPct}%` }}
                    />
                  )}
                </span>
                <span className="pc-week-bar-val">
                  {day.valueLabel ||
                    (day.protein > 0 ? formatNumberUnit(day.protein, "g") : "—")}
                </span>
              </button>
            ))}
          </div>

          <p
            className="pc-sentence pc-sentence--muted"
            style={{ fontSize: "15px" }}
          >
            {week.bars.hasTarget
              ? `The dashed line is your ${formatNumberUnit(week.bars.targetG, "g")}. Tap a day to open it.`
              : "Tap a day to open it."}
          </p>

          {week.insight && (
            <p className="pc-sentence pc-sentence--lg">{week.insight}</p>
          )}

          <div className="pc-progress-week-summary">
            <p
              className="pc-sentence pc-sentence--muted"
              style={{ fontSize: "15px" }}
            >
              {week.averagesSubtitle}
            </p>

            <div
              className="pc-list"
              aria-label="7-day averages, food groups, and water summary"
            >
              {week.averages.rows.map((row) => (
                <div key={row.key} className="pc-list-row pc-progress-stat-row">
                  <span className="pc-list-row-title">{row.label}</span>
                  <span className="pc-list-row-value">{row.valueText}</span>
                </div>
              ))}

              <div className="pc-list-row pc-progress-stat-row">
                <span className="pc-list-row-title">Vegetables</span>
                <span className="pc-list-row-value">{week.vegDaysText}</span>
              </div>

              <div className="pc-list-row pc-progress-stat-row">
                <span className="pc-list-row-title">Fruit</span>
                <span className="pc-list-row-value">{week.fruitDaysText}</span>
              </div>

              <div className="pc-list-row pc-progress-stat-row">
                <span className="pc-list-row-title">Water</span>
                <span className="pc-list-row-value">
                  {week.water.valueText}
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>

      <footer className="pc-footer pc-progress-footer">
        <ButtonRow>
          <Button variant="primary" onClick={onOpenReport}>
            Report card
          </Button>
          <Button variant="secondary" onClick={onOpenNumbers}>
            More numbers
          </Button>
        </ButtonRow>
        <Disclaimer />
      </footer>
    </ScreenFrame>
  );
}

export const ProgressScreen = WeekScreen;

export default WeekScreen;
