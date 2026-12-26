import test from 'node:test';
import assert from 'node:assert/strict';
import { ksmOverviewInputData, ksmOverviewMatch, startOverviewInput } from '../../app/react/features/overview/publish.ts';
import { fakeSettingsStore } from './settings-store-fake.mjs';

// A fake `window` with the legacy functions publish.ts reads through shared/legacy.ts.
const order = { divisions: [{ division: 'Women', name: 'Women', ready: true }], own: true };
function fakeWindow({ courts = {}, summary, name, tournamentId, problems = [], staff = false, moves = {}, state = {} } = {}) {
  const listeners = new Map();
  const win = {
    ksmText: s => String(s || ''),
    // #13: who may move matches, and each court's move options (ksmMoveOptions(), director-progress.ts).
    canCloudWrite: () => staff,
    ksmMoveOptions: c => moves[c],
    ksmCourtOrderOptions: c => (c === 'A' ? order : undefined),
    // #215: the bracket problems for staff ([] for a read-only session).
    staffBracketProblems: () => problems,
    ksmDivisionName: id => (id === 'open' ? 'Open Division' : id),
    tournamentSummary: () => summary ?? { completed: 0, total: 0, remaining: 0, variable: false },
    courtSummaryFor: c => courts[c] ?? { court: c, division: null, round: '', completed: 0, total: 0, remaining: 0, variable: false, current: null, onDeck: null, following: null },
    // #193: the live score of each court's current match (Live Scores' court data) and the court page's address.
    ksmLegacyState: () => state,
    courtCurrentMatch: () => null,
    ksmBetweenMatches: () => ({ reason: null, upNext: null }),
    ksmLegacyCloudSession: () => ({ tournamentId: tournamentId ?? null }),
    ksmLinkUrl: ({ id, court }) => `/t/${id}/court/${court.toLowerCase()}`,
    addEventListener: (type, fn) => { listeners.set(type, fn); },
    dispatch: type => listeners.get(type)?.(),
  };
  // The Setup name (the store's tournament.settings.tName); `win.tName.value` stands for the field.
  if (name !== undefined) win.tName = { value: name };
  win.KSMStore = fakeSettingsStore(key => (key === 'tName' ? win.tName?.value : undefined));
  globalThis.window = win;
  return win;
}

test('empty tournament: default name, zero progress, two courts without a division or matches', () => {
  fakeWindow();
  assert.deepEqual(ksmOverviewInputData(), {
    kind: 'overview', tournamentName: 'Kendo Tournament',
    overall: { completed: 0, total: 0, remaining: 0, variable: false },
    courts: ['A', 'B'].map(court => ({
      court, division: 'No active division', round: '', completed: 0, total: 0, remaining: 0, variable: false,
      current: null, onDeck: null, following: null, live: { court, kind: 'idle' },
    })),
  });
});

test('#193: each court carries its live score and, once the tournament has an ID, its page address', () => {
  fakeWindow({ tournamentId: 't1' });
  const [a, b] = ksmOverviewInputData().courts;
  assert.deepEqual(a.live, { court: 'A', kind: 'idle' });
  assert.equal(a.href, '/t/t1/court/a');
  assert.equal(b.href, '/t/t1/court/b');
});

test('a court with no active division reads "No active division"; the other shows its division', () => {
  fakeWindow({
    name: 'Aiea <Taikai>',
    courts: { B: { court: 'B', division: 'open', round: 'Pool A', completed: 1, total: 6, remaining: 5, variable: false, current: { white: 'P 1', red: 'P 2' }, onDeck: null, following: null } },
  });
  const input = ksmOverviewInputData();
  assert.equal(input.tournamentName, 'Aiea <Taikai>');
  assert.equal(input.courts[0].division, 'No active division');
  assert.equal(input.courts[1].division, 'Open Division');
  assert.equal(input.courts[1].round, 'Pool A');
  assert.deepEqual(input.courts[1].current, { white: 'P 1', red: 'P 2' });
});

test('current / onDeck / following: missing names are "—", no match is null', () => {
  fakeWindow({
    summary: { completed: 2, total: 9, remaining: 7, variable: true },
    courts: { A: { court: 'A', division: 'open', round: '', completed: 2, total: null, remaining: null, variable: true,
      current: { white: '', red: 'R' }, onDeck: { white: 'W', red: '' }, following: null } },
  });
  const input = ksmOverviewInputData();
  assert.deepEqual(input.overall, { completed: 2, total: 9, remaining: 7, variable: true });
  const a = input.courts[0];
  assert.deepEqual(a.current, { white: '—', red: 'R' });
  assert.deepEqual(a.onDeck, { white: 'W', red: '—' });
  assert.equal(a.following, null);
  assert.deepEqual([a.total, a.remaining, a.variable], [null, null, true]);
  assert.equal(ksmOverviewMatch(null), null);
});

test('a missing legacy function is a clear error', () => {
  globalThis.window = {};
  assert.throws(() => ksmOverviewInputData(), /tournamentSummary\(\) is not defined/);
});

test('startOverviewInput: computes on each ksm:overview event, and on start only after an earlier signal', () => {
  let win = fakeWindow();
  startOverviewInput();
  assert.equal(win.ksmOverviewInput, undefined, 'no signal yet: nothing computed');
  win.dispatch('ksm:overview');
  assert.equal(win.ksmOverviewInput.kind, 'overview');

  win = fakeWindow();
  win.ksmOverviewRequested = true;
  startOverviewInput();
  assert.equal(win.ksmOverviewInput.kind, 'overview', 'a signal before the module ran: computed on start');
});

test('#215: staff bracket problems reach the input as plain lines; none leaves the key out', () => {
  fakeWindow({ problems: [{ division: 'Open', nodeId: 'F', text: 'Open: Final is finished but its red side is empty.' }] });
  assert.deepEqual(ksmOverviewInputData().bracketProblems, ['Open: Final is finished but its red side is empty.']);
  fakeWindow();
  assert.equal('bracketProblems' in ksmOverviewInputData(), false);
});

test('#13: only a session that can write gets the move options', () => {
  const moves = { A: { to: [{ court: 'B', name: 'Court B' }], next: null, rest: [], movedHere: [] }, B: { to: [{ court: 'A', name: 'Court A' }], next: null, rest: [], movedHere: [] } };
  fakeWindow({ moves });
  assert.ok(ksmOverviewInputData().courts.every(c => !('move' in c) && !('order' in c)), 'a spectator');
  fakeWindow({ moves, staff: true });
  assert.deepEqual(ksmOverviewInputData().courts.map(c => c.move), [moves.A, moves.B]);
  // The coming divisions too.
  assert.deepEqual(ksmOverviewInputData().courts.map(c => c.order), [order, undefined]);
});

test('a pending bracket place reads "Winner of <division>"; any other missing name stays a dash', () => {
  // #13 PR 3.
  const state = {
    singleElimComps: { gc: [{ name: '', dojo: '', winnerOf: 'Masters' }, { name: 'Bo', dojo: '' }] },
    singleElimNodes: { gc: [{ id: 'F', left: { team: 1 }, right: { team: 2 } }] },
  };
  const final = { division: 'gc', singleElim: true, elimNodeId: 'F', red: '', white: 'Bo' };
  fakeWindow({ state });
  assert.deepEqual(ksmOverviewMatch(final), { white: 'Bo', red: 'Winner of Masters' });
  assert.deepEqual(ksmOverviewMatch({ ...final, white: '', elimNodeId: 'other' }), { white: '—', red: '—' });
});
