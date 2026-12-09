// app/engine/draw-update.ts (#213, PR 1 of 5): planBracketUpdate() keeps every place when people change in a
// single-elimination bracket. Pure; nothing here touches saved data or the UI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planBracketUpdate } from '../../app/engine/draw-update.ts';
import { teamBracketNodesForCount } from '../../app/engine/teams.ts';

const DOJOS = ['Dojo A', 'Dojo B', 'Dojo C', 'Dojo D'];
const ent = (n, seeds = 0) => Array.from({ length: n }, (_, i) => ({ name: `P${String(i + 1).padStart(2, '0')}`, dojo: DOJOS[i % 4], seed: i < seeds ? String(i + 1) : '' }));
const newbie = (name, seed = '', dojo = 'Dojo X') => ({ name, dojo, seed });
const state = (places, extra = {}) => {
  const nodes = teamBracketNodesForCount(places.length);
  return { places, nodes, matches: nodes.map(n => ({ elimNodeId: n.id, court: n.court, done: false, wp: [], rp: [] })), ...extra };
};
const names = places => places.map(x => x && x.name);
const keep = plan => plan.options.find(o => o.id === 'keep');
const lines = plan => keep(plan).changes.join('\n');

test('nobody added or removed: unchanged, only Draw again offered', () => {
  const places = ent(6);
  const plan = planBracketUpdate(state(places), places);
  assert.equal(plan.changed, false);
  assert.deepEqual(plan.options.map(o => o.id), ['redraw']);
});

test('example 1: 6 to 7 fills the semifinal bye; nobody else changes', () => {
  const places = ent(6), plan = planBracketUpdate(state(places), [...places, newbie('New')]);
  const k = keep(plan);
  assert.deepEqual(names(k.places), [...names(places), 'New']);
  assert.match(lines(plan), /New is placed in place 7 and has a bye into the Semifinal/);
  assert.match(lines(plan), /No one else's first match changes/);
  assert.equal(plan.options.at(-1).id, 'redraw'); assert.equal(plan.options.at(-1).places, null); assert.ok(plan.options.at(-1).warning);
  assert.ok(k.recommended); assert.equal(k.pools, null);
});

test('example 2: 5 to 6 changes a bye into a match and names the court that stays', () => {
  const places = ent(5), plan = planBracketUpdate(state(places), [...places, newbie('New')]);
  assert.deepEqual(names(keep(plan).places), [...names(places), 'New']);
  assert.match(lines(plan), /P05 had a bye into the Semifinal and now plays New in the Quarterfinal/);
  assert.match(lines(plan), /QF2 \(Quarterfinal\) stays on Court B \(the new bracket has it on Court A\)/);
  assert.equal(keep(plan).courts.QF2, 'B');
});

test('example 3: removing a seed leaves the place empty, everyone else keeps place, seed and a bye appears', () => {
  const places = ent(8, 4), rest = places.filter(x => x.name !== 'P02');
  const plan = planBracketUpdate(state(places), rest);
  const k = keep(plan);
  assert.deepEqual(plan.removed, ['P02']);
  assert.equal(k.places.length, 8); assert.equal(k.places[1], null);
  places.forEach((p, i) => { if (p.name !== 'P02') assert.equal(k.places[i].name, p.name); });
  assert.deepEqual(k.places.filter(Boolean).map(x => x.seed), ['1', '3', '4', '', '', '', '']);
  assert.match(lines(plan), /P02 is taken out of the draw \(place 2 is left empty\)/);
  assert.match(lines(plan), /P01 .*(bye|plays)/);
  assert.match(lines(plan), /P01 no longer plays P02 first: P01 has a bye in the Quarterfinal/);
});

test('growth keeps every place number: 7, 8, 9 and 16 to 17', () => {
  for (const n of [7, 8, 9, 16]) {
    const places = ent(n), plan = planBracketUpdate(state(places), [...places, newbie('New')]);
    const k = keep(plan);
    assert.equal(k.places.length, n + 1, `n=${n}`);
    assert.deepEqual(names(k.places.slice(0, n)), names(places), `n=${n}`);
    assert.equal(k.places[n].name, 'New');
    assert.match(k.changes[0], new RegExp(`grows from ${n} to ${n + 1} places`));
    assert.deepEqual(Object.keys(k.courts).sort(), teamBracketNodesForCount(n + 1).map(x => x.id).sort());
  }
});

test('8 to 9 and 16 to 17 name who now plays instead of having a bye', () => {
  const p8 = ent(8), a = planBracketUpdate(state(p8), [...p8, newbie('New')]);
  assert.match(lines(a), /P07 no longer plays P08 first: P07 has a bye into the Quarterfinal/);
  assert.match(lines(a), /P08 now plays New instead of P07 in the Play-in/);
  const p16 = ent(16), b = planBracketUpdate(state(p16), [...p16, newbie('New')]);
  assert.match(lines(b), /P15 no longer plays P16 first: P15 has a bye into the Round of 16/);
  assert.match(lines(b), /New is placed in place 17 and plays P16 in the Play-in/);
});

test('9 to 10: a changed court is named and an existing match keeps its court', () => {
  const places = ent(9), st = state(places), plan = planBracketUpdate(st, [...places, newbie('New')]);
  const k = keep(plan);
  assert.match(lines(plan), /P1 \(Play-in\) stays on Court B \(the new bracket has it on Court A\)/);
  assert.equal(k.courts.P1, 'B');
  // Nodes that are new in the 10 template take its court.
  const t10 = teamBracketNodesForCount(10);
  for (const nd of t10) if (!st.nodes.some(o => o.id === nd.id)) assert.equal(k.courts[nd.id], nd.court);
});

test('one court: a kept match and new nodes use the division court, nothing is said about courts', () => {
  const places = ent(5), nodes = teamBracketNodesForCount(5);
  const plan = planBracketUpdate({ places, nodes, matches: nodes.map(n => ({ elimNodeId: n.id, court: 'B' })), courtMode: 'B' }, [...places, newbie('New')]);
  assert.ok(Object.values(keep(plan).courts).every(c => c === 'B'));
  assert.doesNotMatch(lines(plan), /stays on Court/);
});

test('an empty place is filled first, even when the bracket could grow', () => {
  const places = ent(8); places[4] = null;               // place 5 left empty by an earlier removal
  const plan = planBracketUpdate(state(places), [...places.filter(Boolean), newbie('New')]);
  const k = keep(plan);
  assert.equal(k.places.length, 8); assert.equal(k.places[4].name, 'New');
  assert.deepEqual(names(k.places).filter((n, i) => i !== 4), names(places).filter((n, i) => i !== 4));
  assert.doesNotMatch(lines(plan), /grows/);
});

test('a seeded newcomer takes the empty place in their protected quarter', () => {
  const places = ent(8, 4); places[1] = null; places[6] = null;   // empty: place 2 (top quarter) and place 7 (bottom quarter)
  const rest = places.filter(Boolean);
  const plan = planBracketUpdate(state(places), [...rest, newbie('Seed2', '2')]);
  const k = keep(plan);
  assert.equal(k.places[6].name, 'Seed2'); assert.equal(k.places[1], null);   // seed 2 belongs in the bottom quarter
  assert.equal(k.warning, undefined);
  const s1 = planBracketUpdate(state(places), [...rest, newbie('Seed1', '1')]);
  assert.equal(keep(s1).places[1].name, 'Seed1');
});

test('a seeded newcomer with no empty place in their quarter is placed anyway with a warning, no one moves', () => {
  const places = ent(8); places[1] = null;                        // only place 2 (top quarter) is empty
  const plan = planBracketUpdate(state(places), [...places.filter(Boolean), newbie('Seed2', '2')]);
  const k = keep(plan);
  assert.equal(k.places[1].name, 'Seed2');
  assert.match(k.warning, /Seed2 \(seed 2\) cannot take an empty place in their own quarter/);
  assert.match(k.warning, /Draw again/);
  assert.equal(plan.options.at(-1).id, 'redraw');
  // A seeded newcomer when the bracket must grow goes to the end with a warning.
  const full = ent(6), g = planBracketUpdate(state(full), [...full, newbie('Seed1', '1')]);
  assert.equal(keep(g).places[6].name, 'Seed1'); assert.match(keep(g).warning, /not in their own quarter/);
});

test('remove then add: the newcomer takes the vacated place when the removal and the add come together', () => {
  const places = ent(8, 4);
  const eligible = [...places.filter(x => x.name !== 'P03'), newbie('Seed3', '3')];
  const k = keep(planBracketUpdate(state(places), eligible));
  assert.equal(k.places.length, 8); assert.equal(k.places[2].name, 'Seed3');
  assert.deepEqual(names(k.places).filter((n, i) => i !== 2), names(places).filter((n, i) => i !== 2));
  // Two steps give the same bracket: remove first, then add into the empty place.
  const mid = keep(planBracketUpdate(state(places), places.filter(x => x.name !== 'P03'))).places;
  const k2 = keep(planBracketUpdate(state(mid), eligible));
  assert.deepEqual(names(k2.places), names(k.places));
});

test('several newcomers fill empty places first, then grow one at a time, ordered by seed then name', () => {
  const places = ent(6); places[3] = null;                        // one empty place
  const rest = places.filter(Boolean);
  const plan = planBracketUpdate(state(places), [...rest, newbie('Zed'), newbie('Amy'), newbie('Bea', '2')]);
  const k = keep(plan);
  assert.deepEqual(plan.added, ['Bea', 'Amy', 'Zed']);
  assert.equal(k.places[3].name, 'Bea');                          // the seed is handled first and takes the empty place
  assert.equal(k.places.length, 8);
  assert.deepEqual(names(k.places).slice(6), ['Amy', 'Zed']);
  assert.deepEqual(names(k.places).slice(0, 6).filter((n, i) => i !== 3), names(places).slice(0, 6).filter((n, i) => i !== 3));
});

test('removing and adding people together keeps everyone else in place', () => {
  const places = ent(7), eligible = [...places.filter(x => !['P02', 'P05'].includes(x.name)), newbie('Amy'), newbie('Bea'), newbie('Cy')];
  const k = keep(planBracketUpdate(state(places), eligible));
  assert.equal(k.places.length, 8);
  places.forEach((p, i) => { if (!['P02', 'P05'].includes(p.name)) assert.equal(k.places[i].name, p.name); });
  assert.deepEqual(new Set(k.places.filter(Boolean).map(x => x.name)), new Set(eligible.map(x => x.name)));
});

test('a refreshed registration row (dojo, seed) is carried to the kept place', () => {
  const places = ent(6), eligible = places.map(x => x.name === 'P03' ? { ...x, dojo: 'New Dojo' } : x);
  const plan = planBracketUpdate(state(places), [...eligible, newbie('New')]);
  assert.equal(keep(plan).places[2].dojo, 'New Dojo');
});

test('a started division offers nothing but Draw again', () => {
  const places = ent(6), st = state(places);
  st.matches[0].done = true;
  const plan = planBracketUpdate(st, [...places, newbie('New')]);
  assert.equal(plan.changed, true); assert.deepEqual(plan.options.map(o => o.id), ['redraw']);
  const st2 = state(places); st2.matches[1].wp = ['M'];        // points scored, not yet done
  assert.deepEqual(planBracketUpdate(st2, places.slice(1)).options.map(o => o.id), ['redraw']);
});

test('fewer than 2 entrants after the change, or more than 32 places, offers only Draw again', () => {
  const places = ent(3);
  assert.deepEqual(planBracketUpdate(state(places), [places[0]]).options.map(o => o.id), ['redraw']);
  const p32 = ent(32);
  assert.deepEqual(planBracketUpdate(state(p32), [...p32, newbie('New')]).options.map(o => o.id), ['redraw']);
  // 32 with one removed and one added stays within the template: still offered.
  const swap = planBracketUpdate(state(p32), [...p32.slice(1), newbie('New')]);
  assert.deepEqual(swap.options.map(o => o.id), ['keep', 'redraw']);
  assert.equal(keep(swap).places[0].name, 'New');
});

test('deterministic: the same input gives the same plan, and the input is not changed', () => {
  const places = ent(9, 4), eligible = [...places.slice(2), newbie('B'), newbie('A', '1')];
  const st = state(places), before = JSON.stringify([st, eligible]);
  const a = planBracketUpdate(st, eligible), b = planBracketUpdate(state(places), eligible);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify([st, eligible]), before);
});

test('review fixes: seed warning on growth only when the end place is in the wrong quarter', () => {
  const p8 = ent(8), s2 = planBracketUpdate(state(p8), [...p8, newbie('S2', '2')]);
  assert.equal(keep(s2).warning, undefined);                    // place 9 feeds the bottom quarter: right for seed 2
  const p6 = ent(6), s1 = planBracketUpdate(state(p6), [...p6, newbie('S1', '1')]);
  assert.match(keep(s1).warning, /not in their own quarter/);
});

test('review fixes: a list with the same name twice, or nodes that do not fit, offers only Draw again', () => {
  const dup = ent(4); dup[3] = dup[0];
  assert.deepEqual(planBracketUpdate(state(dup), [dup[1], dup[2]]).options.map(o => o.id), ['redraw']);
  const places = ent(6), bad = { ...state(places), nodes: [] };
  assert.deepEqual(planBracketUpdate(bad, [...places, newbie('New')]).options.map(o => o.id), ['redraw']);
  const wrong = { ...state(places), nodes: teamBracketNodesForCount(8) };
  assert.deepEqual(planBracketUpdate(wrong, [...places, newbie('New')]).options.map(o => o.id), ['redraw']);
});

test('review fixes: courts the director set are not reported when the template does not change', () => {
  const places = ent(6), st = state(places); st.matches.forEach(m => { m.court = 'B'; });
  const plan = planBracketUpdate(st, places.slice(1));
  assert.doesNotMatch(lines(plan), /stays on Court/);
  assert.ok(Object.values(keep(plan).courts).every(c => c === 'B'));
});

test('review fixes: a vacated place that is refilled, and a bye past a play-in', () => {
  const places = ent(8), eligible = [...places.filter(x => x.name !== 'P03'), newbie('New')];
  const plan = planBracketUpdate(state(places), eligible);
  assert.match(lines(plan), /P03 is taken out of the draw \(place 3 goes to someone new\)/);
  const p9 = ent(9), r = planBracketUpdate(state(p9), p9.filter(x => x.name !== 'P09'));
  assert.match(lines(r), /P08 .*a bye past the Play-in/);
});

// PR 2: generateDivision() draws a division from a plan's places and courts (the Regenerate dialog's Update).
import { generateDivision } from '../../app/engine/generation.ts';

test('generateDivision keepPlaces draws exactly the given places and courts (null = bye)', () => {
  const places = ent(5), plan = planBracketUpdate(state(places), [...places, newbie('New')]), k = keep(plan);
  const input = {
    division: 'D', competitors: [], divisionType: 'Single Elimination', courtMode: 'split', settings: {},
    bracketNodesForCount: teamBracketNodesForCount, keepPlaces: { places: k.places, courts: k.courts },
  };
  const out = generateDivision({ ...input, competitors: k.places.map(p => ({ ...p, division: 'D', status: 'Checked' })) });
  assert.equal(out.kind, 'singleElim');
  assert.deepEqual(names(out.singleElimComps), names(k.places));
  assert.equal(out.matches.length, teamBracketNodesForCount(6).length);
  for (const m of out.matches) assert.equal(m.court, k.courts[m.elimNodeId], m.elimNodeId);
  for (const n of out.singleElimNodes) assert.equal(n.court, k.courts[n.id], n.id);
  // an empty place stays empty
  const holes = [...places.slice(0, 2), null, ...places.slice(3)];
  const o2 = generateDivision({ ...input, competitors: places.map(p => ({ ...p, division: 'D', status: 'Checked' })), keepPlaces: { places: holes, courts: {} } });
  assert.deepEqual(names(o2.singleElimComps), names(holes));
});
