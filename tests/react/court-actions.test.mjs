import test from 'node:test';
import assert from 'node:assert/strict';
import { FUSEN_LABEL, STATIC_ACTIONS, courtActionsView, fusenButtonView, scoreButtons } from '../../app/react/features/court/actions-model.ts';
import { DEFAULT_COURT_ACTION_ICONS } from '../../app/react/shared/ui/branding.ts';

test('scoreButtons: each panel in the legacy order, test IDs and labels', () => {
  assert.deepEqual(scoreButtons('W'), [
    { testId: 'point-white-M', side: 'W', kind: 'point', letter: 'M', name: 'Men' },
    { testId: 'point-white-K', side: 'W', kind: 'point', letter: 'K', name: 'Kote' },
    { testId: 'point-white-D', side: 'W', kind: 'point', letter: 'D', name: 'Do' },
    { testId: 'point-white-T', side: 'W', kind: 'point', letter: 'T', name: 'Tsuki' },
    { testId: 'hansoku-white', side: 'W', kind: 'hansoku', letter: 'H', name: 'Hansoku' },
  ]);
  assert.deepEqual(scoreButtons('R').map(b => b.testId), ['point-red-M', 'point-red-K', 'point-red-D', 'point-red-T', 'hansoku-red']);
  assert.ok(scoreButtons('R').every(b => b.side === 'R'));
});

test('scoreButtons: every test ID once across both panels', () => {
  const ids = [...scoreButtons('W'), ...scoreButtons('R')].map(b => b.testId);
  assert.equal(new Set(ids).size, 10);
});

test('STATIC_ACTIONS: the static markup (Undo enabled, Redo disabled)', () => {
  assert.deepEqual(courtActionsView(STATIC_ACTIONS), { undo: { disabled: false, label: 'Undo' }, redo: { disabled: true, label: 'Redo' }, claim: null, lineup: false, lineupFusen: null });
});

test('courtActionsView: shows what updateUndoButton() published', () => {
  const input = { undo: { disabled: true, label: 'Undo' }, redo: { disabled: false, label: 'Redo' } };
  assert.deepEqual(courtActionsView(input), { ...input, claim: null, lineup: false, lineupFusen: null });
  const view = courtActionsView(input);
  view.undo.disabled = false;
  assert.equal(input.undo.disabled, true, 'does not share the published object');
});

test('courtActionsView: a match held by another device turns Undo and Redo off and names the holder (#215)', () => {
  const view = courtActionsView({ undo: { disabled: false, label: 'Undo' }, redo: { disabled: false, label: 'Redo' }, claim: { holder: 'Court Device 2' } });
  assert.deepEqual(view.claim, { holder: 'Court Device 2' });
  assert.equal(view.undo.disabled, true);
  assert.equal(view.redo.disabled, true);
  assert.equal(courtActionsView({ undo: { disabled: false, label: 'Undo' }, redo: { disabled: false, label: 'Redo' }, claim: { holder: '' } }).claim.holder, 'another device');
});

test('default action icons: the legacy undo arrow (64x64, two paths, first one round-joined)', () => {
  const { undo, fusen, next } = DEFAULT_COURT_ACTION_ICONS;
  assert.equal(undo.viewBox, '0 0 64 64');
  assert.deepEqual(undo.paths.map(p => p.round), [true, false]);
  assert.equal(undo.paths[0].d, 'M24 14H10v14');
  assert.equal(fusen, '⚑');
  assert.equal(next, '»');
});

test('fusenButtonView: "Fusen-sho", disabled while the court has no match (owner decision 4)', () => {
  assert.equal(FUSEN_LABEL, 'Fusen-sho');
  assert.deepEqual(fusenButtonView(true), { disabled: false, label: 'Fusen-sho' });
  assert.deepEqual(fusenButtonView(false), { disabled: true, label: 'Fusen-sho' });
});

test('courtActionsView: the court Lineup button and its one-tap fusen (#216), both off while another device holds the match', () => {
  const base = { undo: { disabled: false, label: 'Undo' }, redo: { disabled: true, label: 'Redo' } };
  const view = courtActionsView({ ...base, lineup: true, lineupFusen: { side: 'W', opponent: 'T2' } });
  assert.equal(view.lineup, true);
  assert.deepEqual(view.lineupFusen, { side: 'W', opponent: 'T2' });
  const held = courtActionsView({ ...base, lineup: true, lineupFusen: { side: 'W', opponent: 'T2' }, claim: { holder: 'X' } });
  assert.equal(held.lineup, false);
  assert.equal(held.lineupFusen, null);
});

// ---- #13 PR 2: the notice of matches moved to this court (names: tests/ksm_move.py) -----------------------
// input.moved = { notices: [{ division, divisionName, key, count, white, red, after, open }], blocked }
//   one notice per division; key/white/red name the match when count is 1; open: that division is on the screen.
// view.moved = { items: [{ division, key, text, go: null | { disabled, hint } }] }

const actions = { undo: { disabled: false, label: 'Undo' }, redo: { disabled: true, label: 'Redo' } };
const one = over => ({ division: 'elim', divisionName: 'Elim', key: 'elim:QF2', count: 1, white: 'P 3', red: 'P 4', after: 0, open: false, ...over });
const movedView = (notices, blocked = false) => courtActionsView({ ...actions, moved: { notices, blocked } }).moved.items;

test('#13: no moves, no notice key', () => {
  assert.equal(courtActionsView(actions).moved ?? null, null);
});

test('#13: one match, or a line per division', () => {
  assert.deepEqual(movedView([one()]), [{ division: 'elim', key: 'elim:QF2', text: 'Moved to this court: P 3 vs P 4 · Elim', go: { disabled: false, hint: '' } }]);
  assert.deepEqual(movedView([one({ count: 3 }), one({ division: 'kids', divisionName: 'Kids', count: 2 })]).map(i => i.text),
    ['3 matches moved to this court · Elim', '2 matches moved to this court · Kids']);
});

test('#13: other matches first are counted', () => {
  assert.match(movedView([one({ after: 1 })])[0].text, /after 1 match(?!es)/);
  assert.match(movedView([one({ after: 2 })])[0].text, /after 2 matches/);
});

test('#13: Go to match is off while the current match is under way', () => {
  assert.deepEqual(movedView([one()], true)[0].go, { disabled: true, hint: 'Finish this match first' });
});

test('#13: a division already open has no button', () => {
  const item = movedView([one({ open: true })])[0];
  assert.equal(item.go, null);
  assert.match(item.text, /Added to this court's queue/);
});
