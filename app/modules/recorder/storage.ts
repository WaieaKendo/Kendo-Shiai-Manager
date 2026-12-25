// The recordings' place on this device (#184): an IndexedDB of its own, apart from localStorage, which holds the work
// that is not saved yet. A session row says what it is; its entries are JSON texts in the order they were written.
import type { RecordingSession } from './recorder.ts';

const NAME = 'ksm-recordings';
let opened: Promise<IDBDatabase> | null = null;
const recordingRequest = <T>(request: IDBRequest<T>): Promise<T> => new Promise((ok, fail) => { request.onsuccess = () => ok(request.result); request.onerror = () => fail(request.error); });
const recordingSaved = (tx: IDBTransaction): Promise<void> => new Promise((ok, fail) => { tx.oncomplete = () => ok(); tx.onabort = tx.onerror = () => fail(tx.error); });

function openRecordings(): Promise<IDBDatabase> {
  return opened ||= new Promise<IDBDatabase>((ok, fail) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('sessions', { keyPath: 'id' });
      request.result.createObjectStore('entries', { autoIncrement: true }).createIndex('session', 'session');
    };
    request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); opened = null; }; request.result.onclose = () => { opened = null; }; ok(request.result); };
    request.onerror = () => fail(request.error);
  }).catch(error => { opened = null; throw error; });
}

/** Writes them; once more on a new connection when the old one is gone (iPad Safari drops it while the tablet sleeps). */
export function appendRecording(session: RecordingSession, entries: string[]): Promise<void> {
  return writeEntries(session, entries).catch(() => { opened = null; return writeEntries(session, entries); });
}
async function writeEntries(session: RecordingSession, entries: string[]): Promise<void> {
  const tx = (await openRecordings()).transaction(['sessions', 'entries'], 'readwrite');
  tx.objectStore('sessions').put(session);
  for (const text of entries) tx.objectStore('entries').add({ session: session.id, text });
  return recordingSaved(tx);
}
/** A tournament's sessions on this device, the oldest first. */
export async function recordingSessions(tournamentId?: string | null): Promise<RecordingSession[]> {
  const all: RecordingSession[] = await recordingRequest((await openRecordings()).transaction('sessions').objectStore('sessions').getAll());
  return all.filter(s => !tournamentId || s.tournamentId === tournamentId).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}
export async function recordingEntries(session: string): Promise<unknown[]> {
  const rows: { text: string }[] = await recordingRequest((await openRecordings()).transaction('entries').objectStore('entries').index('session').getAll(session));
  return rows.map(row => JSON.parse(row.text));
}
export async function deleteRecordings(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const tx = (await openRecordings()).transaction(['sessions', 'entries'], 'readwrite'), entries = tx.objectStore('entries');
  for (const id of ids) {
    tx.objectStore('sessions').delete(id);
    const keys = entries.index('session').getAllKeys(id);
    keys.onsuccess = () => { for (const key of keys.result) entries.delete(key); };
  }
  return recordingSaved(tx);
}
