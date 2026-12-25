/**
 * Soundscapes, synthesised rather than sampled: nothing to download or license,
 * they never loop audibly, and every part can respond to the wearer.
 */

type Ctx = BaseAudioContext;
type Colour = 'white' | 'pink' | 'brown';

const caches = new WeakMap<Ctx, Map<Colour, AudioBuffer>>();

export function noise(ctx: Ctx, colour: Colour): AudioBuffer {
  let cache = caches.get(ctx);
  if (!cache) caches.set(ctx, (cache = new Map()));
  const cached = cache.get(colour);
  if (cached) return cached;
  const seconds = 11;
  const buffer = ctx.createBuffer(2, seconds * ctx.sampleRate, ctx.sampleRate);
  for (let side = 0; side < 2; side++) {
    const out = buffer.getChannelData(side);
    let a = 0, b = 0, c = 0, d = 0;
    for (let i = 0; i < out.length; i++) {
      const w = Math.random() * 2 - 1;
      if (colour === 'white') out[i] = w * 0.5;
      else if (colour === 'brown') out[i] = (a = (a + 0.02 * w) / 1.02) * 3.2;
      else {
        // Paul Kellet's economical pink filter.
        b = 0.99765 * b + w * 0.099046;
        c = 0.963 * c + w * 0.2965164;
        d = 0.57 * d + w * 1.0526913;
        out[i] = (b + c + d + w * 0.1848) * 0.14;
      }
    }
    // Blend the tail into the head so the loop point can't be heard.
    const blend = Math.floor(0.25 * ctx.sampleRate);
    for (let i = 0; i < blend; i++) {
      const k = i / blend;
      const tail = out.length - blend + i;
      out[tail] = out[tail] * Math.sqrt(1 - k) + out[i] * Math.sqrt(k);
    }
  }
  cache.set(colour, buffer);
  return buffer;
}

export interface Scape {
  /** 0 still to 1 wild, already smoothed. */
  set(level: number, at: number): void;
  /** Places one-off sounds between two moments. */
  scatter?(from: number, to: number, level: number): void;
  stop(at: number): void;
}

const mix = (from: number, to: number, k: number) => from + (to - from) * k;
const between = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

/** A looping bed of noise through one filter. */
class Bed {
  filter: BiquadFilterNode;
  gain: GainNode;
  private source: AudioBufferSourceNode;

  constructor(ctx: Ctx, out: AudioNode, colour: Colour, type: BiquadFilterType, freq: number, q = 0.5) {
    this.source = ctx.createBufferSource();
    this.source.buffer = noise(ctx, colour);
    this.source.loop = true;
    this.source.loopEnd = this.source.buffer.duration - 0.25;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = type;
    this.filter.frequency.value = freq;
    this.filter.Q.value = q;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.source.connect(this.filter).connect(this.gain).connect(out);
    this.source.start(0, Math.random() * 8);
  }

  to(gain: number, at: number, freq?: number): void {
    this.gain.gain.setTargetAtTime(gain, at, 0.35);
    if (freq) this.filter.frequency.setTargetAtTime(freq, at, 0.5);
  }

  stop(at: number): void {
    this.source.stop(at);
  }
}

/** Runs `event` at random moments, `rate` times a second on average. */
function sprinkle(from: number, to: number, rate: number, event: (at: number) => void): void {
  for (let at = from + between(0, 2) / rate / 1.5; at < to; at += -Math.log(1 - Math.random()) / rate) event(at);
}

function ping(ctx: Ctx, out: AudioNode, at: number, from: number, to: number, seconds: number, loud: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const pan = ctx.createStereoPanner();
  pan.pan.value = between(-0.8, 0.8);
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + seconds);
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(loud, at + Math.min(0.01, seconds / 4));
  gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  osc.connect(gain).connect(pan).connect(out);
  osc.start(at);
  osc.stop(at + seconds + 0.01);
}

interface Burst { colour: Colour; type: BiquadFilterType; freq: number; q: number; attack: number; seconds: number; loud: number }

function burst(ctx: Ctx, out: AudioNode, at: number, b: Burst): BiquadFilterNode {
  const source = ctx.createBufferSource();
  source.buffer = noise(ctx, b.colour);
  source.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = b.type;
  filter.frequency.value = b.freq;
  filter.Q.value = b.q;
  const gain = ctx.createGain();
  const pan = ctx.createStereoPanner();
  pan.pan.value = between(-0.6, 0.6);
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(b.loud, at + b.attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + b.seconds);
  source.connect(filter).connect(gain).connect(pan).connect(out);
  source.start(at, Math.random() * 9);
  source.stop(at + b.seconds + 0.02);
  return filter;
}

function river(ctx: Ctx, out: AudioNode): Scape {
  const depth = new Bed(ctx, out, 'brown', 'lowpass', 380);
  const flow = new Bed(ctx, out, 'pink', 'bandpass', 700, 0.6);
  const spray = new Bed(ctx, out, 'white', 'highpass', 3200, 0.4);
  return {
    set(level, at) {
      depth.to(mix(0.1, 0.62, level), at, mix(300, 620, level));
      flow.to(mix(0.13, 0.95, level), at, mix(620, 1500, level));
      spray.to(mix(0.004, 0.13, level ** 1.6), at);
    },
    scatter(from, to, level) {
      sprinkle(from, to, mix(5, 13, level), (at) => {
        const f = between(320, 950);
        ping(ctx, out, at, f, f * between(1.2, 1.9), between(0.03, 0.09), between(0.01, 0.045));
      });
    },
    stop: (at) => [depth, flow, spray].forEach((b) => b.stop(at)),
  };
}

function rain(ctx: Ctx, out: AudioNode): Scape {
  const patter = new Bed(ctx, out, 'pink', 'highpass', 1100);
  const roar = new Bed(ctx, out, 'brown', 'lowpass', 420);
  let thunderAt = 0;
  return {
    set(level, at) {
      patter.to(mix(0.12, 0.85, level), at, mix(1700, 750, level));
      roar.to(mix(0.02, 0.6, level), at);
    },
    scatter(from, to, level) {
      sprinkle(from, to, mix(5, 24, level), (at) => {
        const f = between(1800, 4800);
        ping(ctx, out, at, f, f * 0.7, between(0.012, 0.035), between(0.008, 0.03));
      });
      if (level > 0.78 && from > thunderAt) {
        thunderAt = from + between(14, 30);
        burst(ctx, out, from + 0.5, { colour: 'brown', type: 'lowpass', freq: 110, q: 0.6, attack: 0.4, seconds: 5, loud: 0.9 });
      }
    },
    stop: (at) => [patter, roar].forEach((b) => b.stop(at)),
  };
}

function shore(ctx: Ctx, out: AudioNode): Scape {
  const sea = new Bed(ctx, out, 'brown', 'lowpass', 260);
  let next = 0;
  return {
    set: (level, at) => sea.to(mix(0.1, 0.5, level), at, mix(220, 480, level)),
    scatter(from, to, level) {
      if (next < from) next = from;
      for (; next < to; next += mix(9.5, 4.2, level) * between(0.85, 1.15)) {
        const seconds = mix(8.5, 5.5, level);
        const wave = burst(ctx, out, next, {
          colour: 'pink', type: 'lowpass', freq: 350, q: 0.3,
          attack: seconds * 0.32, seconds, loud: mix(0.36, 0.95, level),
        });
        wave.frequency.setValueAtTime(350, next);
        wave.frequency.exponentialRampToValueAtTime(mix(1500, 4200, level), next + seconds * 0.34);
        wave.frequency.exponentialRampToValueAtTime(500, next + seconds);
      }
    },
    stop: (at) => sea.stop(at),
  };
}

function wind(ctx: Ctx, out: AudioNode): Scape {
  const air = new Bed(ctx, out, 'pink', 'bandpass', 380, 0.9);
  const whistle = new Bed(ctx, out, 'pink', 'bandpass', 760, 9);
  let gust = 0;
  return {
    set: () => {},
    scatter(from, _to, level) {
      if (from < gust) return;
      gust = from + between(1.4, 3.4);
      const push = between(0.55, 1.15);
      air.gain.gain.setTargetAtTime(mix(0.3, 1.5, level) * push, from, 0.9);
      air.filter.frequency.setTargetAtTime(mix(300, 780, level) * push, from, 1.1);
      whistle.gain.gain.setTargetAtTime(mix(0.02, 0.85, level ** 1.5) * push, from, 0.8);
      whistle.filter.frequency.setTargetAtTime(mix(480, 1050, level) * push, from, 1.2);
    },
    stop: (at) => [air, whistle].forEach((b) => b.stop(at)),
  };
}

function campfire(ctx: Ctx, out: AudioNode): Scape {
  const embers = new Bed(ctx, out, 'brown', 'lowpass', 170);
  const flames = new Bed(ctx, out, 'pink', 'bandpass', 480, 0.5);
  return {
    set(level, at) {
      embers.to(mix(0.3, 0.8, level), at);
      flames.to(mix(0.05, 0.75, level), at, mix(380, 850, level));
    },
    scatter(from, to, level) {
      sprinkle(from, to, mix(3, 17, level), (at) =>
        burst(ctx, out, at, {
          colour: 'white', type: 'bandpass', freq: between(1200, 5200), q: 1.5,
          attack: 0.001, seconds: between(0.008, 0.045), loud: between(0.1, 0.65),
        }),
      );
    },
    stop: (at) => [embers, flames].forEach((b) => b.stop(at)),
  };
}

/** A quiet chord. A busy mind brings in the notes that rub against it. */
function drone(ctx: Ctx, out: AudioNode): Scape {
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 600;
  tone.connect(out);
  const voices: { osc: OscillatorNode; lfo: OscillatorNode; gain: GainNode; tense: boolean; loud: number }[] = [];
  const add = (freq: number, loud: number, tense: boolean) => {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = freq * between(0.998, 1.002);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const swell = ctx.createGain();
    swell.gain.value = 0.75;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = between(0.05, 0.13);
    const depth = ctx.createGain();
    depth.gain.value = 0.25;
    lfo.connect(depth).connect(swell.gain);
    osc.connect(gain).connect(swell).connect(tone);
    osc.start();
    lfo.start();
    voices.push({ osc, lfo, gain, tense, loud });
  };
  ([[110, 0.34], [164.81, 0.2], [220, 0.18], [277.18, 0.1], [329.63, 0.08]] as const).forEach(([f, g]) => add(f, g, false));
  ([[116.54, 0.24], [233.08, 0.2], [311.13, 0.16]] as const).forEach(([f, g]) => add(f, g, true));
  return {
    set(level, at) {
      tone.frequency.setTargetAtTime(mix(480, 2400, level), at, 0.6);
      for (const v of voices) v.gain.gain.setTargetAtTime(v.loud * mix(0.17, 0.62, level) * (v.tense ? level ** 1.2 : 1), at, 0.6);
    },
    stop: (at) => voices.forEach((v) => [v.osc, v.lfo].forEach((o) => o.stop(at))),
  };
}

export interface ScapeInfo {
  id: string;
  name: string;
  build: (ctx: Ctx, out: AudioNode) => Scape;
}

export const SCAPES: ScapeInfo[] = [
  { id: 'river', name: 'River', build: river },
  { id: 'rain', name: 'Rain', build: rain },
  { id: 'shore', name: 'Shore', build: shore },
  { id: 'wind', name: 'Wind', build: wind },
  { id: 'fire', name: 'Campfire', build: campfire },
  { id: 'drone', name: 'Drone', build: drone },
  { id: 'none', name: 'Silence', build: () => ({ set() {}, stop() {} }) },
];

/** Your own recording: clear when you're calm, muffled and distant when you're not. */
export function ownAudio(ctx: AudioContext, out: AudioNode, blob: Blob): Scape {
  const player = new Audio();
  const url = URL.createObjectURL(blob);
  player.src = url;
  player.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 16000;
  const gain = ctx.createGain();
  gain.gain.value = 0.9;
  ctx.createMediaElementSource(player).connect(filter).connect(gain).connect(out);
  void player.play().catch(() => {});
  return {
    set(level, at) {
      filter.frequency.setTargetAtTime(16000 * (450 / 16000) ** level, at, 0.4);
      gain.gain.setTargetAtTime(mix(0.9, 0.4, level), at, 0.4);
    },
    stop(at) {
      setTimeout(() => {
        player.pause();
        URL.revokeObjectURL(url);
      }, Math.max(0, (at - ctx.currentTime) * 1000));
    },
  };
}

// One-off sounds.

/** A dipper's song: short, sweet, wiry phrases that carry over running water. */
export function birdsong(ctx: Ctx, out: AudioNode, at: number): number {
  const pan = ctx.createStereoPanner();
  pan.pan.value = between(-0.7, 0.7);
  pan.connect(out);
  const home = between(2700, 3700);
  const notes = 3 + Math.floor(Math.random() * 4);
  let t = at;
  for (let i = 0; i < notes; i++) {
    const seconds = between(0.06, 0.2);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = home * between(0.82, 1.3);
    osc.frequency.setValueAtTime(start, t);
    osc.frequency.exponentialRampToValueAtTime(start * between(0.75, 1.4), t + seconds * 0.6);
    osc.frequency.exponentialRampToValueAtTime(start * between(0.8, 1.2), t + seconds);
    if (Math.random() < 0.35) {
      const trill = ctx.createOscillator();
      const depth = ctx.createGain();
      trill.frequency.value = between(26, 44);
      depth.gain.value = between(120, 320);
      trill.connect(depth).connect(osc.frequency);
      trill.start(t);
      trill.stop(t + seconds);
    }
    const loud = between(0.08, 0.16);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(loud, t + seconds * 0.2);
    gain.gain.linearRampToValueAtTime(loud * 0.7, t + seconds * 0.7);
    gain.gain.linearRampToValueAtTime(0, t + seconds);
    osc.connect(gain).connect(pan);
    osc.start(t);
    osc.stop(t + seconds + 0.01);
    t += seconds + between(0.02, 0.12);
  }
  return t;
}

/** Struck metal: a few partials that don't quite line up, higher ones fading first. */
export function bell(ctx: Ctx, out: AudioNode, at: number, freq: number, loud: number, seconds: number): void {
  ([[1, 1], [2.01, 0.55], [2.98, 0.32], [4.21, 0.2], [5.43, 0.1]] as const).forEach(([ratio, share], i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq * ratio;
    const life = seconds / (1 + i * 0.7);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(loud * share, at + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + life);
    osc.connect(gain).connect(out);
    osc.start(at);
    osc.stop(at + life + 0.02);
  });
}

/** Lub-dub, low enough to feel. */
export function heartbeat(ctx: Ctx, out: AudioNode, at: number): void {
  for (const [delay, loud, freq] of [[0, 0.75, 78], [0.13, 0.4, 62]] as const) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = at + delay;
    osc.frequency.setValueAtTime(freq * 1.5, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.7, t + 0.14);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(loud, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + 0.28);
  }
}

/** Air moving in or out, with a tone that rises and falls to match. */
export function breathTone(ctx: Ctx, out: AudioNode, at: number, inward: boolean, seconds: number): void {
  const air = ctx.createBufferSource();
  air.buffer = noise(ctx, 'pink');
  air.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.1;
  const gain = ctx.createGain();
  const [lo, hi] = [380, 1150];
  filter.frequency.setValueAtTime(inward ? lo : hi, at);
  filter.frequency.exponentialRampToValueAtTime(inward ? hi : lo, at + seconds);
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(0.55, at + seconds * (inward ? 0.6 : 0.25));
  gain.gain.linearRampToValueAtTime(0, at + seconds);
  air.connect(filter).connect(gain).connect(out);
  air.start(at, Math.random() * 8);
  air.stop(at + seconds + 0.02);

  for (const [ratio, loud] of [[1, 0.13], [1.5, 0.06]] as const) {
    const osc = ctx.createOscillator();
    const tone = ctx.createGain();
    osc.frequency.setValueAtTime((inward ? 174.6 : 220) * ratio, at);
    osc.frequency.linearRampToValueAtTime((inward ? 220 : 174.6) * ratio, at + seconds);
    tone.gain.setValueAtTime(0, at);
    tone.gain.linearRampToValueAtTime(loud, at + seconds * 0.4);
    tone.gain.linearRampToValueAtTime(0, at + seconds);
    osc.connect(tone).connect(out);
    osc.start(at);
    osc.stop(at + seconds + 0.02);
  }
}
