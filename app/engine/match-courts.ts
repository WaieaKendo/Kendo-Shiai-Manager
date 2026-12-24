// A court per match (#13): state.matchCourts, the matches moved to another court than their draw gave them.
//   matchCourts[division][key] = 'A' | 'B'
// Absent until the first move. `key` names what moves as one: a bracket node's bout, a whole team pairing (its later
// bouts, playoff and kachinuki continuations too), a pool bout. It is built from the match's place in the draw, never from
// its names where a place identifies it: a substitution or a feeder's result must not lose the move.
// An entry wins over the node's court and the division's court mode; moving back writes the other letter. The court is
// also on the match itself (`court`), which is what most of the app reads; the bracket syncs write that field again from
// the draw, so they ask here first. Pure: nothing here changes its inputs.
import { singleElimCourtFor } from './single-elim.ts';
import { championshipCourtFor } from './championship.ts';

export type MatchCourt = 'A' | 'B';
/** `state.matchCourts` as saved. It is read as `unknown` everywhere: a file or another version may hold anything. */
export type MatchCourts = Record<string, Record<string, MatchCourt>>;
export type BracketKind = 'elim' | 'champ' | 'team';

type KeyedMatch = {
  type?: unknown; pool?: unknown; white?: unknown; red?: unknown; championship?: unknown; tiebreak?: unknown;
  teamNodeId?: unknown; teamPair?: unknown; elimNodeId?: unknown; champNodeId?: unknown;
  whitePoolSlot?: unknown; redPoolSlot?: unknown; tiebreakSeries?: unknown; tiebreakIndex?: unknown;
};

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isCourt = (v: unknown): v is MatchCourt => v === 'A' || v === 'B';

/** The key of what moves with this match; '' when its place cannot be told (it cannot be moved). */
export function matchCourtKey(m: object | null | undefined): string {
  if (!m) return '';
  const x = m as KeyedMatch;
  if (x.teamNodeId) return `team:${x.teamNodeId}`;
  if (x.teamPair) return `pair:${x.teamPair}`;
  if (x.elimNodeId) return `elim:${x.elimNodeId}`;
  if (x.champNodeId) return `champ:${x.champNodeId}`;
  if (!x.pool || x.championship) return '';
  const names = `${x.white || ''}|${x.red || ''}`;
  // An exhibition match has no place in a draw: its names are all there is.
  if (x.type === 'exhibition') return names === '|' ? '' : `show:${names}`;
  if (x.tiebreak) return `tiebreak:${x.pool}:${x.tiebreakSeries ?? 1}:${x.tiebreakIndex ?? names}`;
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

/** Whether a match of `division` was moved to `court` (the division is then listed there too). */
export function divisionMovedTo(matchCourts: unknown, division: string, court: string): boolean {
  if (!isRecord(matchCourts) || !Object.hasOwn(matchCourts, division)) return false;
  const entries = matchCourts[division];
  return isRecord(entries) && isCourt(court) && Object.values(entries).includes(court);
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
    const court = movedCourt(matchCourts, division, matchCourtKey(x));
    if (court && court !== x.court) updates.push({ index, set: { court } });
  });
  return updates;
}

/**
 * Whether moves put a division's unfinished matches on both courts. A one-court single elimination then needs the split
 * presentation (each court's own queue): its bracket alone does not say which bouts are whose.
 */
export function splitByMoves(matchCourts: unknown, division: string, matches: readonly (object | null | undefined)[] | null | undefined): boolean {
  if (!divisionMovedTo(matchCourts, division, 'A') && !divisionMovedTo(matchCourts, division, 'B')) return false;
  const courts = new Set((matches || []).filter(m => m && !(m as { done?: unknown }).done).map(m => (m as { court?: unknown }).court));
  return courts.has('A') && courts.has('B');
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

type MergeState = {
  matchCourts?: unknown; divisionCourts?: Record<string, unknown> | null; allMatches?: Record<string, readonly (KeyedMatch & { court?: unknown; done?: unknown })[]> | null;
  pools?: unknown; singleElimComps?: unknown; teamElimTeams?: unknown; brackets?: unknown;
  singleElimNodes?: unknown; championshipNodes?: unknown; teamBracketNodes?: unknown;
};
type Placed = { name?: unknown; dojo?: unknown; team?: unknown; poolSlot?: unknown } | null | undefined;
const divisionList = <V>(map: unknown, division: string): V[] => {
  const list = isRecord(map) && Object.hasOwn(map, division) ? map[division] : null;
  return Array.isArray(list) ? list as V[] : [];
};
const NODE_KEYS = ['singleElimNodes', 'championshipNodes', 'teamBracketNodes'] as const;

/** Where each entrant of a division was drawn: its bracket place, or its pool and slot. */
function drawnPlaces(st: MergeState, division: string): Map<string, string> {
  const places = new Map<string, string>();
  const put = (who: Placed, place: string) => { if (who) places.set(`${who.team === true ? '' : who.team || ''}|${who.name || ''}|${who.dojo || ''}`, place); };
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
  const ids = (st: MergeState) => NODE_KEYS.map(k => divisionList<{ id?: unknown }>(st[k], division).map(n => n?.id));
  if (!theirs && !ids(now).flat().some(id => id && key.endsWith(`:${id}`))) return true;
  if (JSON.stringify(ids(mine)) !== JSON.stringify(ids(now))) return true;
  if (JSON.stringify(divisionList(mine.brackets, division)) !== JSON.stringify(divisionList(now.brackets, division))) return true;
  const here = drawnPlaces(mine, division);
  return [...drawnPlaces(now, division)].some(([who, place]) => here.has(who) && here.get(who) !== place);
}

/**
 * A save conflict's `matchCourts` (#13): this device's moves since `base` put on the server's, entry by entry.
 * Two devices moving different matches keep both. The server's entry is kept (`conflict`: the director is told) when both
 * moved the same match, when the server's copy has the match started, finished or held by another device (`held`), and
 * when its draw has another match on that place (drawnElsewhere()). `rebased` is the server's state with this device's
 * court actions and draws already on it; a division in `own` holds this device's draw, so its entries are this device's.
 * An entry this device cleared goes only with what cleared it: its draw (`own`) or its Setup court choice, when that was kept.
 * `courts`: the courts to write on `rebased`'s matches, so that they agree with the merged map.
 */
export function mergeMatchCourts({ server, local, base, rebased, own, held }: { server: MergeState; local: MergeState; base: MergeState; rebased: MergeState; own: readonly string[]; held: (m: any) => boolean }): { matchCourts: MatchCourts | undefined; conflict: boolean; courts: { division: string; index: number; court: string }[] } {
  const theirs = sanitizedMatchCourts(server.matchCourts), mine = sanitizedMatchCourts(local.matchCourts) || {}, before = sanitizedMatchCourts(base.matchCourts) || {};
  const out: MatchCourts = {}, courts: { division: string; index: number; court: string }[] = [];
  let conflict = false;
  for (const division of new Set([...Object.keys(theirs || {}), ...Object.keys(mine), ...Object.keys(before)])) {
    const matches = divisionList<KeyedMatch & { court?: unknown; done?: unknown }>(rebased.allMatches, division);
    if (own.includes(division)) { if (mine[division]) out[division] = mine[division]; continue; }
    const s = theirs?.[division] || {}, l = mine[division] || {}, b = before[division] || {}, entries: Record<string, MatchCourt> = {};
    const onServer = divisionList<KeyedMatch & { court?: unknown }>(server.allMatches, division);
    const setup = local.divisionCourts?.[division];
    const cleared = setup !== base.divisionCourts?.[division] && setup === rebased.divisionCourts?.[division];
    for (const key of new Set([...Object.keys(s), ...Object.keys(l), ...Object.keys(b)])) {
      const is = (m: KeyedMatch) => matchCourtKey(m) === key;
      let entry = s[key], ours = false;
      if (l[key] !== b[key] && l[key] !== s[key]) {
        if (!l[key]) ours = cleared;
        else if (s[key] !== b[key] || onServer.some(m => is(m) && (matchStarted(m) || held(m))) || drawnElsewhere(local, rebased, division, key)) conflict = true;
        else ours = true;
        if (ours) entry = l[key];
      }
      if (entry) entries[key] = entry;
      // Without an entry the match goes back to the court its copy without the move has.
      const court = entry || (ours ? divisionList<KeyedMatch & { court?: unknown; done?: unknown }>(local.allMatches, division).find(m => is(m) && !m.done) : onServer.find(is))?.court;
      matches.forEach((m, index) => {
        // Finished here after the move (nobody started it on the server's copy): it was played on the moved court.
        if (is(m) && court && m.court !== court && (!m.done || (ours && entry))) courts.push({ division, index, court: String(court) });
      });
    }
    if (Object.keys(entries).length) out[division] = entries;
  }
  return { matchCourts: theirs || Object.keys(out).length ? out : undefined, conflict, courts };
}
