import { useEffect, useMemo, useRef } from "react";
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, useMap } from "react-leaflet";
import type { Incident, SpeedSegment, TripLog, ViewMode } from "../types";

interface Props {
  activeView: ViewMode;
  incidents: Incident[];
  segments: SpeedSegment[];
  tripLogs: TripLog[];
}

const DEFAULT_NAIROBI: [number, number] = [-1.2921, 36.8219];

// Pans the map ONCE when real data first arrives, then leaves manual zoom/pan untouched
function InitialDataFitter({ target }: { target: [number, number] | null }) {
  const map = useMap();
  const hasFittedRef = useRef(false);

  useEffect(() => {
    if (target && !hasFittedRef.current) {
      hasFittedRef.current = true;
      map.setView(target, 15, { animate: false });
    }
  }, [map, target]);

  return null;
}

export function MapCanvas({ activeView, incidents, segments, tripLogs }: Props) {
  const chronologicalLogs = useMemo(() => [...tripLogs].reverse(), [tripLogs]);

  const firstDataCoord: [number, number] | null = useMemo(() => {
    if (chronologicalLogs.length > 0) {
      return [chronologicalLogs[0].lat, chronologicalLogs[0].lon];
    }
    if (incidents.length > 0) {
      return [incidents[0].lat, incidents[0].lon];
    }
    return null;
  }, [chronologicalLogs, incidents]);

  const routeLine: [number, number][] = useMemo(
    () => chronologicalLogs.map((l) => [l.lat, l.lon]),
    [chronologicalLogs]
  );

  return (
    <div style={{ height: 480, borderRadius: 8, overflow: "hidden", border: "1px solid #e5e7eb" }}>
      <MapContainer center={DEFAULT_NAIROBI} zoom={14} style={{ height: "100%", width: "100%" }}>
        <InitialDataFitter target={firstDataCoord} />

        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        {activeView === "sacco" && routeLine.length > 1 && (
          <Polyline positions={routeLine} pathOptions={{ color: "#2563eb", weight: 4 }} />
        )}

        {activeView === "sacco" &&
          chronologicalLogs
            .filter((l) => l.event_type !== "telemetry")
            .map((ev) => (
              <CircleMarker
                key={ev.id}
                center={[ev.lat, ev.lon]}
                radius={7}
                pathOptions={{
                  color:
                    ev.event_type === "harsh_brake"
                      ? "#dc2626"
                      : ev.event_type === "overspeed"
                        ? "#7c3aed"
                        : "#d97706",
                  fillOpacity: 0.85,
                }}
              >
                <Popup>
  <strong>{ev.event_type}</strong>
  <br />
  Unit: {ev.device_id} | Speed: {ev.speed_kmh} km/h
  {typeof ev.recommended_speed_kmh === "number" && (
    <>
      <br />
      Target Cap: {ev.recommended_speed_kmh} km/h
    </>
  )}
  {(ev.zone_label || ev.weather_condition) && (
    <>
      <br />
      {ev.zone_label ?? "Urban Road"} · {ev.weather_condition ?? "clear"}
    </>
  )}
</Popup>
              </CircleMarker>
            ))}

        {activeView === "authority" &&
          segments.map((seg) => (
            <CircleMarker
              key={`seg-${seg.lat}-${seg.lon}`}
              center={[seg.lat, seg.lon]}
              radius={9}
              pathOptions={{
                color:
                  seg.congestion_status === "congested"
                    ? "#dc2626"
                    : seg.congestion_status === "moderate"
                      ? "#d97706"
                      : "#16a34a",
                fillOpacity: 0.35,
              }}
            >
              <Popup>
                <strong>{seg.congestion_status}</strong> ({seg.avg_speed_kmh} km/h)
                {seg.dwell_alert && (
                  <>
                    <br />
                    Dwell / Slowdown Alert
                  </>
                )}
              </Popup>
            </CircleMarker>
          ))}

        {activeView === "authority" &&
          incidents.map((inc) => (
            <CircleMarker
              key={inc.id}
              center={[inc.lat, inc.lon]}
              radius={Math.min(18, 7 + inc.hit_count * 2)}
              pathOptions={{
                color: "#991b1b",
                fillColor: inc.hit_count >= 3 ? "#ef4444" : "#f59e0b",
                fillOpacity: 0.8,
              }}
            >
              <Popup>
                <strong>{inc.category.toUpperCase()}</strong> ({inc.hit_count} hits)
                <br />
                Peak: {inc.peak_severity} | Avg Speed: {inc.avg_speed_kmh} km/h
              </Popup>
            </CircleMarker>
          ))}
      </MapContainer>
    </div>
  );
}
