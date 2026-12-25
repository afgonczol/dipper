import { useState } from 'preact/hooks';
import { dayBefore, dayKey } from '../session/summary';
import type { SessionRecord } from '../session/types';
import { settings } from '../store/settings';
import { Chart } from './charts';
import { Choice } from './practice';
import { FEELINGS } from './report';
import { habits, loaded, records, storageError } from './state';

const TRENDS: { id: string; name: string; title: string; read: (r: SessionRecord) => number | null; format?: (v: number, digits: number) => string }[] = [
  { id: 'calm', name: 'Calm', title: 'Share of each Mind session spent calm', read: (r) => (r.plan.mode === 'mind' && r.plan.signal !== 'focus' ? r.summary.calm : null), format: (v, digits) => `${v.toFixed(digits)}%` },
  { id: 'heart', name: 'Heart rate', title: 'Average heart rate, beats a minute', read: (r) => r.summary.heart },
  { id: 'hrv', name: 'Variability', title: 'Heart rate variability, RMSSD in ms', read: (r) => r.summary.rmssd },
  { id: 'peak', name: 'Alpha peak', title: 'Alpha peak, Hz', read: (r) => r.summary.alphaPeak, format: (v, digits) => v.toFixed(Math.max(1, digits)) },
  { id: 'still', name: 'Stillness', title: 'Average stillness', read: (r) => r.summary.stillness },
];

const shortDate = (time: number) => new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function Calendar() {
  const { minutesByDay } = habits.value;
  const goal = settings.value.goalMinutes;
  const now = Date.now();
  const weeks = innerWidth > 900 ? 38 : 18;
  const today = (new Date(now).getDay() + 6) % 7;
  const cells = Array.from({ length: weeks * 7 }, (_, i) => {
    const back = (weeks - 1) * 7 + today - i;
    if (back < 0) return null;
    const time = dayBefore(now, back);
    const spent = minutesByDay.get(dayKey(time)) ?? 0;
    return { time, spent, step: spent === 0 ? 0 : spent < goal / 2 ? 1 : spent < goal ? 2 : 3 };
  });
  return (
    <figure class="calendar">
      <figcaption>
        <h3>Last {weeks} weeks</h3>
        <ul class="legend">
          <li><i class="s1" />some</li><li><i class="s2" />over half</li><li><i class="s3" />goal met</li>
        </ul>
      </figcaption>
      <div class="cells">
        {cells.map((c, i) => c
          ? <span key={i} class={`s${c.step}`} title={`${shortDate(c.time)}: ${Math.round(c.spent)} min`} />
          : <span key={i} class="ahead" />)}
      </div>
    </figure>
  );
}

export function Journal() {
  const [trend, setTrend] = useState('calm');
  const [shown, setShown] = useState(30);
  if (storageError.value) return <main class="journal"><h1>Journal</h1><p class="notice">{storageError.value}</p></main>;
  if (!loaded.value) return <main class="journal"><h1>Journal</h1></main>;
  const list = records.value;
  if (!list.length) {
    return (
      <main class="journal">
        <h1>Journal</h1>
        <p class="lede">Every session you finish is kept here, on this device. <a href="#practice">Start your first one</a>.</p>
      </main>
    );
  }
  const { streak, bestStreak, totalMinutes, sessions } = habits.value;
  const chosen = TRENDS.find((t) => t.id === trend)!;
  const points = list.filter((r) => r.source === 'headband' && chosen.read(r) !== null).reverse().slice(-90);

  return (
    <main class="journal">
      <h1>Journal</h1>
      <dl class="figures">
        <div class="figure"><dt>Streak</dt><dd>{streak}<small> {streak === 1 ? 'day' : 'days'}</small></dd><p>best {bestStreak}</p></div>
        <div class="figure"><dt>Time practised</dt><dd>{totalMinutes < 120 ? Math.round(totalMinutes) : (totalMinutes / 60).toFixed(1)}<small> {totalMinutes < 120 ? 'min' : 'hours'}</small></dd></div>
        <div class="figure"><dt>Sessions</dt><dd>{sessions}</dd></div>
      </dl>
      <Calendar />

      <section>
        <Choice legend="Trend" value={trend} pick={setTrend} options={TRENDS.map((t) => ({ value: t.id, name: t.name }))} />
        {points.length < 2 ? (
          <p class="hint">Two or more headband sessions with this measurement will draw a line here.</p>
        ) : (
          <Chart
            title={chosen.title} dots format={chosen.format} height={200}
            lines={[{ name: chosen.name, color: 'var(--c3)', values: points.map(chosen.read) }]}
            label={(i) => shortDate(points[i].startedAt)} marks={[0, points.length - 1]}
          />
        )}
      </section>

      <section>
        <h2>Sessions</h2>
        <ul class="sessions">
          {list.slice(0, shown).map((r) => (
            <li key={r.id}>
              <a href={`#journal/${r.id}`}>
                <b>{r.title}</b>
                <span>{shortDate(r.startedAt)}, {Math.max(1, Math.round(r.seconds / 60))} min{r.feeling != null && `, ${FEELINGS[r.feeling].toLowerCase()}`}</span>
                <span class="result">{r.source === 'simulated' ? 'simulated' : result(r)}</span>
                {r.note?.trim() && <span class="note">{r.note}</span>}
              </a>
            </li>
          ))}
        </ul>
        {list.length > shown && <button class="solid" onClick={() => setShown(shown + 60)}>Show older</button>}
      </section>
    </main>
  );
}

function result(r: SessionRecord): string {
  const s = r.summary;
  if (r.plan.mode === 'mind' && s.calm !== null) return `${Math.round(s.calm)}% ${r.plan.signal === 'focus' ? 'focused' : 'calm'}`;
  if (r.plan.mode === 'breath' && s.match !== null) return `${Math.round(s.match)}% in time`;
  if (r.plan.mode === 'body' && s.stillness !== null) return `${Math.round(s.stillness)} stillness`;
  return s.heart === null ? '' : `${Math.round(s.heart)} bpm`;
}
