#!/usr/bin/env node
// Checks that a backup folder made by `npm run backup` is usable, and optionally restores ONE
// tournament from it into a LOCAL (or dev) server to prove a restore works.
//
//   npm run backup:verify -- <backup folder>
//   npm run backup:verify -- <backup folder> --restore http://127.0.0.1:8787 [--id <tournament id>]
//
// 1. Check (read-only, offline): manifest.json, library.json and every tournament file parse; each
//    record has `revision` and `payload`, its id matches its file name, and its revision matches the
//    manifest; people.json (if the manifest says it is included) parses and has `users` and
//    `invites`. Prints only counts, never names, emails or hashes.
// 2. Restore (only with --restore): creates a NEW tournament on the target from one record's
//    payload (POST /api/tournaments, the same call the app's Load Tournament File uses), reads it
//    back and compares the payload. The copy gets a new id and a throwaway staff password
//    (KSM_RESTORE_STAFF_PASSWORD to choose it; it is never printed). Where sign-in is on, set
//    KSM_BACKUP_TOKEN to an admin or creator token. The accounts list is NOT restored: there is no
//    import for it (docs/CLOUD_OPERATIONS.md says what is missing).
// The target must be localhost, or a dev site with --allow-remote; production hosts are always refused.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const bool = name => { const i = args.indexOf(name); if (i >= 0) args.splice(i, 1); return i >= 0; };
const restoreTo = flag('--restore')?.replace(/\/+$/, '');
const onlyId = flag('--id');
const allowRemote = bool('--allow-remote');
// --counts-only: the nightly run's log is public, so a problem is counted, never named (ids, file names).
const countsOnly = bool('--counts-only');
const dir = args.find(a => !a.startsWith('-'));
const fail = message => { console.error(message); process.exit(1); };
if (!dir) fail('usage: npm run backup:verify -- <backup folder> [--restore <local or dev base URL> [--id <tournament id>] [--allow-remote]]');

const problems = [];
const bad = message => problems.push(message);
const readJson = (file, label = file) => {
  try { return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); }
  catch (error) { bad(`${label}: ${error.code === 'ENOENT' ? 'missing' : 'does not parse'}`); return null; }
};

const manifest = readJson('manifest.json');
const library = readJson('library.json');
if (library && !Array.isArray(library)) bad('library.json: not a list');
const rows = Array.isArray(manifest?.tournaments) ? manifest.tournaments : [];
if (manifest && !rows.length && manifest.count) bad('manifest.json: no tournaments listed');
if (manifest && manifest.count !== rows.length) bad('manifest.json: count does not match the list');
if (manifest && manifest.failed) bad(`manifest.json: ${manifest.failed} tournament(s) failed to export`);
if (Array.isArray(library) && manifest && library.length !== manifest.count) bad('library.json and manifest.json disagree on the count');

const records = new Map();
for (const row of rows) {
  if (row.error || !row.file) { bad(`${row.id || 'a tournament'}: not exported`); continue; }
  const record = readJson(row.file);
  if (!record) continue;
  if (typeof record.revision !== 'number') bad(`${row.file}: no revision`);
  if (!record.payload || typeof record.payload !== 'object') bad(`${row.file}: no payload`);
  if (record.tournamentId && record.tournamentId !== row.id) bad(`${row.file}: tournament id does not match the file`);
  if (record.revision !== row.revision) bad(`${row.file}: revision differs from the manifest`);
  records.set(row.id, record);
}

const accounts = manifest?.included?.accounts;
if (accounts?.included && path.basename(String(accounts.file)) !== accounts.file) { bad('manifest.json: accounts file name is not a plain file name'); accounts.included = false; }
if (accounts?.included) {
  const people = readJson(accounts.file || 'people.json', 'people.json');
  if (people && (!Array.isArray(people.users) || !Array.isArray(people.invites))) bad('people.json: no users or invites list');
}
if (fs.existsSync(dir) && (fs.statSync(dir).mode & 0o077)) bad(`the folder is accessible to other users (run: chmod -R go-rwx "${dir}")`);
for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
  const mode = fs.statSync(path.join(dir, f)).mode & 0o077;
  if (mode) bad(`${f}: readable by other users (run: chmod -R go-rwx "${dir}")`);
}

console.log(`checked ${records.size}/${rows.length} tournament files in ${dir}`);
if (!rows.length) console.log('WARNING: this backup holds no tournaments (is that what the server has?)');
console.log(`accounts list: ${accounts?.included ? `included (${accounts.users} accounts, ${accounts.invites} invites)` : 'NOT included'}; staff password hashes: NOT included`);
if (problems.length) { if (!countsOnly) for (const p of problems) console.error(`PROBLEM ${p}`); fail(`backup check FAILED (${problems.length} problem${problems.length > 1 ? 's' : ''})`); }
console.log('backup check passed: every file parses and every record has a revision and a payload');

if (!restoreTo) { console.log('No restore tried (add --restore <local or dev base URL> to restore one tournament).'); process.exit(0); }

// ---- restore one tournament into a local or dev server ----
let target;
try { target = new URL(restoreTo); } catch { fail('--restore needs a base URL such as http://127.0.0.1:8787'); }
const host = target.hostname.replace(/\.$/, '').toLowerCase();
const local = ['localhost', '127.0.0.1', '[::1]'].includes(host) && !target.username;
// An allowlist, not a list of production names: anything else (including a renamed production
// Worker) is refused. The dev site is the only remote target.
const devSite = !target.username && target.protocol === 'https:'
  && /^(kendoshiaimanager-dev[a-z0-9-]*\.[a-z0-9-]+\.workers\.dev|ksm-tournament-dev\.pages\.dev|dev\.tournament\.hawaiikendofederation\.org)$/.test(host);
if (!local && !devSite) fail('refusing: restore checks run only on a local wrangler dev (localhost) or the dev site, never production.');
if (!local && !allowRemote) fail('refusing a non-local target without --allow-remote (the dev site only, never production)');
const token = (process.env.KSM_BACKUP_TOKEN || '').trim();
if (token && !local && target.protocol !== 'https:') fail('refusing to send KSM_BACKUP_TOKEN over plain http to a non-local server');
const id = onlyId || [...records.keys()][0];
const record = records.get(id);
if (!record) fail(onlyId ? 'that tournament id is not in this backup' : 'no tournament in this backup to restore');

const password = process.env.KSM_RESTORE_STAFF_PASSWORD || crypto.randomBytes(9).toString('base64url');
const headers = { 'content-type': 'application/json', accept: 'application/json', 'x-ksm-client-schema': '1000', ...(token ? { authorization: `Bearer ${token}` } : {}) };
const send = async (method, pathname, body) => {
  const response = await fetch(restoreTo + pathname, { method, headers, redirect: 'error', ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  let data = null; try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, data, text };
};
const created = await send('POST', '/api/tournaments', { payload: record.payload, engineVersion: record.engineVersion, staffPassword: password });
if (created.status !== 200 || !created.data?.tournamentId) fail(`restore FAILED: POST /api/tournaments answered HTTP ${created.status} ${created.data?.error || ''}`.trim());
const newId = created.data.tournamentId;
// Read it back. A private tournament (sign-in on) needs the token; otherwise it is public to read.
const back = await send('GET', `/api/tournaments/${newId}`);
if (back.status !== 200 || !back.data?.payload) fail(`restore FAILED: the restored tournament could not be read back (HTTP ${back.status})`);
const same = JSON.stringify(back.data.payload) === JSON.stringify(record.payload);
console.log(`restored one tournament (backup revision ${record.revision}) as a NEW tournament ${newId} on ${target.host}; read back OK, revision ${back.data.revision}`);
console.log(same ? 'payload identical to the backup' : 'payload differs from the backup (the server tidies some fields on create): open it and compare by hand');
console.log('Open it in the app on that server; delete it afterwards (Setup -> Danger zone) so the test copy does not linger.');
