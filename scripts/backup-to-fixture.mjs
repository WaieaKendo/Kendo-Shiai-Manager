#!/usr/bin/env node
// Turn a tournament record into an anonymized e2e replay fixture (issue #182).
//
//   npm run fixture -- <record> --out tests/fixtures/replay/<name>.json [--name <label>]
//
// <record> is one <id>.json from `npm run backup` (in git-ignored backups/), or a .ksm file
// (Setup -> Download Tournament File). The fixture holds the draw, every match's real outcome in play
// order per court, and the expected results; names, dojos and teams become stable aliases
// (same person -> same alias everywhere), so it can be committed. See docs/TESTING.md,
// "Adding a real-event replay fixture". The raw record stays in backups/; nothing here is sent anywhere.
//
//   --keep-names   skip anonymizing (only to look at a fixture; refuses to write outside backups/ and .tmp/)
import fs from 'node:fs';
import path from 'node:path';
import { buildFixture } from './replay-fixture.mjs';

const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const keepNames = args.includes('--keep-names') && !!args.splice(args.indexOf('--keep-names'), 1);
const out = flag('--out');
const label = flag('--name');
const input = args.find(a => !a.startsWith('-'));
if (!input || !out) {
  console.error('usage: npm run fixture -- <record.json | file.ksm> --out tests/fixtures/replay/<name>.json [--name <label>] [--keep-names]');
  process.exit(1);
}
const outPath = path.resolve(out);
const safeForRaw = ['backups', '.tmp'].some(dir => outPath.split(path.sep).includes(dir));
if (keepNames && !safeForRaw) { console.error('--keep-names: refusing to write names outside backups/ or .tmp/'); process.exit(1); }

let record;
try { record = JSON.parse(fs.readFileSync(input, 'utf8')); } catch (error) { console.error(`cannot read ${input}: ${error.message}`); process.exit(1); }
let fixture;
try { fixture = buildFixture(record, { name: label || path.basename(out, '.json'), anonymize: !keepNames }); } catch (error) { console.error(error.message); process.exit(1); }
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(fixture, null, 1) + '\n');
const count = c => fixture.plays[c].length;
console.log(`wrote ${out}: ${count('A') + count('B')} played matches (Court A ${count('A')}, Court B ${count('B')}), ${Object.keys(fixture.payload.state.allMatches).length} divisions${keepNames ? ' (NOT anonymized)' : ''}`);
console.log('expected.placements is empty: run `.venv/bin/python tests/e2e-replay-fixture-test.py --record <fixture>` and check them against the real event.');
