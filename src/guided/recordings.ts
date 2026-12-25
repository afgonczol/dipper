import { parseScript, type Guide } from './library';
import manifest from './recordings.json';

/**
 * The built-in sessions, read aloud ahead of time by a neural voice that's far
 * too big to run in the page. Each file holds one session's lines back to back,
 * and the manifest says where each line starts. tools/record.py makes both.
 */
export interface Clip {
  /** Seconds into the file. */
  at: number;
  seconds: number;
}

interface Manifest {
  voices: { id: string; name: string }[];
  /** File, fingerprint of the words, and [start, length] of every line, by guide and then by voice. */
  guides: Record<string, Record<string, { file: string; words: string; clips: number[][] }>>;
}

const { voices, guides } = manifest as Manifest;
export const NARRATORS = voices;

/** Where the recordings live. A copy of the page opened from disk borrows them from the website. */
const HOME = 'https://afgonczol.github.io/dipper/';
const base = (): string => (location.protocol === 'file:' ? HOME : new URL('.', location.href).href);

export interface Recording {
  url: string;
  clips: Map<string, Clip>;
}

/** Null for scripts people wrote themselves, or when they'd rather use the browser's voice. */
export function recordingOf(guide: Guide, narrator: string): Recording | null {
  const found = guides[guide.id]?.[narrator];
  if (!found) return null;
  const lines = parseScript(guide.text);
  return {
    url: new URL(found.file, base()).href,
    clips: new Map(lines.map(({ text }, i) => [text, { at: found.clips[i][0], seconds: found.clips[i][1] }])),
  };
}
