// app/engine/draw-positions.ts (#118): the Draw column places players as on a paper draw, and lists what does not fit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bracketLines, parseDraw, planDrawPositions } from '../../app/engine/draw-positions.ts';
import { generateDivision } from '../../app/engine/generation.ts';
import { poolSizes } from '../../app/engine/pools.ts';
import { singleElimSlotInfo, syncIndividualSingleElim } from '../../app/engine/single-elim.ts';
import { teamBracketNodesForCount } from '../../app/engine/teams.ts';

const DIV = 'Open', SE = 'Single Elimination', RR = 'Round Robin';
const nodesFor = n => teamBracketNodesForCount(n) || [];
const row = (name, draw = '', over = {}) => ({ name, dojo: `Dojo ${name}`, division: DIV, seed: '', status: 'Checked', ...(draw ? { draw } : {}), ...over });
const people = (n, drawOf = () => '') => Array.from({ length: n }, (_, i) => row(`P${String(i + 1).padStart(2, '0')}`, drawOf(i)));
const plan = (rows, format) => planDrawPositions(rows, format, nodesFor);
const generate = (competitors, divisionType) => generateDivision({ division: DIV, competitors, teams: [], settings: {}, divisionType, courtMode: 'split' });
const top = places => bracketLines(nodesFor(places.length)).map(p => places[p - 1]?.name ?? null);
const poolDraw = sizes => sizes.flatMap((s, i) => Array.from({ length: s }, (_, j) => `${'ABCDEFGHIJ'[i]}-${'abcdefgh'[j]}`));

test('parseDraw reads a line, or a pool and letter however it is typed', () => {
  assert.deepEqual(parseDraw(' 12 '), { kind: 'line', line: 12 });
  for (const t of ['B-c', 'b-C', 'Bc', 'B c', 'B – c', 'B.c']) assert.deepEqual(parseDraw(t), { kind: 'pool', pool: 'B', slot: 2 }, t);
  for (const t of ['', '  ', null, undefined]) assert.equal(parseDraw(t), null);
  for (const t of ['B', 'B-1', '1-B', '-3', '2.5', 'A-ab', 'x y z']) assert.equal(parseDraw(t), 'unreadable', t);
});

test('the lines of every bracket name each place once, top to bottom', () => {
  for (let n = 2; n <= 32; n++) assert.deepEqual([...bracketLines(nodesFor(n))].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i + 1), `${n} players`);
  assert.deepEqual(bracketLines(nodesFor(8)), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(bracketLines(nodesFor(10)), [1, 2, 7, 8, 3, 4, 5, 6, 9, 10], 'place numbers are not the lines');
});

test('a full paper bracket is reproduced line by line, for every size and in any registration order', () => {
  for (let n = 2; n <= 32; n++) {
    const rows = people(n, i => String(i + 1)), names = rows.map(r => r.name);
    const shuffled = [...rows].sort((a, b) => (a.name + n).split('').reverse().join('').localeCompare((b.name + n).split('').reverse().join('')));
    const d = generate(shuffled, SE);
    assert.deepEqual(top(d.singleElimComps), names, `${n} players`);
    assert.equal(d.matches.length, generate(people(n), SE).matches.length);
  }
});

test('a full paper pool sheet is reproduced letter by letter, for every size', () => {
  for (let n = 3; n <= 32; n++) {
    const sizes = poolSizes(n), draw = poolDraw(sizes), rows = people(n, i => draw[i]);
    const d = generate([...rows].reverse(), RR);
    assert.deepEqual(d.pools.flatMap(p => p.players.map(x => `${p.label}-${x.poolSlot.toLowerCase()}`)), draw, `${n} players`);
    assert.deepEqual(d.pools.flatMap(p => p.players.map(x => x.name)), rows.map(r => r.name), `${n} players`);
  }
  // The sheet's own pool sizes stand: 3, 4 and 4 where KSM makes 4, 4 and 3.
  assert.deepEqual(plan(people(11, i => poolDraw([3, 4, 4])[i]), RR).pools.map(p => p.size), [3, 4, 4]);
});

test('without a Draw nothing changes', () => {
  assert.equal(plan(people(8), SE), null);
  for (const f of [SE, RR]) assert.deepEqual(generate(people(13).map(r => ({ ...r, draw: '' })), f).matches, generate(people(13), f).matches);
});

test('players without a Draw take the open places; the Draw wins over a seed', () => {
  const rows = people(10); rows[3].draw = '1'; rows[3].seed = '2'; rows[5].draw = '10';
  rows[0].seed = '1';
  const p = plan(rows, SE);
  assert.deepEqual(p.problems, []);
  assert.equal(top(p.places)[0], 'P04'); assert.equal(top(p.places)[9], 'P06');
  assert.equal(new Set(p.places.map(c => c.name)).size, 10, 'everyone is in once');
  assert.ok(p.warnings.some(w => w.startsWith('8 players have no Draw')), p.warnings.join());

  const pools = people(11); pools[9].draw = 'B-b'; pools[10].draw = 'C-a';
  const q = plan(pools, RR);
  assert.deepEqual(q.problems, []);
  assert.deepEqual([q.pools[1].players[1].name, q.pools[2].players[0].name], ['P10', 'P11']);
  assert.deepEqual(q.pools.map(x => x.size), poolSizes(11));
  assert.equal(new Set(q.pools.flatMap(x => x.players.map(c => c.name))).size, 11);
});

test('seeds without a Draw still go to their quadrants, and to separate pools', () => {
  const rows = people(16); rows[15].draw = '2';
  [1, 2, 3, 4].forEach(s => { rows[s - 1].seed = String(s); });
  const p = plan(rows, SE), info = singleElimSlotInfo(16, nodesFor(16));
  assert.deepEqual([0, 1, 2, 3].map(i => info[p.places.indexOf(rows[i]) + 1].quadrant), [0, 3, 2, 1]);
  const pools = people(12); pools[11].draw = 'A-a'; [0, 1, 2].forEach(i => { pools[i].seed = String(i + 1); });
  assert.deepEqual(plan(pools, RR).pools.map(x => x.players.filter(c => c.seed).length), [1, 1, 1]);
});

test('what does not fit is listed and nothing is drawn', () => {
  const bad = (rows, format, ...texts) => {
    const p = plan(rows, format);
    for (const t of texts) assert.ok(p.problems.some(x => x.includes(t)), `${t} not in: ${p.problems.join(' | ')}`);
    assert.equal(p.places, null); assert.equal(p.pools, null);
    assert.equal(generate(rows, format), null, 'no draw is guessed');
  };
  const lines = [...people(8, i => String(i + 1))];
  bad(lines.map((r, i) => (i === 7 ? { ...r, draw: '3' } : r)), SE, 'Draw 3 is given to 2 players: P03, P08.');
  bad(lines.map((r, i) => (i === 7 ? { ...r, draw: '9' } : r)), SE, 'P08: Draw "9" does not fit. Use a line number, 1 to 8.');
  bad(lines.map((r, i) => (i === 0 ? { ...r, draw: '0' } : r)), SE, 'Draw "0"');
  bad(lines.map((r, i) => (i === 7 ? { ...r, draw: 'A-a' } : r)), SE, 'Draw "A-a"');
  bad(lines, RR, 'P01: Draw "1" does not fit. Use a pool and a letter, such as A-a (pools A to B for 8 players).');
  const pools = sizes => people(sizes.reduce((a, b) => a + b), i => poolDraw(sizes)[i]);
  bad(pools([3, 3, 2]), RR, 'P07: Draw "C-a"');
  bad(pools([4, 4]).map((r, i) => (i === 3 ? { ...r, draw: 'a-A' } : r)), RR, 'Draw A-a is given to 2 players: P01, P04.');
  bad(pools([4, 4]).map((r, i) => (i === 3 ? { ...r, draw: 'A-e' } : r)), RR, 'Pool A has no player d.');
  bad(pools([4, 4, 3]).map((r, i) => (i === 3 ? { ...r, draw: 'B-f' } : i === 7 ? { ...r, draw: 'B-g' } : i === 6 ? { ...r, draw: '' } : r)), RR, 'Pool B has no player c, d, e, and only 1 player has no Draw.');
  bad(pools([5, 5, 1]), RR, 'Pool C has 1 player without the No Shows; it needs at least 2.');
  bad(pools([2, 5, 4]), RR, 'Pool A has 2 players without the No Shows; it needs at least 3.');
});

test('a No Show with a Draw keeps the sheet: a bye in a bracket, the others move up in a pool', () => {
  const gone = (rows, i) => rows.map((r, j) => (j === i ? { ...r, status: 'NoShow' } : r));
  const d = generate(gone(people(10, i => String(i + 1)), 3), SE);
  assert.deepEqual(top(d.singleElimComps), ['P01', 'P02', 'P03', null, 'P05', 'P06', 'P07', 'P08', 'P09', 'P10']);
  // 13 on the sheet make 4 pools; the 12 who are here still do, and the championship stays the sheet's.
  const sheet = people(13, i => poolDraw([4, 3, 3, 3])[i]), g = generate(gone(sheet, 1), RR);
  assert.deepEqual(g.pools[0].players.map(p => p.name + p.poolSlot), ['P01A', 'P03B', 'P04C']);
  assert.equal(g.pools.length, 4);
  assert.deepEqual(g.brackets, generate(sheet, RR).brackets);
  // One without a Draw is left out, as today.
  const rest = [...people(8, i => String(i + 1)), row('Gone', '', { status: 'NoShow' })];
  assert.equal(generate(rest, SE).singleElimComps.length, 8);
});

test('No Shows who would meet do not stop the bracket: it is played to a winner', () => {
  const play = rows => {
    const d = generate(rows, SE), comps = d.singleElimComps;
    let nodes = d.singleElimNodes, matches = d.matches;
    for (let pass = 0; pass < 40; pass++) {
      const p = syncIndividualSingleElim(nodes, matches, comps, 'A');
      nodes = nodes.map((n, i) => ({ ...n, winner: p.winners.find(w => w.index === i)?.winner ?? n.winner }));
      matches = matches.map((m, i) => ({ ...m, ...p.updates.find(u => u.index === i)?.set }));
      const next = matches.findIndex(m => m.ready && !m.done);
      if (next < 0) break;
      matches = matches.map((m, i) => (i === next ? { ...m, done: true, wp: ['M', 'M'], wt: 2, rt: 0 } : m));
    }
    return { champion: nodes.find(n => n.round === 'Final').winner?.name, played: matches.filter(m => m.done).length };
  };
  for (const n of [4, 5, 8, 10, 16, 23, 32]) for (const size of [2, 3, 4]) for (let from = 0; from + size <= n - 2; from++) {
    const { champion, played } = play(people(n, i => String(i + 1)).map((r, i) => (i >= from && i < from + size ? { ...r, status: 'NoShow' } : r)));
    assert.ok(champion, `${n} players, lines ${from + 1} to ${from + size} No Show`);
    assert.equal(played, n - size - 1, 'everyone who is here but the winner loses once');
  }
});

test('clubmates who meet first are a warning only', () => {
  const rows = people(8, i => String(i + 1)); rows[1].dojo = rows[0].dojo;
  const p = plan(rows, SE);
  assert.deepEqual(p.warnings, ['P01 and P02 are clubmates and meet in their first match.']);
  assert.ok(p.places);
});

test('an update that keeps the draw does not read the Draw column', () => {
  const rows = people(8, i => String(i + 1)), places = [...rows].reverse();
  const d = generateDivision({ division: DIV, competitors: rows, teams: [], settings: {}, divisionType: SE, keepPlaces: { places, courts: {} } });
  assert.deepEqual(d.singleElimComps, places);
  const pools = [{ label: 'A', size: 8, players: rows }];
  assert.equal(generateDivision({ division: DIV, competitors: rows, teams: [], settings: {}, divisionType: RR, keepPools: pools }).pools.length, 1);
});
