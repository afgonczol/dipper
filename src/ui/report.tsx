import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { BAND_NAMES, type Band } from '../dsp/eeg';
import { breathById, feedbackById } from '../session/protocols';
import { STREAM_NAMES, type StreamName } from '../session/recorder';
import { count } from '../session/summary';
import type { SessionRecord } from '../session/types';
import { deleteRaw, deleteSession, loadRaw } from '../store/db';
import { download, fileStem, rawCsvParts, sessionCsv } from '../store/export';
import { Chart, ZoneBar } from './charts';
import { clock } from './session';
import { go, records, updateRecord } from './state';

export const BAND_COLORS: Record<Band, string> = {
  delta: 'var(--c1)', theta: 'var(--c2)', alpha: 'var(--c3)', beta: 'var(--c4)', gamma: 'var(--c5)',
};
export const FEELINGS = ['Rough', 'Restless', 'Fine', 'Settled', 'Clear'];
const EVENT_NAMES = { bird: 'bird', recovery: 'recovery', move: 'moved', lean: 'slumped', mark: 'your mark' };

export const longDate = (time: number) =>
  new Date(time).toLocaleString(undefined, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const minutes = (seconds: number) => (seconds < 60 ? count(seconds, 'second') : count(Math.round(seconds / 60), 'minute'));

function Figure({ name, value, unit, children }: { name: string; value: number | null; unit?: string; children?: ComponentChildren }) {
  if (value === null) return null;
  return (
    <div class="figure">
      <dt>{name}</dt>
      <dd>
        {Number.isInteger(value) ? value : value.toFixed(value < 20 ? 1 : 0)}
        {unit && <small> {unit}</small>}
      </dd>
      {children && <p>{children}</p>}
    </div>
  );
}

/** The one sentence worth reading first. */
function headline(r: SessionRecord): string {
  const s = r.summary;
  switch (r.plan.mode) {
    case 'mind':
      return s.calm === null ? 'No clear signal this time' : `${Math.round(s.calm)}% ${feedbackById(r.plan.signal).high}`;
    case 'heart':
      return s.heart === null ? 'No clear pulse this time' : `${Math.round(s.heart)} beats a minute`;
    case 'breath':
      return s.match === null ? `${minutes(r.seconds)} of paced breathing` : `${Math.round(s.match)}% in time with the pacer`;
    case 'body': {
      const moves = r.events.filter((e) => e.kind === 'move').length;
      return moves === 0 ? 'Not one fidget' : `Moved ${count(moves, 'time')}`;
    }
    default:
      return `${minutes(r.seconds)} of ${r.title.toLowerCase()}`;
  }
}

/** Your average over earlier sessions like this one, if there are enough to mean something. */
function usual(r: SessionRecord, read: (s: SessionRecord) => number | null): number | null {
  const others = records.value
    .filter((o) => o.id !== r.id && o.startedAt < r.startedAt && o.source === r.source && o.plan.mode === r.plan.mode && o.plan.signal === r.plan.signal)
    .slice(0, 10).map(read).filter((v): v is number => v !== null);
  return others.length >= 3 ? others.reduce((a, b) => a + b, 0) / others.length : null;
}

export function Report({ record: r }: { record: SessionRecord }) {
  const { series, summary: s, plan } = r;
  const [note, setNote] = useState(r.note);
  const [sure, setSure] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  useEffect(() => {
    setNote(r.note);
    setSure(false);
  }, [r.id]);

  const n = series.score.length;
  const time = { label: (i: number) => clock(i), marks: n > 4 ? [0, Math.floor(n / 2), n - 1] : [0] };
  const has = (key: 'score' | 'heart' | 'breath' | 'stillness' | 'match') => series[key].some((v) => v !== null);
  const before = plan.mode === 'mind' ? usual(r, (o) => o.summary.calm) : null;
  const signal = feedbackById(plan.signal);
  const step = Math.max(1, Math.ceil(n / 60 / 20));
  const table = Array.from({ length: Math.ceil(n / 60 / step) }, (_, m) => {
    const part = (values: (number | null)[]) => {
      const real = values.slice(m * step * 60, (m + 1) * step * 60).filter((v): v is number => v !== null);
      return real.length ? Math.round(real.reduce((a, b) => a + b, 0) / real.length) : '–';
    };
    return [m * step + 1, part(series.score), part(series.heart), part(series.breath), part(series.stillness)];
  });

  const exportRaw = async (stream: StreamName) => {
    setWorking(stream);
    try {
      download(`${fileStem(r)}-${stream}.csv`, rawCsvParts(r, await loadRaw(r.id), stream), 'text/csv');
    } finally {
      setWorking(null);
    }
  };

  return (
    <main class="report">
      <p class="crumb"><a href="#journal">Journal</a></p>
      <header>
        <p>{r.title}, {longDate(r.startedAt)}</p>
        <h1>{headline(r)}</h1>
        {r.source === 'simulated' && <p class="notice">These numbers come from the simulated headband. They aren't yours, and don't count toward your streak.</p>}
        {!r.finished && <p>Ended after {clock(r.seconds)} of {plan.minutes}:00.</p>}
      </header>

      {plan.mode === 'mind' && s.calm !== null && (
        <section>
          <ZoneBar calm={s.calm} neutral={s.neutral!} active={s.active!} />
          {before !== null && <p class="hint">Your recent sessions average {Math.round(before)}%.</p>}
        </section>
      )}

      <dl class="figures">
        {has('score') && <Figure name="Birds" value={s.birds}>stretches of steady calm</Figure>}
        {has('score') && <Figure name="Recoveries" value={s.recoveries}>times you came back</Figure>}
        {has('score') && <Figure name="Longest calm" value={s.longestCalm} unit="sec" />}
        <Figure name="Heart rate" value={s.heart && Math.round(s.heart)} unit="bpm">{s.heartLow !== null && `lowest ${Math.round(s.heartLow)}`}</Figure>
        <Figure name="Heart rate variability" value={s.rmssd && Math.round(s.rmssd)} unit="ms">RMSSD</Figure>
        <Figure name="Breathing" value={s.breath} unit="a minute" />
        <Figure name="Stillness" value={s.stillness && Math.round(s.stillness)} unit="/ 100" />
        <Figure name="Alpha peak" value={s.alphaPeak} unit="Hz" />
      </dl>

      {has('score') && (
        <section>
          <Chart
            title={`${signal.name} score`} lines={[{ name: signal.name, color: 'var(--c3)', values: series.score }]}
            range={[0, 100]} ticks={[0, 35, 65, 100]} height={210} {...time}
            zones={[{ from: 65, to: 100, name: signal.high }, { from: 35, to: 65, name: 'neutral' }, { from: 0, to: 35, name: 'active' }]}
            events={r.events.map((e) => ({ at: e.at, name: EVENT_NAMES[e.kind], kind: e.kind }))}
          />
          <p class="hint">
            50 is where you were during calibration{r.baselineAt && Math.abs(r.baselineAt - r.startedAt) > 3.6e6 ? ` on ${longDate(r.baselineAt)}` : ''}.
            The small birds along the top mark steady calm, and triangles mark recoveries and other moments.
          </p>
        </section>
      )}
      <section class="pair">
        {has('heart') && <Chart title="Heart rate, beats a minute" lines={[{ name: 'Heart rate', color: 'var(--c2)', values: series.heart }]} {...time} />}
        {plan.mode === 'breath' && has('match') && <Chart title={`In time with ${breathById(plan.breath).name.toLowerCase()}`} lines={[{ name: 'Match', color: 'var(--c1)', values: series.match }]} range={[0, 100]} ticks={[0, 50, 100]} {...time} />}
        {has('breath') && <Chart title="Breaths a minute" lines={[{ name: 'Breathing', color: 'var(--c1)', values: series.breath }]} {...time} />}
        {has('stillness') && <Chart title="Stillness" lines={[{ name: 'Stillness', color: 'var(--c4)', values: series.stillness }]} range={[0, 100]} ticks={[0, 50, 100]} {...time} />}
      </section>
      {s.bands && (
        <section>
          <Chart
            title="Brainwaves, share of total power" height={210} format={(v) => `${Math.round(v * 100)}%`} {...time}
            range={[0, Math.max(...series.bands.flatMap((row) => (row ? Object.values(row) : [])))]}
            lines={BAND_NAMES.map((b) => ({ name: b[0].toUpperCase() + b.slice(1), color: BAND_COLORS[b], values: smooth(series.bands.map((row) => row?.[b] ?? null)) }))}
          />
          <p class="hint">Delta 1 to 4 Hz, theta 4 to 8, alpha 8 to 13, beta 13 to 30, gamma 30 to 44. Blinks and movement show up as delta; a tight jaw or forehead shows up as beta and gamma.</p>
        </section>
      )}

      <section class="reflect">
        <h2>How was it?</h2>
        <div class="feelings" role="group" aria-label="How it felt">
          {FEELINGS.map((f, i) => (
            <button key={f} aria-pressed={r.feeling === i} onClick={() => void updateRecord({ ...r, feeling: r.feeling === i ? null : i })}>{f}</button>
          ))}
        </div>
        <label for="note">Notes</label>
        <textarea id="note" rows={3} value={note} onInput={(e) => setNote(e.currentTarget.value)} onBlur={() => note !== r.note && void updateRecord({ ...r, note })} />
      </section>

      <section>
        <h2>Your data</h2>
        <div class="row">
          <button class="solid" onClick={() => download(`${fileStem(r)}.csv`, [sessionCsv(r)], 'text/csv')}>Session, one row per second</button>
          {r.hasRaw && STREAM_NAMES.map((name) => (
            <button key={name} class="solid" disabled={working !== null} onClick={() => void exportRaw(name)}>
              {working === name ? 'Preparing…' : `Raw ${{ eeg: 'EEG', ppg: 'optical', accel: 'accelerometer', gyro: 'gyroscope' }[name]}`}
            </button>
          ))}
        </div>
        {n >= 60 && (
          <details class="more">
            <summary>Show as a table</summary>
            <div class="scroll">
              <table>
                <thead><tr><th>Minute</th><th>Score</th><th>Heart</th><th>Breath</th><th>Stillness</th></tr></thead>
                <tbody>{table.map((row) => <tr key={row[0]}>{row.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>
              </table>
            </div>
          </details>
        )}
        <div class="row">
          {r.hasRaw && <button class="link" onClick={() => void deleteRaw(r.id).then(() => updateRecord({ ...r, hasRaw: false }))}>Delete raw recording only</button>}
          {sure ? (
            <>
              <span>Delete this session for good?</span>
              <button class="danger" onClick={() => void deleteSession(r.id).then(() => { records.value = records.value.filter((o) => o.id !== r.id); go('journal'); })}>Delete</button>
              <button class="quiet" onClick={() => setSure(false)}>Keep it</button>
            </>
          ) : <button class="link" onClick={() => setSure(true)}>Delete session</button>}
        </div>
      </section>
    </main>
  );
}

/** Nine-second moving average, so the band chart reads as a trend. */
function smooth(values: (number | null)[]): (number | null)[] {
  return values.map((v, i) => {
    if (v === null) return null;
    const near = values.slice(Math.max(0, i - 4), i + 5).filter((x): x is number => x !== null);
    return near.reduce((a, b) => a + b, 0) / near.length;
  });
}
