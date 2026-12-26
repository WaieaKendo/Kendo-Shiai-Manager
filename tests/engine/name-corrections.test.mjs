// A name corrected after the draw (#15; app/engine/name-corrections.ts): the pure rules. The app's part, with random
// divisions on two devices, is tests/name-correction-test.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import { correctedState, correctionError, earlierIdentities, rebaseNameCorrections } from '../../app/engine/name-corrections.ts';
import { grandChampionSignature } from '../../app/engine/grand-champion.ts';
import { matchSyncIdentity } from '../../app/engine/integrity.ts';

const freeze = v => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };
const bout = (white, red, division = 'Op') => ({ division, pool: 'A', type: 'individual', white, red, wdojo: 'D', rdojo: 'D', wp: [], rp: [], done: false });
// The two kinds of signature grand-champion.ts writes: grandChampionSignature() and placeSignature().
const decided = name => ({ Op: { kind: 'keep', signature: grandChampionSignature([{ source: 'Op', name, dojo: 'D', via: 'winner' }]), winner: name }, Kids: { kind: 'replace', signature: `["Al","X"]>["${name}","D"]` } });
const tournament = () => freeze({
  competitors: ['Al', 'Bo'].map(name => ({ name, dojo: 'D', division: 'Op' })).concat({ name: 'Al', dojo: 'D', division: 'Kids' }),
  allMatches: { Op: [bout('Al', 'Bo')], Kids: [bout('Al', 'Cy', 'Kids')], 'gc:1': [bout('Al', 'Di', 'gc:1')] },
  grandChampions: [{ id: 'gc:1', name: 'Champions', sources: ['Op'], decisions: decided('Al'), keep: ['Al\u0000D'] }],
});
const fix = (id, from, to, division = 'Op') => ({ id, division, from: { name: from, dojo: 'D' }, to: { name: to, dojo: 'D' } });
const made = (st, c) => ({ ...st, ...correctedState(st, c) });
const names = st => [st.allMatches.Op[0].white, st.allMatches.Op[0].red];

test('a correction reaches the division and the grand champion it feeds, no other division', () => {
  const st = made(tournament(), fix('1', 'Al', 'Alan'));
  assert.deepEqual(names(st), ['Alan', 'Bo']);
  assert.equal(st.allMatches['gc:1'][0].white, 'Alan');
  assert.equal(st.allMatches.Kids[0].white, 'Al');
  assert.deepEqual(st.competitors.map(c => c.name), ['Alan', 'Bo', 'Al']);
  assert.deepEqual(st.grandChampions[0].decisions, decided('Alan'));
  assert.deepEqual(st.grandChampions[0].keep, ['Alan\u0000D']);
  assert.deepEqual(st.nameCorrections, [fix('1', 'Al', 'Alan')]);
});

test('a name another player has is refused, also in other letter case; a player outside the draw has nothing to follow', () => {
  const st = tournament();
  assert.equal(correctionError(st, fix('1', 'Al', 'bo ')), 'taken');
  assert.equal(correctionError(st, fix('1', 'Al', '')), 'none');
  assert.equal(correctionError(st, fix('1', 'Zed', 'Zoe')), 'none');
  assert.equal(correctionError(st, fix('1', 'Al', 'AL')), '');
});

test('a save conflict: each device\'s correction reaches the other copy; the first saved of the same player stands', () => {
  const base = tournament(), al = fix('1', 'Al', 'Alan'), bo = fix('2', 'Bo', 'Bob');
  const both = rebaseNameCorrections(made(base, al), made(base, bo), base);
  for (const st of [both.server, both.local, both.base]) assert.deepEqual([names(st), st.nameCorrections], [['Alan', 'Bob'], [al, bo]]);
  assert.deepEqual(both.refused, []);

  const other = fix('3', 'Al', 'Alfred'), same = rebaseNameCorrections(made(base, al), made(base, other), base);
  for (const st of [same.server, same.local, same.base]) assert.deepEqual([names(st), st.nameCorrections], [['Alan', 'Bo'], [al]]);
  assert.deepEqual(same.refused, [other]);

  const twin = rebaseNameCorrections(made(base, al), made(base, fix('4', 'Al', 'Alan')), base);
  assert.deepEqual([names(twin.local), twin.refused, twin.local.nameCorrections], [['Alan', 'Bo'], [], [al]]);
  assert.equal(rebaseNameCorrections(base, base, base), null);
});

test('a correction the server took back (Undo Regenerate) is not made again', () => {
  const before = tournament(), saved = made(before, fix('1', 'Al', 'Alan'));
  const r = rebaseNameCorrections(before, saved, saved);
  for (const st of [r.server, r.local, r.base]) assert.deepEqual(names(st), ['Al', 'Bo']);
  assert.deepEqual([r.local.nameCorrections, r.refused], [[], []]);
});

test('a match is found under the identities it had before', () => {
  const st = tournament(), was = matchSyncIdentity(st.allMatches.Op[0]);
  const now = made(made(st, fix('1', 'Al', 'Alan')), fix('2', 'Alan', 'Allan'));
  assert.equal(earlierIdentities(now.allMatches.Op[0], now.nameCorrections, 'Op').at(-1), was);
  assert.deepEqual(earlierIdentities(now.allMatches.Op[0], now.nameCorrections, 'Kids'), []);
});
