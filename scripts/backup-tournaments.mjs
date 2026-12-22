#!/usr/bin/env node
// Export of every tournament on a KSM server (and, with an admin token, its accounts list), before
// any risky production step (a deploy with a data change, a Durable Object migration, the rename).
//
//   npm run backup -- <base URL> [--out <dir>]
//   KSM_BACKUP_TOKEN=<admin sign-in token> npm run backup -- <base URL>   (also saves people.json)
//   KSM_BACKUP_SECRET=<read-only backup secret> npm run backup -- <base URL>   (private tournaments
//     too, without a sign-in: the nightly off-site backup, .github/workflows/backup.yml; #261)
//
// Only GET requests: /api/health, /api/tournaments (the library), /api/tournaments/<id> for each
// one and, only when KSM_BACKUP_TOKEN is set, /api/people (admin only). Writes
// <out>/<host>-<UTC date and time>/ (default <out>: backups/, git-ignored), folder mode 0700 and
// files mode 0600 (owner only):
//   manifest.json      base URL, time, server version, every tournament with revision and file,
//                      and what was and was NOT included (accounts, password hashes)
//   library.json       the library as the server returned it
//   <id>.json          each tournament record, exactly as GET /api/tournaments/<id> returns it
//   people.json        the accounts/access list as GET /api/people returns it (token only)
// Staff password hashes are never included: no endpoint hands them out (the manifest says so).
// The token is read from the environment only (never a command-line argument, so it is not in the
// process list or shell history), is sent only to <base URL> (redirects are refused), and neither
// the token nor anything from people.json is ever printed. After a backup run
// `npm run backup:verify -- <folder>` (docs/CLOUD_OPERATIONS.md, "Backups and restore check").
// Only tournaments in the library are found (every save updates it). Exit code 1 if any fails.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const outRoot = flag('--out') || 'backups';
const base = args.find(a => !a.startsWith('-'))?.replace(/\/+$/, '');
const token = (process.env.KSM_BACKUP_TOKEN || '').trim();
const backupSecret = (process.env.KSM_BACKUP_SECRET || '').trim();
if (!base || !/^https?:\/\/[^/@]+$/.test(base)) {
  console.error('usage: npm run backup -- <base URL, e.g. https://host.workers.dev> [--out <dir>]');
  process.exit(1);
}

const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(base);
// A value that is not one printable header token would make fetch throw with the value in its message.
if (backupSecret && !/^[\x21-\x7e]+$/.test(backupSecret)) {
  console.error('KSM_BACKUP_SECRET has a space, a line break or another character a header cannot carry: set it again as one line');
  process.exit(1);
}
if ((token || backupSecret) && !base.startsWith('https://') && !isLocal) {
  console.error(`refusing to send ${token ? 'KSM_BACKUP_TOKEN' : 'KSM_BACKUP_SECRET'} over plain http to a non-local server`);
  process.exit(1);
}

// secret: the response body can hold people's emails, so an error names the status only. With the
// backup secret set (the nightly run, whose Actions log is public) no body is ever printed.
// onResponse sees the response headers (the library GET checks the backup acknowledgement).
async function getJson(pathname, { secret = false, onResponse } = {}) {
  const headers = { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(backupSecret ? { 'x-ksm-backup-secret': backupSecret } : {}) };
  const response = await fetch(base + pathname, { method: 'GET', headers, redirect: 'error' });
  const text = await response.text();
  const quiet = secret || Boolean(backupSecret);
  onResponse?.(response);
  if (!response.ok) throw new Error(`GET ${pathname}: HTTP ${response.status}${quiet ? '' : ' ' + text.slice(0, 200)}`);
  try { return JSON.parse(text); } catch { throw new Error(`GET ${pathname}: not JSON${quiet ? '' : ` (${text.slice(0, 80)})`}`); }
}

const takenAt = new Date().toISOString();
const health = await getJson('/api/health');
// #261: with the backup secret the Worker must acknowledge it on the library GET, or private
// tournaments would be silently missing from a green run.
const notAccepted = 'the server did not accept the backup secret (KSM_BACKUP_SECRET must match the Worker secret of that name); private tournaments would be missing';
const library = await getJson('/api/tournaments', { onResponse: response => {
  if (backupSecret && (response.status === 401 || (response.ok && response.headers.get('x-ksm-backup-access') !== 'granted'))) {
    console.error(`FAILED ${notAccepted}`);
    process.exit(1);
  }
} });
if (!Array.isArray(library)) throw new Error('GET /api/tournaments: expected a list');
let dir = path.join(outRoot, `${new URL(base).host.replace(/[^\w.-]/g, '_')}-${takenAt.replace(/:/g, '-').replace(/\.\d+Z$/, 'Z')}`);
for (let n = 2; fs.existsSync(dir); n++) dir = dir.replace(/(Z)(-\d+)?$/, `$1-${n}`); // two runs in one second
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
fs.chmodSync(dir, 0o700); // mkdir's mode is cut by the umask; the parent backups/ folder keeps its own
const save = (file, data) => fs.writeFileSync(path.join(dir, file), JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
save('library.json', library);

const tournaments = [];
for (const row of library) {
  const id = String(row?.id || '');
  if (!/^[0-9a-f-]+$/i.test(id)) { tournaments.push({ id, name: row?.name, error: 'not a tournament ID' }); continue; }
  try {
    const record = await getJson(`/api/tournaments/${id}`);
    save(`${id}.json`, record);
    tournaments.push({ id, name: row.name, revision: record.revision, updatedAt: record.updatedAt, file: `${id}.json` });
    if (!backupSecret) console.log(`saved ${id}  rev ${record.revision}  ${row.name}`);
  } catch (error) {
    tournaments.push({ id, name: row.name, error: error.message });
    if (!backupSecret) console.error(`FAILED ${id}  ${row.name}: ${error.message}`);
  }
}
// With the backup secret the log is public (Actions): counts only; names, ids and errors are in the
// manifest, which the workflow encrypts.
if (backupSecret && tournaments.some(t => t.error)) console.error(`FAILED: ${tournaments.filter(t => t.error).length} tournament(s) could not be read (see manifest.json)`);
// The accounts/access list: admin sign-in only, so it needs the token (and a server with sign-in on).
let accounts = { included: false, reason: 'no KSM_BACKUP_TOKEN was given (an admin sign-in token is needed)' };
let accountsFailed = false;
if (token) {
  try {
    const people = await getJson('/api/people', { secret: true });
    if (!people || !Array.isArray(people.users) || !Array.isArray(people.invites)) throw new Error('GET /api/people: unexpected shape');
    save('people.json', people);
    accounts = { included: true, file: 'people.json', users: people.users.length, invites: people.invites.length };
    console.log(`saved people.json  ${people.users.length} accounts, ${people.invites.length} invites`);
  } catch (error) {
    // 404 is what a server with sign-in off answers: it has no accounts, so nothing is missing.
    const signInOff = /HTTP 404$/.test(error.message) && (await getJson('/api/auth/me').catch(() => null))?.enabled === false;
    if (signInOff) accounts = { included: false, reason: 'sign-in (Auth0) is off on this server, so it has no accounts list' };
    else {
      accountsFailed = true;
      accounts = { included: false, reason: error.message };
      console.error(`FAILED accounts list: ${error.message}`);
    }
  }
}
const failed = tournaments.filter(t => t.error);
save('manifest.json', {
  baseUrl: base, takenAt, serverVersion: health.version, count: tournaments.length, failed: failed.length, tournaments,
  included: {
    tournamentRecords: true,
    accounts,
    staffPasswordHashes: { included: false, reason: 'no endpoint returns them; a restored tournament needs a new staff password' },
    restorePoints: { included: false, reason: 'only the current record of each tournament is exported' },
  },
});
console.log(`${tournaments.length - failed.length}/${tournaments.length} tournaments backed up to ${dir} (server ${health.version})`);
if (!accounts.included) console.log(`NOT included: accounts list (${accounts.reason}), staff password hashes.`);
if (failed.length || accountsFailed) process.exit(1);
