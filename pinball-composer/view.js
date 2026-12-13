// Minimal UI: score, table fitted to the screen with the note loop along its top, input and the main loop.
{
  const $ = id => document.getElementById(id);
  const MUTE_KEY = 'pinball-composer-muted';
  const { bumpers, st, fx } = Game;
  const pad6 = n => String(n).padStart(6, '0');

  // ---------- fit the table to the screen ----------
  const ASPECT = Game.W / Game.H;
  function fit() {
    const r = $('stage').getBoundingClientRect();
    const h = Math.max(100, Math.min(r.height, r.width / ASPECT)), w = h * ASPECT;
    $('scr').style.width = w + 'px'; $('scr').style.height = h + 'px';
  }
  new ResizeObserver(fit).observe($('stage'));
  fit();

  // ---------- note loop: a thin strip along the top of the table ----------
  const g = $('table').getContext('2d');
  const STRIP = [
    { k: 'mel', y: 3, c: '63,224,255' }, { k: 'harm', y: 6, c: '255,224,138' }, { k: 'bass', y: 9, c: '213,155,255' },
    { k: 'kick', y: 12, c: '213,155,255' }, { k: 'wood', y: 12, c: '255,201,74' }
  ];
  function currentStep() {
    const ms = Music.s, len = 60 / ms.bpm / 4;
    return ((ms.step - Math.round((ms.nextT - Music.now()) / len)) % Music.STEPS + Music.STEPS) % Music.STEPS;
  }
  function drawLoop() {
    const ms = Music.s, N = Music.STEPS, cw = Game.W / N, lp = ms.song ? ms.song.list[ms.song.i].loop : ms.loop;
    g.save(); g.shadowBlur = 0;
    g.fillStyle = 'rgba(2,6,20,0.7)'; g.fillRect(0, 0, Game.W, 14);
    if (Music.started()) { g.fillStyle = 'rgba(255,255,255,0.14)'; g.fillRect(currentStep() * cw, 0, cw, 14); }
    g.fillStyle = 'rgba(80,100,180,0.5)'; g.fillRect(16 * cw, 0, 0.6, 14);
    STRIP.forEach(L => lp[L.k].forEach((x, i) => {
      if (!x) return;
      g.fillStyle = `rgba(${L.c},${x.locked ? 1 : 0.25 + 0.6 * (x.life / Music.LIFE)})`;
      g.fillRect(i * cw + 1, L.y - 1, cw - 2, 2);
    }));
    g.restore();
  }

  // ---------- score and end screen ----------
  let uiT = 0;
  const mmss = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  function updateUI(dt) {
    uiT += dt; if (uiT < 0.1) return; uiT = 0;
    $('hScore').textContent = pad6(st.score);
    const btn = $('bSong');
    btn.hidden = !(st.over || st.paused) || !(st.paused ? Music.hasMusic() : Music.s.sections.length);
    btn.textContent = Music.playing() ? '■ 停止' : '♪ 播放你的曲子';
    $('bResume').hidden = !st.paused;
    if (st.over && $('ov').hidden) { $('ovT').textContent = pad6(st.score); $('ov').hidden = false; }
    $('bRec').classList.toggle('on', Music.recording());
    $('recT').textContent = Music.recording() ? mmss(Music.recSeconds()) : take ? mmss(take.seconds) : '';
    $('bTake').classList.toggle('on', !!(player && !player.paused));
  }
  function toggleSong(e) {
    e.preventDefault(); e.stopPropagation();
    Music.init();
    if (Music.playing()) Music.stopSong(); else Music.playSong(st.paused);
  }

  // ---------- pause: the game freezes, the loop keeps playing and stops fading ----------
  function setPaused(on) {
    if (!st.started || st.over || st.paused === on) return;
    st.paused = on; Music.setPaused(on);
    if (on) {
      flip(0, false); flip(1, false);
      if (st.charging) { st.charging = false; st.charge = 0; Music.chargeEnd(); $('bP').classList.remove('on'); }
      $('ovT').textContent = '❚❚'; $('ov').hidden = false;
    } else { Music.stopSong(); $('ov').hidden = true; }
    $('bPause').textContent = on ? '▶' : '❚❚';
  }

  // ---------- record, play back, export ----------
  let take = null, player = null, downloads = null;
  if (window.claude && claude.use) claude.use('downloads').then(d => { downloads = d; $('bSave').hidden = !(d && take); }).catch(() => {});
  if (!Music.recSupported || !window.MediaRecorder) $('bRec').hidden = true;
  async function toggleRec() {
    Music.init();
    if (Music.recording()) {
      const r = await Music.stopRec();
      if (!r || !r.blob.size) return;
      if (take) URL.revokeObjectURL(take.url);
      take = { ...r, url: URL.createObjectURL(r.blob) };
      if (player) { player.pause(); player = null; }
      $('bTake').hidden = false; $('bSave').hidden = !downloads;
    } else if (!Music.startRec()) $('bRec').hidden = true;
  }
  function toggleTake() {
    if (!take) return;
    if (player && !player.paused) { player.pause(); player.currentTime = 0; return; }
    player = player || new Audio(take.url);
    player.play().catch(() => {});
  }
  async function saveTake() {
    if (!take || !downloads) return;
    const d = new Date(), p2 = n => String(n).padStart(2, '0');
    const name = `弹球作曲-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.${take.ext}`;
    try { await downloads.save({ filename: name, data: take.blob }); } catch (err) { if (err && err.code === 'unavailable') $('bSave').hidden = true; }
  }

  // ---------- input ----------
  function start() {
    Music.init();
    if (!st.started || st.over) Game.newGame();
    $('ov').hidden = true;
  }
  const playing = () => st.started && !st.over;
  function flip(i, on) { Game.setFlip(i, on); $(i ? 'bR' : 'bL').classList.toggle('on', on); }
  function charge(on) {
    if (on && !st.charging) { st.charging = true; if (Game.plungerBall()) Music.chargeStart(); }
    if (!on && st.charging) { st.charging = false; Music.chargeEnd(); Game.launch(); }
    $('bP').classList.toggle('on', on);
  }
  let muted = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* storage unavailable */ }
  function setMute(on) {
    muted = on; Music.setMute(on);
    $('bM').classList.toggle('off', on);
    $('bM').setAttribute('aria-pressed', String(on));
    try { localStorage.setItem(MUTE_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ }
  }
  setMute(muted);

  const FLIP_KEYS = { KeyZ: 0, ArrowLeft: 0, ShiftLeft: 0, Slash: 1, ArrowRight: 1, ShiftRight: 1 };
  const PLUNGE_KEYS = ['Space', 'ArrowDown', 'Enter'];
  const NUDGE_KEYS = ['ArrowUp', 'KeyN'];
  const GAME_KEYS = new Set([...Object.keys(FLIP_KEYS), ...PLUNGE_KEYS, ...NUDGE_KEYS]);
  addEventListener('keydown', e => {
    if (GAME_KEYS.has(e.code)) e.preventDefault();
    if (e.code === 'KeyM' && !e.repeat) { setMute(!muted); return; }
    if ((e.code === 'KeyP' || e.code === 'Escape') && !e.repeat) { setPaused(!st.paused); return; }
    if (e.code === 'KeyR' && !e.repeat) { toggleRec(); return; }
    if (st.paused) return;
    if (e.repeat) return;
    if (!playing()) { if (PLUNGE_KEYS.includes(e.code)) start(); return; }
    if (e.code in FLIP_KEYS) flip(FLIP_KEYS[e.code], true);
    if (PLUNGE_KEYS.includes(e.code)) charge(true);
    if (NUDGE_KEYS.includes(e.code)) Game.nudge();
  });
  addEventListener('keyup', e => {
    if (e.code in FLIP_KEYS) flip(FLIP_KEYS[e.code], false);
    if (PLUNGE_KEYS.includes(e.code)) charge(false);
  });
  function holdBtn(id, down, up) {
    const b = $(id);
    b.addEventListener('pointerdown', e => {
      e.preventDefault();
      if (st.paused) return;
      if (!playing()) { start(); return; }
      b.setPointerCapture(e.pointerId); down();
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => b.addEventListener(ev, up));
    b.addEventListener('contextmenu', e => e.preventDefault());
  }
  holdBtn('bL', () => flip(0, true), () => flip(0, false));
  holdBtn('bR', () => flip(1, true), () => flip(1, false));
  holdBtn('bP', () => charge(true), () => charge(false));
  $('bM').addEventListener('click', () => setMute(!muted));
  $('ov').addEventListener('pointerdown', () => (st.paused ? setPaused(false) : start()));
  $('bSong').addEventListener('pointerdown', toggleSong);
  $('bResume').addEventListener('pointerdown', e => { e.stopPropagation(); setPaused(false); });
  $('bPause').addEventListener('click', () => setPaused(!st.paused));
  $('bRec').addEventListener('click', toggleRec);
  $('bTake').addEventListener('click', toggleTake);
  $('bSave').addEventListener('click', saveTake);

  // ---------- loop ----------
  let last = performance.now();
  function frame(ts) {
    const dt = Math.min(0.033, (ts - last) / 1000); last = ts;
    Game.update(dt);
    if (st.charging) Music.chargeUpdate(st.charge);
    fx.shake = Math.max(0, fx.shake - dt * 8);
    fx.spinAng += fx.spinV * dt; fx.spinV *= Math.pow(0.15, dt); if (Math.abs(fx.spinV) < 0.3) fx.spinV = 0;
    bumpers.forEach(b => { b.flash = Math.max(0, b.flash - dt * 5); b.cd -= dt; });
    fx.slings = fx.slings.map(f => Math.max(0, f - dt * 6));
    fx.toasts.length = 0;
    Render.drawTable(Music.now()); drawLoop(); updateUI(dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
