import { EEG_PER_PACKET, EEG_RATE } from '../device/protocol';
import { Biquad, PacketClock, Ring, bandPower, detrend, deviation, median, psd } from './basics';

export const BANDS = {
  delta: [1, 4],
  theta: [4, 8],
  alpha: [8, 13],
  beta: [13, 30],
  gamma: [30, 44],
} as const;
export type Band = keyof typeof BANDS;
export type Bands = Record<Band, number>;
export const BAND_NAMES = Object.keys(BANDS) as Band[];

/** How well an electrode is touching skin. */
export type Contact = 'none' | 'poor' | 'good';

export interface ChannelFrame {
  contact: Contact;
  /** Absolute band power in µV², or null when this moment is unusable. */
  bands: Bands | null;
}

export interface EegFrame {
  channels: ChannelFrame[];
  /** Share of total power in each band, averaged over usable electrodes. */
  relative: Bands | null;
}

const WINDOW = 2 * EEG_RATE;
const PEAK_WINDOW = 4 * EEG_RATE;
const BLINK_UV = 180;

class Channel {
  raw = new Ring(PEAK_WINDOW);
  /** Cleaned up for display only: scores are computed from the raw signal. */
  display = new Ring(6 * EEG_RATE);
  clock = new PacketClock();
  /** Sample count at which the most recent patched-over gap ended. */
  patched = -Infinity;
  private filters = [
    Biquad.highpass(EEG_RATE, 1),
    Biquad.notch(EEG_RATE, 50),
    Biquad.notch(EEG_RATE, 60),
    Biquad.lowpass(EEG_RATE, 45),
  ];

  push(index: number, samples: number[]): number {
    const gap = this.clock.gapBefore(index);
    if (gap < 0) return 0;
    const missing = Math.min(gap * EEG_PER_PACKET, PEAK_WINDOW);
    if (missing) {
      const from = this.raw.latest;
      for (let i = 1; i <= missing; i++) this.add(from + ((samples[0] - from) * i) / (missing + 1));
      this.patched = this.raw.count;
    }
    for (const v of samples) this.add(v);
    return missing;
  }

  private add(v: number): void {
    this.raw.push(v);
    this.display.push(this.filters.reduce((x, f) => f.step(x), v));
  }
}

/**
 * Judges electrode contact from two seconds of raw signal. A loose electrode
 * shows up as clipping, a flat line, mains hum, or noise far larger than any
 * brain signal. Using the median of short windows keeps a blink from counting.
 */
export function judgeContact(raw: Float64Array, density: Float64Array): Contact {
  let railed = 0;
  for (const v of raw) if (Math.abs(v) > 950) railed++;
  const quarter = raw.length / 4;
  const spread = median(
    [0, 1, 2, 3].map((q) => deviation(detrend(raw.subarray(q * quarter, (q + 1) * quarter)))),
  );
  const hum = Math.sqrt(bandPower(density, EEG_RATE / raw.length, 48, 62));
  if (railed > raw.length * 0.02 || spread < 0.3 || spread > 100 || hum > 60) return 'none';
  if (spread > 40 || hum > 25) return 'poor';
  return 'good';
}

export function measureBands(density: Float64Array, hzPerBin: number): Bands {
  const out = {} as Bands;
  for (const band of BAND_NAMES) out[band] = bandPower(density, hzPerBin, BANDS[band][0], BANDS[band][1]);
  return out;
}

export class EegAnalyzer {
  channels = [0, 1, 2, 3].map(() => new Channel());
  /** Latest density per electrode, for the live spectrum. */
  density: (Float64Array | null)[] = [null, null, null, null];
  private peak = new AlphaPeak();
  private lastPeakAt = 0;

  /** Returns how many missing samples were patched over just before this packet. */
  push(channel: number, index: number, samples: number[]): number {
    return this.channels[channel]?.push(index, samples) ?? 0;
  }

  get ready(): boolean {
    return this.channels.every((c) => c.raw.length >= WINDOW);
  }

  /** Share of packets that never arrived, 0 to 1. */
  get loss(): number {
    const lost = this.channels.reduce((n, c) => n + c.clock.lost, 0);
    const got = this.channels.reduce((n, c) => n + c.clock.received, 0);
    return lost + got ? lost / (lost + got) : 0;
  }

  analyze(): EegFrame | null {
    if (!this.ready) return null;
    const channels = this.channels.map((channel, i): ChannelFrame => {
      const raw = channel.raw.last(WINDOW);
      const density = psd(raw, EEG_RATE);
      this.density[i] = density;
      const contact = judgeContact(raw, density);
      const flat = detrend(raw);
      let lo = Infinity;
      let hi = -Infinity;
      for (const v of flat) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      const usable =
        contact !== 'none' && hi - lo < BLINK_UV && channel.raw.count - channel.patched > WINDOW;
      return { contact, bands: usable ? measureBands(density, EEG_RATE / WINDOW) : null };
    });

    const usable = channels.flatMap((c) => (c.bands ? [c.bands] : []));
    let relative: Bands | null = null;
    if (usable.length) {
      relative = { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 };
      for (const bands of usable) {
        const total = BAND_NAMES.reduce((sum, b) => sum + bands[b], 0) || 1;
        for (const b of BAND_NAMES) relative[b] += bands[b] / total / usable.length;
      }
    }

    // Alpha is strongest toward the back of the head, so the ear electrodes find its peak.
    const now = this.channels[0].raw.count;
    if (now - this.lastPeakAt >= EEG_RATE) {
      this.lastPeakAt = now;
      for (const i of [0, 3]) {
        const c = this.channels[i];
        if (channels[i].bands && c.raw.length === PEAK_WINDOW && c.raw.count - c.patched > PEAK_WINDOW) {
          this.peak.add(psd(c.raw.last(PEAK_WINDOW), EEG_RATE));
        }
      }
    }
    return { channels, relative };
  }

  alphaPeak(): number | null {
    return this.peak.find();
  }

  resetPeak(): void {
    this.peak = new AlphaPeak();
  }
}

/**
 * Individual alpha frequency: the centre of the bump that rises above the
 * brain's smooth 1/f background somewhere between 7 and 13.5 Hz.
 */
export class AlphaPeak {
  private sum: Float64Array | null = null;
  private blocks = 0;

  add(density: Float64Array): void {
    this.sum ??= new Float64Array(density.length);
    for (let k = 0; k < density.length; k++) this.sum[k] += density[k];
    this.blocks++;
  }

  find(): number | null {
    if (!this.sum || this.blocks < 20) return null;
    const hz = EEG_RATE / 2 / (this.sum.length - 1);
    const logs = (from: number, to: number): [number, number][] => {
      const points: [number, number][] = [];
      for (let k = Math.ceil(from / hz); k * hz <= to; k++) {
        points.push([Math.log10(k * hz), Math.log10(this.sum![k] / this.blocks + 1e-9)]);
      }
      return points;
    };
    const background = [...logs(3, 6.5), ...logs(14.5, 30)];
    const mx = background.reduce((s, p) => s + p[0], 0) / background.length;
    const my = background.reduce((s, p) => s + p[1], 0) / background.length;
    const slope =
      background.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) /
      background.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
    const bump = logs(7, 13.5).map(([x, y]) => ({ f: 10 ** x, over: y - (my + slope * (x - mx)) }));
    const smooth = bump.map((b, i) => ({
      f: b.f,
      over: ((bump[i - 1]?.over ?? b.over) + b.over + (bump[i + 1]?.over ?? b.over)) / 3,
    }));
    const top = smooth.reduce((a, b) => (b.over > a.over ? b : a));
    // No clear bump is a real answer: some people have little visible alpha.
    if (top.over < 0.15) return null;
    const near = smooth.filter((b) => Math.abs(b.f - top.f) <= 1.25 && b.over > 0);
    const weight = near.reduce((s, b) => s + b.over, 0);
    return near.reduce((s, b) => s + b.f * b.over, 0) / weight;
  }
}
