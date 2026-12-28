import React from "react";
import { useFirstTap } from "./firstTap.js";

export function FirstTapButton({
  type = "button",
  disabled = false,
  blurOnActivate = true,
  onClick,
  children,
  ...rest
}) {
  const tap = useFirstTap({
    onActivate: onClick,
    disabled,
    isSubmitButton: type === "submit",
    blurOnActivate
  });

  return (
    <button
      type={type}
      disabled={disabled}
      onPointerDown={tap.onPointerDown}
      onPointerMove={tap.onPointerMove}
      onPointerCancel={tap.onPointerCancel}
      onPointerUp={tap.onPointerUp}
      onClick={tap.onClick}
      {...rest}
    >
      {children}
    </button>
  );
}
