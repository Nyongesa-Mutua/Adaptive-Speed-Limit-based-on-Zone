# Vehicle Unit Firmware (ESP32)

On-vehicle telemetry unit for the Adaptive Speed Limit project. It reads **location and speed** from a GPS module and **acceleration** from an MPU6050, detects **potholes, bumps and harsh braking**, and sends everything to the cloud telemetry API over WiFi.

## How it works

- **Sensing (`loop()`)**: feeds GPS data continuously and samples the MPU6050 at 100 Hz.
- **Pothole / bump**: a sudden shock on the Z axis above 0.5 g while moving faster than 10 km/h. Down-then-up is classed as a pothole, up-then-down as a bump.
- **Harsh braking**: forward deceleration above 0.35 g (MPU X axis must point forward).
- **Overspeed & adaptive limits**: `POST /api/telemetry` returns `recommended_speed_kmh`, `slow_down`, `zone`, `weather`, and `upcoming_hazards`. The firmware uses the server's `recommended_speed_kmh` as its active speed limit (falling back to `80 km/h` if offline for more than 30 s), driving the LED/buzzer and doubling the send rate while speeding.
- **Networking (separate task)**: packets go through a queue (with original GPS UTC `recorded_at`, `event`, and `sats`) to an HTTP sender that retries failed sends and parses the server's adaptive speed response, so slow WiFi never blocks the sensors.
- **No GPS fix means no data**: nothing is sent until the GPS has a valid fix (`ALLOW_SEND_WITHOUT_FIX = false`), so fake positions never reach the map.

## Setup

1. Install [VS Code](https://code.visualstudio.com/) with the **PlatformIO** extension, and open **this folder** (the one containing `platformio.ini`).
2. Check the server address (`TELEMETRY_URL`) at the top of `src/main.cpp`.
3. Build and upload: `pio run -t upload`
4. Open the serial monitor (115200 baud): `pio device monitor`

## Testing

- **Go outside** with the GPS antenna facing the sky. The first fix can take a few minutes.
- The serial monitor prints a status line with satellites, position, speed, braking and road status.
- **Desk test for bumps**: set `BUMP_MIN_SPEED_KMH = 0.0` and tap the board.
- **Desk test without GPS**: set `ALLOW_SEND_WITHOUT_FIX = true` to send a fixed Nairobi position. Set it back to `false` for real trips.
- Mount the board flat and rigid (X forward, Z up) and keep it still while it calibrates at boot.

## Tuning

All thresholds are constants at the top of `src/main.cpp`: `BUMP_THRESHOLD_G`, `HARSH_BRAKE_G`, `SPEED_LIMIT_KMH` and the reporting intervals. Calibrate them with real test drives.

## Limitations

- Pothole detection is threshold-based and needs calibration on real roads.
- Packets are not stored offline for long outages (the queue holds 20).
- This is a prototype: it uses plain HTTP without per-device authentication.

## Dependencies

[TinyGPSPlus](https://github.com/mikalhart/TinyGPSPlus) (installed automatically by PlatformIO). WiFi, HTTPClient and Wire come with the ESP32 Arduino core.