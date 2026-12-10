export type ViewMode = "authority" | "sacco";

export interface Incident {
  id: string;
  category: "pothole" | "blackspot";
  lat: number;
  lon: number;
  hit_count: number;
  peak_severity: number;
  avg_speed_kmh: number;
  last_seen: string;
}

export interface SpeedSegment {
  lat: number;
  lon: number;
  avg_speed_kmh: number;
  samples: number;
  dwell_alert: boolean;
  congestion_status: "congested" | "moderate" | "free_flow" | string;
}

export interface DriverSummary {
  device_id: string;
  total_points: number;
  avg_speed_kmh: number;
  max_speed_kmh: number;
  harsh_brake_events: number;
  rough_bump_events: number;
  overspeed_events: number;
  smoothness_score: number;
  fuel_efficiency_index: number;
}

export interface TripLog {
  id: number;
  device_id: string;
  trip_id: string;
  lat: number;
  lon: number;
  speed_kmh: number;
  accel_z_g: number;
  brake_g: number;
  event_type: string;
  recommended_speed_kmh?: number;
  zone_label?: string;
  weather_condition?: "clear" | "wet" | "heavy_rain" | string;
  recorded_at: string;
}

export type DevicePresence = "live" | "no_fix" | "offline";

export interface DeviceStatus {
  device_id: string;
  status: DevicePresence;
  is_online: boolean;
  has_gps_fix: boolean;
  last_trip_id: string | null;
  last_lat: number | null;
  last_lon: number | null;
  last_speed_kmh: number;
  last_zone_label: string;
  last_weather_condition: string;
  last_recommended_speed_kmh: number;
  last_event_type: string;
  sats: number;
  last_seen_at: string;
  last_location_at: string | null;
  last_seen_seconds_ago: number;
}

export interface DashboardBundle {
  incidents: Incident[];
  segments: SpeedSegment[];
  drivers: DriverSummary[];
  recentLogs: TripLog[];
  devices: DeviceStatus[];
}
