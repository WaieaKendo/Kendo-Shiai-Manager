// app/engine/bracket-edit.ts (#118): swapping two players of a single-elimination bracket by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bracketEditable, bracketEditMatches, bracketMatchRedrawn, sameClubMatches, swapBracketPlaces } from '../../app/engine/bracket-edit.ts';
import { placeIndividualsForSingleElim, singleElimSlotInfo } from '../../app/engine/single-elim.ts';
import { teamBracketNodesForCount } from '../../app/engine/teams.ts';

const p = (name, dojo = `${name}-dojo`, seed = '') => ({ name, dojo, seed });
const people = n => Array.from({ length: n }, (_, i) => p(`P${i + 1}`));

test('every place of every bracket size is in the editor exactly once', () => {
  for (let n = 2; n <= 32; n++) {
    const matches = bracketEditMatches(people(n), teamBracketNodesForCount(n));
    const places = matches.flatMap(m => [m.red, m.white]).filter(s => s.kind === 'player').map(s => s.place).sort((a, b) => a - b);
    assert.deepEqual(places, Array.from({ length: n }, (_, i) => i + 1), `${n} players`);
  }
});

test('a play-in: its two places, and the quarterfinal that waits for its winner', () => {
  const matches = bracketEditMatches(people(9), teamBracketNodesForCount(9));
  assert.deepEqual(matches[0], { id: 'P1', round: 'Play-in', red: { kind: 'player', place: 8, name: 'P8', dojo: 'P8-dojo' }, white: { kind: 'player', place: 9, name: 'P9', dojo: 'P9-dojo' } });
  const qf4 = matches.find(m => m.id === 'QF4');
  assert.equal(qf4.red.place, 7);
  assert.deepEqual(qf4.white, { kind: 'winner', ref: 'P1' });
});

test('an empty place (a No Show) and a missing dojo', () => {
  const [m] = bracketEditMatches([{ name: 'A' }, null], teamBracketNodesForCount(2));
  assert.deepEqual([m.red, m.white], [{ kind: 'player', place: 1, name: 'A', dojo: '' }, { kind: 'empty', place: 2 }]);
});

test('a swap changes two places and nothing else; an empty place or the same place is not swapped', () => {
  const list = [...people(4), null], before = JSON.stringify(list);
  assert.deepEqual(swapBracketPlaces(list, 1, 4).map(x => x?.name), ['P4', 'P2', 'P3', 'P1', undefined]);
  assert.equal(JSON.stringify(list), before);
  assert.equal(swapBracketPlaces(list, 2, 2), list);
  assert.equal(swapBracketPlaces(list, 1, 5), list);
  assert.equal(swapBracketPlaces(list, 1, 9), list);
});

test('same club in the first match: as the draw groups clubs, never for two players without a dojo', () => {
  const warn = (...list) => sameClubMatches(bracketEditMatches(list, teamBracketNodesForCount(list.length)));
  assert.deepEqual(warn(p('A', 'Hilo'), p('B', 'hilo '), p('C'), p('D')), [{ id: 'SF1', red: 'A', white: 'B' }]);
  assert.deepEqual(warn(p('A', 'Aiea'), p('B', 'Waipahu')).length, 1);
  assert.deepEqual(warn(p('A', ''), p('B', '')), []);
  assert.deepEqual(warn(p('A', 'Hilo'), p('B', 'Kona')), []);
});

test('editable until the first point, hansoku or result', () => {
  const m = (x = {}) => ({ done: false, wp: [], rp: [], ...x });
  assert.equal(bracketEditable([m(), m()]), true);
  for (const x of [{ done: true }, { wp: ['M'] }, { rp: ['K'] }, { wt: 1 }, { rt: 1 }]) assert.equal(bracketEditable([m(), m(x)]), false, JSON.stringify(x));
  assert.equal(bracketEditable([]), false);
  assert.equal(bracketEditable(undefined), false);
});

test('seeds 1 to 4 are drawn into four different quarters', () => {
  for (const n of [8, 9, 13, 16, 32]) {
    const nodes = teamBracketNodesForCount(n), info = singleElimSlotInfo(n, nodes);
    const drawn = placeIndividualsForSingleElim(people(n).map((x, i) => ({ ...x, seed: i < 4 ? String(i + 1) : '' })), nodes);
    assert.equal(new Set([1, 2, 3, 4].map(s => info[drawn.findIndex(x => x.seed === String(s)) + 1].quadrant)).size, 4, `${n} players`);
  }
});

test('a match is redrawn when a player on its way stands elsewhere: its own match and the later ones, not the other half', () => {
  const nodes = teamBracketNodesForCount(8), was = people(8), now = swapBracketPlaces(was, 1, 3);
  const redrawn = (a, b) => nodes.filter(n => bracketMatchRedrawn({ places: a, nodes }, { places: b, nodes }, n.id)).map(n => n.id);
  assert.deepEqual(redrawn(was, was), []);
  assert.deepEqual(redrawn(was, now), ['QF1', 'QF2', 'SF1', 'F']);
  assert.deepEqual(redrawn(was, swapBracketPlaces(was, 1, 2)), ['QF1', 'SF1', 'F'], 'the two of one match changed sides');
});

test('a corrected name, a No Show and a late entry are not a redrawn match', () => {
  const nodes = teamBracketNodesForCount(4), was = people(4), change = (i, x) => was.map((c, j) => (j === i ? x : c));
  for (const now of [change(0, p('P1 fixed')), change(0, null), change(0, p('New'))]) assert.equal(bracketMatchRedrawn({ places: was, nodes }, { places: now, nodes }, 'F'), false);
  assert.equal(bracketMatchRedrawn({ places: change(0, null), nodes }, { places: was, nodes }, 'F'), false);
});

test('a bracket that grew or shrank: the matches whose places moved are other matches', () => {
  const draw = n => ({ places: people(n), nodes: teamBracketNodesForCount(n) });
  const redrawn = (a, b) => a.nodes.filter(n => bracketMatchRedrawn(a, b, n.id)).map(n => n.id);
  const side = (d, id, s) => d.nodes.find(n => n.id === id)?.[s];
  // Both draws list the players in the same places; only the template differs.
  assert.deepEqual([side(draw(9), 'P1', 'left').team, side(draw(10), 'P1', 'left').team], [8, 7]);
  const grew = redrawn(draw(9), draw(10));
  assert.ok(grew.includes('P1'), `P1 is 8 v 9 with 9 players and 7 v 8 with 10: ${grew}`);
  assert.ok(redrawn(draw(10), draw(9)).includes('P2'), 'a match the smaller bracket does not have');
  assert.deepEqual(redrawn(draw(10), draw(10)), []);
  // A first match with the same two players on the same sides in both is the same match.
  for (const [a, b] of [[9, 10], [10, 9], [5, 6], [6, 7], [12, 13]]) {
    const was = draw(a), now = draw(b), out = redrawn(was, now);
    for (const n of was.nodes.filter(x => x.left?.team && x.right?.team)) {
      const m = now.nodes.find(x => x.id === n.id), same = m?.left?.team === n.left.team && m?.right?.team === n.right.team;
      assert.equal(out.includes(n.id), !same, `${a} to ${b} players, ${n.id}`);
    }
  }
});

test('a late entry that makes a play-in of a direct place: the match that waits for it now is another one', () => {
  for (const [a, b] of [[8, 9], [7, 8], [6, 7], [3, 4]]) {
    const was = { places: people(a), nodes: teamBracketNodesForCount(a) }, now = { places: people(b), nodes: teamBracketNodesForCount(b) };
    let changed = 0;
    for (const n of was.nodes) {
      const m = now.nodes.find(x => x.id === n.id);
      if (!m || ['left', 'right'].every(s => !!n[s]?.team === !!m[s]?.team)) continue;
      changed++;
      assert.equal(bracketMatchRedrawn(was, now, n.id), true, `${a} to ${b} players, ${n.id}`);
    }
    assert.ok(changed, `${a} to ${b}: a place became a play-in`);
    assert.equal(bracketMatchRedrawn(was, now, 'F'), true, `${a} to ${b}: the final`);
  }
});
