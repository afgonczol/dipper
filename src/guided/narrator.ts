import { signal } from '@preact/signals';
import type { Line } from './library';

/** Says one line and calls back when it's finished. Returns a way to stop. */
export type Speak = (text: string, done: () => void) => () => void;

const WORDS_PER_SECOND = 2.1;
/** Quiet left at the end, before the closing bell. */
const TAIL = 8;

export const speakingTime = (text: string): number => 0.8 + text.split(/\s+/).length / WORDS_PER_SECOND;

/**
 * Reads a script across a session of any length. After each line it looks at
 * the time left and shares it out among the remaining silences, so a slow voice
 * or a short session still finishes on time.
 */
export class Narrator {
  line = signal<string | null>(null);
  private next = 0;
  private resumeAt = 3;
  private speaking = false;
  private giveUpAt = 0;
  private cancel: () => void = () => {};
  private ended = false;

  constructor(
    private lines: Line[],
    private planned: number,
    private speak: Speak,
    /** How long a line takes to say, in seconds. */
    private timeFor: (text: string) => number = speakingTime,
  ) {}

  /** Call often, with the session clock in seconds. */
  tick(elapsed: number): void {
    if (this.speaking) {
      // Some browsers never report the end of an utterance, so don't wait forever.
      if (!this.ended && elapsed < this.giveUpAt) return;
      this.speaking = false;
      this.resumeAt = elapsed + this.restAfter(this.next - 1, elapsed);
    }
    if (this.next >= this.lines.length || elapsed < this.resumeAt) return;
    const { text } = this.lines[this.next++];
    this.line.value = text;
    this.speaking = true;
    this.giveUpAt = elapsed + this.timeFor(text) * 2 + 4;
    this.ended = false;
    this.cancel = this.speak(text, () => (this.ended = true));
  }

  private restAfter(index: number, elapsed: number): number {
    const left = this.lines.slice(index);
    const weight = left.reduce((sum, l) => sum + l.rest, 0);
    const talk = this.lines.slice(index + 1).reduce((sum, l) => sum + this.timeFor(l.text), 0);
    const quiet = this.planned - TAIL - elapsed - talk;
    return Math.max(1.2, weight ? (quiet * this.lines[index].rest) / weight : 0);
  }

  /** Stops mid-line; the line is said again on resuming. */
  pause(): void {
    if (this.speaking) {
      this.cancel();
      this.speaking = false;
      this.next--;
      this.resumeAt = 0;
    }
  }

  stop(): void {
    this.cancel();
    this.next = this.lines.length;
    this.speaking = false;
  }
}

export const canSpeak = (): boolean => typeof speechSynthesis !== 'undefined';

/** The best voice that runs on this device. Better ones say so in their names. */
export function bestVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  const local = voices.filter((v) => v.localService && v.lang.startsWith('en'));
  return local.find((v) => /premium|natural|neural/i.test(v.name)) ?? local.find((v) => /enhanced|siri/i.test(v.name));
}

/** The voice built into the browser or phone. Nothing leaves the device for local voices. */
export function browserSpeak(volume: () => number, voiceName: () => string): Speak {
  return (text, done) => {
    if (!canSpeak()) {
      const timer = setTimeout(done, speakingTime(text) * 1000);
      return () => clearTimeout(timer);
    }
    const said = new SpeechSynthesisUtterance(text);
    const voices = speechSynthesis.getVoices();
    const voice = voices.find((v) => v.name === voiceName()) ?? bestVoice(voices);
    if (voice) {
      said.voice = voice;
      said.lang = voice.lang;
    } else {
      said.lang = 'en';
    }
    said.rate = 0.84;
    said.pitch = 0.95;
    said.volume = volume();
    said.onend = said.onerror = () => done();
    speechSynthesis.speak(said);
    return () => {
      said.onend = said.onerror = null;
      speechSynthesis.cancel();
    };
  };
}
