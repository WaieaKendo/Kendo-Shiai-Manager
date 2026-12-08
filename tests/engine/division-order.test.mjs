// app/engine/division-lists.ts (issue #200, PR A): the optional combined running order
// (`state.divisionOrder`: individual division names and team division ids). Absent = today's order
// (individuals, then team events); read leniently; a rename and a removal keep it in step.
import test from 'node:test';
import assert from 'node:assert/strict';
import { orderedDivisions, removedDivision } from '../../app/engine/division-lists.ts';
import { renamedDivisionState } from '../../app/engine/divisions.ts';

const ALL = ['Kids', 'Juniors', 'Masters', 'team-1', 'team-2'];

test('without a saved order the default order is returned unchanged (old tournaments)', () => {
  for (const order of [undefined, null, [], 'x', 7]) assert.deepEqual(orderedDivisions(ALL, order), ALL);
  const copy = orderedDivisions(ALL);
  assert.notEqual(copy, ALL, 'a new array, the input is never handed back');
});

test('a full order puts a team event first, in the middle or last', () => {
  assert.deepEqual(orderedDivisions(ALL, ['team-1', 'Kids', 'Juniors', 'Masters', 'team-2']), ['team-1', 'Kids', 'Juniors', 'Masters', 'team-2']);
  assert.deepEqual(orderedDivisions(ALL, ['Kids', 'team-1', 'Juniors', 'Masters', 'team-2']), ['Kids', 'team-1', 'Juniors', 'Masters', 'team-2']);
  assert.deepEqual(orderedDivisions(ALL, ['Masters', 'Juniors', 'Kids', 'team-2', 'team-1']), ['Masters', 'Juniors', 'Kids', 'team-2', 'team-1']);
});

test('a partial order: the named divisions first, the rest in their default order', () => {
  assert.deepEqual(orderedDivisions(ALL, ['team-2', 'Juniors']), ['team-2', 'Juniors', 'Kids', 'Masters', 'team-1']);
});

test('stale ids, repeats and non-strings in the saved order are skipped', () => {
  assert.deepEqual(orderedDivisions(ALL, ['gone', 'Kids', 'Kids', null, 42, 'team-1']), ['Kids', 'team-1', 'Juniors', 'Masters', 'team-2']);
});

test('a division the order does not name is appended (one added after the order was saved)', () => {
  assert.deepEqual(orderedDivisions([...ALL, 'Seniors'], ['team-1', 'Kids', 'Juniors', 'Masters', 'team-2']), ['team-1', 'Kids', 'Juniors', 'Masters', 'team-2', 'Seniors']);
});

const st = over => ({ divisions: ['Kids', 'Juniors', 'Masters'], divisionTypes: { Kids: 'Round Robin' }, divisionCourts: { Kids: 'A' }, ...over });

test('a rename rewrites the name in the order; team ids are untouched; no order stays no order', () => {
  const s = st({ divisionOrder: ['team-1', 'Kids', 'Juniors'] });
  const frozen = JSON.stringify(s);
  assert.deepEqual(renamedDivisionState(s, 'Kids', 'Under 12').divisionOrder, ['team-1', 'Under 12', 'Juniors']);
  assert.equal(JSON.stringify(s), frozen, 'the input is not changed');
  assert.ok(!('divisionOrder' in renamedDivisionState(st(), 'Kids', 'Under 12')), 'no order saved, none written');
  assert.ok(!('divisionOrder' in renamedDivisionState(st({ divisionOrder: ['team-1'] }), 'Kids', 'Under 12')), 'a name the order does not hold leaves it alone');
});

test('a rename onto a name already in the order keeps one entry (two devices\' divisions meeting)', () => {
  const s = st({ divisionOrder: ['Kids', 'team-1', 'Under 12'] });
  assert.deepEqual(renamedDivisionState(s, 'Kids', 'Under 12').divisionOrder, ['Under 12', 'team-1']);
});

test('removing a division takes it out of the order too, with or without its settings', () => {
  const s = st({ divisionOrder: ['Kids', 'team-1', 'Juniors', 'Masters'] });
  assert.deepEqual(removedDivision(s, 'Juniors').divisionOrder, ['Kids', 'team-1', 'Masters']);
  assert.deepEqual(removedDivision(s, 'Juniors', { keepSettings: true }).divisionOrder, ['Kids', 'team-1', 'Masters']);
  assert.deepEqual(removedDivision(s, 'ignored', { index: 0 }).divisionOrder, ['team-1', 'Juniors', 'Masters'], 'by index');
  assert.deepEqual(removedDivision(s, 'ignored', { index: -1 }).divisionOrder, ['Kids', 'team-1', 'Juniors'], 'by a negative index');
  assert.deepEqual(removedDivision(s, 'ignored', { index: -10 }).divisionOrder, ['team-1', 'Juniors', 'Masters'], 'a negative index below -length clamps to the first, as splice does');
  assert.deepEqual(removedDivision(s, 'ignored', { index: 9 }).divisionOrder, undefined, 'an index past the end removes nothing');
  assert.deepEqual(removedDivision(st({ divisionOrder: ['Kids'] }), 'Kids').divisionOrder ?? [], [], 'the last entry leaves an empty order, which reads as no order');
  assert.ok(!('divisionOrder' in removedDivision(st(), 'Juniors')), 'no order saved, none written');
});
