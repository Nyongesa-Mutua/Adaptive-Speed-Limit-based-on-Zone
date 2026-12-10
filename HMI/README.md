# HMI — Road & Fleet Telemetry Platform

The Human-Machine Interface (HMI) and cloud telemetry stack for **Adaptive Speed Limit based on Zone**. It ingests vehicle GPS and inertial telemetry, enriches each sample with OpenStreetMap road-zone and Open-Meteo weather context, clusters potholes and harsh-braking blackspots in Redis Geo, persists trip history in SQLite, and serves a dual-view React + Leaflet dashboard behind Nginx.

---

## 1. Architecture & Components

```text
ESP32 + GPS + IMU (Vehicle Unit)
        │
        │ HTTP POST JSON
        ▼
Nginx (:8080) ──► /api/* & /health reverse proxy ──► Bun API (:3000)
                                                       │        │
                                                       │        ├──► Open-Meteo API (Weather, 15m cache)
                                                       │        └──► Overpass / OSM (Zones, 24h cache)
                                                       ▼
                                              Redis 7 (Geo + Cache) + SQLite (WAL)
                                                       │
                                                       ▼
                                         React 18 + Leaflet Dashboard (:8080)
```

| Service / Component | Technology | Responsibility |
|---|---|---|
| `road-frontend` | React 18, Vite, TypeScript, Leaflet, Nginx | Serves the web dashboard on port `8080` and proxies `/api/*` and `/health` to `road-backend` |
| `road-backend` | Bun, TypeScript, SQLite (WAL) | Validates telemetry, computes adaptive speed limits, clusters incidents, and serves map APIs on port `3000` |
| `road-redis` | Redis 7 (`appendonly yes`) | Caches weather/zone lookups and performs spatial radius searches (`GEOSEARCH`) for clustering and hazard warnings |

### Directory Layout

```text
HMI/
├── compose.yaml                      # Multi-service Podman / Docker Compose stack
├── backend/
│   ├── Dockerfile
│   ├── package.json
│   ├── README.md                     # Bare-metal Debian VM setup notes
│   ├── scripts/
│   │   └── seed-trip.ts              # Sample Nairobi (Waiyaki Way) telemetry generator
│   └── src/
│       ├── server.ts                 # Bun HTTP server, validation, and request pipeline
│       ├── context.ts                # Weather/zone context lookups and speed recommendations
│       ├── geo.ts                    # Redis Geo incident clustering & 150m hazard playback
│       └── db.ts                     # SQLite schema, migrations, and dashboard queries
└── frontend/
    ├── Dockerfile                    # Multi-stage Bun build + Nginx 1.27 runtime
    ├── nginx.conf                    # Reverse proxy for /api/ and /health
    ├── package.json
    ├── index.html
    └── src/
        ├── App.tsx                   # 5s polling loop, trip filter, and view switcher
        ├── api.ts                    # Backend fetch client
        ├── types.ts                  # Shared TypeScript interfaces
        └── components/
            ├── TopControlsBar.tsx    # Authority / SACCO view toggle, trip filter, refresh
            ├── MapCanvas.tsx         # Leaflet map with markers, corridor segments, and routes
            ├── AuthoritySummaryCard.tsx
            └── SaccoSummaryCard.tsx
```

---

## 2. Quick Start (Podman / Docker Compose)

### Prerequisites

- **Podman Compose** or **Docker Compose**
- **Bun** (optional, for running the seed script or backend outside containers)

### Start the Stack

```bash
cd HMI
podman compose up -d --build
# or:
docker compose up -d --build
```

Default local endpoints:

| Purpose | URL |
|---|---|
| Web Dashboard (Nginx) | <http://localhost:8080/> |
| Proxied Telemetry API | <http://localhost:8080/api/telemetry> |
| Direct Telemetry API | <http://localhost:3000/api/telemetry> |
| Health Check | <http://localhost:3000/health> (or `:8080/health`) |

### Container Operations

```bash
# Check service status
podman compose ps

# Tail backend or frontend logs
podman compose logs -f road-backend
podman compose logs -f road-frontend

# Reset persisted SQLite and Redis data (erases all test data)
podman compose down -v
podman compose up -d
```

> **Cloud / VM Firewall Note:** If deploying on a remote VM, ensure inbound TCP ports `8080` (dashboard & Nginx proxy) and `3000` (direct backend ingestion) are open in your firewall / security group rules.

### Seed Sample Telemetry

[`backend/scripts/seed-trip.ts`](backend/scripts/seed-trip.ts) sends an 8-point Nairobi/Waiyaki Way test sequence demonstrating normal driving, a multi-hit pothole cluster, a slow/dwell zone, and a harsh-braking blackspot:

```bash
cd HMI
API_URL=http://localhost:3000/api/telemetry bun run backend/scripts/seed-trip.ts
```

Or via the Nginx proxy:

```bash
API_URL=http://localhost:8080/api/telemetry bun run backend/scripts/seed-trip.ts
```

---

## 3. Telemetry & Dashboard API

### Health Check

```http
GET /health
```

Returns Redis ping status and database mode (`200 OK`):

```json
{
  "status": "ok",
  "redis": "PONG",
  "db": "sqlite-wal"
}
```

### Ingest Telemetry

```http
POST /api/telemetry
Content-Type: application/json
```

#### Sample Request

```json
{
  "device_id": "esp32-unit-01",
  "trip_id": "road-test-01",
  "lat": -1.2921,
  "lon": 36.8219,
  "speed_kmh": 38.5,
  "accel_z_g": 2.15,
  "brake_g": 0.12,
  "recorded_at": "2026-12-02T14:30:00Z"
}
```

#### Request Fields

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `device_id` | String | Recommended | `"unknown-device"` | Hardware / vehicle unit identifier |
| `trip_id` | String | Optional | `"default-trip"` | Trip/session ID used by the dashboard trip filter |
| `lat` | Number | **Yes** | — | GPS latitude in decimal degrees (must be a JSON number) |
| `lon` | Number | **Yes** | — | GPS longitude in decimal degrees (must be a JSON number) |
| `speed_kmh` | Number | Optional | `0` | Vehicle ground speed in km/h |
| `accel_z_g` | Number | Optional | `1.0` | Vertical acceleration in **g** (`1.0` = flat road) |
| `brake_g` | Number | Optional | `0` | Longitudinal braking deceleration in **g** |
| `recorded_at` | String | Optional | Server UTC time | Original ISO 8601 UTC timestamp |
| `event` | String | Optional | Computed server-side | Optional firmware classification (`"periodic"`, `"pothole"`, `"bump"`, `"harsh_brake"`, `"overspeed"`) |
| `sats` | Number | Optional | — | Optional GPS satellite count from vehicle unit |

#### Smoke Test (`curl`)

```bash
curl -X POST http://localhost:3000/api/telemetry \
  -H "Content-Type: application/json" \
  -d '{"device_id":"esp32-unit-01","trip_id":"bench-test","lat":-1.2921,"lon":36.8219,"speed_kmh":35,"accel_z_g":2.2,"brake_g":0.1}'
```

#### Sample Response (`201 Created`)

```json
{
  "ok": true,
  "event_type": "pothole",
  "recommended_speed_kmh": 40,
  "slow_down": false,
  "reasons": ["1 hazard(s) within 150m"],
  "road_surface_score": 0.2,
  "weather": "clear",
  "zone": "Urban Road",
  "upcoming_hazards": [
    { "id": "pothole-example", "category": "pothole", "distance_m": 12 }
  ],
  "clusters": [
    { "category": "pothole", "incidentId": "pothole-example", "hit_count": 1, "isNew": true }
  ]
}
```

### Dashboard Query Endpoints

```http
GET /api/map/authorities
GET /api/map/sacco
```

- `GET /api/map/authorities` returns:
  - `incidents`: Clustered `pothole` and `blackspot` records sorted by `hit_count DESC, peak_severity DESC`.
  - `heatmap`: `[lat, lon, intensity]` tuples (`min(1, hit_count / 5)`).
  - `segments`: Spatial speed buckets (`ROUND(lat, 3), ROUND(lon, 3)`, ~110 m grid) with `avg_speed_kmh`, `samples`, `dwell_alert`, and `congestion_status`.
- `GET /api/map/sacco` returns:
  - `drivers`: Per-`device_id` totals, speed stats, event counts, `smoothness_score`, and `fuel_efficiency_index`.
  - `recent_logs`: Up to 300 most recent `trip_logs` rows (ordered newest first).

All `/api/*` routes and `/health` are also exposed through Nginx on port `8080`.

---

## 4. Detection, Context & Scoring Rules

### Pothole & Harsh-Braking Clustering

| Event | Trigger Condition | Spatial Clustering (`CLUSTER_RADIUS_M = 15 m`) |
|---|---|---|
| **Pothole** | `event === "pothole"`, or (`event !== "bump"` and `|accel_z_g - 1.0| >= 0.5` and `speed_kmh > 3`) | Grouped in Redis key `geo:potholes` and stored as category `pothole` |
| **Harsh Braking / Blackspot** | `event === "harsh_brake"` or `brake_g >= 0.35` | Grouped in Redis key `geo:blackspots` and stored as category `blackspot` |

When a new detection falls within `15 m` of an existing incident of the same category, `hit_count` increments, coordinates update to the running average, `peak_severity` keeps the maximum reading, and `avg_speed_kmh` updates incrementally.

> If a single telemetry packet triggers both conditions, `event_type` is recorded as `"pothole"` and both `"pothole"` and `"blackspot"` clusters are updated.

### Zone & Weather Context

1. **Zone Classification ([`backend/src/context.ts`](backend/src/context.ts)):** Queries Overpass/OpenStreetMap around the vehicle coordinate (cached 24 hours per ~110 m grid in Redis):
   - School / college / university within `120 m` → **30 km/h**
   - Hospital / clinic within `120 m` → **30 km/h**
   - Marketplace within `120 m` → **30 km/h**
   - Highway (`trunk`, `primary`, `motorway`) within `60 m` → **80 km/h** (or OSM `maxspeed` tag if valid)
   - Fallback / default → **Urban Road (50 km/h)**
2. **Weather Context ([`backend/src/context.ts`](backend/src/context.ts)):** Queries Open-Meteo `precipitation` and `weather_code` (cached 15 minutes per ~1.1 km grid in Redis), falling back to `"clear"` on timeout or network failure:
   - `heavy_rain`: `precipitation >= 2.5 mm` or `weather_code >= 65`
   - `wet`: `precipitation > 0.1 mm` or `weather_code >= 51`
   - `clear`: otherwise

### Adaptive Speed Recommendation & Surface Score

Starting from the zone base speed limit, the backend applies adjustments:

- **Heavy rain:** `-20 km/h`
- **Wet road:** `-10 km/h`
- **Upcoming hazards** (up to 5 per category within `PLAYBACK_RADIUS_M = 150 m`): `-10 km/h` if 1 or more hazards exist

The final `recommended_speed_kmh` is floored at **`20 km/h`**, and `slow_down` is `true` when `speed_kmh > recommended_speed_kmh`.

Road surface smoothness for each telemetry packet is computed as:

```text
road_surface_score = clamp(1 - abs(accel_z_g - 1.0) / 1.5, 0, 1)
```

### Corridor Congestion & Fleet Scoring

- **Corridor congestion status** (per ~110 m bucket):
  - `congested`: `avg_speed_kmh < 15`
  - `moderate`: `15 <= avg_speed_kmh < 35`
  - `free_flow`: `avg_speed_kmh >= 35`
  - `dwell_alert`: `true` when `5` or more samples in the bucket have `speed_kmh < 3`
- **SACCO Fleet Scores** (per `device_id`):
  - `overspeed_events`: samples with `speed_kmh > recommended_speed_kmh` or `event_type = 'overspeed'`
  - `smoothness_score` = `clamp(100 - (6 × harsh_brake_events + 8 × overspeed_events + 2 × rough_bump_events), 0, 100)`
  - `fuel_efficiency_index` = `clamp(round(smoothness_score × 0.7 + min(avg_speed_kmh, 55) × 0.55), 25, 100)`

---

## 5. Dashboard Behavior

[`frontend/src/App.tsx`](frontend/src/App.tsx) polls `/api/map/authorities` and `/api/map/sacco` every **5 seconds** and updates React state only when the serialized JSON snapshot changes.

- **Road Authority View:**
  - Clustered pothole and blackspot markers (marker radius scales with `hit_count`, fill turns red at `hit_count >= 3`).
  - Congestion-coded corridor segment circles with dwell-alert popups.
  - Summary cards for pothole count, blackspot count, slow zones, and ranked incidents.
- **SACCO Manager View:**
  - Chronological trip route polyline (`trip_id` filterable via `"All Trips"` or a specific trip).
  - Event markers for potholes and harsh braking showing speed, target speed cap, zone, and weather.
  - Latest speed advisory banner (`Target Speed`, `Current`, and `SLOW DOWN` badge when exceeding target) plus per-device smoothness and fuel-efficiency cards.

---

## 6. Hardware Integration Notes (ESP32)

- Serialize `lat` and `lon` as numeric JSON values (not strings).
- Calibrate `accel_z_g` (vertical axis, `1.0` at rest on flat ground) and `brake_g` (longitudinal deceleration) to **g** units before transmission.
- Include the original ISO 8601 UTC `recorded_at` timestamp.
- **Offline Store-and-Forward:** No manual "Start Trip" action is required on the dashboard. If cellular connectivity drops, buffer packets locally (e.g., flash/SD) with their original `recorded_at` timestamps and flush sequentially on reconnect.
- Use `recommended_speed_kmh`, `slow_down`, and `upcoming_hazards` from the `POST /api/telemetry` response to drive in-cab driver alerts.

---

## 7. Configuration

| Variable | Default (`server.ts` / `compose.yaml`) | Description |
|---|---|---|
| `PORT` | `3000` | Backend HTTP listen port |
| `REDIS_URL` | `redis://127.0.0.1:6379` (`redis://road-redis:6379` in Compose) | Redis connection string |
| `DB_PATH` | `./data/trips.db` (`/app/data/trips.db` in Compose) | SQLite database file path |
| `POTHOLE_Z_THRESHOLD` | `1.5` | Upper `accel_z_g` threshold (`|accel_z_g - 1.0| >= POTHOLE_Z_THRESHOLD - 1.0` = `0.5 g`) to classify a pothole |
| `BRAKE_G_THRESHOLD` | `0.35` | Minimum `brake_g` to classify harsh braking |
| `CLUSTER_RADIUS_M` | `15` | Redis Geo clustering radius in meters |
| `PLAYBACK_RADIUS_M` | `150` | Ahead-hazard lookup radius in meters |
| `VITE_API_URL` | `""` in Compose (`http://localhost:3000` fallback in `api.ts`) | Frontend API base URL; empty string `""` routes via Nginx `/api/*` |

---

## 8. Local Development (Without Containers)

### Backend

Requires **Bun** (`bun:sqlite` and `Bun.serve` are used directly) and a running **Redis** instance:

```bash
cd HMI/backend
bun install
bun run dev
```

For bare-metal Debian VM setup notes, see [`backend/README.md`](backend/README.md).

### Frontend

```bash
cd HMI/frontend
bun install
VITE_API_URL=http://localhost:3000 bun run build
# or preview/serve with Vite:
VITE_API_URL=http://localhost:3000 npx vite
```

> **Note on `VITE_API_URL`:** [`frontend/src/api.ts`](frontend/src/api.ts) uses nullish coalescing (`import.meta.env.VITE_API_URL ?? "http://localhost:3000"`). Passing `VITE_API_URL=""` (as [`compose.yaml`](compose.yaml) does) ensures browser requests go to `/api/...` on the same origin through Nginx instead of calling `localhost:3000`.

---

## 9. Troubleshooting

- **Dashboard shows `"Could not load telemetry data from backend"`:**
  - Confirm `road-backend` and `road-redis` are running (`podman compose ps`) and `GET /health` responds `200 OK`.
  - If running behind Nginx, verify `VITE_API_URL` was built as `""` (not `/api`, which would double-prefix `/api/api/...`, and not `http://localhost:3000` on a remote host), then rebuild with `podman compose up -d --build road-frontend`.
- **External `curl` or ESP32 requests time out:**
  - Verify ports `3000` and `8080` are allowed by the host/cloud firewall and bound to `0.0.0.0`.
- **`400 Bad Request` on `POST /api/telemetry`:**
  - Ensure `Content-Type: application/json` is set, the JSON body is valid, and `lat` / `lon` are JSON numbers rather than strings.

---

## 10. Security & Prototype Limitations

This stack is a hackathon prototype built for demonstrations and field testing. Before production deployment, add:

- Device authentication and signed telemetry payloads (currently unauthenticated)
- Restricted CORS origins (currently `Access-Control-Allow-Origin: *`)
- TLS termination (HTTPS) in Nginx or an upstream load balancer
- Role-based access control (RBAC) for Authority vs. SACCO views
- Rate limiting, automated database backups, and data retention policies
