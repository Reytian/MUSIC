// Physics and rules. Same geometry and constants as the browser prototype.
#include "table.h"
#include <math.h>
#include <string.h>
#include <Preferences.h>

namespace pb {

Seg segs[MAX_SEGS];
int segCount = 0;
Bumper bumpers[3];
Flipper flips[2];
Ball balls[MAX_BALLS];
Star stars[4];
Lane lanes[3];
Ramp ramps[2];
State st;
const float SKILL_ZONE_LO[3] = {0.30f, 0.52f, 0.74f};
const float SAUCER_X = 113, SAUCER_Y = 228, SAUCER_R = 7;
const float SPINNER_X1 = 8, SPINNER_X2 = 30, SPINNER_Y = 150, KICK_Y = 300;

static const float BUMPER_KICK = 170, SLING_KICK = 180, FLIP_UP = 19, FLIP_DOWN = 13;
static const float BALL_SAVE_S = 10, RAMP_S = 1.3f, RAMP_MIN_VY = -170, SAUCER_HOLD_S = 1.2f;
static const float OUTLANE_X = 19, KICK_VY = -560, STAR_MIN_SPEED = 220, LOOP_WINDOW = 1.4f;
static const float MOVER_Y = 76, MOVER_CX = 113, MOVER_AMP = 42, MOVER_HALF = 6, MOVER_SPEED = 0.9f;
static const float STILL_S = 1.0f, CHARGE_S = 1.6f, SKILL_WINDOW_S = 3, SKILL_BLINK_S = 0.45f, SKILL_TOP_Y = 70;
static const uint32_t SKILL_POINTS = 2000;
static const float DANGER_Y = 215, DANGER_SPAN = 95, RELIEF_FROM = 0.7f, RELIEF_SPEED = 200;
static const int LOCKS_FOR_MB = 2, MAX_MULT = 5;
struct Mission { uint8_t kind; int n; };
enum { M_BUMPER, M_SPIN, M_DROPS, M_LANES, M_SAUCER, M_RAMP, M_LOOP, M_STARS };
static const Mission MISSIONS[] = {{M_BUMPER, 15}, {M_SPIN, 25}, {M_DROPS, 1}, {M_LANES, 1}, {M_SAUCER, 1}, {M_RAMP, 3}, {M_LOOP, 2}, {M_STARS, 1}};
static const int MISSION_COUNT = sizeof(MISSIONS) / sizeof(MISSIONS[0]);

static float moverPhase = 0;
static Seg *mover = nullptr;
static float flipSoundT[2] = {0, 0};
static float clock_ = 0;
static Preferences prefs;

// ---------- event queue ----------
static Event q[32];
static volatile int qh = 0, qt = 0;
static void emit(EvType t, float x, float y, int8_t i = 0, float sp = 300, bool last = false) {
  int n = (qh + 1) % 32;
  if (n == qt) return;
  q[qh] = {t, i, sp, x, y, last};
  qh = n;
}
bool popEvent(Event &e) {
  if (qt == qh) return false;
  e = q[qt]; qt = (qt + 1) % 32;
  return true;
}

// ---------- geometry ----------
static Seg *seg(float x1, float y1, float x2, float y2, SegKind k = WALL, int8_t idx = 0) {
  Seg &s = segs[segCount++];
  s = {x1, y1, x2, y2, k, idx, false, false, 0, 0, 0};
  return &s;
}
static void buildRamp(Ramp &r, const float (*c)[2], int nc, float exitVx) {
  float p[12][2];
  p[0][0] = c[0][0]; p[0][1] = c[0][1];
  for (int i = 0; i < nc; i++) { p[i + 1][0] = c[i][0]; p[i + 1][1] = c[i][1]; }
  p[nc + 1][0] = c[nc - 1][0]; p[nc + 1][1] = c[nc - 1][1];
  const int per = 12;
  r.n = 0;
  for (int i = 1; i < nc; i++) for (int k = 0; k < per && r.n < RAMP_PTS - 1; k++) {
    float t = (float)k / per, t2 = t * t, t3 = t2 * t, v[2];
    for (int d = 0; d < 2; d++)
      v[d] = 0.5f * (2 * p[i][d] + (-p[i - 1][d] + p[i + 1][d]) * t + (2 * p[i - 1][d] - 5 * p[i][d] + 4 * p[i + 1][d] - p[i + 2][d]) * t2 + (-p[i - 1][d] + 3 * p[i][d] - 3 * p[i + 1][d] + p[i + 2][d]) * t3);
    r.px[r.n] = v[0]; r.py[r.n] = v[1]; r.n++;
  }
  r.px[r.n] = c[nc - 1][0]; r.py[r.n] = c[nc - 1][1]; r.n++;
  r.len[0] = 0;
  for (int i = 1; i < r.n; i++) r.len[i] = r.len[i - 1] + hypotf(r.px[i] - r.px[i - 1], r.py[i] - r.py[i - 1]);
  r.exitVx = exitVx;
}

void init() {
  segCount = 0;
  const int ARC_N = 22;
  for (int i = 0; i < ARC_N; i++) {
    float a1 = M_PI + (float)i / ARC_N * M_PI, a2 = M_PI + (float)(i + 1) / ARC_N * M_PI;
    seg(120 + 112 * cosf(a1), 62 + 52 * sinf(a1), 120 + 112 * cosf(a2), 62 + 52 * sinf(a2));
  }
  seg(8, 62, 8, 330); seg(232, 62, 232, 318); seg(LANE_X, 318, LANE_X, 96);
  seg(8, 212, 15, 223); seg(OUTLANE_X, 234, OUTLANE_X, 250); seg(OUTLANE_X, 250, 65, 284); seg(LANE_X, 236, 161, 284);
  seg(30, 200, 50, 252, SLING, 0); seg(30, 200, 30, 244); seg(30, 244, 50, 252);
  seg(196, 200, 176, 252, SLING, 1); seg(196, 200, 196, 244); seg(196, 244, 176, 252);
  const float sep[4] = {80, 102, 124, 146};
  for (float x : sep) seg(x, 28, x, 50);
  const float dr[3][2] = {{96, 106}, {108, 118}, {120, 130}};
  for (int i = 0; i < 3; i++) seg(dr[i][0], 190, dr[i][1], 190, DROP, i);
  seg(214, 128, 214, 140, STAND, 0); seg(214, 148, 214, 160, STAND, 1);
  mover = seg(MOVER_CX - MOVER_HALF, MOVER_Y, MOVER_CX + MOVER_HALF, MOVER_Y, MOVER);

  const float bp[3][2] = {{84, 110}, {142, 110}, {CENTER_X, 146}};
  for (int i = 0; i < 3; i++) bumpers[i] = {bp[i][0], bp[i][1], 11, 0, 0};
  const float lx[3] = {91, 113, 135};
  for (int i = 0; i < 3; i++) lanes[i] = {lx[i], false, 0};
  const float sp[4][2] = {{66, 165}, {160, 165}, {90, 214}, {136, 214}};
  for (int i = 0; i < 4; i++) stars[i] = {sp[i][0], sp[i][1], false, 0};
  flips[0] = {65, 284, 44, 0.5f, -0.42f, 1, 0.5f, 0, false};
  flips[1] = {161, 284, 44, 0.5f, -0.42f, -1, 0.5f, 0, false};

  static const float LEFT[8][2] = {{47, 174}, {46, 128}, {52, 90}, {46, 70}, {32, 68}, {21, 92}, {18, 150}, {25, 230}};
  float right[8][2];
  for (int i = 0; i < 8; i++) { right[i][0] = 226 - LEFT[i][0]; right[i][1] = LEFT[i][1]; }
  buildRamp(ramps[0], LEFT, 8, 20); ramps[0].mx1 = 32; ramps[0].mx2 = 62; ramps[0].my = 174;
  buildRamp(ramps[1], right, 8, -20); ramps[1].mx1 = 164; ramps[1].mx2 = 194; ramps[1].my = 174;

  prefs.begin("pinball", false);
  memset(&st, 0, sizeof(st));
  st.hi = prefs.getUInt("hi", 0);
  st.mult = 1; st.section = 1; st.ballsLeft = 3;
  for (auto &b : balls) b.live = false;
}

// ---------- scoring and missions ----------
static void addScore(uint32_t n) { st.score += n; }
static void progress(uint8_t kind, int n = 1) {
  if (st.missionWait > 0 || MISSIONS[st.missionIdx].kind != kind) return;
  st.missionProg += n;
  if (st.missionProg < MISSIONS[st.missionIdx].n) return;
  addScore(3000 * st.section);
  st.section++;
  st.missionWait = 1.5f;
  emit(EV_MISSION, CENTER_X, 160);
}

// ---------- ball helpers ----------
static Ball *spawnPlunger() {
  for (auto &b : balls) if (!b.live) { b = {225, PLUNGER_Y - R, 0, 0, 0, 0, 0, -1, -1, -1, 0, true}; return &b; }
  return nullptr;
}
static bool onPlunger(const Ball &b) { return b.live && b.x > LANE_X && b.y > PLUNGER_Y - 16 && fabsf(b.vy) < 5; }
static Ball *plungerBall() { for (auto &b : balls) if (onPlunger(b)) return &b; return nullptr; }
static bool laneBusy() { for (auto &b : balls) if (b.live && b.x > LANE_X && b.y > 200) return true; return false; }
int liveBalls() { int n = 0; for (auto &b : balls) n += b.live; return n; }
const Ball *leadBall() {
  const Ball *best = nullptr;
  for (auto &b : balls) if (b.live && b.x < LANE_X && (!best || b.y > best->y)) best = &b;
  if (!best) for (auto &b : balls) if (b.live) return &b;
  return best;
}
void flipTip(const Flipper &f, float &tx, float &ty) { tx = f.px + f.d * f.len * cosf(f.ang); ty = f.py + f.len * sinf(f.ang); }

// ---------- collisions ----------
static void closest(float x, float y, const Seg &s, float &cx, float &cy, float &u) {
  float dx = s.x2 - s.x1, dy = s.y2 - s.y1, l2 = dx * dx + dy * dy;
  u = l2 > 0 ? fmaxf(0, fminf(1, ((x - s.x1) * dx + (y - s.y1) * dy) / l2)) : 0;
  cx = s.x1 + u * dx; cy = s.y1 + u * dy;
}
static void hitSeg(Ball &b, Seg &s) {
  if (s.kind == DROP && s.down) return;
  // flat targets only block balls coming from below, so nothing can come to rest on top of them
  if ((s.kind == DROP || s.kind == MOVER) && b.y < s.y1) return;
  float thick = (s.kind == DROP || s.kind == MOVER || s.kind == POST) ? 2 : s.kind == STAND ? 1.5f : 0;
  float cx, cy, u;
  closest(b.x, b.y, s, cx, cy, u);
  float dx = b.x - cx, dy = b.y - cy, d = hypotf(dx, dy);
  if (d >= R + thick || d == 0) return;
  float nx = dx / d, ny = dy / d, vn = b.vx * nx + b.vy * ny;
  b.x = cx + nx * (R + thick); b.y = cy + ny * (R + thick);
  if (vn >= 0) return;
  b.vx -= 1.5f * vn * nx; b.vy -= 1.5f * vn * ny;
  float sp = -vn;
  if (s.kind == SLING && sp > 25) {
    b.vx += nx * SLING_KICK; b.vy += ny * SLING_KICK;
    st.slingFlash[s.idx] = 1; st.shake = fmaxf(st.shake, 0.8f); addScore(10);
    emit(EV_SLING, cx, cy, s.idx, 400);
  } else if (s.kind == DROP && sp > 40) {
    s.down = true; addScore(250);
    emit(EV_DROP, cx, cy, s.idx, sp);
    bool all = true;
    for (int i = 0; i < segCount; i++) if (segs[i].kind == DROP && !segs[i].down) all = false;
    if (all) { addScore(1000 * st.section); progress(M_DROPS); for (int i = 0; i < segCount; i++) if (segs[i].kind == DROP) segs[i].cd = 1.5f; }
  } else if (s.kind == STAND && sp > 40) {
    s.flash = 1; addScore(300);
    emit(EV_STAND, cx - 10, cy, s.idx);
  } else if (s.kind == MOVER && sp > 40 && s.cd <= 0) {
    s.cd = 2; s.flash = 1; st.shake = fmaxf(st.shake, 1.5f); addScore(750 * st.section);
    emit(EV_MOVER, cx, cy - 8);
  }
}
static void hitBumper(Ball &b, Bumper &bm, int i) {
  float dx = b.x - bm.x, dy = b.y - bm.y, d = hypotf(dx, dy);
  if (d >= R + bm.r || d == 0) return;
  float nx = dx / d, ny = dy / d, sp = hypotf(b.vx, b.vy);
  b.x = bm.x + nx * (R + bm.r); b.y = bm.y + ny * (R + bm.r);
  float vn = b.vx * nx + b.vy * ny;
  if (vn < 0) { b.vx -= 2 * vn * nx; b.vy -= 2 * vn * ny; }
  b.vx += nx * BUMPER_KICK; b.vy += ny * BUMPER_KICK;
  if (bm.cd > 0) return;
  bm.flash = 1; bm.cd = 0.08f; st.shake = fmaxf(st.shake, 1.2f); addScore(100);
  progress(M_BUMPER);
  emit(EV_BUMPER, bm.x, bm.y - bm.r - 6, i, sp);
}
static void hitFlip(Ball &b, Flipper &f) {
  float tx, ty; flipTip(f, tx, ty);
  Seg s = {f.px, f.py, tx, ty, WALL, 0, false, false, 0, 0, 0};
  float cx, cy, u; closest(b.x, b.y, s, cx, cy, u);
  float dx = b.x - cx, dy = b.y - cy, d = hypotf(dx, dy);
  if (d >= R + FR || d == 0) return;
  float nx = dx / d, ny = dy / d, sl = u * f.len;
  float vcx = sl * f.av * -f.d * sinf(f.ang), vcy = sl * f.av * cosf(f.ang);
  float rx = b.vx - vcx, ry = b.vy - vcy, vn = rx * nx + ry * ny;
  b.x = cx + nx * (R + FR); b.y = cy + ny * (R + FR);
  if (vn >= 0) return;
  b.vx = vcx + rx - 1.35f * vn * nx; b.vy = vcy + ry - 1.35f * vn * ny;
  if (-vn > 120) emit(EV_FLIP, cx, cy, 0, -vn);
  if (st.danger && -vn > RELIEF_SPEED && f.on) { st.danger = false; addScore(250 * st.section); emit(EV_RELIEF, cx, cy - 12); }
}
static void hitBalls() {
  for (int i = 0; i < MAX_BALLS; i++) for (int j = i + 1; j < MAX_BALLS; j++) {
    Ball &a = balls[i], &b = balls[j];
    if (!a.live || !b.live || a.held > 0 || b.held > 0 || a.rampI >= 0 || b.rampI >= 0) continue;
    float dx = b.x - a.x, dy = b.y - a.y, d = hypotf(dx, dy);
    if (d >= 2 * R || d == 0) continue;
    float nx = dx / d, ny = dy / d, push = (2 * R - d) / 2;
    a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
    float rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (rel < 0) { a.vx += rel * nx; a.vy += rel * ny; b.vx -= rel * nx; b.vy -= rel * ny; }
  }
}
static void updateFlip(Flipper &f, float dt) {
  float target = f.on ? f.up : f.rest, prev = f.ang, spd = f.on ? FLIP_UP : FLIP_DOWN, delta = target - f.ang;
  f.ang += (delta > 0 ? 1 : -1) * fminf(fabsf(delta), spd * dt);
  f.av = (f.ang - prev) / dt;
}

// ---------- sensors ----------
static void checkSaucer(Ball &b) {
  if (b.held > 0 || b.cd > 0 || b.rampI >= 0) return;
  if (hypotf(b.x - SAUCER_X, b.y - SAUCER_Y) > SAUCER_R - 1 || hypotf(b.vx, b.vy) > 420) return;
  b.x = SAUCER_X; b.y = SAUCER_Y; b.vx = b.vy = 0; b.held = SAUCER_HOLD_S;
  addScore(500); progress(M_SAUCER);
  emit(EV_SAUCER, SAUCER_X, SAUCER_Y - 10);
  if (st.multiball) return;
  if (++st.locks >= LOCKS_FOR_MB) { st.locks = 0; st.multiball = true; st.autoLaunch += 2; st.saveT = 8; emit(EV_MULTIBALL, CENTER_X, 200); }
}
static void checkLanes(Ball &b) {
  for (int i = 0; i < 3; i++) {
    Lane &l = lanes[i];
    if (l.cd > 0 || fabsf(b.x - l.x) >= 9 || fabsf(b.y - 40) >= 6) continue;
    l.cd = 0.6f; l.lit = true; addScore(50);
    emit(EV_LANE, l.x, 30, i);
    if (lanes[0].lit && lanes[1].lit && lanes[2].lit) {
      if (st.mult < MAX_MULT) st.mult++; else addScore(2000 * st.section);
      progress(M_LANES);
      for (auto &x : lanes) x.cd = 0.6f, x.lit = false;
    }
  }
}
static void checkSpinner(Ball &b, float prevY) {
  if (b.x < SPINNER_X1 || b.x > SPINNER_X2 || (prevY - SPINNER_Y) * (b.y - SPINNER_Y) > 0) return;
  int spins = (int)fminf(8, roundf(fabsf(b.vy) / 90) + 1);
  st.spinV = (b.vy < 0 ? -1 : 1) * spins * 6;
  addScore(10 * spins); progress(M_SPIN, spins);
  emit(EV_SPINNER, 22, SPINNER_Y, (int8_t)spins);
}
static void checkRamp(Ball &b, float prevY) {
  if (b.vy > RAMP_MIN_VY) return;
  for (int i = 0; i < 2; i++) {
    Ramp &r = ramps[i];
    if (b.x >= r.mx1 && b.x <= r.mx2 && prevY > r.my && b.y <= r.my) {
      b.ramp = 0; b.rampI = i; b.vx = b.vy = 0;
      addScore(1000 * st.section); progress(M_RAMP);
      emit(EV_RAMP, b.x, b.y, i);
      return;
    }
  }
}
static void rideRamp(Ball &b, float dt) {
  Ramp &r = ramps[b.rampI];
  b.ramp += dt / RAMP_S;
  if (b.ramp >= 1) { b.x = r.px[r.n - 1]; b.y = r.py[r.n - 1]; b.vx = r.exitVx; b.vy = 80; b.rampI = -1; b.ramp = -1; return; }
  float d = b.ramp * r.len[r.n - 1];
  int i = 1;
  while (i < r.n - 1 && r.len[i] < d) i++;
  float f = (d - r.len[i - 1]) / fmaxf(1e-6f, r.len[i] - r.len[i - 1]);
  b.x = r.px[i - 1] + (r.px[i] - r.px[i - 1]) * f; b.y = r.py[i - 1] + (r.py[i] - r.py[i - 1]) * f;
}
static void checkLoop(Ball &b, float dt) {
  b.loopT = fmaxf(0, b.loopT - dt);
  int z = -1;
  if (b.y >= 66 && b.y <= 100) { if (b.x >= 9 && b.x <= 30) z = 0; else if (b.x >= 196 && b.x <= 217) z = 1; }
  if (z < 0 || z == b.loopZ) return;
  if (b.loopZ == 1 - z && b.loopT > 0) {
    addScore(1500 * st.section); progress(M_LOOP); st.kickback = true;
    emit(EV_LOOP, b.x, b.y + 10);
    b.loopZ = -1; b.loopT = 0; return;
  }
  b.loopZ = z; b.loopT = LOOP_WINDOW;
}
static void checkStars(Ball &b) {
  for (auto &s : stars) {
    if (s.cd > 0 || s.lit || hypotf(b.x - s.x, b.y - s.y) > 6 || hypotf(b.vx, b.vy) < STAR_MIN_SPEED) continue;
    s.cd = 0.5f; s.lit = true; addScore(100);
    emit(EV_STAR, s.x, s.y - 8);
    bool all = true;
    for (auto &x : stars) all &= x.lit;
    if (all) { addScore(2500 * st.section); progress(M_STARS); for (auto &x : stars) x.lit = false; }
  }
}
static void checkKickback(Ball &b) {
  if (!st.kickback || b.x > OUTLANE_X || b.y < KICK_Y || b.vy < 0) return;
  st.kickback = false; b.vy = KICK_VY; b.vx = 15; st.shake = 2;
  emit(EV_KICKBACK, 14, KICK_Y);
}

// ---------- lifecycle ----------
static void gameOver() {
  st.over = true;
  if (st.score > st.hi) { st.hi = st.score; prefs.putUInt("hi", st.hi); }
  emit(EV_GAMEOVER, CENTER_X, 160);
}
static void endOfBall() {
  addScore(st.mult * 500);
  emit(EV_DRAIN, CENTER_X, 290, 0, 300, st.ballsLeft <= 1);
  st.ballsLeft--;
  st.mult = 1; st.saveT = 0;
  for (auto &l : lanes) l.lit = false;
  if (st.ballsLeft <= 0) { gameOver(); return; }
  spawnPlunger();
}
static void drainBall(Ball &b) {
  b.live = false;
  if (liveBalls() > 0 || st.autoLaunch > 0) { if (liveBalls() <= 1 && !st.autoLaunch) st.multiball = false; return; }
  st.multiball = false;
  if (st.saveT > 0) { st.autoLaunch = 1; return; }
  endOfBall();
}
void newGame() {
  uint32_t hi = st.hi;
  memset(&st, 0, sizeof(st));
  st.hi = hi; st.started = true; st.ballsLeft = 3; st.mult = 1; st.section = 1; st.kickback = true;
  st.missionIdx = random(MISSION_COUNT);
  for (auto &b : balls) b.live = false;
  for (auto &l : lanes) l.lit = false;
  for (auto &s : stars) s.lit = false;
  for (int i = 0; i < segCount; i++) { segs[i].down = false; segs[i].lit = false; }
  spawnPlunger();
}


void testDropBall(float x, float y) {
  for (auto &b : balls) if (b.live) { b.x = x; b.y = y; b.vx = 0; b.vy = 0; b.rampI = -1; b.held = 0; return; }
}
bool skillArmed() { return st.started && !st.over && !st.multiball && st.skillPending == 0 && st.skillT == 0 && plungerBall() != nullptr; }
void launch() {
  bool armed = skillArmed();
  Ball *b = plungerBall();
  float c = st.charge;
  st.charge = 0;
  if (!b) return;
  b->vy = -(380 + 380 * c); b->y -= 2;
  if (!st.multiball) st.saveT = BALL_SAVE_S;
  if (armed && c >= SKILL_ZONE_LO[st.skillLane] && c <= SKILL_ZONE_LO[st.skillLane] + SKILL_ZONE_W) { st.skillPending = st.skillLane + 1; st.skillT = SKILL_WINDOW_S; }
  emit(EV_LAUNCH, 225, 290);
}
static void autoLaunchBall() {
  Ball *b = plungerBall();
  if (!b) return;
  b->vy = -(380 + 380 * (0.7f + random(20) / 100.0f)); b->y -= 2;
  emit(EV_LAUNCH, 225, 290);
}
void setFlip(int i, bool on) {
  Flipper &f = flips[i];
  if (on && !f.on && st.started && !st.over && clock_ - flipSoundT[i] > 0.12f) {
    flipSoundT[i] = clock_;
    bool lit[3] = {lanes[0].lit, lanes[1].lit, lanes[2].lit};
    if (!(lit[0] && lit[1] && lit[2])) for (int k = 0; k < 3; k++) lanes[k].lit = i == 0 ? lit[(k + 1) % 3] : lit[(k + 2) % 3];
    emit(EV_FLIPPRESS, f.px + f.d * 22, f.py - 10, (int8_t)i);
  }
  f.on = on;
}

// ---------- tension ----------
static void updateTension(float dt) {
  float t = 0;
  for (auto &b : balls) {
    if (!b.live || b.held > 0 || b.rampI >= 0 || b.x >= LANE_X) continue;
    float depth = fmaxf(0, fminf(1, (b.y - DANGER_Y) / DANGER_SPAN));
    float sp = fminf(1, hypotf(b.vx, b.vy) / MAXV);
    t = fmaxf(t, depth * (b.vy > 0 ? 1 : 0.4f) * 0.9f + sp * 0.1f);
  }
  if (st.multiball) t += 0.2f;
  if (st.ballsLeft == 1) t += 0.12f;
  if (st.saveT > 0) t -= 0.15f;
  t = fmaxf(0, fminf(1, t));
  float rate = t > st.tension ? 5 : 1.5f;
  st.tension += (t - st.tension) * fminf(1, rate * dt);
  if (st.tension > RELIEF_FROM) st.danger = true;
  if (st.tension < 0.15f) st.danger = false;
}

static void timers(float dt) {
  updateTension(dt);
  st.saveT = fmaxf(0, st.saveT - dt);
  st.skillT = fmaxf(0, st.skillT - dt);
  if (st.skillT == 0) st.skillPending = 0;
  if (skillArmed()) { st.skillBlinkT += dt; if (st.skillBlinkT > SKILL_BLINK_S && !st.charging) { st.skillBlinkT = 0; st.skillLane = (st.skillLane + 1) % 3; } }
  if (st.missionWait > 0) { st.missionWait -= dt; if (st.missionWait <= 0) { st.missionIdx = (st.missionIdx + 1 + random(MISSION_COUNT - 1)) % MISSION_COUNT; st.missionProg = 0; } }
  for (auto &l : lanes) l.cd -= dt;
  for (auto &s : stars) s.cd -= dt;
  for (auto &bm : bumpers) { bm.flash = fmaxf(0, bm.flash - dt * 5); bm.cd -= dt; }
  for (int i = 0; i < segCount; i++) {
    Seg &s = segs[i];
    s.flash = fmaxf(0, s.flash - dt * 4);
    if (s.kind == DROP && s.cd > 0) { s.cd -= dt; if (s.cd <= 0) s.down = false; }
  }
  moverPhase += dt * MOVER_SPEED;
  mover->cd = fmaxf(0, mover->cd - dt);
  float mx = MOVER_CX + MOVER_AMP * sinf(moverPhase);
  mover->x1 = mx - MOVER_HALF; mover->x2 = mx + MOVER_HALF;
  st.slingFlash[0] = fmaxf(0, st.slingFlash[0] - dt * 6); st.slingFlash[1] = fmaxf(0, st.slingFlash[1] - dt * 6);
  st.shake = fmaxf(0, st.shake - dt * 8);
  st.spinAng += st.spinV * dt; st.spinV *= powf(0.15f, dt); if (fabsf(st.spinV) < 0.3f) st.spinV = 0;
  if (st.autoLaunch > 0) {
    st.autoLaunchT += dt;
    if (!laneBusy() && st.autoLaunchT > 0.3f) { spawnPlunger(); st.autoLaunchT = 0; }
    else if (plungerBall() && st.autoLaunchT > 0.5f) { autoLaunchBall(); st.autoLaunch--; st.autoLaunchT = 0; }
  }
}

void update(float dt) {
  clock_ += dt;
  if (!st.started || st.over || st.paused) return;
  if (st.charging) st.charge = fminf(1, st.charge + dt / CHARGE_S);
  float prevY[MAX_BALLS];
  for (int i = 0; i < MAX_BALLS; i++) prevY[i] = balls[i].y;
  float h = dt / SUB;
  for (int k = 0; k < SUB; k++) {
    updateFlip(flips[0], h); updateFlip(flips[1], h);
    for (auto &b : balls) {
      if (!b.live || b.held > 0 || b.rampI >= 0) continue;
      b.vy += G * h;
      float sp = hypotf(b.vx, b.vy);
      if (sp > MAXV) { b.vx *= MAXV / sp; b.vy *= MAXV / sp; }
      b.x += b.vx * h; b.y += b.vy * h;
      for (int i = 0; i < segCount; i++) hitSeg(b, segs[i]);
      for (int i = 0; i < 3; i++) hitBumper(b, bumpers[i], i);
      hitFlip(b, flips[0]); hitFlip(b, flips[1]);
      float py = PLUNGER_Y + (onPlunger(b) ? st.charge * 8 : 0);
      if (b.x > LANE_X && b.y > py - R) { b.y = py - R; if (b.vy > 0) b.vy = 0; b.vx = 0; }
      checkSaucer(b);
      checkLanes(b);
    }
    hitBalls();
  }
  for (int i = 0; i < MAX_BALLS; i++) {
    Ball &b = balls[i];
    if (!b.live) continue;
    if (b.held > 0) {
      b.held -= dt;
      if (b.held <= 0) { b.held = 0; b.vx = (random(2) ? -1 : 1) * (110 + random(70)); b.vy = -310; b.cd = 0.8f; }
      continue;
    }
    if (b.rampI >= 0) { rideRamp(b, dt); continue; }
    b.cd = fmaxf(0, b.cd - dt);
    if (st.skillPending && b.y < SKILL_TOP_Y) {
      int lane = st.skillPending - 1;
      st.skillPending = 0; st.skillT = 0; lanes[lane].lit = true;
      addScore(SKILL_POINTS * st.section);
      emit(EV_SKILL, lanes[lane].x, 40, (int8_t)lane);
    }
    checkSpinner(b, prevY[i]); checkRamp(b, prevY[i]); checkLoop(b, dt); checkStars(b); checkKickback(b);
    float sp = hypotf(b.vx, b.vy);
    b.still = (sp < 8 && !onPlunger(b)) ? b.still + dt : 0;
    if (b.still > STILL_S) { b.vy = -200; b.vx = (random(2) ? 1 : -1) * (80 + random(60)); b.still = 0; }
    if (b.y > H + 12) drainBall(b);
  }
  timers(dt);
}

}  // namespace pb
