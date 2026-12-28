#include <M5Unified.h>
#include <Preferences.h>
#include <esp_system.h>
#include "version.h"

#if defined(NOTA_ATOMS3)
constexpr char board[] = "atoms3";
constexpr auto expected = lgfx::board_M5AtomS3;
#elif defined(NOTA_ATOMS3R)
constexpr char board[] = "atoms3r";
constexpr auto expected = lgfx::board_M5AtomS3R;
#else
#error Select a Nota firmware target
#endif

static String deviceId;
static bool linked = false;
static bool online = false;
static uint32_t lastSeen = 0;

static void show(const char *label, uint16_t color = TFT_WHITE) {
  auto &lcd = M5.Display;
  lcd.fillScreen(TFT_BLACK);
  lcd.setTextSize(2);
  lcd.setTextColor(color);
  lcd.setCursor((lcd.width() - lcd.textWidth(label)) / 2, 52);
  lcd.print(label);
  lcd.setTextSize(1);
  lcd.setTextColor(TFT_LIGHTGREY);
  lcd.setCursor(8, 104);
  lcd.printf("Nota %s  %s", NOTA_VERSION, deviceId.substring(26).c_str());
}

// A local pairing hint, never a credential. Keep it across in-place upgrades.
static bool loadId() {
  Preferences prefs;
  if (!prefs.begin("nota", false)) return false;
  if (!prefs.isKey("id")) {
    uint8_t bytes[16];
    esp_fill_random(bytes, sizeof(bytes));
    char hex[33];
    for (size_t i = 0; i < sizeof(bytes); ++i) {
      snprintf(hex + 2 * i, 3, "%02x", bytes[i]);
    }
    if (!prefs.putString("id", hex)) return false;
  }
  deviceId = prefs.getString("id");
  prefs.end();
  return deviceId.length() == 32;
}

static void handle(const char *line) {
  if (strncmp(line, "NOTA/1 ", 7) != 0) return;
  const char *msg = line + 7;
  if (strncmp(msg, "hello ", 6) == 0 && strlen(msg + 6) == 16 &&
      strspn(msg + 6, "0123456789abcdef") == 16) {
    linked = true;
    online = false;
    lastSeen = millis();
    show("Linking");
    Serial.printf("NOTA/1 info %s %s %s %s\n", msg + 6, board, NOTA_VERSION, deviceId.c_str());
    return;
  }
  if (!linked) return;
  if (strcmp(msg, "ping") == 0) {
    Serial.println("NOTA/1 pong");
    lastSeen = millis();
    return;
  }
  if (strcmp(msg, "idle") == 0) {
    online = true;
    lastSeen = millis();
    show("Ready", TFT_GREEN);
  } else if (strcmp(msg, "recording") == 0) {
    show("REC", TFT_RED);
  } else if (strcmp(msg, "sending") == 0) {
    show("Sending", TFT_CYAN);
  } else if (strcmp(msg, "saved") == 0) {
    show("Saved", TFT_GREEN);
  } else if (strcmp(msg, "error") == 0) {
    show("Check PC", TFT_ORANGE);
  }
}

// Never block button polling on a partial serial message.
static void receive() {
  static char line[48];
  static size_t used = 0;
  for (int budget = 96; budget > 0 && Serial.available(); --budget) {
    int ch = Serial.read();
    if (ch == '\n') {
      if (used < sizeof(line)) {
        line[used] = '\0';
        handle(line);
      }
      used = 0;
    } else if (ch < 32 || ch > 126) {
      used = sizeof(line);
    } else if (used < sizeof(line)) {
      line[used++] = static_cast<char>(ch);
    }
  }
}

void setup() {
  M5.begin();
  Serial.begin(115200);
  if (M5.getBoard() != expected) {
    show("Board?", TFT_ORANGE);
  } else if (!loadId()) {
    show("NVS error", TFT_RED);
  } else {
    show("USB");
    return;
  }
  while (true) delay(500);
}

void loop() {
  M5.update();
  receive();
  if (linked && millis() - lastSeen > 8000) {
    linked = false;
    online = false;
    show("USB");
  }
  if (online && M5.BtnA.wasPressed()) Serial.println("NOTA/1 down");
  if (online && M5.BtnA.wasReleased()) Serial.println("NOTA/1 up");
  delay(4);
}
