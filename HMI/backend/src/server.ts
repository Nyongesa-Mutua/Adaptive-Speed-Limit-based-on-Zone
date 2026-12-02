import {
  getAuthorityMapData,
  getSaccoDashboardData,
  insertTelemetryLog,
  type TelemetryInput,
  upsertIncident,
} from "./db";
import { findOrCreateIncidentId, redis } from "./geo";

const PORT = Number(process.env.PORT || 3000);
const POTHOLE_Z_THRESHOLD = Number(process.env.POTHOLE_Z_THRESHOLD || 1.8);
const BRAKE_G_THRESHOLD = Number(process.env.BRAKE_G_THRESHOLD || 0.45);
const RADIUS_METERS = Number(process.env.CLUSTER_RADIUS_M || 15);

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

  const normalized: Required<TelemetryInput> = {
    device_id: body.device_id || "unknown-device",
    trip_id: body.trip_id || "default-trip",
    lat: body.lat,
    lon: body.lon,
    speed_kmh: typeof body.speed_kmh === "number" ? body.speed_kmh : 0,
    accel_z_g: typeof body.accel_z_g === "number" ? body.accel_z_g : 1.0,
    brake_g: typeof body.brake_g === "number" ? body.brake_g : 0,
    recorded_at: body.recorded_at || new Date().toISOString(),
  };

  const isPothole = normalized.accel_z_g >= POTHOLE_Z_THRESHOLD && normalized.speed_kmh > 3;
  const isHarshBrake = normalized.brake_g >= BRAKE_G_THRESHOLD;

  const eventType = isPothole
    ? "pothole"
    : isHarshBrake
      ? "harsh_brake"
      : "telemetry";

  insertTelemetryLog(normalized, eventType);

  const clusters: Array<{ category: string; incidentId: string; hit_count: number; isNew: boolean }> = [];

  if (isPothole) {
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
      severity: normalized.accel_z_g,
      speedKmh: normalized.speed_kmh,
      seenAt: normalized.recorded_at,
      isNew: geoMatch.isNew,
    });
    clusters.push({ category: "pothole", incidentId: geoMatch.incidentId, hit_count: saved.hit_count, isNew: geoMatch.isNew });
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
    clusters.push({ category: "blackspot", incidentId: geoMatch.incidentId, hit_count: saved.hit_count, isNew: geoMatch.isNew });
  }

  return jsonResponse({ ok: true, event_type: eventType, clusters }, 201);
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
      return jsonResponse(getSaccoDashboardData());
    }

    return jsonResponse({ error: "Not found" }, 404);
  },
});

console.log(`Server listening on http://0.0.0.0:${PORT}`);
