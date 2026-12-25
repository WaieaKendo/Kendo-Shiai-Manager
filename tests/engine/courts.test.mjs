import { courtStillUsedBy, drawLeavesCourtFree, finalsOf, finalsOnCenterCourt, guestOnCenterCourt, splitByMoves } from '../../app/engine/index.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { COURTS, MAIN_COURTS, activeCourts, isCourt, normalizeCourt, otherCourts, byCourt, courtName, courtSettingKey } from '../../app/engine/courts.ts';
import { parseRoutePath, routePath } from '../../app/engine/routes.ts';

test('#119: the list of courts, and what counts as one', () => {
  assert.deepEqual([[...COURTS], [...MAIN_COURTS]], [['A', 'B', 'C'], ['A', 'B']]);
  assert.deepEqual(['A', 'B', 'C', 'a', 'D', 'split', '', null, undefined].map(isCourt), [true, true, true, false, false, false, false, false, false]);
  assert.deepEqual(['b', 'B', 'c', 'a', '', null, 'x', 'split'].map(normalizeCourt), ['B', 'B', 'C', 'A', 'A', 'A', 'A', 'A']);
  assert.deepEqual(MAIN_COURTS.map(c => otherCourts(c, activeCourts(null))), [['B'], ['A']]);
  assert.deepEqual(otherCourts('B', activeCourts({ centerCourt: 'Enabled' })), ['A', 'C']);
  assert.equal(courtName('B'), 'Court B');
  assert.deepEqual([courtName('C'), courtName('C', { court3Name: '  ' }), courtName('C', { court3Name: ' Main Hall ' })], ['Center Court', 'Center Court', 'Main Hall']);
});

test('#119: the third court is in use only when Setup has it on', () => {
  for (const off of [undefined, null, {}, { centerCourt: 'Disabled' }, { centerCourt: '' }]) assert.deepEqual([...activeCourts(off)], ['A', 'B']);
  assert.deepEqual([...activeCourts({ centerCourt: 'Enabled' })], ['A', 'B', 'C']);
});

test('#119: a value per court is a new one each time', () => {
  const lists = byCourt(() => []);
  assert.deepEqual(lists, { A: [], B: [] });
  assert.notEqual(lists.A, lists.B);
});

test('#119: the saved names of a court\'s settings stay as they are', () => {
  assert.deepEqual(['RedSide', 'TvRedSide', 'TimerSound', 'TimerEnabled'].flatMap(s => COURTS.map(c => courtSettingKey(c, s))),
    ['RedSide', 'TvRedSide', 'TimerSound', 'TimerEnabled'].flatMap(s => [1, 2, 3].map(n => `court${n}${s}`)));
  assert.equal(courtSettingKey(undefined, 'RedSide'), 'court1RedSide');
});

test('#119: every court has its links; another letter has none', () => {
  for (const screen of ['court', 'tv', 'overlay']) {
    for (const court of COURTS) assert.deepEqual(parseRoutePath(routePath({ screen, id: 'abc', court })), { screen, id: 'abc', court });
    assert.deepEqual(parseRoutePath(`/t/abc/${screen}/z`), { screen: 'invalid' });
  }
  assert.deepEqual(parseRoutePath('/t/abc/tv'), { screen: 'tv', id: 'abc', court: 'A' });
});

test('courtStillUsedBy: anything on a court, finished or not (#119: the third court is not switched off under it)', () => {
  const bout = (elimNodeId, court, done) => ({ singleElim: true, elimNodeId, court, done });
  const on = over => courtStillUsedBy({ divisions: ['Open'], divisionCourts: { Open: 'A' }, allMatches: { Open: [bout('SF1', 'A', true), bout('SF2', 'A', false)] }, ...over }, 'C');
  assert.equal(on({}), null);
  assert.equal(on({ divisionCourts: { Open: 'C' }, allMatches: {} }), 'Open', 'a division set on it, not drawn yet');
  assert.equal(on({ divisionCourts: { Open: 'C' }, allMatches: { Open: [bout('F', 'C', true)] } }), 'Open', 'finished: it can be drawn again');
  assert.equal(on({ allMatches: { Open: [bout('SF1', 'A', false), bout('SF2', 'C', true)] } }), 'Open', 'a finished match can be opened again');
  assert.equal(on({ matchCourts: { Open: { 'elim:F': 'C' } } }), 'Open', 'a place moved to it whose bout is not made yet');
  assert.equal(on({ grandChampions: [{ id: 'gc:1', court: 'C' }] }), 'gc:1');
  assert.equal(on({ teamDivisions: [{ id: 'team' }], divisionCourts: { team: 'C' } }), 'team');
  assert.equal(on({ allMatches: { Open: {} }, grandChampions: {} }), null, 'odd shapes count as empty: it runs inside a save');
  assert.equal(on({ divisionCourts: { Open: 'A', Removed: 'C' } }), null, 'a division that is not in use does not hold it');
});

test('finalsOf / guestOnCenterCourt: the Finals the third court takes, and when it goes on to another (#119)', () => {
  assert.deepEqual([{}, { centerCourtFinals: 'Enabled' }, { centerCourt: 'Enabled', centerCourtFinals: 'Enabled' }, null].map(finalsOnCenterCourt), [false, false, true, false], 'only while the third court is on');
  const st = { divisionCourts: { Open: 'split', Home: 'C' }, matchCourts: { Open: { 'elim:F': 'C' } },
    singleElimNodes: { Open: [{ id: 'SF1', round: 'Semifinal', court: 'A' }, { id: 'F', round: 'Final', court: 'A' }] },
    teamBracketNodes: { Team: [{ id: 'T3', round: 'Final', court: 'B' }] } };
  assert.deepEqual(finalsOf(st, 'Open'), [{ key: 'elim:F', drawn: 'A' }], 'the court it was drawn on, not the one it was moved to');
  assert.deepEqual(finalsOf(st, 'Team'), [{ key: 'team:T3', drawn: 'B' }]);
  assert.deepEqual(finalsOf(st, 'Round robin'), []);
  assert.deepEqual([['Open', 'C'], ['Open', 'A'], ['Home', 'C'], ['Not set', 'C']].map(([d, c]) => guestOnCenterCourt(st, d, c)), [true, false, false, true]);
  const bracket = court => [{ singleElim: true, elimNodeId: 'SF1', court: 'A' }, { singleElim: true, elimNodeId: 'F', court }];
  assert.deepEqual(['A', 'B', 'C'].map(c => splitByMoves({ Open: { 'elim:F': c } }, 'Open', bracket(c))), [false, true, true], 'each court gets its own queue');
  const waiting = [{ court: 'C', white: '', red: '' }], here = m => m.court === 'C';
  assert.equal(drawLeavesCourtFree([], waiting, here), false, 'an ordinary bracket keeps its court');
  assert.equal(drawLeavesCourtFree([], waiting, here, true), true, 'a visiting one does not');
  assert.equal(drawLeavesCourtFree([], [{ ...waiting[0], done: true }], here, true), false, 'a finished division stays on screen');
});
