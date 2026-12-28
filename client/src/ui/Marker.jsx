import React from "react";
import "./ui.css";

export function Marker({ children, className = "", as = "span" }) {
  const Tag = as;
  const cls = ["pc-marker", className].filter(Boolean).join(" ");
  return <Tag className={cls}>{children}</Tag>;
}
