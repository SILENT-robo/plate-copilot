import React from "react";
import { ChartIcon, HomeIcon, MenuIcon, PlusIcon } from "./Icons.jsx";
import "./BottomNav.css";

export function BottomNav({ activeTab, isAnalyzing = false, onSelectTab, onTapPlus }) {
  return (
    <nav className="bottom-nav" aria-label="Main navigation">
      <div className="bottom-nav-inner">
        <button
          type="button"
          className="nav-item-btn"
          aria-current={activeTab === "today" ? "page" : undefined}
          onClick={() => onSelectTab?.("today")}
        >
          <HomeIcon size={20} />
          <span>Today</span>
        </button>

        <button
          type="button"
          className="nav-item-btn"
          aria-current={activeTab === "menu" ? "page" : undefined}
          onClick={() => onSelectTab?.("menu")}
        >
          <MenuIcon size={20} />
          <span>Menu</span>
        </button>

        <button
          type="button"
          className="nav-item-btn"
          aria-current={activeTab === "progress" ? "page" : undefined}
          onClick={() => onSelectTab?.("progress")}
        >
          <ChartIcon size={20} />
          <span>Progress</span>
        </button>

        <div className="nav-fab-slot">
          <button
            type="button"
            className="nav-fab-btn"
            aria-label={isAnalyzing ? "Photo analysis in progress" : "Open quick log menu"}
            onClick={() => onTapPlus?.()}
          >
            <PlusIcon size={26} />
            {isAnalyzing && <span className="nav-fab-dot" aria-hidden="true" />}
          </button>
        </div>
      </div>
    </nav>
  );
}
