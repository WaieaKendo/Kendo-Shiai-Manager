// app/engine/bracket-reopen.ts (#215, "edit result"): what reopening a finished bracket match resets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { forgetReopenedHistory, forgetTiebreakHistory, planReopen, REOPEN_REMOVE, REOPEN_SET } from '../../app/engine/bracket-reopen.ts';

const nodes = [
  { id: 'QF1', round: 'Quarterfinal', left: { team: 1 }, right: { team: 2 } },
  { id: 'QF2', round: 'Quarterfinal', left: { team: 3 }, right: { team: 4 } },
  { id: 'SF1', round: 'Semifinal', left: { ref: 'QF1' }, right: { ref: 'QF2' } },
  { id: 'SF2', round: 'Semifinal', left: { team: 5 }, right: { team: 6 } },
  { id: 'F', round: 'Final', left: { ref: 'SF1' }, right: { ref: 'SF2' } },
];
const m = (id, over = {}) => ({ elimNodeId: id, position: id, white: 'A', red: 'B', done: true, ...over });
const all = () => nodes.map(n => m(n.id));

test('reopening a first-round match resets it and every later round it feeds, not the other side of the bracket', () => {
  const plan = planReopen(all(), nodes, 'QF1');
  assert.deepEqual(plan.steps.map(s => s.nodeId), ['QF1', 'SF1', 'F']);
  assert.deepEqual(plan.nodeIds, ['QF1', 'SF1', 'F']);
  assert.deepEqual(plan.steps.map(s => s.index), [0, 2, 4]);
});

test('reopening the Final resets only the Final', () => {
  assert.deepEqual(planReopen(all(), nodes, 'F').steps.map(s => s.nodeId), ['F']);
});

test('later rounds that are not finished and not started are not listed, but their node still counts as fed', () => {
  const list = all(); list[4].done = false;
  const plan = planReopen(list, nodes, 'QF1');
  assert.deepEqual(plan.steps.map(s => s.nodeId), ['QF1', 'SF1']);
  assert.deepEqual(plan.nodeIds, ['QF1', 'SF1', 'F']);
});

test('nothing to reopen: unfinished, unknown, no match, team match, tiebreak only, no nodes', () => {
  const list = all(); list[0].done = false;
  assert.equal(planReopen(list, nodes, 'QF1'), null);
  assert.equal(planReopen(all(), nodes, 'ZZ'), null);
  assert.equal(planReopen([], nodes, 'F'), null);
  assert.equal(planReopen(all().map(x => ({ ...x, teamNodeId: x.elimNodeId })), nodes, 'F'), null);
  assert.equal(planReopen(all().map(x => ({ ...x, tiebreak: true })), nodes, 'F'), null);
  assert.equal(planReopen(all(), null, 'F'), null);
});

test('championship matches (champNodeId) are planned the same way', () => {
  const list = nodes.map(n => ({ champNodeId: n.id, white: 'A', red: 'B', done: true }));
  assert.deepEqual(planReopen(list, nodes, 'SF2').steps.map(s => s.nodeId), ['SF2', 'F']);
});

test('the reset values: a result is cleared, completedResult is removed, nothing new is added', () => {
  assert.deepEqual({ ...REOPEN_SET }, { done: false, winner: '', wp: [], rp: [], wt: 0, rt: 0 });
  assert.deepEqual([...REOPEN_REMOVE], ['completedResult', 'scoredBy']);
});

test('a later match already being scored is reset with the rest and marked in progress', () => {
  const list = all(); list[4].done = false; list[4].wp = ['M'];
  const plan = planReopen(list, nodes, 'QF1');
  assert.deepEqual(plan.steps.map(s => [s.nodeId, s.inProgress]), [['QF1', false], ['SF1', false], ['F', true]]);
  const claimed = all(); claimed[4].done = false; claimed[4].scoredBy = { clientId: 'x', at: 1 };
  assert.equal(planReopen(claimed, nodes, 'QF1').steps.at(-1).inProgress, true);
});

test('a bye node (no match) is in nodeIds but not in the steps', () => {
  const byeNodes = [{ id: 'R1', round: 'Round 1', left: { team: 1 }, right: null }, ...nodes.slice(1)];
  const list = all().slice(1);
  const plan = planReopen(list, byeNodes.map(n => n.id === 'SF1' ? { ...n, left: { ref: 'R1' } } : n), 'SF2');
  assert.deepEqual(plan.steps.map(s => s.nodeId), ['SF2', 'F']);
});

test('history: only the reopened matches\' patches go; other matches, other divisions and an unrelated insert stay', () => {
  const patch = (div, i, id) => ({ path: ['allMatches', div, i, 'rp'], matchIdentity: id });
  const tiebreak = { division: 'Sword', type: 'individual', elimNodeId: 'TB', white: 'A', red: 'B' };
  const stack = [
    { label: 'Score', patches: [patch('Sword', 0, 'elim:Sword:SF1'), patch('Sword', 1, 'elim:Sword:SF2')] },
    { label: 'Finish', patches: [patch('Sword', 2, 'elim:Sword:F')] },
    { label: 'Other division', patches: [patch('Bow', 0, 'elim:Bow:SF1')] },
    { label: 'Tiebreak', patches: [], matchOps: { Sword: { remove: [], insert: [{ after: null, match: tiebreak }], patches: [patch('Sword', 0, 'elim:Sword:SF1'), patch('Sword', 1, 'elim:Sword:SF2')] } } },
    { label: 'Removed F', patches: [], matchOps: { Sword: { remove: ['elim:Sword:F'], insert: [], restore: [], patches: [] } } },
    { label: 'No identity', patches: [{ path: ['allMatches', 'Sword', 0, 'wp'] }, { path: ['allMatches', 'Sword', 5, 'wp'] }] },
  ];
  const out = forgetReopenedHistory(stack, 'Sword', ['elim:Sword:SF1', 'elim:Sword:F'], [0, 2]);
  assert.deepEqual(out.map(a => a.label), ['Score', 'Other division', 'Tiebreak', 'No identity']);
  assert.deepEqual(out[0].patches.map(p => p.matchIdentity), ['elim:Sword:SF2']);
  assert.equal(out[1], stack[2]);
  assert.equal(out[2].matchOps.Sword.insert.length, 1);
  assert.deepEqual(out[2].matchOps.Sword.patches.map(p => p.matchIdentity), ['elim:Sword:SF2']);
  assert.deepEqual(out[3].patches.map(p => p.path[2]), [5]);
});

test('history (#319): an entry left with only what followed from the reopened score is dropped', () => {
  const at = (field, i, id) => ({ path: ['allMatches', 'Sword', i, field], matchIdentity: id });
  const after = [{ path: ['matches', 0, 'done'] }, { path: ['score', 'W', 0] }, { path: ['current'] }, { path: ['currentByDivision', 'Sword'] },
    { path: ['courtState', 'A', 'index'] }, { path: ['singleElimNodes', 'Sword', 0, 'winner'] }, at('white', 2, 'elim:Sword:F'), at('ready', 2, 'elim:Sword:F')];
  const finish = { label: 'Next Match', patches: [at('done', 0, 'elim:Sword:SF1'), ...after] };
  const other = { label: 'Next Match', patches: [at('done', 1, 'elim:Sword:SF2'), ...after] };
  const both = { label: 'Both', patches: [at('done', 0, 'elim:Sword:SF1'), at('done', 1, 'elim:Sword:SF2'), ...after] };
  const out = forgetReopenedHistory([finish, other, both], 'Sword', ['elim:Sword:SF1'], [0]);
  assert.deepEqual(out.map(a => a.label), ['Next Match', 'Both']);
  assert.equal(out[0], other);
  // The Final is reset with it: the other semifinal's finish keeps the player it sent there, so its Undo takes that one out again.
  const kept = forgetReopenedHistory([other, both], 'Sword', ['elim:Sword:SF1', 'elim:Sword:F'], [0, 2], true);
  assert.equal(kept[0], other);
  assert.ok(kept[1].patches.some(p => p.path[3] === 'white') && !kept[1].patches.some(p => p.matchIdentity === 'elim:Sword:SF1'));
});

test('history: nothing to forget returns the same list', () => {
  const stack = [{ label: 'x', patches: [{ path: ['allMatches', 'Sword', 1, 'rp'], matchIdentity: 'elim:Sword:SF2' }] }];
  assert.equal(forgetReopenedHistory(stack, 'Sword', ['elim:Sword:SF1'], [0]), stack);
});

test('tiebreak history (#210): Undo keeps the finish without its tiebreaks, Redo drops the entry; other divisions stay', () => {
  const bout = (div, id) => ({ path: ['allMatches', div, 0, 'done'], matchIdentity: id });
  const tie = div => ({ division: div, pool: 'A', type: 'individual', tiebreak: true, white: 'A', red: 'B' });
  const made = div => ({ label: `Finish ${div}`, patches: [], matchOps: { [div]: { remove: [], insert: [{ after: null, match: tie(div) }], patches: [bout(div, `pool:${div}:A:1`)] } } });
  const scored = { label: 'Tiebreak point', patches: [bout('gc:g1', 'tiebreak:gc:g1:A:A:B')] };
  const stack = [made('gc:g1'), scored, made('Open')];
  const undo = forgetTiebreakHistory(stack, 'gc:g1', false);
  assert.deepEqual(undo.map(a => a.label), ['Finish gc:g1', 'Finish Open']);
  assert.deepEqual(undo[0].matchOps['gc:g1'].insert, []);
  assert.equal(undo[0].matchOps['gc:g1'].patches.length, 1);
  assert.equal(undo[1], stack[2]);
  assert.deepEqual(forgetTiebreakHistory(stack, 'gc:g1', true), [stack[2]]);
  const none = [made('Open')];
  assert.equal(forgetTiebreakHistory(none, 'gc:g1', true), none);
});
