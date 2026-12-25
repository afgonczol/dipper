/** Building blocks shared by the EEG, heart, breath and motion analysers. */

/** Fixed-length history of the most recent samples. */
export class Ring {
  private data: Float64Array;
  private at = 0;
  /** Total samples ever pushed, including ones that have scrolled off. */
  count = 0;

  constructor(readonly size: number) {
    this.data = new Float64Array(size);
  }

  push(value: number): void {
    this.data[this.at] = value;
    this.at = (this.at + 1) % this.size;
    this.count++;
  }

  get length(): number {
    return Math.min(this.count, this.size);
  }

  /** The newest `n` samples, oldest first. */
  last(n: number): Float64Array {
    const have = Math.min(n, this.length);
    const out = new Float64Array(have);
    for (let i = 0; i < have; i++) out[i] = this.data[(this.at - have + i + this.size) % this.size];
    return out;
  }

  get latest(): number {
    return this.count ? this.data[(this.at - 1 + this.size) % this.size] : 0;
  }
}

/** Second-order IIR section (Robert Bristow-Johnson's cookbook formulas). */
export class Biquad {
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private primed = false;

  private constructor(
    private b0: number, private b1: number, private b2: number,
    private a1: number, private a2: number, private dcGain: number,
  ) {}

  private static make(b: number[], a: number[]): Biquad {
    const [b0, b1, b2] = b.map((v) => v / a[0]);
    const a1 = a[1] / a[0];
    const a2 = a[2] / a[0];
    return new Biquad(b0, b1, b2, a1, a2, (b0 + b1 + b2) / (1 + a1 + a2));
  }

  static lowpass(fs: number, f: number, q = Math.SQRT1_2): Biquad {
    const w = (2 * Math.PI * f) / fs;
    const c = Math.cos(w);
    const al = Math.sin(w) / (2 * q);
    return Biquad.make([(1 - c) / 2, 1 - c, (1 - c) / 2], [1 + al, -2 * c, 1 - al]);
  }

  static highpass(fs: number, f: number, q = Math.SQRT1_2): Biquad {
    const w = (2 * Math.PI * f) / fs;
    const c = Math.cos(w);
    const al = Math.sin(w) / (2 * q);
    return Biquad.make([(1 + c) / 2, -(1 + c), (1 + c) / 2], [1 + al, -2 * c, 1 - al]);
  }

  static notch(fs: number, f: number, q = 12): Biquad {
    const w = (2 * Math.PI * f) / fs;
    const c = Math.cos(w);
    const al = Math.sin(w) / (2 * q);
    return Biquad.make([1, -2 * c, 1], [1 + al, -2 * c, 1 - al]);
  }

  step(x: number): number {
    if (!this.primed) {
      // Start settled on the first value, so a large offset doesn't ring.
      this.x1 = this.x2 = x;
      this.y1 = this.y2 = x * this.dcGain;
      this.primed = true;
    }
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Iterative radix-2 FFT, in place. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const step = (-2 * Math.PI) / size;
    const half = size >> 1;
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(step * k);
      const wi = Math.sin(step * k);
      for (let i = k; i < n; i += size) {
        const j = i + half;
        const tr = re[j] * wr - im[j] * wi;
        const ti = re[j] * wi + im[j] * wr;
        re[j] = re[i] - tr;
        im[j] = im[i] - ti;
        re[i] += tr;
        im[i] += ti;
      }
    }
  }
}

/** Removes the straight-line trend that would otherwise leak into low bands. */
export function detrend(x: ArrayLike<number>): Float64Array {
  const n = x.length;
  let sum = 0;
  let sumT = 0;
  const mid = (n - 1) / 2;
  for (let i = 0; i < n; i++) {
    sum += x[i];
    sumT += (i - mid) * x[i];
  }
  const slope = n > 1 ? sumT / ((n * (n * n - 1)) / 12) : 0;
  const average = sum / n;
  return Float64Array.from(x, (v, i) => v - average - slope * (i - mid));
}

/**
 * One-sided power spectral density of one Hann-windowed block, in units² per
 * Hz. The length must be a power of two; bin k is at k * fs / length.
 */
export function psd(block: ArrayLike<number>, fs: number): Float64Array {
  const n = block.length;
  const re = detrend(block);
  const im = new Float64Array(n);
  let power = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    re[i] *= w;
    power += w * w;
  }
  fft(re, im);
  const out = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) {
    const sides = k === 0 || k === n / 2 ? 1 : 2;
    out[k] = (sides * (re[k] * re[k] + im[k] * im[k])) / (fs * power);
  }
  return out;
}

/** Power between two frequencies, integrating the density over [lo, hi). */
export function bandPower(density: ArrayLike<number>, hzPerBin: number, lo: number, hi: number): number {
  let sum = 0;
  for (let k = Math.ceil(lo / hzPerBin); k * hzPerBin < hi && k < density.length; k++) sum += density[k];
  return sum * hzPerBin;
}

export const mean = (x: ArrayLike<number>): number => {
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += x[i];
  return x.length ? sum / x.length : NaN;
};

export function deviation(x: ArrayLike<number>): number {
  const m = mean(x);
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += (x[i] - m) ** 2;
  return Math.sqrt(sum / Math.max(1, x.length));
}

export function median(x: ArrayLike<number>): number {
  if (!x.length) return NaN;
  const sorted = Float64Array.from(x).sort();
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * Keeps a sample stream evenly spaced when Bluetooth drops packets. Every
 * packet carries a 16-bit counter; a jump in it says how many went missing.
 */
export class PacketClock {
  private last: number | null = null;
  lost = 0;
  received = 0;

  /** How many packets were skipped just before this one, or -1 for a repeat. */
  gapBefore(index: number): number {
    this.received++;
    if (this.last === null) {
      this.last = index;
      return 0;
    }
    const step = (index - this.last) & 0xffff;
    if (step === 0) return -1;
    this.last = index;
    // A huge jump means the counter restarted, not that minutes went missing.
    if (step > 2048) return 0;
    this.lost += step - 1;
    return step - 1;
  }
}
