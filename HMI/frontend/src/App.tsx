import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchDashboardBundle } from "./api";
import { AuthoritySummaryCard } from "./components/AuthoritySummaryCard";
import { MapCanvas } from "./components/MapCanvas";
import { SaccoSummaryCard } from "./components/SaccoSummaryCard";
import { TopControlsBar } from "./components/TopControlsBar";
import type { DashboardBundle, ViewMode } from "./types";

const EMPTY_DATA: DashboardBundle = {
  incidents: [],
  segments: [],
  drivers: [],
  recentLogs: [],
};

export default function App() {
  const [activeView, setActiveView] = useState<ViewMode>("authority");
  const [selectedTrip, setSelectedTrip] = useState<string>("ALL");
  const [data, setData] = useState<DashboardBundle>(EMPTY_DATA);
  const [initialLoading, setInitialLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const lastSnapshotRef = useRef<string>("");

  const refresh = useCallback(async (isManual = false) => {
    try {
      if (isManual) setError(null);
      const bundle = await fetchDashboardBundle();
      const snapshot = JSON.stringify(bundle);

      if (snapshot !== lastSnapshotRef.current) {
        lastSnapshotRef.current = snapshot;
        setData(bundle);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load data");
    } finally {
      setInitialLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(() => refresh(false), 5000);
    return () => clearInterval(id);
  }, [refresh]);

  const tripOptions = useMemo(() => {
    const ids = Array.from(new Set(data.recentLogs.map((l) => l.trip_id).filter(Boolean)));
    return ["ALL", ...ids];
  }, [data.recentLogs]);

  const visibleLogs = useMemo(() => {
    if (selectedTrip === "ALL") return data.recentLogs;
    return data.recentLogs.filter((l) => l.trip_id === selectedTrip);
  }, [data.recentLogs, selectedTrip]);

  return (
    <main
      style={{
        fontFamily: "system-ui, -apple-system, sans-serif",
        maxWidth: 1280,
        margin: "0 auto",
        padding: 16,
        color: "#111827",
      }}
    >
      <TopControlsBar
        activeView={activeView}
        onChangeView={setActiveView}
        selectedTrip={selectedTrip}
        tripOptions={tripOptions}
        onChangeTrip={setSelectedTrip}
        onRefresh={() => refresh(true)}
        loading={initialLoading}
      />

      {error && (
        <div
          style={{
            padding: 10,
            marginBottom: 12,
            background: "#fef2f2",
            color: "#991b1b",
            border: "1px solid #fecaca",
            borderRadius: 8,
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
          gap: 16,
          alignItems: "start",
        }}
      >
        <div style={{ gridColumn: "span 2" }}>
          <MapCanvas
            activeView={activeView}
            incidents={data.incidents}
            segments={data.segments}
            tripLogs={visibleLogs}
          />
        </div>

        {activeView === "authority" ? (
          <AuthoritySummaryCard incidents={data.incidents} segments={data.segments} />
        ) : (
          <SaccoSummaryCard drivers={data.drivers} latestLog={visibleLogs[0]} />
        )}
      </div>
    </main>
  );
}
