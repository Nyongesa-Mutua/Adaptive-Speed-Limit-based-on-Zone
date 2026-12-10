import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchDashboardBundle } from "./api";
import { AuthoritySummaryCard } from "./components/AuthoritySummaryCard";
import { MapCanvas, type MapFocusTarget } from "./components/MapCanvas";
import { SaccoSummaryCard } from "./components/SaccoSummaryCard";
import { TopControlsBar } from "./components/TopControlsBar";
import type { DashboardBundle, DeviceStatus, ViewMode } from "./types";

const EMPTY_DATA: DashboardBundle = {
  incidents: [],
  segments: [],
  drivers: [],
  recentLogs: [],
  devices: [],
};

export default function App() {
  const [activeView, setActiveView] = useState<ViewMode>("authority");
  const [selectedTrip, setSelectedTrip] = useState<string>("ALL");
  const [data, setData] = useState<DashboardBundle>(EMPTY_DATA);
  const [initialLoading, setInitialLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<MapFocusTarget | null>(null);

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
    const ids = Array.from(
      new Set(data.recentLogs.map((l) => l.trip_id).filter(Boolean))
    );
    return ["ALL", ...ids];
  }, [data.recentLogs]);

  const visibleLogs = useMemo(() => {
    if (selectedTrip === "ALL") return data.recentLogs;
    return data.recentLogs.filter((l) => l.trip_id === selectedTrip);
  }, [data.recentLogs, selectedTrip]);

  const liveCount = useMemo(
    () => data.devices.filter((d) => d.is_online).length,
    [data.devices]
  );
  const offlineCount = useMemo(
    () => data.devices.filter((d) => !d.is_online).length,
    [data.devices]
  );

  const handleLocateDevice = useCallback((device: DeviceStatus) => {
    if (device.last_lat !== null && device.last_lon !== null) {
      setFocusTarget({
        lat: device.last_lat,
        lon: device.last_lon,
        seq: Date.now(),
      });
    }
  }, []);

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
        liveCount={liveCount}
        offlineCount={offlineCount}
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
          gridTemplateColumns: "minmax(0, 2fr) minmax(320px, 1fr)",
          gap: 16,
          alignItems: "start",
        }}
      >
        <MapCanvas
          activeView={activeView}
          selectedTrip={selectedTrip}
          incidents={data.incidents}
          segments={data.segments}
          tripLogs={visibleLogs}
          devices={data.devices}
          focusTarget={focusTarget}
        />

        {activeView === "authority" ? (
          <AuthoritySummaryCard
            incidents={data.incidents}
            segments={data.segments}
            devices={data.devices}
            onLocateDevice={handleLocateDevice}
          />
        ) : (
          <SaccoSummaryCard
            drivers={data.drivers}
            devices={data.devices}
            latestLog={visibleLogs[0]}
            onLocateDevice={handleLocateDevice}
          />
        )}
      </div>
    </main>
  );
}
