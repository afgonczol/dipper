import { existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GUIDES, parseScript } from '../src/guided/library';
import { Narrator, bestVoice, speakingTime } from '../src/guided/narrator';
import manifest from '../src/guided/recordings.json';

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

  it('has an up-to-date recording of every line in every voice', () => {
    const wanted = new Set<string>();
    for (const guide of GUIDES) {
      const lines = parseScript(guide.text);
      // Fails after editing a script? Run tools/record.py again.
      const words = createHash('sha256').update(JSON.stringify(lines.map((l) => l.text))).digest('hex').slice(0, 8);
      expect(manifest.voices.length).toBeGreaterThan(0);
      for (const { id } of manifest.voices) {
        const made = (manifest.guides as unknown as Record<string, Record<string, { file: string; words: string; clips: number[][] }>>)[guide.id][id];
        expect(made.words, `${guide.id} in ${id}`).toBe(words);
        expect(made.clips, `${guide.id} in ${id}`).toHaveLength(lines.length);
        made.clips.forEach(([at, seconds], i) => {
          if (i) expect(at).toBeGreaterThan(made.clips[i - 1][0] + made.clips[i - 1][1]);
          expect(seconds).toBeGreaterThan(0.4);
        });
        expect(existsSync(`public/${made.file}`), made.file).toBe(true);
        wanted.add(made.file.replace('voice/', ''));
      }
    }
    expect(readdirSync('public/voice').sort()).toEqual([...wanted].sort());
  });

  it('fits the recordings into the shortest suggested length', () => {
    for (const guide of GUIDES) {
      const lines = parseScript(guide.text);
      for (const { id } of manifest.voices) {
        const { clips } = (manifest.guides as unknown as Record<string, Record<string, { clips: number[][] }>>)[guide.id][id];
        const talk = clips.reduce((sum, [, seconds]) => sum + seconds, 0);
        expect(talk + lines.length * 1.2 + 11, `${guide.id} in ${id}`).toBeLessThan(guide.minutes * 60);
      }
    }
  });

  it('picks the best voice on the device, and never an online one unasked', () => {
    const voice = (name: string, localService = true, lang = 'en-US') => ({ name, localService, lang }) as SpeechSynthesisVoice;
    expect(bestVoice([voice('Fred'), voice('Zoe (Enhanced)'), voice('Ava (Premium)')])?.name).toBe('Ava (Premium)');
    expect(bestVoice([voice('Fred'), voice('Microsoft Aria Online (Natural)', false)])).toBeUndefined();
    expect(bestVoice([voice('Audrey (Premium)', true, 'fr-FR')])).toBeUndefined();
  });

  it('reads scripts people write themselves', () => {
    expect(parseScript('Hello there.\n\n  Breathe in [2.5]\n[3]\nThe end [1]')).toEqual([
      { text: 'Hello there.', rest: 5 }, { text: 'Breathe in', rest: 2.5 }, { text: 'The end', rest: 1 },
    ]);
  });
});
