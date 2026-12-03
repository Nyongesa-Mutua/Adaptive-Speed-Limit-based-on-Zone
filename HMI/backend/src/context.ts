import { redis } from "./geo";

export interface WeatherContext {
  is_raining: boolean;
  precipitation_mm: number;
  weather_code: number;
  condition: "clear" | "wet" | "heavy_rain";
}

export interface ZoneContext {
  zone_type: "school" | "hospital" | "market" | "urban" | "highway";
  base_speed_limit: number;
  label: string;
}

export interface SpeedDecision {
  recommended_speed_kmh: number;
  slow_down: boolean;
  reasons: string[];
  road_surface_score: number;
}

// Cached 15 min per ~1.1km grid in Redis
export async function getWeatherContext(lat: number, lon: number): Promise<WeatherContext> {
  const key = `weather:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached) as WeatherContext;

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=precipitation,weather_code`;
    const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) throw new Error(`Weather HTTP ${res.status}`);

    const data = await res.json();
    const precip = Number(data?.current?.precipitation ?? 0);
    const code = Number(data?.current?.weather_code ?? 0);

    const isRaining = precip > 0.1 || code >= 51;
    const condition: WeatherContext["condition"] =
      precip >= 2.5 || code >= 65 ? "heavy_rain" : isRaining ? "wet" : "clear";

    const result: WeatherContext = {
      is_raining: isRaining,
      precipitation_mm: precip,
      weather_code: code,
      condition,
    };

    await redis.set(key, JSON.stringify(result), "EX", 900);
    return result;
  } catch {
    return { is_raining: false, precipitation_mm: 0, weather_code: 0, condition: "clear" };
  }
}

// Cached 24h per ~110m grid in Redis
export async function getZoneContext(lat: number, lon: number): Promise<ZoneContext> {
  const key = `zone:${lat.toFixed(3)}:${lon.toFixed(3)}`;
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached) as ZoneContext;

  try {
    const query = `
      [out:json][timeout:4];
      (
        node(around:120,${lat},${lon})["amenity"~"school|college|university|hospital|clinic|marketplace"];
        way(around:120,${lat},${lon})["amenity"~"school|college|university|hospital|clinic|marketplace"];
        way(around:60,${lat},${lon})["highway"];
      );
      out tags center 10;
    `;
    const res = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      body: `data=${encodeURIComponent(query)}`,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);

    const data = await res.json();
    const elements: Array<{ tags?: Record<string, string> }> = data?.elements ?? [];

    let zone: ZoneContext = {
      zone_type: "urban",
      base_speed_limit: 50,
      label: "Urban Road",
    };

    for (const el of elements) {
      const tags = el.tags || {};
      const amenity = tags.amenity || "";
      const highway = tags.highway || "";

      if (["school", "college", "university"].includes(amenity)) {
        zone = {
          zone_type: "school",
          base_speed_limit: 30,
          label: tags.name || "School Zone",
        };
        break;
      }
      if (["hospital", "clinic"].includes(amenity)) {
        zone = {
          zone_type: "hospital",
          base_speed_limit: 30,
          label: tags.name || "Hospital Zone",
        };
        break;
      }
      if (amenity === "marketplace") {
        zone = {
          zone_type: "market",
          base_speed_limit: 30,
          label: tags.name || "Market Zone",
        };
        break;
      }
      if (["trunk", "primary", "motorway"].includes(highway)) {
        const taggedMax = Number(tags.maxspeed);
        zone = {
          zone_type: "highway",
          base_speed_limit: Number.isFinite(taggedMax) && taggedMax > 0 ? taggedMax : 80,
          label: tags.name || "Highway Corridor",
        };
      }
    }

    await redis.set(key, JSON.stringify(zone), "EX", 86400);
    return zone;
  } catch {
    return { zone_type: "urban", base_speed_limit: 50, label: "Urban Road" };
  }
}

export function computeSpeedDecision(params: {
  currentSpeedKmh: number;
  accelZG: number;
  weather: WeatherContext;
  zone: ZoneContext;
  nearbyHazardCount: number;
}): SpeedDecision {
  let limit = params.zone.base_speed_limit;
  const reasons: string[] = [];

  if (["school", "hospital", "market"].includes(params.zone.zone_type)) {
    reasons.push(`${params.zone.label} (${limit} km/h cap)`);
  }

  if (params.weather.condition === "heavy_rain") {
    limit -= 20;
    reasons.push("Heavy rain");
  } else if (params.weather.condition === "wet") {
    limit -= 10;
    reasons.push("Wet road");
  }

  if (params.nearbyHazardCount > 0) {
    limit -= 10;
    reasons.push(`${params.nearbyHazardCount} hazard(s) within 150m`);
  }

  const recommended = Math.max(20, limit);
  const shockDelta = Math.abs(params.accelZG - 1.0);
  const roadSurfaceScore = Number(Math.max(0, Math.min(1, 1 - shockDelta / 1.5)).toFixed(2));

  return {
    recommended_speed_kmh: recommended,
    slow_down: params.currentSpeedKmh > recommended,
    reasons,
    road_surface_score: roadSurfaceScore,
  };
}
