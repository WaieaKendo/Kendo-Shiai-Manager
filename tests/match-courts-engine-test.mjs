// A court per match (#13): app/engine/match-courts.ts (the key of the unit that moves, the saved
// state.matchCourts map) and the bracket syncs, which must keep a moved match on its court.
// The syncs are run as the app runs them (its own functions in a vm over a real store, tests/lib),
// with the moves loaded as part of the tournament.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildPoolMatches } from '../app/engine/pools.ts';
import { buildIndividualSingleElimMatches } from '../app/engine/single-elim.ts';
import { buildChampionshipTemplateMatches, championshipCourtFor } from '../app/engine/championship.ts';
import { maybeCreateTeamTiebreak, teamBracketNodesForCount, teamPairMatchObjects, teamSlots } from '../app/engine/teams.ts';
import { maybeCreateKachinukiNext } from '../app/engine/kachinuki.ts';
import { html, extractFunction, matchWritesSource, withDependencies } from './lib/ksm-source.mjs';
import { drawHelpers } from './lib/draw-helpers.mjs';
import { vmStore } from './lib/vm-store.mjs';

// Imported per test, so that the sync tests below report for themselves.
const mc = () => import('../app/engine/match-courts.ts');
const clone = v => JSON.parse(JSON.stringify(v));

// ---- Fixtures ----------------------------------------------------------------------------

const elim = (mode = 'A', n = 4) => buildIndividualSingleElimMatches('Open', teamBracketNodesForCount(n), mode);
const entrants = n => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, dojo: `D${i + 1}`, seed: '' }));
const champ = mode => buildChampionshipTemplateMatches('Open', [['A1', 'B2'], ['B1', 'A2']], (round, slot, total) => championshipCourtFor(mode, round, slot, total), 2);
const team = name => ({ team: name, senpo: `${name}1`, chuken: `${name}3`, taisho: `${name}5` });
const bouts = (pair, node, fmt = '3-Person Team', court = 'A') => {
  const out = teamPairMatchObjects('Teams', team('Ants'), team('Bees'), 'Semifinal', pair, court, fmt, teamSlots(fmt));
  if (node) out.forEach(m => { m.teamNodeId = node; m.bracketSlot = 0; });
  return out;
};
const poolBouts = () => buildPoolMatches('Open', [
  { label: 'A', players: entrants(3) },
  { label: 'B', players: entrants(6).slice(3) },
], ['A', 'A']);
const tiebreak = (series, index, white = 'P1', red = 'P2') => ({ division: 'Open', pool: 'A', white, red, wdojo: '', rdojo: '', done: false, wp: [], rp: [], tiebreak: true, type: 'individual', requiresWinner: true, tiebreakSeries: series, tiebreakIndex: index, court: 'A' });
const exhibition = (white, red) => ({ division: 'Show', pool: 'Exhibition', white, red, wdojo: '', rdojo: '', done: false, wp: [], rp: [], type: 'exhibition', court: 'A' });
const renamed = m => ({ ...m, white: 'Substitute White', red: 'Substitute Red' });

// ---- Keys --------------------------------------------------------------------------------

test('the engine index exports the match-court functions', async () => {
  const index = await import('../app/engine/index.ts');
  for (const name of ['matchCourtKey', 'matchCourtKeyForNode', 'movedCourt', 'applyMatchCourts'])
    assert.equal(typeof index[name], 'function', `engine/index.ts exports ${name}`);
});

test('keys: bracket matches by their node; a node without bouts has the same key', async () => {
  const { matchCourtKey, matchCourtKeyForNode } = await mc();
  const se = elim(), ch = champ('A');
  assert.equal(matchCourtKey(se.matches[1]), 'elim:SF2');
  assert.equal(matchCourtKeyForNode('elim', se.nodes[1]), 'elim:SF2');
  assert.equal(matchCourtKey(ch.matches[0]), `champ:${ch.nodes[0].id}`);
  assert.equal(matchCourtKeyForNode('champ', ch.nodes[0]), `champ:${ch.nodes[0].id}`);
  assert.equal(matchCourtKeyForNode('team', teamBracketNodesForCount(4)[1]), 'team:SF2');
});

test('keys: all of a team pairing\'s bouts, later ones, its playoff and kachinuki continuation share one', async () => {
  const { matchCourtKey } = await mc();
  for (const [pair, node, key] of [['node-SF1', 'SF1', 'team:SF1'], ['0-1', null, 'pair:0-1']]) {
    const list = bouts(pair, node);
    assert.deepEqual(list.map(matchCourtKey), list.map(() => key));
    list.forEach(m => Object.assign(m, { done: true }));
    const playoff = maybeCreateTeamTiebreak(list.at(-1), list, '3-Person Team').playoff;
    assert.equal(matchCourtKey(playoff), key, 'representative playoff');
    const k = bouts(pair, node, 'Kachinuki')[0];
    assert.equal(matchCourtKey(k), key, 'kachinuki bout');
    const next = maybeCreateKachinukiNext({ ...k, done: true, wp: ['M', 'M'] });
    assert.equal(next.kind, 'continuation');
    assert.equal(matchCourtKey(next.match), key, 'kachinuki continuation');
  }
});

test('keys: pool, tiebreak and exhibition matches are told apart, names do not change a pool key, and a tiebreak is its two players', async () => {
  const { matchCourtKey } = await mc();
  const list = [...poolBouts(), tiebreak(1, 0), tiebreak(1, 1, 'P1', 'P3'), tiebreak(2, 0)];
  const keys = list.map(matchCourtKey);
  assert.ok(keys.every(k => typeof k === 'string' && k), `every match has a key: ${keys}`);
  assert.equal(new Set(keys).size, keys.length, `all different: ${keys}`);
  assert.deepEqual(poolBouts().map(m => matchCourtKey(renamed(m))), poolBouts().map(matchCourtKey), 'a substitution keeps the key');
  // A tie played again can be between other players: a tiebreak's place in its series says nothing about who plays it.
  assert.equal(matchCourtKey(tiebreak(1, 0, 'P2', 'P1')), matchCourtKey(tiebreak(1, 2, 'P1', 'P2')), 'the same two players, whatever side or place');
  assert.notEqual(matchCourtKey(tiebreak(1, 0, 'P1', 'P3')), matchCourtKey(tiebreak(1, 0, 'P1', 'P2')), 'other players');
  const daihyosen = (teamWhite, teamRed, white = 'Rep') => ({ ...tiebreak(1, 0, white, 'Rep 2'), type: 'teamPlayoff', roundRobinTiebreak: true, teamPair: 'daihyosen-1-0', teamWhite, teamRed });
  assert.equal(matchCourtKey(daihyosen('T1', 'T2', 'chosen')), matchCourtKey(daihyosen('T2', 'T1')), 'the same two teams, whoever represents them');
  assert.notEqual(matchCourtKey(daihyosen('T1', 'T3')), matchCourtKey(daihyosen('T1', 'T2')), 'other teams');
  assert.deepEqual(list.map(m => matchCourtKey({ ...m, court: 'B', done: true, wp: ['M'] })), keys, 'court and result are not part of it');
  const shows = [exhibition('a', 'b'), exhibition('c', 'd')].map(matchCourtKey);
  assert.ok(shows[0] && shows[1] && shows[0] !== shows[1], `exhibitions: ${shows}`);
  for (const nothing of [null, undefined, {}]) assert.equal(matchCourtKey(nothing), '');
});

// ---- The saved map -------------------------------------------------------------------------

const MALFORMED = [undefined, null, 'B', 5, true, [], [['B']], { Open: null }, { Open: 'B' }, { Open: ['B'] },
  { Open: { 'elim:SF1': 'D' } }, { Open: { 'elim:SF1': 1 } }, { Open: { 'elim:SF1': '' } }, { Open: { 'elim:SF1': null } }, { Open: { 'elim:SF1': { court: 'B' } } }];

test('movedCourt: the saved court of a unit, nothing for anything else or malformed', async () => {
  const { movedCourt } = await mc();
  const map = { Open: { 'elim:SF1': 'B', 'elim:SF2': 'A' } };
  assert.equal(movedCourt(map, 'Open', 'elim:SF1'), 'B');
  assert.equal(movedCourt(map, 'Open', 'elim:SF2'), 'A');
  for (const [div, key] of [['Open', 'elim:F'], ['Other', 'elim:SF1'], ['Open', ''], ['Open', 'toString'], ['constructor', 'name']])
    assert.equal(movedCourt(map, div, key), undefined, `${div} ${key}`);
  for (const bad of MALFORMED) assert.equal(movedCourt(bad, 'Open', 'elim:SF1'), undefined, JSON.stringify(bad));
});

// applyMatchCourts(matchCourts, division, matches) -> [{index, set: {court}}] (the sync planners' update shape).
const applied = (applyMatchCourts, map, list) => {
  const out = clone(list);
  for (const u of applyMatchCourts(map, 'Open', out)) Object.assign(out[u.index], u.set);
  return out;
};

test('applyMatchCourts: unfinished matches go to their moved court, finished and unmoved ones stay', async () => {
  const { applyMatchCourts } = await mc();
  const { matches } = elim();
  Object.assign(matches[0], { done: true, wp: ['M'] });
  const out = applied(applyMatchCourts, { Open: { 'elim:SF1': 'B', 'elim:SF2': 'B' } }, matches);
  assert.deepEqual(out.map(m => m.court), ['A', 'B', 'A']);
  assert.deepEqual(out.map(m => ({ ...m, court: '' })), matches.map(m => ({ ...m, court: '' })), 'only courts change');
  for (const bad of MALFORMED) assert.deepEqual(applied(applyMatchCourts, bad, matches), matches, JSON.stringify(bad));
});

// ---- The bracket syncs, as the app runs them ---------------------------------------------

function app(tournament, functions) {
  const context = { console: { warn() {}, error() {}, log() {} }, seedNameForLabel: () => null, isTeamDivision: () => false,
    ksmTeamSettings: () => ({ teamFormat: '3-Person Team', teamTournamentFormat: 'Single Elimination' }) };
  const { state } = vmStore(context, clone(tournament));
  vm.createContext(context);
  const code = [drawHelpers, matchWritesSource, ...functions.map(n => extractFunction(html, n))].join('\n');
  vm.runInContext(withDependencies(html, code, { exclude: Object.keys(context) }), context);
  return { context, state };
}
/** The matches as ksmSetMatchCourts() would leave them: each moved one already on its new court. */
const onCourts = (list, moves, keyOf) => list.map(m => ({ ...m, court: moves[keyOf(m)] || m.court }));
const byNode = field => m => `${field === 'elimNodeId' ? 'elim' : field === 'champNodeId' ? 'champ' : 'team'}:${m[field]}`;
const win = (m, red, white) => ({ ...m, red, white, done: true, rp: ['M'], wp: [] });
const courts = (list, field) => Object.fromEntries(list.map(m => [m[field], m.court]));

for (const [mode, moves, expected] of [
  ['A', { 'elim:SF2': 'B', 'elim:F': 'B' }, { SF1: 'A', SF2: 'B', F: 'B' }],
  ['split', { 'elim:SF1': 'B', 'elim:SF2': 'A', 'elim:F': 'B' }, { SF1: 'B', SF2: 'A', F: 'B' }],
]) {
  test(`single elimination (${mode}): a moved bout keeps its court through syncs and its feeders' results`, () => {
    const { nodes, matches } = elim(mode);
    const { context, state } = app({ divisionCourts: { Open: mode }, singleElimNodes: { Open: nodes }, singleElimComps: { Open: entrants(4) },
      allMatches: { Open: onCourts(matches, moves, byNode('elimNodeId')) }, matchCourts: { Open: moves } }, ['syncIndividualSingleElim']);
    const sync = () => context.syncIndividualSingleElim('Open', state.allMatches.Open, entrants(4));
    sync();
    assert.deepEqual(courts(state.allMatches.Open, 'elimNodeId'), expected, 'first sync');
    context.ksmUpdateMatch('Open', 0, { done: true, rp: ['M'] });
    context.ksmUpdateMatch('Open', 1, { done: true, rp: ['M'] });
    sync();
    const final = state.allMatches.Open[2];
    assert.ok(final.ready && final.red && final.white, 'the Final is filled');
    assert.deepEqual(courts(state.allMatches.Open, 'elimNodeId'), expected, 'after both semifinals');
  });
}

for (const [mode, moves, expected] of [
  ['A', { 'champ:C-Semifinal-1': 'B', 'champ:C-Final-0': 'B' }, ['A', 'B', 'B']],
  ['split', { 'champ:C-Semifinal-0': 'B', 'champ:C-Semifinal-1': 'A', 'champ:C-Final-0': 'B' }, ['B', 'A', 'B']],
]) {
  test(`championship (${mode}): a moved bout keeps its court, also when the sync makes its Match Object again`, () => {
    const { nodes, matches } = champ(mode);
    const moved = onCourts(matches, moves, byNode('champNodeId'));
    moved[0] = win(moved[0], 'r1', 'w1'); moved[1] = win(moved[1], 'r2', 'w2');
    const tournament = list => ({ divisionCourts: { Open: mode }, championshipNodes: { Open: nodes }, pools: { Open: [] }, allMatches: { Open: list }, matchCourts: { Open: moves } });
    // Moved semifinals that are not played yet.
    const open = app(tournament(onCourts(matches, moves, byNode('champNodeId'))), ['syncChampionshipTemplate']);
    open.context.syncChampionshipTemplate('Open');
    assert.deepEqual(open.state.allMatches.Open.map(m => m.court), expected, 'unplayed');
    const { context, state } = app(tournament(moved), ['syncChampionshipTemplate']);
    context.syncChampionshipTemplate('Open');
    assert.deepEqual([...state.allMatches.Open.map(m => m.court)], expected, 'after the semifinals');
    assert.equal(state.allMatches.Open[2].red, 'r1', 'the Final is filled');
    // Self-heal: the Final's Match Object is made again from its node.
    const healed = app(tournament(moved.slice(0, 2)), ['syncChampionshipTemplate']);
    healed.context.syncChampionshipTemplate('Open');
    assert.equal(healed.state.allMatches.Open.length, 3);
    assert.equal(healed.state.allMatches.Open[2].court, 'B', 'self-healed Final');
  });
}

for (const [mode, nodeCourts, moves, expected] of [
  ['one court', ['A', 'A', 'A'], { 'team:SF2': 'B', 'team:F': 'B' }, { SF1: ['A'], SF2: ['B'], F: ['B'] }],
  ['split', ['A', 'B', 'A'], { 'team:SF1': 'B', 'team:SF2': 'A', 'team:F': 'B' }, { SF1: ['B'], SF2: ['A'], F: ['B'] }],
]) {
  test(`team bracket (${mode}): bouts made later for a moved pairing are on its court`, () => {
    const teams = ['Ants', 'Bees', 'Cats', 'Dogs'].map(team);
    const nodes = teamBracketNodesForCount(4).map((n, i) => ({ ...n, court: nodeCourts[i] }));
    const { context, state } = app({ divisionCourts: { Teams: mode === 'split' ? 'Both' : 'A' }, teamBracketNodes: { Teams: nodes },
      teamElimTeams: { Teams: teams }, teams, allMatches: { Teams: [] }, matchCourts: { Teams: moves } }, ['syncTeamBracket']);
    const sync = () => context.syncTeamBracket('Teams', [...state.allMatches.Teams], teams);
    const courtsOf = () => {
      const out = {};
      for (const m of state.allMatches.Teams) if (!(out[m.teamNodeId] ||= []).includes(m.court)) out[m.teamNodeId].push(m.court);
      return out;
    };
    sync();
    assert.deepEqual(courtsOf(), { SF1: expected.SF1, SF2: expected.SF2 }, 'first round');
    state.allMatches.Teams.forEach((m, i) => context.ksmUpdateMatch('Teams', i, { done: true, rp: ['M'] }));
    sync();
    assert.equal(state.allMatches.Teams.filter(m => m.teamNodeId === 'F').length, 3, 'the Final\'s bouts are made');
    assert.deepEqual(courtsOf(), expected, 'all rounds');
  });
}
