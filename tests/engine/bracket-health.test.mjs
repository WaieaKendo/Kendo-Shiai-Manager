// app/engine/bracket-health.ts (#215, problem 4): a finished bracket match with an empty side, or whose feeder is open.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findBracketProblems } from '../../app/engine/bracket-health.ts';

const nodes = [
  { id: 'SF1', round: 'Semifinal', left: { team: 1 }, right: { team: 2 } },
  { id: 'SF2', round: 'Semifinal', left: { team: 3 }, right: { team: 4 } },
  { id: 'F', round: 'Final', left: { ref: 'SF1' }, right: { ref: 'SF2' } },
];
const m = (id, over = {}) => ({ elimNodeId: id, position: id === 'F' ? 'Final' : `Semifinal ${id.slice(2)}`, white: 'A', red: 'B', done: true, ...over });

test('a healthy bracket has no problems, finished or not', () => {
  assert.deepEqual(findBracketProblems('D', [m('SF1'), m('SF2'), m('F')], nodes), []);
  assert.deepEqual(findBracketProblems('D', [m('SF1'), m('SF2', { done: false }), m('F', { done: false, white: '', red: '' })], nodes), []);
  assert.deepEqual(findBracketProblems('D', [], nodes), []);
  assert.deepEqual(findBracketProblems('D', [m('F')], null), []);
});

test('the 11/21 Final: finished with an empty red side', () => {
  const found = findBracketProblems('Yudansha', [m('SF1'), m('SF2'), m('F', { red: '' })], nodes);
  assert.deepEqual(found.map(p => [p.nodeId, p.kind, p.index]), [['F', 'empty-side', 2]]);
  assert.match(found[0].text, /Yudansha: Final is finished but its red side is empty\./);
  assert.match(findBracketProblems('D', [m('F', { white: '', red: '' })], nodes)[0].text, /sides are empty/);
});

test('a finished match whose feeder is not finished', () => {
  const found = findBracketProblems('D', [m('SF1', { done: false }), m('SF2'), m('F')], nodes);
  assert.deepEqual(found.map(p => [p.nodeId, p.kind]), [['F', 'feeder-open']]);
  assert.match(found[0].text, /Final is finished but Semifinal 1 \(which feeds it\) is not\./);
});

test('a bye is not a problem: no match, or the match single elimination makes for every node (unfinished, no names)', () => {
  assert.deepEqual(findBracketProblems('D', [m('SF2'), m('F')], nodes), []);
  const bye = m('SF1', { done: false, white: '', red: '', ready: false });
  assert.deepEqual(findBracketProblems('D', [bye, m('SF2'), m('F')], nodes), [], 'the real shape of a bye node');
  assert.deepEqual(findBracketProblems('D', [m('SF1', { done: false, white: 'A', red: '' }), m('SF2'), m('F')], nodes), [], 'a node waiting for one side is not open either');
  assert.equal(findBracketProblems('D', [m('SF1', { done: false }), m('SF2'), m('F')], nodes).length, 1, 'both sides named and unfinished is open');
});

test('championship and team brackets: their node fields and team names', () => {
  const champ = findBracketProblems('D', [{ champNodeId: 'SF1', position: 'Semifinal', white: 'A', red: 'B', done: false }, { champNodeId: 'F', position: 'Final', white: 'A', red: 'B', done: true }], nodes);
  assert.deepEqual(champ.map(p => p.kind), ['feeder-open']);
  const bout = (over = {}) => ({ teamNodeId: 'F', teamWhite: 'Team 1', teamRed: 'Team 2', white: 'x', red: 'y', position: 'Senpo', done: true, ...over });
  assert.deepEqual(findBracketProblems('T', [bout(), bout({ position: 'Chuken' })], nodes), [], 'all bouts done, both teams named');
  assert.equal(findBracketProblems('T', [bout({ teamRed: '' }), bout()], nodes)[0].kind, 'empty-side');
  assert.deepEqual(findBracketProblems('T', [bout({ done: false }), bout()], nodes), [], 'a team match with bouts to play is not finished');
});

test('tie-break bouts and junk entries are ignored', () => {
  assert.deepEqual(findBracketProblems('D', [m('F', { tiebreak: true, red: '' }), null, 'x'], nodes), []);
});

test('findAllBracketProblems checks every division with its own kind of bracket', async () => {
  const { findAllBracketProblems } = await import('../../app/engine/bracket-health.ts');
  const teamNodes = [{ id: 'T1', round: 'Final', left: { team: 1 }, right: { team: 2 } }];
  const allMatches = {
    Single: [m('SF1'), m('SF2'), m('F', { red: '' })],
    Champ: [{ champNodeId: 'C1', position: 'Final', white: 'A', red: 'B', done: true }],
    Team: [{ teamNodeId: 'T1', position: 'Final', teamWhite: 'X', teamRed: '', done: true }],
    Pools: [{ pool: 'A', white: 'A', red: 'B', done: true }],
  };
  const found = findAllBracketProblems(allMatches, {
    singleElimNodes: { Single: nodes },
    championshipNodes: { Champ: [{ id: 'C1', round: 'Final', left: { team: 1 }, right: { team: 2 } }] },
    teamBracketNodes: { Team: teamNodes },
  });
  assert.deepEqual(found.map(p => [p.division, p.nodeId, p.kind]), [['Single', 'F', 'empty-side'], ['Team', 'T1', 'empty-side']]);
  assert.deepEqual(findAllBracketProblems(null, {}), []);
});
