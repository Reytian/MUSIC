// Looper synth. An audio task on core 0 renders 24 kHz mono blocks into the Cardputer
// speaker and runs a 32-step sequencer; the game loop on core 1 posts note commands through
// a single-producer ring and writes loop cells directly (small, benign races).
#include "synth.h"
#include <M5Cardputer.h>
#include <math.h>

namespace synth {

static const int RATE = 24000, BLOCK = 256, NBUF = 3, NVOICE = 20, BAR = 16, LIFE = 4, SONG_REPEATS = 2;
static const int BPM_MIN = 60, BPM_MAX = 132, BPM_IDLE = 72;
static const uint32_t IDLE_MS = 5000, TAP_MIN_MS = 250, TAP_MAX_MS = 1500;
static const int8_t SCALE[7] = {0, 2, 4, 5, 7, 9, 11};
static const float TRANS[6][6] = {
  {0.6f, 0.8f, 1.2f, 2.4f, 0.6f, 2.0f}, {1.0f, 0.3f, 0.6f, 1.4f, 0.8f, 1.2f}, {0.8f, 0.6f, 0.3f, 1.8f, 0.4f, 2.2f},
  {2.4f, 0.8f, 1.0f, 0.4f, 0.7f, 1.6f}, {1.8f, 0.4f, 0.8f, 1.4f, 0.2f, 1.6f}, {1.2f, 0.9f, 1.0f, 2.2f, 0.5f, 0.3f}};
static const int REG[4][2] = {{57, 69}, {72, 84}, {64, 76}, {74, 88}};

// ---------- voices ----------
enum VType : uint8_t { V_FM, V_SUB, V_KICK, V_CLICK, V_NOISE, V_PAD };
struct Voice { bool on; VType type; float ph, mph, inc, minc, incT, idx, idxK, amp, decay, att, attInc; int delay; };
struct Cmd { VType type; float freq, vel, ratio, idx, dur, attack, delay; };
static Voice voices[NVOICE];
static Cmd ring[64];
static volatile int rh = 0, rt = 0;
static float sineTab[1024];
static int16_t bufs[NBUF][BLOCK];
static uint32_t noiseSeed = 22222;
static volatile bool isMuted = false;
// recording tap: the audio task copies each block (taken before the mute) into this ring,
// the game loop drains it to the SD card
static const int REC_BLOCKS = 24;
static int16_t recRing[REC_BLOCKS][BLOCK];
static volatile int recH = 0, recT = 0;
static volatile bool recOn = false;
static volatile uint32_t recDropped = 0;

static inline float fsin(float ph) { return sineTab[(int)(ph * 1024.0f) & 1023]; }
static inline float mtof(float m) { return 440.0f * powf(2.0f, (m - 69) / 12.0f); }

static TaskHandle_t audioHandle = nullptr;
static void startVoice(const Cmd &c);
// the game loop is the ring's only producer; the audio task starts its own voices directly
static void push(VType t, float freq, float vel, float ratio = 1, float idx = 1, float dur = 1, float attack = 0.003f, float delay = 0) {
  Cmd c = {t, freq, vel, ratio, idx, dur, attack, delay};
  if (xTaskGetCurrentTaskHandle() == audioHandle) { startVoice(c); return; }
  int n = (rh + 1) % 64;
  if (n == rt) return;
  ring[rh] = c;
  rh = n;
}
static void startVoice(const Cmd &c) {
  int best = 0;
  float quiet = 1e9;
  for (int i = 0; i < NVOICE; i++) {
    if (!voices[i].on) { best = i; quiet = -1; break; }
    if (voices[i].amp < quiet) { quiet = voices[i].amp; best = i; }
  }
  Voice &v = voices[best];
  v.on = true; v.type = c.type; v.ph = 0; v.mph = 0;
  v.inc = c.freq / RATE; v.minc = c.freq * c.ratio / RATE; v.incT = v.inc;
  if (c.type == V_KICK) { v.inc = 115.0f / RATE; v.incT = 45.0f / RATE; }
  v.idx = c.idx; v.idxK = expf(logf(0.05f) / (0.4f * RATE));
  v.amp = c.vel; v.decay = expf(logf(0.001f) / (fmaxf(0.02f, c.dur) * RATE));
  v.att = c.attack > 0.004f ? 0 : 1; v.attInc = c.attack > 0.004f ? 1.0f / (c.attack * RATE) : 1;
  v.delay = (int)(c.delay * RATE);
}
static inline float renderVoice(Voice &v) {
  if (v.delay > 0) { v.delay--; return 0; }
  float s;
  switch (v.type) {
    case V_FM: s = fsin(v.ph + v.idx * 0.16f * fsin(v.mph)); v.idx *= v.idxK; break;
    case V_PAD: s = 0.6f * fsin(v.ph) + 0.4f * fsin(v.mph); break;
    case V_KICK: s = fsin(v.ph); v.inc = v.incT + (v.inc - v.incT) * 0.9992f; break;
    case V_NOISE: noiseSeed = noiseSeed * 1664525u + 1013904223u; s = ((int32_t)noiseSeed >> 16) / 32768.0f; break;
    default: s = fsin(v.ph); break;
  }
  v.ph += v.inc; if (v.ph >= 1) v.ph -= 1;
  v.mph += v.minc; if (v.mph >= 1) v.mph -= 1;
  float env = v.amp * v.att;
  if (v.att < 1) { v.att += v.attInc; if (v.att > 1) v.att = 1; }
  else { v.amp *= v.decay; if (v.amp < 0.0005f) v.on = false; }
  return s * env;
}

// ---------- music state ----------
struct Section { Cell loop[TRACKS][STEPS]; int8_t prog[2]; int8_t key; uint8_t bpm; };
static Cell loopCells[TRACKS][STEPS];
static Section sections[MAX_SECTIONS];
static int sectionCount = 0;
static volatile int seqStep = 0;
static volatile float samplesToStep = 0;
static volatile float curBpm = BPM_IDLE;
static float baseBpm = BPM_IDLE, targetBpm = BPM_IDLE;
static uint32_t taps[4], lastTap = 0;
static int tapCount = 0, loops = 0, deg = 0, key = 0;
static int8_t prog[2] = {0, 3};
static volatile float tension = 0;
static volatile bool inPlay = false, paused = false;
static int arpQ[10], arpN = 0;
static int regLast[4] = {63, 78, 70, 81};
struct Song { bool on; int i, rep; int8_t liveKey; int8_t liveProg[2]; };
static Song song = {false, 0, 0, 0, {0, 3}};

static int floorDiv(int a, int b) { return (a >= 0) ? a / b : -((-a + b - 1) / b); }
static int tone(int si, int base) { int m = ((si % 7) + 7) % 7; return base + key + SCALE[m] + 12 * floorDiv(si, 7); }
int midiOf(int8_t si) { return tone(si, 0); }
static int8_t midiToSi(int m) {
  int rel = m - key, oct = floorDiv(rel, 12), pc = ((rel % 12) + 12) % 12, best = 0;
  for (int i = 0; i < 7; i++) if (abs(SCALE[i] - pc) < abs(SCALE[best] - pc)) best = i;
  return (int8_t)(oct * 7 + best);
}
static int pool(int lo, int hi, int out[], int maxN) {
  int n = 0;
  const int ks[5] = {0, 1, 2, 4, 5};
  for (int o = -1; o <= 3; o++) for (int k : ks) {
    int m = tone(deg + k, 48 + 12 * o);
    if (m < lo || m > hi || n >= maxN) continue;
    bool dup = false;
    for (int j = 0; j < n; j++) dup |= out[j] == m;
    if (!dup) out[n++] = m;
  }
  for (int i = 1; i < n; i++) for (int j = i; j > 0 && out[j] < out[j - 1]; j--) { int t = out[j]; out[j] = out[j - 1]; out[j - 1] = t; }
  return n;
}
static int stepIn(int r, int dir, int steps) {
  int p[24], n = pool(REG[r][0], REG[r][1], p, 24);
  if (!n) return regLast[r];
  int i = 0;
  for (int k = 1; k < n; k++) if (abs(p[k] - regLast[r]) < abs(p[i] - regLast[r])) i = k;
  i += dir * steps;
  if (i >= n) i = 2 * (n - 1) - i;
  if (i < 0) i = -i;
  i = i < 0 ? 0 : i >= n ? n - 1 : i;
  return regLast[r] = p[i];
}
static int sample6(const float *w) {
  float logits[6], mx = -1e9, sum = 0, ex[6];
  for (int j = 0; j < 6; j++) {
    float x = logf(w[j]) + tension * (j == 4 ? 1.3f : j == 2 ? 0.7f : j == 0 ? -0.9f : 0);
    logits[j] = x; mx = fmaxf(mx, x);
  }
  for (int j = 0; j < 6; j++) { ex[j] = expf(logits[j] - mx); sum += ex[j]; }
  float r = random(10000) / 10000.0f * sum;
  for (int j = 0; j < 6; j++) { r -= ex[j]; if (r <= 0) return j; }
  return 5;
}
static void newProgression() {
  int a = sample6(TRANS[prog[1]]), b = sample6(TRANS[a]);
  if (b == a) b = (a + 3) % 6;
  prog[0] = a; prog[1] = b;
}
static void arp(int n) {
  int p[24], m = pool(67, 88, p, 24);
  arpN = 0;
  for (int i = 0; i < n && i < 10 && i < m; i++) arpQ[arpN++] = p[i];
}

// ---------- voices for each track: the same voice plays the live hit and every repeat ----------
static void voiceFor(int track, int m, float v) {
  switch (track) {
    case MEL: push(V_FM, mtof(m), v * 0.30f, 1, 1.3f + tension, 2.0f); break;
    case HARM: push(V_FM, mtof(m), v * 0.20f, 3.5f, 0.7f, 2.4f); break;
    case BASS: push(V_SUB, mtof(m), v * 0.42f, 1, 0, 0.9f); push(V_FM, mtof(m + 12), v * 0.12f, 1, 2.5f, 0.5f); break;
    case KICK: push(V_KICK, 0, v * 0.8f, 1, 0, 0.3f); break;
    default: push(V_CLICK, 820, v * 0.45f, 1, 0, 0.07f); push(V_CLICK, 2460, v * 0.12f, 1, 0, 0.03f); break;
  }
}

// ---------- the loop ----------
static int nearestStep() {
  float len = RATE * 60.0f / curBpm / 4;
  int s = samplesToStep < len / 2 ? seqStep : seqStep - 1;
  return ((s % STEPS) + STEPS) % STEPS;
}
static void write(int track, int m, float vel) {
  int i = nearestStep();
  Cell &c = loopCells[track][i];
  if (c.on && c.locked) return;
  c = {m >= 0 ? midiToSi(m) : (int8_t)0, (uint8_t)(vel * 255), LIFE, false, true};
}
static int lockAll() { int n = 0; for (auto &t : loopCells) for (auto &c : t) if (c.on && !c.locked) { c.locked = true; n++; } return n; }
static void clearUnlocked() { for (auto &t : loopCells) for (auto &c : t) if (c.on && !c.locked) c.on = false; }
static void copyBar() { for (auto &t : loopCells) for (int i = 0; i < BAR; i++) if (t[i].on && !t[i + BAR].on) t[i + BAR] = t[i]; }
static void ageLoop() { for (auto &t : loopCells) for (auto &c : t) if (c.on && !c.locked && --c.life == 0) c.on = false; }
static bool loopEmpty(const Cell (*lp)[STEPS]) { for (int k = 0; k < TRACKS; k++) for (int i = 0; i < STEPS; i++) if (lp[k][i].on) return false; return true; }
static void saveSection() {
  if (sectionCount >= MAX_SECTIONS || loopEmpty(loopCells)) return;
  Section &s = sections[sectionCount++];
  memcpy(s.loop, loopCells, sizeof(loopCells));
  for (auto &t : s.loop) for (auto &c : t) c.locked = true;
  s.prog[0] = prog[0]; s.prog[1] = prog[1]; s.key = key; s.bpm = (uint8_t)baseBpm;
}
static void newSection() {
  saveSection();
  key = (key + 5) % 12;
  for (auto &t : loopCells) for (auto &c : t) if (c.on) { c.locked = false; c.life = 2; }
  newProgression();
}

// ---------- events from the game ----------
static void tap() {
  uint32_t now = millis(), dt = now - lastTap;
  lastTap = now;
  if (dt < TAP_MIN_MS || dt > TAP_MAX_MS) return;
  taps[tapCount++ % 4] = dt;
  int n = tapCount < 4 ? tapCount : 4;
  uint32_t s[4];
  for (int i = 0; i < n; i++) s[i] = taps[i];
  for (int i = 1; i < n; i++) for (int j = i; j > 0 && s[j] < s[j - 1]; j--) { uint32_t t = s[j]; s[j] = s[j - 1]; s[j - 1] = t; }
  float bpm = 60000.0f / s[n / 2];
  while (bpm < BPM_MIN) bpm *= 2;
  while (bpm > BPM_MAX) bpm /= 2;
  targetBpm = bpm;
}
static int wander() { return random(2) ? 1 : -1; }
int handle(const pb::Event &e) {
  if (song.on) return -1;
  float v = fminf(1, 0.55f + e.sp / 900);
  int m;
  switch (e.type) {
    case pb::EV_BUMPER: m = stepIn(e.i, wander(), e.sp > 450 ? 2 : 1); voiceFor(MEL, m, v); write(MEL, m, v); return m;
    case pb::EV_DROP: case pb::EV_STAR: case pb::EV_LANE: case pb::EV_STAND: case pb::EV_MOVER:
      m = stepIn(3, wander(), e.type == pb::EV_MOVER ? 2 : 1); voiceFor(HARM, m, 0.9f); write(HARM, m, 0.9f); return m;
    case pb::EV_SLING: m = tone(deg + (e.i ? 4 : 0), 36); voiceFor(BASS, m, 1); write(BASS, m, 1); return m;
    case pb::EV_FLIPPRESS: tap(); voiceFor(e.i ? WOOD : KICK, 0, 1); write(e.i ? WOOD : KICK, -1, 1); return -1;
    case pb::EV_SPINNER: {
      int p[24], n = pool(REG[3][0], REG[3][1], p, 24), start = nearestStep();
      for (int k = 0; k < e.i && k < 6 && n; k++) loopCells[HARM][(start + k) % STEPS] = {midiToSi(p[k % n]), 150, LIFE, false, true};
      return -1;
    }
    case pb::EV_RAMP: lockAll(); arp(5); return -1;
    case pb::EV_LOOP: newProgression(); return -1;
    case pb::EV_SAUCER: copyBar(); return -1;
    case pb::EV_DRAIN: if (!e.last) clearUnlocked(); push(V_SUB, mtof(tone(0, 36)), 0.3f, 1, 0, 2.5f, 0.3f); return -1;
    case pb::EV_MISSION: newSection(); arp(6); return -1;
    case pb::EV_RELIEF: for (int k = 0; k < 3; k++) push(V_FM, mtof(tone(k * 2, 72)), 0.18f, 3.5f, 0.7f, 2.4f, 0.003f, k * 0.07f); return -1;
    case pb::EV_MULTIBALL: case pb::EV_KICKBACK: arp(6); push(V_SUB, mtof(tone(deg, 36)), 0.3f, 1, 0, 1.2f); return -1;
    case pb::EV_FLIP: push(V_CLICK, 240, 0.1f + 0.08f * v, 1, 0, 0.06f); return -1;
    case pb::EV_GAMEOVER: saveSection(); return -1;
    case pb::EV_SKILL: arp(9); push(V_SUB, mtof(tone(deg, 36)), 0.3f, 1, 0, 1.0f); return -1;
    default: return -1;
  }
}

// ---------- sequencer (audio task) ----------
static void padChord(float barSec) {
  const int tones[4] = {tone(deg, 48), tone(deg + 4, 48), tone(deg + 8, 48), tone(deg + 9, 48)};
  for (int i = 0; i < 4; i++) push(V_PAD, mtof(tones[i]), 0.035f + tension * 0.02f, 1.004f, 0, barSec + 1.2f, 0.9f);
  push(V_SUB, mtof(tone(deg, 36)), 0.12f, 1, 0, barSec, 0.6f);
}
static void playCells(const Cell (*lp)[STEPS], int st) {
  for (int k = 0; k < TRACKS; k++) {
    const Cell &c = lp[k][st];
    if (!c.on) continue;
    float fade = c.locked ? 1 : 0.3f + 0.7f * c.life / LIFE;
    voiceFor(k, k >= KICK ? 0 : tone(c.si, 0), c.vel / 255.0f * fade * 0.8f);
  }
}
static void onStep(int st) {
  float stepSec = 60.0f / curBpm / 4;
  if (st == 0) {
    loops++;
    if (song.on) {
      if (loops > 1 && ++song.rep >= SONG_REPEATS) {
        song.rep = 0;
        if (++song.i >= sectionCount) { song.on = false; key = song.liveKey; prog[0] = song.liveProg[0]; prog[1] = song.liveProg[1]; }
      }
      if (song.on) { const Section &s = sections[song.i]; key = s.key; prog[0] = s.prog[0]; prog[1] = s.prog[1]; }
    } else if (loops > 1 && !paused) ageLoop();
  }
  if (st % BAR == 0) { deg = prog[st / BAR]; padChord(stepSec * BAR); }
  float T = tension;
  if (inPlay && !song.on) {
    if (T > 0.3f && st % 2 == 0) push(V_SUB, mtof(tone(deg, 36)), 0.06f + 0.25f * (T - 0.3f), 1, 0, 0.13f);
    if (T > 0.5f) push(V_NOISE, 0, 0.01f + 0.06f * (T - 0.5f), 1, 0, 0.03f);
    if (T > 0.68f && st % 4 == 0) push(V_FM, mtof(tone(deg, 72) + 1), 0.06f + 0.1f * (T - 0.68f), 3.5f, 0.8f, 0.5f);
  }
  playCells(song.on ? sections[song.i].loop : loopCells, st);
  if (arpN && st % 2 == 0) { push(V_FM, mtof(arpQ[0]), 0.16f, 3.5f, 0.7f, 1.6f); for (int i = 1; i < arpN; i++) arpQ[i - 1] = arpQ[i]; arpN--; }
}
static void updateTempo() {
  if (song.on) { curBpm = sections[song.i].bpm; return; }
  if (millis() - lastTap > IDLE_MS) { targetBpm = BPM_IDLE; tapCount = 0; }
  baseBpm += (targetBpm - baseBpm) * 0.12f;
  curBpm = baseBpm * (1 + 0.1f * tension);
}
static void audioTask(void *) {
  int bi = 0;
  static int16_t pre[BLOCK];
  for (;;) {
    while (rt != rh) { startVoice(ring[rt]); rt = (rt + 1) % 64; }
    int16_t *out = bufs[bi];
    for (int n = 0; n < BLOCK; n++) {
      if (samplesToStep <= 0) {
        updateTempo();
        onStep(seqStep);
        seqStep = (seqStep + 1) % STEPS;
        samplesToStep += RATE * 60.0f / curBpm / 4;
      }
      samplesToStep -= 1;
      float mix = 0;
      for (auto &v : voices) if (v.on) mix += renderVoice(v);
      mix = mix / (1 + fabsf(mix));
      int16_t smp = (int16_t)(mix * 26000);
      pre[n] = smp;
      out[n] = isMuted ? 0 : smp;
    }
    if (recOn) {
      int nx = (recH + 1) % REC_BLOCKS;
      if (nx != recT) { memcpy(recRing[recH], pre, sizeof(pre)); recH = nx; } else recDropped++;
    }
    while (M5Cardputer.Speaker.isPlaying(0) >= 2) vTaskDelay(1);
    M5Cardputer.Speaker.playRaw(out, BLOCK, RATE, false, 1, 0, false);
    bi = (bi + 1) % NBUF;
  }
}

void begin() {
  for (int i = 0; i < 1024; i++) sineTab[i] = sinf(i * 6.2831853f / 1024);
  M5Cardputer.Speaker.begin();
  M5Cardputer.Speaker.setVolume(180);
  xTaskCreatePinnedToCore(audioTask, "audio", 6144, nullptr, 3, &audioHandle, 0);
}
void setTension(float t) { tension = t; }
void setInPlay(bool on) { inPlay = on; }
void setPaused(bool on) { paused = on; }
void setMuted(bool on) { isMuted = on; }
bool muted() { return isMuted; }
void resetSong() {
  song.on = false; sectionCount = 0; key = 0; prog[0] = 0; prog[1] = 3; loops = 0;
  memset(loopCells, 0, sizeof(loopCells));
}
bool playSong() {
  if (!sectionCount) return false;
  song = {true, 0, 0, (int8_t)key, {prog[0], prog[1]}};
  loops = 0;
  return true;
}
bool songPlaying() { return song.on; }
void recSet(bool on) { recOn = false; recH = recT = 0; recDropped = 0; recOn = on; }
int recPull(int16_t *dst) {
  if (recT == recH) return 0;
  memcpy(dst, recRing[recT], sizeof(recRing[0]));
  recT = (recT + 1) % REC_BLOCKS;
  return BLOCK;
}
uint32_t recDroppedBlocks() { return recDropped; }
int sampleRate() { return RATE; }
int blockSize() { return BLOCK; }
int currentStep() { return nearestStep(); }
const Cell (*liveLoop())[STEPS] { return song.on ? sections[song.i].loop : loopCells; }
int bpm() { return (int)curBpm; }
// ratchet click while charging the plunger: each step one scale degree higher
void chargeTick(int k) { push(V_FM, mtof(tone(k, 67)), 0.14f, 2, 1.2f, 0.12f); }

}  // namespace synth
