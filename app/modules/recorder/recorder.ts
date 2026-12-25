// The tournament-day recorder (#184): what this device's user did, in order, kept on the device for a later replay.
// step() runs after the store has the action's result and only notes it; the work (what changed, the write) waits for
// flush(). Whatever fails here stops the recording, never the scoring. No imports from the app: index.ts connects it.
import { diffValues } from './changes.ts';

/** This device and its tournament at this moment. */
export interface RecorderIdentity {
  tournamentId: string | null; staff: boolean; revision: number; updatedAt: string | null;
  /** A live update or a save conflict's result is being applied, not something the user did. */
  remote: boolean;
  clientId: string; tabId: string; version: string;
}
/** One stretch of recording: a page, on one tournament. */
export interface RecordingSession {
  id: string; tournamentId: string; clientId: string; tabId: string; version: string;
  startedAt: string; updatedAt: string; steps: number; bytes: number;
}
export interface RecorderDeps {
  who(): RecorderIdentity;
  now(): Date;
  /** Calls `fn` a moment later. */
  schedule(fn: () => void): void;
  /** Writes the session and its new entries (JSON texts) in one go. */
  append(session: RecordingSession, entries: string[]): Promise<void>;
  /** The bytes this device already holds for a tournament. */
  used(tournamentId: string): Promise<number>;
  /** The most it may hold for one tournament. */
  limit: number;
}
type Action = { type: string; meta?: { court?: string | null; who?: string } };
type State = { tournament: Record<string, any>; device: Record<string, any> };

// Undo lists repeat what the entries themselves are; each action's label comes from them (recordedLabel()).
const RECORDER_SKIPS = new Set(['courtActionHistory', 'courtRedoHistory', 'courtUndoLog']);
// This device's screen, as far as a replay needs it: not the score pad (the bout has the points) nor the tab shown.
const RECORDED_SCREEN = ['currentCourt', 'currentDivision', 'localCourtDivision', 'currentMatchIndex'];
const tournamentOf = (state: State) => Object.fromEntries(Object.entries(state.tournament).filter(([key]) => !RECORDER_SKIPS.has(key)));
const screenOf = (state: State) => Object.fromEntries(RECORDED_SCREEN.map(key => [key, state.device[key]]));

/** The court action's name as the Undo button has it: 'White M', 'Next Match', 'Undo: Red K'. */
function recordedLabel(actions: Action[], state: State): { court?: string; label?: string } {
  const court = actions.find(a => a.meta?.court)?.meta?.court || undefined;
  const last = (key: string) => (court && state.tournament[key]?.[court]?.at(-1)?.label) || '';
  for (const { type } of actions) {
    if (type === 'court/actionRecorded') return { court, label: last('courtActionHistory') };
    if (type === 'court/undo') return { court, label: `Undo: ${last('courtUndoLog')}` };
    if (type === 'court/redo') return { court, label: `Redo: ${last('courtUndoLog')}` };
  }
  return court ? { court } : {};
}

export function createRecorder(deps: RecorderDeps) {
  let session: RecordingSession | null = null, stop: '' | 'full' | 'failed' = '', on = true, room = 0, waiting = false;
  /** The state after the last step seen, recorded or not. */
  let last: { tournamentId: string | null; state: State } | null = null;
  let queue: { session: RecordingSession; make: () => object | null }[] = [], writing: Promise<void> = Promise.resolve();

  function add(make: () => object | null) {
    queue.push({ session: session!, make });
    if (!waiting) { waiting = true; deps.schedule(() => { void flush(); }); }
  }
  const active = (me: RecorderIdentity) => on && !stop && me.staff && !!me.tournamentId;
  /** The session for `me`, begun with a copy of the tournament (`state`) when there is none yet. */
  function begin(me: RecorderIdentity, state: State) {
    if (session && session.tournamentId === me.tournamentId) return;
    const t = deps.now().toISOString();
    session = { id: `${me.clientId}/${me.tabId}/${t}`, tournamentId: me.tournamentId!, clientId: me.clientId, tabId: me.tabId,
      version: me.version, startedAt: t, updatedAt: t, steps: 0, bytes: 0 };
    room = -1;
    add(() => ({ k: 'start', t, rev: me.revision, updatedAt: me.updatedAt, tournament: tournamentOf(state), screen: screenOf(state) }));
  }

  /** The store's step hook: the actions of one step and the state they led to. */
  function step(actions: readonly Action[], next: unknown) {
    const state = next as State, me = { ...deps.who() }, before = last;
    last = { tournamentId: me.tournamentId, state };
    if (!active(me)) { session = null; return; }
    // The step that finds no recording yet is in it too, unless it is the load that brought this tournament here.
    const loads = before?.tournamentId !== me.tournamentId && actions.some(a => a.type === 'tournament/loaded');
    const from = before && !loads ? before.state : null;
    begin(from ? { ...me } : me, from || state);  // (a copy of the state before keeps the revision of before)
    // A load and a live update are applied first; the app sets the revision they brought right after, in the same turn.
    if (me.remote || actions.some(a => a.type === 'tournament/loaded')) queueMicrotask(() => {
      const { tournamentId, revision, updatedAt } = deps.who();
      if (tournamentId === me.tournamentId) Object.assign(me, { revision, updatedAt });
    });
    if (!from) return;
    const was = from, t = deps.now().toISOString();
    add(() => {
      const changes = diffValues(was.tournament, state.tournament, RECORDER_SKIPS), screen = diffValues(screenOf(was), screenOf(state));
      const named = recordedLabel(actions as Action[], state);
      if (!changes.length && !screen.length && !named.label) return null;
      return { k: 'step', t, rev: me.revision, updatedAt: me.updatedAt, ...(me.remote ? { remote: true } : {}), ...named,
        actions: actions.map(a => a.type), ...(changes.length ? { changes } : {}), ...(screen.length ? { screen } : {}) };
    });
  }

  /** A session for `me`, begun from the state last seen if that is this tournament's: during a load it is not yet. */
  function ready(me: RecorderIdentity) {
    if (session?.tournamentId === me.tournamentId) return true;
    if (last?.tournamentId !== me.tournamentId) return false;
    begin(me, last.state);
    return true;
  }
  /** Something the user did that reaches the store as another copy of the tournament (Undo regenerate, Restore). */
  function user(label: string) {
    const me = deps.who();
    if (!active(me) || !ready(me)) return;
    const t = deps.now().toISOString();
    add(() => ({ k: 'step', t, rev: me.revision, updatedAt: me.updatedAt, label, actions: [] }));
  }

  /** News of the sync: a cloud diagnostics note, 'online', 'offline'. Pairs this device's clock with the server's. */
  function sync(note: Record<string, any>) {
    const me = deps.who();
    if (!active(me) || !note?.stage || /^(Sending|Idle)/.test(note.stage)) return;
    if (!ready(me)) return;
    const t = deps.now().toISOString(), { stage, serverRevision, lastSuccessAt, originalBaseRevision, rebaseAttempt } = note;
    add(() => ({ k: 'sync', t, rev: me.revision, stage, serverRevision, lastSuccessAt, originalBaseRevision, rebaseAttempt }));
  }

  function fail(error: unknown) { stop = 'failed'; queue = []; console.warn('The recording stopped', error); }
  /** `fn`, whose bug ends the recording and reaches nobody else. */
  const safe = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A): void => { try { fn(...args); } catch (error) { fail(error); } };

  async function write() {
    const batch = queue; queue = []; waiting = false;
    for (let i = 0; i < batch.length && !stop;) {
      const mine = batch[i]!.session, texts: string[] = [];
      let steps = 0;
      for (; i < batch.length && batch[i]!.session === mine; i++) {
        const made: any = batch[i]!.make();
        if (made) { texts.push(JSON.stringify(made)); if (made.k === 'step' && !made.remote) steps++; }
      }
      if (!texts.length) continue;
      const bytes = texts.reduce((sum, x) => sum + x.length, 0);
      if (mine.bytes === 0 || room < 0) room = deps.limit - await deps.used(mine.tournamentId);
      // What is there already stays: the start of the day is worth more than its end without a start.
      if (bytes > room) { stop = 'full'; break; }
      mine.steps += steps; mine.bytes += bytes; mine.updatedAt = deps.now().toISOString(); room -= bytes;
      await deps.append({ ...mine }, texts);
    }
    if (stop) queue = [];
  }
  /** Writes what is waiting. Never rejects. */
  function flush(): Promise<void> {
    return writing = writing.then(write).catch(fail);
  }

  return {
    step: safe(step), sync: safe(sync), user: safe(user), flush,
    /** The state as it is now, for what comes next: at the start, and when the recording is switched on again. */
    watch(state: unknown) { last = { tournamentId: deps.who().tournamentId, state: state as State }; },
    /** Why it records no more on this page: '' (it does), 'full' or 'failed'. */
    stopped: () => stop,
    /** The tournament's recording is being deleted: nothing that waits is written; a next step would begin a new one. */
    restart(tournamentId: string) {
      queue = queue.filter(x => x.session.tournamentId !== tournamentId);
      if (session?.tournamentId === tournamentId) session = null;
    },
    turn(next: boolean) { if (on !== next) { on = next; session = null; } },
  };
}
