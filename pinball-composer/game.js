// Pinball table, physics and rules. The table is 240x320 to match the CoreS3 screen.
const Game = (() => {
  const W = 240, H = 320, R = 4, G = 290, SUB = 12, MAXV = 720, FR = 3.2;
  const BUMPER_KICK = 170, SLING_KICK = 180, FLIP_UP_SPEED = 19, FLIP_DOWN_SPEED = 13, FLIP_SOUND_GAP_S = 0.12;
  const LANE_X = 218, PLUNGER_Y = 308, CENTER_X = 113;
  const SAUCER = { x: 113, y: 228, r: 7 };
  const SPINNER = { x1: 8, x2: 30, y: 150 };
  const STILL_S = 1;
  const BALLS_PER_GAME = 3, BALL_SAVE_S = 10, MB_SAVE_S = 8, SUPER_S = 15;
  const TILT_WARN = 2, TILT_LIMIT = 3, TILT_DECAY_S = 4;
  const STAND_HITS = 2, SAUCER_HOLD_S = 1.2, LOCKS_FOR_MB = 2, MAX_MULT = 5, COMBO_WINDOW_S = 1.5;
  const EXTRA_AT = [40000, 120000, 250000];
  // tension: how close the game is to losing a ball
  const DANGER_Y = 215, DANGER_SPAN = 95, TENSION_RISE = 5, TENSION_FALL = 1.5, RELIEF_FROM = 0.7, RELIEF_SPEED = 200;
  // ramp: the ball leaves the table plane, rides over it and drops into the right inlane
  // two mirrored hairpin ramps: up the inside, round the top, down the outside into the inlane
  const RAMP_S = 1.3, RAMP_MIN_VY = -170, MIRROR_X = 226;
  const RAMP_LEFT = [[47, 174], [46, 128], [52, 90], [46, 70], [32, 68], [21, 92], [18, 150], [25, 230]];
  // Catmull-Rom through the control points, then arc-length table for constant-speed travel
  function smooth(ctrl, per = 12) {
    const p = [ctrl[0], ...ctrl, ctrl[ctrl.length - 1]], pts = [];
    for (let i = 1; i < p.length - 2; i++) for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      pts.push([0, 1].map(d => 0.5 * (2 * p[i][d] + (-p[i - 1][d] + p[i + 1][d]) * t + (2 * p[i - 1][d] - 5 * p[i][d] + 4 * p[i + 1][d] - p[i + 2][d]) * t2 + (-p[i - 1][d] + 3 * p[i][d] - 3 * p[i + 1][d] + p[i + 2][d]) * t3)));
    }
    pts.push(ctrl[ctrl.length - 1]);
    const len = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, len, total: len[len.length - 1] };
  }
  const RAMPS = [
    { mouth: { x1: 32, x2: 62, y: 174 }, ...smooth(RAMP_LEFT), exitVx: 20 },
    { mouth: { x1: MIRROR_X - 62, x2: MIRROR_X - 32, y: 174 }, ...smooth(RAMP_LEFT.map(([x, y]) => [MIRROR_X - x, y])), exitVx: -20 }
  ];
  const LOOP_ZONES = [{ x1: 9, x2: 30, y1: 66, y2: 100 }, { x1: 196, x2: 217, y1: 66, y2: 100 }], LOOP_WINDOW_S = 1.4;
  const STAR_MIN_SPEED = 220, OUTLANE_X = 19, KICK_Y = 300, KICK_VY = -560;
  const MOVER = { y: 76, cx: 113, amp: 42, half: 6, speed: 0.9, darkS: 2 };
  const MISSIONS = [
    { k: 'bumper', n: 15, txt: '打保险杠' },
    { k: 'spin', n: 25, txt: '转盘转圈' },
    { k: 'drops', n: 1, txt: '打倒整排落靶' },
    { k: 'lanes', n: 1, txt: '点亮三条通道' },
    { k: 'saucer', n: 1, txt: '射进中心洞' },
    { k: 'stand', n: 2, txt: '打右侧的靶' },
    { k: 'combo', n: 12, txt: '连击达到' },
    { k: 'ramp', n: 3, txt: '冲上坡道' },
    { k: 'loop', n: 2, txt: '绕顶部环道' },
    { k: 'mover', n: 2, txt: '打流星靶' },
    { k: 'stars', n: 1, txt: '点亮四颗星' }
  ];
  const HI_KEY = 'pinball-composer-hi';

  // ---------- geometry ----------
  const segs = [];
  const seg = (x1, y1, x2, y2, kind = 'wall', ex = {}) => segs.push({ x1, y1, x2, y2, kind, ...ex });
  const ARC_N = 22;
  for (let i = 0; i < ARC_N; i++) {
    const a1 = Math.PI + i / ARC_N * Math.PI, a2 = Math.PI + (i + 1) / ARC_N * Math.PI;
    seg(120 + 112 * Math.cos(a1), 62 + 52 * Math.sin(a1), 120 + 112 * Math.cos(a2), 62 + 52 * Math.sin(a2));
  }
  seg(8, 62, 8, 330); seg(232, 62, 232, 318); seg(LANE_X, 318, LANE_X, 96);
  seg(8, 212, 15, 223); seg(OUTLANE_X, 234, OUTLANE_X, 250); seg(OUTLANE_X, 250, 65, 284); seg(LANE_X, 236, 161, 284);
  seg(30, 200, 50, 252, 'sling', { side: 0 }); seg(30, 200, 30, 244); seg(30, 244, 50, 252);
  seg(196, 200, 176, 252, 'sling', { side: 1 }); seg(196, 200, 196, 244); seg(196, 244, 176, 252);
  [80, 102, 124, 146].forEach(x => seg(x, 28, x, 50));
  [[96, 106], [108, 118], [120, 130]].forEach(([a, b], i) => seg(a, 190, b, 190, 'drop', { i, down: false }));
  [[128, 140], [148, 160]].forEach(([a, b], i) => seg(214, a, 214, b, 'stand', { i, hits: 0, lit: false, flash: 0 }));
  seg(MOVER.cx - MOVER.half, MOVER.y, MOVER.cx + MOVER.half, MOVER.y, 'mover', { cd: 0, flash: 0, phase: 0 });
  const mover = segs.find(x => x.kind === 'mover');
  const drops = segs.filter(x => x.kind === 'drop');
  const stands = segs.filter(x => x.kind === 'stand');

  const bumpers = [{ x: 84, y: 110 }, { x: 142, y: 110 }, { x: CENTER_X, y: 146 }].map(b => ({ ...b, r: 11, flash: 0, cd: 0 }));
  const lanes = [91, 113, 135].map(x => ({ x, lit: false, cd: 0 }));
  const stars = [[66, 165], [160, 165], [90, 214], [136, 214]].map(([x, y]) => ({ x, y, lit: false, cd: 0 }));
  const flips = [
    { px: 65, py: 284, len: 44, rest: 0.5, up: -0.42, d: 1, ang: 0.5, av: 0, on: false },
    { px: 161, py: 284, len: 44, rest: 0.5, up: -0.42, d: -1, ang: 0.5, av: 0, on: false }
  ];

  // ---------- state ----------
  const balls = [];
  const st = {};
  const fx = { slings: [0, 0], labels: [], shake: 0, toasts: [], spinAng: 0, spinV: 0 };
  function loadHi() { try { return +localStorage.getItem(HI_KEY) || 0; } catch { return 0; } }
  function saveHi(v) { try { localStorage.setItem(HI_KEY, String(v)); } catch { /* storage unavailable */ } }
  function freshState() {
    return {
      started: false, over: false, ballsLeft: BALLS_PER_GAME, score: 0, hi: loadHi(), charge: 0, charging: false,
      energy: 0, section: 1, mult: 1, bonus: 0, combo: 0, comboT: 0, saveT: 0, superT: 0,
      tension: 0, danger: false, paused: false, tilt: 0, tilted: false, locks: 0, multiball: false, jackpotLit: false, autoLaunch: 0, autoLaunchT: 0,
      skillLane: 0, skillT: 0, skillBlinkT: 0, kickback: true, rampChain: 0, rampChainT: 0, mission: MISSIONS[0], mprog: 0, missionWait: 0, extraIdx: 0, autoT: 0
    };
  }
  const newBall = (x, y) => ({ x, y, vx: 0, vy: 0, held: 0, cd: 0, still: 0, trail: [], ramp: null, loopZ: -1, loopT: 0 });

  function toast(txt, color = '#ffffff') { fx.toasts.push({ txt, color, t: 1.6 }); }
  function emit(e) { Music.emit(e); }

  // ---------- scoring ----------
  function addScore(n) {
    st.score += n;
    if (st.extraIdx < EXTRA_AT.length && st.score >= EXTRA_AT[st.extraIdx]) {
      st.extraIdx++; st.ballsLeft++; toast('加一球！', '#7dff9a'); emit({ type: 'extra' });
    }
  }
  function hit(points, bonus = 0) {
    st.combo = st.comboT > 0 ? st.combo + 1 : 1;
    st.comboT = COMBO_WINDOW_S;
    addScore(points + st.combo * 10);
    st.bonus += bonus;
    progress('combo', st.combo, true);
    if (st.combo > 0 && st.combo % 10 === 0) toast(`${st.combo} 连击`, '#ffc94a');
  }
  function bumpEnergy(x) { st.energy = Math.min(1, st.energy + x); }

  // ---------- missions ----------
  function progress(k, n = 1, isMax = false) {
    if (st.missionWait > 0 || st.mission.k !== k) return;
    st.mprog = isMax ? Math.max(st.mprog, n) : st.mprog + n;
    if (st.mprog < st.mission.n) return;
    addScore(3000 * st.section);
    st.section++;
    Music.newSection();
    emit({ type: 'mission', x: CENTER_X, y: 160 });
    toast(`任务完成 +${3000 * (st.section - 1)}，第 ${st.section - 1} 段存进曲子`, '#7dff9a');
    st.missionWait = 1.5;
  }
  function nextMission() {
    const pool = MISSIONS.filter(m => m !== st.mission);
    st.mission = pool[Math.floor(Math.random() * pool.length)];
    st.mprog = 0;
    toast('新任务：' + st.mission.txt, '#3fe0ff');
  }

  // ---------- collisions ----------
  function closest(x, y, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    const u = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2));
    return [x1 + u * dx, y1 + u * dy, u];
  }
  function hitSeg(b, sg) {
    if (sg.kind === 'drop' && sg.down) return;
    // flat targets only block balls coming from below, so nothing can come to rest on top of them
    if ((sg.kind === 'drop' || sg.kind === 'mover') && b.y < sg.y1) return;
    const thick = sg.kind === 'drop' || sg.kind === 'mover' || sg.kind === 'post' ? 2 : sg.kind === 'stand' ? 1.5 : 0;
    const [cx, cy] = closest(b.x, b.y, sg.x1, sg.y1, sg.x2, sg.y2);
    const dx = b.x - cx, dy = b.y - cy, d = Math.hypot(dx, dy);
    if (d >= R + thick || d === 0) return;
    const nx = dx / d, ny = dy / d, vn = b.vx * nx + b.vy * ny;
    b.x = cx + nx * (R + thick); b.y = cy + ny * (R + thick);
    if (vn >= 0) return;
    b.vx -= 1.5 * vn * nx; b.vy -= 1.5 * vn * ny;
    const sp = -vn;
    if (sg.kind === 'sling' && sp > 25) hitSling(b, sg, nx, ny, cx, cy);
    else if (sg.kind === 'drop' && sp > 40) hitDrop(sg, sp, cx, cy);
    else if (sg.kind === 'stand' && sp > 40) hitStand(sg, cx, cy);
    else if (sg.kind === 'mover' && sp > 40 && sg.cd <= 0) hitMover(sg, cx, cy);
    else if (sp > 160) emit({ type: 'wall', sp, x: cx, y: cy });
  }
  function hitSling(b, sg, nx, ny, x, y) {
    b.vx += nx * SLING_KICK; b.vy += ny * SLING_KICK;
    fx.slings[sg.side] = 1; fx.shake = Math.max(fx.shake, 0.8);
    hit(10, 5); bumpEnergy(0.06);
    emit({ type: 'sling', side: sg.side, sp: 400, x, y });
  }
  function hitDrop(sg, sp, x, y) {
    sg.down = true; hit(250, 50); bumpEnergy(0.08);
    emit({ type: 'drop', i: sg.i, sp, x, y });
    if (!drops.every(d => d.down)) return;
    addScore(1000 * st.section); toast('落靶全倒 +' + 1000 * st.section, '#ffc94a');
    emit({ type: 'drops', x: CENTER_X, y: 190 });
    if (st.multiball && !st.jackpotLit) { st.jackpotLit = true; toast('大奖已点亮', '#ffc94a'); }
    progress('drops');
    setTimeout(() => drops.forEach(d => { d.down = false; }), 1500);
  }
  function hitStand(sg, x, y) {
    sg.flash = 1; hit(300, 50);
    emit({ type: 'stand', i: sg.i, x: x - 10, y });
    progress('stand');
    if (st.superT > 0) return;
    sg.hits = Math.min(STAND_HITS, sg.hits + 1); sg.lit = sg.hits >= STAND_HITS;
    if (!stands.every(s => s.lit)) return;
    st.superT = SUPER_S; toast('超级保险杠 15 秒', '#ff4fd8');
    stands.forEach(s => { s.lit = false; s.hits = 0; });
  }
  function hitMover(sg, x, y) {
    sg.cd = MOVER.darkS; sg.flash = 1; fx.shake = Math.max(fx.shake, 1.5);
    const pts = 750 * st.section; hit(pts, 150); bumpEnergy(0.12);
    toast('流星靶 +' + pts, '#ffe08a'); progress('mover');
    emit({ type: 'mover', x, y: y - 8 });
  }
  function hitBumper(b, bm) {
    const dx = b.x - bm.x, dy = b.y - bm.y, d = Math.hypot(dx, dy);
    if (d >= R + bm.r) return;
    const nx = dx / d, ny = dy / d, sp = Math.hypot(b.vx, b.vy);
    b.x = bm.x + nx * (R + bm.r); b.y = bm.y + ny * (R + bm.r);
    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) { b.vx -= 2 * vn * nx; b.vy -= 2 * vn * ny; }
    b.vx += nx * BUMPER_KICK; b.vy += ny * BUMPER_KICK;
    if (bm.cd > 0) return;
    bm.flash = 1; bm.cd = 0.08; fx.shake = Math.max(fx.shake, 1.2);
    hit(st.superT > 0 ? 500 : 100, 20); bumpEnergy(0.1);
    st.skillT = 0;
    progress('bumper');
    emit({ type: 'bumper', i: bumpers.indexOf(bm), sp, x: bm.x, y: bm.y - bm.r - 6 });
  }
  const flipTip = f => [f.px + f.d * f.len * Math.cos(f.ang), f.py + f.len * Math.sin(f.ang)];
  function hitFlip(b, f) {
    const [tx, ty] = flipTip(f);
    const [cx, cy, u] = closest(b.x, b.y, f.px, f.py, tx, ty);
    const dx = b.x - cx, dy = b.y - cy, d = Math.hypot(dx, dy);
    if (d >= R + FR || d === 0) return;
    const nx = dx / d, ny = dy / d, s = u * f.len;
    const vcx = s * f.av * -f.d * Math.sin(f.ang), vcy = s * f.av * Math.cos(f.ang);
    const rx = b.vx - vcx, ry = b.vy - vcy, vn = rx * nx + ry * ny;
    b.x = cx + nx * (R + FR); b.y = cy + ny * (R + FR);
    if (vn >= 0) return;
    b.vx = vcx + rx - 1.35 * vn * nx; b.vy = vcy + ry - 1.35 * vn * ny;
    if (-vn > 120) emit({ type: 'flip', sp: -vn, x: cx, y: cy });
    if (st.danger && -vn > RELIEF_SPEED && f.on) {
      st.danger = false; addScore(250 * st.section); toast('救回来了 +' + 250 * st.section, '#7dff9a');
      emit({ type: 'relief', x: cx, y: cy - 12 });
    }
  }
  function hitBalls() {
    for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) {
      const a = balls[i], b = balls[j];
      if (a.held || b.held || a.ramp !== null || b.ramp !== null) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      if (d >= 2 * R || d === 0) continue;
      const nx = dx / d, ny = dy / d, push = (2 * R - d) / 2;
      a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
      const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rel < 0) { a.vx += rel * nx; a.vy += rel * ny; b.vx -= rel * nx; b.vy -= rel * ny; }
    }
  }
  function updateFlip(f, dt) {
    const target = f.on ? f.up : f.rest, prev = f.ang, spd = f.on ? FLIP_UP_SPEED : FLIP_DOWN_SPEED, delta = target - f.ang;
    f.ang += Math.sign(delta) * Math.min(Math.abs(delta), spd * dt);
    f.av = (f.ang - prev) / dt;
  }

  // ---------- sensors ----------
  function checkSaucer(b) {
    if (b.held || b.cd > 0 || b.ramp !== null) return;
    if (Math.hypot(b.x - SAUCER.x, b.y - SAUCER.y) > SAUCER.r - 1 || Math.hypot(b.vx, b.vy) > 420) return;
    Object.assign(b, { x: SAUCER.x, y: SAUCER.y, vx: 0, vy: 0, held: SAUCER_HOLD_S });
    hit(500, 100); progress('saucer');
    if (st.multiball && st.jackpotLit) {
      st.jackpotLit = false;
      const pts = 5000 * st.section; addScore(pts);
      toast('超级大奖 +' + pts, '#ffc94a'); fx.shake = 3;
      emit({ type: 'jackpot', x: SAUCER.x, y: SAUCER.y - 10 }); return;
    }
    if (st.multiball) { toast('打倒落靶重新点亮大奖', '#ffc94a'); return; }
    st.locks++;
    emit({ type: 'saucer', x: SAUCER.x, y: SAUCER.y - 10 });
    if (st.locks < LOCKS_FOR_MB) { toast(`锁球 ${st.locks}/${LOCKS_FOR_MB}`, '#3fe0ff'); return; }
    st.locks = 0; st.multiball = true; st.jackpotLit = true; st.autoLaunch += 2; st.saveT = MB_SAVE_S;
    toast('多球！', '#ff4fd8'); emit({ type: 'multiball', x: CENTER_X, y: 200 });
  }
  function eject(b) {
    b.vx = (Math.random() < 0.5 ? -1 : 1) * (110 + Math.random() * 70); b.vy = -310; b.cd = 0.8;
    emit({ type: 'eject', x: b.x, y: b.y });
  }
  function checkLanes(b) {
    lanes.forEach((l, i) => {
      if (l.cd > 0 || Math.abs(b.x - l.x) >= 9 || Math.abs(b.y - 40) >= 6) return;
      l.cd = 0.6; l.lit = true; hit(50, 20);
      emit({ type: 'lane', x: l.x, y: 30 });
      if (st.skillT > 0) {
        if (i === st.skillLane) {
          const pts = 2000 * st.section; addScore(pts);
          toast('技巧射击 +' + pts, '#7dff9a'); emit({ type: 'skill', x: l.x, y: 40 });
        }
        st.skillT = 0;
      }
      if (!lanes.every(x => x.lit)) return;
      if (st.mult < MAX_MULT) { st.mult++; addScore(500); toast(`奖励倍数 ×${st.mult}`, '#ffc94a'); }
      else { addScore(2000 * st.section); toast(`通道全亮 +${2000 * st.section}`, '#ffc94a'); }
      progress('lanes');
      setTimeout(() => lanes.forEach(x => { x.lit = false; }), 600);
    });
  }
  function checkSpinner(b, prevY) {
    if (b.x < SPINNER.x1 || b.x > SPINNER.x2) return;
    if ((prevY - SPINNER.y) * (b.y - SPINNER.y) > 0) return;
    const spins = Math.min(8, Math.round(Math.abs(b.vy) / 90) + 1);
    fx.spinV = Math.sign(b.vy || 1) * spins * 6;
    hit(10 * spins, 5 * spins); bumpEnergy(0.04);
    progress('spin', spins);
    emit({ type: 'spinner', spins, x: 22, y: SPINNER.y });
  }

  function checkRamp(b, prevY) {
    if (b.vy > RAMP_MIN_VY) return;
    const ri = RAMPS.findIndex(r => b.x >= r.mouth.x1 && b.x <= r.mouth.x2 && prevY > r.mouth.y && b.y <= r.mouth.y);
    if (ri < 0) return;
    b.ramp = 0; b.rampI = ri; b.vx = 0; b.vy = 0;
    st.rampChain = st.rampChainT > 0 ? st.rampChain + 1 : 1; st.rampChainT = 4;
    const pts = 1000 * st.section * st.rampChain;
    hit(pts, 200); bumpEnergy(0.15); progress('ramp');
    toast(st.rampChain > 1 ? `坡道连击 ×${st.rampChain} +${pts}` : '坡道 +' + pts, '#9fe9ff');
    emit({ type: 'ramp', x: b.x, y: b.y });
  }
  function rampPoint(r, t) {
    const d = Math.min(r.total, t * r.total);
    let i = 1;
    while (i < r.len.length - 1 && r.len[i] < d) i++;
    const f = (d - r.len[i - 1]) / Math.max(1e-6, r.len[i] - r.len[i - 1]);
    const [x1, y1] = r.pts[i - 1], [x2, y2] = r.pts[i];
    return [x1 + (x2 - x1) * f, y1 + (y2 - y1) * f];
  }
  function rideRamp(b, dt) {
    const r = RAMPS[b.rampI];
    b.ramp += dt / RAMP_S;
    if (b.ramp < 1) { [b.x, b.y] = rampPoint(r, b.ramp); return; }
    b.ramp = null; [b.x, b.y] = r.pts[r.pts.length - 1]; b.vx = r.exitVx; b.vy = 80;
  }
  function checkLoop(b, dt) {
    b.loopT = Math.max(0, b.loopT - dt);
    const z = LOOP_ZONES.findIndex(q => b.x >= q.x1 && b.x <= q.x2 && b.y >= q.y1 && b.y <= q.y2);
    if (z < 0 || z === b.loopZ) return;
    if (b.loopZ === 1 - z && b.loopT > 0) {
      const pts = 1500 * st.section; hit(pts, 200); bumpEnergy(0.12); progress('loop');
      toast(st.kickback ? '环道 +' + pts : `环道 +${pts}，回弹已点亮`, '#9fe9ff');
      st.kickback = true;
      emit({ type: 'loop', x: b.x, y: b.y + 10 });
      b.loopZ = -1; b.loopT = 0; return;
    }
    b.loopZ = z; b.loopT = LOOP_WINDOW_S;
  }
  function checkStars(b) {
    stars.forEach(sr => {
      if (sr.cd > 0 || sr.lit || Math.hypot(b.x - sr.x, b.y - sr.y) > 6 || Math.hypot(b.vx, b.vy) < STAR_MIN_SPEED) return;
      sr.cd = 0.5; sr.lit = true; hit(100, 20);
      emit({ type: 'star', x: sr.x, y: sr.y - 8 });
      if (!stars.every(x => x.lit)) return;
      const pts = 2500 * st.section; addScore(pts);
      toast('四星连珠 +' + pts, '#ffe08a'); progress('stars');
      emit({ type: 'stars', x: 113, y: 200 });
      setTimeout(() => stars.forEach(x => { x.lit = false; }), 800);
    });
  }
  function checkKickback(b) {
    if (!st.kickback || b.x > OUTLANE_X || b.y < KICK_Y || b.vy < 0) return;
    st.kickback = false; b.vy = KICK_VY; b.vx = 15; fx.shake = 2;
    toast('回弹！绕环道重新点亮', '#ff9a5a');
    emit({ type: 'kickback', x: 14, y: KICK_Y });
  }

  // ---------- ball lifecycle ----------
  const onPlunger = b => b.x > LANE_X && b.y > PLUNGER_Y - 16 && Math.abs(b.vy) < 5;
  const plungerBall = () => balls.find(onPlunger);
  const laneBusy = () => balls.some(b => b.x > LANE_X && b.y > 200);
  function spawnPlunger() { balls.push(newBall(225, PLUNGER_Y - R)); }

  function launch(auto = false) {
    const b = plungerBall();
    const c = auto ? 0.7 + Math.random() * 0.2 : st.charge;
    st.charge = 0;
    if (!b) return;
    b.vy = -(380 + 380 * c); b.y -= 2;
    if (!auto) {
      if (!st.multiball) { st.saveT = BALL_SAVE_S; st.skillT = 3; }
    }
    emit({ type: 'launch', x: 225, y: 290 });
  }
  function drainBall(b) {
    balls.splice(balls.indexOf(b), 1);
    if (balls.length > 0 || st.autoLaunch > 0) { if (balls.length <= 1 && !st.autoLaunch) st.multiball = false; return; }
    st.multiball = false;
    if (st.saveT > 0 && !st.tilted) {
      toast('保球！', '#7dff9a'); emit({ type: 'save', x: CENTER_X, y: 290 });
      st.autoLaunch = 1; return;
    }
    endOfBall();
  }
  function endOfBall() {
    const bonus = st.tilted ? 0 : st.bonus * st.mult;
    if (bonus) { addScore(bonus); toast(`奖励 ${st.bonus}×${st.mult} = ${bonus}`, '#ffc94a'); }
    emit({ type: 'drain', x: CENTER_X, y: 290, last: st.ballsLeft <= 1 });
    st.ballsLeft--;
    Object.assign(st, { mult: 1, bonus: 0, tilted: false, tilt: 0, superT: 0, energy: 0, combo: 0, saveT: 0 });
    lanes.forEach(l => { l.lit = false; });
    if (st.ballsLeft <= 0) { gameOver(); return; }
    spawnPlunger();
  }
  function gameOver() {
    st.over = true;
    Music.endSong();
    if (st.score > st.hi) { st.hi = st.score; saveHi(st.hi); }
  }
  function newGame() {
    Object.assign(st, freshState(), { started: true });
    balls.length = 0; fx.toasts.length = 0;
    lanes.forEach(l => { l.lit = false; });
    drops.forEach(d => { d.down = false; });
    stands.forEach(s => { s.lit = false; s.hits = 0; });
    stars.forEach(x => { x.lit = false; });
    Music.resetSong();
    st.mission = MISSIONS[Math.floor(Math.random() * MISSIONS.length)];
    spawnPlunger();
  }

  // ---------- controls ----------
  function setFlip(i, on) {
    const f = flips[i];
    const want = on && !st.tilted;
    if (want && !f.on) {
      // lane change: flippers rotate the lit top lanes
      const lit = lanes.map(l => l.lit);
      const rot = i === 0 ? lit.slice(1).concat(lit[0]) : [lit[2]].concat(lit.slice(0, 2));
      if (!lanes.every(l => l.lit)) lanes.forEach((l, k) => { l.lit = rot[k]; });
    }
    if (want && !f.on && st.started && !st.over && performance.now() / 1000 - (f.soundT || 0) > FLIP_SOUND_GAP_S) {
      f.soundT = performance.now() / 1000;
      emit({ type: 'flipPress', side: i, x: f.px + f.d * 22, y: f.py - 10, now: true });
    }
    f.on = want;
  }
  function nudge() {
    if (st.tilted || !st.started || st.over) return;
    balls.forEach(b => { if (!b.held && b.x < LANE_X) { b.vx += (Math.random() < 0.5 ? -1 : 1) * 70; b.vy -= 90; } });
    st.tilt += 1; fx.shake = 2.5; emit({ type: 'nudge' });
    if (st.tilt >= TILT_LIMIT) {
      st.tilted = true; flips.forEach(f => { f.on = false; });
      toast('倾斜！本球挡板失灵', '#ff5a5a'); emit({ type: 'tilt' });
    } else if (st.tilt >= TILT_WARN) toast('警告', '#ff9a5a');
  }

  // ---------- step ----------
  function stepBall(b, h) {
    if (b.held || b.ramp !== null) return;
    b.vy += G * h;
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > MAXV) { b.vx *= MAXV / sp; b.vy *= MAXV / sp; }
    b.x += b.vx * h; b.y += b.vy * h;
    segs.forEach(sg => hitSeg(b, sg));
    bumpers.forEach(bm => hitBumper(b, bm));
    flips.forEach(f => hitFlip(b, f));
    const py = PLUNGER_Y + (onPlunger(b) ? st.charge * 8 : 0);
    if (b.x > LANE_X && b.y > py - R) { b.y = py - R; if (b.vy > 0) b.vy = 0; b.vx = 0; }
    checkSaucer(b);
  }
  function tensionTarget() {
    const live = balls.filter(b => !b.held && b.ramp === null && b.x < LANE_X);
    let t = 0;
    live.forEach(b => {
      const depth = Math.max(0, Math.min(1, (b.y - DANGER_Y) / DANGER_SPAN));
      const falling = b.vy > 0 ? 1 : 0.4, speed = Math.min(1, Math.hypot(b.vx, b.vy) / MAXV);
      t = Math.max(t, depth * falling * 0.9 + speed * 0.1);
    });
    if (st.multiball) t += 0.2;
    if (st.ballsLeft === 1) t += 0.12;
    t += 0.12 * st.tilt;
    if (st.saveT > 0) t -= 0.15;
    if (st.tilted) t = 0;
    return Math.max(0, Math.min(1, t));
  }
  function updateTension(dt) {
    const target = tensionTarget(), rate = target > st.tension ? TENSION_RISE : TENSION_FALL;
    st.tension += (target - st.tension) * Math.min(1, rate * dt);
    if (st.tension > RELIEF_FROM) st.danger = true;
    if (st.tension < 0.15) st.danger = false;
  }
  function timers(dt) {
    updateTension(dt);
    st.comboT = Math.max(0, st.comboT - dt); if (!st.comboT) st.combo = 0;
    st.saveT = Math.max(0, st.saveT - dt);
    st.superT = Math.max(0, st.superT - dt);
    st.skillT = Math.max(0, st.skillT - dt);
    st.tilt = Math.max(0, st.tilt - dt / TILT_DECAY_S);
    st.energy *= Math.pow(0.6, dt);
    if (st.missionWait > 0) { st.missionWait -= dt; if (st.missionWait <= 0) nextMission(); }
    lanes.forEach(l => { l.cd -= dt; });
    stars.forEach(x => { x.cd -= dt; });
    st.rampChainT = Math.max(0, st.rampChainT - dt);
    mover.phase += dt * MOVER.speed; mover.cd = Math.max(0, mover.cd - dt); mover.flash = Math.max(0, mover.flash - dt * 3);
    const mx = MOVER.cx + MOVER.amp * Math.sin(mover.phase);
    mover.x1 = mx - MOVER.half; mover.x2 = mx + MOVER.half;
    stands.forEach(s => { s.flash = Math.max(0, s.flash - dt * 4); });
    if (plungerBall() && !st.multiball && st.skillT === 0) {
      st.skillBlinkT += dt;
      if (st.skillBlinkT > 0.45) { st.skillBlinkT = 0; st.skillLane = (st.skillLane + 1) % 3; }
    }
    if (st.autoLaunch > 0) {
      st.autoLaunchT += dt;
      if (!laneBusy() && st.autoLaunchT > 0.3) { spawnPlunger(); st.autoLaunchT = 0; }
      else if (plungerBall() && st.autoLaunchT > 0.5) { launch(true); st.autoLaunch--; st.autoLaunchT = 0; }
    }
  }
  function update(dt) {
    if (!st.started || st.over || st.paused) return;
    if (st.charging) st.charge = Math.min(1, st.charge + dt / 1.1);
    const prevY = balls.map(b => b.y);
    const h = dt / SUB;
    for (let k = 0; k < SUB; k++) {
      flips.forEach(f => updateFlip(f, h));
      balls.forEach(b => stepBall(b, h));
      hitBalls();
    }
    balls.slice().forEach((b, i) => {
      if (b.held) { b.held = Math.max(0, b.held - dt); if (!b.held) eject(b); return; }
      if (b.ramp !== null) { rideRamp(b, dt); b.trail.push({ x: b.x, y: b.y }); if (b.trail.length > 7) b.trail.shift(); return; }
      b.cd = Math.max(0, b.cd - dt);
      checkLanes(b);
      checkSpinner(b, prevY[i]);
      checkRamp(b, prevY[i]);
      checkLoop(b, dt);
      checkStars(b);
      checkKickback(b);
      const sp = Math.hypot(b.vx, b.vy);
      b.still = sp < 8 && !onPlunger(b) ? b.still + dt : 0;
      if (b.still > STILL_S) { b.vy = -200; b.vx = (Math.random() < 0.5 ? -1 : 1) * (80 + Math.random() * 60); b.still = 0; }
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 7 || sp < 250) b.trail.shift();
      if (sp < 250 && b.trail.length) b.trail.shift();
      if (b.y > H + 12) drainBall(b);
    });
    timers(dt);
  }

  // ---------- music hooks ----------
  function lead() { return balls.filter(b => b.x < LANE_X).sort((a, b) => b.y - a.y)[0]; }
  Music.setHooks({
    features: () => {
      const b = lead();
      if (!b) return { height: 0, speed: 0, energy: st.energy || 0, tension: st.tension || 0 };
      return { height: 1 - b.y / H, speed: Math.min(1, Math.hypot(b.vx, b.vy) / 700), energy: st.energy, tension: st.tension };
    },
    groove: () => ({
      inPlay: st.started && !st.over && !st.paused && !!lead(),
      level: Math.min(2, st.mult - 1 + (st.multiball ? 1 : 0)),
      energy: st.energy || 0, superMode: st.superT > 0, tilt: st.tilted, tension: st.tension || 0
    }),
    label: (x, y, txt, t, c) => fx.labels.push({ x, y, txt, t0: t, c }),
    toast: (txt, color) => toast(txt, color)
  });

  Object.assign(st, freshState());
  spawnPlunger();

  return {
    W, H, R, FR, LANE_X, PLUNGER_Y, CENTER_X, SAUCER, SPINNER, LOCKS_FOR_MB,
    RAMPS, OUTLANE_X, KICK_Y, MOVER,
    segs, bumpers, lanes, stars, mover, flips, balls, st, fx,
    flipTip, onPlunger, plungerBall, update, launch, newGame, setFlip, nudge
  };
})();
