import { mean } from '../dsp/basics';
import { BAND_NAMES, type Bands } from '../dsp/eeg';
import { variability, type Beat } from '../dsp/heart';
import { zoneOf } from './score';
import type { Series, SessionEvent, SessionRecord, Summary } from './types';

const present = <T>(values: (T | null)[]): T[] => values.filter((v): v is T => v !== null);
const average = (values: (number | null)[]): number | null => {
  const real = present(values);
  return real.length ? mean(real) : null;
};

export function summarize(
  series: Series, events: SessionEvent[], beats: Beat[], alphaPeak: number | null,
): Summary {
  const zones = series.score.map((s) => (s === null ? null : zoneOf(s)));
  const scored = present(zones);
  const share = (zone: string) =>
    scored.length ? (100 * scored.filter((z) => z === zone).length) / scored.length : null;

  let longestCalm = 0;
  let run = 0;
  for (const zone of zones) {
    run = zone === 'calm' ? run + 1 : 0;
    longestCalm = Math.max(longestCalm, run);
  }

  const bandRows = present(series.bands);
  let bands: Bands | null = null;
  if (bandRows.length) {
    bands = {} as Bands;
    for (const b of BAND_NAMES) bands[b] = mean(bandRows.map((row) => row[b]));
  }

  const hearts = present(series.heart);
  const hrv = variability(beats);
  const times = (kind: SessionEvent['kind']) => events.filter((e) => e.kind === kind).length;
  return {
    score: average(series.score),
    calm: share('calm'),
    neutral: share('neutral'),
    active: share('active'),
    longestCalm,
    birds: times('bird'),
    recoveries: times('recovery'),
    heart: average(series.heart),
    heartLow: hearts.length ? Math.min(...hearts) : null,
    rmssd: hrv?.rmssd ?? null,
    sdnn: hrv?.sdnn ?? null,
    breath: average(series.breath),
    match: average(series.match),
    stillness: average(series.stillness),
    alphaPeak,
    bands,
  };
}

/** "1 minute", "2 minutes". */
export const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`;

/** Local calendar day, so a session at 11pm counts for today. */
export function dayKey(time: number): string {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dayBefore(time: number, days: number): number {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days, 12).getTime();
}

export interface Habit {
  streak: number;
  bestStreak: number;
  minutesToday: number;
  totalMinutes: number;
  sessions: number;
  minutesByDay: Map<string, number>;
}

/** Simulated sessions are for trying things out, so they never count. */
export function habit(records: SessionRecord[], now: number): Habit {
  const minutesByDay = new Map<string, number>();
  const real = records.filter((r) => r.source !== 'simulated' && r.seconds >= 30);
  for (const r of real) {
    const key = dayKey(r.startedAt);
    minutesByDay.set(key, (minutesByDay.get(key) ?? 0) + r.seconds / 60);
  }
  // Today not being done yet doesn't break the streak.
  let streak = 0;
  for (let back = minutesByDay.has(dayKey(now)) ? 0 : 1; minutesByDay.has(dayKey(dayBefore(now, back))); back++) streak++;

  let bestStreak = 0;
  for (const key of minutesByDay.keys()) {
    const start = new Date(`${key}T12:00:00`).getTime();
    if (minutesByDay.has(dayKey(dayBefore(start, 1)))) continue;
    let run = 1;
    while (minutesByDay.has(dayKey(dayBefore(start, -run)))) run++;
    bestStreak = Math.max(bestStreak, run);
  }
  return {
    streak,
    bestStreak,
    minutesToday: minutesByDay.get(dayKey(now)) ?? 0,
    totalMinutes: real.reduce((sum, r) => sum + r.seconds / 60, 0),
    sessions: real.length,
    minutesByDay,
  };
}
