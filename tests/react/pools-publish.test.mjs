import test from 'node:test';
import assert from 'node:assert/strict';
import { ksmPoolEditorInput, ksmPoolsViewInput, poolsInputFor } from '../../app/react/features/pools/publish.ts';

// A fake `window` with the legacy functions publish.ts reads through shared/legacy.ts. The tournament state is
// a parameter of the builders (the island reads it from the store), so fakeWindow() keeps it in `S`.
let S;
const viewInput = div => ksmPoolsViewInput(S, div);
const BRACKET = { kind: 'message', text: 'bracket' };
function fakeWindow({ state = {}, teamDivisions = [], teamRoundRobin = [], editCopy = {} } = {}) {
  const listeners = new Map();
  const s = { pools: {}, allMatches: {}, divisionTypes: {}, ...state };
  S = s;
  const win = {
    ksmText: x => String(x || ''),
    isTeamDivision: d => teamDivisions.includes(d),
    isTeamRoundRobinDivision: d => teamRoundRobin.includes(d),
    poolPlayerSlot: (x, i) => x.slot ?? 'ABCDEFGH'[i],
    poolPlayerSlotLetter: i => 'ABCDEFGH'[i],
    ksmBracket: d => ({ ...BRACKET, text: `bracket ${d}` }),
    ksmPoolEditPools: d => (editCopy[d] ??= JSON.parse(JSON.stringify(s.pools[d] || []))),
    addEventListener: (type, fn) => { listeners.set(type, fn); },
    dispatch: type => listeners.get(type)?.(),
  };
  globalThis.window = win;
  return win;
}

const player = (name, dojo = `${name} Dojo`, slot) => ({ name, dojo, ...(slot ? { slot } : {}) });
const pool = (label, names) => ({ label, size: names.length, players: names.map(n => player(n)) });

test('the view: pools with slots, titles and the labels as they are', () => {
  fakeWindow({ state: { pools: { Open: [pool('A', ['Ann', 'Bo']), pool('B', ['Cy'])] } } });
  const input = viewInput('Open');
  assert.equal(input.kind, 'pools');
  assert.equal(input.message, null);
  assert.equal(input.edit, true);
  assert.equal(input.rightTitle, 'Championship Preview');
  assert.deepEqual(input.bracket, { kind: 'message', text: 'bracket Open' });
  assert.deepEqual(input.pools[0], {
    label: 'A', title: 'Pool A',
    players: [{ slot: 'A', name: 'Ann', dojo: 'Ann Dojo' }, { slot: 'B', name: 'Bo', dojo: 'Bo Dojo' }],
  });
  assert.equal(input.pools[1].title, 'Pool B');
});

test('the view: text is what esc() showed (empty for null) and slots come from poolPlayerSlot()', () => {
  fakeWindow({ state: { pools: { Open: [{ label: 'A', size: 1, players: [{ name: 'X <&>', dojo: null, slot: 'C' }] }] } } });
  const [p] = viewInput('Open').pools;
  assert.deepEqual(p.players, [{ slot: 'C', name: 'X <&>', dojo: '' }]);
});

test('the view: a team division says Team Pool', () => {
  fakeWindow({ state: { pools: { Teams: [pool('A', ['T1', 'T2'])] } }, teamDivisions: ['Teams'] });
  assert.equal(viewInput('Teams').pools[0].title, 'Team Pool A');
});

test('the view: a team round robin has no Edit Pool and shows Team Standings', () => {
  fakeWindow({ state: { pools: { Teams: [pool('A', ['T1', 'T2'])] } }, teamDivisions: ['Teams'], teamRoundRobin: ['Teams'] });
  const input = viewInput('Teams');
  assert.equal(input.edit, false);
  assert.equal(input.rightTitle, 'Team Standings');
  assert.equal(input.message, null);
});

test('the view: each message branch when there are no pools', () => {
  fakeWindow({
    state: {
      allMatches: { Teams: [{}], Single: [{}], Played: [] },
      divisionTypes: { Single: 'Single Elimination', Played: 'Single Elimination', Open: 'Round Robin' },
    },
    teamDivisions: ['Teams'],
  });
  const msg = d => viewInput(d).message;
  assert.equal(msg('Teams'), 'Single-elimination team bracket created. Team position matches are available in the Court queue.');
  assert.equal(msg('Single'), 'Single-elimination bracket created. Matches are available in the Court queue.');
  assert.equal(msg('Played'), 'No pools generated yet.');
  assert.equal(msg('Open'), 'No pools generated yet.');
  assert.equal(msg('Nothing'), 'No pools generated yet.');
  assert.equal(viewInput('Open').edit, false);
  assert.deepEqual(viewInput('Open').pools, []);
});

test('the view: a team division with matches but pools shows no message', () => {
  fakeWindow({ state: { pools: { Teams: [pool('A', ['T1'])] }, allMatches: { Teams: [{}] } }, teamDivisions: ['Teams'] });
  assert.equal(viewInput('Teams').message, null);
});

test('the editor: slot letters by position, from the edit copy (not state.pools)', () => {
  const win = fakeWindow({ state: { pools: { Open: [pool('A', ['Ann', 'Bo']), pool('B', ['Cy'])] } } });
  // Classic created the copy and moved a player in it before signalling.
  const copy = win.ksmPoolEditPools('Open');
  copy[1].players.push(copy[0].players.splice(0, 1)[0]);
  const input = ksmPoolEditorInput('Open');
  assert.equal(input.kind, 'editor');
  assert.deepEqual(input.pools.map(p => p.players.map(x => `${x.slot}:${x.name}`)), [['A:Bo'], ['A:Cy', 'B:Ann']]);
  assert.deepEqual(input.pools.map(p => p.title), ['Pool A', 'Pool B']);
  assert.deepEqual(input.pools.map(p => p.label), ['A', 'B']);
  assert.deepEqual(input.bracket, { kind: 'message', text: 'bracket Open' });
  // state.pools is untouched.
  assert.equal(S.pools.Open[0].players.length, 2);
});

test('the editor: a missing dojo is empty', () => {
  fakeWindow({ state: { pools: { Open: [{ label: 'A', size: 1, players: [{ name: 'Ann' }] }] } } });
  assert.deepEqual(ksmPoolEditorInput('Open').pools[0].players, [{ slot: 'A', name: 'Ann', dojo: '' }]);
});

test('poolsInputFor: the request picks the view or the editor, of its division, over the state it is given', () => {
  fakeWindow({ state: { pools: { Open: [pool('A', ['Ann'])], Other: [pool('A', ['Zed'])] } } });
  assert.equal(poolsInputFor(S, { kind: 'pools', div: 'Other' }).kind, 'pools');
  assert.equal(poolsInputFor(S, { kind: 'pools', div: 'Other' }).pools[0].players[0].name, 'Zed');
  assert.equal(poolsInputFor(S, { kind: 'editor', div: 'Open' }).kind, 'editor');
  assert.equal(poolsInputFor(S, { kind: 'editor', div: 'Open' }).pools[0].players[0].name, 'Ann');
});

test('the view follows the state it is given (a later state shows the later pools)', () => {
  fakeWindow({ state: { pools: { Open: [pool('A', ['Ann'])] } } });
  const before = viewInput('Open');
  const after = ksmPoolsViewInput({ ...S, pools: { Open: [pool('A', ['Ann', 'Bo'])] } }, 'Open');
  assert.equal(before.pools[0].players.length, 1);
  assert.equal(after.pools[0].players.length, 2);
});

test('Edit Bracket is offered for a drawn individual bracket, locked once a match started, never to a read-only device', () => {
  const comps = ['Ann', 'Bo', 'Cy'].map(n => player(n));
  const nodes = [{ id: 'SF1', round: 'Semifinal', left: { team: 1 }, right: { team: 2 } }, { id: 'F', round: 'Final', left: { ref: 'SF1' }, right: { team: 3 } }];
  const offer = (matches, { list = comps, type = 'Single Elimination', readOnly = false } = {}) => {
    fakeWindow({ state: { allMatches: { S: matches }, divisionTypes: { S: type }, singleElimComps: { S: list }, singleElimNodes: { S: nodes } } });
    globalThis.window.isReadOnlySession = () => readOnly;
    return viewInput('S').bracketEdit;
  };
  assert.equal(offer([{ wp: [], rp: [] }]), 'open');
  assert.equal(offer([{ wp: ['M'], rp: [] }]), 'locked');
  assert.equal(offer([{ wp: [], rp: [] }], { readOnly: true }), null);
  assert.equal(offer([{ wp: [], rp: [] }], { list: [comps[0], null, null] }), null);
  assert.equal(offer([{ wp: [], rp: [] }], { type: 'Round Robin' }), null);
  // The editor shows the copy, not the stored places.
  globalThis.window.ksmBracketEditPlaces = () => [comps[2], comps[1], comps[0]];
  const input = poolsInputFor({ ...S, matchCourts: { S: { 'elim:F': 'B' } } }, { kind: 'bracketEditor', div: 'S' });
  assert.deepEqual(input.matches.map(m => [m.red.name ?? m.red.ref, m.white.name]), [['Cy', 'Bo'], ['SF1', 'Ann']]);
  assert.equal(input.moved, true);
});
