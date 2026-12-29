import React, { useMemo, useRef } from "react";
import { BackIcon, ChevronRightIcon } from "../ui/index.js";
import {
  WEEKDAY_LETTERS_MON_FIRST,
  buildMonthChartModel,
  buildMonthDaysModel,
  buildSelectedDayDetail,
  computeMonthCalendarFillPct
} from "./monthLogic.js";

export function MonthSection({
  meals = [],
  targets = null,
  waterByDate = {},
  skippedMealsByDate = {},
  todayKey = "",
  activeMacro = "protein",
  onChangeMacro,
  monthKey = "",
  onChangeMonthKey,
  selectedDayKey = null,
  onSelectDayKey,
  onOpenDay,
  onEditMeal,
  onAddMeal
}) {
  const selectedDayRef = useRef(null);

  const monthModel = useMemo(
    () =>
      buildMonthDaysModel({
        meals,
        waterByDate,
        monthKey,
        todayKey
      }),
    [meals, waterByDate, monthKey, todayKey]
  );

  const effectiveSelectedDayKey = useMemo(() => {
    if (selectedDayKey && monthModel.daysByKey.has(selectedDayKey)) {
      return selectedDayKey;
    }
    return monthModel.defaultSelectedDayKey;
  }, [selectedDayKey, monthModel]);

  const chart = useMemo(
    () =>
      buildMonthChartModel(monthModel, {
        macro: activeMacro,
        targets
      }),
    [monthModel, activeMacro, targets]
  );

  const detail = useMemo(
    () =>
      buildSelectedDayDetail(monthModel, {
        selectedDayKey: effectiveSelectedDayKey,
        targets,
        skippedMealsByDate
      }),
    [monthModel, effectiveSelectedDayKey, targets, skippedMealsByDate]
  );

  const kcalTarget =
    targets && typeof targets === "object" && targets.valid !== false && Number(targets.kcal) > 0
      ? Math.round(Number(targets.kcal))
      : null;

  const blankCells = useMemo(
    () => Array.from({ length: monthModel.leadingBlanks }, (_, idx) => idx),
    [monthModel.leadingBlanks]
  );

  const srChartId = `pc-month-chart-sr-${monthModel.monthKey}-${chart.macro}`;

  const handleSelectDay = (dayKey) => {
    onSelectDayKey?.(dayKey);
  };

  const handleTapBar = (dayKey) => {
    onSelectDayKey?.(dayKey);
    selectedDayRef.current?.scrollIntoView?.({
      behavior: "smooth",
      block: "nearest"
    });
  };

  const handlePrevMonth = () => {
    if (!monthModel.canGoPrev) return;
    onChangeMonthKey?.(monthModel.prevMonthKey);
  };

  const handleNextMonth = () => {
    if (!monthModel.canGoNext) return;
    onChangeMonthKey?.(monthModel.nextMonthKey);
  };

  const targetLabelStyle =
    chart.targetPct !== null && chart.targetPct > 82
      ? { top: "4px", bottom: "auto" }
      : { bottom: "4px", top: "auto" };

  return (
    <div className="pc-month-section" data-month-key={monthModel.monthKey}>
      {/* a. Month header with previous and next buttons */}
      <div className="pc-month-header">
        <button
          type="button"
          className="pc-month-nav-btn"
          aria-label={monthModel.prevMonthLabel}
          disabled={!monthModel.canGoPrev}
          onClick={handlePrevMonth}
        >
          <BackIcon size={20} />
        </button>

        <h2 id="progress-week-heading" className="pc-month-title">
          {monthModel.monthTitle}
        </h2>

        <button
          type="button"
          className="pc-month-nav-btn"
          aria-label={monthModel.nextMonthLabel}
          disabled={!monthModel.canGoNext}
          onClick={handleNextMonth}
        >
          <ChevronRightIcon size={20} />
        </button>
      </div>

      {/* b. Monday-first 7-column calendar */}
      <div className="pc-month-calendar" role="group" aria-label={`${monthModel.monthTitle} calendar`}>
        <div className="pc-month-weekdays" aria-hidden="true">
          {WEEKDAY_LETTERS_MON_FIRST.map((letter, idx) => (
            <span key={`${letter}-${idx}`} className="pc-month-weekday">
              {letter}
            </span>
          ))}
        </div>

        <div className="pc-month-grid">
          {blankCells.map((idx) => (
            <span key={`blank-${idx}`} className="pc-month-blank" aria-hidden="true" />
          ))}

          {monthModel.days.map((day) => {
            const isSelected = day.dayKey === effectiveSelectedDayKey;
            const fillPct = computeMonthCalendarFillPct(
              day,
              kcalTarget,
              monthModel.monthMaxKcal
            );
            const cellClass = [
              "pc-month-cell",
              day.isToday ? "pc-month-cell--today" : "",
              isSelected ? "pc-month-cell--selected" : "",
              day.isFuture ? "pc-month-cell--future" : "",
              day.hasLogs ? "pc-month-cell--logged" : ""
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <button
                key={day.dayKey}
                type="button"
                className={cellClass}
                disabled={day.isFuture}
                aria-label={day.ariaLabel}
                aria-pressed={isSelected}
                aria-current={day.isToday ? "date" : undefined}
                onClick={() => handleSelectDay(day.dayKey)}
              >
                <span className="pc-month-day-box">
                  {day.hasLogs && !isSelected && fillPct > 0 && (
                    <span
                      className="pc-month-day-fill"
                      style={{ height: `${fillPct}%` }}
                      aria-hidden="true"
                    />
                  )}
                  {day.hasLogs && isSelected && (
                    <span
                      className="pc-month-day-fill pc-month-day-fill--selected"
                      aria-hidden="true"
                    />
                  )}
                  <span className="pc-month-day-num">{day.dayNum}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* c. Inline selected day detail */}
      {detail && (
        <div
          ref={selectedDayRef}
          className="pc-month-day-detail"
          aria-live="polite"
          data-selected-day={detail.dayKey}
        >
          <div className="pc-month-day-head">
            <h3 className="pc-month-day-heading">{detail.heading}</h3>
            <button
              type="button"
              className="pc-month-open-day"
              onClick={() => onOpenDay?.(detail.dayKey)}
            >
              Open day
            </button>
          </div>

          {detail.hasMeals ? (
            <>
              <div className="pc-month-day-totals">
                <p className="pc-month-day-kcal">{detail.kcalLine}</p>
                <p className="pc-month-day-macros">{detail.macrosLine}</p>
                {detail.waterLine && (
                  <p className="pc-month-day-water">{detail.waterLine}</p>
                )}
                {detail.missingMacrosNotice && (
                  <p className="pc-progress-meal-notice">
                    {detail.missingMacrosNotice}
                  </p>
                )}
              </div>

              <div className="pc-progress-meals" aria-label={`${detail.heading} meals`}>
                {detail.slots.map((slot) => {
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

                  return (
                    <div key={slot.mealType} className="pc-progress-meal-empty">
                      <span className="pc-progress-meal-empty-label">
                        {slot.label}
                      </span>
                      <span className="pc-progress-meal-empty-val">
                        {slot.skippedLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="pc-month-day-empty-block">
              <p className="pc-month-day-empty">Nothing logged on this day.</p>
              {detail.waterLine && (
                <p className="pc-month-day-water">{detail.waterLine}</p>
              )}
              {detail.canAddMeal && onAddMeal && (
                <button
                  type="button"
                  className="pc-month-add-meal"
                  onClick={() => onAddMeal(detail.dayKey)}
                >
                  Add a meal
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* d / e. Monthly bar graph or empty month copy */}
      <div className="pc-month-chart-section">
        {chart.loggedDaysCount === 0 ? (
          <p className="pc-sentence pc-sentence--muted pc-month-empty-copy">
            {chart.emptyMessage}
          </p>
        ) : (
          <>
            <div
              className="pc-week-macro-tabs"
              role="tablist"
              aria-label="Choose macro for monthly chart"
            >
              {chart.macroOptions.map((option) => {
                const isActive = option.key === chart.macro;
                return (
                  <button
                    key={option.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`pc-week-macro-tab${isActive ? " pc-week-macro-tab--active" : ""}`}
                    onClick={() => onChangeMacro?.(option.key)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            <p className="pc-month-chart-summary">{chart.summaryLine}</p>

            {chart.sparseNote && (
              <p className="pc-month-chart-note">{chart.sparseNote}</p>
            )}

            <figure
              className="pc-month-chart"
              role="group"
              aria-label={`${monthModel.monthTitle} ${chart.option.label.toLowerCase()} chart`}
              aria-describedby={srChartId}
            >
              <p id={srChartId} className="pc-week-sr-only">
                {chart.srDescription}
              </p>

              <div className="pc-month-chart-plot">
                <div className="pc-month-chart-bars-area">
                  {chart.hasTarget && chart.targetPct !== null && (
                    <div
                      className="pc-month-chart-target-line"
                      style={{ bottom: `${chart.targetPct}%` }}
                      aria-hidden="true"
                    >
                      <span
                        className="pc-month-chart-target-label"
                        style={targetLabelStyle}
                      >
                        {chart.targetLabel}
                      </span>
                    </div>
                  )}

                  <div
                    className="pc-month-bars"
                    style={{
                      gridTemplateColumns: `repeat(${monthModel.daysInMonth}, minmax(0, 1fr))`
                    }}
                  >
                    {chart.bars.map((bar) => {
                      const isSelected = bar.dayKey === effectiveSelectedDayKey;
                      const barClass = [
                        "pc-month-bar-btn",
                        isSelected ? "pc-month-bar-btn--selected" : "",
                        bar.isFuture ? "pc-month-bar-btn--future" : ""
                      ]
                        .filter(Boolean)
                        .join(" ");

                      return (
                        <button
                          key={bar.dayKey}
                          type="button"
                          className={barClass}
                          disabled={bar.isFuture}
                          aria-label={bar.ariaLabel}
                          aria-pressed={isSelected}
                          onClick={() => handleTapBar(bar.dayKey)}
                        >
                          <span
                            className={`pc-month-bar-track${bar.isFuture ? " pc-month-bar-track--future" : ""}`}
                            aria-hidden="true"
                          >
                            {bar.barPct > 0 && (
                              <span
                                className="pc-month-bar-fill"
                                style={{ height: `${bar.barPct}%` }}
                              />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pc-month-chart-axis" aria-hidden="true">
                  {chart.ticks.map((tick) => {
                    const edgeClass =
                      tick.dayNum === 1
                        ? " pc-month-axis-tick--start"
                        : tick.dayNum === 29
                          ? " pc-month-axis-tick--end"
                          : "";
                    return (
                      <span
                        key={tick.dayNum}
                        className={`pc-month-axis-tick${edgeClass}`}
                        style={{ left: `${tick.leftPct}%` }}
                      >
                        {tick.dayNum}
                      </span>
                    );
                  })}
                </div>
              </div>
            </figure>
          </>
        )}
      </div>
    </div>
  );
}

export default MonthSection;
