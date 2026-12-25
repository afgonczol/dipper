import { useEffect, useRef, useState } from 'preact/hooks';
import type { SessionEngine } from '../session/engine';
import { change, settings } from '../store/settings';
import { HeadMap } from './headband';
import { River } from './river';
import { begin, connectError, connected, endEarly, fitting, headband, connectMuse, link, pause, resume, sound, spokenLine, vitals } from './state';

export const clock = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Checks that the electrodes can hear something before the clock starts. */
export function FitCheck() {
  const [steady, setSteady] = useState(0);
  const { frame, heart } = vitals.value;
  const { mode } = settings.value.plan;
  const contacts = frame?.channels.map((c) => c.contact) ?? [];
  const ready = contacts.length === 4 && !contacts.includes('none') && contacts.filter((c) => c === 'good').length >= 3 && (mode !== 'heart' || heart !== null);

  useEffect(() => {
    setSteady((n) => (ready ? n + 1 : 0));
  }, [vitals.value]);
  useEffect(() => {
    if (steady >= 12) void begin();
  }, [steady]);
  useEffect(() => {
    if (!connected.value) fitting.value = false;
  }, [connected.value]);

  const ears = contacts[0] === 'none' || contacts[3] === 'none';
  const brow = contacts[1] === 'none' || contacts[2] === 'none';
  const tip = !frame ? 'Listening…'
    : ears && brow ? 'Put the band on with the sensors against your forehead and the ends resting behind your ears.'
    : ears ? 'Tuck the ends in close behind your ears and move any hair out of the way.'
    : brow ? 'Slide the band down until it sits flat on your forehead. A damp fingertip on the sensors helps.'
    : mode === 'heart' && heart === null ? 'Contact is good. Finding your pulse, which takes a few seconds.'
    : ready ? 'That\'s clear. Starting now.' : 'Nearly there. Relax your jaw and forehead.';

  return (
    <main class="fit">
      <h1>Getting a clear signal</h1>
      <HeadMap />
      <p role="status">{tip}</p>
      <div class="row">
        <button class="primary" onClick={() => void begin()}>Start anyway</button>
        <button class="quiet" onClick={() => (fitting.value = false)}>Back</button>
      </div>
    </main>
  );
}

const PHASE_WORDS = { in: 'Breathe in', hold: 'Hold', out: 'Breathe out', rest: 'Rest' };

function Now({ session }: { session: SessionEngine }) {
  const { mode } = settings.value.plan;
  const phase = session.phase.value;
  const live = session.live.value;
  const breath = session.pacer.value;

  if (phase === 'paused') {
    return (
      <>
        <h1>Paused</h1>
        {session.notice.value && <p class="notice" role="status">{session.notice.value}</p>}
      </>
    );
  }
  if (phase === 'calibrating') {
    return (
      <>
        <h1>Settle in</h1>
        <p>Close your eyes and let your mind wander as usual. This is how neutral sounds.</p>
        <progress max="1" value={session.calibration.value} aria-label="Calibration" />
        {session.notice.value && <p class="notice">{session.notice.value}</p>}
      </>
    );
  }
  const heart = live.heart === null ? null : Math.round(live.heart);
  return (
    <>
      {mode === 'guided' && <h1 class="spoken" aria-live="polite">{spokenLine.value ?? ''}</h1>}
      {mode === 'breath' && breath && (
        <>
          <h1>{PHASE_WORDS[breath.phase]}</h1>
          <p class="count">{Math.max(1, Math.ceil(breath.seconds * (1 - breath.progress)))}</p>
        </>
      )}
      {mode === 'mind' && <h1>{live.zone === null ? 'Listening' : live.zone === 'calm' ? 'Calm' : live.zone === 'active' ? 'Busy' : 'Neutral'}</h1>}
      {mode === 'heart' && <h1>{heart === null ? 'Finding your pulse' : `${heart} beats a minute`}</h1>}
      {mode === 'body' && <h1>{live.stillness === null ? 'Listening' : live.stillness > 70 ? 'Still' : live.stillness > 40 ? 'Stirring' : 'Moving'}</h1>}
      {live.signalLost && link.value !== 'reconnecting' && connected.value && <p class="notice">The signal is weak. Check that the band is touching your forehead and ears.</p>}
    </>
  );
}

/** As long as `.controls` takes to appear in styles.css. */
const FADE_IN_MS = 300;

export function Session({ session }: { session: SessionEngine }) {
  const [awake, setAwake] = useState(true);
  const [mixer, setMixer] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The tap that brings the controls back mustn't also press the one it lands on. */
  const waking = useRef(false);
  const shownAt = useRef(-Infinity);
  const phase = session.phase.value;
  const { volume } = settings.value;
  const resting = !awake && !mixer && phase !== 'paused';
  // Fade everything but the river once you've stopped touching the screen.
  const stir = () => {
    if (resting) shownAt.current = performance.now();
    setAwake(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setAwake(false), 7000);
  };
  useEffect(() => {
    stir();
    return () => clearTimeout(timer.current);
  }, []);

  const { mode } = settings.value.plan;
  const lost = session.phase.value !== 'done' && !connected.value && headband.value === null && connectError.value;

  return (
    <main
      class={`session ${resting ? 'resting' : ''}`} onPointerMove={stir} onKeyDown={stir}
      onPointerDown={() => {
        stir();
        // A mouse moves before it clicks, so include controls that are still fading in.
        waking.current = performance.now() - shownAt.current < FADE_IN_MS;
      }}
      onClickCapture={(e) => {
        // Clicks from the keyboard have no detail. Focus already showed where those would land.
        if (waking.current && e.detail) e.stopPropagation();
        waking.current = false;
      }}
    >
      <River
        weather={() => {
          const live = session.live.value;
          const running = session.phase.value === 'running';
          const level = !running ? 0.12
            : mode === 'mind' ? (live.score === null ? 0.3 : 1 - live.score / 100)
            : mode === 'body' ? (live.stillness === null ? 0.2 : 1 - live.stillness / 100)
            : mode === 'breath' && live.match !== null ? 0.5 - live.match / 220 : 0.14;
          return {
            level,
            bird: mode === 'mind' ? live.zone === 'calm' : running,
            breath: mode === 'breath' && running ? (session.pacer.value?.fullness ?? 0) : null,
            beat: mode === 'heart' ? session.beatCount.value : 0,
            dusk: true,
          };
        }}
      />
      <div class={`now ${mode}`}><Now session={session} /></div>
      {link.value === 'reconnecting' && <p class="notice banner" role="alert">Lost the headband. Reconnecting…</p>}
      {lost && (
        <p class="notice banner" role="alert">
          The headband disconnected. Your session is still running. <button class="link" onClick={() => void connectMuse()}>Connect again</button>
        </p>
      )}
      <div class="controls">
        <span class="left" role="timer">{phase === 'calibrating' ? 'Calibrating' : clock(session.planned - session.elapsed.value)}</span>
        {phase === 'paused' ? <button class="primary" onClick={resume}>Resume</button> : <button class="solid" onClick={pause}>Pause</button>}
        <button class="solid" onClick={endEarly}>End</button>
        <button class="quiet" aria-expanded={mixer} onClick={() => setMixer(!mixer)}>Volume</button>
        {phase === 'running' && <button class="quiet" onClick={() => { session.addMark(); sound.bell('interval'); }}>Mark this moment</button>}
      </div>
      {mixer && (
        <div class="mixer">
          <Volume name="Soundscape" value={volume.water} set={(water) => change({ volume: { ...volume, water } })} />
          <Volume name="Birds, bells and beats" value={volume.cues} set={(cues) => change({ volume: { ...volume, cues } })} />
          {mode === 'guided' && <Volume name="Voice" value={volume.voice} set={(voice) => change({ volume: { ...volume, voice } })} />}
        </div>
      )}
    </main>
  );
}

export function Volume({ name, value, set }: { name: string; value: number; set: (value: number) => void }) {
  return (
    <label class="volume">
      {name}
      <input type="range" min="0" max="1" step="0.05" value={value} onInput={(e) => set(Number(e.currentTarget.value))} />
    </label>
  );
}
