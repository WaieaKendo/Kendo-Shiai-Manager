// The Setup screen's islands: the rows of the Individual Divisions table (#divisionSetupRows)
// and the tournament name in the hero (#setupTournamentName), with the same elements, classes
// and test IDs as the legacy divisionSetupRow() / syncSetupHeader() drew, so the Setup CSS and
// every test apply unchanged; tests/golden/setup pins them. renderDivisionSetup() and
// syncSetupHeader() (app/js) signal (ksm:setup-divisions, ksm:setup-header); the islands read the store (publish.ts builds the input).
//
// The rows' controls run the inline handlers' code on the same native event: Enabled's and the
// selects' change event (not React's onChange, which for a checkbox runs on click, before the
// document's input/change listeners and before the browser fires change) calls
// toggleDivision(d, checked), setDivisionFormat(d, value), setDivisionCourt(d, value); × calls
// ksmRemoveSetupDivision(d) (removeDivision(state.divisions.indexOf(d))). Every new input draws
// fresh rows (keyed by the input), as the legacy innerHTML did: a row's control loses the focus
// when the table is redrawn, which keeps a staff device's live-update deferral (it waits while a
// field has the focus) as it was. The table has no text fields; the Setup fields being typed in
// are legacy markup and are never redrawn.
// Issue #25: every row has Rename, which turns the name into a text field (Save / Enter, Cancel /
// Escape); ksmRenameSetupDivision() (42-) renames or says why not, and the reason is shown in the
// row (role="alert"). The open rename lives outside the rows (renameEdit below), so a redraw keeps
// the typed text and, while the field has the focus, gives it back.
// No colors or images of its own: the Setup CSS and theme tokens.
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useStoreSelector, windowStore } from '../../../store/react.ts';
import type { RootState } from '../../../store/store.ts';
import { ksmSetupDivisionsData, ksmSetupHeaderData, type SetupDivisionsState } from './publish.ts';
import {
  courtOptions, CUSTOM_TEXT, SETUP_DIVISIONS_EVENT, SETUP_HEADER_EVENT, FORMAT_OPTIONS, MOVE_TEXTS, REMOVE_TEXT, RENAME_TEXTS, TEAM_EVENT_TEXT,
  moveLabel, renameEditReducer, renameFieldLabel, renameLabel, setupDivisionRowView, setupHeaderText, teamCourtText,
  type RenameAction, type RenameEdit, type SetupDivisionRowView, type SetupTeamEventRowInput,
} from './setup-model.ts';

export { SETUP_DIVISIONS_EVENT, SETUP_HEADER_EVENT };

interface SetupWindow {
  /** Mirrors of what the islands draw, for tests/golden-setup-test.py; nothing reads them in the app. */
  ksmSetupDivisionsInput?: unknown;
  ksmSetupHeaderInput?: unknown;
  toggleDivision?: (division: string, on: boolean) => unknown;
  setDivisionFormat?: (division: string, value: string) => unknown;
  setDivisionCourt?: (division: string, value: string) => unknown;
  ksmRemoveSetupDivision?: (division: string) => unknown;
  ksmRestoreStandardDivisions?: () => unknown;
  ksmMoveSetupDivision?: (division: string, direction: 'up' | 'down') => unknown;
  /** Issue #25: renames the division; why not (nothing changed), or null. */
  ksmRenameSetupDivision?: (division: string, name: string) => string | null;
  /** Issue #25: why the division cannot be renamed at all (after the draw), or null. */
  ksmDivisionRenameBlocked?: (division: string) => string | null;
}

const setupWindow = (): SetupWindow => window as unknown as SetupWindow;

/** A counter of the legacy signal (renderDivisionSetup() / syncSetupHeader()): a signal redraws even when the store did not change. */
function signalOf(event: string) {
  let count = 0;
  const listeners = new Set<() => void>();
  window.addEventListener(event, () => { count++; listeners.forEach(l => l()); });
  return {
    subscribe: (onChange: () => void): (() => void) => { listeners.add(onChange); return () => { listeners.delete(onChange); }; },
    snapshot: (): number => count,
  };
}
const divisionsSignal = signalOf(SETUP_DIVISIONS_EVENT);
const headerSignal = signalOf(SETUP_HEADER_EVENT);

/**
 * The table reads the store when a signal comes (renderDivisionSetup()), not on every store change: a redraw
 * remounts the rows, and a row's control must keep the focus after its own change (a staff device's live-update
 * deferral waits while a field has the focus). Subscribing would redraw on unrelated changes and on the very
 * change the control just made.
 */
const readDivisionsState = (): SetupDivisionsState => {
  const store = windowStore();
  if (!store) throw new Error('Setup: no store (window.KSMStore is set by app.js)');
  return store.getState().tournament;
};
const selectTournamentName = (s: RootState): string | undefined => s.tournament.settings.tName;

// One key per input: a new input (a signal) draws new rows.
const publishKeys = new WeakMap<object, number>();
let lastKey = 0;
function keyOf(input: object): number {
  let key = publishKeys.get(input);
  if (key === undefined) {
    key = ++lastKey;
    publishKeys.set(input, key);
  }
  return key;
}

/** A native change listener on the element (what an inline onchange did). */
function useChange<T extends HTMLInputElement | HTMLSelectElement>(handler: (el: T) => void) {
  const ref = useRef<T>(null);
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const change = () => latest.current(el);
    el.addEventListener('change', change);
    return () => el.removeEventListener('change', change);
  }, []);
  return ref;
}

// Issue #31: a move redraws every row (a new publish); the focus goes back to the moved division's
// button (the other one when it is now disabled), so the keyboard keeps its place.
let focusAfterMove: { division: string; direction: 'up' | 'down' } | null = null;

/** `label`: the row's name in the buttons' accessible names; `testId`: their test IDs' prefix. */
function MoveButtons({ row, label, testId }: { row: Pick<SetupDivisionRowView, 'division' | 'move'>; label: string; testId: string }) {
  const up = useRef<HTMLButtonElement>(null);
  const down = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const wanted = focusAfterMove;
    if (!wanted || wanted.division !== row.division) return;
    focusAfterMove = null;
    const first = wanted.direction === 'up' ? up.current : down.current;
    const other = wanted.direction === 'up' ? down.current : up.current;
    (first && !first.disabled ? first : other)?.focus();
  }, [row.division]);
  if (!row.move) return null;
  const move = (direction: 'up' | 'down') => {
    focusAfterMove = { division: row.division, direction };
    setupWindow().ksmMoveSetupDivision?.(row.division, direction);
  };
  return (
    <span className="setup-division-move">
      <button ref={up} type="button" className="setup-move-btn" disabled={!row.move.up} aria-label={moveLabel(label, 'up')}
        title={moveLabel(label, 'up')} onClick={() => move('up')} data-testid={`${testId}-up`}>{MOVE_TEXTS.up}</button>
      <button ref={down} type="button" className="setup-move-btn" disabled={!row.move.down} aria-label={moveLabel(label, 'down')}
        title={moveLabel(label, 'down')} onClick={() => move('down')} data-testid={`${testId}-down`}>{MOVE_TEXTS.down}</button>
    </span>
  );
}

// Issue #25: the open rename (one row at a time), kept outside the rows: every publish draws new
// rows, and the typed text must survive it.
let renameEdit: RenameEdit | null = null;
// The rename field had the focus when it was last drawn (a redraw gives it back).
let renameFocused = false;
// After Save or Cancel, the focus goes to this division's Rename button.
let focusAfterRename: string | null = null;
const renameListeners = new Set<() => void>();
function dispatchRename(action: RenameAction) {
  renameEdit = renameEditReducer(renameEdit, action);
  renameListeners.forEach(l => l());
}
const subscribeRename = (onChange: () => void): (() => void) => {
  renameListeners.add(onChange);
  return () => { renameListeners.delete(onChange); };
};
const renameSnapshot = (): RenameEdit | null => renameEdit;

function saveRename(division: string) {
  const draft = renameEdit?.division === division ? renameEdit.draft : division;
  const error = setupWindow().ksmRenameSetupDivision?.(division, draft) ?? null;
  if (!error) focusAfterRename = draft.trim() || division;
  dispatchRename({ type: 'saved', error });
}
function cancelRename(division: string) {
  focusAfterRename = division;
  dispatchRename({ type: 'cancel' });
}

function RenameField({ row, edit }: { row: SetupDivisionRowView; edit: RenameEdit }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = input.current;
    if (!el || !renameFocused) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  // A refused Save gives the focus back to the field, so the name can be corrected at once.
  useEffect(() => { if (edit.error) input.current?.focus(); }, [edit.error]);
  return (
    <span className="setup-rename">
      <input ref={input} type="text" className="setup-rename-input" value={edit.draft} aria-label={renameFieldLabel(row.division)}
        aria-invalid={edit.error ? true : undefined} aria-describedby={edit.error ? 'setupRenameError' : undefined}
        onChange={e => dispatchRename({ type: 'draft', draft: e.target.value })}
        onFocus={() => { renameFocused = true; }}
        onBlur={e => { if (e.currentTarget.isConnected) renameFocused = false; }}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); saveRename(row.division); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelRename(row.division); }
        }}
        data-testid="setup-division-rename-input" />
      {' '}<button type="button" className="setup-rename-btn" onClick={() => saveRename(row.division)} data-testid="setup-division-rename-save">{RENAME_TEXTS.save}</button>
      {' '}<button type="button" className="setup-rename-btn" onClick={() => cancelRename(row.division)} data-testid="setup-division-rename-cancel">{RENAME_TEXTS.cancel}</button>
    </span>
  );
}

/** A row's name cell after the move buttons (#31): the name, "custom" and Rename (#25), or the rename field; a refusal below. */
function DivisionName({ row }: { row: SetupDivisionRowView }) {
  const edit = useSyncExternalStore(subscribeRename, renameSnapshot, () => null);
  const button = useRef<HTMLButtonElement>(null);
  const mine = edit && edit.division === row.division ? edit : null;
  useEffect(() => {
    if (focusAfterRename !== row.division || !button.current) return;
    focusAfterRename = null;
    button.current.focus();
  }, [row.division, mine]);
  const open = () => {
    renameFocused = true;
    dispatchRename({ type: 'open', division: row.division, blocked: setupWindow().ksmDivisionRenameBlocked?.(row.division) ?? null });
  };
  return (
    <>
      {mine?.open ? <RenameField row={row} edit={mine} /> : (
        <span className="setup-division-label">
          <b data-testid="setup-division-name">{row.name}</b>{row.custom && <>{' '}<span className="small">{CUSTOM_TEXT}</span></>}
          {' '}<button ref={button} type="button" className="setup-rename-btn" aria-label={renameLabel(row.division)} title={renameLabel(row.division)}
            onClick={open} data-testid="setup-division-rename">{RENAME_TEXTS.rename}</button>
        </span>
      )}
      {mine?.error && <div id="setupRenameError" role="alert" className="setup-rename-error" data-testid="setup-division-rename-error">{mine.error}</div>}
    </>
  );
}

/** divisionSetupRow(d, enabled, custom). The `checked` and `selected` attributes are printed as
 * the template printed them (defaultChecked, the select's defaultValue). Enabled rows have move
 * up / down buttons before the name (#31); every row has Rename after it (#25). */
function DivisionRow({ row, third }: { row: SetupDivisionRowView; third: string | undefined }) {
  const use = useChange<HTMLInputElement>(el => setupWindow().toggleDivision?.(row.division, el.checked));
  const format = useChange<HTMLSelectElement>(el => setupWindow().setDivisionFormat?.(row.division, el.value));
  const court = useChange<HTMLSelectElement>(el => setupWindow().setDivisionCourt?.(row.division, el.value));
  return (
    <tr data-testid="setup-division-row">
      <td><input ref={use} type="checkbox" role="switch" className="setup-switch" defaultChecked={row.enabled} aria-label={`Enabled — ${row.name}`} data-testid="setup-division-enabled" /></td>
      <td><MoveButtons row={row} label={row.division} testId="setup-division" /><DivisionName row={row} /></td>
      <td>
        <select ref={format} disabled={!row.enabled} defaultValue={row.formatSelected ?? undefined} data-testid="setup-division-format">
          {FORMAT_OPTIONS.map(f => <option key={f}>{f}</option>)}
        </select>
      </td>
      <td><div className="setup-court-cell">
        <select ref={court} disabled={!row.enabled} defaultValue={row.courtSelected ?? undefined} data-testid="setup-division-court">
          {courtOptions(third, row.court).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        {(row.custom || row.removable) && <><button className="setup-division-remove" onClick={() => setupWindow().ksmRemoveSetupDivision?.(row.division)} disabled={!!row.removeBlocked} title={row.removeBlocked || `Remove ${row.name}`} aria-label={`Remove ${row.name}`} data-testid="setup-division-remove">{REMOVE_TEXT}</button></>}
      </div></td>
    </tr>
  );
}

/**
 * Issue #200: a team event among the divisions. Only its place is set here; the Team divisions table below sets the rest,
 * so it is read live from the store: that table's edits do not redraw these rows (a name saved on blur must not replace
 * the button being clicked).
 */
function TeamEventRow({ row }: { row: SetupTeamEventRowInput }) {
  const team = useStoreSelector(s => s.tournament.teamDivisions?.find(t => t.id === row.division));
  const name = team?.name ?? row.name;
  return (
    <tr className="setup-team-event" data-testid="setup-team-event-row">
      <td />
      <td><MoveButtons row={row} label={name} testId="setup-team-event" />
        <span className="setup-division-label"><b data-testid="setup-team-event-name">{name}</b>{' '}<span className="small">{TEAM_EVENT_TEXT}</span></span>
      </td>
      <td>{team && `${team.teamFormat} • ${team.teamTournamentFormat}`}</td>
      <td>{team && teamCourtText(team.court)}</td>
    </tr>
  );
}

/** The contents of #divisionSetupRows (renderDivisionSetup()). */
export function SetupDivisionRows() {
  const signal = useSyncExternalStore(divisionsSignal.subscribe, divisionsSignal.snapshot, () => 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new signal is what makes a new input
  const input = useMemo(() => ksmSetupDivisionsData(readDivisionsState()), [signal]);
  useEffect(() => { setupWindow().ksmSetupDivisionsInput = input; }, [input]);
  const key = keyOf(input);
  return (
    <>
      {input.rows.map((row, i) => (row.kind === 'team'
        ? <TeamEventRow key={`${key}:${i}`} row={row} />
        : <DivisionRow key={`${key}:${i}`} row={setupDivisionRowView(row)} third={input.thirdCourt} />))}
      {(input.hiddenPresets ?? 0) > 0 && (
        <tr data-testid="setup-division-restore-row">
          <td colSpan={4}>
            <button type="button" className="secondary" onClick={() => setupWindow().ksmRestoreStandardDivisions?.()} data-testid="setup-division-restore">
              {`Restore standard divisions (${input.hiddenPresets})`}
            </button>
          </td>
        </tr>
      )}
    </>
  );
}

/** The contents of #setupTournamentName (syncSetupHeader()). */
export function SetupHeader() {
  const signal = useSyncExternalStore(headerSignal.subscribe, headerSignal.snapshot, () => 0);
  const tName = useStoreSelector(selectTournamentName);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `signal` only makes a new input
  const input = useMemo(() => ksmSetupHeaderData(tName), [tName, signal]);
  useEffect(() => { setupWindow().ksmSetupHeaderInput = input; }, [input]);
  return <>{setupHeaderText(input)}</>;
}
