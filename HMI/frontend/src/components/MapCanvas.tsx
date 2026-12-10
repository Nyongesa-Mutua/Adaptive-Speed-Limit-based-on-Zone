import { useEffect, useMemo, useRef, useState } from "react";
import {
  Circle,
  CircleMarker,
  MapContainer,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import type { Map as LeafletMap } from "leaflet";
import type { DeviceStatus, Incident, SpeedSegment, TripLog, ViewMode } from "../types";
import { DEVICE_STATUS_META, formatLastSeen } from "../utils/deviceStatus";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:3000";
const DEFAULT_CENTER: [number, number] = [-1.286389, 36.817223]; // Nairobi

export interface MapFocusTarget {
  lat: number;
  lon: number;
  seq: number;
}

interface Props {
  activeView: ViewMode;
  selectedTrip: string;
  incidents: Incident[];
  segments: SpeedSegment[];
  tripLogs: TripLog[];
  devices?: DeviceStatus[];
  focusTarget?: MapFocusTarget | null;
}

function MapAutoFocus({
  center,
}: {
  center: [number, number] | null;
}) {
  const map = useMap();
  const hasAutoCenteredRef = useRef<boolean>(false);

  useEffect(() => {
    if (!center) return;
    if (!hasAutoCenteredRef.current) {
      hasAutoCenteredRef.current = true;
      map.setView(center, 14, { animate: false });
    }
  }, [center, map]);

  return null;
}

function MapFocusController({ focusTarget }: { focusTarget?: MapFocusTarget | null }) {
  const map = useMap();

  useEffect(() => {
    if (focusTarget) {
      map.setView([focusTarget.lat, focusTarget.lon], Math.max(map.getZoom(), 16), {
        animate: true,
      });
    }
  }, [focusTarget, map]);

  return null;
}

function getIncidentColor(category: Incident["category"], hitCount: number): string {
  if (hitCount >= 3) return "#b91c1c";
  if (category === "pothole") return "#d97706";
  return "#7c3aed";
}

function getSegmentColor(status: string): string {
  if (status === "congested") return "#dc2626";
  if (status === "moderate") return "#d97706";
  return "#16a34a";
}

export function MapCanvas({
  activeView,
  selectedTrip,
  incidents,
  segments,
  tripLogs,
  devices = [],
  focusTarget = null,
}: Props) {
  const mapRef = useRef<LeafletMap | null>(null);
  const [snappedLine, setSnappedLine] = useState<[number, number][]>([]);

  const devicesWithCoords = useMemo(
    () =>
      devices.filter(
        (d): d is DeviceStatus & { last_lat: number; last_lon: number } =>
          d.last_lat !== null && d.last_lon !== null
      ),
    [devices]
  );

  const chronologicalLogs = useMemo(
    () => [...tripLogs].sort((a, b) => a.id - b.id),
    [tripLogs]
  );

  const rawRouteLine: [number, number][] = useMemo(
    () => chronologicalLogs.map((l) => [l.lat, l.lon]),
    [chronologicalLogs]
  );

  useEffect(() => {
    if (activeView !== "sacco" || rawRouteLine.length < 2) {
      setSnappedLine(rawRouteLine);
      return;
    }

    let cancelled = false;
    const tripParam = encodeURIComponent(selectedTrip || "ALL");

    fetch(`${API_BASE}/api/map/route?trip_id=${tripParam}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (cancelled) return;
        if (
          Array.isArray(payload?.coordinates) &&
          payload.coordinates.length >= 2
        ) {
          setSnappedLine(payload.coordinates);
        } else {
          setSnappedLine(rawRouteLine);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSnappedLine(rawRouteLine);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeView, selectedTrip, rawRouteLine]);

  const focusCenter: [number, number] | null = useMemo(() => {
    if (incidents.length > 0) {
      return [incidents[0].lat, incidents[0].lon];
    }
    if (chronologicalLogs.length > 0) {
      const last = chronologicalLogs[chronologicalLogs.length - 1];
      return [last.lat, last.lon];
    }
    if (devicesWithCoords.length > 0) {
      return [devicesWithCoords[0].last_lat, devicesWithCoords[0].last_lon];
    }
    if (segments.length > 0) {
      return [segments[0].lat, segments[0].lon];
    }
    return null;
  }, [incidents, chronologicalLogs, devicesWithCoords, segments]);

  const activeRoutePositions =
    snappedLine.length >= 2 ? snappedLine : rawRouteLine;

  const eventLogs = useMemo(
    () => chronologicalLogs.filter((l) => l.event_type !== "telemetry"),
    [chronologicalLogs]
  );

  return (
    <div
      style={{
        position: "relative",
        border: "1px solid #e5e7eb",
        borderRadius: 10,
        overflow: "hidden",
        height: 520,
        background: "#f3f4f6",
      }}
    >
      <MapContainer
        center={DEFAULT_CENTER}
        zoom={13}
        style={{ height: "100%", width: "100%" }}
        ref={mapRef}
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        <MapAutoFocus center={focusCenter} />
        <MapFocusController focusTarget={focusTarget} />

        {activeView === "authority" && (
          <>
            {segments.map((seg, idx) => (
              <Circle
                key={`seg-${idx}-${seg.lat}-${seg.lon}`}
                center={[seg.lat, seg.lon]}
                radius={seg.dwell_alert ? 85 : 55}
                pathOptions={{
                  color: getSegmentColor(seg.congestion_status),
                  fillColor: getSegmentColor(seg.congestion_status),
                  fillOpacity: 0.22,
                  weight: seg.dwell_alert ? 2.5 : 1.5,
                }}
              >
                <Popup>
                  <strong>Road Segment ({seg.congestion_status})</strong>
                  <br />
                  Avg Speed: {seg.avg_speed_kmh} km/h ({seg.samples} samples)
                  {seg.dwell_alert && (
                    <>
                      <br />
                      <span style={{ color: "#b91c1c", fontWeight: 600 }}>
                        High Dwell / Slowdown Alert
                      </span>
                    </>
                  )}
                </Popup>
              </Circle>
            ))}

            {incidents.map((inc) => {
              const color = getIncidentColor(inc.category, inc.hit_count);
              const radius = Math.min(22, 8 + inc.hit_count * 2.5);

              return (
                <CircleMarker
                  key={inc.id}
                  center={[inc.lat, inc.lon]}
                  radius={radius}
                  pathOptions={{
                    color,
                    fillColor: color,
                    fillOpacity: 0.72,
                    weight: 2,
                  }}
                >
                  <Popup>
                    <strong>
                      {inc.category === "pothole"
                        ? "Pothole Cluster"
                        : "Harsh-Braking Blackspot"}
                    </strong>
                    <br />
                    Hits: <strong>{inc.hit_count}</strong> · Peak Severity:{" "}
                    {inc.peak_severity}
                    <br />
                    Avg Speed: {inc.avg_speed_kmh} km/h
                    <br />
                    Last Seen: {inc.last_seen}
                  </Popup>
                </CircleMarker>
              );
            })}
          </>
        )}

        {activeView === "sacco" && (
          <>
            {activeRoutePositions.length >= 2 && (
              <Polyline
                positions={activeRoutePositions}
                pathOptions={{ color: "#2563eb", weight: 4, opacity: 0.85 }}
              />
            )}

            {eventLogs.map((ev) => {
              const isBrake = ev.event_type === "harsh_brake";
              const color = isBrake ? "#dc2626" : "#d97706";

              return (
                <CircleMarker
                  key={ev.id}
                  center={[ev.lat, ev.lon]}
                  radius={7}
                  pathOptions={{
                    color,
                    fillColor: color,
                    fillOpacity: 0.85,
                    weight: 2,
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
                        {ev.zone_label ?? "Urban Road"} ·{" "}
                        {ev.weather_condition ?? "clear"}
                      </>
                    )}
                    <br />
                    Z: {ev.accel_z_g}g | Brake: {ev.brake_g}g
                  </Popup>
                </CircleMarker>
              );
            })}
          </>
        )}

        {devicesWithCoords.map((dev) => {
          const meta = DEVICE_STATUS_META[dev.status] ?? DEVICE_STATUS_META.offline;
          const isLive = dev.status === "live";
          return (
            <CircleMarker
              key={`device-${dev.device_id}`}
              center={[dev.last_lat, dev.last_lon]}
              radius={isLive ? 10 : 8}
              pathOptions={{
                color: meta.markerStroke,
                fillColor: meta.markerFill,
                fillOpacity: isLive ? 0.95 : 0.82,
                weight: isLive ? 3 : 2,
                dashArray: dev.status === "offline" ? "4 3" : undefined,
              }}
            >
              <Popup>
                <strong>{dev.device_id}</strong> — {meta.label}
                <br />
                Last seen: {formatLastSeen(dev.last_seen_seconds_ago)}
                <br />
                Speed: {dev.last_speed_kmh} km/h (Cap: {dev.last_recommended_speed_kmh} km/h)
                <br />
                Zone: {dev.last_zone_label} · {dev.last_weather_condition}
                <br />
                {dev.status === "offline" ? "Last known pos" : "Pos"}: {dev.last_lat.toFixed(5)},{" "}
                {dev.last_lon.toFixed(5)}
                {dev.last_trip_id && (
                  <>
                    <br />
                    Trip: {dev.last_trip_id}
                  </>
                )}
              </Popup>
            </CircleMarker>
          );
        })}
      </MapContainer>

      <div
        style={{
          position: "absolute",
          bottom: 10,
          left: 10,
          zIndex: 1000,
          background: "rgba(255, 255, 255, 0.94)",
          border: "1px solid #e5e7eb",
          borderRadius: 6,
          padding: "6px 10px",
          fontSize: 11,
          display: "flex",
          gap: 10,
          flexWrap: "wrap",
          boxShadow: "0 1px 3px rgba(0,0,0,0.08)",
        }}
      >
        <span>
          <strong style={{ color: "#16a34a" }}>●</strong> Live
        </span>
        <span>
          <strong style={{ color: "#d97706" }}>●</strong> Online (No GPS)
        </span>
        <span>
          <strong style={{ color: "#991b1b" }}>◌</strong> Offline (Last Location)
        </span>
      </div>
    </div>
  );
}
