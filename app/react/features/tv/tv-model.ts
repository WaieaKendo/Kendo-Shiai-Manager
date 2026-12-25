// The TV display (?view=tv, the contents of #tvLive): one court on a fixed 1920×1080 canvas
// (.tv3-root, data-testid tv-canvas) with three zones: the header (court, division, match line),
// the current match (individual, team bout sheet or kachinuki lineups; or a completed division's
// Final Results) and Upcoming Matches (or, for Final Results, the court's next division).
//
// The legacy app still chooses what is shown: buildTV3ViewModel() (app/js/26-tv-display.js)
// chooses the TV court's match with courtCurrentMatch() (which also moves the court on, as
// before), its upcoming matches (tvUpcomingMatches(), 25-live-scores.js) and when the Final
// Results show; ksmTvDisplayInput() (publish.ts) computes a TvInput from it (window.ksmTvInput)
// instead of #tvLive being written. tvView() adds what the legacy tv3 renderer derived: "Court X", the name split into
// first name and the rest, the point strings, classes, the kachinuki fighters' states.
import { courtLabel } from '../../shared/legacy.ts';
import { courtCompleteView, type CourtCompleteInput, type CourtCompleteView } from '../../shared/ui/complete-model.ts';
import { hansokuView, pointText, upNextTitle, type HansokuCounts, type HansokuView } from '../live-scores/live-scores-model.ts';

// ------------------------------------------------------------------------------ events

/** Legacy's signal (app/js/37-react-tv.js): renderTvDisplay() asks for a redraw. publish.ts
 * computes the input on it (registered before the island's listener, so the island reads the new
 * input); the island redraws on the same event. */
export const TV_EVENT = 'ksm:tv';

// ------------------------------------------------------------------------------ input

/** Point letters so far (the live score for the match being scored). */
export interface TvPoints {
  W: string[];
  R: string[];
}

export interface TvPlayerInput {
  /** The name or bracket placeholder (tvIndividualSideLabel()). */
  name: string;
  /** The dojo ('' when none). */
  sub: string;
}

export interface TvTeamRowInput {
  white: string;
  red: string;
  points: TvPoints;
  /** The bout's hansoku (owner decision 5). */
  hansoku?: HansokuCounts;
  /** The bout being fought (the court's current match). */
  active: boolean;
}

export type TvBodyInput =
  /**
   * No match on the court. waiting (owner decision 6): the court's division waits for a match
   * ('match', with the reason when known) or the court waits for its next division ('division').
   */
  | { kind: 'idle'; waiting?: { next: 'match' | 'division'; reason: string | null } }
  /** The court's division is complete and nothing is left on the court: its placements. */
  | { kind: 'results'; complete: CourtCompleteInput }
  | { kind: 'individual'; white: TvPlayerInput; red: TvPlayerInput; points: TvPoints; hansoku?: HansokuCounts }
  /** A team bout or representative playoff: the pairing's bouts and the Wins/Points summary. */
  | {
    kind: 'team'; teamWhite: string; teamRed: string; rows: TvTeamRowInput[];
    summary: { wWins: string; wPts: string; rWins: string; rPts: string };
  }
  | {
    kind: 'kachinuki'; white: string; red: string; points: TvPoints; teamWhite: string; teamRed: string;
    /** The current bout's hansoku (owner decision 5). */
    hansoku?: HansokuCounts;
    /** Three fighters each ('—' for a missing one); the index of each side's current fighter. */
    lineupW: string[]; lineupR: string[]; wIndex: number; rIndex: number;
  };

/** One Upcoming Matches card (team names for a team match; subs: dojos or the round). */
export interface TvUpcomingInput {
  white: string;
  red: string;
  whiteSub: string;
  redSub: string;
}

export type TvInput =
  /** Nothing published yet: the static markup (an empty #tvLive). */
  | { kind: 'empty' }
  | {
    kind: 'tv'; court: string; division: string; meta: string; body: TvBodyInput;
    /** Two cards, null for an empty one (not shown with Final Results). */
    upcoming: (TvUpcomingInput | null)[];
    /** Owner decision 6: the cards are this division's first matches ("Up next on this court"). */
    upNext?: string;
    /** The court's next division: small in the Final Results footer, and in place of the empty
     * Upcoming cards once the division has no more matches to queue ("Next: <division>"). */
    nextDivision?: string;
  };

// ------------------------------------------------------------------------------- view

export interface TvPlayerView {
  /** tv3Name(): one span per part, the first name and the rest ('—' when empty). */
  nameParts: string[];
  sub: string;
}

export interface TvTeamRowView {
  /** The bout's position in the lineup, from 1. */
  pos: string;
  white: string;
  red: string;
  whitePoints: string;
  redPoints: string;
  /** Only when the bout has a hansoku. */
  hansoku?: HansokuView;
  active: boolean;
}

export type TvKachinukiState = 'eliminated' | 'active' | 'waiting';

export interface TvKachinukiRowView {
  name: string;
  state: TvKachinukiState;
}

export type TvBodyView =
  | { kind: 'idle'; waiting?: { text: string; reason: string | null } }
  | { kind: 'results'; complete: CourtCompleteView }
  | { kind: 'individual'; white: TvPlayerView; red: TvPlayerView; whitePoints: string; redPoints: string; hansoku?: HansokuView }
  | {
    kind: 'team'; teamWhite: string; teamRed: string; rosterClass: string; rows: TvTeamRowView[];
    summary: { wWins: string; wPts: string; rWins: string; rPts: string };
  }
  | {
    kind: 'kachinuki'; white: TvPlayerView; red: TvPlayerView; whitePoints: string; redPoints: string;
    teamWhite: string; teamRed: string; rowsW: TvKachinukiRowView[]; rowsR: TvKachinukiRowView[]; hansoku?: HansokuView;
  };

export type TvFooterView =
  | { kind: 'upcoming'; cards: (TvUpcomingInput | null)[]; title?: string; next?: string }
  /** Final Results: no Upcoming Matches; the court's next division when there is one (the header
   * already says Final Results, so no "Division Complete" line, owner request). */
  | { kind: 'results'; next?: string };

export type TvView =
  | { kind: 'empty' }
  | { kind: 'tv'; header: { court: string; courtId: string; division: string; meta: string }; body: TvBodyView; footer: TvFooterView };

export const EMPTY_TV: TvInput = { kind: 'empty' };

export const UPCOMING_TITLE = 'Upcoming Matches';
export const NO_UPCOMING_TEXT = 'No additional match scheduled';
export const NEXT_DIVISION_LABEL = 'Next';
/** Owner decision 6: the idle current-match zone. */
export const TV_WAITING_TEXTS = { match: 'Waiting for the next match', division: 'Waiting for the next division' } as const;

/** tv3Name(): a name as its first part and the rest; '—' for an empty name. */
export function nameParts(name: string): string[] {
  const [first = '—', ...rest] = String(name || '—').trim().split(/\s+/).filter(Boolean);
  return rest.length ? [first, rest.join(' ')] : [first];
}

/** tv3KRow(): before the side's current fighter eliminated, then active, then waiting. */
export function kachinukiState(index: number, active: number): TvKachinukiState {
  return index < active ? 'eliminated' : index === active ? 'active' : 'waiting';
}

const player = (name: string, sub: string): TvPlayerView => ({ nameParts: nameParts(name), sub });
/** { hansoku } when a side has one (owner decision 5), else nothing. */
const withHansoku = (counts: HansokuCounts | undefined): { hansoku?: HansokuView } => {
  const hansoku = hansokuView(counts);
  return hansoku ? { hansoku } : {};
};

export function tvBodyView(body: TvBodyInput): TvBodyView {
  switch (body.kind) {
    case 'idle': return body.waiting ? { kind: 'idle', waiting: { text: TV_WAITING_TEXTS[body.waiting.next], reason: body.waiting.reason } } : { kind: 'idle' };
    case 'results': return { kind: 'results', complete: courtCompleteView(body.complete) };
    case 'individual':
      return {
        kind: 'individual', white: player(body.white.name, body.white.sub), red: player(body.red.name, body.red.sub),
        whitePoints: pointText(body.points.W), redPoints: pointText(body.points.R), ...withHansoku(body.hansoku),
      };
    case 'team':
      return {
        kind: 'team', teamWhite: body.teamWhite, teamRed: body.teamRed,
        rosterClass: `tv3-roster ${body.rows.length <= 3 ? 'three' : 'five'}`,
        rows: body.rows.map((r, i) => ({
          pos: String(i + 1), white: r.white, red: r.red, whitePoints: pointText(r.points.W), redPoints: pointText(r.points.R), ...withHansoku(r.hansoku), active: r.active,
        })),
        summary: body.summary,
      };
    case 'kachinuki':
      return {
        kind: 'kachinuki', white: player(body.white, ''), red: player(body.red, ''),
        whitePoints: pointText(body.points.W), redPoints: pointText(body.points.R),
        teamWhite: body.teamWhite, teamRed: body.teamRed,
        rowsW: body.lineupW.map((name, i) => ({ name, state: kachinukiState(i, body.wIndex) })),
        rowsR: body.lineupR.map((name, i) => ({ name, state: kachinukiState(i, body.rIndex) })),
        ...withHansoku(body.hansoku),
      };
  }
}

export function tvView(input: TvInput): TvView {
  if (input.kind === 'empty') return input;
  return {
    kind: 'tv',
    header: { court: courtLabel(input.court), courtId: input.court, division: input.division, meta: input.meta },
    body: tvBodyView(input.body),
    footer: input.body.kind === 'results' ? (input.nextDivision ? { kind: 'results', next: input.nextDivision } : { kind: 'results' })
      : input.upNext ? { kind: 'upcoming', cards: input.upcoming, title: upNextTitle(input.upNext) }
      : input.nextDivision ? { kind: 'upcoming', cards: input.upcoming, next: input.nextDivision } : { kind: 'upcoming', cards: input.upcoming },
  };
}
