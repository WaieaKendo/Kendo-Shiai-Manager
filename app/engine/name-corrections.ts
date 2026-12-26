// A player's name or dojo corrected in Registration after the draw (#15, 2.9). Inside a division a name names one player
// (Generate refuses the same name twice), so a correction rewrites it wherever the division's draw, matches, results and the
// courts' Undo lists hold it, and is recorded in state.nameCorrections ({id, division, from, to}, in order, synced with the
// tournament). A save conflict replays the record on the other copies first (rebaseNameCorrections()), so scores made under
// the old name and under the new one meet on the same match. No new identity is saved: a tournament without corrections is
// saved as before, and an older version of the app reads one with them.
// Pure: every function returns new values and never changes its inputs.
import { DIVISION_STRUCTURE_KEYS } from './divisions.ts';
import { matchSyncIdentity } from './integrity.ts';
import { matchCourtKey } from './match-courts.ts';

export interface PersonName { name: string; dojo: string }
export interface NameCorrection { id: string; division: string; from: PersonName; to: PersonName }

type Dict = Record<string, unknown>;
/** The parts of a tournament copy a correction reads and rewrites (the rest is passed through). */
export interface NamedState {
  competitors?: readonly object[] | undefined;
  nameCorrections?: readonly NameCorrection[] | undefined;
  [key: string]: unknown;
}

const isDict = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
const fold = (name: unknown): string => String(name ?? '').trim().toLowerCase();
/** A name's field and the dojo next to it. */
const PAIRS = [['name', 'dojo'], ['white', 'wdojo'], ['red', 'rdojo']] as const;
const HISTORY_KEYS = ['courtActionHistory', 'courtRedoHistory', 'courtUndoLog'] as const;

/** `v` with the player `from` as `to`; the same object when nothing in it changes. `ids` gets the new identity of each match changed. */
function renamed(v: unknown, from: PersonName, to: PersonName, ids?: Map<string, string>): unknown {
  if (Array.isArray(v)) {
    const out = v.map(x => renamed(x, from, to, ids));
    return out.some((x, i) => x !== v[i]) ? out : v;
  }
  if (!isDict(v)) return v;
  const out: Dict = {};
  for (const [k, x] of Object.entries(v)) out[k] = typeof x === 'object' ? renamed(x, from, to, ids) : x;
  for (const [who, dojo] of PAIRS) {
    if (v[who] !== from.name) continue;
    out[who] = to.name;
    if (typeof v[dojo] === 'string' && v[dojo] === from.dojo) out[dojo] = to.dojo;
  }
  if (v.winner === from.name) out.winner = to.name;
  if (!Object.keys(v).some(k => out[k] !== v[k])) return v;
  if (ids && 'white' in v && 'red' in v) {
    for (const idOf of [matchSyncIdentity, matchCourtKey]) { const was = idOf(v), now = idOf(out); if (was && was !== now) ids.set(was, now); }
  }
  return out;
}

/** One patch of the Undo list: the value of a name's field, a dojo next to it, or an object with names, and the identities it keeps. */
function renamedPatch(patch: unknown, from: PersonName, to: PersonName, ids: Map<string, string>, all: readonly unknown[]): unknown {
  if (!isDict(patch) || !Array.isArray(patch.path)) return patch;
  const path = patch.path as unknown[], last = path[path.length - 1], out: Dict = { ...patch };
  const nameOf = PAIRS.find(p => p[1] === last)?.[0];
  const beside = nameOf && all.find(p => isDict(p) && Array.isArray(p.path) && JSON.stringify(p.path) === JSON.stringify([...path.slice(0, -1), nameOf])) as Dict | undefined;
  for (const side of ['before', 'after'] as const) {
    if (!(side in patch)) continue;
    const v = patch[side];
    if (typeof v !== 'string') out[side] = renamed(v, from, to, ids);
    else if (v === from.name && (last === 'winner' || PAIRS.some(p => p[0] === last))) out[side] = to.name;
    else if (beside && beside[side] === from.name && v === from.dojo) out[side] = to.dojo;
  }
  if (typeof patch.matchIdentity === 'string') out.matchIdentity = ids.get(patch.matchIdentity) ?? patch.matchIdentity;
  if (patch.indexRefs) out.indexRefs = renamedIds(patch.indexRefs, ids);
  return out;
}

/** `v` with every string that is a changed match identity replaced. */
function renamedIds(v: unknown, ids: Map<string, string>): unknown {
  if (typeof v === 'string') return ids.get(v) ?? v;
  if (Array.isArray(v)) return v.map(x => renamedIds(x, ids));
  return isDict(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, renamedIds(x, ids)])) : v;
}

/** An Undo, Redo or Undo log entry of any court; its label stays, as devices tell entries apart by it (historyEntryIdentity()). */
function renamedEntry(entry: unknown, divisions: readonly string[], from: PersonName, to: PersonName, ids: Map<string, string>): unknown {
  if (!isDict(entry)) return entry;
  const mine = (d: unknown) => divisions.includes(String(d)), out: Dict = { ...entry };
  if (isDict(entry.matchOps)) {
    // First: a match this entry took out is nowhere else, and its patches name it.
    out.matchOps = Object.fromEntries(Object.entries(entry.matchOps).map(([d, op]) => {
      if (!mine(d) || !isDict(op)) return [d, op];
      const { patches, ...rest } = op, moved = renamed(rest, from, to, ids);
      return [d, renamedIds({ ...moved as Dict, ...(Array.isArray(patches) ? { patches: patches.map(p => renamedPatch(p, from, to, ids, patches)) } : {}) }, ids)];
    }));
  }
  if (Array.isArray(entry.patches)) {
    const all = entry.patches, at = (p: unknown): unknown[] => (isDict(p) && Array.isArray(p.path) ? p.path : []);
    // `matches` is the list of the division the court had on, the one whose `allMatches` the entry changes.
    const shown = all.some(p => at(p)[0] === 'allMatches') && all.every(p => at(p)[0] !== 'allMatches' || mine(at(p)[1]));
    out.patches = all.map(p => (isDict(p) && (at(p)[0] === 'matches' ? shown : mine(at(p)[1])) ? renamedPatch(p, from, to, ids, all)
      // A court's pointer names the match it is on.
      : isDict(p) && p.indexRefs ? { ...p, indexRefs: renamedIds(p.indexRefs, ids) } : p));
  }
  if (Array.isArray(entry.bracketPlayers)) out.bracketPlayers = entry.bracketPlayers.map(p => (isDict(p) && mine(p.div) ? renamed(p, from, to) : p));
  return JSON.stringify(out) === JSON.stringify(entry) ? entry : out;
}

/** The names in a division's draw and matches. */
function drawnNames(st: NamedState, division: string): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (isDict(v)) { for (const [who] of PAIRS) if (typeof v[who] === 'string') out.add(v[who] as string); Object.values(v).forEach(x => { if (typeof x === 'object') walk(x); }); }
  };
  for (const k of DIVISION_STRUCTURE_KEYS) if (isDict(st[k])) walk((st[k] as Dict)[division]);
  return out;
}

/**
 * Whether a correction reaches the division's draw: '' when it does; 'none' when the player is not in it (nothing to do);
 * 'taken' when another player there, or in Registration, already has the new name.
 */
export function correctionError(st: NamedState, c: Pick<NameCorrection, 'division' | 'from' | 'to'>): '' | 'none' | 'taken' {
  const drawn = drawnNames(st, c.division);
  if (!c.from.name || !c.to.name.trim() || !drawn.has(c.from.name)) return 'none';
  if (c.from.name === c.to.name) return '';
  const rows = (st.competitors || []).filter(r => (r as Dict).division === c.division).map(r => (r as Dict).name);
  return [...drawn, ...rows].some(n => n !== c.from.name && fold(n) === fold(c.to.name)) ? 'taken' : '';
}

/**
 * The state parts correction `c` rewrites (assign them over the state): Registration's row, the division's draw and
 * matches, the grand champions the division sends its winner to, and the courts' Undo and Redo lists.
 */
export function correctedState(st: NamedState, c: NameCorrection, record = true): Partial<NamedState> {
  const { division, from, to } = c, out: Partial<NamedState> = {}, ids = new Map<string, string>();
  const grand = (Array.isArray(st.grandChampions) ? st.grandChampions as Dict[] : []).filter(g => Array.isArray(g?.sources) && g.sources.includes(division));
  const divisions = [division, ...grand.map(g => String(g.id))];
  for (const k of DIVISION_STRUCTURE_KEYS) {
    const map = st[k];
    if (!isDict(map)) continue;
    const changed = divisions.filter(d => map[d] !== undefined).map(d => [d, renamed(map[d], from, to, ids)] as const).filter(([d, v]) => v !== map[d]);
    if (changed.length) out[k] = { ...map, ...Object.fromEntries(changed) };
  }
  if (st.competitors) {
    const rows = st.competitors.map(r => ((r as Dict).division === division ? renamed(r, from, to) as object : r));
    if (rows.some((r, i) => r !== st.competitors![i])) out.competitors = rows;
  }
  // The director's decisions name the player as `<name><NUL><dojo>`, or by the name alone (a stand-in's `winner`).
  if (grand.length) {
    // Also inside JSON text: `"name","dojo"` in grandChampionSignature() and placeSignature().
    const forms = ({ name, dojo }: PersonName) => { const key = `${name}\u0000${dojo}`; return [key, JSON.stringify(key).slice(1, -1), JSON.stringify([name, dojo]).slice(1, -1)]; };
    const now = forms(to), signed = (v: unknown): unknown => typeof v === 'string' ? forms(from).reduce((t, was, i) => t.split(was).join(now[i]), v)
      : Array.isArray(v) ? v.map(signed) : isDict(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, signed(x)])) : v;
    out.grandChampions = (st.grandChampions as Dict[]).map(g => (grand.includes(g) ? signed(renamed(g, from, to)) : g));
  }
  for (const k of HISTORY_KEYS) {
    const lists = st[k];
    if (!isDict(lists)) continue;
    const next = Object.fromEntries(Object.entries(lists).map(([court, list]) => {
      if (!Array.isArray(list)) return [court, list];
      const l = list.map(e => renamedEntry(e, divisions, from, to, ids));
      return [court, l.some((e, i) => e !== list[i]) ? l : list];
    }));
    if (Object.keys(lists).some(court => next[court] !== lists[court])) out[k] = next;
  }
  const courts = st.matchCourts;
  if (isDict(courts) && divisions.some(d => isDict(courts[d]) && Object.keys(courts[d] as Dict).some(key => ids.has(key)))) {
    out.matchCourts = Object.fromEntries(Object.entries(courts).map(([d, keys]) => [d, divisions.includes(d) && isDict(keys) ? Object.fromEntries(Object.entries(keys).map(([key, court]) => [ids.get(key) ?? key, court])) : keys]));
  }
  if (record) out.nameCorrections = [...(st.nameCorrections || []), c];
  return out;
}

const apply = <S extends NamedState>(st: S, c: NameCorrection, record = true): S => ({ ...st, ...correctedState(st, c, record) });
const undone = (c: NameCorrection): NameCorrection => ({ ...c, from: c.to, to: c.from });

export interface CorrectionRebase<S extends NamedState> {
  server: S; local: S; base: S | null;
  /** This device's corrections that could not be made on the server copy (it has another name, or another draw). */
  refused: NameCorrection[];
}
/**
 * The three copies of a save conflict with the same names: the other devices' corrections made on this device's copy and the
 * base, this device's on the server copy and the base. The first saved correction of a player stands. Null when no copy has
 * one the others lack.
 */
export function rebaseNameCorrections<S extends NamedState>(serverState: S, localState: S, baseState: S | null | undefined): CorrectionRebase<S> | null {
  const list = (st: NamedState | null | undefined): readonly NameCorrection[] => (Array.isArray(st?.nameCorrections) ? st!.nameCorrections : []);
  const has = (st: NamedState | null | undefined, c: NameCorrection) => list(st).some(x => x.id === c.id);
  const mine = list(localState).filter(c => !has(serverState, c)), theirs = list(serverState).filter(c => !has(localState, c));
  if (!mine.length && !theirs.length && (!baseState || list(serverState).every(c => has(baseState, c)))) return null;
  let server = serverState, local = localState, base = baseState || null;
  // This device's are taken back, then every copy gets the server's list and after it the ones of this device that still apply.
  [...mine].reverse().forEach(c => { local = apply(local, undone(c), false); if (base && has(base, c)) base = apply(base, undone(c), false); });
  theirs.forEach(c => { local = apply(local, c, false); });
  if (base) list(serverState).filter(c => !has(baseState, c)).forEach(c => { base = apply(base!, c, false); });
  const kept: NameCorrection[] = [], refused: NameCorrection[] = [];
  // One the base has and the server does not was taken back there (Undo Regenerate, an earlier copy loaded): it stays so.
  for (const c of mine.filter(x => !has(baseState, x))) {
    // (A player only this device's draw has: the correction is in that draw, which is merged by its own rules.)
    const drawn = drawnNames(server, c.division);
    if (c.from.name !== c.to.name && !drawn.has(c.from.name) && drawn.has(c.to.name)) continue; // the other device made the same one
    const there = correctionError(server, c), row = (server.competitors || []).some(r => (r as Dict).division === c.division && (r as Dict).name === c.from.name);
    if (there === 'taken' || (there === 'none' && !row)) { refused.push(c); continue; }
    kept.push(c); server = apply(server, c, false); local = apply(local, c, false); if (base) base = apply(base, c, false);
  }
  const nameCorrections = [...list(serverState), ...kept];
  const named = <T extends NamedState>(st: T): T => (nameCorrections.length || st.nameCorrections ? { ...st, nameCorrections } : st);
  return { server: named(server), local: named(local), base: base && named(base), refused };
}

/** The identities match `m` had before its players' names were corrected, latest first: what a device kept under one (its match clock). */
export function earlierIdentities(m: object | null | undefined, corrections: readonly NameCorrection[] | null | undefined, division: string): string[] {
  const out: string[] = [];
  let now: unknown = m;
  for (const c of [...(corrections || [])].reverse()) {
    if (c.division !== division) continue;
    const was = renamed(now, c.to, c.from);
    if (was !== now) { out.push(matchSyncIdentity(was)); now = was; }
  }
  return out;
}
