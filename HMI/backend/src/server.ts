import {
  computeSpeedDecision,
  getWeatherContext,
  getZoneContext,
} from "./context";
import {
  getAuthorityMapData,
  getSaccoDashboardData,
  insertTelemetryLog,
  type TelemetryInput,
  upsertIncident,
} from "./db";
import { findOrCreateIncidentId, getNearbyHazards, redis } from "./geo";

const PORT = Number(process.env.PORT || 3000);
const POTHOLE_Z_THRESHOLD = Number(process.env.POTHOLE_Z_THRESHOLD || 1.5);
const Z_DELTA_THRESHOLD = Math.max(0.1, POTHOLE_Z_THRESHOLD - 1.0);
const BRAKE_G_THRESHOLD = Number(process.env.BRAKE_G_THRESHOLD || 0.35);
const RADIUS_METERS = Number(process.env.CLUSTER_RADIUS_M || 15);
const PLAYBACK_RADIUS_M = Number(process.env.PLAYBACK_RADIUS_M || 150);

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

  const firmwareEvent = typeof body.event === "string" ? body.event.trim().toLowerCase() : "";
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

  // 3. Persist movement + context to SQLite
  insertTelemetryLog(normalized, {
    eventType,
    recommendedSpeedKmh: decision.recommended_speed_kmh,
    zoneLabel: zone.label,
    weatherCondition: weather.condition,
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

    if (req.method === "GET" && url.pathname === "/api/map/authorities") {
      return jsonResponse(getAuthorityMapData());
    }

    if (req.method === "GET" && url.pathname === "/api/map/sacco") {
      return jsonResponse(
        getSaccoDashboardData({
          zDeltaThreshold: Z_DELTA_THRESHOLD,
          brakeGThreshold: BRAKE_G_THRESHOLD,
        })
      );
    }

    return jsonResponse({ error: "Not found" }, 404);
  },
});

console.log(`Server listening on http://0.0.0.0:${PORT}`);
