/*
 * ============================================================================
 *  VEHICLE UNIT FIRMWARE  -  real GPS + real MPU6050  ->  HTTP telemetry
 * ============================================================================
 *  What program does:
 *    1. Reads LOCATION and SPEED from the NEO-6M GPS module (over UART2).
 *    2. Reads ACCELERATION from the MPU6050 (over I2C) about 100 times a second.
 *    3. Looks for POTHOLES / BUMPS (sudden up-down shocks) and HARSH BRAKING.
 *    4. Packs everything into JSON and POSTs it to a cloud server.
 *
 *  Design idea:
 *    Sending data over WiFi is SLOW and BLOCKING (an HTTP POST can take
 *    hundreds of milliseconds, or seconds if the network is bad). If we did
 *    that in the same loop that reads the sensors, we would MISS potholes
 *    and lose GPS characters while waiting for the network.
 *    So we split the work into two "tasks" (FreeRTOS threads):
 *
 *        [ loop() on core 1 ]                       [ networkTask on core 0 ]
 *        read GPS + MPU, detect events  --QUEUE-->   take packets, POST them
 *        (never waits for the network)              (may wait as long as it needs)
 *
 *    The QUEUE is a safe "mailbox" between the two. The sensing side drops
 *    packets in; the network side picks them up one by one.
 *
 *  WIRING
 *    GPS  TX  -> GPIO16      GPS  RX  -> GPIO17   
 *    MPU  SDA -> GPIO21    MPU  SCL -> GPIO22    
 * ============================================================================
 */

#include <Arduino.h>       // Core Arduino functions (needed in PlatformIO)
#include <WiFi.h>          // ESP32 WiFi
#include <HTTPClient.h>    // Easy HTTP requests
#include <Wire.h>          // I2C bus (to talk to the MPU6050)
#include <TinyGPSPlus.h>   // Decodes GPS NMEA sentences into numbers

//============================================================================
//  1. SETTINGS 
//============================================================================
//WiFi 
const char* WIFI_SSID = "GLH";
const char* WIFI_PASS = "313M@5u6";
//Server 
const char* TELEMETRY_URL = "http://35.208.165.226:3000/api/telemetry";
const char* HEALTH_URL    = "http://35.208.165.226:3000/health";
const char* DEVICE_ID     = "esp32-unit-01";
//Pins Configuration
const int MPU_SDA_PIN = 21;
const int MPU_SCL_PIN = 22;
const int GPS_RX_PIN  = 16;  
const int GPS_TX_PIN  = 17;  
const int LED_PIN     = 2;    // onboard LED 
const int BUZZER_PIN  = 4;    // optional buzzer 
// Reporting 
const unsigned long NORMAL_INTERVAL_MS    = 2000;  // normal: one packet every 2 s
const unsigned long OVERSPEED_INTERVAL_MS = 1000;  // while speeding: every 1 s
const float SPEED_LIMIT_KMH = 80.0;                // local LED/buzzer limit (match your server)
//Pothole and bump detection 
const float BUMP_THRESHOLD_G    = 0.5;    // how far Z must move from baseline to count (g)
const float BUMP_MIN_SPEED_KMH  = 10.0;   // ignore shocks when (almost) stopped.
                                          //   >>> set to 0.0 to test by tapping the board on a desk <<<
const unsigned long BUMP_WINDOW_MS  = 200;   // watch the shock for 200 ms to see its shape
const unsigned long BUMP_LOCKOUT_MS = 500;   // after one event, ignore new ones for 0.5 s
const float BASELINE_ALPHA = 0.02;           // how fast the "normal Z" baseline adapts (0..1)
//  Harsh braking 
const float HARSH_BRAKE_G = 0.35;               // braking stronger than this is "harsh"
const unsigned long BRAKE_LOCKOUT_MS = 3000;    // at most one harsh-brake event per 3 s

//--- Behaviour without a GPS fix ---
// Indoors the GPS usually has NO fix. By default we send nothing in that case,so fake locations don't pollute map. 
const bool  ALLOW_SEND_WITHOUT_FIX = true;//tre for benchtest, false for real use
const float FALLBACK_LAT = -1.2921;
const float FALLBACK_LON = 36.8219;

// Set true if server accepts extra JSON fields. Adds "event" and "sats".
const bool SEND_EXTRA_FIELDS = false;

// ============================================================================
//  2. GLOBAL OBJECTS AND VARIABLES
// ============================================================================

TinyGPSPlus   gps;            // The GPS decoder. We feed it characters; it gives us numbers.
HardwareSerial gpsSerial(2);  // ESP32 has 3 hardware UARTs. UART0 = USB/Serial Monitor,
                              // UART2 is for the GPS.

// A Packet is one reading waiting to be sent. We use fixed-size char arrays
// (not String) because the queue copies the struct byte-for-byte.
struct Packet {
  char  tripId[40];
  float lat, lon, speed, accelZ, brake;
  char  event[16];            // "periodic", "pothole", "bump", "harsh_brake", "overspeed"
};

QueueHandle_t txQueue;        // the "mailbox" between the sensing side and the network side
volatile uint32_t droppedPackets = 0;  // counts packets lost (queue full or repeated failures)

char tripId[40] = "trip-nofix";  // replaced by a date/time based ID at the first GPS fix
bool tripIdSet  = false;

// ---- MPU6050 ----
#define MPU_ADDR 0x68                 // I2C address of the MPU6050 (0x69 if AD0 is tied high)
const float LSB_PER_G = 4096.0;       // at the +/-8 g range, 4096 raw counts = 1 g
bool  mpuOk    = false;
float axOffset = 0;                   // what X reads when the board is still (calibration)
float baselineZ = 1.0;                // the "normal" Z value (about 1 g), adapts slowly
float axSmooth  = 0;                  // smoothed X acceleration (for braking)

// ---- Peaks collected between two packets ----
float peakDev   = 0;                  // biggest Z deviation from baseline since last packet
float peakBrake = 0;                  // biggest braking value since last packet

// ---- Bump detection state machine ----
bool  inBumpWindow = false;           // Checks if we are currently watching a shock?
unsigned long bumpWindowStart = 0;
int   bumpFirstSign = 0;              // +1 if the shock started upward, -1 if downward
float bumpMaxPos = 0, bumpMinNeg = 0; // largest up / down movement during the window
unsigned long lastBumpMs  = 0;
unsigned long lastBrakeMs = 0;
char  lastBumpLabel[16] = "SMOOTH";   // for the status line

// ---- Timing helpers ----
unsigned long lastSendMs = 0;
unsigned long alertUntilMs = 0;       // LED/buzzer stays on until this time after an event
const unsigned long IMU_PERIOD_MS = 10;   // 10 ms = 100 samples per second
unsigned long lastImuMs = 0;

// ============================================================================
//  3. GPS HELPERS
// ============================================================================
void feedGps() {
  while (gpsSerial.available()) {
    gps.encode(gpsSerial.read());
  }
}

// True only when we have a recent, valid position.
// age() = milliseconds since the position was last updated.
bool hasFix() {
  return gps.location.isValid() && gps.location.age() < 3000;
}

// Speed in km/h straight from the GPS, using the doppler effect on satelite signals. 
float currentSpeedKmh() {
  if (!gps.speed.isValid() || gps.speed.age() > 3000) return 0.0;
  float v = gps.speed.kmph();
  if (v < 1.5) v = 0.0;   // a parked GPS wanders by 0-1.5 km/h and is treated as stop-filter.
  return v;
}

// Creates a readable trip ID from the GPS date/time (UTC), once, at the first fix.
// Example: trip-20261207-1432
void makeTripIdIfNeeded() {
  if (tripIdSet) return;
  if (gps.date.isValid() && gps.time.isValid() && gps.date.year() > 2000) {
    snprintf(tripId, sizeof(tripId), "trip-%04d%02d%02d-%02d%02d",
             (int)gps.date.year(), (int)gps.date.month(), (int)gps.date.day(),
             (int)gps.time.hour(), (int)gps.time.minute());
    tripIdSet = true;
    Serial.printf("New trip ID: %s (UTC time)\n", tripId);
  }
}

// ============================================================================
//  4. MPU6050 HELPERS
// ============================================================================

// Writes one byte to one register of the MPU6050.
bool mpuWrite(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(val);
  return Wire.endTransmission() == 0;   // 0 means "device answered OK"
}

// Reads the 3 acceleration axes (in g). Raw data lives in 6 consecutive
// registers starting at 0x3B: X_high, X_low, Y_high, Y_low, Z_high, Z_low.
bool readAccel(float &ax, float &ay, float &az) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);                               // point at the first data register
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((uint8_t)MPU_ADDR, (size_t)6) != 6) return false;
  int16_t rx = (Wire.read() << 8) | Wire.read();  // join high and low byte
  int16_t ry = (Wire.read() << 8) | Wire.read();
  int16_t rz = (Wire.read() << 8) | Wire.read();
  ax = rx / LSB_PER_G;                            // convert raw counts to g
  ay = ry / LSB_PER_G;
  az = rz / LSB_PER_G;
  return true;
}

// Wakes up the MPU6050, configures it, and calibrate while board is still.
void setupMPU() {
  Wire.begin(MPU_SDA_PIN, MPU_SCL_PIN);   // start I2C on our chosen pins
  Wire.setClock(400000);                  // fast mode: 400 kHz

  if (!mpuWrite(0x6B, 0x00)) {            // register 0x6B = power management; 0 = wake up
    Serial.println("!! MPU6050 not found. Check wiring, or swap MPU_SDA_PIN / MPU_SCL_PIN.");
    Serial.println("   GPS and sending will still work, but no pothole/brake detection.");
    return;
  }
  mpuOk = true;
  mpuWrite(0x1C, 0x10);   // register 0x1C = accel range; 0x10 = +/-8 g
  mpuWrite(0x1A, 0x03);   // register 0x1A = low-pass filter; 0x03 = ~44 Hz (removes engine buzz)
  delay(100);

  // CALIBRATION: average 200 readings while the board is still.
  //  - X average = the "zero" for braking (removes tilt error)
  //  - Z average = starting value for the baseline (should be about 1.0 g)
  Serial.println("Calibrating MPU6050 - keep the unit still and flat...");
  float sumX = 0, sumZ = 0, ax, ay, az;
  int n = 0;
  for (int i = 0; i < 200; i++) {
    if (readAccel(ax, ay, az)) { sumX += ax; sumZ += az; n++; }
    delay(5);
  }
  if (n > 0) { axOffset = sumX / n; baselineZ = sumZ / n; }
  axSmooth = axOffset;
  Serial.printf("MPU6050 ready. axOffset=%.3f g, baselineZ=%.3f g\n", axOffset, baselineZ);
}

// ============================================================================
//  5. SENDING: queue (sensing side) and network task (WiFi side)
// ============================================================================

// Build a Packet from the current GPS + sensor values and put it in the queue.
// Returns true if a packet was queued.
bool queueReading(const char* eventName, float azOverride, bool useOverride) {
  Packet p;
  memset(&p, 0, sizeof(p));

  if (hasFix()) {
    p.lat   = gps.location.lat();
    p.lon   = gps.location.lng();
    p.speed = currentSpeedKmh();
  } else if (ALLOW_SEND_WITHOUT_FIX) {
    p.lat = FALLBACK_LAT; p.lon = FALLBACK_LON; p.speed = 0;
  } else {
    return false;   // no fix and not allowed to fake: send nothing
  }

  // accel_z_g: either the value of the event just detected, or the most
  // extreme Z reading seen since the last packet (baseline + biggest deviation).
  p.accelZ = useOverride ? azOverride : (baselineZ + peakDev);
  p.brake  = peakBrake;

  strlcpy(p.tripId, tripId, sizeof(p.tripId));
  strlcpy(p.event, eventName, sizeof(p.event));

  // xQueueSend(queue, item, wait). wait = 0 means "don't wait if full".
  if (xQueueSend(txQueue, &p, 0) != pdTRUE) {
    droppedPackets++;            // the network is too slow; we lost this one
    return false;
  }

  peakDev = 0;                   // start collecting new peaks for the next packet
  peakBrake = 0;
  lastSendMs = millis();         // restart the periodic timer
  return true;
}

// Does the actual HTTP POST. Returns the HTTP status code (200 = OK, negative = error).
int postPacket(const Packet &p) {
  char body[320];
  // Build the JSON text. %.6f = 6 decimals (about 0.1 m precision for lat/lon).
  int n = snprintf(body, sizeof(body),
    "{\"device_id\":\"%s\",\"trip_id\":\"%s\",\"lat\":%.6f,\"lon\":%.6f,"
    "\"speed_kmh\":%.2f,\"accel_z_g\":%.3f,\"brake_g\":%.3f}",
    DEVICE_ID, p.tripId, p.lat, p.lon, p.speed, p.accelZ, p.brake);

  if (SEND_EXTRA_FIELDS && n > 0 && n < (int)sizeof(body) - 40) {
    // Overwrites the final '}' with extra fields, then close the JSON again.
    snprintf(body + n - 1, sizeof(body) - n + 1,
             ",\"event\":\"%s\",\"sats\":%d}", p.event, (int)gps.satellites.value());
  }

  HTTPClient http;
  http.begin(TELEMETRY_URL);
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(8000);
  int code = http.POST(body);
  Serial.printf("  POST [%s] -> HTTP %d\n", p.event, code);
  http.end();
  return code;
}

// This function runs forever on core 0, separate from loop().
// It takes packets out of the queue one at a time and sends them.
void networkTask(void* param) {
  Packet pkt;
  int failures = 0;
  for (;;) {
    // No WiFi? Wait and let the ESP32 reconnect. Packets stay safe in the queue.
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("  (WiFi down, waiting to reconnect...)");
      WiFi.reconnect();
      vTaskDelay(pdMS_TO_TICKS(5000));
      continue;
    }

    // PEEK = look at the oldest packet WITHOUT removing it. We only remove it
    // after the server confirms receipt, so a failed send is not lost.
    // Waits up to 500 ms for something to arrive, then loops again.
    if (xQueuePeek(txQueue, &pkt, pdMS_TO_TICKS(500)) == pdTRUE) {
      int code = postPacket(pkt);
      if (code >= 200 && code < 300) {
        xQueueReceive(txQueue, &pkt, 0);   
        failures = 0;
      } else {
        failures++;
        if (failures >= 3) {               
          xQueueReceive(txQueue, &pkt, 0);
          droppedPackets++;
          failures = 0;
          Serial.println("  Packet dropped after 3 failed attempts");
        }
        vTaskDelay(pdMS_TO_TICKS(1000));   
      }
    }
  }
}

void connectWiFi() {
  Serial.printf("Connecting to %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);                 // station mode = connect to a router/hotspot
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) {
    delay(500);
    Serial.print(".");
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\nConnected. IP: %s\n", WiFi.localIP().toString().c_str());
  } else {
    Serial.println("\nWiFi not connected yet (check name/password, must be 2.4 GHz). Will keep trying.");
  }
}

void checkHealth() {
  HTTPClient http;
  http.begin(HEALTH_URL);
  http.setTimeout(8000);
  int code = http.GET();
  Serial.printf("Health check -> HTTP %d\n", code);
  http.end();
}

// ============================================================================
//  6. EVENT DETECTION (runs 100 times per second)
// ============================================================================

void processImu(unsigned long now) {
  float ax, ay, az;
  if (!readAccel(ax, ay, az)) return;
  float speed = currentSpeedKmh();

  // ---------------- BRAKING ----------------
  // We assume the board's X axis points FORWARD. Braking pushes the board
  // forward, which the sensor reports as negative X. So braking = -(X - offset).
  // Smoothing (a running average) removes engine vibration.
  axSmooth += 0.2f * (ax - axSmooth);            // 20% new value, 80% old value
  float brake = -(axSmooth - axOffset);
  if (brake < 0) brake = 0;                      // negative = accelerating, ignore
  if (brake > peakBrake) peakBrake = brake;

  if (brake > HARSH_BRAKE_G && speed >= BUMP_MIN_SPEED_KMH && now - lastBrakeMs > BRAKE_LOCKOUT_MS) {
    lastBrakeMs = now;
    Serial.printf("*** HARSH BRAKING: %.2f g at %.1f km/h\n", brake, speed);
    alertUntilMs = now + 500;
    queueReading("harsh_brake", 0, false);       // send immediately, don't wait for the timer
  }

  // ---------------- POTHOLE / BUMP ----------------
  // Step 1: "dev" = how far Z is from its normal value. The baseline is a slow
  // running average, so it ignores the steady 1 g of gravity and gentle slopes
  // but still reacts to sudden shocks. (This is a simple "high-pass filter".)
  float dev = az - baselineZ;

  // Keep the biggest deviation since the last packet (reported as accel_z_g).
  if (fabsf(dev) > fabsf(peakDev)) peakDev = dev;

  if (!inBumpWindow) {
    // Only let the baseline adapt when things are calm, so a shock does not
    // drag the baseline along with it.
    if (fabsf(dev) < BUMP_THRESHOLD_G) baselineZ += BASELINE_ALPHA * dev;

    // Step 2: a shock STARTS when the deviation is big enough, the vehicle is
    // moving (not parked), and we are not in the lockout period of a previous event.
    if (fabsf(dev) > BUMP_THRESHOLD_G && speed >= BUMP_MIN_SPEED_KMH &&
        now - lastBumpMs > BUMP_LOCKOUT_MS) {
      inBumpWindow    = true;
      bumpWindowStart = now;
      bumpFirstSign   = (dev > 0) ? +1 : -1;     // did it go UP or DOWN first?
      bumpMaxPos      = (dev > 0) ? dev : 0;
      bumpMinNeg      = (dev < 0) ? dev : 0;
    }
  } else {
    // Step 3: for the next 200 ms, record the biggest up and down movement.
    if (dev > bumpMaxPos) bumpMaxPos = dev;
    if (dev < bumpMinNeg) bumpMinNeg = dev;

    // Step 4: when the window ends, classify the shock by its SHAPE.
    //   Pothole:     the wheel DROPS in first (Z goes below normal), then
    //                slams into the far edge (big upward spike).
    //   Speed bump:  the wheel goes UP first, then comes back down.
    // This is a rule of thumb: calibrate the threshold with your own test drives.
    if (now - bumpWindowStart >= BUMP_WINDOW_MS) {
      inBumpWindow = false;
      lastBumpMs = now;

      float severity = max(bumpMaxPos, -bumpMinNeg);               // size of the shock in g
      float reportZ  = baselineZ + ((bumpMaxPos > -bumpMinNeg) ? bumpMaxPos : bumpMinNeg);
      const char* label = (bumpFirstSign < 0) ? "pothole" : "bump";

      strlcpy(lastBumpLabel, (bumpFirstSign < 0) ? "POTHOLE" : "BUMP", sizeof(lastBumpLabel));
      Serial.printf("*** %s detected: severity %.2f g at %.1f km/h\n", lastBumpLabel, severity, speed);
      alertUntilMs = now + 500;
      queueReading(label, reportZ, true);        // send immediately with this event's value
    }
  }
}

// ============================================================================
//  7. PERIODIC REPORTING AND INDICATORS
// ============================================================================

// Called every loop; sends a normal packet when the timer expires and prints a status line.
void handleReporting(unsigned long now) {
  float speed = currentSpeedKmh();
  bool over = speed > SPEED_LIMIT_KMH;
  unsigned long interval = over ? OVERSPEED_INTERVAL_MS : NORMAL_INTERVAL_MS;
  if (now - lastSendMs < interval) return;
  lastSendMs = now;                              // restart timer even if we can't send

  makeTripIdIfNeeded();

  // Bump status shows the last event for 3 s, then goes back to SMOOTH.
  const char* bumpStatus = (now - lastBumpMs < 3000 && lastBumpMs != 0) ? lastBumpLabel : "SMOOTH";

  if (hasFix()) {
    Serial.printf("FIX sats=%d hdop=%.1f | lat=%.6f lon=%.6f | speed=%.1f km/h%s | z=%.2f g brake=%.2f g | road=%s | dropped=%u\n",
                  (int)gps.satellites.value(), gps.hdop.hdop(),
                  gps.location.lat(), gps.location.lng(), speed, over ? " OVERSPEED" : "",
                  baselineZ + peakDev, peakBrake, bumpStatus, (unsigned)droppedPackets);
  } else {
    Serial.printf("NO FIX yet | sats=%d | GPS chars received=%u | road=%s\n",
                  (int)gps.satellites.value(), (unsigned)gps.charsProcessed(), bumpStatus);
    // If almost nothing has arrived from the GPS after 5 s, it's a wiring problem, not a signal problem.
    if (now > 5000 && gps.charsProcessed() < 10) {
      Serial.println("   !! No data from GPS. Check: GPS TX -> GPIO16, GPS RX -> GPIO17, 3V3, GND");
    }
  }

  queueReading(over ? "overspeed" : "periodic", 0, false);
}

// LED and buzzer: on while speeding, and briefly after each detected event.
void updateIndicators(unsigned long now) {
  bool on = (currentSpeedKmh() > SPEED_LIMIT_KMH) || (now < alertUntilMs);
  digitalWrite(LED_PIN, on ? HIGH : LOW);
  digitalWrite(BUZZER_PIN, on ? HIGH : LOW);
}

// ============================================================================
//  8. setup() AND loop()
// ============================================================================

void setup() {
  Serial.begin(115200);          
  delay(500);
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(LED_PIN, LOW);
  digitalWrite(BUZZER_PIN, LOW);

  setupMPU();                    // keep board still during this step

  gpsSerial.setRxBufferSize(1024);
  gpsSerial.begin(9600, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);
  Serial.println("GPS started (9600 baud). Take the unit outside with a clear view of the sky.");

  connectWiFi();
  if (WiFi.status() == WL_CONNECTED) checkHealth();

  // Create the queue (room for 20 packets) and start the network task on core 0.
  txQueue = xQueueCreate(20, sizeof(Packet));
  xTaskCreatePinnedToCore(networkTask, "net", 8192, NULL, 1, NULL, 0);

  lastSendMs = millis();
}

void loop() {
  unsigned long now = millis();

  feedGps();                                         // 1. keep the GPS decoder fed (every pass)

  if (mpuOk && now - lastImuMs >= IMU_PERIOD_MS) {   // 2. every 10 ms: read the MPU6050
    lastImuMs = now;
    processImu(now);
  }

  handleReporting(now);                              // 3. send periodic packets + status line
  updateIndicators(now);                             // 4. LED / buzzer

  delay(1);                                          // let other tasks (WiFi) run
}