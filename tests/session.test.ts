import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Monitor } from '../src/device/monitor';
import { SimulatedHeadband, type SimulatorOptions } from '../src/device/simulator';
import { SessionEngine, type EngineOptions, type Voice } from '../src/session/engine';
import { BREATHS, FEEDBACK, breathAt, breathPeriod } from '../src/session/protocols';
import { RawRecorder, type RawChunk } from '../src/session/recorder';
import { Scorer, type Baseline } from '../src/session/score';
import { count, habit } from '../src/session/summary';
import type { Plan, SessionRecord } from '../src/session/types';
import { deleteSession, loadRaw, saveRaw, saveSession, allSessions } from '../src/store/db';
import { makeBackup, rawCsvParts, readBackup, sessionCsv } from '../src/store/export';

const PLAN: Plan = {
  mode: 'mind', minutes: 2, soundscape: 'river', signal: 'calm', difficulty: 'medium',
  breath: 'even', guide: '', interval: 0, reuseBaseline: false,
};

function rig(plan: Partial<Plan>, sim: SimulatorOptions | null, extra: Partial<EngineOptions> = {}) {
  const heard: string[] = [];
  const intensity: number[] = [];
  const voice: Voice = {
    setIntensity: (v) => intensity.push(v),
    bell: (kind) => heard.push(`bell:${kind}`),
    bird: () => heard.push('bird'),
    heartbeat: () => heard.push('beat'),
    chime: () => heard.push('chime'),
    slump: () => heard.push('slump'),
    breathe: (phase) => heard.push(`breath:${phase}`),
    signalLost: () => heard.push('lost'),
  };
  const headband = sim && new SimulatedHeadband({ seed: 1, ...sim });
  const monitor = headband && new Monitor();
  let now = 1_800_000_000_000;
  if (headband && monitor) headband.onReading = (r) => monitor.receive(r, now);
  const saved: SessionRecord[] = [];
  const raw: RawChunk[] = [];
  const engine = new SessionEngine({
    plan: { ...PLAN, ...plan }, title: 'Test', id: 'test', startedAt: now, monitor, simulated: true, voice,
    baseline: null, onSave: (r) => saved.push(r), onRaw: (c) => raw.push(c), ...extra,
  });
  const step = (seconds: number) => {
    for (let i = 0; i < seconds * 4; i++) {
      now += 250;
      headband?.advance(0.25);
      monitor?.refresh(now);
      engine.tick(now);
    }
  };
  /** Time passes, but nothing gets to run. */
  const sleep = (seconds: number) => (now += seconds * 1000);
  const count = (sound: string) => heard.filter((h) => h === sound).length;
  return { engine, headband, monitor, step, sleep, heard, count, intensity, saved, raw };
}

describe('a mind session', () => {
  it('calibrates, then rewards more calm and flags less', () => {
    const r = rig({}, { calm: 0.5 });
    r.step(4);
    expect(r.engine.phase.value).toBe('calibrating');
    r.step(50);
    expect(r.engine.phase.value).toBe('running');
    expect(r.count('bell:start')).toBe(1);

    r.headband!.calm = 0.95;
    r.step(40);
    const calm = r.engine.live.value;
    expect(calm.zone).toBe('calm');
    expect(r.count('bird')).toBeGreaterThan(2);
    const quiet = r.intensity.at(-1)!;

    r.headband!.calm = 0.05;
    r.step(25);
    const busy = r.engine.live.value;
    expect(busy.zone).toBe('active');
    expect(r.intensity.at(-1)!).toBeGreaterThan(quiet + 0.3);

    r.headband!.calm = 0.8;
    r.step(80);
    expect(r.engine.phase.value).toBe('done');
    const record = r.saved.at(-1)!;
    expect(record.finished).toBe(true);
    expect(record.seconds).toBe(120);
    expect(record.series.score).toHaveLength(120);
    expect(record.summary.recoveries).toBe(1);
    expect(record.summary.birds).toBe(r.count('bird'));
    const { calm: c, neutral, active } = record.summary;
    expect(c! + neutral! + active!).toBeCloseTo(100, 6);
    expect(record.summary.heart!).toBeGreaterThan(58);
    expect(record.summary.stillness!).toBeGreaterThan(80);
    expect(r.count('bell:end')).toBe(1);
  });

  it('moves out of neutral for a change half the size of the usual wander', () => {
    const signal = { ...FEEDBACK[0], measure: (b: { alpha: number }) => b.alpha };
    const baseline: Baseline = { signal: 'calm', at: 0, levels: [0, 1, 2, 3].map(() => ({ centre: 0, spread: 1 })) };
    const settle = (alpha: number) => {
      const scorer = new Scorer(signal, baseline, 'medium');
      const bands = { delta: 1, theta: 1, alpha, beta: 1, gamma: 1 };
      const frame = { channels: [0, 1, 2, 3].map(() => ({ contact: 'good' as const, bands })), relative: null };
      let score = 0;
      for (let i = 0; i < 40; i++) score = scorer.update(frame as never, 0.25).score!;
      return score;
    };
    expect(settle(0)).toBeCloseTo(50, 6);
    expect(settle(0.5)).toBeGreaterThan(70);
    expect(settle(-0.5)).toBeLessThan(30);
  });

  it('scores resting-as-calibrated near the middle', () => {
    for (const seed of [1, 2, 3]) {
      const r = rig({}, { calm: 0.5, seed });
      r.step(180);
      expect(r.saved.at(-1)!.summary.score!).toBeGreaterThan(30);
      expect(r.saved.at(-1)!.summary.score!).toBeLessThan(70);
    }
  });

  it('every feedback signal except focus rises with simulated calm', () => {
    for (const { id } of FEEDBACK) {
      const r = rig({ signal: id }, { calm: 0.5 });
      r.step(60);
      r.headband!.calm = 1;
      r.step(20);
      const high = r.engine.live.value.score!;
      r.headband!.calm = 0;
      r.step(20);
      const low = r.engine.live.value.score!;
      if (id === 'focus') expect(high).toBeLessThan(low);
      else expect(high, id).toBeGreaterThan(low + 20);
    }
  });

  it('waits for contact instead of calibrating on noise', () => {
    const r = rig({}, { calm: 0.5 });
    [0, 1, 2, 3].forEach((ch) => r.headband!.loose.add(ch));
    r.step(90);
    expect(r.engine.phase.value).toBe('calibrating');
    expect(r.engine.calibration.value).toBe(0);
    expect(r.engine.notice.value).toMatch(/clear signal/);
    r.headband!.loose.clear();
    r.step(52);
    expect(r.engine.phase.value).toBe('running');
  });

  it('keeps going on three electrodes, and says when it has none', () => {
    const r = rig({}, { calm: 0.5 });
    r.step(52);
    r.headband!.loose.add(0);
    r.step(20);
    expect(r.engine.live.value.score).not.toBeNull();
    [1, 2, 3].forEach((ch) => r.headband!.loose.add(ch));
    r.step(25);
    expect(r.engine.live.value.score).toBeNull();
    expect(r.engine.live.value.signalLost).toBe(true);
    expect(r.count('lost')).toBe(1);
  });

  it('can reuse the last baseline and skip calibration', () => {
    let kept: Baseline | null = null;
    const first = rig({}, { calm: 0.5 }, { onBaseline: (b) => (kept = b) });
    first.step(50);
    const second = rig({ reuseBaseline: true }, { calm: 0.5 }, { baseline: kept });
    second.step(5);
    expect(second.engine.phase.value).toBe('running');
    expect(second.engine.live.value.score).not.toBeNull();
  });

  it('will not use a baseline made for a different signal', () => {
    let kept: Baseline | null = null;
    rig({}, { calm: 0.5 }, { onBaseline: (b) => (kept = b) }).step(50);
    const other = rig({ reuseBaseline: true, signal: 'alpha' }, { calm: 0.5 }, { baseline: kept });
    other.step(1);
    expect(other.engine.phase.value).toBe('calibrating');
  });
});

describe('other sessions', () => {
  it('heart: drums once per beat', () => {
    const r = rig({ mode: 'heart', minutes: 1 }, { heartRate: 60 });
    r.step(61);
    expect(r.count('beat')).toBeGreaterThan(50);
    expect(r.count('beat')).toBeLessThan(62);
  });

  it('breath: paces, and scores someone who keeps up', () => {
    const r = rig({ mode: 'breath', minutes: 2, breath: 'long' }, { breathsPerMinute: 6 });
    r.step(121);
    expect(r.count('breath:in')).toBe(12);
    expect(r.saved.at(-1)!.summary.match!).toBeGreaterThan(70);
  });

  it('body: chimes when you move', () => {
    const r = rig({ mode: 'body', minutes: 1 }, {});
    r.step(20);
    expect(r.count('chime')).toBe(0);
    r.headband!.shaking = 1;
    r.step(3);
    r.headband!.shaking = 0;
    r.step(20);
    expect(r.count('chime')).toBe(1);
  });

  it('timer: works with no headband and rings the intervals', () => {
    const r = rig({ mode: 'timer', minutes: 5, interval: 1 }, null);
    r.step(301);
    expect(r.count('bell:interval')).toBe(4);
    expect(r.saved.at(-1)).toMatchObject({ source: 'none', seconds: 300, finished: true });
  });

  it('pausing stops the clock and ending early says so', () => {
    const r = rig({ mode: 'timer', minutes: 5 }, null);
    r.step(20);
    r.engine.pause();
    r.step(60);
    r.engine.resume();
    r.step(10);
    r.engine.finish();
    expect(r.saved.at(-1)).toMatchObject({ seconds: 30, finished: false });
  });

  it("waits instead of counting the time the device was asleep", () => {
    const r = rig({ mode: 'timer', minutes: 45 }, null);
    r.step(60);
    r.sleep(3600);
    r.step(1);
    expect(r.engine.phase.value).toBe('paused');
    expect(r.engine.notice.value).toMatch(/asleep for 60 minutes/);
    expect(r.engine.elapsed.value).toBeCloseTo(60, 0);
    r.engine.resume();
    expect(r.engine.notice.value).toBeNull();
    r.step(30);
    r.engine.finish();
    expect(r.saved.at(-1)).toMatchObject({ seconds: 90, finished: false });
  });

  it('still counts a hidden tab, which only gets to run once a minute', () => {
    const r = rig({ mode: 'timer', minutes: 5 }, null);
    r.step(1);
    for (let i = 0; i < 5; i++) {
      r.sleep(60);
      r.step(0.25);
    }
    expect(r.saved.at(-1)).toMatchObject({ seconds: 300, finished: true });
  });

  it('saves along the way', () => {
    const r = rig({ mode: 'timer', minutes: 5 }, null);
    r.step(40);
    expect(r.saved).toHaveLength(2);
  });
});

describe('breath pacer', () => {
  it('walks through every phase for its full time', () => {
    for (const pattern of BREATHS) {
      const spent = { in: 0, hold: 0, out: 0, rest: 0 };
      for (let t = 0; t < breathPeriod(pattern) * 10; t += 0.01) {
        const m = breathAt(pattern, t);
        spent[m.phase] += 0.001;
        expect(m.fullness).toBeGreaterThanOrEqual(0);
        expect(m.fullness).toBeLessThanOrEqual(1);
      }
      Object.values(spent).forEach((s, i) => expect(s).toBeCloseTo(pattern.phases[i], 1));
    }
  });
});

describe('raw recording', () => {
  it('keeps every sample, with columns in step', () => {
    const r = rig({ mode: 'timer', minutes: 1 }, {});
    r.step(61);
    const total = (stream: keyof RawChunk) => r.raw.reduce((n, c) => n + c[stream][0].length, 0);
    expect(total('eeg') / 256).toBeGreaterThan(59.5);
    expect(total('eeg') / 256).toBeLessThan(60.5);
    expect(total('ppg') / 64).toBeGreaterThan(59);
    expect(total('accel') / 52).toBeGreaterThan(59);
    for (const chunk of r.raw) expect(new Set(chunk.eeg.map((c) => c.length)).size).toBe(1);
  });

  it('leaves lost packets as gaps in the right place', () => {
    const recorder = new RawRecorder();
    recorder.sync(0);
    const send = (index: number, channel: number) =>
      recorder.add({ type: 'eeg', channel, index, samples: new Array(12).fill(index) });
    // Electrode 2 speaks first; electrode 0 misses packet 12.
    send(10, 2);
    for (const index of [11, 12, 13]) for (const ch of [2, 0, 1, 3]) if (!(index === 12 && ch === 0)) send(index, ch);
    const { eeg } = recorder.take()!;
    expect(eeg.map((c) => c.length)).toEqual([36, 36, 36, 36]);
    expect([eeg[0][0], eeg[0][12], eeg[0][24]]).toEqual([11, NaN, 13]);
    expect([eeg[2][0], eeg[2][12], eeg[2][24]]).toEqual([11, 12, 13]);
  });

  it('pads across a reconnect so times stay right', () => {
    const recorder = new RawRecorder();
    recorder.sync(0);
    for (const ch of [0, 1, 2, 3]) recorder.add({ type: 'eeg', channel: ch, index: 501, samples: new Array(12).fill(1) });
    recorder.sync(2);
    for (const index of [3, 4]) for (const ch of [0, 1, 2, 3]) recorder.add({ type: 'eeg', channel: ch, index, samples: new Array(12).fill(2) });
    const { eeg } = recorder.take()!;
    expect(eeg[0]).toHaveLength(512 + 12);
    expect(eeg[0][512]).toBe(2);
  });
});

describe('storage and export', () => {
  it('round-trips sessions, raw data and backups', async () => {
    const r = rig({ minutes: 1 }, { calm: 0.6 });
    r.step(110);
    const record = r.saved.at(-1)!;
    await saveSession(record);
    await Promise.all(r.raw.map((chunk, i) => saveRaw(record.id, i, chunk)));
    expect((await allSessions())[0]).toEqual(record);

    const chunks = await loadRaw(record.id);
    expect(chunks).toHaveLength(r.raw.length);
    const lines = rawCsvParts(record, chunks, 'eeg').join('').trim().split('\n');
    expect(lines[0]).toBe('timestamps,TP9,AF7,AF8,TP10');
    expect(lines).toHaveLength(1 + chunks.reduce((n, c) => n + c.eeg[0].length, 0));
    expect(Number(lines[257].split(',')[0]) - Number(lines[1].split(',')[0])).toBeCloseTo(1, 3);

    const csv = sessionCsv(record).trim().split('\n');
    expect(csv).toHaveLength(61);
    expect(new Set(csv.map((l) => l.split(',').length)).size).toBe(1);

    const scripts = [{ id: 'mine', name: 'Mine', text: 'Sit. [2]' }];
    expect(readBackup(makeBackup([record], scripts))).toEqual({ sessions: [{ ...record, hasRaw: false }], scripts });
    const { scripts: _, ...older } = JSON.parse(makeBackup([record], []));
    expect(readBackup(JSON.stringify(older)).scripts).toEqual([]);
    expect(() => readBackup('{"hello":1}')).toThrow(/isn't a Dipper backup/);
    expect(() => readBackup(makeBackup([record], [{ id: 'mine' }] as never))).toThrow(/damaged/);

    await deleteSession(record.id);
    expect(await allSessions()).toEqual([]);
    expect(await loadRaw(record.id)).toEqual([]);
  });
});

describe('wording', () => {
  it('counts one of something as one', () => {
    expect([0, 1, 2].map((n) => count(n, 'minute'))).toEqual(['0 minutes', '1 minute', '2 minutes']);
  });
});

describe('habit', () => {
  const at = (day: string, over: Partial<SessionRecord> = {}) =>
    ({ startedAt: new Date(`${day}T21:30:00`).getTime(), seconds: 600, source: 'headband', ...over }) as SessionRecord;
  const now = new Date('2026-12-25T08:00:00').getTime();

  it('counts a streak that ends yesterday, across months', () => {
    const h = habit([at('2026-12-24'), at('2026-12-23'), at('2026-12-22'), at('2026-12-01'), at('2026-11-30'), at('2026-11-29'), at('2026-11-28')], now);
    expect(h.streak).toBe(3);
    expect(h.bestStreak).toBe(4);
    expect(h.totalMinutes).toBe(70);
  });

  it('ignores simulated and very short sessions', () => {
    expect(habit([at('2026-12-24', { source: 'simulated' }), at('2026-12-24', { seconds: 10 })], now).sessions).toBe(0);
  });
});
