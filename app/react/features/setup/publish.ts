// The Setup screen's input, built from the store's tournament state plus the engine's helpers (was
// ksmSetupDivisionsData() and the header data in app/js/42-react-setup.js). Same output as the
// legacy builders gave, which tests/golden/setup/*.json (recorded from the legacy renderer) pin;
// text is what esc() showed (ksmText(), String(x||'')). The state is a parameter: Setup.tsx reads
// it from the store (useStoreSelector), so nothing publishes the input any more. The engine's
// helpers are still called through shared/legacy.ts.
import { CENTER_COURT } from '../../../engine/courts.ts';
import { setupRunningOrder } from '../../../engine/division-lists.ts';
import { courtLabel, courtsInUse, legacy } from '../../shared/legacy.ts';
import type { TournamentSliceState } from '../../../store/slices/tournament.ts';
import type { SetupDivisionRowInput, SetupDivisionsInput, SetupHeaderInput, SetupTeamEventRowInput } from './setup-model.ts';

/** The part of the store's tournament state the divisions table reads (and so the part Setup.tsx selects). */
export type SetupDivisionsState = Pick<TournamentSliceState, 'divisions' | 'divisionTypes' | 'divisionCourts' | 'hiddenPresets' | 'divisionRenames' | 'allMatches' | 'teamDivisions' | 'divisionOrder' | 'settings'>;

/**
 * renderDivisionSetup() (01) as data, as the removed divisionSetupRow() read it.
 * Issue #31 (was: the presets in their order, then the enabled custom divisions): the enabled
 * divisions in their running order (state.divisions: the order generation, each court's division
 * dropdown, Continue and the TV's Up next use), each with whether it can move up / down, then the
 * switched-off presets in their order, then (owner decision 12) the switched-off custom divisions:
 * switching one off keeps its format and court in state (toggleDivision()), so a custom division
 * with a format that is not in state.divisions is listed, unchecked, until × removes it.
 * Issue #200: the team events are rows too, placed among the enabled divisions by state.divisionOrder.
 * Issue #25: a renamed preset is still a preset (no ×, listed among the presets when switched
 * off) under its new name, and its old name is not listed again (ksmDivisionPresetNames()).
 */
export function ksmSetupDivisionsData(state: SetupDivisionsState): SetupDivisionsInput {
  const text = legacy('ksmText');
  const removeBlocked = legacy('ksmDivisionRemoveBlocked');
  const presets = legacy('ksmDivisionPresetNames')();
  const preset = (d: string): boolean => presets.includes(d);
  const on = state.divisions;
  const order = setupRunningOrder(state);
  const teamRow = (d: string, move: SetupTeamEventRowInput['move']): SetupTeamEventRowInput => ({
    kind: 'team', division: d, name: text(state.teamDivisions?.find(t => t.id === d)?.name), enabled: true, custom: false, move,
  });
  const row = (d: string, enabled: boolean, custom: boolean, move: SetupDivisionRowInput['move']): SetupDivisionRowInput => ({
    division: String(d ?? ''), name: text(d), enabled: !!enabled, custom: !!custom,
    format: state.divisionTypes[d] ?? null, court: state.divisionCourts[d] || 'A', move, removable: true, removeBlocked: removeBlocked(d),
  });
  // Owner request: any division can be removed before its draw; a removed preset is hidden for this
  // tournament (state.hiddenPresets) until "Restore standard divisions".
  const hidden = state.hiddenPresets || [];
  const off = presets.filter(d => !on.includes(d) && !hidden.includes(d));
  const customOff = Object.keys(state.divisionTypes || {}).filter(d => d && !preset(d) && !on.includes(d) && d !== 'Team Tournament' && d !== 'Exhibition Matches');
  return {
    rows: [
      ...order.map((d, i) => {
        const move = { up: i > 0, down: i < order.length - 1 };
        return on.includes(d) ? row(d, true, !preset(d), move) : teamRow(d, move);
      }),
      ...off.map(d => row(d, false, false, null)),
      ...customOff.map(d => row(d, false, true, null)),
    ],
    ...(courtsInUse().length > 2 ? { thirdCourt: courtLabel(CENTER_COURT) } : {}),
    hiddenPresets: presets.filter(d => hidden.includes(d) && !on.includes(d)).length,
  };
}

/**
 * syncSetupHeader() (30) as data: the name field's value (the island shows 'Kendo Tournament'
 * when it is empty), given the store's tournament.settings.tName (#15 PR 8).
 */
export function ksmSetupHeaderData(tName: string | undefined): SetupHeaderInput {
  return { name: String(tName ?? '') };
}
