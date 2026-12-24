// The court screen's score buttons (#score .score-controls-grid) and action row
// (#score .bottom-action-row: Undo, Redo, Fusen-sho (stored as Fusen-gachi), Next Match).
//
// The buttons call the legacy actions (point(), hansoku(), undo(), redo(), openFusenDialog(),
// nextMatch()); the legacy app keeps the court action history. Its updateUndoButton()
// (app/js/10-court-scoring-and-history.js) publishes a CourtActionsInput (whether Undo / Redo
// may be pressed and their labels) instead of writing #undoBtn / #redoBtn; courtActionsView()
// turns it into what CourtActions renders. Nothing else writes these elements: a spectator's
// court screen and a completed division hide them through CSS alone (body.ksm-spectator,
// .scoreboard-card.division-complete), which the React markup keeps.

/** Signalled by updateUndoButton() (10-); publish.ts computes the input and the island redraws. */
export const ACTIONS_EVENT = 'ksm:court-actions';

export type Side = 'W' | 'R';

export interface ScoreButton {
  testId: string;
  side: Side;
  /** point(side, letter), or hansoku(side). */
  kind: 'point' | 'hansoku';
  /** The big letter: M, K, D, T or H. */
  letter: string;
  name: string;
}

const TECHNIQUES: ReadonlyArray<readonly [string, string]> = [['M', 'Men'], ['K', 'Kote'], ['D', 'Do'], ['T', 'Tsuki']];

/** One side's panel, in the legacy order: Men, Kote, Do, Tsuki, Hansoku. */
export function scoreButtons(side: Side): ScoreButton[] {
  const color = side === 'W' ? 'white' : 'red';
  return [
    ...TECHNIQUES.map(([letter, name]): ScoreButton => ({ testId: `point-${color}-${letter}`, side, kind: 'point', letter, name })),
    { testId: `hansoku-${color}`, side, kind: 'hansoku', letter: 'H', name: 'Hansoku' },
  ];
}

export interface HistoryButtonInput {
  /** Nothing to undo / redo on this court. */
  disabled: boolean;
  label: string;
}

/** Another device is scoring the match on the court (#215, app/modules/court/match-claim.ts): its name. */
export interface MatchClaimInput {
  holder: string;
}

/** #13: the matches of one division moved to this court (app/modules/court/moved-notice.ts). */
export interface MovedNoticeInput {
  division: string;
  divisionName: string;
  /** The match itself when `count` is 1, else the first of them. */
  key: string;
  count: number;
  white: string;
  red: string;
  /** How many matches of the division are played here before it. */
  after: number;
  /** The court is on that division already. */
  open: boolean;
}

export interface CourtActionsInput {
  /** #13: absent when no match was moved here. blocked: the match on the screen has begun, so the court stays on it. */
  moved?: { notices: MovedNoticeInput[]; blocked: boolean };
  undo: HistoryButtonInput;
  redo: HistoryButtonInput;
  /** Set while another device holds the match: the banner, and every scoring control disabled. */
  claim?: MatchClaimInput | null;
  /** #216: the court Lineup action is offered (a scoring device, a team match not started, held by no other device). */
  lineup?: boolean;
  /** #216: a side of the bout has no one named: one tap awards fusen to the opponent (team-position bouts). */
  lineupFusen?: { side: Side; opponent: string } | null;
}

/** The static markup (app/index.html), before updateUndoButton() ran: Redo disabled. */
export const STATIC_ACTIONS: CourtActionsInput = {
  undo: { disabled: false, label: 'Undo' },
  redo: { disabled: true, label: 'Redo' },
};

export interface MovedItemView {
  division: string;
  key: string;
  text: string;
  /** "Go to match"; null: the court is there already. */
  go: { disabled: boolean; hint: string } | null;
}

const matches = (n: number): string => `${n} ${n === 1 ? 'match' : 'matches'}`;
function movedItem(n: MovedNoticeInput, blocked: boolean): MovedItemView {
  const what = `${n.count === 1 ? `Moved to this court: ${n.white} vs ${n.red}` : `${n.count} matches moved to this court`} · ${n.divisionName}`;
  return {
    division: n.division, key: n.key,
    text: n.open ? `${what}. Added to this court's queue.` : n.after ? `${what}, after ${matches(n.after)}` : what,
    go: n.open ? null : { disabled: blocked, hint: blocked ? 'Finish this match first' : '' },
  };
}

export type CourtActionsView = Omit<CourtActionsInput, 'moved'> & { moved?: { items: MovedItemView[] }; claim: MatchClaimInput | null; lineup: boolean; lineupFusen: { side: Side; opponent: string } | null };

/**
 * Owner decision 4 (#29): the button shows "Fusen-sho" (display text only; the action, its stored
 * history label "White/Red Fusen-gachi", the F F points and the test ID fusen-gachi are unchanged).
 */
export const FUSEN_LABEL = 'Fusen-sho';

export interface FusenButtonView {
  /** No match on the court (the scoreboard shows none): nothing to award (openFusenDialog() did nothing). */
  disabled: boolean;
  label: string;
}

/** The Fusen-sho button: disabled while the court screen has no match (owner decision 4). */
export function fusenButtonView(hasMatch: boolean): FusenButtonView {
  return { disabled: !hasMatch, label: FUSEN_LABEL };
}

export function courtActionsView(input: CourtActionsInput): CourtActionsView {
  const button = (b: HistoryButtonInput): HistoryButtonInput => ({ disabled: Boolean(b.disabled), label: b.label });
  const claim = input.claim ? { holder: String(input.claim.holder || 'another device') } : null;
  // A match held by another device: nothing is pressed from here, so Undo, Redo, Fusen-sho and Next Match are off too.
  return {
    undo: claim ? { ...button(input.undo), disabled: true } : button(input.undo), redo: claim ? { ...button(input.redo), disabled: true } : button(input.redo), claim,
    lineup: !claim && Boolean(input.lineup), lineupFusen: !claim && input.lineupFusen ? { side: input.lineupFusen.side, opponent: String(input.lineupFusen.opponent || '') } : null,
    ...(input.moved?.notices.length ? { moved: { items: input.moved.notices.map(n => movedItem(n, input.moved!.blocked)) } } : {}),
  };
}
