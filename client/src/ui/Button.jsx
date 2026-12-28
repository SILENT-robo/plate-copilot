import React from "react";
import "./ui.css";

export function Button({
  variant = "primary",
  children,
  onClick,
  disabled = false,
  type = "button",
  className = "",
  ariaLabel,
  style,
}) {
  const cls = ["pc-btn", `pc-btn--${variant}`, className]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type={type}
      className={cls}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      style={style}
    >
      {children}
    </button>
  );
}
