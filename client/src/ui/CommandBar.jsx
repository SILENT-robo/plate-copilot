import React from "react";
import { MicIcon, CameraIcon, SendIcon } from "./Icons.jsx";
import { Disclaimer } from "./Disclaimer.jsx";
import "./ui.css";

export function CommandBar({
  value = "",
  placeholder = "Say or type anything",
  onChange,
  onSubmit,
  onOpenAsk,
  onMic,
  onCamera,
  mode = "idle",
  busy = false,
  busyLabel = "Working…",
  disabled = false,
  disclaimer,
  className = "",
}) {
  const wrapCls = ["pc-command-wrap", className].filter(Boolean).join(" ");
  const showDisclaimer = disclaimer !== null && disclaimer !== false;
  const disclaimerText = typeof disclaimer === "string" ? disclaimer : undefined;

  const handleFormSubmit = (e) => {
    e.preventDefault();
    if (disabled || busy) return;
    if (typeof onSubmit === "function") {
      onSubmit(value);
    }
  };

  if (mode === "input") {
    return (
      <div className={wrapCls}>
        <form className="pc-command-bar-input" onSubmit={handleFormSubmit}>
          <input
            type="text"
            className="pc-command-input"
            value={value}
            placeholder={placeholder}
            aria-label={placeholder}
            disabled={disabled || busy}
            onChange={(e) => {
              if (typeof onChange === "function") {
                onChange(e.target.value);
              }
            }}
          />
          <button
            type="submit"
            className="pc-send-btn"
            aria-label="Send"
            disabled={disabled || busy || !String(value).trim()}
          >
            <SendIcon />
          </button>
        </form>
        {showDisclaimer ? <Disclaimer text={disclaimerText} /> : null}
      </div>
    );
  }

  return (
    <div className={wrapCls}>
      <div className="pc-command-row">
        <div className="pc-command-bar-idle">
          <button
            type="button"
            className="pc-command-idle-trigger"
            onClick={onOpenAsk}
            disabled={disabled || busy}
          >
            {busy ? busyLabel : placeholder}
          </button>
          <button
            type="button"
            className="pc-command-mic-btn"
            aria-label="Speak command"
            onClick={onMic}
            disabled={disabled || busy}
          >
            <MicIcon />
          </button>
        </div>
        <button
          type="button"
          className="pc-camera-btn"
          aria-label="Photograph my plate"
          onClick={onCamera}
          disabled={disabled || busy}
        >
          <CameraIcon />
        </button>
      </div>
      {showDisclaimer ? <Disclaimer text={disclaimerText} /> : null}
    </div>
  );
}
