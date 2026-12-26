// A court per match (#13): two devices saving at once (HTTP 409 rebase) and state.matchCourts.
// A move made here and scores saved there are both kept; two different moves are both kept; one
// match moved two ways keeps the server's ("Match court" notice); a move of a match the server copy
// has started, claimed or finished, or of a division it drew again, is dropped with the notice. A match played here
// that was moved there stays here, with its own notice.
// Runs the app's rebaseLocalPayloadOnRecord() in a vm on hand-made payloads, as
// split-court-rebase-test.mjs does, with the app's own three-way merge and structural replay.
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { extractFunction, html, matchWritesSource, withDependencies } from './lib/ksm-source.mjs';
import { vmStore } from './lib/vm-store.mjs';

let failed = false, count = 0;
const check = (ok, name) => { count++; if (!ok) { console.log(`FAIL ${name}`); failed = true; } };
const clone = v => JSON.parse(JSON.stringify(v));
const json = v => JSON.stringify(v);

const toasts = [];
const context = {
  console: { log() {}, warn() {}, info() {}, error: console.error },
  cloudSession: { tournamentId: 't1', clientId: 'desk', court: 'A', revision: 10 },
  pinnedCourt: () => 'A',
  showKsmToast: message => toasts.push(String(message)),
  writeCloudDiagnosticsState() {},
  confirm: message => { throw new Error(`unexpected confirm: ${message}`); },
  applyCourtState() {}, renderAll() {}, updateUndoButton() {}, updateSaveStatus() {}, criticalAutoSave() {},
};
const { load, store } = vmStore(context, { currentCourt: 'A' });
vm.createContext(context);
const code = [matchWritesSource, ...['rebaseLocalPayloadOnRecord', 'performCourtAction', 'undo', 'redo', 'ksmPutMatchCourts', 'ksmClearMatchCourts'].map(n => extractFunction(html, n))].join('\n');
vm.runInContext(withDependencies(html, code, { exclude: Object.keys(context) }), context);

const bout = (division, node, white, red, court) => ({
  division, pool: 'Championship', white, red, wdojo: `${white} dojo`, rdojo: `${red} dojo`, position: 'Semifinal', done: false, wp: [], rp: [],
  type: 'individual', championship: true, singleElim: true, templateNode: true, origin: 'TEMPLATE', ready: true, elimNodeId: node, court, bracketSlot: 0,
});
const node = (id, court, a, b) => ({ id, round: 'Semifinal', court, left: { team: a }, right: { team: b }, slot: 0, winner: null });
const NAMES = { Open: ['o1', 'o2', 'o3', 'o4', 'o5', 'o6'], Kids: ['k1', 'k2', 'k3', 'k4', 'k5', 'k6'] };
const draw = (div, names, court) => ({
  comps: names.map(name => ({ name, dojo: `${name} dojo`, division: div })),
  nodes: [node('SF1', 'A', 1, 2), node('SF2', 'A', 3, 4), node('SF3', 'A', 5, 6)],
  matches: [bout(div, 'SF1', names[0], names[1], court), bout(div, 'SF2', names[2], names[3], court), bout(div, 'SF3', names[4], names[5], court)],
});
function tournament() {
  const open = draw('Open', NAMES.Open, 'A'), kids = draw('Kids', NAMES.Kids, 'B');
  return {
    setup: { tName: 'Cup' },
    state: {
      divisions: ['Open', 'Kids'], divisionTypes: { Open: 'Single Elimination', Kids: 'Single Elimination' }, divisionCourts: { Open: 'A', Kids: 'B' },
      competitors: [...open.comps, ...kids.comps].map(c => ({ ...c, status: 'Checked' })), teams: [], exhibitions: [], awards: [], managementRevision: 1, generated: true,
      pools: {}, singleElimComps: { Open: open.comps, Kids: kids.comps }, singleElimNodes: { Open: open.nodes, Kids: kids.nodes },
      allMatches: { Open: open.matches, Kids: kids.matches },
      currentDivision: 'Open', matches: open.matches, currentByDivision: { Open: 0, Kids: 0 },
      courtState: { A: { division: 'Open', index: 0 }, B: { division: 'Kids', index: 0 } }, courtActiveDivision: { A: 'Open', B: 'Kids' },
      courtActionHistory: { A: [], B: [] }, courtRedoHistory: { A: [], B: [] }, courtUndoLog: { A: [], B: [] },
    },
  };
}
const INDEX = { SF1: 0, SF2: 1, SF3: 2 };
/** The payload with a match moved, as ksmSetMatchCourts() leaves it: the map entry and the match's court. */
function move(payload, division, id, court) {
  const s = payload.state;
  s.matchCourts = { ...s.matchCourts, [division]: { ...s.matchCourts?.[division], [`elim:${id}`]: court } };
  s.allMatches[division][INDEX[id]].court = court;
  if (s.currentDivision === division) s.matches = s.allMatches[division];
  return payload;
}
const changed = (payload, fn) => { const out = clone(payload); fn(out.state); return out; };

function rebase(local, server, base = tournament()) {
  load(clone(local.state));
  toasts.length = 0;
  return context.rebaseLocalPayloadOnRecord(clone(local), { revision: 11, payload: clone(server) }, 10, clone(base)).state;
}
const court = (state, division, id) => state.allMatches[division].find(m => m.elimNodeId === id).court;
const entry = (state, division, id) => state.matchCourts?.[division]?.[`elim:${id}`];
const noticed = () => toasts.some(t => t.includes('Match court'));
const STAYED = 'Match stayed on Court A: it was already being played.';
/** Only the notice that the match stayed: nothing says the other device's version was kept. */
const stayed = () => json(toasts) === json([STAYED]);
const run = (name, fn) => { try { fn(); } catch (e) { check(false, `${name}: ${e.message}`); } };

run('1 move here, scores there', () => {
  const server = changed(tournament(), s => { s.allMatches.Open[0].wp = ['M']; s.allMatches.Kids[0].rp = ['K']; });
  const r = rebase(move(tournament(), 'Open', 'SF2', 'B'), server);
  check(entry(r, 'Open', 'SF2') === 'B' && court(r, 'Open', 'SF2') === 'B', `1: the move is kept (${json(r.matchCourts)}, ${court(r, 'Open', 'SF2')})`);
  check(json(r.allMatches.Open[0].wp) === '["M"]' && json(r.allMatches.Kids[0].rp) === '["K"]', '1: the other device\'s points are kept');
  check(!noticed(), `1: no notice (${json(toasts)})`);
});

run('1b moved there, being played here: it stays, also in the next save conflict', () => {
  const server = move(tournament(), 'Open', 'SF2', 'B'), here = changed(tournament(), s => { s.allMatches.Open[1].wp = ['M']; s.allMatches.Open[1].scoredBy = { clientId: 'desk', tabId: 'd', name: 'Desk', at: Date.now() }; });
  const first = rebase(here, server);
  check(court(first, 'Open', 'SF2') === 'A' && json(first.allMatches.Open[1].wp) === '["M"]', `1b: it stays on A (${court(first, 'Open', 'SF2')})`);
  const again = rebase({ ...server, state: first }, changed(server, s => { s.allMatches.Kids[0].rp = ['K']; }), server);
  check(court(again, 'Open', 'SF2') === 'A' && entry(again, 'Open', 'SF2') !== 'B', `1b: and in the next one (${court(again, 'Open', 'SF2')}, ${json(again.matchCourts)})`);
  check(json(again.allMatches.Open[1].wp) === '["M"]' && json(again.allMatches.Kids[0].rp) === '["K"]', '1b: with both points');
});

run('2 two different moves', () => {
  const r = rebase(move(tournament(), 'Open', 'SF2', 'B'), move(move(tournament(), 'Open', 'SF3', 'B'), 'Kids', 'SF2', 'A'));
  for (const [div, id, c] of [['Open', 'SF2', 'B'], ['Open', 'SF3', 'B'], ['Kids', 'SF2', 'A']])
    check(entry(r, div, id) === c && court(r, div, id) === c, `2: ${div} ${id} on ${c} (${json(r.matchCourts)}, ${court(r, div, id)})`);
  check(!noticed(), `2: no notice (${json(toasts)})`);
});

run('3 one match moved two ways', () => {
  // There it was moved to B and back again (the map then says A); here to B.
  const r = rebase(move(tournament(), 'Open', 'SF2', 'B'), move(tournament(), 'Open', 'SF2', 'A'));
  check(entry(r, 'Open', 'SF2') === 'A' && court(r, 'Open', 'SF2') === 'A', `3: the server's court is kept (${json(r.matchCourts)}, ${court(r, 'Open', 'SF2')})`);
  check(noticed(), `3: the notice names "Match court" (${json(toasts)})`);
});

const startedThere = [
  ['started', m => { m.wp = ['M']; }],
  ['claimed by another device', m => { m.scoredBy = { clientId: 'other', tabId: 'x', name: 'Other', at: Date.now() }; }],
  ['finished', m => { m.wp = ['M', 'K']; m.done = true; }],
];
for (const [what, apply] of startedThere) {
  run(`4 ${what}`, () => {
    const server = changed(tournament(), s => apply(s.allMatches.Open[1]));
    const r = rebase(move(move(tournament(), 'Open', 'SF2', 'B'), 'Open', 'SF3', 'B'), server);
    check(entry(r, 'Open', 'SF2') !== 'B' && court(r, 'Open', 'SF2') === 'A', `4 ${what}: the move is dropped (${json(r.matchCourts)}, ${court(r, 'Open', 'SF2')})`);
    check(noticed(), `4 ${what}: the notice names "Match court" (${json(toasts)})`);
    check(entry(r, 'Open', 'SF3') === 'B' && court(r, 'Open', 'SF3') === 'B', `4 ${what}: the other move is kept`);
    check(json(r.allMatches.Open[1].wp) === json(server.state.allMatches.Open[1].wp), `4 ${what}: the server's score is kept`);
  });
}

/** The division drawn again: other entrants' order in its nodes, its moves cleared, a new management revision. */
const redrawn = (division, names, courtOf) => s => {
  const d = draw(division, names, courtOf);
  s.singleElimComps[division] = d.comps; s.singleElimNodes[division] = d.nodes; s.allMatches[division] = d.matches;
  if (s.matchCourts) delete s.matchCourts[division];
  if (s.currentDivision === division) s.matches = d.matches;
  s.managementRevision += 1;
};

run('5 the server drew the division again', () => {
  const server = changed(tournament(), redrawn('Open', [...NAMES.Open].reverse(), 'A'));
  const r = rebase(move(move(tournament(), 'Open', 'SF2', 'B'), 'Kids', 'SF2', 'A'), server);
  check(entry(r, 'Open', 'SF2') === undefined && court(r, 'Open', 'SF2') === 'A', `5: the move of the old draw is dropped (${json(r.matchCourts)}, ${court(r, 'Open', 'SF2')})`);
  check(noticed(), `5: the notice names "Match court" (${json(toasts)})`);
  check(entry(r, 'Kids', 'SF2') === 'A' && court(r, 'Kids', 'SF2') === 'A', `5: the other division's move is kept (${json(r.matchCourts)})`);
});

run('6 this device drew the division again', () => {
  const base = move(tournament(), 'Open', 'SF2', 'B');
  const local = changed(base, redrawn('Open', [...NAMES.Open].reverse(), 'A'));
  move(local, 'Open', 'SF3', 'B');
  const server = changed(base, s => { s.allMatches.Kids[0].rp = ['K']; });
  const r = rebase(local, server, base);
  check(r.allMatches.Open[0].white === 'o6', `6: the new draw is replayed (${r.allMatches.Open.map(m => m.white)})`);
  check(entry(r, 'Open', 'SF2') === undefined && court(r, 'Open', 'SF2') === 'A', `6: the old draw's entry is gone (${json(r.matchCourts)}, ${court(r, 'Open', 'SF2')})`);
  check(entry(r, 'Open', 'SF3') === 'B' && court(r, 'Open', 'SF3') === 'B', `6: this device's entry for the new draw (${json(r.matchCourts)}, ${court(r, 'Open', 'SF3')})`);
  check(json(r.allMatches.Kids[0].rp) === '["K"]', '6: the other division\'s point is kept');
});

// ---- Undo and Redo change only the moves of their own action ---------------------------------------
// A division cleared as a whole (a grand champion's here) and a division's first move: per match, both ways.
run('7 Undo and Redo of a whole division', () => {
  const put = m => context.ksmPutMatchCourts(m), map = () => clone(store.getState().tournament.matchCourts), GC = 'gc:x', later = { Kids: { 'elim:SF1': 'A' } };
  const is = (want, name) => check(isDeepStrictEqual(map(), want), `7 ${name}: ${json(map())}, not ${json(want)}`);
  load(clone(tournament().state));
  put({ [GC]: { 'elim:F': 'B', 'elim:SF1': 'B' } });
  context.performCourtAction('Clear', () => context.ksmClearMatchCourts(GC));
  is({}, 'cleared');
  put(later); context.undo(); is({ ...later, [GC]: { 'elim:F': 'B', 'elim:SF1': 'B' } }, 'Undo of the clear');
  context.redo(); is(later, 'Redo leaves no empty division');
  context.undo(); put({ ...later, [GC]: { 'elim:F': 'A', 'elim:SF1': 'B' } });
  context.redo(); is({ ...later, [GC]: { 'elim:F': 'A' } }, 'moved between the Undo and the Redo');
  put(later);
  context.performCourtAction('Move', () => put({ ...later, [GC]: { 'elim:F': 'B' } }));
  put({ ...later, [GC]: { 'elim:F': 'B', 'elim:SF2': 'B' } });
  context.undo(); is({ ...later, [GC]: { 'elim:SF2': 'B' } }, 'Undo of the first move');
  context.redo(); is({ ...later, [GC]: { 'elim:F': 'B', 'elim:SF2': 'B' } }, 'Redo of the first move');
  put({ ...later, [GC]: { 'elim:F': 'A' } });
  context.undo(); is({ ...later, [GC]: { 'elim:F': 'A' } }, 'Undo of a move changed since');
});

// ---- A match this device is playing, moved there meanwhile ---------------------------------------
const patch = (division, index, field, before, after, matchIdentity) => ({ path: ['allMatches', division, index, field], before, after, matchIdentity });
/** `fields` written on a match by a court action of this device (Court A), not saved yet; Court A is on it. */
function play(payload, division, index, identity, fields) {
  const s = payload.state, m = s.allMatches[division][index];
  const patches = Object.entries(fields).map(([k, v]) => patch(division, index, k, k in m ? m[k] : { __ksmMissing: true }, v, identity));
  Object.assign(m, clone(fields));
  s.matches = s.allMatches[division]; s.currentDivision = division;
  s.courtState.A = { division, index }; s.courtActiveDivision.A = division;
  s.courtActionHistory.A = [...s.courtActionHistory.A, { format: 'patch-v1', clientId: 'desk', court: 'A', when: new Date().toISOString(), label: 'Point', revision: 10, patches }];
  return payload;
}
const claimOf = clientId => ({ clientId, tabId: 't', name: clientId, at: Date.now() });
const SF2 = 'elim:Open:SF2', playSF2 = (fields, payload = tournament()) => play(payload, 'Open', 1, SF2, fields);
for (const [what, fields] of [['started', { wp: ['M'], scoredBy: claimOf('desk') }], ['claimed only', { scoredBy: claimOf('desk') }], ['finished', { wp: ['M', 'K'], done: true }]]) {
  run(`8 ${what} here, moved there`, () => {
    const r = rebase(playSF2(fields), move(move(tournament(), 'Open', 'SF2', 'B'), 'Open', 'SF3', 'B')), m = r.allMatches.Open[1];
    check(m.court === 'A' && entry(r, 'Open', 'SF2') === undefined, `8 ${what}: the match keeps its court (${m.court}, ${json(r.matchCourts)})`);
    check(json(m.wp) === json(fields.wp || []) && !!m.done === !!fields.done, `8 ${what}: its score is kept`);
    check(stayed(), `8 ${what}: the notice says it stayed (${json(toasts)})`);
    if (!fields.done) check(r.courtState.A.division === 'Open' && r.courtState.A.index === 1, `8 ${what}: Court A stays on it (${json(r.courtState.A)})`);
    check(entry(r, 'Open', 'SF3') === 'B' && court(r, 'Open', 'SF3') === 'B', `8 ${what}: an unstarted match follows the server's move`);
  });
}

run('9 moved here and started, moved back there', () => {
  const base = move(tournament(), 'Open', 'SF2', 'A');
  const r = rebase(playSF2({ wp: ['M'] }, clone(base)), move(clone(base), 'Open', 'SF2', 'B'), base);
  check(entry(r, 'Open', 'SF2') === 'A' && court(r, 'Open', 'SF2') === 'A', `9: this device's entry replaces the server's (${json(r.matchCourts)}, ${court(r, 'Open', 'SF2')})`);
  check(stayed(), `9: the notice says it stayed (${json(toasts)})`);
});

run('10 moved there and moved back: the same court', () => {
  const r = rebase(playSF2({ wp: ['M'] }), move(tournament(), 'Open', 'SF2', 'A'));
  check(entry(r, 'Open', 'SF2') === 'A' && court(r, 'Open', 'SF2') === 'A' && !toasts.length, `10: nothing to tell (${json(toasts)})`);
});

run('11 started on both', () => {
  // Another device holds it there: its score is kept, so its court is too.
  const held = move(tournament(), 'Open', 'SF2', 'B');
  Object.assign(held.state.allMatches.Open[1], { rp: ['K'], scoredBy: claimOf('other') });
  let r = rebase(playSF2({ wp: ['M'], scoredBy: claimOf('desk') }), held);
  check(json(r.allMatches.Open[1].rp) === '["K"]' && !r.allMatches.Open[1].wp.length, '11 held there: the server\'s score');
  check(entry(r, 'Open', 'SF2') === 'B' && court(r, 'Open', 'SF2') === 'B', `11 held there: the server's court (${json(r.matchCourts)}, ${court(r, 'Open', 'SF2')})`);
  // Nobody holds it there any more: this device's score is put on it, so it stays on this device's court.
  const free = move(tournament(), 'Open', 'SF2', 'B');
  free.state.allMatches.Open[1].rp = ['K'];
  r = rebase(playSF2({ wp: ['M'], scoredBy: claimOf('desk') }), free);
  check(json(r.allMatches.Open[1].wp) === '["M"]' && entry(r, 'Open', 'SF2') === undefined && court(r, 'Open', 'SF2') === 'A' && stayed(), `11 free there: this device's (${json(r.matchCourts)}, ${court(r, 'Open', 'SF2')})`);
});

/** A team pairing of three bouts in division T, on Court A. */
function teams() {
  const payload = tournament(), s = payload.state;
  s.allMatches.T = ['Senpo', 'Chuken', 'Taisho'].map(position => ({ division: 'T', pool: 'Semifinal', white: `a ${position}`, red: `b ${position}`, wdojo: 'TA', rdojo: 'TB', teamWhite: 'TA', teamRed: 'TB', position,
    teamPair: 'node-SF1', teamNodeId: 'SF1', done: false, wp: [], rp: [], type: 'teamPosition', origin: 'TEMPLATE', court: 'A' }));
  s.teamBracketNodes = { T: [{ id: 'SF1', round: 'Semifinal', court: 'A', left: { team: 1 }, right: { team: 2 }, winner: null }] };
  return payload;
}
const teamsMoved = () => { const p = teams(); p.state.matchCourts = { T: { 'team:SF1': 'B' } }; p.state.allMatches.T.forEach(m => { m.court = 'B'; }); return p; };
const senpo = () => play(teams(), 'T', 0, 'team-node:T:SF1:node-SF1:Senpo', { wp: ['M'], done: true });
run('12 a team pairing under way here, moved there', () => {
  const r = rebase(senpo(), teamsMoved(), teams());
  check(json(r.allMatches.T.map(m => m.court)) === '["A","A","A"]' && !r.matchCourts?.T, `12: the whole pairing stays (${r.allMatches.T.map(m => m.court)}, ${json(r.matchCourts)})`);
  check(r.allMatches.T[0].done && stayed() && r.courtState.A.division === 'T' && r.courtState.A.index === 1, `12: Court A goes on with its next bout, with the notice (${json(r.courtState.A)}, ${json(toasts)})`);
});
run('13 the same, held there on its second bout', () => {
  const server = teamsMoved();
  server.state.allMatches.T[1].scoredBy = claimOf('other');
  const r = rebase(senpo(), server, teams());
  check(r.matchCourts?.T?.['team:SF1'] === 'B' && json(r.allMatches.T.map(m => m.court)) === '["A","B","B"]', `13: the server's court, the bout finished here keeps its own (${r.allMatches.T.map(m => m.court)}, ${json(r.matchCourts)})`);
});

run('14 finished on both', () => {
  // The first saved result stands (#305), also when nobody holds the match there: the server's score and court.
  const FINISHED = "Open: o3 vs o4 was already finished on another device, so this court's result was not saved.";
  const there = (fields, payload = move(tournament(), 'Open', 'SF2', 'B')) => { Object.assign(payload.state.allMatches.Open[1], { done: true, ...fields }); return payload; };
  let r = rebase(playSF2({ wp: ['M', 'K'], done: true }), there({ rp: ['D'] })), m = r.allMatches.Open[1];
  check(json([m.wp, m.rp]) === '[[],["D"]]' && m.court === 'B' && entry(r, 'Open', 'SF2') === 'B' && json(toasts) === json([FINISHED]), `14: the server's score and court (${json(m)}, ${json(r.matchCourts)}, ${json(toasts)})`);
  // The same score on both: nothing was replaced, the server's court stays.
  r = rebase(playSF2({ wp: ['M', 'K'], done: true }), there({ wp: ['M', 'K'] }));
  check(court(r, 'Open', 'SF2') === 'B' && entry(r, 'Open', 'SF2') === 'B', `14 same score: the server's court (${court(r, 'Open', 'SF2')}, ${json(r.matchCourts)})`);
  // Finished there and a name corrected there too: still the first saved result.
  const corrected = there({ rp: ['D'], white: 'o3 corrected' });
  corrected.state.singleElimComps.Open[2].name = 'o3 corrected';
  r = rebase(playSF2({ wp: ['M', 'K'], done: true }), corrected);
  check(json([r.allMatches.Open[1].wp, r.allMatches.Open[1].rp]) === '[[],["D"]]' && toasts.length === 1, `14 name corrected there: the server's score (${json(r.allMatches.Open[1])}, ${json(toasts)})`);
  // Moved here and finished; finished there where it was.
  r = rebase(playSF2({ wp: ['M', 'K'], done: true }, move(tournament(), 'Open', 'SF2', 'B')), there({ rp: ['D'] }, tournament()));
  check(json(r.allMatches.Open[1].rp) === '["D"]' && court(r, 'Open', 'SF2') === 'A' && entry(r, 'Open', 'SF2') === undefined && toasts.length === 1 && toasts[0].startsWith(FINISHED) && noticed(), `14 moved here: the server's court (${court(r, 'Open', 'SF2')}, ${json(r.matchCourts)}, ${json(toasts)})`);
});

run('15 one match stays here, another is kept as there', () => {
  const local = playSF2({ wp: ['M'] }, move(tournament(), 'Open', 'SF3', 'B'));
  rebase(local, move(move(tournament(), 'Open', 'SF2', 'B'), 'Open', 'SF3', 'A'));
  check(toasts.length === 1 && noticed() && toasts[0].endsWith(STAYED), `15: one notice says both (${json(toasts)})`);
});

// ---- The rest of a pool moved (#13 PR 2): its tiebreaks, which do not exist yet, by the entry tiebreaks:<pool> ----------
const PLAYERS = ['p1', 'p2', 'p3'];
const poolBout = (white, red, extra = {}) => ({ division: 'P', pool: 'A', type: 'individual', white, red, wdojo: `${white} dojo`, rdojo: `${red} dojo`,
  whitePoolSlot: white.slice(1), redPoolSlot: red.slice(1), done: false, wp: [], rp: [], court: 'A', ...extra });
function pooled() {
  const payload = tournament(), s = payload.state;
  s.divisions.push('P'); s.divisionTypes.P = 'Round Robin'; s.divisionCourts.P = 'A';
  s.competitors.push(...PLAYERS.map(name => ({ name, dojo: `${name} dojo`, division: 'P', status: 'Checked' })));
  s.pools.P = [{ label: 'A', players: PLAYERS.map((name, i) => ({ name, dojo: `${name} dojo`, division: 'P', poolSlot: String(i + 1) })) }];
  s.allMatches.P = [poolBout('p1', 'p2'), poolBout('p1', 'p3'), poolBout('p2', 'p3')];
  return payload;
}
const KEYS = ['pool:A:1-2', 'pool:A:1-3', 'pool:A:2-3'], MARK = 'tiebreaks:A';
/** The rest of the pool (its last two bouts and its tiebreaks) to `to`. */
function moveRest(payload, to = 'B') {
  const s = payload.state;
  s.matchCourts = { ...s.matchCourts, P: { [KEYS[1]]: to, [KEYS[2]]: to, [MARK]: to } };
  s.allMatches.P.slice(1).forEach(m => { m.court = to; });
  return payload;
}
const tiebreak = extra => poolBout('p1', 'p2', { tiebreak: true, tiebreakSeries: 1, ...extra });
const tiedCourts = state => state.allMatches.P.filter(m => m.tiebreak).map(m => m.court).join();

run('16 the rest of a pool moved here, scores there', () => {
  const server = changed(pooled(), s => { s.allMatches.P[0].wp = ['M']; });
  const r = rebase(moveRest(pooled()), server, pooled());
  check(r.matchCourts?.P?.[MARK] === 'B', `16: the pool's entry is kept (${json(r.matchCourts)})`);
  check(json(r.allMatches.P.map(m => m.court)) === '["A","B","B"]' && json(r.allMatches.P[0].wp) === '["M"]', `16: ${json(r.allMatches.P.map(m => m.court))}`);
  check(!noticed(), `16: no notice (${json(toasts)})`);
});

run('17 a tiebreak made there while the rest is moved here', () => {
  const made = fields => changed(pooled(), s => { s.allMatches.P.forEach(m => { m.done = true; m.wp = ['M']; }); s.allMatches.P[2].done = false; s.allMatches.P.push(tiebreak(fields)); });
  let r = rebase(moveRest(pooled()), made({}), pooled());
  check(tiedCourts(r) === 'B' && r.matchCourts?.P?.[MARK] === 'B', `17: the new tiebreak is on the new court (${tiedCourts(r)}, ${json(r.matchCourts)})`);
  r = rebase(moveRest(pooled()), made({ scoredBy: claimOf('other') }), pooled());
  check(tiedCourts(r) === 'A', `17: a tiebreak another device holds stays (${tiedCourts(r)})`);
});

run('18 the rest of the pool moved two ways', () => {
  const r = rebase(moveRest(pooled(), 'B'), moveRest(pooled(), 'A'), pooled());
  check(r.matchCourts?.P?.[MARK] === 'A' && noticed(), `18: the server's is kept, with the notice (${json(r.matchCourts)}, ${json(toasts)})`);
});

run('19 the pool drawn again there', () => {
  const server = changed(pooled(), s => {
    s.pools.P[0].players = ['p3', 'p1', 'p2'].map((name, i) => ({ name, dojo: `${name} dojo`, division: 'P', poolSlot: String(i + 1) }));
    s.allMatches.P = [poolBout('p3', 'p1', { whitePoolSlot: '1', redPoolSlot: '2' }), poolBout('p3', 'p2', { whitePoolSlot: '1', redPoolSlot: '3' }), poolBout('p1', 'p2', { whitePoolSlot: '2', redPoolSlot: '3' })];
    s.managementRevision += 1;
  });
  const r = rebase(moveRest(pooled()), server, pooled());
  check(!r.matchCourts?.P?.[MARK] && noticed(), `19: the old pool's entry is dropped, with the notice (${json(r.matchCourts)}, ${json(toasts)})`);
});

run('7 no moves: as before', () => {
  const local = changed(tournament(), s => { s.awards = [{ award: 'Spirit', name: 'o1', dojo: 'o1 dojo' }]; });
  const server = changed(tournament(), s => { s.allMatches.Open[0].wp = ['M']; });
  const r = rebase(local, server);
  check(!('matchCourts' in r) && !json(r).includes('matchCourts'), '7: no matchCourts key');
  check(isDeepStrictEqual(clone(r.allMatches), server.state.allMatches), '7: the matches are the server\'s');
  check(r.awards.length === 1 && !toasts.length, `7: this device's edit is kept, no notice (${json(toasts)})`);
});

// ---- A pending bracket place "Winner of <division>" (#13 PR 3) -------------------------------------------------
const PENDING = { name: '', dojo: '', winnerOf: 'Kids' };
function slotted() {
  const payload = tournament(), s = payload.state;
  // SF3's left side is entrant 5, and the left side is `red`.
  s.singleElimComps.Open[4] = { ...PENDING };
  Object.assign(s.allMatches.Open[2], { red: '', rdojo: '', white: 'o6', wdojo: 'o6 dojo', ready: false });
  return payload;
}
run('20 a pending place survives a save conflict', () => {
  let r = rebase(move(slotted(), 'Open', 'SF2', 'B'), changed(slotted(), s => { s.allMatches.Open[0].wp = ['M']; }), slotted());
  check(json(r.singleElimComps.Open[4]) === json(PENDING), `20: the place is kept (${json(r.singleElimComps.Open[4])})`);
  check(r.allMatches.Open[2].red === '' && r.allMatches.Open[2].ready === false, `20: its bout still waits (${json(r.allMatches.Open[2])})`);
  check(court(r, 'Open', 'SF2') === 'B' && json(r.allMatches.Open[0].wp) === '["M"]' && !noticed(), `20: the move and the score are kept (${json(toasts)})`);
  // Filled there while this device saved something else: the server's fill is kept, winnerOf with it.
  const filled = { name: 'k1', dojo: 'k1 dojo', winnerOf: 'Kids' };
  r = rebase(move(slotted(), 'Open', 'SF2', 'B'), changed(slotted(), s => { s.singleElimComps.Open[4] = { ...filled }; Object.assign(s.allMatches.Open[2], { red: 'k1', rdojo: 'k1 dojo', ready: true }); }), slotted());
  check(json(r.singleElimComps.Open[4]) === json(filled) && r.allMatches.Open[2].red === 'k1', `20 filled there: kept (${json(r.singleElimComps.Open[4])}, ${r.allMatches.Open[2].red})`);
});

// ---- Scores made offline in a match with a "Winner of <division>" place (#210) ----------------------------
// A place the server copy has empty and this device filled gets this device's player before the local changes are
// replayed, when the place lists match and that player's bout was started here. Brackets and pools.
const GC = 'gc:g1', SOURCES = ['Open', 'Kids', 'Masters', 'Women'];
const winnerIn = { Open: 'o1', Kids: 'k1', Masters: 'm1', Women: 'w1', Teens: 't1' };
const NOT_SAVED = 'Champions: the players changed on another device, so this court\'s score for the old players was not saved.';
/** A bracket names the match (#305); a pool keeps the text above. */
const notSaved = (kind, white, red) => (kind === 'pool' ? NOT_SAVED : `Champions: the players changed on another device, so this court's score for ${white} vs ${red} was not saved.`);
const place = (div, name = '') => ({ name, dojo: name && `${name} dojo`, winnerOf: div });
const side = (colour, name) => ({ [colour]: name, [`${colour[0]}dojo`]: name && `${name} dojo` });
/** The source's one bout, its Final: red is <name>1. */
const sourceFinal = (div, done) => {
  const red = winnerIn[div], white = red.replace('1', '2');
  return { ...bout(div, 'F', white, red, 'B'), position: 'Final', done, rp: done ? ['M', 'K'] : [] };
};
/** A grand champion of `sources` with `winners` ({division: name}) decided and filled, the others waiting. */
function champions(format, sources, winners) {
  const state = {
    divisions: [...sources], divisionTypes: Object.fromEntries(sources.map(d => [d, 'Single Elimination'])),
    divisionCourts: Object.fromEntries(sources.map(d => [d, 'B'])), competitors: [], teams: [], exhibitions: [], awards: [], managementRevision: 1, generated: true,
    grandChampions: [{ id: GC, name: 'Champions', sources: [...sources], format, court: 'A', awardMode: 'top1', order: 0 }],
    pools: {}, singleElimComps: {}, singleElimNodes: {},
    allMatches: Object.fromEntries(sources.map(d => [d, [sourceFinal(d, !!winners[d])]])),
    currentDivision: GC, currentByDivision: {},
    courtState: { A: { division: GC, index: 0 }, B: { division: sources[0], index: 0 } }, courtActiveDivision: { A: GC, B: sources[0] },
    courtActionHistory: { A: [], B: [] }, courtRedoHistory: { A: [], B: [] }, courtUndoLog: { A: [], B: [] },
  };
  return { setup: { tName: 'Cup' }, state };
}
/** Sources 1 v 2 (SF1) and 3 v 4 (SF2), then the Final; a node's left side is `red`. */
function bracketGC(winners, sources = SOURCES) {
  const payload = champions('Single Elimination', sources, winners), s = payload.state;
  const name = d => winners[d] || '';
  s.singleElimComps[GC] = sources.map(d => place(d, name(d)));
  s.singleElimNodes[GC] = [node('SF1', 'A', 1, 2), node('SF2', 'A', 3, 4), { id: 'F', round: 'Final', court: 'A', left: { ref: 'SF1' }, right: { ref: 'SF2' }, slot: 0, winner: null }];
  const match = (id, red, white, extra) => ({ ...bout(GC, id, '', '', 'A'), ...side('red', red), ...side('white', white), ready: !!(red && white), ...extra });
  s.allMatches[GC] = [match('SF1', name(sources[0]), name(sources[1])), match('SF2', name(sources[2]), name(sources[3])), match('F', '', '', { position: 'Final' })];
  s.matches = s.allMatches[GC];
  return payload;
}
/** A pool of three winners: 1 v 2, 1 v 3, 2 v 3 (white is the lower slot). */
function poolGC(winners, sources = SOURCES.slice(0, 3)) {
  const payload = champions('Round Robin', sources, winners), s = payload.state;
  const players = sources.map((d, i) => ({ ...place(d, winners[d] || ''), poolSlot: String(i + 1) }));
  s.pools[GC] = [{ label: 'A', players }];
  s.allMatches[GC] = [[0, 1], [0, 2], [1, 2]].map(([w, r]) => ({ division: GC, pool: 'A', type: 'individual', ...side('white', players[w].name), ...side('red', players[r].name),
    whitePoolSlot: players[w].poolSlot, redPoolSlot: players[r].poolSlot, done: false, wp: [], rp: [], court: 'A' }));
  s.matches = s.allMatches[GC];
  return payload;
}
/** Open's side of the first bout: a bracket's left side is red, a pool's slot 1 is white. */
const KINDS = [
  { kind: 'bracket', draw: bracketGC, open: 'red', other: 'white', points: 'rp', identity: () => `elim:${GC}:SF1`, places: s => s.singleElimComps[GC] },
  { kind: 'pool', draw: poolGC, open: 'white', other: 'red', points: 'wp', identity: m => `pool:${GC}:A::1-2:${m.white}:${m.red}`, places: s => s.pools[GC][0].players },
];
const ALL = { Open: 'o1', Kids: 'k1', Masters: 'm1', Women: 'w1' }, NOT_OPEN = { ...ALL, Open: '' };
/** Points (and with `done` the result) scored by this device on the first grand champion bout. */
function scoreFirst(k, payload, done = false) {
  const m = payload.state.allMatches[GC][0];
  return play(payload, GC, 0, k.identity(m), { [k.points]: done ? ['M', 'K'] : ['M'], scoredBy: claimOf('desk'), ...(done ? { done: true } : {}) });
}
/** Open's Final decided by this device (a court action), then the draw's places as the app fills them (no history). */
function decideOpenHere(k, base) {
  const local = play(clone(base), 'Open', 0, 'elim:Open:F', { rp: ['M', 'K'], done: true });
  const filled = k.draw(ALL).state, s = local.state;
  for (const key of ['singleElimComps', 'pools']) s[key] = clone(filled[key]);
  s.allMatches[GC] = clone(filled.allMatches[GC]);
  return local;
}
const sideText = (r, k) => json([r.allMatches[GC][0][k.open], r.allMatches[GC][0][k.other], r.allMatches[GC][0][k.points]]);
/** The first bout on `r` has this device's players and points, and Open's place its player. */
function kept(r, k, what, done = false) {
  const m = r.allMatches[GC][0];
  check(json(m[k.points]) === json(done ? ['M', 'K'] : ['M']) && m.done === done, `${what}: the score is lost (${k.points} ${json(m[k.points])}, done ${m.done}; toasts ${json(toasts)})`);
  check(m[k.open] === 'o1' && m[k.open === 'red' ? 'rdojo' : 'wdojo'] === 'o1 dojo' && m[k.other] === 'k1', `${what}: the bout's players (${sideText(r, k)})`);
  check(k.places(r)[0].name === 'o1' && k.places(r)[0].dojo === 'o1 dojo' && k.places(r)[0].winnerOf === 'Open', `${what}: Open's place (${json(k.places(r)[0])})`);
  check(r.allMatches[GC].length === 3, `${what}: no bout added (${r.allMatches[GC].length})`);
  check(!toasts.length, `${what}: no notice (${json(toasts)})`);
}
/** The draw is the server's, byte for byte: nothing of this device's places or score is in it. */
function asServer(r, server, what) {
  for (const key of ['allMatches', 'pools', 'singleElimComps', 'singleElimNodes'])
    check(json(r[key][GC]) === json(server.state[key][GC]), `${what}: ${key} is the server's (${json(r[key][GC])})`);
}
/** Today a claim alone (no result field) is still written on a bracket bout whose side the server emptied. */
const claimAsToday = (k, local, server) => changed(server, s => { if (k.kind === 'bracket') s.allMatches[GC][0].scoredBy = local.state.allMatches[GC][0].scoredBy; });

for (const k of KINDS) {
  run(`21 ${k.kind}: source reopened elsewhere`, () => {
    const base = k.draw(ALL);
    const r = rebase(scoreFirst(k, clone(base)), k.draw(NOT_OPEN), base);
    check(r.allMatches.Open[0].done === false, `21 ${k.kind}: the source stays reopened`);
    kept(r, k, `21 ${k.kind}`);
  });

  for (const done of [false, true]) {
    const what = `22 ${k.kind}: filled and scored offline, ${done ? 'finished' : 'unfinished'}`;
    run(what, () => {
      const base = k.draw(NOT_OPEN);
      let local = scoreFirst(k, decideOpenHere(k, base), done);
      // A finished bracket bout feeds the Final, and its node has the winner.
      if (done && k.kind === 'bracket') {
        const winner = { name: 'o1', dojo: 'o1 dojo' }, final = `elim:${GC}:F`;
        local = play(local, GC, 2, final, { red: 'o1', rdojo: 'o1 dojo' });
        const history = local.state.courtActionHistory.A;
        history[history.length - 1].patches.push({ path: ['singleElimNodes', GC, 0, 'winner'], before: null, after: winner });
        local.state.singleElimNodes[GC][0].winner = winner;
        // The court action before it left the court on the first bout.
        local.state.courtState.A.index = 0;
      }
      const r = rebase(local, changed(base, s => { s.allMatches.Kids[0].wp = ['D']; }), base);
      check(r.allMatches.Open[0].done === true && json(r.allMatches.Kids[0].wp) === '["D"]', `${what}: the source's result and the other device's point`);
      kept(r, k, what, done);
      if (done && k.kind === 'bracket') check(r.allMatches[GC][2].red === 'o1' && r.singleElimNodes[GC][0].winner?.name === 'o1', `${what}: the Final has the winner (${json(r.allMatches[GC][2])})`);
    });
  }

  run(`23 ${k.kind}: another winner there`, () => {
    const base = k.draw(NOT_OPEN), server = k.draw({ ...ALL, Open: 'o2' });
    const r = rebase(scoreFirst(k, decideOpenHere(k, base)), server, base);
    asServer(r, server, `23 ${k.kind}`);
    check(json(toasts) === json([notSaved(k.kind, 'k1', 'o1')]), `23 ${k.kind}: the notice (${json(toasts)})`);
  });

  run(`24 ${k.kind}: filled here, not started`, () => {
    // This device scored another bout (in a pool, 2 v 3, which has no place of Open), not one of Open's.
    const base = k.draw(ALL), server = k.draw(NOT_OPEN), index = k.kind === 'pool' ? 2 : 1, m = base.state.allMatches[GC][index];
    const identity = k.kind === 'pool' ? `pool:${GC}:A::2-3:${m.white}:${m.red}` : `elim:${GC}:SF2`;
    const r = rebase(play(clone(base), GC, index, identity, { wp: ['M'], scoredBy: claimOf('desk') }), server, base);
    check(json(k.places(r)[0]) === json(k.places(server.state)[0]), `24 ${k.kind}: the server's empty place (${json(k.places(r)[0])})`);
    check(json(r.allMatches[GC][0]) === json(server.state.allMatches[GC][0]), `24 ${k.kind}: Open's bout is the server's (${json(r.allMatches[GC][0])})`);
    check(json(r.allMatches[GC][index].wp) === '["M"]', `24 ${k.kind}: the other bout keeps its point (${json(r.allMatches[GC][index])}, ${json(toasts)})`);
  });

  run(`25 ${k.kind}: the places differ`, () => {
    // Drawn again there with another third source.
    const sources = (k.kind === 'pool' ? SOURCES.slice(0, 3) : SOURCES).map(d => (d === 'Masters' ? 'Teens' : d));
    const base = k.draw(ALL), server = k.draw({ Kids: 'k1', Women: 'w1' }, sources);
    server.state.managementRevision = 2;
    const local = scoreFirst(k, clone(base)), r = rebase(local, server, base);
    asServer(r, server, `25 ${k.kind}`);
  });

  run(`26 ${k.kind}: no "Winner of" places`, () => {
    // The same draw saved without winnerOf, a side emptied there: as before (#215), no score on an emptied side.
    const plain = payload => { k.places(payload.state).forEach(p => { delete p.winnerOf; }); return payload; };
    const base = plain(k.draw(ALL)), server = plain(k.draw(NOT_OPEN));
    for (const done of [false, true]) {
      const local = scoreFirst(k, clone(base), done), r = rebase(local, server, base);
      asServer(r, server, `26 ${k.kind}`);
      check(json(toasts) === json([notSaved(k.kind, 'k1', 'o1')]), `26 ${k.kind}: the scorekeeper is told (${json(toasts)})`);
    }
  });
}

/** The court action play() added last, undone here before the save: no score, the Undo in its log. */
function undone(payload, index) {
  const s = payload.state, action = s.courtActionHistory.A.pop(), when = '2026-12-24T10:00:09.000Z';
  Object.assign(s.allMatches[GC][index], { wp: [], rp: [], done: false }); delete s.allMatches[GC][index].scoredBy;
  s.courtRedoHistory.A.push(action);
  s.courtUndoLog.A.push({ ...action, format: 'history-op-v1', kind: 'UNDO', target: context.historyEntryIdentity(action), when });
  return payload;
}
for (const k of KINDS) {
  const base = k.draw(ALL), server = k.draw(NOT_OPEN);
  run(`27 ${k.kind}: cleared by this device's own Undo`, () => {
    asServer(rebase(undone(scoreFirst(k, clone(base)), 0), server, base), server, `27 ${k.kind}`);
  });

  run(`28 ${k.kind}: only claimed`, () => {
    const m = base.state.allMatches[GC][0], local = play(clone(base), GC, 0, k.identity(m), { scoredBy: claimOf('desk') });
    asServer(rebase(local, server, base), claimAsToday(k, local, server), `28 ${k.kind}`);
  });

  run(`29 ${k.kind}: the start here is an old copy's, undone there`, () => {
    // The point was saved and both copies had it; the other device undid it and reopened Open. Nothing of it is pending here.
    const started = changed(base, s => { s.allMatches[GC][0][k.points] = ['M']; });
    asServer(rebase(started, server, started), server, `29 ${k.kind}`);
  });

  run(`30 ${k.kind}: the other player changed there, or another device holds the match`, () => {
    const other = k.draw({ ...NOT_OPEN, Kids: 'k2' });
    asServer(rebase(scoreFirst(k, clone(base)), other, base), other, `30 ${k.kind}, k2`);
    const held = changed(server, s => { s.allMatches[GC][0].scoredBy = claimOf('tablet'); });
    asServer(rebase(scoreFirst(k, clone(base)), held, base), held, `30 ${k.kind}, held`);
  });

  run(`31 ${k.kind}: both places of the match emptied there`, () => {
    const r = rebase(scoreFirst(k, clone(base)), k.draw({ Masters: 'm1', Women: 'w1' }), base);
    kept(r, k, `31 ${k.kind}`);
    check(k.places(r)[1].name === 'k1', `31 ${k.kind}: Kids' place too (${json(k.places(r)[1])})`);
  });

  run(`32 ${k.kind}: one person on two places`, () => {
    // o1 also won Masters: only the place whose match started is filled again.
    const twice = { ...ALL, Masters: 'o1' }, b = k.draw(twice), there = k.draw({ Kids: 'k1', Women: 'w1' });
    const r = rebase(scoreFirst(k, clone(b)), there, b);
    kept(r, k, `32 ${k.kind}`);
    check(json(k.places(r)[2]) === json(k.places(there.state)[2]), `32 ${k.kind}: Masters' place stays empty (${json(k.places(r)[2])})`);
    const last = r.allMatches[GC][k.kind === 'pool' ? 2 : 1];
    check(last.red === '' && !last.done, `32 ${k.kind}: and its match has no player there (${json(last)})`);
  });
}

run('33 the next round, fed by a finished match', () => {
  // Open v Kids, its winner v Masters. SF1 is finished and saved, the Final scored offline; Masters is reopened meanwhile.
  const sources = SOURCES.slice(0, 3);
  const draw3 = winners => {
    const payload = bracketGC(winners, sources), s = payload.state;
    s.singleElimNodes[GC] = [{ ...node('SF1', 'A', 1, 2), winner: { name: 'o1', dojo: 'o1 dojo' } }, { id: 'F', round: 'Final', court: 'A', left: { ref: 'SF1' }, right: { team: 3 }, slot: 0, winner: null }];
    const [first, , final] = s.allMatches[GC], m1 = winners.Masters || '';
    s.allMatches[GC] = [{ ...first, done: true, rp: ['M', 'K'] }, { ...final, ...side('red', 'o1'), ...side('white', m1), ready: !!m1 }];
    s.matches = s.allMatches[GC];
    return payload;
  };
  const base = draw3(ALL), server = draw3({ ...ALL, Masters: '' });
  const r = rebase(play(clone(base), GC, 1, `elim:${GC}:F`, { wp: ['D'] }), server, base), final = r.allMatches[GC][1];
  check(json([final.red, final.white, final.wdojo, final.wp]) === json(['o1', 'm1', 'm1 dojo', ['D']]), `33: the Final keeps its players and point (${json(final)})`);
  // (The rebase's own repair adds the finished match's snapshot, places or not.)
  const { completedResult, ...first } = r.allMatches[GC][0];
  check(r.singleElimComps[GC][2].name === 'm1' && json(first) === json(server.state.allMatches[GC][0]) && r.singleElimNodes[GC][0].winner.name === 'o1', `33: Masters' place, and SF1 as it was (${json(first)})`);
});

run('34 a place that reaches its first match by a bye', () => {
  // Kids is a No Show, so Open goes on to the Final by itself; the Final is scored offline.
  const bye = winners => {
    const payload = bracketGC(winners, SOURCES.slice(0, 3)), s = payload.state, o1 = winners.Open || '', first = s.allMatches[GC][0];
    s.singleElimComps[GC][1] = null;
    s.singleElimNodes[GC] = [{ ...node('SF1', 'A', 1, 2), winner: o1 ? { name: o1, dojo: 'o1 dojo' } : null }, { id: 'F', round: 'Final', court: 'A', left: { ref: 'SF1' }, right: { team: 3 }, slot: 0, winner: null }];
    s.allMatches[GC] = [{ ...first, ...side('red', o1), ...side('white', ''), ready: false }, { ...s.allMatches[GC][2], ...side('red', o1), ...side('white', 'm1'), ready: !!o1 }];
    s.matches = s.allMatches[GC];
    return payload;
  };
  const base = bye(ALL), r = rebase(play(clone(base), GC, 1, `elim:${GC}:F`, { rp: ['D'] }), bye(NOT_OPEN), base), final = r.allMatches[GC][1];
  check(json([final.red, final.white, final.rp]) === json(['o1', 'm1', ['D']]) && r.singleElimComps[GC][0].name === 'o1' && r.singleElimNodes[GC][0].winner?.name === 'o1', `34: the Final keeps its players and point (${json(final)})`);
});

/** SF1 finished here by o1, who then goes into the Final (as the court action records it), and one point there against Masters' m1. */
function finalAfterFirst(base, finished = false) {
  const winner = { name: 'o1', dojo: 'o1 dojo' };
  const local = play(play(clone(base), GC, 0, `elim:${GC}:SF1`, { rp: ['M', 'K'], done: true, scoredBy: claimOf('desk') }), GC, 1, `elim:${GC}:F`, { ...side('red', 'o1'), ready: true });
  const history = local.state.courtActionHistory.A;
  history.at(-1).patches.push({ path: ['singleElimNodes', GC, 0, 'winner'], before: null, after: winner });
  local.state.singleElimNodes[GC][0].winner = winner;
  return play(local, GC, 1, `elim:${GC}:F`, finished ? { rp: ['D', 'D'], done: true } : { rp: ['D'] });
}
/** Open v Kids (SF1), its winner v Masters (Final). */
function draw3(winners) {
  const payload = bracketGC(winners, SOURCES.slice(0, 3)), s = payload.state;
  s.singleElimNodes[GC] = [node('SF1', 'A', 1, 2), { id: 'F', round: 'Final', court: 'A', left: { ref: 'SF1' }, right: { team: 3 }, slot: 0, winner: null }];
  s.allMatches[GC] = [s.allMatches[GC][0], { ...s.allMatches[GC][2], ...side('white', winners.Masters || '') }];
  s.matches = s.allMatches[GC];
  return payload;
}
for (const finished of [false, true]) run(`35 the first match refused, the Final ${finished ? 'finished' : 'started'} here`, () => {
  // A backup tablet scores SF1 (k1 ahead) and Masters is reopened, while this device finishes SF1 and scores the Final.
  const what = `35 ${finished ? 'finished' : 'started'}`, base = draw3(ALL), local = finalAfterFirst(base, finished);
  const server = changed(draw3({ ...ALL, Masters: '' }), s => { Object.assign(s.allMatches[GC][0], { wp: ['M'], scoredBy: claimOf('backup') }); });
  const r = rebase(local, server, base), [first, final] = r.allMatches[GC];
  check(json(first) === json(server.state.allMatches[GC][0]), `${what}: SF1 is the backup's (${json(first)})`);
  check(json([final.red, final.white, final.wp, final.rp, final.done]) === json(['', '', [], [], false]) && !final.completedResult, `${what}: the Final has no players or score (${json(final)})`);
  check(json(r.singleElimComps[GC]) === json(server.state.singleElimComps[GC]) && !r.singleElimNodes[GC][0].winner, `${what}: Masters' place waits, nobody advanced (${json(r.singleElimComps[GC])})`);
  const held = "Champions: k1 vs o1 is being scored on another device, so this court's score was not saved.";
  check(json(toasts) === json([`${held} ${notSaved('bracket', 'm1', 'o1')}`]), `${what}: the scorekeeper is told (${json(toasts)})`);
  // k1 then wins SF1 and Masters is decided again, for m2: the Final starts from nothing.
  Object.assign(first, { wp: ['M', 'K'], done: true });
  const E = vm.runInContext('KSMEngine', context), decided = { complete: true, winner: { name: 'm2', dojo: 'm2 dojo' } }, same = name => ({ complete: true, winner: { name, dojo: `${name} dojo` } });
  const comps = E.fillWinnerSlots(r.singleElimComps[GC], r.allMatches[GC], { Open: same('o1'), Kids: same('k1'), Masters: decided }, r.singleElimNodes[GC]);
  const set = E.syncIndividualSingleElim(r.singleElimNodes[GC], r.allMatches[GC], comps, 'A').updates.find(u => u.index === 1).set;
  check(comps[2].name === 'm2' && set.red === 'k1' && set.white === 'm2' && !E.grandChampionStarted([final]), `${what}: then k1 v m2, unscored (${json(set)})`);
});

run('36 the first match accepted: the Final keeps its score', () => {
  const base = draw3(ALL), server = draw3({ ...ALL, Masters: '' }), r = rebase(finalAfterFirst(base), server, base), [first, final] = r.allMatches[GC];
  check(first.done && json([final.red, final.white, final.rp]) === json(['o1', 'm1', ['D']]) && r.singleElimComps[GC][2].name === 'm1' && !toasts.length, `36: ${json(final)} ${json(toasts)}`);
});

run('37 a carried place leaves courts and finished matches alone', () => {
  // The draw is on Court B there.
  const onB = payload => changed(payload, s => { s.allMatches[GC].forEach(m => { m.court = 'B'; }); });
  const bracket = KINDS[0], base = onB(bracket.draw(ALL)), server = onB(bracket.draw(NOT_OPEN));
  const r = rebase(scoreFirst(bracket, clone(base)), server, base);
  kept(r, bracket, '37 bracket');
  check(json(r.allMatches[GC].map(m => m.court)) === '["B","B","B"]', `37: the courts (${json(r.allMatches[GC].map(m => m.court))})`);
  // A pool match finished there for o2, on the place that is empty now.
  const pool = KINDS[1], b = pool.draw(ALL), there = changed(pool.draw(NOT_OPEN), s => { Object.assign(s.allMatches[GC][1], { ...side('white', 'o2'), wp: ['M', 'K'], done: true }); });
  const p = rebase(scoreFirst(pool, clone(b)), there, b), { completedResult, ...played } = p.allMatches[GC][1];
  kept(p, pool, '37 pool');
  check(json(played) === json(there.state.allMatches[GC][1]), `37: the finished pool match (${json(played)})`);
});

for (const k of KINDS) run(`38 ${k.kind}: a Redo for a player another device replaced is forgotten`, () => {
  // o1's point was taken back here (it is on the Redo list); Open is corrected to o2, or reopened, elsewhere.
  const base = k.draw(ALL), undone = scoreFirst(k, clone(base));
  Object.assign(undone.state.allMatches[GC][0], { [k.points]: [] }); delete undone.state.allMatches[GC][0].scoredBy;
  undone.state.courtRedoHistory.A = undone.state.courtActionHistory.A; undone.state.courtActionHistory.A = [];
  const redo = r => r.courtRedoHistory.A.flatMap(e => e.patches || []).filter(p => p.path[0] === 'allMatches' && p.path[1] === GC).length;
  for (const [what, there] of [['corrected', { ...ALL, Open: 'o2' }], ['reopened', NOT_OPEN]]) {
    const r = rebase(undone, k.draw(there), base);
    check(!redo(r) && json(r.allMatches[GC][0][k.points]) === '[]', `38 ${k.kind} ${what}: ${redo(r)} patches left`);
  }
  check(redo(rebase(undone, k.draw(ALL), base)) > 0, `38 ${k.kind}: the same players, the Redo stays`);
});

run('39 a score dropped because the side is empty, or the draw is gone, there', () => {
  const k = KINDS[0], base = k.draw(ALL), scored = scoreFirst(k, clone(base)), waiting = { ...ALL, Masters: '' };
  const gone = changed(clone(base), s => { s.grandChampions = []; for (const key of ['allMatches', 'singleElimComps', 'singleElimNodes']) delete s[key][GC]; delete s.divisionCourts[GC];
    s.currentDivision = 'Open'; s.matches = s.allMatches.Open; s.courtState.A = { division: 'Open', index: 1 }; s.courtActiveDivision.A = 'Open'; });
  const dropped = (what, server) => {
    const r = rebase(scored, server, base);
    check(json(r.allMatches[GC] || null) === json(server.state.allMatches[GC] || null) || (r.allMatches[GC] || []).every(m => !m.wp.length && !m.rp.length && !m.done), `39 ${what}: no score there (${json(r.allMatches[GC])})`);
    check(json(toasts) === json([notSaved(k.kind, 'k1', 'o1')]), `39 ${what}: the scorekeeper is told (${json(toasts)})`);
  };
  dropped('divisions reordered', k.draw(waiting, ['Masters', 'Kids', 'Open', 'Women']));
  dropped('a division swapped', k.draw({ Kids: 'k1', Masters: 'm1', Women: 'w1' }, ['Teens', 'Kids', 'Masters', 'Women']));
  dropped('removed', gone);
  // The new winner put in there clears SF1, so the Final this device finished has nobody on that side.
  const three = draw3(ALL), s1 = three.state.allMatches[GC];
  Object.assign(s1[0], { rp: ['M', 'K'], done: true }); Object.assign(s1[1], side('red', 'o1')); three.state.singleElimNodes[GC][0].winner = { name: 'o1', dojo: 'o1 dojo' };
  const played = play(clone(three), GC, 1, `elim:${GC}:F`, { rp: ['D', 'D'], done: true }), server = draw3({ ...ALL, Open: 'o2' }), r = rebase(played, server, three);
  check(json([r.allMatches[GC][1].red, r.allMatches[GC][1].rp, r.allMatches[GC][1].done]) === json(['', [], false]) && json(toasts) === json([notSaved('bracket', 'm1', 'o1')]), `39 new winner put in: ${json(r.allMatches[GC][1])} ${json(toasts)}`);
  // The draw made again there with one division less: SF1 is gone, and is not added next to its Final.
  const two = bracketGC(ALL, SOURCES.slice(0, 2)), first = two.state.allMatches[GC][0];
  two.state.singleElimNodes[GC] = [{ id: 'F', round: 'Final', court: 'A', left: { team: 1 }, right: { team: 2 }, slot: 0, winner: null }];
  two.state.matches = two.state.allMatches[GC] = [{ ...first, elimNodeId: 'F', position: 'Final' }];
  const waits = draw3({ ...ALL, Masters: '' }), left = rebase(scoreFirst(k, clone(waits)), two, waits);
  check(json(left.allMatches[GC].map(m => [m.elimNodeId, m.rp])) === '[["F",[]]]' && json(toasts) === json([notSaved('bracket', 'k1', 'o1')]), `39 a division less: ${json(left.allMatches[GC])} ${json(toasts)}`);
  // Nothing to tell when the point was taken back here before the save. An ordinary bracket is told too (#305).
  rebase(undone(scoreFirst(k, clone(base)), 0), k.draw(waiting, ['Masters', 'Kids', 'Open', 'Women']), base);
  check(!toasts.length, `39 undone here: ${json(toasts)}`);
  rebase(play(tournament(), 'Open', 0, 'elim:Open:SF1', { wp: ['M'] }), changed(tournament(), s => { Object.assign(s.allMatches.Open[0], { white: '', wdojo: '' }); }));
  check(json(toasts) === json(["Open: the players changed on another device, so this court's score for o1 vs o2 was not saved."]), `39 an ordinary bracket: ${json(toasts)}`);
});

for (const k of KINDS) run(`40 ${k.kind}: a player put on a place here, with nothing scored yet, stays through a save conflict`, () => {
  const base = k.draw(NOT_OPEN), other = s => { s.allMatches.Kids[0].wp = ['D']; };
  // Decided here and filled; the other court saved something else meanwhile. The saved copy and this court's pointer have the match.
  const here = changed(decideOpenHere(k, base), s => { s.courtState.A = { division: GC, index: 0 }; s.courtActiveDivision.A = GC; });
  const r = rebase(here, changed(clone(base), other), base);
  check(sideText(r, k) === '["o1","k1",[]]' && k.places(r)[0].name === 'o1', `40 ${k.kind}: the player (${sideText(r, k)}, ${json(k.places(r)[0])})`);
  check(json(r.courtState.A) === json({ division: GC, index: 0 }), `40 ${k.kind}: Court A stays on the match (${json(r.courtState.A)})`);
  check(json(r.allMatches.Kids[0].wp) === '["D"]' && !toasts.length, `40 ${k.kind}: the other court's point, no notice (${json(toasts)})`);
  // Reopened there, or another person: the server's place.
  asServer(rebase(clone(k.draw(ALL)), k.draw(NOT_OPEN), k.draw(ALL)), k.draw(NOT_OPEN), `40 ${k.kind} reopened there`);
  // The same person on another place there already (two divisions won): the place waits for the director.
  const twice = changed(k.draw(NOT_OPEN), s => { Object.assign(k.places(s).at(-1), { name: 'o1', dojo: 'o1 dojo' }); });
  check(k.places(rebase(decideOpenHere(k, base), twice, base))[0].name === '', `40 ${k.kind}: one person on two places`);
  // The director's stand-in for that division differs: the sync decides.
  const standIn = changed(k.draw(NOT_OPEN), s => { s.grandChampions[0].standIns = { Open: { kind: 'runner-up', winner: 'o1' } }; });
  check(k.places(rebase(decideOpenHere(k, base), standIn, base))[0].name === '', `40 ${k.kind}: a stand-in chosen there`);
});

// The director's device moved the grand champion to Court B (it was not started there) while this one scored its first point.
for (const k of KINDS) run(`41 ${k.kind}: a draw started here keeps its row's court`, () => {
  const base = k.draw(ALL), server = changed(base, s => { s.grandChampions[0].court = 'B'; s.divisionCourts[GC] = 'B'; s.allMatches[GC].forEach(m => { m.court = 'B'; }); });
  const r = rebase(scoreFirst(k, clone(base)), server, base), m = r.allMatches[GC][0];
  check(json(m[k.points]) === '["M"]', `41 ${k.kind}: the point (${json(m[k.points])}, ${json(toasts)})`);
  check(r.grandChampions[0].court === 'A' && r.divisionCourts[GC] === 'A' && r.allMatches[GC].every(x => x.court === 'A'),
    `41 ${k.kind}: the started draw left its court (${r.grandChampions[0].court}, ${r.divisionCourts[GC]}, ${json(r.allMatches[GC].map(x => x.court))})`);
});

// #302: Court A has SF2 open and the other device makes SF1 ready again (a reopen). No match is moved. The court stays on
// SF2 through the save conflict, with and without a point on it.
for (const [what, wp] of [['with a point', ['M']], ['without a point', []]]) {
  run(`#302 ${what}`, () => {
    const won = m => { m.wp = ['M', 'K']; m.done = true; };
    const base = changed(tournament(), s => { won(s.allMatches.Open[0]); s.courtState.A.index = 1; });
    const local = wp.length ? playSF2({ wp, scoredBy: claimOf('desk') }, clone(base)) : clone(base);
    const server = changed(base, s => { s.allMatches.Open[0].wp = []; s.allMatches.Open[0].done = false; });
    const r = rebase(local, server, base);
    check(r.courtState.A.division === 'Open' && r.courtState.A.index === 1, `#302 ${what}: Court A stays on SF2 (${json(r.courtState.A)})`);
    check(json(r.allMatches.Open[1].wp) === json(wp) && json(r.allMatches.Open[0].wp) === '[]', `#302 ${what}: the point stays on SF2 (${json(r.allMatches.Open.map(m => m.wp))})`);
  });
}

run('#302 Court A is on SF3 before it hears of the reopen', () => {
  const base = changed(tournament(), s => { s.allMatches.Open[0].done = true; s.courtState.A.index = 1; });
  const local = changed(base, s => { s.allMatches.Open[1].wp = ['M', 'K']; s.allMatches.Open[1].done = true; s.courtState.A.index = 2; });
  const server = changed(base, s => { s.allMatches.Open[0].done = false; });
  const r = rebase(local, server, base);
  check(r.courtState.A.index === 2, `#302: Court A stays on the SF3 it has open (${json(r.courtState.A)})`);
});

run('#302 guard: the open match was finished on the other device', () => {
  const base = changed(tournament(), s => { s.allMatches.Open[0].done = true; s.courtState.A.index = 1; });
  const server = changed(base, s => { s.allMatches.Open[0].done = false; Object.assign(s.allMatches.Open[1], { wp: ['M', 'K'], done: true }); });
  const r = rebase(clone(base), server, base);
  check(r.courtState.A.index === 0, `#302 guard: the court goes on (${json(r.courtState.A)})`);
});

// A division drawn again starts at its first match, also when that draw meets a save conflict: the ids are the old ones, and
// here even the players of SF2 (Court A's open match) are.
for (const [what, names] of [['other players on SF2', ['o3', 'o5', 'o1', 'o6', 'o2', 'o4']], ['the same players on SF2', ['o1', 'o5', 'o3', 'o4', 'o2', 'o6']]]) {
  const base = changed(tournament(), s => { s.courtState.A.index = 1; });
  const again = changed(base, s => { redrawn('Open', names, 'A')(s); s.courtState.A.index = 0; });
  run(`#302 drawn again here, ${what}`, () => {
    const r = rebase(again, changed(base, s => { s.allMatches.Kids[0].rp = ['K']; }), base);
    check(r.allMatches.Open[0].white === names[0] && json(r.allMatches.Kids[0].rp) === '["K"]', `#302 drawn again here, ${what}: the new draw, and the other device's point`);
    check(json(r.courtState.A) === '{"division":"Open","index":0}', `#302 drawn again here, ${what}: Court A starts at the first match (${json(r.courtState.A)})`);
  });
  run(`#302 drawn again there, ${what}`, () => {
    const r = rebase(clone(base), again, base);
    check(json(r.courtState.A) === '{"division":"Open","index":0}', `#302 drawn again there, ${what}: Court A starts at the first match (${json(r.courtState.A)})`);
  });
}

if (failed) process.exit(1);
console.log(`PASS matches moved to the other court through save conflicts: ${count} checks`);
