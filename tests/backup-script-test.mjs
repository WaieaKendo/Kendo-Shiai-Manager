// scripts/backup-tournaments.mjs and scripts/health-check.mjs against a stand-in KSM server on
// localhost (never a real one): the backup only sends GETs, writes a dated folder with the
// library, one file per tournament and a manifest, and fails (exit 1) when a tournament cannot
// be read; the health check passes on the expected version and fails, after its retries, on
// another. (The backup was also run by hand against a local `wrangler dev`, docs/DEPLOYMENT.md.)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checks = [];
const check = (ok, name) => checks.push([ok, name]);

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', GONE = '33333333-3333-4333-8333-333333333333';
const records = {
  [A]: { schemaVersion: '1.2', tournamentId: A, revision: 7, updatedAt: '2026-09-12T20:00:00.000Z', payload: { setup: { tName: 'AHKC' } } },
  [B]: { schemaVersion: '1.2', tournamentId: B, revision: 2, updatedAt: '2026-09-01T20:00:00.000Z', payload: { setup: { tName: 'Practice' } } },
};
let library = [{ id: A, name: 'AHKC', updatedAt: records[A].updatedAt }, { id: B, name: 'Practice', updatedAt: records[B].updatedAt }];
const requests = [];
const secretHeaders = []; // #261: the x-ksm-backup-secret header of each request ('' when absent)
const FAKE_SECRET = 'fake-backup-secret-not-a-real-one';
const FAKE_TOKEN = 'fake-test-token-not-a-secret';
const people = { users: [{ userId: 'u1', email: 'fake.person@example.test', roles: ['admin'], tournamentAccess: [] }], invites: [{ email: 'invited@example.test', scope: 'global', role: 'creator' }] };
const posted = [];
let ackLibrary = true; // #261: the Worker acknowledges a matching backup secret on the library GET
const LEAKY = '55555555-5555-4555-8555-555555555555'; // a record that fails with a body worth hiding
const server = http.createServer(async (req, res) => {
  requests.push(`${req.method} ${req.url}`);
  secretHeaders.push(req.headers['x-ksm-backup-secret'] ?? '');
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.method === 'POST' && req.url === '/api/tournaments') {
    let text = ''; for await (const chunk of req) text += chunk;
    const body = JSON.parse(text); posted.push(body);
    const newId = '44444444-4444-4444-8444-444444444444';
    records[newId] = { schemaVersion: '1.2', tournamentId: newId, revision: 1, payload: body.payload };
    return send(200, records[newId]);
  }
  if (req.method !== 'GET') return send(405, { error: 'read-only test server' });
  if (req.url === '/api/auth/me' && req.headers.authorization === 'Bearer fake-signin-off') return send(200, { enabled: false });
  if (req.url === '/api/people' && req.headers.authorization === 'Bearer fake-signin-off') return send(404, { error: 'Auth0 disabled' });
  if (req.url === '/api/people') return req.headers.authorization === `Bearer ${FAKE_TOKEN}` ? send(200, people) : send(401, { error: 'Sign in again.' });
  if (req.url === '/api/health') return send(200, { ok: true, version: '9.8.7' });
  const given = req.headers['x-ksm-backup-secret'];
  if (req.url === '/api/tournaments' && given && given !== FAKE_SECRET) return send(401, { error: 'Backup secret not accepted', code: 'backup-secret-invalid' });
  if (req.url === '/api/tournaments') {
    if (given && ackLibrary) res.setHeader('x-ksm-backup-access', 'granted');
    return send(200, library);
  }
  if (req.url === `/api/tournaments/${LEAKY}`) return send(500, { error: 'body detail Leaky Hidden Cup' });
  const id = req.url.match(/^\/api\/tournaments\/([0-9a-f-]+)$/)?.[1];
  if (id && records[id]) return send(200, records[id]);
  return send(404, { error: 'Tournament not found' });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const run = (script, ...args) => new Promise(resolve => {
  // A trailing `--token-from-env <env object>` pair passes extra environment variables.
  let env = {};
  const at = args.indexOf('--token-from-env');
  if (at >= 0) { env = args[at + 1]; args = args.slice(0, at); }
  const child = spawn(process.execPath, [path.join(root, 'scripts', script), ...args], { cwd: root, env: { ...process.env, KSM_BACKUP_TOKEN: '', KSM_BACKUP_SECRET: '', ...env } });
  let out = '';
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  child.on('close', code => resolve({ code, out }));
});

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ksm-backup-'));
try {
  const ok = await run('backup-tournaments.mjs', base + '/', '--out', out);
  const getsOnly = requests.length;
  const dirs = fs.readdirSync(out);
  const dir = path.join(out, dirs[0] || 'none');
  const read = file => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  check(ok.code === 0, `backup exits 0${ok.code ? ': ' + ok.out : ''}`);
  check(dirs.length === 1 && /^127\.0\.0\.1_\d+-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ(-\d+)?$/.test(dirs[0]), `one dated folder per run (${dirs[0]})`);
  check(JSON.stringify(read(`${A}.json`)) === JSON.stringify(records[A]) && JSON.stringify(read(`${B}.json`)) === JSON.stringify(records[B]),
    'each tournament record saved exactly as the server returned it');
  const manifest = read('manifest.json');
  check(read('library.json').length === 2 && manifest.count === 2 && manifest.failed === 0 && manifest.serverVersion === '9.8.7'
    && manifest.tournaments.map(t => `${t.id}:${t.revision}:${t.file}`).join() === `${A}:7:${A}.json,${B}:2:${B}.json`,
  'library.json and manifest.json (server version, revision and file per tournament)');

  library = [...library, { id: GONE, name: 'Deleted meanwhile' }];
  const partial = await run('backup-tournaments.mjs', base, '--out', out);
  const second = fs.readdirSync(out).find(d => d !== dirs[0]);
  const manifest2 = second ? JSON.parse(fs.readFileSync(path.join(out, second, 'manifest.json'), 'utf8')) : {};
  check(partial.code === 1 && manifest2.failed === 1 && manifest2.tournaments?.find(t => t.id === GONE)?.error?.includes('404'),
    'a tournament that cannot be read fails the run (exit 1) and is named in the manifest; the others are still saved');
  const usage = await run('backup-tournaments.mjs', 'not-a-url');
  check(usage.code === 1 && /usage/.test(usage.out), 'a missing or bad base URL is refused');
  check(getsOnly > 0 && requests.slice(0, getsOnly).every(r => r.startsWith('GET ')), `read-only: the first backup sends only GET requests (${getsOnly})`);

  // Accounts list: without a token it is skipped (and said so); with one it is saved; owner-only files.
  check(manifest.included.accounts.included === false && /KSM_BACKUP_TOKEN/.test(manifest.included.accounts.reason)
    && manifest.included.staffPasswordHashes.included === false && !fs.existsSync(path.join(dir, 'people.json')),
  'without a token: no people.json, and the manifest says the accounts list and password hashes are not included');
  check(/NOT included/.test(ok.out), 'the terminal also says what was not included');
  const modeOf = p => fs.statSync(p).mode & 0o777;
  check(modeOf(dir) === 0o700 && fs.readdirSync(dir).every(f => modeOf(path.join(dir, f)) === 0o600), 'backup folder is 0700 and every file 0600');

  const withToken = await run('backup-tournaments.mjs', base, '--out', out, '--token-from-env', { KSM_BACKUP_TOKEN: FAKE_TOKEN });
  const tokenDir = fs.readdirSync(out).filter(d => d !== dirs[0] && d !== second).map(d => path.join(out, d))[0];
  const tokenManifest = tokenDir ? JSON.parse(fs.readFileSync(path.join(tokenDir, 'manifest.json'), 'utf8')) : {};
  check(withToken.code === 1 && tokenManifest.failed === 1, 'the earlier GONE tournament still fails the run (exit 1) with a token');
  library = library.filter(row => row.id !== GONE);
  const full = await run('backup-tournaments.mjs', base, '--out', out, '--token-from-env', { KSM_BACKUP_TOKEN: FAKE_TOKEN });
  const fullDir = fs.readdirSync(out).map(d => path.join(out, d)).filter(d => d !== tokenDir && d !== dir && !d.endsWith(second || '!')).sort().pop();
  const fullManifest = JSON.parse(fs.readFileSync(path.join(fullDir, 'manifest.json'), 'utf8'));
  check(full.code === 0 && fullManifest.included.accounts.included && fullManifest.included.accounts.users === 1 && fullManifest.included.accounts.invites === 1
    && JSON.stringify(JSON.parse(fs.readFileSync(path.join(fullDir, 'people.json'), 'utf8'))) === JSON.stringify(people), 'with a token: people.json saved and listed in the manifest');
  check((fs.statSync(path.join(fullDir, 'people.json')).mode & 0o777) === 0o600, 'people.json is 0600');
  check(!full.out.includes(FAKE_TOKEN) && !full.out.includes('example.test'), 'neither the token nor anything from people.json is printed');
  const wrong = await run('backup-tournaments.mjs', base, '--out', out, '--token-from-env', { KSM_BACKUP_TOKEN: 'wrong-fake-token' });
  check(wrong.code === 1 && /accounts list: GET \/api\/people: HTTP 401/.test(wrong.out) && !wrong.out.includes('wrong-fake-token') && !wrong.out.includes('Sign in again'),
    'a rejected token fails the run, naming only the status');
  const off = await run('backup-tournaments.mjs', base, '--out', out, '--token-from-env', { KSM_BACKUP_TOKEN: 'fake-signin-off' });
  check(off.code === 0 && /sign-in \(Auth0\) is off/.test(off.out), 'a server with sign-in off (404 on /api/people) is not a failure: it has no accounts list');
  const plain = await run('backup-tournaments.mjs', 'http://example.invalid', '--out', out, '--token-from-env', { KSM_BACKUP_TOKEN: FAKE_TOKEN });
  check(plain.code === 1 && /plain http/.test(plain.out), 'a token is never sent over plain http to a non-local server');

  // #261 part 3: the read-only backup secret (KSM_BACKUP_SECRET) goes in an x-ksm-backup-secret
  // header on every GET when set, never otherwise, and is never printed or written.
  check(getsOnly > 0 && secretHeaders.slice(0, getsOnly).every(h => h === ''), 'without KSM_BACKUP_SECRET no x-ksm-backup-secret header is sent');
  const before = requests.length, dirsBefore = new Set(fs.readdirSync(out));
  const withSecret = await run('backup-tournaments.mjs', base, '--out', out, '--token-from-env', { KSM_BACKUP_SECRET: FAKE_SECRET });
  const secretRequests = requests.slice(before), sent = secretHeaders.slice(before);
  check(withSecret.code === 0 && secretRequests.length > 0 && secretRequests.every(r => r.startsWith('GET ')) && sent.every(h => h === FAKE_SECRET),
    `with KSM_BACKUP_SECRET every request is a GET carrying x-ksm-backup-secret (${sent.filter(h => h === FAKE_SECRET).length}/${sent.length})`);
  check(secretRequests.includes('GET /api/tournaments') && secretRequests.includes(`GET /api/tournaments/${A}`), 'with the secret the library and each tournament are read');
  const secretDir = fs.readdirSync(out).filter(d => !dirsBefore.has(d)).map(d => path.join(out, d))[0];
  const written = secretDir ? fs.readdirSync(secretDir).map(f => fs.readFileSync(path.join(secretDir, f), 'utf8')).join('\n') : '';
  check(!withSecret.out.includes(FAKE_SECRET) && written.length > 0 && !written.includes(FAKE_SECRET), 'the secret is never printed nor written to any backup file (manifest included)');
  const secretPlain = await run('backup-tournaments.mjs', 'http://example.invalid', '--out', out, '--token-from-env', { KSM_BACKUP_SECRET: FAKE_SECRET });
  check(secretPlain.code === 1 && /plain http/.test(secretPlain.out) && !secretPlain.out.includes(FAKE_SECRET), 'the secret is never sent over plain http to a non-local server');
  // #261 review: Actions logs are public, so with the secret set nothing names or identifies a
  // tournament (no names, ids or response bodies); the names stay in the (encrypted) manifest.
  const leaks = text => [A, B, 'AHKC', 'Practice'].filter(v => text.includes(v));
  check(leaks(withSecret.out).length === 0 && /2\/2 tournaments backed up/.test(withSecret.out),
    `with the secret the output gives counts only, no tournament names or ids (${leaks(withSecret.out).join(', ') || 'none'})`);
  check(/AHKC/.test(written) && /Practice/.test(written), 'the names are still in the manifest');
  library = [...library, { id: LEAKY, name: 'Leaky Hidden Cup' }];
  const failingRecord = await run('backup-tournaments.mjs', base, '--out', out, '--token-from-env', { KSM_BACKUP_SECRET: FAKE_SECRET });
  library = library.filter(row => row.id !== LEAKY);
  check(failingRecord.code === 1 && /1 failed|failed: 1|1 tournament.*failed/i.test(failingRecord.out)
    && ![LEAKY, 'Leaky', 'Hidden', 'body detail', ...leaks(failingRecord.out)].some(v => failingRecord.out.includes(v)),
  `with the secret a failing record fails the run without its id, name or response body in the output (${JSON.stringify(failingRecord.out.slice(0, 300))})`);
  // A secret the Worker does not acknowledge (wrong, or the Worker has none): fail, do not go green.
  const wrongSecret = await run('backup-tournaments.mjs', base, '--out', out, '--token-from-env', { KSM_BACKUP_SECRET: 'wrong-fake-backup-secret' });
  check(wrongSecret.code === 1 && /backup secret/i.test(wrongSecret.out) && !wrongSecret.out.includes('wrong-fake-backup-secret') && !/AHKC|Practice/.test(wrongSecret.out),
    `a backup secret the Worker refuses (401) fails the run with a clear message, without the secret (${JSON.stringify(wrongSecret.out.slice(0, 200))})`);
  ackLibrary = false;
  const unacked = await run('backup-tournaments.mjs', base, '--out', out, '--token-from-env', { KSM_BACKUP_SECRET: FAKE_SECRET });
  ackLibrary = true;
  check(unacked.code === 1 && /backup secret/i.test(unacked.out) && !unacked.out.includes(FAKE_SECRET),
    `a library answer without x-ksm-backup-access: granted fails the run (private tournaments would be missing) (${JSON.stringify(unacked.out.slice(0, 200))})`);
  const rejected = await run('backup-tournaments.mjs', base, '--out', out, '--token-from-env', { KSM_BACKUP_SECRET: FAKE_SECRET, KSM_BACKUP_TOKEN: 'wrong-fake-token' });
  check(!rejected.out.includes(FAKE_SECRET), 'a failing run (rejected accounts token) does not print the secret either');

  // Verify + restore check.
  const verified = await run('verify-backup.mjs', fullDir);
  check(verified.code === 0 && /backup check passed/.test(verified.out) && /included \(1 accounts, 1 invites\)/.test(verified.out) && !verified.out.includes('example.test'), 'verify: a good backup passes without printing any account detail');
  const restored = await run('verify-backup.mjs', fullDir, '--restore', base, '--id', A, '--token-from-env', {});
  check(restored.code === 0 && /restored one tournament/.test(restored.out) && /payload identical/.test(restored.out)
    && posted.length === 1 && JSON.stringify(posted[0].payload) === JSON.stringify(records[A].payload) && posted[0].staffPassword.length >= 8 && !restored.out.includes(posted[0].staffPassword),
  'restore check: one tournament restored to a local server from its payload, read back identical, throwaway password never printed');
  const prod = await run('verify-backup.mjs', fullDir, '--restore', 'https://tournament.hawaiikendofederation.org', '--allow-remote');
  const prod2 = await run('verify-backup.mjs', fullDir, '--restore', 'https://kendoshiaimanager-cloud-staging.example.workers.dev', '--allow-remote');
  const remote = await run('verify-backup.mjs', fullDir, '--restore', 'https://dev.example.test');
  const devNoFlag = await run('verify-backup.mjs', fullDir, '--restore', 'https://dev.tournament.hawaiikendofederation.org');
  check(devNoFlag.code === 1 && /--allow-remote/.test(devNoFlag.out), 'the dev site is allowed only with --allow-remote');
  check(prod.code === 1 && /never production/.test(prod.out) && prod2.code === 1 && /never production/.test(prod2.out) && remote.code === 1 && /never production/.test(remote.out), 'restore refuses production hosts, and any non-local target without --allow-remote');
  const edge = await Promise.all(['https://tournament.hawaiikendofederation.org.', 'https://TOURNAMENT.hawaiikendofederation.org', 'https://kendoshiaimanager-cloud.example.workers.dev', 'http://localhost@evil.example.test'].map(u => run('verify-backup.mjs', fullDir, '--restore', u, '--allow-remote')));
  check(edge.every(r => r.code === 1 && /refusing/.test(r.out)), 'restore: trailing dot, uppercase, an unlisted Worker and userinfo hosts are all refused (allowlist)');
  const broken = path.join(out, 'broken'); fs.cpSync(fullDir, broken, { recursive: true });
  fs.writeFileSync(path.join(broken, `${A}.json`), '{ not json');
  fs.writeFileSync(path.join(broken, `${B}.json`), JSON.stringify({ tournamentId: B, revision: 2 }));
  const brokenResult = await run('verify-backup.mjs', broken);
  check(brokenResult.code === 1 && /PROBLEM .*11111111.*does not parse/.test(brokenResult.out) && /PROBLEM .*22222222.*no payload/.test(brokenResult.out), 'verify: an unparsable file and a record without payload are named');
  fs.chmodSync(fullDir, 0o755);
  const openDir = await run('verify-backup.mjs', fullDir);
  fs.chmodSync(fullDir, 0o700);
  check(openDir.code === 1 && /folder is accessible/.test(openDir.out), 'verify: flags a folder open to other users');
  fs.chmodSync(path.join(fullDir, 'people.json'), 0o644);
  const loose = await run('verify-backup.mjs', fullDir);
  check(loose.code === 1 && /readable by other users/.test(loose.out), 'verify: flags files readable by other users');

  // #261 second review: --counts-only (the nightly run's public log) names no tournament.
  const badDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ksm-verify-'));
  const hiddenId = 'HIDDENID0123456789';
  fs.writeFileSync(path.join(badDir, 'manifest.json'), JSON.stringify({ count: 1, tournaments: [{ id: hiddenId, name: 'Hidden Cup', revision: 1, file: `${hiddenId}.json` }] }));
  fs.writeFileSync(path.join(badDir, 'library.json'), JSON.stringify([{ id: hiddenId }]));
  fs.writeFileSync(path.join(badDir, `${hiddenId}.json`), JSON.stringify({ tournamentId: hiddenId, revision: 1 }));
  fs.chmodSync(badDir, 0o700); for (const f of fs.readdirSync(badDir)) fs.chmodSync(path.join(badDir, f), 0o600);
  const named = await run('verify-backup.mjs', badDir);
  check(named.code === 1 && named.out.includes(hiddenId), 'verify: without --counts-only a problem names its file');
  const counted = await run('verify-backup.mjs', badDir, '--counts-only');
  check(counted.code === 1 && !counted.out.includes(hiddenId) && !counted.out.includes('Hidden Cup') && /1 problem/.test(counted.out),
    `verify --counts-only: fails with a count and no tournament id or name${counted.out.includes(hiddenId) ? ': ' + counted.out : ''}`);
  fs.rmSync(badDir, { recursive: true, force: true });

  // #261 second review: a secret that is not one printable header token is refused before any request,
  // with a fixed message (a fetch error would print the value).
  const requestsBeforeOdd = requests.length;
  const odd = await run('backup-tournaments.mjs', base + '/', '--out', out, '--token-from-env', { KSM_BACKUP_SECRET: 'abc\ndef-ODDSECRETVALUE' });
  check(odd.code === 1 && !odd.out.includes('ODDSECRETVALUE') && /KSM_BACKUP_SECRET/.test(odd.out) && requests.length === requestsBeforeOdd,
    `backup: a secret with a line break is refused before any request, without printing it${odd.out.includes('ODDSECRETVALUE') ? ': ' + odd.out : ''}`);

  const healthy = await run('health-check.mjs', base, '--version', '9.8.7', '--attempts', '2', '--delay', '10');
  check(healthy.code === 0 && /healthy/.test(healthy.out), 'health check passes on the expected version');
  const stale = await run('health-check.mjs', base, '--version', '9.8.8', '--attempts', '2', '--delay', '10');
  check(stale.code === 1 && /attempt 2\/2/.test(stale.out), 'health check retries, then fails on another version');
} finally {
  server.close();
  fs.rmSync(out, { recursive: true, force: true });
}

let failed = 0;
for (const [ok, name] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed++; }
if (failed) process.exit(1);
