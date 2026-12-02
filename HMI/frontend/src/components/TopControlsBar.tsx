import type { ViewMode } from "../types";

interface Props {
  activeView: ViewMode;
  onChangeView: (view: ViewMode) => void;
  selectedTrip: string;
  tripOptions: string[];
  onChangeTrip: (trip: string) => void;
  onRefresh: () => void;
  loading: boolean;
}

export function TopControlsBar({
  activeView,
  onChangeView,
  selectedTrip,
  tripOptions,
  onChangeTrip,
  onRefresh,
  loading,
}: Props) {
  return (
    <header style={{ display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
      <div>
        <h1 style={{ margin: 0, fontSize: 22 }}>Road & Fleet Telemetry Dashboard</h1>
        <p style={{ margin: "4px 0 0", color: "#555", fontSize: 13 }}>
          {activeView === "authority"
            ? "Road Authority View — Potholes, blackspots & congestion zones"
            : "SACCO Manager View — Driver smoothness, fuel index & trip route"}
        </p>
      </div>

      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button
          onClick={() => onChangeView("authority")}
          style={{
            padding: "8px 14px",
            borderRadius: 6,
            cursor: "pointer",
            fontWeight: 600,
            background: activeView === "authority" ? "#111827" : "#f3f4f6",
            color: activeView === "authority" ? "#fff" : "#111827",
            border: "1px solid #d1d5db",
          }}
        >
          Road Authority
        </button>

        <button
          onClick={() => onChangeView("sacco")}
          style={{
            padding: "8px 14px",
            borderRadius: 6,
            cursor: "pointer",
            fontWeight: 600,
            background: activeView === "sacco" ? "#111827" : "#f3f4f6",
            color: activeView === "sacco" ? "#fff" : "#111827",
            border: "1px solid #d1d5db",
          }}
        >
          SACCO Manager
        </button>

        <select
          value={selectedTrip}
          onChange={(e) => onChangeTrip(e.target.value)}
          style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #d1d5db" }}
        >
          {tripOptions.map((trip) => (
            <option key={trip} value={trip}>
              {trip === "ALL" ? "All Trips" : trip}
            </option>
          ))}
        </select>

        <button
          onClick={onRefresh}
          disabled={loading}
          style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #d1d5db", cursor: "pointer" }}
        >
          {loading ? "Syncing..." : "Refresh"}
        </button>
      </div>
    </header>
  );
}
