// main.js — bootstrap for Cobalt Ridge. Loads the game once the DOM is ready
// and surfaces any startup failure on the page itself for debugging.
import { initGame } from './game.js';

function boot() {
  try {
    initGame();
  } catch (e) {
    const el = document.getElementById('fatal');
    if (el) {
      el.style.display = 'block';
      el.textContent = 'Cobalt Ridge failed to start: ' + (e && e.message ? e.message : e);
    }
    window.__cobaltError = String(e && e.message ? e.message : e);
    throw e;
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
