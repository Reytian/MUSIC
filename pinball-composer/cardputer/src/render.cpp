// Portrait layout for a Cardputer held with the keyboard rows running top to bottom:
// a 135 x 240 screen with the score on top, the whole table scaled to fit in the middle,
// and the two-bar note loop underneath. Old-arcade look kept to what RGB565 can afford.
#include "render.h"
#include "table.h"
#include "synth.h"
#include "rec.h"
#include <math.h>

namespace render {
using namespace pb;

static M5Canvas *cv = nullptr;
static const int SW = 135, SH = 240, HUD_H = 18, LOOP_Y = 200;
static const float S = SW / W;  // table scale: 240 table units -> 135 px
static float ox = 0, oy = HUD_H;

struct Label { float x, y, t; char txt[4]; };
static Label labels[6];
static int labelN = 0;
static const char *NOTE[12] = {"C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"};

static inline uint16_t rgb(uint8_t r, uint8_t g, uint8_t b) { return M5Canvas::color565(r, g, b); }
static uint16_t C_RAIL, C_RAILD, C_RAILH, C_RED, C_REDD, C_GOLD, C_WHITE, C_AMBER, C_BLUE, C_DIM, C_BLACK, C_ORANGE, C_WOOD;

static inline float X(float x) { return ox + x * S; }
static inline float Y(float y) { return oy + y * S; }
static inline float Rs(float r) { return fmaxf(1.0f, r * S); }

void begin(M5Canvas &c) {
  cv = &c;
  C_RAIL = rgb(150, 162, 184); C_RAILD = rgb(20, 24, 34); C_RAILH = rgb(235, 240, 250);
  C_RED = rgb(225, 50, 50); C_REDD = rgb(120, 18, 30); C_GOLD = rgb(240, 180, 60); C_WHITE = rgb(245, 247, 252);
  C_AMBER = rgb(255, 138, 30); C_BLUE = rgb(80, 200, 255); C_DIM = rgb(60, 70, 110); C_BLACK = rgb(4, 6, 12);
  C_ORANGE = rgb(232, 150, 50); C_WOOD = rgb(52, 30, 14);
}
void addLabel(float x, float y, int midi) {
  if (midi < 0) return;
  Label &l = labels[labelN++ % 6];
  l.x = x; l.y = y; l.t = 0.9f;
  strncpy(l.txt, NOTE[((midi % 12) + 12) % 12], 3); l.txt[3] = 0;
}

static void line(float x1, float y1, float x2, float y2, uint16_t c) { cv->drawLine(X(x1), Y(y1), X(x2), Y(y2), c); }
static void rail(float x1, float y1, float x2, float y2) {
  cv->drawLine(X(x1) + 1, Y(y1) + 1, X(x2) + 1, Y(y2) + 1, C_RAILD);
  line(x1, y1, x2, y2, C_RAIL);
}
static void drawPlayfield() {
  cv->fillRect(0, HUD_H, SW, LOOP_Y - HUD_H, C_WOOD);
  for (int y = 0; y < (int)(H * S); y += 3) {
    float t = y / (H * S);
    cv->fillRect(X(8), oy + y, (232 - 8) * S, 3, rgb(14 + 8 * (1 - t), 20 + 30 * t, 60 + 20 * t));
  }
  // round top of the cabinet
  for (int y = 0; y < (int)(62 * S); y++) {
    float ty = y / S, dy = (62 - ty) / 52, half = dy < 1 ? 112 * sqrtf(1 - dy * dy) : 0;
    cv->fillRect(X(8), oy + y, (120 - half - 8) * S + 1, 1, C_WOOD);
    cv->fillRect(X(120 + half), oy + y, (232 - 120 - half) * S + 1, 1, C_WOOD);
  }
  cv->fillCircle(X(SAUCER_X), Y(SAUCER_Y), Rs(28), C_BLACK);
  for (int r = 16; r < 28; r += 5) cv->drawCircle(X(SAUCER_X), Y(SAUCER_Y), Rs(r), rgb(32, 34, 44));
  cv->fillCircle(X(SAUCER_X), Y(SAUCER_Y), Rs(11), C_ORANGE);
  cv->fillCircle(X(SAUCER_X), Y(SAUCER_Y), Rs(7), C_BLACK);
  for (int i = 0; i < 2; i++) cv->fillCircle(X(SAUCER_X - 6 + i * 12), Y(SAUCER_Y + 17), 1, i < st.locks ? C_BLUE : C_DIM);
}
static void drawRamps() {
  for (auto &r : ramps) {
    for (int i = 1; i < r.n; i++) {
      float x1 = r.px[i - 1], y1 = r.py[i - 1], x2 = r.px[i], y2 = r.py[i], dx = x2 - x1, dy = y2 - y1, l = hypotf(dx, dy);
      if (l < 0.01f) continue;
      float nx = -dy / l * 5, ny = dx / l * 5;
      line(x1 + nx, y1 + ny, x2 + nx, y2 + ny, C_RAILH);
      line(x1 - nx, y1 - ny, x2 - nx, y2 - ny, C_RAILH);
    }
    line(r.mx1 + 3, r.my, r.mx2 - 3, r.my, C_RAILH);
  }
}
static void drawRails() {
  for (int i = 0; i < segCount; i++) {
    const Seg &s = segs[i];
    if (s.kind == WALL) rail(s.x1, s.y1, s.x2, s.y2);
    else if (s.kind == POST) cv->fillCircle(X(s.x1), Y(s.y1 + 1), 1, C_RAIL);
  }
}
static void drawParts() {
  for (int i = 0; i < segCount; i++) {
    const Seg &s = segs[i];
    if (s.kind == SLING) {
      float bx = s.idx ? 196 : 30, tx = s.idx ? 176 : 50;
      cv->fillTriangle(X(bx), Y(200), X(bx), Y(244), X(tx), Y(252), rgb(210, 214, 224));
      cv->drawWideLine(X(s.x1), Y(s.y1), X(s.x2), Y(s.y2), 0.8f, st.slingFlash[s.idx] > 0 ? C_WHITE : C_RED);
    } else if (s.kind == DROP) {
      if (!s.down) cv->fillRect(X(s.x1), Y(s.y1) - 1, (s.x2 - s.x1) * S, 2, C_GOLD);
    } else if (s.kind == STAND) {
      cv->fillRect(X(s.x1) - 1, Y(s.y1), 2, (s.y2 - s.y1) * S, s.flash > 0 ? C_WHITE : C_RED);
    } else if (s.kind == MOVER) {
      cv->fillRect(X(s.x1), Y(s.y1) - 1, (s.x2 - s.x1) * S, 3, s.cd > 0 ? rgb(90, 75, 30) : C_GOLD);
    }
  }
  bool armed = skillArmed(), blinkOn = (millis() / 150) % 2;
  for (int i = 0; i < 3; i++) {
    const Lane &l = lanes[i];
    bool skill = (armed || st.skillT > 0) && i == st.skillLane;
    uint16_t c = skill ? (blinkOn || st.charging ? rgb(120, 255, 150) : rgb(30, 90, 40)) : l.lit ? C_GOLD : rgb(70, 60, 36);
    cv->fillCircle(X(l.x), Y(40), skill ? 2 : 1, c);
  }
  for (auto &s : stars) cv->fillCircle(X(s.x), Y(s.y), 2, s.lit ? rgb(255, 224, 138) : rgb(70, 64, 40));
  float k = fabsf(cosf(st.spinAng));
  cv->fillRect(X(SPINNER_X1 + 1), Y(SPINNER_Y) - (int)k, (SPINNER_X2 - SPINNER_X1 - 2) * S, 1 + (int)(2 * k), C_RAIL);
  cv->fillCircle(X(13), Y(KICK_Y), 1, st.kickback ? rgb(255, 120, 70) : rgb(70, 36, 24));
  for (auto &b : bumpers) {
    float x = X(b.x), y = Y(b.y), r = Rs(b.r);
    cv->fillCircle(x + 1, y + 2, r, C_BLACK);
    cv->fillCircle(x, y, r + 1, C_REDD);
    cv->fillCircle(x, y, r, b.flash > 0 ? rgb(255, 230, 120) : C_RED);
    cv->fillCircle(x - 1, y - 1, r * 0.5f, C_WHITE);
  }
  for (auto &f : flips) {
    float tx, ty; flipTip(f, tx, ty);
    cv->drawWideLine(X(f.px), Y(f.py), X(tx), Y(ty), 2.4f, C_RED);
    cv->drawWideLine(X(f.px), Y(f.py), X(tx), Y(ty), 1.7f, C_WHITE);
  }
  cv->fillRect(X(LANE_X + 2), Y(PLUNGER_Y + st.charge * 8), 10 * S, 2, C_RAIL);
}
static void drawBalls() {
  for (auto &b : balls) {
    if (!b.live) continue;
    float lift = b.rampI >= 0 ? sinf(M_PI * b.ramp) : 0, r = 2.5f * (1 + 0.4f * lift);
    cv->fillCircle(X(b.x) + 1 + 2 * lift, Y(b.y) + 1 + 2 * lift, 2.5f, C_BLACK);
    cv->fillCircle(X(b.x), Y(b.y), r, rgb(170, 178, 196));
    cv->fillCircle(X(b.x) - 0.6f, Y(b.y) - 0.6f, r * 0.45f, C_WHITE);
  }
}
static void drawLabels(float dt) {
  cv->setTextSize(1); cv->setTextDatum(middle_center); cv->setTextColor(C_BLUE);
  for (auto &l : labels) {
    if (l.t <= 0) continue;
    l.t -= dt;
    cv->drawString(l.txt, X(l.x), Y(l.y) - (0.9f - l.t) * 12);
  }
}
// power meter: appears while a ball waits on the plunger. Three zones from left to right stand
// for the left, middle and right lane; the lit lane's zone is bright green; the needle is the charge.
static void drawPowerMeter() {
  if (!skillArmed() && !(st.charging && st.started && !st.over)) return;
  const int x0 = 4, w = SW - 8, y = LOOP_Y - 12, h = 8;
  cv->fillRect(x0 - 2, y - 2, w + 4, h + 4, C_BLACK);
  cv->fillRect(x0, y, w, h, rgb(24, 26, 40));
  for (int i = 0; i < 3; i++) {
    int xa = x0 + (int)(SKILL_ZONE_LO[i] * w), xw = (int)(SKILL_ZONE_W * w);
    cv->fillRect(xa, y, xw, h, i == st.skillLane ? rgb(60, 220, 100) : rgb(66, 70, 92));
  }
  int nx = x0 + (int)(st.charge * (w - 1));
  cv->fillRect(nx - 1, y - 2, 3, h + 4, C_WHITE);
}
static void drawHud() {
  cv->fillRect(0, 0, SW, HUD_H, C_BLACK);
  char buf[12];
  snprintf(buf, sizeof(buf), "%06lu", (unsigned long)st.score);
  cv->setTextDatum(middle_center); cv->setTextSize(2); cv->setTextColor(C_AMBER);
  cv->drawString(buf, SW / 2, HUD_H / 2 + 1);
  if (rec::active()) {
    bool on = (millis() / 500) % 2;
    cv->fillCircle(5, HUD_H / 2, 3, on ? rgb(255, 40, 40) : rgb(120, 20, 20));
    char t[8];
    snprintf(t, sizeof(t), "%d:%02d", (int)rec::seconds() / 60, (int)rec::seconds() % 60);
    cv->setTextSize(1); cv->setTextDatum(middle_right); cv->setTextColor(rgb(255, 90, 90));
    cv->drawString(t, SW - 2, HUD_H / 2);
  }
}
static void drawMessage() {
  const char *m = rec::message();
  if (!*m) return;
  cv->fillRect(4, LOOP_Y - 16, SW - 8, 13, rgb(10, 6, 2));
  cv->setTextSize(1); cv->setTextDatum(middle_center); cv->setTextColor(C_AMBER);
  cv->drawString(m, SW / 2, LOOP_Y - 9);
}
// the loop you are writing: melody (pitch-mapped), harmony, bass, kick, woodblock
static void drawLoop() {
  const int y0 = LOOP_Y, h = SH - LOOP_Y, cw = 4, x0 = (SW - cw * synth::STEPS) / 2;
  cv->fillRect(0, y0, SW, h, rgb(6, 10, 28));
  int cur = synth::currentStep();
  cv->fillRect(x0 + cur * cw, y0, cw, h, rgb(36, 42, 74));
  for (int k = 0; k <= synth::STEPS; k += 4) cv->drawFastVLine(x0 + k * cw, y0, h, k % 16 == 0 ? rgb(50, 60, 120) : rgb(22, 28, 64));
  const auto *lp = synth::liveLoop();
  const uint16_t col[5] = {C_BLUE, rgb(255, 224, 138), rgb(213, 155, 255), rgb(213, 155, 255), C_GOLD};
  for (int k = 0; k < synth::TRACKS; k++) for (int i = 0; i < synth::STEPS; i++) {
    const synth::Cell &c = lp[k][i];
    if (!c.on) continue;
    int y;
    if (k == synth::MEL) y = y0 + 2 + (int)(18 - fminf(18, fmaxf(0, (synth::midiOf(c.si) - 55) * 0.55f)));
    else if (k == synth::HARM) y = y0 + 24;
    else if (k == synth::BASS) y = y0 + 29;
    else y = y0 + (k == synth::KICK ? 34 : 37);
    uint16_t cc = c.locked ? col[k] : rgb(((col[k] >> 11) & 31) * 4, ((col[k] >> 5) & 63) * 2, (col[k] & 31) * 4);
    cv->fillRect(x0 + i * cw, y, cw - 1, 2, c.locked ? col[k] : cc);
  }
}
// key tips, shown on the start and pause screens
static const char *TIPS[][2] = {
  {".", "Left flipper"}, {";", "Right flipper"}, {"[", "Launch (hold)"}, {"ESC", "Pause / resume"},
  {"1", "Record to SD"}, {"ENTER", "Play your song"}, {"M", "Mute"}, {"R", "Flip screen"}};
static void panel(int y, int h) {
  cv->fillRect(4, y, SW - 8, h, rgb(10, 6, 2));
  cv->drawRect(4, y, SW - 8, h, C_AMBER);
}
static void overlay(const char *title, const char *sub, bool tips) {
  int h = tips ? 150 : 48, y = tips ? 40 : 90;
  panel(y, h);
  cv->setTextColor(C_AMBER); cv->setTextDatum(middle_center);
  cv->setTextSize(2); cv->drawString(title, SW / 2, y + 13);
  cv->setTextSize(1);
  if (sub && *sub) cv->drawString(sub, SW / 2, y + 30);
  if (tips) {
    cv->setTextDatum(middle_left);
    for (int i = 0; i < 8; i++) {
      int ly = y + 46 + i * 13;
      cv->setTextColor(C_WHITE); cv->drawString(TIPS[i][0], 10, ly);
      cv->setTextColor(rgb(230, 200, 150)); cv->drawString(TIPS[i][1], 44, ly);
    }
  }
}

void frame(float dt, int screen) {
  float shake = st.shake > 0.05f ? (random(100) / 50.0f - 1) * st.shake * S : 0;
  ox = shake; oy = HUD_H + shake;
  drawPlayfield(); drawRamps(); drawRails(); drawParts(); drawBalls(); drawLabels(dt);
  ox = 0; oy = HUD_H;
  drawPowerMeter(); drawHud(); drawLoop(); drawMessage();
  char line2[32];
  if (screen == 1) overlay("PINBALL", "Press [ to start", true);
  else if (screen == 2) overlay("PAUSED", synth::songPlaying() ? "Playing your song" : "", true);
  else if (screen == 3) { snprintf(line2, sizeof(line2), "%06lu  [ again", (unsigned long)st.score); overlay("GAME OVER", line2, false); }
  cv->pushSprite(0, 0);
}

}  // namespace render
