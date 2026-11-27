// audio.js — WebAudio dawn theme, engine hum and gate chimes for Cobalt Ridge.
// Everything is synthesized; no audio files. All calls are guarded so the
// game runs silently when audio is unavailable or muted.
export const AudioEngine = {
  ctx: null,
  muted: false,
  themeTimer: null,
  humOsc: null,
  humGain: null,
  humFilter: null,
  themeStep: 0,

  ensure() {
    if (this.ctx) return true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      // Engine hum: low sawtooth through a low-pass, gain follows throttle.
      this.humOsc = this.ctx.createOscillator();
      this.humOsc.type = 'sawtooth';
      this.humOsc.frequency.value = 55;
      this.humFilter = this.ctx.createBiquadFilter();
      this.humFilter.type = 'lowpass';
      this.humFilter.frequency.value = 320;
      this.humGain = this.ctx.createGain();
      this.humGain.gain.value = 0;
      this.humOsc.connect(this.humFilter);
      this.humFilter.connect(this.humGain);
      this.humGain.connect(this.ctx.destination);
      this.humOsc.start();
      return true;
    } catch (e) { return false; }
  },

  setMuted(m) {
    this.muted = m;
    if (this.ctx) {
      if (m) this.ctx.suspend().catch(() => {});
      else this.ctx.resume().catch(() => {});
    }
    if (m && this.humGain) this.humGain.gain.value = 0;
  },

  setHum(throttle, flying) {
    if (!this.ctx || this.muted || !flying) {
      if (this.humGain) this.humGain.gain.value = 0;
      return;
    }
    try {
      this.humOsc.frequency.value = 48 + throttle * 90;
      this.humGain.gain.setTargetAtTime(0.015 + throttle * 0.05, this.ctx.currentTime, 0.1);
    } catch (e) { /* ignore */ }
  },

  note(freq, when, dur, type, gain) {
    if (!this.ctx || this.muted) return;
    try {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type || 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0, when);
      g.gain.linearRampToValueAtTime(gain || 0.08, when + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      o.connect(g); g.connect(this.ctx.destination);
      o.start(when); o.stop(when + dur + 0.05);
    } catch (e) { /* ignore */ }
  },

  // Gentle dawn arpeggio: C major pentatonic, one soft note per beat.
  startTheme() {
    if (!this.ensure() || this.themeTimer) return;
    const scale = [261.6, 293.7, 329.6, 392.0, 440.0, 523.3, 587.3, 659.3];
    this.themeTimer = setInterval(() => {
      if (this.muted || !this.ctx) return;
      const t = this.ctx.currentTime + 0.05;
      const n = scale[this.themeStep % scale.length];
      this.note(n, t, 1.6, 'triangle', 0.05);
      this.note(n / 2, t, 1.8, 'sine', 0.04);
      this.themeStep += (this.themeStep % 5 === 4) ? 2 : 1;
    }, 620);
  },

  stopTheme() {
    if (this.themeTimer) { clearInterval(this.themeTimer); this.themeTimer = null; }
  },

  chime() {
    if (!this.ensure()) return;
    const t = this.ctx.currentTime + 0.02;
    this.note(880, t, 0.5, 'sine', 0.12);
    this.note(1318.5, t + 0.12, 0.7, 'sine', 0.10);
  },

  thud() {
    if (!this.ensure()) return;
    const t = this.ctx.currentTime + 0.02;
    this.note(70, t, 0.5, 'sine', 0.22);
    this.note(48, t + 0.08, 0.6, 'sine', 0.18);
  },

  click() {
    if (!this.ensure()) return;
    this.note(1200, this.ctx.currentTime + 0.02, 0.08, 'square', 0.04);
  },
};
