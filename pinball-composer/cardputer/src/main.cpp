// Pinball composer on the M5Stack Cardputer.
// Held upright with the keyboard rows running top to bottom (Q at the top):
// . = left flipper, ; = right flipper, [ or G0 (hold) = plunger, ESC (the ` key) = pause,
// 1 = record to SD, M = mute, R = flip the screen 180 degrees, ENTER = play your song.
// Serial (115200): 'a' toggles the demo autopilot, 'r' toggles recording, status lines every 2 s.
#include <M5Cardputer.h>
#include "table.h"
#include "synth.h"
#include "render.h"
#include "rec.h"
#include <Preferences.h>

static M5Canvas canvas(&M5Cardputer.Display);
static bool autopilot = false;
static uint32_t lastUs = 0, statT = 0, frames = 0;
static float worstMs = 0;
static bool prevPlunge = false, prevP = false, prevM = false, prevEnter = false, prevR = false, prevRec = false;
static Preferences ui;
static const int CHARGE_TICKS = 12;
static int lastTick = -1;
// the Cardputer panel is landscape-native (rotation 0); held with Q at the top it is rotation 3
static uint8_t rotation = 3;

static int screenMode() {
  if (!pb::st.started) return 1;
  if (pb::st.over) return 3;
  if (pb::st.paused) return 2;
  return 0;
}
static void forwardEvents() {
  pb::Event e;
  while (pb::popEvent(e)) {
    int midi = synth::handle(e);
    render::addLabel(e.x, e.y, midi);
    if (e.type == pb::EV_GAMEOVER) synth::playSong();
    if (e.type == pb::EV_SKILL) Serial.printf("skill shot lane %d\n", e.i);
  }
}
static void autoPlay() {
  using namespace pb;
  if (!st.started || st.over) { newGame(); synth::resetSong(); return; }
  for (int i = 0; i < 2; i++) {
    bool near = false;
    for (auto &b : balls) if (b.live && b.rampI < 0 && b.held <= 0 && (i ? b.x >= 113 : b.x < 113) && b.x < LANE_X && b.y > 258 && b.y < 296 && b.vy > -50) near = true;
    setFlip(i, near);
  }
  // aim for the middle of the lit lane's zone, so the skill shot can be checked on the device
  if (skillArmed()) { st.charge = SKILL_ZONE_LO[st.skillLane] + SKILL_ZONE_W / 2; launch(); }
  else for (auto &b : balls) if (b.live && b.x > LANE_X && b.y > PLUNGER_Y - 16 && fabsf(b.vy) < 5 && !st.autoLaunch) { st.charge = 0.6f + random(40) / 100.0f; launch(); }
}
static void readKeys() {
  auto &kb = M5Cardputer.Keyboard;
  auto ks = kb.keysState();
  bool left = kb.isKeyPressed('.');
  bool right = kb.isKeyPressed(';');
  bool plunge = kb.isKeyPressed('[') || M5Cardputer.BtnA.isPressed();
  bool enter = ks.enter, p = kb.isKeyPressed('`'), m = kb.isKeyPressed('m'), r = kb.isKeyPressed('r');
  bool recKey = kb.isKeyPressed('1');
  if (recKey && !prevRec) rec::toggle();
  prevRec = recKey;
  using namespace pb;
  if (r && !prevR) { rotation = rotation == 1 ? 3 : 1; M5Cardputer.Display.setRotation(rotation); ui.putUChar("rotq", rotation); }
  prevR = r;
  if (m && !prevM) synth::setMuted(!synth::muted());
  if (!st.started || st.over) {
    if (enter && !prevEnter && st.over) synth::songPlaying() ? (void)0 : (void)synth::playSong();
    if (plunge && !prevPlunge) { newGame(); synth::resetSong(); }
  } else {
    if (p && !prevP) { st.paused = !st.paused; synth::setPaused(st.paused); }
    if (st.paused) {
      if (enter && !prevEnter) synth::playSong();
    } else if (!autopilot) {
      setFlip(0, left); setFlip(1, right);
      if (plunge && !st.charging) st.charging = true;
      if (!plunge && st.charging) { st.charging = false; launch(); }
    }
  }
  prevPlunge = plunge; prevP = p; prevM = m; prevEnter = enter;
}
static void serialCommands() {
  while (Serial.available()) {
    int c = Serial.read();
    if (c == 'a') { autopilot = !autopilot; Serial.printf("autopilot %s\n", autopilot ? "on" : "off"); }
    if (c == 'm') synth::setMuted(!synth::muted());
    if (c == 'r') rec::toggle();
    if (c == 't') { pb::testDropBall(113, 182); Serial.println("test ball on drop targets"); }
  }
}
static void status() {
  int notes = 0, locked = 0;
  const auto *lp = synth::liveLoop();
  for (int k = 0; k < synth::TRACKS; k++) for (int i = 0; i < synth::STEPS; i++) if (lp[k][i].on) { notes++; locked += lp[k][i].locked; }
  const pb::Ball *b = pb::leadBall();
  Serial.printf("fps=%lu worst=%.1fms heap=%u minheap=%u score=%lu balls=%d live=%d notes=%d locked=%d bpm=%d tension=%.2f ball=%.0f,%.0f\n",
    (unsigned long)(frames / 2), worstMs, ESP.getFreeHeap(), ESP.getMinFreeHeap(), (unsigned long)pb::st.score,
    pb::st.ballsLeft, pb::liveBalls(), notes, locked, synth::bpm(), pb::st.tension, b ? b->x : -1, b ? b->y : -1);
  frames = 0; worstMs = 0;
}

void setup() {
  auto cfg = M5.config();
  M5Cardputer.begin(cfg, true);
  Serial.begin(115200);
  ui.begin("pinui", false);
  rotation = ui.getUChar("rotq", 3);
  if (rotation != 1 && rotation != 3) rotation = 3;
  M5Cardputer.Display.setRotation(rotation);
  canvas.setColorDepth(16);
  if (!canvas.createSprite(135, 240)) Serial.println("sprite alloc failed");
  pb::init();
  render::begin(canvas);
  synth::begin();
  lastUs = micros();
  Serial.println("pinball composer ready");
}

void loop() {
  M5Cardputer.update();
  uint32_t now = micros();
  float dt = fminf(0.033f, (now - lastUs) / 1e6f);
  lastUs = now;
  serialCommands();
  if (autopilot) autoPlay(); else readKeys();
  pb::update(dt);
  if (pb::st.charging) {
    int k = (int)(pb::st.charge * CHARGE_TICKS);
    if (k != lastTick) { synth::chargeTick(k); lastTick = k; }
  } else lastTick = -1;
  synth::setTension(pb::st.tension);
  synth::setInPlay(pb::st.started && !pb::st.over && !pb::st.paused);
  forwardEvents();
  rec::pump();
  render::frame(dt, autopilot ? 0 : screenMode());
  frames++;
  worstMs = fmaxf(worstMs, (micros() - now) / 1000.0f);
  if (millis() - statT > 2000) { statT = millis(); status(); }
}
