// Grand champion (#86): the winners of chosen individual divisions meet for a Grand Champion
// award. A row (state.grandChampions[]) names its source divisions, its format, court and award;
// its draw is a division of its own (key: the row's id, `gc:<hex>`), which the courts, Results, TV
// and print show like any other. It is drawn as soon as the tournament is generated (#210): one place per source in the
// sources' order, `winnerOf` its division, filled when that division is decided. A bracket's places are its entrants, a pool
// of winners' its players; what follows holds for both unless it says which.
//
// The draw is derived, never edited by hand: it is the generated division of the entrants the
// sources give right now (generateDivision with those entrants as its competitors), so every device
// that saves computes the same draw, and a save conflict needs no special merge for it (the app
// recomputes it after every load, live update and rebase; grandChampionPlan() says what to do).
// The director's decisions are fields of the row, merged like any Setup record:
//   * standIns: a source winner who withdraws is replaced by that division's runner-up, or loses
//     by Fusen-sho; keyed by the source, valid only while that person is still its winner;
//   * keep / rebuild: a source corrected after the grand champion started is either kept as played
//     or drawn again; the decision names the entrants it was made for (a signature), so a later
//     correction asks again;
//   * decisions (#210): the same for a draw with places, one per source: keep the player who has started, or
//     replace them (only that player's bouts, and the later ones that depended on them, are played again; in a pool its tiebreaks).
// Sources are individual division names for 4.0.0 (team divisions, `state.teamDivisions[].id`,
// are refused by grandChampionSetupError() until a team grand champion exists).
// Pure: every function returns new values and never changes its inputs.
import { type CourtId } from './courts.ts';

export const GRAND_CHAMPION_PREFIX = 'gc:';
export const GRAND_CHAMPION_FORMATS = ['Single Elimination', 'Round Robin'] as const;
export type GrandChampionFormat = typeof GRAND_CHAMPION_FORMATS[number];
export type GrandChampionAwardMode = 'top1' | 'top2';
/** A pool of winners holds 3–5 (one pool, no championship bracket: the standings decide). */
export const GRAND_CHAMPION_POOL_MIN = 3;
export const GRAND_CHAMPION_POOL_MAX = 5;

export interface GrandChampionStandIn {
  /** The source winner this decision is for; ignored once the source has another winner. */
  winner: string;
  /** runner-up: the source's runner-up plays instead; fusen-sho: the winner's bouts are lost by Fusen-sho. */
  kind: 'runner-up' | 'fusen-sho';
}

/** The director's answer for one source of a draw with places, corrected after its player started (#210). */
export interface GrandChampionDecision {
  kind: 'keep' | 'replace';
  /** Who had the place and who the source gives now (placeSignature()): another correction asks again. */
  signature: string;
}

export interface GrandChampion {
  id: string;
  name: string;
  /** Source division keys, in order (individual division names). */
  sources: string[];
  format: GrandChampionFormat;
  /** 'split' (#208): half of the bracket on each court; grandChampionCourt() says where it is really played. */
  court: CourtId | 'split';
  /** The Final's court when split (none: Court A). */
  finalCourt?: CourtId;
  awardMode: GrandChampionAwardMode;
  order: number;
  standIns?: Record<string, GrandChampionStandIn>;
  /** The decision's signature (the sources' entrants and the started draw) the director kept it for. */
  keep?: string;
  /** The decision's signature the director had the started draw made again (or cleared) for. */
  rebuild?: string;
  /** By source: see GrandChampionDecision. */
  decisions?: Record<string, GrandChampionDecision>;
}

export interface Entrant { name: string; dojo: string }
export interface SourceResult {
  /** The division's result is final (divisionComplete()). */
  complete: boolean;
  winner?: Entrant | null | undefined;
  runnerUp?: Entrant | null | undefined;
}
export interface GrandChampionEntrant extends Entrant {
  source: string;
  via: 'winner' | 'runner-up' | 'fusen-sho';
  /** A runner-up standing in: the winner they replace. */
  replaces?: Entrant;
}
export interface GrandChampionEntrants {
  /** One per source, in source order; null while that source is not decided. */
  entrants: (GrandChampionEntrant | null)[];
  /** Sources not complete yet. */
  waiting: string[];
  /** Sources whose entrant also comes from an earlier source (the same person won both): a stand-in is needed. */
  duplicates: string[];
  /** Sources whose runner-up was chosen to stand in but the division has none (choose again). */
  unavailable: string[];
  /** Every source decided, no duplicates, no unavailable stand-in: the draw can be made. */
  ready: boolean;
}

export const isGrandChampionId = (id: unknown): boolean => typeof id === 'string' && id.startsWith(GRAND_CHAMPION_PREFIX);
const key = (e: Entrant) => `${e.name}\u0000${e.dojo || ''}`;

/**
 * Who plays for each source now: its winner, or the director's stand-in for that winner. `started`: the player on each
 * place whose bouts have started (startedPlaces()); a person who won two divisions keeps that place, whichever comes first.
 */
export function grandChampionEntrants(gc: Pick<GrandChampion, 'sources' | 'standIns'>, results: Readonly<Record<string, SourceResult | undefined>>, started: Readonly<Record<string, Entrant>> = {}): GrandChampionEntrants {
  const waiting: string[] = [], duplicates: string[] = [], unavailable: string[] = [], seen = new Set<string>(Object.values(started).map(key));
  const entrants = gc.sources.map((source): GrandChampionEntrant | null => {
    const r = results[source];
    if (!r?.complete || !r.winner?.name) { waiting.push(source); return null; }
    const standIn = gc.standIns?.[source];
    let e: GrandChampionEntrant = { source, via: 'winner', name: r.winner.name, dojo: r.winner.dojo || '' };
    if (standIn && standIn.winner === r.winner.name) {
      if (standIn.kind === 'runner-up') {
        // Never the withdrawn winner by default: without a runner-up the director chooses again.
        if (!r.runnerUp?.name) { unavailable.push(source); return null; }
        e = { source, via: 'runner-up', name: r.runnerUp.name, dojo: r.runnerUp.dojo || '', replaces: { name: e.name, dojo: e.dojo } };
      } else if (standIn.kind === 'fusen-sho') e = { ...e, via: 'fusen-sho' };
    }
    if (Object.hasOwn(started, source)) return e;
    if (seen.has(key(e))) duplicates.push(source); else seen.add(key(e));
    return e;
  });
  return { entrants, waiting, duplicates, unavailable, ready: !waiting.length && !duplicates.length && !unavailable.length };
}

/** A stable text for the entrants (who, from which source, and how), for the director's decisions. */
export function grandChampionSignature(entrants: readonly (GrandChampionEntrant | null)[]): string {
  return JSON.stringify(entrants.map(e => (e ? [e.source, e.name, e.dojo, e.via] : null)));
}

/** The format the draw uses: two entrants always play one match (single elimination, a Final with Encho). */
export function grandChampionFormat(gc: Pick<GrandChampion, 'format' | 'sources'>): GrandChampionFormat {
  return gc.sources.length <= 2 ? 'Single Elimination' : gc.format;
}

/** One entrant per source, in source order: a place whose player is not known yet (undecided, or a second win of the same person) has the name ''. */
export function grandChampionPlaces(now: GrandChampionEntrants, sources: readonly string[]): GrandChampionEntrant[] {
  return sources.map((source, i) => {
    const e = now.entrants[i];
    return e && !now.duplicates.includes(source) ? e : { source, via: 'winner', name: '', dojo: '' };
  });
}

/** The registration rows the draw is generated from (the division's own competitors); an entrant's source is its place's `winnerOf`. */
export function grandChampionCompetitors(gcId: string, entrants: readonly (Entrant & { source?: string })[]): { name: string; dojo: string; division: string; seed: string; status: string; winnerOf?: string }[] {
  return entrants.map(e => ({ name: e.name, dojo: e.dojo || '', division: gcId, seed: '', status: 'Checked', ...(e.source ? { winnerOf: e.source } : {}) }));
}

/** The structure a draw holds (state keys by the row's id). */
export interface GrandChampionStructure {
  matches?: readonly { white?: string; red?: string; wdojo?: string; rdojo?: string; done?: boolean; wp?: readonly unknown[]; rp?: readonly unknown[]; wt?: number | undefined; rt?: number | undefined }[] | null | undefined;
  singleElimComps?: readonly (Entrant & { winnerOf?: string | undefined } | null)[] | null | undefined;
  pools?: readonly { players: readonly (Entrant & { winnerOf?: string | undefined })[] }[] | null | undefined;
}

/** The draw's places in one list: a bracket's entrants (null: a bye), or a pool's players. */
export const structurePlaces = (s: Pick<GrandChampionStructure, 'singleElimComps' | 'pools'>): readonly (Entrant & { winnerOf?: string | undefined } | null)[] =>
  s.singleElimComps?.length ? s.singleElimComps : (s.pools || []).flatMap(p => p.players || []);

/** The format the draw has: a bracket has entrants, a pool only its players. */
const structureFormat = (s: Pick<GrandChampionStructure, 'singleElimComps'>): GrandChampionFormat => (s.singleElimComps?.length ? 'Single Elimination' : 'Round Robin');

/** Who the existing draw was made for (null: no draw). */
export function drawnEntrants(s: GrandChampionStructure): Entrant[] | null {
  if (!s.matches?.length) return null;
  return structurePlaces(s).filter((e): e is Entrant => !!e && !!e.name).map(e => ({ name: e.name, dojo: e.dojo || '' }));
}

/** A bout of the draw has been played or scored. */
export function grandChampionStarted(matches: GrandChampionStructure['matches']): boolean {
  return (matches || []).some(m => m && (m.done || (m.wp?.length || 0) > 0 || (m.rp?.length || 0) > 0 || (m.wt || 0) > 0 || (m.rt || 0) > 0));
}

/**
 * The player on each "Winner of" place who has a started bout, by the place's source: until then a place follows
 * its division, and nobody is asked. (A person is on one place at most: grandChampionEntrants().)
 */
export function startedPlaces(s: GrandChampionStructure): Record<string, Entrant> {
  const played = (s.matches || []).filter(m => m && grandChampionStarted([m]));
  const has = (c: Entrant) => played.some(m => (m.white === c.name && (m.wdojo || '') === (c.dojo || '')) || (m.red === c.name && (m.rdojo || '') === (c.dojo || '')));
  return Object.fromEntries(structurePlaces(s).flatMap(c => (c?.winnerOf && c.name && has(c) ? [[c.winnerOf, { name: c.name, dojo: c.dojo || '' }]] : [])));
}

/** The row a started draw with places was made from: `gc` with the places' divisions, and the draw's format. The same row when it is. */
export function drawnRow(gc: GrandChampion, draw: Pick<GrandChampionStructure, 'singleElimComps' | 'pools'>): GrandChampion {
  const format = structureFormat(draw), sources = structurePlaces(draw).flatMap(c => (c?.winnerOf ? [c.winnerOf] : []));
  const next = JSON.stringify(sources) === JSON.stringify(gc.sources) ? gc : { ...gc, sources };
  return grandChampionFormat(next) === format ? next : { ...next, format };
}

const personKey = (e: Entrant) => JSON.stringify([e.name, e.dojo || '']);
const placeSignature = (from: Entrant, to: Entrant) => `${personKey(from)}>${personKey(to)}`;

/**
 * `gc` without the "replace" decisions whose new player is no longer the one their source gives: such a decision was used, and
 * the same correction made again later must be asked again, never delete that player's results by itself. The same row when none.
 */
export function withoutUsedDecisions(gc: GrandChampion, now: GrandChampionEntrants): GrandChampion {
  const kept = Object.entries(gc.decisions || {}).filter(([source, d]) => {
    const e = now.entrants[gc.sources.indexOf(source)];
    return d.kind !== 'replace' || (!!e && d.signature.endsWith(`>${personKey(e)}`));
  });
  if (kept.length === Object.keys(gc.decisions || {}).length) return gc;
  const { decisions, ...rest } = gc;
  return kept.length ? { ...rest, decisions: Object.fromEntries(kept) } : rest;
}

const sameEntrants = (a: readonly Entrant[], b: readonly Entrant[]) => a.length === b.length && [...a.map(key)].sort().join('\u0001') === [...b.map(key)].sort().join('\u0001');

/**
 * A runner-up standing in for a winner who has played nothing in a started draw: the only
 * difference from the sources, so the draw takes the runner-up in their place (bracket slot or pool
 * slot kept) instead of asking. Returns the swaps, or null when the difference is anything else.
 */
export function grandChampionSubstitutions(now: GrandChampionEntrants, structure: GrandChampionStructure): { from: Entrant; to: Entrant }[] | null {
  const drawn = drawnEntrants(structure);
  if (!drawn || !now.ready) return null;
  const has = (list: readonly Entrant[], e: Entrant) => list.some(d => key(d) === key(e));
  const wanted = now.entrants.filter((e): e is GrandChampionEntrant => !!e);
  const swaps = wanted.filter(e => e.via === 'runner-up' && e.replaces && !has(drawn, e) && has(drawn, e.replaces))
    .map(e => ({ from: e.replaces!, to: { name: e.name, dojo: e.dojo } }));
  if (!swaps.length) return null;
  const after = drawn.map(d => swaps.find(s => key(s.from) === key(d))?.to || d);
  if (!sameEntrants(after, wanted)) return null;
  const played = (structure.matches || []).some(m => m && grandChampionStarted([m]) && swaps.some(s => (m.white === s.from.name && (m.wdojo || '') === s.from.dojo) || (m.red === s.from.name && (m.rdojo || '') === s.from.dojo)));
  return played ? null : swaps;
}

export type GrandChampionAction =
  | { kind: 'none' }
  /** Draw (or draw again) with these entrants. */
  | { kind: 'draw'; entrants: GrandChampionEntrant[] }
  /** Remove the draw: a source is no longer decided (before the start, or the director said so). */
  | { kind: 'clear' }
  /** The draw has started and the sources changed: the director decides (keep, or draw again / clear). */
  | { kind: 'ask'; signature: string; ready: boolean; source?: undefined }
  /** A draw with places: the player of `source` has started and that division now has another winner (keep, or replace). */
  | { kind: 'ask'; source: string; signature: string; from: Entrant; to: Entrant }
  /** The director chose the new winner of `source`: `from`'s bouts, and those that depended on them (a pool's tiebreaks), are played again. */
  | { kind: 'replace'; source: string; from: Entrant };

/** Places of a draw that has started: a different winner of one source is that place's question; the rest follow by themselves. */
function placesPlan(gc: Pick<GrandChampion, 'sources' | 'decisions'>, now: GrandChampionEntrants, structure: GrandChampionStructure): GrandChampionAction {
  const held = startedPlaces(structure);
  let ask: GrandChampionAction | null = null;
  for (const [i, source] of gc.sources.entries()) {
    const from = held[source], e = now.entrants[i];
    if (!from || !e || key(from) === key(e)) continue;
    const signature = placeSignature(from, e), decided = gc.decisions?.[source];
    if (decided?.signature !== signature) ask ||= { kind: 'ask', source, signature, from, to: { name: e.name, dojo: e.dojo } };
    else if (decided.kind === 'replace') return { kind: 'replace', source, from };
  }
  return ask || { kind: 'none' };
}

/**
 * What the draw needs now. Before it starts it always follows the sources (filled when they are
 * all decided, refilled or cleared when one is corrected, a bracket redrawn when they are reordered); once started, a change is the
 * director's decision, remembered by signature (keep: leave it; rebuild: draw again / clear).
 * It is drawn with a place per source (#210), decided or not: once drawn its places fill by themselves
 * (fillWinnerSlots()), other sources, another order or another format draw it again until it starts, and then each source is
 * asked about by itself. A draw made before that (no `winnerOf`) keeps the rules above, and gets places when it is drawn again.
 */
export function grandChampionPlan(gc: Partial<Pick<GrandChampion, 'keep' | 'rebuild' | 'decisions' | 'sources' | 'format'>>, now: GrandChampionEntrants, structure: GrandChampionStructure): GrandChampionAction {
  const drawn = drawnEntrants(structure);
  const wanted = now.entrants.filter((e): e is GrandChampionEntrant => !!e);
  const row = { sources: gc.sources || [], format: gc.format || 'Single Elimination' };
  const places: GrandChampionAction | null = row.sources.length > 1
    ? { kind: 'draw', entrants: grandChampionPlaces(now, row.sources) } : null;
  if (!drawn) return places || (now.ready ? { kind: 'draw', entrants: wanted } : { kind: 'none' });
  const started = grandChampionStarted(structure.matches), drawnPlaces = structurePlaces(structure), sameFormat = structureFormat(structure) === grandChampionFormat(row);
  if (drawnPlaces.some(c => c?.winnerOf)) {
    if (started) return placesPlan({ ...gc, sources: row.sources }, now, structure);
    if (!places) return now.ready ? { kind: 'draw', entrants: wanted } : { kind: 'clear' };
    return sameFormat && JSON.stringify(drawnPlaces.map(c => c?.winnerOf)) === JSON.stringify(row.sources) ? { kind: 'none' } : places;
  }
  // A bracket's slots are the sources' order: before the start, a reorder (or another device's) draws
  // again; once started only who plays counts. The order of a pool without places is its own (made by the old pool draw).
  const sameOrder = !structure.singleElimComps?.length || drawn.map(key).join('\u0001') === wanted.map(key).join('\u0001');
  if (now.ready && sameEntrants(drawn, wanted) && (started || (sameFormat && sameOrder))) return { kind: 'none' };
  const follow: GrandChampionAction = now.ready ? { kind: 'draw', entrants: wanted } : { kind: 'clear' };
  if (!started) return places || follow;
  // The decision names the new entrants and the draw it was made against: it is never reused for
  // another draw (a later change back to the same players asks again).
  const signature = `${grandChampionSignature(now.entrants)}|${JSON.stringify(drawn.map(key).sort())}`;
  if (gc.keep === signature) return { kind: 'none' };
  if (gc.rebuild === signature) return follow;
  return { kind: 'ask', signature, ready: now.ready };
}

/**
 * Bouts lost by Fusen-sho because an entrant withdrew (stand-in kind 'fusen-sho'): every bout of
 * the draw with that entrant on one side, both sides known, and nothing scored yet. Returns the
 * indexes and the winning side; the app records them as the court's Fusen-sho does (F F).
 */
export function grandChampionFusenBouts(matches: GrandChampionStructure['matches'], withdrawn: readonly Entrant[]): { index: number; winner: 'W' | 'R' }[] {
  const out = withdrawn.map(key), gone = new Set(out);
  const side = (name?: string, dojo?: string) => gone.has(`${name || ''}\u0000${dojo || ''}`);
  const bouts: { index: number; winner: 'W' | 'R' }[] = [];
  (matches || []).forEach((m, index) => {
    if (!m || !m.white || !m.red || grandChampionStarted([m])) return;
    const w = side(m.white, m.wdojo), r = side(m.red, m.rdojo);
    if (w !== r) bouts.push({ index, winner: w ? 'R' : 'W' });
  });
  return bouts;
}

/** #208: the fewest divisions a bracket can be split between the courts for: with fewer, no two of its matches can be played at once. */
export const GRAND_CHAMPION_SPLIT_MIN = 4;
type CourtRow = Pick<GrandChampion, 'sources' | 'format' | 'court' | 'finalCourt'>;
/** Whether the row can be played on both courts: a bracket of enough divisions. A pool of winners stays on one court. */
export function grandChampionCanSplit(gc: Pick<GrandChampion, 'sources' | 'format'>): boolean {
  return gc.sources.length >= GRAND_CHAMPION_SPLIT_MIN && gc.format === 'Single Elimination';
}
/** The court of the Final when the row is split. */
export const grandChampionFinalCourt = (gc: Pick<GrandChampion, 'finalCourt'>): CourtId => (gc.finalCourt === 'B' ? 'B' : 'A');
/**
 * The court setting the row is drawn with. The choice to split is kept while the row cannot be split (a division taken out,
 * played as a pool): it is then all on the Final's court, and split again once it can be.
 */
export function grandChampionCourt(gc: CourtRow): CourtId | 'split' {
  return gc.court === 'split' && !grandChampionCanSplit(gc) ? grandChampionFinalCourt(gc) : gc.court;
}

export interface Placement { place: string; name: string; tier: string }
/** The division's placements as awards: 1st is the Grand Champion; 2nd the Runner-up (top2). */
export function grandChampionPlacements(placements: readonly Placement[], awardMode: GrandChampionAwardMode | string | undefined, withdrawn: readonly string[] = []): Placement[] {
  const first = placements.find(p => p.place === '1st'), second = placements.find(p => p.place === '2nd');
  const rows: Placement[] = [];
  if (first) rows.push({ place: 'Grand Champion', name: first.name, tier: 'gold' });
  // A finalist who withdrew (Fusen-sho) gets no Runner-up award.
  if (first && second && awardMode === 'top2' && !withdrawn.includes(second.name)) rows.push({ place: 'Runner-up', name: second.name, tier: 'silver' });
  return rows;
}

/** Names of winners the row has withdrawn by Fusen-sho (for the awards). */
export function grandChampionWithdrawn(gc: Pick<GrandChampion, 'standIns'>): string[] {
  return Object.values(gc.standIns || {}).filter(s => s && s.kind === 'fusen-sho').map(s => s.winner);
}

/** Why the row cannot be drawn as set up (shown in Setup and by the generation check), or null. */
export function grandChampionSetupError(gc: Pick<GrandChampion, 'name' | 'sources' | 'format' | 'court'>, divisions: readonly string[], teamDivisionIds: readonly string[] = []): string | null {
  if (!String(gc.name || '').trim()) return 'Enter a name for the grand champion match.';
  if (gc.sources.some(s => teamDivisionIds.includes(s))) return 'Team divisions cannot be a grand champion source yet.';
  if (gc.sources.length < 2) return 'Choose at least two divisions.';
  if (new Set(gc.sources).size !== gc.sources.length) return 'Each division can be chosen once.';
  const missing = gc.sources.find(s => !divisions.includes(s));
  if (missing !== undefined) return `"${missing}" is not one of the divisions in use.`;
  if (gc.court !== 'A' && gc.court !== 'B' && gc.court !== 'split') return 'Choose Court A, Court B or Split Between Courts.';
  if (grandChampionFormat(gc as GrandChampion) === 'Round Robin' && (gc.sources.length < GRAND_CHAMPION_POOL_MIN || gc.sources.length > GRAND_CHAMPION_POOL_MAX))
    return `A pool of winners holds ${GRAND_CHAMPION_POOL_MIN}–${GRAND_CHAMPION_POOL_MAX} divisions; choose Single elimination for more.`;
  return null;
}

type RecordMerge = <T extends { id?: string }>(server: readonly T[], local: readonly T[], base: readonly T[], label: string, conflicts: string[]) => T[];
const BY_SOURCE = ['standIns', 'decisions'] as const;
const flat = (rows: readonly GrandChampion[]) => rows.map(r => {
  const { standIns, decisions, ...rest } = r, maps = { standIns, decisions };
  return { ...rest, ...Object.fromEntries(BY_SOURCE.flatMap(k => Object.entries(maps[k] || {}).map(([s, v]) => [`${k}:${s}`, v]))) } as Record<string, unknown> & { id: string };
});
const unflat = (rows: readonly (Record<string, unknown> & { id: string })[]): GrandChampion[] => rows.map(r => {
  const out: Record<string, unknown> = {}, maps: Record<string, Record<string, unknown>> = {};
  Object.entries(r).forEach(([k, v]) => {
    const field = BY_SOURCE.find(f => k.startsWith(`${f}:`));
    if (field) (maps[field] ||= {})[k.slice(field.length + 1)] = v; else out[k] = v;
  });
  BY_SOURCE.forEach(f => { if (maps[f]) out[f] = maps[f]; });
  return out as unknown as GrandChampion;
});
/**
 * Rows merge by id, field by field (`merge`: team-divisions.ts' record merge), with each source's
 * stand-in and decision as fields of their own: two devices withdrawing different winners keep both.
 */
export function mergeGrandChampionRecords(merge: RecordMerge, server: readonly GrandChampion[], local: readonly GrandChampion[], base: readonly GrandChampion[], label: string, conflicts: string[]): GrandChampion[] {
  return unflat(merge(flat(server), flat(local), flat(base), label, conflicts));
}

/** A new row (the app gives the id). */
export function newGrandChampion(id: string, order: number, sources: string[] = []): GrandChampion {
  return { id, name: 'Grand Champion', sources, format: 'Single Elimination', court: 'A', awardMode: 'top1', order };
}

/** Load boundary: a list of well-formed rows, in order (older files have none and stay without the key). */
export function migrateGrandChampions<S extends { grandChampions?: unknown }>(state: S): S & { grandChampions?: GrandChampion[] } {
  if (state.grandChampions === undefined) return state as S & { grandChampions?: GrandChampion[] };
  const raw = Array.isArray(state.grandChampions) ? state.grandChampions : [];
  const rows = raw.filter((r): r is GrandChampion => !!r && typeof r === 'object' && isGrandChampionId((r as GrandChampion).id))
    .map(r => ({
      ...r,
      name: String(r.name ?? ''),
      sources: Array.isArray(r.sources) ? r.sources.map(String) : [],
      format: (GRAND_CHAMPION_FORMATS as readonly string[]).includes(r.format) ? r.format : 'Single Elimination',
      court: r.court === 'B' || r.court === 'split' ? r.court : 'A',
      ...(r.finalCourt === undefined ? {} : { finalCourt: r.finalCourt === 'B' ? 'B' : 'A' }),
      awardMode: r.awardMode === 'top2' ? 'top2' : 'top1',
      order: Number.isFinite(r.order) ? r.order : 0,
    } as GrandChampion));
  return { ...state, grandChampions: sortGrandChampions(rows) };
}

export function sortGrandChampions<T extends { order: number; id: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

/** Issue #25: a source division renamed before the draw is renamed in every row (its stand-in and decision too). */
export function renameGrandChampionSources(rows: readonly GrandChampion[], from: string, to: string): GrandChampion[] {
  return rows.map(gc => {
    if (!gc.sources.includes(from)) return gc;
    const out: GrandChampion = { ...gc, sources: gc.sources.map(s => (s === from ? to : s)) };
    const moved = <V>(map: Record<string, V>): Record<string, V> => { const { [from]: was, ...rest } = map; return { ...rest, [to]: was! }; };
    if (gc.standIns && Object.hasOwn(gc.standIns, from)) out.standIns = moved(gc.standIns);
    if (gc.decisions && Object.hasOwn(gc.decisions, from)) out.decisions = moved(gc.decisions);
    return out;
  });
}

/** Display text for a division key: a grand champion row's name, else the key. */
export function grandChampionName(rows: readonly Pick<GrandChampion, 'id' | 'name'>[] | undefined, id: string): string | null {
  return rows?.find(r => r.id === id)?.name ?? null;
}
