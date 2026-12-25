import { BAND_NAMES } from '../dsp/eeg';
import { STREAMS, type RawChunk, type StreamName } from '../session/recorder';
import type { SessionRecord } from '../session/types';
import type { Script } from './settings';

const cell = (v: number | null) => (v === null || Number.isNaN(v) ? '' : String(v));

/** One row per second: scores, heart, breath, stillness and band shares. */
export function sessionCsv(record: SessionRecord): string {
  const { series, events } = record;
  const header = ['second', 'score', 'heart_bpm', 'breaths_per_min', 'breath_match', 'stillness', ...BAND_NAMES, 'events'];
  const rows = series.score.map((score, i) => [
    String(i + 1),
    cell(score), cell(series.heart[i]), cell(series.breath[i]), cell(series.match[i]), cell(series.stillness[i]),
    ...BAND_NAMES.map((b) => cell(series.bands[i]?.[b] ?? null)),
    events.filter((e) => Math.floor(e.at) === i).map((e) => e.kind).join(' '),
  ]);
  return [header, ...rows].map((r) => r.join(',')).join('\n') + '\n';
}

/**
 * Raw samples in the layout muselsl writes (a `timestamps` column of Unix
 * seconds, then the channels), so existing notebooks open them. Lost samples
 * are blank.
 */
export function rawCsvParts(record: SessionRecord, chunks: RawChunk[], stream: StreamName): string[] {
  const { rate, columns } = STREAMS[stream];
  const parts = [`timestamps,${columns.join(',')}\n`];
  const start = record.startedAt / 1000;
  let n = 0;
  for (const chunk of chunks) {
    const data = chunk[stream];
    const rows: string[] = [];
    for (let i = 0; i < data[0].length; i++, n++) {
      const time = (start + n / rate).toFixed(4);
      rows.push(
        `${time},${data.map((c) => (Number.isNaN(c[i]) ? '' : Number(c[i].toFixed(stream === 'accel' ? 5 : 3)))).join(',')}`,
      );
    }
    if (rows.length) parts.push(rows.join('\n') + '\n');
  }
  return parts;
}

export interface Backup {
  app: 'dipper';
  version: 1;
  sessions: SessionRecord[];
  /** Missing from backups made before Dipper included them. */
  scripts?: Script[];
}

export const makeBackup = (sessions: SessionRecord[], scripts: Script[]): string =>
  // Raw recordings stay behind: they're large, and exported one by one as CSV.
  JSON.stringify({ app: 'dipper', version: 1, sessions: sessions.map((s) => ({ ...s, hasRaw: false })), scripts } satisfies Backup);

export function readBackup(text: string): { sessions: SessionRecord[]; scripts: Script[] } {
  let parsed: Partial<Backup>;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file isn't a Dipper backup.");
  }
  if (parsed?.app !== 'dipper' || !Array.isArray(parsed.sessions)) throw new Error("That file isn't a Dipper backup.");
  const { sessions, scripts = [] } = parsed;
  const sound =
    sessions.every((s) => typeof s?.id === 'string' && typeof s.startedAt === 'number' && s.series?.score && s.summary && s.plan) &&
    Array.isArray(scripts) &&
    scripts.every((s) => typeof s?.id === 'string' && typeof s.name === 'string' && typeof s.text === 'string');
  if (!sound) throw new Error('That backup is damaged, so nothing was imported.');
  return { sessions, scripts };
}

export function download(name: string, parts: string[], type: string): void {
  const url = URL.createObjectURL(new Blob(parts, { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** e.g. dipper-2026-12-25-0730-mind */
export function fileStem(record: SessionRecord): string {
  const d = new Date(record.startedAt);
  const two = (n: number) => String(n).padStart(2, '0');
  return `dipper-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}-${record.plan.mode}`;
}
