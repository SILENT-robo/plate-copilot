import React from "react";
import "./ui.css";

export function Sentence({
  children,
  size = "md",
  muted = false,
  className = "",
}) {
  const cls = [
    "pc-sentence",
    size === "lg" ? "pc-sentence--lg" : "",
    muted ? "pc-sentence--muted" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return <p className={cls}>{children}</p>;
}
