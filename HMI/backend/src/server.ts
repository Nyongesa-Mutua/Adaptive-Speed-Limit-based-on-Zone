import {
  computeSpeedDecision,
  getWeatherContext,
  getZoneContext,
} from "./context";
import {
  db,
  getAuthorityMapData,
  getDeviceStatuses,
  getSaccoDashboardData,
  insertTelemetryLog,
  type TelemetryInput,
  upsertDeviceHeartbeat,
  upsertDeviceTelemetry,
  upsertIncident,
} from "./db";
import { findOrCreateIncidentId, getNearbyHazards, redis } from "./geo";

const PORT = Number(process.env.PORT || 3000);
const POTHOLE_Z_THRESHOLD = Number(process.env.POTHOLE_Z_THRESHOLD || 1.5);
const Z_DELTA_THRESHOLD = Math.max(0.1, POTHOLE_Z_THRESHOLD - 1.0);
const BRAKE_G_THRESHOLD = Number(process.env.BRAKE_G_THRESHOLD || 0.35);
const RADIUS_METERS = Number(process.env.CLUSTER_RADIUS_M || 15);
const PLAYBACK_RADIUS_M = Number(process.env.PLAYBACK_RADIUS_M || 150);
const DEVICE_OFFLINE_THRESHOLD_MS = Number(process.env.DEVICE_OFFLINE_THRESHOLD_MS || 15000);

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

async function getSnappedRoute(tripId: string): Promise<Array<[number, number]>> {
  const rows = (
    tripId && tripId !== "ALL"
      ? db
          .prepare(
            `SELECT lat, lon FROM trip_logs WHERE trip_id = ? ORDER BY id ASC LIMIT 100`
          )
          .all(tripId)
      : db
          .prepare(
            `SELECT lat, lon FROM trip_logs ORDER BY id DESC LIMIT 60`
          )
          .all()
          .reverse()
  ) as Array<{ lat: number; lon: number }>;

  const rawPoints: Array<[number, number]> = rows.map((r) => [r.lat, r.lon]);
  if (rawPoints.length < 2) return rawPoints;

  // Filter out ~10m near-duplicate points so GPS jitter doesn't cause detours
  const filtered: Array<[number, number]> = [rawPoints[0]];
  for (const pt of rawPoints.slice(1)) {
    const prev = filtered[filtered.length - 1];
    const distApprox = Math.hypot(pt[0] - prev[0], pt[1] - prev[1]);
    if (distApprox > 0.0001) {
      filtered.push(pt);
    }
  }
  if (filtered.length < 2) return rawPoints;

  const start = filtered[0];
  const end = filtered[filtered.length - 1];
  const cacheKey = `roadline:${tripId}:${filtered.length}:${start[0].toFixed(4)},${start[1].toFixed(4)}:${end[0].toFixed(4)},${end[1].toFixed(4)}`;

  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      return JSON.parse(cached) as Array<[number, number]>;
    }
  } catch {
    // Ignore Redis cache read errors and proceed to routing fallback
  }

  try {
    // OSRM expects longitude,latitude pairs separated by semicolons
    const coordsStr = filtered.map(([lat, lon]) => `${lon},${lat}`).join(";");
    const url = `https://router.project-osrm.org/route/v1/driving/${coordsStr}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return rawPoints;

    const data = await res.json();
    const geoCoords: Array<[number, number]> | undefined =
      data?.routes?.[0]?.geometry?.coordinates;

    if (!Array.isArray(geoCoords) || geoCoords.length < 2) {
      return rawPoints;
    }

    // Flip [lon, lat] -> [lat, lon] for Leaflet
    const snapped: Array<[number, number]> = geoCoords.map(([lon, lat]) => [
      lat,
      lon,
    ]);

    try {
      await redis.set(cacheKey, JSON.stringify(snapped), "EX", 300);
    } catch {
      // Ignore Redis cache write errors
    }

    return snapped;
  } catch {
    return rawPoints;
  }
}

async function handleTelemetry(body: TelemetryInput) {
  if (typeof body.lat !== "number" || typeof body.lon !== "number") {
    return jsonResponse({ error: "lat and lon must be numbers" }, 400);
  }

  const normalized: Omit<Required<TelemetryInput>, "event" | "sats"> = {
    device_id: body.device_id || "unknown-device",
    trip_id: body.trip_id || "default-trip",
    lat: body.lat,
    lon: body.lon,
    speed_kmh: typeof body.speed_kmh === "number" ? body.speed_kmh : 0,
    accel_z_g: typeof body.accel_z_g === "number" ? body.accel_z_g : 1.0,
    brake_g: typeof body.brake_g === "number" ? body.brake_g : 0,
    recorded_at: body.recorded_at || new Date().toISOString(),
  };

  const firmwareEvent =
    typeof body.event === "string" ? body.event.trim().toLowerCase() : "";
  const zShockDelta = Math.abs(normalized.accel_z_g - 1.0);
  const isBumpEvent = firmwareEvent === "bump";
  const isPothole =
    firmwareEvent === "pothole" ||
    (!isBumpEvent && zShockDelta >= Z_DELTA_THRESHOLD && normalized.speed_kmh > 3);
  const isHarshBrake =
    firmwareEvent === "harsh_brake" || normalized.brake_g >= BRAKE_G_THRESHOLD;

  // 1. Fetch cached/live weather, zone, and 150m hazard playback in parallel
  const [weather, zone, upcomingHazards] = await Promise.all([
    getWeatherContext(normalized.lat, normalized.lon),
    getZoneContext(normalized.lat, normalized.lon),
    getNearbyHazards(normalized.lat, normalized.lon, PLAYBACK_RADIUS_M),
  ]);

  // 2. Compute speed recommendation & road surface score
  const decision = computeSpeedDecision({
    currentSpeedKmh: normalized.speed_kmh,
    accelZG: normalized.accel_z_g,
    weather,
    zone,
    nearbyHazardCount: upcomingHazards.length,
  });

  const eventType = isPothole
    ? "pothole"
    : isHarshBrake
      ? "harsh_brake"
      : isBumpEvent
        ? "bump"
        : firmwareEvent === "overspeed" || decision.slow_down
          ? "overspeed"
          : "telemetry";

  // 3. Persist movement + context + latest device presence to SQLite
  const serverReceivedAt = new Date().toISOString();
  insertTelemetryLog(normalized, {
    eventType,
    recommendedSpeedKmh: decision.recommended_speed_kmh,
    zoneLabel: zone.label,
    weatherCondition: weather.condition,
  });

  upsertDeviceTelemetry({
    deviceId: normalized.device_id,
    tripId: normalized.trip_id,
    lat: normalized.lat,
    lon: normalized.lon,
    speedKmh: normalized.speed_kmh,
    zoneLabel: zone.label,
    weatherCondition: weather.condition,
    recommendedSpeedKmh: decision.recommended_speed_kmh,
    eventType,
    sats: typeof body.sats === "number" ? body.sats : undefined,
    hasGpsFix: true,
    seenAt: serverReceivedAt,
  });

  // 4. Cluster new potholes/blackspots in GeoRedis + SQLite
  const clusters: Array<{
    category: string;
    incidentId: string;
    hit_count: number;
    isNew: boolean;
  }> = [];

  if (isPothole) {
    const potholeSeverity =
      normalized.accel_z_g >= 1.0 ? normalized.accel_z_g : 1.0 + zShockDelta;
    const geoMatch = await findOrCreateIncidentId(
      "pothole",
      normalized.lat,
      normalized.lon,
      RADIUS_METERS
    );
    const saved = upsertIncident({
      id: geoMatch.incidentId,
      category: "pothole",
      lat: normalized.lat,
      lon: normalized.lon,
      severity: potholeSeverity,
      speedKmh: normalized.speed_kmh,
      seenAt: normalized.recorded_at,
      isNew: geoMatch.isNew,
    });
    clusters.push({
      category: "pothole",
      incidentId: geoMatch.incidentId,
      hit_count: saved.hit_count,
      isNew: geoMatch.isNew,
    });
  }

  if (isHarshBrake) {
    const geoMatch = await findOrCreateIncidentId(
      "blackspot",
      normalized.lat,
      normalized.lon,
      RADIUS_METERS
    );
    const saved = upsertIncident({
      id: geoMatch.incidentId,
      category: "blackspot",
      lat: normalized.lat,
      lon: normalized.lon,
      severity: normalized.brake_g,
      speedKmh: normalized.speed_kmh,
      seenAt: normalized.recorded_at,
      isNew: geoMatch.isNew,
    });
    clusters.push({
      category: "blackspot",
      incidentId: geoMatch.incidentId,
      hit_count: saved.hit_count,
      isNew: geoMatch.isNew,
    });
  }

  return jsonResponse(
    {
      ok: true,
      event_type: eventType,
      recommended_speed_kmh: decision.recommended_speed_kmh,
      slow_down: decision.slow_down,
      reasons: decision.reasons,
      road_surface_score: decision.road_surface_score,
      weather: weather.condition,
      zone: zone.label,
      upcoming_hazards: upcomingHazards,
      clusters,
    },
    201
  );
}

interface HeartbeatInput {
  device_id?: string;
  trip_id?: string;
  has_fix?: boolean;
  sats?: number;
}

async function handleHeartbeat(body: HeartbeatInput) {
  const deviceId = typeof body.device_id === "string" ? body.device_id.trim() : "";
  if (!deviceId) {
    return jsonResponse({ error: "device_id is required" }, 400);
  }

  const seenAt = new Date().toISOString();
  const hasFix = Boolean(body.has_fix);
  upsertDeviceHeartbeat({
    deviceId,
    tripId: typeof body.trip_id === "string" && body.trip_id.trim() ? body.trip_id.trim() : undefined,
    hasGpsFix: hasFix,
    sats: typeof body.sats === "number" ? body.sats : undefined,
    seenAt,
  });

  return jsonResponse({
    ok: true,
    device_id: deviceId,
    status: hasFix ? "live" : "no_fix",
    server_time: seenAt,
  });
}

Bun.serve({
  port: PORT,
  async fetch(req) {
    if (req.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }

    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/health") {
      const pong = await redis.ping();
      return jsonResponse({ status: "ok", redis: pong, db: "sqlite-wal" });
    }

    if (req.method === "POST" && url.pathname === "/api/telemetry") {
      try {
        const body = (await req.json()) as TelemetryInput;
        return await handleTelemetry(body);
      } catch {
        return jsonResponse({ error: "Invalid JSON payload" }, 400);
      }
    }

    if (req.method === "POST" && url.pathname === "/api/devices/heartbeat") {
      try {
        const body = (await req.json()) as HeartbeatInput;
        return await handleHeartbeat(body);
      } catch {
        return jsonResponse({ error: "Invalid JSON payload" }, 400);
      }
    }

    if (req.method === "GET" && url.pathname === "/api/devices") {
      return jsonResponse({
        online_threshold_ms: DEVICE_OFFLINE_THRESHOLD_MS,
        devices: getDeviceStatuses(DEVICE_OFFLINE_THRESHOLD_MS),
      });
    }

    if (req.method === "GET" && url.pathname === "/api/map/authorities") {
      return jsonResponse(getAuthorityMapData());
    }

    if (req.method === "GET" && url.pathname === "/api/map/sacco") {
      return jsonResponse(
        getSaccoDashboardData({
          zDeltaThreshold: Z_DELTA_THRESHOLD,
          brakeGThreshold: BRAKE_G_THRESHOLD,
          offlineThresholdMs: DEVICE_OFFLINE_THRESHOLD_MS,
        })
      );
    }

    if (req.method === "GET" && url.pathname === "/api/map/route") {
      const tripId = url.searchParams.get("trip_id") || "ALL";
      const coordinates = await getSnappedRoute(tripId);
      return jsonResponse({ trip_id: tripId, coordinates });
    }

    return jsonResponse({ error: "Not found" }, 404);
  },
});

console.log(`Server listening on http://0.0.0.0:${PORT}`);
