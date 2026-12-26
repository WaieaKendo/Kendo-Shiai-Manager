// A court per match (#13): state.matchCourts, the matches moved to another court than their draw gave them.
//   matchCourts[division][key] = 'A' | 'B'
// Absent until the first move. `key` names what moves as one: a bracket node's bout, a whole team pairing (its later
// bouts, playoff and kachinuki continuations too), a pool bout. It is built from the match's place in the draw, never from
// its names where a place identifies it: a substitution or a feeder's result must not lose the move. A tiebreak is the other
// way round: its place in its series says nothing about who plays it, and a tie made again can be between other players, so
// it is its two players (a round robin's daihyosen: its two teams). No edit renames a tiebreak's players; one that did would
// leave the bout on its court but forget the move if the bout were made again.
// `tiebreaks:<pool>` is the one key that names no match: with the rest of a division moved, it is the court of the pool's
// tiebreaks still to be made (movedCourtFor()). A tiebreak's own entry wins over it.
// An entry wins over the node's court and the division's court mode; moving back writes the other letter. The court is
// also on the match itself (`court`), which is what most of the app reads; the bracket syncs write that field again from
// the draw, so they ask here first. Pure: nothing here changes its inputs.
import { CENTER_COURT, COURTS, isCourt, type CourtId } from './courts.ts';
import { drawPlaces, hasWinnerSlots, isPendingPlace, singleElimCourtFor } from './single-elim.ts';
import { championshipCourtFor } from './championship.ts';
import { matchHasSyncIdentity, matchSyncIdentity } from './integrity.ts';
import { individualMatchReady, matchBelongsToCourtInState } from './match-helpers.ts';

export type MatchCourt = CourtId;
/** `state.matchCourts` as saved. It is read as `unknown` everywhere: a file or another version may hold anything. */
export type MatchCourts = Record<string, Record<string, MatchCourt>>;
export type BracketKind = 'elim' | 'champ' | 'team';

type KeyedMatch = {
  type?: unknown; pool?: unknown; white?: unknown; red?: unknown; championship?: unknown; tiebreak?: unknown;
  teamNodeId?: unknown; teamPair?: unknown; elimNodeId?: unknown; champNodeId?: unknown;
  whitePoolSlot?: unknown; redPoolSlot?: unknown; tiebreakSeries?: unknown; roundRobinTiebreak?: unknown;
  wdojo?: unknown; rdojo?: unknown; teamWhite?: unknown; teamRed?: unknown;
};

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** What the keys of one tie's bouts start with (a pool's series, a team round robin's daihyosen series); '' for any other match. */
export function tiebreakSeriesKey(m: object | null | undefined): string {
  const x = m as KeyedMatch | null | undefined;
  if (!x || !x.pool || x.championship || !(x.roundRobinTiebreak || (x.tiebreak && !x.teamPair && !x.teamNodeId && !x.elimNodeId && !x.champNodeId))) return '';
  return `tiebreak:${x.pool}:${x.tiebreakSeries ?? 1}:`;
}

const TIEBREAK_MARKER = 'tiebreaks:';
/** The key of a pool's tiebreaks that are not made yet (moved with the rest of the division). */
export function tiebreakMarkerKey(pool: unknown): string { return `${TIEBREAK_MARKER}${pool}`; }
/** The pool of a tiebreakMarkerKey(), or null for a key that names a match. */
export function tiebreakMarkerPool(key: string): string | null { return key.startsWith(TIEBREAK_MARKER) ? key.slice(TIEBREAK_MARKER.length) : null; }

/** The key of what moves with this match; '' when its place cannot be told (it cannot be moved). */
export function matchCourtKey(m: object | null | undefined): string {
  if (!m) return '';
  const x = m as KeyedMatch, series = tiebreakSeriesKey(x);
  if (series) return series + JSON.stringify((x.roundRobinTiebreak ? [x.teamWhite || '', x.teamRed || ''] : [`${x.white || ''}|${x.wdojo || ''}`, `${x.red || ''}|${x.rdojo || ''}`]).sort());
  if (x.teamNodeId) return `team:${x.teamNodeId}`;
  if (x.teamPair) return `pair:${x.teamPair}`;
  if (x.elimNodeId) return `elim:${x.elimNodeId}`;
  if (x.champNodeId) return `champ:${x.champNodeId}`;
  if (!x.pool || x.championship) return '';
  const names = `${x.white || ''}|${x.red || ''}`;
  // An exhibition match has no place in a draw: its names are all there is.
  if (x.type === 'exhibition') return names === '|' ? '' : `show:${names}`;
  // The two slots, in one order: a No Show rebuilds the pool's bouts in another order and with the sides swapped, but the
  // players left keep their slots. Pool bouts saved before the slots have only their names.
  if (x.whitePoolSlot && x.redPoolSlot) return `pool:${x.pool}:${[String(x.whitePoolSlot), String(x.redPoolSlot)].sort().join('-')}`;
  return `pool:${x.pool}:${names}`;
}

/** The same key from a bracket node, for a bout that does not exist yet. */
export function matchCourtKeyForNode(kind: BracketKind, node: { id?: unknown } | null | undefined): string {
  return node?.id ? `${kind}:${node.id}` : '';
}

/** The court `key` was moved to, or undefined (not moved, or not a court). */
export function movedCourt(matchCourts: unknown, division: string, key: string): MatchCourt | undefined {
  if (!key || !isRecord(matchCourts) || !Object.hasOwn(matchCourts, division)) return undefined;
  const entries = matchCourts[division];
  if (!isRecord(entries) || !Object.hasOwn(entries, key)) return undefined;
  const court = entries[key];
  return isCourt(court) ? court : undefined;
}

/** The court a match was moved to: its own entry, else, for a tiebreak, the one its pool's tiebreaks were moved to. */
export function movedCourtFor(matchCourts: unknown, division: string, m: object | null | undefined): MatchCourt | undefined {
  return movedCourt(matchCourts, division, matchCourtKey(m)) || (tiebreakSeriesKey(m) ? movedCourt(matchCourts, division, tiebreakMarkerKey((m as KeyedMatch).pool)) : undefined);
}

/**
 * Whether a match of `division` was moved to `court` (the division is then listed there too). A pool's entry for tiebreaks
 * still to be made is no match: it counts once `matches` has such a tiebreak there.
 */
export function divisionMovedTo(matchCourts: unknown, division: string, court: string, matches?: readonly (object | null | undefined)[] | null): boolean {
  if (!isRecord(matchCourts) || !Object.hasOwn(matchCourts, division)) return false;
  const entries = matchCourts[division];
  if (!isRecord(entries) || !isCourt(court)) return false;
  return Object.entries(entries).some(([key, to]) => {
    const pool = tiebreakMarkerPool(key);
    return to === court && (pool === null || (matches || []).some(m => tiebreakSeriesKey(m) && String((m as KeyedMatch).pool) === pool && (m as { court?: unknown }).court === court));
  });
}

/**
 * The updates (index into `matches`, fields to set) that put every unfinished match on its moved court. A finished match
 * keeps the court it was played on.
 */
export function applyMatchCourts(matchCourts: unknown, division: string, matches: readonly (object | null | undefined)[] | null | undefined): { index: number; set: { court: MatchCourt } }[] {
  const updates: { index: number; set: { court: MatchCourt } }[] = [];
  if (!isRecord(matchCourts) || !Object.hasOwn(matchCourts, division)) return updates;
  (matches || []).forEach((m, index) => {
    const x = m as { done?: unknown; court?: unknown } | null | undefined;
    if (!x || x.done) return;
    const court = movedCourtFor(matchCourts, division, x);
    if (court && court !== x.court) updates.push({ index, set: { court } });
  });
  return updates;
}

/**
 * Whether moves put a division's unfinished matches on more than one court. A one-court single elimination then needs the split
 * presentation (each court's own queue): its bracket alone does not say which bouts are whose.
 */
export function splitByMoves(matchCourts: unknown, division: string, matches: readonly (object | null | undefined)[] | null | undefined): boolean {
  if (!COURTS.some(c => divisionMovedTo(matchCourts, division, c, matches))) return false;
  const courts = new Set((matches || []).filter(m => m && !(m as { done?: unknown }).done).map(m => (m as { court?: unknown }).court));
  return COURTS.filter(c => courts.has(c)).length > 1;
}

type NodeState = { divisionCourts?: unknown; matchCourts?: unknown; championshipNodes?: unknown };
type CourtNode = { id?: unknown; round?: unknown; slot?: unknown; court?: unknown };

/**
 * The court of a bracket node's bout, the one place that decides it: the moved court, else what the division's court mode
 * gives it (a team node: the court it was drawn on; undefined when it has none).
 * `inRound`: how many championship nodes the round has, when the caller knows it (default: counted).
 */
export function bracketNodeCourt(st: NodeState, division: string, kind: BracketKind, node: CourtNode, inRound?: number): string | undefined {
  const moved = movedCourt(st.matchCourts, division, matchCourtKeyForNode(kind, node));
  if (moved) return moved;
  if (kind === 'team') return node.court as string | undefined;
  const mode = (st.divisionCourts as Record<string, string> | undefined)?.[division] || 'A';
  if (kind === 'elim') return singleElimCourtFor(mode, node as Parameters<typeof singleElimCourtFor>[1]);
  const nodes = (st.championshipNodes as Record<string, CourtNode[]> | undefined)?.[division] || [];
  return championshipCourtFor(mode, String(node.round), Number(node.slot || 0), inRound ?? nodes.filter(n => n.round === node.round).length);
}

/** A loaded `matchCourts` with everything that is not a court left out; undefined when it is no map at all. */
export function sanitizedMatchCourts(matchCourts: unknown): MatchCourts | undefined {
  if (!isRecord(matchCourts)) return undefined;
  const out: MatchCourts = {};
  for (const [division, entries] of Object.entries(matchCourts)) {
    if (!isRecord(entries)) continue;
    const kept = Object.entries(entries).filter((e): e is [string, MatchCourt] => !!e[0] && isCourt(e[1]));
    if (kept.length) out[division] = Object.fromEntries(kept);
  }
  return out;
}

/** Whether a match has started: points, hansoku, a finish. (A device's claim on it is the caller's to judge.) */
export function matchStarted(m: object | null | undefined): boolean {
  const x = m as { done?: unknown; wp?: unknown[]; rp?: unknown[]; wt?: unknown; rt?: unknown } | null | undefined;
  return !!x && (!!x.done || !!x.wp?.length || !!x.rp?.length || !!Number(x.wt) || !!Number(x.rt));
}

/** The pool whose tiebreaks could still be made after this match ('' for a bracket or an exhibition match). */
export function tiebreakPoolOf(m: object | null | undefined): string {
  const x = m as (KeyedMatch & { singleElim?: unknown }) | null | undefined;
  return !x || !x.pool || x.championship || x.singleElim || x.teamNodeId || x.elimNodeId || x.champNodeId || x.type === 'exhibition' ? '' : String(x.pool);
}

type DrawnNode = CourtNode & { winner?: unknown; left?: unknown; right?: unknown };
type RestState = NodeState & {
  allMatches?: Record<string, readonly (KeyedMatch & { division?: unknown; court?: unknown; done?: unknown })[]> | null;
  singleElimNodes?: unknown; teamBracketNodes?: unknown;
};
/** A division's bracket nodes that have a match to play, by key (one side a bye, or a winner already: nothing to play). */
export function openNodes(st: RestState, division: string): Map<string, { kind: BracketKind; node: DrawnNode }> {
  const out = new Map<string, { kind: BracketKind; node: DrawnNode }>();
  for (const [kind, map] of [['elim', st.singleElimNodes], ['champ', st.championshipNodes], ['team', st.teamBracketNodes]] as const) {
    for (const node of divisionList<DrawnNode>(map, division)) {
      if (node && !node.winner && node.left !== null && node.right !== null) out.set(matchCourtKeyForNode(kind, node), { kind, node });
    }
  }
  return out;
}

/**
 * What "the rest of the division" on `court` moves: the keys of everything there that has not started, bracket nodes whose
 * bouts are not made yet too, and the tiebreaks still to come of each pool with a match left there. Never what is on the
 * floor: `current` is that match's index (-1: none), and its whole pairing stays.
 */
export function restOfDivisionKeys(st: RestState, division: string, court: string, current: number): string[] {
  const matches = divisionList<KeyedMatch & { division?: unknown; court?: unknown; done?: unknown }>(st.allMatches, division);
  const nodes = openNodes(st, division), drawn = new Set(['singleElimNodes', 'championshipNodes', 'teamBracketNodes'].flatMap(k => divisionList<CourtNode>(st[k as keyof RestState], division).map(n => String(n?.id))));
  const stays = new Set<string>(['', matchCourtKey(matches[current])]), here = new Set<string>(), made = new Set<string>(), pools = new Set<string>();
  for (const m of matches) {
    const key = matchCourtKey(m), nodeId = m.elimNodeId || m.champNodeId || m.teamNodeId;
    made.add(key);
    // A bracket place nobody plays keeps an empty bout.
    if (matchStarted(m) || (nodeId && drawn.has(String(nodeId)) && !nodes.has(key))) stays.add(key);
    if (m.done || !matchBelongsToCourtInState(st as { divisionCourts?: Record<string, unknown> }, m as Parameters<typeof matchBelongsToCourtInState>[1], court)) continue;
    here.add(key);
    const pool = tiebreakPoolOf(m);
    if (pool) pools.add(tiebreakMarkerKey(pool));
  }
  for (const [key, { kind, node }] of nodes) if (!made.has(key) && bracketNodeCourt(st, division, kind, node) === court) here.add(key);
  return [...[...here].filter(key => !stays.has(key)), ...pools];
}

/** The key of a match's team pairing, whose bouts are played in one go; '' for any other match, which is one bout. */
const pairingKey = (m: KeyedMatch | null | undefined): string => (m?.teamPair || m?.teamNodeId ? matchCourtKey(m) : '');

/** The draws' places by division (drawPlaces()). */
type PlacesState = { singleElimComps?: unknown; pools?: unknown };
/** #210: the draw has "Winner of <division>" places: one filled later can make an earlier match ready while a court is on another. */
const fillsLater = (st: PlacesState, division: string): boolean => hasWinnerSlots(drawPlaces(st, division));

/** Who meets in a match, in one order: its teams (a substitution changes only the fighters), else its players. */
const sidesOf = (m: KeyedMatch & { teamWhite?: unknown; teamRed?: unknown; wdojo?: unknown; rdojo?: unknown }): string =>
  JSON.stringify((m.teamPair || m.teamNodeId ? [m.teamWhite, m.teamRed] : [[m.white, m.wdojo], [m.red, m.rdojo]]).map(x => JSON.stringify(x ?? '')).sort());

/**
 * A court stays on its ready open match, with or without a point, when an earlier one becomes ready, is reopened (#302) or is
 * moved here (#13). `next` is the index of the match `court` would go to in `division` (its first ready one); returned instead
 * is the open match's, while that is ready, still on this court and between the same players or teams: a bracket drawn
 * again reuses the ids. A team pairing is one match: between two of its bouts (`open` is a finished one: Next Match, or a
 * pointer behind the court) the court goes on with the pairing's next ready bout.
 * `open`: the match the court has open, as the callers know it, best first (the shared pointer, a screen). It is
 * found by identity, or by its place in the draw when a No Show made a pool's bouts again. With none of them, and only where
 * `next` is there by a move, or in a draw with "Winner of" places (`singleElimComps`, `pools`, #210), a match or pairing of
 * this court that is half played (left for another division) comes first.
 */
export function keepOpenMatch(st: Pick<RestState, 'allMatches' | 'matchCourts' | 'divisionCourts'> & PlacesState, division: string, court: string, next: number, open: readonly (object | null | undefined)[]): number {
  const list = divisionList<KeyedMatch>(st.allMatches, division);
  const here = (m: KeyedMatch | undefined) => individualMatchReady(m as Parameters<typeof individualMatchReady>[0]) && matchBelongsToCourtInState(st as { divisionCourts?: Record<string, unknown> }, m as Parameters<typeof matchBelongsToCourtInState>[1], court);
  for (const m of open as readonly (KeyedMatch & { division?: unknown } | null | undefined)[]) {
    if (!m || m.division !== division) continue;
    const id = matchSyncIdentity(m), key = m.teamPair ? '' : matchCourtKey(m), sides = sidesOf(m), same = (x: KeyedMatch | undefined) => !!x && here(x) && sidesOf(x) === sides;
    let at = list.findIndex(x => matchHasSyncIdentity(x, id));
    if (at < 0 && key) at = list.findIndex(x => matchCourtKey(x) === key);
    if (same(list[at])) return at;
    const pairing = pairingKey(m), bout = pairing ? list.findIndex(x => pairingKey(x) === pairing && same(x)) : -1;
    if (bout >= 0) return bout;
  }
  if (!movedCourtFor(st.matchCourts, division, list[next]) && !fillsLater(st, division)) return next;
  const begun = new Set(list.filter(matchStarted).map(pairingKey).filter(Boolean));
  const started = list.findIndex(m => here(m) && (matchStarted(m) || begun.has(pairingKey(m))));
  return started < 0 ? next : started;
}

/**
 * The matches of `list` played after the one at `at`: those behind it, and first the ready ones ahead of it (the court
 * stays on its open match, keepOpenMatch(), and plays them next, after the rest of its open team pairing). The caller
 * picks the court's.
 */
export function matchesAfter<M extends object>(list: readonly M[], at: number): M[] {
  const ahead = list.slice(0, Math.max(0, at)).filter(m => individualMatchReady(m as Parameters<typeof individualMatchReady>[0]));
  const behind = list.slice(at + 1), pairing = ahead.length ? pairingKey(list[at] as KeyedMatch) : '';
  const same = (m: M) => !!pairing && pairingKey(m as KeyedMatch) === pairing;
  return [...behind.filter(same), ...ahead.filter(m => !same(m)), ...behind.filter(m => !same(m))];
}

type MergeState = {
  grandChampions?: unknown;
  matchCourts?: unknown; divisionCourts?: Record<string, unknown> | null; allMatches?: Record<string, readonly (KeyedMatch & { court?: unknown; done?: unknown })[]> | null;
  pools?: unknown; singleElimComps?: unknown; teamElimTeams?: unknown; brackets?: unknown;
  singleElimNodes?: unknown; championshipNodes?: unknown; teamBracketNodes?: unknown;
};
type Placed = { name?: unknown; dojo?: unknown; team?: unknown; poolSlot?: unknown; winnerOf?: unknown } | null | undefined;
const divisionList = <V>(map: unknown, division: string): V[] => {
  const list = isRecord(map) && Object.hasOwn(map, division) ? map[division] : null;
  return Array.isArray(list) ? list as V[] : [];
};
const NODE_KEYS = ['singleElimNodes', 'championshipNodes', 'teamBracketNodes'] as const;

/** Where each entrant of a division was drawn: its bracket place, or its pool and slot. A pending place has no entrant to be found by. */
function drawnPlaces(st: MergeState, division: string): Map<string, string> {
  const places = new Map<string, string>();
  const put = (who: Placed, place: string) => { if (who && !isPendingPlace(who)) places.set(`${who.team === true ? '' : who.team || ''}|${who.name || ''}|${who.dojo || ''}`, place); };
  divisionList<Placed>(st.singleElimComps, division).forEach((c, i) => put(c, `bracket ${i}`));
  divisionList<Placed>(st.teamElimTeams, division).forEach((t, i) => put(t, `bracket ${i}`));
  divisionList<{ label?: unknown; players?: Placed[] }>(st.pools, division).forEach(p => {
    (p?.players || []).forEach((x, i) => put(x, `pool ${p.label} ${x?.poolSlot || String.fromCharCode(65 + i)}`));
  });
  return places;
}

/**
 * Whether `key` names another match in `now`'s draw than in `mine`'s, so a move made on `mine` must not be put on `now`.
 * The two copies' draws are compared, not their revisions: a revision also grows by a substitution or a No Show, which fill
 * or empty one place and leave every other match what it was.
 * - a team round robin pairing: it is another match when it is gone or its teams are not the same two (a team's No Show
 *   takes only that team's pairings away);
 * - a pool's tiebreaks still to come: when the pool is gone, or as any other;
 * - any other: when its own place is gone (no such node or bout), the bracket has other nodes or seeds, or an entrant in
 *   both draws stands on another place (drawn again, or a pool edited). An entrant in only one of them does not count.
 * Drawn again with the same result, it is the same match.
 */
function drawnElsewhere(mine: MergeState, now: MergeState, division: string, key: string): boolean {
  const unit = (st: MergeState) => divisionList<KeyedMatch & { teamWhite?: unknown; teamRed?: unknown }>(st.allMatches, division).find(m => matchCourtKey(m) === key);
  const theirs = unit(now);
  if (key.startsWith('pair:')) {
    const teams = (m: ReturnType<typeof unit>) => m && JSON.stringify([m.teamWhite, m.teamRed]);
    return !theirs || teams(unit(mine)) !== teams(theirs);
  }
  const pool = tiebreakMarkerPool(key);
  if (pool !== null && !divisionList<{ label?: unknown }>(now.pools, division).some(p => String(p?.label) === pool) && !divisionList<KeyedMatch>(now.allMatches, division).some(m => tiebreakPoolOf(m) === pool)) return true;
  const ids = (st: MergeState) => NODE_KEYS.map(k => divisionList<{ id?: unknown }>(st[k], division).map(n => n?.id));
  if (pool === null && !theirs && !ids(now).flat().some(id => id && key.endsWith(`:${id}`))) return true;
  if (JSON.stringify(ids(mine)) !== JSON.stringify(ids(now))) return true;
  if (JSON.stringify(divisionList(mine.brackets, division)) !== JSON.stringify(divisionList(now.brackets, division))) return true;
  const here = drawnPlaces(mine, division);
  return [...drawnPlaces(now, division)].some(([who, place]) => here.has(who) && here.get(who) !== place);
}

/** What a grand champion's row fixes its draw by; '' for any other division. */
const grandChampionSetup = (st: MergeState, id: string): string => {
  const row = (Array.isArray(st.grandChampions) ? st.grandChampions : []).find(g => g?.id === id);
  return row ? JSON.stringify([row.sources, row.format, row.court, row.finalCourt]) : '';
};
/** A bout's points, to tell two devices' results apart. */
const scoreOf = (m: any): string => JSON.stringify([m.wp || [], m.rp || [], m.wt || 0, m.rt || 0]);
/**
 * A save conflict's `matchCourts` (#13): this device's moves since `base` put on the server's, entry by entry.
 * Two devices moving different matches keep both. The server's entry is kept (`conflict`: the director is told) when both
 * moved the same match, when the server's copy has the match started, finished or held by another device (`held`), and
 * when its draw has another match on that place (drawnElsewhere()). `rebased` is the server's state with this device's
 * court actions and draws already on it; a division in `own` holds this device's draw, so its entries are this device's.
 * An entry this device cleared goes only with what cleared it: its draw (`own`), its Setup choice (the court, a grand
 * champion's divisions), when that was kept, or another tie played in its place.
 * A tiebreak made on one device while the other moved its pool's tiebreaks (tiebreakMarkerKey()) goes to that court, unless
 * a device is on it.
 * A match being played here is not taken away: when the server moved it meanwhile and this device's work on it is on `rebased`
 * (a score, a finish, a claim `mine`), the whole unit keeps this device's court and entry (`stayed`: the courts, for the
 * notice). When the server's copy was played too, the court goes with the score on `rebased`: the server's for a bout another
 * device holds (resolveRebasePatch()), this device's for one it replaced, also when both finished it.
 * A bout finished only on this device was played on this device's court, whatever the entry then says about the rest.
 * `courts`: the courts to write on `rebased`'s matches, so that they agree with the merged map.
 */
export function mergeMatchCourts({ server, local, base, rebased, own, held, mine: claimedHere }: { server: MergeState; local: MergeState; base: MergeState; rebased: MergeState; own: readonly string[]; held: (m: any) => boolean; mine: (m: any) => boolean }): { matchCourts: MatchCourts | undefined; conflict: boolean; stayed: string[]; courts: { division: string; index: number; court: string }[] } {
  const theirs = sanitizedMatchCourts(server.matchCourts), mine = sanitizedMatchCourts(local.matchCourts) || {}, before = sanitizedMatchCourts(base.matchCourts) || {};
  const out: MatchCourts = {}, courts: { division: string; index: number; court: string }[] = [];
  const stayed = new Set<string>();
  let conflict = false;
  for (const division of new Set([...Object.keys(theirs || {}), ...Object.keys(mine), ...Object.keys(before)])) {
    const matches = divisionList<KeyedMatch & { court?: unknown; done?: unknown }>(rebased.allMatches, division);
    if (own.includes(division)) { if (mine[division]) out[division] = mine[division]; continue; }
    const s = theirs?.[division] || {}, l = mine[division] || {}, b = before[division] || {}, entries: Record<string, MatchCourt> = {};
    const onServer = divisionList<KeyedMatch & { court?: unknown; done?: unknown }>(server.allMatches, division);
    const here = divisionList<KeyedMatch & { court?: unknown; done?: unknown }>(local.allMatches, division);
    const setup = local.divisionCourts?.[division];
    const row = grandChampionSetup(local, division);
    const cleared = (setup !== base.divisionCourts?.[division] && setup === rebased.divisionCourts?.[division])
      || (row !== grandChampionSetup(base, division) && row === grandChampionSetup(rebased, division));
    for (const key of new Set([...Object.keys(s), ...Object.keys(l), ...Object.keys(b)])) {
      const is = (m: KeyedMatch) => matchCourtKey(m) === key;
      const played = (m: KeyedMatch) => is(m) && (matchStarted(m) || claimedHere(m)), courtHere = here.find(is)?.court;
      let entry = s[key], ours = false;
      // Finished on both: this device's result was replayed over the server's (`m` is `rebased`'s bout).
      const replaced = (m: KeyedMatch & { done?: unknown }) => !!m.done && onServer.some(x => x.done && !held(x) && is(x) && matchSyncIdentity(x) === matchSyncIdentity(m) && scoreOf(x) !== scoreOf(m));
      const theirsOnIt = (x: KeyedMatch & { done?: unknown }) => held(x) || (!!x.done && !matches.some(m => is(m) && matchSyncIdentity(m) === matchSyncIdentity(x) && replaced(m)));
      const playedHere = s[key] !== b[key] && s[key] !== l[key] && here.some(played) && matches.some(played)
        && !onServer.some(m => is(m) && theirsOnIt(m)) && !drawnElsewhere(local, rebased, division, key);
      if (playedHere && matches.some(m => is(m) && m.court !== courtHere)) { ours = true; stayed.add(String(courtHere)); entry = l[key]; }
      else if (l[key] !== b[key] && l[key] !== s[key]) {
        if (!l[key]) ours = cleared || (s[key] === b[key] && here.some(m => { const series = tiebreakSeriesKey(m); return !!series && key.startsWith(series); })
          // It stayed here in an earlier save conflict, for it was being played: also in the next one.
          || (here.some(played) && matches.some(played) && !onServer.some(m => is(m) && (theirsOnIt(m) || matchStarted(m)))));
        else if (s[key] !== b[key] || onServer.some(m => is(m) && (m.done ? theirsOnIt(m) : matchStarted(m) || held(m))) || drawnElsewhere(local, rebased, division, key)) conflict = true;
        else ours = true;
        if (ours) entry = l[key];
      }
      if (entry) entries[key] = entry;
      // Without an entry the match goes back to the court its copy without the move has.
      const court = entry || (ours ? here.find(m => is(m) && !m.done)?.court || courtHere : onServer.find(is)?.court);
      matches.forEach((m, index) => {
        if (!is(m)) return;
        const id = m.done ? matchSyncIdentity(m) : '', same = (x: KeyedMatch) => is(x) && matchSyncIdentity(x) === id;
        const finishedHere = m.done ? (replaced(m) || !onServer.some(x => x.done && same(x))) && here.find(x => x.done && same(x)) : null;
        const to = m.done ? finishedHere && finishedHere.court : court;
        if (to && m.court !== to) courts.push({ division, index, court: String(to) });
      });
    }
    matches.forEach((m, index) => {
      if (!tiebreakSeriesKey(m) || matchStarted(m) || held(m) || claimedHere(m)) return;
      const key = matchCourtKey(m), marker = tiebreakMarkerKey(m.pool), to = entries[key] ? undefined : entries[marker];
      // The copy the entry comes from put its own tiebreaks where they belong: only one it has not seen yet moves.
      const seen = to === s[marker] ? onServer : here;
      if (to && m.court !== to && !seen.some(x => matchCourtKey(x) === key)) courts.push({ division, index, court: to });
    });
    if (Object.keys(entries).length) out[division] = entries;
  }
  return { matchCourts: theirs || Object.keys(out).length ? out : undefined, conflict, stayed: [...stayed], courts };
}

/** The Finals of a division's brackets: the key each is moved by, and the court it was drawn on. */
export function finalsOf(st: NodeState & { singleElimNodes?: unknown; teamBracketNodes?: unknown }, division: string): { key: string; drawn: string | undefined }[] {
  const of = (all: unknown, kind: BracketKind) => ((all as Record<string, CourtNode[] | undefined> | null | undefined)?.[division] || []).filter(n => n?.round === 'Final')
    .map(n => ({ key: matchCourtKeyForNode(kind, n), drawn: bracketNodeCourt({ ...st, matchCourts: undefined }, division, kind, n) })).filter(f => f.key);
  return [...of(st.singleElimNodes, 'elim'), ...of(st.championshipNodes, 'champ'), ...of(st.teamBracketNodes, 'team')];
}

/**
 * #119: a division played elsewhere that only has matches moved to the third court, such as its Final. While none of them can
 * start, that court goes on to another division's match (drawLeavesCourtFree()): the Finals are played as they become ready.
 */
export function guestOnCenterCourt(st: NodeState, division: string, court: string): boolean {
  return court === CENTER_COURT && ((st.divisionCourts as Record<string, string> | undefined)?.[division] || 'A') !== court;
}

interface CourtUseState {
  divisions?: readonly string[] | null;
  teamDivisions?: readonly { id: string }[] | null;
  grandChampions?: readonly { id: string; court?: string }[] | null;
  divisionCourts?: Record<string, unknown> | null;
  allMatches?: Record<string, readonly unknown[] | undefined> | null;
  matchCourts?: Record<string, Record<string, string> | undefined> | null;
}
/**
 * #119: the first division with anything on `court`: its own court, a match on it, or a place moved to it; else null.
 * The third court is not switched off while there is one. Finished matches count too: a draw made again, or a match
 * opened again, would otherwise be on a court that no screen shows.
 */
export function courtStillUsedBy(state: CourtUseState, court: string): string | null {
  // It runs inside a save: a list of an odd shape (an old or damaged copy) counts as empty.
  const rows = <T>(v: readonly T[] | null | undefined): readonly T[] => (Array.isArray(v) ? v : []);
  const all = state.allMatches || {}, gcs = rows(state.grandChampions);
  const ids = new Set([...rows(state.divisions), ...rows(state.teamDivisions).map(t => t.id), ...gcs.map(g => g.id), ...Object.keys(all)]);
  for (const id of ids) {
    const own = gcs.find(g => g.id === id)?.court ?? state.divisionCourts?.[id];
    if (own === court || Object.values(state.matchCourts?.[id] || {}).includes(court) || rows(all[id]).some(m => (m as { court?: string } | null)?.court === court)) return id;
  }
  return null;
}
