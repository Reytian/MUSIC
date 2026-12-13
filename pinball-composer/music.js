// Pinball looper. Every hit plays a note now AND writes it into a two-bar loop that keeps
// repeating, so the player hears their own phrase build up. Bumpers write melody, slings
// bass, flippers drums, targets harmony. The ramp locks the loop, the orbit changes the
// chords, the saucer copies bar 1 into bar 2, a drain wipes what was not locked. Each
// finished mission stores the loop as a section of the song, which can be replayed at the end.
const Music = (() => {
  const MODES = {
    '大调': [0, 2, 4, 5, 7, 9, 11], '利底亚': [0, 2, 4, 6, 7, 9, 11],
    '多利亚': [0, 2, 3, 5, 7, 9, 10], '小调': [0, 2, 3, 5, 7, 8, 10]
  };
  const NN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];
  const TRANS = [
    [0.6, 0.8, 1.2, 2.4, 0.6, 2.0],
    [1.0, 0.3, 0.6, 1.4, 0.8, 1.2],
    [0.8, 0.6, 0.3, 1.8, 0.4, 2.2],
    [2.4, 0.8, 1.0, 0.4, 0.7, 1.6],
    [1.8, 0.4, 0.8, 1.4, 0.2, 1.6],
    [1.2, 0.9, 1.0, 2.2, 0.5, 0.3]
  ];
  const STEPS = 32, BAR = 16, LIFE = 4, SONG_REPEATS = 2;
  const TRACKS = ['mel', 'harm', 'bass', 'kick', 'wood'];
  const TRACK_NAME = { mel: '旋律', harm: '和声', bass: '贝斯', kick: '低鼓', wood: '木鱼' };
  const LOOKAHEAD = 0.05, TICK_MS = 15, SNAP_S = 0.07;
  const TAP_MIN_S = 0.25, TAP_MAX_S = 1.5, BPM_MIN = 60, BPM_MAX = 132, BPM_IDLE = 72, IDLE_S = 5, BPM_SMOOTH = 0.12, TENSION_TEMPO = 0.1;
  const REGISTERS = [[57, 69], [72, 84], [64, 76], [74, 88]];
  const FORMANTS = [[800, 1150], [500, 900], [350, 2000]];
  const C = { mel: '#9fe9ff', bass: '#d59bff', gold: '#ffe08a' };

  let scale = MODES['大调'];
  let ac = null, out, master, voiceBus, padBus, duckG, delay, noiseBuf, wind = null, bassV = null, recDest = null;
  const emptyLoop = () => Object.fromEntries(TRACKS.map(k => [k, new Array(STEPS).fill(null)]));
  const s = {
    bpm: BPM_IDLE, baseBpm: BPM_IDLE, targetBpm: BPM_IDLE, taps: [], lastTap: -99, tension: 0,
    step: 0, nextT: 0, loops: 0, bar: 0, deg: 0, key: 0, prog: [0, 3],
    loop: emptyLoop(), section: 1, sections: [], song: null, paused: false,
    queue: [], arp: [], roll: [], quantize: true, swing: 0, muted: false, volume: 0.8
  };
  let hooks = {
    features: () => ({ height: 0, speed: 0, energy: 0, tension: 0 }),
    groove: () => ({ inPlay: false, energy: 0, superMode: false, tilt: false, tension: 0 }),
    label: () => {}, heard: () => {}, toast: () => {}
  };

  // ---------- pitch helpers ----------
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
  const human = v => v * (0.88 + Math.random() * 0.24);
  const env = (gn, t, peak, a, d) => {
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  };
  const quality = d => {
    const iv = k => (scale[(d + k) % 7] - scale[d] + 12) % 12;
    return iv(4) === 6 ? '°' : iv(2) === 3 ? 'm' : '';
  };
  const degLabel = d => { const q = quality(d); return (q ? ROMAN[d].toLowerCase() : ROMAN[d]) + (q === '°' ? '°' : ''); };
  // si = absolute scale index (7 per octave); notes are stored this way so they follow key and mode changes
  const siToMidi = si => s.key + scale[((si % 7) + 7) % 7] + 12 * Math.floor(si / 7);
  const tone = (i, base) => base + siToMidi(i);
  function midiToSi(m) {
    const rel = m - s.key, oct = Math.floor(rel / 12), pc = ((rel % 12) + 12) % 12;
    let best = 0;
    scale.forEach((x, i) => { if (Math.abs(x - pc) < Math.abs(scale[best] - pc)) best = i; });
    return oct * 7 + best;
  }
  const chordTones = (deg, base) => [0, 2, 4].map(k => tone(deg + k, base));
  const voicing = deg => [tone(deg, 48), tone(deg + 4, 48), tone(deg + 8, 48), tone(deg + 9, 48)];
  const chordName = deg => NN[(s.key + scale[deg]) % 12] + quality(deg);
  const noteName = m => NN[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  const logNote = (t, m, v) => s.roll.push({ t, m, v });

  // ---------- engine ----------
  function impulse(sec, curve) {
    const n = Math.floor(ac.sampleRate * sec), b = ac.createBuffer(2, n, ac.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, curve);
    }
    return b;
  }
  function buildFx() {
    const plate = ac.createConvolver(), vIn = ac.createGain(), vOut = ac.createGain(), hp = ac.createBiquadFilter();
    plate.buffer = impulse(3.2, 1.8); vIn.gain.value = 0.35; vOut.gain.value = 0.7;
    hp.type = 'highpass'; hp.frequency.value = 200;
    voiceBus.connect(vIn); padBus.connect(vIn); vIn.connect(hp); hp.connect(plate); plate.connect(vOut); vOut.connect(master);
    delay = ac.createDelay(2);
    const fb = ac.createGain(), lp = ac.createBiquadFilter(), send = ac.createGain();
    fb.gain.value = 0.32; lp.type = 'lowpass'; lp.frequency.value = 2400; send.gain.value = 0.12;
    voiceBus.connect(send); send.connect(delay); delay.connect(lp); lp.connect(fb); fb.connect(delay); lp.connect(master);
  }
  function buildBeds() {
    const lfo = ac.createOscillator(), depth = ac.createGain();
    lfo.frequency.value = 0.08; depth.gain.value = 0.3; lfo.connect(depth); depth.connect(padBus.gain); lfo.start();
    const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = noiseBuf; src.loop = true; f.type = 'bandpass'; f.frequency.value = 500; f.Q.value = 0.9; g.gain.value = 0.0001;
    src.connect(f); f.connect(g); g.connect(padBus); src.start();
    wind = { f, g };
    const o = ac.createOscillator(), bf = ac.createBiquadFilter(), bg = ac.createGain();
    o.type = 'triangle'; o.frequency.value = mtof(36); bf.type = 'lowpass'; bf.frequency.value = 360; bg.gain.value = 0.0001;
    o.connect(bf); bf.connect(bg); bg.connect(duckG); o.start();
    bassV = { o, g: bg };
  }
  function init() {
    if (ac) { ac.resume(); return; }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    ac = new Ctx();
    const comp = ac.createDynamicsCompressor();
    out = ac.createGain(); out.gain.value = s.muted ? 0 : 1;
    master = ac.createGain(); master.gain.value = s.volume;
    master.connect(comp); comp.connect(out); out.connect(ac.destination);
    if (ac.createMediaStreamDestination) { recDest = ac.createMediaStreamDestination(); comp.connect(recDest); }
    voiceBus = ac.createGain(); voiceBus.connect(master);
    duckG = ac.createGain(); duckG.connect(master);
    padBus = ac.createGain(); padBus.connect(duckG);
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const ch = noiseBuf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    buildFx(); buildBeds();
    setBpm(s.bpm);
    s.nextT = ac.currentTime + 0.1;
    setInterval(schedule, TICK_MS);
  }
  function setBpm(b) { s.bpm = b; if (delay) delay.delayTime.setTargetAtTime(60 / b * 0.75, ac.currentTime, 0.4); }
  function setMute(on) { s.muted = on; if (out) out.gain.setTargetAtTime(on ? 0 : 1, ac.currentTime, 0.02); }
  function setVolume(v) { s.volume = v; if (master) master.gain.value = v; }

  // ---------- voices: the same voice plays the live hit and every repeat ----------
  function fmVoice(m, t, vel, ratio, idx, dur) {
    const f = mtof(m), o = ac.createOscillator(), mo = ac.createOscillator(), mg = ac.createGain(), g = ac.createGain();
    o.frequency.value = f; mo.frequency.value = f * ratio;
    mg.gain.setValueAtTime(f * idx, t); mg.gain.exponentialRampToValueAtTime(f * 0.04, t + 0.4);
    mo.connect(mg); mg.connect(o.frequency); o.connect(g); g.connect(voiceBus);
    env(g, t, vel, 0.004, dur);
    o.start(t); mo.start(t); o.stop(t + dur + 0.05); mo.stop(t + dur + 0.05);
  }
  const VOICE = {
    mel: (m, t, v) => { fmVoice(m, t, v * 0.22, 1, 1.3, 2.2); logNote(t, m, 'mel'); },
    harm: (m, t, v) => { fmVoice(m, t, v * 0.14, 3.5, 0.7, 2.6); logNote(t, m, 'harm'); },
    bass: (m, t, v) => {
      const o = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain();
      o.type = 'sawtooth'; o.frequency.value = mtof(m); f.type = 'lowpass'; f.Q.value = 4;
      f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(160, t + 0.5);
      o.connect(f); f.connect(g); g.connect(voiceBus); env(g, t, v * 0.26, 0.005, 0.9);
      o.start(t); o.stop(t + 1); logNote(t, m, 'bass');
    },
    kick: (m, t, v) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
      o.connect(g); g.connect(voiceBus); env(g, t, v * 0.6, 0.002, 0.3); o.start(t); o.stop(t + 0.4);
      logNote(t, 0, 'drum');
    },
    wood: (m, t, v) => {
      [820, 2460].forEach((fr, i) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = fr; o.connect(g); g.connect(voiceBus); env(g, t, v * (i ? 0.08 : 0.32), 0.001, i ? 0.03 : 0.07);
        o.start(t); o.stop(t + 0.1);
      });
      logNote(t, 1, 'drum');
    }
  };
  function sub(m, t, vel, dur, a = 0.05) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = mtof(m); o.connect(g); g.connect(duckG); env(g, t, vel, a, dur);
    o.start(t); o.stop(t + a + dur + 0.05);
  }
  function pad(tones, t, len, energy) {
    const g = ac.createGain(), a = Math.min(1.5, len * 0.3), [f1, f2] = FORMANTS[Math.floor(Math.random() * FORMANTS.length)];
    const lvl = 0.02 + energy * 0.012;
    g.connect(padBus);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(lvl, t + a);
    g.gain.setValueAtTime(lvl, t + len); g.gain.exponentialRampToValueAtTime(0.0001, t + len + 1.5);
    const formants = [f1, f2].map((fr, i) => {
      const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = fr; bp.Q.value = 6;
      const fg = ac.createGain(); fg.gain.value = i ? 0.5 : 1; bp.connect(fg); fg.connect(g); return bp;
    });
    const warm = ac.createBiquadFilter(); warm.type = 'lowpass'; warm.frequency.value = 900; warm.connect(g);
    tones.forEach((m, i) => [-7, 6].forEach(dt => {
      const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = dt + i;
      const og = ac.createGain(); og.gain.value = 0.5;
      o.connect(og); formants.forEach(bp => og.connect(bp)); og.connect(warm);
      o.start(t); o.stop(t + len + 1.6);
    }));
  }
  function noise(t, type, freq, peak, dur, q = 1, a = 0.002) {
    const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q;
    src.connect(f); f.connect(g); g.connect(padBus); env(g, t, peak, a, dur);
    src.start(t, Math.random()); src.stop(t + a + dur + 0.05);
    return f;
  }
  function swell(t, peak = 0.07, len = 1) { noise(t, 'bandpass', 300, peak, 0.5, 1.2, len).frequency.exponentialRampToValueAtTime(3000, t + len); }
  function duck(t) {
    duckG.gain.cancelScheduledValues(t);
    duckG.gain.setTargetAtTime(0.4, t, 0.01); duckG.gain.setTargetAtTime(1, t + 0.15, 0.3);
  }
  function glide(m, t, vel) { bassV.o.frequency.setTargetAtTime(mtof(m), t, 0.3); bassV.g.gain.setTargetAtTime(vel, t, 0.8); }

  // ---------- composer (stand-in for the INT8 network) ----------
  function composer(f, from) {
    const logits = TRANS[from].map((w, j) => {
      let x = Math.log(w);
      x += f.speed * (j === 3 ? 0.7 : j === 1 ? 0.4 : 0);
      x += f.height * (j === 5 ? 0.8 : j === 2 ? 0.5 : 0);
      x += (f.tension || 0) * (j === 4 ? 1.3 : j === 2 ? 0.7 : j === 0 ? -0.9 : 0);
      if (quality(j) === '°') x -= 3;
      return x;
    });
    const mx = Math.max(...logits), ex = logits.map(x => Math.exp(x - mx)), sum = ex.reduce((a, b) => a + b, 0);
    return ex.map(e => e / sum);
  }
  function sample(p) { let r = Math.random(); for (let i = 0; i < p.length; i++) { r -= p[i]; if (r <= 0) return i; } return p.length - 1; }
  function newProgression() {
    const f = hooks.features(), a = sample(composer(f, s.prog[1]));
    let b = sample(composer(f, a)); if (b === a) b = (a + 3) % 6;
    s.prog = [a, b];
  }

  // ---------- melody choice ----------
  function pool(lo, hi, deg = s.deg) {
    const res = [];
    for (let o = -1; o <= 3; o++) [0, 1, 2, 4, 5].forEach(k => { const m = tone(deg + k, 48 + 12 * o); if (m >= lo && m <= hi) res.push(m); });
    return [...new Set(res)].sort((a, b) => a - b);
  }
  const regLast = REGISTERS.map(([lo, hi]) => Math.round((lo + hi) / 2));
  const wander = () => (Math.random() < 0.5 ? -1 : 1);
  function stepIn(r, dir, steps) {
    const p = pool(...REGISTERS[r]);
    let i = p.reduce((bi, m, k) => Math.abs(m - regLast[r]) < Math.abs(p[bi] - regLast[r]) ? k : bi, 0);
    i += dir * steps;
    if (i >= p.length) i = 2 * (p.length - 1) - i;
    if (i < 0) i = -i;
    regLast[r] = p[Math.max(0, Math.min(p.length - 1, i))];
    return regLast[r];
  }

  // ---------- the loop ----------
  const stepLen = () => 60 / s.bpm / 4;
  function nowStep() {
    const back = Math.round((s.nextT - ac.currentTime) / stepLen());
    return ((s.step - back) % STEPS + STEPS) % STEPS;
  }
  const posLabel = i => `第 ${Math.floor(i / BAR) + 1} 小节第 ${Math.floor((i % BAR) / 4) + 1} 拍`;
  function write(track, m, vel) {
    const i = nowStep(), cur = s.loop[track][i];
    if (cur && cur.locked) return i;
    s.loop[track][i] = { si: m === null ? 0 : midiToSi(m), vel, life: LIFE, locked: false };
    return i;
  }
  function lockAll() {
    let n = 0;
    TRACKS.forEach(k => s.loop[k].forEach(x => { if (x && !x.locked) { x.locked = true; n++; } }));
    return n;
  }
  function clearUnlocked() {
    let n = 0;
    TRACKS.forEach(k => s.loop[k].forEach((x, i) => { if (x && !x.locked) { s.loop[k][i] = null; n++; } }));
    return n;
  }
  function copyBar() {
    let n = 0;
    TRACKS.forEach(k => { for (let i = 0; i < BAR; i++) { const a = s.loop[k][i]; if (a && !s.loop[k][i + BAR]) { s.loop[k][i + BAR] = { ...a }; n++; } } });
    return n;
  }
  function ageLoop() {
    TRACKS.forEach(k => s.loop[k].forEach((x, i) => { if (x && !x.locked && --x.life <= 0) s.loop[k][i] = null; }));
  }
  const count = (lp, pred) => TRACKS.reduce((a, k) => a + lp[k].filter(x => x && pred(x)).length, 0);
  const snapshot = () => ({
    loop: Object.fromEntries(TRACKS.map(k => [k, s.loop[k].map(x => (x ? { ...x, locked: true } : null))])),
    prog: [...s.prog], key: s.key, scale, bpm: Math.round(s.baseBpm), section: s.section
  });
  function saveSection() {
    if (count(s.loop, () => true) === 0) return;
    s.sections.push(snapshot());
  }
  function newSection() {
    saveSection();
    s.section++; s.key = (s.key + 5) % 12;
    TRACKS.forEach(k => s.loop[k].forEach(x => { if (x) { x.locked = false; x.life = 2; } }));
    newProgression();
  }

  // ---------- events -> notes ----------
  function emit(e) {
    if (!ac || s.song) return;
    if (s.quantize && !e.now && s.nextT - ac.currentTime <= SNAP_S) s.queue.push(e);
    else play(e, ac.currentTime + 0.005, { mel: 0, bass: 0 });
  }
  const say = (e, t, inst, m, pos) => hooks.heard({ type: e.type, i: e.i, side: e.side, inst, note: m == null ? '' : noteName(m), pos, t });
  function writeNote(e, t, n, track, m, vel, color) {
    VOICE[track](m, t, vel); duck(t);
    const i = write(track, m, vel);
    n.mel++;
    hooks.label(e.x, e.y, NN[((m % 12) + 12) % 12], t, color);
    say(e, t, '写进' + TRACK_NAME[track], m, posLabel(i));
  }
  function arp(nNotes) { s.arp = pool(67, 88).slice(0, nNotes); }
  function play(e, t, n) {
    const v = Math.min(1, 0.55 + (e.sp || 300) / 900);
    switch (e.type) {
      case 'bumper': if (n.mel < 1) writeNote(e, t, n, 'mel', stepIn(e.i, wander(), e.sp > 450 ? 2 : 1), human(v), C.mel); return;
      case 'drop': case 'star': case 'lane': case 'stand': case 'mover':
        if (n.mel < 1) writeNote(e, t, n, 'harm', stepIn(3, wander(), e.type === 'mover' ? 2 : 1), 0.9, C.gold); return;
      case 'sling': if (n.bass < 1) { writeNote(e, t, n, 'bass', chordTones(s.deg, 36)[e.side ? 2 : 0], 1, C.bass); n.bass++; } return;
      case 'flipPress': {
        tap(t);
        const track = e.side ? 'wood' : 'kick';
        VOICE[track](null, t, 1); duck(t);
        const i = write(track, null, 1);
        hooks.label(e.x, e.y, e.side ? '嗒' : '咚', t, C.bass);
        say(e, t, '写进' + TRACK_NAME[track], null, posLabel(i)); return;
      }
      case 'spinner': {
        const start = nowStep(), p = pool(...REGISTERS[3]), k = Math.min(6, e.spins);
        for (let j = 0; j < k; j++) s.loop.harm[(start + j) % STEPS] = { si: midiToSi(p[j % p.length]), vel: 0.6, life: LIFE, locked: false };
        say(e, t, `写进和声：一串 ${k} 个音`, null, posLabel(start)); return;
      }
      case 'ramp': {
        const k = lockAll();
        hooks.toast(k ? `定稿：${k} 个音留下来了` : '定稿：循环里还没有音', '#9fe9ff');
        arp(5); say(e, t, `把循环定稿（${k} 个音）`); return;
      }
      case 'loop': newProgression(); hooks.toast(`换和弦：${chordName(s.prog[0])} → ${chordName(s.prog[1])}`, '#9fe9ff'); say(e, t, '换和弦'); return;
      case 'saucer': { const k = copyBar(); say(e, t, `第 1 小节复制到第 2 小节（${k} 个音）`); return; }
      case 'drain': {
        const k = e.last ? 0 : clearUnlocked();
        sub(tone(0, 36), t, 0.2, 2.5, 0.3);
        say(e, t, k ? `没定稿的 ${k} 个音被清掉了` : '漏球'); return;
      }
      case 'relief': chordTones(0, 60).forEach((m, k) => VOICE.harm(m + 12, t + k * 0.07, 1)); duck(t); say(e, t, '解决和弦（救回来了）'); return;
      case 'multiball': case 'jackpot': case 'mission': swell(t, 0.08, 0.8); arp(6); say(e, t, e.type === 'mission' ? '进入新的一段' : '琶音'); return;
      case 'launch': swell(t); return;
      case 'nudge': sub(tone(0, 24), t, 0.22, 0.3, 0.005); return;
      case 'tilt': sub(tone(0, 24), t, 0.3, 3, 0.01); say(e, t, '循环暂停'); return;
      default:
    }
  }

  // ---------- flippers set the tempo ----------
  function tap(t) {
    const dt = t - s.lastTap;
    s.lastTap = t;
    if (dt < TAP_MIN_S || dt > TAP_MAX_S) return;
    s.taps.push(dt); if (s.taps.length > 4) s.taps.shift();
    let bpm = 60 / [...s.taps].sort((a, b) => a - b)[Math.floor(s.taps.length / 2)];
    while (bpm < BPM_MIN) bpm *= 2;
    while (bpm > BPM_MAX) bpm /= 2;
    s.targetBpm = Math.round(bpm);
  }
  function updateTempo() {
    if (s.song) { setBpm(s.song.list[s.song.i].bpm); return; }
    if (ac.currentTime - s.lastTap > IDLE_S) { s.targetBpm = BPM_IDLE; s.taps = []; }
    s.baseBpm += (s.targetBpm - s.baseBpm) * BPM_SMOOTH;
    setBpm(s.baseBpm * (1 + TENSION_TEMPO * s.tension));
  }

  // ---------- sequencer ----------
  function tensionLayers(st, t) {
    const gr = hooks.groove(), T = gr.tilt || s.song ? 0 : (gr.tension || 0);
    s.tension = T;
    wind.g.gain.setTargetAtTime(0.002 + 0.025 * T, t, 0.4);
    wind.f.frequency.setTargetAtTime(300 + T * 2600, t, 0.5);
    if (!gr.inPlay || gr.tilt || s.song) return;
    if (T > 0.3 && st % 2 === 0) sub(tone(s.deg, 36), t, 0.04 + 0.18 * (T - 0.3), 0.12, 0.004);
    if (T > 0.5) noise(t, 'highpass', 7000, 0.006 + 0.05 * (T - 0.5), 0.03);
    if (T > 0.68 && st % 4 === 0) fmVoice(tone(s.deg, 72) + 1, t, 0.04 + 0.08 * (T - 0.68), 3.5, 0.8, 0.5);
  }
  function playLoop(lp, st, t) {
    TRACKS.forEach(k => {
      const x = lp[k][st];
      if (!x) return;
      const fade = x.locked ? 1 : 0.3 + 0.7 * (x.life / LIFE);
      VOICE[k](k === 'kick' || k === 'wood' ? null : siToMidi(x.si), t, x.vel * fade * 0.8);
    });
  }
  function enterSongSection() {
    const sec = s.song.list[s.song.i];
    s.key = sec.key; scale = sec.scale; s.prog = [...sec.prog];
    hooks.toast(`第 ${s.song.i + 1} 段 / 共 ${s.song.list.length} 段`, '#9fe9ff');
  }
  function onLoopStart() {
    s.loops++;
    if (!s.song) { if (s.loops > 1 && !s.paused) ageLoop(); return; }
    if (s.loops > 1 && ++s.song.rep >= SONG_REPEATS) {
      s.song.rep = 0; s.song.i++;
      if (s.song.i >= s.song.list.length) { stopSong(); hooks.toast('曲子播放完了', '#7dff9a'); }
      else enterSongSection();
    }
  }
  function step(st, t) {
    updateTempo();
    const gr = hooks.groove(), tilt = gr.tilt && !s.song;
    if (st === 0) onLoopStart();
    if (st % BAR === 0) {
      s.bar++;
      s.deg = s.prog[st / BAR];
      const T = s.tension;
      const tones = T > 0.5 ? voicing(s.deg).concat(tone(s.deg + 3, 60), T > 0.68 ? [tone(s.deg, 60) + 1] : []) : voicing(s.deg);
      if (!tilt) pad(tones, t, stepLen() * BAR, Math.max(gr.energy || 0, T));
      glide(tone(s.deg, 36), t, tilt ? 0.0001 : 0.07);
    }
    tensionLayers(st, t);
    if (!tilt) playLoop(s.song ? s.song.list[s.song.i].loop : s.loop, st, t);
    const n = { mel: 0, bass: 0 };
    s.queue.splice(0).forEach(e => play(e, t, n));
    if (s.arp.length && st % 2 === 0) VOICE.harm(s.arp.shift(), t, 0.8);
  }
  function schedule() {
    if (ac.state !== 'running') return;
    while (s.nextT < ac.currentTime + LOOKAHEAD) {
      const swing = s.step % 2 ? s.swing * stepLen() : 0;
      step(s.step, s.nextT + swing);
      s.nextT += stepLen();
      s.step = (s.step + 1) % STEPS;
    }
  }

  // ---------- plunger drone ----------
  let drone = null;
  function chargeStart() {
    if (!ac || drone || ac.state !== 'running') return;
    const base = tone(s.deg, 48), t = ac.currentTime;
    const o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain();
    o.type = 'triangle'; o.frequency.value = mtof(base); o2.frequency.value = mtof(base + 12);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.15);
    o.connect(g); o2.connect(g); g.connect(voiceBus); o.start(); o2.start();
    drone = { o, o2, g, base };
  }
  function chargeUpdate(c) {
    if (!drone) return;
    const f = mtof(drone.base + c * 12), t = ac.currentTime;
    drone.o.frequency.setTargetAtTime(f, t, 0.04); drone.o2.frequency.setTargetAtTime(f * 2, t, 0.04);
  }
  function chargeEnd() {
    if (!drone) return;
    const t = ac.currentTime, d = drone;
    d.g.gain.cancelScheduledValues(t); d.g.gain.setTargetAtTime(0.0001, t, 0.12);
    d.o.stop(t + 0.8); d.o2.stop(t + 0.8); drone = null;
  }

  // ---------- song ----------
  let live = { scale, key: 0, prog: [0, 3] };
  // play every saved section, plus the loop being written when asked (used from the pause screen)
  function playSong(withCurrent = false) {
    const list = withCurrent && count(s.loop, () => true) ? s.sections.concat(snapshot()) : s.sections;
    if (!ac || !list.length) return false;
    live = { scale, key: s.key, prog: [...s.prog] };
    s.song = { list, i: 0, rep: 0 };
    s.loops = 0; s.step = 0; s.nextT = ac.currentTime + 0.1;
    enterSongSection();
    return true;
  }
  function stopSong() {
    if (!s.song) return;
    s.song = null; scale = live.scale; s.key = live.key; s.prog = [...live.prog];
  }
  // ---------- recorder: taps the mix before the mute, so a muted page still records ----------
  const REC_TYPES = [['audio/webm;codecs=opus', 'webm'], ['audio/webm', 'webm'], ['audio/mp4', 'm4a']];
  let rec = null;
  function recSupported() { return !!(recDest && window.MediaRecorder && REC_TYPES.some(([t]) => MediaRecorder.isTypeSupported(t))); }
  function startRec() {
    if (!recSupported() || rec) return false;
    const [type, ext] = REC_TYPES.find(([t]) => MediaRecorder.isTypeSupported(t));
    const mr = new MediaRecorder(recDest.stream, { mimeType: type });
    rec = { mr, chunks: [], ext, type, t0: ac.currentTime };
    mr.ondataavailable = e => { if (e.data && e.data.size) rec.chunks.push(e.data); };
    mr.start(250);
    return true;
  }
  function stopRec() {
    if (!rec) return Promise.resolve(null);
    const r = rec;
    rec = null;
    return new Promise(resolve => {
      r.mr.onstop = () => resolve({ blob: new Blob(r.chunks, { type: r.type.split(';')[0] }), ext: r.ext, seconds: ac.currentTime - r.t0 });
      r.mr.stop();
    });
  }
  const recSeconds = () => (rec ? ac.currentTime - rec.t0 : 0);

  function resetSong() {
    stopSong();
    s.sections = []; s.section = 1; s.key = 0; s.loop = emptyLoop(); s.prog = [0, 3]; s.loops = 0;
  }
  function endSong() { saveSection(); }

  return {
    s, NN, MODES, TRACKS, STEPS, LIFE, init, emit, setMute, setVolume, chordName, degLabel,
    composer: f => composer(f, s.prog[1]),
    siToMidi, count,
    now: () => (ac ? ac.currentTime : 0),
    started: () => !!ac,
    setHooks: h => { hooks = { ...hooks, ...h }; },
    setMode: name => { if (MODES[name]) { scale = MODES[name]; live.scale = scale; } },
    setSwing: v => { s.swing = v; },
    setQuantize: on => { s.quantize = on; },
    chargeStart, chargeUpdate, chargeEnd,
    newSection, resetSong, endSong, playSong, stopSong,
    playing: () => !!s.song,
    setPaused: on => { s.paused = on; },
    recSupported, startRec, stopRec, recSeconds, recording: () => !!rec,
    hasMusic: () => s.sections.length > 0 || count(s.loop, () => true) > 0
  };
})();
