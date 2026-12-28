import React from "react";

/**
 * Clean top-down steel thali with compartments (outer rim, upper katoris, lower main tray).
 */
export function ThaliIcon({ size = 24 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10.2" fill="#e6ecf2" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="8.4" stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.45" />
      <circle cx="8.2" cy="8.4" r="2.1" fill="#e59a00" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="12" cy="7.5" r="1.5" fill="#1b6b3a" stroke="currentColor" strokeWidth="1.0" />
      <circle cx="15.8" cy="8.4" r="2.1" fill="#b83214" stroke="currentColor" strokeWidth="1.1" />
      <path
        d="M4.8 12.6C8.5 11.7 15.5 11.7 19.2 12.6"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <circle cx="9.6" cy="16" r="2.2" fill="#dfb988" stroke="currentColor" strokeWidth="1.0" />
      <ellipse cx="15" cy="16" rx="2.2" ry="1.7" fill="#ffffff" stroke="currentColor" strokeWidth="1.0" />
    </svg>
  );
}

export function CameraIcon({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 7.5C4 6.4 4.9 5.5 6 5.5H8.2L9.6 3.8C9.9 3.4 10.4 3.2 10.9 3.2H13.1C13.6 3.2 14.1 3.4 14.4 3.8L15.8 5.5H18C19.1 5.5 20 6.4 20 7.5V18C20 19.1 19.1 20 18 20H6C4.9 20 4 19.1 4 18V7.5Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12.5" r="3.5" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export function PlusIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 5V19M5 12H19" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function MinusIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 12H19" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function TrashIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 7H20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M9 7V4.5C9 4.2 9.2 4 9.5 4H14.5C14.8 4 15 4.2 15 4.5V7" stroke="currentColor" strokeWidth="2" />
      <path d="M6.5 7L7.4 19.2C7.5 19.7 7.9 20 8.4 20H15.6C16.1 20 16.5 19.7 16.6 19.2L17.5 7" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function CloseIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 6L18 18M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function BackIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M15 18L9 12L15 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ForwardIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M9 6L15 12L9 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ChevronIcon({ expanded = false, size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {expanded ? (
        <path d="M6 15L12 9L18 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M6 9L12 15L18 9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

export function AlertIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="2" />
      <path d="M12 7.5V13" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="12" cy="16.5" r="1.2" fill="currentColor" />
    </svg>
  );
}

export function RefreshIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M20 12A8 8 0 1 1 17.6 6.3L20 8.5M20 4V8.5H15.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function MenuIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="2.5" stroke="currentColor" strokeWidth="2" />
      <path d="M8 9H16M8 13H16M8 17H13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function UserIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="8.5" r="3.5" stroke="currentColor" strokeWidth="2" />
      <path d="M5 19.5C5.8 16.4 8.6 14.5 12 14.5C15.4 14.5 18.2 16.4 19 19.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function SearchIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="2" />
      <path d="M16 16L20 20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function HomeIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3.5 10.5L12 3.5L20.5 10.5V19C20.5 19.8 19.8 20.5 19 20.5H5C4.2 20.5 3.5 19.8 3.5 19V10.5Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M9.5 20.5V14H14.5V20.5" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function ChartIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 19.5H20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <rect x="6" y="12" width="3" height="7.5" rx="1" stroke="currentColor" strokeWidth="1.8" />
      <rect x="10.5" y="7" width="3" height="12.5" rx="1" stroke="currentColor" strokeWidth="1.8" />
      <rect x="15" y="10" width="3" height="9.5" rx="1" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export function MicIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="9" y="3.5" width="6" height="10.5" rx="3" stroke="currentColor" strokeWidth="2" />
      <path
        d="M5.5 11.5C5.5 15.1 8.4 18 12 18C15.6 18 18.5 15.1 18.5 11.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path d="M12 18V21M8.5 21H15.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function SwapArrowsIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4.5 8.5H18.5M18.5 8.5L15 5M18.5 8.5L15 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19.5 15.5H5.5M5.5 15.5L9 12M5.5 15.5L9 19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function MoreDotsIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="5.5" cy="12" r="1.75" fill="currentColor" />
      <circle cx="12" cy="12" r="1.75" fill="currentColor" />
      <circle cx="18.5" cy="12" r="1.75" fill="currentColor" />
    </svg>
  );
}

export function WaterDropIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3.5C12 3.5 5.5 10.6 5.5 15C5.5 18.6 8.4 21 12 21C15.6 21 18.5 18.6 18.5 15C18.5 10.6 12 3.5 12 3.5Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M9.5 15.5C9.5 16.9 10.6 18 12 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function FlameIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12.5 3C13 6.2 10.5 7.7 10.5 10.2C10.5 11.4 11.3 12.2 12.2 12.2C13.6 12.2 14.5 10.7 14.5 8.8C16.8 10.4 18 12.6 18 15C18 18.3 15.3 21 12 21C8.7 21 6 18.3 6 15C6 11.5 8.6 8.2 12.5 3Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function StarIcon({ size = 18, filled = false }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3.5L14.6 8.8L20.5 9.6L16.2 13.7L17.2 19.5L12 16.7L6.8 19.5L7.8 13.7L3.5 9.6L9.4 8.8L12 3.5Z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function BreakfastIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 10H15.5V14.5C15.5 17.3 13.2 19.5 10.25 19.5C7.3 19.5 5 17.3 5 14.5V10Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M15.5 11.5H17.5C18.9 11.5 20 12.6 20 14C20 15.4 18.9 16.5 17.5 16.5H15.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M8 6.5V4.5M11 6.5V4M14 6.5V4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function LunchIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="4.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M2.5 12H3.5M20.5 12H21.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function SnacksIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 6C8.2 6 5.5 8.8 5.5 12.8C5.5 16.8 8 20.5 10.5 20.5C11.3 20.5 11.7 20 12 20C12.3 20 12.7 20.5 13.5 20.5C16 20.5 18.5 16.8 18.5 12.8C18.5 8.8 15.8 6 12 6Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M12 6C12 4.2 13.2 3 15 3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function DinnerIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M19.5 14.2A7.5 7.5 0 0 1 9.8 4.5A7.5 7.5 0 1 0 19.5 14.2Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ScaleIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="3" stroke="currentColor" strokeWidth="2" />
      <path d="M8.5 10.5C9.5 8.8 10.7 8 12 8C13.3 8 14.5 8.8 15.5 10.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M12 12L14 9.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
    </svg>
  );
}

export function NoteIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 4.5H15L19 8.5V19.5H5V4.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M14.5 4.5V9H19M8.5 12.5H15.5M8.5 16H13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CheckIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 12.5L9.5 17L19 7.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ShieldAlertIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3.2L19 6.2V11.8C19 16.2 16 19.6 12 20.8C8 19.6 5 16.2 5 11.8V6.2L12 3.2Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M12 8.5V13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="16" r="1" fill="currentColor" />
    </svg>
  );
}

export function ListCheckIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4.5 7.5L6.5 9.5L9.5 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12.5 8H19.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M4.5 14L6.5 16L9.5 12.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12.5 14.5H19.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M4.5 19.5H19.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeOpacity="0.6" />
    </svg>
  );
}

export function DumbbellIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6.5 8.5V15.5M4 10V14M17.5 8.5V15.5M20 10V14M6.5 12H17.5" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function VideoIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="6.5" width="12.5" height="11" rx="2.2" stroke="currentColor" strokeWidth="2" />
      <path d="M16 10.2L20.5 7.5V16.5L16 13.8" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function VolumeIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4.5 9.5H8L12.5 5.5V18.5L8 14.5H4.5V9.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M15.8 9C16.8 10.1 16.8 13.9 15.8 15M18.4 6.5C20.5 9.1 20.5 14.9 18.4 17.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function VolumeOffIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4.5 9.5H8L12.5 5.5V18.5L8 14.5H4.5V9.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M16 9.5L20.5 14.5M20.5 9.5L16 14.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function CloudIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M7 18.5H17.5C19.4 18.5 21 17 21 15C21 13.2 19.7 11.7 17.9 11.5C17.4 8.4 14.8 6 11.6 6C8.1 6 5.2 8.9 5.2 12.4C3.9 13 3 14.3 3 15.7C3 17.3 4.3 18.5 7 18.5Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TimerIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="13.5" r="7.5" stroke="currentColor" strokeWidth="2" />
      <path d="M9.5 3.5H14.5M12 3.5V6M12 10V13.5L14.5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function FlipCameraIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4.5 9.5C5.7 6.6 8.6 4.5 12 4.5C15.1 4.5 17.8 6.2 19.2 8.8M19.5 14.5C18.3 17.4 15.4 19.5 12 19.5C8.9 19.5 6.2 17.8 4.8 15.2"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path d="M19.5 5.2V9H15.8M4.5 18.8V15H8.2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SparklesIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3L13.8 8.7L19.5 10.5L13.8 12.3L12 18L10.2 12.3L4.5 10.5L10.2 8.7L12 3Z"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path d="M18.5 16L19.2 18L21.2 18.7L19.2 19.4L18.5 21.4L17.8 19.4L15.8 18.7L17.8 18L18.5 16Z" fill="currentColor" />
    </svg>
  );
}

export function PlayIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M7 5.2L18.5 12L7 18.8V5.2Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" fill="currentColor" />
    </svg>
  );
}

export function StopIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="2" fill="currentColor" />
    </svg>
  );
}
