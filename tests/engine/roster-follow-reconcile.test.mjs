// app/engine/team-substitution.ts reconcileRosterFollow() (#216 PR B): after a save conflict's three-way merge, the
// roster renames this device made (and that survived the merge) are followed again in the rebased copy's bouts, as
// ksmFollowRosterEdit() did before the save. Pure: returns a new allMatches and how many bouts changed / were kept.
//   reconcileRosterFollow(rebasedState, localTeams, baseTeams, { claimed? }) -> { allMatches, changed, kept }
// `rebasedState.teams` is the merged roster; a member counts when local differs from base and the merged row has the
// local value. Bouts that are done, started, claimed by another device, or lineupSet at the court are never changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTeamMatches } from '../../app/engine/teams.ts';
import { reconcileRosterFollow } from '../../app/engine/team-substitution.ts';

const T = 'Team Tournament';
const team = (n, extra = {}) => ({ id: `t${n}`, team: `Team ${n}`, teamDivisionId: T, senpo: `S${n}`, jiho: `J${n}`, chuken: `C${n}`, fukusho: `F${n}`, taisho: `T${n}`, ...extra });
const baseTeams = () => [team(1), team(2), team(3)];
const drawn = () => buildTeamMatches(T, baseTeams(), { teamFormat: '5-Person Team', teamTournamentFormat: 'Round Robin' }).matches;
const rebased = (teams, matches = drawn()) => ({ teams, allMatches: { [T]: matches } });
const team1Chuken = list => list.map((m, i) => [m, i]).filter(([m]) => m.position === 'Chuken' && (m.teamWhite === 'Team 1' || m.teamRed === 'Team 1')).map(([, i]) => i);
const nameOf = (m, team) => (m.teamWhite === team ? m.white : m.red);

test('a member renamed here that survived the merge is renamed in its unstarted bouts', () => {
  const local = baseTeams(); local[0].chuken = 'New C';
  const state = rebased(baseTeams().map((t, i) => (i === 0 ? { ...t, chuken: 'New C' } : t)));
  const out = reconcileRosterFollow(state, local, baseTeams());
  const idx = team1Chuken(state.allMatches[T]);
  assert.equal(idx.length, 2);
  for (const i of idx) assert.equal(nameOf(out.allMatches[T][i], 'Team 1'), 'New C');
  assert.equal(out.changed, 2);
  const others = out.allMatches[T].filter((m, i) => !idx.includes(i));
  assert.deepEqual(others, state.allMatches[T].filter((m, i) => !idx.includes(i)), 'no other bout changed');
});

test('a member whose change lost the merge (server kept) changes no bout', () => {
  const local = baseTeams(); local[0].chuken = 'New C';
  const merged = baseTeams(); merged[0].chuken = 'Their C';
  const matches = drawn(); for (const i of team1Chuken(matches)) matches[i][matches[i].teamWhite === 'Team 1' ? 'white' : 'red'] = 'Their C';
  const state = rebased(merged, matches);
  const out = reconcileRosterFollow(state, local, baseTeams());
  assert.equal(out.changed, 0);
  assert.deepEqual(out.allMatches, state.allMatches);
});

test('started, finished, claimed and lineupSet bouts keep their names', () => {
  const local = baseTeams(); local[0].chuken = 'New C';
  const merged = baseTeams(); merged[0].chuken = 'New C';
  const matches = drawn(); const [a, b] = team1Chuken(matches);
  matches[a].wp = ['M'];
  matches[b] = { ...matches[b], [matches[b].teamWhite === 'Team 1' ? 'white' : 'red']: 'Court Pick', lineupSet: true };
  let out = reconcileRosterFollow(rebased(merged, matches), local, baseTeams());
  assert.equal(nameOf(out.allMatches[T][a], 'Team 1'), 'C1', 'started');
  assert.equal(nameOf(out.allMatches[T][b], 'Team 1'), 'Court Pick', 'lineup set at the court');
  assert.equal(out.changed, 0);
  const m2 = drawn(); const [c, d] = team1Chuken(m2);
  m2[c].done = true;
  out = reconcileRosterFollow(rebased(merged, m2), local, baseTeams(), { claimed: m => m === m2[d] });
  assert.equal(nameOf(out.allMatches[T][c], 'Team 1'), 'C1', 'finished');
  assert.equal(nameOf(out.allMatches[T][d], 'Team 1'), 'C1', 'claimed by another device');
});

test('a member cleared here (no one named) shows the placeholder in its unstarted bouts', () => {
  const local = baseTeams(); local[1].jiho = '';
  const merged = baseTeams(); merged[1].jiho = '';
  const out = reconcileRosterFollow(rebased(merged), local, baseTeams());
  const bouts = out.allMatches[T].filter(m => m.position === 'Jiho' && (m.teamWhite === 'Team 2' || m.teamRed === 'Team 2'));
  assert.ok(bouts.length > 0);
  for (const m of bouts) assert.equal(nameOf(m, 'Team 2'), 'Team 2 Jiho');
});

test('nothing changed here, or a team new here: no bout changes; the input is not mutated; idempotent', () => {
  const state = rebased(baseTeams());
  const before = JSON.stringify(state);
  assert.equal(reconcileRosterFollow(state, baseTeams(), baseTeams()).changed, 0);
  assert.equal(reconcileRosterFollow(state, [...baseTeams(), team(4)], baseTeams()).changed, 0);
  const local = baseTeams(); local[0].chuken = 'New C';
  const merged = rebased(baseTeams().map((t, i) => (i === 0 ? { ...t, chuken: 'New C' } : t)));
  const mergedBefore = JSON.stringify(merged);
  const once = reconcileRosterFollow(merged, local, baseTeams());
  assert.equal(JSON.stringify(merged), mergedBefore, 'rebasedState not mutated');
  assert.equal(JSON.stringify(state), before);
  assert.equal(reconcileRosterFollow({ ...merged, allMatches: once.allMatches }, local, baseTeams()).changed, 0, 'idempotent');
});
