// Backend API contract test.
//
// Exercises the real src-worker.js request handling end to end: tournament
// creation, staff auth, revision-checked saves (409), integrity validation (422),
// WebSocket snapshot/presence broadcasts, the tournament library, and deletion.
//
// Default: runs in-process against an in-memory stand-in for the Cloudflare
// runtime (Durable Objects, storage, WebSocketPair, static assets; tests/lib/worker-runtime.mjs). No network.
//
// Live mode: KSM_BASE_URL=http://localhost:8787 node tests/worker-api-test.mjs
// runs the same contract over real HTTP/WebSockets (e.g. against `npm run dev`,
// or a future non-Cloudflare backend). Live mode creates and deletes its own
// test tournaments and skips the in-process-only admin reset check.
import assert from 'node:assert/strict';
import { TournamentState } from '../src-worker.js';
import { pkg } from './lib/ksm-source.mjs';
import { createInProcessApi, waitFor } from './lib/worker-runtime.mjs';
import fs from 'node:fs';

// The app's own saved-format number (KSM_CLIENT_SCHEMA), so the helpers follow it.
const CLIENT_SCHEMA = fs.readFileSync(new URL('../app/modules/registration/team-divisions.ts', import.meta.url), 'utf8').match(/KSM_CLIENT_SCHEMA\s*=\s*(\d+)/)[1];

const BASE = (process.env.KSM_BASE_URL || '').replace(/\/$/, '');
const LIVE = Boolean(BASE);
const RESET_KEY = 'test-reset-key';

// ---------------------------------------------------------------------------
// Live HTTP/WebSocket client
// ---------------------------------------------------------------------------
function createLiveApi() {
  return {
    call(method, path, { headers = {}, body } = {}) {
      // As the app: every request names the saved format it understands (src-worker.js MIN_CLIENT_SCHEMA);
      // a header set to undefined is left out (an app from before the version gate).
      const init = { method, headers: Object.fromEntries(Object.entries({ 'x-ksm-client-schema': CLIENT_SCHEMA, ...headers }).filter(([, v]) => v !== undefined)) };
      if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
      return fetch(`${BASE}${path}`, init);
    },
    openSocket(id, params = {}) {
      const qs = new URLSearchParams(params).toString();
      const url = `${BASE.replace(/^http/, 'ws')}/api/tournaments/${id}/live?${qs}`;
      return new Promise(resolve => {
        const ws = new WebSocket(url);
        const messages = [], listeners = [];
        ws.addEventListener('message', ev => { messages.push(JSON.parse(ev.data)); listeners.forEach(fn => fn()); });
        ws.addEventListener('open', () => resolve({
          status: 101, messages,
          send: message => ws.send(message),
          waitFor: pred => waitFor(messages, pred, fn => listeners.push(fn)),
          close: () => new Promise(r => { ws.addEventListener('close', r); ws.close(1000, 'test done'); setTimeout(r, 500); }),
        }));
        ws.addEventListener('error', () => resolve({ status: 403 }));
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const PASSWORD = 'staff-pass-1234';
const staffHeaders = (key = PASSWORD) => ({ 'x-ksm-role': 'staff', 'x-ksm-session-key': key, 'x-ksm-client-id': 'test-client', 'x-ksm-client-name': 'Contract Test', 'x-ksm-court': 'A' });

function payload({ name = 'Contract Test Cup', matches } = {}) {
  return {
    schemaVersion: '1.1', engineVersion: '3.12.9',
    setup: { tName: name, tournamentLogo: 'data:image/png;base64,AAAA' },
    state: { allMatches: { 'Open': matches || [
      { division: 'Open', pool: 'A', type: 'individual', white: 'Aoki', red: 'Baba', wp: [], rp: [], done: false },
      { division: 'Open', type: 'individual', championship: true, position: 'Final', white: 'Aoki', red: 'Chiba', wp: [], rp: [], done: false },
    ] } },
  };
}
const final = patch => ({ division: 'Open', type: 'individual', championship: true, position: 'Final', white: 'Aoki', red: 'Chiba', wp: ['M'], rp: [], done: true, ...patch });

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------
const api = LIVE ? createLiveApi() : await createInProcessApi({ resetKey: RESET_KEY });
let passed = 0;
const created = [];
async function test(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); passed++; }
  catch (err) { console.log(`FAIL ${name}\n     ${err.stack?.split('\n').slice(0, 3).join('\n     ')}`); process.exitCode = 1; }
}
const json = async res => { const text = await res.text(); try { return JSON.parse(text); } catch { return text; } };
async function create(overrides = {}) {
  const res = await api.call('POST', '/api/tournaments', { body: { staffPassword: PASSWORD, engineVersion: '3.12.9', payload: payload(), ...overrides } });
  const body = await json(res);
  if (res.ok) created.push(body.tournamentId);
  return { res, body };
}
const put = (id, revision, body, headers = staffHeaders()) =>
  api.call('PUT', `/api/tournaments/${id}`, { headers, body: { tournamentId: id, revision, engineVersion: '3.12.9', payload: body } });

console.log(`Worker API contract — ${LIVE ? `live: ${BASE}` : 'in-process'}`);

await test('health reports service, realtime and package version', async () => {
  const res = await api.call('GET', '/api/health');
  assert.equal(res.status, 200);
  const body = await json(res);
  assert.equal(body.ok, true);
  assert.equal(body.realtime, true);
  assert.equal(body.version, pkg.version);
});

let T; // main tournament id used by the following tests
await test('create requires a staff password of at least 4 characters', async () => {
  assert.equal((await create({ staffPassword: undefined })).res.status, 400);
  assert.equal((await create({ staffPassword: 'abc' })).res.status, 400);
});

await test('saves from an app older than the saved format are refused with 426 (#95 version gate, #86 schema 3, #210 schema 4)', async () => {
  const old = { 'x-ksm-client-schema': undefined };
  const refused = await api.call('POST', '/api/tournaments', { headers: old, body: { staffPassword: PASSWORD, engineVersion: '3.12.9', payload: payload() } });
  assert.equal(refused.status, 426);
  assert.equal((await json(refused)).code, 'client-outdated');
  const { res, body } = await create();
  assert.equal(res.status, 200);
  const id = body.tournamentId, token = res.headers.get('x-ksm-session-token') || PASSWORD;
  for (const schema of [undefined, '1', '2', '3']) {
    const save = await put(id, 1, payload({ name: 'Old tablet' }), { ...staffHeaders(token), 'x-ksm-client-schema': schema });
    assert.equal(save.status, 426, `schema ${schema}`);
  }
  assert.equal((await json(await api.call('GET', `/api/tournaments/${id}`))).revision, 1, 'a refused save wrote nothing');
  assert.equal((await put(id, 1, payload({ name: 'Current app' }), staffHeaders(token))).status, 200);
});

await test('create rejects structurally invalid tournament state (422)', async () => {
  const { res, body } = await create({ payload: payload({ matches: [null] }) });
  assert.equal(res.status, 422);
  assert.match(body.integrityError.reason, /invalid\/null match/);
});

await test('create returns revision 1, a UUID, and never echoes secrets', async () => {
  const { res, body } = await create();
  assert.equal(res.status, 200);
  T = body.tournamentId;
  assert.match(T, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(body.revision, 1);
  assert.equal(body.staffPassword, undefined);
  assert.equal(body.credentials, undefined);
  assert.ok(!JSON.stringify(body).includes(PASSWORD));
});

await test('stored snapshots strip the tournament logo', async () => {
  const body = await json(await api.call('GET', `/api/tournaments/${T}`));
  assert.equal(body.payload.setup.tName, 'Contract Test Cup');
  assert.equal(body.payload.setup.tournamentLogo, undefined);
});

await test('anyone can read a snapshot (spectator access); unknown IDs are 404', async () => {
  const res = await api.call('GET', `/api/tournaments/${T}`);
  assert.equal(res.status, 200);
  assert.equal((await json(res)).revision, 1);
  assert.equal((await api.call('GET', '/api/tournaments/00000000-0000-0000-0000-000000000000')).status, 404);
});

await test('status reports revision and connections', async () => {
  const body = await json(await api.call('GET', `/api/tournaments/${T}/status`));
  assert.equal(body.exists, true);
  assert.equal(body.revision, 1);
  assert.ok(Array.isArray(body.connections));
});

await test('tournament library lists the new tournament by name', async () => {
  const rows = await json(await api.call('GET', '/api/tournaments'));
  const row = rows.find(r => r.id === T);
  assert.ok(row, 'tournament missing from library');
  assert.equal(row.name, 'Contract Test Cup');
});

await test('discover ignores malformed IDs', async () => {
  const res = await api.call('POST', '/api/tournaments/discover', { body: { ids: [T, '../../etc', 'not-hex!'] } });
  assert.equal(res.status, 200);
  assert.ok((await json(res)).some(r => r.id === T));
});

await test('staff password check: wrong 403, right 200', async () => {
  assert.equal((await api.call('POST', `/api/tournaments/${T}/auth`, { body: { password: 'nope' } })).status, 403);
  assert.equal((await api.call('POST', `/api/tournaments/${T}/auth`, { body: { password: PASSWORD } })).status, 200);
});

await test('saves require the staff role and the correct password', async () => {
  assert.equal((await put(T, 1, payload(), {})).status, 403, 'no credentials');
  assert.equal((await put(T, 1, payload(), staffHeaders('wrong'))).status, 403, 'wrong password');
  assert.equal((await put(T, 1, payload(), { ...staffHeaders(), 'x-ksm-role': 'spectator' })).status, 403, 'spectator role');
  assert.equal((await put(T, 1, payload(), { ...staffHeaders(), 'x-ksm-role': 'director' })).status, 403, 'legacy role name');
  assert.equal((await json(await api.call('GET', `/api/tournaments/${T}`))).revision, 1, 'rejected writes must not change the revision');
});

let spectator, staffSocket;
await test('spectator WebSocket connects without a password and receives the record', async () => {
  spectator = await api.openSocket(T, { role: 'spectator', clientId: 'spec-1', name: 'TV A', court: 'A' });
  assert.equal(spectator.status, 101);
  const hello = await spectator.waitFor(m => m.type === 'connected');
  assert.equal(hello.record.revision, 1);
  assert.equal(hello.record.credentials, undefined);
});

await test('staff WebSocket requires the password', async () => {
  const bad = await api.openSocket(T, { role: 'staff', key: 'wrong', clientId: 'bad' });
  assert.notEqual(bad.status, 101);
  staffSocket = await api.openSocket(T, { role: 'staff', key: PASSWORD, clientId: 'court-a', name: 'Court A', court: 'A' });
  assert.equal(staffSocket.status, 101);
});

await test('presence broadcasts list connected devices with role and court', async () => {
  const msg = await spectator.waitFor(m => m.type === 'presence' && m.clients.some(c => c.clientId === 'court-a'));
  const courtA = msg.clients.find(c => c.clientId === 'court-a');
  assert.equal(courtA.role, 'staff');
  assert.equal(courtA.court, 'A');
  assert.ok(msg.clients.some(c => c.clientId === 'spec-1' && c.role === 'spectator'));
});

await test('staff flash messages broadcast with a timestamp; spectator and invalid messages are ignored', async () => {
  staffSocket.send(JSON.stringify({ type: 'flash', court: 'A', kind: 'encho', id: 'flash-1' }));
  for (const socket of [spectator, staffSocket]) {
    const flash = await socket.waitFor(m => m.type === 'flash' && m.id === 'flash-1');
    assert.deepEqual({ type: flash.type, court: flash.court, kind: flash.kind, id: flash.id }, { type: 'flash', court: 'A', kind: 'encho', id: 'flash-1' });
    assert.ok(Number.isFinite(Date.parse(flash.at)));
  }

  const invalid = [
    [spectator, JSON.stringify({ type: 'flash', court: 'A', kind: 'hikiwake', id: 'spectator-flash' }), 'spectator-flash'],
    [staffSocket, JSON.stringify({ type: 'flash', court: 'D', kind: 'encho', id: 'bad-court' }), 'bad-court'],
    [staffSocket, JSON.stringify({ type: 'flash', court: 'A', kind: 'other', id: 'bad-kind' }), 'bad-kind'],
    [staffSocket, '{invalid json', 'bad-json'],
  ];
  for (const [socket, message, marker] of invalid) {
    const counts = [spectator, staffSocket].map(s => s.messages.filter(m => m.type === 'flash').length);
    socket.send(message);
    const barrierIndex = socket.messages.length;
    socket.send('ping');
    await socket.waitFor(m => m.type === 'pong' && socket.messages.indexOf(m) >= barrierIndex);
    assert.deepEqual([spectator, staffSocket].map(s => s.messages.filter(m => m.type === 'flash').length), counts);
    assert.ok(!spectator.messages.some(m => m.type === 'flash' && m.id === marker));
    assert.ok(!staffSocket.messages.some(m => m.type === 'flash' && m.id === marker));
  }
});

await test('court clock messages are staff-only, validated and never stored', async () => {
  const before = await json(await api.call('GET', `/api/tournaments/${T}`));
  const stored = LIVE ? null : structuredClone([...api.storage(T).map]);
  for (const [court, state] of [['A', 'running'], ['A', 'stopped'], ['B', 'stopped'], ['B', 'off']]) {
    const start = [spectator, staffSocket].map(s => s.messages.length);
    staffSocket.send(JSON.stringify({ type: 'clock', court, source: 'device-1', state }));
    for (const [i, socket] of [spectator, staffSocket].entries()) {
      const clock = await socket.waitFor(m => m.type === 'clock' && socket.messages.indexOf(m) >= start[i]);
      assert.deepEqual(Object.keys(clock).sort(), ['at', 'court', 'source', 'state', 'type']);
      assert.equal(clock.court, court);
      assert.equal(clock.source, 'device-1');
      assert.equal(clock.state, state);
      assert.ok(Number.isFinite(Date.parse(clock.at)));
    }
  }
  const ok = { type: 'clock', court: 'A', source: 'device-1', state: 'stopped' };
  const invalid = [
    [spectator, ok],
    [staffSocket, { ...ok, court: 'D' }],
    [staffSocket, { ...ok, state: 'paused' }],
    [staffSocket, { ...ok, state: true }],
    [staffSocket, { ...ok, state: null }],
    [staffSocket, { ...ok, source: '' }],
    [staffSocket, { ...ok, source: 'x'.repeat(41) }],
    [staffSocket, { ...ok, source: 7 }],
    [staffSocket, { type: 'clock', court: 'A', state: 'stopped' }],
    [staffSocket, { type: 'clock', court: 'A', stopped: true }],
    [staffSocket, { ...ok, extra: true }],
    [staffSocket, { ...ok, type: 'other' }],
    [staffSocket, [ok]],
  ];
  for (const [socket, message] of invalid) {
    const counts = [spectator, staffSocket].map(s => s.messages.filter(m => m.type === 'clock').length);
    socket.send(JSON.stringify(message));
    const barrier = socket.messages.length;
    socket.send('ping');
    await socket.waitFor(m => m.type === 'pong' && socket.messages.indexOf(m) >= barrier);
    assert.deepEqual([spectator, staffSocket].map(s => s.messages.filter(m => m.type === 'clock').length), counts, JSON.stringify(message));
  }
  assert.deepEqual(await json(await api.call('GET', `/api/tournaments/${T}`)), before);
  if (!LIVE) assert.deepEqual([...api.storage(T).map], stored, 'Clock traffic wrote durable storage');
});

await test('an accepted save increments the revision and is broadcast to every socket', async () => {
  const next = payload(); next.state.allMatches.Open[0].wp = ['M'];
  const res = await put(T, 1, next);
  assert.equal(res.status, 200);
  const body = await json(res);
  assert.equal(body.revision, 2);
  assert.equal(body.updatedBy.role, 'staff');
  assert.equal(body.updatedBy.court, 'A');
  for (const socket of [spectator, staffSocket]) {
    const msg = await socket.waitFor(m => m.type === 'snapshot' && m.record.revision === 2);
    assert.deepEqual(msg.record.payload.state.allMatches.Open[0].wp, ['M']);
  }
});

await test('a save based on a stale revision is rejected with 409 and the current record', async () => {
  const res = await put(T, 1, payload({ name: 'Should not win' }));
  assert.equal(res.status, 409);
  const body = await json(res);
  assert.equal(body.record.revision, 2);
  assert.deepEqual(body.record.payload.state.allMatches.Open[0].wp, ['M']);
  assert.equal((await json(await api.call('GET', `/api/tournaments/${T}`))).payload.setup.tName, 'Contract Test Cup');
});

await test('two simultaneous saves from the same revision: exactly one wins', async () => {
  const a = payload(); a.state.allMatches.Open[0].rp = ['K'];
  const b = payload(); b.state.allMatches.Open[0].rp = ['D'];
  const results = await Promise.all([put(T, 2, a), put(T, 2, b)]);
  const statuses = results.map(r => r.status).sort();
  assert.deepEqual(statuses, [200, 409], `got ${statuses}`);
  const now = await json(await api.call('GET', `/api/tournaments/${T}`));
  assert.equal(now.revision, 3);
});

await test('a body tournamentId that does not match the URL is rejected', async () => {
  const res = await api.call('PUT', `/api/tournaments/${T}`, { headers: staffHeaders(), body: { tournamentId: '11111111-1111-1111-1111-111111111111', revision: 3, payload: payload() } });
  assert.equal(res.status, 409);
  // The Durable Object checks this since the Worker stopped parsing records (Free plan CPU): same answer, nothing stored.
  assert.equal((await json(res)).error, 'Tournament ID mismatch');
  assert.equal((await json(await api.call('GET', `/api/tournaments/${T}`))).revision, 3);
});

await test('unusual tournament names save, load and reach the library', async () => {
  // The library row comes from the DO's x-ksm-library-entry header (URI-encoded JSON). Accents,
  // Japanese, emoji and even a lone surrogate (JSON.stringify escapes it) must save, load and list.
  for (const name of ['剣道大会 – Été 🥋', 'Broken \ud800 name']) {
    const { res: made, body: createdRecord } = await create({ payload: payload({ name }) });
    assert.equal(made.status, 200, name);
    const id = createdRecord.tournamentId;
    const loaded = await api.call('GET', `/api/tournaments/${id}`);
    assert.equal(loaded.status, 200, name);
    const record = await json(loaded);
    const saved = await put(id, record.revision, payload({ name }));
    assert.equal(saved.status, 200, name);
    assert.equal((await json(saved)).slug !== undefined, true, `${name}: slug added`);
    const rows = await json(await api.call('GET', '/api/tournaments'));
    const row = rows.find(r => r.id === id);
    assert.ok(row, `${name}: in the library`);
    if (!name.includes('Broken')) assert.equal(row.name, name);
  }
});

await test('integrity: a completed winner-required match cannot be Hikiwake', async () => {
  const res = await put(T, 3, payload({ matches: [final({ wp: [], rp: [], completedResult: { winner: 'Hikiwake', wp: [], rp: [] } })] }));
  assert.equal(res.status, 422);
});

await test('integrity: completedResult winner must agree with the score', async () => {
  const res = await put(T, 3, payload({ matches: [final({ completedResult: { winner: 'Chiba', wp: ['M'], rp: [] } })] }));
  assert.equal(res.status, 422);
  assert.match((await json(res)).integrityError.reason, /mismatch/);
});

await test('integrity: a completed elimination tie with no winner is rejected', async () => {
  const res = await put(T, 3, payload({ matches: [final({ wp: ['M'], rp: ['K'] })] }));
  assert.equal(res.status, 422);
});

await test('integrity: a valid completed final is accepted', async () => {
  const res = await put(T, 3, payload({ matches: [final({ completedResult: { winner: 'Aoki', wp: ['M'], rp: [] } })] }));
  assert.equal(res.status, 200);
  assert.equal((await json(res)).revision, 4);
});

await test('pool matches may legitimately end in Hikiwake', async () => {
  const res = await put(T, 4, payload({ matches: [{ division: 'Open', pool: 'A', type: 'individual', white: 'Aoki', red: 'Baba', wp: [], rp: [], done: true, completedResult: { winner: 'Hikiwake', wp: [], rp: [] } }] }));
  assert.equal(res.status, 200);
});

await test('deleting requires the staff password', async () => {
  assert.equal((await api.call('DELETE', `/api/tournaments/${T}`, { headers: { 'x-ksm-session-key': 'wrong' } })).status, 403);
  assert.equal((await api.call('GET', `/api/tournaments/${T}`)).status, 200);
});

await test('delete notifies sockets, removes the snapshot and the library entry', async () => {
  const res = await api.call('DELETE', `/api/tournaments/${T}`, { headers: { 'x-ksm-session-key': PASSWORD } });
  assert.equal(res.status, 200);
  created.splice(created.indexOf(T), 1);
  await spectator.waitFor(m => m.type === 'deleted');
  assert.equal((await api.call('GET', `/api/tournaments/${T}`)).status, 410);
  const rows = await json(await api.call('GET', '/api/tournaments'));
  assert.ok(!rows.some(r => r.id === T));
});

if (!LIVE) await test('legacy print slug remains accessible through its tournament ID', async () => {
  const {body} = await create();
  const id = body.tournamentId;
  const storage = api.storage('__ksm_library__');
  const registry = await storage.get('slugRegistry');
  registry.owners.print = id;
  registry.current[id] = 'print';
  await storage.put('slugRegistry', registry);
  assert.equal((await json(await api.call('GET', `/api/tournaments/${id}`))).slug, 'print');
  assert.equal((await api.call('GET', `/t/${id}`)).status, 200);
  assert.equal((await api.call('GET', `/t/${id}/court/a`)).status, 200);
  // Reserved-root routing must not redirect the ID URL back to /print.
  assert.equal((await api.call('GET', `/t/${id}`)).headers.get('location'), null);
});

await test('slugs: unique claims, reserved roots, rename aliases and tombstones', async () => {
  const stamp = crypto.randomUUID().slice(0,8);
  const slug = `links-${stamp}`;
  const a = await create({slug});
  assert.equal(a.res.status,200);
  assert.equal(a.body.slug,slug);
  const id = a.body.tournamentId;
  const lookup = async value => api.call('GET',`/api/slugs/${value}`);
  const rename = async (value, headers=staffHeaders()) => api.call('POST',`/api/tournaments/${id}/slug`,{headers,body:{slug:value}});
  assert.equal((await create({slug})).res.status,409);
  for (const value of ['api','t','print','privacy','overlay','assets','icons','index.html','service-worker.js','tv','UPPER','bad--slug','-bad','bad-', 'a'.repeat(81)]) {
    assert.equal((await create({slug:value})).res.status,400,value);
    assert.equal((await rename(value)).status,400,value);
  }
  assert.equal((await rename(`renamed-${stamp}`,{})).status,403);
  const newSlug = `renamed-${stamp}`;
  assert.equal((await rename(newSlug)).status,200);
  assert.deepEqual(await json(await lookup(slug)),{id,slug:newSlug});
  assert.deepEqual(await json(await lookup(newSlug)),{id,slug:newSlug});
  const alias=await api.call('GET',`/${slug}/tv/b?red=left`);
  assert.equal(alias.status,308);
  assert.equal(alias.headers.get('location'),`/${newSlug}/tv/b?red=left`);
  assert.equal((await create({slug})).res.status,409);
  // Snapshot replay cannot overwrite the server-owned name.
  const current = await json(await api.call('GET',`/api/tournaments/${id}`));
  const saved = await api.call('PUT',`/api/tournaments/${id}`,{headers:staffHeaders(),body:{...current,slug,payload:current.payload}});
  assert.equal((await json(saved)).slug,newSlug);
  assert.equal((await api.call('DELETE',`/api/tournaments/${id}`,{headers:staffHeaders()})).status,200);
  for (const value of [slug,newSlug]) {
    assert.equal((await lookup(value)).status,410);
    assert.equal((await api.call('GET',`/${value}/court/a`)).status,410);
    assert.equal((await create({slug:value})).res.status,409);
  }
  // Two creates racing for the same name have exactly one winner.
  const results=await Promise.all([create({slug:`race-${stamp}`}),create({slug:`race-${stamp}`})]);
  assert.deepEqual(results.map(r=>r.res.status).sort(),[200,409]);
});

await test('a tournament may reserve five names, reuse its aliases, and never release them on deletion', async () => {
  const stem='limited-'+Date.now();
  const a=await create({slug:stem});
  assert.equal(a.res.status,200);
  const id=a.body.tournamentId;
  const rename=value=>api.call('POST',`/api/tournaments/${id}/slug`,{headers:staffHeaders(),body:{slug:value}});
  for(let i=2;i<=5;i++)assert.equal((await rename(stem+'-'+i)).status,200);
  const denied=await rename(stem+'-6');
  assert.equal(denied.status,409);
  assert.equal((await json(denied)).code,'slug-limit');
  assert.equal((await api.call('GET',`/api/slugs/${stem}-6`)).status,404);
  assert.equal((await rename(stem)).status,200);
  assert.equal((await create({slug:stem+'-6'})).res.status,200);
  await api.call('DELETE',`/api/tournaments/${id}`,{headers:staffHeaders()});
  for(const name of [stem,...[2,3,4,5].map(i=>stem+'-'+i)]) {
    assert.equal((await api.call('GET',`/api/slugs/${name}`)).status,410);
    assert.equal((await create({slug:name})).res.status,409);
  }
});

await test('new screen paths resolve by ID and slug, preserve alias suffixes, and reserve their names', async () => {
  const slug='screen-paths-'+Date.now();
  const {body}=await create({slug});
  const id=body.tournamentId;
  const renamed=slug+'-new';
  assert.equal((await api.call('POST',`/api/tournaments/${id}/slug`,{headers:staffHeaders(),body:{slug:renamed}})).status,200);
  for(const screen of ['overview','results','setup','registration','pools']) {
    for(const prefix of [`/t/${id}`,'/'+renamed]) {
      let assetPath;
      const assets=!LIVE&&api.durableObject(id).env.ASSETS;
      const original=assets&&assets.fetch;
      if(assets)assets.fetch=async request=>{assetPath=new URL(request.url).pathname;return original(request);};
      try {
        const response=await api.call('GET',prefix+'/'+screen);
        assert.equal(response.status,200,prefix+'/'+screen);
        if(assets)assert.equal(assetPath,'/',prefix+'/'+screen+' serves the app asset');
      } finally {if(assets)assets.fetch=original;}
    }
    const alias=await api.call('GET',`/${slug}/${screen}?option=kept`);
    assert.equal(alias.status,308);
    assert.equal(alias.headers.get('location'),`/${renamed}/${screen}?option=kept`);
    assert.equal((await api.call('GET',`/unknown-${slug}/${screen}`)).status,404);
    assert.equal((await create({slug:screen})).res.status,400,screen);
  }
});

await test('GET snapshot content-length matches its body or is absent', async () => {
  const {body}=await create();
  const response=await api.call('GET',`/api/tournaments/${body.tournamentId}`);
  assert.equal(response.status,200);
  const bytes=await response.arrayBuffer();
  const length=response.headers.get('content-length');
  assert.ok(length===null || Number(length)===bytes.byteLength);
});

if (!LIVE) {
  await test('successful PUT survives failed registry identity lookups without retrying the save', async () => {
    const {body}=await create();
    const id=body.tournamentId;
    const library=api.durableObject('__ksm_library__');
    const original=library.fetch;
    let revision=body.revision;
    try {
      for(const failure of ['response','throw']) {
        library.fetch=async function (request) {
          if(new URL(request.url).pathname.startsWith('/library/identity/')) {
            if(failure==='throw')throw new Error('Registry unavailable');
            return new Response('Registry unavailable',{status:503});
          }
          return original.call(this,request);
        };
        const response=await put(id,revision,payload({name:'Saved despite registry failure'}));
        assert.equal(response.status,200,failure);
        const saved=await json(response);
        assert.equal(saved.revision,++revision);
        assert.equal(Object.hasOwn(saved,'slug'),false);
        const stored=await api.storage(id).get('record');
        assert.equal(stored.revision,revision);
        assert.equal(stored.payload.setup.tName,'Saved despite registry failure');
      }
    } finally {library.fetch=original;}
  });

  await test('registry identity deletion still returns 410 after a successful snapshot', async () => {
    const {body}=await create();
    const library=api.durableObject('__ksm_library__');
    const original=library.fetch;
    library.fetch=async function (request) {
      return new URL(request.url).pathname.startsWith('/library/identity/')
        ? new Response('Tournament deleted',{status:410}) : original.call(this,request);
    };
    try {
      const response=await api.call('GET',`/api/tournaments/${body.tournamentId}`);
      assert.equal(response.status,410);
      assert.equal(await response.text(),'Tournament deleted');
    } finally {library.fetch=original;}
  });

  await test('decorated snapshot drops the original body length and encoding', async () => {
    const {body}=await create();
    const object=api.durableObject(body.tournamentId);
    const original=object.fetch;
    object.fetch=async function (request) {
      const response=await original.call(this,request);
      if(request.method!=='GET'||new URL(request.url).pathname!=='/snapshot')return response;
      const text=await response.text();
      const headers=new Headers(response.headers);
      headers.set('content-length',String(Buffer.byteLength(text)));
      headers.set('content-encoding','identity');
      return new Response(text,{status:response.status,headers});
    };
    try {
      const response=await api.call('GET',`/api/tournaments/${body.tournamentId}`);
      assert.equal(response.status,200);
      assert.equal(response.headers.get('content-length'),null);
      assert.equal(response.headers.get('content-encoding'),null);
      assert.equal((await json(response)).slug,body.slug);
    } finally {object.fetch=original;}
  });

  await test('static files and reserved pages never query the slug registry', async () => {
    const library=api.durableObject('__ksm_library__');
    const original=library.fetch;
    library.fetch=async()=>{throw new Error('Unexpected registry request for a static path');};
    try {
      for(const path of ['/assets/app-hash.js','/icons/icon-192.png','/app.js','/service-worker.js','/privacy','/index.html','/overlay']) {
        const response=await api.call('GET',path);
        assert.equal(response.status,200,path);
        assert.equal(await response.text(),'static asset',path);
      }
    } finally {library.fetch=original;}
  });

  await test('failed bootstrap releases its claim and rolls back record and credentials', async () => {
    const slug='failed-bootstrap-'+Date.now();
    const original=TournamentState.prototype.issueStaffSession;
    let failedId;
    TournamentState.prototype.issueStaffSession=async function () {
      failedId=(await this.state.storage.get('record')).tournamentId;
      throw new Error('Injected session storage failure after claim');
    };
    try {
      assert.equal((await create({slug})).res.status,500);
    } finally { TournamentState.prototype.issueStaffSession=original; }
    assert.equal((await api.call('GET',`/api/slugs/${slug}`)).status,404);
    assert.equal(await api.storage(failedId).get('record'),undefined);
    assert.equal(await api.storage(failedId).get('staffPasswordHash'),undefined);
    assert.equal((await create({slug})).res.status,200);
  });

  await test('admin reset requires KSM_RESET_KEY and wipes every tournament', async () => {
    const { body } = await create();
    assert.equal((await api.call('DELETE', '/api/admin/reset', { headers: { 'x-ksm-reset-key': 'wrong' } })).status, 403);
    const res = await api.call('DELETE', '/api/admin/reset', { headers: { 'x-ksm-reset-key': RESET_KEY } });
    assert.equal(res.status, 200);
    assert.equal((await api.call('GET', `/api/tournaments/${body.tournamentId}`)).status, 404);
    assert.deepEqual(await json(await api.call('GET', '/api/tournaments')), []);
    created.length = 0;
  });
}

for (const socket of [spectator, staffSocket]) await socket?.close?.();
for (const id of created) await api.call('DELETE', `/api/tournaments/${id}`, { headers: { 'x-ksm-session-key': PASSWORD } });
console.log(`${passed} contract checks passed`);
