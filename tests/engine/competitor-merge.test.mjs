import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAwardRows, mergeCompetitorRows, mergeExhibitionRows } from '../../app/engine/competitor-merge.ts';

// #287: competitors added or edited on two devices at once are merged row by row.
const row = (name, over = {}) => ({ name, dojo: 'Aiea', division: 'Open', seed: '', status: 'Registered', ...over });
const blank = () => row('', { dojo: '' });
const [A, B, C] = [row('Aya'), row('Ben'), row('Cy')];

// Each copy is its own objects, as three parsed payloads are.
function merge(server, local, base) {
  const conflicts = [];
  const rows = mergeCompetitorRows(structuredClone(server), structuredClone(local), structuredClone(base), 'Registration', conflicts);
  return { rows, conflicts };
}
function expect(server, local, base, rows, conflicts = [], message) {
  const got = merge(server, local, base);
  assert.deepEqual(got.rows, rows, message);
  assert.deepEqual(got.conflicts, conflicts, message);
}
const NOTICE = ['Registration'];

test('different people added on two devices are all kept, once each', () => {
  const [S, L] = [row('Sol'), row('Lee')];
  expect([A, B, S], [A, B, L], [A, B], [A, B, S, L]);
  expect([S], [L], [], [S, L], [], 'onto an empty list');
});

test('the same person added on both devices is one row', () => {
  expect([A, row('Dee')], [A, row('Dee')], [A], [A, row('Dee')]);
  expect([A, row('Dee'), C], [A, row('Dee')], [A], [A, row('Dee'), C], [], 'next to another addition');
  expect([A, blank(), C], [A, blank()], [A], [A, blank(), C], [], 'a blank row whose save landed but whose reply was lost');
});

test('the same person added with details filled in on one side only is one row with both', () => {
  expect([A, row('Dee', { dojo: '', status: 'Checked' })], [A, row('Dee', { seed: '2' })], [A],
    [A, row('Dee', { status: 'Checked', seed: '2' })]);
});

test('the same person added with different seeds is one row: the server seed, with a notice', () => {
  expect([A, row('Dee', { seed: '1' })], [A, row('Dee', { seed: '2' })], [A], [A, row('Dee', { seed: '1' })], NOTICE);
});

test('an addition and an edit on the other device are both kept', () => {
  const edited = row('Ben', { dojo: 'Maui' });
  expect([A, B, row('Sol')], [A, edited], [A, B], [A, edited, row('Sol')]);
  expect([A, edited], [A, B, row('Lee')], [A, B], [A, edited, row('Lee')]);
});

test('edits to different rows are both kept', () => {
  const a = row('Aya', { status: 'NoShow' }), b = row('Ben', { status: 'NoShow' });
  expect([a, B], [A, b], [A, B], [a, b]);
});

test('different fields of one competitor merge without a notice', () => {
  expect([A, row('Ben', { dojo: 'Maui' })], [A, row('Ben', { status: 'Checked' })], [A, B],
    [A, row('Ben', { dojo: 'Maui', status: 'Checked' })]);
});

test('the same field changed differently keeps the server value, with one notice', () => {
  const server = [row('Aya', { dojo: 'Maui' }), row('Ben', { dojo: 'Maui' })];
  const local = [row('Aya', { dojo: 'Kona', seed: '1' }), row('Ben', { dojo: 'Kona' })];
  expect(server, local, [A, B], [row('Aya', { dojo: 'Maui', seed: '1' }), server[1]], NOTICE);
});

test('the order of a row\'s fields is not a change', () => {
  const reordered = { status: 'Registered', seed: '', division: 'Open', dojo: 'Aiea', name: 'Ben' };
  const checked = row('Ben', { status: 'Checked' });
  expect([A, reordered, row('Sol')], [A, checked], [A, B], [A, checked, row('Sol')]);
});

test('a rename and a status change of the same competitor are both applied', () => {
  const renamed = row('Benjamin'), checked = row('Ben', { status: 'Checked' });
  const both = [A, row('Benjamin', { status: 'Checked' }), C];
  expect([A, renamed, C], [A, checked, C], [A, B, C], both);
  expect([A, checked, C], [A, renamed, C], [A, B, C], both);
});

test('two different renames of one competitor keep the server name, with a notice', () => {
  expect([A, row('Benji'), C], [A, row('Benny'), C], [A, B, C], [A, row('Benji'), C], NOTICE);
});

test('two people typed into the same synced blank row are both kept', () => {
  expect([A, row('Sol')], [A, row('Lee')], [A, blank()], [A, row('Sol'), row('Lee')]);
});

test('one of several blank rows filled on each device: each fill stays in its row', () => {
  const base = [A, blank(), blank(), blank()];
  expect([A, row('Sol'), blank(), blank()], [A, blank(), blank(), row('Lee')], base, [A, row('Sol'), blank(), row('Lee')]);
  expect([A, blank(), blank(), blank(), row('Sol')], [A, blank(), row('Lee'), blank()], base,
    [A, blank(), row('Lee'), blank(), row('Sol')]);
});

test('removed on one device, edited on the other: the server version wins, with a notice', () => {
  const edited = row('Ben', { status: 'Checked' });
  expect([A, C], [A, edited, C], [A, B, C], [A, C], NOTICE, 'removed first: it stays removed');
  expect([A, edited, C], [A, C], [A, B, C], [A, edited, C], NOTICE, 'edited first: the edit is kept');
});

test('a removal holds next to an addition on the other device', () => {
  expect([A, C], [A, B, C, row('Lee')], [A, B, C], [A, C, row('Lee')]);
  expect([A, B, C, row('Sol')], [A, C], [A, B, C], [A, C, row('Sol')]);
});

test('Clear or Load Samples on one device keeps what the other device added', () => {
  const samples = [row('Riku', { dojo: 'Maui', division: 'Women', seed: '1', status: 'Checked' }),
    row('Hana', { dojo: 'Kona', division: 'Women', seed: '2', status: 'Checked' })];
  expect([], [A, B, row('Lee')], [A, B], [row('Lee')], [], 'cleared first');
  expect([A, B, row('Sol')], [], [A, B], [row('Sol')], [], 'cleared second');
  expect(samples, [A, B, row('Lee')], [A, B], [...samples, row('Lee')], [], 'samples loaded first');
  expect([A, B, row('Sol')], samples, [A, B], [row('Sol'), ...samples], [], 'samples loaded second');
});

test('removed and added again while the other device edited the competitor: one row, with a notice', () => {
  const checked = row('Ben', { status: 'Checked' }), noShow = row('Ben', { status: 'NoShow' });
  // Ben's row is removed on this device and typed in again at the end, as a new (Registered) row.
  expect([A, noShow, C], [A, C, B], [A, checked, C], [A, noShow, C], NOTICE);
});

test('a competitor replaced here by somebody the other device added too: one row, and the removal holds', () => {
  const dee = row('Dee');
  // Ben -> Dee looks like a rename, but Dee is a new competitor on the other device as well.
  expect([A, B, dee], [A, dee], [A, B], [A, dee]);
  expect([A, dee], [A, B, dee], [A, B], [A, dee]);
  expect([A, dee], [A, dee], [A, B], [A, dee], [], 'the same replacement on both');
  expect([A, dee, C], [A, B, dee], [A, B, C], [A, dee], [], 'a different competitor replaced on each device');
  const checked = row('Ben', { status: 'Checked' });
  expect([A, checked, dee], [A, dee], [A, B], [A, checked, dee], NOTICE, 'the replaced one edited there: a removal against an edit');
});

test('a removal against a rename shows the notice, also when both devices added the same competitor', () => {
  const server = [A, row('Benji'), row('Dee')];
  expect(server, [A, row('Dee')], [A, B], server, NOTICE);
});

test('identical duplicate rows: removing or editing one changes one', () => {
  const y = row('Yuki'), changed = row('Yuki', { status: 'Checked' }), edited = row('Aya', { dojo: 'Maui' });
  expect([A, A, changed], [A, y], [A, A, y], [A, changed], [], 'one removed here');
  expect([A, changed], [A, A, y], [A, A, y], [A, changed], [], 'one removed there');
  expect([A, changed], [A, changed], [A, A, y], [A, changed], [], 'the same removal on both');
  const got = merge([A, A, changed], [A, edited, y], [A, A, y]);
  assert.equal(got.rows.length, 3);
  assert.equal(got.rows.filter(r => r.dojo === 'Maui').length, 1, 'one of the two is edited');
  assert.equal(got.rows.filter(r => r.dojo === 'Aiea' && r.name === 'Aya').length, 1, 'the other is not');
  assert.deepEqual(got.rows[2], changed);
  assert.deepEqual(got.conflicts, []);
});

test('server order first, then this device\'s additions in the order it made them', () => {
  const [s1, s2, l1, l2] = ['Sol', 'Sue', 'Lee', 'Lou'].map(n => row(n));
  expect([A, s1, B, s2], [l1, A, B, l2], [A, B], [A, s1, B, s2, l1, l2]);
});

test('a second conflict merges onto the newer server without losing or repeating anyone', () => {
  const base = [A, B], server = [A, B, row('Sol')], local = [A, B, row('Lee')];
  const first = merge(server, local, base);
  assert.deepEqual(first.rows, [A, B, row('Sol'), row('Lee')]);
  const newer = [...server, row('Sue')];
  expect(newer, first.rows, server, [A, B, row('Sol'), row('Sue'), row('Lee')]);
  expect(first.rows, first.rows, server, first.rows, [], 'the save landed but its reply was lost');
});

test('the three lists passed in are not changed', () => {
  const server = [row('Aya', { dojo: 'Maui' }), row('Sol')], local = [row('Aya', { seed: '1' }), row('Lee')], base = [A, blank()];
  const copies = structuredClone([server, local, base]);
  mergeCompetitorRows(server, local, base, 'Registration', []);
  assert.deepEqual([server, local, base], copies);
});

// #331: exhibitions and awards are merged the same way.
const mergeWith = (fn, server, local, base) => {
  const conflicts = [];
  const rows = fn(structuredClone(server), structuredClone(local), structuredClone(base), 'List', conflicts);
  return { rows, conflicts };
};
const show = (white, red, over = {}) => ({ white, red, division: 'Exhibition Matches', status: 'Registered', ...over });
const award = (what, name, dojo = 'Aiea') => ({ award: what, name, dojo });

test('exhibitions added on two devices are all kept', () => {
  const [a, b, c] = [show('Aya', 'Ben'), show('Cy', 'Dee'), show('Cy', 'Eve')];
  assert.deepEqual(mergeWith(mergeExhibitionRows, [a, b], [a, c], [a]), { rows: [a, b, c], conflicts: [] });
  assert.deepEqual(mergeWith(mergeExhibitionRows, [a, b], [a, b], [a]), { rows: [a, b], conflicts: [] }, 'the same one on both is one row');
  assert.deepEqual(mergeWith(mergeExhibitionRows, [show('Aya', 'Ben')], [show('', ''), show('', 'Red only')], []).rows, [show('Aya', 'Ben'), show('', ''), show('', 'Red only')]);
});

test('an exhibition removed or edited on one device only stays so', () => {
  const [a, b, c] = [show('Aya', 'Ben'), show('Cy', 'Dee'), show('Eve', 'Fay')], red = show('Aya', 'Gil');
  assert.deepEqual(mergeWith(mergeExhibitionRows, [a, b, c], [b], [a, b]), { rows: [b, c], conflicts: [] });
  assert.deepEqual(mergeWith(mergeExhibitionRows, [{ ...a, status: 'Checked' }, b], [red, b], [a, b]), { rows: [{ ...red, status: 'Checked' }, b], conflicts: [] });
  assert.deepEqual(mergeWith(mergeExhibitionRows, [show('Aya', 'Hal')], [red], [a]), { rows: [show('Aya', 'Hal')], conflicts: ['List'] }, 'one Red changed two ways');
});

test('awards added on two devices are all kept, also two for one person', () => {
  const [a, b, c] = [award('Fighting Spirit', 'Aya'), award('Best Technique', 'Aya'), award('Sportsmanship', 'Ben')];
  assert.deepEqual(mergeWith(mergeAwardRows, [a, b], [a, c], [a]), { rows: [a, b, c], conflicts: [] });
  assert.deepEqual(mergeWith(mergeAwardRows, [b, a], [a], [a]), { rows: [b, a], conflicts: [] });
  const open = award('Fighting Spirit', '', '');
  assert.deepEqual(mergeWith(mergeAwardRows, [open, c], [a], [open]), { rows: [a, c], conflicts: [] }, 'the name typed in here, another award there');
});

test('one award given to two different people at once keeps the first with the notice', () => {
  const before = award('Fighting Spirit', 'Aya');
  assert.deepEqual(mergeWith(mergeAwardRows, [award('Fighting Spirit', 'Ben')], [award('Fighting Spirit', 'Cy')], [before]), { rows: [award('Fighting Spirit', 'Ben')], conflicts: ['List'] });
});
