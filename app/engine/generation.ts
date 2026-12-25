// Division generation, moved from app/js/08-engine-generation.js and 04-engine-pools.js
// (step 2.7): who is eligible, and the pools, bracket templates, nodes and Match Objects
// of one freshly generated division (individual round robin + championship, individual
// single elimination, team round robin / single elimination incl. kachinuki, exhibitions).
// Pure: the plan comes back as data. The legacy generateDivisionState() writes it to
// `state` and then runs the advancement syncs (championship seeds, single-elimination byes,
// team bracket byes), which read other state (standings, court modes) and stay legacy.
import { isCourt, type CourtId } from './courts.ts';
import { buildPools, buildPoolMatches, assignPoolPlayerSlots } from './pools.ts';
import type { BuiltPool, PoolEntrant, PoolMatch, SlottedPlayer } from './pools.ts';
import { championshipTemplateForPools, championshipTemplateForTotal, championshipCourtFor, buildChampionshipTemplateMatches } from './championship.ts';
import type { ChampNode, ChampionshipMatch } from './championship.ts';
import { placeIndividualsForSingleElim, buildIndividualSingleElimMatches, hasWinnerSlots } from './single-elim.ts';
import type { SingleElimMatch, SingleElimNode, SingleElimTemplateNode } from './single-elim.ts';
import { planDrawPositions } from './draw-positions.ts';
import { isGrandChampionId } from './grand-champion.ts';
import { buildTeamMatches, keepTeamPlaces, teamBracketNodesForCount } from './teams.ts';
import type { TeamBout, TeamBracketNode, TeamEntry } from './teams.ts';
import type { TournamentSettings } from './settings.ts';

export const TEAM_DIVISION = 'Team Tournament';
export const EXHIBITION_DIVISION = 'Exhibition Matches';

/** `winnerOf` (#210): a grand champion's row for the winner of that division, its name '' until it is decided. */
export interface CompetitorRow extends PoolEntrant { division?: string | undefined; status?: string | undefined; winnerOf?: string | undefined; draw?: string | undefined }
export type TeamRow = TeamEntry & { status?: string | undefined; teamDivisionId?: string | undefined };
export interface ExhibitionRow { white?: string | undefined; red?: string | undefined; status?: string | undefined }

/** Registered competitors of a division who are not no-shows (and have a name, or are a place for a division's winner). */
export function eligibleIndividuals<C extends CompetitorRow>(competitors: readonly C[], div: string): C[] {
  return competitors.filter(c => c.division === div && c.status !== 'NoShow' && (c.name || c.winnerOf));
}

/** Registered teams that are not no-shows (and have a name). */
export function eligibleTeams<T extends TeamRow>(teams: readonly T[]): T[] {
  return teams.filter(t => t.status !== 'NoShow' && t.team);
}

export interface GenerationInput {
  division: string;
  teamDivisionId?: string | undefined;
  competitors: readonly CompetitorRow[];
  teams: readonly TeamRow[];
  exhibitions?: readonly ExhibitionRow[] | null | undefined;
  /** state.divisionTypes[division] ('Round Robin' when missing). */
  divisionType?: string | undefined;
  /** state.divisionCourts[division] as saved (may be missing). */
  courtMode?: string | undefined;
  /** #208: the Final's court when a single elimination is split (none: Court A). */
  finalCourt?: CourtId | undefined;
  settings: Pick<TournamentSettings, 'teamFormat' | 'teamTournamentFormat' | 'exhibitionEnabled'>;
  /** Bracket template for n entrants; the legacy caller passes its alerting wrapper. */
  bracketNodesForCount?: ((n: number) => TeamBracketNode<CourtId>[]) | undefined;
  /** Single elimination: bracket slots follow the competitors' order (a grand champion's sources), no seed or dojo placement. */
  keepOrder?: boolean | undefined;
  /** Round robin: these pools (labels, people in order) are used as they are instead of drawing new ones (#213, updating the draw). */
  keepPools?: readonly BuiltPool<CompetitorRow>[] | undefined;
  /** A team division: the drawn places (`teamElimTeams`, null = empty) a regenerate keeps instead of using registration order (#216). */
  keepTeams?: readonly (TeamRow | null | undefined)[] | undefined;
  /** Single elimination: these places (place 1 first, null = empty place) are used as they are, with `keepCourts` (court per node id), instead of drawing again (#213). */
  keepPlaces?: { places: readonly (CompetitorRow | null)[]; courts: Readonly<Record<string, string>> } | undefined;
}

export type RoundRobinPool = BuiltPool<SlottedPlayer<CompetitorRow>> & { court?: CourtId };
type PoolPlayer = { name: string; dojo: string; team?: true; exhibition?: true };
export interface ExhibitionMatch { division: string; pool: string; white: string; red: string; wdojo: string; rdojo: string; done: boolean; wp: never[]; rp: never[]; type: 'exhibition'; court: string }

export type DivisionPlan =
  | { kind: 'team'; generated: true; pools: BuiltPool<PoolPlayer>[]; teamPools: BuiltPool<PoolPlayer>[]; teamElimTeams: (TeamRow | null)[]; singleElim: boolean; teamBracketNodes: TeamBracketNode<CourtId>[] | null; matches: TeamBout[]; divisionCourt: string }
  | { kind: 'exhibition'; generated: boolean; pools: BuiltPool<PoolPlayer>[]; matches: ExhibitionMatch[]; divisionCourt: string }
  | { kind: 'singleElim'; generated: true; pools: never[]; singleElimComps: (CompetitorRow | null)[]; singleElimNodes: SingleElimNode<string>[]; matches: SingleElimMatch<string>[] }
  | { kind: 'roundRobin'; generated: true; pools: RoundRobinPool[]; brackets: string[][]; championshipNodes: ChampNode<string>[] | null; matches: (PoolMatch<string> | ChampionshipMatch<string>)[] };

const defaultNodes = (n: number): TeamBracketNode<CourtId>[] => teamBracketNodesForCount(n) || [];

/**
 * The generated structure of one division, or null when it has nobody to generate
 * (the division is then left untouched). An exhibition plan with no playable match is
 * still written (its pool lists the exhibitions) but reports `generated: false`.
 */
export function generateDivision(input: GenerationInput): DivisionPlan | null {
  const div = input.division, nodesFor = input.bracketNodesForCount || defaultNodes;
  if (div === TEAM_DIVISION || input.teamDivisionId) {
    const eligible = eligibleTeams(input.teamDivisionId ? input.teams.filter(t => t.teamDivisionId === input.teamDivisionId) : input.teams); if (!eligible.length) return null;
    const fmt = input.settings.teamTournamentFormat || 'Single Elimination';
    // A kept draw (a regenerate): the teams stay in their drawn places, so removing or adding one cannot move the others
    // (a bracket's places, a round robin's pair ids). Past the template limit the places start again.
    const kept = input.keepTeams?.some(Boolean) ? keepTeamPlaces(input.keepTeams, eligible, fmt === 'Single Elimination') : null;
    const teams: (TeamRow | null)[] = kept && (kept.places.length <= 32 || fmt !== 'Single Elimination') ? kept.places : eligible;
    let pools: BuiltPool<PoolPlayer>[], teamPools: BuiltPool<PoolPlayer>[];
    if (fmt === 'Round Robin') { pools = [{ label: 'A', size: teams.filter(Boolean).length, players: teams.filter((t): t is TeamRow => !!t).map(t => ({ name: t.team, dojo: '', team: true as const })) }]; teamPools = pools; }
    else { pools = []; teamPools = []; }
    const plan = buildTeamMatches(div, teams, input.settings);
    // F21: Setup's team court A or B puts every team bout on that court (round robin
    // pairings and every bracket node, so the bouts syncTeamBracket adds later follow);
    // 'Both' (or nothing saved) keeps the alternating pairings and the template's courts.
    const only = isCourt(input.courtMode) ? input.courtMode : null;
    const nodes = plan.singleElim ? nodesFor(teams.length) : null;
    const matches = only ? plan.matches.map(m => ({ ...m, court: only })) : plan.matches;
    return {
      kind: 'team', generated: true, pools, teamPools, teamElimTeams: [...teams], singleElim: plan.singleElim,
      teamBracketNodes: nodes && only ? nodes.map(n => ({ ...n, court: only })) : nodes, matches,
      divisionCourt: input.courtMode || 'Both',
    };
  }
  if (div === EXHIBITION_DIVISION) {
    const ex = input.exhibitions;
    if ((input.settings.exhibitionEnabled || 'Disabled') !== 'Enabled' || !ex?.length) return null;
    const court = input.courtMode || 'B';
    const pools = [{ label: 'Exhibition', size: ex.length, players: ex.map(e => ({ name: `${e.white} vs ${e.red}`, dojo: '', exhibition: true as const })) }];
    const matches = ex.filter(e => e.status !== 'NoShow' && e.white && e.red).map((e): ExhibitionMatch => ({ division: div, pool: 'Exhibition', white: e.white!, red: e.red!, wdojo: '', rdojo: '', done: false, wp: [], rp: [], type: 'exhibition', court }));
    return { kind: 'exhibition', generated: !!matches.length, pools, matches, divisionCourt: court };
  }
  const comps = eligibleIndividuals(input.competitors, div); if (!comps.length) return null;
  const mode = input.courtMode || 'A';
  // The Draw column (#118): the places or pools given on paper, unless an update keeps the ones already drawn. A Draw that
  // does not fit is refused by the check before Generate; the division is not drawn some other way here.
  const paper = input.keepPlaces || input.keepPools || input.keepOrder || isGrandChampionId(div) ? null
    : planDrawPositions(input.competitors.filter(c => c.division === div), input.divisionType, n => nodesFor(n) as SingleElimTemplateNode[]);
  if (paper?.problems.length) return null;
  if ((input.divisionType || 'Round Robin') === 'Single Elimination') {
    const keep = input.keepPlaces || (paper?.places ? { places: paper.places, courts: {} as Record<string, string> } : undefined);
    const ordered = keep ? [...keep.places] : input.keepOrder ? comps : placeIndividualsForSingleElim(comps, comps.length > 1 ? nodesFor(comps.length) : []);
    const built = buildIndividualSingleElimMatches(div, (nodesFor(ordered.length) as SingleElimTemplateNode<string>[]).map(n => (mode === 'split' && input.finalCourt === 'B' && n.round === 'Final' ? { ...n, finalCourt: 'B' as const } : n)), mode);
    // An update keeps each existing match on the court it had (the plan's `courts`); a new match keeps the template's.
    // The nodes carry the court too: the bracket's sync writes each match's court from its node.
    const court = <W extends string>(id: string, was: W): W | CourtId => { const c = keep?.courts[id]; return isCourt(c) ? c : was; };
    const nodes = keep ? built.nodes.map(n => ({ ...n, court: court(n.id, n.court) })) : built.nodes;
    const matches = keep ? built.matches.map(m => ({ ...m, court: court(m.elimNodeId, m.court) })) : built.matches;
    return { kind: 'singleElim', generated: true, pools: [], singleElimComps: ordered, singleElimNodes: nodes, matches };
  }
  // A grand champion's pool of winners (#210): one pool of its places, in the order given (the divisions' in Setup), decided or not.
  const placed = isGrandChampionId(div) && hasWinnerSlots(comps) ? [{ label: 'A', size: comps.length, players: comps }] : null, kept = input.keepPools || paper?.pools || placed;
  const pools: RoundRobinPool[] = kept ? assignPoolPlayerSlots<CompetitorRow, BuiltPool<CompetitorRow>>(kept.map(p => ({ ...p }))) : buildPools(comps.map(c => { if (!c.winnerOf) return c; const { winnerOf, ...row } = c; return row; }));
  // Split courts: the first half of the pools on Court A, the rest on B (saved on the pool).
  const aCount = Math.floor(pools.length / 2);
  const courts = pools.map((pool, idx) => {
    if (mode !== 'split') return mode;
    pool.court = idx < aCount ? 'A' : 'B';
    return pool.court;
  });
  // The championship is the one for these pools (#317): kept pools can be more or fewer than a new draw would have.
  // A No Show with a Draw still counts for its size, as one marked after the draw does.
  const brackets = paper ? championshipTemplateForTotal(paper.total) : championshipTemplateForPools(pools.map(p => p.players.length));
  let championshipNodes: ChampNode<string>[] | null = null, champMatches: ChampionshipMatch<string>[] = [];
  if ((brackets || []).length) {
    const built = buildChampionshipTemplateMatches(div, brackets, (round, slot, total) => championshipCourtFor(mode, round, slot, total), brackets.length);
    championshipNodes = built.nodes; champMatches = built.matches;
  }
  const matches: (PoolMatch<string> | ChampionshipMatch<string>)[] = [...buildPoolMatches(div, pools, courts), ...champMatches];
  return { kind: 'roundRobin', generated: true, pools, brackets, championshipNodes, matches };
}
