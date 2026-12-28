import React, { useState } from "react";
import { ThaliIcon } from "./Icons.jsx";

export function AgeGate({ onConfirm }) {
  const [declined, setDeclined] = useState(false);

  if (declined) {
    return (
      <main className="age-gate-wrap">
        <section className="card age-gate-card" aria-labelledby="age-declined-title">
          <div className="brand">
            <ThaliIcon size={28} />
            <h1 id="age-declined-title" className="age-gate-title">
              Plate Copilot
            </h1>
          </div>
          <p className="age-gate-text">
            Plate Copilot is only for users aged 18 and older. You can close this page now.
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className="age-gate-wrap">
      <section className="card age-gate-card" aria-labelledby="age-gate-title">
        <div className="brand">
          <ThaliIcon size={28} />
          <h1 id="age-gate-title" className="age-gate-title">
            Before you start
          </h1>
        </div>
        <p className="age-gate-text">
          Plate Copilot helps adult hostel students log meals from a tray photo. Photos are sent to
          estimate foods and portions and are never saved on the server or in this browser.
        </p>
        <p className="age-gate-text">
          Please confirm you are 18 years or older to continue.
        </p>
        <div className="age-gate-actions">
          <button type="button" className="btn btn-primary" onClick={onConfirm}>
            Yes, I am 18 or older
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setDeclined(true)}>
            No, I am under 18
          </button>
        </div>
      </section>
    </main>
  );
}
