import React from "react";
import "./ui.css";

export function ButtonRow({ children, className = "" }) {
  const cls = ["pc-btn-row", className].filter(Boolean).join(" ");
  return <div className={cls}>{children}</div>;
}
