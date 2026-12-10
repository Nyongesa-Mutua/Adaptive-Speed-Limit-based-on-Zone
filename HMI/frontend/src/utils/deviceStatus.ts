import type { DevicePresence } from "../types";

export interface DeviceStatusStyle {
  label: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  dotColor: string;
  markerStroke: string;
  markerFill: string;
}

export const DEVICE_STATUS_META: Record<DevicePresence, DeviceStatusStyle> = {
  live: {
    label: "LIVE",
    badgeBg: "#dcfce7",
    badgeText: "#166534",
    badgeBorder: "#86efac",
    dotColor: "#16a34a",
    markerStroke: "#14532d",
    markerFill: "#22c55e",
  },
  no_fix: {
    label: "ONLINE · NO GPS",
    badgeBg: "#fef3c7",
    badgeText: "#92400e",
    badgeBorder: "#fcd34d",
    dotColor: "#d97706",
    markerStroke: "#78350f",
    markerFill: "#f59e0b",
  },
  offline: {
    label: "OFFLINE",
    badgeBg: "#f3f4f6",
    badgeText: "#374151",
    badgeBorder: "#d1d5db",
    dotColor: "#dc2626",
    markerStroke: "#991b1b",
    markerFill: "#9ca3af",
  },
};

export function formatLastSeen(secondsAgo: number): string {
  if (secondsAgo < 5) return "just now";
  if (secondsAgo < 60) return `${secondsAgo}s ago`;
  const mins = Math.floor(secondsAgo / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}
