# Adaptive Speed Limit & Road Telemetry System

A lightweight vehicle telemetry, spatial hazard clustering, and fleet/corridor monitoring platform. This guide covers the live GCP deployment (`35.208.165.226`), the hardware-to-cloud data contract for the ESP32 unit, and operational instructions for testing and troubleshooting.

---

## 1. Live System URLs & Endpoints

| Purpose | Method & URL | Consumer |
| :--- | :--- | :--- |
| **Live Web Dashboard** | `http://35.208.165.226:8080/` | Browser (SACCO Managers & Road Authorities) |
| **Telemetry Ingestion (Direct)** | `POST http://35.208.165.226:3000/api/telemetry` | ESP32 Hardware / Integration Layer |
| **Telemetry Ingestion (Proxy)** | `POST http://35.208.165.226:8080/api/telemetry` | ESP32 Hardware (via Nginx reverse proxy) |
| **Server Health Check** | `GET http://35.208.165.226:3000/health` | Monitoring / Smoke Tests |
| **Road Authority Map Data** | `GET http://35.208.165.226:3000/api/map/authorities` | Frontend (`Road Authority View`) |
| **SACCO Fleet Data** | `GET http://35.208.165.226:3000/api/map/sacco` | Frontend (`SACCO Manager View`) |

> **Firewall Requirement:** Ensure GCP VPC firewall rules allow inbound TCP traffic on ports `8080` and `3000`.

---

## 2. How the System Works (Plain-Language Overview)

The system acts as a pipeline between the physical hardware unit inside a vehicle and a central cloud dashboard:

```text
[ ESP32 + GPS + 6-Axis IMU ] ──(HTTP JSON POST)──> [ GCP Cloud Server: 35.208.165.226 ]
                                                                │
                                   ┌────────────────────────────┼────────────────────────────┐
                                   ▼                            ▼                            ▼
                         [ hmi_road-redis_1 ]        [ hmi_road-backend_1 ]       [ hmi_road-frontend_1 ]
                         (15m Spatial Memory)        (Bun API & Analytics)        (Nginx Live Dashboard)
```

1. **Vehicle Hardware Unit (ESP32 + GPS + IMU):** Samples location, ground speed, vertical road shock (`accel_z_g`), and braking deceleration (`brake_g`), transmitting JSON packets over cellular HTTP.
2. **Spatial Memory (`hmi_road-redis_1`):** Uses GeoRedis to check a **15-meter radius** around incoming potholes or harsh-braking spots. If an incident already exists nearby, its hit count increments instead of creating duplicate map pins.
3. **Analytics & Storage (`hmi_road-backend_1`):** Built with Bun and SQLite (WAL mode). Evaluates G-force thresholds, classifies road speed zones, calculates driver smoothness and fuel-efficiency scores, and persists raw trip logs (`trips.db`).
4. **Web Dashboard (`hmi_road-frontend_1`):** Served by Nginx (`port 8080`). Renders the React + Leaflet map interface and forwards `/api/*` requests to the backend container.

---

## 3. Hardware-to-Cloud Data Contract

* **Endpoint:** `POST http://35.208.165.226:3000/api/telemetry`
* **Header:** `Content-Type: application/json`

### Sample JSON Payload
```json
{
  "device_id": "esp32-unit-01",
  "trip_id": "test-run-01",
  "lat": -1.2921,
  "lon": 36.8219,
  "speed_kmh": 38.5,
  "accel_z_g": 2.15,
  "brake_g": 0.12,
  "recorded_at": "2026-12-02T14:30:00Z"
}
```

### Field Reference & Detection Thresholds

| Field | Type | Required | Description & Threshold Rule |
| :--- | :--- | :--- | :--- |
| `device_id` | String | **Yes** | Hardware unit identifier (e.g., `"esp32-unit-01"`). |
| `trip_id` | String | Optional | Session identifier (e.g., `"dec9-roadtest"`). Defaults to `"default-trip"` if omitted. |
| `lat` | Number | **Yes** | GPS latitude in decimal degrees (must be a raw number, not a string). |
| `lon` | Number | **Yes** | GPS longitude in decimal degrees (must be a raw number, not a string). |
| `speed_kmh` | Number | Optional | Vehicle speed in km/h (defaults to `0`). Used for congestion buckets (`< 15` congested, `15–35` moderate, `> 35` free flow). |
| `accel_z_g` | Number | Optional | Vertical shock in **g** (`1.0` = flat road). Values `>= 1.8` while `speed_kmh > 3` trigger a **pothole** cluster. |
| `brake_g` | Number | Optional | Longitudinal braking deceleration in **g**. Values `>= 0.45` trigger a **harsh-braking blackspot** cluster. |
| `recorded_at` | String | Optional | ISO 8601 UTC timestamp. Defaults to server ingestion time if omitted. |

### Offline Store-and-Forward Note
No manual "Start Trip" button is required on the frontend. If cellular connectivity drops during a drive, buffer packets on the ESP32's local flash/SD storage with their original `recorded_at` timestamps and flush them sequentially once reconnected.

---

## 4. Dashboard Views (`http://35.208.165.226:8080/`)

* **Road Authority View (NTSA / KeNHA / KURA):**
  * Plots clustered **Pothole** and **Blackspot** markers (15m radius grouping). Markers shift from amber to red and grow larger as `hit_count` increases.
  * Displays color-coded speed and dwell-time zones along corridors.
* **SACCO Manager View:**
  * Plots the vehicle's chronological route polyline and highlights exact coordinates of harsh braking and rough bump events.
  * Displays per-unit **Smoothness Scores (0–100)**, **Fuel Efficiency Index (0–100)**, average/max speed, and event counts.
* **Trip Filter:** Use the top dropdown to inspect `"All Trips"` or isolate a single `trip_id`.

---

## 5. Deployment & Local/VM Operations

### Start or Rebuild Services (Podman Compose)
```bash
# Build and start Redis, Backend, and Frontend in the background
podman compose up -d --build

# Check running containers
podman compose ps

# View backend logs
podman compose logs -f road-backend
```

### Smoke Test & Seed Script
Send a single test pothole event via `curl`:
```bash
curl -X POST http://35.208.165.226:3000/api/telemetry \
  -H "Content-Type: application/json" \
  -d '{"device_id":"esp32-unit-01","trip_id":"bench-test","lat":-1.2921,"lon":36.8219,"speed_kmh":35,"accel_z_g":2.2,"brake_g":0.1}'
```

Or populate a multi-point sample road trip:
```bash
API_URL=http://35.208.165.226:3000/api/telemetry bun run backend/scripts/seed-trip.ts
```

### Reset Test Database & Redis Volumes
To wipe test data and start with a clean slate:
```bash
podman compose down -v
podman compose up -d
```

---

## 6. Common Troubleshooting

* **Frontend shows `"Could not load telemetry data from backend"`:**
  * Ensure `frontend/src/api.ts` uses nullish coalescing (`??`) rather than logical OR (`||`) so an empty `VITE_API_URL=""` routes through Nginx `/api/...` instead of falling back to `http://localhost:3000`:
    ```ts
    const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:3000";
    ```
  * Rebuild the frontend container after updating: `podman compose up -d --build road-frontend`.
* **External `curl` or ESP32 connection times out:**
  * Verify GCP firewall rules allow TCP ports `3000` and `8080`, and confirm containers are bound to `0.0.0.0` via `podman compose ps`.
* **HTTP `400` Bad Request on `/api/telemetry`:**
  * Confirm `lat` and `lon` are serialized as numeric JSON values rather than quoted strings.
