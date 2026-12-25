import { describe, expect, it } from 'vitest';
import { GUIDES, parseScript } from '../src/guided/library';
import { Narrator, speakingTime } from '../src/guided/narrator';

/** Reads a script on a fake clock, with a voice that talks at `pace` times normal length. */
function read(text: string, minutes: number, pace = 1, silentVoice = false) {
  const lines = parseScript(text);
  const said: { at: number; text: string }[] = [];
  let now = 0;
  let done: { at: number; call: () => void } | null = null;
  const narrator = new Narrator(lines, minutes * 60, (line, finish) => {
    said.push({ at: now, text: line });
    if (!silentVoice) done = { at: now + speakingTime(line) * pace, call: finish };
    return () => (done = null);
  });
  const run = (until: number) => {
    for (; now < until; now += 0.25) {
      if (done && now >= done.at) {
        const { call } = done;
        done = null;
        call();
      }
      narrator.tick(now);
    }
  };
  return { lines, said, narrator, run };
}

describe('guided sessions', () => {
  it('says every line, in order, and leaves quiet at the end, at any length and pace', () => {
    for (const guide of GUIDES) {
      for (const [minutes, pace] of [[guide.minutes, 1], [guide.minutes * 2, 1], [guide.minutes, 1.5]]) {
        const { lines, said, run } = read(guide.text, minutes, pace);
        run(minutes * 60);
        expect(said.map((s) => s.text), guide.id).toEqual(lines.map((l) => l.text));
        const last = said.at(-1)!;
        expect(last.at + speakingTime(last.text) * pace, guide.id).toBeLessThan(minutes * 60 - 2);
      }
    }
  });

  it('uses the whole session rather than rushing', () => {
    for (const guide of GUIDES) {
      const { said, run } = read(guide.text, guide.minutes);
      run(guide.minutes * 60);
      expect(said.at(-1)!.at, guide.id).toBeGreaterThan(guide.minutes * 60 * 0.75);
    }
  });

  it('carries on if the browser never says a line has ended', () => {
    const { lines, said, run } = read(GUIDES[0].text, 15, 1, true);
    run(15 * 60);
    expect(said).toHaveLength(lines.length);
  });

  it('repeats an interrupted line after a pause', () => {
    const { said, narrator, run } = read(GUIDES[0].text, 10);
    run(5);
    narrator.pause();
    run(8);
    expect(said[1].text).toBe(said[0].text);
  });

  it('reads scripts people write themselves', () => {
    expect(parseScript('Hello there.\n\n  Breathe in [2.5]\n[3]\nThe end [1]')).toEqual([
      { text: 'Hello there.', rest: 5 }, { text: 'Breathe in', rest: 2.5 }, { text: 'The end', rest: 1 },
    ]);
  });
});
