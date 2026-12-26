#!/usr/bin/env node
// Turn the court devices' recordings of one tournament day into one recorded day to play again (issue #184).
//
//   npm run recorded-day -- <recording.json>... --out tests/fixtures/recorded-days/<name>.json [--name <label>]
//
// <recording.json>: Setup, Advanced, Download Recording, one file from every device that scored or directed. Names, dojos
// and teams become stable aliases, so the day can be committed. Then: .venv/bin/python tests/e2e-replay-recorded-day-test.py <file>.
// See docs/TESTING.md. The raw recordings hold real names: keep them in backups/ (git-ignored). Nothing here is sent anywhere.
//
//   --keep-names   skip anonymizing (refuses to write outside backups/ and .tmp/)
import fs from 'node:fs';
import path from 'node:path';
import { mergeRecordings } from './merge-recordings.ts';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const keepNames = args.includes('--keep-names') && !!args.splice(args.indexOf('--keep-names'), 1);
const out = flag('--out'), label = flag('--name'), inputs = args.filter(a => !a.startsWith('-'));
const stop = (message: string): never => { console.error(message); process.exit(1); };
if (!inputs.length || !out) stop('usage: npm run recorded-day -- <recording.json>... --out tests/fixtures/recorded-days/<name>.json [--name <label>] [--keep-names]');
const outPath = path.resolve(out!);
if (keepNames && !['backups', '.tmp'].some(dir => outPath.split(path.sep).includes(dir))) stop('--keep-names: refusing to write names outside backups/ or .tmp/');
try {
  const day = mergeRecordings(inputs.map(file => JSON.parse(fs.readFileSync(file, 'utf8'))), { name: label || path.basename(out!, '.json'), anonymize: !keepNames });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(day, null, 1) + '\n');
  console.log(`wrote ${out}: ${day.ops.length} actions of ${day.devices.length} device(s)${keepNames ? ' (NOT anonymized: do not commit)' : ''}`);
  if (day.undecided) console.log(`${day.undecided} action(s) whose order the saves and the clocks do not agree on: placed by the clock.`);
} catch (error) { stop((error as Error).message); }
