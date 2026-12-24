// A court per match (#13): two devices saving at once (HTTP 409 rebase) and state.matchCourts.
// A move made here and scores saved there are both kept; two different moves are both kept; one
// match moved two ways keeps the server's ("Match court" notice); a move of a match the server copy
// has started, claimed or finished, or of a division it drew again, is dropped with the notice.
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
const { load } = vmStore(context, { currentCourt: 'A' });
vm.createContext(context);
const code = [matchWritesSource, extractFunction(html, 'rebaseLocalPayloadOnRecord')].join('\n');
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
const run = (name, fn) => { try { fn(); } catch (e) { check(false, `${name}: ${e.message}`); } };

run('1 move here, scores there', () => {
  const server = changed(tournament(), s => { s.allMatches.Open[0].wp = ['M']; s.allMatches.Kids[0].rp = ['K']; });
  const r = rebase(move(tournament(), 'Open', 'SF2', 'B'), server);
  check(entry(r, 'Open', 'SF2') === 'B' && court(r, 'Open', 'SF2') === 'B', `1: the move is kept (${json(r.matchCourts)}, ${court(r, 'Open', 'SF2')})`);
  check(json(r.allMatches.Open[0].wp) === '["M"]' && json(r.allMatches.Kids[0].rp) === '["K"]', '1: the other device\'s points are kept');
  check(!noticed(), `1: no notice (${json(toasts)})`);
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

run('7 no moves: as before', () => {
  const local = changed(tournament(), s => { s.awards = [{ award: 'Spirit', name: 'o1', dojo: 'o1 dojo' }]; });
  const server = changed(tournament(), s => { s.allMatches.Open[0].wp = ['M']; });
  const r = rebase(local, server);
  check(!('matchCourts' in r) && !json(r).includes('matchCourts'), '7: no matchCourts key');
  check(isDeepStrictEqual(clone(r.allMatches), server.state.allMatches), '7: the matches are the server\'s');
  check(r.awards.length === 1 && !toasts.length, `7: this device's edit is kept, no notice (${json(toasts)})`);
});

if (failed) process.exit(1);
console.log(`PASS matches moved to the other court through save conflicts: ${count} checks`);
