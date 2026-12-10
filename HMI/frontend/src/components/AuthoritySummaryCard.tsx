import type { DeviceStatus, Incident, SpeedSegment } from "../types";
import { DeviceStatusList } from "./DeviceStatusList";

interface Props {
  incidents: Incident[];
  segments: SpeedSegment[];
  devices: DeviceStatus[];
  onLocateDevice: (device: DeviceStatus) => void;
}

export function AuthoritySummaryCard({ incidents, segments, devices = [], onLocateDevice }: Props) {
  const potholes = incidents.filter((i) => i.category === "pothole").length;
  const blackspots = incidents.filter((i) => i.category === "blackspot").length;
  const congestedZones = segments.filter((s) => s.congestion_status === "congested").length;

  return (
    <section style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 14, maxHeight: 480, overflowY: "auto" }}>
      <h2 style={{ marginTop: 0, fontSize: 16 }}>Road Authority Summary</h2>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginBottom: 12, textAlign: "center" }}>
        <div style={{ background: "#fef2f2", padding: 8, borderRadius: 6 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{potholes}</div>
          <div style={{ fontSize: 11, color: "#991b1b" }}>Potholes</div>
        </div>
        <div style={{ background: "#fffbeb", padding: 8, borderRadius: 6 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{blackspots}</div>
          <div style={{ fontSize: 11, color: "#92400e" }}>Blackspots</div>
        </div>
        <div style={{ background: "#f3f4f6", padding: 8, borderRadius: 6 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{congestedZones}</div>
          <div style={{ fontSize: 11, color: "#374151" }}>Slow Zones</div>
        </div>
      </div>

      {incidents.length === 0 ? (
        <p style={{ color: "#666", fontSize: 13 }}>No clustered road hazards yet.</p>
      ) : (
        incidents.map((inc) => (
          <div key={inc.id} style={{ padding: "8px 0", borderBottom: "1px solid #f3f4f6", fontSize: 13 }}>
            <strong>{inc.category === "pothole" ? "Pothole" : "Blackspot"}</strong> — {inc.hit_count} hits
            <div style={{ color: "#555", fontSize: 12 }}>
              Peak Severity: {inc.peak_severity} | Avg Speed: {inc.avg_speed_kmh} km/h
            </div>
          </div>
        ))
      )}

      <h3 style={{ margin: "14px 0 8px", fontSize: 14 }}>Device Connectivity</h3>
      <DeviceStatusList devices={devices} onLocateDevice={onLocateDevice} compact />
    </section>
  );
}
