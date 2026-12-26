// scripts/merge-recordings.ts (#184): the court devices' recordings become one day: the order across devices, the gaps,
// what each action is, and no real name left. The day is played in tests/e2e-replay-recorded-day-test.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRecordings, LONGEST_GAP_MS } from '../scripts/merge-recordings.ts';

const bout = (white, red, more = {}) => ({ division: 'Open', type: 'individual', pool: 'A', white, red, wdojo: 'Hilo', rdojo: 'Kona', ...more });
const start = () => ({ settings: { tName: 'Spring Cup', court3Refs: 'Ref Tanaka' }, divisions: ['Open', 'Youth'], competitors: [{ id: 'c1', name: 'Aki', dojo: 'Hilo', division: 'Open' }, { id: 'c2', name: 'Bo', dojo: 'Kona', division: 'Open' }],
  teams: [], courtState: { A: { index: 0 } }, allMatches: { Open: [bout('Aki', 'Bo')], Youth: [bout('Chie', 'Dan')] } });
const DAY = Date.parse('2026-11-21T18:00:00.000Z');
/** A device's file; `off`: how much its clock is ahead (ms); rows: [seconds of the day, revision, entry]. */
const file = (clientId, off, rows, { tabId = 't', division = 'Open' } = {}) => {
  const t = s => new Date(DAY + s * 1000 + off).toISOString();
  return { fileType: 'KSM_RECORDING', format: 'ksm-recording/1', tournamentId: 'x', sessions: [{ clientId, tabId, startedAt: t(rows[0][0]),
    entries: rows.map(([s, rev, e]) => ({ k: 'step', t: t(s), rev, ...e })).map((e, i) => (i ? e : { ...e, k: 'start', tournament: start(), screen: { currentCourt: 'A', currentDivision: division, currentMatchIndex: 0 } })) }] };
};
const saved = (s, rev) => [s, rev, { k: 'sync', stage: 'Save completed', serverRevision: rev, lastSuccessAt: new Date(DAY + s * 1000).toISOString() }];
const press = (s, rev, label, court = 'A') => [s, rev, { court, label, actions: ['court/actionRecorded'] }];
const list = day => day.ops.map(op => `${op.device.slice(-1)} ${op.do}`);

test('devices whose clocks are wrong are put in the order of the day, and a gap is at most 1.5 s', () => {
  const a = file('a', 0, [[0, 1, {}], press(10, 1, 'White M'), saved(10.2, 2), press(20, 2, 'White K'), saved(20.2, 3)]);
  // Five minutes behind.
  const b = file('b', -300_000, [[1, 1, {}], press(9.6, 1, 'Red D', 'B'), press(15, 1, 'Hansoku'.replace(/^/, 'Red '), 'B'), saved(15.3, 3)]);
  const day = mergeRecordings([b, a], { anonymize: false });
  assert.deepEqual(list(day), ['1 open', '2 open', '2 point', '1 point', '2 hansoku', '1 point']);
  assert.deepEqual(day.ops.map(op => op.gap), [0, 1000, LONGEST_GAP_MS, 400, LONGEST_GAP_MS, LONGEST_GAP_MS]);
  assert.equal(day.ops.at(-1).at, 20_000);
});

test('what a device had received comes before what it did, whatever the clocks say', () => {
  const a = file('a', 0, [[0, 1, {}], press(10, 1, 'White M'), saved(10.2, 2)]);
  // No save of its own shows that its clock is a minute behind: only the revision it had does.
  const b = file('b', -60_000, [[1, 1, {}], [11, 2, { remote: true }], press(12, 2, 'Red D', 'B')]);
  const day = mergeRecordings([a, b], { anonymize: false });
  const last = day.ops.at(-1);
  assert.deepEqual([last.device, last.do, last.side], [day.ops.find(op => op.side === 'R').device, 'point', 'R']);
  assert.deepEqual(Object.values(last.needs), [2]);
  assert.equal(day.undecided, 0);
});

test('a page loaded again is the same device; two tabs at once are two; a file given twice counts once', () => {
  const one = file('a', 0, [[0, 1, {}], press(5, 1, 'White M')]), two = file('a', 0, [[10, 2, {}], press(12, 2, 'Undo: White M')], { tabId: 'u' });
  assert.deepEqual(list(mergeRecordings([one, two, one], { anonymize: false })), ['1 open', '1 point', '1 reload', '1 undo']);
  const same = file('a', 0, [[1, 1, {}], press(3, 1, 'Red M')], { tabId: 'u' });
  assert.equal(mergeRecordings([one, same], { anonymize: false }).devices.length, 2);
});

test('a corrected name is typed again, another edit finds its row, what the app keeps itself is left out', () => {
  const day = mergeRecordings([file('a', 0, [[0, 1, {}],
    [1, 1, { actions: ['x'], changes: [{ p: ['competitors', 0, 'name'], v: 'Akiko' }, { p: ['allMatches', 'Open', 0, 'white'], v: 'Akiko' }] }],
    [2, 1, { actions: ['x'], changes: [{ p: ['competitors', 1, 'status'], v: 'Checked' }] }],
    [3, 1, { actions: ['x'], changes: [{ p: ['courtState', 'A', 'index'], v: 1 }] }],
    [4, 1, { actions: ['x'], remote: true, changes: [{ p: ['allMatches', 'Open', 0, 'done'], v: true }] }]])], { anonymize: false });
  assert.deepEqual(day.ops.slice(1).map(({ do: what, row, field, to, changes }) => ({ what, row, field, to, rows: changes?.[0].rows })), [
    { what: 'player', row: { id: 'c1', name: 'Aki' }, field: 'name', to: 'Akiko', rows: undefined },
    { what: 'edit', row: undefined, field: undefined, to: undefined, rows: { 1: { id: 'c2' } } }]);
  assert.equal(day.expected.state.allMatches.Open[0].white, 'Akiko');
  assert.equal(day.expected.state.allMatches.Open[0].done, true);
});

test('no name of the day is left: one typed and corrected again, a team in an id, referees; divisions keep theirs', () => {
  const input = [file('a', 0, [[0, 1, {}],
    [1, 1, { actions: ['x'], changes: [{ p: ['competitors', 0, 'name'], v: 'Typo Yamada' }] }],
    [2, 1, { actions: ['x'], changes: [{ p: ['competitors', 0, 'name'], v: 'Akiko' }] }],
    [3, 1, { actions: ['x'], changes: [{ p: ['divisions'], s: [2, 0, ['Masters']] }, { p: ['teams'], s: [0, 0, [{ id: 'legacy-team:Club%20Maui:0', team: 'Club Maui', senpo: 'Emi Sato' }]] }] }],
    [4, 1, { actions: ['x'], changes: [{ p: ['settings', 'court1Refs'], v: 'Ref Suzuki' }] }],
    press(5, 1, 'Next Match: Akiko vs Bo')])];
  const before = JSON.stringify(input), day = mergeRecordings(input), text = JSON.stringify(day);
  for (const name of ['Aki', 'Yamada', 'Maui', 'Sato', 'Suzuki', 'Tanaka', 'Hilo', 'Spring']) assert.ok(!text.includes(name), `${name} is left`);
  assert.ok(text.includes('Masters') && text.includes('Youth'));
  assert.equal(JSON.stringify(input), before);
});

test('files that do not belong together are refused', () => {
  const a = file('a', 0, [[0, 1, {}], press(1, 1, 'White M')]);
  assert.throws(() => mergeRecordings([a, { ...a, tournamentId: 'y' }]), /different tournaments/);
  assert.throws(() => mergeRecordings([{ ...a, format: 'ksm-recording/2' }]), /not a recording/);
  assert.throws(() => mergeRecordings([file('a', 0, [[0, 1, {}]])]), /nobody did anything/);
});

test('names inside other texts and in keys, short and quoted ones, free text of Setup and awards: none is left', () => {
  const quoted = 'Ken "KJ" Sato', extra = { settings: { tName: 'Cup', court3Name: 'Yamada Memorial Court' }, divisions: ['Open', 'Li Division'],
    competitors: [{ id: 'c1', name: 'Jo', dojo: 'UH', division: 'Open' }, { id: 'c2', name: 'Bé Núñez', dojo: 'O\'Neil', division: 'Open' }], teams: [{ id: 't1', team: 'UH' }],
    awards: [{ award: 'Fighting spirit for Grandma Ito', name: 'Jo', dojo: 'UH' }], exhibitions: [{ white: quoted, red: 'Mo', division: 'Open' }],
    matchCourts: { 'Exhibition Matches': { [`show:${quoted}|Mo`]: 'B' }, Open: { [`tie:A:${JSON.stringify(['Bé Núñez|O\'Neil', 'Jo|UH'])}`]: 'A' } },
    grandChampions: [{ id: 'g', name: 'Champion', keep: `x|${JSON.stringify(['Jo\u0000UH', 'Mo\u0000'])}`, decisions: { s: { signature: `${JSON.stringify([quoted, 'UH'])}>${JSON.stringify(['Jo', 'UH'])}` } } }],
    allMatches: { Open: [bout('Jo', 'Bé Núñez', { wdojo: 'UH', rdojo: 'O\'Neil', scoredBy: { name: 'Grandpa phone' } }), bout('UH Representative', 'Mo')], 'Li Division': [] } };
  const input = file('a', 0, [[0, 1, {}], [1, 1, { actions: ['x'], changes: [{ p: ['matchCourts', 'Exhibition Matches', `show:${quoted}|Mo`], v: 'A' }] }], [2, 1, { actions: ['x'], changes: [{ p: ['awards', 0, 'award'], v: 'For Auntie' }] }]]);
  input.sessions[0].entries[0].tournament = extra;
  const day = mergeRecordings([input]), state = day.payload.state, all = [];
  JSON.stringify(day, (key, v) => { all.push(key); if (typeof v === 'string') all.push(v); return v; });
  const text = all.join('\n');
  for (const name of ['KJ', 'Sato', 'Núñez', 'Neil', 'Yamada', 'Ito', 'Auntie', 'Grandpa']) assert.ok(!text.includes(name), `${name} is left`);
  assert.doesNotMatch(text, /(^|0000|[^A-Za-z])(Jo|Mo|UH)(?![A-Za-z])/m);
  assert.ok(text.includes('Li Division'));
  // A key and a signature still name the same people.
  const show = state.exhibitions[0], [match] = state.allMatches.Open;
  assert.deepEqual(Object.keys(state.matchCourts['Exhibition Matches']), [`show:${show.white}|${show.red}`]);
  assert.deepEqual(day.ops.find(op => op.do === 'edit').changes[0].p[2], `show:${show.white}|${show.red}`);
  assert.equal(state.grandChampions[0].decisions.s.signature, `${JSON.stringify([show.white, match.wdojo])}>${JSON.stringify([match.white, match.wdojo])}`);
});

test('Undo regenerate is in the day: the copy it brings back', () => {
  const day = mergeRecordings([file('a', 0, [[0, 1, {}], [1, 1, { label: 'Undo regenerate', actions: [] }], [1.1, 2, { remote: true, actions: ['tournament/loaded'], changes: [{ p: ['allMatches', 'Open'], v: [] }] }],
    [2, 3, { remote: true, actions: ['tournament/loaded'], changes: [{ p: ['allMatches', 'Youth'], v: [] }] }]])], { anonymize: false });
  assert.deepEqual(day.ops.slice(1).map(op => [op.do, op.label, op.changes.length]), [['edit', 'Undo regenerate', 1]]);
});

test('a player with a one-word name like a word of the app, or in a division\'s name: the day is still made, the app\'s words stay', () => {
  for (const name of ['White', 'Red', 'Ken', 'Lee', 'Pool', 'Youth']) {
    const input = file('a', 0, [[0, 1, {}], press(1, 1, 'White M')]), t = input.sessions[0].entries[0].tournament;
    t.settings.court1RedSide = 'red'; t.divisions.push('Lee Memorial'); t.allMatches['Lee Memorial'] = [];
    t.competitors[0].name = name; t.allMatches.Open[0].white = name; t.allMatches.Open[0].side = 'white';
    const { payload: { setup, state }, ops } = mergeRecordings([input]);
    assert.match(state.allMatches.Open[0].white, name === 'Youth' ? /^Youth$/ : /^Player \d+$/);
    assert.deepEqual([setup.court1RedSide, state.allMatches.Open[0].side, state.divisions.at(-1), ops[1].shown.white], ['red', 'white', 'Lee Memorial', state.allMatches.Open[0].white]);
  }
});
