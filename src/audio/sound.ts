import type { Voice } from '../session/engine';
import type { BreathPhase } from '../session/protocols';
import { SCAPES, bell, birdsong, breathTone, heartbeat, ownAudio, type Scape } from './scapes';

export interface Volumes {
  water: number;
  cues: number;
  voice: number;
}

/**
 * How much quieter a soundscape gets, on top of its own changes, between busy
 * and calm. Even steps in decibels sound even to the ear, so each part of the
 * score is as easy to hear as the rest.
 */
const FEEDBACK_DB = 14;
const feedbackGain = (level: number): number => 10 ** ((3 - FEEDBACK_DB * (1 - level)) / 20);

/** Owns the audio graph: one soundscape at a time, plus the cues on top. */
export class Sound implements Voice {
  private ctx: AudioContext | null = null;
  private water!: GainNode;
  private cues!: GainNode;
  private voice!: GainNode;
  private room!: AudioNode;
  private scape: Scape | null = null;
  private bus: GainNode | null = null;
  /** Set while the soundscape's loudness is the feedback, rather than background. */
  private feedback: GainNode | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private target = 0.2;
  private level = 0.2;
  private scheduled = 0;
  private steppedAt = 0;
  private volumes: Volumes = { water: 0.7, cues: 0.7, voice: 0.9 };
  private birdFreeAt = 0;

  /** Browsers only allow sound after a tap, so call this from a click handler. */
  unlock(): void {
    if (!this.ctx) {
      const ctx = new AudioContext();
      this.ctx = ctx;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -9;
      limiter.ratio.value = 12;
      limiter.connect(ctx.destination);
      this.water = ctx.createGain();
      this.cues = ctx.createGain();
      this.voice = ctx.createGain();
      this.water.connect(limiter);
      this.cues.connect(limiter);
      this.voice.connect(limiter);
      this.room = this.makeRoom(ctx, limiter);
      this.setVolumes(this.volumes);
    }
    void this.ctx.resume();
  }

  /** Cues ring in a small stone valley rather than right inside the ear. */
  private makeRoom(ctx: AudioContext, out: AudioNode): AudioNode {
    const length = Math.floor(2.4 * ctx.sampleRate);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let side = 0; side < 2; side++) {
      const data = impulse.getChannelData(side);
      for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3.2;
    }
    const reverb = ctx.createConvolver();
    reverb.buffer = impulse;
    const wet = ctx.createGain();
    wet.gain.value = 0.28;
    const input = ctx.createGain();
    input.connect(this.cues);
    this.cues.connect(reverb).connect(wet).connect(out);
    return input;
  }

  setVolumes(volumes: Volumes): void {
    this.volumes = volumes;
    if (!this.ctx) return;
    // Squared, because loudness is heard roughly logarithmically.
    this.water.gain.setTargetAtTime(volumes.water ** 2, this.ctx.currentTime, 0.1);
    this.cues.gain.setTargetAtTime(volumes.cues ** 2, this.ctx.currentTime, 0.1);
    this.voice.gain.setTargetAtTime(volumes.voice ** 2, this.ctx.currentTime, 0.1);
  }

  play(id: string, own?: Blob, asFeedback = false): void {
    this.unlock();
    this.stop(1);
    const ctx = this.ctx!;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0, ctx.currentTime);
    bus.gain.linearRampToValueAtTime(1, ctx.currentTime + 4);
    bus.connect(this.water);
    this.bus = bus;
    this.level = this.target;
    let into = bus;
    // Your own audio fades as you get busier, not the other way round, and handles that itself.
    if (asFeedback && !own) {
      into = this.feedback = ctx.createGain();
      into.gain.value = feedbackGain(this.level);
      into.connect(bus);
    }
    this.scape = own ? ownAudio(ctx, into, own) : (SCAPES.find((s) => s.id === id) ?? SCAPES[0]).build(ctx, into);
    this.scheduled = this.steppedAt = ctx.currentTime;
    this.scape.set(this.level, ctx.currentTime);
    this.timer = setInterval(() => this.step(), 200);
  }

  private step(): void {
    const { ctx, scape } = this;
    if (!ctx || !scape) return;
    const now = ctx.currentTime;
    this.level += (this.target - this.level) * (1 - Math.exp(-(now - this.steppedAt) / 0.8));
    this.steppedAt = now;
    scape.set(this.level, now);
    this.feedback?.gain.setTargetAtTime(feedbackGain(this.level), now, 0.3);
    // Stay well ahead: background tabs only get to run once a second.
    const ahead = now + 1.4;
    if (this.scheduled < now) this.scheduled = now;
    if (ahead > this.scheduled) {
      scape.scatter?.(this.scheduled, ahead, this.level);
      this.scheduled = ahead;
    }
  }

  stop(fade = 3): void {
    clearInterval(this.timer);
    if (!this.ctx || !this.bus || !this.scape) return;
    const now = this.ctx.currentTime;
    const { bus } = this;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setTargetAtTime(0, now, fade / 4);
    this.scape.stop(now + fade + 0.1);
    setTimeout(() => bus.disconnect(), (fade + 2) * 1000);
    this.scape = this.bus = this.feedback = null;
  }

  /** Holds everything where it is, for pausing. */
  hush(quiet: boolean): void {
    if (!this.ctx || !this.bus) return;
    const now = this.ctx.currentTime;
    this.bus.gain.cancelScheduledValues(now);
    this.bus.gain.setTargetAtTime(quiet ? 0 : 1, now, 0.4);
  }

  /** Turns a fetched audio file into something `say` can play. */
  decode(file: ArrayBuffer): Promise<AudioBuffer> {
    this.unlock();
    return this.ctx!.decodeAudioData(file);
  }

  /** Plays one stretch of a recording. Returns a way to stop it early. */
  say(recording: AudioBuffer, at: number, seconds: number, done: () => void): () => void {
    const ctx = this.ctx!;
    const source = ctx.createBufferSource();
    const fade = ctx.createGain();
    source.buffer = recording;
    source.connect(fade).connect(this.voice);
    source.onended = done;
    source.start(0, at, seconds);
    return () => {
      source.onended = null;
      fade.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      source.stop(ctx.currentTime + 0.3);
    };
  }

  setIntensity(value: number): void {
    this.target = Math.max(0, Math.min(1, value));
  }

  private cue(play: (ctx: AudioContext, out: AudioNode, at: number) => void): void {
    if (this.ctx) play(this.ctx, this.room, this.ctx.currentTime + 0.02);
  }

  bell(kind: 'start' | 'interval' | 'end'): void {
    this.cue((ctx, out, at) => {
      if (kind === 'interval') bell(ctx, out, at, 528, 0.16, 4);
      else {
        bell(ctx, out, at, 264, 0.32, 8);
        if (kind === 'end') bell(ctx, out, at + 2.2, 264, 0.26, 8);
      }
    });
  }

  bird(): void {
    this.cue((ctx, out, at) => {
      if (at < this.birdFreeAt) return;
      this.birdFreeAt = birdsong(ctx, out, at) + 0.4;
    });
  }

  heartbeat(): void {
    this.cue(heartbeat);
  }

  chime(strength: number): void {
    this.cue((ctx, out, at) => {
      const notes = [1046.5, 1174.7, 1396.9, 1568, 1760];
      const count = 2 + Math.round(strength * 3);
      for (let i = 0; i < count; i++) {
        bell(ctx, out, at + i * 0.11 + Math.random() * 0.05, notes[Math.floor(Math.random() * 5)], 0.05, 2.6);
      }
    });
  }

  slump(): void {
    this.cue((ctx, out, at) => bell(ctx, out, at, 146.8, 0.28, 4));
  }

  signalLost(): void {
    this.cue((ctx, out, at) => {
      bell(ctx, out, at, 392, 0.1, 0.7);
      bell(ctx, out, at + 0.28, 311, 0.1, 0.9);
    });
  }

  breathe(phase: BreathPhase, seconds: number): void {
    if (phase === 'in' || phase === 'out') {
      this.cue((ctx, out, at) => breathTone(ctx, out, at, phase === 'in', seconds));
    }
  }
}
