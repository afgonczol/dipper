import { breathRate, type BreathSources } from '../dsp/breath';
import { EegAnalyzer, type EegFrame } from '../dsp/eeg';
import { HeartAnalyzer, type Beat } from '../dsp/heart';
import { MotionAnalyzer } from '../dsp/motion';
import type { Reading } from './protocol';

export interface Vitals {
  frame: EegFrame | null;
  heart: number | null;
  breath: number | null;
  stillness: number | null;
  lean: number | null;
}

export type RawListener = (reading: Reading) => void;

/** Everything we currently know about the wearer, built from the raw stream. */
export class Monitor {
  eeg = new EegAnalyzer();
  heart = new HeartAnalyzer();
  motion = new MotionAnalyzer();
  battery: number | null = null;
  vitals: Vitals = { frame: null, heart: null, breath: null, stillness: null, lean: null };
  /** When the last EEG packet arrived, by the wall clock. */
  lastEeg = 0;
  /** Goes up each time the analysers start over, e.g. after a reconnect. */
  generation = 0;

  private beatListeners = new Set<(beat: Beat) => void>();
  private rawListeners = new Set<RawListener>();
  private breathDue = 0;

  constructor() {
    this.wire();
  }

  private wire(): void {
    this.heart.onBeat = (beat) => this.beatListeners.forEach((listen) => listen(beat));
  }

  /** Start fresh: the headband's packet counters restart when it reconnects. */
  reset(): void {
    this.eeg = new EegAnalyzer();
    this.heart = new HeartAnalyzer();
    this.motion = new MotionAnalyzer();
    this.vitals = { frame: null, heart: null, breath: null, stillness: null, lean: null };
    this.generation++;
    this.wire();
  }

  onBeat(listen: (beat: Beat) => void): () => void {
    this.beatListeners.add(listen);
    return () => this.beatListeners.delete(listen);
  }

  onRaw(listen: RawListener): () => void {
    this.rawListeners.add(listen);
    return () => this.rawListeners.delete(listen);
  }

  receive(reading: Reading, now: number): void {
    switch (reading.type) {
      case 'eeg':
        this.lastEeg = now;
        this.eeg.push(reading.channel, reading.index, reading.samples);
        break;
      case 'ppg':
        this.heart.push(reading.channel, reading.index, reading.samples);
        break;
      case 'accel':
      case 'gyro':
        this.motion.push(reading.type, reading.index, reading.samples);
        break;
      case 'battery':
        this.battery = reading.percent;
        return;
    }
    this.rawListeners.forEach((listen) => listen(reading));
  }

  get breathSources(): BreathSources {
    return { level: this.heart.level, tilt: this.motion.tilt, side: this.motion.side };
  }

  /** Recomputes the vitals. Call about four times a second. */
  refresh(now: number): Vitals {
    const flowing = now - this.lastEeg < 1500;
    let { breath } = this.vitals;
    if (now >= this.breathDue) {
      this.breathDue = now + 2000;
      breath = breathRate(this.breathSources);
    }
    this.vitals = flowing
      ? {
          frame: this.eeg.analyze(),
          heart: this.heart.active.rate(),
          breath,
          stillness: this.motion.stillness(),
          lean: this.motion.lean(),
        }
      : { frame: null, heart: null, breath: null, stillness: null, lean: null };
    return this.vitals;
  }
}
