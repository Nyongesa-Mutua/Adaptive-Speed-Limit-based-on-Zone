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

export interface DashboardBundle {
  incidents: Incident[];
  segments: SpeedSegment[];
  drivers: DriverSummary[];
  recentLogs: TripLog[];
}
