// #216 PR B: the court Lineup action through a save conflict (HTTP 409 rebase).
//
// A Lineup is one court action (label "Lineup: <team>[, <team>]") that renames who fights in one team pairing before it
// starts. When its save meets a newer server copy, replayPendingCourtHistory() replays it onto that copy. It must be
// dropped as a whole (none of its patches applied) when, on the server copy, the pairing has moved on without this device:
//   * any bout of the pairing has started (done, a point, or a kachinuki index past the first member);
//   * another device gave the pairing a lineup (a bout `lineupSet` with names other than this entry's);
//   * another device holds a bout of the pairing (a fresh `scoredBy` claim);
// and the scorer is told ("Lineup not applied ..."). The same for an Undo or a Redo of a Lineup. Left alone:
//   * a Lineup on a pairing the server copy has not touched (replayed as before);
//   * a Next Match's white/red writes on a pairing that has started (a bracket feed is not a Lineup).
// Runs the app's rebaseLocalPayloadOnRecord() in a vm on hand-made payloads, as undo-rebase-test.mjs does.
import vm from 'node:vm';
import { extractFunction, html, engine, matchWritesSource, withDependencies } from './lib/ksm-source.mjs';
import { vmStore } from './lib/vm-store.mjs';

let failed = false, count = 0;
const check = (ok, name) => { count++; if (!ok) { console.log(`FAIL ${name}`); failed = true; } };
const clone = v => JSON.parse(JSON.stringify(v));

const constant = name => html.match(new RegExp(`const ${name}=[^\\n]*`))[0];
const code = [engine, constant('KSM_LOCAL_VIEW_STATE_KEYS'), constant('KSM_UNDO_LOG_LIMIT'), constant('KSM_TAB_ID'),
  ...['normalizeCourt', 'cloneJson', 'isValidMatchObject', 'matchSyncIdentity', 'legacyTiebreakSyncIdentity', 'matchHasSyncIdentity',
    'individualMatchReady', 'matchBelongsToCourtInState', 'nextReadyIndexInState', 'preserveOwnedCourtRuntimeState', 'applyPatchToStateObject',
    'resolveRebasePatch', 'mergeHistoryEntries', 'historyEntryIdentity', 'pendingLocalCourtActionsForRebase', 'ksmRebaseCutoff', 'ksmPendingMutationRevisions', 'undoLogEntryIdentity',
    'pendingLocalUndoLogForRebase', 'replayPendingCourtHistory', 'replayCourtMatchOps', 'courtMatchOpsWrites', 'mergeCourtHistoryStacks', 'ksmTeamDivisionPayload', 'rebaseLocalPayloadOnRecord',
    'ksmCarryGrandChampionDraws', 'ksmOwnHistoryEntry', 'ksmOtherRebaseCourts', 'ksmLineupPairings', 'ksmLineupRedoRefusal', 'ksmLineupUndoRefusal',
    'isIndividualPoolTiebreakMatch', 'reindexPointersAfterMatchReorder', 'normalizeIndividualPoolTiebreakOrderInState', 'normalizeAllIndividualPoolTiebreakOrder'].map(n => extractFunction(html, n))].join('\n')
  + ['KSM_UNCONFIRMED_MUTATIONS'].map(constant).join('\n')
  + '\n' + matchWritesSource;
const notices = [];
const context = {
  console,
  cloudSession: { clientId: 'court-a', court: 'A', revision: 10 },
  pinnedCourt: () => 'A',
  sanitizeLoadedTournamentState() {}, repairCompletedMatchResults() {},
  updateSaveStatus(message) { notices.push(String(message)); },
  writeCloudDiagnosticsState(d) { notices.push(JSON.stringify(d || {})); return d; },
  showKsmToast(message) { notices.push(String(message)); },
  replayStructuralEdit: () => false, mergeLocalEditsThreeWay: () => [],
  rebaseDivisionRenamesForMerge: (rebased, local, base, server) => ({ local, base, server, refused: [], blocked: [] }), noteDivisionRenamesRefused() {},
  noteStructuralEditBlockedByRename() {}, dropOrphanedDivisionStructure() {},
};
vmStore(context, { currentCourt: 'A' });
vm.createContext(context);
vm.runInContext(withDependencies(html, code, { exclude: Object.keys(context) }), context);

const MISSING = { __ksmMissing: true };
const DIV = 'Team Tournament', PAIR = 'Team 1|Team 2', PAIR2 = 'Team 3|Team 4';
const POS = ['Senpo', 'Jiho', 'Chuken', 'Fukusho', 'Taisho'];
const bout = (pair, position, white, red, extra = {}) => {
  const [tw, tr] = pair.split('|');
  return { division: DIV, pool: 'A', type: 'teamPosition', teamPair: pair, position, teamWhite: tw, teamRed: tr, wdojo: tw, rdojo: tr,
    white, red, wp: [], rp: [], done: false, court: 'A', origin: 'TEMPLATE', ...extra };
};
// Pairing 1 (indexes 0-4) then pairing 2 (indexes 5-9): the names are "<pos>1"/"<pos>2" and "<pos>3"/"<pos>4".
const matches = () => [...POS.map(p => bout(PAIR, p, `${p}1`, `${p}2`)), ...POS.map(p => bout(PAIR2, p, `${p}3`, `${p}4`))];
const idOf = m => context.matchSyncIdentity(m);
const t = n => `2026-12-20T10:00:0${n}.000Z`;
const st = ({ list = matches(), done = [], undone = [], log = [] } = {}) => ({
  allMatches: { [DIV]: list },
  courtState: { A: { division: DIV, index: 0 }, B: { division: null, index: 0 } }, courtActiveDivision: { A: DIV },
  courtActionHistory: { A: clone(done), B: [] }, courtRedoHistory: { A: clone(undone), B: [] }, courtUndoLog: { A: clone(log), B: [] },
});
// "Lineup: Team 1": White's Chuken and Fukusho of pairing 1 renamed (indexes 2 and 3), marked lineupSet.
const LINEUP = { format: 'patch-v1', label: 'Lineup: Team 1', court: 'A', when: t(1), clientId: 'court-a', revision: 10, patches: [
  { path: ['allMatches', DIV, 2, 'white'], before: 'Chuken1', after: 'New C', matchIdentity: idOf(bout(PAIR, 'Chuken')) },
  { path: ['allMatches', DIV, 2, 'lineupSet'], before: MISSING, after: true, matchIdentity: idOf(bout(PAIR, 'Chuken')) },
  { path: ['allMatches', DIV, 3, 'white'], before: 'Fukusho1', after: 'New F', matchIdentity: idOf(bout(PAIR, 'Fukusho')) },
  { path: ['allMatches', DIV, 3, 'lineupSet'], before: MISSING, after: true, matchIdentity: idOf(bout(PAIR, 'Fukusho')) },
] };
const withLineup = (list = matches()) => { list[2] = { ...list[2], white: 'New C', lineupSet: true }; list[3] = { ...list[3], white: 'New F', lineupSet: true }; return list; };
const logEntry = (kind, of, when) => ({ format: 'history-op-v1', kind, court: 'A', when, clientId: 'court-a', revision: 10,
  target: [of.clientId, of.when, of.court, of.label].join('|'), label: of.label, patches: clone(of.patches) });
const rebase = (local, server) => {
  notices.length = 0;
  return context.rebaseLocalPayloadOnRecord({ setup: {}, state: local }, { revision: 11, payload: { setup: {}, state: server } }, 10, null).state;
};
const pairing = s => s.allMatches[DIV].filter(m => m.teamPair === PAIR);
const whites = s => pairing(s).map(m => m.white).join(',');
const ORIGINAL = POS.map(p => `${p}1`).join(',');
const LINED = 'Senpo1,Jiho1,New C,New F,Taisho1';
const told = () => notices.some(n => /Lineup not applied/i.test(n));
const freshClaim = () => ({ clientId: 'court-b-tablet', tabId: 'x', name: 'Court B tablet', at: Date.now() });

// 0. Control: the server copy changed only the other pairing (a point there): the Lineup replays as before.
{
  const server = matches(); server[5].wp = ['M'];
  const r = rebase(st({ list: withLineup(), done: [LINEUP] }), st({ list: server }));
  check(whites(r) === LINED, `0: a Lineup on an untouched pairing is replayed (${whites(r)})`);
  check(r.allMatches[DIV][2].lineupSet === true, '0: and marks the bouts lineupSet');
  check(!told(), `0: no "Lineup not applied" notice (${notices.join(' | ')})`);
}

// 1. The pairing's Senpo got a point on another device meanwhile: the whole Lineup is dropped, the scorer told.
{
  const server = matches(); server[0].wp = ['M'];
  const r = rebase(st({ list: withLineup(), done: [LINEUP] }), st({ list: server }));
  check(whites(r) === ORIGINAL, `1: a started pairing keeps the server's names (${whites(r)})`);
  check(!pairing(r).some(m => m.lineupSet), '1: no bout of it marked lineupSet');
  check(JSON.stringify(r.allMatches[DIV][0].wp) === '["M"]', '1: the other device\'s point kept');
  check(told(), `1: the scorer is told the Lineup was not applied (${notices.join(' | ')})`);
}

// 2. The pairing's Senpo was finished (done, no points: hikiwake) on another device.
{
  const server = matches(); server[0].done = true; server[0].completedResult = { winner: '', hikiwake: true };
  const r = rebase(st({ list: withLineup(), done: [LINEUP] }), st({ list: server }));
  check(whites(r) === ORIGINAL, `2: a pairing with a finished bout keeps the server's names (${whites(r)})`);
  check(told(), '2: the scorer is told');
}

// 3. Another device set its own lineup on the pairing (Fukusho only): the whole entry is dropped, Chuken too.
{
  const server = matches(); server[3] = { ...server[3], white: 'Their F', lineupSet: true };
  const r = rebase(st({ list: withLineup(), done: [LINEUP] }), st({ list: server }));
  check(whites(r) === 'Senpo1,Jiho1,Chuken1,Their F,Taisho1', `3: the other device's lineup stays, none of this one is applied (${whites(r)})`);
  check(!r.allMatches[DIV][2].lineupSet, '3: Chuken not marked lineupSet');
  check(told(), '3: the scorer is told');
}

// 4. Another device holds a bout of the pairing (claimed Senpo, no point yet).
{
  const server = matches(); server[0].scoredBy = freshClaim();
  const r = rebase(st({ list: withLineup(), done: [LINEUP] }), st({ list: server }));
  check(whites(r) === ORIGINAL, `4: a pairing held by another device keeps the server's names (${whites(r)})`);
  check(r.allMatches[DIV][0].scoredBy?.clientId === 'court-b-tablet', '4: the claim stays');
  check(told(), '4: the scorer is told');
}

// 5. Kachinuki: the other device's bout moved on to White's second member (wIndex 1) on the server copy.
{
  const kBout = (extra = {}) => ({ division: DIV, pool: 'A', type: 'kachinuki', teamPair: PAIR, position: 'Kachinuki', teamWhite: 'Team 1', teamRed: 'Team 2',
    wdojo: 'Team 1', rdojo: 'Team 2', lineupW: ['A1', 'B1', 'C1'], lineupR: ['A2', 'B2', 'C2'], wIndex: 0, rIndex: 0, white: 'A1', red: 'A2',
    wp: [], rp: [], done: false, court: 'A', origin: 'TEMPLATE', ...extra });
  const k0 = kBout();
  const entry = { format: 'patch-v1', label: 'Lineup: Team 2', court: 'A', when: t(1), clientId: 'court-a', revision: 10, patches: [
    { path: ['allMatches', DIV, 0, 'lineupR'], before: ['A2', 'B2', 'C2'], after: ['A2', 'B2', 'New C2'], matchIdentity: idOf(k0) },
    { path: ['allMatches', DIV, 0, 'lineupSet'], before: MISSING, after: true, matchIdentity: idOf(k0) },
  ] };
  const local = [kBout({ lineupR: ['A2', 'B2', 'New C2'], lineupSet: true })];
  // Another device: A1 beat A2 ... and the next bout of the pairing is on: wIndex 0 vs rIndex 1 (index > 0).
  const server = [kBout({ done: true, wp: ['M', 'M'], completedResult: { winner: 'A1' } }), kBout({ rIndex: 1, red: 'B2' })];
  const r = rebase(st({ list: local, done: [entry] }), st({ list: server }));
  const bouts = r.allMatches[DIV];
  check(bouts.length === 2, `5: no bout added or removed (${bouts.length})`);
  check(bouts.every(m => JSON.stringify(m.lineupR) === '["A2","B2","C2"]' && !m.lineupSet), `5: a kachinuki pairing that moved on keeps the server's lineup (${JSON.stringify(bouts.map(m => m.lineupR))})`);
  check(told(), '5: the scorer is told');
}

// 6. Undo of a saved Lineup, after another device started the pairing: the Undo is not replayed (the names stay).
{
  const server = withLineup(); server[0].wp = ['M'];
  const r = rebase(st({ list: matches(), undone: [LINEUP], log: [logEntry('UNDO', LINEUP, t(2))] }), st({ list: server, done: [LINEUP] }));
  check(whites(r) === LINED, `6: an Undo of a Lineup on a started pairing changes no name (${whites(r)})`);
  check(r.allMatches[DIV][2].lineupSet === true, '6: the bouts stay lineupSet');
  check(told(), '6: the scorer is told');
}

// 7. Redo of a Lineup whose Undo was saved, after another device started the pairing: not replayed.
{
  const undoSaved = logEntry('UNDO', LINEUP, t(2));
  const server = matches(); server[0].rp = ['K'];
  const r = rebase(st({ list: withLineup(), done: [LINEUP], log: [undoSaved, logEntry('REDO', LINEUP, t(3))] }), st({ list: server, undone: [LINEUP], log: [undoSaved] }));
  check(whites(r) === ORIGINAL, `7: a Redo of a Lineup on a started pairing changes no name (${whites(r)})`);
  check(told(), '7: the scorer is told');
}

// 8. Undo of a saved Lineup on a pairing nobody touched: replayed as before (control).
{
  const server = withLineup(); server[5].wp = ['M'];
  const r = rebase(st({ list: matches(), undone: [LINEUP], log: [logEntry('UNDO', LINEUP, t(2))] }), st({ list: server, done: [LINEUP] }));
  check(whites(r) === ORIGINAL, `8: an Undo of a Lineup on an untouched pairing is replayed (${whites(r)})`);
  check(!told(), '8: no notice');
}

// 9. A Next Match feeding a bracket writes white/red on a pairing that has started: not a Lineup, replayed as before.
{
  const local = matches(); local[1].red = 'Fed Jiho';
  const entry = { format: 'patch-v1', label: 'Next Match: Senpo1 vs Senpo2', court: 'A', when: t(1), clientId: 'court-a', revision: 10, patches: [
    { path: ['allMatches', DIV, 1, 'red'], before: 'Jiho2', after: 'Fed Jiho', matchIdentity: idOf(bout(PAIR, 'Jiho')) },
  ] };
  const server = matches(); server[0].wp = ['M'];
  const r = rebase(st({ list: local, done: [entry] }), st({ list: server }));
  check(r.allMatches[DIV][1].red === 'Fed Jiho', `9: a Next Match's red write on a started pairing is replayed (${r.allMatches[DIV][1].red})`);
  check(!told(), '9: no Lineup notice');
}

// Review findings (#216 PR B review).
const LINEUP_ID = context.historyEntryIdentity(LINEUP);
const inStacks = (s, id) => [...(s.courtActionHistory?.A || []), ...(s.courtRedoHistory?.A || [])].some(e => context.historyEntryIdentity(e) === id);

// 10. A second 409: the rebased copy (with the dropped Lineup) meets the server again. The other device's lineup stays.
{
  const server = matches(); server[3] = { ...server[3], white: 'Their F', lineupSet: true };
  const once = rebase(st({ list: withLineup(), done: [LINEUP] }), st({ list: server }));
  const r = rebase(clone(once), st({ list: clone(server) }));
  check(whites(r) === 'Senpo1,Jiho1,Chuken1,Their F,Taisho1', `10: a second rebase does not replay the dropped Lineup (${whites(r)})`);
  check(!r.allMatches[DIV][2].lineupSet, '10: Chuken not marked lineupSet');
}

// 11. This device's own saved lineup on the server is its own: a saved Chuken Lineup (a->b), then a pending Fukusho
// Lineup, then a pending Chuken Lineup (b->c). Both pending entries replay: Fukusho applied, Chuken = c.
{
  const cid = idOf(bout(PAIR, 'Chuken')), fid = idOf(bout(PAIR, 'Fukusho'));
  const SAVED = { format: 'patch-v1', label: 'Lineup: Team 1', court: 'A', when: t(1), clientId: 'court-a', revision: 9, patches: [
    { path: ['allMatches', DIV, 2, 'white'], before: 'Chuken1', after: 'B', matchIdentity: cid },
    { path: ['allMatches', DIV, 2, 'lineupSet'], before: MISSING, after: true, matchIdentity: cid },
  ] };
  const FUK = { format: 'patch-v1', label: 'Lineup: Team 1', court: 'A', when: t(2), clientId: 'court-a', revision: 10, patches: [
    { path: ['allMatches', DIV, 3, 'white'], before: 'Fukusho1', after: 'New F', matchIdentity: fid },
    { path: ['allMatches', DIV, 3, 'lineupSet'], before: MISSING, after: true, matchIdentity: fid },
  ] };
  const CHU = { format: 'patch-v1', label: 'Lineup: Team 1', court: 'A', when: t(3), clientId: 'court-a', revision: 10, patches: [
    { path: ['allMatches', DIV, 2, 'white'], before: 'B', after: 'C', matchIdentity: cid },
  ] };
  const local = matches(); local[2] = { ...local[2], white: 'C', lineupSet: true }; local[3] = { ...local[3], white: 'New F', lineupSet: true };
  const server = matches(); server[2] = { ...server[2], white: 'B', lineupSet: true }; server[5].wp = ['M'];
  const r = rebase(st({ list: local, done: [SAVED, FUK, CHU] }), st({ list: server, done: [SAVED] }));
  check(whites(r) === 'Senpo1,Jiho1,C,New F,Taisho1', `11: this device's pending Lineups replay over its own saved one (${whites(r)})`);
  check(!told(), `11: no "Lineup not applied" notice (${notices.join(' | ')})`);
}

// 12. After a refusal the dropped Lineup is on neither Undo nor Redo stack (a local Undo/Redo must not write its names).
{
  const server = matches(); server[3] = { ...server[3], white: 'Their F', lineupSet: true };
  const r = rebase(st({ list: withLineup(), done: [LINEUP] }), st({ list: server }));
  check(!inStacks(r, LINEUP_ID), '12: a dropped Lineup is not on the Undo/Redo stacks');
  const s6 = withLineup(); s6[0].wp = ['M'];
  const r6 = rebase(st({ list: matches(), undone: [LINEUP], log: [logEntry('UNDO', LINEUP, t(2))] }), st({ list: s6, done: [LINEUP] }));
  check(!inStacks(r6, LINEUP_ID), '12: a Lineup whose Undo was dropped is not on the Undo/Redo stacks');
}

// #285: Redo pressed on this device, on its live matches (no save conflict). The Undo's log entry keeps the pairing's names as
// the Undo left them (`lineup`, ksmLineupPairings()); Redo is refused when they were changed by another device's Lineup since.
{
  const undoneOn = list => [{ ...logEntry('UNDO', LINEUP, t(2)), lineup: clone(context.ksmLineupPairings(LINEUP, { allMatches: { [DIV]: list } })) }];
  const refusal = (now, log = undoneOn(matches())) => context.ksmLineupRedoRefusal(LINEUP, log, { allMatches: { [DIV]: now } });
  const change = (i, set, list = matches()) => { list[i] = { ...list[i], ...set }; return list; };
  check(refusal(matches()) === null, '13: an untouched pairing: Redo allowed');
  check(refusal(change(5, { white: 'X', lineupSet: true, wp: ['M'] })) === null, '13: another pairing changed: Redo allowed');
  check(/another device changed/.test(refusal(change(2, { white: 'Their C', lineupSet: true }))), '13: the same bout given another lineup: refused');
  check(/another device changed/.test(refusal(change(3, { red: 'Their F', lineupSet: true }))), '13: the other side of a bout: refused');
  check(/another device changed/.test(refusal(change(0, { white: 'Their S', lineupSet: true }))), '13: a bout the Lineup does not write: refused');
  check(/has started/.test(refusal(change(0, { wp: ['M'] }))), '13: a started pairing: refused');
  check(/being scored on Court B tablet/.test(refusal(change(0, { scoredBy: freshClaim() }))), '13: a held pairing: refused');
  check(refusal(change(2, { white: 'Roster C' })) === null, '13: only a roster rename: Redo allowed');
  const early = () => change(0, { white: 'Early S', lineupSet: true });
  check(refusal(early(), undoneOn(early())) === null, '13: another device\'s lineup from before the Undo: Redo allowed');
  check(/another device changed/.test(refusal(change(0, { white: 'Later S' }, early()), undoneOn(early()))), '13: ... changed again since: refused');
  // The latest Undo counts, and another entry's Undo does not.
  const other = { ...LINEUP, when: t(5) };
  check(refusal(early(), [...undoneOn(matches()), ...undoneOn(early())]) === null, '13: the latest Undo\'s names count');
  check(/another device changed/.test(refusal(early(), [...undoneOn(matches()), { ...undoneOn(early())[0], target: context.historyEntryIdentity(other) }])), '13: another action\'s Undo is not used');
  // Undone on an older version (no `lineup` on the log entry), or the log entry dropped: the bouts it writes are compared with the names it replaced.
  check(refusal(matches(), []) === null, '13: no names kept, untouched: Redo allowed');
  check(/another device changed/.test(refusal(change(2, { white: 'Their C', lineupSet: true }), [])), '13: no names kept, the same bout changed: refused');
  // ... a kachinuki Lineup's patches are one slot each: a pairing with an earlier lineup, untouched since, then changed elsewhere.
  const kachi = (extra = {}) => ({ division: DIV, pool: 'A', type: 'kachinuki', teamPair: PAIR, position: 'Kachinuki', teamWhite: 'Team 1', teamRed: 'Team 2',
    lineupW: ['A1', 'Early B1', 'C1'], lineupR: ['A2', 'B2', 'C2'], wIndex: 0, rIndex: 0, white: 'A1', red: 'A2', wp: [], rp: [], done: false, court: 'A', origin: 'TEMPLATE', lineupSet: true, ...extra });
  const slots = { ...LINEUP, patches: [{ path: ['allMatches', DIV, 0, 'lineupW', 1], before: 'Early B1', after: 'New B1', matchIdentity: idOf(kachi()) }] };
  const kachiRefusal = bout => context.ksmLineupRedoRefusal(slots, [], { allMatches: { [DIV]: [bout] } });
  check(kachiRefusal(kachi()) === null, `13: no names kept, kachinuki untouched: Redo allowed (${kachiRefusal(kachi())})`);
  check(/another device changed/.test(kachiRefusal(kachi({ lineupW: ['A1', 'Their B1', 'C1'] }))), '13: no names kept, the same kachinuki slot changed: refused');
  check(context.ksmLineupRedoRefusal({ ...LINEUP, label: 'Next Match: x' }, [], { allMatches: { [DIV]: change(0, { wp: ['M'] }) } }) === null, '13: another action: never refused');
}

// A kachinuki pairing of a round robin: its pairing id is two row numbers.
const rrBout = (lineupW = ['A1', 'B1', 'C1'], extra = {}) => ({ division: DIV, pool: 'A', type: 'kachinuki', teamPair: '0-1', position: 'Kachinuki', teamWhite: 'Team 1', teamRed: 'Team 2',
  wdojo: 'Team 1', rdojo: 'Team 2', lineupW, lineupR: ['A2', 'B2', 'C2'], wIndex: 0, rIndex: 0, white: 'A1', red: 'A2', wp: [], rp: [], done: false, court: 'A', origin: 'TEMPLATE', ...extra });
const slotLineup = (n, slot, before, after, revision = 10) => ({ format: 'patch-v1', label: 'Lineup: Team 1', court: 'A', when: t(n), clientId: 'court-a', revision,
  patches: [{ path: ['allMatches', DIV, 0, 'lineupW', slot], before, after, matchIdentity: idOf(rrBout()) }] });

// 14 (#333). This device's own saved kachinuki lineup is its own: a second Lineup of the same place, and of another, is replayed.
{
  const saved = slotLineup(1, 1, 'B1', 'One', 9), again = slotLineup(2, 1, 'One', 'Two'), third = slotLineup(3, 2, 'C1', 'Three');
  const server = () => st({ list: [rrBout(['A1', 'One', 'C1'], { lineupSet: true })], done: [saved] });
  const r = rebase(st({ list: [rrBout(['A1', 'Two', 'Three'], { lineupSet: true })], done: [saved, again, third] }), server());
  check(JSON.stringify(r.allMatches[DIV][0].lineupW) === '["A1","Two","Three"]', `14: this device's later kachinuki Lineups are replayed (${r.allMatches[DIV][0].lineupW})`);
  check(!told(), `14: no notice (${notices.join(' | ')})`);
  // Another device's name in a place this one did not write, or in the place it did.
  for (const theirs of [['Their A', 'One', 'C1'], ['A1', 'Their B', 'C1']]) {
    const o = rebase(st({ list: [rrBout(['A1', 'Two', 'C1'], { lineupSet: true })], done: [saved, again] }), st({ list: [rrBout(theirs, { lineupSet: true })], done: [saved] }));
    check(JSON.stringify(o.allMatches[DIV][0].lineupW) === JSON.stringify(theirs), `14: another device's kachinuki lineup stays (${o.allMatches[DIV][0].lineupW})`);
    check(told(), '14: ... and the scorer is told');
  }
}

// 15 (#332). The notice names the teams, not the pairing's id.
{
  const lineup = slotLineup(1, 1, 'B1', 'One');
  rebase(st({ list: [rrBout(['A1', 'One', 'C1'], { lineupSet: true })], done: [lineup] }), st({ list: [rrBout(undefined, { wp: ['M'] })] }));
  check(notices.some(n => n.includes('Lineup not applied: Team 1 vs Team 2 has started')) && !notices.some(n => n.includes('0-1')), `15: the teams are named (${notices.join(' | ')})`);
}

// 16 (#299). Undo pressed on this device: refused when the pairing has moved on elsewhere since the Lineup.
{
  const entry = { ...LINEUP, lineup: clone(context.ksmLineupPairings(LINEUP, { allMatches: { [DIV]: withLineup() } })) };
  const refusal = (now, e = entry, log = []) => context.ksmLineupUndoRefusal(e, log, { allMatches: { [DIV]: now } });
  const change = (i, set) => { const list = withLineup(); list[i] = { ...list[i], ...set }; return list; };
  for (const [e, name] of [[entry, ''], [LINEUP, ' (an entry of an older version)']]) {
    check(refusal(withLineup(), e) === null, `16: nothing changed since: Undo allowed${name}`);
    check(/another device changed/.test(refusal(change(2, { white: 'Their C' }), e)), `16: the same place changed: refused${name}`);
    check(/has started/.test(refusal(change(0, { wp: ['M'] }), e)), `16: a started pairing: refused${name}`);
    check(/being scored on Court B tablet/.test(refusal(change(0, { scoredBy: freshClaim() }), e)), `16: a held pairing: refused${name}`);
    check(refusal(change(5, { white: 'X', lineupSet: true, wp: ['M'] }), e) === null, `16: another pairing changed: Undo allowed${name}`);
  }
  check(/another device changed/.test(refusal(change(2, { red: 'Their R' }))), '16: the other side of the bout: refused (Undo would take its lineup mark away)');
  check(refusal(change(0, { white: 'Roster S' })) === null, '16: only a roster rename: Undo allowed');
  const slot = slotLineup(1, 1, 'B1', 'One'), on = (w) => ({ allMatches: { [DIV]: [rrBout(w, { lineupSet: true })] } });
  check(context.ksmLineupUndoRefusal(slot, [], on(['A1', 'One', 'C1'])) === null, '16: kachinuki untouched: Undo allowed');
  check(/another device changed/.test(context.ksmLineupUndoRefusal(slot, [], on(['A1', 'Their B', 'C1']))), '16: the same kachinuki place changed: refused');
  check(context.ksmLineupUndoRefusal({ ...entry, label: 'White M' }, [], { allMatches: { [DIV]: change(0, { wp: ['M'] }) } }) === null, '16: another action: never refused');
}

// 17 (#299 review). A roster edit that reached the bout while the Lineup was undone, or that a save conflict brings, is no lineup of another device.
{
  const entry = { ...LINEUP, lineup: clone(context.ksmLineupPairings(LINEUP, { allMatches: { [DIV]: withLineup() } })) };
  const edited = () => { const list = matches(); list[2].red = 'Roster C'; return list; };
  const undo = (e, log, list) => context.ksmLineupUndoRefusal(e, log, { allMatches: { [DIV]: list } });
  const redone = { ...logEntry('REDO', LINEUP, t(3)), lineup: clone(context.ksmLineupPairings(LINEUP, { allMatches: { [DIV]: withLineup(edited()) } })) };
  check(undo(entry, [redone], withLineup(edited())) === null, '17: Undo after a Redo compares the names the Redo left');
  const theirs = withLineup(edited()); theirs[2] = { ...theirs[2], white: 'Their C' };
  check(/another device changed/.test(undo(entry, [redone], theirs)), '17: ... and still finds another device\'s lineup');
  // The Lineup through a save conflict, then its Redo.
  const r = rebase(st({ list: withLineup(), done: [entry] }), st({ list: edited() }));
  check(whites(r) === LINED && r.allMatches[DIV][2].red === 'Roster C' && !told(), `17: the Lineup is replayed next to the roster edit (${whites(r)})`);
  check(undo(r.courtActionHistory.A[0], r.courtUndoLog.A, r.allMatches[DIV]) === null, '17: and can be undone');
  const undone = { ...logEntry('UNDO', LINEUP, t(2)), lineup: clone(context.ksmLineupPairings(LINEUP, { allMatches: { [DIV]: matches() } })) };
  const again = { ...redone, lineup: entry.lineup };
  const r2 = rebase(st({ list: withLineup(), done: [entry], log: [undone, again] }), st({ list: edited(), undone: [entry], log: [undone] }));
  check(whites(r2) === LINED && undo(r2.courtActionHistory.A[0], r2.courtUndoLog.A, r2.allMatches[DIV]) === null, `17: a Redo replayed next to it can be undone (${whites(r2)})`);
  // Kachinuki: the roster edit is another place of the list.
  const slot = { ...slotLineup(1, 1, 'B1', 'One') }, mark = { path: ['allMatches', DIV, 0, 'lineupSet'], before: MISSING, after: true, matchIdentity: idOf(rrBout()) };
  slot.patches.push(mark);
  const list = [rrBout(['A1', 'One', 'C1'], { lineupSet: true })]; slot.lineup = clone(context.ksmLineupPairings(slot, { allMatches: { [DIV]: list } }));
  const k = rebase(st({ list, done: [slot] }), st({ list: [rrBout(['A1', 'B1', 'Roster C'])] }));
  check(JSON.stringify(k.allMatches[DIV][0].lineupW) === '["A1","One","Roster C"]' && undo(k.courtActionHistory.A[0], [], k.allMatches[DIV]) === null, `17: the same for kachinuki (${k.allMatches[DIV][0].lineupW})`);
}

// 18 (#336). Two Lineups of the same place made offline, while a roster edit changed the other side of the bout: both are saved.
{
  const cid = idOf(bout(PAIR, 'Chuken'));
  const one = { ...LINEUP, patches: LINEUP.patches.slice(0, 2) };
  const two = { ...LINEUP, when: t(2), patches: [{ path: ['allMatches', DIV, 2, 'white'], before: 'New C', after: 'Two C', matchIdentity: cid }] };
  const list = name => { const l = matches(); l[2] = { ...l[2], white: name, lineupSet: true }; return l; };
  const left = (e, l) => { e.lineup = clone(context.ksmLineupPairings(e, { allMatches: { [DIV]: l } })); };
  left(one, list('New C')); left(two, list('Two C'));
  const server = matches(); server[2].red = 'Roster C';
  const r = rebase(st({ list: list('Two C'), done: [one, two] }), st({ list: server }));
  check(r.allMatches[DIV][2].white === 'Two C' && r.allMatches[DIV][2].red === 'Roster C', `18: both Lineups are replayed (${r.allMatches[DIV][2].white})`);
  check(!told(), `18: no notice (${notices.join(' | ')})`);
  const theirs = matches(); theirs[2] = { ...theirs[2], white: 'Their C', lineupSet: true };
  check(rebase(st({ list: list('Two C'), done: [one, two] }), st({ list: theirs })).allMatches[DIV][2].white === 'Their C' && told(), "18: another device's lineup stays");
}

if (failed) process.exit(1);
console.log(`PASS #216 Lineup sync guard: ${count} checks`);
