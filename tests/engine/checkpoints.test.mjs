// #261: which saves are a stage of the tournament worth an automatic restore point
// (app/engine/checkpoints.ts stageChanges(before, after, { regenerate })). The tournament Durable
// Object calls it on every save with the stored payload and the incoming one; the points themselves
// are tests/checkpoints-worker-test.mjs.
//   before-generate         the draw is made (generated false -> true), or a regenerate (the save is
//                           marked restorePoint: 'regenerate'): the point keeps the record before it;
//   division-start  <div>   a division's first match is marked done (keeps the record after it);
//   division-finish <div>   a division becomes complete, as the app's divisionComplete(): its
//                           championship Final is done, or every match of a team division is.
// Saves that are none of these (a name change, a score in progress, another finished match, the
// same save sent again) are no stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stageChanges } from '../../app/engine/checkpoints.ts';

const labels = stages => stages.map(s => (s.division ? `${s.kind}:${s.division}` : s.kind));
const pool = (division, i, done) => ({ division, pool: 'A', type: 'individual', white: `W${i}`, red: `R${i}`, wp: done ? ['M'] : [], rp: [], done });
const final = (division, done) => ({ division, type: 'individual', championship: true, position: 'Final', white: 'W0', red: 'W1', wp: done ? ['M'] : [], rp: [], done });
// divisions: { Open: { done: 0..3, final: bool } }
function payload({ generated = true, name = 'Taikai', divisions = { Open: {} }, divisionTypes = {} } = {}) {
  const allMatches = {};
  if (generated) for (const [d, { done = 0, final: f = false }] of Object.entries(divisions)) allMatches[d] = [0, 1, 2].map(i => pool(d, i, i < done)).concat(final(d, f));
  return { setup: { tName: name }, state: { generated, allMatches, divisionTypes } };
}
const team = (done, total = 3) => ({ division: 'Teams', type: 'teamPosition', teamPair: 'a', white: 'A', red: 'B', wp: done ? ['M'] : [], rp: [], done, total });
const teamPayload = doneCount => ({ setup: { tName: 'Teams' }, state: { generated: true, divisionTypes: { Teams: '5-Person Team' }, allMatches: { Teams: [0, 1, 2].map(i => team(i < doneCount)) } } });

test('Generate: the draw made for the first time is before-generate', () => {
  assert.deepEqual(labels(stageChanges(payload({ generated: false }), payload())), ['before-generate']);
  // A new tournament saved already generated (an import) has no earlier record to keep.
  assert.deepEqual(labels(stageChanges(null, payload())), []);
});

test('a regenerate (a marked save) is before-generate; an unmarked save of a generated draw is not', () => {
  const played = payload({ divisions: { Open: { done: 2 } } });
  assert.deepEqual(labels(stageChanges(played, payload(), { regenerate: true })), ['before-generate']);
  assert.deepEqual(labels(stageChanges(played, payload({ divisions: { Open: { done: 2 } }, name: 'Renamed' }))), []);
});

test("a division's first finished match is division-start, once", () => {
  const two = { Open: { done: 0 }, Kids: { done: 0 } };
  assert.deepEqual(labels(stageChanges(payload({ divisions: two }), payload({ divisions: { ...two, Kids: { done: 1 } } }))), ['division-start:Kids']);
  // The second and third finished match of a started division are no stage.
  assert.deepEqual(labels(stageChanges(payload({ divisions: { Open: { done: 1 } } }), payload({ divisions: { Open: { done: 2 } } }))), []);
  // After a regenerate cleared the results the division starts again.
  assert.deepEqual(labels(stageChanges(payload({ divisions: { Open: { done: 0 } } }), payload({ divisions: { Open: { done: 1 } } }))), ['division-start:Open']);
});

test('a division whose Final is done is division-finish; a team division when every match is done', () => {
  assert.deepEqual(labels(stageChanges(payload({ divisions: { Open: { done: 3 } } }), payload({ divisions: { Open: { done: 3, final: true } } }))), ['division-finish:Open']);
  // Every pool bout done is not the end of an individual division with a bracket.
  assert.deepEqual(labels(stageChanges(payload({ divisions: { Open: { done: 2 } } }), payload({ divisions: { Open: { done: 3 } } }))), []);
  assert.deepEqual(labels(stageChanges(teamPayload(2), teamPayload(3))), ['division-finish:Teams']);
  // A finished division saved again (a later correction elsewhere) is no new stage.
  const finished = payload({ divisions: { Open: { done: 3, final: true }, Kids: { done: 1 } } });
  assert.deepEqual(labels(stageChanges(finished, payload({ divisions: { Open: { done: 3, final: true }, Kids: { done: 2 } } }))), []);
});

test('no-op saves are no stage: a name change, a score in progress, an empty save', () => {
  const started = payload({ divisions: { Open: { done: 1 } } });
  assert.deepEqual(labels(stageChanges(started, payload({ divisions: { Open: { done: 1 } }, name: 'New name' }))), []);
  const scoring = structuredClone(started);
  scoring.state.allMatches.Open[1].wp = ['K'];  // a point scored, the match not done
  assert.deepEqual(labels(stageChanges(started, scoring)), []);
  assert.deepEqual(labels(stageChanges(payload({ generated: false }), payload({ generated: false, name: 'Still registering' }))), []);
  assert.deepEqual(labels(stageChanges({}, {})), []);
});

test('a retried identical save is no stage (the point was taken by the first one)', () => {
  for (const p of [payload(), payload({ divisions: { Open: { done: 1 } } }), payload({ divisions: { Open: { done: 3, final: true } } }), teamPayload(3)]) {
    assert.deepEqual(labels(stageChanges(p, structuredClone(p))), []);
  }
});

test('one save can be several stages (an offline replay), in division order', () => {
  const before = payload({ divisions: { Open: { done: 0 }, Kids: { done: 3 } } });
  const after = payload({ divisions: { Open: { done: 1 }, Kids: { done: 3, final: true } } });
  assert.deepEqual(labels(stageChanges(before, after)), ['division-start:Open', 'division-finish:Kids']);
});

test('the result is plain data with kind and division only', () => {
  const [stage] = stageChanges(payload({ divisions: { Open: { done: 0 } } }), payload({ divisions: { Open: { done: 1 } } }));
  assert.deepEqual(JSON.parse(JSON.stringify(stage)), { kind: 'division-start', division: 'Open' });
  const [generate] = stageChanges(payload({ generated: false }), payload());
  assert.deepEqual(JSON.parse(JSON.stringify(generate)), { kind: 'before-generate' });
});
