// scripts/replay-fixture.ts and scripts/backup-to-fixture.ts (issue #182): a finished tournament record
// becomes an anonymized replay fixture (the draw, every match's real outcome in play order per court,
// the expected results) that tests/e2e-replay-fixture-test.py plays again.
//   - the draw: drawState() of a played record equals the state the app wrote right after Generate
//     (tests/fixtures/replay/synthetic-generated-state.json, recorded from the same draw);
//   - anonymization: the same person gets the same alias in every division and in a team, the same dojo
//     the same alias, aliases keep the originals' sort order, no original name is left, the input is not
//     changed, and a second run gives the same result;
//   - the fixture: plays per court in the order the matches were finished, one expected result per play,
//     the committed fixtures are what the converter makes of the committed source record;
//   - the command: writes a fixture, refuses to write names outside backups/, and fails on a bad record.
// Runs on made-up records only (never a real one).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { anonymize, buildFixture, drawState, matchKey, playsByCourt, FIXTURE_FORMAT } from '../scripts/replay-fixture.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'tests', 'fixtures', 'replay');
const read = file => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const checks = [];
const check = (ok, name) => checks.push([ok, name]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const source = read('synthetic-source-record.json');
const generated = read('synthetic-generated-state.json').state;
const sourceText = JSON.stringify(source);

// --- the draw ---------------------------------------------------------------------------------
{
  const drawn = drawState(source.payload.state);
  const viewOnly = new Set(['poolViewDivision', 'regMode']); // what the screen showed, not data
  const keys = [...new Set([...Object.keys(drawn), ...Object.keys(generated)])].filter(k => !viewOnly.has(k));
  const differing = keys.filter(k => !same(drawn[k], generated[k]));
  check(differing.length === 0, `drawState(played record) equals the state right after Generate${differing.length ? ` (differs: ${differing.join(', ')})` : ''}`);
  check(Object.values(drawn.allMatches).flat().every(m => !m.done && !(m.wp || []).length && !m.completedResult), 'no match is played in the draw');
  check(sourceText === JSON.stringify(source), 'drawState does not change its input');
  const played = Object.values(source.payload.state.allMatches).flat().filter(m => m.done).length;
  const drawnCount = Object.values(drawn.allMatches).flat().length;
  check(drawnCount < Object.values(source.payload.state.allMatches).flat().length, `the representative bout and later team rounds are not in the draw (${drawnCount} of ${played + 1}+ matches)`);
}

// --- plays ------------------------------------------------------------------------------------
{
  const plays = playsByCourt(source.payload.state);
  const matches = Object.values(source.payload.state.allMatches).flat();
  check(plays.A.length + plays.B.length === matches.filter(m => m.done).length, 'every played match is in the plays');
  check(plays.A.length > 0 && plays.B.length > 0, 'both courts have plays');
  for (const court of 'AB') {
    const stamps = plays[court].map(p => matches.find(m => matchKey(m) === p.key)?.completedResult?.recordedAt);
    check(stamps.every((s, i) => i === 0 || stamps[i - 1] <= s), `Court ${court}'s plays are in the order they were finished`);
  }
  check(new Set([...plays.A, ...plays.B].map(p => p.key)).size === plays.A.length + plays.B.length, 'play keys are unique');
}

// --- anonymization on a small hand-made record ------------------------------------------------
const small = {
  payload: {
    setup: { tName: 'Real Cup', tHost: 'Real Host', tLocation: 'Real Hall', court1Refs: 'Ref One', tDate: '2026-11-21' },
    state: {
      divisions: ['Open'], grandChampions: [{ id: 'gc:1', name: 'Grand Champion', sources: ['Open'] }], teamDivisions: [{ id: 'Team Tournament', name: 'Team Tournament' }],
      competitors: [
        { name: 'Zed Zane', dojo: 'North Dojo', division: 'Open', status: 'Checked' },
        { name: 'Amy Abe', dojo: 'South Dojo', division: 'Open', status: 'Checked' },
        { name: 'amy  abe', dojo: 'South Dojo', division: 'Open2', status: 'Checked' }, // same person, typed differently
      ],
      teams: [{ team: 'North Dojo', senpo: 'Zed Zane', chuken: 'Amy Abe', taisho: 'Bo Bell', status: 'Checked' }],
      awards: [{ award: 'Spirit', name: 'Bo Bell', dojo: 'South Dojo' }],
      allMatches: {
        Open: [{ division: 'Open', white: 'Zed Zane', red: 'Amy Abe', wdojo: 'North Dojo', rdojo: 'South Dojo', done: true, wp: ['M'], rp: [], completedResult: { winner: 'Zed Zane', recordedAt: '2026-11-21T10:00:00Z' } },
          { division: 'Open', white: 'Zed Zane', red: 'Amy Abe', wdojo: 'North Dojo', rdojo: 'South Dojo', done: true, wp: ['M'], rp: ['M'], completedResult: { winner: 'Hikiwake', recordedAt: '2026-11-21T10:05:00Z' } }],
        'Team Tournament': [{ division: 'Team Tournament', white: 'North Dojo Representative', teamWhite: 'North Dojo', wdojo: 'North Dojo', lineupW: ['Zed Zane', 'Bo Bell'], done: false, wp: [], rp: [] }],
      },
      courtActionHistory: { A: [{ label: 'Point for Zed Zane' }], B: [] }, generated: true,
    },
  },
};
{
  const before = JSON.stringify(small);
  const { value, aliases } = anonymize(small);
  const text = JSON.stringify(value);
  check(JSON.stringify(small) === before, 'anonymize does not change its input');
  const s = value.payload.state;
  check(s.competitors[0].name !== 'Zed Zane' && s.competitors[1].name !== 'Amy Abe', 'competitor names are replaced');
  check(s.competitors[1].name === s.competitors[2].name, 'the same person (typed differently) gets the same alias in every division');
  check(s.teams[0].senpo === s.competitors[0].name && s.teams[0].chuken === s.competitors[1].name, 'a team member gets the alias the same person has in Registration');
  check(s.allMatches.Open[0].white === s.competitors[0].name && s.allMatches.Open[0].completedResult.winner === s.competitors[0].name, 'matches and results use the same alias');
  check(s.allMatches.Open[1].completedResult.winner === 'Hikiwake', '"Hikiwake" is not a name and stays');
  check(s.competitors[0].dojo === s.allMatches.Open[0].wdojo && s.competitors[1].dojo === s.awards[0].dojo, 'the same dojo gets the same alias everywhere');
  check(s.teams[0].team === s.competitors[0].dojo || /^Team /.test(s.teams[0].team), 'a team named like a dojo keeps one alias');
  check(s.allMatches['Team Tournament'][0].teamWhite === s.teams[0].team && s.allMatches['Team Tournament'][0].white === `${s.teams[0].team} Representative`, 'a representative bout follows its team\'s alias');
  check(s.allMatches['Team Tournament'][0].lineupW[0] === s.competitors[0].name && s.allMatches['Team Tournament'][0].lineupW[1] === s.awards[0].name, 'lineups use the aliases (a person only in a team and an award too)');
  check(/Player 0\d/.test(s.competitors[0].name) && Number(s.competitors[0].name.slice(-2)) > Number(s.competitors[1].name.slice(-2)), 'aliases keep the sort order of the originals (Zed after Amy)');
  check(s.grandChampions[0].name === 'Grand Champion', 'a grand champion row keeps its name');
  check(Object.keys(s.allMatches).join() === 'Open,Team Tournament' && s.divisions[0] === 'Open', 'division names stay');
  check(value.payload.setup.tName === 'Replay fixture' && value.payload.setup.tHost === '' && value.payload.setup.court1Refs === '' && value.payload.setup.tDate === '2026-11-21', 'tournament name, host, location and referees are cleared, the date stays');
  check(s.courtActionHistory.A.length === 0, 'the undo history (its labels name people) is dropped');
  check(!/zed|zane|amy|abe|bo bell|north dojo|south dojo|real (cup|host|hall)|ref one/i.test(text), 'no original name is left in the result');
  check(JSON.stringify(anonymize(small).value) === JSON.stringify(value), 'a second run gives the same result');
  check(aliases.size === 6, 'one alias per person (3), team and dojo (2), award (1)');
}
{
  // A name missed by the collection must stop the conversion, not slip into a commit.
  const sneaky = JSON.parse(JSON.stringify(small));
  sneaky.payload.state.allMatches.Open[0].note = 'xxZed Zanexx';
  let message = '';
  try { anonymize(sneaky); } catch (error) { message = error.message; }
  check(/still in the data/.test(message) && !/zed/i.test(message), 'a name left behind is refused, without printing it');
}

// --- the fixture ------------------------------------------------------------------------------
{
  const fixture = buildFixture(source, { name: 'synthetic-two-courts' });
  check(fixture.format === FIXTURE_FORMAT && fixture.anonymized === true, 'fixture format and anonymized flag');
  check(fixture.expected.matches.length === fixture.plays.A.length + fixture.plays.B.length, 'one expected result per play');
  check(fixture.expected.placements === null || typeof fixture.expected.placements === 'object', 'placements are recorded after a review (null until then)');
  check(!/Abe Taro|Team Lihue|Dojo A\b/.test(JSON.stringify(fixture)), 'the fixture has no name of the source record');
  const committed = read('synthetic-two-courts.json');
  check(same({ ...committed, expected: { ...committed.expected, placements: null } }, { ...fixture, expected: { ...fixture.expected, placements: null } }), 'the committed fixture is what the converter makes of the committed source record');
  check(committed.expected.placements && Object.keys(committed.expected.placements).length === 3, 'the committed fixture has its reviewed placements');
  check(committed.expected.tiebreaks.length === 2 && committed.expected.tiebreaks.every(t => t.winner), 'tie-break and playoff bouts are carried explicitly, in order, with their winners');
  let message = '';
  try { buildFixture({ payload: { state: { allMatches: {}, generated: false } } }); } catch (error) { message = error.message; }
  check(/never drawn/.test(message), 'a tournament that was never drawn is refused');
  message = '';
  try { buildFixture(drawnOnly()); } catch (error) { message = error.message; }
  check(/nothing to replay/.test(message), 'a tournament with no played match is refused');
}
function drawnOnly() {
  const copy = JSON.parse(sourceText);
  for (const m of Object.values(copy.payload.state.allMatches).flat()) m.done = false;
  return copy;
}

// --- the command ------------------------------------------------------------------------------
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ksm-fixture-'));
  try {
    const script = path.join(root, 'scripts', 'backup-to-fixture.ts');
    const input = path.join(dir, 'synthetic-source-record.json');
    const out = path.join(tmp, 'out.json');
    execFileSync(process.execPath, [script, input, '--out', out, '--name', 'synthetic-two-courts']);
    const written = JSON.parse(fs.readFileSync(out, 'utf8'));
    check(same(written, JSON.parse(JSON.stringify(buildFixture(source, { name: 'synthetic-two-courts' })))), 'the command writes what buildFixture makes');
    const raw = spawnSync(process.execPath, [script, input, '--out', path.join(tmp, 'raw.json'), '--keep-names']);
    check(raw.status === 1 && !fs.existsSync(path.join(tmp, 'raw.json')), '--keep-names refuses to write outside backups/');
    const rawOk = spawnSync(process.execPath, [script, input, '--out', path.join(tmp, 'backups', 'raw.json'), '--keep-names']);
    check(rawOk.status === 0 && /Abe Taro/.test(fs.readFileSync(path.join(tmp, 'backups', 'raw.json'), 'utf8')), '--keep-names writes real names inside backups/');
    fs.writeFileSync(path.join(tmp, 'bad.json'), '{"payload":{"state":{}}}');
    const bad = spawnSync(process.execPath, [script, path.join(tmp, 'bad.json'), '--out', path.join(tmp, 'bad-out.json')]);
    check(bad.status === 1 && /not a tournament record/.test(String(bad.stderr)), 'a file that is not a tournament record fails with a message');
    check(spawnSync(process.execPath, [script]).status === 1, 'no arguments prints usage and fails');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

let failed = 0;
for (const [ok, name] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed++; }
if (failed) process.exit(1);
