import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import {
  installChunkReloadHandler,
  isChunkLoadError,
  tryChunkReloadOnce,
} from "./lib/chunkReload.js";
import "./styles/tokens.css";
import "./styles/global.css";

installChunkReloadHandler();

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(err) {
    if (isChunkLoadError(err)) {
      tryChunkReloadOnce();
    }
  }

  render() {
    if (this.state.hasError) {
      const offlineChunk =
        isChunkLoadError(this.state.error) &&
        typeof navigator !== "undefined" &&
        navigator.onLine === false;
      const errorText = offlineChunk
        ? "You're offline. Try again when you're connected."
        : "Couldn't load. Try again.";
      return (
        <div className="pc-boot" role="alert">
          <div className="pc-boot-spacer" />
          <h1 className="pc-boot-title">
            <span className="pc-boot-marker">Plate Copilot</span>
          </h1>
          <img
            src="/tray/empty.webp"
            alt="Empty steel tray"
            width="306"
            height="229"
            className="pc-boot-tray"
            draggable="false"
          />
          <div className="pc-boot-error">
            <p className="pc-boot-error-text">{errorText}</p>
            <button
              type="button"
              className="pc-boot-btn"
              onClick={() => window.location.reload()}
            >
              Try again
            </button>
          </div>
          <div className="pc-boot-spacer" />
          <p className="pc-boot-disclaimer">
            Estimates only. General meal planning, not medical advice.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

try {
  const rootEl = document.getElementById("root");
  createRoot(rootEl).render(
    <React.StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </React.StrictMode>
  );
  if (typeof window !== "undefined" && typeof window.__pcMarkMounted === "function") {
    window.__pcMarkMounted();
  }
} catch {
  if (typeof window !== "undefined" && typeof window.__pcShowBootError === "function") {
    window.__pcShowBootError();
  }
}
