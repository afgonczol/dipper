import { computed, effect, signal } from '@preact/signals';
import { Sound } from '../audio/sound';
import type { Headband, LinkState } from '../device/headband';
import { log } from '../device/headband';
import { Monitor, type Vitals } from '../device/monitor';
import { MuseHeadband } from '../device/muse';
import { SimulatedHeadband } from '../device/simulator';
import { GUIDES, parseScript, type Guide } from '../guided/library';
import { Narrator, browserSpeak, speakingTime, type Speak } from '../guided/narrator';
import { recordingOf, type Recording } from '../guided/recordings';
import { SessionEngine } from '../session/engine';
import { habit } from '../session/summary';
import { MODES, type Mode, type SessionRecord } from '../session/types';
import { allSessions, loadAudio, saveRaw, saveSession } from '../store/db';
import { change, settings } from '../store/settings';

// Where we are.

export type Page = 'practice' | 'journal' | 'lab' | 'settings';
const PAGES: Page[] = ['practice', 'journal', 'lab', 'settings'];

const readHash = (): { page: Page; id: string | null } => {
  const [page, id] = location.hash.slice(1).split('/');
  return { page: PAGES.includes(page as Page) ? (page as Page) : 'practice', id: id || null };
};
export const route = signal(readHash());
addEventListener('hashchange', () => {
  route.value = readHash();
  scrollTo(0, 0);
});
export const go = (page: Page, id?: string): void => {
  location.hash = id ? `${page}/${id}` : page;
};

// The headband.

export const monitor = new Monitor();
export const headband = signal<Headband | null>(null);
export const link = signal<LinkState>('idle');
export const vitals = signal<Vitals>(monitor.vitals);
export const battery = signal<number | null>(null);
export const connectError = signal<string | null>(null);
export const connected = computed(() => link.value === 'streaming' || link.value === 'reconnecting');

async function attach(band: Headband): Promise<void> {
  await release();
  connectError.value = null;
  let before: LinkState = 'idle';
  band.onReading = (reading) => monitor.receive(reading, Date.now());
  band.onState = (state) => {
    // Its counters start again from zero, so ours must too.
    if (state === 'streaming' && before !== 'streaming') monitor.reset();
    if (state === 'idle' && before === 'reconnecting') connectError.value = 'The headband went away. Check that it is on and nearby, then connect again.';
    before = state;
    link.value = state;
    if (state === 'idle') headband.value = null;
  };
  headband.value = band;
  try {
    await band.connect();
  } catch (error) {
    connectError.value = error instanceof Error ? error.message : String(error);
  }
}

export const connectMuse = (): Promise<void> => attach(new MuseHeadband());
export const connectSimulated = (): Promise<void> => attach(new SimulatedHeadband());

export async function release(): Promise<void> {
  const band = headband.value;
  headband.value = null;
  battery.value = null;
  if (band) await band.disconnect();
}

// The heartbeat of the app. Four times a second is plenty, and it keeps going
// (more coarsely) when the tab is in the background.
setInterval(() => {
  const now = Date.now();
  if (connected.value) {
    vitals.value = monitor.refresh(now);
    battery.value = monitor.battery;
  }
  const running = engine.value;
  if (!running) return;
  const wasPaused = running.phase.value === 'paused';
  running.tick(now);
  // The session pauses itself after the device has been asleep.
  if (!wasPaused && running.phase.value === 'paused') quieten();
  if (running.phase.value === 'running') narrator?.tick(running.elapsed.value);
  if (running.phase.value === 'done') wrapUp();
}, 250);

// Practice.

export const sound = new Sound();
effect(() => sound.setVolumes(settings.value.volume));

export const engine = signal<SessionEngine | null>(null);
/** Set while checking electrode contact before a session starts. */
export const fitting = signal(false);
export const spokenLine = signal<string | null>(null);
let narrator: Narrator | null = null;
let stopLine: (() => void) | null = null;
let lastRecord: SessionRecord | null = null;
let wakeLock: WakeLockSentinel | null = null;

export const guides = computed<Guide[]>(() => [
  ...GUIDES,
  ...settings.value.scripts.map((s) => ({ ...s, about: 'Your own script.', minutes: 10 })),
]);
export const guideById = (id: string): Guide => guides.value.find((g) => g.id === id) ?? GUIDES[0];

export const needsBand = (mode: Mode): boolean => mode === 'mind' || mode === 'heart' || mode === 'body';

async function stayAwake(): Promise<void> {
  try {
    wakeLock = (await navigator.wakeLock?.request('screen')) ?? null;
  } catch {
    // Low battery mode can refuse; the session still runs while the screen is on.
  }
}
document.addEventListener('visibilitychange', () => {
  if (engine.value && document.visibilityState === 'visible') void stayAwake();
});

/** Which end of the range is playing, while someone listens to it before a session. */
export const preview = signal<'busy' | 'calm' | null>(null);
let previewTimers: ReturnType<typeof setTimeout>[] = [];

export function stopPreview(): void {
  previewTimers.forEach(clearTimeout);
  previewTimers = [];
  if (preview.value) sound.stop(1);
  preview.value = null;
}

/** Plays the chosen soundscape busy, then calm. Call it from a click handler. */
export async function playPreview(): Promise<void> {
  stopPreview();
  sound.unlock();
  const { soundscape } = settings.value.plan;
  const own = soundscape.startsWith('own:') ? await loadAudio(soundscape).catch(() => undefined) : undefined;
  preview.value = 'busy';
  sound.setIntensity(0.95);
  sound.play(soundscape, own?.blob, true);
  previewTimers = [
    setTimeout(() => {
      preview.value = 'calm';
      sound.setIntensity(0.05);
    }, 7000),
    setTimeout(stopPreview, 15000),
  ];
}

/** First tap: check contact if there's a headband, otherwise begin. */
export function prepare(): void {
  stopPreview();
  sound.unlock();
  if (connected.value) fitting.value = true;
  else void begin();
}

/** Fetches a recording, giving up on a slow connection so the session can start without it. */
async function loadRecording(recording: Recording): Promise<AudioBuffer | null> {
  try {
    const response = await fetch(recording.url, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`${response.status}`);
    return await sound.decode(await response.arrayBuffer());
  } catch (error) {
    log(`No recorded voice, using the browser's: ${error}`);
    return null;
  }
}

export const sampling = signal(false);
let stopSample: (() => void) | null = null;

/** Reads the first line of the first guide in the chosen voice, or stops doing so. */
export async function sampleVoice(): Promise<void> {
  if (sampling.value) {
    stopSample?.();
    sampling.value = false;
    return;
  }
  sound.unlock();
  sampling.value = true;
  const [guide] = GUIDES;
  const [{ text }] = parseScript(guide.text);
  const done = () => (sampling.value = false);
  const recording = recordingOf(guide, settings.value.narrator);
  const speech = recording && (await loadRecording(recording));
  if (!sampling.value) return;
  if (speech) {
    const { at, seconds } = recording!.clips.get(text)!;
    stopSample = sound.say(speech, at, seconds, done);
  } else {
    stopSample = browserSpeak(() => settings.value.volume.voice, () => settings.value.speaker)(text, done);
  }
}

/** True from the tap on Start until everything the session needs has loaded. */
export const starting = signal(false);

export async function begin(): Promise<void> {
  if (starting.value || engine.value) return;
  starting.value = true;
  fitting.value = false;
  const { plan, baselines, keepRaw } = settings.value;
  const band = connected.value ? headband.value : null;
  const id = crypto.randomUUID();
  const guide = plan.mode === 'guided' ? guideById(plan.guide) : null;
  const own = plan.soundscape.startsWith('own:') ? await loadAudio(plan.soundscape).catch(() => undefined) : undefined;
  const recording = guide && recordingOf(guide, settings.value.narrator);
  const speech = recording ? await loadRecording(recording) : null;
  starting.value = false;
  // Calibration sounds the way a score of 50 will, so there's something to compare with.
  sound.setIntensity(plan.mode === 'mind' ? 0.5 : 0.3);
  sound.play(plan.soundscape, own?.blob, plan.mode === 'mind');
  void stayAwake();
  void navigator.storage?.persist?.();

  lastRecord = null;
  const session = new SessionEngine({
    plan: { ...plan },
    title: guide?.name ?? MODES.find((m) => m.id === plan.mode)!.name,
    id,
    startedAt: Date.now(),
    monitor: band && monitor,
    simulated: band?.simulated ?? false,
    voice: sound,
    baseline: baselines[plan.signal] ?? null,
    onBaseline: (baseline) => {
      // A pretend brain's baseline would be no use to a real one.
      if (!band?.simulated) change({ baselines: { ...settings.value.baselines, [baseline.signal]: baseline } });
    },
    onSave: (record) => {
      lastRecord = record;
      saveSession(record).catch((error) => log(`Could not save session: ${error}`));
    },
    onRaw: keepRaw && band && !band.simulated
      ? (chunk, sequence) => void saveRaw(id, sequence, chunk).catch((error) => log(`Could not save raw data: ${error}`))
      : undefined,
  });
  if (guide) {
    let speak: Speak = browserSpeak(() => settings.value.volume.voice, () => settings.value.speaker);
    let timeFor = speakingTime;
    if (recording && speech) {
      const { clips } = recording;
      speak = (text, done) => sound.say(speech, clips.get(text)!.at, clips.get(text)!.seconds, done);
      timeFor = (text) => clips.get(text)!.seconds;
    }
    narrator = new Narrator(parseScript(guide.text), session.planned, speak, timeFor);
    stopLine = narrator.line.subscribe((line) => (spokenLine.value = line));
  }
  engine.value = session;
}

function quieten(): void {
  narrator?.pause();
  sound.hush(true);
}

export function pause(): void {
  engine.value?.pause();
  quieten();
}

export function resume(): void {
  engine.value?.resume();
  sound.hush(false);
}

export function endEarly(): void {
  engine.value?.finish();
  wrapUp();
}

function wrapUp(): void {
  if (!engine.value) return;
  narrator?.stop();
  stopLine?.();
  narrator = stopLine = null;
  spokenLine.value = null;
  engine.value = null;
  sound.stop(6);
  void wakeLock?.release();
  wakeLock = null;
  if (lastRecord) {
    records.value = [lastRecord, ...records.value.filter((r) => r.id !== lastRecord!.id)];
    go('journal', lastRecord.id);
  }
}

// History.

export const records = signal<SessionRecord[]>([]);
export const storageError = signal<string | null>(null);
export const loaded = signal(false);
export const reload = async (): Promise<void> => {
  try {
    records.value = await allSessions();
  } catch {
    storageError.value = "This browser won't let Dipper store sessions here. Private windows often block it.";
  }
  loaded.value = true;
};
void reload();

export const habits = computed(() => habit(records.value, Date.now()));

export async function updateRecord(record: SessionRecord): Promise<void> {
  records.value = records.value.map((r) => (r.id === record.id ? record : r));
  await saveSession(record);
}
