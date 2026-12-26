// The logic behind scripts/recording-to-fixture.ts (kept apart so tests can import it).
//
// The court devices' recordings of one tournament day (Setup, Advanced, Download Recording: app/modules/recorder) become one
// "recorded day" that tests/e2e-replay-recorded-day-test.py plays again through the app's own controls, without the idle time:
//   start     the tournament as it was when the first device began to record
//   ops       what the users did, of every device, in one order (see mergeRecordings())
//   expected  the tournament as it was at the end of the day
// Names are replaced by stable aliases (anonymize() of replay-fixture.ts), so a day can be committed.
//
// Pure functions only; no file or network access here. Never mutates its input.
import { applyChanges } from '../app/modules/recorder/changes.ts';
import type { Change } from '../app/modules/recorder/changes.ts';
import { anonymize } from './replay-fixture.ts';

export const DAY_FORMAT = 'ksm-recorded-day/1';
/** Between two actions of the day at most this much of the real time is kept. */
export const LONGEST_GAP_MS = 1500;

interface Entry { k: 'start' | 'step' | 'sync'; t: string; rev: number; remote?: boolean; court?: string; label?: string; actions?: string[];
  changes?: Change[]; screen?: Change[] | Record<string, any>; tournament?: any; stage?: string; serverRevision?: number; lastSuccessAt?: string }
interface Session { clientId: string; tabId: string; startedAt: string; entries: Entry[] }
export interface Recording { fileType: string; format: string; tournamentId: string; sessions: Session[] }

/**
 * One thing a user did. `at`: ms since the day's first one, by the server's clock. `gap`: ms to wait after the op before it.
 * `needs`: per other device, how many of its ops this device had seen by then.
 */
export interface Op { device: string; at: number; gap: number; needs?: Record<string, number>; do: string; [key: string]: any }

// Kept by the app itself, never an edit: who is scoring a match just now, and which match each court is on.
const keptByApp = (c: Change) => /^(court(State|ActiveDivision)|currentByDivision)$/.test(String(c.p[0])) || c.p.some(key => /claim/i.test(String(key)));
const PLAYER_FIELDS = new Set(['name', 'dojo', 'seed']);
const TEAM_FIELDS = new Set(['team', 'senpo', 'jiho', 'chuken', 'fukusho', 'taisho']), NONE = new Set<string>();
const LINEUP_SLOTS = ['senpo', 'chuken', 'taisho'];
const POSITIONS = ['senpo', 'jiho', 'chuken', 'fukusho', 'taisho'];

/** The button of a court action's label, or null (a Lineup, a match moved in the order: see opsOf()). */
function buttonOf(label: string): object | null {
  const point = /^(White|Red) ([MKDT])$/.exec(label);
  if (point) return { do: 'point', side: point[1]![0], letter: point[2] };
  const side = /^(White|Red) (Hansoku|Fusen-gachi)$/.exec(label);
  if (side) return { do: side[2] === 'Hansoku' ? 'hansoku' : 'fusen', side: side[1]![0] };
  if (label.startsWith('Next Match')) return { do: 'next' };
  if (label.startsWith('Undo: ')) return { do: 'undo' };
  if (label.startsWith('Redo: ')) return { do: 'redo' };
  if (label.startsWith('Take over')) return { do: 'takeOver' };
  return null;
}

/** The names a Lineup changed, as the dialog has them: {W: [{position, to}], R: [...]}. */
function lineupOf(before: any, after: any, changes: readonly Change[]) {
  const out: Record<string, { position: string; to: string }[]> = {};
  const bouts = new Map(changes.filter(c => c.p[0] === 'allMatches' && c.p.length > 3).map(c => [`${c.p[1]}\u0000${c.p[2]}`, c.p]));
  for (const [, div, i] of bouts.values()) {
    const was = before.allMatches?.[div!]?.[i!], now = after.allMatches?.[div!]?.[i!];
    if (!was || !now) continue;
    for (const [side, name, list] of [['W', 'white', 'lineupW'], ['R', 'red', 'lineupR']] as const) {
      const put = (position: string | undefined, a: any, b: any) => { if (position && a !== b) (out[side] ||= []).push({ position, to: b || '' }); };
      if (Array.isArray(now[list])) now[list].forEach((x: string, at: number) => put(LINEUP_SLOTS[at], was[list]?.[at], x));
      else put(POSITIONS.find(p => p === String(now.position || '').toLowerCase()), was[name], now[name]);
    }
  }
  return out;
}

/** What tells a list's row from the others, so a change finds it when the replay has it at another place. */
const rowId = (row: any): Record<string, any> | null => {
  if (!row || typeof row !== 'object') return null;
  if (row.id != null) return { id: row.id };
  if (row.elimNodeId || row.white !== undefined) return Object.fromEntries(['elimNodeId', 'pool', 'teamPair', 'position', 'white', 'red', 'tiebreakSeries', 'tiebreakIndex', 'kachinukiBout'].filter(k => row[k] !== undefined).map(k => [k, row[k]]));
  return null;
};
/** `changes` of `before`, each list place on its way with the row that was there (`rows`: by the place's index in `p`). */
function placed(before: any, changes: readonly Change[]) {
  let state = before;
  return changes.map(c => {
    const rows: Record<string, any> = {};
    let at = state;
    c.p.forEach((key, i) => { if (Array.isArray(at)) { const id = rowId(at[key as number]); if (id) rows[i] = id; } at = at?.[key]; });
    state = applyChanges(state, [c]);
    return Object.keys(rows).length ? { ...c, rows } : c;
  });
}

interface Stream { device: string; entries: (Entry & { session: number })[]; at: number[] }

/** Each entry's time by the server's clock: a device's own is off by what its nearest saves show (the quickest answer of them). */
function serverTimes(entries: readonly Entry[]): number[] {
  const own = entries.map(e => Date.parse(e.t));
  const saves = entries.flatMap((e, i) => e.k === 'sync' && /save completed$/i.test(e.stage || '') && e.lastSuccessAt ? [{ i, off: Date.parse(e.lastSuccessAt) - own[i]! }] : []);
  let last = -Infinity;
  return own.map((t, i) => {
    const near = [...saves].sort((a, b) => Math.abs(a.i - i) - Math.abs(b.i - i)).slice(0, 5);
    // A device's own order always stands, whatever its clock did.
    return last = Math.max(last, t + (near.length ? Math.max(...near.map(s => s.off)) : 0));
  });
}

/** What one device's entries are as ops, and the tournament it ended with. An op without `do` only carries the order. */
function opsOf(stream: Stream) {
  let state: any = null, screen: any = null, session = -1, restore = '';
  const ops: { op: any; entry: Entry; at: number }[] = [], seen: any[] = [];
  let start: any = null;
  stream.entries.forEach((e, i) => {
    const add = (op: any) => ops.push({ op, entry: e, at: stream.at[i]! });
    if (e.k === 'start') {
      // A page load of its own (the first is the replay's own opening of the page).
      const first = session < 0;
      if (!first && e.session !== session) add({ do: 'reload' });
      session = e.session; state = e.tournament; screen = structuredClone(e.screen);
      start ||= state; seen.push(state);
      if (first && screen?.currentCourt) add({ do: 'open', court: screen.currentCourt, division: screen.currentDivision });
      return;
    }
    if (e.k === 'sync') { add(e.stage === 'offline' || e.stage === 'online' ? { do: e.stage } : {}); return; }
    const before = state, was = screen, changes = e.changes || [];
    if (changes.length) state = applyChanges(state, changes);
    if (e.screen) screen = applyChanges(screen, e.screen as Change[]);
    // The rows as they are now: anonymizing finds a name by its row, and a name can be gone again by the day's end.
    for (const c of changes) if (c.v !== undefined || c.s) seen.push(c.p.slice(0, c.p[0] === 'allMatches' ? 3 : 2).reduce((x: any, key) => x?.[key], state));
    // Undo regenerate or a restored copy: the user's press has the label, the copy itself arrives next as a loaded one.
    if (!e.remote && e.label && !e.actions?.length && !changes.length) { restore = e.label; add({}); return; }
    if (e.remote && !(restore && changes.length && e.actions?.includes('tournament/loaded'))) { add({}); return; }
    if (e.remote) { add({ do: 'edit', label: restore, changes: placed(before, changes.filter(c => !keptByApp(c))) }); restore = ''; return; }
    const row = (s: any, sc: any) => s?.allMatches?.[sc?.currentDivision]?.[sc?.currentMatchIndex];
    const m = row(before, was), shown = m && (e.court || 'A') === was.currentCourt ? { division: was.currentDivision, white: m.white || '', red: m.red || '' } : undefined;
    const button = e.label ? buttonOf(e.label) : null;
    if (button) { add({ ...button, court: e.court, ...(shown ? { shown } : {}) }); return; }
    if (e.label?.startsWith('Lineup: ')) { add({ do: 'lineup', court: e.court, lineup: lineupOf(before, state, changes), ...(shown ? { shown } : {}) }); return; }
    if (/^(White|Red) Representative$/.test(e.label || '')) { const now = row(state, screen); add({ do: 'representative', court: e.court, side: e.label![0], to: (e.label![0] === 'W' ? now?.white : now?.red) || '' }); return; }
    const edits = changes.filter(c => !keptByApp(c));
    // One field of a player or a team typed in Registration: what follows from it (the draw, the matches) is the app's work.
    const typed = edits.filter(c => c.p.length === 3 && (c.p[0] === 'competitors' ? PLAYER_FIELDS : c.p[0] === 'teams' ? TEAM_FIELDS : NONE).has(String(c.p[2])));
    if (typed.length === 1 && edits.every(c => c === typed[0] || !['competitors', 'teams', 'settings', 'divisions'].includes(String(c.p[0])))) {
      const [list, i, field] = typed[0]!.p as [string, number, string], was = before[list][i];
      add({ do: list === 'teams' ? 'team' : 'player', row: { ...(was.id != null ? { id: was.id } : { index: i }), name: was.name || was.team || '' }, field, to: String(typed[0]!.v ?? '') });
      return;
    }
    if (edits.length) { add({ do: 'edit', label: e.label || e.actions?.join(', ') || '', changes: placed(before, edits) }); return; }
    if (screen?.currentCourt !== was?.currentCourt) add({ do: 'open', court: screen.currentCourt, division: screen.currentDivision });
    else if (screen?.currentDivision !== was?.currentDivision) add({ do: 'division', court: screen.currentCourt, division: screen.currentDivision });
    else add({});
  });
  return { ops, state, start, seen };
}

/** The app keeps the Setup beside the rest in a saved tournament. */
const payloadOf = (tournament: any) => { const { settings, ...state } = structuredClone(tournament); return { schemaVersion: '1.1', setup: settings, state }; };

/**
 * The day of all devices in one order. A device's own order is as recorded. Across devices, what a device had received when it
 * did something (its revision, and each save's revision) comes first; the rest goes by the server's clock.
 */
export function mergeRecordings(files: readonly Recording[], { name = 'day', anonymize: doAnonymize = true } = {}) {
  if (!files.length) throw new Error('no recording given');
  const bad = files.find(f => f?.fileType !== 'KSM_RECORDING' || f.format !== 'ksm-recording/1');
  if (bad) throw new Error(`not a recording this can read: ${bad?.fileType || '?'} ${bad?.format || ''}`);
  if (new Set(files.map(f => f.tournamentId)).size > 1) throw new Error('the recordings are of different tournaments');
  // The same session in two files (a device downloaded twice) counts once, as the longer one.
  const sessions = new Map<string, Session>();
  for (const s of files.flatMap(f => f.sessions)) {
    const id = `${s.clientId}/${s.tabId}/${s.startedAt}`, had = sessions.get(id);
    if (!had || had.entries.length < s.entries.length) sessions.set(id, s);
  }
  // A device's page loaded again goes on where the one before it ended; two tabs open at once are two devices.
  const pages: Session[][] = [];
  for (const s of [...sessions.values()].filter(s => s.entries.length).sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
    const page = pages.find(p => p[0]!.clientId === s.clientId && p.at(-1)!.entries.at(-1)!.t <= s.startedAt);
    if (page) page.push(s); else pages.push([s]);
  }
  const streams: Stream[] = pages.map(loads => {
    const entries = loads.flatMap((s, session) => s.entries.map(e => ({ ...e, session })));
    return { device: '', entries, at: serverTimes(entries) };
  }).filter(s => s.entries.some(e => e.k === 'step' && !e.remote)).sort((a, b) => a.at[0]! - b.at[0]!);
  if (!streams.length) throw new Error('nobody did anything in these recordings');
  streams.forEach((s, i) => { s.device = `Device ${i + 1}`; });

  const parts = streams.map(opsOf), next = streams.map(() => 0), done = streams.map(() => 0);
  // Which device's which entry saved a revision.
  const saves: { rev: number; stream: number; at: number }[] = parts.flatMap(({ ops }, stream) => ops.flatMap(({ entry }, at) =>
    entry.k === 'sync' && /save completed$/i.test(entry.stage || '') && entry.serverRevision ? [{ rev: entry.serverRevision, stream, at }] : []));
  const seenBy = (stream: number, entry: Entry) => {
    const saved = entry.k === 'sync' && entry.serverRevision ? entry.serverRevision - 1 : entry.rev;
    return saves.filter(s => s.stream !== stream && s.rev <= saved);
  };
  const merged: Op[] = [], counts = streams.map(() => ({}) as Record<string, number>);
  let undecided = 0, before = 0;
  const first = Math.min(...streams.map(s => s.at[0]!));
  while (next.some((n, i) => n < parts[i]!.ops.length)) {
    const heads = next.flatMap((n, i) => n < parts[i]!.ops.length ? [i] : []);
    const free = heads.filter(i => seenBy(i, parts[i]!.ops[next[i]!]!.entry).every(s => next[s.stream]! > s.at));
    if (!free.length) undecided++;
    const i = (free.length ? free : heads).reduce((a, b) => parts[b]!.ops[next[b]!]!.at < parts[a]!.ops[next[a]!]!.at ? b : a);
    const { op, entry, at } = parts[i]!.ops[next[i]!]!;
    // The ops of the others in the newest save of theirs this device had.
    for (const s of seenBy(i, entry)) {
      const n = parts[s.stream]!.ops.slice(0, s.at).filter(x => x.op.do).length, other = streams[s.stream]!.device;
      if (n > (counts[i]![other] || 0)) counts[i]![other] = n;
    }
    next[i]!++;
    if (!op.do) continue;
    done[i]!++;
    // (A clock can still disagree with the revisions: the order stands, the gap is none.)
    const now = Math.max(before, at - first), needs = Object.fromEntries(Object.entries(counts[i]!).filter(([, n]) => n));
    merged.push({ device: streams[i]!.device, at: now, gap: merged.length ? Math.min(LONGEST_GAP_MS, now - before) : 0, ...(Object.keys(needs).length ? { needs } : {}), ...op });
    before = now;
  }
  // The day's end: the copy of the device whose last entry has the newest revision.
  const newest = streams.map((s, i) => ({ i, rev: s.entries.at(-1)!.rev, at: s.at.at(-1)! })).sort((a, b) => b.rev - a.rev || b.at - a.at)[0]!.i;
  const day = { format: DAY_FORMAT, name, devices: streams.map(s => s.device), undecided,
    payload: payloadOf(parts[0]!.start), ops: structuredClone(merged), expected: payloadOf(parts[newest]!.state) };
  if (!doAnonymize) return day;
  // Every name of the day is looked for where it stands in a whole tournament (a row says whose name it is): in the copies too.
  const all = { payload: { setup: day.payload.setup, state: day.payload.state, day: { ops: day.ops, expected: day.expected }, seen: parts.flatMap(p => p.seen) } };
  for (const setup of [day.expected.setup, ...day.ops.flatMap(op => op.changes || []).filter((c: Change) => c.p[0] === 'settings').map((c: any) => ({ [c.p[1]]: 1, change: c }))])
    for (const key of Object.keys(FREE_TEXT)) if (key in setup) { if (setup.change) setup.change.v = FREE_TEXT[key]; else setup[key] = FREE_TEXT[key]; }
  for (const op of day.ops) if (op.label) op.label = op.label.split(':')[0];
  const { value } = anonymize(all, parts.flatMap(p => [p.start, p.state])) as any;
  return { ...day, payload: { ...day.payload, setup: value.payload.setup, state: value.payload.state }, ops: value.payload.day.ops as Op[], expected: value.payload.day.expected };
}
// Free text that can name people (as anonymize() clears it in the start copy).
const FREE_TEXT: Record<string, string> = { tName: 'Replay fixture', tHost: '', tLocation: '', court1Refs: '', court2Refs: '', court3Refs: '', court3Name: '' };
