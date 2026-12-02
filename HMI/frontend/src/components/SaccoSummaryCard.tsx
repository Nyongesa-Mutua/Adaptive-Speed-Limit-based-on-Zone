import type { DriverSummary } from "../types";

interface Props {
  drivers: DriverSummary[];
}

export function SaccoSummaryCard({ drivers }: Props) {
  return (
    <section style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 14, maxHeight: 480, overflowY: "auto" }}>
      <h2 style={{ marginTop: 0, fontSize: 16 }}>SACCO Fleet & Driver Card</h2>

      {drivers.length === 0 ? (
        <p style={{ color: "#666", fontSize: 13 }}>No vehicle telemetry recorded yet.</p>
      ) : (
        drivers.map((d) => (
          <div key={d.device_id} style={{ padding: "10px 0", borderBottom: "1px solid #f3f4f6", fontSize: 13 }}>
            <strong>Unit: {d.device_id}</strong>
            <div style={{ marginTop: 4 }}>
              Smoothness: <strong>{d.smoothness_score}/100</strong> | Fuel Index:{" "}
              <strong>{d.fuel_efficiency_index}/100</strong>
            </div>
            <div style={{ color: "#555", fontSize: 12, marginTop: 2 }}>
              Avg Speed: {d.avg_speed_kmh} km/h | Harsh Brakes: {d.harsh_brake_events} | Rough Bumps:{" "}
              {d.rough_bump_events}
            </div>
          </div>
        ))
      )}
    </section>
  );
}
