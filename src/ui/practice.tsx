import { useEffect, useState } from 'preact/hooks';
import { SCAPES } from '../audio/scapes';
import { BREATHS, FEEDBACK, breathById, feedbackById } from '../session/protocols';
import type { Difficulty } from '../session/score';
import { count } from '../session/summary';
import { MODES } from '../session/types';
import { listAudio } from '../store/db';
import { changePlan, settings } from '../store/settings';
import { ConnectPanel } from './headband';
import { River } from './river';
import { connected, guides, habits, needsBand, playPreview, prepare, preview, starting, stopPreview } from './state';

const LENGTHS = [3, 5, 10, 15, 20, 30, 45];

export function Choice<T extends string | number>(props: {
  legend: string; value: T; options: { value: T; name: string }[]; pick: (value: T) => void;
}) {
  return (
    <fieldset class="choice">
      <legend>{props.legend}</legend>
      <div>
        {props.options.map((o) => (
          <label key={o.value} class={o.value === props.value ? 'on' : ''}>
            <input type="radio" name={props.legend} checked={o.value === props.value} onChange={() => props.pick(o.value)} />
            {o.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const greeting = (): string => {
  const hour = new Date().getHours();
  return hour < 5 ? 'Still up?' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
};

function Today() {
  const { streak, minutesToday, sessions } = habits.value;
  const goal = settings.value.goalMinutes;
  if (!sessions) return <p>Put the headband on, choose a practice, and sit for a few minutes.</p>;
  const today = Math.round(minutesToday);
  return (
    <p>
      {today >= goal ? `${count(today, 'minute')} today. That's your goal met.` : today ? `${today} of ${count(goal, 'minute')} today.` : `Nothing yet today. Your goal is ${count(goal, 'minute')}.`}
      {streak > 1 && ` ${streak} days in a row.`}
    </p>
  );
}

export function Practice() {
  const { plan, baselines, volume } = settings.value;
  const mode = MODES.find((m) => m.id === plan.mode)!;
  const [own, setOwn] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => void listAudio().then(setOwn, () => {}), []);
  useEffect(() => stopPreview, []);
  const baseline = baselines[plan.signal];
  const missing = needsBand(plan.mode) && !connected.value;

  return (
    <main class="practice">
      <header class="hero">
        <River weather={() => ({ level: 0.16, bird: true, breath: null, beat: 0, dusk: false })} />
        <div class="hello">
          <h1>{greeting()}</h1>
          <Today />
        </div>
      </header>

      <div class="desk">
        <nav class="modes" aria-label="Kinds of practice">
          {MODES.map((m) => (
            <button key={m.id} aria-pressed={m.id === plan.mode} onClick={() => changePlan({ mode: m.id })}>
              <b>{m.name}</b>
              <span>{m.about}</span>
            </button>
          ))}
        </nav>

        <section class="setup" aria-label={`${mode.name} settings`}>
          <h2>{mode.name}</h2>
          <p class="lede">{mode.about}</p>
          {missing && (
            <div class="needs">
              <p>{mode.name} needs the headband. Turn it on, then connect.</p>
              <ConnectPanel />
            </div>
          )}

          {plan.mode === 'guided' && (
            <fieldset class="guides">
              <legend>Session</legend>
              {guides.value.map((g) => (
                <label key={g.id} class={g.id === plan.guide ? 'on' : ''}>
                  <input type="radio" name="guide" checked={g.id === plan.guide} onChange={() => changePlan({ guide: g.id, minutes: g.minutes })} />
                  <b>{g.name}</b> <span>{g.about}</span>
                </label>
              ))}
            </fieldset>
          )}

          <Choice
            legend="Minutes" value={plan.minutes} pick={(minutes) => changePlan({ minutes })}
            options={[...new Set([...LENGTHS, plan.minutes])].sort((a, b) => a - b).map((n) => ({ value: n, name: String(n) }))}
          />
          <label class="inline">
            Another length
            <input
              id="minutes" type="number" min="1" max="180" inputMode="numeric" value={plan.minutes}
              onChange={(e) => {
                const n = Math.round(Number(e.currentTarget.value));
                if (n >= 1 && n <= 180) changePlan({ minutes: n });
                else e.currentTarget.value = String(plan.minutes);
              }}
            />
          </label>

          {plan.mode === 'breath' && (
            <>
              <Choice legend="Rhythm" value={plan.breath} pick={(breath) => changePlan({ breath })} options={BREATHS.map((b) => ({ value: b.id, name: b.name }))} />
              <p class="hint">{breathById(plan.breath).about}</p>
            </>
          )}

          {plan.mode === 'timer' && (
            <Choice
              legend="Bell in between" value={plan.interval} pick={(interval) => changePlan({ interval })}
              options={[{ value: 0, name: 'None' }, ...[1, 5, 10].map((n) => ({ value: n, name: `Every ${n} min` }))]}
            />
          )}

          <Choice
            legend="Sound" value={plan.soundscape} pick={(soundscape) => { stopPreview(); changePlan({ soundscape }); }}
            options={[...SCAPES.map((s) => ({ value: s.id, name: s.name })), ...own.map((o) => ({ value: o.id, name: o.name }))]}
          />
          {plan.mode === 'mind' && plan.soundscape !== 'none' && (
            <p class="hint" role="status">
              {preview.value === null ? (
                <button class="link" onClick={() => void playPreview()}>Hear it busy, then calm</button>
              ) : (
                <>{preview.value === 'busy' ? 'This is a busy mind…' : '…and this is a calm one.'} <button class="link" onClick={stopPreview}>Stop</button></>
              )}
            </p>
          )}
          {volume.water === 0 && <p class="hint">Soundscape volume is at zero in Settings.</p>}

          {plan.mode === 'mind' && (
            <details class="more">
              <summary>Feedback: {feedbackById(plan.signal).name}, {plan.difficulty}</summary>
              <Choice legend="What the water follows" value={plan.signal} pick={(signal) => changePlan({ signal })} options={FEEDBACK.map((f) => ({ value: f.id, name: f.name }))} />
              <p class="hint">{feedbackById(plan.signal).about}</p>
              <Choice<Difficulty>
                legend="Difficulty" value={plan.difficulty} pick={(difficulty) => changePlan({ difficulty })}
                options={[{ value: 'easy', name: 'Easy' }, { value: 'medium', name: 'Medium' }, { value: 'hard', name: 'Hard' }]}
              />
              {baseline && (
                <label class="check">
                  <input id="reuse" type="checkbox" checked={plan.reuseBaseline} onChange={(e) => changePlan({ reuseBaseline: e.currentTarget.checked })} />
                  <span>
                    Skip the 45-second calibration and use the one from {new Date(baseline.at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}.
                    A fresh one is more accurate, because the band never sits quite the same way twice.
                  </span>
                </label>
              )}
            </details>
          )}

          {!missing && !connected.value && (
            <details class="more">
              <summary>Connect a headband to record this one</summary>
              <ConnectPanel />
            </details>
          )}
          {!missing && (
            <div class="ready">
              <button class="primary start" onClick={prepare} disabled={starting.value}>
                {starting.value ? 'Getting ready…' : `Start ${count(plan.minutes, 'minute')}`}
              </button>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
