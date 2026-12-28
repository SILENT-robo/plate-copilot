import React from "react";
import { CameraIcon, MenuIcon, ThaliIcon, UserIcon } from "./Icons.jsx";

export function BottomNav({ activeTab, isAnalyzing, onSelectTab, onTapPhoto }) {
  return (
    <nav className="bottom-nav" aria-label="Main navigation">
      <div className="bottom-nav-inner">
        <button
          type="button"
          className="nav-item-btn"
          aria-current={activeTab === "today" ? "page" : undefined}
          onClick={() => onSelectTab("today")}
        >
          <ThaliIcon size={20} />
          <span>Today</span>
        </button>

        <button
          type="button"
          className="nav-photo-btn"
          aria-current={activeTab === "photo" ? "page" : undefined}
          aria-label={isAnalyzing ? "Photo analysis in progress" : "Take or upload meal photo"}
          onClick={onTapPhoto}
        >
          <CameraIcon size={22} />
          <span>{isAnalyzing ? "Reading..." : "Photo"}</span>
        </button>

        <button
          type="button"
          className="nav-item-btn"
          aria-current={activeTab === "menu" ? "page" : undefined}
          onClick={() => onSelectTab("menu")}
        >
          <MenuIcon size={20} />
          <span>Menu</span>
        </button>

        <button
          type="button"
          className="nav-item-btn"
          aria-current={activeTab === "you" ? "page" : undefined}
          onClick={() => onSelectTab("you")}
        >
          <UserIcon size={20} />
          <span>You</span>
        </button>
      </div>
    </nav>
  );
}
