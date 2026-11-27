// game.js — Cobalt Ridge: Seven Gates Over the Mirror Lake.
// A hand-written WebGL1 ring-run flight game: 7 legs over an alpine valley
// with a blue mirror lake, patchwork fields and an alpine airbase.
// Part 1: state, flight model, gates, screens, save slots, hangar, input.
import { clamp, lerp, smoothstep, mulberry32, mat4Identity, mat4Multiply, mat4Perspective, mat4LookAt, mat4Translate, mat4RotateY, mat4RotateX, mat4RotateZ, mat4Scale, mat4Model, vec3Normalize, formatTime } from './util.js';
import { createContext, makePrograms, drawLitMesh, drawTexQuad, MeshBuilder, IDENTITY } from './glcore.js';
import { WATER_Y, LAKE, LEGS, GATES, START_POS, RUNWAY, WEATHERS, terrainHeight, buildWorld, roadPoint } from './world.js';
import { buildJet, buildGateRing, buildCoin, buildHeli } from './aircraft.js';
import { AudioEngine } from './audio.js';

export const GAME_VERSION = 'r3e-photoreal';

export const CREW = [
  { name: 'Andra "Langit" Pratama', role: 'Pilot — you', quote: '"Seven gates, one lake, no shortcuts. Fly it clean."' },
  { name: 'Sinta "Menara" Wijaya', role: 'Tower controller', quote: '"Cobalt 89, cleared for takeoff. Seven gates to the mirror lake — fly safe."' },
  { name: 'Ratna "Puncak" Sari', role: 'Base commander', quote: '"The ridge does not forgive sloppy turns. Respect it, and it lets you through."' },
  { name: 'Dewi "Jangkar" Lestari', role: 'Mechanic', quote: '"Engines are warm, livery is fresh. Bring her home in one piece."' },
];

export const UPGRADES = [
  { id: 'engine2', name: 'Engine Mk II', desc: '+12% top speed', price: 400 },
  { id: 'engine3', name: 'Engine Mk III', desc: '+25% top speed', price: 900 },
  { id: 'fuel', name: 'Fuel Tank XL', desc: '+40% fuel capacity', price: 350 },
  { id: 'handling', name: 'Handling Fins', desc: '+25% turn rate', price: 300 },
  { id: 'instruments', name: 'Instruments Pro', desc: '+15% gate score', price: 250 },
  { id: 'livery', name: 'Cobalt Livery', desc: 'Racing stripes, +5% score', price: 200 },
  { id: 'burner', name: 'Afterburner Plus', desc: '+8% speed, bigger flames', price: 500 },
  { id: 'airframe', name: 'Airframe Light', desc: '−20% fuel burn', price: 450 },
];

export const RADIO_LINES = {
  takeoff: 'MENARA: Cobalt 89, cleared for takeoff. Seven gates to the mirror lake — fly safe.',
  gate: 'MENARA: Gate clear! Nice flying, Cobalt 89.',
  lake: 'PUNCAK: Lake Crossing ahead — keep it low over the blue water.',
  snow: 'PUNCAK: Snow Peak is cold and tight. Watch the rocks.',
  runway: 'MENARA: Runway in sight. Gear down, throttle easy.',
  crash: 'MENARA: Cobalt 89, we lost you on the ridge! One life down — get back up there.',
  land: 'PUNCAK: Wheels down! Beautiful landing, Cobalt 89.',
  coin: 'JANGKAR: Coin banked. The hangar thanks you.',
};

const $ = (id) => document.getElementById(id);

export const S = {
  screen: 'title',
  gl: null, programs: null, world: null, jet: null, gateRings: null, coinMesh: null, heli: null, carMeshes: [],
  pos: [0, 165, -1500], heading: 0.17, pitch: 0, bank: 0,
  speed: 0, throttle: 0.55, fuel: 100, fuelMax: 100,
  lives: 3, gateIndex: 0, score: 0, coins: 0, coinsRun: 0,
  legStart: 0, legTimes: [], totalTime: 0, flying: false,
  cockpit: false, weather: 0, paused: false,
  simTime: 0, frameCount: 0, shotMode: null, shotReady: false,
  keys: {}, damage: 0, airborne: false, vertSpeed: 0, gForce: 1,
  upgrades: {}, bestGrade: '-', bestTime: null, slot: 1,
  rivalT: 0, coinPositions: [], coinTaken: [],
  radioUntil: 0, invulnUntil: 0,
  camPos: [0, 200, -1600], viewMat: mat4Identity(), projMat: mat4Identity(), viewProj: mat4Identity(),
  mapImage: null,
};

function saveKey(slot) { return 'cobalt-ridge-save-v' + slot; }

export function loadSave(slot) {
  try {
    const raw = localStorage.getItem(saveKey(slot));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) { return null; }
}

export function persistSave() {
  try {
    localStorage.setItem(saveKey(S.slot), JSON.stringify({
      coins: S.coins, upgrades: S.upgrades, bestGrade: S.bestGrade, bestTime: S.bestTime,
    }));
  } catch (e) { /* storage unavailable */ }
}

export function applySave(data) {
  if (!data) return;
  S.coins = data.coins || 0;
  S.upgrades = data.upgrades || {};
  S.bestGrade = data.bestGrade || '-';
  S.bestTime = data.bestTime || null;
}

function hasUpgrade(id) { return !!S.upgrades[id]; }
function speedFactor() {
  let f = 1;
  if (hasUpgrade('engine2')) f *= 1.12;
  if (hasUpgrade('engine3')) f *= 1.25;
  if (hasUpgrade('burner')) f *= 1.08;
  return f;
}
function turnFactor() { return hasUpgrade('handling') ? 1.25 : 1; }
function fuelBurnFactor() { return hasUpgrade('airframe') ? 0.8 : 1; }
function scoreFactor() {
  let f = 1;
  if (hasUpgrade('instruments')) f *= 1.15;
  if (hasUpgrade('livery')) f *= 1.05;
  return f;
}

export function showRadio(text, secs) {
  const box = $('radio-box');
  const txt = $('radio-text');
  if (!box) return;
  if (txt) txt.textContent = text;
  else box.textContent = text;
  box.classList.add('show');
  S.radioUntil = S.simTime + (secs || 5);
}

function gateTarget() {
  if (S.gateIndex < GATES.length) return GATES[S.gateIndex];
  return { x: RUNWAY.x, y: RUNWAY.y + 8, z: 1700 };
}

function headingTo(tx, tz) {
  return Math.atan2(tx - S.pos[0], tz - S.pos[2]);
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function buildCoins() {
  S.coinPositions = [];
  S.coinTaken = [];
  for (let i = 0; i < GATES.length; i++) {
    const a = i === 0 ? START_POS : GATES[i - 1];
    const b = GATES[i];
    for (let k = 1; k <= 3; k++) {
      const t = k / 4;
      const side = (k % 2 === 0) ? 26 : -26;
      S.coinPositions.push({
        x: lerp(a.x, b.x, t) + side,
        y: lerp(a.y, b.y, t) + 4,
        z: lerp(a.z, b.z, t),
      });
      S.coinTaken.push(false);
    }
  }
  for (let k = 0; k < 3; k++) {
    S.coinPositions.push({ x: (k - 1) * 14, y: 62, z: 1560 + k * 90 });
    S.coinTaken.push(false);
  }
}

export function startFlight() {
  S.pos = [START_POS.x, START_POS.y, START_POS.z];
  S.heading = headingTo(GATES[0].x, GATES[0].z);
  S.pitch = 0; S.bank = 0; S.speed = 90; S.throttle = 0.62;
  S.fuel = S.fuelMax; S.lives = 3; S.gateIndex = 0;
  S.score = 0; S.coinsRun = 0; S.legTimes = []; S.totalTime = 0;
  S.legStart = 0; S.flying = true; S.damage = 0; S.paused = false;
  S.invulnUntil = 1.5;
  buildCoins();
  showScreen('flight');
  showRadio(RADIO_LINES.takeoff, 6);
  AudioEngine.ensure();
  AudioEngine.startTheme();
}

function respawn() {
  const g = S.gateIndex === 0 ? START_POS : GATES[S.gateIndex - 1];
  const next = gateTarget();
  S.pos = [g.x, g.y + 12, g.z];
  S.heading = headingTo(next.x, next.z);
  S.pitch = 0; S.bank = 0; S.speed = 100; S.throttle = 0.6;
  S.fuel = Math.max(S.fuel, 45);
  S.invulnUntil = S.totalTime + 1.5;
  S.flying = true;
}

function crash() {
  S.lives -= 1;
  S.damage = Math.min(100, S.damage + 34);
  AudioEngine.thud();
  showRadio(RADIO_LINES.crash, 5);
  if (S.lives <= 0) {
    finishRun(false);
  } else {
    respawn();
  }
}

function passGate() {
  const leg = LEGS[S.gateIndex];
  const legTime = S.totalTime - S.legStart;
  S.legTimes.push(legTime);
  S.legStart = S.totalTime;
  const bonus = Math.max(0, Math.round((leg.par - legTime) * 40));
  S.score += Math.round((1000 + bonus) * scoreFactor());
  S.fuel = Math.min(S.fuelMax, S.fuel + 15);
  AudioEngine.chime();
  S.gateIndex += 1;
  if (S.gateIndex === 2) showRadio(RADIO_LINES.lake, 5);
  else if (S.gateIndex === 4) showRadio(RADIO_LINES.snow, 5);
  else if (S.gateIndex === 6) showRadio(RADIO_LINES.runway, 5);
  else showRadio(RADIO_LINES.gate, 4);
  if (S.gateIndex >= GATES.length) {
    showRadio(RADIO_LINES.runway, 6);
  }
}

function finishRun(landed) {
  S.flying = false;
  AudioEngine.setHum(0, false);
  const totalPar = LEGS.reduce((a, l) => a + l.par, 0);
  let grade = 'C';
  if (landed && S.gateIndex >= GATES.length) {
    if (S.totalTime < totalPar * 0.95) grade = 'S';
    else if (S.totalTime < totalPar * 1.1) grade = 'A';
    else if (S.totalTime < totalPar * 1.35) grade = 'B';
  }
  S.coins += S.coinsRun;
  if (landed) S.score += Math.round(2000 + S.fuel * 10);
  const order = { '-': 0, C: 1, B: 2, A: 3, S: 4 };
  if (order[grade] > order[S.bestGrade]) S.bestGrade = grade;
  if (S.bestTime === null || S.totalTime < S.bestTime) S.bestTime = S.totalTime;
  persistSave();
  if (landed) { showRadio(RADIO_LINES.land, 6); AudioEngine.chime(); }
  renderResults(grade, landed);
  showScreen('results');
}

function updateFlight(dt) {
  if (!S.flying || S.paused) return;
  S.totalTime += dt;
  const target = gateTarget();
  const dx = target.x - S.pos[0], dy = target.y - S.pos[1], dz = target.z - S.pos[2];
  const dist = Math.hypot(dx, dy, dz);
  const desiredHeading = Math.atan2(dx, dz);
  const headingErr = wrapAngle(desiredHeading - S.heading);

  const k = S.keys;
  const bankInput = (k.ArrowLeft || k.KeyA ? -1 : 0) + (k.ArrowRight || k.KeyD ? 1 : 0);
  const pitchInput = (k.ArrowUp || k.KeyW ? 1 : 0) + (k.ArrowDown || k.KeyS ? -1 : 0);
  if (k.ShiftLeft || k.ShiftRight) S.throttle = clamp(S.throttle + dt * 0.45, 0, 1);
  if (k.ControlLeft || k.ControlRight) S.throttle = clamp(S.throttle - dt * 0.45, 0, 1);

  // Flight assist: gentle auto-bank and auto-pitch toward the next gate so
  // the course is flyable hands-off; player input always overrides.
  // Near a gate the jet eases off the throttle so turns tighten and the
  // descent onto the ring stays on the line.
  const nearGate = S.gateIndex < GATES.length ? clamp((320 - dist) / 320, 0, 1) : 0;
  const assistBank = clamp(headingErr * 2.2, -0.70, 0.70);
  const bankTarget = bankInput !== 0 ? bankInput * 0.72 : assistBank;
  S.bank = lerp(S.bank, bankTarget, clamp(dt * 2.4, 0, 1));
  const assistPitch = clamp((dy / Math.max(dist, 1)) * 1.8, -0.45, 0.38);
  const pitchTarget = pitchInput !== 0 ? pitchInput * 0.34 : assistPitch;
  S.pitch = lerp(S.pitch, pitchTarget, clamp(dt * 2.0, 0, 1));

  S.heading += S.bank * 1.15 * turnFactor() * dt;
  const targetSpeed = (55 + S.throttle * 145) * speedFactor() * (1 - 0.45 * nearGate);
  S.speed = lerp(S.speed, targetSpeed, clamp(dt * 0.55, 0, 1));
  const cp = Math.cos(S.pitch);
  S.vertSpeed = Math.sin(S.pitch) * S.speed;
  S.pos[0] += Math.sin(S.heading) * cp * S.speed * dt;
  S.pos[1] += S.vertSpeed * dt;
  S.pos[2] += Math.cos(S.heading) * cp * S.speed * dt;
  S.gForce = 1 + Math.abs(S.bank) * 0.85 + Math.abs(S.pitch) * 0.5;

  S.fuel = Math.max(0, S.fuel - dt * (0.22 + S.throttle * 0.55) * fuelBurnFactor());
  if (S.fuel <= 0) S.throttle = Math.max(0.25, S.throttle - dt * 0.2);

  const ground = terrainHeight(S.pos[0], S.pos[2]);
  S.airborne = S.pos[1] - ground > 8;

  if (S.gateIndex < GATES.length) {
    const g = GATES[S.gateIndex];
    const dGate = Math.hypot(S.pos[0] - g.x, S.pos[1] - g.y, S.pos[2] - g.z);
    if (dGate < 34) passGate();
  }

  for (let i = 0; i < S.coinPositions.length; i++) {
    if (S.coinTaken[i]) continue;
    const c = S.coinPositions[i];
    if (Math.hypot(S.pos[0] - c.x, S.pos[1] - c.y, S.pos[2] - c.z) < 14) {
      S.coinTaken[i] = true;
      S.coinsRun += 1;
      S.score += Math.round(50 * scoreFactor());
      if (S.coinsRun % 6 === 0) showRadio(RADIO_LINES.coin, 3);
    }
  }

  if (S.gateIndex >= GATES.length) {
    // Final approach: ease the throttle back unless the pilot holds it.
    if (!k.ShiftLeft && !k.ShiftRight) S.throttle = lerp(S.throttle, 0.32, clamp(dt * 0.5, 0, 1));
    const onRunway = Math.abs(S.pos[0] - RUNWAY.x) < 24 && S.pos[2] > RUNWAY.z0 && S.pos[2] < RUNWAY.z1;
    if (onRunway && S.pos[1] < RUNWAY.y + 14 && S.speed < 150) {
      finishRun(true);
      return;
    }
    if (S.pos[2] > RUNWAY.z1 + 120) {
      S.pos = [0, 130, 1150];
      S.heading = headingTo(0, 1700);
      S.pitch = -0.05; S.bank = 0; S.speed = 110;
    }
  }

  const floorY = inLakeArea(S.pos[0], S.pos[2]) ? Math.max(ground, WATER_Y) : ground;
  if (S.pos[1] < floorY + 2.5 && S.totalTime > S.invulnUntil) {
    crash();
    return;
  }
  if (Math.abs(S.pos[0]) > 1250 || S.pos[2] < -1680 || S.pos[2] > 2080) {
    S.heading = headingTo(target.x, target.z);
    S.pos[0] = clamp(S.pos[0], -1250, 1250);
    S.pos[2] = clamp(S.pos[2], -1680, 2080);
  }
  if (S.pos[1] > 900) S.pos[1] = 900;

  S.rivalT = (S.rivalT + dt * 0.008) % 1;
  AudioEngine.setHum(S.throttle, true);
}

function inLakeArea(x, z) {
  const ex = (x - LAKE.cx) / LAKE.rx, ez = (z - LAKE.cz) / LAKE.rz;
  return ex * ex + ez * ez < 1;
}

// --- Screens ---
const SCREENS = ['title', 'briefing', 'flight', 'results', 'hangar', 'map'];
export function showScreen(name) {
  S.screen = name;
  for (const s of SCREENS) {
    const el = $('screen-' + s);
    if (el) el.style.display = s === name ? 'block' : 'none';
  }
  const hud = $('hud');
  if (hud) hud.style.display = name === 'flight' ? 'block' : 'none';
  const ck = $('cockpit-overlay');
  if (ck) ck.style.display = name === 'flight' && S.cockpit ? 'block' : 'none';
  if (name === 'results') renderResults(S._lastGrade || 'C', S._lastLanded || false);
  if (name === 'hangar') renderHangar();
  if (name === 'map') drawMapScreen();
  if (name === 'title') renderTitle();
}

function starsFor(grade) {
  return grade === 'S' ? 3 : grade === 'A' ? 2 : 1;
}

function renderResults(grade, landed) {
  S._lastGrade = grade; S._lastLanded = landed;
  const stars = starsFor(grade);
  const starRow = '★'.repeat(stars) + '☆'.repeat(3 - stars);
  const el = $('results-body');
  if (!el) return;
  const rows = LEGS.map((leg, i) => {
    const t = S.legTimes[i];
    const tStr = t === undefined ? '—' : formatTime(t);
    const parStr = '0:' + String(leg.par).padStart(2, '0');
    const mark = t !== undefined && t <= leg.par ? '✓' : (t !== undefined ? '·' : '—');
    return '<div class="leg-row"><span>' + (i + 1) + '. ' + leg.name + '</span><span>' + tStr + '</span><span>par ' + parStr + '</span><span>' + mark + '</span></div>';
  }).join('');
  const feats = [];
  if (S.gateIndex >= GATES.length) feats.push('All 7 gates cleared');
  if (S.lives === 3) feats.push('No crashes — clean sortie');
  if (S.coinsRun >= 10) feats.push('Coin collector (' + S.coinsRun + ' coins)');
  if (grade === 'S') feats.push('Perfect run — Cobalt Ace');
  if (!landed) feats.push('Run ended early — the ridge won this time');
  el.innerHTML =
    '<div class="results-head">' + (landed ? 'LANDED — RUNWAY 09' : 'RUN OVER') + '</div>' +
    '<div class="grade-big">' + grade + '</div>' +
    '<div class="stars-big">' + starRow + '</div>' +
    '<div class="results-line">Time ' + formatTime(S.totalTime) + ' &nbsp;·&nbsp; Score ' + S.score.toLocaleString('en-US') + ' &nbsp;·&nbsp; Coins +' + S.coinsRun + ' &nbsp;·&nbsp; Lives ' + S.lives + '/3</div>' +
    '<div class="leg-chart">' + rows + '</div>' +
    '<div class="feats">' + feats.map((f) => '<span class="feat">✦ ' + f + '</span>').join('') + '</div>';
}

function renderTitle() {
  const el = $('title-legs');
  if (el) {
    el.innerHTML = LEGS.map((leg, i) =>
      '<div class="title-leg"><span class="leg-num">' + (i + 1) + '</span><span>' + leg.name + '</span><span class="leg-par">par 0:' + String(leg.par).padStart(2, '0') + '</span></div>').join('');
  }
  const crewEl = $('title-crew');
  if (crewEl) {
    crewEl.innerHTML = CREW.map((c) =>
      '<div class="crew-row"><b>' + c.name + '</b><i>' + c.role + '</i><span>' + c.quote + '</span></div>').join('');
  }
  const best = $('title-best');
  if (best) best.textContent = 'Best grade: ' + S.bestGrade + (S.bestTime !== null ? ' · Best time ' + formatTime(S.bestTime) : '') + ' · Coins: ' + S.coins;
}

function renderHangar() {
  const el = $('hangar-grid');
  if (!el) return;
  el.innerHTML = UPGRADES.map((u) => {
    const owned = hasUpgrade(u.id);
    const afford = S.coins >= u.price;
    return '<div class="shop-item' + (owned ? ' owned' : '') + '">' +
      '<b>' + u.name + '</b><span>' + u.desc + '</span>' +
      '<button data-upgrade="' + u.id + '" ' + (owned || !afford ? 'disabled' : '') + '>' +
      (owned ? 'INSTALLED ✓' : 'BUY — ' + u.price + ' coins') + '</button></div>';
  }).join('');
  const coinsEl = $('hangar-coins');
  if (coinsEl) coinsEl.textContent = 'Hangar coins: ' + S.coins;
  el.querySelectorAll('button[data-upgrade]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const u = UPGRADES.find((x) => x.id === btn.dataset.upgrade);
      if (!u || hasUpgrade(u.id) || S.coins < u.price) return;
      S.coins -= u.price;
      S.upgrades[u.id] = true;
      persistSave();
      AudioEngine.click();
      renderHangar();
    });
  });
}

function drawMapScreen() {
  const cv = $('map-canvas');
  if (!cv) return;
  drawMiniMap(cv, 560, 380, true);
}

// Mini-map / map-screen renderer shared by the HUD mini-map and the map screen.
export function drawMiniMap(cv, w, h, big) {
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  if (!S.mapImage) {
    const off = document.createElement('canvas');
    off.width = 140; off.height = 200;
    const octx = off.getContext('2d');
    const img = octx.createImageData(140, 200);
    for (let j = 0; j < 200; j++) {
      for (let i = 0; i < 140; i++) {
        const x = -1350 + (i / 140) * 2700;
        const z = -1750 + (j / 200) * 3900;
        const hh = terrainHeight(x, z);
        let r, g, b;
        const ex = (x - LAKE.cx) / LAKE.rx, ez = (z - LAKE.cz) / LAKE.rz;
        if (ex * ex + ez * ez < 1) { r = 20; g = 90; b = 190; }
        else if (hh > 480) { r = 225; g = 228; b = 235; }
        else if (hh > 300) { r = 120; g = 118; b = 112; }
        else if (hh > 120) { r = 60; g = 110; b = 52; }
        else { r = 74; g = 140; b = 62; }
        const k = (j * 140 + i) * 4;
        img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    S.mapImage = off;
  }
  ctx.drawImage(S.mapImage, 0, 0, w, h);
  const mx = (x) => ((x + 1350) / 2700) * w;
  const mz = (z) => ((z + 1750) / 3900) * h;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = big ? 2 : 1.5;
  ctx.beginPath();
  ctx.moveTo(mx(START_POS.x), mz(START_POS.z));
  for (const g of GATES) ctx.lineTo(mx(g.x), mz(g.z));
  ctx.lineTo(mx(RUNWAY.x), mz(1700));
  ctx.stroke();
  ctx.strokeStyle = '#111';
  ctx.lineWidth = big ? 4 : 3;
  ctx.beginPath();
  ctx.moveTo(mx(RUNWAY.x), mz(RUNWAY.z0));
  ctx.lineTo(mx(RUNWAY.x), mz(RUNWAY.z1));
  ctx.stroke();
  GATES.forEach((g, i) => {
    ctx.fillStyle = i < S.gateIndex ? '#3fae5a' : i === S.gateIndex ? '#ffe600' : '#9fe870';
    ctx.beginPath();
    ctx.arc(mx(g.x), mz(g.z), big ? 6 : 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
  });
  const px = mx(S.pos[0]), py = mz(S.pos[2]);
  ctx.save();
  ctx.translate(px, py);
  // Map: +x right, +z down. Triangle points up; rotate so the nose follows heading.
  ctx.rotate(Math.PI - S.heading);
  ctx.fillStyle = '#ff5a1f';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, -8); ctx.lineTo(5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5, 6); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();
  if (big) {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText('COBALT RIDGE — COURSE MAP', 10, 18);
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText('Yellow = next gate · Green = cleared · Red = your jet', 10, h - 10);
  }
}

// --- Input ---
function bindInput() {
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyC') { toggleCockpit(); return; }
    if (e.code === 'KeyM') { toggleMute(); return; }
    if (e.code === 'KeyV') { cycleWeather(); return; }
    if (e.code === 'KeyP') { S.paused = !S.paused; showRadio(S.paused ? 'Paused — press P to resume.' : 'Resumed.', 2); return; }
    S.keys[e.code] = true;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => { S.keys[e.code] = false; });
  window.addEventListener('blur', () => { S.keys = {}; });

  const bindBtn = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bindBtn('btn-start', () => { AudioEngine.ensure(); AudioEngine.click(); showScreen('briefing'); });
  bindBtn('btn-fly', () => { AudioEngine.click(); startFlight(); });
  bindBtn('btn-briefing-back', () => showScreen('title'));
  bindBtn('btn-results-again', () => { AudioEngine.click(); startFlight(); });
  bindBtn('btn-results-hangar', () => showScreen('hangar'));
  bindBtn('btn-results-map', () => showScreen('map'));
  bindBtn('btn-results-title', () => showScreen('title'));
  bindBtn('btn-hangar-back', () => showScreen('title'));
  bindBtn('btn-map-back', () => showScreen('title'));
  bindBtn('btn-cockpit', () => toggleCockpit());
  bindBtn('btn-sound', () => toggleMute());
  bindBtn('btn-weather', () => cycleWeather());
  bindBtn('btn-quit', () => { S.flying = false; AudioEngine.setHum(0, false); showScreen('title'); });
  document.querySelectorAll('.slot-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const slot = parseInt(btn.dataset.slot, 10);
      S.slot = slot;
      const data = loadSave(slot);
      if (data) { applySave(data); showRadio('Save slot ' + slot + ' loaded.', 3); }
      else { S.coins = 0; S.upgrades = {}; S.bestGrade = '-'; S.bestTime = null; persistSave(); showRadio('Save slot ' + slot + ' — fresh start.', 3); }
      document.querySelectorAll('.slot-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderTitle();
      AudioEngine.click();
    });
  });
  const hold = (id, code) => {
    const el = $(id);
    if (!el) return;
    const on = (e) => { e.preventDefault(); S.keys[code] = true; };
    const off = () => { S.keys[code] = false; };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointerleave', off);
  };
  hold('ctl-bank-l', 'ArrowLeft');
  hold('ctl-bank-r', 'ArrowRight');
  hold('ctl-climb', 'ArrowUp');
  hold('ctl-descend', 'ArrowDown');
  hold('ctl-throttle-up', 'ShiftLeft');
  hold('ctl-throttle-down', 'ControlLeft');
}

export function toggleCockpit() {
  S.cockpit = !S.cockpit;
  const ck = $('cockpit-overlay');
  if (ck) ck.style.display = S.screen === 'flight' && S.cockpit ? 'block' : 'none';
  const btn = $('btn-cockpit');
  if (btn) btn.textContent = S.cockpit ? '✈ Chase [C]' : '✈ Cockpit [C]';
  AudioEngine.click();
}

export function toggleMute() {
  AudioEngine.ensure();
  AudioEngine.setMuted(!AudioEngine.muted);
  const btn = $('btn-sound');
  if (btn) btn.textContent = AudioEngine.muted ? '🔇 Sound [M]' : '🔊 Sound [M]';
}

export function cycleWeather() {
  S.weather = (S.weather + 1) % WEATHERS.length;
  showRadio('Weather: ' + WEATHERS[S.weather].name, 3);
  AudioEngine.click();
}

// --- Rendering ---
function forwardVector() {
  const cp = Math.cos(S.pitch);
  return [Math.sin(S.heading) * cp, Math.sin(S.pitch), Math.cos(S.heading) * cp];
}

function computeCamera() {
  const f = forwardVector();
  let eye, center;
  if (S.cockpit) {
    eye = [S.pos[0] + f[0] * 1.6, S.pos[1] + 1.15, S.pos[2] + f[2] * 1.6];
    center = [S.pos[0] + f[0] * 140, S.pos[1] + f[1] * 140 + 1, S.pos[2] + f[2] * 140];
  } else {
    const back = 15.5, up = 5.2;
    eye = [
      S.pos[0] - f[0] * back - Math.cos(S.heading) * S.bank * 3.5,
      S.pos[1] - f[1] * back + up,
      S.pos[2] - f[2] * back + Math.sin(S.heading) * S.bank * 3.5,
    ];
    center = [S.pos[0] + f[0] * 42, S.pos[1] + f[1] * 42 + 1.5, S.pos[2] + f[2] * 42];
  }
  S.camPos = eye;
  S.viewMat = mat4LookAt(eye, center, [0, 1, 0]);
  S.viewProj = mat4Multiply(S.projMat, S.viewMat);
  return { eye, center };
}

function projectPoint(p) {
  const m = S.viewProj;
  const x = p[0], y = p[1], z = p[2];
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
  const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
  const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (cw <= 0.01) return null;
  return {
    x: (cx / cw * 0.5 + 0.5) * 1280,
    y: (0.5 - cy / cw * 0.5) * 720,
  };
}

function litOpts(w, extra) {
  const base = {
    sunDir: w.sunDir, fogColor: w.fogColor, camPos: S.camPos,
    fogNear: w.fogNear, fogFar: w.fogFar, time: S.simTime,
  };
  return Object.assign(base, extra || {});
}

function drawBillboard(gl, prog, tex, center, w, h, tint, alpha, additive) {
  const v = S.viewMat;
  const right = [v[0], v[4], v[8]];
  const up = [v[1], v[5], v[9]];
  const hw = w / 2, hh = h / 2;
  const c = [];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const uvs = [[0, 1], [1, 1], [1, 0], [0, 0]];
  for (let i = 0; i < 4; i++) {
    const [sx, sy] = corners[i];
    c.push(
      center[0] + right[0] * sx * hw + up[0] * sy * hh,
      center[1] + right[1] * sx * hw + up[1] * sy * hh,
      center[2] + right[2] * sx * hw + up[2] * sy * hh,
      uvs[i][0], uvs[i][1],
    );
  }
  S.world.quad.update(c);
  drawTexQuad(gl, prog, S.world.quad, S.projMat, S.viewMat, IDENTITY, tex, tint, alpha, additive);
}

function coursePointAt(t) {
  const pts = [[START_POS.x, START_POS.y, START_POS.z]];
  for (const g of GATES) pts.push([g.x, g.y, g.z]);
  pts.push([RUNWAY.x, RUNWAY.y + 10, 1700]);
  const total = pts.length - 1;
  const ft = clamp(t, 0, 0.9999) * total;
  const i = Math.floor(ft), f = ft - i;
  const a = pts[i], b = pts[i + 1];
  return [lerp(a[0], b[0], f), lerp(a[1], b[1], f) + 14, lerp(a[2], b[2], f)];
}

function render(gl) {
  const w = WEATHERS[S.weather];
  const prog = S.programs;
  const canvas = gl.canvas;
  if (canvas.width !== 1280 || canvas.height !== 720) {
    canvas.width = 1280; canvas.height = 720;
  }
  gl.viewport(0, 0, 1280, 720);
  gl.clearColor(w.horizon[0], w.horizon[1], w.horizon[2], 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  S.projMat = mat4Perspective(1.05, 1280 / 720, 0.5, 9000);

  let eye, center;
  if (S.screen === 'flight') {
    const cam = computeCamera();
    eye = cam.eye; center = cam.center;
  } else {
    // Slow orbit over the valley for menus and title.
    const a = S.simTime * 0.03;
    eye = [Math.sin(a) * 950, 520, Math.cos(a) * 950 - 100];
    center = [0, 140, 100];
    S.camPos = eye;
    S.viewMat = mat4LookAt(eye, center, [0, 1, 0]);
    S.viewProj = mat4Multiply(S.projMat, S.viewMat);
  }

  // Sky dome first (depth test off, z pinned to far plane by the shader).
  gl.disable(gl.DEPTH_TEST);
  gl.depthMask(false);
  gl.useProgram(prog.sky.program);
  gl.uniformMatrix4fv(prog.sky.uniforms.uProj, false, S.projMat);
  gl.uniformMatrix4fv(prog.sky.uniforms.uView, false, S.viewMat);
  gl.uniform3fv(prog.sky.uniforms.uSunDir, w.sunDir);
  gl.uniform3fv(prog.sky.uniforms.uZenith, w.zenith);
  gl.uniform3fv(prog.sky.uniforms.uHorizon, w.horizon);
  gl.uniform3fv(prog.sky.uniforms.uSunColor, w.sunColor);
  gl.bindBuffer(gl.ARRAY_BUFFER, S.world.sky.vbo);
  gl.enableVertexAttribArray(prog.sky.attribs.aPos);
  gl.vertexAttribPointer(prog.sky.attribs.aPos, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, S.world.sky.ibo);
  gl.drawElements(gl.TRIANGLES, S.world.sky.count, gl.UNSIGNED_SHORT, 0);
  gl.enable(gl.DEPTH_TEST);
  gl.depthMask(true);

  // Opaque world.
  drawLitMesh(gl, prog.lit, S.world.terrain, S.projMat, S.viewMat, IDENTITY, litOpts(w));
  drawLitMesh(gl, prog.lit, S.world.shore, S.projMat, S.viewMat, IDENTITY, litOpts(w));
  drawLitMesh(gl, prog.lit, S.world.road, S.projMat, S.viewMat, IDENTITY, litOpts(w));
  drawLitMesh(gl, prog.lit, S.world.runway, S.projMat, S.viewMat, IDENTITY, litOpts(w));
  drawLitMesh(gl, prog.lit, S.world.trees, S.projMat, S.viewMat, IDENTITY, litOpts(w));
  drawLitMesh(gl, prog.lit, S.world.rocks, S.projMat, S.viewMat, IDENTITY, litOpts(w));

  // Lake (transparent, after opaque).
  gl.useProgram(prog.water.program);
  gl.uniformMatrix4fv(prog.water.uniforms.uProj, false, S.projMat);
  gl.uniformMatrix4fv(prog.water.uniforms.uView, false, S.viewMat);
  gl.uniformMatrix4fv(prog.water.uniforms.uModel, false, IDENTITY);
  gl.uniform3fv(prog.water.uniforms.uSunDir, w.sunDir);
  gl.uniform3fv(prog.water.uniforms.uFogColor, w.fogColor);
  gl.uniform3fv(prog.water.uniforms.uCamPos, S.camPos);
  gl.uniform1f(prog.water.uniforms.uFogNear, w.fogNear);
  gl.uniform1f(prog.water.uniforms.uFogFar, w.fogFar);
  gl.uniform1f(prog.water.uniforms.uTime, S.simTime);
  gl.bindBuffer(gl.ARRAY_BUFFER, S.world.water.vbo);
  gl.enableVertexAttribArray(prog.water.attribs.aPos);
  gl.vertexAttribPointer(prog.water.attribs.aPos, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, S.world.water.ibo);
  gl.drawElements(gl.TRIANGLES, S.world.water.count, gl.UNSIGNED_SHORT, 0);

  // Cars on the valley road.
  for (let i = 0; i < S.world.cars.length; i++) {
    const car = S.world.cars[i];
    car.t = (car.t + 0.00012 * (1 + i * 0.2)) % 1;
    const [cx, cz] = roadPoint(car.t);
    const [nx, nz] = roadPoint(Math.min(car.t + 0.004, 1));
    const cy = terrainHeight(cx, cz) + 1.6;
    const heading = Math.atan2(nx - cx, nz - cz);
    const m = mat4Model([cx, cy, cz], heading, 0, 0, null);
    drawLitMesh(gl, prog.lit, S.carMeshes[i], S.projMat, S.viewMat, m, litOpts(w));
  }

  // Gate rings: next is yellow, future green, passed dim.
  for (let i = 0; i < GATES.length; i++) {
    const g = GATES[i];
    const prev = i === 0 ? START_POS : GATES[i - 1];
    const next = i + 1 < GATES.length ? GATES[i + 1] : { x: RUNWAY.x, z: 1700 };
    const heading = Math.atan2(next.x - prev.x, next.z - prev.z);
    const m = mat4Multiply(mat4Translate(g.x, g.y, g.z), mat4RotateY(heading));
    const state = i < S.gateIndex ? 0 : i === S.gateIndex ? 1 : 2;
    const ring = S.gateRings[state];
    drawLitMesh(gl, prog.lit, ring, S.projMat, S.viewMat, m,
      litOpts(w, { emissive: state === 1 ? 0.95 : state === 2 ? 0.45 : 0.12 }));
  }

  // Coins.
  for (let i = 0; i < S.coinPositions.length; i++) {
    if (S.coinTaken[i]) continue;
    const c = S.coinPositions[i];
    const m = mat4Multiply(mat4Translate(c.x, c.y + Math.sin(S.simTime * 2 + i) * 1.5, c.z), mat4RotateY(S.simTime * 1.5 + i));
    drawLitMesh(gl, prog.lit, S.coinMesh, S.projMat, S.viewMat, m, litOpts(w, { emissive: 0.7 }));
  }

  // Rescue helicopter hovering by the lake.
  {
    const hx = -260, hz = -420;
    const hy = 92 + Math.sin(S.simTime * 0.8) * 4;
    const m = mat4Model([hx, hy, hz], S.simTime * 0.15, 0, 0, null);
    drawLitMesh(gl, prog.lit, S.heli.body, S.projMat, S.viewMat, m, litOpts(w));
    const rm = mat4Multiply(m, mat4Multiply(mat4Translate(0, 1.6, 0), mat4RotateY(S.simTime * 22)));
    drawLitMesh(gl, prog.lit, S.heli.rotor, S.projMat, S.viewMat, rm, litOpts(w));
  }

  // Rival ghost jet ahead on the course.
  {
    const rp = coursePointAt(S.rivalT);
    const rp2 = coursePointAt(Math.min(S.rivalT + 0.01, 1));
    const rh = Math.atan2(rp2[0] - rp[0], rp2[2] - rp[2]);
    const m = mat4Model(rp, rh, 0, Math.sin(S.simTime * 0.7) * 0.25, null);
    drawLitMesh(gl, prog.lit, S.jet.body, S.projMat, S.viewMat, m, litOpts(w, { alpha: 0.42 }));
  }

  // Player jet (chase view only).
  if (S.screen === 'flight' && !S.cockpit) {
    const m = mat4Model(S.pos, S.heading, -S.pitch, S.bank, null);
    drawLitMesh(gl, prog.lit, S.jet.body, S.projMat, S.viewMat, m, litOpts(w, { shine: 0.3 }));
    drawLitMesh(gl, prog.lit, S.jet.canopy, S.projMat, S.viewMat, m, litOpts(w, { shine: 1.5 }));
    const ringScales = [[-2.2, 0.95], [0.2, 0.98], [1.6, 0.86], [3.1, 0.6]];
    for (const [rz, rs] of ringScales) {
      const rm = mat4Multiply(m, mat4Multiply(mat4Translate(0, 0, rz), mat4Scale(rs, rs, 1)));
      drawLitMesh(gl, prog.lit, S.jet.panelRing, S.projMat, S.viewMat, rm, litOpts(w));
    }
    // Nav lights (blink).
    const blink = (Math.sin(S.simTime * 4) > 0) ? 0.9 : 0.15;
    drawLitMesh(gl, prog.lit, S.jet.nav, S.projMat, S.viewMat, m, litOpts(w, { emissive: blink }));
    // Afterburner flames + glow when throttle is high.
    if (S.throttle > 0.55) {
      const flameLen = 0.6 + (S.throttle - 0.55) * 1.2;
      for (const side of [1, -1]) {
        const fm = mat4Multiply(m, mat4Multiply(
          mat4Translate(0.55 * side, -0.1, -4.9),
          mat4Multiply(mat4RotateX(-Math.PI / 2), mat4Scale(1, flameLen, 1)),
        ));
        drawLitMesh(gl, prog.lit, S.jet.flame, S.projMat, S.viewMat, fm, litOpts(w, { emissive: 1.4 }));
      }
    }
  }

  // Additive glows + clouds (depth write off).
  gl.depthMask(false);
  for (let i = 0; i < GATES.length; i++) {
    if (i < S.gateIndex) continue;
    const g = GATES[i];
    const isNext = i === S.gateIndex;
    drawBillboard(gl, prog.tex, S.world.glowTex, [g.x, g.y, g.z], 74, 74,
      isNext ? [1.0, 0.85, 0.1] : [0.35, 0.9, 0.4], isNext ? 0.5 : 0.28, true);
  }
  if (S.screen === 'flight' && !S.cockpit && S.throttle > 0.55) {
    const f = forwardVector();
    const back = [S.pos[0] - f[0] * 6.4, S.pos[1] - f[1] * 6.4 - 0.1, S.pos[2] - f[2] * 6.4];
    drawBillboard(gl, prog.tex, S.world.glowTex, back, 6, 6, [1.0, 0.55, 0.1], 0.5, true);
  }
  // Clouds: several layers, drifting slowly, small puffy ones low.
  const cloudTint = S.weather === 3 ? [1.0, 0.85, 0.68] : [1, 1, 1];
  for (let i = 0; i < w.cloudCount && i < S.world.clouds.length; i++) {
    const c = S.world.clouds[i];
    const cx = c.x + S.simTime * c.drift;
    const wrapped = ((cx + 1500) % 3000 + 3000) % 3000 - 1500;
    drawBillboard(gl, prog.tex, S.world.cloudTex, [wrapped, c.y, c.z], c.w, c.h,
      cloudTint, c.alpha * w.cloudAlpha, false);
  }
  gl.depthMask(true);
}

// --- HUD ---
function setText(id, text) {
  const el = $(id);
  if (el && el.textContent !== text) el.textContent = text;
}

function buildTape(id, current, step, span, unit) {
  const el = $(id);
  if (!el) return;
  let html = '';
  const half = span / 2;
  for (let v = current + half; v >= current - half; v -= step) {
    const vv = Math.round(v / step) * step;
    const off = ((current - vv) / span) * 100;
    html += '<div class="tape-tick" style="top:' + (50 + off) + '%"><span>' + vv + '</span><i></i></div>';
  }
  el.innerHTML = html + '<div class="tape-box">' + Math.round(current) + ' ' + unit + '</div>';
}

function updateHUD() {
  if (S.screen !== 'flight') return;
  // Cockpit mode: the top panels and bottom controls are covered by the
  // canopy frame and gauge panel, so hide them instead of letting them clip.
  const ck = S.cockpit;
  for (const id of ['hud-mission', 'hud-compass', 'hud-fuel', 'hud-buttons', 'hud-instruments', 'hud-controls']) {
    const el = $(id);
    if (el) el.style.display = ck ? 'none' : '';
  }
  const mm = $('minimap-wrap');
  if (mm) mm.style.right = ck ? '86px' : '12px';
  const spd = $('tape-spd');
  if (spd) spd.style.left = ck ? '56px' : '0px';
  const alt = $('tape-alt');
  if (alt) alt.style.right = ck ? '56px' : '0px';
  const bars = $('hud-bars');
  if (bars) bars.style.left = ck ? '68px' : '12px';
  const kts = S.speed * 1.94384;
  const altFt = S.pos[1] * 3.28084;
  const aglFt = Math.max(0, (S.pos[1] - terrainHeight(S.pos[0], S.pos[2])) * 3.28084);
  const target = gateTarget();
  const distM = Math.hypot(target.x - S.pos[0], target.y - S.pos[1], target.z - S.pos[2]);
  const distNm = distM / 1852;
  const headingDeg = ((S.heading * 180 / Math.PI) % 360 + 360) % 360;

  setText('hud-leg', 'GATE ' + Math.min(S.gateIndex + 1, 7) + '/7 — ' + (S.gateIndex < 7 ? LEGS[S.gateIndex].name : 'Runway Landing'));
  setText('hud-dist', 'DIST ' + distNm.toFixed(2) + ' NM');
  setText('hud-score', 'SCORE ' + S.score.toLocaleString('en-US'));
  setText('hud-coins', 'COINS ' + (S.coins + S.coinsRun));
  setText('hud-fuel-val', Math.round(S.fuel) + '%');
  setText('hud-thr', Math.round(S.throttle * 100) + '%');
  setText('hud-lives', '♥'.repeat(Math.max(0, S.lives)) + '♡'.repeat(Math.max(0, 3 - S.lives)));
  $('hud-fuel-bar').style.width = Math.round(S.fuel) + '%';
  $('hud-thrust-bar').style.width = Math.round(S.throttle * 100) + '%';

  // Compass strip.
  const compass = $('hud-compass-ticks');
  if (compass) {
    let html = '';
    for (let d = -60; d <= 60; d += 15) {
      const h = Math.round(((headingDeg + d) % 360 + 360) % 360);
      const label = h === 0 ? 'N' : h === 90 ? 'E' : h === 180 ? 'S' : h === 270 ? 'W' : String(h);
      html += '<span style="left:' + (50 + d / 1.2) + '%">' + label + '</span>';
    }
    compass.innerHTML = html;
  }
  setText('hud-heading', Math.round(headingDeg) + '° ' + (S.gateIndex < 7 ? LEGS[S.gateIndex].name.toUpperCase() : 'RUNWAY LANDING'));

  // Tapes.
  buildTape('tape-spd', kts, 20, 120, 'KT');
  buildTape('tape-alt', altFt, 100, 600, 'FT');

  // Bottom-left THR / FUEL / DMG block.
  setText('hud-thr-pct', Math.round(S.throttle * 100) + '%');
  setText('hud-fuel-pct', Math.round(S.fuel) + '%');
  setText('hud-dmg-pct', Math.round(S.damage) + '%');
  setText('hud-vs', 'VS ' + (S.vertSpeed >= 0 ? '+' : '') + Math.round(S.vertSpeed * 196.85) + ' FPM');
  setText('hud-g', 'G ' + S.gForce.toFixed(1));
  setText('hud-agl', 'AGL ' + Math.round(aglFt) + ' FT');
  setText('hud-airborne', S.airborne ? 'AIRBORNE' : 'ON GROUND');
  $('bar-thr').style.width = Math.round(S.throttle * 100) + '%';
  $('bar-fuel').style.width = Math.round(S.fuel) + '%';
  $('bar-dmg').style.width = Math.round(S.damage) + '%';

  // Bottom instrument strip.
  setText('ins-spd', Math.round(kts) + ' KTS');
  setText('ins-alt', Math.round(altFt) + ' FT');
  setText('ins-thr', Math.round(S.throttle * 100) + '%');
  setText('ins-g', S.gForce.toFixed(1) + ' G');
  setText('ins-vs', Math.round(S.vertSpeed * 196.85) + ' FPM');
  setText('ins-time', formatTime(S.totalTime));
  setText('ins-par', '0:' + String(S.gateIndex < 7 ? LEGS[S.gateIndex].par : 36).padStart(2, '0'));

  // Circular throttle gauge.
  const circ = 2 * Math.PI * 34;
  const ring = $('gauge-ring');
  if (ring) {
    ring.style.strokeDasharray = String(circ);
    ring.style.strokeDashoffset = String(circ * (1 - S.throttle));
  }
  setText('gauge-pct', Math.round(S.throttle * 100) + '%');

  // Ring distance label + rival label, projected into screen space.
  const ringLabel = $('ring-label');
  if (ringLabel) {
    const p = projectPoint([target.x, target.y + 22, target.z]);
    if (p && S.gateIndex < GATES.length) {
      ringLabel.style.display = 'block';
      ringLabel.style.left = p.x + 'px';
      ringLabel.style.top = p.y + 'px';
      ringLabel.textContent = 'RING ' + (distM / 1000).toFixed(2) + ' KM ◆';
    } else {
      ringLabel.style.display = 'none';
    }
  }
  const rivalLabel = $('rival-label');
  if (rivalLabel) {
    const rp = coursePointAt(S.rivalT);
    const p = projectPoint(rp);
    if (p) {
      rivalLabel.style.display = 'block';
      rivalLabel.style.left = p.x + 'px';
      rivalLabel.style.top = p.y + 'px';
      rivalLabel.textContent = 'RAJAWALI';
    } else {
      rivalLabel.style.display = 'none';
    }
  }

  // Cockpit gauges.
  if (S.cockpit) {
    setGauge('cg-spd', kts, 0, 400, Math.round(kts));
    setGauge('cg-alt', altFt, 0, 2000, Math.round(altFt));
    setGauge('cg-hdg', headingDeg, 0, 360, Math.round(headingDeg) + '°');
    setGauge('cg-thr', S.throttle * 100, 0, 100, Math.round(S.throttle * 100) + '%');
    setGauge('cg-vs', clamp(S.vertSpeed * 196.85, -2000, 2000), -2000, 2000, Math.round(S.vertSpeed * 196.85));
    setText('cg-fuel', 'FUEL ' + Math.round(S.fuel) + '%');
    const horizon = $('cockpit-horizon');
    if (horizon) horizon.style.transform = 'rotate(' + (-S.bank * 57.3) + 'deg) translateY(' + (-S.pitch * 120) + 'px)';
  }

  // Radio auto-hide.
  const box = $('radio-box');
  if (box && S.simTime > S.radioUntil) box.classList.remove('show');

  // Mini-map (throttled).
  if (S.frameCount % 6 === 0) {
    const mm = $('minimap');
    if (mm) drawMiniMap(mm, 170, 122, false);
  }
}

function setGauge(id, value, min, max, label) {
  const needle = $(id + '-needle');
  if (needle) {
    const frac = clamp((value - min) / (max - min), 0, 1);
    needle.style.transform = 'rotate(' + (-120 + frac * 240) + 'deg)';
  }
  const val = $(id + '-val');
  if (val) val.textContent = String(label);
}

// --- Init, loop, shot mode ---
function applyShot(shot) {
  S.shotMode = shot;
  const dirTo = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
  if (shot === 'play' || shot === 'cockpit') {
    const g = GATES[1];
    const prev = GATES[0];
    const h = dirTo(prev, g);
    const back = shot === 'play' ? 185 : 265;
    S.pos = [g.x - Math.sin(h) * back, g.y + (shot === 'play' ? 4 : 6), g.z - Math.cos(h) * back];
    S.heading = h;
    S.pitch = 0; S.bank = shot === 'play' ? -0.34 : 0;
    S.speed = 150; S.throttle = 0.72; S.fuel = 88;
    S.gateIndex = 1; S.flying = true; S.totalTime = 61;
    S.legStart = 0; S.legTimes = [39];
    S.cockpit = shot === 'cockpit';
    buildCoins();
    showScreen('flight');
  } else if (shot === 'landing') {
    S.pos = [4, 96, 1150];
    S.heading = headingTo(0, 1700);
    S.pitch = -0.06; S.bank = 0.06;
    S.speed = 118; S.throttle = 0.46; S.fuel = 64;
    S.gateIndex = 6; S.flying = true; S.totalTime = 218;
    S.legStart = 186; S.legTimes = [38, 34, 41, 47, 43, 36];
    S.cockpit = false;
    buildCoins();
    showScreen('flight');
  } else if (shot === 'title') {
    S.cockpit = false;
    showScreen('title');
  }
}

export function initGame() {
  const canvas = $('gl');
  const gl = createContext(canvas);
  S.gl = gl;
  S.programs = makePrograms(gl);
  S.world = buildWorld(gl);
  S.jet = buildJet(gl);
  S.gateRings = [
    buildGateRing(gl, 16, [0.45, 0.55, 0.45]),
    buildGateRing(gl, 16, [1.0, 0.88, 0.05]),
    buildGateRing(gl, 16, [0.25, 0.95, 0.35]),
  ];
  S.coinMesh = buildCoin(gl);
  S.heli = buildHeli(gl);
  // Car meshes, one per car colour.
  S.carMeshes = buildCarMeshes(gl);
  bindInput();
  const saved = loadSave(S.slot);
  applySave(saved);
  const params = new URLSearchParams(location.search);
  const shot = params.get('shot');
  if (shot) applyShot(shot);
  else showScreen('title');
  renderTitle();
  let last = performance.now();
  function frame(now) {
    const dt = S.shotMode ? 1 / 60 : clamp((now - last) / 1000, 0, 0.05);
    last = now;
    S.simTime += dt;
    S.frameCount += 1;
    if (S.screen === 'flight') updateFlight(dt);
    try {
      render(gl);
    } catch (e) {
      if (!window.__renderError) { window.__renderError = String(e && e.message || e); }
    }
    if (S.screen === 'flight') updateHUD();
    if (S.shotMode && S.frameCount >= 30 && !S.shotReady) {
      S.shotReady = true;
      window.__shotReady = true;
    }
    if (!window.__cobaltReady) window.__cobaltReady = true;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function buildCarMeshes(gl) {
  // Small helper kept here so car colours stay with the game logic.
  return S.world.cars.map((car) => {
    const b = new CarBuilder(car.color);
    return b.build(gl);
  });
}

// Minimal mesh builder for the cars (positions/normals/colours), written here
// to keep the car code beside the game logic that places them.
class CarBuilder extends MeshBuilder {
  constructor(color) {
    super();
    this.box(0, 0.9, 0, 2.0, 0.8, 4.4, color);
    this.box(0, 1.7, -0.3, 1.7, 0.7, 2.2, [0.15, 0.18, 0.22]);
    this.box(-0.9, 0.3, 1.6, 0.3, 0.6, 0.6, [0.1, 0.1, 0.1]);
    this.box(0.9, 0.3, 1.6, 0.3, 0.6, 0.6, [0.1, 0.1, 0.1]);
    this.box(-0.9, 0.3, -1.6, 0.3, 0.6, 0.6, [0.1, 0.1, 0.1]);
    this.box(0.9, 0.3, -1.6, 0.3, 0.6, 0.6, [0.1, 0.1, 0.1]);
  }
}

// Debug / playtest API (read-only state plus test hooks).
window.__cobalt = {
  version: GAME_VERSION,
  state: S,
  gates: GATES,
  legs: LEGS,
  terrainHeight,
  getState() {
    return {
      screen: S.screen, gateIndex: S.gateIndex, lives: S.lives, score: S.score,
      coins: S.coins, coinsRun: S.coinsRun, totalTime: S.totalTime,
      pos: [...S.pos], heading: S.heading, speed: S.speed, throttle: S.throttle,
      fuel: S.fuel, flying: S.flying, cockpit: S.cockpit, weather: S.weather,
      muted: AudioEngine.muted, upgrades: { ...S.upgrades },
      legTimes: [...S.legTimes], frameCount: S.frameCount,
    };
  },
  setThrottle(v) { S.throttle = clamp(v, 0, 1); },
  step(dt) { updateFlight(dt); },
  stepMany(n, dt) { for (let i = 0; i < n && S.flying; i++) updateFlight(dt); return this.getState(); },
  addCoins(n) { S.coins += n; persistSave(); },
  setPos(x, y, z) { S.pos = [x, y, z]; },
  setHeading(h) { S.heading = h; },
  startFlight,
  showScreen,
  toggleCockpit,
  toggleMute,
  cycleWeather,
};
