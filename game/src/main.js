// Cobalt Ridge — boot: create the game, expose a small debug/playtest API,
// and start the frame loop.
import { Game } from './game.js';
import { GATES, RUNWAY, terrainHeight, courseX } from './render.js';

const canvas = document.getElementById('gl');
const game = new Game(canvas);

// Playtest / debug API (used by the headless-Chrome playtest driver; it drives
// the same code paths the player uses — clicks, keys and the real gate logic).
window.__cobalt = {
  game,
  state() {
    return {
      screen: game.screen, gateIdx: game.gateIdx, phase: game.phase,
      lives: game.lives, score: game.score, coinsEarned: game.coinsEarned,
      coins: game.save.coins, runTime: game.runTime, fuel: game.fuel,
      pos: [...game.plane.pos], throttle: game.plane.throttle,
      view: game.view, weather: game.weather, muted: game.audio.muted,
      legTimes: game.legTimes.map((l) => ({ ...l })),
      exceptions: [...game.exceptions],
      grade: document.getElementById('grade') ? document.getElementById('grade').textContent : '',
      upgrades: { ...(game.save.upgrades || {}) },
    };
  },
  // Drive the UI the way a player does: click a slot, then Take Off.
  pickSlot(n) {
    const slots = document.querySelectorAll('#slots .slot');
    if (slots[n - 1]) slots[n - 1].click();
    return game.slot;
  },
  takeoff() { document.getElementById('btnTakeoff').click(); },
  // Teleport just short of a gate and let the real per-frame gate check fire.
  flyToGate(i) {
    const g = GATES[i];
    game.plane.pos = [g.pos[0], g.pos[1], g.pos[2] + 45];
    game.plane.yaw = 0; game.plane.pitch = 0; game.plane.roll = 0;
    game.plane.throttle = 60;
    return true;
  },
  landNow() {
    game.plane.pos = [RUNWAY.x, RUNWAY.y + 2, RUNWAY.z];
    game.plane.yaw = 0; game.plane.pitch = 0;
    return true;
  },
  crashNow() {
    const p = game.plane.pos;
    game.plane.pos = [p[0], terrainHeight(p[0], p[2]) + 2, p[2]];
    game.crashCooldown = 0;
    return true;
  },
  buy(id) { return game.buyUpgrade(id); },
  setView(v) { if (game.view !== v) game.toggleView(); return game.view; },
  toggleMute() { game.toggleMute(); return game.audio.muted; },
  setWeather(i) { game.weather = i; return game.weather; },
  show(name) { game.show(name); return game.screen; },
  key(code, down) { game.keys[code] = down; return true; },
  webglOk() {
    try {
      const gl = canvas.getContext('webgl');
      return !!gl && gl.getParameter(gl.VERSION).indexOf('WebGL') === 0;
    } catch { return false; }
  },
};

game.start();
