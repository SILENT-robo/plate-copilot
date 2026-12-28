import React from "react";
import { Marker } from "./Marker.jsx";
import "./ui.css";

export function DishRow({
  name,
  portion,
  marked = false,
  note,
  muted = false,
  onClick,
  right,
  className = "",
}) {
  const cls = [
    "pc-dish-row",
    marked ? "pc-dish-row--marked" : "",
    muted ? "pc-dish-row--muted" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const content = (
    <>
      <span className="pc-dish-row-main">
        <span className="pc-dish-row-name">
          {marked ? <Marker>{name}</Marker> : name}
        </span>
        {note ? <span className="pc-dish-row-note">{note}</span> : null}
      </span>
      {right !== undefined ? (
        right
      ) : portion !== undefined && portion !== null && portion !== "" ? (
        <span className="pc-dish-row-portion">{portion}</span>
      ) : null}
    </>
  );

  if (onClick) {
    return (
      <button type="button" className={cls} onClick={onClick}>
        {content}
      </button>
    );
  }

  return <div className={cls}>{content}</div>;
}
