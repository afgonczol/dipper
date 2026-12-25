import { IMU_RATE, PPG_RATE } from '../device/protocol';
import { Ring, clamp, detrend, fft } from './basics';

/** Breath is slow, so everything is brought down to 4 samples a second. */
const RATE = 4;

/** Below this, a "rhythm" is as likely to be random wander as breathing. */
export const MIN_CLARITY = 0.55;

/** Averages a fast signal down to RATE, keeping the newest `seconds`. */
export function slowDown(ring: Ring, fs: number, seconds: number): Float64Array | null {
  const wanted = seconds * RATE;
  const per = fs / RATE;
  const raw = ring.last(Math.round(seconds * fs));
  if (raw.length < seconds * fs * 0.98) return null;
  const out = new Float64Array(wanted);
  for (let i = 0; i < wanted; i++) {
    const from = Math.floor(i * per);
    const to = Math.min(raw.length, Math.floor((i + 1) * per));
    let sum = 0;
    for (let j = from; j < to; j++) sum += raw[j];
    out[i] = sum / Math.max(1, to - from);
  }
  return out;
}

interface Rhythm {
  /** Breaths per minute. */
  rate: number;
  /** Share of slow power that sits at that rhythm, 0 to 1. */
  clarity: number;
}

/** Finds the strongest rhythm between 3 and 27 breaths a minute. */
export function findRhythm(signal: Float64Array): Rhythm | null {
  const n = 1024;
  const flat = detrend(signal);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < flat.length; i++) {
    re[i] = flat[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (flat.length - 1)));
  }
  fft(re, im);
  const hz = RATE / n;
  const power = Array.from({ length: n / 2 }, (_, k) => re[k] ** 2 + im[k] ** 2);
  let top = 0;
  let total = 0;
  for (let k = Math.ceil(0.04 / hz); k * hz < 1; k++) {
    total += power[k];
    if (k * hz >= 0.05 && k * hz <= 0.45 && power[k] > (power[top] ?? 0)) top = k;
  }
  if (!top || !total) return null;
  // Too close to the edge of the range is drift, not breath.
  if (power[top - 1] > power[top] || power[top + 1] > power[top]) return null;
  const width = Math.ceil((2 * n) / flat.length);
  let near = 0;
  for (let k = Math.max(1, top - width); k <= top + width; k++) near += power[k];
  const curve = power[top - 1] - 2 * power[top] + power[top + 1];
  const shift = curve ? (power[top - 1] - power[top + 1]) / (2 * curve) : 0;
  return { rate: (top + clamp(shift, -0.5, 0.5)) * hz * 60, clarity: clamp(near / total, 0, 1) };
}

/**
 * How closely a signal follows a known breathing rhythm, 0 to 1, whatever the
 * delay between the lungs and the sensor: the share of its movement explained
 * by a wave at exactly that period.
 */
export function follows(signal: Float64Array, periodSeconds: number): number {
  const flat = detrend(signal);
  const design: Float64Array[] = [];
  for (const harmonic of [1, 2]) {
    const w = (2 * Math.PI * harmonic) / (periodSeconds * RATE);
    design.push(flat.map((_, i) => Math.cos(w * i)), flat.map((_, i) => Math.sin(w * i)));
  }
  const total = flat.reduce((s, v) => s + v * v, 0);
  if (!total) return 0;
  // Project onto each wave in turn (Gram-Schmidt), adding up what each explains.
  const basis: Float64Array[] = [];
  let explained = 0;
  for (const wave of design) {
    const v = Float64Array.from(wave);
    for (const b of basis) {
      const along = v.reduce((s, x, i) => s + x * b[i], 0);
      for (let i = 0; i < v.length; i++) v[i] -= along * b[i];
    }
    const size = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
    if (size < 1e-9) continue;
    for (let i = 0; i < v.length; i++) v[i] /= size;
    basis.push(v);
    explained += flat.reduce((s, x, i) => s + x * v[i], 0) ** 2;
  }
  return clamp(explained / total, 0, 1);
}

export interface BreathSources {
  level: Ring;
  tilt: Ring;
  side: Ring;
}

function signals(sources: BreathSources, seconds: number): Float64Array[] {
  return [
    slowDown(sources.tilt, IMU_RATE, seconds),
    slowDown(sources.side, IMU_RATE, seconds),
    slowDown(sources.level, PPG_RATE, seconds),
  ].filter((s) => s !== null);
}

/** Breaths per minute from whichever sensor shows the clearest rhythm. */
export function breathRate(sources: BreathSources): number | null {
  let best: Rhythm | null = null;
  for (const signal of signals(sources, 30)) {
    const rhythm = findRhythm(signal);
    if (rhythm && rhythm.clarity > (best?.clarity ?? MIN_CLARITY)) best = rhythm;
  }
  return best && best.rate;
}

/** 0 to 100: how well the wearer is keeping to a pacer with this period. */
export function breathMatch(sources: BreathSources, periodSeconds: number): number | null {
  const seconds = Math.round(clamp(periodSeconds * 2.5, 15, 50));
  const found = signals(sources, seconds).map((s) => follows(s, periodSeconds));
  if (!found.length) return null;
  // Random wander alone explains about a quarter of itself, so start above that.
  return 100 * clamp((Math.max(...found) - 0.3) / 0.5, 0, 1);
}
