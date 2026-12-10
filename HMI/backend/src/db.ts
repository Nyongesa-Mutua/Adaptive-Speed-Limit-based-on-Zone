import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const DB_PATH = process.env.DB_PATH || "./data/trips.db";
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH, { create: true });

db.run("PRAGMA journal_mode = WAL;");
db.run("PRAGMA synchronous = NORMAL;");

db.run(`
  CREATE TABLE IF NOT EXISTS trip_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT NOT NULL,
    trip_id TEXT NOT NULL DEFAULT 'default-trip',
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    speed_kmh REAL NOT NULL DEFAULT 0,
    accel_z_g REAL NOT NULL DEFAULT 1.0,
    brake_g REAL NOT NULL DEFAULT 0,
    event_type TEXT NOT NULL DEFAULT 'telemetry',
    recommended_speed_kmh REAL NOT NULL DEFAULT 50,
    zone_label TEXT NOT NULL DEFAULT 'Urban Road',
    weather_condition TEXT NOT NULL DEFAULT 'clear',
    recorded_at TEXT NOT NULL
  );
`);

// Safe migrations if trips.db already existed
for (const sql of [
  "ALTER TABLE trip_logs ADD COLUMN recommended_speed_kmh REAL NOT NULL DEFAULT 50;",
  "ALTER TABLE trip_logs ADD COLUMN zone_label TEXT NOT NULL DEFAULT 'Urban Road';",
  "ALTER TABLE trip_logs ADD COLUMN weather_condition TEXT NOT NULL DEFAULT 'clear';",
]) {
  try {
    db.run(sql);
  } catch {
    // Column already exists
  }
}

db.run(`
  CREATE TABLE IF NOT EXISTS road_incidents (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    hit_count INTEGER NOT NULL DEFAULT 1,
    peak_severity REAL NOT NULL DEFAULT 0,
    avg_speed_kmh REAL NOT NULL DEFAULT 0,
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL
  );
`);

db.run("CREATE INDEX IF NOT EXISTS idx_trip_logs_trip ON trip_logs(trip_id, recorded_at);");
db.run("CREATE INDEX IF NOT EXISTS idx_incidents_category ON road_incidents(category, hit_count DESC);");

export interface TelemetryInput {
  device_id?: string;
  trip_id?: string;
  lat: number;
  lon: number;
  speed_kmh?: number;
  accel_z_g?: number;
  brake_g?: number;
  recorded_at?: string;
  event?: string;
  sats?: number;
}

export interface EnrichedLogMeta {
  eventType: string;
  recommendedSpeedKmh: number;
  zoneLabel: string;
  weatherCondition: string;
}

const insertLogStmt = db.prepare(`
  INSERT INTO trip_logs (
    device_id, trip_id, lat, lon, speed_kmh, accel_z_g, brake_g,
    event_type, recommended_speed_kmh, zone_label, weather_condition, recorded_at
  ) VALUES (
    $device_id, $trip_id, $lat, $lon, $speed_kmh, $accel_z_g, $brake_g,
    $event_type, $recommended_speed_kmh, $zone_label, $weather_condition, $recorded_at
  )
`);

export function insertTelemetryLog(
  input: Omit<Required<TelemetryInput>, "event" | "sats">,
  meta: EnrichedLogMeta
): void {
  insertLogStmt.run({
    $device_id: input.device_id,
    $trip_id: input.trip_id,
    $lat: input.lat,
    $lon: input.lon,
    $speed_kmh: input.speed_kmh,
    $accel_z_g: input.accel_z_g,
    $brake_g: input.brake_g,
    $event_type: meta.eventType,
    $recommended_speed_kmh: meta.recommendedSpeedKmh,
    $zone_label: meta.zoneLabel,
    $weather_condition: meta.weatherCondition,
    $recorded_at: input.recorded_at,
  });
}

const getIncidentStmt = db.prepare(`SELECT * FROM road_incidents WHERE id = ?`);

const createIncidentStmt = db.prepare(`
  INSERT INTO road_incidents (
    id, category, lat, lon, hit_count, peak_severity, avg_speed_kmh, first_seen, last_seen
  ) VALUES ($id, $category, $lat, $lon, 1, $severity, $speed_kmh, $seen_at, $seen_at)
`);

const updateIncidentStmt = db.prepare(`
  UPDATE road_incidents
  SET
    lat = $lat,
    lon = $lon,
    hit_count = hit_count + 1,
    peak_severity = MAX(peak_severity, $severity),
    avg_speed_kmh = ROUND(((avg_speed_kmh * hit_count) + $speed_kmh) / (hit_count + 1), 2),
    last_seen = $seen_at
  WHERE id = $id
`);

export function upsertIncident(params: {
  id: string;
  category: "pothole" | "blackspot";
  lat: number;
  lon: number;
  severity: number;
  speedKmh: number;
  seenAt: string;
  isNew: boolean;
}) {
  const safeSeverity = Number(params.severity.toFixed(3));
  if (params.isNew) {
    createIncidentStmt.run({
      $id: params.id,
      $category: params.category,
      $lat: params.lat,
      $lon: params.lon,
      $severity: safeSeverity,
      $speed_kmh: params.speedKmh,
      $seen_at: params.seenAt,
    });
    return { id: params.id, hit_count: 1, created: true };
  }

  const existing = getIncidentStmt.get(params.id) as {
    lat: number;
    lon: number;
    hit_count: number;
  } | null;

  if (!existing) {
    createIncidentStmt.run({
      $id: params.id,
      $category: params.category,
      $lat: params.lat,
      $lon: params.lon,
      $severity: safeSeverity,
      $speed_kmh: params.speedKmh,
      $seen_at: params.seenAt,
    });
    return { id: params.id, hit_count: 1, created: true };
  }

  const nextLat = Number(
    ((existing.lat * existing.hit_count + params.lat) / (existing.hit_count + 1)).toFixed(6)
  );
  const nextLon = Number(
    ((existing.lon * existing.hit_count + params.lon) / (existing.hit_count + 1)).toFixed(6)
  );

  updateIncidentStmt.run({
    $id: params.id,
    $lat: nextLat,
    $lon: nextLon,
    $severity: safeSeverity,
    $speed_kmh: params.speedKmh,
    $seen_at: params.seenAt,
  });

  return { id: params.id, hit_count: existing.hit_count + 1, created: false };
}

export function getAuthorityMapData() {
  const incidents = db
    .prepare(`SELECT * FROM road_incidents ORDER BY hit_count DESC, peak_severity DESC`)
    .all() as Array<{
    id: string;
    category: "pothole" | "blackspot";
    lat: number;
    lon: number;
    hit_count: number;
    peak_severity: number;
    avg_speed_kmh: number;
    last_seen: string;
  }>;

  const speedBuckets = db
    .prepare(`
      SELECT
        ROUND(lat, 3) AS bucket_lat,
        ROUND(lon, 3) AS bucket_lon,
        ROUND(AVG(speed_kmh), 1) AS avg_speed_kmh,
        COUNT(*) AS samples,
        SUM(CASE WHEN speed_kmh < 3 THEN 1 ELSE 0 END) AS low_speed_samples
      FROM trip_logs
      GROUP BY ROUND(lat, 3), ROUND(lon, 3)
      HAVING samples >= 1
    `)
    .all() as Array<{
    bucket_lat: number;
    bucket_lon: number;
    avg_speed_kmh: number;
    samples: number;
    low_speed_samples: number;
  }>;

  const heatmap = incidents.map((inc) => [
    inc.lat,
    inc.lon,
    Math.min(1, Number((inc.hit_count / 5).toFixed(2))),
  ]);

  const segments = speedBuckets.map((b) => ({
    lat: b.bucket_lat,
    lon: b.bucket_lon,
    avg_speed_kmh: b.avg_speed_kmh,
    samples: b.samples,
    dwell_alert: b.low_speed_samples >= 5,
    congestion_status:
      b.avg_speed_kmh < 15 ? "congested" : b.avg_speed_kmh < 35 ? "moderate" : "free_flow",
  }));

  return { incidents, heatmap, segments };
}

export function getSaccoDashboardData(thresholds?: {
  zDeltaThreshold?: number;
  brakeGThreshold?: number;
}) {
  const zDeltaThreshold = thresholds?.zDeltaThreshold ?? 0.5;
  const brakeGThreshold = thresholds?.brakeGThreshold ?? 0.35;

  const recentLogs = db
    .prepare(`
      SELECT
        id, device_id, trip_id, lat, lon, speed_kmh, accel_z_g, brake_g,
        event_type, recommended_speed_kmh, zone_label, weather_condition, recorded_at
      FROM trip_logs
      ORDER BY id DESC
      LIMIT 300
    `)
    .all();

  const deviceSummary = db
    .prepare(`
      SELECT
        device_id,
        COUNT(*) AS total_points,
        ROUND(AVG(speed_kmh), 1) AS avg_speed_kmh,
        ROUND(MAX(speed_kmh), 1) AS max_speed_kmh,
        SUM(CASE WHEN event_type = 'harsh_brake' OR brake_g >= $brake_threshold THEN 1 ELSE 0 END) AS harsh_brake_events,
        SUM(CASE WHEN event_type IN ('pothole', 'bump') OR ABS(accel_z_g - 1.0) >= $z_delta_threshold THEN 1 ELSE 0 END) AS rough_bump_events,
        SUM(CASE WHEN event_type = 'overspeed' OR speed_kmh > recommended_speed_kmh THEN 1 ELSE 0 END) AS overspeed_events
      FROM trip_logs
      GROUP BY device_id
    `)
    .all({
      $brake_threshold: brakeGThreshold,
      $z_delta_threshold: zDeltaThreshold,
    }) as Array<{
    device_id: string;
    total_points: number;
    avg_speed_kmh: number;
    max_speed_kmh: number;
    harsh_brake_events: number;
    rough_bump_events: number;
    overspeed_events: number;
  }>;

  const scoredDrivers = deviceSummary.map((d) => {
    const penalty = d.harsh_brake_events * 6 + d.overspeed_events * 8 + d.rough_bump_events * 2;
    const smoothnessScore = Math.max(0, Math.min(100, 100 - penalty));
    const fuelEfficiencyIndex = Math.max(
      25,
      Math.min(100, Math.round(smoothnessScore * 0.7 + Math.min(d.avg_speed_kmh, 55) * 0.55))
    );

    return {
      ...d,
      smoothness_score: smoothnessScore,
      fuel_efficiency_index: fuelEfficiencyIndex,
    };
  });

  return { drivers: scoredDrivers, recent_logs: recentLogs };
}
