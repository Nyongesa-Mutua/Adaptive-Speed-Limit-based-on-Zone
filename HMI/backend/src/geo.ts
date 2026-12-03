import Redis from "ioredis";

const REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";
export const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 2 });

const GEO_KEYS: Record<"pothole" | "blackspot", string> = {
  pothole: "geo:potholes",
  blackspot: "geo:blackspots",
};

export interface NearbyHazard {
  id: string;
  category: "pothole" | "blackspot";
  distance_m: number;
}

export async function findOrCreateIncidentId(
  category: "pothole" | "blackspot",
  lat: number,
  lon: number,
  radiusMeters = 15
): Promise<{ incidentId: string; isNew: boolean }> {
  const key = GEO_KEYS[category];

  // GEOSEARCH expects longitude first, then latitude
  const nearby = (await redis.geosearch(
    key,
    "FROMLONLAT",
    lon,
    lat,
    "BYRADIUS",
    radiusMeters,
    "m",
    "ASC",
    "COUNT",
    1
  )) as string[];

  if (nearby && nearby.length > 0 && nearby[0]) {
    return { incidentId: nearby[0], isNew: false };
  }

  const incidentId = `${category}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await redis.geoadd(key, lon, lat, incidentId);
  return { incidentId, isNew: true };
}

export async function getNearbyHazards(
  lat: number,
  lon: number,
  radiusMeters = 150
): Promise<NearbyHazard[]> {
  const results: NearbyHazard[] = [];

  for (const [category, key] of Object.entries(GEO_KEYS) as Array<
    ["pothole" | "blackspot", string]
  >) {
    const matches = (await redis.geosearch(
      key,
      "FROMLONLAT",
      lon,
      lat,
      "BYRADIUS",
      radiusMeters,
      "m",
      "WITHDIST",
      "ASC",
      "COUNT",
      5
    )) as Array<[string, string]>;

    for (const [id, dist] of matches || []) {
      results.push({
        id,
        category,
        distance_m: Math.round(Number(dist)),
      });
    }
  }

  return results.sort((a, b) => a.distance_m - b.distance_m);
}
