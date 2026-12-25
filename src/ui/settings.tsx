import { useEffect, useState } from 'preact/hooks';
import { readLog } from '../device/headband';
import { NARRATORS } from '../guided/recordings';
import { canSpeak } from '../guided/narrator';
import { count } from '../session/summary';
import { deleteAudio, listAudio, saveAudio, saveSession } from '../store/db';
import { download, makeBackup, readBackup } from '../store/export';
import { change, changePlan, settings } from '../store/settings';
import { Volume } from './session';
import { records, reload, sampleVoice, sampling } from './state';

const EXAMPLE = `Sit however is comfortable. [2]
Listen to the water for a while. [10]
Open your eyes when you're ready. [1]`;

function Scripts() {
  const { scripts, plan } = settings.value;
  const [editing, setEditing] = useState<{ id: string; name: string; text: string } | null>(null);
  const save = () => {
    if (!editing || !editing.text.trim()) return;
    const kept = { ...editing, name: editing.name.trim() || 'Untitled' };
    const there = scripts.some((s) => s.id === kept.id);
    change({ scripts: there ? scripts.map((s) => (s.id === kept.id ? kept : s)) : [...scripts, kept] });
    setEditing(null);
  };
  const remove = (id: string) => {
    change({ scripts: scripts.filter((s) => s.id !== id) });
    if (plan.guide === id) changePlan({ guide: 'arrive' });
    setEditing(null);
  };
  return (
    <section>
      <h2>Your own guided sessions</h2>
      <p>Write one spoken line per row. The number in brackets is how long the silence after it lasts, compared with the others. Dipper stretches the silences to fit the length you pick.</p>
      {!!scripts.length && (
        <ul class="files">
          {scripts.map((s) => <li key={s.id}><b>{s.name}</b><button class="link" onClick={() => setEditing(s)}>Edit</button></li>)}
        </ul>
      )}
      {editing ? (
        <div class="editor">
          <label for="script-name">Name</label>
          <input id="script-name" value={editing.name} onInput={(e) => setEditing({ ...editing, name: e.currentTarget.value })} />
          <label for="script-text">Script</label>
          <textarea id="script-text" rows={9} value={editing.text} onInput={(e) => setEditing({ ...editing, text: e.currentTarget.value })} />
          <div class="row">
            <button class="primary" onClick={save}>Save script</button>
            <button class="quiet" onClick={() => setEditing(null)}>Cancel</button>
            {scripts.some((s) => s.id === editing.id) && <button class="link" onClick={() => remove(editing.id)}>Delete script</button>}
          </div>
        </div>
      ) : <button class="solid" onClick={() => setEditing({ id: crypto.randomUUID(), name: '', text: EXAMPLE })}>Write a script</button>}
    </section>
  );
}

function OwnSounds() {
  const [files, setFiles] = useState<{ id: string; name: string }[]>([]);
  const [problem, setProblem] = useState('');
  const refresh = () => listAudio().then(setFiles, () => {});
  useEffect(() => void refresh(), []);
  const add = async (list: FileList | null) => {
    setProblem('');
    for (const file of list ?? []) {
      if (!document.createElement('audio').canPlayType(file.type)) {
        setProblem(`This browser can't play ${file.name}.`);
        continue;
      }
      await saveAudio({ id: `own:${crypto.randomUUID()}`, name: file.name.replace(/\.\w+$/, ''), blob: file })
        .catch(() => setProblem(`There wasn't room to store ${file.name}.`));
    }
    await refresh();
  };
  const remove = async (id: string) => {
    await deleteAudio(id);
    if (settings.value.plan.soundscape === id) changePlan({ soundscape: 'river' });
    await refresh();
  };
  return (
    <section>
      <h2>Your own sounds</h2>
      <p>Add any music or recording. In a Mind session it plays clearly when you're calm and turns muffled as your mind gets busy.</p>
      {!!files.length && (
        <ul class="files">
          {files.map((f) => <li key={f.id}><b>{f.name}</b><button class="link" onClick={() => void remove(f.id)}>Remove</button></li>)}
        </ul>
      )}
      <label class="file solid">Add audio<input type="file" accept="audio/*" multiple onChange={(e) => { void add(e.currentTarget.files); e.currentTarget.value = ''; }} /></label>
      {problem && <p class="notice" role="alert">{problem}</p>}
    </section>
  );
}

function Backup() {
  const [message, setMessage] = useState('');
  const restore = async (file: File | undefined) => {
    if (!file) return;
    try {
      const incoming = readBackup(await file.text());
      const missing = <T extends { id: string }>(theirs: T[], ours: T[]) => theirs.filter((t) => !ours.some((o) => o.id === t.id));
      const sessions = missing(incoming.sessions, records.value);
      const scripts = missing(incoming.scripts, settings.value.scripts);
      for (const record of sessions) await saveSession(record);
      await reload();
      if (scripts.length) change({ scripts: [...settings.value.scripts, ...scripts] });
      const known = incoming.sessions.length + incoming.scripts.length - sessions.length - scripts.length;
      setMessage(
        `Added ${count(sessions.length, 'session')}${scripts.length ? ` and ${count(scripts.length, 'script')}` : ''}.` +
        (known ? ` ${known} ${known === 1 ? 'was' : 'were'} already here.` : ''),
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <section>
      <h2>Your data</h2>
      <p>Everything stays in this browser on this device. Dipper has no account, no server and no tracking. Clearing the browser's site data deletes it all, so make a backup now and then. The backup holds your sessions and the guided sessions you've written. It leaves out raw signals and your own audio.</p>
      <label class="check">
        <input id="keep-raw" type="checkbox" checked={settings.value.keepRaw} onChange={(e) => change({ keepRaw: e.currentTarget.checked })} />
        <span>Keep the raw signals from each session, about 7 MB for every 20 minutes. You need them to export raw EEG.</span>
      </label>
      <div class="row">
        <button class="solid" disabled={!records.value.length && !settings.value.scripts.length} onClick={() => download('dipper-backup.json', [makeBackup(records.value, settings.value.scripts)], 'application/json')}>Back up</button>
        <label class="file solid">Restore a backup<input type="file" accept=".json,application/json" onChange={(e) => { void restore(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} /></label>
      </div>
      {message && <p class="notice" role="status">{message}</p>}
    </section>
  );
}

export function Settings() {
  const { volume, goalMinutes, narrator, speaker } = settings.value;
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState('');
  useEffect(() => {
    if (!canSpeak()) return;
    const update = () => setVoices(speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en')));
    update();
    speechSynthesis.addEventListener('voiceschanged', update);
    return () => speechSynthesis.removeEventListener('voiceschanged', update);
  }, []);
  const copyLog = async () => {
    const text = `Dipper connection log\n${navigator.userAgent}\n${readLog() || 'Nothing yet: try connecting first.'}`;
    setShown(text);
    await navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {});
  };

  return (
    <main class="settings">
      <h1>Settings</h1>
      <section>
        <h2>Practice</h2>
        <label class="inline">
          Daily goal in minutes
          <input id="goal" type="number" min="1" max="240" value={goalMinutes} onChange={(e) => change({ goalMinutes: Math.max(1, Math.min(240, Math.round(Number(e.currentTarget.value)) || 10)) })} />
        </label>
      </section>
      <section>
        <h2>Sound</h2>
        <Volume name="Soundscape" value={volume.water} set={(water) => change({ volume: { ...volume, water } })} />
        <Volume name="Birds, bells and beats" value={volume.cues} set={(cues) => change({ volume: { ...volume, cues } })} />
        <Volume name="Guide's voice" value={volume.voice} set={(voice) => change({ volume: { ...volume, voice } })} />
        <div class="inline">
          <label for="narrator">Voice for the built-in guided sessions</label>
          <select id="narrator" value={narrator} onChange={(e) => { if (sampling.value) void sampleVoice(); change({ narrator: e.currentTarget.value }); }}>
            {NARRATORS.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            <option value="browser">Your browser's voice</option>
          </select>
          <button class="link" onClick={() => void sampleVoice()}>{sampling.value ? 'Stop' : 'Hear it'}</button>
        </div>
        {voices.length > 0 ? (
          <>
            <label class="inline">
              Browser voice, for sessions you write
              <select id="voice" value={speaker} onChange={(e) => change({ speaker: e.currentTarget.value })}>
                <option value="">Best on this device</option>
                {voices.map((v) => <option key={v.name} value={v.name}>{v.name}{v.localService ? '' : ' (online)'}</option>)}
              </select>
            </label>
            <p class="hint">Online voices send the words of the script to the browser's maker to be spoken. The others work offline.</p>
          </>
        ) : <p class="hint">This browser has no built-in voices, so sessions you write show their words on screen instead.</p>}
      </section>
      <OwnSounds />
      <Scripts />
      <Backup />
      <section>
        <h2>Connection trouble</h2>
        <p>If the headband won't connect or drops out, this log shows what it said. It leaves out the serial number and address.</p>
        <button class="solid" onClick={() => void copyLog()}>{copied ? 'Copied' : 'Copy connection log'}</button>
        {shown && <pre>{shown}</pre>}
      </section>
      <section>
        <h2>About</h2>
        <p>Dipper is free, open source software under the MIT licence. It's named after a small round bird that sings beside fast rivers and stands perfectly at home in the middle of them.</p>
        <p>It isn't made by or connected with Interaxon, who make the Muse headband. The scores are for practice and curiosity. They can't diagnose or treat anything, and the heart rate isn't a medical reading.</p>
      </section>
    </main>
  );
}
