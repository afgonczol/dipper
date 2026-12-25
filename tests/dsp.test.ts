import { describe, expect, it } from 'vitest';
import { SimulatedHeadband, random } from '../src/device/simulator';
import { Monitor } from '../src/device/monitor';
import { PacketClock, Ring, bandPower, psd } from '../src/dsp/basics';
import { MIN_CLARITY, breathMatch, findRhythm, follows } from '../src/dsp/breath';
import { EegAnalyzer } from '../src/dsp/eeg';
import { BeatDetector, variability } from '../src/dsp/heart';

const wave = (n: number, f: (t: number) => number, fs: number) => Float64Array.from({ length: n }, (_, i) => f(i / fs));

/** Runs a simulated wearer through the monitor for some seconds. */
function wear(sim: SimulatedHeadband, seconds: number, monitor = new Monitor(), from = 0) {
  let now = from;
  sim.onReading = (r) => monitor.receive(r, now);
  for (let t = 0; t < seconds * 4; t++) {
    now += 250;
    sim.advance(0.25);
    monitor.refresh(now);
  }
  return { monitor, now };
}

describe('spectrum', () => {
  it('gives a sine wave its true power in the right band', () => {
    const density = psd(wave(512, (t) => 10 * Math.sin(2 * Math.PI * 10 * t), 256), 256);
    expect(bandPower(density, 0.5, 8, 13)).toBeCloseTo(50, 0);
    expect(bandPower(density, 0.5, 13, 30)).toBeLessThan(0.01);
  });

  it('is flat for white noise and integrates to its variance', () => {
    const rand = random(1);
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
    let total = 0;
    for (let i = 0; i < 200; i++) total += bandPower(psd(wave(512, () => 3 * gauss(), 256), 256), 0.5, 0, 129) / 200;
    expect(total).toBeGreaterThan(8.6);
    expect(total).toBeLessThan(9.4);
  });
});

describe('packet clock', () => {
  it('counts gaps, repeats and wrap-around', () => {
    const clock = new PacketClock();
    expect([5, 6, 9, 9, 10].map((i) => clock.gapBefore(i))).toEqual([0, 0, 2, -1, 0]);
    const wrap = new PacketClock();
    expect([65534, 65535, 0, 2].map((i) => wrap.gapBefore(i))).toEqual([0, 0, 0, 1]);
    expect(wrap.lost).toBe(1);
  });
});

describe('EEG', () => {
  it('sees good contact on every electrode of a well-worn band', () => {
    const { monitor } = wear(new SimulatedHeadband({ seed: 2, calm: 0.5 }), 5);
    expect(monitor.vitals.frame!.channels.map((c) => c.contact)).toEqual(['good', 'good', 'good', 'good']);
  });

  it('spots the loose electrode and leaves it out', () => {
    const sim = new SimulatedHeadband({ seed: 3, calm: 0.5 });
    sim.loose.add(3);
    const { monitor } = wear(sim, 5);
    const { channels } = monitor.vitals.frame!;
    expect(channels.map((c) => c.contact)).toEqual(['good', 'good', 'good', 'none']);
    expect(channels[3].bands).toBeNull();
  });

  it('treats a flat line as no contact', () => {
    const eeg = new EegAnalyzer();
    for (let i = 0; i < 60; i++) for (let ch = 0; ch < 4; ch++) eeg.push(ch, i, new Array(12).fill(0));
    expect(eeg.analyze()!.channels.every((c) => c.contact === 'none')).toBe(true);
  });

  it('will not score a window with lost packets in it', () => {
    const sim = new SimulatedHeadband({ seed: 4, calm: 0.5 });
    const eeg = new EegAnalyzer();
    let drop = false;
    sim.onReading = (r) => r.type === 'eeg' && !drop && eeg.push(r.channel, r.index, r.samples);
    sim.advance(4);
    expect(eeg.analyze()!.channels[0].bands).not.toBeNull();
    drop = true;
    sim.advance(0.3);
    drop = false;
    sim.advance(0.5);
    expect(eeg.analyze()!.channels[0].bands).toBeNull();
    expect(eeg.loss).toBeGreaterThan(0.03);
    sim.advance(2.5);
    expect(eeg.analyze()!.channels[0].bands).not.toBeNull();
  });

  it.each([8.8, 10.2, 11.6])('finds an alpha peak at %s Hz', (alphaHz) => {
    const { monitor } = wear(new SimulatedHeadband({ seed: 5, alphaHz, calm: 0.7 }), 60);
    expect(Math.abs(monitor.eeg.alphaPeak()! - alphaHz)).toBeLessThan(0.3);
  });

  it('reports no alpha peak when there is none', () => {
    const rand = random(6);
    const eeg = new EegAnalyzer();
    let level = 0;
    for (let i = 0; i < 1500; i++) {
      const samples = Array.from({ length: 12 }, () => (level = 0.95 * level + (rand() - 0.5) * 8));
      for (let ch = 0; ch < 4; ch++) eeg.push(ch, i, samples);
      if (i % 5 === 0) eeg.analyze();
    }
    expect(eeg.alphaPeak()).toBeNull();
  });
});

describe('heart', () => {
  /** An optical pulse whose beats land at known times. */
  function pulse(intervals: number[], noise: number, seed: number) {
    const rand = random(seed);
    const beats: number[] = [];
    let t = 0.5;
    for (const gap of intervals) beats.push((t += gap));
    const detector = new BeatDetector();
    for (let i = 0; i < (t + 0.5) * 64; i++) {
      const now = i / 64;
      let v = 210000 + 600 * Math.sin(now * 0.9) + (rand() - 0.5) * noise;
      for (const b of beats) if (Math.abs(now - b) < 0.6) v -= 1500 * Math.exp(-(((now - b) / 0.09) ** 2));
      detector.push(v);
    }
    return detector;
  }

  it.each([48, 62, 95, 130])('reads %s beats a minute', (bpm) => {
    const detector = pulse(new Array(60).fill(60 / bpm), 200, bpm);
    expect(Math.abs(detector.rate()! - bpm)).toBeLessThan(1);
    expect(detector.confidence()).toBeGreaterThan(0.8);
  });

  it('recovers beat-to-beat variability to within a few ms', () => {
    const rand = random(9);
    const intervals = Array.from({ length: 300 }, () => 0.95 + 0.07 * (rand() + rand() - 1) * 1.5);
    let sum = 0;
    for (let i = 1; i < 300; i++) sum += ((intervals[i] - intervals[i - 1]) * 1000) ** 2;
    const truth = Math.sqrt(sum / 299);
    const measured = variability(pulse(intervals, 120, 10).beats)!;
    expect(Math.abs(measured.rmssd - truth)).toBeLessThan(truth * 0.15);
  });

  it('admits when there is no pulse', () => {
    const rand = random(11);
    const detector = new BeatDetector();
    let confident = 0;
    for (let i = 0; i < 60 * 64; i++) {
      detector.push(3000 + (rand() - 0.5) * 500);
      if (i % 64 === 0 && detector.rate() !== null) confident++;
    }
    expect(confident).toBeLessThan(3);
  });

  it('works through the whole chain', () => {
    const { monitor } = wear(new SimulatedHeadband({ seed: 12, heartRate: 71 }), 20);
    expect(Math.abs(monitor.vitals.heart! - 71)).toBeLessThan(3);
  });
});

describe('breath', () => {
  it.each([5, 9, 15])('finds %s breaths a minute', (rate) => {
    const { monitor } = wear(new SimulatedHeadband({ seed: 13, breathsPerMinute: rate }), 60);
    expect(Math.abs(monitor.vitals.breath! - rate)).toBeLessThan(0.8);
  });

  it('finds no rhythm in random wander', () => {
    const rand = random(14);
    let found = 0;
    for (let trial = 0; trial < 40; trial++) {
      let level = 0;
      const rhythm = findRhythm(wave(120, () => (level = 0.7 * level + rand() - 0.5), 4));
      if (rhythm && rhythm.clarity > MIN_CLARITY) found++;
    }
    expect(found).toBeLessThan(6);
  });

  it('scores breathing with the pacer well above breathing against it', () => {
    const { monitor } = wear(new SimulatedHeadband({ seed: 15, breathsPerMinute: 60 / 11 }), 60);
    expect(breathMatch(monitor.breathSources, 11)!).toBeGreaterThan(75);
    const { monitor: other } = wear(new SimulatedHeadband({ seed: 15, breathsPerMinute: 14 }), 60);
    expect(breathMatch(other.breathSources, 11)!).toBeLessThan(20);
  });

  it('does not care about the delay between lungs and sensor', () => {
    for (const lag of [0, 1, 2.5]) {
      expect(follows(wave(110, (t) => Math.sin((2 * Math.PI * (t - lag)) / 11), 4), 11)).toBeGreaterThan(0.95);
    }
  });
});

describe('motion', () => {
  it('tells sitting still from moving', () => {
    const sim = new SimulatedHeadband({ seed: 16 });
    const { monitor, now } = wear(sim, 10);
    expect(monitor.vitals.stillness!).toBeGreaterThan(80);
    sim.shaking = 1;
    wear(sim, 3, monitor, now);
    expect(monitor.vitals.stillness!).toBeLessThan(25);
  });

  it('measures lean from where you started', () => {
    const { monitor } = wear(new SimulatedHeadband({ seed: 17 }), 5);
    monitor.motion.setReference();
    expect(monitor.motion.lean()!).toBeLessThan(1);
    const rad = (20 * Math.PI) / 180;
    for (let i = 0; i < 400; i++) monitor.motion.push('accel', 1000 + i, [[Math.sin(rad), 0, Math.cos(rad)]]);
    expect(monitor.motion.lean()!).toBeGreaterThan(12);
  });
});

it('Ring keeps the newest samples in order', () => {
  const ring = new Ring(4);
  [1, 2, 3, 4, 5, 6].forEach((v) => ring.push(v));
  expect([...ring.last(3)]).toEqual([4, 5, 6]);
  expect(ring.latest).toBe(6);
});
