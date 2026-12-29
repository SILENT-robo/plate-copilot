import React, { useEffect, useMemo, useRef, useState } from "react";
import { getLogicalDayKey } from "../lib/dayBoundary.js";
import {
  Button,
  ButtonRow,
  Disclaimer,
  ScreenFrame,
  TopBar
} from "../ui/index.js";
import { WaterGlass3D } from "../water/index.js";
import {
  WEEK_MACRO_STORAGE_KEY,
  buildProgressModel,
  normalizeWeekMacro
} from "./progressLogic.js";
import {
  consumeMonthViewReturnState,
  getMonthKeyFromDayKey,
  restoreMonthReturnScroll,
  saveMonthViewReturnState
} from "./monthLogic.js";
import { MonthSection } from "./MonthSection.jsx";
import "./week.css";

function readStoredWeekMacro() {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return normalizeWeekMacro(window.localStorage.getItem(WEEK_MACRO_STORAGE_KEY));
    }
  } catch {
    // Ignore storage access errors
  }
  return "protein";
}

function writeStoredWeekMacro(nextMacro) {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(WEEK_MACRO_STORAGE_KEY, nextMacro);
    }
  } catch {
    // Ignore storage access errors
  }
}

function ProgressRow({ bar }) {
  return (
    <div className="pc-progress-row">
      <div className="pc-progress-row-head">
        <span className="pc-progress-row-name">{bar.name}</span>
        <span className="pc-progress-row-value">{bar.label}</span>
      </div>
      <div
        className="pc-progress-track"
        role="progressbar"
        aria-label={bar.ariaLabel}
        aria-valuemin={0}
        aria-valuemax={bar.hasTarget ? bar.target : bar.scaleMax}
        aria-valuenow={bar.value}
        aria-valuetext={bar.ariaValueText}
      >
        {bar.barPct > 0 && (
          <span
            className="pc-progress-fill"
            style={{ width: `${bar.barPct}%` }}
            aria-hidden="true"
          />
        )}
        {bar.showTargetMark && bar.targetPct !== null && (
          <span
            className="pc-progress-target-mark"
            style={{ left: `${bar.targetPct}%` }}
            aria-hidden="true"
          />
        )}
      </div>
      <span className="pc-progress-row-status">{bar.status}</span>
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
  skippedMealsByDate = {},
  todayKey = getLogicalDayKey(new Date()),
  initialSection = "today",
  initialPeriod,
  initialMonthKey,
  initialSelectedDayKey,
  weekMacro,
  onChangeWeekMacro,
  onBack,
  onSelectDay,
  onEditMeal,
  onAddMeal,
  onSetWaterMl,
  onUndoSkipMeal,
  onLogFirstMeal,
  onOpenReport,
  onOpenYou,
  onOpenTargets,
  commandBar = null
}) {
  const handleOpenYou = onOpenYou || onOpenTargets;
  const isControlledMacro = typeof weekMacro === "string" && weekMacro.length > 0;
  const [internalMacro, setInternalMacro] = useState(readStoredWeekMacro);
  const activeWeekMacro = isControlledMacro
    ? normalizeWeekMacro(weekMacro)
    : internalMacro;

  const returnStateRef = useRef(undefined);
  if (returnStateRef.current === undefined) {
    returnStateRef.current =
      initialPeriod === undefined ? consumeMonthViewReturnState() : null;
  }
  const returnState = returnStateRef.current;
  const isReturningToMonth = returnState?.period === "month";

  const progressBodyRef = useRef(null);
  const periodTabsRef = useRef(null);

  const [activePeriod, setActivePeriod] = useState(() => {
    if (initialPeriod === "month" || initialPeriod === "week") return initialPeriod;
    return returnState?.period === "month" ? "month" : "week";
  });

  const [monthKey, setMonthKey] = useState(() => {
    if (typeof initialMonthKey === "string" && /^\d{4}-\d{2}$/.test(initialMonthKey)) {
      return initialMonthKey;
    }
    if (returnState?.monthKey && /^\d{4}-\d{2}$/.test(returnState.monthKey)) {
      return returnState.monthKey;
    }
    return getMonthKeyFromDayKey(todayKey);
  });

  const [selectedMonthDayKey, setSelectedMonthDayKey] = useState(() => {
    if (typeof initialSelectedDayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(initialSelectedDayKey)) {
      return initialSelectedDayKey;
    }
    if (returnState?.selectedDayKey && /^\d{4}-\d{2}-\d{2}$/.test(returnState.selectedDayKey)) {
      return returnState.selectedDayKey;
    }
    return null;
  });

  const handleChangeMonthKey = (nextMonthKey) => {
    setMonthKey(nextMonthKey);
    setSelectedMonthDayKey(null);
  };

  const handleOpenDayFromMonth = (dayKey) => {
    const rawScrollTop = progressBodyRef.current?.scrollTop;
    const scrollTop =
      typeof rawScrollTop === "number" && Number.isFinite(rawScrollTop) && rawScrollTop >= 0
        ? Math.round(rawScrollTop)
        : null;
    saveMonthViewReturnState({
      period: "month",
      monthKey,
      selectedDayKey: dayKey,
      scrollTop
    });
    onSelectDay?.(dayKey);
  };

  const handleSelectWeekMacro = (nextKey) => {
    const normalized = normalizeWeekMacro(nextKey);
    if (!isControlledMacro) {
      setInternalMacro(normalized);
      writeStoredWeekMacro(normalized);
    }
    onChangeWeekMacro?.(normalized);
  };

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
        skippedMealsByDate,
        weekMacro: activeWeekMacro,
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
      skippedMealsByDate,
      activeWeekMacro,
      todayKey
    ]
  );

  const weekSectionRef = useRef(null);

  useEffect(() => {
    if (isReturningToMonth) {
      const container = progressBodyRef.current;
      let cancelled = false;
      const cancelOnUserInput = () => {
        cancelled = true;
      };
      const restore = () => {
        if (cancelled) return;
        restoreMonthReturnScroll({
          scrollContainer: progressBodyRef.current,
          periodSwitchEl: periodTabsRef.current,
          weekSectionEl: weekSectionRef.current,
          scrollTop: returnState?.scrollTop ?? null
        });
      };
      if (container && typeof container.addEventListener === "function") {
        container.addEventListener("wheel", cancelOnUserInput, { once: true, passive: true });
        container.addEventListener("touchstart", cancelOnUserInput, { once: true, passive: true });
        container.addEventListener("pointerdown", cancelOnUserInput, { once: true, passive: true });
      }
      restore();
      const rafId =
        typeof window !== "undefined" &&
        typeof window.requestAnimationFrame === "function"
          ? window.requestAnimationFrame(restore)
          : null;
      return () => {
        cancelled = true;
        if (container && typeof container.removeEventListener === "function") {
          container.removeEventListener("wheel", cancelOnUserInput);
          container.removeEventListener("touchstart", cancelOnUserInput);
          container.removeEventListener("pointerdown", cancelOnUserInput);
        }
        if (
          rafId !== null &&
          typeof window !== "undefined" &&
          typeof window.cancelAnimationFrame === "function"
        ) {
          window.cancelAnimationFrame(rafId);
        }
      };
    }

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
  }, [initialSection, model.isEmpty, isReturningToMonth, returnState?.scrollTop]);

  const handleSelectPeriod = (nextPeriod) => {
    if (nextPeriod === "month" || nextPeriod === "week") {
      setActivePeriod(nextPeriod);
    }
  };

  const monthTargets = useMemo(() => {
    const t = model.today.macroSummary?.target;
    if (!t) return null;
    if (t.kcal || t.protein || t.carbs || t.fat) return t;
    return null;
  }, [model.today.macroSummary]);

  const { today, week } = model;

  return (
    <ScreenFrame
      screenKey={model.isEmpty ? "progress-empty" : `progress-${initialSection}`}
      resetScroll={!isReturningToMonth}
    >
      <TopBar onBack={onBack} backLabel="Back to home" title="Your progress" />

      <div ref={progressBodyRef} className="pc-body pc-progress-body">
        {/* ── Today ─────────────────────────────────────────── */}
        <section
          id="progress-today"
          className="pc-progress-section"
          aria-labelledby="progress-today-heading"
        >
          <div className="pc-progress-today-head">
            <h1 id="progress-today-heading" className="pc-progress-section-title">
              Today
            </h1>

            {today.goal.hasTarget ? (
              <div className="pc-progress-goal-row">
                <p className="pc-progress-goal-text">{today.goal.text}</p>
                <button
                  type="button"
                  className="pc-progress-goal-change"
                  onClick={() => handleOpenYou?.()}
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="pc-progress-no-target">
                <p className="pc-progress-goal-text">{today.goal.text}</p>
                <ButtonRow>
                  <Button variant="primary" onClick={() => handleOpenYou?.()}>
                    Set your daily target
                  </Button>
                </ButtonRow>
              </div>
            )}
          </div>

          <div
            className="pc-progress-today-bars"
            aria-label="Today's calories, protein, carbs, fat and water"
          >
            {today.bars.map((bar) => (
              <ProgressRow key={bar.key} bar={bar} />
            ))}
          </div>

          {!model.isEmpty && (
            <>
              {today.missingMacrosNotice && (
                <p className="pc-progress-meal-notice">
                  {today.missingMacrosNotice}
                </p>
              )}

              <div
                className="pc-progress-meals"
                aria-label="Today's meals"
              >
                {today.slots.map((slot) => {
                  if (slot.hasMeals) {
                    const noticeSuffix = slot.missingMacrosNotice
                      ? `, ${slot.missingMacrosNotice}`
                      : "";
                    return (
                      <button
                        key={slot.mealType}
                        type="button"
                        className="pc-day-slot pc-progress-meal-row"
                        onClick={() => onEditMeal?.(slot.primaryMeal)}
                        aria-label={`${slot.label}: ${slot.summaryText}, ${slot.kcalLabel}, ${slot.macroLine}${noticeSuffix}. Tap to edit.`}
                      >
                        <span className="pc-day-slot-main">
                          <span className="pc-day-slot-label">{slot.label}</span>
                          <span className="pc-day-slot-dishes pc-progress-meal-dishes">
                            {slot.summaryText}
                          </span>
                          <span className="pc-progress-meal-macros">
                            {slot.macroLine}
                          </span>
                          {slot.missingMacrosNotice && (
                            <span className="pc-progress-meal-notice">
                              {slot.missingMacrosNotice}
                            </span>
                          )}
                        </span>
                        <span className="pc-day-slot-protein pc-progress-meal-kcal">
                          {slot.kcalLabel}
                        </span>
                      </button>
                    );
                  }

                  if (slot.isSkipped) {
                    return (
                      <div key={slot.mealType} className="pc-progress-meal-empty">
                        <span className="pc-progress-meal-empty-label">
                          {slot.label}
                        </span>
                        <span className="pc-progress-meal-skip-right">
                          <span className="pc-progress-meal-empty-val">
                            {slot.skippedLabel}
                          </span>
                          {onUndoSkipMeal && (
                            <button
                              type="button"
                              className="pc-day-skip-undo pc-day-skip-undo--inline"
                              onClick={() => onUndoSkipMeal(slot.mealType, todayKey)}
                            >
                              Undo
                            </button>
                          )}
                        </span>
                      </div>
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
            </>
          )}
        </section>

        {/* ── This week / Month ─────────────────────────────── */}
        <section
          id="progress-week"
          ref={weekSectionRef}
          className="pc-progress-section pc-progress-section--divided"
          aria-labelledby="progress-week-heading"
        >
          <div
            ref={periodTabsRef}
            className="pc-progress-period-tabs"
            role="tablist"
            aria-label="Choose week or month"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activePeriod === "week"}
              className={`pc-week-macro-tab${activePeriod === "week" ? " pc-week-macro-tab--active" : ""}`}
              onClick={() => handleSelectPeriod("week")}
            >
              Week
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activePeriod === "month"}
              className={`pc-week-macro-tab${activePeriod === "month" ? " pc-week-macro-tab--active" : ""}`}
              onClick={() => handleSelectPeriod("month")}
            >
              Month
            </button>
          </div>

          {activePeriod === "month" ? (
            <MonthSection
              meals={meals}
              targets={monthTargets}
              waterByDate={waterByDate}
              skippedMealsByDate={skippedMealsByDate}
              todayKey={todayKey}
              activeMacro={activeWeekMacro}
              onChangeMacro={handleSelectWeekMacro}
              monthKey={monthKey}
              onChangeMonthKey={handleChangeMonthKey}
              selectedDayKey={selectedMonthDayKey}
              onSelectDayKey={setSelectedMonthDayKey}
              onOpenDay={handleOpenDayFromMonth}
              onEditMeal={onEditMeal}
              onAddMeal={onAddMeal}
            />
          ) : model.isEmpty ? (
            <>
              <h2
                id="progress-week-heading"
                className="pc-progress-section-title pc-progress-week-heading"
              >
                This week
              </h2>
              <p className="pc-sentence pc-sentence--muted">
                {week.emptyMessage}
              </p>
              <ButtonRow>
                <Button variant="primary" onClick={() => onLogFirstMeal?.()}>
                  Log your first meal
                </Button>
              </ButtonRow>
            </>
          ) : (
            <>
              <span className="pc-progress-kicker">This week</span>

              <h2
                id="progress-week-heading"
                className="pc-heading pc-progress-week-heading"
              >
                {week.heading}
              </h2>

              <p className="pc-progress-week-sub">{week.chartSubtitle}</p>

              <div
                className="pc-week-macro-tabs"
                role="tablist"
                aria-label="Choose macro for weekly bars"
              >
                {week.macroOptions.map((option) => {
                  const isActive = option.key === week.macro;
                  return (
                    <button
                      key={option.key}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`pc-week-macro-tab${isActive ? " pc-week-macro-tab--active" : ""}`}
                      onClick={() => handleSelectWeekMacro(option.key)}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>

              <div
                className={`pc-week-chart${
                  week.bars.hasTarget && week.bars.targetPct !== null
                    ? " pc-week-chart--has-target"
                    : ""
                }`}
                style={
                  week.bars.hasTarget && week.bars.targetPct !== null
                    ? { "--pc-target-pct": String(week.bars.targetPct) }
                    : undefined
                }
              >
                <div
                  className="pc-week-bars"
                  role="list"
                  aria-label={week.barsAriaLabel}
                >
                  {week.bars.rows.map((day) => (
                    <button
                      key={day.dayKey}
                      type="button"
                      role="listitem"
                      className="pc-week-bar-row"
                      onClick={() => onSelectDay?.(day.dayKey)}
                      aria-label={day.ariaLabel}
                    >
                      <span className="pc-week-bar-day">{day.shortDay}</span>
                      <span className="pc-week-bar-track" aria-hidden="true">
                        {day.barPct > 0 && (
                          <span
                            className="pc-week-bar-fill"
                            style={{ width: `${day.barPct}%` }}
                          />
                        )}
                      </span>
                      <span
                        className={`pc-week-bar-val${day.hasLogs ? "" : " pc-week-bar-val--muted"}`}
                      >
                        {day.valueLabel}
                      </span>
                    </button>
                  ))}
                </div>

                {week.bars.hasTarget && week.bars.targetPct !== null && (
                  <div className="pc-week-target-layer" aria-hidden="true">
                    {week.bars.targetLabel && (
                      <span className="pc-week-target-label">
                        {week.bars.targetLabel}
                      </span>
                    )}
                    <span className="pc-week-target-line" />
                  </div>
                )}
              </div>

              <p
                className="pc-sentence pc-sentence--muted"
                style={{ fontSize: "15px" }}
              >
                {week.targetSentence}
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
                    <div
                      key={row.key}
                      className="pc-list-row pc-progress-stat-row pc-progress-avg-row"
                    >
                      <span className="pc-list-row-title">{row.label}</span>
                      <span className="pc-progress-avg-right">
                        <span className="pc-progress-avg-value">
                          {row.valueText}
                        </span>
                        {row.statusText && (
                          <span className="pc-progress-avg-status">
                            {row.statusText}
                          </span>
                        )}
                      </span>
                    </div>
                  ))}

                  <div className="pc-list-row pc-progress-stat-row">
                    <span className="pc-list-row-title">Vegetables</span>
                    <span className="pc-list-row-value">{week.vegDaysText}</span>
                  </div>

                  <div className="pc-list-row pc-progress-stat-row">
                    <span className="pc-list-row-title">Fruit</span>
                    <span className="pc-list-row-value">
                      {week.fruitDaysText}
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>

        {!model.isEmpty && (
          <div className="pc-progress-report-action">
            <ButtonRow>
              <Button variant="primary" onClick={onOpenReport}>
                Report card
              </Button>
            </ButtonRow>
          </div>
        )}
      </div>

      <footer className="pc-footer pc-progress-footer">
        {commandBar}
        {!commandBar && <Disclaimer />}
      </footer>
    </ScreenFrame>
  );
}

export const ProgressScreen = WeekScreen;

export default WeekScreen;
