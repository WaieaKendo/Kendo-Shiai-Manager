// The Results screen (#results, nav "Results"): a card per generated division (Completed with
// its placements, In Progress), the Special Awards editor and the bracket modal
// (#resultsBracketModal).
//
// The legacy app decides what is shown and computes it: renderResultsDashboard()
// (app/js/27-results-screen.js) publishes a ResultsInput (ksm:results) with the cards'
// placements from resultPlacements() (the engine's rule), and openResultsBracket() publishes the
// modal's ResultsBracketInput (ksm:results-bracket) with the court screen's bracket data
// (ksmBracket(), ksmTeamResults() in app/js/35-react-court.js). The legacy Results renderer
// (resultCardHtml(), awardsEditorHtml(), completedResultDetailHtml()) is mirrored here: its
// texts, classes and test IDs (result-card, result-card-title, placement-row, placement-place,
// placement-name), which tests/golden/results (recorded from it) pin.
import { CENTER_COURT } from '../../../engine/courts.ts';
import { courtLabel } from '../../shared/legacy.ts';
import { type CourtId } from '../../../engine/courts.ts';
import { type TreeInput } from '../../shared/ui/bracket-tree-model.ts';
import { bracketView, type BracketInput, type BracketView } from '../../shared/ui/context-model.ts';

// ------------------------------------------------------------------------------ events

/** Legacy's signals (app/js/38-react-results.js): renderResultsDashboard() / openResultsBracket()
 * ask for a redraw. publish.ts computes the input on them (registered before the islands'
 * listeners, so the islands read the new input); the islands redraw on the same events. */
export const RESULTS_EVENT = 'ksm:results';
export const RESULTS_BRACKET_EVENT = 'ksm:results-bracket';

// ------------------------------------------------------------------------------ input

/** One placement as resultPlacements() gives it (text as esc() showed it). */
export interface ResultPlacementInput {
  /** '1st', '2nd', '3rd', ... */
  place: string;
  name: string;
  /** The ribbon class ('gold', 'silver', 'bronze'), printed into the class as it is. */
  tier: string;
}

/** resultCardHtml(div) as data. */
export interface ResultCardInput {
  name?: string;
  division: string;
  /** A team round robin (View Standings, the pairing count while in progress). */
  roundRobin: boolean;
  /** The placements, or null while there are none (the in-progress card). */
  placements: ResultPlacementInput[] | null;
  /** teamRoundRobinProgress() of an in-progress team round robin, else null. */
  progress: { complete: number; total: number } | null;
  /** Placeholder cards (owner request): a division not drawn yet, or a grand champion whose source
   * divisions are still running (their names). */
  notDrawn?: boolean;
  waitingFor?: string[];
  /** The courts the division is played on ('A', 'B'), from its matches or Setup's court. */
  courts?: string[];
  /** The courts where it is the division being played right now. */
  nowOn?: string[];
  /** Each court's 1-based place in its running order (Setup's division order on that court). */
  places?: Record<string, number>;
}

/** One award of state.awards (text as esc() showed it). */
export interface AwardInput {
  award: string;
  name: string;
  dojo: string;
}

export type ResultsInput =
  /** Nothing published yet: the static markup (an empty #resultsBody). */
  | { kind: 'empty' }
  | {
    kind: 'results';
    /** #resultsTournamentName: the Setup name, or 'Kendo Tournament'. */
    tournamentName: string;
    completed: ResultCardInput[];
    pending: ResultCardInput[];
    /** No generated division at all. */
    noDivisions: boolean;
    awards: AwardInput[];
    /** Owner decision 8 (#29): a spectator's Results shows the awards read-only (no editor). */
    readOnly?: boolean;
  };

/** One pool of the modal's "Pool Results" (poolStandings(), in order). */
export interface ResultPoolInput {
  label: string;
  /** Tied after the pool and placed by a played tiebreak: wins and pts include it, with a "*" (ksmPoolStandingRows(), app/js/35-react-court.js). */
  standings: Array<{ name: string; dojo: string; wins: string; pts: string; tiebreak?: boolean }>;
  tiebreakNote?: string;
  /** #217: in a division split between the courts. */
  court?: CourtId;
}

/** completedResultDetailHtml(div) as data. */
export type ResultDetailInput =
  /** Pools and the championship bracket side by side. */
  | { kind: 'pools'; pools: ResultPoolInput[]; bracket: BracketInput }
  /** The bracket alone (single elimination) or a team division's results (bracket or standings). */
  | { kind: 'bracket'; bracket: BracketInput };

/** The division's id, and which time the bracket was opened: opened again, it shows the bracket, not the editor. */
export interface ResultsEdit { division: string; opened: number }
export type ResultsBracketInput =
  /** Never opened: the static markup. */
  | { kind: 'empty' }
  /** courts, nowOn and places as the division's card has them (#217). */
  | ({ kind: 'bracket'; title: string; detail: ResultDetailInput; /** #218: the bracket as a tree, when it has one. */ tree?: TreeInput; /** #13: when this session may edit a finished match of it. */ edit?: ResultsEdit } & Pick<ResultCardInput, 'courts' | 'nowOn' | 'places'>);

// ------------------------------------------------------------------------------- view

export const EMPTY_RESULTS: ResultsInput = { kind: 'empty' };
export const EMPTY_RESULTS_BRACKET: ResultsBracketInput = { kind: 'empty' };

/** The static texts of the markup the islands replace (app/index.html). */
export const DEFAULT_TOURNAMENT_NAME = 'Kendo Tournament';
export const DEFAULT_BRACKET_TITLE = 'Completed Bracket';

export const NO_DIVISIONS_TEXT = 'Generate tournament matches to display results.';
export const NO_AWARDS_TEXT = 'No special awards entered yet.';
export const DEFAULT_AWARD = 'Fighting Spirit';

export interface PlacementRowView {
  /** 'placement-row champion' for the first row, 'placement-row ' (trailing space) after it. */
  className: string;
  ribbonClass: string;
  place: string;
  name: string;
}

/** 1 → "1st", 2 → "2nd", 11 → "11th", 23 → "23rd". */
export function ordinal(n: number): string {
  const t = n % 100, u = n % 10;
  return `${n}${t >= 11 && t <= 13 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th'}`;
}

/** Where a division is played, with its place in each court's running order: "Court A · 2nd",
 *  "Court A · 4th · Court B · 3rd"; "Now on Court A" while it is being played. */
export interface CourtTagView { text: string; live: boolean }
export function courtTag(card: Pick<ResultCardInput, 'courts' | 'nowOn' | 'places'>): CourtTagView | null {
  const now = card.nowOn ?? [], courts = card.courts ?? [], places = card.places ?? {};
  const list = (cs: string[]) => cs.length > 1 ? (cs.includes(CENTER_COURT) ? cs.map(courtLabel).join(' & ') : `Courts ${cs.slice(0, -1).join(', ')} & ${cs[cs.length - 1]}`) : courtLabel(cs[0] ?? '');
  if (now.length) return { text: `Now on ${list(now)}`, live: true };
  if (!courts.length) return null;
  if (!courts.some(c => places[c])) return { text: list(courts), live: false };
  return { text: courts.map(c => places[c] ? `${courtLabel(c)} · ${ordinal(places[c])}` : courtLabel(c)).join(' · '), live: false };
}

export type ResultCardView = {name?: string; court?: CourtTagView} & (
  | {
    kind: 'progress';
    division: string;
    message: string;
    /** A placeholder (not drawn yet / waiting for sources): quieter, no bracket to open. */
    placeholder?: true;
    /** 'View Standings →' for a team round robin, 'View Bracket →' for a drawn division in
     *  progress (so participants can find their matches once the tournament is live), none for a
     *  placeholder. */
    button: string | null;
  }
  | { kind: 'award'; division: string; rows: PlacementRowView[]; button: string });

export interface ResultsSectionView {
  heading: 'Completed' | 'In Progress';
  cards: ResultCardView[];
}

export type ResultsView =
  | { kind: 'empty' }
  | { kind: 'results'; tournamentName: string; sections: ResultsSectionView[]; noDivisions: boolean; awards: AwardInput[]; readOnly?: true };

export const NOT_DRAWN_TEXT = 'Not drawn yet';
export const WAITING_FOR_LABEL = 'Waiting for';

export function resultCardView(card: ResultCardInput): ResultCardView {
  const tag = courtTag(card);
  return { ...resultCardViewBase(card), ...(tag ? { court: tag } : {}) } as ResultCardView;
}
function resultCardViewBase(card: ResultCardInput): ResultCardView {
  if (card.notDrawn || card.waitingFor?.length) {
    return {
      kind: 'progress', division: card.division, ...(card.name ? { name: card.name } : {}), placeholder: true, button: null,
      message: card.waitingFor?.length ? `${WAITING_FOR_LABEL}: ${card.waitingFor.join(', ')}` : NOT_DRAWN_TEXT,
    };
  }
  if (!card.placements || !card.placements.length) {
    const p = card.progress;
    return {
      kind: 'progress',
      division: card.division,
      ...(card.name ? {name:card.name} : {}),
      message: card.roundRobin ? `Round robin in progress • ${p?.complete}/${p?.total} pairings complete` : 'Tournament in progress',
      button: card.roundRobin ? 'View Standings →' : 'View Bracket →',
    };
  }
  return {
    kind: 'award',
    division: card.division,
      ...(card.name ? {name:card.name} : {}),
    rows: card.placements.map((p, i) => ({
      className: `placement-row ${i === 0 ? 'champion' : ''}`,
      ribbonClass: `placement-ribbon ${p.tier}`,
      place: p.place,
      name: p.name,
    })),
    button: `${card.roundRobin ? 'View Standings' : 'View Bracket'} →`,
  };
}

export function resultsView(input: ResultsInput): ResultsView {
  if (input.kind === 'empty') return input;
  const sections: ResultsSectionView[] = [];
  if (input.completed.length) sections.push({ heading: 'Completed', cards: input.completed.map(resultCardView) });
  if (input.pending.length) sections.push({ heading: 'In Progress', cards: input.pending.map(resultCardView) });
  return {
    kind: 'results', tournamentName: input.tournamentName, sections, noDivisions: input.noDivisions, awards: input.awards,
    ...(input.readOnly ? { readOnly: true as const } : {}),
  };
}

export function tournamentNameText(input: ResultsInput): string {
  return input.kind === 'empty' ? DEFAULT_TOURNAMENT_NAME : input.tournamentName;
}

export interface ResultPoolView {
  title: string;
  standings: Array<{ rank: string; name: string; dojo: string; wins: string; pts: string; tiebreak?: boolean }>;
  tiebreakNote: string;
}

export type ResultDetailView =
  | { kind: 'pools'; pools: ResultPoolView[]; bracket: BracketView }
  | { kind: 'bracket'; bracket: BracketView };

export type ResultsBracketView = { kind: 'empty'; title: string } | { kind: 'bracket'; title: string; court?: CourtTagView; detail: ResultDetailView; tree?: TreeInput; edit?: ResultsEdit };

export function resultDetailView(detail: ResultDetailInput): ResultDetailView {
  if (detail.kind === 'bracket') return { kind: 'bracket', bracket: bracketView(detail.bracket) };
  return {
    kind: 'pools',
    pools: detail.pools.map(pool => ({
      title: pool.court ? `Pool ${pool.label} · ${courtLabel(pool.court)}` : `Pool ${pool.label}`,
      tiebreakNote: pool.tiebreakNote || '',
      standings: pool.standings.map((row, i) => ({ rank: String(i + 1), ...row })),
    })),
    bracket: bracketView(detail.bracket),
  };
}

export function resultsBracketView(input: ResultsBracketInput): ResultsBracketView {
  if (input.kind === 'empty') return { kind: 'empty', title: DEFAULT_BRACKET_TITLE };
  const court = courtTag(input);
  return { kind: 'bracket', title: input.title, ...(court ? { court } : {}), detail: resultDetailView(input.detail), ...(input.tree ? { tree: input.tree } : {}), ...(input.edit ? { edit: input.edit } : {}) };
}
