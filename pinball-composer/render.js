// Table rendering in a 90s pre-rendered pinball style with original music-themed art:
// a static playfield layer (painted art, chrome rails, ramp) is drawn once, moving parts are
// drawn on top every frame, then the whole table is projected onto the screen with a tilt
// so the far end is narrower, like a real cabinet seen from the player's position.
const Render = (() => {
  const { W, H, R, FR, LANE_X, PLUNGER_Y, SAUCER, SPINNER, LOCKS_FOR_MB, RAMPS, KICK_Y, segs, bumpers, lanes, stars, mover, flips, balls, st, fx } = Game;
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SC = 3, TOP_K = 0.8, STRIP = 2;
  const TAU = Math.PI * 2;

  const mk = () => {
    const c = document.createElement('canvas');
    c.width = W * SC; c.height = H * SC;
    const x = c.getContext('2d'); x.scale(SC, SC);
    return [c, x];
  };
  const [base, bg] = mk();
  const [layer, g] = mk();
  const cv = document.getElementById('table'), out = cv.getContext('2d');
  cv.width = W * SC; cv.height = H * SC;

  // ---------- perspective lookup: screen row -> table row and width ----------
  const tilt = (() => {
    const a = 1 / TOP_K - 1, z = u => 1 + a * (1 - u), N = 1000, cum = [0];
    for (let i = 1; i <= N; i++) cum[i] = cum[i - 1] + 1 / N / z((i - 0.5) / N);
    const total = cum[N], rows = [];
    let i = 0;
    const uAt = target => { while (i < N - 1 && cum[i + 1] < target) i++; return (i + (target - cum[i]) / (cum[i + 1] - cum[i])) / N; };
    for (let j = 0; j < cv.height; j += STRIP) {
      const u0 = uAt(j / cv.height * total), u1 = uAt(Math.min(cv.height, j + STRIP) / cv.height * total);
      rows.push({ j, s0: u0 * layer.height, s1: Math.max(u0 * layer.height + 1, u1 * layer.height), wf: 1 / z((u0 + u1) / 2) });
    }
    return rows;
  })();

  // ---------- drawing helpers ----------
  const line = (c, x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
  const disc = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
  const blink = (rate = 6) => Math.floor(performance.now() / 1000 * rate) % 2 === 0;
  function chrome(c, x1, y1, x2, y2, w = 1.6) {
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = w + 1.2; line(c, x1 + 0.8, y1 + 1.2, x2 + 0.8, y2 + 1.2);
    c.strokeStyle = '#1c2230'; c.lineWidth = w + 1; line(c, x1, y1, x2, y2);
    c.strokeStyle = '#9aa6bb'; c.lineWidth = w; line(c, x1, y1, x2, y2);
    c.strokeStyle = '#f1f5fc'; c.lineWidth = w * 0.35; line(c, x1 - 0.3, y1 - 0.3, x2 - 0.3, y2 - 0.3);
  }
  function insert(c, x, y, r, rgb, lit) {
    const gr = c.createRadialGradient(x - r * 0.3, y - r * 0.3, 0.2, x, y, r);
    if (lit) { gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.35, `rgb(${rgb})`); gr.addColorStop(1, `rgba(${rgb},0.5)`); }
    else { gr.addColorStop(0, `rgba(${rgb},0.45)`); gr.addColorStop(1, `rgba(${rgb},0.12)`); }
    c.fillStyle = gr; disc(c, x, y, r);
    c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 0.5; c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke();
    if (lit) { c.fillStyle = `rgba(${rgb},0.18)`; disc(c, x, y, r * 2.2); }
  }
  function arrow(c, x, y, ang, size, rgb, lit) {
    c.save(); c.translate(x, y); c.rotate(ang);
    c.beginPath(); c.moveTo(0, -size); c.lineTo(size * 0.7, size * 0.4); c.lineTo(0, size * 0.1); c.lineTo(-size * 0.7, size * 0.4); c.closePath();
    c.fillStyle = lit ? `rgb(${rgb})` : `rgba(${rgb},0.22)`; c.fill();
    if (lit) { c.strokeStyle = '#fff'; c.lineWidth = 0.6; c.stroke(); }
    c.restore();
  }
  const shadow = (c, x, y, rx, ry, a = 0.4) => { c.fillStyle = `rgba(0,0,0,${a})`; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.fill(); };

  // ---------- static playfield layer ----------
  function playfieldPath(c) {
    c.beginPath(); c.moveTo(8, 330);
    for (let i = 0; i <= 40; i++) { const a = Math.PI + i / 40 * Math.PI; c.lineTo(120 + 112 * Math.cos(a), 62 + 52 * Math.sin(a)); }
    c.lineTo(232, 330); c.closePath();
  }
  function paintArt(c) {
    // cabinet wood outside the playfield
    const wood = c.createLinearGradient(0, 0, W, 0);
    wood.addColorStop(0, '#2a1608'); wood.addColorStop(0.5, '#3d2210'); wood.addColorStop(1, '#2a1608');
    c.fillStyle = wood; c.fillRect(0, 0, W, H);
    c.save(); playfieldPath(c); c.clip();
    const pf = c.createLinearGradient(0, 0, 0, H);
    pf.addColorStop(0, '#1b1650'); pf.addColorStop(0.45, '#0f3a68'); pf.addColorStop(1, '#0a1a3a');
    c.fillStyle = pf; c.fillRect(0, 0, W, H);
    paintWoodGrain(c, 0, 0, W, H, 0.035);
    // sunburst behind the bumpers
    c.strokeStyle = 'rgba(255,214,120,0.07)'; c.lineWidth = 3;
    for (let k = 0; k < 24; k++) { const a = k / 24 * TAU; line(c, 113, 125, 113 + 160 * Math.cos(a), 125 + 160 * Math.sin(a)); }
    // vinyl record around the saucer
    c.fillStyle = '#05060c'; disc(c, SAUCER.x, SAUCER.y, 30);
    c.strokeStyle = 'rgba(255,255,255,0.07)'; c.lineWidth = 0.5;
    for (let r = 13; r < 30; r += 1.5) { c.beginPath(); c.arc(SAUCER.x, SAUCER.y, r, 0, TAU); c.stroke(); }
    const sheen = c.createLinearGradient(SAUCER.x - 30, SAUCER.y - 30, SAUCER.x + 30, SAUCER.y + 30);
    sheen.addColorStop(0.35, 'rgba(255,255,255,0)'); sheen.addColorStop(0.5, 'rgba(255,255,255,0.12)'); sheen.addColorStop(0.65, 'rgba(255,255,255,0)');
    c.fillStyle = sheen; disc(c, SAUCER.x, SAUCER.y, 30);
    c.fillStyle = '#e8a33a'; disc(c, SAUCER.x, SAUCER.y, 12);
    c.fillStyle = '#c4452f'; disc(c, SAUCER.x, SAUCER.y, 8.5);
    // a curved musical staff across the middle, with painted notes
    c.strokeStyle = 'rgba(230,240,255,0.16)'; c.lineWidth = 0.6;
    for (let k = 0; k < 5; k++) { c.beginPath(); c.moveTo(24, 168 + k * 4); c.quadraticCurveTo(113, 150 + k * 4, 202, 168 + k * 4); c.stroke(); }
    c.fillStyle = 'rgba(230,240,255,0.2)';
    [[44, 170], [70, 162], [158, 160], [184, 168]].forEach(([x, y]) => {
      c.beginPath(); c.ellipse(x, y, 2.2, 1.6, -0.4, 0, TAU); c.fill(); c.fillRect(x + 1.6, y - 9, 0.7, 9);
    });
    // speckled texture
    for (let k = 0; k < 1400; k++) { c.fillStyle = `rgba(255,255,255,${Math.random() * 0.05})`; c.fillRect(Math.random() * W, Math.random() * H, 0.6, 0.6); }
    // apron
    const ap = c.createLinearGradient(0, 312, 0, 320);
    ap.addColorStop(0, '#2a2f3e'); ap.addColorStop(1, '#0c0f18');
    c.fillStyle = ap; c.fillRect(8, 313, LANE_X - 8, 10);
    c.restore();
    // static arrows (lit versions are drawn per frame)
    RAMPS.forEach(r => arrow(c, (r.mouth.x1 + r.mouth.x2) / 2, r.mouth.y + 14, 0, 6, '80,200,255', false));
    arrow(c, 19, 112, 0, 5, '255,190,80', false);
    arrow(c, 206, 112, 0, 5, '255,190,80', false);
  }
  function paintRails(c) {
    segs.forEach(sg => {
      if (sg.kind === 'wall') chrome(c, sg.x1, sg.y1, sg.x2, sg.y2);
      if (sg.kind === 'post') {
        shadow(c, sg.x1 + 1, sg.y2 + 1.5, 2.6, 2);
        const gr = c.createRadialGradient(sg.x1 - 0.7, sg.y1 - 0.5, 0.2, sg.x1, sg.y1 + 1, 2.6);
        gr.addColorStop(0, '#fff'); gr.addColorStop(1, '#5a6478'); c.fillStyle = gr; disc(c, sg.x1, sg.y1 + 1, 2.4);
      }
    });
    // plunger lane chrome tube
    c.strokeStyle = 'rgba(255,255,255,0.06)'; c.lineWidth = 10; line(c, 225, 120, 225, 316);
  }
  // parallel copy of a polyline, d px to its left (negative: right)
  function offsetLine(pts, d) {
    return pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      return [p[0] - dy / l * d, p[1] + dx / l * d];
    });
  }
  const strokePts = (c, pts, ox = 0, oy = 0) => { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x + ox, y + oy) : c.moveTo(x + ox, y + oy))); c.stroke(); };
  const RAMP_HALF = 5;
  function paintRamp(c, r) {
    c.save(); c.lineCap = 'round'; c.lineJoin = 'round';
    c.strokeStyle = 'rgba(0,0,0,0.3)'; c.lineWidth = RAMP_HALF * 2 + 2; strokePts(c, r.pts, 3, 5);
    c.strokeStyle = 'rgba(90,170,255,0.28)'; c.lineWidth = RAMP_HALF * 2; strokePts(c, r.pts);
    c.strokeStyle = 'rgba(255,255,255,0.14)'; c.lineWidth = 1.6; strokePts(c, offsetLine(r.pts, -1.5));
    [RAMP_HALF, -RAMP_HALF].forEach(d => {
      const rail = offsetLine(r.pts, d);
      c.strokeStyle = '#1c2230'; c.lineWidth = 1.5; strokePts(c, rail);
      c.strokeStyle = '#e4eaf4'; c.lineWidth = 0.7; strokePts(c, rail);
      [0.3, 0.6, 0.9].forEach(t => {
        const [x, y] = rail[Math.floor(t * (rail.length - 1))];
        c.fillStyle = '#c6cede'; disc(c, x, y, 0.9);
      });
    });
    const m = r.mouth;
    c.fillStyle = 'rgba(180,225,255,0.35)';
    c.beginPath(); c.moveTo(m.x1 + 4, m.y); c.lineTo(m.x2 - 4, m.y); c.lineTo(m.x2 - 9, m.y - 8); c.lineTo(m.x1 + 9, m.y - 8); c.closePath(); c.fill();
    chrome(c, m.x1 + 3, m.y, m.x2 - 3, m.y, 1.3);
    c.restore();
  }
  function paintSlingBases(c) {
    [[[30, 200], [30, 244], [50, 252]], [[196, 200], [196, 244], [176, 252]]].forEach(tri => {
      c.fillStyle = 'rgba(0,0,0,0.4)'; c.beginPath(); tri.forEach(([x, y], i) => (i ? c.lineTo(x + 2, y + 3) : c.moveTo(x + 2, y + 3))); c.closePath(); c.fill();
      const gr = c.createLinearGradient(tri[0][0], tri[0][1], tri[2][0], tri[2][1]);
      gr.addColorStop(0, '#f4f6fb'); gr.addColorStop(1, '#a9b3c6');
      c.fillStyle = gr; c.beginPath(); tri.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fill();
      c.fillStyle = 'rgba(232,163,58,0.85)'; c.beginPath(); tri.forEach(([x, y], i) => { const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3, cy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3; const px = cx + (x - cx) * 0.5, py = cy + (y - cy) * 0.5; (i ? c.lineTo(px, py) : c.moveTo(px, py)); }); c.closePath(); c.fill();
    });
  }
  // ---------- realism: wood under the paint, lamp light, plastics, rubbers, vignette ----------
  const SLING_TRIS = [[[30, 200], [30, 244], [50, 252]], [[196, 200], [196, 244], [176, 252]]];
  function paintWoodGrain(c, x0, y0, w, h, alpha) {
    for (let k = 0; k < 90; k++) {
      const x = x0 + Math.random() * w, wob = 1 + Math.random() * 2;
      c.strokeStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,220,170'},${alpha * (0.4 + Math.random())})`;
      c.lineWidth = 0.3 + Math.random() * 0.8;
      c.beginPath(); c.moveTo(x, y0);
      for (let y = y0; y <= y0 + h; y += 8) c.lineTo(x + Math.sin(y / (20 + k % 9) + k) * wob, y);
      c.stroke();
    }
  }
  function paintLamps(c) {
    c.save(); playfieldPath(c); c.clip();
    c.globalCompositeOperation = 'lighter';
    [[40, 236, 34, '255,170,90'], [186, 236, 34, '255,170,90'], [113, 44, 40, '255,200,120'], [24, 120, 26, '255,150,80'], [202, 120, 26, '255,150,80'], [113, 296, 30, '255,190,120']].forEach(([x, y, r, rgb]) => {
      const gr = c.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(${rgb},0.22)`); gr.addColorStop(1, `rgba(${rgb},0)`);
      c.fillStyle = gr; c.fillRect(x - r, y - r, r * 2, r * 2);
    });
    c.globalCompositeOperation = 'source-over';
    const vg = c.createRadialGradient(113, 175, 60, 113, 175, 230);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.5)');
    c.fillStyle = vg; c.fillRect(0, 0, W, H);
    c.restore();
  }
  function screw(c, x, y) {
    const gr = c.createRadialGradient(x - 0.4, y - 0.4, 0.1, x, y, 1.3);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#6a7286');
    c.fillStyle = gr; disc(c, x, y, 1.2);
    c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 0.35; line(c, x - 0.8, y - 0.3, x + 0.8, y + 0.3);
  }
  function paintPlastics(c) {
    SLING_TRIS.forEach((tri, side) => {
      const cx = tri.reduce((a, p) => a + p[0], 0) / 3, cy = tri.reduce((a, p) => a + p[1], 0) / 3;
      const big = tri.map(([x, y]) => [cx + (x - cx) * 1.25 + (side ? 2 : -2), cy + (y - cy) * 1.25 - 3]);
      c.fillStyle = 'rgba(0,0,0,0.35)'; c.beginPath(); big.forEach(([x, y], i) => (i ? c.lineTo(x + 2.5, y + 4) : c.moveTo(x + 2.5, y + 4))); c.closePath(); c.fill();
      const gr = c.createLinearGradient(big[0][0], big[0][1], big[2][0], big[2][1]);
      gr.addColorStop(0, 'rgba(255,120,60,0.55)'); gr.addColorStop(1, 'rgba(200,40,60,0.45)');
      c.fillStyle = gr; c.beginPath(); big.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fill();
      c.strokeStyle = 'rgba(255,230,200,0.5)'; c.lineWidth = 0.5; c.stroke();
      big.forEach(([x, y]) => screw(c, cx + (x - cx) * 0.8, cy + (y - cy) * 0.8));
    });
  }
  function paintRubberPosts(c) {
    SLING_TRIS.flat().concat([[19, 234]]).forEach(([x, y]) => {
      c.fillStyle = 'rgba(0,0,0,0.4)'; disc(c, x + 1, y + 1.5, 2.8);
      c.fillStyle = '#121214'; disc(c, x, y, 2.6);
      c.fillStyle = '#3a3a40'; disc(c, x - 0.5, y - 0.5, 1.2);
      c.fillStyle = '#c6cede'; disc(c, x, y, 0.8);
    });
  }
  paintArt(bg); paintSlingBases(bg); paintLamps(bg); paintRails(bg); RAMPS.forEach(r => paintRamp(bg, r)); paintPlastics(bg); paintRubberPosts(bg);

  // ---------- cabinet wood and glass, painted once at screen resolution ----------
  const screen = () => { const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height; return [c, c.getContext('2d')]; };
  const [woodC, wc] = screen(), [glassC, gc] = screen();
  (() => {
    const wood = wc.createLinearGradient(0, 0, cv.width, 0);
    wood.addColorStop(0, '#1e0f05'); wood.addColorStop(0.08, '#4a2a12'); wood.addColorStop(0.5, '#3a200c'); wood.addColorStop(0.92, '#4a2a12'); wood.addColorStop(1, '#1e0f05');
    wc.fillStyle = wood; wc.fillRect(0, 0, cv.width, cv.height);
    wc.save(); wc.scale(SC, SC); paintWoodGrain(wc, 0, 0, W, H, 0.12); wc.restore();
    const streak = gc.createLinearGradient(0, 0, cv.width, cv.height);
    streak.addColorStop(0, 'rgba(255,255,255,0.10)'); streak.addColorStop(0.18, 'rgba(255,255,255,0.02)');
    streak.addColorStop(0.55, 'rgba(255,255,255,0)'); streak.addColorStop(0.62, 'rgba(255,255,255,0.05)'); streak.addColorStop(0.66, 'rgba(255,255,255,0)');
    gc.fillStyle = streak; gc.fillRect(0, 0, cv.width, cv.height);
    for (let k = 0; k < 260; k++) { gc.fillStyle = `rgba(255,255,255,${Math.random() * 0.12})`; gc.fillRect(Math.random() * cv.width, Math.random() * cv.height, 1 + Math.random() * 1.5, 1 + Math.random() * 1.5); }
  })();

  // ---------- moving parts ----------
  function drawInserts() {
    lanes.forEach((l, i) => {
      const skill = ((Game.plungerBall() && !st.multiball) || st.skillT > 0) && i === st.skillLane;
      insert(g, l.x, 40, 3, skill && !l.lit ? '120,255,150' : '255,190,80', l.lit || (skill && blink()));
    });
    stars.forEach(sr => {
      g.save(); g.translate(sr.x, sr.y);
      g.beginPath();
      for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, r = k % 2 ? 2 : 4.6; g.lineTo(r * Math.cos(a), r * Math.sin(a)); }
      g.closePath();
      g.fillStyle = sr.lit ? '#ffe08a' : 'rgba(255,224,138,0.18)'; g.fill();
      if (sr.lit) { g.strokeStyle = '#fff'; g.lineWidth = 0.5; g.stroke(); }
      g.restore();
    });
    for (let i = 0; i < LOCKS_FOR_MB; i++) insert(g, SAUCER.x - 6 + i * 12, SAUCER.y + 17, 2.4, '80,200,255', i < st.locks);
    const unlocked = Music.count(Music.s.loop, x => !x.locked) > 0;
    RAMPS.forEach(r => arrow(g, (r.mouth.x1 + r.mouth.x2) / 2, r.mouth.y + 14, 0, 6, '80,200,255', unlocked && blink(3)));
    const loopLit = blink(1.5);
    arrow(g, 19, 112, 0, 5, '255,190,80', loopLit); arrow(g, 206, 112, 0, 5, '255,190,80', !loopLit);
    insert(g, 13.5, KICK_Y + 1, 2.6, '255,120,70', st.kickback && blink(3));
    if (st.saveT > 0) insert(g, 113, 317, 2, '120,255,150', st.saveT > 3 || blink(8));
  }
  function drawTargets() {
    segs.forEach(sg => {
      if (sg.kind === 'drop') {
        if (sg.down) { g.fillStyle = '#05070c'; g.fillRect(sg.x1, sg.y1 - 1, sg.x2 - sg.x1, 2); return; }
        g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(sg.x1 + 1.5, sg.y1 - 1, sg.x2 - sg.x1, 5);
        const gr = g.createLinearGradient(0, sg.y1 - 3, 0, sg.y1 + 2);
        gr.addColorStop(0, '#fff3b0'); gr.addColorStop(1, '#d4901c');
        g.fillStyle = gr; g.fillRect(sg.x1, sg.y1 - 3, sg.x2 - sg.x1, 5);
      } else if (sg.kind === 'stand') {
        g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(sg.x1 - 1, sg.y1 + 1.5, 4, sg.y2 - sg.y1);
        g.fillStyle = sg.flash > 0 ? '#ffffff' : sg.lit ? '#ff6a7a' : '#a8243a'; g.fillRect(sg.x1 - 2, sg.y1, 3.5, sg.y2 - sg.y1);
        g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillRect(sg.x1 - 2, sg.y1, 0.8, sg.y2 - sg.y1);
      }
    });
    const dark = mover.cd > 0, my = mover.y1;
    g.strokeStyle = 'rgba(255,224,138,0.15)'; g.lineWidth = 1; line(g, 71, my, 155, my);
    g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(mover.x1 + 1.5, my - 1, mover.x2 - mover.x1, 4.5);
    const mg = g.createLinearGradient(0, my - 2.5, 0, my + 2.5);
    mg.addColorStop(0, mover.flash > 0 ? '#fff' : dark ? '#6a5a30' : '#fff0b8'); mg.addColorStop(1, dark ? '#3a3018' : '#c8902a');
    g.fillStyle = mg; g.fillRect(mover.x1, my - 2.5, mover.x2 - mover.x1, 5);
  }
  function drawSpinner() {
    const cx = (SPINNER.x1 + SPINNER.x2) / 2, half = (SPINNER.x2 - SPINNER.x1) / 2 - 1, k = Math.cos(fx.spinAng);
    chrome(g, cx - half - 1, SPINNER.y - 4, cx - half - 1, SPINNER.y + 2, 0.8);
    chrome(g, cx + half + 1, SPINNER.y - 4, cx + half + 1, SPINNER.y + 2, 0.8);
    const gr = g.createLinearGradient(0, SPINNER.y - 3, 0, SPINNER.y + 3);
    gr.addColorStop(0, '#f2f5fb'); gr.addColorStop(1, '#6b7488');
    g.fillStyle = gr; g.fillRect(cx - half, SPINNER.y - 1.5 * Math.abs(k) - 0.4, half * 2, 3 * Math.abs(k) + 0.8);
  }
  function drawSaucer() {
    const held = balls.some(b => b.held);
    const jack = st.multiball && st.jackpotLit && blink(4);
    g.fillStyle = '#000'; disc(g, SAUCER.x, SAUCER.y, SAUCER.r);
    g.strokeStyle = jack ? '#ffd76a' : held ? '#bff0ff' : '#c6cede'; g.lineWidth = 1.4;
    g.beginPath(); g.arc(SAUCER.x, SAUCER.y, SAUCER.r + 0.8, 0, TAU); g.stroke();
  }
  function drawSlings() {
    segs.forEach(sg => {
      if (sg.kind !== 'sling') return;
      const f = fx.slings[sg.side];
      g.lineCap = 'round';
      g.strokeStyle = f > 0 ? '#ffffff' : '#d9322e'; g.lineWidth = 2.4 + f;
      const bow = f * 2.5 * (sg.side ? -1 : 1);
      g.beginPath(); g.moveTo(sg.x1, sg.y1); g.quadraticCurveTo((sg.x1 + sg.x2) / 2 + bow, (sg.y1 + sg.y2) / 2, sg.x2, sg.y2); g.stroke();
    });
  }
  function drawBumpers() {
    const superMode = st.superT > 0;
    bumpers.forEach(b => {
      shadow(g, b.x + 2.5, b.y + 3.5, b.r + 1.5, b.r);
      g.fillStyle = '#7a1420'; disc(g, b.x, b.y + 1.5, b.r + 1.2);
      const body = g.createRadialGradient(b.x - 3.5, b.y - 4, 1, b.x, b.y, b.r);
      body.addColorStop(0, '#ffffff');
      body.addColorStop(0.45, b.flash > 0 ? '#fff28a' : superMode ? '#ff8ad8' : '#ff5a5a');
      body.addColorStop(1, b.flash > 0 ? '#e0a020' : superMode ? '#9a2a80' : '#8a1622');
      g.fillStyle = body; disc(g, b.x, b.y, b.r);
      const cap = g.createRadialGradient(b.x - 1.5, b.y - 2, 0.5, b.x, b.y, b.r * 0.55);
      cap.addColorStop(0, '#ffffff'); cap.addColorStop(1, b.flash > 0 ? '#ffe070' : '#dfe6f2');
      g.fillStyle = cap; disc(g, b.x, b.y - 0.5, b.r * 0.55);
      if (b.flash > 0) { g.fillStyle = `rgba(255,240,150,${0.35 * b.flash})`; disc(g, b.x, b.y, b.r * 1.8); }
    });
  }
  function flipperShape(c, f, ox = 0, oy = 0) {
    const [tx, ty] = Game.flipTip(f), dx = tx - f.px, dy = ty - f.py, len = Math.hypot(dx, dy);
    const ux = dx / len, uy = dy / len, nx = -uy, ny = ux, r1 = FR + 1.2, r2 = FR - 0.8;
    c.beginPath();
    c.moveTo(f.px + nx * r1 + ox, f.py + ny * r1 + oy);
    c.lineTo(tx + nx * r2 + ox, ty + ny * r2 + oy);
    c.arc(tx + ox, ty + oy, r2, Math.atan2(ny, nx), Math.atan2(-ny, -nx), f.d < 0);
    c.lineTo(f.px - nx * r1 + ox, f.py - ny * r1 + oy);
    c.arc(f.px + ox, f.py + oy, r1, Math.atan2(-ny, -nx), Math.atan2(ny, nx), f.d < 0);
    c.closePath();
  }
  function drawFlippers() {
    flips.forEach(f => {
      g.fillStyle = 'rgba(0,0,0,0.4)'; flipperShape(g, f, 2, 3); g.fill();
      const [tx, ty] = Game.flipTip(f);
      const gr = g.createLinearGradient(f.px, f.py - 4, tx, ty + 4);
      gr.addColorStop(0, st.tilted ? '#777' : '#ffffff'); gr.addColorStop(1, st.tilted ? '#444' : '#b9c2d4');
      g.fillStyle = gr; flipperShape(g, f); g.fill();
      g.strokeStyle = st.tilted ? '#553' : '#d9322e'; g.lineWidth = 1.1; flipperShape(g, f); g.stroke();
      g.fillStyle = '#9aa6bb'; disc(g, f.px, f.py, 1.4);
    });
  }
  function drawPlunger() {
    const py = PLUNGER_Y + (Game.plungerBall() ? st.charge * 8 : 0);
    g.strokeStyle = '#9aa6bb'; g.lineWidth = 0.8; g.beginPath();
    const coils = 7, top = py + 4, bottom = 322;
    for (let k = 0; k <= coils * 2; k++) { const y = top + (bottom - top) * k / (coils * 2); g.lineTo(225 + (k % 2 ? 4 : -4), y); }
    g.stroke();
    const gr = g.createLinearGradient(LANE_X + 2, 0, LANE_X + 12, 0);
    gr.addColorStop(0, '#5a6478'); gr.addColorStop(0.5, '#f1f5fc'); gr.addColorStop(1, '#5a6478');
    g.fillStyle = gr; g.fillRect(LANE_X + 2, py, 10, 4);
  }
  function drawBalls() {
    balls.forEach(b => {
      const lift = b.ramp !== null ? Math.sin(Math.PI * b.ramp) : 0, r = R * (1 + 0.45 * lift);
      shadow(g, b.x + 2 + 4 * lift, b.y + 3 + 6 * lift, R * 1.05, R * 0.8, 0.45 - 0.2 * lift);
      const gr = g.createRadialGradient(b.x - r * 0.4, b.y - r * 0.45, r * 0.1, b.x, b.y, r);
      gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.3, '#dfe5ee'); gr.addColorStop(0.75, '#6d7790'); gr.addColorStop(1, '#232838');
      g.fillStyle = gr; disc(g, b.x, b.y, r);
      g.fillStyle = 'rgba(255,255,255,0.9)'; disc(g, b.x - r * 0.35, b.y - r * 0.4, r * 0.22);
      g.fillStyle = 'rgba(255,200,140,0.5)'; disc(g, b.x + r * 0.35, b.y + r * 0.3, r * 0.12);
      g.strokeStyle = 'rgba(120,200,255,0.4)'; g.lineWidth = 0.6;
      g.beginPath(); g.arc(b.x, b.y, r * 0.72, 0.3 * Math.PI, 0.75 * Math.PI); g.stroke();
    });
  }
  function drawLabels(now) {
    g.textAlign = 'center'; g.font = '700 9px "Chakra Petch", sans-serif'; g.lineJoin = 'round';
    fx.labels = fx.labels.filter(l => now < l.t0 + 0.9);
    fx.labels.forEach(l => {
      const a = now - l.t0; if (a < 0) return;
      g.globalAlpha = 1 - a / 0.9;
      g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 2.5; g.strokeText(l.txt, l.x, l.y - a * 18);
      g.fillStyle = l.c; g.fillText(l.txt, l.x, l.y - a * 18);
    });
    g.globalAlpha = 1;
  }

  // ---------- frame ----------
  function project() {
    out.setTransform(1, 0, 0, 1, 0, 0);
    out.drawImage(woodC, 0, 0);
    const sx = fx.shake > 0.05 && !REDUCED ? (Math.random() - 0.5) * fx.shake * 2 * SC : 0;
    const sy = fx.shake > 0.05 && !REDUCED ? (Math.random() - 0.5) * fx.shake * 2 * SC : 0;
    tilt.forEach(r => {
      const dw = cv.width * r.wf;
      out.drawImage(layer, 0, r.s0, layer.width, r.s1 - r.s0, (cv.width - dw) / 2 + sx, r.j + sy, dw, STRIP);
    });
    out.drawImage(glassC, 0, 0);
    out.setTransform(SC, 0, 0, SC, 0, 0);
  }
  function drawTable(now) {
    g.drawImage(base, 0, 0, W, H);
    drawInserts(); drawTargets(); drawSpinner(); drawSaucer(); drawSlings(); drawBumpers();
    drawFlippers(); drawPlunger(); drawBalls(); drawLabels(now);
    project();
  }
  return { drawTable };
})();
