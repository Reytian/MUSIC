// SD card WAV recorder. The card shares no bus with the display: it is on its own SPI pins.
#include "rec.h"
#include "synth.h"
#include <Arduino.h>
#include <SPI.h>
#include <SD.h>

namespace rec {

static const int SD_SCK = 40, SD_MISO = 39, SD_MOSI = 14, SD_CS = 12;
static const uint32_t SD_HZ = 25000000, MSG_MS = 2500;
static SPIClass sdSpi(HSPI);
static bool cardReady = false, recording = false;
static File file;
static uint32_t dataBytes = 0, msgUntil = 0;
static char msg[32] = "";
static char path[32] = "";

static void say(const char *m) { strncpy(msg, m, sizeof(msg) - 1); msg[sizeof(msg) - 1] = 0; msgUntil = millis() + MSG_MS; }
static void put32(uint8_t *p, uint32_t v) { p[0] = v; p[1] = v >> 8; p[2] = v >> 16; p[3] = v >> 24; }
static void put16(uint8_t *p, uint16_t v) { p[0] = v; p[1] = v >> 8; }
static void header(uint8_t h[44], uint32_t bytes) {
  const uint32_t rate = synth::sampleRate();
  memcpy(h, "RIFF", 4); put32(h + 4, 36 + bytes); memcpy(h + 8, "WAVEfmt ", 8);
  put32(h + 16, 16); put16(h + 20, 1); put16(h + 22, 1); put32(h + 24, rate); put32(h + 28, rate * 2);
  put16(h + 32, 2); put16(h + 34, 16); memcpy(h + 36, "data", 4); put32(h + 40, bytes);
}
static bool mountCard() {
  if (cardReady) return true;
  sdSpi.begin(SD_SCK, SD_MISO, SD_MOSI, SD_CS);
  cardReady = SD.begin(SD_CS, sdSpi, SD_HZ);
  if (cardReady && !SD.exists("/pinball")) SD.mkdir("/pinball");
  return cardReady;
}
static bool start() {
  if (!mountCard()) { say("NO SD CARD"); return false; }
  for (int i = 1; i < 1000; i++) {
    snprintf(path, sizeof(path), "/pinball/rec_%03d.wav", i);
    if (!SD.exists(path)) break;
  }
  file = SD.open(path, FILE_WRITE);
  if (!file) { say("SD WRITE FAILED"); cardReady = false; return false; }
  uint8_t h[44];
  header(h, 0);
  file.write(h, 44);
  dataBytes = 0;
  recording = true;
  synth::recSet(true);
  Serial.printf("rec start %s\n", path);
  return true;
}
static void stop() {
  synth::recSet(false);
  pump();
  recording = false;
  uint8_t h[44];
  header(h, dataBytes);
  file.seek(0);
  file.write(h, 44);
  file.close();
  char m[32];
  snprintf(m, sizeof(m), "SAVED %s", path + 9);
  say(m);
  Serial.printf("rec stop %s %lu bytes, dropped blocks %lu\n", path, (unsigned long)dataBytes, (unsigned long)synth::recDroppedBlocks());
}

bool toggle() { if (recording) { stop(); return true; } return start(); }
void pump() {
  if (!file) return;
  static int16_t block[512];
  int n;
  while ((n = synth::recPull(block)) > 0) { file.write((const uint8_t *)block, n * 2); dataBytes += n * 2; }
}
bool active() { return recording; }
float seconds() { return dataBytes / 2.0f / synth::sampleRate(); }
const char *message() { return millis() < msgUntil ? msg : ""; }

}  // namespace rec
