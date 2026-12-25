import { signal } from '@preact/signals';
import type { Monitor } from '../device/monitor';
import { breathMatch } from '../dsp/breath';
import type { Beat } from '../dsp/heart';
import { breathAt, breathById, breathPeriod, feedbackById, type BreathMoment, type BreathPhase } from './protocols';
import { RawRecorder, type RawChunk } from './recorder';
import { Calibrator, Scorer, type Baseline, type Zone } from './score';
import { count, summarize } from './summary';
import type { Plan, Series, SessionEvent, SessionRecord } from './types';

/** The sounds a session can ask for. The real one is audio/sound.ts. */
export interface Voice {
  /** 0 still water to 1 rapids. */
  setIntensity(value: number): void;
  bell(kind: 'start' | 'interval' | 'end'): void;
  bird(): void;
  heartbeat(): void;
  chime(strength: number): void;
  slump(): void;
  breathe(phase: BreathPhase, seconds: number): void;
  signalLost(): void;
}

export type Phase = 'calibrating' | 'running' | 'paused' | 'done';

export interface Live {
  score: number | null;
  zone: Zone | null;
  heart: number | null;
  breath: number | null;
  match: number | null;
  stillness: number | null;
  /** True when no electrode has given a usable signal for a few seconds. */
  signalLost: boolean;
}

export interface EngineOptions {
  plan: Plan;
  title: string;
  id: string;
  startedAt: number;
  monitor: Monitor | null;
  simulated: boolean;
  voice: Voice;
  baseline: Baseline | null;
  onBaseline?: (baseline: Baseline) => void;
  onSave?: (record: SessionRecord) => void;
  onRaw?: (chunk: RawChunk, sequence: number) => void;
}

export const CALIBRATION_SECONDS = 45;
const SAVE_EVERY = 15;
const RAW_EVERY = 10;
/** Browsers slow a hidden tab to one tick a minute. Anything longer means the device was asleep. */
const ASLEEP_SECONDS = 90;

/**
 * Runs one session. Call tick() about four times a second with the time in
 * milliseconds; everything else follows from that, so a throttled tab only makes it
 * coarser and tests can run it as fast as they like.
 */
export class SessionEngine {
  phase = signal<Phase>('running');
  elapsed = signal(0);
  calibration = signal(0);
  live = signal<Live>({
    score: null, zone: null, heart: null, breath: null, match: null, stillness: null, signalLost: false,
  });
  pacer = signal<BreathMoment | null>(null);
  /** Goes up by one on every heartbeat, for the visuals. */
  beatCount = signal(0);
  birds = signal(0);
  notice = signal<string | null>(null);
  readonly planned: number;

  private last: number | null = null;
  private resumeTo: Phase = 'running';
  private calibrator: Calibrator | null = null;
  private calibrationExtra = 0;
  private scorer: Scorer | null = null;
  private baseline: Baseline | null;
  private series: Series = { score: [], heart: [], breath: [], match: [], stillness: [], bands: [] };
  private events: SessionEvent[] = [];
  private beats: Beat[] = [];
  private recorder = new RawRecorder();
  private rawSequence = 0;
  private generation: number;
  private stop: (() => void)[] = [];
  private blindFor = 0;
  private warnedAt = -Infinity;
  private matchDue = 0;
  private wasStill = true;
  private movedAt = -Infinity;
  private leanFor = 0;
  private leanedAt = -Infinity;
  private lastBreath = '';
  private lastInterval = 0;
  private started = false;

  constructor(private options: EngineOptions) {
    const { plan, monitor } = options;
    this.planned = plan.minutes * 60;
    this.baseline = options.baseline;
    this.generation = monitor?.generation ?? 0;
    const chosen = feedbackById(plan.signal);
    const usable = this.baseline?.signal === chosen.id;
    if (!usable) this.baseline = null;

    if (monitor && plan.mode === 'mind' && !(plan.reuseBaseline && usable)) {
      this.phase.value = 'calibrating';
      this.calibrator = new Calibrator(chosen);
    } else if (monitor && this.baseline) {
      this.scorer = new Scorer(chosen, this.baseline, plan.difficulty);
    }
    if (monitor) {
      this.stop.push(
        monitor.onBeat((beat) => this.handleBeat(beat)),
        monitor.onRaw((reading) => {
          if (this.phase.value === 'running') this.recorder.add(reading);
        }),
      );
    }
  }

  tick(now: number): void {
    if (this.phase.value === 'done') return;
    const dt = this.last === null ? 0 : Math.max(0, (now - this.last) / 1000);
    this.last = now;
    if (this.phase.value === 'paused') return;
    if (dt > ASLEEP_SECONDS) {
      // Nobody was being guided or measured, so don't count it as practice.
      this.pause();
      const away = Math.round(dt / 60);
      this.notice.value = `This device was asleep for ${count(away, 'minute')}, so the session waited for you.`;
      return;
    }
    if (this.phase.value === 'calibrating') this.calibrate(dt, now);
    else this.run(dt);
  }

  private calibrate(dt: number, now: number): void {
    const frame = this.options.monitor!.vitals.frame;
    if (frame?.channels.some((c) => c.bands)) {
      this.calibrator!.add(frame);
      this.calibration.value = Math.min(1, this.calibration.value + dt / CALIBRATION_SECONDS);
      this.notice.value = null;
      this.calibrationExtra = 0;
    } else if ((this.calibrationExtra += dt) > 4) {
      // The clock only runs while there's something to learn from.
      this.notice.value = 'Waiting for a clear signal. Press the band gently against your skin.';
    }
    if (this.calibration.value < 1) return;
    const baseline = this.calibrator!.finish(now);
    if (!baseline) {
      this.calibration.value = 0.5;
      return;
    }
    this.baseline = baseline;
    this.options.onBaseline?.(baseline);
    this.scorer = new Scorer(feedbackById(this.options.plan.signal), baseline, this.options.plan.difficulty);
    this.phase.value = 'running';
  }

  private begin(): void {
    this.started = true;
    this.options.voice.bell('start');
    this.options.monitor?.motion.setReference();
    this.options.monitor?.eeg.resetPeak();
    this.recorder.sync(0);
  }

  private run(dt: number): void {
    if (!this.started) this.begin();
    const { plan, monitor, voice } = this.options;
    // Never run past the end, however late the tick.
    const step = Math.min(dt, this.planned - this.elapsed.value);
    this.elapsed.value += step;
    const t = this.elapsed.value;

    if (monitor && monitor.generation !== this.generation) {
      this.generation = monitor.generation;
      monitor.motion.setReference();
      this.recorder.sync(t);
    }

    const vitals = monitor?.vitals;
    const next: Live = {
      score: null,
      zone: null,
      heart: vitals?.heart ?? null,
      breath: vitals?.breath ?? null,
      match: this.live.value.match,
      stillness: vitals?.stillness ?? null,
      signalLost: false,
    };

    if (monitor) {
      this.blindFor = vitals?.frame?.channels.some((c) => c.bands) ? 0 : this.blindFor + step;
      next.signalLost = this.blindFor > 6;
      if (this.blindFor > 15 && t - this.warnedAt > 60) {
        this.warnedAt = t;
        voice.signalLost();
      }
    }
    if (this.scorer) {
      const update = this.scorer.update(vitals?.frame ?? null, step);
      next.score = update.score;
      next.zone = update.zone;
      if (update.bird) {
        this.mark('bird');
        this.birds.value++;
        if (plan.mode === 'mind') voice.bird();
      }
      if (update.recovery) this.mark('recovery');
    }

    if (plan.mode === 'breath') this.pace(t, next);
    if (plan.mode === 'body') this.watchBody(t, step, next, vitals?.lean ?? null);
    if (plan.mode === 'timer' && plan.interval) {
      const n = Math.floor(t / (plan.interval * 60));
      if (n > this.lastInterval && t < this.planned - 5) voice.bell('interval');
      this.lastInterval = n;
    }

    voice.setIntensity(this.intensity(next));
    this.live.value = next;
    this.recordSeconds(t, next);
    if (t >= this.planned - 1e-6) this.finish(true);
  }

  private intensity(live: Live): number {
    switch (this.options.plan.mode) {
      case 'mind':
        return live.score === null ? 0.5 : 1 - live.score / 100;
      case 'breath':
        return live.match === null ? 0.25 : 0.45 - 0.4 * (live.match / 100);
      case 'body':
        return live.stillness === null ? 0.25 : 0.6 - 0.55 * (live.stillness / 100);
      default:
        return 0.15;
    }
  }

  private pace(t: number, live: Live): void {
    const pattern = breathById(this.options.plan.breath);
    const moment = breathAt(pattern, t);
    this.pacer.value = moment;
    const key = `${moment.cycle}${moment.phase}`;
    if (key !== this.lastBreath && t < this.planned) {
      this.lastBreath = key;
      this.options.voice.breathe(moment.phase, moment.seconds);
    }
    const monitor = this.options.monitor;
    if (!monitor) return;
    // Judge only once enough of the breathing belongs to this session.
    if (t >= Math.max(15, breathPeriod(pattern) * 2.5) && t >= this.matchDue) {
      this.matchDue = t + 2;
      live.match = breathMatch(monitor.breathSources, breathPeriod(pattern));
    }
    if (live.signalLost) live.match = null;
  }

  private watchBody(t: number, dt: number, live: Live, lean: number | null): void {
    const still = live.stillness;
    if (still !== null) {
      if (still > 60) this.wasStill = true;
      if (still < 40 && this.wasStill && t - this.movedAt > 4) {
        this.wasStill = false;
        this.movedAt = t;
        this.mark('move');
        this.options.voice.chime(1 - still / 100);
      }
    }
    this.leanFor = lean !== null && lean > 12 ? this.leanFor + dt : 0;
    if (this.leanFor > 3 && t - this.leanedAt > 20) {
      this.leanedAt = t;
      this.mark('lean');
      this.options.voice.slump();
    }
  }

  private handleBeat(beat: Beat): void {
    if (this.phase.value !== 'running') return;
    this.beats.push(beat);
    this.beatCount.value++;
    const confident = this.options.monitor!.heart.active.confidence() > 0.4;
    if (this.options.plan.mode === 'heart' && confident) this.options.voice.heartbeat();
  }

  private mark(kind: SessionEvent['kind']): void {
    this.events.push({ at: Math.round(this.elapsed.value * 10) / 10, kind });
  }

  private recordSeconds(t: number, live: Live): void {
    const round = (v: number | null, digits = 1) => (v === null ? null : Number(v.toFixed(digits)));
    while (this.series.score.length < Math.floor(t + 1e-6)) {
      this.series.score.push(round(live.score));
      this.series.heart.push(round(live.heart));
      this.series.breath.push(round(live.breath));
      this.series.match.push(round(live.match, 0));
      this.series.stillness.push(round(live.stillness, 0));
      const bands = this.options.monitor?.vitals.frame?.relative ?? null;
      this.series.bands.push(
        bands && {
          delta: round(bands.delta, 4)!, theta: round(bands.theta, 4)!, alpha: round(bands.alpha, 4)!,
          beta: round(bands.beta, 4)!, gamma: round(bands.gamma, 4)!,
        },
      );
      const n = this.series.score.length;
      if (n % RAW_EVERY === 0) this.flushRaw();
      // Saved as we go, so a closed tab or flat battery loses seconds, not the session.
      if (n % SAVE_EVERY === 0) this.options.onSave?.(this.record(false));
    }
  }

  private flushRaw(): void {
    const chunk = this.recorder.take();
    if (chunk) this.options.onRaw?.(chunk, this.rawSequence++);
  }

  pause(): void {
    if (this.phase.value !== 'running' && this.phase.value !== 'calibrating') return;
    this.resumeTo = this.phase.value;
    this.phase.value = 'paused';
    this.notice.value = null;
    this.options.voice.setIntensity(0);
  }

  resume(): void {
    if (this.phase.value !== 'paused') return;
    if (this.resumeTo === 'running') this.recorder.sync(this.elapsed.value);
    this.notice.value = null;
    this.phase.value = this.resumeTo;
  }

  addMark(): void {
    if (this.phase.value === 'running') this.mark('mark');
  }

  /** Ends the session, or abandons it if it never got past calibration. */
  finish(complete = false): SessionRecord | null {
    if (this.phase.value === 'done') return null;
    this.phase.value = 'done';
    this.stop.forEach((off) => off());
    if (this.elapsed.value < 1) return null;
    this.options.voice.bell('end');
    this.flushRaw();
    const record = this.record(true);
    record.finished = complete;
    this.options.onSave?.(record);
    return record;
  }

  private record(final: boolean): SessionRecord {
    const { plan, title, id, startedAt, monitor, simulated } = this.options;
    return {
      id,
      startedAt,
      plan,
      title,
      source: !monitor ? 'none' : simulated ? 'simulated' : 'headband',
      seconds: Math.round(this.elapsed.value),
      finished: false,
      baselineAt: this.scorer ? this.baseline!.at : null,
      // Copies, because saving happens later and the session carries on.
      series: Object.fromEntries(Object.entries(this.series).map(([k, v]) => [k, [...v]])) as unknown as Series,
      events: [...this.events],
      summary: summarize(this.series, this.events, this.beats, final ? (monitor?.eeg.alphaPeak() ?? null) : null),
      note: '',
      feeling: null,
      hasRaw: this.rawSequence > 0,
    };
  }
}
