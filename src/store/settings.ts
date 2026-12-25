import { effect, signal } from '@preact/signals';
import type { Baseline } from '../session/score';
import type { Plan } from '../session/types';

/** A guided session someone wrote themselves. */
export interface Script {
  id: string;
  name: string;
  text: string;
}

export interface Settings {
  plan: Plan;
  volume: { water: number; cues: number; voice: number };
  goalMinutes: number;
  keepRaw: boolean;
  /** Which recording reads the built-in sessions, or 'browser' for the browser's voice. */
  narrator: string;
  /** Name of the speechSynthesis voice, or empty for the best one on the device. */
  speaker: string;
  /** The latest calibration for each feedback signal. */
  baselines: Record<string, Baseline>;
  scripts: Script[];
}

export const DEFAULTS: Settings = {
  plan: {
    mode: 'mind',
    minutes: 10,
    soundscape: 'river',
    signal: 'calm',
    difficulty: 'medium',
    breath: 'even',
    guide: 'arrive',
    interval: 0,
    reuseBaseline: false,
  },
  volume: { water: 0.7, cues: 0.7, voice: 0.9 },
  goalMinutes: 10,
  keepRaw: true,
  narrator: 'heart',
  speaker: '',
  baselines: {},
  scripts: [],
};

const KEY = 'dipper.settings';

function load(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    return {
      ...DEFAULTS,
      ...saved,
      plan: { ...DEFAULTS.plan, ...saved.plan },
      volume: { ...DEFAULTS.volume, ...saved.volume },
    };
  } catch {
    return DEFAULTS;
  }
}

export const settings = signal<Settings>(load());

effect(() => {
  const text = JSON.stringify(settings.value);
  try {
    localStorage.setItem(KEY, text);
  } catch {
    // Private browsing: settings last until the tab closes.
  }
});

export const change = (patch: Partial<Settings>): void => {
  settings.value = { ...settings.value, ...patch };
};
export const changePlan = (patch: Partial<Plan>): void =>
  change({ plan: { ...settings.value.plan, ...patch } });
