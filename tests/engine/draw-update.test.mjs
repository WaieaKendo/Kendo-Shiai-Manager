// app/engine/draw-update.ts (#213): the choices for updating a round robin's draw when people were
// added or removed, without drawing it again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planDrawUpdate } from '../../app/engine/draw-update.ts';

const p = (name, dojo = name + '-dojo', seed = '') => ({ name, dojo, seed });
const pool = (label, ...players) => ({ label, size: players.length, players });
const namesOf = pools => pools.map(x => x.players.map(y => y.name));
const current = () => [pool('A', p('a1'), p('a2'), p('a3'), p('a4')), pool('B', p('b1'), p('b2'), p('b3'), p('b4')), pool('C', p('c1'), p('c2'), p('c3'))];
const everyone = () => current().flatMap(x => x.players);

test('nobody added or removed: unchanged, only Draw again offered', () => {
  const plan = planDrawUpdate(current(), everyone());
  assert.equal(plan.changed, false);
  assert.deepEqual(plan.options.map(o => o.id), ['redraw']);
});

test('one person added: goes to the smallest pool; the rest stay put; Draw again is last', () => {
  const plan = planDrawUpdate(current(), [...everyone(), p('new')]);
  assert.deepEqual(plan.added, ['new']);
  const [keep] = plan.options;
  assert.equal(keep.id, 'keep'); assert.ok(keep.recommended);
  assert.deepEqual(namesOf(keep.pools), [['a1', 'a2', 'a3', 'a4'], ['b1', 'b2', 'b3', 'b4'], ['c1', 'c2', 'c3', 'new']]);
  assert.match(keep.changes[0], /new goes to Pool C \(4 people\)/);
  assert.equal(plan.options.at(-1).id, 'redraw'); assert.equal(plan.options.at(-1).pools, null); assert.ok(plan.options.at(-1).warning);
  // The other pools are offered as alternatives for a single addition.
  assert.deepEqual(plan.options.map(o => o.id), ['keep', 'pool-A', 'pool-B', 'redraw']);
  assert.deepEqual(namesOf(plan.options[1].pools)[0], ['a1', 'a2', 'a3', 'a4', 'new']);
});

test('a dojo-mate is kept apart from the new person when pools are otherwise as full', () => {
  const cur = [pool('A', p('a1', 'X'), p('a2'), p('a3')), pool('B', p('b1'), p('b2'), p('b3'))];
  const plan = planDrawUpdate(cur, [...cur.flatMap(x => x.players), p('new', 'X')]);
  assert.deepEqual(namesOf(plan.options[0].pools)[1].includes('new'), true);
});

test('one person removed from a pool of 4: the pool shrinks to 3, nothing else moves', () => {
  const plan = planDrawUpdate(current(), everyone().filter(x => x.name !== 'a2'));
  assert.deepEqual(plan.removed, ['a2']);
  assert.equal(plan.options[0].id, 'keep');
  assert.deepEqual(namesOf(plan.options[0].pools), [['a1', 'a3', 'a4'], ['b1', 'b2', 'b3', 'b4'], ['c1', 'c2', 'c3']]);
  assert.match(plan.options[0].changes[0], /a2 is taken out/);
});

test('a pool left with 2: merge into the others (recommended), keep small, then Draw again', () => {
  const plan = planDrawUpdate(current(), everyone().filter(x => x.name !== 'c3'));
  assert.deepEqual(plan.options.map(o => o.id), ['merge', 'keep-small', 'redraw']);
  const [merge, small] = plan.options;
  assert.ok(merge.recommended); assert.ok(!small.recommended);
  assert.deepEqual(merge.pools.map(x => x.players.length), [5, 5]);
  assert.equal(merge.pools.flatMap(x => x.players).length, 10);
  assert.ok(merge.changes.some(c => /c1 moves out of the small pool to Pool [AB]/.test(c)) && merge.changes.some(c => /c2 moves out of the small pool/.test(c)));
  assert.deepEqual(small.pools.map(x => x.players.length), [4, 4, 2]);
  assert.ok(small.changes.some(c => /Pool C would have 2 people/.test(c)));
});

test('a pool left with 1 person: the merge moves that person; labels run A, B again', () => {
  const cur = [pool('A', p('a1'), p('a2'), p('a3')), pool('B', p('b1'), p('b2'), p('b3')), pool('C', p('c1'), p('c2'), p('c3'))];
  const plan = planDrawUpdate(cur, cur.flatMap(x => x.players).filter(x => !['b2', 'b3'].includes(x.name)));
  const merge = plan.options.find(o => o.id === 'merge');
  assert.deepEqual(merge.pools.map(x => x.label), ['A', 'B']);
  assert.equal(merge.pools.flatMap(x => x.players).length, 7);
  assert.ok(merge.changes.some(c => /b1 moves out of the small pool to Pool [AB]/.test(c)));
});

test('the only pool shrinking is kept (nothing to merge into)', () => {
  const cur = [pool('A', p('a1'), p('a2'), p('a3'))];
  const plan = planDrawUpdate(cur, cur[0].players.slice(0, 2));
  assert.equal(plan.options[0].id, 'keep');
  assert.deepEqual(namesOf(plan.options[0].pools), [['a1', 'a2']]);
});

test('added and removed together: the new person can fill the pool that lost one', () => {
  const plan = planDrawUpdate(current(), [...everyone().filter(x => x.name !== 'c3'), p('new')]);
  assert.equal(plan.options[0].id, 'keep');
  assert.deepEqual(plan.options[0].pools.map(x => x.players.length), [4, 4, 3]);
  assert.ok(!plan.options.some(o => o.id === 'merge'));
});

test('a kept person gets their refreshed registration row (a new dojo counts)', () => {
  const plan = planDrawUpdate(current(), [...everyone().filter(x => x.name !== 'a1'), p('a1', 'Other')].concat([p('new')]));
  const a1 = plan.options[0].pools.flatMap(x => x.players).find(x => x.name === 'a1');
  assert.equal(a1.dojo, 'Other');
});

test('the championship line appears when the entrant count moves the template', () => {
  const plan = planDrawUpdate(current(), everyone().filter(x => x.name !== 'c3')); // 11 to 10
  assert.ok(plan.options[0].changes.some(c => /championship bracket changes \(8 to 4 people/.test(c)));
  const same = planDrawUpdate(current(), everyone().filter(x => x.name !== 'a2')); // 11 to 10 pools unchanged, still a line
  assert.ok(same.options[0].changes.some(c => /championship/.test(c)));
});

test('too few people left: only Draw again', () => {
  const cur = [pool('A', p('a1'), p('a2'), p('a3'))];
  const plan = planDrawUpdate(cur, [p('a1')]);
  assert.deepEqual(plan.options.map(o => o.id), ['redraw']);
});

test('the text uses the final pool letters when an earlier pool is merged away', () => {
  const cur = [pool('A', p('a1'), p('a2'), p('a3')), pool('B', p('b1'), p('b2'), p('b3')), pool('C', p('c1'), p('c2'), p('c3'))];
  const plan = planDrawUpdate(cur, [...cur.flatMap(x => x.players).filter(x => !['a2', 'a3'].includes(x.name)), p('new')]);
  const merge = plan.options.find(o => o.id === 'merge');
  assert.deepEqual(merge.pools.map(x => x.label), ['A', 'B']);
  // `new` fills the small pool A first (fewest people), then moves with a1; the lines name the final pools only
  assert.ok(merge.changes.every(c => !/Pool C/.test(c)), merge.changes.join(' | '));
});
