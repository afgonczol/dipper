import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { psd } from '../src/dsp/basics';
import { BANDS, BAND_NAMES, type Bands } from '../src/dsp/eeg';
import { BeatDetector } from '../src/dsp/heart';
import { feedbackById } from '../src/session/protocols';

// Made by tests/brainflow/make_reference.py with the real library.
const reference = JSON.parse(readFileSync(new URL('./brainflow/reference.json', import.meta.url), 'utf8')) as {
  eeg: { signal: number[]; density: number[]; bands: Bands }[];
  restfulness: { bands: Bands; value: number }[];
  heart: { infrared: number[]; bpm: number }[];
};

describe('agrees with BrainFlow on', () => {
  it('spectral density, bin by bin', () => {
    for (const { signal, density } of reference.eeg) {
      const ours = psd(signal, 256);
      for (let k = 2; k < density.length; k++) expect(Math.abs(ours[k] / density[k] - 1)).toBeLessThan(0.01);
    }
  });

  it('band power, once edges are counted its way', () => {
    // BrainFlow gives the bins on a band's edges half weight. Ours belong wholly
    // to the band above, so that neighbouring bands add up to the total.
    for (const { signal, bands } of reference.eeg) {
      const ours = psd(signal, 256);
      for (const b of BAND_NAMES) {
        const [lo, hi] = BANDS[b].map((hz) => hz * 2);
        let area = 0;
        for (let k = lo; k < hi; k++) area += ((ours[k] + ours[k + 1]) / 2) * 0.5;
        expect(Math.abs(area / bands[b] - 1)).toBeLessThan(0.01);
      }
    }
  });

  it('restfulness', () => {
    const signal = feedbackById('restful');
    for (const { bands, value } of reference.restfulness) {
      expect(1 / (1 + Math.exp(-signal.measure(bands)))).toBeCloseTo(value, 6);
    }
  });

  it('heart rate', () => {
    for (const { infrared, bpm } of reference.heart) {
      const detector = new BeatDetector();
      infrared.forEach((v) => detector.push(v));
      // BrainFlow reads the rate off a spectrum with bins 3.75 beats a minute wide.
      expect(Math.abs(detector.rate()! - bpm)).toBeLessThan(4);
    }
  });
});
