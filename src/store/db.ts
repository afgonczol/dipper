import type { RawChunk } from '../session/recorder';
import type { SessionRecord } from '../session/types';

/** Sessions live only in this browser's IndexedDB. Nothing is ever uploaded. */
const NAME = 'dipper';
let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('sessions', { keyPath: 'id' });
      db.createObjectStore('raw', { keyPath: ['session', 'sequence'] });
      db.createObjectStore('audio', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      // Let a newer version of the app in another tab upgrade the database.
      request.result.onversionchange = () => {
        request.result.close();
        opening = null;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

async function run<T>(
  store: string, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = work(tx.objectStore(store));
    // Wait for the transaction, not just the request, so a write is truly on disk.
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? request.error);
  });
}

export const saveSession = (record: SessionRecord) => run('sessions', 'readwrite', (s) => s.put(record));
export const getSession = (id: string) =>
  run<SessionRecord | undefined>('sessions', 'readonly', (s) => s.get(id));

export async function allSessions(): Promise<SessionRecord[]> {
  const records = await run<SessionRecord[]>('sessions', 'readonly', (s) => s.getAll());
  return records.sort((a, b) => b.startedAt - a.startedAt);
}

const rawRange = (session: string) => IDBKeyRange.bound([session, 0], [session, Infinity]);

export async function deleteSession(id: string): Promise<void> {
  await run('sessions', 'readwrite', (s) => s.delete(id));
  await deleteRaw(id);
}

export const deleteRaw = (id: string) => run('raw', 'readwrite', (s) => s.delete(rawRange(id)));

export const saveRaw = (session: string, sequence: number, chunk: RawChunk) =>
  run('raw', 'readwrite', (s) => s.put({ session, sequence, chunk }));

export async function loadRaw(session: string): Promise<RawChunk[]> {
  const rows = await run<{ chunk: RawChunk }[]>('raw', 'readonly', (s) => s.getAll(rawRange(session)));
  return rows.map((r) => r.chunk);
}

export interface OwnAudio {
  id: string;
  name: string;
  blob: Blob;
}

export const saveAudio = (audio: OwnAudio) => run('audio', 'readwrite', (s) => s.put(audio));
export const loadAudio = (id: string) => run<OwnAudio | undefined>('audio', 'readonly', (s) => s.get(id));
export const deleteAudio = (id: string) => run('audio', 'readwrite', (s) => s.delete(id));
export async function listAudio(): Promise<{ id: string; name: string }[]> {
  const all = await run<OwnAudio[]>('audio', 'readonly', (s) => s.getAll());
  return all.map(({ id, name }) => ({ id, name }));
}
