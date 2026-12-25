import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOURNAMENT_NAME, DIVISION_PROGRESS_LABEL, EMPTY_OVERVIEW, NO_MATCH_TEXT, OVERALL_PROGRESS_LABEL, OVERVIEW_KICKER,
  overviewCourtView, overviewView,
} from '../../app/react/features/overview/overview-model.ts';

const court = (over = {}) => ({
  court: 'A', division: 'Open', round: 'Pool A', completed: 1, total: 6, remaining: 5, variable: false,
  current: { white: 'P 1', red: 'P 2' }, onDeck: { white: 'P 3', red: '—' }, following: null, ...over,
});

test('legacy texts: the static markup and the templates', () => {
  assert.equal(OVERVIEW_KICKER, 'Tournament Overview');
  assert.equal(OVERALL_PROGRESS_LABEL, 'Overall Progress');
  assert.equal(DIVISION_PROGRESS_LABEL, 'Division Progress');
  assert.equal(DEFAULT_TOURNAMENT_NAME, 'Kendo Tournament');
  assert.equal(NO_MATCH_TEXT, 'No match scheduled');
});

test('nothing published yet: the static markup (no bar width, no court cards)', () => {
  assert.deepEqual(overviewView(EMPTY_OVERVIEW),
    { tournamentName: 'Kendo Tournament', count: '0 / 0 Matches', remaining: '0 Remaining', barWidth: null, courts: [], bracketProblems: [] });
});

test('overviewView: fixed totals, the bar rounded to a whole percent', () => {
  const view = overviewView({ kind: 'overview', tournamentName: 'Aiea <Taikai>', overall: { completed: 1, total: 6, remaining: 5, variable: false }, courts: [] });
  assert.deepEqual(view, { tournamentName: 'Aiea <Taikai>', count: '1 / 6 Matches', remaining: '5 Remaining', barWidth: '17%', courts: [], bracketProblems: [] });
});

test('overviewView: no matches at all is 0 / 0 with a 0% bar', () => {
  const view = overviewView({ kind: 'overview', tournamentName: 'T', overall: { completed: 0, total: 0, remaining: 0, variable: false }, courts: [] });
  assert.equal(view.count, '0 / 0 Matches');
  assert.equal(view.barWidth, '0%');
});

test('overviewView: a kachinuki division makes the overall line variable (its known bouts in the total, F15)', () => {
  // tournamentSummary(): 3 fixed-format matches + 18 kachinuki bouts known so far, 18 completed.
  const view = overviewView({ kind: 'overview', tournamentName: 'T', overall: { completed: 18, total: 21, remaining: 3, variable: true }, courts: [] });
  assert.equal(view.count, '18 / 21 Matches so far');
  assert.equal(view.remaining, 'Kachinuki totals vary by result');
  // The bar follows completed / total and so stays within 100% (it went to 600% before F15).
  assert.equal(view.barWidth, '86%');
});

test('overviewCourtView: a fixed-format court card with its bar as the template printed it', () => {
  assert.deepEqual(overviewCourtView(court()), {
    title: 'Court A', court: 'A', division: 'Open', round: 'Pool A', progress: '1 / 6 Matches', remaining: '5 Remaining', barStyle: 'width:17%',
    rows: [
      { label: 'Current', match: { white: 'P 1', red: 'P 2' } },
      { label: 'On Deck', match: { white: 'P 3', red: '—' } },
      { label: 'Following', match: null },
    ],
  });
});

test('overviewCourtView: no active division (0 / 0, a 0% bar)', () => {
  const view = overviewCourtView(court({ court: 'B', division: 'No active division', round: '', completed: 0, total: 0, remaining: 0, current: null, onDeck: null }));
  assert.equal(view.title, 'Court B');
  assert.equal(view.progress, '0 / 0 Matches');
  assert.equal(view.remaining, '0 Remaining');
  assert.equal(view.barStyle, 'width:0%');
  assert.deepEqual(view.rows.map(r => r.match), [null, null, null]);
});

test('overviewCourtView: a kachinuki court has no bar and no fixed total', () => {
  const view = overviewCourtView(court({ completed: 4, total: null, remaining: null, variable: true }));
  assert.equal(view.progress, '4 Matches Completed');
  assert.equal(view.remaining, 'Total varies by wins and ties');
  assert.equal(view.barStyle, null);
  assert.equal(overviewCourtView(court({ completed: 1, total: null, remaining: null, variable: true })).progress, '1 Match Completed');
});

test('overviewView: the courts in the published order', () => {
  const view = overviewView({ kind: 'overview', tournamentName: 'T', overall: { completed: 0, total: 0, remaining: 0, variable: false }, courts: [court(), court({ court: 'B' })] });
  assert.deepEqual(view.courts.map(c => c.title), ['Court A', 'Court B']);
});

test('#193: a live match replaces the Current row; an idle or finished court keeps it (it carries on, #209)', () => {
  const individual = { court: 'A', kind: 'individual', meta: { division: 'Open', line: 'Pool A' }, white: { name: 'P 1', dojo: '' }, red: { name: 'P 2', dojo: '' }, points: { W: [], R: [] }, next: null };
  const live = overviewCourtView(court({ live: individual, href: '/t/t1/court/a' }));
  assert.deepEqual(live.rows.map(r => r.label), ['On Deck', 'Following']);
  assert.equal(live.live.testId, 'live-court-A');
  assert.equal(live.href, '/t/t1/court/a');
  const idle = overviewCourtView(court({ live: { court: 'A', kind: 'idle' } }));
  assert.deepEqual(idle.rows.map(r => r.label), ['Current', 'On Deck', 'Following']);
  assert.equal(overviewCourtView(court()).live, undefined);
});

test('#215: the view carries the staff-only bracket problems', () => {
  const view = overviewView({ kind: 'overview', tournamentName: 'T', overall: { completed: 0, total: 0, remaining: 0, variable: false }, courts: [], bracketProblems: ['Open: Final is finished but its red side is empty.'] });
  assert.deepEqual(view.bracketProblems, ['Open: Final is finished but its red side is empty.']);
});

// ---- #13 PR 2: moving matches to the other court (names: tests/ksm_move.py) ------------------------------

const move = {
  to: [{ court: 'B', name: 'Court B' }],
  next: { division: 'open', divisionName: 'Open', key: 'elim:QF2', white: 'P 3', red: 'P 4' },
  rest: [{ division: 'open', divisionName: 'Open', keys: ['elim:QF2', 'elim:SF1'], count: 2 }, { division: 'kids', divisionName: 'Kids', keys: ['pool:A:1-2'], count: 1 }],
  movedHere: [{ division: 'kids', key: 'pool:A:1-3', white: 'K 1', red: 'K 3', back: 'B' }],
};

test('#13: a court card for staff carries the move button and panel texts', () => {
  const view = overviewCourtView(court({ move })).move;
  assert.equal(view.label, 'Move to Court B');
  assert.deepEqual(view.to, move.to);
  const three = overviewCourtView(court({ move: { ...move, to: [...move.to, { court: 'C', name: 'Main Hall' }] } })).move;
  assert.equal(three.label, 'Move to another court', 'with three courts staff pick which one (#119)');
  assert.deepEqual(view.next, move.next);
  assert.deepEqual(view.rest.map(r => r.label), ['Rest of Open (2 matches)', 'Rest of Kids (1 match)']);
  assert.deepEqual(view.rest.map(r => [r.division, r.keys]), move.rest.map(r => [r.division, r.keys]));
  assert.deepEqual(view.movedHere, move.movedHere);
});

test('#13: without move data (a spectator) the card has no control', () => {
  assert.equal(overviewCourtView(court()).move, undefined);
});
