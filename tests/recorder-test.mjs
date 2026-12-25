// #184: the tournament-day recorder without a browser: the store's step hook, the change list, and what a device records.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createKsmStore, courtHistoryActions, matchActions, tournamentLoaded, tournamentSlice, deviceSlice } from '../app/store/index.ts';
import { applyChanges, diffValues } from '../app/modules/recorder/changes.ts';
import { createRecorder } from '../app/modules/recorder/recorder.ts';

const round = (a, b) => assert.deepEqual(applyChanges(a, diffValues(a, b)), b);

test('changes: any state is rebuilt from the one before it', () => {
  round({ a: 1, b: { c: [1, 2, 3] } }, { a: 1, b: { c: [1, 5, 3] }, d: null });
  round({ a: 1, gone: { x: 1 } }, { a: 2 });
  round([{ n: 1 }, { n: 2 }, { n: 3 }], [{ n: 1 }, { n: 3 }]);
  round([{ n: 1 }, { n: 3 }], [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }]);
  round({ a: [1] }, { a: { b: 1 } });
  round({ a: null }, { a: [] });
  round('x', 'y');
  assert.deepEqual(diffValues({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), [], 'equal copies are no change');
});

test('changes: adding a row records the row, not the list', () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ name: `Player ${i}`, dojo: 'Dojo' }));
  const changes = diffValues({ competitors: rows }, { competitors: [...rows, { name: 'New', dojo: 'Dojo' }] });
  assert.deepEqual(changes, [{ p: ['competitors'], s: [200, 0, [{ name: 'New', dojo: 'Dojo' }]] }]);
});

test('the store reports a held step once, with its actions, before its listeners', () => {
  const s = createKsmStore(), seen = [];
  s.onStep((actions, state) => seen.push([actions.map(a => a.type), state.device.currentCourt]));
  s.subscribe(() => seen.push('listener'));
  s.hold(() => { s.dispatch(deviceSlice.actions.courtChosen('B')); s.dispatch(deviceSlice.actions.matchShown(2)); });
  s.dispatch(deviceSlice.actions.courtChosen('A'));
  assert.deepEqual(seen, [[['device/courtChosen', 'device/matchShown'], 'B'], 'listener', [['device/courtChosen'], 'A'], 'listener']);
});

test('a throwing step hook never reaches the scoring code or its listeners', () => {
  const s = createKsmStore(); let notified = 0;
  s.onStep(() => { throw new Error('recorder bug'); });
  s.subscribe(() => notified++);
  s.dispatch(deviceSlice.actions.courtChosen('B'));
  assert.equal(s.getState().device.currentCourt, 'B');
  assert.equal(notified, 1);
});

function device({ limit = 1e9, fail = () => false } = {}) {
  const s = createKsmStore(), rows = [], sessions = [];
  const who = { tournamentId: 't1', staff: true, remote: false, revision: 3, updatedAt: '2026-03-01T00:00:00.000Z', clientId: 'c1', tabId: 'tab1', version: '4.1.0' };
  let clock = Date.parse('2026-03-01T18:00:00Z');
  const r = createRecorder({
    who: () => who, now: () => new Date(clock += 1000), schedule: () => {}, limit, used: async () => 0,
    append: async (session, added) => { if (fail()) throw new Error('disk'); sessions.push({ ...session }); rows.push(...added.map(x => JSON.parse(x))); },
  });
  r.watch(s.getState());
  s.onStep(r.step);
  return { s, r, rows, sessions, who };
}
const entry = (label, court = 'A') => ({ format: 'patch-v1', label, court, when: '2026-03-01T18:00:00.000Z', clientId: 'c1', tabId: 'tab1', revision: 3, patches: [] });
/** The tournament a recording leads to: its last start copy with every later step's changes. */
function rebuilt(rows) {
  let state = null;
  for (const row of rows) { if (row.k === 'start') state = row.tournament; else if (row.changes) state = applyChanges(state, row.changes); }
  return state;
}
const without = ({ courtActionHistory, courtRedoHistory, courtUndoLog, ...rest }) => rest;

test('a court action is one entry with its label, court, revision and what changed', async () => {
  const { s, r, rows } = device();
  s.dispatch(tournamentLoaded({ writes: [{ path: ['tournament', 'allMatches'], value: { Open: [{ white: 'W', red: 'R', wp: [] }] } }] }));
  s.hold(() => {
    s.dispatch(matchActions.matchUpdated({ writes: [{ path: ['tournament', 'allMatches'], value: { Open: [{ white: 'W', red: 'R', wp: ['M'] }] } }] }, { court: 'A' }));
    s.dispatch(courtHistoryActions.actionRecorded({ writes: [{ path: ['tournament', 'courtActionHistory', 'A'], value: [entry('White M')] }] }, { court: 'A' }));
  });
  await r.flush();
  const last = rows.at(-1);
  assert.equal(rows[0].k, 'start');
  assert.equal(last.k, 'step');
  assert.equal(last.court, 'A'); assert.equal(last.label, 'White M'); assert.equal(last.rev, 3);
  assert.deepEqual(last.actions, ['court/matchUpdated', 'court/actionRecorded']);
  assert.deepEqual(last.changes, [{ p: ['allMatches', 'Open', 0, 'wp'], s: [0, 0, ['M']] }], 'the Undo list itself is left out');
  assert.deepEqual(rebuilt(rows), JSON.parse(JSON.stringify(without(s.getState().tournament))));
});

test('Undo and Redo are named', async () => {
  const { s, r, rows } = device();
  s.dispatch(courtHistoryActions.actionRecorded({ writes: [{ path: ['tournament', 'courtActionHistory', 'B'], value: [entry('Red K', 'B')] }] }, { court: 'B' }));
  s.dispatch(courtHistoryActions.undo({ writes: [{ path: ['tournament', 'courtUndoLog'], value: { B: [{ kind: 'UNDO', label: 'Red K' }] } }] }, { court: 'B' }));
  await r.flush();
  assert.equal(rows.at(-1).label, 'Undo: Red K'); assert.equal(rows.at(-1).court, 'B');
});

test('a remote update is marked, and screen moves are kept without the score pad', async () => {
  const { s, r, rows, who } = device();
  s.dispatch(deviceSlice.actions.courtChosen('B'));
  s.dispatch(deviceSlice.actions.scoreChanged({ court: 'B', score: { W: ['M'], R: [], WT: 0, RT: 0 } }));
  who.remote = true; who.revision = 4; who.updatedAt = '2026-03-01T00:01:00.000Z';
  s.dispatch(tournamentSlice.actions.settingChanged({ key: 'tName', value: 'Cup' }));
  await r.flush();
  const steps = rows.filter(x => x.k === 'step');
  assert.equal(steps.length, 2, 'the pad alone is no step');
  assert.deepEqual(steps[0].screen, [{ p: ['currentCourt'], v: 'B' }]);
  assert.equal(steps[1].remote, true); assert.equal(steps[1].rev, 4); assert.equal(steps[1].updatedAt, '2026-03-01T00:01:00.000Z');
});

test('nothing is recorded without staff or a saved tournament; another tournament starts another recording', async () => {
  const { s, r, rows, sessions, who } = device();
  who.staff = false; s.dispatch(deviceSlice.actions.courtChosen('B')); await r.flush();
  who.staff = true; who.tournamentId = null; s.dispatch(deviceSlice.actions.courtChosen('A')); await r.flush();
  assert.equal(rows.length, 0);
  who.tournamentId = 't1'; s.dispatch(deviceSlice.actions.courtChosen('B')); await r.flush();
  who.tournamentId = 't2'; s.dispatch(deviceSlice.actions.courtChosen('A')); await r.flush();
  assert.deepEqual([...new Set(sessions.map(x => x.tournamentId))], ['t1', 't2']);
  assert.equal(rows.filter(x => x.k === 'start').length, 2);
  assert.equal(new Set(sessions.map(x => x.id)).size, 2);
});

test('sync news is kept with its time; requests on their way are not', async () => {
  const { r, rows } = device();
  r.sync({ stage: 'Sending cloud request' });
  r.sync({ stage: 'Save completed', serverRevision: 5, lastSuccessAt: '2026-03-01T18:00:00.000Z' });
  r.sync({ stage: 'offline' });
  await r.flush();
  assert.deepEqual(rows.filter(x => x.k === 'sync').map(x => [x.stage, x.serverRevision]), [['Save completed', 5], ['offline', undefined]]);
});

test('a full or failing disk stops the recording and nothing else', async () => {
  const full = device({ limit: 10 });
  full.s.dispatch(deviceSlice.actions.courtChosen('B')); await full.r.flush();
  assert.equal(full.r.stopped(), 'full'); assert.equal(full.rows.length, 0);
  let bad = true;
  const failing = device({ fail: () => bad });
  failing.s.dispatch(deviceSlice.actions.courtChosen('B')); await failing.r.flush();
  assert.equal(failing.r.stopped(), 'failed');
  bad = false;
  failing.s.dispatch(deviceSlice.actions.courtChosen('A')); await failing.r.flush();
  assert.equal(failing.rows.length, 0, 'a recording with a hole is not continued');
  assert.equal(failing.s.getState().device.currentCourt, 'A');
});

const load = matches => tournamentLoaded({ writes: [{ path: ['tournament', 'allMatches'], value: matches }] });

test('switching tournaments: news during the load does not stop the recording, and the start copy is the new tournament', async () => {
  const { s, r, rows, who } = device();
  s.dispatch(load({ Old: [{ white: 'Old W', red: 'Old R' }] }));
  who.tournamentId = 't2';
  s.hold(() => { r.sync({ stage: 'Team division assignment repaired on load' }); s.dispatch(load({ New: [{ white: 'W', red: 'R' }] })); });
  s.dispatch(deviceSlice.actions.courtChosen('B'));
  await r.flush();
  assert.equal(r.stopped(), '');
  const start = rows.filter(x => x.k === 'start').at(-1);
  assert.deepEqual(start.tournament.allMatches, { New: [{ white: 'W', red: 'R' }] });
  assert.deepEqual(rows.at(-1).screen, [{ p: ['currentCourt'], v: 'B' }]);
});

test('logging out ends a recording; the next login starts one from the tournament as it is then', async () => {
  const { s, r, rows, who } = device();
  s.dispatch(deviceSlice.actions.courtChosen('B'));
  who.staff = false; s.dispatch(load({ Open: [{ white: 'W', red: 'R' }] }));
  who.staff = true; s.dispatch(deviceSlice.actions.courtChosen('A'));
  await r.flush();
  const starts = rows.filter(x => x.k === 'start');
  assert.equal(starts.length, 2);
  assert.deepEqual(starts[1].tournament.allMatches, { Open: [{ white: 'W', red: 'R' }] });
  assert.equal(rows.at(-1).screen[0].v, 'A');
});

test('a remote update has the revision it brought, which the app sets right after applying it', async () => {
  const { s, r, rows, who } = device();
  who.remote = true;
  s.dispatch(load({ Open: [{ white: 'W', red: 'R' }] }));
  who.revision = 8; who.updatedAt = '2026-03-01T00:08:00.000Z'; who.remote = false;
  await r.flush();
  assert.equal(rows[0].k, 'start'); assert.equal(rows[0].rev, 3, 'the copy from before the update keeps its own revision');
  assert.equal(rows.at(-1).remote, true); assert.equal(rows.at(-1).rev, 8); assert.equal(rows.at(-1).updatedAt, '2026-03-01T00:08:00.000Z');
});

test('what a user did outside the store (Undo regenerate, Restore) is a step of their own', async () => {
  const { s, r, rows, sessions } = device();
  s.dispatch(deviceSlice.actions.courtChosen('B'));
  r.user('Undo regenerate');
  await r.flush();
  assert.equal(rows.at(-1).label, 'Undo regenerate'); assert.equal(rows.at(-1).k, 'step'); assert.equal(rows.at(-1).remote, undefined);
  assert.equal(sessions.at(-1).steps, 2);
});
