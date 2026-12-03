import type { DriverSummary, TripLog } from "../types";

interface Props {
  drivers: DriverSummary[];
  latestLog?: TripLog;
}

export function SaccoSummaryCard({ drivers, latestLog }: Props) {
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

      {drivers.length === 0 ? (
        <p style={{ color: "#6b7280", fontSize: 13, margin: 0 }}>
          No vehicle telemetry yet. Send test pings or run the seed script to view driver scores.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {drivers.map((d) => (
            <div
              key={d.device_id}
              style={{
                border: "1px solid #e5e7eb",
                borderRadius: 8,
                padding: 12,
                fontSize: 13,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600 }}>
                <span>{d.device_id}</span>
                <span>Smoothness: {d.smoothness_score}/100</span>
              </div>
              <div style={{ marginTop: 6, color: "#4b5563", fontSize: 12 }}>
                Avg Speed: {d.avg_speed_kmh} km/h · Fuel Index: {d.fuel_efficiency_index}/100
              </div>
              <div style={{ marginTop: 4, color: "#6b7280", fontSize: 12 }}>
                Harsh Brakes: {d.harsh_brake_events} · Bumps: {d.rough_bump_events} · Overspeed:{" "}
                {d.overspeed_events}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
