// app/engine/division-lists.ts (issue #200, PR A): the optional combined running order
// (`state.divisionOrder`: individual division names and team division ids). Absent = today's order
// (individuals, then team events); read leniently; a rename and a removal keep it in step.
import test from 'node:test';
import assert from 'node:assert/strict';
import { orderedDivisions, removedDivision } from '../../app/engine/division-lists.ts';
import { renamedDivisionState } from '../../app/engine/divisions.ts';
// A namespace import: a missing export fails only its own tests, not the whole file.
import * as KSMDivisions from '../../app/engine/divisions.ts';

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

// ---- #200 part 2: the one move function behind every up / down button ----
// movedRunningOrder(state, visibleIds, id, 'up' | 'down') -> the lists that changed
// ({ divisions?, teamDivisions?, divisionOrder? }), {} when nothing moves. `state` holds `divisions`, `teamDivisions`
// and `divisionOrder`; `visibleIds` are the ids the pressed table shows (hidden ones are stepped over, keeping place).
const team = (id, order, over = {}) => ({ id, name: id.toUpperCase(), order, ...over });
const moving = (over = {}) => ({ divisions: ['Kids', 'Juniors', 'Masters'], teamDivisions: [team('t1', 0), team('t2', 1)], ...over });
const EVERY = ['Kids', 'Juniors', 'Masters', 't1', 't2'];
/** One move applied to the state (the input must not change). */
const move = (state, id, direction, visible = EVERY) => {
  const frozen = JSON.stringify(state);
  const changed = KSMDivisions.movedRunningOrder(state, visible, id, direction);
  assert.equal(JSON.stringify(state), frozen, 'the input is not changed');
  return { changed, next: { ...state, ...changed } };
};
const teamIds = st => [...st.teamDivisions].sort((a, b) => a.order - b.order).map(d => d.id);
const effective = st => orderedDivisions([...new Set([...st.divisions, ...teamIds(st)])], st.divisionOrder);
/** The combined order, and that both source lists agree with it. */
const assertOrder = (st, want) => {
  assert.deepEqual(effective(st), want);
  assert.deepEqual(st.divisions, want.filter(d => st.divisions.includes(d)), 'divisions is in the same relative order');
  assert.deepEqual(teamIds(st), want.filter(d => st.teamDivisions.some(t => t.id === d)), 'teamDivisions[].order is in the same relative order');
};

test('move: individuals among themselves with no order saved change only `divisions` (no field written)', () => {
  const { changed } = move(moving(), 'Juniors', 'up');
  assert.deepEqual(changed, { divisions: ['Juniors', 'Kids', 'Masters'] });
});

test('move: team events among themselves with no order saved change only their `order`; the stored array keeps its order', () => {
  const { changed, next } = move(moving(), 't2', 'up', ['t1', 't2']);
  assert.deepEqual(Object.keys(changed), ['teamDivisions']);
  assert.deepEqual(next.teamDivisions.map(d => [d.id, d.name, d.order]), [['t1', 'T1', 1], ['t2', 'T2', 0]]);
});

test('move: the first move across kinds writes the whole order, then a team event goes middle, first and last', () => {
  let { changed, next } = move(moving(), 't1', 'up');
  assert.deepEqual(changed.divisionOrder, ['Kids', 'Juniors', 't1', 'Masters', 't2']);
  assertOrder(next, ['Kids', 'Juniors', 't1', 'Masters', 't2']);
  ({ next } = move(next, 't1', 'up'));
  ({ next } = move(next, 't1', 'up'));
  assertOrder(next, ['t1', 'Kids', 'Juniors', 'Masters', 't2']);
  assert.deepEqual(move(next, 't1', 'up').changed, {}, 'the first cannot move up');
  for (let i = 0; i < 4; i++) ({ next } = move(next, 't1', 'down'));
  assertOrder(next, ['Kids', 'Juniors', 'Masters', 't2', 't1']);
  assert.deepEqual(move(next, 't1', 'down').changed, {}, 'the last cannot move down');
});

test('move: an individual moving past a team event writes the order too', () => {
  const { changed, next } = move(moving(), 'Masters', 'down');
  assert.deepEqual(changed.divisionOrder, ['Kids', 'Juniors', 't1', 'Masters', 't2']);
  assertOrder(next, ['Kids', 'Juniors', 't1', 'Masters', 't2']);
});

test('move: once an order exists, every kind of move updates it (it overrides the source lists)', () => {
  const saved = moving({ divisionOrder: ['t1', 'Kids', 'Juniors', 'Masters', 't2'] });
  const individual = move(saved, 'Juniors', 'up').next;
  assertOrder(individual, ['t1', 'Juniors', 'Kids', 'Masters', 't2']);
  assert.deepEqual(individual.divisionOrder, ['t1', 'Juniors', 'Kids', 'Masters', 't2']);
  const teams = move(saved, 't2', 'up', ['t1', 't2']).next;
  assertOrder(teams, ['t2', 'Kids', 'Juniors', 'Masters', 't1']);
  assert.deepEqual(teams.divisionOrder, ['t2', 'Kids', 'Juniors', 'Masters', 't1'], 'the team table trades places with the nearest team event');
});

test('move: a hidden team event is stepped over and keeps its place', () => {
  const saved = moving({ divisionOrder: ['Kids', 't1', 'Juniors', 'Masters', 't2'] });
  const visible = ['Kids', 'Juniors', 'Masters', 't2'];
  assert.deepEqual(move(saved, 'Juniors', 'up', visible).next.divisionOrder, ['Juniors', 't1', 'Kids', 'Masters', 't2']);
  assert.deepEqual(move(moving(), 'Kids', 'up', visible).changed, {});
  assert.deepEqual(move(saved, 'Kids', 'up', visible).changed, {}, 'nothing visible above');
});

test('move: stale ids in the saved order are dropped at the next move; an unknown id moves nothing', () => {
  const saved = moving({ divisionOrder: ['gone', 'Kids', 'old-team', 't1', 'Juniors', 'Masters', 't2'] });
  assert.deepEqual(move(saved, 'Juniors', 'up').next.divisionOrder, ['Kids', 'Juniors', 't1', 'Masters', 't2']);
  assert.deepEqual(move(saved, 'gone', 'down', [...EVERY, 'gone']).changed, {});
  assert.deepEqual(move(moving(), 'nobody', 'up').changed, {});
});

test('move: an individual division with a team event\'s id (a 4.0 save) is one row, the individual one', () => {
  const state = { divisions: ['Kids', 'Team Tournament'], teamDivisions: [team('Team Tournament', 0), team('t2', 1)] };
  const visible = ['Kids', 'Team Tournament', 't2'];
  const { next } = move(state, 't2', 'up', visible);
  assert.deepEqual(next.divisionOrder, ['Kids', 't2', 'Team Tournament'], 'no id twice');
});

// Two devices' moves can meet: `divisions`, `teamDivisions` and `divisionOrder` merge field by field, so one device's move
// with no order (it writes only its source list) and another's first cross-kind move leave source lists that disagree with
// the order. The order is the one truth; every reader follows it.
const merged = () => ({ divisions: ['Juniors', 'Kids'], teamDivisions: [team('t1', 1), team('t2', 0)], divisionOrder: ['Kids', 't1', 'Juniors', 't2'] });

test('merged moves: the team divisions are listed in the saved order, not by their own `order`', () => {
  const st = merged(), frozen = JSON.stringify(st);
  assert.deepEqual(KSMDivisions.runningTeamDivisions(st.teamDivisions, st.divisionOrder).map(d => d.id), ['t1', 't2']);
  assert.equal(JSON.stringify(st), frozen, 'the input is not changed');
  for (const none of [undefined, null, []]) assert.deepEqual(KSMDivisions.runningTeamDivisions(st.teamDivisions, none).map(d => d.id), ['t2', 't1'], 'no order: by `order`');
  assert.deepEqual(KSMDivisions.runningTeamDivisions([team('b', 0), team('a', 0), team('t1', 1)], ['t1']).map(d => d.id), ['t1', 'a', 'b'], 'the unnamed ones after, by `order` then id');
  assert.deepEqual(KSMDivisions.runningTeamDivisions(undefined, ['t1']), []);
});

test('merged moves: the next move of either kind brings the three lists back into agreement', () => {
  const visible = ['Kids', 'Juniors', 't1', 't2'];
  assertOrder(move(merged(), 't1', 'down', ['t1', 't2']).next, ['Kids', 't2', 'Juniors', 't1']);
  assertOrder(move(merged(), 'Juniors', 'up', visible).next, ['Kids', 'Juniors', 't1', 't2']);
});

test('#13: a court\'s own order, and what it does not name after it in the running order', () => {
  const { courtRunningOrder } = KSMDivisions, own = { A: ['team-1', 'gone', 'Juniors'] };
  assert.deepEqual(courtRunningOrder(ALL, ['Masters', 'Kids'], own, 'A'), ['team-1', 'Juniors', 'Masters', 'Kids', 'team-2']);
  for (const none of [undefined, null, {}, { A: [] }, { B: ['team-1'] }]) assert.deepEqual(courtRunningOrder(ALL, ['Masters', 'Kids'], none, 'A'), orderedDivisions(ALL, ['Masters', 'Kids']));
});

test('#13: a move on a court: the coming divisions follow the one it is on, whatever comes before', () => {
  const { movedCourtOrder, divisionsAfter } = KSMDivisions, list = ['Kids', 'Juniors', 'Masters', 'team-1', 'team-2'];
  // The court is on Masters, Juniors is finished: it goes on to team-1, team-2, then Kids.
  const coming = divisionsAfter(list, 'Masters').filter(d => d !== 'Juniors');
  assert.deepEqual(coming, ['team-1', 'team-2', 'Kids']);
  for (const [id, direction, want] of [['Kids', 'up', ['team-1', 'Kids', 'team-2']], ['team-1', 'down', ['team-2', 'team-1', 'Kids']]]) {
    const order = movedCourtOrder(list, coming, id, direction);
    assert.deepEqual([...order].sort(), [...list].sort(), 'every division once');
    assert.deepEqual(divisionsAfter(order, 'Masters').filter(d => d !== 'Juniors'), want);
  }
  for (const [id, direction] of [['team-1', 'up'], ['Kids', 'down'], ['Masters', 'up'], ['gone', 'down']]) assert.equal(movedCourtOrder(list, coming, id, direction), null);
  assert.deepEqual(divisionsAfter(list, null), list);
});

test('#13: a rename renames the division in each court\'s order', () => {
  const s = { divisions: ['Kids', 'Juniors'], courtDivisionOrder: { A: ['Juniors', 'Kids'], B: ['Juniors'] } };
  assert.deepEqual(renamedDivisionState(s, 'Kids', 'Under 12').courtDivisionOrder, { A: ['Juniors', 'Under 12'], B: ['Juniors'] });
  assert.ok(!('courtDivisionOrder' in renamedDivisionState({ divisions: ['Kids'] }, 'Kids', 'Under 12')));
});

test('#13: a removed division leaves each court\'s order', () => {
  const s = { divisions: ['Kids', 'Juniors'], courtDivisionOrder: { A: ['Juniors', 'Kids'], B: ['Juniors'] } };
  for (const keepSettings of [false, true]) assert.deepEqual(removedDivision(s, 'Kids', { keepSettings }).courtDivisionOrder, { A: ['Juniors'], B: ['Juniors'] });
  assert.ok(!('courtDivisionOrder' in removedDivision({ divisions: ['Kids'] }, 'Kids')));
});
