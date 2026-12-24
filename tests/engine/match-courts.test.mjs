// A court per match (#13): the save-conflict rules of mergeMatchCourts() that tests/match-courts-rebase-test.mjs (the whole
// rebase) does not reach: edits of one place, a match played after its move, a division's court chosen in Setup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bracketNodeCourt, matchCourtKey, mergeMatchCourts, sanitizedMatchCourts, splitByMoves } from '../../app/engine/index.ts';

const clone = v => JSON.parse(JSON.stringify(v));
const bout = (id, white, red, extra = {}) => ({ division: 'Open', elimNodeId: id, singleElim: true, white, red, done: false, wp: [], rp: [], court: 'A', ...extra });
const elim = () => ({
  divisionCourts: { Open: 'A' },
  singleElimComps: { Open: ['a', 'b', 'c', 'd'].map(name => ({ name, dojo: 'X' })) },
  singleElimNodes: { Open: [{ id: 'SF1', round: 'Semifinal' }, { id: 'SF2', round: 'Semifinal' }] },
  allMatches: { Open: [bout('SF1', 'a', 'b'), bout('SF2', 'c', 'd')] },
});
const pool = names => ({
  divisionCourts: { Open: 'A' },
  pools: { Open: [{ label: 'A', players: names.map(([name, poolSlot]) => ({ name, dojo: 'X', poolSlot })) }] },
  allMatches: { Open: names.flatMap(([w, ws], i) => names.slice(i + 1).map(([r, rs]) => ({ division: 'Open', pool: 'A', type: 'individual', white: w, red: r, whitePoolSlot: ws, redPoolSlot: rs, done: false, wp: [], rp: [], court: 'A' }))) },
});
const moved = (st, key, court) => {
  const out = clone(st);
  out.matchCourts = { Open: { ...out.matchCourts?.Open, [key]: court } };
  out.allMatches.Open.forEach(m => { if (matchCourtKey(m) === key) m.court = court; });
  return out;
};
const merge = ({ base = elim(), local, server, rebased = clone(server), own = [], held = () => false, mine = () => false }) => mergeMatchCourts({ base, local, server, rebased, own, held, mine });

test('a substitution or a No Show on the server keeps the moves of the matches it leaves', () => {
  const server = elim();
  server.singleElimComps.Open[0] = { name: 'new', dojo: 'Y' };
  server.singleElimComps.Open[1] = null;
  server.managementRevision = 1;
  const r = merge({ local: moved(elim(), 'elim:SF2', 'B'), server });
  assert.deepEqual(r, { matchCourts: { Open: { 'elim:SF2': 'B' } }, conflict: false, stayed: [], courts: [{ division: 'Open', index: 1, court: 'B' }] });
  // A pool's No Show: C leaves, A-B stays on its moved court, a bout of C is gone.
  const four = pool([['a', 'A'], ['b', 'B'], ['c', 'C'], ['d', 'D']]), three = pool([['d', 'D'], ['b', 'B'], ['a', 'A']]);
  const kept = merge({ base: four, local: moved(four, 'pool:A:A-B', 'B'), server: three });
  assert.equal(kept.conflict, false);
  assert.deepEqual(kept.matchCourts, { Open: { 'pool:A:A-B': 'B' } });
  assert.deepEqual(kept.courts, [{ division: 'Open', index: 2, court: 'B' }]);
  const gone = merge({ base: four, local: moved(four, 'pool:A:A-C', 'B'), server: three });
  assert.deepEqual([gone.conflict, gone.matchCourts, gone.courts], [true, undefined, []]);
});

test('a team pairing of a round robin is known by its two teams', () => {
  const pairs = teams => ({ allMatches: { Open: teams.map(([w, r], i) => ({ division: 'Open', type: 'teamPosition', teamPair: `p${i}`, teamWhite: w, teamRed: r, done: false, wp: [], rp: [], court: 'A' })) } });
  const base = pairs([['T1', 'T2'], ['T3', 'T4']]);
  assert.equal(merge({ base, local: moved(base, 'pair:p1', 'B'), server: pairs([['T1', 'T5'], ['T3', 'T4']]) }).conflict, false);
  assert.equal(merge({ base, local: moved(base, 'pair:p1', 'B'), server: pairs([['T1', 'T2'], ['T3', 'T5']]) }).conflict, true);
});

test('a match moved and then finished on this device keeps the court it was played on', () => {
  const local = moved(elim(), 'elim:SF2', 'B'), rebased = elim();
  Object.assign(local.allMatches.Open[1], { done: true, wp: ['M'] });
  Object.assign(rebased.allMatches.Open[1], { done: true, wp: ['M'] });
  assert.deepEqual(merge({ local, server: elim(), rebased }).courts, [{ division: 'Open', index: 1, court: 'B' }]);
});

test('the division\'s court chosen in Setup here clears its moves; a clear that was not kept does not', () => {
  const base = moved(elim(), 'elim:SF2', 'B'), local = elim();
  local.divisionCourts.Open = 'B';
  local.allMatches.Open.forEach(m => { m.court = 'B'; });
  const rebased = clone(base);
  rebased.divisionCourts.Open = 'B';
  assert.deepEqual(merge({ base: moved(elim(), 'elim:SF2', 'A'), local, server: moved(elim(), 'elim:SF2', 'A'), rebased: { ...moved(elim(), 'elim:SF2', 'A'), divisionCourts: { Open: 'B' } } }),
    { matchCourts: {}, conflict: false, stayed: [], courts: [{ division: 'Open', index: 1, court: 'B' }] });
  assert.deepEqual(merge({ base, local, server: base }).matchCourts, { Open: { 'elim:SF2': 'B' } });
});

test('a division in `own` takes this device\'s entries; nothing moved anywhere is nothing to write', () => {
  const base = moved(elim(), 'elim:SF1', 'B'), local = moved(elim(), 'elim:SF2', 'B');
  assert.deepEqual(merge({ base, local, server: base, rebased: local, own: ['Open'] }), { matchCourts: { Open: { 'elim:SF2': 'B' } }, conflict: false, stayed: [], courts: [] });
  assert.deepEqual(merge({ local: elim(), server: elim() }), { matchCourts: undefined, conflict: false, stayed: [], courts: [] });
});

test('the node rule, the split presentation and the load\'s clean-up', () => {
  const st = { divisionCourts: { Open: 'split' }, matchCourts: { Open: { 'elim:F': 'B', 'champ:C1': 'A' } }, championshipNodes: {} };
  assert.equal(bracketNodeCourt(st, 'Open', 'elim', { id: 'F', round: 'Final', court: 'A' }), 'B');
  assert.equal(bracketNodeCourt({ ...st, matchCourts: undefined }, 'Open', 'elim', { id: 'F', round: 'Final', court: 'B' }), 'A');
  assert.equal(bracketNodeCourt(st, 'Open', 'champ', { id: 'C1', round: 'Semifinal', slot: 1 }, 2), 'A');
  assert.equal(bracketNodeCourt(st, 'Open', 'team', { id: 'T1' }), undefined);
  const one = moved(elim(), 'elim:SF2', 'B');
  assert.equal(splitByMoves(one.matchCourts, 'Open', one.allMatches.Open), true);
  assert.equal(splitByMoves(undefined, 'Open', one.allMatches.Open), false);
  assert.deepEqual(sanitizedMatchCourts({ Open: { a: 'B', b: 'C', c: 1 }, X: 'B', Y: [] }), { Open: { a: 'B' } });
  for (const bad of [null, 'x', 3, ['A']]) assert.equal(sanitizedMatchCourts(bad), undefined);
});

test('a tie played again between others: this device\'s cleared tiebreak move is not brought back', () => {
  const tie = (white, red, court) => ({ division: 'Open', pool: 'A', type: 'individual', tiebreak: true, tiebreakSeries: 1, white, red, wdojo: 'X', rdojo: 'X', done: false, wp: [], rp: [], court });
  const key = matchCourtKey(tie('a', 'b')), st = (matches, matchCourts) => ({ allMatches: { Open: matches }, ...(matchCourts ? { matchCourts } : {}) });
  const base = st([tie('a', 'b', 'B')], { Open: { [key]: 'B' } }), local = st([tie('a', 'c', 'A')]);
  const r = merge({ base, local, server: base, rebased: st([tie('a', 'c', 'A')], base.matchCourts) });
  assert.deepEqual(r, { matchCourts: {}, conflict: false, stayed: [], courts: [] });
  // Undone and not played again: the move waits for it.
  assert.deepEqual(merge({ base, local: st([], base.matchCourts), server: base, rebased: st([]) }).matchCourts, base.matchCourts);
});
