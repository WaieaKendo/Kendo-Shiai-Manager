// #216 PR B: a Registration roster rename and the bouts it renamed (#278) through a save conflict (HTTP 409 rebase).
//
// Renaming a team member in Registration also renames that member in the team's bouts that have not started
// (ksmFollowRosterEdit()). That bout write is not a court action, and `allMatches` is not among the three-way merged keys:
// when the save meets a newer server copy (a court scored meanwhile), mergeLocalEditsThreeWay() keeps the roster rename
// (`teams`) but the rebased copy takes the server's bouts, so the unstarted bouts went back to the old name while the
// roster shows the new one. After the merge the rebase must re-follow the roster for each member this device changed
// whose change survived the merge (reconcileRosterFollow(), app/engine/team-substitution.ts), never touching a bout that
// has started, is held by another device, or had its lineup set at the court; a member whose change lost the merge (the
// other device changed it too, server kept) changes no bout.
// Runs the app's performCloudSave + rebaseLocalPayloadOnRecord in a vm against a stubbed server, as conflict-merge-test.mjs.
import vm from 'node:vm';
import { extractFunction, withDependencies, html } from './lib/ksm-source.mjs';

let failed = false;
const check = (ok, name) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed = true; };
const clone = v => JSON.parse(JSON.stringify(v));

const code = [
  "const KSM_LOCAL_VIEW_STATE_KEYS=new Set(['currentCourt','publicCourt','currentDivision','matches','current','score']);",
  "function normalizeCourt(value){return String(value||'').toUpperCase()==='B'?'B':'A'}",
  "function cloneJson(value){return JSON.parse(JSON.stringify(value))}",
  extractFunction(html, 'rememberCloudBase'),
  extractFunction(html, 'rebaseLocalPayloadOnRecord'),
  extractFunction(html, 'performCloudSave'),
].join('\n');

const T = 'Team Tournament', POS = ['Senpo', 'Jiho', 'Chuken', 'Fukusho', 'Taisho'], KEYS = ['senpo', 'jiho', 'chuken', 'fukusho', 'taisho'];
const team = (id, name, n) => ({ id, team: name, teamDivisionId: T, ...Object.fromEntries(KEYS.map((k, i) => [k, `${POS[i]}${n}`])) });
const bout = (pair, position, white, red) => {
  const [tw, tr] = pair.split('|');
  return { division: T, pool: 'A', type: 'teamPosition', teamPair: pair, position, teamWhite: tw, teamRed: tr, wdojo: tw, rdojo: tr,
    white, red, wp: [], rp: [], done: false, court: 'A', origin: 'TEMPLATE' };
};
// Team 1 plays Team 2 (indexes 0-4) and Team 3 (indexes 5-9).
const pairs = () => [...POS.map(p => bout('Team 1|Team 2', p, `${p}1`, `${p}2`)), ...POS.map(p => bout('Team 1|Team 3', p, `${p}1`, `${p}3`))];
const payload = (over = {}) => ({ schemaVersion: '1.1', setup: { tName: 'Cup' }, state: {
  divisions: [T], divisionTypes: { [T]: 'Round Robin' }, divisionCourts: { [T]: 'A' }, competitors: [],
  teams: [team('t1', 'Team 1', 1), team('t2', 'Team 2', 2), team('t3', 'Team 3', 3)], exhibitions: [], awards: [], teamAwardMode: 'top2', managementRevision: 1,
  allMatches: { [T]: pairs() }, courtState: { A: { division: T, index: 0 }, B: { division: null, index: 0 } },
  courtActionHistory: { A: [], B: [] }, courtRedoHistory: { A: [], B: [] }, ...over } });

function run({ base, local, server }) {
  const toasts = [];
  let call = 0;
  const context = {
    console, Blob,
    cloudSession: { tournamentId: 't1', revision: 10, updatedAt: null, clientId: 'director', court: 'A' },
    state: { currentCourt: 'A' }, pinnedCourt: () => 'A',
    cloudEnvelope: p => ({ tournamentId: 't1', payload: p }), cloudHeaders: () => ({}), analyzeTournamentSnapshot: () => ({ totalBytes: 1 }),
    writeCloudDiagnosticsState: d => d, showKsmToast: message => toasts.push(String(message)),
    confirm: message => { throw new Error(`unexpected confirm: ${message}`); },
    v316StaffPassword: () => 'pw', promptNewStaffPassword: () => 'pw', sessionStorage: { setItem() {}, removeItem() {} },
    setSessionRole() {}, persistCloudSession() {}, rememberTournament() {}, clearOutbox() {},
    setConnectionStatus() {}, renderPersistentSaveStatus() {}, connectCloudSocket() {},
    sanitizeLoadedTournamentState() {}, normalizeAllIndividualPoolTiebreakOrder() {}, repairCompletedMatchResults() {},
    ksmCloudAttemptCounter: 0, ksmLastSuccessfulSaveAt: null, ksmSaveStatusMode: 'idle', ksmCloudSocket: {},
    ksmTournamentEpoch: 0, ksmPendingSlug: '',
    fetch: async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (call++ === 0) return { status: 409, ok: false, text: async () => JSON.stringify({ error: 'Revision conflict', record: { tournamentId: 't1', revision: 11, updatedAt: 'x', payload: server } }) };
      return { status: 200, ok: true, text: async () => JSON.stringify({ tournamentId: 't1', revision: 12, updatedAt: 'y', payload: body.payload }) };
    },
  };
  vm.createContext(context);
  vm.runInContext(withDependencies(html, code, { exclude: Object.keys(context) }), context);
  context.rememberCloudBase({ revision: 10, payload: base });
  return context.performCloudSave(local, 10).then(saved => ({ saved: saved.payload.state, toasts }));
}

const base = payload();
// This device (Registration): Team 1's Chuken renamed Chuken1 -> New C; the follow renamed it in both pairings' Chuken bouts.
const localRename = (b = base) => {
  const p = clone(b); p.state.teams[0].chuken = 'New C';
  p.state.allMatches[T][2].white = 'New C'; p.state.allMatches[T][7].white = 'New C';
  return p;
};
const chukenWhites = s => [s.allMatches[T][2].white, s.allMatches[T][7].white].join(',');

// 1. The other device scored a point in Team 1 vs Team 2's Senpo meanwhile (its save is revision 11).
{
  const server = clone(base); server.state.allMatches[T][0].wp = ['M'];
  const { saved } = await run({ base, local: localRename(), server });
  check(saved.teams[0].chuken === 'New C', 'the roster rename survives the conflict (teams merged three-way)');
  check(JSON.stringify(saved.allMatches[T][0].wp) === '["M"]', 'the other device\'s point is kept');
  check(chukenWhites(saved) === 'New C,New C', `the unstarted Chuken bouts keep the rename made with it (${chukenWhites(saved)})`);
}

// 2. Meanwhile the other device started Team 1 vs Team 3's Chuken and set Team 1 vs Team 2's lineup at the court:
// neither bout is renamed by the reconcile.
{
  const server = clone(base);
  server.state.allMatches[T][7].wp = ['K'];
  server.state.allMatches[T][2] = { ...server.state.allMatches[T][2], white: 'Court Pick', lineupSet: true };
  const { saved } = await run({ base, local: localRename(), server });
  check(saved.teams[0].chuken === 'New C', '2: the roster rename survives');
  check(chukenWhites(saved) === 'Court Pick,Chuken1', `2: a started bout and a lineup set at the court keep their names (${chukenWhites(saved)})`);
}

// 3. The other device renamed the same member (Chuken1 -> Their C, and its bouts): the server's value is kept and no bout
// is moved to this device's name.
{
  const server = clone(base); server.state.teams[0].chuken = 'Their C';
  server.state.allMatches[T][2].white = 'Their C'; server.state.allMatches[T][7].white = 'Their C';
  const { saved, toasts } = await run({ base, local: localRename(), server });
  check(saved.teams[0].chuken === 'Their C', `3: both changed the member: the server value is kept (${saved.teams[0].chuken})`);
  check(chukenWhites(saved) === 'Their C,Their C', `3: the bouts follow the kept roster (${chukenWhites(saved)})`);
  check(toasts.some(t => /Teams/.test(t)), `3: the conflict notice is shown (${toasts.join(' | ')})`);
}

if (failed) process.exit(1);
console.log('PASS #216 roster follow through a save conflict');
