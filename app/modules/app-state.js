// @ts-check
// The tournament state object (never reassigned) and the division presets its initial value is built from.
// Moved out of the classic script in step 3d of #136; app/main.js and app/modules import both from here.
// #15 step 2.8 moves its fields into the Redux Toolkit store (app/store) one group at a time: see docs/STORE.md.
// Each key of `state` is a store getter (moveToStore(), deriveInState()) or one of the plain keys a load assigns
// (ksmLoadTournamentState(): the dead `history`, `contextMode`, `teamBracketState`; STORE.md section 3 item 14). Reads
// still go through `state` until item 14's per-module read PRs; then this file goes.
import {deviceSlice,dispatch,legacyFieldAssigned,store,storeIsStrict,tournamentLoaded} from '../store/index.ts';
import * as KSMEngine from '../engine/index.ts';
/** @typedef {string[]|(()=>string[])} StorePath a store path, or (for state.score) one that depends on this device's court */
/** The standard divisions (name, format, court): app/engine/division-lists.ts, which the store's initial lists use too. */
export const DIVISION_PRESETS=/** @type {[string, string, CourtMode][]} */ (/** @type {unknown} */ (KSMEngine.DIVISION_PRESETS));
/** The literal `state` starts as (its key order is the snapshot's); a test's own `state` starts from it too (tests/lib/vm-store.mjs). @returns {TournamentState} */
export const freshState=()=>/** @type {TournamentState} */ ({brackets:{},championshipNodes:{},teamBracketState:{},teamBracketNodes:{},singleElimNodes:{},divisions:DIVISION_PRESETS.map(x=>x[0]),divisionTypes:{},divisionCourts:{},competitors:[],teams:[],exhibitions:[],awards:[],pools:{},teamPools:{},allMatches:{},currentByDivision:{},courtState:{A:{division:null,index:0},B:{division:null,index:0}},matches:[],current:0,score:{W:[],R:[],WT:0,RT:0},history:[],currentDivision:'Women’s Open',poolViewDivision:'Women’s Open',currentCourt:'A',publicCourt:'A',courtActiveDivision:{A:null,B:null},regMode:'individual',contextMode:'pool',teamAwardMode:'top2',generated:false,teamElimTeams:{},managementRevision:0,courtActionHistory:{A:[],B:[]},courtRedoHistory:{A:[],B:[]}});
/** @type {TournamentState} */
export const state=freshState();

/** @typedef {{field:string,path:string,stack:string}} StrayStoreWrite */
// For each object (the app's `state`, or a test's own), the keys moveToStore() made store getters -> their store path.
/** @type {WeakMap<object,Map<string,StorePath>>} */
const storeFieldsByTarget=new WeakMap();
// The store each object's getters read and write: the app's one `store`, or the one a test gave its own `state` (tests/lib/vm-store.mjs).
/** @type {WeakMap<object,import('../store/index.ts').KsmStore>} */
const storesByTarget=new WeakMap();
/** @param {object} target */
const storeOf=target=>storesByTarget.get(target)||store;
/** @param {object} target */
function storeFieldsOf(target){let fields=storeFieldsByTarget.get(target);if(!fields){fields=new Map();storeFieldsByTarget.set(target,fields)}return fields}
// For each object, the keys deriveInState() made read-only getters computed from other fields (state.matches).
/** @type {WeakMap<object,Set<string>>} */
const derivedFieldsByTarget=new WeakMap();
/** @param {object} target */
function derivedFieldsOf(target){let keys=derivedFieldsByTarget.get(target);if(!keys){keys=new Set();derivedFieldsByTarget.set(target,keys)}return keys}
/** @param {StorePath} path @returns {string[]} the path as it is now (a court-dependent path is resolved) */
function resolvePath(path){return typeof path==='function'?[...path()]:[...path]}
/** The store path of a key moveToStore() moved (e.g. ['device','regMode']), or null for a plain property or a derived one. */
export function storeFieldPath(key,target=state){const path=storeFieldsOf(target).get(key);return path?resolvePath(path):null}
/** Whether `state[key]` is a read-only getter derived from other fields (deriveInState(): state.matches). */
export function stateFieldIsDerived(key,target=state){return derivedFieldsOf(target).has(key)}
/** @type {(write:StrayStoreWrite)=>void} */
let reportStrayStoreWrite=write=>console.warn('[KSM Store] A store field was assigned outside an action',write);
/** Where production logs a stray assignment (app/main.js: the cloud diagnostics). */
export function setStrayStoreWriteReporter(/** @type {(write:StrayStoreWrite)=>void} */ report){reportStrayStoreWrite=report}
const strayStack=()=>String(new Error().stack||'').split('\n').slice(2,8).join('\n');
/**
 * Makes `state[key]` an enumerable, non-configurable getter over the store at `path` (docs/STORE.md section 2, point 1),
 * so JSON.stringify(state) and Object.keys(state) still see it. The slice's initial state holds the value from then on.
 * An assignment the conversion missed (point 8): strict (tests) throws; production logs it (setStrayStoreWriteReporter)
 * and dispatches legacy/fieldAssigned, which puts the value at `path`. `path` may be a function (state.score: the pad of
 * this device's court), resolved on every read and write.
 * @param {string} key
 * @param {StorePath} path
 * @param {object} [target] the app's `state`; tests pass their own object
 * @param {import('../store/index.ts').KsmStore} [st] the store `target` reads and writes (the app's, unless a test gives its own)
 */
export function moveToStore(key,path,target=state,st=store){
  const valid=/** @param {unknown} p */ p=>Array.isArray(p)&&p.length>0&&p.every(k=>typeof k==='string'&&k);
  if(typeof path!=='function'&&!valid(path))throw new Error(`moveToStore(${key}): the store path must be a list of keys`);
  if(storeFieldsOf(target).has(key)||derivedFieldsOf(target).has(key))throw new Error(`state.${key} is already in the store`);
  const at=typeof path==='function'?path:[...path];
  const now=()=>{const p=resolvePath(at);if(!valid(p))throw new Error(`moveToStore(${key}): the store path must be a list of keys`);return p};
  storesByTarget.set(target,st);
  const read=()=>storeValueAt(now(),st);
  Object.defineProperty(target,key,{enumerable:true,configurable:false,get:read,set(value){
    const p=now();
    if(storeIsStrict())throw new TypeError(`state.${key} is in the store (${p.join('.')}): dispatch an action instead of assigning it`);
    reportStrayStoreWrite({field:key,path:p.join('.'),stack:strayStack()});
    st.dispatch(legacyFieldAssigned({key,path:p,value}));
  }});
  storeFieldsOf(target).set(key,at);
}
/**
 * Makes `state[key]` an enumerable, non-configurable, read-only getter computed by `derive` (docs/STORE.md section 3,
 * PR 7: state.matches). Enumerable, so the snapshot still carries its value. It has no store path of its own: a load,
 * a remote apply and an Undo/Redo ignore a value for it, and so does an assignment the conversion missed (strict:
 * throws; production: logged, then ignored, since the fields it is derived from already say what it is).
 * @param {string} key
 * @param {()=>unknown} derive
 * @param {object} [target]
 * @param {import('../store/index.ts').KsmStore} [st]
 */
export function deriveInState(key,derive,target=state,st=store){
  if(storeFieldsOf(target).has(key)||derivedFieldsOf(target).has(key))throw new Error(`state.${key} is already in the store`);
  storesByTarget.set(target,st);
  Object.defineProperty(target,key,{enumerable:true,configurable:false,get:derive,set(){
    if(storeIsStrict())throw new TypeError(`state.${key} is derived from other fields: write those instead of assigning it`);
    reportStrayStoreWrite({field:key,path:'(derived; ignored)',stack:strayStack()});
  }});
  derivedFieldsOf(target).add(key);
}
// Every store getter of `state`, in the literal's order (wire() below, called at each key's place in this file): the same list
// wires a test's own `state` over its own store (wireState(), tests/lib/vm-store.mjs). A derived key's `at` is its getter's
// factory, a store key's `at` a path or a factory of the court-dependent path; each takes the object it is wired on.
/** @type {[string,StorePath|((t:any)=>any),boolean|undefined][]} */
const WIRING=[];
/** Wires `key` on the app's `state` and remembers it for wireState(). @param {string} key @param {StorePath|((t:any)=>any)} at @param {boolean} [derived] */
function wire(key,at,derived){WIRING.push([key,at,derived]);wireOn(state,store,key,at,derived)}
/** @param {object} target @param {import('../store/index.ts').KsmStore} st @param {string} key @param {StorePath|((t:any)=>any)} at @param {boolean} [derived] */
function wireOn(target,st,key,at,derived){
  if(derived)deriveInState(key,/** @type {any} */ (at)(target),target,st);
  else moveToStore(key,typeof at==='function'?at(target):at,target,st);
}
/** Makes `target` (a plain object with `state`'s keys in `state`'s order) read and write `st` as `state` does (tests/lib/vm-store.mjs). @param {object} target @param {import('../store/index.ts').KsmStore} st */
export function wireState(target,st){for(const [key,at,derived] of WIRING)wireOn(target,st,key,at,derived)}
// Device fields (PR 5 of docs/STORE.md section 3): the store holds them from here on, `state` reads them through getters,
// and they are written only through device/registrationTabChanged and device/poolViewDivisionChanged. Done once here,
// before any code reads them; the literal above only fixes their place in Object.keys(state).
wire('regMode',['device','regMode']);
wire('poolViewDivision',['device','poolViewDivision']);
/** The Pools tab's division, as this device shows it (a device field: device/poolViewDivisionChanged). */
export function ksmSetPoolViewDivision(/** @type {string} */ division){dispatch(deviceSlice.actions.poolViewDivisionChanged(division))}
// The court view (PR 6): the court this device shows, the court Live Scores / the TV follows, and the division its court
// screen shows. Written only through these three helpers (device/courtChosen, device/publicCourtChanged,
// device/divisionShown); the court's shared pointer (courtState[c], courtActiveDivision[c]) is tournament data (in the
// store since PR 13a, below), written only by that court's own actions (isCourtScorekeeper() in court-match-order.js,
// docs/STORE.md section 1.2).
wire('currentCourt',['device','currentCourt']);
wire('publicCourt',['device','publicCourt']);
wire('currentDivision',['device','currentDivision']);
/** The court this device shows (state.currentCourt). */
export function ksmSetCurrentCourt(/** @type {string} */ court){if(state.currentCourt!==court)dispatch(deviceSlice.actions.courtChosen(court))}
/** The court Live Scores / the TV follows (state.publicCourt). */
export function ksmSetPublicCourt(/** @type {string} */ court){if(state.publicCourt!==court)dispatch(deviceSlice.actions.publicCourtChanged(court))}
/** The division this device's court screen shows (state.currentDivision). */
export function ksmShowDivision(/** @type {string|null} */ division){if(state.currentDivision!==division)dispatch(deviceSlice.actions.divisionShown(division))}
// The match the court screen shows and its score pad (PR 7, docs/STORE.md section 3 item 7). `matches` is derived: the
// live match list of the division this device shows (the same array object as allMatches[currentDivision], never a
// copy, so a write through state.matches[i] lands in allMatches; [] while that division has none). `current` is this
// device's shown index (device/matchShown); it is not the court's shared pointer (courtState[c].index), which only the
// court's scorekeeper moves (section 1.2). `score` is the pad of this device's court (device/scoreChanged).
wire('matches',t=>()=>{const div=t.currentDivision,list=div!=null?t.allMatches?.[div]:undefined;return Array.isArray(list)?list:[]},true);
wire('current',['device','currentMatchIndex']);
wire('score',t=>()=>['device','activeScore',t.currentCourt||'A']);
// The team award mode (PR 8b): the Setup field settings.teamAwardMode is the one value; state.teamAwardMode is a getter over
// it, so the snapshot still carries the top-level copy 4.0 devices read (same value). Written through ksmSetSetting()
// (tournament/settingChanged) or the Setup input; a load sets it in applySetupSnapshot() (ksmLoadTournamentState() skips it, below).
wire('teamAwardMode',['tournament','settings','teamAwardMode']);
// The divisions (PR 9, docs/STORE.md section 3 item 9): the `tournament` slice holds the five lists (its initial value
// is the standard divisions, as the literal above had them), written only through app/modules/setup/divisions-store.js
// (one tournament/division… action each) or a load's tournament/loaded. `divisionCourts['Team Tournament']` is the Setup's
// team court (the store keeps it equal to settings.teamCourt). `hiddenPresets` and `divisionRenames` are absent (undefined,
// so not in the snapshot) until set, as before.
wire('divisions',['tournament','divisions']);
wire('divisionTypes',['tournament','divisionTypes']);
wire('divisionCourts',['tournament','divisionCourts']);
wire('hiddenPresets',['tournament','hiddenPresets']);
wire('divisionRenames',['tournament','divisionRenames']);
// The people (PR 10, docs/STORE.md section 3 item 10): the `tournament` slice holds Registration's players, teams and
// exhibition matches and the team divisions, written only through app/modules/registration/people-store.js (one
// tournament/… action each) or a load's tournament/loaded. Rows are store data: a row is never edited in place.
// `teamDivisions` is absent (undefined, so not in the snapshot) until the load-time migration builds it, as before.
wire('competitors',['tournament','competitors']);
wire('teams',['tournament','teams']);
wire('exhibitions',['tournament','exhibitions']);
wire('teamDivisions',['tournament','teamDivisions']);
// Awards and grand champions (PR 11, docs/STORE.md section 3 item 11): the `tournament` slice's, written only through
// app/modules/results/awards-store.js (one tournament/… action each) or a load's tournament/loaded. Rows are store data: a
// row is never edited in place. `grandChampions` is absent (undefined, so not in the snapshot) until a row is added.
wire('awards',['tournament','awards']);
wire('grandChampions',['tournament','grandChampions']);
// The draw structure (PR 12a, docs/STORE.md section 3 item 12): the `tournament` slice's, written only through
// app/modules/engine/structure-store.js (one tournament/… action per generated division, regenerate, pool edit, …) or a
// load's tournament/loaded. The draw is store data: a pool, an entrant or a template row is never edited in place.
// `singleElimComps` and `byeWinners` are absent (undefined, so not in the snapshot) until Generate Tournament, as before.
wire('pools',['tournament','pools']);
wire('teamPools',['tournament','teamPools']);
wire('brackets',['tournament','brackets']);
wire('singleElimComps',['tournament','singleElimComps']);
wire('byeWinners',['tournament','byeWinners']);
wire('generated',['tournament','generated']);
wire('managementRevision',['tournament','managementRevision']);
// The bracket nodes (PR 12b): the `tournament` slice's too, written with the draw (structure-store.js) and, as bouts are
// scored, by tournament/advancementApplied. A node is store data: a new winner is a new node, never a write into it.
wire('championshipNodes',['tournament','championshipNodes']);
wire('teamBracketNodes',['tournament','teamBracketNodes']);
wire('singleElimNodes',['tournament','singleElimNodes']);
wire('teamElimTeams',['tournament','teamElimTeams']);
// The court pointers (PR 13a, docs/STORE.md section 3 item 13): what each court runs (`courtState`), its division kept twice
// (`courtActiveDivision`) and each division's queue position (`currentByDivision`) are the `tournament` slice's, written
// only through app/modules/court/court-pointers-store.js (court/divisionSelected, court/pointerMoved, court/pointersResolved,
// `meta.court`), a division's draw (structure-store.js), the rename or a load's tournament/loaded. A pointer is store data:
// never `cs.index = …`, build a new one.
wire('currentByDivision',['tournament','currentByDivision']);
wire('courtState',['tournament','courtState']);
wire('courtActiveDivision',['tournament','courtActiveDivision']);
// The court history (PR 13b): each court's Undo and Redo lists and the F30 Undo log are the `tournament` slice's, written
// only through app/modules/court/court-history-store.js (court/actionRecorded, court/undo, court/redo,
// court/historyNormalized, court/historyForgotten) or a load's tournament/loaded. An entry is store data: never push onto a
// list or edit an entry, dispatch. `courtUndoLog` is not in the literal: its getter comes last, undefined until the
// first Undo/Redo (JSON.stringify leaves it out, as the absent key was).
wire('courtActionHistory',['tournament','courtActionHistory']);
wire('courtRedoHistory',['tournament','courtRedoHistory']);
wire('courtUndoLog',['tournament','courtUndoLog']);
// The bouts (PR 13c-2): every division's list is the `tournament` slice's, written only through
// app/modules/court/match-writes.js (matchActions), a load's tournament/loaded and an Undo/Redo's court/undo / court/redo.
// A list and a bout are store data: never `m.done = …` or `list.push(…)`, call a helper; and a bout read before a write
// keeps its old values (read it again after). The getter is at the literal's place, so the snapshot's key order stays.
wire('allMatches',['tournament','allMatches']);
/**
 * The tournament as the snapshot saves it: a plain object with `state`'s keys in `state`'s order (the store's getters'
 * values, then the plain keys), the values the store's own frozen data. The one way a caller reads the whole tournament
 * (saving, comparing, handing it to an engine function that takes a state), so the day `state` goes only this changes.
 * @param {object} [target] the app's `state`; tests pass their own object
 * @returns {TournamentState}
 */
export function ksmSnapshot(target=state){
  const order=loadedKeyOrders.get(target);
  if(!order)return /** @type {TournamentState} */ ({...target});
  // Once a tournament was loaded the dead keys come last, in the payload's order, as the plain keys a load assigned did.
  const t=/** @type {Record<string,unknown>} */ (target),out=/** @type {Record<string,unknown>} */ ({});
  for(const k of Object.keys(t))if(!order.includes(k))out[k]=t[k];
  for(const k of order)out[k]=t[k];
  return /** @type {TournamentState} */ (/** @type {unknown} */ (out));
}
// The dead saved keys (#15 item 14c-6): opaque values in `tournament.legacyKeys`, getters at their places in the literal, so
// the snapshot keeps carrying them. Nothing reads them; a Next Match resets `history` (ksmClearHistory()).
wire('teamBracketState',['tournament','legacyKeys','teamBracketState']);
wire('history',['tournament','legacyKeys','history']);
wire('contextMode',['tournament','legacyKeys','contextMode']);
const DEAD_KEYS=['teamBracketState','history','contextMode'];
// For each object, the keys its last load carried that are not store-owned (the dead ones and any unknown one), in the payload's order (none: nothing was loaded into it yet). A court
// action's patches list keys in the order the plain keys had (historyKeyOrder(), court-scoring-and-history.js).
/** @type {WeakMap<object,string[]>} */
const loadedKeyOrders=new WeakMap();
/** The non-store keys the last load into `target` carried (the dead ones and unknown ones), in the payload's order; null before the first load. */
export function ksmLoadedKeyOrder(target=state){return loadedKeyOrders.get(target)||null}
/** Their starting values (the literal's), written to `st` once at start: not in the slice's initial state, which is at its size budget. */
export function seedLegacyKeys(/** @type {import('../store/index.ts').KsmStore} */ st=store){st.dispatch(tournamentLoaded({writes:[{path:['tournament','legacyKeys'],value:{history:[],contextMode:'pool',teamBracketState:{}}}]}))}
seedLegacyKeys();
/** Whether a store path is a Setup field: a load applies those through applySetupSnapshot(), with the Setup's precedence. */
const isSettingsPath=(/** @type {string[]} */ p)=>p[0]==='tournament'&&p[1]==='settings';
/** A tournament closed (ksmResetTournament()): the shown match is the first and every court's pad is empty. */
export function ksmResetCourtPads(){ksmShowMatch(0);dispatch(deviceSlice.actions.scoresCleared())}
/** The match this device's court screen shows: its index in state.matches (state.current). */
export function ksmShowMatch(/** @type {number} */ index){if(state.current!==index)dispatch(deviceSlice.actions.matchShown(index))}
/** @typedef {{W:string[],R:string[],WT:number,RT:number}} ScorePad */
/** The dead `history` key (saved, never read): a Next Match resets it, as before (docs/STORE.md section 3 item 14). */
export function ksmClearHistory(){if(!Array.isArray(state.history)||state.history.length)dispatch(tournamentLoaded({writes:[{path:['tournament','legacyKeys','history'],value:[]}]}))}
/** An empty score pad. */
export const ksmEmptyScore=()=>/** @type {ScorePad} */ ({W:[],R:[],WT:0,RT:0});
/**
 * The score pad of this device's court (state.score): one device/scoreChanged, none when `score` equals the pad. The
 * pad is frozen store data: build a new value (`{...state.score, W:[...state.score.W, 'M']}`), never write into it.
 */
export function ksmSetScore(/** @type {ScorePad} */ score){
  const next={W:[...(score?.W||[])],R:[...(score?.R||[])],WT:score?.WT||0,RT:score?.RT||0},now=state.score;
  const same=(/** @type {string[]} */ a,/** @type {string[]} */ b)=>Array.isArray(a)&&a.length===b.length&&a.every((x,i)=>x===b[i]);
  if(now&&same(now.W,next.W)&&same(now.R,next.R)&&now.WT===next.WT&&now.RT===next.RT)return;
  dispatch(deviceSlice.actions.scoreChanged({court:state.currentCourt||'A',score:next}));
}
/**
 * A tournament loaded into `state` (a load, a remote apply, a rebase's result, the tournament switch; #15 item 14a, was
 * the whole-object replace helper): its store-owned keys (absent ones as undefined) go to the store in one tournament/loaded, except the
 * device fields, which this device keeps (a payload's value is ignored, docs/STORE.md point 4), the Setup fields
 * (state.teamAwardMode), which the caller's applySetupSnapshot() sets with the Setup's precedence, and the derived keys
 * (state.matches), whose payload value is ignored. Nothing is dispatched when every value is already the store's.
 * The rest are `state`'s plain keys: the dead fields `history`, `contextMode`, `teamBracketState` (still saved, owner's
 * decision of 2026-11-19) and any other key a payload carries. They are deleted and assigned in `loaded`'s order, as
 * `Object.keys(state).forEach(k=>delete state[k]);Object.assign(state,loaded)` did, so the snapshot keeps its key order
 * (historyKeyOrder() in court-scoring-and-history.js depends on it).
 * @param {object} loaded
 * @param {object} [target] the app's `state`; tests pass their own object
 */
export function ksmLoadTournamentState(loaded,target=state){
  const fields=storeFieldsOf(target),derived=derivedFieldsOf(target),writes=[],st=storeOf(target);
  const t=/** @type {Record<string,unknown>} */ (target);
  for(const key of Object.keys(t))if(!fields.has(key)&&!derived.has(key))delete t[key];
  const add=(/** @type {string[]} */ p,/** @type {unknown} */ value)=>{if(p[0]!=='device'&&!isSettingsPath(p)&&storeValueAt(p,st)!==value)writes.push({path:p,value})};
  for(const [key,value] of Object.entries(loaded)){
    if(derived.has(key))continue;
    const path=fields.get(key);
    if(path)add(resolvePath(path),value);else t[key]=value;
  }
  for(const [key,path] of fields)if(!Object.hasOwn(loaded,key))add(resolvePath(path),undefined);
  if(writes.length)st.dispatch(tournamentLoaded({writes}));
  loadedKeyOrders.set(target,Object.keys(loaded).filter(k=>DEAD_KEYS.includes(k)||(!fields.has(k)&&!derived.has(k))));
}
/** The store's value at `path` (undefined where the path does not lead anywhere). */
function storeValueAt(/** @type {string[]} */ path,/** @type {import('../store/index.ts').KsmStore} */ st=store){/** @type {any} */ let value=st.getState();for(const p of path)value=value==null?undefined:value[p];return value}
/**
 * The store writes for `partial`'s store-owned keys: an Undo/Redo's keys go in its own court/undo or court/redo (#15 PR
 * 13b, court-history-store.js): each key's value at its store path; a derived key (state.matches) and a plain key give
 * none.
 * @param {object} partial
 * @param {object} [target]
 * @returns {import('../store/index.ts').StoreWrite[]}
 */
export function storeWrites(partial,target=state){
  const fields=storeFieldsOf(target),derived=derivedFieldsOf(target),writes=[];
  for(const [key,value] of Object.entries(partial)){
    if(derived.has(key))continue;const path=fields.get(key);
    // A Setup field holds a text (tournament.settings): a missing or non-text value (an Undo of a patch that removed it) is not written.
    if(path){const p=resolvePath(path);if(!isSettingsPath(p)||typeof value==='string')writes.push({path:p,value})}
  }
  return writes;
}
