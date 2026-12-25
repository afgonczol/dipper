import type { Reading } from './protocol';

export type LinkState = 'idle' | 'connecting' | 'streaming' | 'reconnecting';

/** What the rest of the app needs from a headband, real or simulated. */
export interface Headband {
  readonly simulated: boolean;
  readonly name: string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  onReading: (reading: Reading) => void;
  onState: (state: LinkState) => void;
}

export interface LogEntry {
  at: number;
  text: string;
}

const entries: LogEntry[] = [];

/** A short in-memory log the user can copy when a connection misbehaves. */
export function log(text: string): void {
  entries.push({ at: Date.now(), text });
  if (entries.length > 400) entries.splice(0, 100);
}

export function readLog(): string {
  return entries.map((e) => `${new Date(e.at).toLocaleTimeString()}  ${e.text}`).join('\n');
}
