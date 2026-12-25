// #317: when Regenerate keeps the pools, the championship is the one for those pools, not for the number of people.
import test from 'node:test';
import assert from 'node:assert/strict';
import { championshipFitsPools, championshipLabels, championshipTemplateForPools, championshipTemplateForTotal } from '../../app/engine/championship.ts';
import { planDrawUpdate } from '../../app/engine/draw-update.ts';
import { generateDivision } from '../../app/engine/generation.ts';
import { poolSizes } from '../../app/engine/pools.ts';
import { requiredSeedPlaces } from '../../app/engine/standings.ts';

const DIV = 'Open';
const people = (n, prefix = 'P') => Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i + 1}`, dojo: `${prefix}${i % 7}`, division: DIV, seed: '' }));
const generate = (competitors, keepPools) => generateDivision({ division: DIV, competitors, teams: [], settings: {}, divisionType: 'Round Robin', keepPools });
const drawn = rows => generate(rows).pools.map(p => ({ label: p.label, size: p.players.length, players: p.players.map(x => rows.find(r => r.name === x.name)) }));
const sizesOf = pools => pools.map(p => p.players.length);

test('a new draw gets the championship it always had, for every size', () => {
  for (let n = 1; n <= 40; n++) assert.deepEqual(championshipTemplateForPools(poolSizes(n)), championshipTemplateForTotal(n), `${n} people`);
});

test('13 people down to 12 with the four pools kept: pool D has its places', () => {
  const rows = people(13), pools = drawn(rows), gone = pools[0].players[3].name, left = rows.filter(r => r.name !== gone);
  const keep = planDrawUpdate(pools, left).options[0], plan = generate(left, keep.pools);
  assert.equal(keep.id, 'keep');
  assert.deepEqual(sizesOf(plan.pools), [3, 3, 3, 3]);
  assert.deepEqual(plan.brackets, championshipTemplateForTotal(13));
  assert.ok(!keep.changes.some(c => /championship/i.test(c)), 'the bracket did not change, so the preview does not say it does');
});

test('12 people up to 13 with the three pools kept: no place waits for a pool D', () => {
  const rows = people(12), all = [...rows, ...people(1, 'N')], keep = planDrawUpdate(drawn(rows), all).options[0], plan = generate(all, keep.pools);
  assert.deepEqual(sizesOf(plan.pools), [5, 4, 4]);
  assert.deepEqual(plan.brackets, championshipTemplateForTotal(12));
});

test('every choice that keeps pools, at every size: each pool is in the championship and can fill its places', () => {
  let checked = 0;
  const check = (what, pools, rows) => planDrawUpdate(pools, rows).options.filter(o => o.pools).forEach(o => {
    const plan = generate(rows, o.pools), sizes = sizesOf(plan.pools), at = `${what}, ${o.id}, pools of ${sizes}`, need = requiredSeedPlaces(null, plan.brackets);
    checked++;
    if (sizes.length === 1) return assert.deepEqual(plan.brackets, [], at);
    assert.deepEqual(Object.keys(need).sort(), plan.pools.map(p => p.label), at);
    plan.pools.forEach(p => assert.ok(p.players.length >= Math.max(2, need[p.label]), `${at}: pool ${p.label}`));
  });
  for (let n = 2; n <= 40; n++) {
    const rows = people(n), pools = drawn(rows);
    for (const k of [1, 2, 3]) check(`${n} and ${k} more`, pools, [...rows, ...people(k, 'N')]);
    for (let i = 0; i < n; i++) {
      check(`${n} less 1`, pools, rows.filter((_, x) => x !== i));
      for (let j = i + 1; j < n; j++) check(`${n} less 2`, pools, rows.filter((_, x) => x !== i && x !== j));
    }
  }
  assert.ok(checked > 10000);
});

test('three pools with a pool of two take a bracket they can fill', () => {
  assert.deepEqual(championshipTemplateForPools([2, 5, 4]), championshipTemplateForTotal(10));
  assert.deepEqual(championshipTemplateForPools([5, 4, 2]), championshipTemplateForTotal(11), 'only two go on from pool C');
  assert.deepEqual(championshipTemplateForPools([4, 4, 3]), championshipTemplateForTotal(11));
});

test('a small pool that could never fill its places is not offered', () => {
  assert.equal(championshipFitsPools([4, 4, 1]), false, 'a pool of one has no bouts');
  assert.equal(championshipFitsPools([2, 4, 4, 4, 4, 4, 4]), false, 'seven pools ask pool A for a third place');
  assert.ok(championshipFitsPools([4, 4, 2]) && championshipFitsPools([2]));
  assert.ok(championshipFitsPools([...Array(10).fill(4), 2]), 'more than ten pools have no championship to fill');
  const rows = people(9), pools = drawn(rows), out = pools[2].players.slice(1).map(p => p.name);
  assert.deepEqual(planDrawUpdate(pools, rows.filter(r => !out.includes(r.name))).options.map(o => o.id), ['merge', 'redraw']);
});

test('one pool of six or more has no championship: its standings give the places', () => {
  const rows = people(5), all = [...rows, ...people(1, 'N')], keep = planDrawUpdate(drawn(rows), all).options[0], plan = generate(all, keep.pools);
  assert.deepEqual(sizesOf(plan.pools), [6]);
  assert.deepEqual(plan.brackets, []);
  assert.deepEqual(championshipLabels(true, plan.brackets, plan.pools), []);
});

test('a division drawn without a championship does not show one it has no bouts for', () => {
  const pools = [{ label: 'A', players: people(3, 'A') }, { label: 'B', players: people(2, 'B') }];
  assert.deepEqual(championshipLabels(true, [], pools), []);
  assert.deepEqual(championshipLabels(true, undefined, pools), championshipTemplateForTotal(6), 'nothing stored: from the pools');
});
