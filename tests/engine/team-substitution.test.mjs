// app/engine/team-substitution.ts (#216): a substitute changes only the bouts that have not started. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTeamMatches } from '../../app/engine/teams.ts';
import { planTeamSubstitution, applySubstitution, isNoOneNamed } from '../../app/engine/team-substitution.ts';

const team = (n, extra = {}) => ({ id: `t${n}`, team: `Team ${n}`, senpo: `S${n}`, jiho: `J${n}`, chuken: `C${n}`, fukusho: `F${n}`, taisho: `T${n}`, ...extra });
const rr = (fmt = '5-Person Team', n = 3) => buildTeamMatches('D', Array.from({ length: n }, (_, i) => team(i + 1)), { teamFormat: fmt, teamTournamentFormat: 'Round Robin' }).matches;
const sub = (position, to, from) => ({ position, to, ...(from !== undefined ? { from } : {}) });

test('a roster substitute changes every unstarted bout of that position for that team, on either side', () => {
  const matches = rr();
  const plan = planTeamSubstitution(matches, 'Team 1', [sub('chuken', 'New Guy', 'C1')]);
  const next = applySubstitution(matches, plan);
  const chukenBouts = next.filter((m, i) => matches[i].position === 'Chuken' && (m.teamWhite === 'Team 1' || m.teamRed === 'Team 1'));
  assert.equal(chukenBouts.length, 2, 'Team 1 plays two pairings');
  for (const m of chukenBouts) assert.equal(m.teamWhite === 'Team 1' ? m.white : m.red, 'New Guy');
  assert.equal(plan.edits.length, 2);
  assert.equal(next.filter(m => m.white === 'New Guy' || m.red === 'New Guy').length, 2, 'no other bout changed');
  assert.match(plan.sentences[0], /Chuken: C1 -> New Guy\. 2 upcoming bouts change \(vs Team 2, vs Team 3\)\./);
});

test('a played or started bout keeps who fought; the plan says so', () => {
  const matches = rr();
  const played = matches.findIndex(m => m.position === 'Chuken' && m.teamWhite === 'Team 1');
  matches[played].done = true; matches[played].wp = ['M'];
  const plan = planTeamSubstitution(matches, 'Team 1', [sub('chuken', 'New Guy', 'C1')]);
  assert.equal(plan.edits.length, 1);
  assert.deepEqual(plan.kept.map(k => [k.index, k.reason, k.name]), [[played, 'done', 'C1']]);
  assert.match(plan.sentences[0], /1 bout already played or started keeps C1/);
  const started = rr(); const s = started.findIndex(m => m.position === 'Chuken' && m.teamRed === 'Team 3');
  started[s].rp = ['K'];
  assert.equal(planTeamSubstitution(started, 'Team 3', [sub('chuken', 'X', 'C3')]).kept[0].reason, 'started');
});

test('a bout claimed by another device is kept', () => {
  const matches = rr();
  const claimedIndex = matches.findIndex(m => m.position === 'Senpo' && m.teamWhite === 'Team 1');
  const plan = planTeamSubstitution(matches, 'Team 1', [sub('senpo', 'X', 'S1')], { claimed: m => m === matches[claimedIndex] });
  assert.equal(plan.kept[0].reason, 'claimed');
  assert.equal(plan.edits.some(e => e.index === claimedIndex), false);
});

test('"from now on" leaves a lineup that was set on purpose (the name is no longer the roster one)', () => {
  const matches = rr();
  const i = matches.findIndex(m => m.position === 'Jiho' && m.teamWhite === 'Team 1');
  matches[i].white = 'Table Lineup';
  const plan = planTeamSubstitution(matches, 'Team 1', [sub('jiho', 'Roster Sub', 'J1')]);
  assert.equal(plan.edits.some(e => e.index === i), false, 'the per-match name is not overwritten');
  assert.equal(plan.edits.length, 1, 'the other Jiho bout follows the roster');
});

test('per match: only that pairing changes, whatever name is in the bout', () => {
  const matches = rr();
  const pair = matches.find(m => m.teamWhite === 'Team 1' && m.teamRed === 'Team 2').teamPair;
  const plan = planTeamSubstitution(matches, 'Team 1', [sub('chuken', 'Table Sub')], { pair });
  assert.equal(plan.edits.length, 1);
  assert.equal(matches[plan.edits[0].index].teamPair, pair);
  assert.equal(applySubstitution(matches, plan)[plan.edits[0].index].white, 'Table Sub');
  assert.equal(applySubstitution(matches, plan).filter(m => m.white === 'Table Sub').length, 1, 'the team\'s other pairing is untouched');
});

test('a swap applies together: two members trade positions', () => {
  const matches = rr();
  const plan = planTeamSubstitution(matches, 'Team 1', [sub('senpo', 'T1', 'S1'), sub('taisho', 'S1', 'T1')]);
  const next = applySubstitution(matches, plan);
  const a = next.find(m => m.position === 'Senpo' && m.teamWhite === 'Team 1'), b = next.find(m => m.position === 'Taisho' && m.teamWhite === 'Team 1');
  assert.equal(a.white, 'T1'); assert.equal(b.white, 'S1');
  const red = buildTeamMatches('D', [team(1), team(2)], { teamFormat: '5-Person Team', teamTournamentFormat: 'Round Robin' }).matches;
  const swapped = applySubstitution(red, planTeamSubstitution(red, 'Team 2', [sub('senpo', 'T2', 'S2'), sub('taisho', 'S2', 'T2')]));
  assert.equal(swapped.find(m => m.position === 'Senpo').red, 'T2');
  assert.equal(swapped.find(m => m.position === 'Taisho').red, 'S2', 'the red side swaps too');
});

test('no one named: the bout shows the placeholder, and a second plan changes nothing (idempotent)', () => {
  const matches = rr();
  const plan = planTeamSubstitution(matches, 'Team 2', [sub('fukusho', '', 'F2')]);
  const next = applySubstitution(matches, plan);
  assert.ok(next.some(m => m.white === 'Team 2 Fukusho' || m.red === 'Team 2 Fukusho'));
  assert.deepEqual(planTeamSubstitution(next, 'Team 2', [sub('fukusho', '', 'F2')]).edits, []);
  assert.deepEqual(planTeamSubstitution(applySubstitution(matches, planTeamSubstitution(matches, 'Team 1', [sub('chuken', 'N', 'C1')])), 'Team 1', [sub('chuken', 'N', 'C1')]).edits, []);
});

test('kachinuki: members from the current one on change; those who fought keep their place', () => {
  const matches = rr('Kachinuki');
  const k = matches.findIndex(m => m.teamWhite === 'Team 1' && m.teamRed === 'Team 2');
  const plan = planTeamSubstitution(matches, 'Team 1', [sub('chuken', 'New Chuken', 'C1'), sub('senpo', 'New Senpo', 'S1')]);
  const next = applySubstitution(matches, plan);
  assert.deepEqual(next[k].lineupW, ['New Senpo', 'New Chuken', 'T1']);
  assert.equal(next[k].white, 'New Senpo', 'the member on now is the first of the lineup');
  // After the senpo has fought (index 1 now), only the later members can change.
  const mid = matches.map(m => ({ ...m }));
  mid[k].wIndex = 1; mid[k].white = 'C1';
  const late = planTeamSubstitution(mid, 'Team 1', [sub('senpo', 'Late Senpo', 'S1'), sub('taisho', 'Late Taisho', 'T1')]);
  const after = applySubstitution(mid, late);
  assert.deepEqual(after[k].lineupW, ['S1', 'C1', 'Late Taisho']);
  assert.deepEqual(late.kept.map(x => [x.name, x.reason]), [['S1', 'done']]);
  assert.equal(late.edits.length, 2, 'this pairing (Taisho only) and the team\'s other, unstarted pairing (both)');
});

test('kachinuki: a finished bout of the chain keeps its own lineup copy; the live bout follows the roster', () => {
  const matches = rr('Kachinuki', 2);
  const first = matches.findIndex(m => m.teamWhite === 'Team 1');
  const finished = { ...matches[first], lineupW: [...matches[first].lineupW], lineupR: [...matches[first].lineupR], done: true, wp: ['M'], rp: [], wIndex: 0, rIndex: 0 };
  const live = { ...finished, lineupW: [...finished.lineupW], lineupR: [...finished.lineupR], done: false, wp: [], rp: [], wIndex: 0, rIndex: 1 };
  const plan = planTeamSubstitution([finished, live], 'Team 1', [sub('taisho', 'Late T', 'T1')]);
  const next = applySubstitution([finished, live], plan);
  assert.deepEqual(next[0].lineupW, ['S1', 'C1', 'T1'], 'the finished bout is untouched');
  assert.deepEqual(next[1].lineupW, ['S1', 'C1', 'Late T']);
  assert.deepEqual(plan.kept.map(k => [k.index, k.reason]), [[0, 'done']]);
  assert.equal(plan.edits.length, 1);
});

test('kachinuki: the red side changes too, and a claimed bout is kept', () => {
  const matches = rr('Kachinuki', 2);
  const k = matches.findIndex(m => m.teamRed === 'Team 2');
  const plan = planTeamSubstitution(matches, 'Team 2', [sub('chuken', 'Red Sub', 'C2')]);
  assert.deepEqual(applySubstitution(matches, plan)[k].lineupR, ['S2', 'Red Sub', 'T2']);
  assert.equal(planTeamSubstitution(matches, 'Team 2', [sub('chuken', 'Red Sub', 'C2')], { claimed: () => true }).kept[0].reason, 'claimed');
});

test('representative playoffs and other teams are not touched', () => {
  const matches = [...rr(), { type: 'teamPlayoff', teamWhite: 'Team 1', teamRed: 'Team 2', white: 'C1', red: 'C2', position: 'Chuken', done: false, wp: [], rp: [] }];
  const plan = planTeamSubstitution(matches, 'Team 1', [sub('chuken', 'N', 'C1')]);
  assert.equal(plan.edits.some(e => e.index === matches.length - 1), false);
  const other = planTeamSubstitution(rr(), 'Team 9', [sub('chuken', 'N')]);
  assert.deepEqual(other.edits, []);
});

// The court Lineup action (#216 PR A): a per-match lineup marks its bouts, and a later roster change leaves them alone.
test('per match: the changed bouts are marked lineupSet; a roster change skips them with reason "lineup"', () => {
  const matches = rr();
  const pair = matches.find(m => m.teamWhite === 'Team 1' && m.teamRed === 'Team 2').teamPair;
  const plan = planTeamSubstitution(matches, 'Team 1', [sub('senpo', 'Table Senpo')], { pair });
  assert.equal(plan.edits.length, 1);
  assert.equal(plan.edits[0].patch.lineupSet, true, 'a per-match patch marks the bout');
  const next = applySubstitution(matches, plan);
  const i = plan.edits[0].index;
  // the roster now names Table Senpo as the senpo too, then changes again: the lineup bout keeps the table's choice
  const roster = planTeamSubstitution(next, 'Team 1', [sub('senpo', 'Later', 'Table Senpo')]);
  assert.equal(roster.edits.some(e => e.index === i), false, 'the lineup bout is not rewritten');
  assert.deepEqual(roster.kept.filter(k => k.index === i).map(k => k.reason), ['lineup']);
  const plain = planTeamSubstitution(next, 'Team 1', [sub('senpo', 'Roster Senpo', 'S1')]);
  assert.equal(plain.edits.length, 1, 'the team\'s other pairing still follows the roster');
  assert.equal(plain.edits[0].patch.lineupSet, undefined, 'a roster change does not mark bouts');
  assert.deepEqual(plain.kept.map(k => [k.index, k.reason]), [[i, 'lineup']]);
});

test('per match: a swap within one pairing marks both bouts, and planning it again changes nothing (idempotent)', () => {
  const matches = rr();
  const pair = matches.find(m => m.teamWhite === 'Team 1' && m.teamRed === 'Team 2').teamPair;
  const swap = [sub('senpo', 'T1'), sub('taisho', 'S1')];
  const plan = planTeamSubstitution(matches, 'Team 1', swap, { pair });
  const next = applySubstitution(matches, plan);
  const inPair = next.filter(m => m.teamPair === pair);
  assert.equal(inPair.find(m => m.position === 'Senpo').white, 'T1');
  assert.equal(inPair.find(m => m.position === 'Taisho').white, 'S1');
  assert.ok(inPair.filter(m => m.position === 'Senpo' || m.position === 'Taisho').every(m => m.lineupSet));
  assert.equal(next.filter(m => m.teamPair !== pair && m.lineupSet).length, 0, 'other pairings are not marked');
  assert.deepEqual(planTeamSubstitution(next, 'Team 1', swap, { pair }).edits, []);
});

test('per match, kachinuki: the lineup is marked and a roster change keeps it', () => {
  const matches = rr('Kachinuki', 2);
  const k = matches.findIndex(m => m.teamWhite === 'Team 1');
  const plan = planTeamSubstitution(matches, 'Team 1', [sub('chuken', 'Table C')], { pair: matches[k].teamPair });
  const next = applySubstitution(matches, plan);
  assert.deepEqual(next[k].lineupW, ['S1', 'Table C', 'T1']);
  assert.equal(next[k].lineupSet, true);
  const roster = planTeamSubstitution(next, 'Team 1', [sub('taisho', 'Roster T', 'T1')]);
  assert.deepEqual(roster.edits, []);
  assert.deepEqual(roster.kept.map(x => [x.index, x.reason]), [[k, 'lineup']]);
});

test('isNoOneNamed: empty, or the "<team> <Position>" placeholder', () => {
  assert.equal(isNoOneNamed('', 'Team 1', 'senpo'), true);
  assert.equal(isNoOneNamed(undefined, 'Team 1', 'senpo'), true);
  assert.equal(isNoOneNamed('Team 1 Senpo', 'Team 1', 'senpo'), true);
  assert.equal(isNoOneNamed('Team 1 Taisho', 'Team 1', 'senpo'), false);
  assert.equal(isNoOneNamed('S1', 'Team 1', 'senpo'), false);
});
