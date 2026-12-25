// app/engine/stray-bouts.ts (#305): after a save conflict, which of this device's scored bouts have players the merged copy's
// bracket did not send there. One rule for single elimination (also a grand champion's), a championship after pools, and teams.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settledTeamBracket, strayBouts } from '../../app/engine/stray-bouts.ts';
import { matchSyncIdentity } from '../../app/engine/integrity.ts';
import { championshipSides, isBracketBout, leadsTo, winningSide } from '../../app/engine/index.ts';

const DIV = 'Open', GC = 'gc:g1';
const clone = v => JSON.parse(JSON.stringify(v));
const id = m => matchSyncIdentity(m);
const of = (copy, node) => copy.matches.find(m => (m.elimNodeId || m.champNodeId || m.teamNodeId) === node);
const change = (copy, fn) => { const out = clone(copy); fn(out); return out; };
/** The stray bouts of `scored` (nodes), as their nodes. */
const stray = (now, server, mine, scored, div = DIV) => {
  const node = i => { const m = [...now.matches, ...mine.matches].find(x => id(x) === i); return m.elimNodeId || m.champNodeId || m.teamNodeId; };
  return strayBouts(div, now, server, mine, scored.map(n => id(of(mine, n)))).map(node);
};
const win = (m, side) => Object.assign(m, { done: true, wp: side === 'white' ? ['M', 'K'] : [], rp: side === 'red' ? ['M', 'K'] : [] });

// ---- Single elimination: SF1 (P1 red, P2 white), SF2 (P3 red, P4 white), Final ------------------------------------------
const elim = (division, node, red = '', white = '') => ({ division, pool: 'Championship', type: 'individual', championship: true, singleElim: true, elimNodeId: node, red, white, rdojo: '', wdojo: '', done: false, wp: [], rp: [] });
const bracket = (names = ['P1', 'P2', 'P3', 'P4'], division = DIV) => ({
  singleElimComps: names.map(name => name && { name, dojo: '' }),
  singleElimNodes: [
    { id: 'SF1', round: 'Semifinal', court: 'A', slot: 0, left: { team: 1 }, right: { team: 2 }, winner: null },
    { id: 'SF2', round: 'Semifinal', court: 'A', slot: 1, left: { team: 3 }, right: { team: 4 }, winner: null },
    { id: 'F', round: 'Final', court: 'A', slot: 0, left: { ref: 'SF1' }, right: { ref: 'SF2' }, winner: null },
  ],
  matches: [elim(division, 'SF1', names[0] || '', names[1] || ''), elim(division, 'SF2', names[2] || '', names[3] || ''), elim(division, 'F')],
});
/** SF1 and SF2 won by `a` and `b` (sides), and one point in the Final. */
const played = (copy, a = 'red', b = 'red') => change(copy, c => {
  win(of(c, 'SF1'), a); win(of(c, 'SF2'), b);
  Object.assign(of(c, 'F'), { red: of(c, 'SF1')[a], white: of(c, 'SF2')[b], wp: ['M'] });
});

test('single elimination: a Final keeps its score while both its players got there, and no longer', () => {
  const server = bracket(), mine = played(server), all = ['SF1', 'SF2', 'F'];
  assert.deepEqual(stray(mine, server, mine, all), []);
  // The first semifinal's result is not in the merged copy: the Final goes, the other semifinal stays.
  const held = change(mine, c => { c.matches[0] = clone(server.matches[0]); });
  assert.deepEqual(stray(held, server, mine, all), ['F']);
  const other = change(server, c => win(of(c, 'SF1'), 'white')), now = change(mine, c => { c.matches[0] = clone(other.matches[0]); });
  assert.deepEqual(stray(now, other, mine, ['SF2', 'F']), ['F'], 'another winner there');
  // The merged Final still has both names written on it: the bracket decides, not the names.
  assert.equal(of(now, 'F').red, 'P1');
});

test('a stray match takes the later ones with it, in one pass', () => {
  const server = bracket(['P1', 'P2', 'P3', 'P4']), mine = played(server);
  const now = change(mine, c => { c.singleElimComps[0] = null; }), theirs = change(server, c => { c.singleElimComps[0] = null; of(c, 'SF1').red = ''; });
  assert.deepEqual(stray(now, theirs, mine, ['F', 'SF2', 'SF1']), ['SF1', 'F']);
});

test('two No Shows in one match (#118) give the next match a bye: the player there keeps the score', () => {
  // P1 and P2 are No Shows, so SF2's winner is alone in the Final and goes on.
  const eight = { singleElimComps: [null, null, { name: 'P3' }, { name: 'P4' }, { name: 'P5' }, { name: 'P6' }], matches: [], singleElimNodes: [
    { id: 'Q1', left: { team: 1 }, right: { team: 2 } }, { id: 'Q2', left: { team: 3 }, right: { team: 4 } }, { id: 'Q3', left: { team: 5 }, right: { team: 6 } },
    { id: 'S1', left: { ref: 'Q1' }, right: { ref: 'Q2' } }, { id: 'F', left: { ref: 'S1' }, right: { ref: 'Q3' } }].map(n => ({ round: 'R', court: 'A', slot: 0, winner: null, ...n })) };
  eight.matches = [elim(DIV, 'Q1'), elim(DIV, 'Q2', 'P3', 'P4'), elim(DIV, 'Q3', 'P5', 'P6'), elim(DIV, 'S1'), elim(DIV, 'F')];
  const mine = change(eight, c => { win(of(c, 'Q2'), 'red'); win(of(c, 'Q3'), 'white'); Object.assign(of(c, 'F'), { red: 'P3', white: 'P6', wp: ['M'] }); });
  assert.deepEqual(stray(mine, eight, mine, ['Q2', 'Q3', 'F']), []);
  assert.deepEqual(stray(change(mine, c => { c.matches[1] = clone(eight.matches[1]); }), eight, mine, ['Q3', 'F']), ['F']);
});

test('a corrected name is the same player; in a grand champion a new name on a place is another person', () => {
  const names = (c, to) => { c.singleElimComps[0].name = to; c.matches.forEach(m => { for (const s of ['white', 'red']) if (m[s] === 'P1') m[s] = to; }); };
  for (const [div, want] of [[DIV, []], [GC, ['SF1', 'F']]]) {
    const server = bracket(undefined, div), mine = played(server), there = change(server, c => names(c, 'P1 Corrected')), now = change(mine, c => names(c, 'P1 Corrected'));
    assert.deepEqual(stray(now, there, mine, ['SF1', 'F'], div), want, div);
    // Two entrants who changed places are other players, in every bracket.
    const swap = c => { [c.singleElimComps[0], c.singleElimComps[2]] = [c.singleElimComps[2], c.singleElimComps[0]]; };
    assert.deepEqual(stray(change(mine, swap), change(server, swap), mine, ['SF1'], div), ['SF1'], `${div}: swapped`);
  }
});

test('a draw saved without its places, or with its sides the other way round: the players written on the match count', () => {
  const server = bracket(), mine = played(server), old = c => { delete c.singleElimComps; };
  assert.deepEqual(stray(change(mine, old), change(server, old), change(mine, old), ['SF1', 'SF2', 'F']), []);
  assert.deepEqual(stray(change(mine, c => { old(c); of(c, 'F').red = ''; }), server, mine, ['F']), ['F'], 'a side that is empty');
  const turned = change(server, c => { c.matches.slice(0, 2).forEach(m => { [m.white, m.red] = [m.red, m.white]; }); }), scored = change(turned, c => { of(c, 'SF1').wp = ['M']; });
  assert.deepEqual(stray(scored, turned, scored, ['SF1']), []);
});

// ---- Championship after pools: A1 v B1 ----------------------------------------------------------------------------------
const poolBout = (pool, white, red, extra) => ({ division: DIV, pool, type: 'individual', white, red, wdojo: '', rdojo: '', done: true, wp: ['M'], rp: [], ...extra });
const pools = () => ({
  pools: ['A', 'B'].map(l => ({ label: l, players: [{ name: `${l}1`, dojo: '' }, { name: `${l}2`, dojo: '' }] })), brackets: [['A1', 'B1']],
  championshipNodes: [{ id: 'C1', round: 'Final', court: 'A', slot: 0, left: { seed: 'A1' }, right: { seed: 'B1' } }],
  matches: [poolBout('A', 'A1', 'A2'), poolBout('B', 'B1', 'B2'),
    { division: DIV, pool: 'Championship', type: 'individual', championship: true, templateNode: true, champNodeId: 'C1', position: 'Final', red: 'A1', white: 'B1', rdojo: '', wdojo: '', done: false, wp: [], rp: [], ready: true }],
});

test('championship after pools: another pool winner makes the score stray, an undecided pool is not judged', () => {
  const server = pools(), mine = change(server, c => { of(c, 'C1').wp = ['M']; });
  assert.deepEqual(stray(mine, server, mine, ['C1']), []);
  const other = c => Object.assign(c.matches[0], { wp: [], rp: ['M'] });
  assert.deepEqual(stray(change(mine, other), change(server, other), mine, ['C1']), ['C1']);
  const open = c => Object.assign(c.matches[0], { done: false, wp: [] });
  assert.deepEqual(stray(change(mine, open), change(server, open), mine, ['C1']), []);
  // Filled again, the undecided seed's side stays as it is written.
  assert.deepEqual(championshipSides(DIV, change(mine, open)).map(u => [u.index, u.set.red, u.set.white]), [[2, 'A1', 'B1']]);
});

// ---- Teams: SF1 (TA red, TB white), SF2 (TC red, TD white), Final; three bouts a match ----------------------------------
const POS = ['Senpo', 'Chuken', 'Taisho'];
const bouts = (node, red, white) => POS.map(position => ({ division: DIV, pool: 'R', type: 'teamPosition', position, teamPair: `node-${node}`, teamNodeId: node, teamWhite: white, teamRed: red, white: `${white} ${position}`, red: `${red} ${position}`, wdojo: white, rdojo: red, done: false, wp: [], rp: [], court: 'A', bracketSlot: 0 }));
const teams = () => ({
  teamFormat: '3-Person Team', teamElimTeams: ['TA', 'TB', 'TC', 'TD'].map(team => ({ team, members: {} })),
  teamBracketNodes: [
    { id: 'SF1', round: 'Semifinal', court: 'A', slot: 0, left: { team: 1 }, right: { team: 2 }, winner: '' },
    { id: 'SF2', round: 'Semifinal', court: 'A', slot: 1, left: { team: 3 }, right: { team: 4 }, winner: '' },
    { id: 'F', round: 'Final', court: 'A', slot: 0, left: { ref: 'SF1' }, right: { ref: 'SF2' }, winner: '' }],
  matches: [...bouts('SF1', 'TA', 'TB'), ...bouts('SF2', 'TC', 'TD')],
});
const teamPlayed = copy => change(copy, c => {
  c.matches.forEach(m => win(m, 'red')); c.teamBracketNodes[0].winner = 'TA'; c.teamBracketNodes[1].winner = 'TC';
  c.matches.push(...bouts('F', 'TA', 'TC')); c.matches[6].wp = ['M'];
});
const strayIds = (now, server, mine) => strayBouts(DIV, now, server, mine, mine.matches.filter(m => m.done || m.wp.length).map(id));

test('teams: the Final needs every bout of the semifinals, and is made again when it can be', () => {
  const server = teams(), mine = teamPlayed(server), final = mine.matches[6];
  assert.deepEqual(strayIds(mine, server, mine), []);
  // One bout of SF1 is not kept: the other bouts of the match stay, the Final's score goes.
  const now = change(mine, c => { c.matches[1] = clone(server.matches[1]); });
  assert.deepEqual(strayIds(now, server, mine), [id(final)]);
  const left = settledTeamBracket(DIV, change(now, c => { c.matches[6].wp = []; }), server);
  assert.deepEqual([left.matches.map(m => m.teamNodeId), left.nodes.map(n => n.winner)], [['SF1', 'SF1', 'SF1', 'SF2', 'SF2', 'SF2'], ['', 'TC', '']]);
  // Another winner there: the Final this device made is replaced by one between the right teams.
  const theirs = change(server, c => c.matches.slice(0, 3).forEach(m => win(m, 'white'))), merged = change(mine, c => { c.matches.splice(0, 3, ...clone(theirs.matches.slice(0, 3))); });
  assert.deepEqual(strayBouts(DIV, merged, theirs, mine, [id(final)]), [id(final)]);
  const right = settledTeamBracket(DIV, change(merged, c => { c.matches[6].wp = []; }), theirs);
  assert.deepEqual([right.matches.slice(6).map(m => [m.teamRed, m.teamWhite]), right.nodes[0].winner], [[['TB', 'TC'], ['TB', 'TC'], ['TB', 'TC']], 'TB']);
  // A match the server has, or a started one, is never taken out.
  assert.equal(settledTeamBracket(DIV, now, now).matches.length, 9);
  assert.equal(settledTeamBracket(DIV, now, server).matches.filter(m => m.teamNodeId === 'F').length, 1);
});

test('teams: a playoff stays only while the match is level', () => {
  const level = change(teams(), c => { win(c.matches[0], 'red'); win(c.matches[1], 'white'); Object.assign(c.matches[2], { done: true }); });
  const playoff = { ...bouts('SF1', 'TA', 'TB')[0], type: 'teamPlayoff', position: 'Team Playoff', tiebreak: true, wp: ['M'] };
  const mine = change(level, c => c.matches.splice(3, 0, playoff));
  assert.deepEqual(strayBouts(DIV, mine, level, mine, [id(playoff)]), []);
  const won = c => win(c.matches[2], 'red');
  assert.deepEqual(strayBouts(DIV, change(mine, won), change(level, won), mine, [id(playoff)]), [id(playoff)]);
  // Level without one: it is added after the match's last bout.
  assert.equal(settledTeamBracket(DIV, level, level).matches[3].type, 'teamPlayoff');
});

test('kachinuki: the next bout stays only while the one before it leads to it', () => {
  const at = (wIndex, rIndex, extra) => ({ ...bouts('SF1', 'TA', 'TB')[0], type: 'kachinuki', position: `K${wIndex}${rIndex}`, wIndex, rIndex, ...extra });
  const first = at(0, 0), server = change(teams(), c => { c.matches = [first]; });
  const mine = change(server, c => { win(c.matches[0], 'white'); c.matches.push(at(0, 1, { wp: ['M'] })); });
  const ids = mine.matches.map(id);
  assert.deepEqual(strayBouts(DIV, mine, server, mine, ids), []);
  // The other device has Red as the winner of the first bout: White's second player is next.
  const now = change(mine, c => win(c.matches[0], 'red'));
  assert.deepEqual(strayBouts(DIV, now, server, mine, ids), [ids[1]]);
});

test('which matches lead to a later one: earlier rounds, and the pools whose places play there', () => {
  const b = bracket(), leads = (c, from, to) => leadsTo(c, from, of(c, to));
  assert.deepEqual([leads(b, of(b, 'SF1'), 'F'), leads(b, of(b, 'F'), 'SF1'), leads(b, of(b, 'SF1'), 'SF2'), leads(b, of(b, 'F'), 'F')], [true, false, false, false]);
  const c = pools();
  assert.deepEqual([leads(c, c.matches[0], 'C1'), leads(c, poolBout('C', 'x', 'y'), 'C1')], [true, false]);
});

test('a team that won there loses the match when a bout of it was undone here', () => {
  const server = teamPlayed(teams()), now = change(server, c => { Object.assign(c.matches[2], { done: false, wp: [], rp: [] }); });
  assert.deepEqual(strayBouts(DIV, now, server, server, [id(server.matches[6])]), [id(server.matches[6])]);
});

test('small helpers', () => {
  assert.deepEqual([isBracketBout({ elimNodeId: 'F' }), isBracketBout({ teamNodeId: 'F' }), isBracketBout({ pool: 'A' }), isBracketBout(null)], [true, true, false, false]);
  assert.deepEqual(['white', 'red'].map(s => winningSide(win(elim(DIV, 'F', 'a', 'b'), s))), ['white', 'red']);
  assert.equal(winningSide({ ...elim(DIV, 'F', 'a', 'b'), done: true }), '');
});
