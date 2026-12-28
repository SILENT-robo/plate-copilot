import React from "react";
import "./ui.css";

export function ScreenFrame({
  children,
  className = "",
  style,
  gap,
  padding,
  scrollBody = false,
}) {
  const mergedStyle = {
    ...(gap !== undefined ? { gap } : null),
    ...(padding !== undefined ? { padding } : null),
    ...style,
  };
  const cls = ["pc-screen", scrollBody ? "pc-screen--scroll" : "", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={cls} style={mergedStyle}>
      {children}
    </div>
  );
}
