// #84: the map links built from Setup's Location text (app/engine/venue.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapQuery, mapLinks, isApplePlatform, preferredMapLink } from '../../app/engine/venue.ts';

test('empty or blank locations have no map link', () => {
  for (const v of ['', '   ', '\n\t', undefined, null]) {
    assert.equal(mapQuery(v), '');
    assert.equal(mapLinks(v), null);
    assert.equal(preferredMapLink(v, 'Mozilla/5.0 (iPhone)'), null);
  }
});

test('the links carry the address, escaped', () => {
  const links = mapLinks('Halawa District Park, 99-500 Salt Lake Blvd, Honolulu, HI');
  assert.equal(links.google, 'https://www.google.com/maps/search/?api=1&query=Halawa%20District%20Park%2C%2099-500%20Salt%20Lake%20Blvd%2C%20Honolulu%2C%20HI');
  assert.equal(links.apple, 'https://maps.apple.com/?q=Halawa%20District%20Park%2C%2099-500%20Salt%20Lake%20Blvd%2C%20Honolulu%2C%20HI');
});

test('characters that could change the link are escaped, whitespace is collapsed', () => {
  const links = mapLinks('  Hall A & B #2?\n x=1 "gym" <b>é  ');
  assert.equal(mapQuery('  Hall A & B #2?\n x=1  '), 'Hall A & B #2? x=1');
  const q = new URL(links.google).searchParams;
  assert.equal(q.get('query'), 'Hall A & B #2? x=1 "gym" <b>é');
  assert.equal([...new URL(links.google).searchParams.keys()].join(), 'api,query');
  assert.equal(new URL(links.apple).searchParams.get('q'), 'Hall A & B #2? x=1 "gym" <b>é');
  assert.ok(!/[ "<>#]/.test(links.google.slice(links.google.indexOf('query='))));
});

test('an old plain-text location still builds a link as it is', () => {
  assert.equal(new URL(mapLinks('Halawa District Park').google).searchParams.get('query'), 'Halawa District Park');
});

test('Apple Maps on iOS / macOS, Google Maps elsewhere', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
  const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120';
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120';
  assert.ok(preferredMapLink('Dojo', iphone).startsWith('https://maps.apple.com/'));
  assert.ok(preferredMapLink('Dojo', mac).startsWith('https://maps.apple.com/'));
  assert.ok(preferredMapLink('Dojo', '', 'MacIntel').startsWith('https://maps.apple.com/'));
  assert.ok(preferredMapLink('Dojo', android).startsWith('https://www.google.com/maps/'));
  assert.ok(preferredMapLink('Dojo', windows, 'Win32').startsWith('https://www.google.com/maps/'));
  assert.equal(isApplePlatform(undefined), false);
});
