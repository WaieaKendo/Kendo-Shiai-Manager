// Registration part 1: the parts React draws, the individual players table (#regTable: a row per
// competitor the filter lets through, with name, dojo, division, seed, status and ×) and the
// contents of the tournament status card (#tournamentStatusCard). Everything else on
// Registration (the tab bar, the toolbars and their buttons, the filter field, the team,
// exhibition and Pools cards) is legacy markup.
//
// The legacy app decides what is shown: renderReg() (app/js/03-registration-and-validation.js)
// publishes a PlayersInput (ksm:registration-players) and renderTournamentStatus() (03) a
// StatusInput (ksm:registration-status), through app/js/43-react-registration.js. The legacy
// renderer (renderReg()'s table markup, renderTournamentStatus()'s card markup) is mirrored here:
// its texts, classes and test IDs (reg-row, reg-name, reg-dojo, reg-division, reg-seed,
// reg-status, reg-remove), which tests/golden/registration (recorded from it) pins.
//
// A row is one object: a later column (e.g. a member ID or a rank) is one more property here and
// one more cell in Registration.tsx.

// ------------------------------------------------------------------------------ input

/** The signals legacy sends (app/js/43-react-registration.js); publish.ts recomputes the input on them. */
export const PLAYERS_EVENT = 'ksm:registration-players';
export const STATUS_EVENT = 'ksm:registration-status';

/** One row of the players table (one competitor). Texts are as the legacy markup showed them. */
export interface PlayerRowInput {
  /** The competitor's index in state.competitors (what the inline handlers passed). */
  index: number;
  name: string;
  dojo: string;
  seed: string;
  /** The place on a paper draw (#118), only while the Draw column shows. */
  draw?: string;
  /** The stored status, printed into the class as is (`status ${status}`). */
  status: string;
  /** status === 'Checked' / status === 'NoShow'. */
  checked: boolean;
  noShow: boolean;
  /** The division options printed `selected` (equal to the competitor's division), by position;
   * the last one is the one selected, none selects the first option. */
  selected: number[];
  /** Owner decision 15: the competitor's division when it is no longer offered (an extra option). */
  notOffered?: string;
}

/** Owner decision 15 (#29): the extra option's text for a division that is no longer offered. */
export function notOfferedLabel(division: string): string {
  return `${division} (not offered)`;
}

export interface PlayersInput {
  /** The division select's options (state.divisions), in running order. */
  divisions: string[];
  /** The Draw column shows: a player has a Draw (#118). */
  draws?: true;
  rows: PlayerRowInput[];
}

export interface StatusInput {
  /** validateTournament().valid */
  valid: boolean;
  /** Named competitors who are not No Show. */
  competitors: number;
  /** Divisions with eligible competitors (+1 for an enabled team tournament with teams). */
  divisions: number;
  /** The Setup courts field's text ('2' when empty). */
  courts: string;
  /** How many validation issues are errors. */
  errors: number;
}

/** Nothing published yet: the static markup's empty table. */
export const EMPTY_PLAYERS: PlayersInput = { divisions: [], rows: [] };
/** Nothing published yet: the static markup's empty card. */
export const EMPTY_STATUS: StatusInput | null = null;

// ------------------------------------------------------------------------------ texts

/** The table's header cells (the last one is empty: the × column). */
export const PLAYER_HEADERS = ['Name', 'Dojo', 'Division', 'Seed', 'Status', ''] as const;
/** The headers with the Draw column (#118), after Seed. */
export const DRAW_HEADERS = ['Name', 'Dojo', 'Division', 'Seed', 'Draw', 'Status', ''] as const;
export const REMOVE_TEXT = '×';
export const STATUS_TITLE = 'Tournament Status';

/** The status chip's text. */
export function statusText(row: Pick<PlayerRowInput, 'checked' | 'noShow'>): string {
  return row.checked ? '● Checked In' : row.noShow ? '● No Show' : '○ Registered';
}

/** The status chip's class, as the template printed it (not escaped by the template; React
 * escapes it, see F19). */
export function statusClass(row: Pick<PlayerRowInput, 'status'>): string {
  return `status ${row.status}`;
}

export interface StatusView {
  /** 'Ready to Generate' / 'Needs Attention'. */
  verdict: string;
  /** "N competitors • N divisions • N courts" (singular for 1). */
  counts: string;
  /** The line under the head. */
  message: string;
}

/** "1 court", "2 courts" (the count may be the Setup field's text). */
const countOf = (n: number | string, word: string): string => `${n} ${Number(n) === 1 ? word : `${word}s`}`;

export function statusView(input: StatusInput): StatusView {
  return {
    verdict: input.valid ? 'Ready to Generate' : 'Needs Attention',
    counts: `${countOf(input.competitors, 'competitor')} • ${countOf(input.divisions, 'division')} • ${countOf(input.courts, 'court')}`,
    message: input.valid ? 'No blocking validation issues.' : `${input.errors} validation issue(s). Generate Tournament to review.`,
  };
}
