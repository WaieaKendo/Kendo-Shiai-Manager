// Edit a finished result (#13, 1.8): the points of a finished bout are corrected without playing it again. What follows from
// it is settled by the same rules as after Next Match: a pool's tiebreaks, a team match's next kachinuki bout or playoff, the
// later rounds. A bout that has not started simply follows; one that has started stands, so an edit that would take its
// players or the bout itself away is refused and names it. Pure: the caller writes the plan.
import { matchSyncIdentity } from './integrity.ts';
import { maybeCreateKachinukiNext } from './kachinuki.ts';
import type { KachinukiMatchLike } from './kachinuki.ts';
import { bracketSender, isBracketBout, seedsOf, settledTeamBracket, strayBouts } from './stray-bouts.ts';
import type { BracketBout, BracketCopy } from './stray-bouts.ts';
import { initialPoolStandings, matchRequiresWinner, pendingTiebreak, requiredSeedPlaces, tiebreakMatchesForGroup, unresolvedRequiredTiebreakGroup } from './standings.ts';
import type { StandingsPool } from './standings.ts';
import { championshipLabels } from './championship.ts';
import { maybeCreateTeamTiebreak, teamPairMatches, teamRoundRobinTiebreakPlan } from './teams.ts';
import type { TeamEntry, TeamPlayoffSource, TeamRepresentativeType, TeamRoundRobinTiebreakType } from './teams.ts';

export interface EditedScore { wp: string[]; rp: string[]; wt: number; rt: number }
/** A division's copy with what its team round robin needs: the teams, and the places that get an award. */
export type EditCopy = BracketCopy & { teams?: readonly TeamEntry[] | undefined; countedPlaces?: number | undefined };
export interface EditRules {
  /** A bout that is being scored or finished stands (the caller adds another device's claim). */
  started: (m: BracketBout) => boolean;
  /** The court of a pool, for a tiebreak it needs now. */
  poolCourt: (pool: string) => string;
}
type Bout = BracketBout & { tiebreakSeries?: number | undefined; roundRobinTiebreak?: boolean | undefined; origin?: unknown; dynamicType?: unknown };
export type SettledEdit = { ok: true; matches: BracketBout[] } | { ok: false; later: BracketBout };

const MAX_POINTS = 2;
/** Why a corrected score cannot be saved: 'points' (more than two, or two each), 'tie' where a winner is needed; '' when it can. */
export function editedScoreError(m: BracketBout, score: EditedScore): '' | 'points' | 'tie' {
  const w = score.wp.length, r = score.rp.length;
  if (w > MAX_POINTS || r > MAX_POINTS || (w === MAX_POINTS && r === MAX_POINTS)) return 'points';
  return w === r && (matchRequiresWinner(m) || !!m.elimNodeId || !!m.champNodeId) ? 'tie' : '';
}

const putIn = (list: readonly Bout[], at: number, made: readonly Bout[]): Bout[] => [...list.slice(0, at), ...made, ...list.slice(at)];
const seriesOf = (m: Bout): number => Number(m.tiebreakSeries || 1);
const pairsOf = (l: readonly Bout[]): string => JSON.stringify(l.map(m => [m.teamWhite || m.white, m.teamRed || m.red].sort()).sort());
/**
 * The tiebreaks among `ties` that are still the ones `next` asks for, series by series, and the ones it asks for now. `next`
 * gets the bouts before them; null when none is needed (or one is still open).
 */
function settleSeries(others: readonly Bout[], ties: readonly Bout[], next: (matches: Bout[]) => Bout[] | null, started: EditRules['started']): { kept: Bout[]; made: Bout[]; later?: Bout } {
  const kept: Bout[] = [];
  for (const series of [...new Set(ties.map(seriesOf))].sort((a, b) => a - b)) {
    const have = ties.filter(m => seriesOf(m) === series), need = next([...others, ...kept]);
    if (need && pairsOf(need) === pairsOf(have)) { kept.push(...have); continue; }
    const later = have.find(started);
    if (later) return { kept, made: [], later };
  }
  return { kept, made: next([...others, ...kept]) || [] };
}

function settlePool(division: string, copy: EditCopy, matches: Bout[], label: string, rules: EditRules): SettledEdit {
  const pools = (copy.pools || []) as unknown as StandingsPool[], pool = pools.find(p => p.label === label);
  const inPool = (m: Bout) => m.type === 'individual' && !m.championship && !m.elimNodeId && m.pool === label, tie = (m: Bout) => inPool(m) && !!m.tiebreak;
  const labels = championshipLabels(true, copy.brackets as string[][] | null | undefined, pools);
  const places = requiredSeedPlaces(pools.length === 1 && !labels.length ? pools[0] : null, labels)[label] || 2;
  const next = (now: Bout[]): Bout[] | null => {
    if (!now.filter(m => inPool(m) && !m.tiebreak).every(m => m.done) || pendingTiebreak(now, label)) return null;
    const rows = initialPoolStandings(pool, now);
    for (let i = 0; i < rows.length;) {
      let j = i + 1;
      while (j < rows.length && rows[j]!.wins === rows[i]!.wins && rows[j]!.pts === rows[i]!.pts) j++;
      if (j - i > 1 && i + 1 <= places) {
        const level = unresolvedRequiredTiebreakGroup(now, label, { start: i + 1, end: j, players: rows.slice(i, j) }, places);
        if (level && level.length > 1) return tiebreakMatchesForGroup(now, division, label, level, rules.poolCourt(label)).map(m => ({ ...m, origin: 'TIEBREAK', dynamicType: 'INDIVIDUAL_POOL_TIEBREAK' }) as unknown as Bout);
      }
      i = j;
    }
    return null;
  };
  const { kept, made, later } = settleSeries(matches.filter(m => !tie(m)), matches.filter(tie), next, rules.started);
  if (later) return { ok: false, later };
  const out = matches.filter(m => !tie(m) || kept.includes(m));
  return { ok: true, matches: putIn(out, out.findLastIndex(inPool) + 1, made) };
}

/** The bouts of one team match as its results ask for them: the next kachinuki bout, a playoff. */
function settlePair(copy: EditCopy, matches: Bout[], pair: string, rules: EditRules): SettledEdit {
  const bouts = teamPairMatches(matches, pair) as Bout[], kachinuki = bouts.filter(m => m.type === 'kachinuki'), playoff = bouts.find(m => m.type === 'teamPlayoff');
  const keep: Bout[] = [], made: Bout[] = [];
  const dynamic = (m: Bout, type: string) => ({ ...m, origin: 'TIEBREAK', dynamicType: type });
  if (kachinuki.length) {
    const at = (w: number, r: number) => kachinuki.find(m => (m.wIndex || 0) === w && (m.rIndex || 0) === r);
    for (let bout = at(0, 0); bout;) {
      keep.push(bout);
      const plan = bout.done && bout.type === 'kachinuki' ? maybeCreateKachinukiNext(bout as unknown as KachinukiMatchLike) : null;
      if (!plan) break;
      const have: Bout | undefined = plan.kind === 'playoff' ? playoff : at(plan.match.wIndex, plan.match.rIndex);
      if (!have) { made.push(plan.kind === 'playoff' ? dynamic(plan.match as unknown as Bout, 'KACHINUKI_REPRESENTATIVE') : plan.match as unknown as Bout); break; }
      bout = have;
    }
  } else {
    const positions = bouts.filter(m => m !== playoff), rest = matches.filter(m => m !== playoff);
    keep.push(...positions);
    const plan = maybeCreateTeamTiebreak(positions[0] as unknown as TeamPlayoffSource, rest as unknown as TeamPlayoffSource[], copy.teamFormat);
    if (plan && playoff) keep.push(playoff);
    else if (plan) made.push(dynamic(plan.playoff as unknown as Bout, plan.dynamicType as TeamRepresentativeType));
  }
  const gone = bouts.filter(m => !keep.includes(m)), later = gone.find(rules.started);
  if (later) return { ok: false, later };
  const out = matches.filter(m => !gone.includes(m));
  return { ok: true, matches: putIn(out, out.indexOf(keep.at(-1)!) + 1, made) };
}

function settleRoundRobin(copy: EditCopy, matches: Bout[], m: Bout, rules: EditRules): SettledEdit {
  const tie = (x: Bout) => !!x.roundRobinTiebreak;
  const next = (now: Bout[]): Bout[] | null => {
    const plan = teamRoundRobinTiebreakPlan(m as unknown as TeamPlayoffSource, now as unknown as TeamPlayoffSource[], copy.teams || [], copy.teamFormat, copy.countedPlaces || 2);
    return plan && plan.bouts.map(b => ({ ...b, origin: 'TIEBREAK', dynamicType: plan.dynamicType as TeamRoundRobinTiebreakType }) as unknown as Bout);
  };
  const { kept, made, later } = settleSeries(matches.filter(x => !tie(x)), matches.filter(tie), next, rules.started);
  return later ? { ok: false, later } : { ok: true, matches: [...matches.filter(x => !tie(x) || kept.includes(x)), ...made] };
}

/** A started bout of a bracket that does not get its two players any more (`before`: the copy without the edit). */
function upsetBout(division: string, before: EditCopy, after: EditCopy, started: EditRules['started']): BracketBout | undefined {
  const bouts = after.matches.filter(m => isBracketBout(m) && started(m)), ids = bouts.map(matchSyncIdentity), nobody = { matches: [] };
  const was = strayBouts(division, before, nobody, before, ids), stray = strayBouts(division, after, nobody, before, ids).filter(id => !was.includes(id));
  if (stray.length) return bouts.find(m => stray.includes(matchSyncIdentity(m)));
  // A pool that is not decided any more sends nobody: the players written on the match would stay without being right.
  if (!after.championshipNodes?.length) return undefined;
  const [then, now] = [seedsOf(before), seedsOf(after)];
  return bouts.find(m => {
    const node = after.championshipNodes!.find(n => n.id === m.champNodeId);
    return [node?.left?.seed, node?.right?.seed].some(seed => !!seed && !!then(seed) && !now(seed));
  });
}

/**
 * The division's bouts once bout `m` (one of `copy.matches`, with its corrected result) is settled: the ones that no longer
 * follow from it taken out, the ones that are needed now put in. Refused when one that has started would go or lose its players.
 * `before`: the copy without the correction. The next team matches of a bracket are made by the caller's own sync.
 */
export function settleEditedResult(division: string, before: EditCopy, copy: EditCopy, m: BracketBout, rules: EditRules): SettledEdit {
  const bout = m as Bout;
  let matches = [...copy.matches] as Bout[];
  const steps: (() => SettledEdit)[] = [];
  if (bout.teamPair) {
    if (!bout.roundRobinTiebreak) steps.push(() => settlePair(copy, matches, String(bout.teamPair), rules));
    if (!bout.teamNodeId) steps.push(() => settleRoundRobin(copy, matches, bout, rules));
  } else if (bout.type === 'individual' && !isBracketBout(bout)) steps.push(() => settlePool(division, copy, matches, String(bout.pool), rules));
  for (const step of steps) {
    const done = step();
    if (!done.ok) return done;
    matches = done.matches as Bout[];
  }
  const later = upsetBout(division, before, { ...copy, matches }, rules.started);
  if (later) return { ok: false, later };
  if (bout.teamNodeId) {
    const settled = settledTeamBracket(division, { ...copy, matches }, { matches: [] }, rules.started).matches;
    matches = matches.filter(x => settled.includes(x));
  }
  return { ok: true, matches };
}

/** The bout at `index` with a corrected score, and the division settled after it. */
export function planResultEdit(division: string, copy: EditCopy, index: number, score: EditedScore, editedAt: string, rules: EditRules): { edited: BracketBout; settled: SettledEdit } {
  const m = copy.matches[index]!, side = (l: readonly unknown[], o: readonly unknown[]) => l.length > o.length;
  const winner = side(score.wp, score.rp) ? m.white : side(score.rp, score.wp) ? m.red : 'Hikiwake';
  const edited = { ...m, ...score, ...((m as { winner?: unknown }).winner ? { winner } : {}), done: true, completedResult: { winner, ...score, recordedAt: editedAt, editedAt } } as unknown as BracketBout;
  const matches = copy.matches.map((x, i) => (i === index ? edited : x));
  return { edited, settled: settleEditedResult(division, copy, { ...copy, matches }, edited, rules) };
}

/** When a result was corrected last ('' never): the mark a save conflict finds a correction by. */
export const editedAtOf = (m: object | null | undefined): string => String((m as { completedResult?: { editedAt?: unknown } | null } | null | undefined)?.completedResult?.editedAt || '');

/** One line of what else a correction changes: a later match that has not started and gets another player ('' nobody yet). */
export interface SideChange { round: string; was: string; now: string }
/** The later matches whose players change from `before` to `after`. */
export function changedSides(division: string, before: EditCopy, after: EditCopy): SideChange[] {
  const nodes = [...after.singleElimNodes || [], ...after.championshipNodes || [], ...after.teamBracketNodes || []] as { id: string; round?: string }[];
  const kind = after.singleElimNodes?.length ? 'elimNodeId' : after.championshipNodes?.length ? 'champNodeId' : 'teamNodeId';
  const [then, now] = [before, after].map(c => bracketSender(division, c, { matches: [] }));
  return nodes.flatMap(n => (['red', 'white'] as const).flatMap(side => {
    const at = { [kind]: n.id } as unknown as BracketBout, was = then!(at, side) || '', is = now!(at, side) || '';
    return was === is ? [] : [{ round: String(n.round || ''), was, now: is }];
  }));
}
