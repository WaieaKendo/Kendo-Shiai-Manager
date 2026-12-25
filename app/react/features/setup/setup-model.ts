// The Setup screen (#setup): the parts React draws, the Individual Divisions table's rows
// (#divisionSetupRows: Enabled, the division, its format and its court; × on a custom division) and
// the tournament name in the hero (#setupTournamentName). Everything else on Setup (the fields,
// Add Custom Division, the team, exhibition, referee and court-side settings) is legacy markup:
// the legacy code reads and writes those fields by id synchronously.
//
// The input is built by publish.ts from the store's tournament state (the islands read it with
// useStoreSelector / windowStore); renderDivisionSetup() and syncSetupHeader() only signal
// (ksm:setup-divisions, ksm:setup-header): a SetupDivisionsInput and a SetupHeaderInput. The legacy renderer (divisionSetupRow()'s markup, syncSetupHeader()'s
// text) is mirrored here: its texts, options, classes and test IDs (setup-division-row,
// setup-division-enabled, setup-division-name, setup-division-format, setup-division-court),
// which tests/golden/setup (recorded from it) pins.
//
// Timing fields per division (roadmap 1.5) will be more columns of a row: a row is one object,
// so a later field is one more property here and one more cell in Setup.tsx.

// ------------------------------------------------------------------------------ input

import { courtLabel } from '../../shared/legacy.ts';
import { CENTER_COURT, CENTER_COURT_NAME, MAIN_COURTS, courtName } from '../../../engine/courts.ts';

/** The signals legacy sends (react-bridges/setup.js); the islands build a new input on each. */
export const SETUP_DIVISIONS_EVENT = 'ksm:setup-divisions';
export const SETUP_HEADER_EVENT = 'ksm:setup-header';

/** One row of the divisions table (divisionSetupRow(d, enabled, custom)). */
export interface SetupDivisionRowInput {
  kind?: undefined;
  /** The division as the handlers get it (jsArg(): String(d ?? '')). */
  division: string;
  /** Its name as esc() showed it. */
  name: string;
  /** In state.divisions (Enabled checked; the selects enabled). */
  enabled: boolean;
  /** Not a preset: marked "custom". */
  custom: boolean;
  /** Every division has × (presets too; owner request): removing a preset hides it for this tournament. */
  removable?: boolean;
  /** Why × is off (the division is drawn), shown as its tooltip; null when it can be removed. */
  removeBlocked?: string | null;
  /** state.divisionTypes[d] (null when unset). */
  format: string | null;
  /** state.divisionCourts[d] || 'A'. */
  court: string;
  /**
   * Issue #31: an enabled division's move buttons (whether it can move up / down in the running
   * order); null or missing for a switched-off division (no buttons).
   */
  move?: { up: boolean; down: boolean } | null;
}

/**
 * Issue #200: a team event's row, placed among the enabled divisions. Only its place is set here; its name, format and
 * court (the Team divisions table's) are read from the store as the row is drawn.
 */
export interface SetupTeamEventRowInput {
  kind: 'team';
  /** The team division's id. */
  division: string;
  name: string;
  enabled: true;
  custom: false;
  move: { up: boolean; down: boolean };
}

export interface SetupDivisionsInput {
  /** The enabled divisions and the team events (#200) in their running order (#31), then the switched-off divisions. */
  rows: (SetupDivisionRowInput | SetupTeamEventRowInput)[];
  /** How many standard (preset) divisions were removed: "Restore standard divisions" brings them back. */
  hiddenPresets?: number;
  /** The third court's name when it is in use (#119). */
  thirdCourt?: string;
}

export interface SetupHeaderInput {
  /** The Tournament Name field's value. */
  name: string;
}

/** No input yet: no rows (the static markup's empty tbody). */
export const EMPTY_SETUP_DIVISIONS: SetupDivisionsInput = { rows: [] };
/** No input yet: the static markup's "Kendo Tournament". */
export const EMPTY_SETUP_HEADER: SetupHeaderInput = { name: '' };

// ------------------------------------------------------------------------------ texts

export const SETUP_HEADER_FALLBACK = 'Kendo Tournament';
/** Issue #31: the move buttons' symbols and accessible names. */
export const MOVE_TEXTS = { up: '↑', down: '↓' } as const;
export function moveLabel(name: string, direction: 'up' | 'down'): string {
  return `Move ${name} ${direction}`;
}
/** Issue #25: a row's Rename button and the rename field's texts and accessible names. */
export const RENAME_TEXTS = { rename: 'Rename', save: 'Save', cancel: 'Cancel' } as const;
export function renameLabel(name: string): string {
  return `Rename ${name}`;
}
export function renameFieldLabel(name: string): string {
  return `New name for ${name}`;
}
export const CUSTOM_TEXT = 'custom';
export const REMOVE_TEXT = '×';
/** Issue #200: a team event row's tag and its court (its format is the store's text). */
export const TEAM_EVENT_TEXT = 'Team event';
export function teamCourtText(court: string): string {
  return court === 'Both' ? 'Both courts' : courtLabel(court);
}
/** The format select's options (no value attribute: the value is the text). */
export const FORMAT_OPTIONS = ['Round Robin', 'Single Elimination'] as const;
/** The court select's options. */
const ONE_COURT = MAIN_COURTS.map((c): { value: string; label: string } => ({ value: c, label: courtName(c) }));
const SPLIT_OPTION = { value: 'split', label: 'Split Between Courts' };
export const COURT_OPTIONS = [...ONE_COURT, SPLIT_OPTION];
/** With the third court's name when it is in use, or when `court` is still it after it was switched off. */
export const courtOptions = (third: string | null | undefined, court?: string) =>
  third || court === CENTER_COURT ? [...ONE_COURT, { value: CENTER_COURT, label: third || `${CENTER_COURT_NAME} (off)` }, SPLIT_OPTION] : COURT_OPTIONS;

// ------------------------------------------------------------------------------ view

export interface SetupDivisionRowView extends SetupDivisionRowInput {
  /** The format option printed `selected` (the one equal to the format), or null for none. */
  formatSelected: string | null;
  /** The court option printed `selected`, or null for none (a court other than A, B, split). */
  courtSelected: string | null;
}

export function setupDivisionRowView(row: SetupDivisionRowInput): SetupDivisionRowView {
  return {
    ...row,
    formatSelected: FORMAT_OPTIONS.find(f => f === row.format) ?? null,
    courtSelected: courtOptions(null, row.court).find(c => c.value === row.court)?.value ?? null,
  };
}

/** syncSetupHeader(): the name, or "Kendo Tournament" when the field is empty. */
export function setupHeaderText(input: SetupHeaderInput): string {
  return input.name ? input.name : SETUP_HEADER_FALLBACK;
}

// ------------------------------------------------------------------------------ rename (#25)

/**
 * The divisions table's rename, one row at a time. Open: the row's name is a text field with
 * Save and Cancel. A refusal (the answer of the legacy ksmRenameSetupDivision() or
 * ksmDivisionRenameBlocked()) is shown in the row: with the field still open after Save, or
 * without a field when Rename itself was refused (after the draw).
 */
export interface RenameEdit {
  /** The division being renamed (its current name). */
  division: string;
  /** The field's text. */
  draft: string;
  /** Why the rename was refused, or null. */
  error: string | null;
  /** The field is shown. */
  open: boolean;
}

export type RenameAction =
  | { type: 'open'; division: string; blocked: string | null }
  | { type: 'draft'; draft: string }
  | { type: 'saved'; error: string | null }
  | { type: 'cancel' };

export function renameEditReducer(edit: RenameEdit | null, action: RenameAction): RenameEdit | null {
  switch (action.type) {
    case 'open':
      return action.blocked
        ? { division: action.division, draft: '', error: action.blocked, open: false }
        : { division: action.division, draft: action.division, error: null, open: true };
    case 'draft':
      return edit && edit.open ? { ...edit, draft: action.draft } : edit;
    case 'saved':
      return edit && action.error ? { ...edit, error: action.error } : null;
    case 'cancel':
      return null;
  }
}
