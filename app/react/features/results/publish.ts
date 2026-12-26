// The Results screen's input, computed here from the legacy app (was app/js/38-react-results.js).
// Same output as the legacy builders gave, which tests/golden/results/*.json (recorded from the
// legacy renderer) pin; text is what esc() showed (ksmText(), String(x||'')); the brackets are
// the court screen's data (ksmBracket(), ksmTeamResults(), app/js/35-react-court.js). Legacy is
// read only through shared/legacy.ts.
import { COURTS, isCourt, type CourtId } from '../../../engine/courts.ts';
import { orderedDivisions } from '../../../engine/division-lists.ts';
import { courtsInUse, legacy, setupSetting } from '../../shared/legacy.ts';
import {
  RESULTS_BRACKET_EVENT, RESULTS_EVENT,
  type ResultCardInput, type ResultDetailInput, type ResultsBracketInput, type ResultsInput,
} from './results-model.ts';

interface ResultsWindow {
  /** The Results screen as last computed (the golden test reads it here). */
  ksmResultsInput?: ResultsInput;
  /** The bracket modal as last computed. */
  ksmResultsBracketInput?: ResultsBracketInput;
  /** Set by legacy ksmRenderResults(): a signal came, possibly before this module ran. */
  ksmResultsRequested?: boolean;
  /** Set by legacy ksmRenderResultsBracket(div): the division asked for, possibly before this module ran. */
  ksmResultsBracketRequested?: { div: string | null | undefined };
}

const resultsWindow = (): ResultsWindow => window as unknown as ResultsWindow;

const state = (): TournamentState => legacy('ksmLegacyState')();

type ActiveCourts = Record<CourtId, string | null> & { lists: Record<CourtId, string[]> };
type CourtFields = Pick<ResultCardInput, 'courts' | 'nowOn' | 'places'>;

/**
 * Where a division is played (Brackets screen): the courts of its matches (matchBelongsToCourt()),
 * or before the draw Setup's court ('A', 'B', 'Both'/'split': both); nowOn the courts whose active
 * division it is (courtSummaryFor(), Overview's rule); places each court's 1-based place in its
 * running order (ksmCourtDivisionList()), for the courts that list it.
 */
function ksmResultCourts(div: string, active: ActiveCourts): CourtFields {
  const s = state();
  const all = s.allMatches?.[div] || [];
  let courts: string[] = COURTS.filter(c => all.some(m => legacy('matchBelongsToCourt')(m, c)));
  if (!all.length) {
    // Defaults as ksmCourtDivisionList(): a division without a court is on A, a team event on both.
    const team = legacy('ksmTeamDivisions')().find(d => d.id === div);
    const mode = String(s.divisionCourts?.[div] || team?.court || (team || legacy('isTeamDivision')(div) ? 'Both' : 'A')).toLowerCase();
    courts = isCourt(mode.toUpperCase()) ? [mode.toUpperCase()] : (mode === 'both' || mode === 'split') ? ['A', 'B'] : [];
  }
  const nowOn = all.length && !legacy('divisionComplete')(div) ? COURTS.filter(c => active[c] === div) : [];
  const places: Record<string, number> = {};
  courts.forEach(c => { const i = (active.lists?.[c as CourtId] || []).indexOf(div); if (i >= 0) places[c] = i + 1; });
  return { courts, nowOn: [...nowOn], places };
}

/** Each court's active division (Overview's rule) and running order, worked out once per Brackets render. */
function ksmActiveCourtDivisions(): ActiveCourts {
  const on = courtsInUse();
  return {
    A: null, B: null, C: null,
    ...Object.fromEntries(on.map(c => [c, legacy('courtSummaryFor')(c).division])),
    lists: { A: [], B: [], C: [], ...Object.fromEntries(on.map(c => [c, legacy('ksmCourtDivisionList')(c)])) },
  };
}

/** resultCardHtml(div) as data: placements null for the in-progress card (none yet). */
export function ksmResultCard(div: string, active: ActiveCourts = ksmActiveCourtDivisions()): ResultCardInput {
  return { ...ksmResultCardBase(div), ...ksmResultCourts(div, active) };
}

function ksmResultCardBase(div: string): ResultCardInput {
  const placements = legacy('resultPlacements')(div);
  const roundRobin = legacy('isTeamRoundRobinDivision')(div);
  const text = legacy('ksmText');
  const name = legacy('ksmDivisionName')(div);
  if (!placements.length) {
    const progress = roundRobin ? legacy('teamRoundRobinProgress')(div) : null;
    return { division: text(div), name, roundRobin: !!roundRobin, placements: null, progress: progress ? { complete: progress.complete, total: progress.total } : null };
  }
  // The tier is printed into the class as it is (no esc()).
  return {
    division: text(div), name, roundRobin: !!roundRobin, progress: null,
    placements: placements.map(p => ({ place: text(p.place), name: text(p.name), tier: String(p.tier) })),
  };
}

/**
 * renderResultsDashboard() (27-) as data: the tournament name, the Completed and In Progress
 * cards, and awardsEditorHtml()'s awards.
 * Owner request: once the tournament is generated, every division of the event has a card, in
 * Setup's running order (divisions, team divisions, grand champions): one not drawn yet shows "Not
 * drawn yet", a grand champion whose source divisions are still running "Waiting for: <sources>".
 */
export function ksmResultPlaceholder(div: string, active: ActiveCourts = ksmActiveCourtDivisions()): ResultCardInput {
  const text = legacy('ksmText');
  const gc = legacy('ksmGrandChampion')(div);
  const waiting = gc ? (gc.sources || []).filter(s => !legacy('divisionComplete')(s)).map(s => text(legacy('ksmDivisionName')(s))) : [];
  return {
    division: text(div), name: legacy('ksmDivisionName')(div), roundRobin: false, placements: null, progress: null,
    ...(waiting.length ? { waitingFor: waiting } : { notDrawn: true }), ...(gc ? {} : ksmResultCourts(div, active)),
  };
}

export function ksmResultsDashboardInput(): ResultsInput {
  const s = state();
  const text = legacy('ksmText');
  const divisionComplete = legacy('divisionComplete');
  const teamDivisions = legacy('ksmTeamDivisions');
  const drawn = (div: string): boolean => (s.allMatches?.[div] || []).length > 0;
  // Only divisions with entrants: an enabled division nobody registered for (such as the default
  // team division) gets no card.
  const entered = (div: string): boolean =>
    (teamDivisions().some(d => d.id === div) ? legacy('eligibleTeams')(div) : legacy('eligibleIndividuals')(div)).length > 0;
  const event: string[] = s.generated ? [
    ...(s.divisions || []).filter(entered),
    ...(legacy('tournamentSettings')().teamEnabled !== 'Disabled' ? teamDivisions().map(d => d.id).filter(entered) : []),
    ...legacy('ksmGrandChampions')().map(g => g.id),
  ] : [];
  const divisions = orderedDivisions([
    ...new Set([
      ...event,
      ...(s.divisions || []),
      ...teamDivisions().filter(d => s.allMatches?.[d.id]).map(d => d.id),
      ...Object.keys(s.allMatches || {}),
    ]),
  ], s.divisionOrder).filter(div => drawn(div) || event.includes(div));
  const completed = divisions.filter(div => drawn(div) && divisionComplete(div));
  const pending = divisions.filter(div => !drawn(div) || !divisionComplete(div));
  const active = ksmActiveCourtDivisions();
  // The Setup name (the store's tournament.settings.tName; was the #tName input's value).
  const tournamentName = setupSetting('tName');
  return {
    kind: 'results',
    tournamentName: tournamentName || 'Kendo Tournament',
    completed: completed.map(div => ksmResultCard(div, active)),
    pending: pending.map(div => (drawn(div) ? ksmResultCard(div, active) : ksmResultPlaceholder(div, active))),
    noDivisions: !divisions.some(drawn),
    awards: (s.awards || []).map(a => ({ award: text(a.award || ''), name: text(a.name || ''), dojo: text(a.dojo || '') })),
    // Owner decision 8 (#29): spectators see the awards read-only.
    readOnly: legacy('isReadOnlySession')(),
  };
}

/** completedResultDetailHtml(div) (27-) as data. */
export function ksmResultDetail(div: string): ResultDetailInput {
  // teamResultsBracketHtml() (the last declaration, 28-)
  if (legacy('isTeamDivision')(div)) return { kind: 'bracket', bracket: legacy('ksmTeamResults')(div, { courts: true }) };
  const pools = state().pools?.[div] || [];
  if (pools.length) {
    // Standings printed as they are (no esc()) apart from names and dojos.
    // #217: a pool's court when the division is split between the courts: its unfinished bouts' (all its bouts' once
    // done), none when they are on both.
    const matches = state().allMatches?.[div] || [];
    const on = (court: CourtId, list: typeof matches) => list.some(m => legacy('matchBelongsToCourt')(m, court));
    const split = on('A', matches) && on('B', matches);
    const poolData = pools.map(pool => {
      const own = matches.filter(m => m.pool === pool.label);
      const left = own.filter(m => !m.done), src = left.length ? left : own;
      const court = !split || on('A', src) === on('B', src) ? undefined : on('A', src) ? 'A' as const : 'B' as const;
      const { rows, note } = legacy('ksmPoolStandingRows')(div, pool.label);
      return { label: legacy('ksmText')(pool.label), tiebreakNote: note, standings: rows, ...(court ? { court } : {}) };
    });
    return { kind: 'pools', pools: poolData, bracket: legacy('ksmBracket')(div, { courts: true }) };
  }
  return { kind: 'bracket', bracket: legacy('ksmBracket')(div, { courts: true }) };
}

/** openResultsBracket(div) (27-): the title is the division as textContent showed it. */
export function ksmResultsBracketInputData(div: string | null | undefined): ResultsBracketInput {
  const tree = legacy('ksmBracketTree')(div as string);
  const canEdit = div != null && !!legacy('ksmCanEditResults')(String(div));
  return { kind: 'bracket', title: div == null ? '' : legacy('ksmDivisionName')(String(div)), detail: ksmResultDetail(div as string), ...(tree ? { tree } : {}), ...(canEdit ? { edit: { division: String(div), opened } } : {}),
    ...ksmResultCourts(div as string, ksmActiveCourtDivisions()) };
}

function refreshResults(): void {
  resultsWindow().ksmResultsInput = ksmResultsDashboardInput();
  // #218: an open bracket follows the matches too (its live match and winners), not only the cards behind it.
  if (window.document?.getElementById('resultsBracketModal')?.classList.contains('hidden') === false) window.dispatchEvent(new CustomEvent(RESULTS_BRACKET_EVENT));
}

let opened = 0, lastRequested: unknown;
function refreshBracket(): void {
  const requested = resultsWindow().ksmResultsBracketRequested;
  if (requested && requested !== lastRequested) { lastRequested = requested; opened++; }
  if (requested) resultsWindow().ksmResultsBracketInput = ksmResultsBracketInputData(requested.div);
}

/**
 * Pull: computes the input on every ksm:results / ksm:results-bracket event, and once now for a
 * signal legacy sent before this module ran (until then the islands draw the static markup).
 * Call it before mounting, so it runs ahead of the islands' own listeners (they redraw on the
 * same events and read the input this computed). Results' event redraws an open bracket through the
 * bracket's own event, which dispatches nothing, so there is no loop.
 */
export function startResultsInput(): void {
  window.addEventListener(RESULTS_EVENT, refreshResults);
  window.addEventListener(RESULTS_BRACKET_EVENT, refreshBracket);
  if (resultsWindow().ksmResultsRequested) refreshResults();
  if (resultsWindow().ksmResultsBracketRequested) refreshBracket();
}
