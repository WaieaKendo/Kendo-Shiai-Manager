// The app's pop-up dialogs, as the legacy code drew them and now publishes them
// (ksm:shell-dialogs): Fusen-gachi (#fusenDialog on the court screen), the generation check
// (#validationModal), Regenerate Single Division (#regenerateModal) and the cloud modal
// (#ksmCloudModal at the end of <body>: Tournament Access, Developer Tools, the Load Tournament
// File confirmation of roadmap 0.5). Dialogs.tsx draws them with the legacy markup's elements,
// classes, ids and test IDs; tests/golden/shell pins them.
//
// Texts are as the legacy markup showed them (esc() and the HTML parser), worked out by the
// legacy code. Each dialog that the legacy code drew afresh (innerHTML, a new cloud modal) has a
// `key`: a new key draws new elements, as the legacy redraw did.

// ------------------------------------------------------------------------------ Fusen-gachi

export interface FusenInput {
  /** Shown (openFusenDialog()) or hidden (closeFusenDialog()). */
  open: boolean;
  /** #38: the bout's fighters (openFusenDialog()); absent: "White" / "Red" only. */
  white?: string;
  red?: string;
  /** #38: the court is set to Red on the left (redOnLeftForCourt()): the buttons follow. */
  redLeft?: boolean;
}

/**
 * Owner decision 4 (#29): shown as "Fusen-sho" (display only; stored values keep Fusen-gachi).
 * #38: the dialog asks who WON. The stored result is unchanged: choosing the winner records the
 * other side's forfeit exactly as before ("<forfeiting side> Fusen-gachi", the winner gets F F).
 */
export const FUSEN_TEXTS = {
  title: 'Fusen-sho — who won?',
  question: 'The winner is recorded with F F.',
  white: 'White',
  red: 'Red',
  cancel: 'Cancel',
} as const;

export interface FusenSideView {
  /** The winning side this button records: confirmFusen(side). */
  side: 'W' | 'R';
  testId: 'fusen-white' | 'fusen-red';
  className: string;
  /** "White" / "Red". */
  label: string;
  /** The bout's fighter on that side. */
  name: string;
}

/** #38: the two side buttons in the court's left-to-right order (Red first when Red is on the left). */
export function fusenSides(input: FusenInput): FusenSideView[] {
  const white: FusenSideView = { side: 'W', testId: 'fusen-white', className: 'fusen-side fusen-side-white', label: FUSEN_TEXTS.white, name: input.white || '' };
  const red: FusenSideView = { side: 'R', testId: 'fusen-red', className: 'fusen-side fusen-side-red', label: FUSEN_TEXTS.red, name: input.red || '' };
  return input.redLeft ? [red, white] : [white, red];
}

// ------------------------------------------------------------------------------ generation check

export interface ValidationIssueView {
  /** Printed into the class: `validation-issue <severity>`. */
  severity: string;
  /** The division, or "Tournament". */
  division: string;
  message: string;
  /** The suggested action; empty: no line. */
  action: string;
}

/** `issues` of a valid check are warnings: Generate is offered with them. */
export type ValidationContent = { valid: true; issues?: ValidationIssueView[] } | { valid: false; issues: ValidationIssueView[] };

export interface ValidationInput {
  open: boolean;
  /** Changes with every showValidationDialog() (the body and buttons were drawn afresh). */
  key: number;
  title: string;
  /** null: nothing drawn yet (the empty body and button row of the markup). */
  content: ValidationContent | null;
}

export const VALIDATION_TEXTS = {
  passed: 'Tournament Validation Passed',
  failed: 'Tournament Validation',
  noIssues: '✓ No blocking issues found.',
  question: 'Generate Tournament?',
  cancel: 'Cancel',
  generate: 'Generate',
  close: 'Close',
} as const;

// ------------------------------------------------------------------------------ Regenerate

/** 'new': a division added after generation, not drawn yet (drawn on its own here). */
export type RegenerateStatus = 'ready' | 'started' | 'not-generated' | 'new';

export interface RegenerateOption {
  label?: string;
  /** The division as the option shows it (also its radio's value). */
  name: string;
  status: RegenerateStatus;
  /** The first ready division is chosen. */
  checked: boolean;
}

export type RegenerateContent =
  | { view: 'list'; options: RegenerateOption[] }
  | { view: 'confirm'; division: string; isNew?: boolean }
  | { view: 'update'; division: string; added: string[]; removed: string[]; options: DrawUpdateChoice[] }
  | { view: 'done'; division: string; label?: string };

/** One choice of the "what will change" step (#213): the safe one is `recommended`; Draw again is last. */
export interface DrawUpdateChoice { id: string; label: string; changes: string[]; recommended: boolean; warning: string }

export interface RegenerateInput {
  open: boolean;
  /** Changes whenever the body and buttons were drawn afresh. */
  key: number;
  title: string;
  /** For 'confirm': the division as continueRegenerateDivision() read it (Regenerate passes it on). */
  content: RegenerateContent | null;
}

export const REGENERATE_TEXTS = {
  title: 'Regenerate Division',
  close: '×',
  closeLabel: 'Close',
  intro: 'Select one generated division. Other divisions will remain unchanged.',
  cancel: 'Cancel',
  continue: 'Continue',
  rebuild: 'This will rebuild this division’s pools or bracket, Match Objects, court queues, Court Context, Results state, and Director progress.',
  others: 'All other divisions will remain unchanged.',
  regenerate: 'Regenerate',
  updateIntro: 'People were added or removed since this division was drawn. Pick what should happen; nothing changes until you press Update.',
  update: 'Update',
  draw: 'Draw',
  drawNew: 'This draws this division’s pools or bracket and adds its matches to its court’s queue.',
  done: ' successfully regenerated.',
  doneDetail: 'Pools/bracket, Match Objects, queues, Court Context, Results, and Director progress were updated. Other divisions were not changed.',
  ok: 'OK',
} as const;

/** An option's status label. */
export function regenerateStatusText(status: RegenerateStatus): string {
  return status === 'ready' ? 'Ready' : status === 'started' ? 'Matches Started' : status === 'new' ? 'Not drawn yet' : 'Not Generated';
}

/** An option's class (`regenerate-option ${ready?'':'disabled'}`: a ready one keeps the space). */
export function regenerateOptionClass(status: RegenerateStatus): string {
  return `regenerate-option ${status === 'ready' || status === 'new' ? '' : 'disabled'}`;
}

// ------------------------------------------------------------------------------ cloud modal

/** One detail box: a label and its value (a test ID on the value where the markup had one). */
export interface CloudDetail {
  label: string;
  value: string;
  testId?: string;
}

/** A box of the snapshot analysis: a label, a size, an optional summary line. */
export interface CloudSizeBox {
  label: string;
  value: string;
  summary?: string;
}

export interface SnapshotAnalysisView {
  total: string;
  analyzed: string;
  breakdown: CloudSizeBox[];
  largest: CloudSizeBox[];
}

/** An entry box of the action history (historyEntryCard()): none, or its heading, line and changes. */
export type HistoryEntryView = { title: string; entry: null } | { title: string; entry: { heading: string; line: string; changes: string } };

export interface HistoryCourtView {
  court: string;
  /** The entry count, printed as it is (not through esc()). */
  entries: string;
  total: string;
  average: string;
  largest: string;
  cards: HistoryEntryView[];
}

export type CloudBody =
  /** link: as shown; copy: what Copy Link copies (the link itself); qr: the QR code image's address. */
  | { kind: 'access'; link: string; copy: string; qr: string; canEditSlug?: boolean; slug?: string }
  | {
    kind: 'diagnostics';
    details: CloudDetail[];
    /** null: none recorded yet (the message instead). */
    analysis: SnapshotAnalysisView | null;
    history: HistoryCourtView[];
    /** Work is queued and the device may save: "Retry queued save". */
    retry: boolean;
    /** Owner decision 20: this device's test tools (the sample-data buttons) are on. */
    testTools?: boolean;
    /** #184: this staff device records its day (app/modules/recorder); absent for a spectator, who records nothing. */
    recording?: boolean;
    /** Issue #26: a staff device of this tournament: "Delete tournament". */
    canDelete?: boolean;
  }
  | { kind: 'file'; same: boolean; details: CloudDetail[]; message: string }
  /** F37 (#88): a Replace from a tournament file met another device's save. */
  | { kind: 'replace-conflict'; fileName: string }
  | GrandChampionQuestionBody
  | DeleteBody;

/**
 * #86: a question about a grand champion (who withdraws and how; a source division corrected after
 * it started), worked out by app/js/01-grand-champion.js: a message and its choices, the first
 * primary one focused. Closing the dialog decides nothing.
 */
export interface GrandChampionQuestionBody {
  kind: 'grand-champion';
  message: string;
  choices: { id: string; label: string; primary?: boolean }[];
}

/** Issue #26: Delete tournament (staff only), asked in a dialog of its own. */
export interface DeleteBody {
  kind: 'delete';
  /** The tournament's name as the header shows it (the name to type; see deleteRequiredName()). */
  name: string;
  /** Devices connected right now, this one included (the live presence list). */
  devices: number | null;
  libraryId?: string;
  /** The delete request is on its way: nothing can be pressed twice. */
  busy: boolean;
  /** Why the last try did not delete (empty: none). */
  error: string;
}

export interface CloudInput {
  /** A new key for every openCloudModal() (a new modal at the end of <body>). */
  key: number;
  title: string;
  body: CloudBody;
}

export const CLOUD_TEXTS = {
  eyebrow: 'KSM Cloud',
  close: 'Close',
  copyLink: 'Copy Link',
  copied: 'Tournament link copied',
  qrAlt: 'Tournament access QR code',
  scan: 'Scan to open the tournament in Spectator mode.',
  overlayOptions: 'Stream overlay options',
  overlayIntro: 'Copy the overlay link from the TV menu, then add options to it, for example ?red=left&pos=top',
  overlayList: [
    'red=left: Red on the left (default: right)',
    'pos=top: bar at the top (default: bottom)',
    'y=NN: PRISM portrait widget, height of the bar in % (default: 74)',
    'band=1 or band=0: force that mode on or off (default: automatic)',
  ],
  snapshotHeading: 'Snapshot Analysis',
  historyHeading: 'Action History Analysis',
  readOnly: 'Read-only diagnostics. Scoring, undo, redo, saving, and synchronization are unchanged.',
  noAnalysis: 'No snapshot analysis has been recorded yet. Make a change or press Save Now.',
  total: 'Total snapshot',
  analyzed: 'Analyzed',
  breakdown: 'State breakdown',
  largestPaths: 'Largest nested paths',
  entries: 'Entries',
  totalHistory: 'Total history',
  averageEntry: 'Average entry',
  largestEntry: 'Largest entry',
  noEntry: 'No entry',
  downloadAnalysis: 'Download snapshot analysis',
  downloadHistory: 'Download action history sample',
  retry: 'Retry queued save',
  deleteTournament: 'Delete tournament',
  cancel: 'Cancel',
  replace: 'Replace open tournament',
  replaceAnyway: 'Replace anyway',
  replaceConflict: (file: string) => `Replace anyway puts ${file} on every device again: the other device's change is lost. Cancel keeps the other device's version: the file is not loaded.`,
  loadNew: 'Load as new tournament',
} as const;

// ------------------------------------------------------------------------------ Lineup (#216)

/** One team of the pairing in the court Lineup dialog (openLineupDialog(), app/modules/court/team-lineup.ts). */
export interface LineupSideInput {
  team: string;
  /** The team's registered members (listed first, then any typed name). */
  members: string[];
  /** Names on another team's roster in the division -> that team (a warning, not a block). */
  others: Record<string, string>;
  /** The pairing's positions and who is named now ('' = no one named). */
  positions: { position: string; label: string; name: string }[];
}
export interface LineupInput {
  open: boolean;
  key?: number;
  white?: LineupSideInput;
  red?: LineupSideInput;
}

export const LINEUP_TEXTS = {
  title: 'Lineup',
  sub: 'Who fights in this match only. The roster in Registration is not changed.',
  noOne: 'no one named',
  save: 'Save lineup',
  cancel: 'Cancel',
} as const;

/** The warning for a name on another team's roster ('' when there is none). */
export function lineupWarning(side: LineupSideInput, name: string): string {
  const n = name.trim();
  if (!n || side.members.includes(n)) return '';
  const team = side.others[n];
  return team ? `${n} is on ${team}'s roster.` : '';
}

// ------------------------------------------------------------------------------ all

/** The window event legacy dispatches when it asks for the dialogs (app/js/44-react-shell.js). */
export const DIALOGS_EVENT = 'ksm:shell-dialogs';

export interface DialogsInput {
  fusen: FusenInput;
  lineup?: LineupInput;
  validation: ValidationInput;
  regenerate: RegenerateInput;
  /** The cloud modal, or null when there is none. */
  cloud: CloudInput | null;
}

/** Nothing published yet: the static markup (every dialog hidden, empty bodies, no cloud modal). */
export const EMPTY_DIALOGS: DialogsInput = {
  fusen: { open: false },
  lineup: { open: false },
  validation: { open: false, key: 0, title: VALIDATION_TEXTS.failed, content: null },
  regenerate: { open: false, key: 0, title: REGENERATE_TEXTS.title, content: null },
  cloud: null,
};

/** Owner decision 20 (#29): Developer Tools' switch for this device's test tools. */
export function testToolsLabel(on: boolean | undefined): string {
  return on ? 'Hide test tools' : 'Show test tools';
}

/** #184: Developer Tools' switch for this device's recording. */
export function recordingLabel(on: boolean): string {
  return on ? 'Stop recording on this device' : 'Start recording on this device';
}

// ------------------------------------------------------------------------------ delete (issue #26)

export const DELETE_TEXTS = {
  title: 'Delete Tournament',
  warning: 'This cannot be undone. The tournament, its results and its Tournament Library entry are removed from the server for good.',
  disconnect: 'Every device connected to it is disconnected and returned to the Tournament Library.',
  backup: 'Download a backup first',
  backupHint: 'Saves the tournament as a .ksm file you can load again later (Tournament Library, Load Tournament File).',
  label: 'Type the tournament name to confirm',
  cancel: 'Cancel',
  delete: 'Delete tournament',
  deleting: 'Deleting…',
  /** Shown when the tournament has no name to type. */
  untitled: 'Untitled tournament',
} as const;

/** What must be typed: the tournament's name without surrounding spaces (a nameless one: "Untitled tournament"). */
export function deleteRequiredName(name: string): string {
  const trimmed = name.trim();
  return trimmed || DELETE_TEXTS.untitled;
}

/** The typed text confirms the delete: the name exactly, case-sensitive, ignoring spaces around it. */
export function deleteNameMatches(name: string, typed: string): boolean {
  return typed.trim() === deleteRequiredName(name);
}

/** Delete tournament can be pressed: the name is typed and no request is on its way. */
export function deleteEnabled(name: string, typed: string, busy: boolean): boolean {
  return !busy && deleteNameMatches(name, typed);
}

/** "3 devices are connected right now (this one included)." */
export function deleteDevicesText(devices: number | null): string {
  if (devices === null) return 'Other devices may be connected to this tournament.';
  if (devices <= 1) return 'No other device is connected right now.';
  return `${devices} devices are connected right now, this one included.`;
}
