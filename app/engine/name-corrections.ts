// A player's name or dojo corrected in Registration after the draw (#15, 2.9). Inside a division a name names one player
// (Generate refuses the same name twice), so a correction rewrites it wherever the division's draw, matches, results and the
// courts' Undo lists hold it, and is recorded in state.nameCorrections ({id, division, from, to}, in order, synced with the
// tournament). A save conflict replays the record on the other copies first (rebaseNameCorrections()), so scores made under
// the old name and under the new one meet on the same match. No new identity is saved: a tournament without corrections is
// saved as before, and an older version of the app reads one with them.
// A team's name (#345) follows the same rules, marked `team`: its row is in `teams`, a bout names it in teamWhite / teamRed and the
// dojo fields, and a member not named yet is "<team> Senpo".
// Pure: every function returns new values and never changes its inputs.
import { DIVISION_STRUCTURE_KEYS } from './divisions.ts';
import { matchSyncIdentity } from './integrity.ts';
import { matchCourtKey } from './match-courts.ts';

/** `team`: it is a team's name (no dojo). */
export interface PersonName { name: string; dojo: string; team?: true }
export interface NameCorrection { id: string; division: string; from: PersonName; to: PersonName }

type Dict = Record<string, unknown>;
/** The parts of a tournament copy a correction reads and rewrites (the rest is passed through). */
export interface NamedState {
  competitors?: readonly object[] | undefined;
  teams?: readonly object[] | undefined;
  nameCorrections?: readonly NameCorrection[] | undefined;
  [key: string]: unknown;
}

const isDict = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
const fold = (name: unknown): string => String(name ?? '').trim().toLowerCase();
/** A name's field and the dojo next to it. */
const PAIRS = [['name', 'dojo'], ['white', 'wdojo'], ['red', 'rdojo']] as const;
const HISTORY_KEYS = ['courtActionHistory', 'courtRedoHistory', 'courtUndoLog'] as const;

const TEAM_KEYS = ['team', 'name', 'teamWhite', 'teamRed', 'wdojo', 'rdojo', 'winner'];
/** The names made from a team's: a member not named yet, the player of a playoff. */
const TEAM_PLACES = ['Senpo', 'Jiho', 'Chuken', 'Fukusho', 'Taisho', 'Representative'];
/** The sides of a bout the team is on: only there can a name be made from the team's (another team can have a member of that name). */
interface Sides { W: boolean; R: boolean }
const BOTH: Sides = { W: true, R: true };
/** The text `v` of the field `key` with the team `from` as `to`. `bout`: of a match, whose winner is a player; null elsewhere. */
function teamText(v: string, key: unknown, bout: Sides | null, from: PersonName, to: PersonName): string {
  const field = String(key);
  if (v === from.name) return TEAM_KEYS.includes(field) && !(bout && field === 'winner') ? to.name : v;
  const here = bout && (/^(white|lineupW)$/.test(field) ? bout.W : /^(red|lineupR)$/.test(field) ? bout.R : bout.W || bout.R);
  return here && v.startsWith(`${from.name} `) && !TEAM_KEYS.slice(0, 6).includes(field) && TEAM_PLACES.includes(v.slice(from.name.length + 1)) ? `${to.name}${v.slice(from.name.length)}` : v;
}
/** renamed() for a team. */
function teamRenamed(v: unknown, from: PersonName, to: PersonName, ids?: Map<string, string>, key?: unknown, bout: Sides | null = null): unknown {
  if (typeof v === 'string') return teamText(v, key, bout, from, to);
  if (Array.isArray(v)) {
    const out = v.map(x => teamRenamed(x, from, to, ids, key, bout));
    return out.some((x, i) => x !== v[i]) ? out : v;
  }
  if (!isDict(v)) return v;
  const match = 'white' in v && 'red' in v, out: Dict = {};
  const sides = match && ('teamWhite' in v || 'teamRed' in v) ? { W: v.teamWhite === from.name, R: v.teamRed === from.name } : bout;
  for (const [k, x] of Object.entries(v)) out[k] = teamRenamed(x, from, to, ids, k, sides);
  if (!Object.keys(v).some(k => out[k] !== v[k])) return v;
  if (match) noteIds(v, out, ids);
  return out;
}
function noteIds(was: Dict, now: Dict, ids?: Map<string, string>): void {
  if (ids) for (const idOf of [matchSyncIdentity, matchCourtKey]) { const a = idOf(was), b = idOf(now); if (a && a !== b) ids.set(a, b); }
}

/**
 * `v` with the player `from` as `to`; the same object when nothing in it changes. `ids` gets the new identity of each match
 * changed. `exact`: the dojo must be the same too (a grand champion, where another division's winner can have the same name).
 */
function renamed(v: unknown, from: PersonName, to: PersonName, ids?: Map<string, string>, exact = false): unknown {
  if (from.team) return teamRenamed(v, from, to, ids);
  if (Array.isArray(v)) {
    const out = v.map(x => renamed(x, from, to, ids, exact));
    return out.some((x, i) => x !== v[i]) ? out : v;
  }
  if (!isDict(v)) return v;
  const out: Dict = {};
  // A bout of two players with one name: `winner` is the one it is not known of here, so a match of others keeps its result.
  const others = exact && 'white' in v && ![['white', 'wdojo'], ['red', 'rdojo']].some(([who, dojo]) => v[who!] === from.name && (v[dojo!] || '') === from.dojo);
  for (const [k, x] of Object.entries(v)) out[k] = typeof x === 'object' && !others ? renamed(x, from, to, ids, exact) : x;
  if (others) return v;
  for (const [who, dojo] of PAIRS) {
    if (v[who] !== from.name || (exact && typeof v[dojo] === 'string' && v[dojo] !== from.dojo)) continue;
    out[who] = to.name;
    if (typeof v[dojo] === 'string' && v[dojo] === from.dojo) out[dojo] = to.dojo;
  }
  if (v.winner === from.name) out.winner = to.name;
  if (!Object.keys(v).some(k => out[k] !== v[k])) return v;
  if ('white' in v && 'red' in v) noteIds(v, out, ids);
  return out;
}

/** One patch of the Undo list: the value of a name's field, a dojo next to it, or an object with names, and the identities it keeps. */
function renamedPatch(patch: unknown, from: PersonName, to: PersonName, ids: Map<string, string>, all: readonly unknown[], exact: boolean): unknown {
  if (!isDict(patch) || !Array.isArray(patch.path)) return patch;
  const path = patch.path as unknown[], last = path[path.length - 1], out: Dict = { ...patch };
  const nameOf = PAIRS.find(p => p[1] === last)?.[0];
  const beside = nameOf && all.find(p => isDict(p) && Array.isArray(p.path) && JSON.stringify(p.path) === JSON.stringify([...path.slice(0, -1), nameOf])) as Dict | undefined;
  for (const side of ['before', 'after'] as const) {
    if (!(side in patch)) continue;
    const v = patch[side];
    if (from.team) out[side] = teamRenamed(v, from, to, ids, last, path[0] === 'allMatches' || path[0] === 'matches' ? BOTH : null);
    else if (typeof v !== 'string') out[side] = renamed(v, from, to, ids, exact);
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
      const { patches, ...rest } = op, exact = d !== divisions[0], moved = renamed(rest, from, to, ids, exact);
      return [d, renamedIds({ ...moved as Dict, ...(Array.isArray(patches) ? { patches: patches.map(p => renamedPatch(p, from, to, ids, patches, exact)) } : {}) }, ids)];
    }));
  }
  if (Array.isArray(entry.patches)) {
    const all = entry.patches, at = (p: unknown): unknown[] => (isDict(p) && Array.isArray(p.path) ? p.path : []);
    // `matches` is the list of the division the court had on, the one whose `allMatches` the entry changes.
    const shown = all.some(p => at(p)[0] === 'allMatches') && all.every(p => at(p)[0] !== 'allMatches' || mine(at(p)[1]));
    out.patches = all.map(p => (isDict(p) && (at(p)[0] === 'matches' ? shown : mine(at(p)[1])) ? renamedPatch(p, from, to, ids, all, at(p)[0] === 'matches' ? !all.some(x => at(x)[1] === divisions[0]) : at(p)[1] !== divisions[0])
      // A court's pointer names the match it is on.
      : isDict(p) && p.indexRefs ? { ...p, indexRefs: renamedIds(p.indexRefs, ids) } : p));
  }
  // The pairing's lineup as a Lineup, or its Undo or Redo, left it (ksmLineupPairings()).
  if (from.team && Array.isArray(entry.lineup) && Array.isArray(entry.patches) && entry.patches.some(p => isDict(p) && Array.isArray(p.path) && p.path[0] === 'allMatches' && mine(p.path[1])))
    out.lineup = entry.lineup.map(b => (isDict(b) ? { ...teamRenamed(b, from, to, undefined, undefined, BOTH) as Dict, id: ids.get(String(b.id)) ?? b.id } : b));
  if (Array.isArray(entry.bracketPlayers)) out.bracketPlayers = entry.bracketPlayers.map(p => (isDict(p) && mine(p.div) ? renamed(p, from, to, undefined, p.div !== divisions[0]) : p));
  return JSON.stringify(out) === JSON.stringify(entry) ? entry : out;
}

/** The names (of its players, or its teams) in a division's draw and matches. */
function drawnNames(st: NamedState, division: string, team?: boolean): Set<string> {
  const fields = team ? ['team', 'teamWhite', 'teamRed'] : PAIRS.map(([who]) => who as string);
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (isDict(v)) { for (const who of fields) if (typeof v[who] === 'string') out.add(v[who] as string); Object.values(v).forEach(x => { if (typeof x === 'object') walk(x); }); }
  };
  for (const k of DIVISION_STRUCTURE_KEYS) if (isDict(st[k])) walk((st[k] as Dict)[division]);
  return out;
}

/** Registration's rows of players or of teams. */
const rowsOf = (st: NamedState, team?: boolean): readonly Dict[] => ((team ? st.teams : st.competitors) || []) as readonly Dict[];
const rowDivision = (row: Dict, team?: boolean): unknown => (team ? row.teamDivisionId || 'Team Tournament' : row.division);
const rowName = (row: Dict, team?: boolean): unknown => (team ? row.team : row.name);

/** The dojo next to the player's name in a part of the draw. */
function dojoOf(v: unknown, name: string): string | undefined {
  if (!v || typeof v !== 'object') return undefined;
  if (isDict(v)) for (const [who, dojo] of PAIRS) if (v[who] === name && typeof v[dojo] === 'string') return v[dojo] as string;
  for (const x of Object.values(v)) { const d = dojoOf(x, name); if (d !== undefined) return d; }
  return undefined;
}

/**
 * The Registration row of the player drawn in `division` as `who`: the first with that name (one typed later is another
 * person, not in the draw), or the one another device moved to a division since. -1 when there is none.
 */
export function drawnPersonRow(st: NamedState, division: string, who: PersonName): number {
  if (who.team) {
    // Two teams with the name: the drawn one has the id of the draw.
    const rows = rowsOf(st, true), drawn = isDict(st.teamElimTeams) ? st.teamElimTeams[division] : null;
    const ids: unknown[] = (Array.isArray(drawn) ? drawn : []).flatMap(t => (isDict(t) && t.team === who.name && t.id ? [t.id] : []));
    const named = rows.flatMap((r, i) => (r.team === who.name ? [{ i, drawn: ids.includes(r.id), here: rowDivision(r, true) === division }] : []));
    return (named.find(x => x.here && x.drawn) || named.find(x => x.here) || named.find(x => x.drawn))?.i ?? -1;
  }
  const rows = (st.competitors || []) as readonly Dict[], here = rows.findIndex(r => r.division === division && r.name === who.name);
  if (here >= 0) {
    // Two rows with the name: the drawn one has the dojo of the draw.
    const dojo = DIVISION_STRUCTURE_KEYS.map(k => (isDict(st[k]) ? dojoOf((st[k] as Dict)[division], who.name) : undefined)).find(d => d !== undefined);
    const same = rows.findIndex(r => r.division === division && r.name === who.name && (r.dojo || '') === dojo);
    return same >= 0 ? same : here;
  }
  const moved = rows.flatMap((r, i) => (r.name === who.name && (r.dojo || '') === who.dojo && !drawnNames(st, String(r.division)).has(who.name) ? [i] : []));
  return moved.length === 1 ? moved[0]! : -1;
}

/**
 * Whether a correction reaches the division's draw: '' when it does; 'none' when the player is not in it (nothing to do);
 * 'taken' when another player there, or in Registration, already has the new name.
 */
export function correctionError(st: NamedState, c: Pick<NameCorrection, 'division' | 'from' | 'to'>): '' | 'none' | 'taken' {
  const { team } = c.from, drawn = drawnNames(st, c.division, team);
  if (!c.from.name || !c.to.name.trim() || !drawn.has(c.from.name)) return 'none';
  if (c.from.name === c.to.name) return '';
  const rows = rowsOf(st, team).filter(r => rowDivision(r, team) === c.division).map(r => rowName(r, team));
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
    const changed = divisions.filter(d => map[d] !== undefined).map(d => [d, renamed(map[d], from, to, ids, d !== division)] as const).filter(([d, v]) => v !== map[d]);
    if (changed.length) out[k] = { ...map, ...Object.fromEntries(changed) };
  }
  const rows = from.team ? 'teams' : 'competitors', list = st[rows];
  if (list) {
    const at = drawnPersonRow(st, division, from);
    if (at >= 0) out[rows] = list.map((r, i) => (i !== at ? r : from.team ? { ...r, team: to.name } : renamed(r, from, to) as object)) as object[];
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

const apply = <S extends NamedState>(st: S, c: NameCorrection): S => ({ ...st, ...correctedState(st, c, false) });

/** A player over a list of corrections: who they were before it (`orig`) and are after it. */
interface Traced { division: string; orig: PersonName; now: PersonName; id: string }
function traced(list: readonly NameCorrection[]): Traced[] {
  const people: Traced[] = [];
  for (const c of list) {
    const p = people.find(x => x.division === c.division && x.now.name === c.from.name);
    if (p) { p.now = c.to; p.id = c.id; continue; }
    // (The same first name again is somebody drawn later under it: no other copy knows them.)
    if (!people.some(x => x.division === c.division && x.orig.name === c.from.name)) people.push({ division: c.division, orig: c.from, now: c.to, id: c.id });
  }
  return people;
}
/** Makes all of `changes` at once, as corrections one after the other: a name still in use waits, and in a swap one goes over a stand-in. */
function inOrder(changes: readonly NameCorrection[]): NameCorrection[] {
  const left = changes.filter(c => c.from.name !== c.to.name || c.from.dojo !== c.to.dojo).map(c => ({ ...c })), out: NameCorrection[] = [];
  while (left.length) {
    const free = left.findIndex(c => !left.some(o => o !== c && o.division === c.division && fold(o.from.name) === fold(c.to.name)));
    if (free >= 0) { out.push(...left.splice(free, 1)); continue; }
    const c = left[0]!, over = { ...c.from, name: `${c.from.name} \u2026${c.id}` };
    out.push({ ...c, id: `${c.id}~`, to: over });
    c.from = over;
  }
  return out;
}

export interface CorrectionRebase<S extends NamedState> {
  server: S; local: S; base: S | null;
  /** What this device had corrected and the server copy has otherwise (another device was first, or has the name in use). */
  refused: { division: string; field: 'name' | 'dojo'; from: string; to: string }[];
}
/**
 * The three copies of a save conflict with the same names. Each player is followed through the corrections made on each copy
 * since the last one all know, so it is the player who is matched, never whoever has the name now. Name and dojo are merged
 * apart: what only this device changed goes on every copy, otherwise the server's stands. Null when there is nothing to do.
 */
export function rebaseNameCorrections<S extends NamedState>(serverState: S, localState: S, baseState: S | null | undefined): CorrectionRebase<S> | null {
  const list = (st: NamedState | null | undefined): readonly NameCorrection[] => (Array.isArray(st?.nameCorrections) ? st!.nameCorrections : []);
  const [onS, onL] = [list(serverState), list(localState)];
  let known = 0;
  while (onS[known] && onS[known]!.id === onL[known]?.id) known++;
  // What both know the base may lack (it was saved, but the answer was lost): made on it first.
  const had = list(baseState).length;
  if (baseState && had < known) baseState = { ...onS.slice(had, known).reduce(apply, baseState), nameCorrections: onS.slice(0, known) };
  else if (onS.length === known && onL.length === known && (!baseState || had === known)) return null;
  const [theirs, mine, old] = [onS, onL, list(baseState)].map(l => traced(l.slice(known)));
  const keys: Traced[] = [];
  for (const t of [...theirs!, ...mine!, ...(old || [])]) if (!keys.some(k => k.division === t.division && k.orig.name === t.orig.name)) keys.push(t);
  const people = keys.map(({ division, orig, id }) => {
    const find = (l: Traced[] | undefined) => l?.find(t => t.division === division && t.orig.name === orig.name);
    const m = find(mine), server = find(theirs)?.now || orig, local = m?.now || orig, base = find(old)?.now || orig;
    const own = (k: 'name' | 'dojo') => local[k] !== base[k] && server[k] === base[k];
    return { division, id: m?.id || id, server, local, base, now: { ...orig, name: own('name') ? local.name : server.name, dojo: own('dojo') ? local.dojo : server.dojo } };
  });
  // Two players cannot end with one name: this device's correction gives way, and then one that took the name it goes back to.
  const inUse = (p: typeof people[number]) => [...drawnNames(serverState, p.division, p.now.team), ...rowsOf(serverState, p.now.team).flatMap(c => (rowDivision(c, p.now.team) === p.division ? [String(rowName(c, p.now.team) || '')] : []))].some(n => fold(n) === fold(p.now.name) && !people.some(o => o.division === p.division && o.server.name === n))
    || people.some(o => o !== p && o.division === p.division && fold(o.now.name) === fold(p.now.name));
  for (let clash; (clash = people.find(p => p.now.name !== p.server.name && inUse(p)));) clash.now = { ...clash.now, name: clash.server.name };
  const changes = (of: 'server' | 'local' | 'base') => inOrder(people.map(p => ({ id: p.id, division: p.division, from: p[of], to: p.now })));
  const onServer = changes('server').map(c => ({ ...c, id: `${c.id}+` }));
  const nameCorrections = [...list(serverState), ...onServer];
  const named = <T extends NamedState>(st: T, cs: readonly NameCorrection[]): T => {
    const out = cs.reduce(apply, st);
    return nameCorrections.length || st.nameCorrections ? { ...out, nameCorrections } : out;
  };
  const refused = people.flatMap(p => (['name', 'dojo'] as const).filter(k => p.local[k] !== p.base[k] && p.local[k] !== p.now[k])
    .map(field => ({ division: p.division, field, from: field === 'name' ? p.base.name : p.now.name, to: p.local[field] })));
  return { server: named(serverState, onServer), local: named(localState, changes('local')), base: baseState ? named(baseState, changes('base')) : null, refused };
}

/** The identities match `m` had before its players' names were corrected, latest first: what a device kept under one (its match clock). */
export function earlierIdentities(m: object | null | undefined, corrections: readonly NameCorrection[] | null | undefined, divisions: readonly string[]): string[] {
  const out: string[] = [];
  let now: unknown = m;
  for (const c of [...(corrections || [])].reverse()) {
    if (!divisions.includes(c.division)) continue;
    const was = renamed(now, c.to, c.from);
    if (was !== now) { out.push(matchSyncIdentity(was)); now = was; }
  }
  return out;
}
