// #261 part 3: the read-only backup secret. With the Worker secret KSM_BACKUP_SECRET set, a request
// whose x-ksm-backup-secret header matches it (compared in constant time) may READ what
// scripts/backup-tournaments.mjs reads: the library (GET /api/tournaments, private tournaments
// included) and each record (GET /api/tournaments/<id>). It grants nothing else: no save, restore,
// delete, visibility or directors change, no restore-point list, and no accounts list (/api/people
// stays admin sign-in only, KSM_BACKUP_TOKEN). With the env secret unset or empty, the header
// grants nothing, whatever it holds.
import assert from 'node:assert/strict';
import { createInProcessApi } from './lib/worker-runtime.mjs';
import { mockAuth0 } from './lib/mock-auth0.mjs';
import { worker } from './lib/ksm-source.mjs';

const SECRET = 'fake-backup-secret-0123456789abcdef';
const checks = [];
const check = (ok, name) => checks.push([ok, name]);
const mock = await mockAuth0();
try {
  const auth0 = { AUTH0_DOMAIN: mock.issuer, AUTH0_AUDIENCE: mock.audience, AUTH0_CLIENT_ID: mock.clientId, ADMIN_EMAILS: 'admin@example.com' };
  const admin = await mock.token('admin@example.com');
  const adminHeaders = { authorization: `Bearer ${admin}`, 'x-ksm-role': 'staff' };
  const backupHeaders = value => ({ 'x-ksm-backup-secret': value, 'x-ksm-role': 'staff' });
  const setup = async env => {
    const api = await createInProcessApi({ auth0: { ...auth0, ...env } });
    const created = await api.call('POST', '/api/tournaments', { headers: adminHeaders, body: { staffPassword: 'secret', payload: { setup: { tName: 'Private Cup' }, state: {} } } });
    assert.equal(created.status, 200);
    const record = await created.json();
    const id = record.tournamentId;
    assert.equal((await (await api.call('GET', `/api/tournaments/${id}/visibility`, { headers: adminHeaders })).json()).isPublic, false, 'a new tournament is private with sign-in on');
    return { api, id, session: created.headers.get('x-ksm-session-token') };
  };
  const reads = async (api, id, headers) => {
    const one = await api.call('GET', `/api/tournaments/${id}`, { headers });
    const list = await (await api.call('GET', '/api/tournaments', { headers })).json();
    return { status: one.status, body: await one.json().catch(() => ({})), listed: Array.isArray(list) && list.find(row => row.id === id) };
  };

  // With the secret set: the right header reads the private tournament and finds it in the library.
  const { api, id } = await setup({ KSM_BACKUP_SECRET: SECRET });
  const base = `/api/tournaments/${id}`;
  const ok = await reads(api, id, backupHeaders(SECRET));
  check(ok.status === 200 && ok.body.tournamentId === id && ok.body.payload?.setup?.tName === 'Private Cup', `the backup secret reads a private tournament (HTTP ${ok.status})`);
  check(Boolean(ok.listed), 'the backup secret lists the private tournament in the library (GET /api/tournaments)');
  check(ok.listed ? ok.listed.canManage !== true : true, 'the library row does not say the backup reader can manage it');

  // Wrong, near-miss and missing headers: refused as today.
  for (const [label, headers] of [
    ['a wrong header', backupHeaders('wrong-backup-secret-0123456789abcd')],
    ['a header one character short', backupHeaders(SECRET.slice(0, -1))],
    ['the secret plus a character', backupHeaders(SECRET + 'x')],
    ['an empty header', backupHeaders('')],
    ['no header', {}],
  ]) {
    const r = await reads(api, id, headers);
    check(r.status === 403 && r.body.code === 'tournament-private' && !r.listed, `${label}: the private tournament is refused (403) and not listed`);
  }
  check((await api.call('GET', base, { headers: { authorization: `Bearer ${SECRET}` } })).status === 403, 'the secret as a Bearer token grants nothing');

  // Read only: nothing it can write, restore, delete or see beyond the records.
  const revision = (await (await api.call('GET', base, { headers: adminHeaders })).json()).revision;
  const h = backupHeaders(SECRET);
  const refused = async (label, method, path, body) => {
    const r = await api.call(method, path, { headers: h, ...(body ? { body } : {}) });
    check(r.status >= 400, `the backup secret cannot ${label} (HTTP ${r.status})`);
  };
  await refused('save a snapshot (PUT)', 'PUT', base, { revision, payload: { setup: { tName: 'Changed' }, state: {} } });
  await refused('restore (POST restore-point)', 'POST', base + '/restore-point', { revision });
  await refused('list restore points', 'GET', base + '/checkpoints');
  await refused('change visibility', 'PUT', base + '/visibility', { isPublic: true });
  await refused('add a director', 'POST', base + '/directors', { email: 'someone@example.com' });
  // GET /access answers everyone with their own role; the backup reader must get no account list.
  const access = await (await api.call('GET', base + '/access', { headers: h })).json();
  check(['spectator', undefined].includes(access.role) && !/@/.test(JSON.stringify(access)), `the backup secret gets no access/account list from GET /access (${JSON.stringify(access).slice(0, 80)})`);
  await refused('read the accounts list (/api/people)', 'GET', '/api/people');
  await refused('create a tournament', 'POST', '/api/tournaments', { staffPassword: 'secret', payload: { setup: { tName: 'New' }, state: {} } });
  await refused('delete a tournament', 'DELETE', base);
  const after = await (await api.call('GET', base, { headers: adminHeaders })).json();
  check(after.revision === revision && after.payload?.setup?.tName === 'Private Cup' && (await api.call('GET', base, { headers: adminHeaders })).status === 200,
    'after all that the tournament is unchanged and still there');

  // The env secret unset or empty: the header grants nothing, whatever it holds.
  for (const [label, env, values] of [
    ['unset', {}, [SECRET, '', 'undefined']],
    ['empty', { KSM_BACKUP_SECRET: '' }, ['', SECRET]],
    ['only spaces', { KSM_BACKUP_SECRET: '   ' }, ['   ', '', SECRET]],
  ]) {
    const other = await setup(env);
    for (const value of values) {
      const r = await reads(other.api, other.id, backupHeaders(value));
      check(r.status === 403 && !r.listed, `KSM_BACKUP_SECRET ${label}: header ${JSON.stringify(value)} grants nothing`);
    }
  }

  // Constant time: the header is not compared with === / !== to the env value.
  check(/KSM_BACKUP_SECRET/.test(worker) && !/(?:===|!==|==|!=)\s*env\.KSM_BACKUP_SECRET\b|env\.KSM_BACKUP_SECRET\s*(?:===|!==|==|!=)/.test(worker),
    'src-worker.js uses KSM_BACKUP_SECRET and compares it in constant time (no === / !==)');
} finally { await mock.close(); }

let failed = 0;
for (const [ok, name] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed++; }
if (failed) process.exit(1);
