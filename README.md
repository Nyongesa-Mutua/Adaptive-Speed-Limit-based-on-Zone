# Adaptive Speed Limit based on Zone

A vehicle telemetry and road-safety prototype developed for the WFEO hackathon. It combines GPS and inertial sensor data with OpenStreetMap road-zone context and Open-Meteo weather conditions to recommend adaptive speed limits, detect potholes and harsh-braking blackspots, and surface live insights for road authorities and fleet managers.

## Overview

- **Road Authority View** — Clustered pothole and harsh-braking blackspot pins, congestion-coded corridor segments, and dwell alerts.
- **SACCO / Fleet Manager View** — Per-trip route polylines, real-time speed advisories, driving event markers, and driver smoothness & fuel-efficiency scores.
- **Adaptive Speed Engine** — Adjusts speed recommendations using zone type (school, hospital, market, urban, highway), weather (clear, wet, heavy rain), and nearby hazards within `150 m`.

## Repository Structure

| Directory | Status | Description |
|---|---|---|
| [`HMI/`](HMI/) | Implemented | Full-stack telemetry API (Bun + SQLite + Redis Geo) and React + Leaflet dashboard behind Nginx. See [**HMI Documentation**](HMI/README.md). |
| [`Communication Code/`](Communication%20Code/) | Implemented | ESP32 vehicle telemetry firmware (NEO-6M GPS + MPU6050 IMU) sending HTTP telemetry and receiving adaptive speed limits. See [**Firmware Documentation**](Communication%20Code/README.md). |
| [`Hardware Code/`](Hardware%20Code/) | Placeholder | Reserved for additional hardware / schematic files. |
| [`Media/`](Media/) | Placeholder | Reserved for project images and presentation assets. |

## Quick Start

The runnable telemetry backend, spatial cache, and web dashboard live in [`HMI/`](HMI/):

```bash
cd HMI
podman compose up -d --build
# or:
docker compose up -d --build
```

Once running:

- **Dashboard:** <http://localhost:8080/>
- **Telemetry API:** <http://localhost:3000/api/telemetry> (or via Nginx at <http://localhost:8080/api/telemetry>)
- **Health Check:** <http://localhost:3000/health>

To populate sample Nairobi telemetry data, see the seed instructions in [`HMI/README.md`](HMI/README.md).

## Documentation

For full details on system architecture, telemetry API contracts, detection & scoring rules, configuration variables, hardware integration, local development, and troubleshooting, read [**`HMI/README.md`**](HMI/README.md).

## Project Status & License

This repository is under active hackathon development (`Hardware Code/` and `Media/` are currently placeholders). No license file is currently included in this repository.
