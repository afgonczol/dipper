import { describe, expect, it } from 'vitest';
import { digitsFor, niceTicks } from '../src/ui/charts';

describe('chart axes', () => {
  it('give at least three labels, all different, whatever the range', () => {
    for (const lo of [0, 0.13, 8.4, 27, 59.5, 912]) {
      for (const span of [0.03, 0.36, 1, 1.2, 5.5, 30, 100, 740]) {
        const ticks = niceTicks(lo, lo + span);
        const labels = ticks.map((t) => t.toFixed(digitsFor(ticks)));
        const range = `${lo} to ${lo + span}: ${labels}`;
        expect(ticks.length, range).toBeGreaterThanOrEqual(3);
        expect(ticks.length, range).toBeLessThanOrEqual(7);
        expect(new Set(labels).size, range).toBe(labels.length);
        expect(ticks[0], range).toBeGreaterThanOrEqual(lo - 1e-6);
        expect(ticks.at(-1)!, range).toBeLessThanOrEqual(lo + span + 1e-6);
      }
    }
  });

  it('uses decimals only when they are needed', () => {
    expect(niceTicks(8.4, 9.6)).toEqual([8.5, 9, 9.5]);
    expect(niceTicks(27, 57)).toEqual([30, 40, 50]);
    expect(niceTicks(59, 65)).toEqual([60, 62, 64]);
    expect(digitsFor([30, 40, 50])).toBe(0);
  });
});
