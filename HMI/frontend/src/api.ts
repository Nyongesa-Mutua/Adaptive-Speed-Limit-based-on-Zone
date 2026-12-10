import type { DashboardBundle } from "./types";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:3000";

export async function fetchDashboardBundle(): Promise<DashboardBundle> {
  const [authRes, saccoRes] = await Promise.all([
    fetch(`${API_BASE}/api/map/authorities`),
    fetch(`${API_BASE}/api/map/sacco`),
  ]);

  if (!authRes.ok || !saccoRes.ok) {
    throw new Error("Could not load telemetry data from backend");
  }

  const authData = await authRes.json();
  const saccoData = await saccoRes.json();

  return {
    incidents: authData.incidents ?? [],
    segments: authData.segments ?? [],
    drivers: saccoData.drivers ?? [],
    recentLogs: saccoData.recent_logs ?? [],
    devices: saccoData.devices ?? [],
  };
}
