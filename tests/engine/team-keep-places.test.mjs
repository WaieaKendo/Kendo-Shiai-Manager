// app/engine/teams.ts + generation.ts (#216, PR 3 of 5): a team division's regenerate keeps the drawn places, and a bracket's
// later-round bouts take member names from the current registration rows. Pure; nothing here touches saved data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { keepTeamPlaces, currentTeamPlaces, syncTeamBracket, teamBracketNodesForCount } from '../../app/engine/teams.ts';
import { generateDivision } from '../../app/engine/generation.ts';

const team = (n, extra = {}) => ({ id: `t${n}`, team: `Team ${n}`, teamDivisionId: 'D', status: 'Checked', senpo: `S${n}`, jiho: `J${n}`, chuken: `C${n}`, fukusho: `F${n}`, taisho: `T${n}`, ...extra });
const teams = n => Array.from({ length: n }, (_, i) => team(i + 1));
const names = xs => xs.map(t => t && t.team);
const settings = (fmt = 'Single Elimination') => ({ teamFormat: '5-Person Team', teamTournamentFormat: fmt });
const plan = (rows, keepTeams, fmt) => generateDivision({ division: 'D', teamDivisionId: 'D', competitors: [], teams: rows, exhibitions: [], settings: settings(fmt), keepTeams });

test('keepTeamPlaces: a removed team leaves an empty place; nobody else moves', () => {
  const all = teams(5), now = all.filter(t => t.id !== 't2');
  const k = keepTeamPlaces(all, now, true);
  assert.deepEqual(names(k.places), ['Team 1', null, 'Team 3', 'Team 4', 'Team 5']);
  assert.deepEqual(k.removed, ['Team 2']);
  assert.deepEqual(k.added, []);
});

test('keepTeamPlaces: a new team fills the first empty place in a bracket, else is appended', () => {
  const all = teams(4), now = [...all.filter(t => t.id !== 't2'), team(9)];
  assert.deepEqual(names(keepTeamPlaces(all, now, true).places), ['Team 1', 'Team 9', 'Team 3', 'Team 4']);
  assert.deepEqual(names(keepTeamPlaces(all, [...all, team(9)], true).places), ['Team 1', 'Team 2', 'Team 3', 'Team 4', 'Team 9']);
  // a round robin never reuses a removed team's place (its pair ids)
  assert.deepEqual(names(keepTeamPlaces(all, now, false).places), ['Team 1', null, 'Team 3', 'Team 4', 'Team 9']);
});

test('keepTeamPlaces: teams are matched by id (a rename keeps the place), else by name', () => {
  const all = teams(3);
  assert.deepEqual(names(keepTeamPlaces(all, [all[0], { ...all[1], team: 'Renamed' }, all[2]], true).places), ['Team 1', 'Renamed', 'Team 3']);
  const bare = all.map(({ id, ...t }) => t);
  assert.deepEqual(names(keepTeamPlaces(bare, [bare[2], bare[0]], true).places), ['Team 1', null, 'Team 3']);
});

test('bracket regenerate: deleting a team in registration shifts no place; the bracket keeps its size and the gap is a bye', () => {
  const all = teams(6), first = plan(all);
  assert.deepEqual(names(first.teamElimTeams), names(all));
  const after = plan(all.filter(t => t.id !== 't2'), first.teamElimTeams);
  assert.deepEqual(names(after.teamElimTeams), ['Team 1', null, 'Team 3', 'Team 4', 'Team 5', 'Team 6']);
  assert.equal(after.teamBracketNodes.length, first.teamBracketNodes.length);
  // Team 3 stays in place 3: QF2 is still Team 3 v Team 4, and Team 1 (place 1) gets a bye into the semifinal
  const filled = syncTeamBracket('D', after.teamBracketNodes, [], after.teamElimTeams, '5-Person Team');
  const qf2 = filled.added.filter(m => m.teamNodeId === 'QF2');
  assert.ok(qf2.length && qf2.every(m => [m.teamWhite, m.teamRed].sort().join() === 'Team 3,Team 4'));
  assert.ok(!filled.added.some(m => m.teamNodeId === 'QF1'));
  assert.equal(filled.winners.find(w => after.teamBracketNodes[w.index].id === 'QF1').winner, 'Team 1');
});

test('bracket regenerate: without keepTeams the places follow registration order (Draw again)', () => {
  const all = teams(4), first = plan(all);
  const redrawn = plan(all.filter(t => t.id !== 't2'), undefined);
  assert.deepEqual(names(redrawn.teamElimTeams), ['Team 1', 'Team 3', 'Team 4']);
  assert.notDeepEqual(names(redrawn.teamElimTeams), names(plan(all.filter(t => t.id !== 't2'), first.teamElimTeams).teamElimTeams));
});

test('round robin regenerate: pair ids stay; a removed team has no bouts; a new team gets new ids at the end', () => {
  const all = teams(4), first = plan(all, undefined, 'Round Robin');
  const pairs = p => [...new Set(p.matches.map(m => m.teamPair))];
  assert.deepEqual(pairs(first), ['0-1', '0-2', '0-3', '1-2', '1-3', '2-3']);
  const removed = plan(all.filter(t => t.id !== 't2'), first.teamElimTeams, 'Round Robin');
  assert.deepEqual(pairs(removed), ['0-2', '0-3', '2-3']);
  assert.deepEqual(removed.pools[0].players.map(p => p.name), ['Team 1', 'Team 3', 'Team 4']);
  const added = plan([...all.filter(t => t.id !== 't2'), team(9)], removed.teamElimTeams, 'Round Robin');
  assert.deepEqual(pairs(added), ['0-2', '0-3', '0-4', '2-3', '2-4', '3-4']);
  // every kept pairing is the same bouts as before
  const keep = m => JSON.stringify(m);
  assert.deepEqual(added.matches.filter(m => ['0-2', '0-3', '2-3'].includes(m.teamPair)).map(keep), removed.matches.map(keep));
});

test('currentTeamPlaces: the members come from the registration rows; the name and the other places stay', () => {
  const stored = teams(3), rows = [stored[0], { ...stored[1], chuken: 'Substitute' }, stored[2]];
  const now = currentTeamPlaces([stored[0], null, stored[1], stored[2]].filter((_, i) => i !== 1), rows);
  assert.equal(now[1].chuken, 'Substitute');
  assert.equal(now[1].team, 'Team 2');
  assert.equal(now[0].chuken, 'C1');
  assert.equal(stored[1].chuken, 'C2'); // the stored row itself is not edited
  assert.deepEqual(currentTeamPlaces([null, stored[0]], rows).map(t => t && t.team), [null, 'Team 1']);
});

test('later-round bouts take the member names of the current rows, not the draw-time copy (the stale-copy bug)', () => {
  const drawn = teams(4), nodes = teamBracketNodesForCount(4).map(n => ({ ...n }));
  // semifinals decided: both done with a winner, so the final is created by the next sync
  const first = syncTeamBracket('D', nodes, [], drawn, '5-Person Team');
  const done = first.added.map(m => ({ ...m, done: true, wp: m.teamWhite === 'Team 1' || m.teamWhite === 'Team 3' ? ['M'] : [], rp: m.teamRed === 'Team 1' || m.teamRed === 'Team 3' ? ['M'] : [] }));
  first.winners.forEach(w => { nodes[w.index].winner = w.winner; });
  const roster = drawn.map(t => (t.id === 't1' ? { ...t, chuken: 'New Chuken' } : t));
  const stale = syncTeamBracket('D', nodes, done, drawn, '5-Person Team');
  const fresh = syncTeamBracket('D', nodes, done, currentTeamPlaces(drawn, roster), '5-Person Team');
  const finalBouts = r => r.added.filter(m => m.teamNodeId === 'F');
  assert.ok(finalBouts(stale).some(m => [m.white, m.red].includes('C1')), 'the draw-time copy still has the old name');
  assert.ok(finalBouts(fresh).some(m => [m.white, m.red].includes('New Chuken')));
  assert.ok(!finalBouts(fresh).some(m => [m.white, m.red].includes('C1')));
});
