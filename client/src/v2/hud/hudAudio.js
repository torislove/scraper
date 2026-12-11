/**
 * hud/hudAudio.js
 * Zero-asset tactical SFX via native Web Audio API oscillators.
 * Strictly gated behind the SFX toggle (default OFF) so browser autoplay
 * policies are never violated. Max 120 lines.
 */

let ctx = null;
let enabled = false;
let lastTick = 0;

function ensureCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function blip({ freq = 880, dur = 0.06, type = 'square', gain = 0.04, sweepTo = null, delay = 0 }) {
  if (!enabled) return;
  const ac = ensureCtx();
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const amp = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (sweepTo) osc.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
  amp.gain.setValueAtTime(gain, t0);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

export function setSfxEnabled(next) {
  enabled = Boolean(next);
  if (enabled) ensureCtx();
}

export function isSfxEnabled() {
  return enabled;
}

/** Mechanical tick — button hover/click (rate-limited to 60ms). */
export function sfxTick() {
  const now = performance.now();
  if (now - lastTick < 60) return;
  lastTick = now;
  blip({ freq: 1400, dur: 0.025, type: 'square', gain: 0.018 });
}

/** Sonar blip — a zone/sector completes. */
export function sfxSector() {
  blip({ freq: 620, dur: 0.14, type: 'sine', gain: 0.05, sweepTo: 1240 });
}

/** Harmonic chime — an S-TIER lead drops. */
export function sfxSTier() {
  blip({ freq: 880, dur: 0.09, type: 'sine', gain: 0.045 });
  blip({ freq: 1108.7, dur: 0.1, type: 'sine', gain: 0.04, delay: 0.07 });
  blip({ freq: 1318.5, dur: 0.16, type: 'sine', gain: 0.045, delay: 0.14 });
}

/** Low warning tone — error / rate limit / abort. */
export function sfxWarn() {
  blip({ freq: 220, dur: 0.22, type: 'sawtooth', gain: 0.035, sweepTo: 150 });
}

/** Milestone fanfare — lead/sector milestone toast. */
export function sfxMilestone() {
  blip({ freq: 523.3, dur: 0.09, type: 'triangle', gain: 0.05 });
  blip({ freq: 659.3, dur: 0.09, type: 'triangle', gain: 0.05, delay: 0.09 });
  blip({ freq: 784, dur: 0.2, type: 'triangle', gain: 0.055, delay: 0.18 });
}