const API_URL = process.env.API_URL || "http://localhost:3000/api/telemetry";

interface SamplePoint {
  device_id: string;
  trip_id: string;
  lat: number;
  lon: number;
  speed_kmh: number;
  accel_z_g: number;
  brake_g: number;
  recorded_at: string;
}

const baseTime = Date.now() - 10 * 60 * 1000;
const at = (offsetSec: number) => new Date(baseTime + offsetSec * 1000).toISOString();

// Sample points around Nairobi (Waiyaki Way / Westlands area)
const points: SamplePoint[] = [
  { device_id: "sacco-unit-01", trip_id: "trip-nbo-01", lat: -1.2683, lon: 36.8065, speed_kmh: 44, accel_z_g: 1.05, brake_g: 0.05, recorded_at: at(0) },
  // Pothole #1 — first hit
  { device_id: "sacco-unit-01", trip_id: "trip-nbo-01", lat: -1.2678, lon: 36.8072, speed_kmh: 36, accel_z_g: 2.35, brake_g: 0.1, recorded_at: at(10) },
  // Slow / dwell zone
  { device_id: "sacco-unit-01", trip_id: "trip-nbo-01", lat: -1.2672, lon: 36.8081, speed_kmh: 6, accel_z_g: 1.0, brake_g: 0.15, recorded_at: at(25) },
  { device_id: "sacco-unit-01", trip_id: "trip-nbo-01", lat: -1.2672, lon: 36.8081, speed_kmh: 2, accel_z_g: 1.0, brake_g: 0.0, recorded_at: at(40) },
  // Harsh braking -> blackspot #1
  { device_id: "sacco-unit-01", trip_id: "trip-nbo-01", lat: -1.2665, lon: 36.8090, speed_kmh: 28, accel_z_g: 1.2, brake_g: 0.65, recorded_at: at(55) },
  // Second vehicle hits the SAME pothole within ~5m -> hit_count becomes 2
  { device_id: "sacco-unit-02", trip_id: "trip-nbo-02", lat: -1.26782, lon: 36.80722, speed_kmh: 39, accel_z_g: 2.5, brake_g: 0.05, recorded_at: at(70) },
  // Third hit on same pothole -> hit_count becomes 3 (high-severity red pin)
  { device_id: "sacco-unit-01", trip_id: "trip-nbo-03", lat: -1.26779, lon: 36.80719, speed_kmh: 41, accel_z_g: 2.7, brake_g: 0.08, recorded_at: at(85) },
  // Second harsh brake near same blackspot -> hit_count becomes 2
  { device_id: "sacco-unit-02", trip_id: "trip-nbo-02", lat: -1.26652, lon: 36.80902, speed_kmh: 31, accel_z_g: 1.15, brake_g: 0.58, recorded_at: at(100) },
];

async function run() {
  console.log(`Sending ${points.length} sample telemetry points to ${API_URL}...`);
  for (const pt of points) {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pt),
    });
    const body = await res.json();
    console.log(pt.trip_id, pt.lat, pt.lon, "->", res.status, JSON.stringify(body));
  }
}

run().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
