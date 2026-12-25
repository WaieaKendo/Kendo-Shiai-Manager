// A court per match (#13): the save-conflict rules of mergeMatchCourts() that tests/match-courts-rebase-test.mjs (the whole
// rebase) does not reach: edits of one place, a match played after its move, a division's court chosen in Setup.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../app/engine/index.ts';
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

// ---- Moving the rest of a division (#13 PR 2): the new names are read from `engine`, so the tests above run without them.

const poolBout = (white, red, extra = {}) => ({ division: 'Open', pool: 'A', type: 'individual', white, red, whitePoolSlot: white, redPoolSlot: red, done: false, wp: [], rp: [], court: 'A', ...extra });
const tie = extra => poolBout('a', 'b', { tiebreak: true, tiebreakSeries: 1, ...extra });

test('movedCourtFor: a tiebreak\'s own entry, else its pool\'s marker; the marker moves nothing else', () => {
  assert.equal(engine.tiebreakMarkerKey('A'), 'tiebreaks:A');
  const map = { Open: { 'tiebreaks:A': 'B' } };
  assert.equal(engine.movedCourtFor(map, 'Open', tie()), 'B');
  assert.equal(engine.movedCourtFor({ Open: { ...map.Open, [matchCourtKey(tie())]: 'A' } }, 'Open', tie()), 'A');
  assert.equal(engine.movedCourtFor(map, 'Open', poolBout('a', 'b')), undefined);
  assert.equal(engine.movedCourtFor(map, 'Open', tie({ pool: 'B' })), undefined);
  assert.equal(engine.movedCourtFor(map, 'Open', tie({ championship: true })), undefined);
  assert.equal(engine.movedCourtFor(map, 'Other', tie()), undefined);
  assert.equal(engine.movedCourtFor(undefined, 'Open', tie()), undefined);
  assert.equal(engine.movedCourtFor({ Open: { [matchCourtKey(poolBout('a', 'b'))]: 'B' } }, 'Open', poolBout('a', 'b')), 'B');
});

test('a grand champion\'s divisions changed here clear its moves; its entries cleared without that do not go', () => {
  const row = sources => [{ id: 'gc:1', sources, format: 'Single Elimination', court: 'A' }];
  const st = (sources, matchCourts) => ({ allMatches: {}, grandChampions: row(sources), ...(matchCourts ? { matchCourts } : {}) });
  const base = st(['Open', 'Women'], { 'gc:1': { 'elim:F': 'B' } });
  assert.deepEqual(merge({ base, local: st(['Open', 'Kids']), server: base, rebased: st(['Open', 'Kids'], base.matchCourts) }).matchCourts, {});
  assert.deepEqual(merge({ base, local: st(['Open', 'Women']), server: base }).matchCourts, base.matchCourts);
});

test('divisionMovedTo: a pool\'s entry for tiebreaks still to come lists the division only once one is there', () => {
  const map = { Open: { 'tiebreaks:A': 'B', 'pool:A:a-b': 'A' } };
  assert.equal(engine.divisionMovedTo(map, 'Open', 'B'), false);
  assert.equal(engine.divisionMovedTo(map, 'Open', 'B', [poolBout('a', 'b')]), false);
  assert.equal(engine.divisionMovedTo(map, 'Open', 'B', [poolBout('a', 'b'), tie({ court: 'A' })]), false);
  assert.equal(engine.divisionMovedTo(map, 'Open', 'B', [tie({ court: 'B' })]), true);
  assert.equal(engine.divisionMovedTo({ Open: { 'pool:A:a-b': 'B' } }, 'Open', 'B'), true);
});

test('restOfDivisionKeys: a bracket place nobody plays is no match', () => {
  const st = elim();
  Object.assign(st.singleElimNodes.Open[1], { left: { team: 3 }, right: null });
  Object.assign(st.singleElimNodes.Open[0], { left: { team: 1 }, right: { team: 2 } });
  assert.deepEqual(engine.restOfDivisionKeys(st, 'Open', 'A', -1), ['elim:SF1']);
});

test('restOfDivisionKeys: every unstarted match of the court but the open one, and each unfinished pool\'s marker', () => {
  const matches = [
    poolBout('a', 'b'), poolBout('a', 'c'), poolBout('b', 'c', { wp: ['M'] }), poolBout('a', 'd', { done: true }), poolBout('b', 'd', { court: 'B' }),
    poolBout('e', 'f', { pool: 'B', done: true }),
  ];
  const keys = current => engine.restOfDivisionKeys({ allMatches: { Open: matches } }, 'Open', 'A', current).sort();
  assert.deepEqual(keys(0), ['pool:A:a-c', 'tiebreaks:A']);
  assert.deepEqual(keys(-1), ['pool:A:a-b', 'pool:A:a-c', 'tiebreaks:A']);
  assert.deepEqual(engine.restOfDivisionKeys({ allMatches: { Open: matches } }, 'Open', 'B', -1).sort(), ['pool:A:b-d', 'tiebreaks:A']);
});

test('restOfDivisionKeys: bracket nodes without bouts move too', () => {
  const st = elim();
  st.singleElimNodes.Open.push({ id: 'F', round: 'Final', slot: 0 });
  assert.deepEqual(engine.restOfDivisionKeys(st, 'Open', 'A', 0).sort(), ['elim:F', 'elim:SF2']);
  assert.deepEqual(engine.restOfDivisionKeys(st, 'Open', 'B', -1), []);
});

test('restOfDivisionKeys: the open bout\'s whole team pairing stays', () => {
  const team = (node, position) => ({ division: 'T', type: 'teamPosition', teamNodeId: node, teamPair: `p-${node}`, position, done: false, wp: [], rp: [], court: 'A' });
  const st = { allMatches: { T: ['Senpo', 'Taisho'].flatMap(p => [team('SF1', p), team('SF2', p)]) },
    teamBracketNodes: { T: [{ id: 'SF1', court: 'A' }, { id: 'SF2', court: 'A' }, { id: 'F', court: 'A' }] } };
  assert.deepEqual(engine.restOfDivisionKeys(st, 'T', 'A', 0).sort(), ['team:F', 'team:SF2']);
});

test('keepOpenMatch: the open match, when the one that would replace it is there by a move', () => {
  const list = [poolBout('a', 'b'), poolBout('c', 'd'), poolBout('a', 'c')], [first, , third] = list;
  const st = (matches, entries) => ({ allMatches: { Open: matches }, ...(entries ? { matchCourts: { Open: entries } } : {}) });
  const keep = (state, open, next = 0) => engine.keepOpenMatch(state, 'Open', 'A', next, open);
  assert.equal(keep(st(list), [third]), 0, 'no moves');
  assert.equal(keep(st(list, { [matchCourtKey(third)]: 'A' }), [third]), 0, 'the next one was not moved');
  const entries = { [matchCourtKey(first)]: 'A' };
  assert.equal(keep(st(list, entries), [third]), 2);
  assert.equal(keep(st(list, entries), [null, undefined, third]), 2);
  assert.equal(keep(st(list, entries), []), 0, 'no open match');
  assert.equal(keep(st(list, entries), [third], 3), 3, 'nothing ready');
  assert.equal(keep(st([first, list[1], { ...third, done: true }], entries), [third]), 0, 'finished');
  assert.equal(keep(st([first, list[1], { ...third, court: 'B' }], entries), [third]), 0, 'moved away');
  assert.equal(keep(st([first, list[1], { ...third, wp: ['M'] }], entries), []), 2, 'half played, though the court had left it');
  assert.equal(keep(st([first, third, list[1]], entries), [{ ...third, poolOrder: 9 }]), 1, 'found by its place in the draw after a rebuild');
});

test('keepOpenMatch, matchesAfter: a draw with "Winner of" places, an earlier match ready meanwhile (#210)', () => {
  const match = (id, extra) => ({ division: 'gc:1', court: 'A', type: 'individual', singleElim: true, elimNodeId: id, white: `${id} w`, red: `${id} r`, done: false, wp: [], rp: [], ...extra });
  const list = [match('SF1'), match('SF2'), match('F', { white: '', red: '' })], places = { 'gc:1': [{ name: 'a', dojo: '', winnerOf: 'Open' }] };
  const keep = (open, matches = list, singleElimComps = places) => engine.keepOpenMatch({ allMatches: { 'gc:1': matches }, singleElimComps }, 'gc:1', 'A', 0, open);
  assert.equal(keep([list[1]]), 1, 'the open match');
  assert.equal(keep([list[1]], list, { 'gc:1': [{ name: 'a', dojo: '' }] }), 0, 'a draw without places: as before');
  assert.equal(keep([list[1]], [list[0], { ...list[1], white: '' }, list[2]]), 0, 'the open match lost its player');
  assert.equal(keep([{ ...list[1], done: true }], [list[0], { ...list[1], done: true }, list[2]]), 0, 'the open match is finished');
  assert.equal(keep([], [list[0], { ...list[1], wp: ['M'] }, list[2]]), 1, 'a match with a point comes first');
  assert.deepEqual(engine.matchesAfter(undefined, 'gc:1', list, 1, places), [list[0], list[2]], 'the earlier one is next');
  assert.deepEqual(engine.matchesAfter(undefined, 'gc:1', list, 1, {}), [list[2]]);
});

test('matchesAfter: a moved match that comes earlier is played next', () => {
  const list = [poolBout('a', 'b'), poolBout('c', 'd'), poolBout('a', 'c'), poolBout('b', 'd')];
  assert.deepEqual(engine.matchesAfter(undefined, 'Open', list, 1), list.slice(2));
  const courts = { Open: { [matchCourtKey(list[0])]: 'A', [matchCourtKey(list[3])]: 'A' } };
  assert.deepEqual(engine.matchesAfter(courts, 'Open', list, 2), [list[0], list[3]]);
  assert.deepEqual(engine.matchesAfter(courts, 'Open', [{ ...list[0], done: true }, ...list.slice(1)], 2), [list[3]]);
  assert.deepEqual(engine.matchesAfter(courts, 'Open', list, -1), list);
});

test('a team pairing under way is finished before a moved one', () => {
  const team = (node, position, extra = {}) => ({ division: 'T', type: 'teamPosition', teamNodeId: node, teamPair: `p-${node}`, position, white: 'w', red: 'r', done: false, wp: [], rp: [], court: 'B', ...extra });
  const list = (first = {}) => [team('SF1', 'Senpo'), team('SF1', 'Taisho'), team('SF2', 'Senpo', { done: true, wp: ['M'], ...first }), team('SF2', 'Chuken'), team('SF2', 'Taisho'), team('F', 'Senpo')];
  const moves = { T: { 'team:SF1': 'B' } }, keep = (matches, open, matchCourts = moves) => engine.keepOpenMatch({ allMatches: { T: matches }, matchCourts }, 'T', 'B', 0, open);
  const matches = list();
  assert.equal(keep(matches, [matches[2]]), 3, 'the pointer on a finished bout');
  assert.equal(keep(matches, []), 3, 'the court had left it between two bouts');
  assert.equal(keep(matches, [matches[2]], null), 0, 'no moves');
  const over = matches.map(m => (m.teamNodeId === 'SF2' ? { ...m, done: true } : m));
  assert.equal(keep(over, [over[4]]), 0, 'the pairing is over');
  assert.deepEqual(engine.matchesAfter(moves, 'T', matches, 3), [matches[4], matches[0], matches[1], matches[5]]);
  assert.deepEqual(engine.matchesAfter(undefined, 'T', matches, 3), matches.slice(4));
});

test('two pending bracket places are not one entrant: a move survives the other place being filled', () => {
  // #13 PR 3: {name:'', dojo:'', winnerOf} places have no name to be found by.
  const slot = winnerOf => ({ name: '', dojo: '', winnerOf });
  const base = elim();
  base.singleElimComps.Open = [slot('Kids'), { name: 'b', dojo: 'X' }, slot('Women'), { name: 'd', dojo: 'X' }];
  base.allMatches.Open = [bout('SF1', '', 'b'), bout('SF2', '', 'd')];
  const server = clone(base);
  server.singleElimComps.Open[2] = { name: 'c', dojo: 'X', winnerOf: 'Women' };
  server.allMatches.Open[1].white = 'c';
  const local = clone(base);
  local.matchCourts = { Open: { 'elim:SF2': 'B' } };
  local.allMatches.Open[1].court = 'B';
  const r = merge({ base, local, server });
  assert.deepEqual(r.matchCourts, { Open: { 'elim:SF2': 'B' } });
  assert.equal(r.conflict, false);
});
