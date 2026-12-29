struct WeighingFrame {
  char integer[12] = {};
  char decimal[2] = {};
  char timer[12] = {};
  bool over = false;
  bool showGram = false;
  int integerX = 0;
  int pointX = 0;
  int decimalX = 0;
  int gramX = 0;
  int weightY = 0;
  int timerX = 0;
  int timerY = 0;
};

inline WeighingFrame prepareWeighingFrame(float weight, unsigned long seconds, bool timeOnTop) {
  WeighingFrame frame;
  if (seconds != 0) {
    snprintf(frame.timer, sizeof(frame.timer), "%lus", seconds);
    u8g2.setFont(FONT_TIMER);
    frame.timerX = AC(frame.timer);
    frame.timerY = (timeOnTop ? u8g2.getMaxCharHeight() : LCDHeight) - 8;
  }
  frame.over = weight > OVER_WEIGHT;
  u8g2.setFont(FONT_GRAM);
  if (frame.over) {
    frame.weightY = AT();
    frame.integerX = AC("Over");
    frame.decimalX = AC("Weight");
    return frame;
  }
  const int tenths = (int)roundf(weight * 10.0f);
  snprintf(frame.integer, sizeof(frame.integer), "%s%d",
           tenths < 0 && tenths > -10 ? "-" : "", tenths / 10);
  frame.decimal[0] = '0' + abs(tenths % 10);
  frame.showGram = weight > -1000.0f;
  const int gramWidth = frame.showGram ? u8g2.getUTF8Width("g") : 0;
  u8g2.setFont(FONT_WEIGHT);
  const int integerWidth = u8g2.getUTF8Width(frame.integer);
  const int decimalWidth = u8g2.getUTF8Width(frame.decimal);
  const int pointWidth = u8g2.getUTF8Width(".");
  frame.integerX = (LCDWidth - (integerWidth + decimalWidth + gramWidth + pointWidth - 7)) / 2;
  frame.pointX = frame.integerX + integerWidth - 4;
  frame.decimalX = frame.pointX + pointWidth - 4;
  frame.gramX = frame.decimalX + decimalWidth - 1;
  frame.weightY = AT() + (seconds == 0 ? 0 : timeOnTop ? 9 : -15);
  return frame;
}

inline void drawWeight(const WeighingFrame &frame, int baseline = -1) {
  if (frame.over) {
    u8g2.setFont(FONT_GRAM);
    u8g2.drawStr(frame.integerX, frame.weightY, "Over");
    u8g2.drawStr(frame.decimalX, frame.weightY + 20, "Weight");
    return;
  }
  const int y = baseline >= 0 ? baseline : frame.weightY;
  u8g2.setFont(FONT_WEIGHT);
  u8g2.drawStr(frame.pointX, y, ".");
  u8g2.drawStr(frame.integerX, y, frame.integer);
  u8g2.drawStr(frame.decimalX, y, frame.decimal);
  if (frame.showGram) {
    u8g2.setFont(FONT_GRAM);
    u8g2.drawStr(frame.gramX, y - 5, "g");
  }
}

inline void drawTime(const WeighingFrame &frame) {
  if (!frame.timer[0]) return;
  u8g2.setFont(FONT_TIMER);
  u8g2.drawStr(frame.timerX, frame.timerY, frame.timer);
}

void drawBatteryIcon(unsigned long now) {
  if (digitalRead(BATTERY_CHARGING) == LOW) {
    u8g2.drawXBM(121, 51, 7, 12, image_battery_charging);
  } else if (powerCadence.batterySampleSequence != 0) {
    const int i_batteryPercent = batteryPercent();
    switch (EnergyRuntimePolicy::batteryDisplayBucket(i_batteryPercent)) {
      case 0:
        if ((now / 500) & 1) u8g2.drawXBM(121, 52, 7, 12, image_battery_0);
        break;
      case 1:
        u8g2.drawXBM(121, 52, 7, 12, image_battery_1);
        break;
      case 2:
        u8g2.drawXBM(121, 52, 7, 12, image_battery_2);
        break;
      case 3:
        u8g2.drawXBM(121, 52, 7, 12, image_battery_3);
        break;
      default:
        u8g2.drawXBM(121, 52, 7, 12, image_battery_4);
        break;
    }
  }
}

void drawBattery(unsigned long now) {
#if defined(V7_4) || defined(V7_5) || defined(V8_0) || defined(V8_1)
  b_is_charging = digitalRead(USB_DET) == LOW;
#else
  b_is_charging = digitalRead(BATTERY_CHARGING) == LOW;
#endif
  drawBatteryIcon(now);

#if HDS_FEATURE_WIFI
  if (b_wifiEnabled) {
    bool connecting = WiFi.getMode() == WIFI_STA && WiFi.status() != WL_CONNECTED;
    if (!connecting || ((now / 500) & 1)) {
      u8g2.setFont(u8g2_font_open_iconic_www_1x_t);
      int glyph = WiFi.getMode() == WIFI_STA ? 0x004F : 0x0051;
      u8g2.drawGlyph(10, 64, glyph);
    }
  }
#endif
}

void chargingOLED(int perc, float voltage) {
  const unsigned long now = millis();
  if (now - t_oled_refresh >= 500) {
    t_oled_refresh = now;
    invalidateEnergyOledFrame();
    u8g2.firstPage();
    do {
      drawBatteryIcon(now);
    } while (u8g2.nextPage());
  }
}

void grinderDrawPlugList(uint8_t selected) {
  const uint8_t total = grinderRuntime.discoveredCount + 1;
  const uint8_t rows = 6;
  uint8_t first = (selected / rows) * rows;
  invalidateEnergyOledFrame();
  u8g2.firstPage();
  do {
    u8g2.setFont(u8g2_font_5x8_tr);
    for (uint8_t row = 0; row < rows; row++) {
      const uint8_t choice = first + row;
      if (choice >= total) {
        break;
      }
      const uint8_t y = 9 + row * 10;
      if (choice == selected) {
        u8g2.drawStr(0, y, ">");
      }
      if (choice == 0) {
        u8g2.drawStr(8, y, "Back");
      } else {
        u8g2.drawStr(8, y, grinderRuntime.discovered[choice - 1].mac);
      }
    }
  } while (u8g2.nextPage());
}

static inline void grinderDrawNumberEditor(const char *title, float value, uint8_t selected, const char *unit) {
  char valueLine[24];
  snprintf(valueLine, sizeof(valueLine), "%.1f%s Save", value, unit);
  invalidateEnergyOledFrame();
  u8g2.firstPage();
  do {
    u8g2.setFont(u8g2_font_6x12_tr);
    u8g2.drawStr(0, 10, title);
    const char *lines[] = { "Back", "-0.1", "+0.1", valueLine };
    for (uint8_t row = 0; row < 4; row++) {
      const uint8_t y = 25 + row * 12;
      if (row == selected) {
        u8g2.drawStr(0, y, ">");
      }
      u8g2.drawStr(10, y, lines[row]);
    }
  } while (u8g2.nextPage());
}
