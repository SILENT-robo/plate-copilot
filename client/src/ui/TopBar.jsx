import React from "react";
import { BackIcon } from "./Icons.jsx";
import "./ui.css";

export function TopBar({
  left,
  right,
  onBack,
  backLabel = "Back",
  title,
  className = "",
}) {
  const cls = ["pc-topbar", className].filter(Boolean).join(" ");

  return (
    <header className={cls}>
      <div className="pc-topbar-left">
        {onBack ? (
          <button
            type="button"
            className="pc-topbar-back"
            aria-label={backLabel}
            onClick={onBack}
          >
            <BackIcon />
          </button>
        ) : null}
        {left}
        {title ? <span className="pc-topbar-title">{title}</span> : null}
      </div>
      {right ? <div className="pc-topbar-right">{right}</div> : null}
    </header>
  );
}
