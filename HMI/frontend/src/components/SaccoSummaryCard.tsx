import type { DeviceStatus, DriverSummary, TripLog } from "../types";
import { DeviceStatusList } from "./DeviceStatusList";

interface Props {
  drivers: DriverSummary[];
  devices: DeviceStatus[];
  latestLog?: TripLog;
  onLocateDevice: (device: DeviceStatus) => void;
}

export function SaccoSummaryCard({ drivers, devices = [], latestLog, onLocateDevice }: Props) {
  const recSpeed = latestLog?.recommended_speed_kmh ?? 50;
  const isOverLimit = typeof latestLog?.speed_kmh === "number" && latestLog.speed_kmh > recSpeed;

  return (
    <section
      style={{
        background: "#ffffff",
        border: "1px solid #e5e7eb",
        borderRadius: 10,
        padding: 16,
        boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
      }}
    >
      <h2 style={{ margin: "0 0 12px", fontSize: 16 }}>SACCO Fleet & Speed Advisory</h2>

      {latestLog && (
        <div
          style={{
            background: isOverLimit ? "#fef2f2" : "#f8fafc",
            border: `1px solid ${isOverLimit ? "#fecaca" : "#e2e8f0"}`,
            borderRadius: 8,
            padding: 12,
            marginBottom: 14,
            fontSize: 13,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <span>
              <strong>Zone:</strong> {latestLog.zone_label ?? "Urban Road"}
            </span>
            <span>
              <strong>Weather:</strong> {latestLog.weather_condition ?? "clear"}
            </span>
          </div>

          <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span>
              <strong>Target Speed:</strong> {recSpeed} km/h
            </span>
            <span style={{ color: "#6b7280" }}>|</span>
            <span>
              <strong>Current:</strong> {latestLog.speed_kmh} km/h
            </span>
            {isOverLimit && (
              <span
                style={{
                  background: "#dc2626",
                  color: "#ffffff",
                  fontSize: 11,
                  fontWeight: 600,
                  padding: "2px 8px",
                  borderRadius: 999,
                }}
              >
                SLOW DOWN
              </span>
            )}
          </div>
        </div>
      )}

      <DeviceStatusList devices={devices} drivers={drivers} onLocateDevice={onLocateDevice} />
    </section>
  );
}
