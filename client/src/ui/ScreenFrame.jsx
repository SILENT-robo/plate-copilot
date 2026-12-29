import React, { useEffect, useRef } from "react";
import "./ui.css";

export function ScreenFrame({
  children,
  bottomBar = null,
  className = "",
  style,
  gap,
  padding,
  scrollBody = false,
  screenKey,
  focusHeading = true,
  resetScroll = true,
}) {
  const rootRef = useRef(null);

  useEffect(() => {
    const el = rootRef.current;
    if (resetScroll) {
      if (typeof window !== "undefined") {
        window.scrollTo(0, 0);
      }
      if (el) {
        el.scrollTop = 0;
        const bodyEl = el.querySelector?.(".pc-body");
        if (bodyEl) {
          bodyEl.scrollTop = 0;
        }
      }
    }
    if (!el) return;
    if (!focusHeading) return;
    const heading = el.querySelector?.("h1, [data-screen-heading]");
    if (!heading || typeof heading.focus !== "function") return;
    if (!heading.hasAttribute("tabindex")) {
      heading.setAttribute("tabindex", "-1");
    }
    heading.focus({ preventScroll: true });
  }, [screenKey, focusHeading, resetScroll]);

  const mergedStyle = {
    ...(gap !== undefined ? { gap } : null),
    ...(padding !== undefined ? { padding } : null),
    ...style,
  };
  const cls = ["pc-screen", scrollBody ? "pc-screen--scroll" : "", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div ref={rootRef} className={cls} style={mergedStyle}>
      {children}
      {bottomBar ? <div className="pc-screen-bottom-bar">{bottomBar}</div> : null}
    </div>
  );
}
