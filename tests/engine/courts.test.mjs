import test from 'node:test';
import assert from 'node:assert/strict';
import { COURTS, isCourt, normalizeCourt, otherCourts, byCourt, courtName, courtSettingKey } from '../../app/engine/courts.ts';
import { parseRoutePath, routePath } from '../../app/engine/routes.ts';

test('#119: the list of courts, and what counts as one', () => {
  assert.deepEqual([...COURTS], ['A', 'B']);
  assert.deepEqual(['A', 'B', 'a', 'C', 'split', '', null, undefined].map(isCourt), [true, true, false, false, false, false, false, false]);
  assert.deepEqual(['b', 'B', 'a', '', null, 'x', 'split'].map(normalizeCourt), ['B', 'B', 'A', 'A', 'A', 'A', 'A']);
  assert.deepEqual(COURTS.map(c => otherCourts(c)), [['B'], ['A']]);
  assert.equal(courtName('B'), 'Court B');
});

test('#119: a value per court is a new one each time', () => {
  const lists = byCourt(() => []);
  assert.deepEqual(lists, { A: [], B: [] });
  assert.notEqual(lists.A, lists.B);
});

test('#119: the saved names of a court\'s settings stay as they are', () => {
  assert.deepEqual(['RedSide', 'TvRedSide', 'TimerSound', 'TimerEnabled'].flatMap(s => COURTS.map(c => courtSettingKey(c, s))),
    ['court1RedSide', 'court2RedSide', 'court1TvRedSide', 'court2TvRedSide', 'court1TimerSound', 'court2TimerSound', 'court1TimerEnabled', 'court2TimerEnabled']);
  assert.equal(courtSettingKey(undefined, 'RedSide'), 'court1RedSide');
});

test('#119: every court has its links; another letter has none', () => {
  for (const screen of ['court', 'tv', 'overlay']) {
    for (const court of COURTS) assert.deepEqual(parseRoutePath(routePath({ screen, id: 'abc', court })), { screen, id: 'abc', court });
    assert.deepEqual(parseRoutePath(`/t/abc/${screen}/z`), { screen: 'invalid' });
  }
  assert.deepEqual(parseRoutePath('/t/abc/tv'), { screen: 'tv', id: 'abc', court: 'A' });
});
