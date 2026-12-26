// The Overview screen (#director, nav "Overview"): the tournament name, the overall progress
// (count, bar, remaining) and a card per court (its division and round, the division's progress
// on that court, the Current / On Deck / Following matches).
//
// The legacy app decides what is shown and computes it: renderDirector()
// (app/js/30-setup-header-and-director.js) publishes an OverviewInput (ksm:overview) with
// tournamentSummary() and courtSummaryFor('A'/'B') (app/js/39-react-overview.js), the progress
// rules of the legacy Overview (pool bouts + championship, direct-elimination nodes, team
// pairings × roster size, kachinuki without a fixed total). The legacy renderer (renderDirector(),
// directorMatchRow()) is mirrored here: its texts, classes and the progress bars' width, which
// tests/golden/overview (recorded from it) pins.

import { liveCourtView, type LiveCourtInput, type LiveCourtView } from '../live-scores/live-scores-model.ts';

// ------------------------------------------------------------------------------ input

/** directorDivisionProgress() / tournamentSummary(): total and remaining are null for kachinuki. */
export interface OverviewProgressInput {
  completed: number;
  total: number | null;
  remaining: number | null;
  /** A kachinuki division: no fixed total. */
  variable: boolean;
}

/** A match of a court card (the names as esc() showed them, '—' for a missing name). */
export interface OverviewMatchInput {
  white: string;
  red: string;
  /** #209: the division of a match that is not in the court's current division (the court's next one). */
  division?: string;
  /** #209: an undrawn grand champion has no match yet; this says what it waits for. */
  note?: string;
}

/** A match or a team pairing that can be moved. `ask`: the court has it open, so this is asked first. */
export interface OverviewMovableInput {
  division: string;
  key: string;
  white: string;
  red: string;
  ask?: string;
}

/** #13: ksmMoveOptions(court) (app/modules/court/move-units.ts). */
export interface OverviewMoveInput {
  /** The other courts in use, each with its name. */
  to: { court: string; name: string }[];
  next: (OverviewMovableInput & { divisionName: string }) | null;
  /** The rest of each division on this court (`count` matches; the keys can also hold a pool's tiebreaks to come). */
  rest: Array<{ division: string; divisionName: string; keys: string[]; count: number }>;
  /** Matches moved to this court that have not started. */
  /** `back`: the court it was drawn on, where "Move back" sends it. */
  movedHere: (OverviewMovableInput & { back: string })[];
}

/** #13: ksmCourtOrderOptions(court) (app/modules/court/court-order.ts): the divisions the court has yet to play, in order. */
export interface OverviewOrderInput {
  /** `ready`: a match of it can be played on this court now. */
  divisions: { division: string; name: string; ready: boolean }[];
  /** The order was changed for this court, so it no longer follows Setup's. */
  own: boolean;
}

/** courtSummaryFor(court) as data. */
export interface OverviewCourtInput extends OverviewProgressInput {
  /** The court's own name, when it has one (the third court). */
  name?: string;
  /** 'A' or 'B'. */
  court: string;
  /** The court's division, or 'No active division'. */
  division: string;
  /** directorMatchLabel() of the current match ('' without one). */
  round: string;
  current: OverviewMatchInput | null;
  onDeck: OverviewMatchInput | null;
  following: OverviewMatchInput | null;
  /** #13: what can be moved to the other court; absent for a spectator and while there is nothing to play. */
  move?: OverviewMoveInput;
  /** #13: the coming divisions, for staff; absent with fewer than two. */
  order?: OverviewOrderInput;
  /** #193: the live score of the court's current match (the Live Scores court card's data). */
  live?: LiveCourtInput;
  /** #193: the court page's address (/t/<id>/court/a); absent before the tournament has a cloud ID. */
  href?: string;
}

export type OverviewInput =
  /** Nothing published yet: the static markup. */
  | { kind: 'empty' }
  | {
    kind: 'overview';
    /** The Setup name, or 'Kendo Tournament'. */
    tournamentName: string;
    overall: OverviewProgressInput;
    courts: OverviewCourtInput[];
    /** #215: finished bracket matches that cannot be right (plain-English lines), for staff only; absent when none. */
    bracketProblems?: string[];
  };

// ------------------------------------------------------------------------------- view

export const EMPTY_OVERVIEW: OverviewInput = { kind: 'empty' };

/** The static texts of the markup the island replaces (app/index.html) and of the legacy templates. */
export const OVERVIEW_KICKER = 'Tournament Overview';
export const OVERALL_PROGRESS_LABEL = 'Overall Progress';
export const DIVISION_PROGRESS_LABEL = 'Division Progress';
export const DEFAULT_TOURNAMENT_NAME = 'Kendo Tournament';
export const NO_MATCH_TEXT = 'No match scheduled';
/** #215: the staff-only bracket warning. */
export const BRACKET_PROBLEMS_TITLE = 'Check the bracket';
export const BRACKET_PROBLEMS_HELP = 'A finished match does not add up. Open Brackets, find the match marked with a warning, and check its result before the next round is played.';

export interface OverviewMatchRowView {
  label: 'Current' | 'On Deck' | 'Following';
  match: OverviewMatchInput | null;
}

export interface OverviewCourtView {
  /** 'Court A'. */
  title: string;
  /** 'A' or 'B'. */
  court: string;
  /** #193: the live score block, when the court's live data was published. */
  live?: LiveCourtView;
  href?: string;
  division: string;
  round: string;
  progress: string;
  remaining: string;
  /**
   * The division bar's style attribute as the legacy template printed it ('width:50%'), or
   * null for a kachinuki division (no bar).
   */
  barStyle: string | null;
  rows: OverviewMatchRowView[];
  move?: OverviewMoveView;
  order?: OverviewOrderInput;
}

export interface OverviewMoveView {
  /** 'Move to Court B'; with three courts 'Move to another court'. */
  label: string;
  to: { court: string; name: string }[];
  next: OverviewMoveInput['next'];
  rest: Array<{ label: string; division: string; keys: string[] }>;
  movedHere: OverviewMoveInput['movedHere'];
}

export interface OverviewView {
  tournamentName: string;
  count: string;
  remaining: string;
  /** The overall bar's width (set as style.width), or null before anything was drawn (no style). */
  barWidth: string | null;
  courts: OverviewCourtView[];
  /** #215: the staff-only warning lines (none: no warning). */
  bracketProblems: string[];
}

const percent = (completed: number, total: number | null): number => (total ? Math.round((completed / total) * 100) : 0);

function moveView(m: OverviewMoveInput): OverviewMoveView {
  return {
    label: m.to.length === 1 ? `Move to ${m.to[0]?.name}` : 'Move to another court', to: m.to, next: m.next, movedHere: m.movedHere,
    rest: m.rest.map(r => ({ label: `Rest of ${r.divisionName} (${r.count} ${r.count === 1 ? 'match' : 'matches'})`, division: r.division, keys: r.keys })),
  };
}

export function overviewCourtView(x: OverviewCourtInput): OverviewCourtView {
  return {
    title: x.name ?? `Court ${x.court}`,
    court: x.court,
    ...(x.live ? { live: liveCourtView(x.live) } : {}),
    ...(x.href ? { href: x.href } : {}),
    division: x.division,
    round: x.round,
    progress: x.variable ? `${x.completed} ${x.completed === 1 ? 'Match' : 'Matches'} Completed` : `${x.completed} / ${x.total} Matches`,
    remaining: x.variable ? 'Total varies by wins and ties' : `${x.remaining} Remaining`,
    barStyle: x.variable ? null : `width:${percent(x.completed, x.total)}%`,
    // #193: while a match is live its block is the current match, so the rows are what comes next. With no
    // live match the Current row stays: it carries on into the court's next division (#209).
    rows: [
      ...(x.live && x.live.kind !== 'idle' && x.live.kind !== 'complete' ? [] : [{ label: 'Current' as const, match: x.current }]),
      { label: 'On Deck', match: x.onDeck },
      { label: 'Following', match: x.following },
    ],
    ...(x.move ? { move: moveView(x.move) } : {}),
    ...(x.order ? { order: x.order } : {}),
  };
}

export function overviewView(input: OverviewInput): OverviewView {
  if (input.kind === 'empty') {
    return { tournamentName: DEFAULT_TOURNAMENT_NAME, count: '0 / 0 Matches', remaining: '0 Remaining', barWidth: null, courts: [], bracketProblems: [] };
  }
  const t = input.overall;
  return {
    tournamentName: input.tournamentName,
    // F15: with kachinuki the total holds the kachinuki bouts known so far (tournamentSummary(), 30-).
    count: t.variable ? `${t.completed} / ${t.total} Matches so far` : `${t.completed} / ${t.total} Matches`,
    remaining: t.variable ? 'Kachinuki totals vary by result' : `${t.remaining} Remaining`,
    barWidth: `${percent(t.completed, t.total)}%`,
    courts: input.courts.map(overviewCourtView),
    bracketProblems: input.bracketProblems || [],
  };
}
