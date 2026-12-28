import React from "react";
import "./ui.css";

export const DEFAULT_DISCLAIMER =
  "Estimates only. General meal planning, not medical advice.";

export function Disclaimer({ text = DEFAULT_DISCLAIMER, className = "" }) {
  const cls = ["pc-disclaimer", className].filter(Boolean).join(" ");
  return <p className={cls}>{text}</p>;
}
