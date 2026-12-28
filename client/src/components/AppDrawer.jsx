import React from "react";
import { AccessibleSheet } from "./AccessibleSheet.jsx";
import {
  ChartIcon,
  CloudIcon,
  DumbbellIcon,
  HomeIcon,
  ListCheckIcon,
  MenuIcon,
  NoteIcon,
  ScaleIcon,
  SearchIcon,
  SparklesIcon,
  StarIcon,
  UserIcon,
  WaterDropIcon
} from "./Icons.jsx";

function WeekBarsIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="4" y="5" width="11" height="3" rx="1" stroke="currentColor" strokeWidth="1.9" />
      <rect x="4" y="10.5" width="16" height="3" rx="1" stroke="currentColor" strokeWidth="1.9" />
      <rect x="4" y="16" width="8.5" height="3" rx="1" stroke="currentColor" strokeWidth="1.9" />
    </svg>
  );
}

function DrawerRow({ icon, label, subtitle, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="pc-drawer-row"
      style={{
        width: "100%",
        minHeight: "48px",
        padding: "10px 4px",
        display: "flex",
        alignItems: "center",
        gap: "14px",
        border: "none",
        background: "transparent",
        color: "#1A1A1A",
        textAlign: "left",
        cursor: "pointer",
        borderRadius: "10px",
        fontFamily: "inherit"
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: "24px",
          height: "24px",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#1A1A1A",
          flexShrink: 0
        }}
      >
        {icon}
      </span>
      <span style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
        <span style={{ fontSize: "15px", fontWeight: 500, lineHeight: 1.25, color: "#1A1A1A" }}>
          {label}
        </span>
        {subtitle && (
          <span
            style={{
              fontSize: "12px",
              lineHeight: 1.3,
              color: "#5A5F66",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              marginTop: "2px"
            }}
          >
            {subtitle}
          </span>
        )}
      </span>
    </button>
  );
}

function Divider() {
  return (
    <div
      role="separator"
      style={{
        height: "1px",
        background: "#EBEBEB",
        margin: "8px 0"
      }}
    />
  );
}

export function AppDrawer({
  isOpen,
  user = null,
  onClose,
  onNavigate,
  onOpenWater,
  onOpenWeight,
  onOpenAccount,
  onOpenSearch,
  onOpenMenuPicker,
  onOpenFavourites
}) {
  const runAction = (callback) => {
    onClose?.();
    callback?.();
  };

  const navRows = [
    { key: "today", label: "Today's plate", icon: <HomeIcon size={20} /> },
    { key: "week", label: "This week", icon: <WeekBarsIcon size={20} /> },
    { key: "report-card", label: "Mess report card", icon: <SparklesIcon size={20} /> },
    { key: "menu", label: "Mess menu & canteen", icon: <MenuIcon size={20} /> },
    { key: "workout", label: "Workout & Gym", icon: <DumbbellIcon size={20} /> },
    { key: "diary", label: "Food diary", icon: <NoteIcon size={20} /> },
    { key: "progress", label: "More numbers", icon: <ChartIcon size={20} /> }
  ];

  const accountSubtitle = user?.email ? user.email : "Sign in / Guest mode";

  return (
    <AccessibleSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Plate Copilot"
      closeAriaLabel="Close menu"
    >
      <style>{`
        .pc-drawer-row:hover,
        .pc-drawer-row:active {
          background: #F5F5F5;
        }
        .pc-drawer-row:focus-visible {
          outline: 2px solid #1A1A1A;
          outline-offset: 2px;
        }
      `}</style>
      <nav aria-label="Plate Copilot navigation" style={{ display: "flex", flexDirection: "column", gap: "2px", paddingBottom: "12px" }}>
        {navRows.map((row) => (
          <DrawerRow
            key={row.key}
            icon={row.icon}
            label={row.label}
            onClick={() => runAction(() => onNavigate?.(row.key))}
          />
        ))}

        <Divider />

        <DrawerRow
          icon={<WaterDropIcon size={20} />}
          label="Log water"
          onClick={() => runAction(() => onOpenWater?.())}
        />
        <DrawerRow
          icon={<ScaleIcon size={20} />}
          label="Log weight"
          onClick={() => runAction(() => onOpenWeight?.())}
        />
        <DrawerRow
          icon={<SearchIcon size={20} />}
          label="Search food"
          onClick={() => runAction(() => onOpenSearch?.())}
        />
        <DrawerRow
          icon={<ListCheckIcon size={20} />}
          label="Pick from today's menu"
          onClick={() => runAction(() => onOpenMenuPicker?.())}
        />
        {onOpenFavourites && (
          <DrawerRow
            icon={<StarIcon size={20} />}
            label="Favourites"
            onClick={() => runAction(() => onOpenFavourites?.())}
          />
        )}

        <Divider />

        <DrawerRow
          icon={<UserIcon size={20} />}
          label="Profile, allergies & targets"
          onClick={() => runAction(() => onNavigate?.("you"))}
        />
        <DrawerRow
          icon={<CloudIcon size={20} />}
          label="Account & cloud sync"
          subtitle={accountSubtitle}
          onClick={() => runAction(() => onOpenAccount?.())}
        />
      </nav>
    </AccessibleSheet>
  );
}

export default AppDrawer;
