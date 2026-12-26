// A name corrected after the draw (#15; app/engine/name-corrections.ts): the pure rules. The app's part, with random
// divisions on two devices, is tests/name-correction-test.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import { correctedState, correctionError, drawnPersonRow, earlierIdentities, rebaseNameCorrections } from '../../app/engine/name-corrections.ts';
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
  for (const st of [both.server, both.local, both.base]) assert.deepEqual([names(st), st.nameCorrections], [['Alan', 'Bob'], [al, { ...bo, id: '2+' }]]);
  assert.deepEqual(both.refused, []);

  const other = fix('3', 'Al', 'Alfred'), same = rebaseNameCorrections(made(base, al), made(base, other), base);
  for (const st of [same.server, same.local, same.base]) assert.deepEqual([names(st), st.nameCorrections], [['Alan', 'Bo'], [al]]);
  assert.deepEqual(same.refused, [{ division: 'Op', field: 'name', from: 'Al', to: 'Alfred' }]);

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
  assert.equal(earlierIdentities(now.allMatches.Op[0], now.nameCorrections, ['Op']).at(-1), was);
  assert.deepEqual(earlierIdentities(now.allMatches.Op[0], now.nameCorrections, ['Kids']), []);
});

/** Al against Bo, corrected step by step; what a conflict of `mine` on `theirs` leaves. */
const conflict = (theirs, mine, base = tournament()) => {
  const run = (st, steps, who) => steps.reduce((s, [from, to, dojo], i) => made(s, { ...fix(who + i, from, to), ...(dojo ? { to: { name: to, dojo } } : {}) }), st);
  const r = rebaseNameCorrections(run(base, theirs, 's'), run(base, mine, 'm'), base);
  for (const st of [r.local, r.base]) assert.deepEqual([names(st), st.competitors, st.nameCorrections], [names(r.server), r.server.competitors, r.server.nameCorrections]);
  return { names: names(r.server), dojo: r.server.allMatches.Op[0].wdojo, rows: r.server.competitors.slice(0, 2).map(c => c.name), refused: r.refused.map(x => `${x.field} ${x.from}>${x.to}`) };
};
const swap = [['Al', 'x'], ['Bo', 'Al'], ['x', 'Bo']];

test('a conflict follows the player, not whoever has the name', () => {
  // Theirs gave Bo the name mine gave Al on the way: Al ends as Better, Bo as Same.
  assert.deepEqual(conflict([['Bo', 'Same']], [['Al', 'Same'], ['Same', 'Better']]), { names: ['Better', 'Same'], dojo: 'D', rows: ['Better', 'Same'], refused: [] });
  assert.deepEqual(conflict([['Bo', 'Same']], [['Al', 'Same']]), { names: ['Al', 'Same'], dojo: 'D', rows: ['Al', 'Same'], refused: ['name Al>Same'] });
  assert.deepEqual(conflict(swap, swap).names, ['Bo', 'Al']);
  assert.deepEqual(conflict([['Al', 'Alan']], swap), { names: ['Alan', 'Al'], dojo: 'D', rows: ['Alan', 'Al'], refused: ['name Al>Bo'] });
  assert.deepEqual(conflict([], swap).names, ['Bo', 'Al']);
  const x = conflict(swap, [['Al', 'X']]);
  assert.deepEqual([x.names, x.refused], [['Bo', 'Al'], ['name Al>X']]);
});

test('a name from one device and a dojo from the other are both kept', () => {
  assert.deepEqual(conflict([['Al', 'Alan']], [['Al', 'Al', 'E']]), { names: ['Alan', 'Bo'], dojo: 'E', rows: ['Alan', 'Bo'], refused: [] });
  assert.deepEqual(conflict([['Al', 'Al', 'E']], [['Al', 'Alan']]), { names: ['Alan', 'Bo'], dojo: 'E', rows: ['Alan', 'Bo'], refused: [] });
  assert.deepEqual(conflict([['Al', 'Al', 'E']], [['Al', 'Al', 'F']]).refused, ['dojo Al>F']);
});

test('a new row with the old name is another person; a player moved to another division keeps the correction', () => {
  const now = made(tournament(), fix('1', 'Al', 'Alan')), typed = { ...now, competitors: [...now.competitors, { name: 'Al', dojo: 'D', division: 'Op' }] };
  const r = rebaseNameCorrections(typed, tournament(), tournament());
  assert.deepEqual(r.server.competitors.map(c => c.name), ['Alan', 'Bo', 'Al', 'Al']);
  const moved = { ...tournament(), competitors: tournament().competitors.map((c, i) => (i ? c : { ...c, division: 'Senior' })) };
  assert.equal(rebaseNameCorrections(moved, now, tournament()).server.competitors[0].name, 'Alan');
});

test('a grand champion with two winners of one name: only the one of this dojo and division changes', () => {
  const st = tournament(), gc = { ...bout('Al', 'Al', 'gc:1'), rdojo: 'Other' };
  const now = made({ ...st, allMatches: { ...st.allMatches, 'gc:1': [gc] } }, fix('1', 'Al', 'Alan')).allMatches['gc:1'][0];
  assert.deepEqual([now.white, now.red], ['Alan', 'Al']);
});

test('a correction whose saved answer was lost is known: the next one of the same player goes on it', () => {
  const base = tournament(), saved = made(base, fix('1', 'Al', 'Alann')), mine = made(saved, fix('2', 'Alann', 'Alan'));
  const r = rebaseNameCorrections(saved, mine, base);
  for (const st of [r.server, r.local, r.base]) assert.deepEqual(names(st), ['Alan', 'Bo']);
  assert.deepEqual(r.refused, []);
  const again = rebaseNameCorrections(saved, saved, base);
  assert.deepEqual([names(again.base), again.refused], [['Alan' + 'n', 'Bo'], []]);
});

test('rows that are not in the draw: a name one has is in use, and one above the drawn player is not that player', () => {
  const base = tournament(), late = { ...base, competitors: [{ name: 'New', dojo: '', division: 'Op' }, ...base.competitors] };
  assert.equal(rebaseNameCorrections(late, made(base, fix('1', 'Al', 'New')), base).refused.length, 1);
  assert.equal(drawnPersonRow({ ...base, competitors: [{ name: 'Al', dojo: '', division: 'Op' }, ...base.competitors] }, 'Op', { name: 'Al', dojo: '' }), 1);
});

// #345: a team's name.
const teamBout = (teamWhite, teamRed, more = {}) => ({ division: 'T', pool: 'A', type: 'teamPosition', position: 'Senpo', teamPair: '0-1', teamWhite, teamRed, wdojo: teamWhite, rdojo: teamRed, white: `${teamWhite} Senpo`, red: 'Bo', wp: [], rp: [], done: false, ...more });
const teams = () => freeze({
  teams: [{ id: '1', team: 'Hilo', senpo: '', teamDivisionId: 'T' }, { id: '2', team: 'Kona', senpo: 'Bo', teamDivisionId: 'T' }, { id: '3', team: 'Hilo', senpo: 'Hilo', teamDivisionId: 'U' }],
  teamElimTeams: { T: [{ id: '1', team: 'Hilo' }, { id: '2', team: 'Kona' }] },
  teamBracketNodes: { T: [{ id: 'F', winner: 'Hilo' }] },
  allMatches: { T: [teamBout('Hilo', 'Kona'), teamBout('Hilo', 'Kona', { white: 'Hilo', winner: 'Hilo' })], U: [teamBout('Hilo', 'Oahu', { division: 'U' })] },
});
const teamFix = (id, from, to) => ({ id, division: 'T', from: { name: from, dojo: '', team: true }, to: { name: to, dojo: '', team: true } });

test('a team\'s name reaches its division\'s draw and bouts and the members not named yet, not a player of that name', () => {
  const st = made(teams(), teamFix('1', 'Hilo', 'Maui'));
  assert.deepEqual(st.teams.map(t => t.team), ['Maui', 'Kona', 'Hilo']);
  assert.equal(st.teams[2].senpo, 'Hilo');
  assert.equal(st.teamBracketNodes.T[0].winner, 'Maui');
  const [first, second] = st.allMatches.T;
  assert.deepEqual([first.teamWhite, first.wdojo, first.white, first.teamRed], ['Maui', 'Maui', 'Maui Senpo', 'Kona']);
  assert.deepEqual([second.teamWhite, second.white, second.winner], ['Maui', 'Hilo', 'Hilo']);
  assert.equal(st.allMatches.U[0].teamWhite, 'Hilo');
});

test('a team\'s name another team of the division has is refused; another division\'s is not', () => {
  assert.equal(correctionError(teams(), teamFix('1', 'Hilo', 'KONA')), 'taken');
  assert.equal(correctionError(teams(), teamFix('1', 'Hilo', 'Oahu')), '');
  assert.equal(correctionError(teams(), teamFix('1', 'Zed', 'Zoe')), 'none');
});

test('a save conflict on a team\'s name: the first saved stands, and a correction only made here goes on every copy', () => {
  const base = teams(), mine = made(base, teamFix('1', 'Hilo', 'Maui')), theirs = made(base, teamFix('2', 'Hilo', 'Lanai'));
  const both = rebaseNameCorrections(theirs, mine, base);
  for (const st of [both.server, both.local, both.base]) assert.equal(st.allMatches.T[0].teamWhite, 'Lanai');
  assert.deepEqual(both.refused, [{ division: 'T', field: 'name', from: 'Hilo', to: 'Maui' }]);
  const one = rebaseNameCorrections(base, mine, base);
  for (const st of [one.server, one.local, one.base]) assert.deepEqual([st.allMatches.T[0].teamWhite, st.teams[0].team], ['Maui', 'Maui']);
  assert.equal(one.server.nameCorrections[0].from.team, true);
});

test('a team whose name begins with another\'s, and a member called like a place of another team, keep their names', () => {
  const base = freeze({
    teams: [{ id: '1', team: 'Hilo', teamDivisionId: 'T' }, { id: '2', team: 'Hilo Taisho', teamDivisionId: 'T' }, { id: '3', team: 'Kona', taisho: 'Hilo Taisho', teamDivisionId: 'T' }],
    teamBracketNodes: { T: [{ id: 'SF1', team1: 'Hilo Taisho', winner: 'Hilo Taisho' }] },
    allMatches: { T: [teamBout('Hilo Taisho', 'Kona', { white: 'Hilo Taisho Senpo', red: 'Hilo Taisho' }), teamBout('Kona', 'Hilo', { white: 'Bo', red: 'Hilo Taisho', completedResult: { winner: 'Hilo Taisho' } })] },
    courtActionHistory: { A: [{ label: 'Next Match', patches: [{ path: ['teamBracketNodes', 'T', 0, 'winner'], before: null, after: 'Hilo Taisho' }] }] },
  });
  const st = made(base, teamFix('1', 'Hilo', 'Oahu'));
  assert.equal(st.teamBracketNodes.T[0].winner, 'Hilo Taisho');
  assert.equal(st.courtActionHistory.A[0].patches[0].after, 'Hilo Taisho');
  assert.deepEqual([st.allMatches.T[0].white, st.allMatches.T[0].red], ['Hilo Taisho Senpo', 'Hilo Taisho']);
  assert.deepEqual([st.allMatches.T[1].red, st.allMatches.T[1].completedResult.winner], ['Oahu Taisho', 'Oahu Taisho']);
});
