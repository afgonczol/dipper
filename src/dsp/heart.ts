import { PPG_PER_PACKET, PPG_RATE } from '../device/protocol';
import { Biquad, PacketClock, Ring, clamp, mean, median } from './basics';

export interface Beat {
  /** Seconds since the sensor started, on the headband's own clock. */
  at: number;
  /** Seconds since the previous beat, or null if that gap can't be trusted. */
  interval: number | null;
}

/** Finds heartbeats in one optical channel as they happen. */
export class BeatDetector {
  beats: Beat[] = [];
  private filters = [
    Biquad.highpass(PPG_RATE, 0.7), Biquad.lowpass(PPG_RATE, 4), Biquad.lowpass(PPG_RATE, 4),
  ];
  private wave = new Ring(6 * PPG_RATE);
  private n = 0;
  private a = 0;
  private b = 0;
  private envelope = 0;
  private lastPeak = -Infinity;
  private intervals: number[] = [];

  /** Feeds one raw sample; returns the beat if this sample completed one. */
  push(raw: number): Beat | null {
    // Blood absorbs light, so a pulse is a dip: flip it to make beats peaks.
    const y = -this.filters.reduce((x, f) => f.step(x), raw);
    this.wave.push(y);
    const n = this.n++;
    const [a, b] = [this.a, this.b];
    this.a = b;
    this.b = y;
    this.envelope *= 0.9965;
    // Give the filters two seconds to settle, then learn how tall a pulse is.
    if (n < 3.5 * PPG_RATE) {
      if (n >= 2 * PPG_RATE) this.envelope = Math.max(this.envelope, y);
      return null;
    }
    if (!(b > a && b >= y) || b <= 0) return null;

    // Parabola through the three top samples places the peak between them.
    const curve = a - 2 * b + y;
    const at = (n - 1 + (curve ? clamp((a - y) / (2 * curve), -0.5, 0.5) : 0)) / PPG_RATE;
    const usual = this.intervals.length >= 3 ? median(this.intervals) : 0.8;
    if (b < 0.45 * this.envelope || at - this.lastPeak < Math.max(0.33, 0.55 * usual)) {
      return null;
    }
    // Follow the pulse height gradually, so neither a jolt nor a weak beat takes over.
    this.envelope += 0.4 * (Math.min(b, this.envelope * 2) - this.envelope);

    const gap = at - this.lastPeak;
    this.lastPeak = at;
    const plausible = gap > 0.33 && gap < 2;
    const steady = this.intervals.length < 5 || Math.abs(gap - usual) < 0.28 * usual;
    if (plausible) {
      this.intervals.push(gap);
      if (this.intervals.length > 9) this.intervals.shift();
    }
    const beat = { at, interval: plausible && steady ? gap : null };
    this.beats.push(beat);
    return beat;
  }

  /** Breaks the beat-to-beat chain after missing data, so the gap isn't an interval. */
  skip(): void {
    this.lastPeak = -Infinity;
  }

  /** How regular recent beats are: 1 is a clean pulse, 0 is noise. */
  confidence(): number {
    const now = this.n / PPG_RATE;
    const recent = this.beats.filter((b) => now - b.at < 8);
    if (recent.length < 4 || now - recent[recent.length - 1].at > 2.5) return 0;
    const good = recent.filter((b) => b.interval !== null).map((b) => b.interval!);
    if (good.length < 3) return 0;
    const usual = median(good);
    const scatter = mean(good.map((v) => Math.abs(v - usual))) / usual;
    const regular = clamp((good.length / recent.length) * (1 - scatter * 3), 0, 1);
    return regular * clamp((this.repeats(usual) - 0.2) / 0.4, 0, 1);
  }

  /** How much the wave looks like itself one beat earlier; noise doesn't. */
  private repeats(beat: number): number {
    const wave = this.wave.last(5 * PPG_RATE);
    let best = 0;
    // Beats vary in length, so allow the match to slide a little.
    for (let lag = Math.round(beat * PPG_RATE * 0.92); lag <= beat * PPG_RATE * 1.08; lag++) {
      let both = 0;
      let now = 0;
      let then = 0;
      for (let i = lag; i < wave.length; i++) {
        both += wave[i] * wave[i - lag];
        now += wave[i] ** 2;
        then += wave[i - lag] ** 2;
      }
      best = Math.max(best, both / Math.sqrt(now * then || 1));
    }
    return best;
  }

  rate(): number | null {
    if (this.confidence() < 0.4) return null;
    const now = this.n / PPG_RATE;
    const good = this.beats.filter((b) => now - b.at < 10 && b.interval !== null).map((b) => b.interval!);
    return 60 / median(good);
  }

  /** The filtered pulse wave, for drawing. */
  recentWave(seconds: number): Float64Array {
    return this.wave.last(Math.round(seconds * PPG_RATE));
  }
}

/** Beat-to-beat variability over intervals judged trustworthy, in ms. */
export function variability(beats: Beat[]): { rmssd: number; sdnn: number } | null {
  const intervals = beats.filter((b) => b.interval !== null).map((b) => b.interval! * 1000);
  if (intervals.length < 30) return null;
  const differences: number[] = [];
  for (let i = 1; i < beats.length; i++) {
    const a = beats[i - 1].interval;
    const b = beats[i].interval;
    if (a !== null && b !== null) differences.push(((b - a) * 1000) ** 2);
  }
  const average = mean(intervals);
  return {
    rmssd: Math.sqrt(mean(differences)),
    sdnn: Math.sqrt(mean(intervals.map((v) => (v - average) ** 2))),
  };
}

/** Watches the infrared and red sensors and listens to whichever pulses more clearly. */
export class HeartAnalyzer {
  private infrared = new BeatDetector();
  private red = new BeatDetector();
  private clocks = [new PacketClock(), new PacketClock(), new PacketClock()];
  /** Raw infrared level, which also rises and falls with the breath. */
  level = new Ring(60 * PPG_RATE);
  active = this.infrared;
  onBeat: (beat: Beat) => void = () => {};

  push(channel: number, index: number, samples: number[]): number {
    const gap = this.clocks[channel]?.gapBefore(index) ?? -1;
    if (gap < 0) return 0;
    const detector = channel === 1 ? this.infrared : channel === 2 ? this.red : null;
    const missing = Math.min(gap * PPG_PER_PACKET, 10 * PPG_RATE);
    if (!detector) return missing;
    for (let i = 0; i < missing; i++) this.feed(detector, channel, samples[0]);
    if (missing) detector.skip();
    for (const v of samples) this.feed(detector, channel, v);
    if (channel === 2) {
      const other = this.active === this.infrared ? this.red : this.infrared;
      // Only switch when clearly better, so the sound doesn't flip back and forth.
      if (other.confidence() > this.active.confidence() + 0.3) this.active = other;
    }
    return missing;
  }

  private feed(detector: BeatDetector, channel: number, value: number): void {
    if (channel === 1) this.level.push(value);
    const beat = detector.push(value);
    if (beat && detector === this.active) this.onBeat(beat);
  }
}
