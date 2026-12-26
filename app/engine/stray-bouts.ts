// One rule for every bracket after a save conflict (#305): a bout this device scored keeps its score only if the merged
// copy's bracket sends the same two players there. Single elimination (also a grand champion's), the championship after
// pools, and team brackets with several bouts in a match. Pure: which scores are looked at, and what happens to one that
// is not kept, is the caller's job (app/modules/sync/refused-scores.ts).
import { championshipLabels, championshipNodeSource, poolSeedResolution, seedNameForLabel, syncChampionshipTemplate } from './championship.ts';
import type { ChampMatchLike, ChampNode } from './championship.ts';
import { isGrandChampionId } from './grand-champion.ts';
import { matchSyncIdentity } from './integrity.ts';
import { kachinukiTransitionState } from './kachinuki.ts';
import { matchStarted } from './match-courts.ts';
import { indivSide, putPlaces } from './single-elim.ts';
import type { PlacedDraw, SingleElimNode } from './single-elim.ts';
import { requiredSeedPlaces, winnerOf } from './standings.ts';
import type { StandingsPool } from './standings.ts';
import { maybeCreateTeamTiebreak, syncTeamBracket, teamNodeSideName, teamPairMatches, teamPairSummary, teamPositionMatches } from './teams.ts';
import type { TeamBracketNode, TeamEntry, TeamMatchLike, TeamPlayoffSource } from './teams.ts';
import type { TournamentSettings } from './settings.ts';

/** The fields of a bracket bout read here. */
export type BracketBout = ChampMatchLike & TeamMatchLike & {
  division?: unknown; elimNodeId?: string | undefined; wt?: unknown; rt?: unknown; wIndex?: number | undefined; rIndex?: number | undefined;
};
/** One copy of a division's bracket: its bouts, nodes, and whoever stands on its places. */
export interface BracketCopy {
  matches: readonly BracketBout[];
  singleElimNodes?: readonly SingleElimNode[] | null | undefined; singleElimComps?: PlacedDraw['singleElimComps'];
  championshipNodes?: readonly ChampNode[] | null | undefined; brackets?: readonly (readonly string[])[] | null | undefined; pools?: PlacedDraw['pools'];
  teamBracketNodes?: readonly TeamBracketNode[] | null | undefined; teamElimTeams?: readonly (TeamEntry | null | undefined)[] | null | undefined;
  teamFormat?: TournamentSettings['teamFormat'] | null | undefined;
}
type Side = 'white' | 'red';

const nodeIdOf = (m: BracketBout): string => m.elimNodeId || m.champNodeId || m.teamNodeId || '';
/** A bout of a bracket (an individual one, the championship after pools, or a team match), not of a pool. */
export const isBracketBout = (m: object | null | undefined): boolean => !!m && !!nodeIdOf(m as BracketBout);
/** Who a bracket sends to a bout: the two players, or the two teams. */
export const boutSides = (m: BracketBout): Record<Side, string> => (m.teamNodeId ? { white: m.teamWhite || '', red: m.teamRed || '' } : { white: m.white || '', red: m.red || '' });
/** The side that won a finished bout: the same on two copies also when a name was corrected on one of them. '' for a draw. */
export const winningSide = (m: BracketBout): Side | '' => { const w = winnerOf(m); return w === m.white ? 'white' : w === m.red ? 'red' : ''; };

/** The championship's seeds ('A1') in this copy; null while the pool is not decided. */
export function seedsOf(b: BracketCopy) {
  const pools = (b.pools || []) as unknown as StandingsPool[], places = requiredSeedPlaces(null, championshipLabels(true, b.brackets as string[][] | null | undefined, pools));
  return (label: string) => seedNameForLabel(label, pool => poolSeedResolution(pools.find(p => p.label === pool), pool, b.matches, places[pool] || 2));
}
/** The team nodes with their winners found again, but for the ones `server` has too: those are not this device's to judge, unless a bout of theirs was undone here. */
function teamNodes(division: string, b: BracketCopy, server: BracketCopy): TeamBracketNode[] {
  const undone = (id: string) => server.matches.some(x => x.teamNodeId === id && x.done && !b.matches.some(m => m.done && matchSyncIdentity(m) === matchSyncIdentity(x)));
  const nodes = (b.teamBracketNodes || []).map(n => ({ ...n, winner: !n.winner || (server.teamBracketNodes?.find(x => x.id === n.id)?.winner === n.winner && !undone(n.id)) ? n.winner : '' }));
  syncTeamBracket(division, nodes, b.matches, b.teamElimTeams || [], b.teamFormat).winners.forEach(({ index, winner }) => { nodes[index]!.winner = winner; });
  return nodes;
}

/** Who the bracket sends to a side of `m`: '' nobody, undefined when it cannot be said (an undecided pool, a draw without its places). */
export function bracketSender(division: string, b: BracketCopy, server: BracketCopy): (m: BracketBout, side: Side) => string | undefined {
  const from = <S>(nodes: readonly { id: string; left: S | null; right: S | null }[], id: string | undefined, side: Side): { source: S | null } | null => {
    const node = nodes.find(n => n.id === id);
    return node ? { source: side === 'white' ? node.right : node.left } : null;
  };
  const drawn = b.singleElimNodes?.length && b.singleElimComps?.length ? putPlaces(b as PlacedDraw, []) : null;
  const seeds = b.championshipNodes?.length ? seedsOf(b) : null, teams = b.teamElimTeams?.length ? b.teamElimTeams : null, team = teams ? teamNodes(division, b, server) : [];
  return (m, side) => {
    if (m.elimNodeId && drawn) { const at = from(drawn.singleElimNodes, m.elimNodeId, side); return at ? indivSide(at.source, drawn.singleElimComps, drawn.singleElimNodes)?.name || '' : undefined; }
    if (m.champNodeId && seeds) {
      const at = from(b.championshipNodes!, m.champNodeId, side), who = at && championshipNodeSource(at.source, seeds, b.matches);
      return at && (who || !at.source?.seed) ? who?.name || '' : undefined;
    }
    if (m.teamNodeId && teams) { const at = from(team, m.teamNodeId, side); return at ? teamNodeSideName(at.source, teams, team) : undefined; }
    return undefined;
  };
}

/** Whether a bout that only exists because of the bouts before it in its team match still follows from them: the next kachinuki bout, a playoff. */
function followsInMatch(m: BracketBout, matches: readonly BracketBout[]): boolean {
  const pair = teamPairMatches(matches, m.teamPair || ''), at = (x: BracketBout) => [x.wIndex || 0, x.rIndex || 0].join();
  const after = pair.filter(x => x.type === 'kachinuki' && x.done).map(kachinukiTransitionState);
  if (m.type === 'kachinuki') return at(m) === '0,0' || after.some(t => !t.whiteExhausted && !t.redExhausted && `${t.wi},${t.ri}` === at(m));
  if (m.type !== 'teamPlayoff') return true;
  if (pair.some(x => x.type === 'kachinuki')) return after.some(t => t.whiteExhausted && t.redExhausted);
  const bouts = teamPositionMatches(matches, m.teamPair || ''), s = teamPairSummary(bouts, m.teamPair || '');
  return bouts.every(x => x.done) && s.wWins === s.rWins && s.wPts === s.rPts;
}

/** The names on `mine`'s places that `now` has corrected: the same place, and neither name anywhere in the other draw. */
function correctedNames(mine: BracketCopy, now: BracketCopy): Map<string, string> {
  const lists = (b: BracketCopy) => [(b.singleElimComps || []).map(c => c?.name || ''), (b.teamElimTeams || []).map(t => t?.team || ''), ...(b.pools || []).map(p => (p.players || []).map(c => c?.name || ''))];
  const was = lists(mine), is = lists(now), old = new Set(was.flat()), current = new Set(is.flat()), out = new Map<string, string>();
  was.forEach((l, i) => l.forEach((name, j) => { const to = is[i]?.[j]; if (name && to && !current.has(name) && !old.has(to)) out.set(name, to); }));
  return out;
}

/**
 * The bouts of `scored` (matchSyncIdentity) whose score cannot stay in `now`, the merged copy with this device's scores on
 * it: the bracket sends others there than the ones `mine`, this device's copy, scored. In the bracket's order; each one is
 * taken as `server` has it for the bouts after it. Where the bracket cannot say who comes (an undecided pool), the players
 * written on the bout count. A corrected name is the same player, except in a grand champion, where a place can get another person.
 */
export function strayBouts(division: string, now: BracketCopy, server: BracketCopy, mine: BracketCopy, scored: readonly string[]): string[] {
  const nodes = [...now.singleElimNodes || [], ...now.championshipNodes || [], ...now.teamBracketNodes || []] as { id: string; left?: { ref?: string | null | undefined } | null; right?: { ref?: string | null | undefined } | null }[];
  const depth = (id: string | null | undefined, seen = 0): number => { const n = seen < nodes.length && nodes.find(x => x.id === id); return n ? 1 + Math.max(depth(n.left?.ref, seen + 1), depth(n.right?.ref, seen + 1)) : 0; };
  const order = (m: BracketBout) => depth(nodeIdOf(m)) * 100 + (m.type === 'teamPlayoff' ? 99 : (m.wIndex || 0) + (m.rIndex || 0));
  const names = isGrandChampionId(division) ? new Map<string, string>() : correctedNames(mine, now), stray: string[] = [];
  let copy = { ...now, matches: [...now.matches] }, sent = bracketSender(division, copy, server);
  const bouts = scored.flatMap(id => { const index = now.matches.findIndex(m => matchSyncIdentity(m) === id), was = mine.matches.find(m => matchSyncIdentity(m) === id); return index >= 0 && was ? [{ id, index, was: boutSides(was) }] : []; });
  bouts.sort((a, b) => order(now.matches[a.index]!) - order(now.matches[b.index]!)).forEach(({ id, index, was }) => {
    const m = copy.matches[index]!, written = boutSides(m);
    const same = (who: string, scored: string) => who === scored || (!!who && names.get(scored) === who);
    const white = sent(m, 'white') ?? written.white, red = sent(m, 'red') ?? written.red;
    // Both came, written the other way round than the draw's sides: the score follows the names on the bout.
    const mirrored = same(white, was.red) && same(red, was.white) && same(written.white, was.white) && same(written.red, was.red);
    if (((same(white, was.white) && same(red, was.red)) || mirrored) && (!m.teamNodeId || followsInMatch(m, copy.matches))) return;
    stray.push(id);
    const theirs = server.matches.find(x => matchSyncIdentity(x) === id) || { ...m, done: false, wp: [], rp: [], completedResult: null };
    copy = { ...copy, matches: copy.matches.map((x, i) => (i === index ? theirs : x)) };
    sent = bracketSender(division, copy, server);
  });
  return stray;
}

/** Whether bout `m` is on the way to bracket bout `later`: a match of an earlier round that feeds it, or of a pool whose places do. */
export function leadsTo(b: BracketCopy, m: BracketBout, later: BracketBout): boolean {
  type Fed = { ref?: string | null | undefined; seed?: string | null | undefined } | null | undefined;
  const nodes = [...b.singleElimNodes || [], ...b.championshipNodes || [], ...b.teamBracketNodes || []] as { id: string; left?: Fed; right?: Fed }[];
  const seen = new Set<string>(), pools = new Set<string>();
  const walk = (id: string) => [nodes.find(n => n.id === id)].forEach(n => [n?.left, n?.right].forEach(s => {
    if (s?.seed) pools.add(s.seed.replace(/\d+$/, ''));
    if (s?.ref && !seen.has(s.ref)) { seen.add(s.ref); walk(s.ref); }
  }));
  walk(nodeIdOf(later));
  return nodeIdOf(m) ? seen.has(nodeIdOf(m)) : pools.has(m.pool || '');
}

/** The sides of a championship's unfinished bouts as its bracket sends them; a seed of an undecided pool stays as it is written. */
export function championshipSides(division: string, b: BracketCopy) {
  const nodes = b.championshipNodes || [], seeds = seedsOf(b);
  const written = (label: string) => {
    const node = nodes.find(n => n.left?.seed === label || n.right?.seed === label), m = b.matches.find(x => x.champNodeId === node?.id), left = node?.left?.seed === label;
    return m ? { name: left ? m.red : m.white, dojo: left ? m.rdojo : m.wdojo } : null;
  };
  return syncChampionshipTemplate(division, nodes, b.matches, label => seeds(label) || written(label)).updates
    .filter(({ index }) => index < b.matches.length).map(({ index, set: { position, bracketSlot, court, ...set } }) => ({ index, set }));
}

/**
 * A team bracket after some of this device's scores were left out: the winners found again, the bouts this device had made for a
 * match that is not (yet) between those teams, or no longer needed, taken out (never one the server has, or a started one), and
 * the bouts that are needed now put in.
 */
export function settledTeamBracket<M extends BracketBout>(division: string, b: BracketCopy & { matches: readonly M[] }, server: BracketCopy, started: (m: M) => boolean = matchStarted): { nodes: TeamBracketNode[]; matches: M[] } {
  const teams = b.teamElimTeams || [], theirs = new Set(server.matches.map(matchSyncIdentity));
  let matches = [...b.matches];
  for (let before = -1; before !== matches.length;) {
    before = matches.length;
    const copy = { ...b, matches }, sent = bracketSender(division, copy, server);
    matches = matches.filter(m => !m.teamNodeId || started(m) || theirs.has(matchSyncIdentity(m))
      || ((['white', 'red'] as const).every(side => (sent(m, side) ?? boutSides(m)[side]) === boutSides(m)[side]) && followsInMatch(m, matches)));
  }
  (b.teamBracketNodes || []).forEach(n => {
    const plan = maybeCreateTeamTiebreak(matches.filter(m => m.teamNodeId === n.id && m.type === 'teamPosition').at(-1) as unknown as TeamPlayoffSource, matches as unknown as TeamPlayoffSource[], b.teamFormat);
    if (plan) matches.splice(matches.indexOf(plan.anchor as unknown as M) + 1, 0, plan.playoff as unknown as M);
  });
  const nodes = teamNodes(division, { ...b, matches }, server);
  return { nodes, matches: [...matches, ...(syncTeamBracket(division, nodes, matches, teams, b.teamFormat).added as unknown as M[])] };
}
