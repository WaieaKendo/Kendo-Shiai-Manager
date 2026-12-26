// The Overview's input, computed here from the legacy app (was app/js/39-react-overview.js).
// Same output as the legacy builders gave, which tests/golden/overview/*.json pin; text goes
// through ksmText()/ksmDivisionName() as before. Legacy is read only through shared/legacy.ts.
import { CENTER_COURT } from '../../../engine/courts.ts';
import { hasWinnerSlots, sideLabelGeneric } from '../../../engine/single-elim.ts';
import { courtLabel, courtsInUse, legacy, setupSetting } from '../../shared/legacy.ts';
import { LIVE_SCORES_EVENT } from '../live-scores/live-scores-model.ts';
import { ksmLiveScoresCourt, ksmPendingSide } from '../live-scores/publish.ts';
import type { OverviewCourtInput, OverviewInput, OverviewMatchInput, OverviewProgressInput } from './overview-model.ts';

export const OVERVIEW_EVENT = 'ksm:overview';

interface OverviewWindow {
  /** The Overview as last computed (the golden test reads it here). */
  ksmOverviewInput?: OverviewInput;
  /** Set by legacy ksmRenderOverview(): a signal came, possibly before this module ran. */
  ksmOverviewRequested?: boolean;
}

const overviewWindow = (): OverviewWindow => window as unknown as OverviewWindow;

/** The label of a side not known yet: 'Winner of <division>', and in a bracket with such places (#210) also 'Winner SF1'; else ''. */
function waitingSide(m: Match, side: 'white' | 'red'): string {
  const s = legacy('ksmLegacyState')(), comps = s.singleElimComps?.[m.division], nodes = s.singleElimNodes?.[m.division] || [];
  const node = hasWinnerSlots(comps) ? nodes.find(n => n.id === m.elimNodeId) : undefined, source = side === 'white' ? node?.right : node?.left;
  return ksmPendingSide(m, side) || (source?.ref ? sideLabelGeneric(source, comps || [], nodes) : '');
}

/** directorMatchRow(label, m)'s match: null draws "No match scheduled". */
export function ksmOverviewMatch(m: Match | null | undefined): OverviewMatchInput | null {
  if (!m) return null;
  const text = legacy('ksmText');
  const out: OverviewMatchInput = { white: text(m.white || waitingSide(m, 'white') || '—'), red: text(m.red || waitingSide(m, 'red') || '—') };
  // #209: a match from the court's next division, or an undrawn grand champion's placeholder (courtSummaryFor()).
  const ahead = m as Match & { lookaheadDivision?: string; lookaheadNote?: string };
  if (ahead.lookaheadDivision) out.division = text(ahead.lookaheadDivision);
  if (ahead.lookaheadNote) out.note = text(ahead.lookaheadNote);
  return out;
}

export function ksmOverviewProgress(x: { completed: number; total: number | null; remaining: number | null; variable?: boolean }): OverviewProgressInput {
  return { completed: x.completed, total: x.total, remaining: x.remaining, variable: !!x.variable };
}

/** One court card of renderDirector(): courtSummaryFor(court) as data. */
export function ksmOverviewCourt(c: string): OverviewCourtInput {
  const x = legacy('courtSummaryFor')(c);
  const text = legacy('ksmText');
  // #193: the live score of the court's current match (Live Scores' own court data) and the court page's address.
  const id = legacy('ksmLegacyCloudSession')()?.tournamentId;
  // #13: only for a session that can write; the command checks again.
  const staff = legacy('canCloudWrite')(), move = staff ? legacy('ksmMoveOptions')(c) : undefined;
  const order = staff ? legacy('ksmCourtOrderOptions')(c) : undefined;
  return {
    court: c,
    ...(c === CENTER_COURT ? { name: courtLabel(c) } : {}),
    live: ksmLiveScoresCourt(c as Court),
    ...(id ? { href: legacy('ksmLinkUrl')({ screen: 'court', id, court: c }) } : {}),
    division: text(legacy('ksmDivisionName')(x.division || 'No active division')),
    round: text(x.round || ''),
    ...ksmOverviewProgress(x),
    current: ksmOverviewMatch(x.current),
    onDeck: ksmOverviewMatch(x.onDeck),
    following: ksmOverviewMatch(x.following),
    ...(move ? { move } : {}),
    ...(order ? { order } : {}),
  };
}

/** renderDirector() as data: the overall numbers, the tournament name, then Court A and Court B. */
export function ksmOverviewInputData(): OverviewInput {
  const t = legacy('tournamentSummary')();
  const tournamentName = setupSetting('tName') || 'Kendo Tournament';
  // #215: only for staff (staffBracketProblems() is [] for spectators); the key is absent when there is nothing to say.
  const problems = legacy('staffBracketProblems')().map(p => String(legacy('ksmText')(p.text)));
  return { kind: 'overview', tournamentName: String(tournamentName), overall: ksmOverviewProgress(t), courts: courtsInUse().map(ksmOverviewCourt), ...(problems.length ? { bracketProblems: problems } : {}) };
}

function refresh(): void {
  overviewWindow().ksmOverviewInput = ksmOverviewInputData();
}

/**
 * Pull: computes the input on every ksm:overview event, and once now when the legacy code already
 * signalled before this module ran (until then the island draws the static markup).
 * Call it before mounting, so it runs ahead of the island's own listener.
 */
export function startOverviewInput(): void {
  window.addEventListener(OVERVIEW_EVENT, refresh);
  // #193: a score change signals Live Scores (renderPublic()); the merged Overview shows it too.
  // Only while the Overview is shown (it is computed on demand; opening it signals ksm:overview).
  window.addEventListener(LIVE_SCORES_EVENT, () => { if (overviewWindow().ksmOverviewInput && !document.getElementById('director')?.classList.contains('hidden')) refresh(); });
  if (overviewWindow().ksmOverviewRequested) refresh();
}
