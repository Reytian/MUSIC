// Pinball table, physics and rules, ported from the browser prototype (game.js).
// Table space is 240 x 320; the Cardputer shows a 240 x 135 window that follows the ball.
#pragma once
#include <stdint.h>

namespace pb {

constexpr float W = 240, H = 320, R = 4, G = 290, MAXV = 720, FR = 3.2f;
constexpr int SUB = 12;
constexpr float LANE_X = 218, PLUNGER_Y = 308, CENTER_X = 113;
constexpr int MAX_BALLS = 3, MAX_SEGS = 64, RAMP_PTS = 96;

enum SegKind : uint8_t { WALL, SLING, DROP, STAND, MOVER, POST };
struct Seg { float x1, y1, x2, y2; SegKind kind; int8_t idx; bool down; bool lit; uint8_t hits; float flash, cd; };
struct Bumper { float x, y, r, flash, cd; };
struct Flipper { float px, py, len, rest, up; int d; float ang, av; bool on; };
struct Ball { float x, y, vx, vy, held, cd, still, ramp; int8_t rampI, loopZ; float loopT; bool live; };
struct Star { float x, y; bool lit; float cd; };
struct Lane { float x; bool lit; float cd; };
struct Ramp { float mx1, mx2, my; int n; float px[RAMP_PTS], py[RAMP_PTS], len[RAMP_PTS]; float exitVx; };

enum EvType : uint8_t {
  EV_BUMPER, EV_SLING, EV_DROP, EV_STAR, EV_LANE, EV_STAND, EV_MOVER, EV_FLIPPRESS, EV_FLIP,
  EV_SPINNER, EV_RAMP, EV_LOOP, EV_SAUCER, EV_DRAIN, EV_LAUNCH, EV_MISSION, EV_RELIEF, EV_KICKBACK,
  EV_MULTIBALL, EV_GAMEOVER, EV_SKILL
};
struct Event { EvType type; int8_t i; float sp, x, y; bool last; };

struct State {
  bool started, over, paused, charging, kickback, multiball, danger;
  int ballsLeft, locks, mult, section, missionIdx, missionProg, autoLaunch, skillLane, skillPending;
  uint32_t score, hi;
  float charge, saveT, tension, autoLaunchT, missionWait, spinAng, spinV, slingFlash[2], shake, skillT, skillBlinkT;
};

extern Seg segs[MAX_SEGS];
extern int segCount;
extern Bumper bumpers[3];
extern Flipper flips[2];
extern Ball balls[MAX_BALLS];
extern Star stars[4];
extern Lane lanes[3];
extern Ramp ramps[2];
extern State st;
// skill shot: release the plunger with the charge inside the lit lane's zone
constexpr float SKILL_ZONE_W = 0.14f;
extern const float SKILL_ZONE_LO[3];  // zone start per lane (left, middle, right)
bool skillArmed();  // a ball waits in the plunger lane and the skill shot is live
extern const float SAUCER_X, SAUCER_Y, SAUCER_R, SPINNER_X1, SPINNER_X2, SPINNER_Y, KICK_Y;

void init();
void newGame();
void update(float dt);
void setFlip(int i, bool on);
void launch();
void testDropBall(float x, float y);  // serial test: put a live ball at x, y
bool popEvent(Event &e);
int liveBalls();
const Ball *leadBall();
void flipTip(const Flipper &f, float &tx, float &ty);

}  // namespace pb
