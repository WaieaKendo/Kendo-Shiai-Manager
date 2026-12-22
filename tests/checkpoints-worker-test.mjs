// #261 PR 1: automatic restore points in the tournament Durable Object (src-worker.js TournamentState).
//
// Runs the real src-worker.js in-process (tests/lib/worker-runtime.mjs). On every PUT /snapshot the
// DO asks app/engine/checkpoints.ts stageChanges(stored, incoming) and keeps one point per stage:
// - storage 'checkpoint:<id>' holds a record (before-generate: the record the save replaces;
//   division-start / division-finish: the saved record), and 'checkpoints' is the index
//   [{ id, kind, division, revision, takenAt, finishedMatches }];
// - retention: the newest before-generate and the last division-finish of each division are always
//   kept (even past 12); the others go oldest first down to 12 in all, but the 3 newest stay;
// - #129's 24 h regenerate point ('restorePoint') is listed with them (kind before-generate, one
//   entry, not a second copy) and keeps its Undo behaviour (tests/restore-point-test.mjs); when it
//   is replaced, undone or expires it stays a stored before-generate point under its id;
// - a restore by id first keeps the record it overwrites (kind before-restore);
// - GET /api/tournaments/<id>/checkpoints ({ checkpoints: [...] }) needs write access (staff session,
//   Auth0 director/admin); spectators get 403;
// - POST /restore-point { revision, restorePointId: <checkpoint id> } writes it back as revision + 1
//   with `restored`, broadcasts it; a stale revision is 409, an unknown id 404;
// - Delete tournament and the admin reset leave no checkpoint:* key; a record near the 2 MB value
//   limit still saves (its point is skipped or refused, never the save).
// Run it with `node --experimental-strip-types tests/checkpoints-worker-test.mjs` (tests/run-all.mjs does).
import assert from 'node:assert/strict';
import { createInProcessApi } from './lib/worker-runtime.mjs';
import { mockAuth0 } from './lib/mock-auth0.mjs';

const PASSWORD = 'checkpoint-pass';
const VALUE_LIMIT = 2 * 1024 * 1024;  // Durable Object storage: 2 MB per value
let passed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); passed++; }
  catch (err) { console.log(`FAIL ${name}\n     ${err.stack?.split('\n').slice(0, 4).join('\n     ')}`); process.exitCode = 1; }
}
const body = async res => { const text = await res.text(); try { return JSON.parse(text); } catch { return text; } };
const pool = (division, i, done) => ({ division, pool: 'A', type: 'individual', white: `${division} W${i}`, red: `${division} R${i}`, wp: done ? ['M'] : [], rp: [], done });
const final = (division, done) => ({ division, type: 'individual', championship: true, position: 'Final', white: `${division} W0`, red: `${division} W1`, wp: done ? ['M'] : [], rp: [], done });
// divisions: { Open: { done: 0..3, final: bool } }; generated false has no matches yet.
function tourney({ generated = true, name = 'Taikai', divisions = { Open: {} }, notes } = {}) {
  const allMatches = {};
  if (generated) for (const [d, { done = 0, final: f = false }] of Object.entries(divisions)) allMatches[d] = [0, 1, 2].map(i => pool(d, i, i < done)).concat(final(d, f));
  return { schemaVersion: '1.1', engineVersion: '4.1.0', setup: { tName: name, ...(notes ? { notes } : {}) }, state: { generated, allMatches } };
}
const registered = tourney({ generated: false, name: 'Registered' });
const checkpointKeys = storage => [...storage.map.keys()].filter(k => k.startsWith('checkpoint:'));
const label = e => (e.division ? `${e.kind}:${e.division}` : e.kind);

async function withApi(options, fn) { return fn(await createInProcessApi(options)); }

// ---------------------------------------------------------------------------
// Staff-key mode (no Auth0)
// ---------------------------------------------------------------------------
await withApi({}, async api => {
  const staff = (key, extra = {}) => ({ 'x-ksm-role': 'staff', 'x-ksm-session-key': key, 'x-ksm-client-id': 'director-tab', 'x-ksm-client-name': 'Director', ...extra });
  async function create(payload = registered) {
    const res = await api.call('POST', '/api/tournaments', { body: { staffPassword: PASSWORD, engineVersion: '4.1.0', payload } });
    assert.equal(res.status, 200);
    return { id: (await body(res)).tournamentId, token: res.headers.get('x-ksm-session-token') };
  }
  const put = (t, revision, payload, extra = {}) => api.call('PUT', `/api/tournaments/${t.id}`, { headers: staff(t.token), body: { tournamentId: t.id, revision, engineVersion: '4.1.0', payload, ...extra } });
  const revisionOf = async t => (await body(await api.call('GET', `/api/tournaments/${t.id}`))).revision;
  // Saves each payload on the current revision; returns the last revision written.
  async function saveAll(t, payloads) {
    for (const p of payloads) { const res = await put(t, await revisionOf(t), p); assert.equal(res.status, 200, JSON.stringify(await body(res))); }
    return revisionOf(t);
  }
  const list = (t, headers = staff(t.token)) => api.call('GET', `/api/tournaments/${t.id}/checkpoints`, { headers });
  const index = async t => (await api.storage(t.id).get('checkpoints')) || [];
  // A restore from the checkpoint list names its point with checkpoint: true; Undo regenerate (#129)
  // sends no flag and reaches only the live regenerate point.
  const restore = (t, revision, restorePointId, headers = staff(t.token)) => api.call('POST', `/api/tournaments/${t.id}/restore-point`, { headers, body: { revision, restorePointId, checkpoint: true } });
  const undo = (t, revision, restorePointId, headers = staff(t.token)) => api.call('POST', `/api/tournaments/${t.id}/restore-point`, { headers, body: { revision, restorePointId } });

  await test('each stage save keeps exactly one point; a retried or ordinary save keeps none', async () => {
    const t = await create();
    const storage = api.storage(t.id);
    assert.equal((await put(t, 1, tourney())).status, 200);  // Generate
    let points = await index(t);
    assert.deepEqual(points.map(label), ['before-generate']);
    assert.equal(points[0].revision, 1, 'before-generate keeps the record the save replaced');
    assert.equal(points[0].finishedMatches, 0);
    assert.ok(points[0].id && points[0].takenAt, JSON.stringify(points[0]));
    assert.deepEqual((await storage.get(`checkpoint:${points[0].id}`)).payload, registered);
    // The same Generate sent again (its first answer was lost) and an ordinary save: no point.
    assert.equal((await put(t, 2, tourney())).status, 200);
    assert.equal((await put(t, 3, tourney({ name: 'Renamed' }))).status, 200);
    assert.equal((await put(t, 3, tourney())).status, 409, 'a stale save');
    assert.equal((await index(t)).length, 1);
    // The first finished match of Open: division-start keeps the saved record.
    const started = tourney({ divisions: { Open: { done: 1 } } });
    assert.equal((await put(t, 4, started)).status, 200);
    points = await index(t);
    assert.deepEqual(points.map(label), ['before-generate', 'division-start:Open']);
    assert.equal(points[1].division, 'Open');
    assert.equal(points[1].revision, 5);
    assert.equal(points[1].finishedMatches, 1);
    assert.deepEqual((await storage.get(`checkpoint:${points[1].id}`)).payload, started);
    assert.equal((await put(t, 5, structuredClone(started))).status, 200, 'retry');
    assert.equal((await put(t, 6, tourney({ divisions: { Open: { done: 3 } } }))).status, 200, 'more matches');
    assert.equal((await index(t)).length, 2);
    // The Final: division-finish.
    const finished = tourney({ divisions: { Open: { done: 3, final: true } } });
    assert.equal((await put(t, 7, finished)).status, 200);
    assert.equal((await put(t, 8, finished)).status, 200, 'retry');
    points = await index(t);
    assert.deepEqual(points.map(label), ['before-generate', 'division-start:Open', 'division-finish:Open']);
    assert.equal(points[2].revision, 8);
    assert.equal(points[2].finishedMatches, 4);
    assert.deepEqual((await storage.get(`checkpoint:${points[2].id}`)).payload, finished);
    assert.deepEqual(checkpointKeys(storage).sort(), points.map(p => `checkpoint:${p.id}`).sort(), 'every index entry has its copy, and no copy is left without one');
    // The list route shows the same points.
    const res = await list(t);
    assert.equal(res.status, 200);
    assert.deepEqual((await body(res)).checkpoints.map(p => p.id).sort(), points.map(p => p.id).sort());
  });

  await test('retention: 12 points; the newest before-generate and each division\'s last finish survive', async () => {
    const divisions = Array.from({ length: 8 }, (_, d) => `D${d}`);
    const state = Object.fromEntries(divisions.map(d => [d, { done: 0, final: false }]));
    const t = await create();
    const saves = [tourney({ divisions: structuredClone(state) })];  // Generate
    for (const d of divisions) {
      state[d] = { done: 1, final: false }; saves.push(tourney({ divisions: structuredClone(state) }));
      state[d] = { done: 3, final: true }; saves.push(tourney({ divisions: structuredClone(state) }));
    }
    await saveAll(t, saves);  // 17 stages: BG, then start and finish of D0..D7
    let points = await index(t);
    assert.equal(points.length, 12, points.map(label).join(', '));
    const kept = points.map(label).sort();
    assert.deepEqual(kept, ['before-generate', ...divisions.map(d => `division-finish:${d}`), 'division-start:D5', 'division-start:D6', 'division-start:D7'].sort());
    assert.equal(checkpointKeys(api.storage(t.id)).length, 12, 'a dropped point left its copy behind');
    const firstFinishD0 = points.find(p => label(p) === 'division-finish:D0').id;
    // D0's Final reopened and finished again: the new finish is protected, the old one is not (and is the oldest).
    state.D0 = { done: 3, final: false };
    await saveAll(t, [tourney({ divisions: structuredClone(state) })]);
    state.D0 = { done: 3, final: true };
    await saveAll(t, [tourney({ divisions: structuredClone(state) })]);
    points = await index(t);
    assert.equal(points.length, 12);
    assert.equal(points.some(p => p.id === firstFinishD0), false, 'the earlier D0 finish was kept over newer points');
    assert.equal(points.filter(p => label(p) === 'division-finish:D0').length, 1);
    assert.ok(points.some(p => label(p) === 'before-generate'), 'the only before-generate was dropped');
    assert.equal(checkpointKeys(api.storage(t.id)).length, 12);
  });

  await test('the list needs write access: spectators, no key and a wrong key are refused', async () => {
    const t = await create();
    await put(t, 1, tourney());
    const ok = await list(t);
    assert.equal(ok.status, 200);
    assert.equal((await body(ok)).checkpoints.length, 1);
    for (const headers of [{}, { 'x-ksm-role': 'spectator' }, { 'x-ksm-role': 'spectator', 'x-ksm-session-key': t.token }, staff('')]) {
      assert.equal((await list(t, headers)).status, 403, JSON.stringify(headers));
    }
    const wrong = await list(t, staff('ksmst_not-a-session'));
    assert.ok([401, 403].includes(wrong.status), String(wrong.status));
  });

  await test('restore by id writes the point as revision + 1 with `restored` and broadcasts it', async () => {
    const t = await create();
    const started = tourney({ divisions: { Open: { done: 1 } } });
    await saveAll(t, [tourney(), started, tourney({ divisions: { Open: { done: 3 } } }), tourney({ divisions: { Open: { done: 3 } }, name: 'Later' })]);
    const points = await index(t);
    const start = points.find(p => label(p) === 'division-start:Open');
    assert.ok(start, points.map(label).join(', '));
    const current = await revisionOf(t);
    const court = await api.openSocket(t.id, { role: 'spectator', clientId: 'court-a' });
    const res = await restore(t, current, start.id, staff(t.token, { 'x-ksm-client-id': 'admin-phone', 'x-ksm-client-name': 'Admin phone' }));
    assert.equal(res.status, 200, JSON.stringify(await body(res.clone())));
    const record = await body(res);
    assert.equal(record.revision, current + 1);
    assert.deepEqual(record.payload, started);
    assert.equal(record.updatedBy.name, 'Admin phone');
    assert.equal(record.restored.revision, current + 1);
    assert.equal(record.restored.fromRevision, start.revision);
    assert.deepEqual((await api.storage(t.id).get('record')).payload, started);
    const message = await court.waitFor(m => m.type === 'snapshot' && m.record.revision === current + 1);
    assert.deepEqual(message.record.payload, started);
    await court.close();
    // The before-generate point goes back to registration.
    const generate = points.find(p => label(p) === 'before-generate');
    const back = await restore(t, current + 1, generate.id);
    assert.equal(back.status, 200);
    assert.deepEqual((await body(back)).payload, registered);
  });

  await test('restore by id: a stale revision is 409 with the record, an unknown id 404; neither writes', async () => {
    const t = await create();
    const current = await saveAll(t, [tourney(), tourney({ divisions: { Open: { done: 1 } } })]);
    const [point] = await index(t);
    assert.ok(point, 'no point was kept');
    const stale = await restore(t, current - 1, point.id);
    assert.equal(stale.status, 409);
    assert.equal((await body(stale)).record.revision, current);
    const unknown = await restore(t, current, 'no-such-point');
    assert.equal(unknown.status, 404);
    assert.equal(await revisionOf(t), current, 'a refused restore wrote a revision');
    assert.equal((await restore(t, current, point.id, { 'x-ksm-role': 'spectator' })).status, 403);
  });

  await test("#129's regenerate point is in the list once and Undo regenerate still works", async () => {
    const played = tourney({ divisions: { Open: { done: 2 } } });
    const t = await create();
    const current = await saveAll(t, [tourney(), played]);
    const before = (await index(t)).length;
    assert.equal(before, 2, 'Generate and the start of Open');
    assert.equal((await put(t, current, tourney(), { restorePoint: 'regenerate', restorePointId: 'regen-1' })).status, 200);
    const shown = (await body(await api.call('GET', `/api/tournaments/${t.id}/status`, { headers: staff(t.token) }))).restorePoint;
    assert.equal(shown.id, 'regen-1');
    const listed = (await body(await list(t))).checkpoints;
    const regen = listed.filter(p => p.id === 'regen-1');
    assert.equal(regen.length, 1, JSON.stringify(listed));
    assert.equal(regen[0].kind, 'before-generate');
    assert.equal(regen[0].revision, current);
    assert.equal(regen[0].finishedMatches, 2);
    assert.equal(listed.filter(p => p.kind === 'before-generate').length, 2, 'the regenerate was kept twice, or the first Generate dropped');
    // Undo regenerate as before (#129): the played draw comes back.
    const res = await undo(t, current + 1, 'regen-1');
    assert.equal(res.status, 200);
    assert.deepEqual((await body(res)).payload, played);
    assert.equal(await api.storage(t.id).get('restorePoint'), undefined);
  });

  // Review findings (#261 PR 1).
  const DAY = 24 * 60 * 60 * 1000;
  const consistent = async t => {
    const ids = (await index(t)).map(p => `checkpoint:${p.id}`).sort();
    assert.deepEqual(checkpointKeys(api.storage(t.id)).sort(), ids, 'index and copies differ');
  };

  await test('the pre-regenerate point outlives a second regenerate, Undo and the 24 h expiry; listed once', async () => {
    const played = tourney({ divisions: { Open: { done: 2 } } });
    const t = await create();
    let current = await saveAll(t, [tourney(), played]);
    assert.equal((await put(t, current, tourney(), { restorePoint: 'regenerate', restorePointId: 'regen-1' })).status, 200);
    let listed = (await body(await list(t))).checkpoints;
    assert.equal(listed.filter(p => p.id === 'regen-1').length, 1, JSON.stringify(listed));
    // A second regenerate replaces #129's point: the first stays a checkpoint with the played draw.
    current = await revisionOf(t);
    const regenerated = tourney({ name: 'Second draw' });
    assert.equal((await put(t, current, regenerated, { restorePoint: 'regenerate', restorePointId: 'regen-2' })).status, 200);
    assert.equal((await api.storage(t.id).get('restorePoint')).id, 'regen-2');
    listed = (await body(await list(t))).checkpoints;
    assert.equal(listed.filter(p => p.id === 'regen-1').length, 1, JSON.stringify(listed.map(label)));
    assert.equal(listed.filter(p => p.id === 'regen-2').length, 1, JSON.stringify(listed.map(label)));
    assert.deepEqual((await api.storage(t.id).get('checkpoint:regen-1'))?.payload, played, 'the first regenerate lost its point');
    // Undo regenerate (#129) of the second: its point stays listed as a checkpoint.
    current = await revisionOf(t);
    assert.equal((await undo(t, current, 'regen-2')).status, 200);
    assert.equal(await api.storage(t.id).get('restorePoint'), undefined);
    listed = (await body(await list(t))).checkpoints;
    assert.equal(listed.filter(p => p.id === 'regen-2').length, 1, 'the undone regenerate lost its point');
    assert.deepEqual((await api.storage(t.id).get('checkpoint:regen-2'))?.payload, tourney(), 'regen-2 keeps the record before it');
    await consistent(t);
    // The 24 h expiry: the point is no longer #129's, but stays a checkpoint and restores.
    const u = await create();
    current = await saveAll(u, [tourney(), played]);
    assert.equal((await put(u, current, tourney(), { restorePoint: 'regenerate', restorePointId: 'regen-x' })).status, 200);
    const clk = { now: Date.now() + DAY + 1000 };
    api.durableObject(u.id).now = () => clk.now;
    // (The staff session token expired with it: the password is the key here.)
    const late = await list(u, staff(PASSWORD));
    assert.equal(late.status, 200, JSON.stringify(await body(late.clone())));
    listed = (await body(late)).checkpoints;
    assert.equal(listed.filter(p => p.id === 'regen-x').length, 1, 'the expired regenerate point was lost');
    assert.equal(await api.storage(u.id).get('restorePoint'), undefined);
    const stale = await undo(u, current + 1, 'regen-x', staff(PASSWORD));
    assert.equal(stale.status, 404, 'Undo regenerate reached an expired point');
    const back = await restore(u, current + 1, 'regen-x', staff(PASSWORD));
    assert.equal(back.status, 200, JSON.stringify(await body(back.clone())));
    assert.deepEqual((await body(back)).payload, played);
  });

  await test('an older regenerate point: Undo (no flag) is 409 while a newer regenerate is live; a checkpoint restore is 200', async () => {
    const t = await create();
    const played = tourney({ divisions: { Open: { done: 2 } } });
    let current = await saveAll(t, [tourney(), played]);
    await put(t, current, tourney(), { restorePoint: 'regenerate', restorePointId: 'old' });
    current = await revisionOf(t);
    await put(t, current, tourney({ name: 'Again' }), { restorePoint: 'regenerate', restorePointId: 'new' });
    current = await revisionOf(t);
    const res = await undo(t, current, 'old');
    assert.equal(res.status, 409);
    assert.equal((await body(res)).code, 'restore-point-changed');
    assert.equal(await revisionOf(t), current);
    // Chosen from the checkpoint list, the older point restores (the director picked it, not an Undo).
    const picked = await restore(t, current, 'old');
    assert.equal(picked.status, 200, JSON.stringify(await body(picked.clone())));
    assert.deepEqual((await body(picked)).payload, played);
  });

  await test('restore by id keeps the record it overwrites as a before-restore point', async () => {
    const t = await create();
    const started = tourney({ divisions: { Open: { done: 1 } } });
    const later = tourney({ divisions: { Open: { done: 3 } }, name: 'Later' });
    const current = await saveAll(t, [tourney(), started, later]);
    const start = (await index(t)).find(p => label(p) === 'division-start:Open');
    assert.equal((await restore(t, current, start.id)).status, 200);
    const points = await index(t);
    const saved = points.filter(p => p.kind === 'before-restore');
    assert.equal(saved.length, 1, points.map(label).join(', '));
    assert.equal(saved[0].revision, current);
    assert.deepEqual((await api.storage(t.id).get(`checkpoint:${saved[0].id}`))?.payload, later);
    await consistent(t);
    // The restore can itself be undone.
    const back = await restore(t, current + 1, saved[0].id);
    assert.equal(back.status, 200);
    assert.deepEqual((await body(back)).payload, later);
  });

  await test('retention with 20 finished divisions: protected points exceed 12, the 3 newest others stay', async () => {
    const divisions = Array.from({ length: 20 }, (_, d) => `D${d}`);
    const state = Object.fromEntries(divisions.map(d => [d, { done: 0, final: false }]));
    const t = await create();
    const saves = [tourney({ divisions: structuredClone(state) })];
    for (const d of divisions) {
      state[d] = { done: 1, final: false }; saves.push(tourney({ divisions: structuredClone(state) }));
      state[d] = { done: 3, final: true }; saves.push(tourney({ divisions: structuredClone(state) }));
    }
    await saveAll(t, saves);
    const kept = (await index(t)).map(label).sort();
    assert.deepEqual(kept, ['before-generate', ...divisions.map(d => `division-finish:${d}`), 'division-start:D17', 'division-start:D18', 'division-start:D19'].sort());
    await consistent(t);
    // A new unprotected point is never evicted on creation.
    const current = await revisionOf(t);
    const start = (await index(t)).find(p => label(p) === 'division-start:D0');
    assert.equal(start, undefined);
    const d19 = (await index(t)).find(p => label(p) === 'division-start:D19');
    assert.equal((await restore(t, current, d19.id)).status, 200);
    const after = (await index(t)).map(label);
    assert.equal(after.filter(l => l === 'before-restore').length, 1, after.join(', '));
    assert.equal(after.length, 24, after.join(', '));
    assert.ok(after.includes('division-start:D19') && after.includes('division-start:D18'), after.join(', '));
    await consistent(t);
  });

  await test('an unknown id is 404 while #129 has a live point', async () => {
    const t = await create();
    const current = await saveAll(t, [tourney(), tourney({ divisions: { Open: { done: 1 } } })]);
    await put(t, current, tourney(), { restorePoint: 'regenerate', restorePointId: 'live' });
    const res = await restore(t, current + 1, 'no-such-point');
    assert.equal(res.status, 404, JSON.stringify(await body(res.clone())));
    assert.equal((await body(res)).code, 'no-restore-point');
    assert.equal(await revisionOf(t), current + 1);
    assert.ok(await api.storage(t.id).get('restorePoint'));
  });

  await test('a failing checkpoint read never fails a save that was committed', async () => {
    const t = await create();
    const storage = api.storage(t.id), original = storage.get.bind(storage);
    storage.get = async key => { if (key === 'checkpoints') throw new Error('storage read failed'); return original(key); };
    try {
      const res = await put(t, 1, tourney());
      assert.equal(res.status, 200, String(await body(res)).slice(0, 200));
    } finally { storage.get = original; }
    assert.equal(await revisionOf(t), 2);
  });

  await test('a failing stale-copy delete leaves index and copies consistent', async () => {
    const divisions = Array.from({ length: 8 }, (_, d) => `D${d}`);
    const state = Object.fromEntries(divisions.map(d => [d, { done: 0, final: false }]));
    const t = await create();
    const saves = [tourney({ divisions: structuredClone(state) })];
    for (const d of divisions) {
      state[d] = { done: 1, final: false }; saves.push(tourney({ divisions: structuredClone(state) }));
      state[d] = { done: 3, final: true }; saves.push(tourney({ divisions: structuredClone(state) }));
    }
    await saveAll(t, saves);
    state.D0 = { done: 3, final: false };
    await saveAll(t, [tourney({ divisions: structuredClone(state) })]);
    const storage = api.storage(t.id), original = storage.delete.bind(storage);
    storage.delete = async key => { if (String(key).startsWith('checkpoint:')) throw new Error('delete failed'); return original(key); };
    try {
      state.D0 = { done: 3, final: true };
      await saveAll(t, [tourney({ divisions: structuredClone(state) })]);
    } finally { storage.delete = original; }
    await consistent(t);
  });

  // Second review (#261 PR 1).
  // Makes every transaction that writes the checkpoint index fail (rolled back, as in Workers).
  const failCheckpointWrites = storage => {
    const original = storage.transaction.bind(storage);
    const keys = k => (k && typeof k === 'object' ? Object.keys(k) : [k]);
    storage.transaction = fn => original(tx => fn({ get: k => tx.get(k), delete: k => tx.delete(k), put: (k, v) => { if (keys(k).includes('checkpoints')) throw new Error('checkpoint write failed'); return tx.put(k, v); } }));
    return () => { storage.transaction = original; };
  };
  const regenerate = async (t, id, payload = tourney({ name: `Draw ${id}` })) => {
    const res = await put(t, await revisionOf(t), payload, { restorePoint: 'regenerate', restorePointId: id });
    assert.equal(res.status, 200, JSON.stringify(await body(res)));
  };

  await test('a stale Undo regenerate (no flag) never restores a retired point: the #129 answers stay', async () => {
    const played = tourney({ divisions: { Open: { done: 2 } } });
    // Undone, then the same Undo again (another device): 404, the later work stays.
    const t = await create();
    await saveAll(t, [tourney(), played]);
    await regenerate(t, 'A');
    assert.equal((await undo(t, await revisionOf(t), 'A')).status, 200);
    const later = tourney({ divisions: { Open: { done: 3 } }, name: 'Later' });
    let current = await saveAll(t, [later]);
    let res = await undo(t, current, 'A');
    assert.equal(res.status, 404, 'a stale Undo restored the undone point');
    assert.equal((await body(res)).code, 'no-restore-point');
    assert.equal(await revisionOf(t), current);
    assert.deepEqual((await api.storage(t.id).get('record')).payload, later);
    // A -> B -> C: Undo of A is 409 while C is live, 404 once C is undone.
    const u = await create();
    await saveAll(u, [tourney(), played]);
    for (const id of ['A', 'B', 'C']) await regenerate(u, id);
    current = await revisionOf(u);
    res = await undo(u, current, 'A');
    assert.equal(res.status, 409);
    assert.equal((await body(res)).code, 'restore-point-changed');
    assert.equal((await undo(u, current, 'C')).status, 200);
    current = await revisionOf(u);
    res = await undo(u, current, 'A');
    assert.equal(res.status, 404);
    assert.equal((await body(res)).code, 'no-restore-point');
    assert.equal(await revisionOf(u), current);
    // After 24 h: 410 once, then 404 (as #129), never 200.
    const w = await create();
    await saveAll(w, [tourney(), played]);
    await regenerate(w, 'X');
    current = await revisionOf(w);
    api.durableObject(w.id).now = () => Date.now() + DAY + 1000;
    res = await undo(w, current, 'X', staff(PASSWORD));
    assert.equal(res.status, 410);
    assert.equal((await body(res)).code, 'restore-point-expired');
    res = await undo(w, current, 'X', staff(PASSWORD));
    assert.equal(res.status, 404);
    assert.equal(await revisionOf(w), current);
    // Each retired point is still a checkpoint and restores with the flag.
    res = await restore(w, current, 'X', staff(PASSWORD));
    assert.equal(res.status, 200, JSON.stringify(await body(res.clone())));
    assert.deepEqual((await body(res)).payload, played);
    assert.equal((await restore(u, await revisionOf(u), 'A')).status, 200);
    assert.equal((await restore(t, await revisionOf(t), 'A')).status, 200);
    // With the flag, the live point is restored too (it is in the list), and an unknown id is 404.
    const v = await create();
    await saveAll(v, [tourney(), played]);
    await regenerate(v, 'L');
    assert.equal((await restore(v, await revisionOf(v), 'nope')).status, 404);
    res = await restore(v, await revisionOf(v), 'L');
    assert.equal(res.status, 200);
    assert.deepEqual((await body(res)).payload, played);
    assert.equal(await api.storage(v.id).get('restorePoint'), undefined);
  });

  await test('a failed checkpoint write never loses the regenerate point (alarm, replace, Undo)', async () => {
    const played = tourney({ divisions: { Open: { done: 2 } } });
    const kept = async (t, id) => (await api.storage(t.id).get('restorePoint'))?.id === id || (await index(t)).some(p => p.id === id);
    // The alarm: the point stays and the alarm is set again.
    const t = await create();
    await saveAll(t, [tourney(), played]);
    await regenerate(t, 'A');
    const storage = api.storage(t.id);
    const later = Date.now() + DAY + 1000;
    api.durableObject(t.id).now = () => later;
    let restoreWrites = failCheckpointWrites(storage);
    try { await api.durableObject(t.id).alarm(); } finally { restoreWrites(); }
    assert.equal((await storage.get('restorePoint'))?.id, 'A', 'the alarm deleted a point it could not keep');
    assert.ok((await storage.getAlarm()) > later, 'the alarm was not set again');
    await api.durableObject(t.id).alarm();
    assert.equal(await storage.get('restorePoint'), undefined);
    assert.ok((await index(t)).some(p => p.id === 'A'));
    await consistent(t);
    // A newer regenerate replaces it: the save goes through and the older point is not lost.
    const u = await create();
    await saveAll(u, [tourney(), played]);
    await regenerate(u, 'A');
    restoreWrites = failCheckpointWrites(api.storage(u.id));
    try { await regenerate(u, 'B'); } finally { restoreWrites(); }
    assert.ok(await kept(u, 'A'), 'the replaced point was lost');
    await consistent(u);
    // Undo regenerate: the undone point is not lost.
    const w = await create();
    await saveAll(w, [tourney(), played]);
    await regenerate(w, 'A');
    restoreWrites = failCheckpointWrites(api.storage(w.id));
    try { await undo(w, await revisionOf(w), 'A'); } finally { restoreWrites(); }
    assert.ok(await kept(w, 'A'), 'the undone point was lost');
    await consistent(w);
  });

  await test('a reused restorePointId is kept again under a fresh id when retired', async () => {
    const t = await create();
    const first = tourney({ divisions: { Open: { done: 2 } } });
    await saveAll(t, [tourney(), first]);
    await regenerate(t, 'dup');
    assert.equal((await undo(t, await revisionOf(t), 'dup')).status, 200);
    const second = tourney({ divisions: { Open: { done: 3 } }, name: 'Second' });
    await saveAll(t, [second]);
    await regenerate(t, 'dup');
    assert.equal((await undo(t, await revisionOf(t), 'dup')).status, 200);
    const regens = (await index(t)).filter(p => p.regenerate);
    assert.equal(regens.length, 2, JSON.stringify(regens));
    assert.equal(new Set(regens.map(p => p.id)).size, 2);
    const payloads = await Promise.all(regens.map(async p => (await api.storage(t.id).get(`checkpoint:${p.id}`))?.payload));
    assert.deepEqual(payloads.map(p => p.setup.tName).sort(), [first.setup.tName, second.setup.tName].sort());
    await consistent(t);
  });

  // Review of the Restore points list (#261 part 2).
  await test("a list restore of #129's live point keeps the replaced record as a before-restore point", async () => {
    const played = tourney({ divisions: { Open: { done: 2 } } });
    const redrawn = tourney({ name: 'Redrawn' });
    const t = await create();
    await saveAll(t, [tourney(), played]);
    await regenerate(t, 'live', redrawn);
    const current = await revisionOf(t);
    const res = await restore(t, current, 'live');
    const restored = await body(res);
    assert.equal(res.status, 200, JSON.stringify(restored));
    assert.deepEqual(restored.payload, played);
    assert.equal(restored.restored?.checkpoint, 'live', 'a list restore is named as one (other devices tell it from Undo regenerate)');
    const saved = (await index(t)).filter(p => p.kind === 'before-restore');
    assert.equal(saved.length, 1, (await index(t)).map(label).join(', '));
    assert.equal(saved[0].revision, current);
    assert.deepEqual((await api.storage(t.id).get(`checkpoint:${saved[0].id}`))?.payload, redrawn);
    await consistent(t);
    // Plain Undo regenerate (no flag) keeps no before-restore point, as before.
    const u = await create();
    await saveAll(u, [tourney(), played]);
    await regenerate(u, 'live', redrawn);
    assert.equal((await undo(u, await revisionOf(u), 'live')).status, 200);
    assert.equal((await index(u)).filter(p => p.kind === 'before-restore').length, 0);
  });

  await test('a list restore whose before-restore copy cannot be written is 503 and writes nothing', async () => {
    const played = tourney({ divisions: { Open: { done: 2 } } });
    // The live #129 point.
    const t = await create();
    await saveAll(t, [tourney(), played]);
    await regenerate(t, 'live');
    const current = await revisionOf(t);
    let restoreWrites = failCheckpointWrites(api.storage(t.id));
    let res;
    try { res = await restore(t, current, 'live'); } finally { restoreWrites(); }
    assert.equal(res.status, 503);
    assert.equal((await body(res)).code, 'restore-point-not-written');
    assert.equal(await revisionOf(t), current, 'the restore was written without its before-restore point');
    assert.equal((await api.storage(t.id).get('restorePoint'))?.id, 'live');
    await consistent(t);
    // A stored point (the entry path).
    const u = await create();
    const now = await saveAll(u, [tourney(), played]);
    const start = (await index(u)).find(p => label(p) === 'division-start:Open');
    restoreWrites = failCheckpointWrites(api.storage(u.id));
    try { res = await restore(u, now, start.id); } finally { restoreWrites(); }
    assert.equal(res.status, 503);
    assert.equal((await body(res)).code, 'restore-point-not-written');
    assert.equal(await revisionOf(u), now, 'the restore was written without its before-restore point');
    assert.equal((await index(u)).filter(p => p.kind === 'before-restore').length, 0);
    await consistent(u);
  });

  await test('a retired regenerate point is not pruned as it is stored (its takenAt is old)', async () => {
    const divisions = Array.from({ length: 14 }, (_, d) => `D${d}`);
    const state = Object.fromEntries(divisions.map(d => [d, { done: 0, final: false }]));
    const t = await create();
    let clk = Date.now();
    api.durableObject(t.id).now = () => (clk += 1000);
    await saveAll(t, [tourney({ divisions: structuredClone(state) })]);
    await regenerate(t, 'old', tourney({ divisions: structuredClone(state), name: 'Redrawn' }));
    // A later Generate (back to registration, then Generate), so 'old' is not the newest before-generate.
    await saveAll(t, [registered, tourney({ divisions: structuredClone(state) })]);
    const saves = [];
    for (const d of divisions) { state[d] = { done: 1, final: false }; saves.push(tourney({ divisions: structuredClone(state) })); }
    await saveAll(t, saves);
    assert.ok((await index(t)).length >= 12, 'the index is not full');
    clk += DAY;
    await api.durableObject(t.id).alarm();
    assert.equal(await api.storage(t.id).get('restorePoint'), undefined, 'the point was not retired');
    assert.ok((await index(t)).some(p => p.id === 'old'), 'the retired point was pruned as it was stored');
    await consistent(t);
  });

  await test('Delete tournament and the admin reset leave no checkpoint behind', async () => {
    const t = await create();
    await saveAll(t, [tourney(), tourney({ divisions: { Open: { done: 1 } } })]);
    assert.equal(checkpointKeys(api.storage(t.id)).length, 2, 'no points were kept to delete');
    assert.equal((await api.call('DELETE', `/api/tournaments/${t.id}`, { headers: staff(t.token) })).status, 200);
    assert.deepEqual([...api.storage(t.id).map.keys()], ['deletedAt']);
    assert.equal((await list(t)).status, 410);
    const u = await create();
    await saveAll(u, [tourney(), tourney({ divisions: { Open: { done: 1 } } })]);
    assert.equal(checkpointKeys(api.storage(u.id)).length, 2, 'no points were kept to reset');
    assert.equal((await api.call('DELETE', '/api/admin/reset', { headers: { 'x-ksm-reset-key': 'test-reset-key' } })).status, 200);
    assert.deepEqual([...api.storage(u.id).map.keys()], []);
  });

  await test('a record near the 2 MB value limit still saves; its point is skipped or refused cleanly', async () => {
    const t = await create();
    const storage = api.storage(t.id), original = storage.put.bind(storage);
    const size = value => Buffer.byteLength(JSON.stringify(value));
    // As Cloudflare: a value over the limit is refused, and a multi-key put writes nothing.
    storage.put = async (key, value) => {
      const entries = key && typeof key === 'object' ? Object.entries(key) : [[key, value]];
      for (const [k, v] of entries) if (size(v) > VALUE_LIMIT) throw new Error(`value too large: ${k} is ${size(v)} bytes`);
      return original(key, value);
    };
    try {
      assert.equal((await put(t, 1, tourney({ notes: 'x' }))).status, 200);  // Generate (a small point)
      // Pad the next save so its stored record is just under the limit: a copy with any metadata is over it.
      const overhead = size(await storage.get('record')) - 1;
      const big = tourney({ divisions: { Open: { done: 1 } }, notes: 'x'.repeat(VALUE_LIMIT - 64 - overhead) });
      const res = await put(t, 2, big);
      assert.equal(res.status, 200, String(await body(res)).slice(0, 200));
      const stored = await storage.get('record');
      assert.equal(stored.revision, 3);
      assert.ok(size(stored) <= VALUE_LIMIT && size(stored) > VALUE_LIMIT - 1024, `record is ${size(stored)} bytes`);
      // The earlier point is still there, and the index names only copies that exist.
      const points = await index(t);
      assert.ok(points.some(p => label(p) === 'before-generate'), JSON.stringify(points));
      for (const p of points) assert.ok(await storage.get(`checkpoint:${p.id}`), `index entry ${label(p)} has no copy`);
      // The tournament goes on saving.
      assert.equal((await put(t, 3, { ...big, setup: { ...big.setup, tName: 'Next' } })).status, 200);
    } finally { storage.put = original; }
  });
});

// ---------------------------------------------------------------------------
// Auth0 accounts: a director or admin lists; an outsider and a spectator do not
// ---------------------------------------------------------------------------
{
  const mock = await mockAuth0();
  const api = await createInProcessApi({ auth0: { AUTH0_DOMAIN: mock.issuer, AUTH0_AUDIENCE: mock.audience, AUTH0_CLIENT_ID: mock.clientId, ADMIN_EMAILS: 'admin@example.com' } });
  const jwt = {};
  for (const email of ['admin@example.com', 'director@example.com', 'outsider@example.com']) jwt[email.split('@')[0]] = await mock.token(email);
  const headers = token => (token ? { authorization: `Bearer ${token}`, 'x-ksm-role': 'staff' } : {});
  try {
    const created = await api.call('POST', '/api/tournaments', { headers: headers(jwt.admin), body: { payload: registered, revision: 0 } });
    assert.equal(created.status, 200);
    const id = (await body(created)).tournamentId;
    assert.equal((await api.call('PUT', `/api/tournaments/${id}/visibility`, { headers: headers(jwt.admin), body: { isPublic: true } })).status, 200);
    assert.equal((await api.call('POST', `/api/tournaments/${id}/directors`, { headers: headers(jwt.admin), body: { email: 'director@example.com' } })).status, 200);
    const list = token => api.call('GET', `/api/tournaments/${id}/checkpoints`, { headers: headers(token) });

    await test('Auth0: a director and an admin list the points; an outsider and a spectator get 403', async () => {
      assert.equal((await api.call('PUT', `/api/tournaments/${id}`, { headers: headers(jwt.director), body: { revision: 1, payload: tourney() } })).status, 200);
      for (const token of [jwt.director, jwt.admin]) {
        const res = await list(token);
        assert.equal(res.status, 200);
        assert.deepEqual((await body(res)).checkpoints.map(label), ['before-generate']);
      }
      for (const token of [jwt.outsider, '']) assert.equal((await list(token)).status, 403);
    });
  } finally { await mock.close?.(); }
}

console.log(`\nAutomatic restore points (#261): ${passed} passed`);
if (process.exitCode) process.exit(process.exitCode);
process.exit(0);
