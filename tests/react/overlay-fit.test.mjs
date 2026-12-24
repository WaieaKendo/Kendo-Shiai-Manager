// Fitting the stream overlay's text (#41): shrink, then two lines, then drop whole words.
// The fake measure makes a character half the size wide. The page allows 2% slack; sizes that
// depend on how it is applied are asserted as a range.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitText } from '../../app/react/features/overlay/fit-text.ts';

const measure = (text, size) => 0.5 * size * text.length;
const NAME = { width: 640, max: 48, min: 34, twoLine: { max: 34, min: 28 } };
const DOJO = { width: 640, max: 26, min: 20 };
const NINE = [...'abcdefghijkl'].map(c => c.repeat(9));
const fits = (r, rule) => r.lines.every(line => measure(line, r.size) <= rule.width * 1.02);
const between = (r, low, high) => assert.ok(Number.isInteger(r.size) && r.size >= low && r.size <= high, `size ${r.size}, expected ${low}..${high}`);

test('a short name keeps the base size', () => {
  assert.deepEqual(fitText('Aoki Ken', NAME, measure), { size: 48, lines: ['Aoki Ken'] });
});

test('a longer name shrinks on one line', () => {
  const name = 'Bartholomew Kawamoto-Fujiwara J';
  const r = fitText(name, NAME, measure);
  assert.deepEqual(r.lines, [name]);
  between(r, 40, 42);
  assert.ok(fits(r, NAME));
});

test('too long for one line: two balanced lines, broken at a space', () => {
  assert.deepEqual(fitText('Christopher Alexander Maximilian Nakamura Yamamoto', NAME, measure),
    { size: 34, lines: ['Christopher Alexander', 'Maximilian Nakamura Yamamoto'] });
});

test('two lines shrink down to their minimum', () => {
  const r = fitText(NINE.slice(0, 8).join(' '), NAME, measure);
  assert.deepEqual(r.lines, [NINE.slice(0, 4).join(' '), NINE.slice(4, 8).join(' ')]);
  between(r, 32, 33);
});

test('two lines may break after a hyphen', () => {
  assert.deepEqual(fitText('Montgomery-Featherstonehaugh-Worthington-Smythe', NAME, measure),
    { size: 34, lines: ['Montgomery-Featherstonehaugh-', 'Worthington-Smythe'] });
});

test('still too long: whole trailing words are dropped and " …" added', () => {
  assert.deepEqual(fitText(NINE.join(' '), NAME, measure),
    { size: 28, lines: [NINE.slice(0, 4).join(' '), `${NINE.slice(4, 8).join(' ')} …`] });
});

test('one word too long for a line is broken over the two lines', () => {
  const word = 'x'.repeat(60);
  const r = fitText(word, NAME, measure);
  assert.equal(r.size, 28);
  assert.equal(r.lines.length, 2);
  assert.equal(r.lines.join(''), word);
  assert.ok(fits(r, NAME));
});

test('one word too long, one line allowed: it shrinks further until it fits', () => {
  const rule = { width: 400, max: 28, min: 22 };
  const word = 'y'.repeat(50);
  const r = fitText(word, rule, measure);
  assert.deepEqual(r.lines, [word]);
  assert.ok(r.size < rule.min && fits(r, rule), `size ${r.size}`);
});

test('empty text is one empty line', () => {
  assert.deepEqual(fitText('', NAME, measure).lines, ['']);
});

test('a one-line rule never wraps: it shrinks, then drops words', () => {
  const short = NINE.slice(0, 5).join(' ');
  const shrunk = fitText(short, DOJO, measure);
  assert.deepEqual(shrunk.lines, [short]);
  between(shrunk, 25, 26);
  assert.deepEqual(fitText(NINE.join(' '), DOJO, measure), { size: 20, lines: [`${NINE.slice(0, 6).join(' ')} …`] });
});
