import type { DeviceStatus, DriverSummary } from "../types";
import { DEVICE_STATUS_META, formatLastSeen } from "../utils/deviceStatus";

interface Props {
  devices: DeviceStatus[];
  drivers?: DriverSummary[];
  onLocateDevice: (device: DeviceStatus) => void;
  compact?: boolean;
}

export function DeviceStatusList({ devices = [], drivers = [], onLocateDevice, compact = false }: Props) {
  if (devices.length === 0) {
    return (
      <p style={{ color: "#6b7280", fontSize: 13, margin: 0 }}>
        No devices registered yet. Waiting for ESP32 telemetry or heartbeat pings.
      </p>
    );
  }

  const driverById = new Map(drivers.map((d) => [d.device_id, d]));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {devices.map((dev) => {
        const meta = DEVICE_STATUS_META[dev.status] ?? DEVICE_STATUS_META.offline;
        const driver = driverById.get(dev.device_id);
        const hasCoords = dev.last_lat !== null && dev.last_lon !== null;

        return (
          <div
            key={dev.device_id}
            style={{
              border: "1px solid #e5e7eb",
              borderRadius: 8,
              padding: compact ? "8px 10px" : 12,
              fontSize: 13,
              background: dev.status === "offline" ? "#fafafa" : "#ffffff",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <span
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: "50%",
                    background: meta.dotColor,
                    flexShrink: 0,
                  }}
                />
                <strong style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{dev.device_id}</strong>
              </div>

              <span
                style={{
                  background: meta.badgeBg,
                  color: meta.badgeText,
                  border: `1px solid ${meta.badgeBorder}`,
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "2px 7px",
                  borderRadius: 999,
                  whiteSpace: "nowrap",
                }}
              >
                {meta.label}
              </span>
            </div>

            <div
              style={{
                marginTop: 5,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                fontSize: 12,
                color: "#4b5563",
                flexWrap: "wrap",
              }}
            >
              <span>
                Last seen: <strong>{formatLastSeen(dev.last_seen_seconds_ago)}</strong>
                {hasCoords ? ` · ${dev.last_speed_kmh} km/h (${dev.last_zone_label})` : " · Awaiting 1st GPS fix"}
              </span>

              {hasCoords && (
                <button
                  type="button"
                  onClick={() => onLocateDevice(dev)}
                  style={{
                    padding: "3px 8px",
                    fontSize: 11,
                    fontWeight: 600,
                    borderRadius: 5,
                    border: "1px solid #d1d5db",
                    background: "#f9fafb",
                    color: "#111827",
                    cursor: "pointer",
                  }}
                >
                  {dev.status === "offline" ? "Last Location" : "Locate"}
                </button>
              )}
            </div>

            {!compact && driver && (
              <div style={{ marginTop: 6, paddingTop: 6, borderTop: "1px solid #f3f4f6", color: "#4b5563", fontSize: 12 }}>
                <div>
                  Smoothness: <strong>{driver.smoothness_score}/100</strong> · Avg Speed: {driver.avg_speed_kmh} km/h · Fuel Index: {driver.fuel_efficiency_index}/100
                </div>
                <div style={{ marginTop: 3, color: "#6b7280" }}>
                  Harsh Brakes: {driver.harsh_brake_events} · Bumps: {driver.rough_bump_events} · Overspeed: {driver.overspeed_events}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
