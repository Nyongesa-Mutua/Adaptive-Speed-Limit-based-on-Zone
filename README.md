# Adaptive Speed Limit based on Zone

A telemetry and road-safety prototype developed for the WFEO hackathon. The system combines vehicle GPS and inertial measurements with live weather and OpenStreetMap zone data to recommend adaptive speed limits, detect potholes and harsh-braking blackspots, and provide two monitoring views:

- **Road Authority view** — corridor speed, dwell-time alerts, clustered pothole and harsh-braking incidents.
- **SACCO/Fleet Manager view** — vehicle routes, driving events, driver smoothness, and fuel-efficiency scores.

The primary implementation is under [`HMI/`](HMI/) and is built as a React frontend, Bun/TypeScript API, SQLite database, Redis Geo/Search store, and Nginx reverse proxy. Containerized services can be run locally with Docker or Podman Compose.

## Key Features

- **Adaptive speed recommendations** based on school, hospital, market, urban, or highway context
- Live precipitation and weather classification through Open-Meteo
- Potholes or harsh-braking incidents detected within 150 m
- **Spatial incident clustering** within a configurable 15 m radius using Redis Geo
- **Pothole detection** from vertical acceleration and movement speed
- **Harsh-braking / blackspot detection** from longitudinal deceleration
- Road corridor analytics with latitude/longitude buckets, congestion classes, and dwell alerts
- Fleet telemetry with recent-trip filtering, route polylines, event markers, and per-device summaries
- Smoothness and fuel-efficiency indicators derived from overspeed, braking, and rough-bump events
- Live dashboard refresh every five seconds
- Store-and-forward support for intermittent vehicle connectivity

## System Architecture

```text
ESP32 + GPS + IMU
        |
        | HTTP POST JSON
        v
Nginx on port 8080 --> /api/* reverse proxy --> Bun API on port 3000
                                                     |         |
                                                     |         +--> Open-Meteo weather API
                                                     |         +--> Overpass/OpenStreetMap zones
                                                     v
                                                SQLite + Redis
                                                     |
                                                     v
                                          React + Leaflet dashboard
```

| Component | Technology | Responsibility |
|---|---|---|
| Vehicle unit | ESP32, GPS, IMU | Sends location, speed, vertical shock, and braking telemetry |
| API | Bun, TypeScript | Validates input, calculates recommendations, persists events |
| Persistent telemetry | SQLite/WAL | Stores trip logs and road incidents |
| Spatial memory | Redis 7 | Caches weather/zone context and clusters incident coordinates |
| Frontend | React 18, Vite, TypeScript, Leaflet | Displays maps and fleet/authority dashboards |
| Web server | Nginx | Serves the frontend and proxies `/api` and `/health` |
| Deployment | Docker/Podman Compose | Runs the complete stack as three services |

## Repository Structure

```text
.
├── Communication Code/       # Reserved for communication-layer implementation
├── Harware Code/             # Reserved for vehicle/hardware implementation
├── HMI/                      # Human-machine interface and telemetry platform
│   ├── backend/
│   │   ├── src/
│   │   │   ├── server.ts    # HTTP API and request pipeline
│   │   │   ├── db.ts        # SQLite schema and dashboard queries
│   │   │   ├── geo.ts       # Redis Geo incident clustering
│   │   │   └── context.ts   # Zone/weather lookups and speed decisions
│   │   ├── scripts/
│   │   │   └── seed-trip.ts # Example Nairobi telemetry trip
│   │   ├── Dockerfile
│   │   ├── package.json
│   │   └── README.md
│   ├── frontend/
│   │   ├── src/
│   │   │   ├── App.tsx
│   │   │   ├── api.ts
│   │   │   ├── types.ts
│   │   │   └── components/
│   │   ├── nginx.conf
│   │   ├── Dockerfile
│   │   └── package.json
│   └── compose.yaml
└── Media/                    # Project images and presentation assets
```

## Quick Start

### Requirements

- Docker Compose or Podman Compose
- Optional: Bun for running scripts outside containers

### Run the HMI Stack

```bash
cd HMI
podman compose up -d --build
# or:
docker compose up -d --build
```

Open:

- Dashboard: <http://localhost:8080>
- Telemetry API: <http://localhost:3000/api/telemetry>
- Health check: <http://localhost:3000/health>

Container status and logs:

```bash
podman compose ps
podman compose logs -f road-backend
podman compose logs -f road-frontend
```

### Run the Seed Trip

The seed script sends representative points around Nairobi/Waiyaki Way to the API.

```bash
cd HMI
API_URL=http://localhost:3000/api/telemetry bun run backend/scripts/seed-trip.ts
```

For the proxied dashboard endpoint:

```bash
API_URL=http://localhost:8080/api/telemetry bun run backend/scripts/seed-trip.ts
```

### Reset Data

Compose volumes contain Redis data and SQLite state:

```bash
cd HMI
podman compose down -v
podman compose up -d
```

## Telemetry API

### Health

```http
GET /health
```

Example response:

```json
{
  "status": "ok",
  "redis": "PONG",
  "db": "sqlite-wal"
}
```

### Submit Telemetry

```http
POST /api/telemetry
Content-Type: application/json
```

Example:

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

| Field | Required | Default | Description |
|---|---:|---|---|
| `device_id` | Recommended | `unknown-device` | Vehicle or hardware unit identifier |
| `trip_id` | No | `default-trip` | Trip/session identifier used in dashboard filtering |
| `lat` | Yes | — | GPS latitude; must be a JSON number |
| `lon` | Yes | — | GPS longitude; must be a JSON number |
| `speed_kmh` | No | `0` | Ground speed in km/h |
| `accel_z_g` | No | `1.0` | Vertical acceleration in g |
| `brake_g` | No | `0` | Longitudinal braking deceleration |
| `recorded_at` | No | Server time | Original ISO 8601 timestamp |

Example ingestion:

```bash
curl -X POST http://localhost:3000/api/telemetry \
  -H "Content-Type: application/json" \
  -d '{"device_id":"esp32-unit-01","trip_id":"bench-test","lat":-1.2921,"lon":36.8219,"speed_kmh":35,"accel_z_g":2.2,"brake_g":0.1}'
```

A telemetry response includes the computed recommendation and clustered incidents:

```json
{
  "ok": true,
  "event_type": "pothole",
  "recommended_speed_kmh": 30,
  "slow_down": true,
  "reasons": ["Urban Road (50 km/h cap)"],
  "road_surface_score": 0.23,
  "weather": "clear",
  "zone": "Urban Road",
  "upcoming_hazards": [],
  "clusters": [
    { "category": "pothole", "incidentId": "pothole-example", "hit_count": 1, "isNew": true }
  ]
}
```

### Dashboard APIs

```http
GET /api/map/authorities
GET /api/map/sacco
```

- `/api/map/authorities` returns incidents, heatmap points, corridor segments, average speed, and dwell alerts.
- `/api/map/sacco` returns per-device summaries and up to 300 recent telemetry records.

All `/api/*` routes are also available through Nginx on port `8080`.

## Detection and Scoring Rules

### Potholes

A point is classified as a pothole when:

- `accel_z_g >= 1.8`
- `speed_kmh > 3`

Repeated detections within `15 m` are grouped into the same Redis/SQLite incident. Cluster position is averaged over successive detections, while peak severity and hit count are accumulated.

### Harsh Braking / Blackspots

A point is classified as a harsh-braking event when:

```text
brake_g >= 0.45
```

Repeated detections within `15 m` are grouped into the same blackspot cluster.

### Adaptive Speed Recommendation

The backend starts with the zone base limit:

| Zone | Default base limit |
|---|---:|
| School | 30 km/h |
| Hospital | 30 km/h |
| Market | 30 km/h |
| Urban road | 50 km/h |
| Highway corridor | 80 km/h or OSM `maxspeed` |

It then applies:

- Heavy rain: `-20 km/h`
- Wet road: `-10 km/h`
- One or more hazards within 150 m: `-10 km/h`

The final recommendation is never lower than `20 km/h`. `slow_down` is `true` when incoming vehicle speed exceeds the recommendation.

### Road Surface Score

```text
surface_score = clamp(1 - abs(accel_z_g - 1.0) / 1.5, 0, 1)
```

A value closer to `1` represents a smoother sample; a value closer to `0` represents a stronger deviation from flat-road acceleration.

### Fleet Scoring

For every device:

- **Smoothness score** = `100 - (6 × harsh brakes) - (8 × overspeed events) - (2 × rough bumps)`
- **Fuel-efficiency index** = bounded combination of the smoothness score and average speed
- **Overspeed event** = a point where `speed_kmh > 80`

## Frontend Behavior

The dashboard fetches authority and SACCO data every five seconds and updates React state only if the snapshot changes.

### Authority View

- Pothole and blackspot map markers
- Marker color/size based on incident hit count
- Heatmap points
- Congestion-coded corridor segments
- Dwell alerts for low-speed samples
- Incident and corridor summary cards

### SACCO/Fleet View

- Chronological trip route polyline
- Pothole and harsh-braking markers
- Trip selector for all or a specific `trip_id`
- Per-device average/max speed
- Harsh-brake, rough-bump, and overspeed counts
- Smoothness and fuel-efficiency scores

## Zone and Weather Services

Zone detection queries Overpass/OpenStreetMap for:

- Schools, colleges, and universities within 120 m
- Hospitals and clinics within 120 m
- Marketplaces within 120 m
- Highway roads within 60 m

Zone results are cached in Redis for 24 hours. Weather data comes from Open-Meteo and is cached for 15 minutes. Failed external requests fall back to an urban 50 km/h zone and clear-weather conditions.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Backend listen port |
| `REDIS_URL` | `redis://127.0.0.1:6379` | Redis connection string |
| `DB_PATH` | `./data/trips.db` | SQLite database path |
| `POTHOLE_Z_THRESHOLD` | `1.8` | Vertical g threshold for potholes |
| `BRAKE_G_THRESHOLD` | `0.45` | Braking g threshold for harsh braking |
| `CLUSTER_RADIUS_M` | `15` | Incident cluster radius |
| `PLAYBACK_RADIUS_M` | `150` | Hazard-warning lookup radius |
| `VITE_API_URL` | empty in Compose | Frontend API base; empty uses relative `/api` routes |

## Hardware Integration

A vehicle unit can integrate with the API once it has GPS and network connectivity.

- Send GPS coordinates as JSON numbers, not strings.
- `accel_z_g` should represent vertical acceleration in g, not raw ADC counts.
- `brake_g` should be calculated or calibrated from the longitudinal IMU axis.
- Send the original UTC timestamp to preserve trip ordering.
- Queue events locally when connectivity is unavailable, then replay in original order.
- Use the telemetry response to display or log `recommended_speed_kmh` and `slow_down` on an in-vehicle HMI.

ESP32 payloads can use port `3000` directly or port `8080` through Nginx.

## Development

### Backend

```bash
cd HMI/backend
bun install
bun run dev
```

The backend uses Bun SQLite and native Bun HTTP serving, so it requires Bun rather than Node.js in its current form.

### Frontend

```bash
cd HMI/frontend
npm install
npm run build
```

For direct backend development:

```bash
VITE_API_URL=http://localhost:3000 npm run build
```

## Troubleshooting

### Dashboard cannot load data

- Confirm the backend and Redis containers are running.
- Check `GET http://localhost:3000/health`.
- Inspect logs with `podman compose logs road-backend` or `docker compose logs road-backend`.
- Rebuild the frontend after changing `VITE_API_URL`.

### External clients or ESP32 cannot connect

- Expose ports `3000` and `8080` through the server or cloud firewall.
- Ensure Compose is binding to `0.0.0.0`.
- Use the host's public address instead of `localhost`.

### `400 Bad Request`

- Ensure `lat` and `lon` are JSON numbers.
- Confirm valid JSON.
- Set `Content-Type: application/json`.

### Redis or SQLite data persists unexpectedly

Compose volumes preserve data across restarts. Use `compose down -v` only if you intend to erase all test and application data.

## Security and Production Notes

This prototype is suitable for demonstrations and local testing, but is not production-hardened:

- No authentication or authorization
- CORS allows requests from any origin
- Telemetry endpoints accept unsigned payloads
- Redis and SQLite are local to the Compose deployment
- Fleet data has no encryption or retention policy

For real-world use, add TLS, device authentication, signed payloads, RBAC, database backups, observability, and rate limiting.

## Project Status

The repository is under active hackathon development. The hardware and communication directories are currently placeholders, while the HMI implementation contains the local/containerized dashboard and API prototype described above.

## License

No license file is currently included in this repository. Add a license if the project is intended for public reuse.
