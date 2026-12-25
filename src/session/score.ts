import { clamp, deviation, median } from '../dsp/basics';
import type { EegFrame } from '../dsp/eeg';
import type { FeedbackSignal } from './protocols';

export type Zone = 'calm' | 'neutral' | 'active';
export type Difficulty = 'easy' | 'medium' | 'hard';

/** Your resting level on one electrode: where it sits and how much it wanders. */
export interface Level {
  centre: number;
  spread: number;
}

export interface Baseline {
  signal: string;
  at: number;
  /** One per electrode; null where contact was too poor to learn from. */
  levels: (Level | null)[];
}

const MIN_SAMPLES = 24;
export const CALM_AT = 65;
export const ACTIVE_AT = 35;

/** Learns a baseline while the wearer sits quietly. */
export class Calibrator {
  private values: number[][] = [[], [], [], []];

  constructor(private signal: FeedbackSignal) {}

  add(frame: EegFrame): void {
    frame.channels.forEach((c, i) => {
      if (!c.bands) return;
      const v = this.signal.measure(c.bands);
      if (Number.isFinite(v)) this.values[i].push(v);
    });
  }

  finish(at: number): Baseline | null {
    const levels = this.values.map((v) =>
      // The floor keeps a very steady calibration from making the score twitchy.
      v.length >= MIN_SAMPLES ? { centre: median(v), spread: Math.max(0.2, deviation(v)) } : null,
    );
    return levels.some(Boolean) ? { signal: this.signal.id, at, levels } : null;
  }
}

const HARDER: Record<Difficulty, number> = { easy: -0.2, medium: 0, hard: 0.23 };
/**
 * Levels are measured in one electrode's moment-to-moment spread, but the score
 * uses the average of four, smoothed over time, which wanders only about half
 * as far. Without a steep curve to make up for it, everything looks neutral.
 */
const STEEPNESS = 2.2;
const SMOOTH_SECONDS = 1.8;
const FORGET_SECONDS = 5;
const FIRST_BIRD = 8;
const NEXT_BIRD = 6;

export interface ScoreUpdate {
  score: number | null;
  zone: Zone | null;
  bird: boolean;
  recovery: boolean;
}

export const zoneOf = (score: number): Zone => (score >= CALM_AT ? 'calm' : score < ACTIVE_AT ? 'active' : 'neutral');

/**
 * Turns each EEG frame into a 0 to 100 score against the baseline, where 50 is
 * your own resting level, and spots the two moments worth marking: a stretch of
 * steady calm (a bird) and coming back after the mind was busy (a recovery).
 */
export class Scorer {
  private level: number | null = null;
  private blind = 0;
  private calmFor = 0;
  private birdAt = FIRST_BIRD;
  private activeFor = 0;
  private wandered = false;
  private backFor = 0;

  constructor(
    private signal: FeedbackSignal,
    private baseline: Baseline,
    private difficulty: Difficulty,
  ) {}

  update(frame: EegFrame | null, dt: number): ScoreUpdate {
    let sum = 0;
    let n = 0;
    frame?.channels.forEach((c, i) => {
      const level = this.baseline.levels[i];
      if (!c.bands || !level) return;
      const z = (this.signal.measure(c.bands) - level.centre) / level.spread;
      if (!Number.isFinite(z)) return;
      sum += clamp(z, -4, 4);
      n++;
    });

    if (n) {
      this.blind = 0;
      const z = sum / n;
      this.level = this.level === null ? z : this.level + (z - this.level) * (1 - Math.exp(-dt / SMOOTH_SECONDS));
    } else {
      // Hold through a blink or two, then admit we can't see.
      this.blind += dt;
      if (this.blind > FORGET_SECONDS) this.level = null;
    }
    if (this.level === null) {
      this.calmFor = 0;
      this.birdAt = FIRST_BIRD;
      return { score: null, zone: null, bird: false, recovery: false };
    }

    const score = 100 / (1 + Math.exp(-STEEPNESS * (this.level - HARDER[this.difficulty])));
    const zone = zoneOf(score);

    let bird = false;
    if (zone === 'calm') {
      if (n) this.calmFor += dt;
      if (this.calmFor >= this.birdAt) {
        bird = true;
        this.birdAt += NEXT_BIRD;
      }
    } else {
      this.calmFor = 0;
      this.birdAt = FIRST_BIRD;
    }

    let recovery = false;
    if (zone === 'active') {
      this.backFor = 0;
      this.activeFor += dt;
      if (this.activeFor >= 3) this.wandered = true;
    } else {
      this.activeFor = 0;
      if (this.wandered && (this.backFor += dt) >= 2) {
        recovery = true;
        this.wandered = false;
        this.backFor = 0;
      }
    }
    return { score, zone, bird, recovery };
  }
}
