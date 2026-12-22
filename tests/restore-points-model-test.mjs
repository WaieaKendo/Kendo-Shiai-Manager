// #261 part 2: the pure model behind the Director Danger zone's "Restore points" list
// (app/engine/restore-points.ts). The list shows GET /api/tournaments/<id>/checkpoints; a restore is
// POST /restore-point with { revision, restorePointId, checkpoint: true } (without the flag the server
// treats it as #129's Undo regenerate, which must keep working: tests/undo-regenerate-test.py).
// - restorePointLabel(point): the plain label of a point;
// - restorePointMatches(n): its finished-match count;
// - restorePointTime(takenAt, now): its time; the date too unless it was made today;
// - restorePointRequestBody(revision, point): the POST body (always checkpoint: true);
// - restorePointOutcome(status, body): what the app does with the answer.
// Run it with `node --experimental-strip-types tests/restore-points-model-test.mjs` (tests/run-all.mjs does).
import assert from 'node:assert/strict';

let model = {};
try { model = await import('../app/engine/restore-points.ts'); } catch (err) { console.log(`FAIL app/engine/restore-points.ts does not load: ${err.message}`); }
const { restorePointLabel, restorePointMatches, restorePointTime, restorePointRequestBody, restorePointOutcome } = model;

let passed = 0;
function test(name, fn) {
  try { fn(); console.log(`PASS ${name}`); passed++; }
  catch (err) { console.log(`FAIL ${name}\n     ${err.stack?.split('\n').slice(0, 3).join('\n     ')}`); process.exitCode = 1; }
}

test('each kind has a plain label', () => {
  assert.equal(restorePointLabel({ kind: 'before-generate' }), 'Before Generate');
  assert.equal(restorePointLabel({ kind: 'before-generate', regenerate: true, expiresAt: '2026-12-23T10:00:00.000Z' }), 'Before Generate');
  assert.equal(restorePointLabel({ kind: 'division-start', division: 'Open' }), 'Open started');
  assert.equal(restorePointLabel({ kind: 'division-finish', division: 'Kids 9-12' }), 'Kids 9-12 finished');
  assert.equal(restorePointLabel({ kind: 'before-restore' }), 'Before a restore');
});

test('an unknown kind still gets a label (a newer server)', () => {
  const label = restorePointLabel({ kind: 'something-new' });
  assert.equal(typeof label, 'string');
  assert.ok(label.length > 0);
});

test('the finished-match count reads as words', () => {
  assert.equal(restorePointMatches(0), '0 finished matches');
  assert.equal(restorePointMatches(1), '1 finished match');
  assert.equal(restorePointMatches(7), '7 finished matches');
  assert.equal(restorePointMatches(undefined), '0 finished matches');
});

test('the time names the date unless the point was made today', () => {
  // Local times, so the test does not depend on the machine's time zone. Some ICU versions put a narrow space before PM.
  const now = new Date(2026, 11, 22, 21, 0), at = (...d) => restorePointTime(new Date(...d).toISOString(), now, 'en-US').replace(/\s/g, ' ');
  assert.equal(at(2026, 11, 22, 15, 5), '3:05 PM');
  assert.equal(at(2026, 11, 21, 15, 5), 'Mon, Dec 21, 3:05 PM');
  // The same weekday two weeks earlier is told apart; another year is named.
  assert.equal(at(2026, 11, 7, 15, 5), 'Mon, Dec 7, 3:05 PM');
  assert.equal(at(2025, 11, 22, 15, 5), 'Mon, Dec 22, 2025, 3:05 PM');
  assert.equal(restorePointTime(undefined, now), 'Unknown time');
});

test('the restore request names the point and always sends checkpoint: true', () => {
  assert.deepEqual(restorePointRequestBody(12, { id: 'abc', kind: 'division-finish', division: 'Open' }), { revision: 12, restorePointId: 'abc', checkpoint: true });
  // #129's live regenerate point listed here is restored by id too, with the flag.
  assert.deepEqual(restorePointRequestBody('3', { id: 'r1', kind: 'before-generate', regenerate: true }), { revision: 3, restorePointId: 'r1', checkpoint: true });
  assert.deepEqual(restorePointRequestBody(undefined, { id: 7 }), { revision: 0, restorePointId: '7', checkpoint: true });
});

test('the server answers map to what the app does', () => {
  const record = { revision: 9, payload: { state: {} }, restored: { revision: 9 } };
  assert.deepEqual(restorePointOutcome(200, record), { kind: 'restored', record });
  // A stale revision: the current record comes back; the app applies it, reloads the list and says the tournament changed.
  const current = { revision: 10, payload: { state: {} } };
  assert.deepEqual(restorePointOutcome(409, { error: 'Revision conflict', record: current }), { kind: 'changed', record: current });
  assert.deepEqual(restorePointOutcome(404, { code: 'no-restore-point' }), { kind: 'gone' });
  assert.deepEqual(restorePointOutcome(503, { code: 'restore-point-not-written' }), { kind: 'retry' });
  assert.deepEqual(restorePointOutcome(403, { error: 'Write authorization required' }), { kind: 'denied' });
  assert.deepEqual(restorePointOutcome(410, { code: 'tournament-deleted' }), { kind: 'deleted' });
  // Another 410 (a point past its 24 hours) is not a deleted tournament.
  assert.equal(restorePointOutcome(410, { code: 'restore-point-expired', error: 'expired' }).kind, 'failed');
  assert.equal(restorePointOutcome(410, null).kind, 'failed');
  assert.equal(restorePointOutcome(500, { error: 'boom' }).kind, 'failed');
  assert.equal(restorePointOutcome(500, null).kind, 'failed');
  // A 200 without a payload is not a restore.
  assert.equal(restorePointOutcome(200, {}).kind, 'failed');
});

if (!process.exitCode) console.log(`PASS restore points model (${passed} tests)`);
