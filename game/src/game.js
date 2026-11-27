// Cobalt Ridge — game logic: flight model, legs, HUD, screens, shop, saves,
// WebAudio, radio chatter, and the ?shot= screenshot hook. All authored here.
import { Renderer, GATES, START_POS, WEATHERS, LAKE, RUNWAY, terrainHeight, courseX } from './render.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const lerp = (a, b, t) => a + (b - a) * t;
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export const UPGRADES = [
  { id: 'engine', name: 'Turbo Engine', desc: '+8% top speed per level', max: 3, cost: [150, 300, 500] },
  { id: 'fuel', name: 'Drop Tanks', desc: '+25% fuel capacity per level', max: 3, cost: [120, 240, 400] },
  { id: 'handling', name: 'Fly-by-Wire', desc: '+15% turn rate per level', max: 3, cost: [150, 300, 500] },
  { id: 'instruments', name: 'Gate Radar', desc: '+6 ring pass radius per level', max: 2, cost: [200, 400] },
  { id: 'livery', name: 'Sunset Livery', desc: 'Gold-orange livery, +50 score per gate', max: 1, cost: [250] },
  { id: 'gear', name: 'Soft Gear', desc: '+100 landing score per level', max: 2, cost: [150, 300] },
  { id: 'radio', name: 'Tower Link', desc: 'Extra tower chatter, +10% score', max: 1, cost: [100] },
  { id: 'winglets', name: 'Winglets', desc: '+stability, +25 score per gate per level', max: 2, cost: [180, 350] },
];
const RADIO_LINES = [
  ['MENARA', 'Cobalt 89, angin lembah tenang. Jalurmu bersih.'],
  ['PUNCAK', 'Gerbang berikutnya di depanmu. Jaga ketinggian.'],
  ['MENARA', 'RAJAWALI sudah di depanmu — kejar dia, jangan tabrak.'],
  ['JANGKAR', 'Mesin terdengar halus dari sini. Terus begitu.'],
  ['PUNCAK', 'Danau cermin di bawahmu — pemandangan terbaik di lembah ini.'],
  ['MENARA', 'Helikopter penyelamat siaga di tepi danau.'],
  ['LANGIT', 'Langit cerah, sayap ringan. Kita terbang.'],
  ['PUNCAK', 'Puncak salju di depan — hormati gunungnya.'],
  ['MENARA', 'Landasan terlihat. Angin landas tenang, siap mendarat.'],
  ['JANGKAR', 'Bahan bakar aman. Fokus ke gerbangnya.'],
];
const CREW_QUOTES = {
  LANGIT: 'Langit cerah, sayap ringan. Kita terbang.',
  MENARA: 'Cobalt 89, angin lembah tenang. Jalurmu bersih.',
  PUNCAK: 'Tujuh gerbang, satu landasan. Buktikan.',
  JANGKAR: 'Mesin sudah kusiapkan semalaman. Jangan kecewakan dia.',
};

// ---- saves (localStorage, 3 slots) ----
function loadSlot(n) {
  try {
    const raw = localStorage.getItem('cobalt-ridge-slot-' + n);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return { coins: 0, upgrades: {}, bestGrade: null, bestTime: null, runs: 0 };
}
function saveSlot(n, data) {
  try { localStorage.setItem('cobalt-ridge-slot-' + n, JSON.stringify(data)); } catch { /* ignore */ }
}

// ---- WebAudio: dawn theme + engine hum + gate chimes ----
class AudioSys {
  constructor() { this.ctx = null; this.muted = false; this.themeTimer = null; this.step = 0; }
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
      // engine hum: two detuned saws through a lowpass
      this.engGain = this.ctx.createGain(); this.engGain.gain.value = 0;
      const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
      this.o1 = this.ctx.createOscillator(); this.o1.type = 'sawtooth'; this.o1.frequency.value = 52;
      this.o2 = this.ctx.createOscillator(); this.o2.type = 'sawtooth'; this.o2.frequency.value = 104;
      this.o1.connect(lp); this.o2.connect(lp); lp.connect(this.engGain); this.engGain.connect(this.master);
      this.o1.start(); this.o2.start();
      this.startTheme();
    } catch { this.ctx = null; }
  }
  startTheme() {
    // gentle pentatonic dawn arpeggio, one note per beat
    const notes = [523.25, 587.33, 659.25, 783.99, 880.0, 783.99, 659.25, 587.33];
    this.themeTimer = setInterval(() => {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const f = notes[this.step % notes.length]; this.step++;
      const o = this.ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.06, t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + 1.0);
    }, 450);
  }
  setEngine(throttle, flying) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engGain.gain.setTargetAtTime(flying ? 0.05 + throttle / 100 * 0.10 : 0.0, t, 0.2);
    this.o1.frequency.setTargetAtTime(48 + throttle * 0.7, t, 0.2);
    this.o2.frequency.setTargetAtTime(96 + throttle * 1.4, t, 0.2);
  }
  chime() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    for (const [f, dt] of [[880, 0], [1318.5, 0.12]]) {
      const o = this.ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + dt);
      g.gain.exponentialRampToValueAtTime(0.14, t + dt + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.6);
      o.connect(g); g.connect(this.master); o.start(t + dt); o.stop(t + dt + 0.7);
    }
  }
  setMuted(m) {
    this.muted = m;
    if (this.ctx) this.master.gain.value = m ? 0 : 0.5;
  }
}

// ---- game state ----
export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new Renderer(canvas);
    this.audio = new AudioSys();
    this.screen = 'title';
    this.slot = 1;
    this.save = loadSlot(1);
    this.weather = 0;
    this.view = 'chase'; // chase | cockpit
    this.keys = {};
    this.time = 0; // wall clock for animation
    this.shotMode = null;
    this.resetRun();
    this.radioIdx = 0;
    this.radioTimer = 0;
    this.msgTimer = 0;
    this.lastTs = 0;
    this.exceptions = [];
    window.addEventListener('error', (e) => this.exceptions.push(String(e.message || e.error)));
    this._buildTitleUI();
    this._wireButtons();
    this._wireKeys();
  }

  resetRun() {
    const up = this.save.upgrades || {};
    this.plane = {
      pos: [...START_POS], yaw: 0, pitch: 0, roll: 0,
      throttle: 60, speed: 0, vs: 0, g: 1,
    };
    this.gateIdx = 0;
    this.legStart = 0;
    this.runTime = 0;
    this.score = 0;
    this.coinsEarned = 0;
    this.lives = 3;
    this.fuel = 100 * (1 + 0.25 * (up.fuel || 0));
    this.fuelMax = this.fuel;
    this.legTimes = [];
    this.missed = 0;
    this.landed = false;
    this.phase = 'gates'; // gates | final | done
    this.crashCooldown = 0;
    this.radioIdx = 0;
  }

  upg(id) { return (this.save.upgrades || {})[id] || 0; }

  // ---- screens ----
  show(name) {
    this.screen = name;
    for (const s of ['title', 'briefing', 'results', 'hangar', 'map']) {
      $('screen-' + s).classList.toggle('hidden', s !== name);
    }
    const inFlight = name === 'flight';
    $('hud').classList.toggle('hidden', !inFlight);
    $('hud').classList.toggle('cockpit-mode', inFlight && this.view === 'cockpit');
    $('cockpit').classList.toggle('hidden', !(inFlight && this.view === 'cockpit'));
    if (name === 'title') this._buildTitleUI();
    if (name === 'hangar') this._buildShop();
    if (name === 'map') this._drawMap();
    if (name === 'briefing') this._buildBriefing();
  }

  _buildTitleUI() {
    const slots = $('slots');
    slots.innerHTML = '';
    for (let n = 1; n <= 3; n++) {
      const s = loadSlot(n);
      const d = document.createElement('div');
      d.className = 'slot';
      d.innerHTML = `<b>SLOT ${n}</b>${s.runs ? `${s.coins} coins · best ${s.bestGrade || '—'}${s.bestTime ? ' · ' + fmtTime(s.bestTime) : ''}` : 'New pilot — 0 coins'}`;
      d.onclick = () => { this.slot = n; this.save = loadSlot(n); this.resetRun(); this.show('briefing'); this.audio.ensure(); };
      slots.appendChild(d);
    }
    const w = $('weather');
    w.innerHTML = '';
    WEATHERS.forEach((ww, i) => {
      const b = document.createElement('button');
      b.textContent = (i === this.weather ? '● ' : '') + ww.name;
      b.className = i === this.weather ? 'on' : '';
      b.onclick = () => { this.weather = i; this._buildTitleUI(); };
      w.appendChild(b);
    });
  }

  _buildBriefing() {
    $('briefSlot').textContent = 'SLOT ' + this.slot;
    $('briefText').textContent = `Pilot Andra "Langit" Pratama, Cobalt 89 is fuelled and ready at the valley strip. ` +
      `Fly the seven gates down the valley, cross the mirror lake, climb past the Snow Peak and put her down ` +
      `on the summit runway. Ghost RAJAWALI flies ahead — chase his line, not his wings. ` +
      `Weather: ${WEATHERS[this.weather].name}. Coins on this slot: ${this.save.coins}.`;
    $('briefLegs').innerHTML = GATES.map((g, i) =>
      `<div><b>${i + 1}</b> ${g.name} — par ${fmtTime(g.par)}</div>`).join('');
  }

  _buildShop() {
    $('hangarCoins').textContent = this.save.coins + ' coins';
    const box = $('shop');
    box.innerHTML = '';
    for (const u of UPGRADES) {
      const lvl = this.upg(u.id);
      const maxed = lvl >= u.max;
      const cost = maxed ? null : u.cost[lvl];
      const d = document.createElement('div');
      d.className = 'item';
      d.innerHTML = `<b>${u.name}</b> <span class="lvl">Lv ${lvl}/${u.max}</span><br>${u.desc}<br>` +
        (maxed ? '<span class="small">MAXED</span>' :
          `<button class="btn" data-buy="${u.id}" ${this.save.coins < cost ? 'disabled' : ''}>Buy — ${cost} coins</button>`);
      box.appendChild(d);
    }
    box.querySelectorAll('[data-buy]').forEach((b) => {
      b.onclick = () => this.buyUpgrade(b.dataset.buy);
    });
  }

  buyUpgrade(id) {
    const u = UPGRADES.find((x) => x.id === id);
    if (!u) return false;
    const lvl = this.upg(id);
    if (lvl >= u.max) return false;
    const cost = u.cost[lvl];
    if (this.save.coins < cost) return false;
    this.save.coins -= cost;
    this.save.upgrades[id] = lvl + 1;
    saveSlot(this.slot, this.save);
    this._buildShop();
    return true;
  }

  _drawMap() {
    const c = $('mapcanvas');
    const g = c.getContext('2d');
    const W = c.width, H = c.height;
    g.fillStyle = '#0a1a2e'; g.fillRect(0, 0, W, H);
    // terrain shading: ridges left/right
    g.fillStyle = '#12293f';
    g.beginPath(); g.moveTo(0, 0); g.lineTo(W * 0.22, 0);
    for (let y = 0; y <= H; y += 20) g.lineTo(W * 0.22 + Math.sin(y * 0.05) * 14, y);
    g.lineTo(0, H); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(W, 0); g.lineTo(W * 0.78, 0);
    for (let y = 0; y <= H; y += 20) g.lineTo(W * 0.78 + Math.sin(y * 0.05 + 2) * 14, y);
    g.lineTo(W, H); g.closePath(); g.fill();
    // lake
    g.fillStyle = '#2f6ea8';
    g.beginPath(); g.ellipse(W * 0.56, H * 0.42, 70, 42, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#7db8e8'; g.font = '11px sans-serif'; g.fillText('MIRROR LAKE', W * 0.56 - 34, H * 0.42 + 4);
    // road
    g.strokeStyle = '#5a5a5a'; g.lineWidth = 3; g.beginPath();
    for (let z = 200; z >= -2050; z -= 100) {
      const x = W * 0.5 + (courseX(z) + 95) / 1350 * W * 0.5;
      const y = H - (200 - z) / 2250 * H;
      if (z === 200) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
    // runway
    g.fillStyle = '#888'; g.fillRect(W * 0.5 - 14, 6, 28, 34);
    g.fillStyle = '#fff'; g.font = '10px sans-serif'; g.fillText('RUNWAY', W * 0.5 - 22, 52);
    // gates
    GATES.forEach((gt, i) => {
      const x = W * 0.5 + gt.pos[0] / 1350 * W * 0.5;
      const y = H - (200 - gt.pos[2]) / 2250 * H;
      g.fillStyle = i === this.gateIdx ? '#ffd75e' : '#3fae5f';
      g.beginPath(); g.arc(x, y, i === this.gateIdx ? 9 : 7, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff'; g.font = 'bold 11px sans-serif'; g.fillText(String(i + 1), x - 3, y + 4);
      g.fillStyle = '#cfe6ff'; g.font = '10px sans-serif'; g.fillText(gt.name, x + 11, y + 4);
    });
    // plane marker
    const px = W * 0.5 + this.plane.pos[0] / 1350 * W * 0.5;
    const py = H - (200 - this.plane.pos[2]) / 2250 * H;
    g.fillStyle = '#ff6b35'; g.beginPath(); g.arc(px, py, 5, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ff6b35'; g.fillText('YOU', px + 8, py - 6);
    // ghost
    g.fillStyle = '#37e0e6'; g.beginPath(); g.arc(px + 30, py - 26, 4, 0, Math.PI * 2); g.fill();
    g.fillText('RAJAWALI', px + 38, py - 22);
  }

  // ---- flight ----
  startFlight() {
    this.resetRun();
    this.show('flight');
    this.audio.ensure();
    this.setRadio(0);
    this.flash('GATE 1 — VALLEY ENTRY', 'Fly through the yellow ring');
  }

  flash(main, sub) {
    const m = $('msg');
    m.innerHTML = main + (sub ? `<small>${sub}</small>` : '');
    m.classList.remove('hidden');
    this.msgTimer = 2.6;
  }

  setRadio(i) {
    const [name, text] = RADIO_LINES[i % RADIO_LINES.length];
    $('radioName').textContent = name;
    $('radioText').textContent = text;
  }

  update(dt) {
    this.time += dt;
    if (this.screen !== 'flight') return;
    const p = this.plane;
    const up = this.save.upgrades || {};
    // controls
    const bankTarget = (this.keys.ArrowLeft ? 1 : 0) * -0.95 + (this.keys.ArrowRight ? 1 : 0) * 0.95;
    const pitchTarget = (this.keys.ArrowUp ? 1 : 0) * 0.32 + (this.keys.ArrowDown ? 1 : 0) * -0.30;
    p.roll = lerp(p.roll, bankTarget, 1 - Math.exp(-dt * 3.2));
    p.pitch = lerp(p.pitch, pitchTarget, 1 - Math.exp(-dt * 2.6));
    if (this.keys.KeyW) p.throttle = clamp(p.throttle + 30 * dt, 0, 100);
    if (this.keys.KeyS) p.throttle = clamp(p.throttle - 30 * dt, 0, 100);
    const turnRate = 0.55 * (1 + 0.15 * (up.handling || 0));
    p.yaw += -p.roll * turnRate * dt;
    // speed: knots -> world units
    const topKts = 330 * (1 + 0.08 * (up.engine || 0));
    const kts = (120 + (topKts - 120) * (p.throttle / 100)) * (this.fuel > 0 ? 1 : 0.55);
    p.speed = kts;
    const v = kts * 0.16;
    const fwd = [-Math.sin(p.yaw) * Math.cos(p.pitch), Math.sin(p.pitch), -Math.cos(p.yaw) * Math.cos(p.pitch)];
    const prevY = p.pos[1];
    p.pos[0] += fwd[0] * v * dt;
    p.pos[1] += fwd[1] * v * dt;
    p.pos[2] += fwd[2] * v * dt;
    p.vs = (p.pos[1] - prevY) / Math.max(dt, 1e-4) * 196.85; // ft/min-ish
    p.g = 1 + Math.abs(p.roll) * 1.1 + Math.abs(p.pitch) * 0.8;
    // gentle auto-level of altitude toward terrain clearance when idle
    if (!this.keys.ArrowUp && !this.keys.ArrowDown) p.pitch = lerp(p.pitch, 0, dt * 0.4);
    // fuel
    this.fuel = Math.max(0, this.fuel - dt * (0.10 + p.throttle / 100 * 0.28));
    this.runTime += dt;
    if (this.crashCooldown > 0) this.crashCooldown -= dt;
    // radio chatter
    this.radioTimer += dt;
    if (this.radioTimer > 9) { this.radioTimer = 0; this.radioIdx++; this.setRadio(this.radioIdx); }
    if (this.msgTimer > 0) { this.msgTimer -= dt; if (this.msgTimer <= 0) $('msg').classList.add('hidden'); }
    // landing check runs before the terrain crash check: touching down on
    // the runway strip is a landing, never a crash
    if (this.phase === 'final') { this._checkLanding(); if (this.phase === 'done') return; }
    // terrain collision (the runway strip itself is exempt — see above)
    const ground = terrainHeight(p.pos[0], p.pos[2]);
    const overRunway = Math.abs(p.pos[0] - RUNWAY.x) < 32 &&
      p.pos[2] > RUNWAY.z - RUNWAY.len / 2 && p.pos[2] < RUNWAY.z + RUNWAY.len / 2;
    if (p.pos[1] < ground + 5 && !overRunway && this.crashCooldown <= 0) { this.crash(); return; }
    if (p.pos[1] < ground + 5) p.pos[1] = ground + 5;
    // gates
    if (this.phase === 'gates') this._checkGate();
    this.audio.setEngine(p.throttle, true);
    this._updateHUD();
  }

  _gateRadius() { return 30 + 6 * this.upg('instruments'); }

  _checkGate() {
    const g = GATES[this.gateIdx];
    if (!g) return;
    const p = this.plane.pos;
    const d = Math.hypot(p[0] - g.pos[0], p[1] - g.pos[1], p[2] - g.pos[2]);
    if (d < this._gateRadius()) { this._passGate(); return; }
    // flew past the gate plane without passing through
    if (p[2] < g.pos[2] - 90) {
      this.missed++;
      this.runTime += 15;
      this.legTimes.push({ leg: this.gateIdx + 1, time: this.runTime - this.legStart, par: g.par, ok: false });
      this.legStart = this.runTime;
      this.flash(`GATE ${this.gateIdx + 1} MISSED`, '+15 s penalty — next gate');
      this.gateIdx++;
      if (this.gateIdx >= GATES.length) { this.phase = 'final'; }
      else this.setRadio(this.radioIdx + 2);
    }
  }

  _passGate() {
    const g = GATES[this.gateIdx];
    const legTime = this.runTime - this.legStart;
    this.legTimes.push({ leg: this.gateIdx + 1, time: legTime, par: g.par, ok: true });
    const bonus = Math.max(0, Math.round((g.par - legTime) * 4));
    let pts = 100 + bonus + 50 * this.upg('livery') + 25 * this.upg('winglets');
    if (this.upg('radio')) pts = Math.round(pts * 1.1);
    this.score += pts;
    this.coinsEarned += 50;
    this.save.coins += 50; // banked at once, so the hangar can use them
    saveSlot(this.slot, this.save);
    this.audio.chime();
    this.legStart = this.runTime;
    this.gateIdx++;
    if (this.gateIdx >= GATES.length) {
      this.phase = 'final';
      this.flash('FINAL — LAND ON THE RUNWAY', 'Descend onto the grey strip, tower is watching');
      this.setRadio(8);
    } else {
      const n = GATES[this.gateIdx];
      this.flash(`GATE ${this.gateIdx + 1} — ${n.name.toUpperCase()}`, `+${pts} pts · gate ${this.gateIdx + 1}/7`);
    }
  }

  _checkLanding() {
    const p = this.plane.pos;
    if (p[1] <= RUNWAY.y + 3 && Math.abs(p[0] - RUNWAY.x) < 30 &&
      p[2] > RUNWAY.z - RUNWAY.len / 2 && p[2] < RUNWAY.z + RUNWAY.len / 2) {
      this._land();
      return;
    }
    if (p[2] < RUNWAY.z - RUNWAY.len / 2 - 120) {
      // overshot: loop back to the final approach with a penalty
      this.runTime += 10;
      this.flash('OVERSHOT — BACK TO FINAL', '+10 s · descend earlier');
      this.plane.pos = [0, 80, -1900];
      this.plane.yaw = 0; this.plane.pitch = -0.08;
    }
  }

  _land() {
    this.landed = true;
    this.phase = 'done';
    this.audio.setEngine(0, false);
    const gearBonus = 100 * this.upg('gear');
    this.score += 200 + gearBonus;
    this.coinsEarned += 100;
    this.save.coins += 100; // landing bonus (gate coins were banked on pass)
    this.save.runs = (this.save.runs || 0) + 1;
    const grade = this._grade();
    if (!this.save.bestTime || this.runTime < this.save.bestTime) this.save.bestTime = this.runTime;
    const order = { S: 4, A: 3, B: 2, C: 1 };
    if (!this.save.bestGrade || order[grade] > order[this.save.bestGrade]) this.save.bestGrade = grade;
    saveSlot(this.slot, this.save);
    this._showResults(grade);
    this.show('results');
  }

  _grade() {
    const parTotal = GATES.reduce((s, g) => s + g.par, 0);
    const t = this.runTime;
    if (t <= parTotal * 0.95 && this.missed === 0 && this.lives === 3) return 'S';
    if (t <= parTotal * 1.15 && this.missed <= 1) return 'A';
    if (t <= parTotal * 1.45) return 'B';
    return 'C';
  }

  _showResults(grade) {
    $('grade').textContent = grade;
    $('gradeText').textContent = grade === 'S' ? 'Flawless ridge run — the valley salutes you.' :
      grade === 'A' ? 'Sharp flying, Cobalt 89. Nearly flawless.' :
      grade === 'B' ? 'Solid run. The gates forgive, the clock does not.' :
      'You landed. The mountain lets you try again.';
    $('chartBody').innerHTML = this.legTimes.map((l) =>
      `<tr><td>${l.leg} — ${GATES[l.leg - 1].name}</td><td>${fmtTime(l.time)}</td><td>${fmtTime(l.par)}</td><td>${l.ok ? '✓ Gate' : '✗ Missed'}</td></tr>`).join('') +
      `<tr><td><b>Landing</b></td><td colspan="2">${this.landed ? 'Touchdown at Alpine Summit' : '—'}</td><td>✓</td></tr>`;
    $('totalTime').textContent = fmtTime(this.runTime);
    $('finalScore').textContent = this.score;
    $('finalCoins').textContent = this.coinsEarned;
    const feats = [];
    if (this.missed === 0) feats.push('🏅 Clean Sweep — no gate missed');
    if (this.lives === 3) feats.push('🏅 Untouched — all 3 lives kept');
    if (this.fuel > 20) feats.push('🏅 Fuel to Spare');
    $('feats').textContent = feats.join(' · ') || 'No feats this run — fly again.';
  }

  crash() {
    this.lives--;
    this.audio.setEngine(0, false);
    if (this.lives <= 0) {
      this.flash('COBALT 89 DOWN', 'Out of lives — run over');
      setTimeout(() => { if (this.screen === 'flight') this.show('title'); }, 1800);
      return;
    }
    this.flash(`CRASH — RIDGE STRIKE`, `Life lost · ${this.lives} left · respawning at the gate`);
    // respawn just before the current gate
    const g = GATES[Math.min(this.gateIdx, GATES.length - 1)];
    const back = g.pos[2] + 160;
    this.plane.pos = [courseX(back), Math.max(g.pos[1], terrainHeight(courseX(back), back) + 60), back];
    this.plane.yaw = 0; this.plane.pitch = 0; this.plane.roll = 0;
    this.crashCooldown = 3;
  }

  // ---- HUD ----
  _updateHUD() {
    const p = this.plane;
    const g = GATES[Math.min(this.gateIdx, GATES.length - 1)];
    $('objective').textContent = this.phase === 'final' ? 'FINAL — Land on the runway' :
      `GATE ${this.gateIdx + 1}/7 — ${g.name}`;
    const distM = Math.hypot(p.pos[0] - g.pos[0], p.pos[1] - g.pos[1], p.pos[2] - g.pos[2]);
    $('dist').textContent = (distM * 0.00054).toFixed(2) + ' NM';
    $('score').textContent = this.score;
    $('coins').textContent = this.save.coins;
    const hdg = ((Math.atan2(-Math.sin(p.yaw), -Math.cos(p.yaw)) * 180 / Math.PI) + 360) % 360;
    $('hdg').textContent = String(Math.round(hdg)).padStart(3, '0');
    $('legname').textContent = this.phase === 'final' ? 'FINAL APPROACH' : g.name.toUpperCase();
    // compass strip
    const strip = $('strip');
    let html = '';
    for (let d = -45; d <= 45; d += 15) {
      const left = 50 + d / 90 * 100;
      if (left < 10 || left > 90) continue; // keep edge labels out entirely
      const a = ((Math.round(hdg) + d) % 360 + 360) % 360;
      const card = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[a];
      html += `<span class="${card ? 'card' : ''}" style="left:${left}%">${card || a}</span>`;
    }
    strip.innerHTML = html;
    const fuelPct = Math.round(this.fuel / this.fuelMax * 100);
    $('fuelbar').style.width = fuelPct + '%';
    $('fuelv').textContent = fuelPct + '%';
    $('thrbar').style.width = p.throttle + '%';
    $('lives').textContent = '♥'.repeat(Math.max(this.lives, 0)) + '♡'.repeat(Math.max(3 - this.lives, 0));
    $('ias').textContent = Math.round(p.speed) + ' KTS';
    $('alt').textContent = Math.round(p.pos[1] * 3.28) + ' FT';
    $('thr').textContent = Math.round(p.throttle) + '%';
    $('gforce').textContent = p.g.toFixed(1) + ' G';
    $('vs').textContent = Math.round(p.vs) + ' FPM';
    $('time').textContent = fmtTime(this.runTime);
    $('par').textContent = fmtTime(g.par);
    $('thrbig').textContent = Math.round(p.throttle) + '%';
    $('thrarc').style.strokeDashoffset = String(289 * (1 - p.throttle / 100));
    if (this.view === 'cockpit') {
      const setNeedle = (id, frac) => { $(id).style.transform = `translateX(-50%) rotate(${-120 + frac * 240}deg)`; };
      setNeedle('nIAS', clamp(p.speed / 360, 0, 1));
      setNeedle('nALT', clamp((p.pos[1] * 3.28) / 12000, 0, 1));
      setNeedle('nTHR', p.throttle / 100);
      setNeedle('nHDG', hdg / 360);
      setNeedle('nVS', clamp(p.vs / 3000 * 0.5 + 0.5, 0, 1));
      $('vIAS').textContent = Math.round(p.speed);
      $('vALT').textContent = Math.round(p.pos[1] * 3.28);
      $('vTHR').textContent = Math.round(p.throttle) + '%';
      $('vHDG').textContent = String(Math.round(hdg)).padStart(3, '0');
      $('vVS').textContent = Math.round(p.vs);
    }
  }

  // ---- camera + render ----
  _camera() {
    const p = this.plane;
    const fwd = [-Math.sin(p.yaw) * Math.cos(p.pitch), Math.sin(p.pitch), -Math.cos(p.yaw) * Math.cos(p.pitch)];
    if (this.view === 'cockpit') {
      const eye = [p.pos[0] + fwd[0] * 1.5, p.pos[1] + 0.9, p.pos[2] + fwd[2] * 1.5];
      return { eye, center: [p.pos[0] + fwd[0] * 60, p.pos[1] + fwd[1] * 60, p.pos[2] + fwd[2] * 60] };
    }
    const back = 22, up = 7.5;
    const eye = [p.pos[0] - fwd[0] * back, p.pos[1] - fwd[1] * back + up, p.pos[2] - fwd[2] * back];
    // keep the camera out of the mountain
    const minY = terrainHeight(eye[0], eye[2]) + 4;
    if (eye[1] < minY) eye[1] = minY;
    return {
      eye,
      center: [p.pos[0] + fwd[0] * 40, p.pos[1] + fwd[1] * 40, p.pos[2] + fwd[2] * 40],
    };
  }

  _ghostPos(t) {
    // RAJAWALI flies the same course, ~250 units ahead of the player, looping
    const gz = 100 - ((t * 26) % 2300);
    const gx = courseX(gz);
    const gy = 110 + 45 * Math.sin(t * 0.4);
    const yaw = Math.atan2(-(courseX(gz - 20) - gx), 20);
    return { pos: [gx, gy, gz], yaw, pitch: 0.02 * Math.sin(t * 0.5), roll: 0.35 * Math.sin(t * 0.3) };
  }

  render() {
    const w = this.canvas.clientWidth || 1280, h = this.canvas.clientHeight || 720;
    this.renderer.resize(w, h);
    const t = this.shotMode ? this.shotTime : this.time;
    let cam, jetVisible = true;
    if (this.shotMode === 'title' || this.screen === 'title' || this.screen === 'hangar' || this.screen === 'map' || this.screen === 'briefing' || this.screen === 'results') {
      // slow orbit over the valley for menu backdrops
      const a = t * 0.05;
      cam = { eye: [Math.sin(a) * 700, 360, -900 + Math.cos(a) * 500], center: [0, 120, -1000] };
      jetVisible = false;
    } else {
      cam = this._camera();
      if (this.view === 'cockpit') jetVisible = false;
    }
    const rings = GATES.map((g, i) => ({
      pos: g.pos,
      state: this.phase === 'done' ? 'done' : i < this.gateIdx ? 'done' : i === this.gateIdx ? 'next' : 'later',
    }));
    const heliBob = Math.sin(t * 1.2) * 3;
    this.renderer.draw({
      cam, weather: this.weather, time: t,
      jet: { pos: this.plane.pos, yaw: this.plane.yaw, pitch: this.plane.pitch, roll: this.plane.roll, visible: jetVisible, burner: this.plane.throttle > 70 && this.screen === 'flight' },
      ghost: this._ghostPos(t),
      heli: { pos: [LAKE.x + 130, 48 + heliBob, LAKE.z + 70] },
      rings,
    });
  }

  frame(ts) {
    const dt = Math.min((ts - this.lastTs) / 1000 || 0.016, 0.05);
    this.lastTs = ts;
    try { this.update(dt); } catch (e) { this.exceptions.push(String(e && e.message || e)); }
    try { this.render(); } catch (e) { this.exceptions.push(String(e && e.message || e)); }
    requestAnimationFrame((t) => this.frame(t));
  }

  start() {
    // ?shot= hook: fixed seeded states for screenshots
    const q = new URLSearchParams(location.search);
    const shot = q.get('shot');
    if (shot) {
      this.shotMode = shot;
      this.shotTime = 8.0;
      this.weather = 0;
      this.slot = 1;
      // fixed seeded state: a fresh pilot, so screenshots are identical in
      // every browser regardless of localStorage history
      this.save = { coins: 0, upgrades: {}, bestGrade: null, bestTime: null, runs: 0 };
      if (shot === 'play') {
        this.resetRun();
        this.plane.pos = [courseX(-560), 96, -560];
        this.plane.yaw = 0.06; this.plane.roll = -0.45; this.plane.pitch = 0.02; this.plane.throttle = 72;
        this.gateIdx = 1; this.screen = 'flight';
        this.show('flight');
      } else if (shot === 'cockpit') {
        this.resetRun();
        this.plane.pos = [courseX(-1000), 155, -1000];
        this.plane.yaw = -0.04; this.plane.roll = 0.1; this.plane.pitch = 0.0; this.plane.throttle = 65;
        this.gateIdx = 2; this.view = 'cockpit'; this.screen = 'flight';
        this.show('flight');
        this._updateHUD();
      } else if (shot === 'landing') {
        this.resetRun();
        this.plane.pos = [4, 75, -1930];
        this.plane.yaw = 0; this.plane.pitch = -0.06; this.plane.roll = 0; this.plane.throttle = 45;
        this.gateIdx = 6; this.phase = 'final'; this.screen = 'flight';
        this.show('flight');
        this._updateHUD();
      } else if (shot === 'title') {
        this.screen = 'title';
        this.show('title');
      }
      document.title = 'shot:' + shot;
      // render a few frames then stay on the fixed scene
      this.render();
      requestAnimationFrame((t) => this.frame(t));
      return;
    }
    this.show('title');
    requestAnimationFrame((t) => this.frame(t));
  }

  // ---- input ----
  _wireKeys() {
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      this.keys[e.code] = true;
      this.audio.ensure();
      if (e.code === 'KeyC') this.toggleView();
      if (e.code === 'KeyM') this.toggleMute();
      if (e.code === 'KeyV') { this.weather = (this.weather + 1) % WEATHERS.length; if (this.screen === 'title') this._buildTitleUI(); }
      if (e.code === 'KeyP' && this.screen === 'flight') this.show('title');
    });
    window.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    document.querySelectorAll('#touch button').forEach((b) => {
      const k = b.dataset.k;
      b.addEventListener('pointerdown', () => { this.keys[k] = true; this.audio.ensure(); });
      b.addEventListener('pointerup', () => { this.keys[k] = false; });
      b.addEventListener('pointerleave', () => { this.keys[k] = false; });
    });
  }

  toggleView() {
    this.view = this.view === 'chase' ? 'cockpit' : 'chase';
    $('cockpit').classList.toggle('hidden', !(this.screen === 'flight' && this.view === 'cockpit'));
    $('hud').classList.toggle('cockpit-mode', this.screen === 'flight' && this.view === 'cockpit');
    $('btnView').textContent = this.view === 'cockpit' ? '✈ Chase [C]' : '✈ Cockpit [C]';
  }

  toggleMute() {
    this.audio.setMuted(!this.audio.muted);
    $('btnMute').textContent = this.audio.muted ? '🔇 Muted [M]' : '🔊 Sound [M]';
  }

  _wireButtons() {
    $('btnTakeoff').onclick = () => this.startFlight();
    $('btnBackTitle').onclick = () => this.show('title');
    $('btnFlyAgain').onclick = () => this.startFlight();
    $('btnToHangar').onclick = () => this.show('hangar');
    $('btnToTitle2').onclick = () => this.show('title');
    $('btnHangarTitle').onclick = () => this.show('hangar');
    $('btnMapTitle').onclick = () => this.show('map');
    $('btnHangarFly').onclick = () => this.startFlight();
    $('btnHangarBack').onclick = () => this.show('title');
    $('btnMapFly').onclick = () => this.startFlight();
    $('btnMapBack').onclick = () => this.show('title');
    $('btnView').onclick = () => this.toggleView();
    $('btnMute').onclick = () => this.toggleMute();
    $('btnWeather').onclick = () => { this.weather = (this.weather + 1) % WEATHERS.length; };
    $('btnQuit').onclick = () => { this.audio.setEngine(0, false); this.show('title'); };
  }
}
