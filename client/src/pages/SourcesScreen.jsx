import React from "react";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { Disclaimer, ScreenFrame, TopBar } from "../ui/index.js";
import "./pages.css";

/**
 * SourcesScreen — explains where dish nutrition values, portion sizes,
 * per-meal limits, target formulas, and privacy boundaries come from.
 */
export function SourcesScreen({ onBack, isSignedIn = false }) {
  return (
    <ScreenFrame screenKey="sources">
      <TopBar
        onBack={onBack}
        backLabel="Back"
        left={
          <h1 className="pc-pages-topbar-h1" data-screen-heading tabIndex={-1}>
            Where the numbers come from
          </h1>
        }
      />

      <div className="pc-body" style={{ gap: "18px", paddingBottom: "8px" }}>
        <section className="pc-pages-section" aria-labelledby="sources-dishes-heading" style={{ borderTop: 0, paddingTop: 0 }}>
          <h2 id="sources-dishes-heading" className="pc-pages-section-title">
            Mess dish values
          </h2>
          <p className="pc-pages-meta" style={{ color: "var(--ink)" }}>
            Common hostel dishes come from a built-in table of typical cooked-and-served Indian
            values, labelled <em>Typical value</em>. Dishes not in the table use a rough model
            guess, labelled <em>Gemini estimate</em>.
          </p>
        </section>

        <section className="pc-pages-section" aria-labelledby="sources-portions-heading">
          <h2 id="sources-portions-heading" className="pc-pages-section-title">
            Single portion table
          </h2>
          <div className="pc-list">
            <div className="pc-list-row" style={{ minHeight: "46px", padding: "6px 0" }}>
              <span className="pc-list-row-title" style={{ fontSize: "16px" }}>Chapati / roti</span>
              <span className="pc-list-row-value">{formatNumberUnit(40, "g")}</span>
            </div>
            <div className="pc-list-row" style={{ minHeight: "46px", padding: "6px 0" }}>
              <span className="pc-list-row-title" style={{ fontSize: "16px" }}>
                Katori (dal, curry, sabzi, rice, curd)
              </span>
              <span className="pc-list-row-value">{formatNumberUnit(150, "g")}</span>
            </div>
            <div className="pc-list-row" style={{ minHeight: "46px", padding: "6px 0" }}>
              <span className="pc-list-row-title" style={{ fontSize: "16px" }}>
                Cup (tea, coffee, milk)
              </span>
              <span className="pc-list-row-value">{formatNumberUnit(150, "g")}</span>
            </div>
            <div className="pc-list-row" style={{ minHeight: "46px", padding: "6px 0" }}>
              <span className="pc-list-row-title" style={{ fontSize: "16px" }}>
                Glass (lassi, buttermilk, shake, juice)
              </span>
              <span className="pc-list-row-value">{formatNumberUnit(200, "g")}</span>
            </div>
            <div className="pc-list-row" style={{ minHeight: "46px", padding: "6px 0" }}>
              <span className="pc-list-row-title" style={{ fontSize: "16px" }}>
                Tablespoon (chutney, pickle, butter, jam)
              </span>
              <span className="pc-list-row-value">{formatNumberUnit(15, "g")}</span>
            </div>
          </div>
        </section>

        <section className="pc-pages-section" aria-labelledby="sources-limits-heading">
          <h2 id="sources-limits-heading" className="pc-pages-section-title">
            Per-meal limits and shares
          </h2>
          <ul className="pc-sources-list">
            <li>Chapati or roti: up to 4; paratha: up to 3.</li>
            <li>Rice, dal, curd, raita, salad and drinks: up to 2 servings.</li>
            <li>Curry, sabzi, rajma and chole: up to 1½ katori.</li>
            <li>Eggs: up to 3. Sweets and fried snacks: up to 2.</li>
            <li>
              Per-meal caps of your daily goal: breakfast 30%, lunch 40%, snacks 20%, dinner 40%.
            </li>
            <li>Plain app code computes every sum, total and portion change — never Gemini.</li>
          </ul>
        </section>

        <section className="pc-pages-section" aria-labelledby="sources-targets-heading">
          <h2 id="sources-targets-heading" className="pc-pages-section-title">
            Daily targets formula
          </h2>
          <p className="pc-pages-meta" style={{ color: "var(--ink)" }}>
            Calculated in this browser with the Mifflin-St Jeor resting energy equation using a
            healthy reference weight (clamped between BMI 18.5 and 25). It scales by activity
            (1.4 sitting, 1.6 walking, 1.75 sport) and goal (−15% lose, 0% maintain, +10% gain).
          </p>
          <p className="pc-pages-meta" style={{ color: "var(--ink)" }}>
            Daily targets never go under {formatNumberUnit("1,500", "kcal")} or resting energy, and
            weight-loss targets are blocked when BMI is under 18.5.
          </p>
        </section>

        <section className="pc-pages-section" aria-labelledby="sources-privacy-heading">
          <h2 id="sources-privacy-heading" className="pc-pages-section-title">
            What goes to Gemini vs this phone
          </h2>
          <p className="pc-pages-meta" style={{ color: "var(--ink)", fontWeight: 700 }}>
            Sent to Gemini (in memory only, never saved or logged):
          </p>
          <ul className="pc-sources-list">
            <li>Plate photos you take to log a meal.</li>
            <li>Mess menu and canteen price list photos or PDFs you upload.</li>
            <li>Text or voice commands you send from the bar.</li>
            <li>
              Short meal context only: menu dish names, favourite names, today’s meal totals,
              daily calorie/protein target numbers, day, time and active meal slot.
            </li>
          </ul>

          <p className="pc-pages-meta" style={{ color: "var(--ink)", fontWeight: 700, marginTop: "6px" }}>
            {isSignedIn
              ? "Never sent to Gemini (copy kept in your private backup):"
              : "Never sent to Gemini (stay on this phone):"}
          </p>
          <ul className="pc-sources-list">
            <li>Age, sex, weight, height and BMI.</li>
            <li>Allergies and dislikes.</li>
            <li>Water log.</li>
            <li>Email address and password.</li>
          </ul>
          <p className="pc-pages-meta" style={{ marginTop: "6px" }}>
            {isSignedIn
              ? "Your private details never go to Gemini. A copy is in your private backup."
              : "Without an account, these details stay on this phone and never go to Gemini."}
          </p>
        </section>

        <p className="pc-pages-meta">
          Estimates only. General meal planning, not medical advice.
        </p>
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
