import type { Bands } from '../dsp/eeg';
import type { Difficulty } from './score';

export type Mode = 'mind' | 'heart' | 'breath' | 'body' | 'guided' | 'timer';

export const MODES: { id: Mode; name: string; about: string }[] = [
  { id: 'mind', name: 'Mind', about: 'The water follows your brain. It quiets as you do, and the dipper sings when you stay calm.' },
  { id: 'heart', name: 'Heart', about: 'Hear your own heartbeat as a soft drum.' },
  { id: 'breath', name: 'Breath', about: 'Follow a pacer and see how closely your body keeps time.' },
  { id: 'body', name: 'Body', about: 'Sit still. Chimes tell you when you move or slump.' },
  { id: 'guided', name: 'Guided', about: 'Spoken meditations, or your own script.' },
  { id: 'timer', name: 'Timer', about: 'Just a bell at each end, with everything still recorded.' },
];

export interface Plan {
  mode: Mode;
  minutes: number;
  soundscape: string;
  signal: string;
  difficulty: Difficulty;
  breath: string;
  guide: string;
  /** Minutes between interval bells in timer mode, 0 for none. */
  interval: number;
  /** Skip calibration and reuse the last baseline. */
  reuseBaseline: boolean;
}

export interface SessionEvent {
  /** Seconds into the session. */
  at: number;
  kind: 'bird' | 'recovery' | 'move' | 'lean' | 'mark';
}

/** One value per second; null where there was nothing trustworthy to record. */
export interface Series {
  score: (number | null)[];
  heart: (number | null)[];
  breath: (number | null)[];
  match: (number | null)[];
  stillness: (number | null)[];
  bands: (Bands | null)[];
}

export interface Summary {
  score: number | null;
  /** Shares of scored time, 0 to 100. */
  calm: number | null;
  neutral: number | null;
  active: number | null;
  longestCalm: number;
  birds: number;
  recoveries: number;
  heart: number | null;
  heartLow: number | null;
  rmssd: number | null;
  sdnn: number | null;
  breath: number | null;
  match: number | null;
  stillness: number | null;
  alphaPeak: number | null;
  bands: Bands | null;
}

export interface SessionRecord {
  id: string;
  startedAt: number;
  plan: Plan;
  title: string;
  source: 'headband' | 'simulated' | 'none';
  /** Seconds actually practised, pauses excluded. */
  seconds: number;
  finished: boolean;
  /** When the baseline behind the score was recorded, if there is one. */
  baselineAt: number | null;
  series: Series;
  events: SessionEvent[];
  summary: Summary;
  note: string;
  feeling: number | null;
  hasRaw: boolean;
}
