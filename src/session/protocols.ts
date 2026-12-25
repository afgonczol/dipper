import { BAND_NAMES, type Bands } from '../dsp/eeg';

/**
 * What "calm" means is a choice, not a fact, so it's yours to make. Each signal
 * boils one electrode's band powers down to one number. That number is then
 * compared with your own calibration, so only its movement matters.
 */
export interface FeedbackSignal {
  id: string;
  name: string;
  about: string;
  /** Label for the high end, e.g. "calm" or "focused". */
  high: string;
  measure(bands: Bands): number;
}

const relative = (bands: Bands): Bands => {
  const total = BAND_NAMES.reduce((sum, b) => sum + bands[b], 0) || 1;
  const out = {} as Bands;
  for (const b of BAND_NAMES) out[b] = bands[b] / total;
  return out;
};

/**
 * Weights of BrainFlow's default "restfulness" classifier (MIT licensed),
 * a logistic regression over relative band powers. tests/brainflow checks
 * these against the library itself.
 */
export const RESTFULNESS = {
  intercept: 2.146761352940066,
  delta: -0.74988390503667,
  theta: -6.57995219371922,
  alpha: 28.99411366453636,
  beta: 0.87503878875159,
  gamma: -76.86709227040762,
};

export const FEEDBACK: FeedbackSignal[] = [
  {
    id: 'calm',
    name: 'Calm',
    about: 'Rises with alpha waves and falls with the fast activity of effort and muscle tension. The best place to start.',
    high: 'calm',
    // The weights add up to zero, so a looser or tighter band doesn't change the result.
    measure: (b) => Math.log(b.alpha) - 0.6 * Math.log(b.beta) - 0.4 * Math.log(b.gamma),
  },
  {
    id: 'alpha',
    name: 'Alpha',
    about: 'Classic alpha training: alpha compared with its neighbours. Works best with eyes closed.',
    high: 'high alpha',
    measure: (b) => Math.log(b.alpha) - Math.log(b.theta + b.beta),
  },
  {
    id: 'restful',
    name: 'Restfulness (BrainFlow)',
    about: "The restfulness model from the open source BrainFlow library, trained on other people's recordings.",
    high: 'restful',
    measure: (b) => {
      const r = relative(b);
      return BAND_NAMES.reduce((sum, band) => sum + RESTFULNESS[band] * r[band], RESTFULNESS.intercept);
    },
  },
  {
    id: 'focus',
    name: 'Focus',
    about: 'Beta against alpha and theta, a ratio used in attention research. Try it with eyes open while you read or work.',
    high: 'focused',
    measure: (b) => Math.log(b.beta) - Math.log(b.alpha + b.theta),
  },
];

export const feedbackById = (id: string): FeedbackSignal => FEEDBACK.find((f) => f.id === id) ?? FEEDBACK[0];

/** `in`, `hold`, `out`, `rest`, in seconds. */
export interface BreathPattern {
  id: string;
  name: string;
  about: string;
  phases: [number, number, number, number];
}

export const BREATHS: BreathPattern[] = [
  { id: 'even', name: 'Even, 5.5 in and out', about: 'About five and a half breaths a minute, where heart and breath tend to fall in step.', phases: [5.5, 0, 5.5, 0] },
  { id: 'long', name: 'Long out-breath, 4 in 6 out', about: 'A longer out-breath helps you settle.', phases: [4, 0, 6, 0] },
  { id: 'box', name: 'Box, 4 by 4', about: 'In, hold, out, hold. Steady and easy to follow.', phases: [4, 4, 4, 4] },
  { id: '478', name: '4-7-8', about: 'A slow wind-down before sleep. Skip the holds if they feel uncomfortable.', phases: [4, 7, 8, 0] },
  { id: 'gentle', name: 'Gentle, 3 in 4 out', about: 'Shorter breaths if slow breathing is new to you.', phases: [3, 0, 4, 0] },
];

export const breathById = (id: string): BreathPattern => BREATHS.find((b) => b.id === id) ?? BREATHS[0];

export type BreathPhase = 'in' | 'hold' | 'out' | 'rest';
const PHASES: BreathPhase[] = ['in', 'hold', 'out', 'rest'];

export const breathPeriod = (pattern: BreathPattern): number => pattern.phases.reduce((a, b) => a + b, 0);

export interface BreathMoment {
  phase: BreathPhase;
  /** 0 to 1 through this phase. */
  progress: number;
  /** 0 empty to 1 full. */
  fullness: number;
  seconds: number;
  cycle: number;
}

/** Where the pacer is after `elapsed` seconds. */
export function breathAt(pattern: BreathPattern, elapsed: number): BreathMoment {
  const period = breathPeriod(pattern);
  const cycle = Math.floor(elapsed / period);
  let left = elapsed - cycle * period;
  for (let i = 0; i < 4; i++) {
    const seconds = pattern.phases[i];
    if (left < seconds || (i === 3 && seconds > 0)) {
      const progress = Math.min(1, left / seconds);
      const eased = 0.5 - 0.5 * Math.cos(Math.PI * progress);
      const phase = PHASES[i];
      const fullness = phase === 'in' ? eased : phase === 'hold' ? 1 : phase === 'out' ? 1 - eased : 0;
      return { phase, progress, fullness, seconds, cycle };
    }
    left -= seconds;
  }
  return { phase: 'in', progress: 0, fullness: 0, seconds: pattern.phases[0], cycle: cycle + 1 };
}
