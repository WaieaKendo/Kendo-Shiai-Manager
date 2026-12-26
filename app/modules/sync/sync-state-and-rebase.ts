import {selectCurrentCourt} from '../selectors.ts';
import {DIVISION_PRESETS} from '../app-state.ts';
import {ksmSetCurrentCourt,ksmSetPublicCourt} from '../device-actions.ts';
import {deviceSlice,dispatch,getState} from '../../store/index.ts';
import {KSM_UNDO_LOG_LIMIT} from '../court/court-scoring-and-history.ts';
import {ksmAppendMatches,ksmDeleteDivisionMatches,ksmSetAllMatches,ksmSetDivisionMatches,ksmUpdateMatches,ksmWriteMatchPaths} from '../court/match-writes.ts';
import {repairCompletedMatchResults} from '../engine/engine-result-integrity.ts';
import {isIndividualPoolTiebreakMatch,normalizeAllIndividualPoolTiebreakOrder,normalizeIndividualPoolTiebreakOrderInState} from '../engine/engine-standings-and-tiebreaks.ts';
import {ksmLinkParams} from '../links/path-urls.ts';
import {claimHeldByOther,claimIsFresh,claimIsMine} from '../court/match-claim.ts';
import {ksmTakeRefusedMoves} from '../court/moved-notice.ts';
import {ksmCarryFilledPlaces,ksmCarryGrandChampionDraws,ksmForgetMovedPlayers,ksmKeepDecidedPlaces,ksmKeepStartedGrandChampions,ksmSameGrandChampionDraw,ksmSamePlaces,ksmSettleCarriedPlaces} from '../registration/grand-champion.ts';
import {ksmDivisionName,ksmTeamDivisionPayload,ksmTeamInDrawOf} from '../registration/team-divisions.ts';
import {writeCloudDiagnosticsState} from './cloud-diagnostics.ts';
import {applyRemoteCloudRecord,isTvSession,ksmCloudSaveInFlight,ksmCloudSavePending,ksmCloudTimer,ksmConfirmedMutationVersion,ksmLocalMutationVersion,ksmSaveTimer,setKsmLocalMutationVersion,showKsmToast} from './cloud-realtime-save-and-load.ts';
import {cloudSession,persistCloudSession,readOutbox,updateSaveStatus} from './cloud-session-and-autosave.ts';
import {ksmLocalTvChange} from './local-tv.ts';
import {ksmCorrectedDivisions,ksmEditedHere,ksmLostEditTexts,ksmSettleEdits,ksmSettleTiebreaks} from './edited-results.ts';
import {ksmBringAgedScores,ksmHistoryIds,ksmLostReopenTexts,ksmForgetEmptiedScores,ksmForgetRefusedScores,ksmForgetRefusedTakeOvers,ksmPendingScores,ksmRefusedByServer,ksmRefusedScoreTexts,ksmReplayLacks,ksmScoreKey,ksmScoresRefused,ksmSettleBrackets,ksmStrayScores,ksmUpsets,ksmWithTakeOvers} from './refused-scores.ts';
import type {RefusedScores,TakenOut} from './refused-scores.ts';
import {ksmOtherRebaseCourts,ksmOwnHistoryEntry} from './two-tabs.ts';
import {replaceable} from '../replaceable.ts';
import * as KSMEngine from '../../engine/index.ts';
// Sync state and the 409 rebase (step 3d of #136, from app/js/18-sync-state-and-rebase.js): the storage keys, the
// pinned court, the merge base and the replay of this device's court actions, Undo/Redo and director edits onto the server copy.
// ---------- KSM v3.1 Save / Load ----------
export const KSM_SAVE_KEY='ksm.local.autosave.v3_1';
export const KSM_AUTOSAVE_CLOUD_ID=KSM_SAVE_KEY+':cloud-id';
export const KSM_CLOUD_SESSION_KEY='ksm.cloud.session.v3_15';
export const KSM_CLOUD_OUTBOX_KEY='ksm.cloud.outbox.v3_15';
export const KSM_CLOUD_RECOVERY_KEY='ksm.cloud.recovery.v3_15';
export const KSM_CLOUD_DIAGNOSTICS_KEY='ksm.cloud.diagnostics.v3_17_1';
// #129: work dropped by an Undo regenerate is kept under its own key (prefix:tournamentId:restoreRevision:time),
// never in the single KSM_CLOUD_RECOVERY_KEY slot that the next offline queue overwrites. Download Recovery
// File includes this tournament's (restoreRecovery). The copies are capped (per tournament, in all, and in
// size) and trimmed before a new one is written, so they never fill the storage the outbox and autosave need.
export const KSM_RESTORE_RECOVERY_PREFIX=KSM_CLOUD_RECOVERY_KEY+':restore:';
const KSM_RESTORE_RECOVERY_LIMIT=5,KSM_RESTORE_RECOVERY_PER_TOURNAMENT=3,KSM_RESTORE_RECOVERY_MAX_CHARS=1000000;
/** The kept copies' keys, oldest first. */
function ksmRestoreRecoveryKeys(){const keys=[];for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key?.startsWith(KSM_RESTORE_RECOVERY_PREFIX))keys.push(key)}const at=key=>Number(key.split(':').slice(-2)[0])||0;return keys.sort((a,b)=>at(a)-at(b))}
let ksmLastRecoveryAt=0;
/** Keeps a copy; returns its key, or null when it could not be kept (too large, or storage full). */
export function ksmKeepRestoreRecovery(tournamentId?,restoredRevision?,entry?){
  const prefix=`${KSM_RESTORE_RECOVERY_PREFIX}${tournamentId||''}:`;
  // The time orders the copies (oldest trimmed first): strictly increasing within this tab.
  ksmLastRecoveryAt=Math.max(Date.now(),ksmLastRecoveryAt+1);
  const key=`${prefix}${Number(restoredRevision||0)}:${ksmLastRecoveryAt}:${Math.random().toString(36).slice(2,8)}`;
  let value;
  try{value=JSON.stringify(entry)}catch(_){return null}
  if(value.length>KSM_RESTORE_RECOVERY_MAX_CHARS)return null;
  // Every copy removed to make room is put back if this one still cannot be kept.
  const removed=[];
  const remove=k=>{removed.push([k,localStorage.getItem(k)]);localStorage.removeItem(k)};
  const putBack=()=>{for(const [k,v] of removed)if(v!=null)try{localStorage.setItem(k,v)}catch(_){}};
  try{
    // Room first: the oldest copies go until this one fits every cap.
    let keys=ksmRestoreRecoveryKeys();
    const size=k=>(localStorage.getItem(k)||'').length;
    let total=keys.reduce((sum,k)=>sum+size(k),0);
    const own=()=>keys.filter(k=>k.startsWith(prefix));
    const over=()=>keys.length>=KSM_RESTORE_RECOVERY_LIMIT||own().length>=KSM_RESTORE_RECOVERY_PER_TOURNAMENT||total+value.length>KSM_RESTORE_RECOVERY_MAX_CHARS;
    while(keys.length&&over()){
      const oldest=own().length>=KSM_RESTORE_RECOVERY_PER_TOURNAMENT?own()[0]:keys[0];
      total-=size(oldest);remove(oldest);keys=keys.filter(k=>k!==oldest);
    }
    // Storage full for other reasons: give up this tournament's older copies, one at a time, only until
    // this one fits (never another tournament's).
    for(;;){
      try{localStorage.setItem(key,value);return key}
      catch(_){const older=own()[0];if(!older){putBack();return null}remove(older);keys=keys.filter(k=>k!==older)}
    }
  }catch(_){putBack();return null}
}
/** This tournament's copies of work dropped by an Undo regenerate, oldest first. */
export function ksmRestoreRecoveries(tournamentId?){
  const prefix=`${KSM_RESTORE_RECOVERY_PREFIX}${tournamentId||''}:`;
  return ksmRestoreRecoveryKeys().filter(k=>k.startsWith(prefix)).map(k=>{try{return JSON.parse(localStorage.getItem(k)||'null')}catch(_){return null}}).filter(Boolean);
}
// #129 review: dropped work whose recovery copy could not be kept (storage full) is parked, not cleared: moved
// out of the outbox (so no save clears or replays it) under its own key, or held in memory if even that
// fails. Download Recovery File includes it (parkedBeforeRestore).
export const KSM_PARKED_WORK_PREFIX='ksm.cloud.restore-parked.v1:';
const ksmParkedInMemory=[];
/** Moves the work (and this tab's queue slot holding it, `slotKey`) to a parked key; returns where it is. */
export function ksmParkWork(tournamentId?,entry?,slotKey?){
  const raw=slotKey?localStorage.getItem(slotKey):null;
  if(raw!=null)localStorage.removeItem(slotKey);  // frees its room for the parked copy
  try{localStorage.setItem(`${KSM_PARKED_WORK_PREFIX}${tournamentId||''}:${Date.now()}`,JSON.stringify(entry));return 'storage'}
  catch(_){if(raw!=null)try{localStorage.setItem(slotKey,raw)}catch(_){}ksmParkedInMemory.push({tournamentId:tournamentId||'',entry});return 'memory'}
}
export function ksmParkedWork(tournamentId?){
  const prefix=`${KSM_PARKED_WORK_PREFIX}${tournamentId||''}:`,rows=[];
  for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k?.startsWith(prefix))try{rows.push(JSON.parse(localStorage.getItem(k)||'null'))}catch(_){}}
  return [...rows.filter(Boolean),...ksmParkedInMemory.filter(row=>row.tournamentId===(tournamentId||'')).map(row=>row.entry)];
}
export function ksmClearRestoreRecoveries(tournamentId?){const prefix=`${KSM_RESTORE_RECOVERY_PREFIX}${tournamentId||''}:`;ksmRestoreRecoveryKeys().filter(k=>k.startsWith(prefix)).forEach(k=>localStorage.removeItem(k))}
export let ksmDeferredSyncRecord=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmDeferredSyncRecord(value?){ksmDeferredSyncRecord=value}
export let ksmDeferredSyncTimer=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmDeferredSyncTimer(value?){ksmDeferredSyncTimer=value}
export const KSM_PINNED_COURT_PREFIX='ksm.pinned.court.v3_17_11';
// Scorekeeper division selection is device-local. A remote Court B snapshot must not
// move Court A back to whichever division Court B last rendered. Keep one local
// preference per pinned court outside the serialized tournament state: the store's device.localCourtDivision (#15 PR 6),
// written only through rememberLocalCourtDivision() / setLocalCourtDivision() / clearLocalCourtDivisions().
/** This device's division per court (read-only: the store's device.localCourtDivision). */
export const ksmLocalCourtDivision=Object.freeze(Object.defineProperties({},Object.fromEntries(KSMEngine.COURTS.map(c=>[c,{enumerable:true,get:()=>getState().device.localCourtDivision[c]}])))) as Readonly<Record<KSMEngine.CourtId,string|null>>;
// This device's court view (and its alias `matches` and working `score`): a court-action replay in the rebase and an
// Undo/Redo (applyHistoryPatch(), court-scoring-and-history.js) never write these keys (docs/STORE.md section 2 point 6).
export const KSM_LOCAL_VIEW_STATE_KEYS=new Set(['currentCourt','publicCourt','currentDivision','matches','current','score']);
export function normalizeCourt(value?){return KSMEngine.normalizeCourt(value);// moved to app/engine/sync-helpers.ts
  }
// Red/White sides are mirrored per court to match the scoring table's view (Setup → Referees).
export function redOnLeftForCourt(court?){return getState().tournament.settings[KSMEngine.courtSettingKey(court,'RedSide')]==='left'}
export function applyCourtSides(){document.body.classList.toggle('ksm-red-left',redOnLeftForCourt(selectCurrentCourt(getState())))}
/** Sets this device's division for a court (null clears it). */
export function setLocalCourtDivision(court?,division?){const c=normalizeCourt(court);if(ksmLocalCourtDivision[c]!==division)dispatch(deviceSlice.actions.localCourtDivisionChosen({court:c,division}))}
export function rememberLocalCourtDivision(court?,division?){const c=normalizeCourt(court);if(division&&typeof division==='string')setLocalCourtDivision(c,division);return ksmLocalCourtDivision[c]}
export function localCourtDivision(court?){return ksmLocalCourtDivision[normalizeCourt(court)]||null}
export function clearLocalCourtDivisions(){if(KSMEngine.COURTS.some(c=>ksmLocalCourtDivision[c]!==null))dispatch(deviceSlice.actions.localCourtDivisionsCleared())}
// F3: the pin belongs to the device, not the session role: a scorekeeper reloads as a spectator
// until Staff Login and must come back on the same court. TV displays keep their own key.
export function storedCourtPin(tournamentId?){const key=courtPinStorageKey(tournamentId),value=sessionStorage.getItem(key)||localStorage.getItem(key);return value?normalizeCourt(value):null}
function courtPinStorageKey(tournamentId?){const id=tournamentId||cloudSession?.tournamentId||ksmLinkParams().get('tournament')||'unassigned';const view=isTvSession()?'tv':'court';return `${KSM_PINNED_COURT_PREFIX}:${id}:${view}`}
export function pinnedCourt(){const stored=storedCourtPin();if(stored)return stored;const fromUrl=ksmLinkParams().get('court');if(fromUrl)return normalizeCourt(fromUrl);return cloudSession?.court?normalizeCourt(cloudSession.court):null}
export function pinCourtLocally(court?){const normalized=normalizeCourt(court),key=courtPinStorageKey();sessionStorage.setItem(key,normalized);localStorage.setItem(key,normalized);cloudSession.court=normalized;persistCloudSession();return normalized}
export function restorePinnedCourt(){const court=pinnedCourt();if(!court)return null;cloudSession.court=court;ksmSetCurrentCourt(court);if(isTvSession())ksmSetPublicCourt(court);return court}
export function localChangesPending(){return ksmLocalMutationVersion>ksmConfirmedMutationVersion||Boolean(ksmSaveTimer||ksmCloudTimer||ksmCloudSaveInFlight||ksmCloudSavePending||readOutbox())}
export function deferRemoteRecord(record?,reason='Local changes pending'){if(!record)return false;if(!ksmDeferredSyncRecord||Number(record.revision||0)>Number(ksmDeferredSyncRecord.revision||0))ksmDeferredSyncRecord=record;clearTimeout(ksmDeferredSyncTimer);ksmDeferredSyncTimer=setTimeout(applyDeferredSyncRecord,1800);writeCloudDiagnosticsState({stage:'Remote snapshot deferred',deferredRevision:Number(record.revision||0),deferredReason:reason,pinnedCourt:pinnedCourt()||''});return false}
export function applyDeferredSyncRecord(){if(!ksmDeferredSyncRecord||localChangesPending())return false;const record=ksmDeferredSyncRecord;ksmDeferredSyncRecord=null;clearTimeout(ksmDeferredSyncTimer);ksmDeferredSyncTimer=null;return applyRemoteCloudRecord(record,true,false)}
export function cloneJson(value?){return KSMEngine.cloneJson(value);// moved to app/engine/sync-helpers.ts
  }
export function isValidMatchObject(match?){
  return KSMEngine.isValidMatchObject(match);
}
// The cloud revision this device was on when each still-unconfirmed change was made ([version, revision]).
// A court action is stamped with that revision, but the save that carries it can go out on a newer base:
// pressed while the previous save was in flight, it is queued and sent once that save's revision is known.
// The rebase after a conflict replayed only actions stamped at or after the save's base, so such an action
// (a point, a Next Match) was dropped and the other court's copy won (ATKT, split courts, 2026-11-13).
// The cutoff is the oldest unconfirmed change's revision instead; the server-history check still keeps
// anything already saved from being applied twice.
export const KSM_UNCONFIRMED_MUTATIONS=[];
export function ksmPendingMutationRevisions(){if(!KSM_UNCONFIRMED_MUTATIONS.length)return KSM_UNCONFIRMED_MUTATIONS;const keep=KSM_UNCONFIRMED_MUTATIONS.filter(([v])=>v>ksmConfirmedMutationVersion&&v<=ksmLocalMutationVersion);KSM_UNCONFIRMED_MUTATIONS.splice(0,KSM_UNCONFIRMED_MUTATIONS.length,...keep);return KSM_UNCONFIRMED_MUTATIONS}
export function ksmRebaseCutoff(originalBaseRevision?){const base=Number(originalBaseRevision||0);return ksmPendingMutationRevisions().reduce((low,[,rev])=>Math.min(low,rev),base)}
function legacyTiebreakSyncIdentity(match?){
  return KSMEngine.legacyTiebreakSyncIdentity(match);
}
export function matchSyncIdentity(match?){
  return KSMEngine.matchSyncIdentity(match);
}
export function matchHasSyncIdentity(match?,identity?){
  return KSMEngine.matchHasSyncIdentity(match,identity);
}
export function matchBelongsToCourtInState(targetState?,m?,c?){return KSMEngine.matchBelongsToCourtInState(targetState,m,c);// moved to app/engine/match-helpers.ts
  }
export function nextReadyIndexInState(targetState?,div?,court?){return KSMEngine.nextReadyIndexInState(targetState,div,court);// moved to app/engine/sync-helpers.ts
  }
/**
 * Court `c`'s pointer in `st` is the one of `base`, the copy this device last loaded: no other device moved the court, so where this
 * device's screen went since (off a match that lost its player, or on to the next) is the newer (#210, #302).
 */
export function courtPointerUnmoved(base?,st?,c?){const a=base?.courtState?.[c],b=st?.courtState?.[c];return Boolean(a?.division&&b)&&a.division===b.division&&a.index===b.index}
/** The match Court `c`'s pointer is on, in each of the copies. */
function courtMatchesIn(c?,...states){return states.map(s=>{const cs=s?.courtState?.[c];return cs?.division?s.allMatches?.[cs.division]?.[cs.index]:null})}
/**
 * The match Court `c` has open, for KSMEngine.keepOpenMatch(): this device's when it is at work on it, else the server's, else this device's.
 * `base` (this device's own court): this device's also when nobody else moved the court.
 */
function openMatchesForRebase(serverState?,localState?,c?,base:any=null){
  const [mine,theirs]=courtMatchesIn(c,localState,serverState);
  return mine&&(KSMEngine.matchStarted(mine)||claimIsMine(mine.scoredBy)||courtPointerUnmoved(base,serverState,c))?[mine,theirs]:[theirs,mine];
}
function preserveOwnedCourtRuntimeState(rebasedState?,localState?,court?,base:any=null){
  const c=normalizeCourt(court);
  const localCs=localState?.courtState?.[c];
  const div=localCs?.division||localState?.courtActiveDivision?.[c]||(localState?.currentCourt===c?localState?.currentDivision:null);
  if(!div||!Array.isArray(rebasedState?.allMatches?.[div]))return false;
  // An earlier match does not take the open one's place (#302).
  const idx=KSMEngine.keepOpenMatch(rebasedState,div,c,nextReadyIndexInState(rebasedState,div,c),openMatchesForRebase(rebasedState,localState,c,base));
  rebasedState.courtState=rebasedState.courtState||{};
  rebasedState.courtActiveDivision=rebasedState.courtActiveDivision||{};
  rebasedState.courtState[c]={division:div,index:idx};
  rebasedState.courtActiveDivision[c]=div;
  return true;
}
function applyPatchToStateObject(targetState?,patch?){
  const path=patch?.path||[];
  if(!path.length||KSM_LOCAL_VIEW_STATE_KEYS.has(path[0]))return false;
  let target=targetState;
  for(let i=0;i<path.length-1;i++){
    const key=path[i],next=path[i+1];
    if(Array.isArray(target)&&typeof key==='number'){
      // Never manufacture a sparse array during conflict replay. Sparse slots become
      // `null` after JSON serialization and can make a tournament unloadable.
      if(key<0||key>=target.length)return false;
      if(target[key]===undefined||target[key]===null)return false;
    }else if(target[key]===undefined||target[key]===null){
      target[key]=typeof next==='number'?[]:{};
    }
    target=target[key];
    if(target===undefined||target===null)return false;
  }
  const key=path[path.length-1],value=patch.after,missing=value&&value.__ksmMissing===true;
  if(Array.isArray(target)&&typeof key==='number'){
    if(key<0)return false;
    if(missing){if(key>=0&&key<target.length){target.splice(key,1);return true}return false}
    if(key>target.length)return false;
    if(key===target.length)target.push(cloneJson(value));else target[key]=cloneJson(value);
    return true;
  }
  if(missing)delete target[key];else target[key]=cloneJson(value);
  return true;
}
// The match fields a played bout writes (points, finish, result): see resolveRebasePatch().
export const MATCH_RESULT_FIELDS=new Set(['done','wp','rp','wt','rt','completedResult']);
/** `dropped` collects the grand champions whose pool lost a score here (told once, at the end). */
function resolveRebasePatch(localState?,rebasedState?,patch?,dropped:Set<string>=new Set()){
  const path=patch?.path||[];
  if(path[0]!=='allMatches'||typeof path[2]!=='number')return patch;
  const div=path[1],localArr=localState?.allMatches?.[div];
  let remoteArr=rebasedState?.allMatches?.[div];
  // A grand champion score of this device that is not saved because its draw or its player is gone there is told (#210);
  // not one taken back here before the save.
  const drop=match=>{if(KSMEngine.isGrandChampionId(div)&&path.length>3&&MATCH_RESULT_FIELDS.has(path[3])&&KSMEngine.matchStarted(match))dropped.add(div);return null};
  if(!Array.isArray(localArr))return null;
  if(!Array.isArray(remoteArr))return drop(localArr.find(match=>matchHasSyncIdentity(match,patch.matchIdentity))||localArr[path[2]]);
  // v3.17.16 stamps the match identity when the action occurs. This remains
  // correct even if later sorting/tiebreak insertion changes numeric indexes.
  const identity=patch.matchIdentity||matchSyncIdentity(localArr[path[2]]);
  if(!identity)return null;
  const localMatch=localArr.find(match=>matchHasSyncIdentity(match,identity))||localArr[path[2]];
  if(!isValidMatchObject(localMatch))return null;
  let remoteIndex=remoteArr.findIndex(match=>matchHasSyncIdentity(match,identity));
  // A pool match's identity has its players' names, and a "Winner of" place there can have another player, or nobody (#210): it is
  // the match of the same two places, as a bracket's is that of its node, and the checks below judge its players.
  if(remoteIndex<0&&KSMEngine.isGrandChampionId(div)&&!localMatch.tiebreak&&ksmSamePlaces(localState,rebasedState,div)){
    const key=KSMEngine.matchCourtKey(localMatch);if(key)remoteIndex=remoteArr.findIndex(match=>KSMEngine.matchCourtKey(match)===key);
    // A claim alone is not put on a match that lost a player there.
    const there=remoteArr[remoteIndex];if(there&&path[3]==='scoredBy'&&((localMatch.white&&!there.white)||(localMatch.red&&!there.red)))return null;
  }
  if(remoteIndex<0&&KSMEngine.isGrandChampionId(div)&&!ksmSameGrandChampionDraw(localState,rebasedState,div)){dropped.add(div);return null}
  if(remoteIndex<0){
    // An identity stamped before the match's identity changed (a kachinuki bout before 2026-11-10 had no
    // :wIndex-rIndex): find the local match by the identity it has now before taking it for a new one.
    const now=matchSyncIdentity(localMatch);
    if(now&&now!==identity)remoteIndex=remoteArr.findIndex(match=>matchHasSyncIdentity(match,now));
  }
  if(remoteIndex<0){
    // A local action may have created a new dynamic/tiebreak match after the remote
    // snapshot revision. Add the complete valid object without ever creating a sparse
    // array. Individual pool tiebreaks are then normalized back into their own pool's
    // timeline rather than being left at the end of the division after a conflict.
    ksmAppendMatches(div,[cloneJson(localMatch)],rebasedState);remoteArr=rebasedState.allMatches[div];
    if(isIndividualPoolTiebreakMatch((localMatch as any))){
      normalizeIndividualPoolTiebreakOrderInState(rebasedState,div,'concurrent rebase insertion');
      remoteArr=rebasedState?.allMatches?.[div]||remoteArr;
    }
    remoteIndex=remoteArr.findIndex(match=>matchHasSyncIdentity(match,identity));
    if(remoteIndex<0)return null;
  }
  // #86: a grand champion's bracket match keeps its identity when another device draws it again with
  // other players (a source corrected before the start): a score recorded here for the old players is
  // not moved onto the new ones.
  // A bracket's match (of any division) is judged after the replay, by who the bracket sends there (#305, ksmStrayScores()): only a
  // claim is held back here.
  const judged=KSMEngine.isBracketBout(localMatch);
  if(KSMEngine.isGrandChampionId(div)&&(!judged||path[3]==='scoredBy')){
    const other=remoteArr[remoteIndex],clash=(a,b)=>!!a&&!!b&&a!==b;
    if(clash(localMatch.white,other?.white)||clash(localMatch.red,other?.red)){if(!judged)dropped.add(div);return null}
  }
  // #215: a score or a finish recorded here is not put on a match whose side the server copy has since
  // emptied (another device undid back through the bracket): it would come back `done` with an empty side
  // and a winner of "". The fields that make a result; the players themselves are never held back.
  // #215 problem 1: a score, a finish or a claim recorded here is not put on a match another device holds on the server copy
  // (it claimed the match first): the earlier claim stays, and this device, which gets the server's copy, shows who holds it.
  if(path.length>3&&(path[3]==='scoredBy'||MATCH_RESULT_FIELDS.has(path[3]))&&claimHeldByOther(remoteArr[remoteIndex]))return null;
  if(!judged&&path.length>3&&MATCH_RESULT_FIELDS.has(path[3])){
    const other=remoteArr[remoteIndex],emptied=(a,b)=>!!a&&!b;
    if(emptied(localMatch.white,other?.white)||emptied(localMatch.red,other?.red))return drop(localMatch);
  }
  return {...patch,path:[path[0],div,remoteIndex,...path.slice(3)]};
}
export function sanitizeLoadedTournamentState(targetState?,source='load'){
  // Moved matches (#13): what is not a court is left out; a save without the field stays without it.
  if(targetState?.matchCourts!==undefined){const courts=KSMEngine.sanitizedMatchCourts(targetState.matchCourts);if(courts)targetState.matchCourts=courts;else delete targetState.matchCourts}
  const all=targetState?.allMatches;
  if(!all||typeof all!=='object')return {repaired:0,divisions:[]};
  let repaired=0;const divisions=[];
  for(const [div,arr] of Object.entries(all)){
    if(!Array.isArray(arr))continue;
    const invalid=[];arr.forEach((m,i)=>{if(!isValidMatchObject(m))invalid.push(i)});
    if(!invalid.length)continue;
    const adjust=index=>{const n=Number(index);if(!Number.isFinite(n))return index;return Math.max(0,n-invalid.filter(i=>i<n).length)};
    const kept=((arr.filter(isValidMatchObject)) as Match[]);
    ksmSetDivisionMatches(div,kept,targetState);
    if(targetState.currentByDivision&&targetState.currentByDivision[div]!=null)targetState.currentByDivision[div]=Math.min(adjust(targetState.currentByDivision[div]),kept.length);
    for(const court of KSMEngine.COURTS)if(targetState.courtState?.[court]?.division===div)targetState.courtState[court].index=Math.min(adjust(targetState.courtState[court].index),kept.length);
    repaired+=invalid.length;divisions.push({division:div,removed:invalid.length,indexes:invalid});
  }
  if(repaired)console.warn(`[KSM State Integrity] Removed ${repaired} invalid match entr${repaired===1?'y':'ies'} from ${source}`,divisions);
  return {repaired,divisions};
}
function mergeHistoryEntries(remoteEntries=[],localEntries=[]){return KSMEngine.mergeHistoryEntries(remoteEntries,localEntries);// moved to app/engine/sync-helpers.ts
  }
export const KSM_CLOUD_REBASE_MAX_ATTEMPTS=4;
export function historyEntryIdentity(entry?){return KSMEngine.historyEntryIdentity(entry);// moved to app/engine/sync-helpers.ts
  }
export function pendingLocalCourtActionsForRebase(localPayload?,serverRecord?,originalBaseRevision?,court=pinnedCourt()||normalizeCourt(cloudSession.court||selectCurrentCourt(getState()))){
  
  const localEntries=localPayload?.state?.courtActionHistory?.[court]||[];
  const remoteEntries=serverRecord?.payload?.state?.courtActionHistory?.[court]||[];
  const remoteKeys=new Set(remoteEntries.map(historyEntryIdentity));
  return localEntries.filter(action=>action?.format==='patch-v1'&&ksmOwnHistoryEntry(action)&&Number(action.revision||0)>=ksmRebaseCutoff(originalBaseRevision)&&!remoteKeys.has(historyEntryIdentity(action)));
}
// F30: this device's Undo/Redo since the save's base revision (10-, courtUndoLogEntry()) that the
// server copy does not have yet.
function undoLogEntryIdentity(entry?){return [entry?.clientId||'',entry?.when||'',entry?.court||'',entry?.kind||'',entry?.target||''].join('|')}
export function pendingLocalUndoLogForRebase(localPayload?,serverRecord?,originalBaseRevision?,court?){
  const local=localPayload?.state?.courtUndoLog?.[court]||[],remote=serverRecord?.payload?.state?.courtUndoLog?.[court]||[];
  const remoteKeys=new Set(remote.map(undoLogEntryIdentity));
  return local.filter(entry=>entry?.format==='history-op-v1'&&ksmOwnHistoryEntry(entry)&&Number(entry.revision||0)>=ksmRebaseCutoff(originalBaseRevision)&&!remoteKeys.has(undoLogEntryIdentity(entry)));
}
/**
 * Replays this device's pending court actions and Undo/Redo onto `rebasedState` (the server copy) in
 * the order they happened. An Undo applies its action's patches backwards only while the server copy
 * holds the action (in its Undo stack, or replayed here); a Redo applies them forwards only while
 * the server copy has it undone (in its Redo stack, or undone here). So an Undo of a point the server
 * never had (it was undone before it was saved) changes nothing, and nothing is applied twice.
 * An action that scored a match of `refused` (#305) is left out whole. Returns the refused Lineups (`ids`, and `why` for the
 * scorer); the scores of a redrawn bracket (#118) go to `redrawn`, settled by ksmSettleRedrawnScores().
 */
function replayPendingCourtHistory(actions?,undoLog?,localState?,rebasedState?,serverState?,court?,redrawn:RedrawnScore[]=[],refused:RefusedScores=new Map(),dropped:Set<string>=new Set()){
  const applied=new Set((serverState?.courtActionHistory?.[court]||[]).map(historyEntryIdentity));
  const undone=new Set((serverState?.courtRedoHistory?.[court]||[]).map(historyEntryIdentity));
  // A patch under allMatches is written through match-writes.js on the server copy (`root`, in place; #206 review L2).
  const apply=patch=>{const resolved=resolveRebasePatch(localState,rebasedState,patch,dropped);if(!resolved)return;
    // (The value is copied inside the walk, only when it is written: a patch that cannot be replayed is skipped without
    // copying its value, as applyPatchToStateObject() did; #206 re-review L-c.)
    if(resolved.path?.[0]==='allMatches'){const value=resolved.after,missing=Boolean(value&&value.__ksmMissing===true);ksmWriteMatchPaths([{path:resolved.path,value,missing,how:'replay',clone:true}],rebasedState)}
    else applyPatchToStateObject(rebasedState,resolved)};
  const steps=[...actions.map(entry=>({entry,op:null})),...undoLog.map(entry=>({entry,op:entry.kind}))]
    .map((step,i)=>({...step,i})).sort((a,b)=>String(a.entry.when||'').localeCompare(String(b.entry.when||''))||a.i-b.i);
  const lineups={ids:[],why:[],left:new Map<string,any>(),out:[] as TakenOut[]};
  // #216 review: the names this device's pending Lineups (and their Undo/Redo) write, so its own lineup on the server copy is not read as another device's.
  const written=ksmLineupWrittenValues(steps.map(s=>s.entry),localState);
  // #318: a bout this device's Undo takes out can have another device's score, or be held there; put back by a later action or
  // Redo, it comes back as it was taken out, not as the empty bout made here.
  const taken=new Map<string,{div:string;id:string;match:any;by:any}>(),boutKey=(div,id)=>`${div}\u0000${id}`;
  const replayOps=(matchOps,by)=>{
    replayCourtMatchOps(rebasedState,Object.fromEntries(Object.entries(matchOps).map(([div,op]:[string,any])=>{
      if(!op)return [div,op];
      const list=rebasedState?.allMatches?.[div]||[];
      (op.remove||[]).forEach(id=>{const m=id&&list.find(x=>matchHasSyncIdentity(x,id));if(m)taken.set(boutKey(div,id),{div,id,match:cloneJson(m),by})});
      return [div,{...op,insert:(op.insert||[]).map(item=>{const was=taken.get(boutKey(div,matchSyncIdentity(item?.match)))?.match;return was&&(KSMEngine.matchStarted(was)||claimHeldByOther(was))?{...item,match:was}:item})}];
    })));
  };
  steps.forEach(({entry,op})=>{
    const patches=entry.patches||[];
    if(ksmScoresRefused(entry,refused,localState))return;
    // The names a replayed Lineup (or its Undo/Redo) leaves on the server copy, which can hold a roster edit this device did not know (#299).
    const leaves=()=>{if(entry.lineup)lineups.left.set(op==='UNDO'?undoLogEntryIdentity(entry):op?entry.target:historyEntryIdentity(entry),ksmLineupPairings(entry,rebasedState))};
    // #216 PR B: a Lineup (or its Undo/Redo) on a pairing that moved on without this device on the server copy is dropped whole.
    if(!op||(op==='UNDO'&&applied.has(entry.target))||(op==='REDO'&&undone.has(entry.target))){
      const id=op?entry.target:historyEntryIdentity(entry),div=ksmRedrawnBracketOf(entry,localState,rebasedState);
      if(div){redrawn.push({div,court,id,lineup:ksmIsLineupEntry(entry)});return}
      const why=ksmLineupReplayRefusal(entry,localState,rebasedState,written,[...lineups.left.values()].flat());if(why){lineups.why.push(why);lineups.ids.push(id);return}}
    // A division whose matches the action or the Undo/Redo inserted or removed is replayed by identity (entry.matchOps), not by its index patches.
    const matchOps=entry.matchOps&&typeof entry.matchOps==='object'?entry.matchOps:null;
    const byIndex=patch=>!(matchOps&&patch?.path?.[0]==='allMatches'&&Object.prototype.hasOwnProperty.call(matchOps,patch.path[1]));
    if(!op){patches.filter(byIndex).forEach(apply);if(matchOps)replayOps(matchOps,entry);const id=historyEntryIdentity(entry);applied.add(id);undone.delete(id);leaves();return}
    if(op==='UNDO'&&applied.has(entry.target)){
      [...patches].reverse().filter(byIndex).forEach(patch=>apply({...patch,before:patch.after,after:patch.before}));
      if(matchOps)replayOps(matchOps,entry);
      applied.delete(entry.target);undone.add(entry.target);leaves();
    }else if(op==='REDO'&&undone.has(entry.target)){
      patches.filter(byIndex).forEach(apply);
      if(matchOps)replayOps(matchOps,entry);
      undone.delete(entry.target);applied.add(entry.target);leaves();
    }
  });
  lineups.out=[...taken.values()].filter(({div,id})=>!(rebasedState?.allMatches?.[div]||[]).some(m=>matchHasSyncIdentity(m,id)));
  return lineups;
}
// #118: a bracket match keeps its identity (its node) when players are swapped or the bracket is drawn again, so a score made
// here for the old pairing would land on the new one, and its winner in the next round. Such an action is dropped whole, as a
// refused Lineup is. Judged on the matches the action scored: the winner's name it writes in the next match is no score of
// that match, whose other half may be redrawn. Returns the division whose bracket it is, or null to replay the action. A grand champion has its own rule.
// #344: a pool match has no such identity: drawn again, it can be missing there (another place in the order, the colours changed), and
// the action would add the old match next to the new one. It is dropped the same way.
export function ksmRedrawnBracketOf(entry?,localState?,rebasedState?):string|null{
  // Also what it scored in a division replayed by identity: a last bout whose Next Match made a tiebreak or the next bout.
  const byIdentity=Object.values(entry?.matchOps||{}).flatMap((op:any)=>op?.patches||[]);
  const hit=[...ksmLineupPatchBouts(entry,localState),...ksmLineupPatchBouts({patches:byIdentity},localState)].find(({path,div,identity,local})=>{
    // (A Lineup names the members of a team pairing: judged as a score of it.)
    const lineup=ksmIsLineupEntry(entry)&&KSM_LINEUP_FIELDS.includes(path[3]);
    if(!lineup&&path[3]!=='scoredBy'&&!MATCH_RESULT_FIELDS.has(path[3]))return false;
    if(ksmPoolMatchGone(local,identity,rebasedState?.allMatches?.[div]))return true;
    if(lineup)return false;
    const mine=localState?.singleElimComps?.[div],now=rebasedState?.singleElimComps?.[div];
    const nodes=localState?.singleElimNodes?.[div],nodesNow=rebasedState?.singleElimNodes?.[div];
    return local?.elimNodeId&&!KSMEngine.isGrandChampionId(div)&&[mine,now,nodes,nodesNow].every(x=>Array.isArray(x)&&x.length)&&KSMEngine.bracketMatchRedrawn({places:mine,nodes},{places:now,nodes:nodesNow},local.elimNodeId)});
  return hit?String(hit.div):null;
}
/** A drawn pool match (or a bout of a drawn pool team match) that is not in `list`, the matches of its division in another copy. */
function ksmPoolMatchGone(m,identity,list):boolean{
  if(!Array.isArray(list)||!list.length)return false;
  // Not here any more either (drawn again here after the action, `m` is whatever has its place now): by its identity alone.
  if(!matchHasSyncIdentity(m,identity))return /^(pool|team-pair):/.test(identity||'')&&!list.some(x=>matchHasSyncIdentity(x,identity));
  if(m.teamNodeId||m.roundRobinTiebreak||KSMEngine.isGrandChampionId(m.division))return false;
  // (A kachinuki pairing's later bouts and its playoff are made while it is played: the pairing counts. Its id is the two teams' places in
  // the draw, which other teams can have there. A daihyosen between level teams is made here, not drawn.)
  if(m.teamPair)return !list.some(x=>x?.teamPair===m.teamPair&&x.teamWhite===m.teamWhite&&x.teamRed===m.teamRed);
  return m.type==='individual'&&!m.tiebreak&&!KSMEngine.isBracketBout(m)&&!list.some(x=>matchHasSyncIdentity(x,identity));
}
/** A court action (`id`) of `court` that scored a match of `div` whose bracket or pools the server copy has drawn differently. */
type RedrawnScore={div:string;court:string;id:string;lineup?:boolean};
/**
 * The end of the scores ksmRedrawnBracketOf() held back, once it is known which divisions this device's own copy replaced
 * (`replayed`, replayStructuralEdit()): there the bracket was changed here, and the score came along with it. Elsewhere the
 * score is gone, so its action leaves the court's Undo and Redo lists. Returns what the scorekeeper is told.
 */
function ksmSettleRedrawnScores(rebasedState,redrawn:RedrawnScore[],replayed):string[]{
  const lost=redrawn.filter(({div})=>!(Array.isArray(replayed)&&replayed.includes(div)));
  lost.forEach(({court,id})=>{for(const key of ['courtActionHistory','courtRedoHistory'])if(rebasedState[key]?.[court])rebasedState[key][court]=rebasedState[key][court].filter(e=>historyEntryIdentity(e)!==id)});
  const divisions=[...new Set(lost.map(({div})=>div))];
  const bracket=divisions.filter(div=>rebasedState?.singleElimNodes?.[div]?.length),pools=divisions.filter(div=>!bracket.includes(div)).map(ksmDivisionName);
  return [...bracket.length?[`Your score in ${bracket.join(', ')} was not saved: the bracket was changed on another device first. Check who is in the match now and score it again.`]:[],
    ...pools.length?[`Your ${lost.every(l=>l.lineup)?'lineup change':'score'} in ${pools.join(', ')} was not saved: the draw was changed on another device first. Check the court's match list and do it again.`]:[]];
}
// #216 PR B: the court Lineup action through a save conflict. A Lineup changes who fights in one team pairing before it
// starts; replayed onto a newer server copy it must not rename a pairing that, there, has started, was given its lineup by
// another device, or is held by another device. Returns the scorer's notice for an entry to drop, or null to replay it.
function ksmLineupBoutStarted(m?){return !!m?.done||!!m?.wp?.length||!!m?.rp?.length||(m?.type==='kachinuki'&&((Number(m.wIndex)||0)>0||(Number(m.rIndex)||0)>0))}
const KSM_LINEUP_FIELDS=['white','red','lineupW','lineupR'];
const ksmIsLineupEntry=entry=>/^Lineup\b/.test(String(entry?.label||''));
// Each match patch of a Lineup entry, with the bout's identity and its local copy.
function ksmLineupPatchBouts(entry?,localState?){
  const out=[];
  for(const patch of entry?.patches||[]){
    const path=patch?.path||[];
    if(path[0]!=='allMatches'||typeof path[2]!=='number')continue;
    const div=path[1],localArr=localState?.allMatches?.[div]||[];
    const identity=patch.matchIdentity||matchSyncIdentity(localArr[path[2]]);
    const local=(identity&&localArr.find(m=>matchHasSyncIdentity(m,identity)))||localArr[path[2]];
    out.push({patch,path,div,identity,local});
  }
  return out;
}
// identity + field (+ place, for one place of a kachinuki list) -> every value (before and after) this device's pending Lineup entries write there.
function ksmLineupWrittenValues(entries?,localState?){
  const written=new Map();
  for(const entry of entries||[])if(ksmIsLineupEntry(entry))for(const {patch,path,identity} of ksmLineupPatchBouts(entry,localState)){
    if(!identity||path.length<4)continue;
    const key=[identity,...path.slice(3)].join('\u0000');
    written.set(key,[...(written.get(key)||[]),patch.before,patch.after]);
  }
  return written;
}
function ksmLineupReplayRefusal(entry?,localState?,rebasedState?,written=ksmLineupWrittenValues([entry],localState),left:any[]=[]){
  if(!ksmIsLineupEntry(entry))return null;
  const pairings=new Map();
  for(const {div,local} of ksmLineupPatchBouts(entry,localState))if(local?.teamPair)pairings.set(`${div}\u0000${local.teamPair}`,{div,pair:local.teamPair});
  const same=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
  for(const {div,pair} of pairings.values()){
    const bouts=(rebasedState?.allMatches?.[div]||[]).filter(m=>m?.teamPair===pair),localArr=localState?.allMatches?.[div]||[];
    // By the teams' names: a round robin's pairing id is two row numbers (#332).
    const named=[...bouts,...localArr.filter(m=>m?.teamPair===pair)].find(m=>m.teamWhite&&m.teamRed),teams=named?`${named.teamWhite} vs ${named.teamRed}`:String(pair).split('|').join(' vs ');
    if(bouts.some(ksmLineupBoutStarted))return `Lineup not applied: ${teams} has started on another device.`;
    // A lineup on the server copy is this device's own when each name is the one here or one this entry writes.
    const ours=m=>{const id=matchSyncIdentity(m),local=id&&localArr.find(l=>matchHasSyncIdentity(l,id));
      const wrote=(key,value)=>(written.get(`${id}\u0000${key}`)||[]).some(v=>same(value,v));
      // A kachinuki list place by place: a Lineup writes only the places it changes (#333).
      return KSM_LINEUP_FIELDS.every(f=>(local&&same(m[f],local[f]))||wrote(f,m[f])
        ||(Array.isArray(m[f])&&m[f].length===local?.[f]?.length&&m[f].every((v,i)=>same(v,local[f][i])||wrote(`${f}\u0000${i}`,v))))};
    // Nor is what this device's earlier Lineup left there, next to a roster edit it did not know (`left`, #336).
    const mine=m=>left.some(b=>b.id===matchSyncIdentity(m)&&KSM_LINEUP_FIELDS.every(f=>same(m[f],b[f])));
    if(bouts.some(m=>m.lineupSet&&!ours(m)&&!mine(m)))return `Lineup not applied: another device changed the ${teams} lineup first.`;
    const holder=bouts.map(m=>claimHeldByOther(m)).find(Boolean);
    if(holder)return `Lineup not applied: ${teams} is being scored on ${holder.name||'another device'}.`;
  }
  return null;
}
/** The lineup of each pairing a Lineup entry changes, as `targetState` has it: kept on the entry and on its Undo's and Redo's log entries (`lineup`), for the two refusals below. */
export function ksmLineupPairings(entry?,targetState?){
  if(!ksmIsLineupEntry(entry))return [];
  const pairs=new Set(ksmLineupPatchBouts(entry,targetState).filter(({local})=>local?.teamPair).map(({div,local})=>JSON.stringify([div,local.teamPair])));
  return [...pairs].flatMap(key=>{const [div,pair]=JSON.parse(key);
    return targetState.allMatches[div].filter(m=>m?.teamPair===pair).map(m=>({id:matchSyncIdentity(m),...Object.fromEntries(KSM_LINEUP_FIELDS.filter(f=>m[f]!==undefined).map(f=>[f,cloneJson(m[f])]))}))});
}
/**
 * #118: the players of the individual bracket matches a court action scores, as they were before it (`targetState`): kept on its
 * entry (`bracketPlayers`), for ksmBracketRedoRefusal(). Such a match keeps its identity when its players are swapped.
 */
export function ksmBracketPlayers(entry?,targetState?){
  const out=new Map<string,any>();
  for(const {path,div,identity,local} of ksmLineupPatchBouts(entry,targetState))
    if((path[3]==='scoredBy'||MATCH_RESULT_FIELDS.has(path[3]))&&identity&&local?.elimNodeId&&!KSMEngine.isGrandChampionId(div))out.set(`${div}\u0000${identity}`,{div,id:identity,...ksmBoutPlayers(local)});
  return [...out.values()];
}
const ksmBoutPlayers=m=>Object.fromEntries(['red','rdojo','white','wdojo'].map(f=>[f,m?.[f]||'']));
/** #118: why Redo of a score is refused, or null: its bracket match has other players now (swapped or drawn again since). */
export function ksmBracketRedoRefusal(entry?,targetState?){
  for(const {div,id,...was} of entry?.bracketPlayers||[]){
    const now=targetState?.allMatches?.[div]?.find(m=>matchHasSyncIdentity(m,id));
    if(now&&JSON.stringify(ksmBoutPlayers(now))!==JSON.stringify(was))return `Redo not applied: the match in ${div} has other players now. Score it again.`;
  }
  return null;
}
/**
 * #285: why Redo of a Lineup is refused on this device's live matches, or null. A Redo list outlives a save conflict, so the
 * pairing may have moved on elsewhere since the Undo: ksmLineupReplayRefusal()'s rule, with the names the latest Undo left
 * (its log entry's `lineup`) as this device's own. Without them (undone on an older version, or no longer in the log) the
 * bouts the Lineup writes are compared with the names it replaced.
 */
export function ksmLineupRedoRefusal(entry?,undoLog?,targetState?){
  return ksmIsLineupEntry(entry)?ksmLineupMovedOn(entry,ksmLineupLeftBy('UNDO',entry,undoLog),'before',targetState):null;
}
/** The names the latest Undo or Redo of `entry` left, from the Undo log. */
function ksmLineupLeftBy(kind:'UNDO'|'REDO',entry,undoLog?){const target=historyEntryIdentity(entry);return [...(undoLog||[])].reverse().find(e=>e?.kind===kind&&e.target===target)?.lineup}
/**
 * #299: why Undo of a Lineup is refused, or null. Its pairing can go on elsewhere while the Lineup is still on this court's Undo
 * list (moved to another court, #13): Redo's rule, with the names its latest Redo or else the Lineup itself left (`lineup`; an older
 * version's entry has only the names it wrote).
 */
export function ksmLineupUndoRefusal(entry?,undoLog?,targetState?){return ksmIsLineupEntry(entry)?ksmLineupMovedOn(entry,ksmLineupLeftBy('REDO',entry,undoLog)||entry.lineup,'after',targetState):null}
/** ksmLineupReplayRefusal() on the live matches: `kept` (or else the names on the `side` of the entry's patches) are this device's own. */
function ksmLineupMovedOn(entry,kept,side:'before'|'after',targetState){
  const left=new Map<string,any>((kept||[]).map(b=>[b.id,b]));
  if(!kept)for(const {patch,path,identity,local} of ksmLineupPatchBouts(entry,targetState)){
    if(!identity||!KSM_LINEUP_FIELDS.includes(path[3]))continue;
    const was={...left.get(identity)},slot=path[4]; // a kachinuki lineup's patch is one slot of its list
    if(slot===undefined)was[path[3]]=patch[side];
    else{was[path[3]]=[...(was[path[3]]||local?.[path[3]]||[])];was[path[3]][slot]=patch[side]}
    left.set(identity,was);
  }
  // The divisions' bouts as this device left them (copies, only to compare with).
  const asLeft=m=>{const was=m&&left.get(matchSyncIdentity(m));if(!was)return m;const {id,...fields}=was;return {...m,...fields}};
  const divisions=[...new Set<string>(ksmLineupPatchBouts(entry,targetState).map(b=>b.div))];
  const known=Object.fromEntries(divisions.map(div=>[div,(targetState?.allMatches?.[div]||[]).map(asLeft)]));
  return ksmLineupReplayRefusal(entry,{allMatches:known},targetState,new Map());
}
export function ksmNoteLineupsRefused(refused?){
  if(!refused?.length)return;
  const message=[...new Set(refused)].join(' ');
  writeCloudDiagnosticsState({stage:'Lineup not applied',lineupRefused:[...new Set(refused)]});
  updateSaveStatus(message);
  showKsmToast(message,10000,true);
}
/**
 * Applies an Undo/Redo's match changes by identity (courtUndoLogEntry()'s matchOps, 10-) to the server copy, wherever its
 * matches are now (another device may have inserted or moved matches meanwhile): the removed matches are taken out, the
 * inserted ones put back after the match they followed (at the end when it is gone; never twice), the others' fields set.
 * Also used by an ordinary Undo/Redo on the device (applyCourtHistoryEntry(), 10-). Returns {applied: the field patches set,
 * at the index they were set at; skipped: how many were not, their match being gone}.
 */
export function replayCourtMatchOps(targetState?,matchOps?){
  // One batch through match-writes.js (#15 PR 13c-1, #206 review M2): on the live `state` (an Undo/Redo here) and on the
  // rebase's server copy alike; each look-up by identity sees the writes before it.
  const {writes,patches,skipped:unlisted}=courtMatchOpsWrites(targetState,matchOps);
  const applied=[];let skipped=unlisted;
  ksmWriteMatchPaths(writes,targetState).forEach((result,i)=>{const patch=patches[i];if(!patch)return;if(result.applied)applied.push({...patch,path:result.path});else skipped++});
  return {applied,skipped};
}
/**
 * replayCourtMatchOps()'s writes for ksmWriteMatchPaths(), in its order (per division: the removals, the insertions, the
 * field patches), with the patch each field write comes from (null for a removal or an insertion) and how many patches
 * are skipped up front (their division has no list). Also used by an Undo/Redo, whose whole entry is one batch.
 */
export function courtMatchOpsWrites(targetState?,matchOps?):{writes:any[],patches:any[],skipped:number}{
  const writes=[],patches=[];let skipped=0;
  Object.entries(matchOps||{}).forEach(([div,op]:[string,any])=>{
    if(!op)return;
    if(!Array.isArray(targetState?.allMatches?.[div])){skipped+=(op.patches||[]).length;return}
    (op.remove||[]).forEach(identity=>{if(identity){writes.push({remove:div,id:identity});patches.push(null)}});
    (op.insert||[]).forEach(({after,match})=>{if(!isValidMatchObject(match))return;writes.push({insert:div,after:after||null,match:cloneJson(match)});patches.push(null)});
    (op.patches||[]).forEach(patch=>{
      const value=patch?.after,missing=Boolean(value&&value.__ksmMissing===true);
      // applyPatchToStateObject()'s rules for a path under allMatches ('replay'), the bout found by its identity.
      writes.push({division:div,ids:[patch?.matchIdentity],rest:(patch?.path||[]).slice(3),value,missing,how:'replay',clone:true});patches.push(patch);
    });
  });
  return {writes,patches,skipped};
}
/**
 * The Undo/Redo stacks after a rebase: both devices' entries, but an action undone here stays undone (F30) and a redone one stays redone.
 * This device's stacks are the truth for its own entries: one of its entries that the server copy still lists but its own stacks
 * no longer hold was taken off here (undone, redone, or its Redo dropped by a new action), so it is not offered again. Only another
 * device's entries for this court (a replaced tablet) are added from the server copy.
 * The Undo stack is in the order the actions happened (merged by time). The Redo stack is in Undo order (the last undone on top),
 * not by action time (external PR #33 review: sorted by time, Redo after two Undos redid the earlier point first and lost one):
 * this device's Redo stack is kept as it is, in its order, with the other device's entries below it in the server's order, so a
 * Redo first redoes this device's latest Undo.
 */
function mergeCourtHistoryStacks(rebasedState?,localState?,court?,ownOnly=false){
  // ownOnly (F36): another court than this tab's, where only this tab's own entries are taken from the local copy.
  const mine=e=>!ownOnly||ksmOwnHistoryEntry(e);
  const localDoneList=(localState.courtActionHistory?.[court]||[]).filter(e=>e?.format==='patch-v1'&&mine(e));
  const localUndoneList=(localState.courtRedoHistory?.[court]||[]).filter(e=>e?.format==='patch-v1'&&mine(e));
  const localDone=new Set(localDoneList.map(historyEntryIdentity)),localUndone=new Set(localUndoneList.map(historyEntryIdentity));
  const fromOtherDevice=e=>e?.format==='patch-v1'&&!ksmOwnHistoryEntry(e)&&!localDone.has(historyEntryIdentity(e))&&!localUndone.has(historyEntryIdentity(e));
  rebasedState.courtActionHistory[court]=mergeHistoryEntries((rebasedState.courtActionHistory[court]||[]).filter(fromOtherDevice),localDoneList);
  const seen=new Set();
  rebasedState.courtRedoHistory[court]=[...(rebasedState.courtRedoHistory[court]||[]).filter(fromOtherDevice),...localUndoneList]
    .filter(e=>{const id=historyEntryIdentity(e);if(seen.has(id))return false;seen.add(id);return true}).map(cloneJson).slice(-80);
  const byKey=new Map();[...(rebasedState.courtUndoLog?.[court]||[]),...(localState.courtUndoLog?.[court]||[]).filter(mine)].forEach(e=>{if(e?.format==='history-op-v1')byKey.set(undoLogEntryIdentity(e),e)});
  if(byKey.size){rebasedState.courtUndoLog=rebasedState.courtUndoLog||KSMEngine.byCourt(()=>[]);rebasedState.courtUndoLog[court]=[...byKey.values()].sort((a,b)=>String(a.when||'').localeCompare(String(b.when||''))).slice(-KSM_UNDO_LOG_LIMIT)}
}
// F4: director/staff edits that are not court actions (Setup fields, registration, divisions,
// awards) are merged three-way against the cloud copy the local edit started from, so a
// conflicting court save no longer drops them. Structural edits (generate, regenerate, pool
// edits) are replayed division by division instead (F10, replayStructuralEdit() below); the
// registration half of such an edit merges only when its structure was replayed.
const KSM_MERGED_STATE_KEYS=['teamDivisions','grandChampions','hiddenPresets','divisionOrder','courtDivisionOrder','divisions','divisionTypes','divisionCourts','competitors','teams','exhibitions','awards','teamAwardMode'];
export const KSM_MERGE_LABELS={teamDivisions:'Team divisions',hiddenPresets:'Removed standard divisions',divisionOrder:'Division order',courtDivisionOrder:'Order on a court',grandChampions:'Grand champion',teamDivisionId:'Team division assignment',teamDivisionRemoved:'Team division assignment (division removed)',tName:'Tournament name',tHost:'Host',tDate:'Date',tLocation:'Location',tCourts:'Courts',teamEnabled:'Team tournament',teamFormat:'Team format',teamTournamentFormat:'Team tournament format',teamCourt:'Team court',teamAwardMode:'Team awards',exhibitionEnabled:'Exhibition matches',court1Refs:'Court A referees',court2Refs:'Court B referees',court1RedSide:'Court A red side',court2RedSide:'Court B red side',court1TvRedSide:'Court A TV red side',court2TvRedSide:'Court B TV red side',centerCourt:'Third court',centerCourtFinals:'Finals on the third court',court3Name:'Third court name',court3Refs:'Third court referees',court3RedSide:'Third court red side',court3TvRedSide:'Third court TV red side',court3TimerSound:'Third court time-up sound',court3TimerEnabled:'Third court match timer',timeRegular:'Regular match time',timeQuarterfinal:'Quarterfinal match time',timeSemifinal:'Semifinal match time',timeFinal:'Final match time',timeTeam:'Team match time',timeEncho:'Encho time',court1TimerSound:'Court A timer sound',court2TimerSound:'Court B timer sound',divisions:'Divisions',divisionTypes:'Division formats',divisionCourts:'Division courts',matchCourts:'Match court',competitors:'Registration',teams:'Teams',exhibitions:'Exhibitions',awards:'Awards'};
/** The cloud copy the local state was last reconciled with (merge base), by revision. */
export const KSM_CLOUD_BASE={revision:-1,payload:null};
function cloudBaseSubset(payload?){
  if(!payload)return null;
  const st=KSMEngine.migrateTeamDivisions(payload.state||{},payload.setup||{});
  // F10: also each division's structure (pools, matches, brackets), to tell which divisions a
  // structural edit changed and whether the server copy changed them too. Issue #25: and the
  // division renames, to tell which renames are new on either side. #13: and the moved matches (ksmMergeMatchCourts()). #210: and the courts' pointers (courtPointerUnmoved()).
  // #305: and which court actions it listed (ksmSaveLanded()); in this browser only, never in a save.
  return {setup:cloneJson(payload.setup||{}),state:Object.fromEntries(KSM_MERGED_STATE_KEYS.concat(KSM_STRUCTURAL_DIVISION_KEYS,['divisionRenames','nameCorrections','matchCourts','courtState']).filter(k=>st[k]!==undefined).map(k=>[k,cloneJson(st[k])]).concat([['managementRevision',st.managementRevision||0],['courtHistoryIds',ksmHistoryIds(st)]]))};
}
export function rememberCloudBase(record?){if(!record?.payload)return;KSM_CLOUD_BASE.revision=Number(record.revision||0);KSM_CLOUD_BASE.payload=cloudBaseSubset(record.payload);ksmKnownRestore={tournamentId:String(record.tournamentId||''),revision:Number(record.restored?.revision||0)}}
// #129: the last Undo regenerate named by the newest server record this tab has (every later record carries it).
let ksmKnownRestore={tournamentId:'',revision:0};
export function ksmKnownRestoredRevision(tournamentId?){return ksmKnownRestore.tournamentId&&ksmKnownRestore.tournamentId===tournamentId?ksmKnownRestore.revision:0}
export function cloudBaseFor(revision?){return KSM_CLOUD_BASE.payload&&KSM_CLOUD_BASE.revision===Number(revision||0)?KSM_CLOUD_BASE.payload:null}
function sameJsonValue(a?,b?){return JSON.stringify(a)===JSON.stringify(b)}
function isPlainJsonObject(v?){return v!==null&&typeof v==='object'&&!Array.isArray(v)}
function mergeValueThreeWay(server?,local?,base?,label?,conflicts?){
  if(sameJsonValue(local,base)||sameJsonValue(local,server))return server;
  if(sameJsonValue(server,base))return local===undefined?undefined:cloneJson(local);
  if(isPlainJsonObject(server)&&isPlainJsonObject(local)&&isPlainJsonObject(base)){
    const out={...server};
    new Set([...Object.keys(server),...Object.keys(local)]).forEach(k=>{const v=mergeValueThreeWay(server[k],local[k],base[k],label,conflicts);if(v===undefined)delete out[k];else out[k]=v});
    return out;
  }
  if(!conflicts.includes(label))conflicts.push(label);
  return server;
}
/**
 * Merge local non-court edits (vs basePayload) into `rebased` (a copy of the server payload); returns the conflicting field labels.
 * structuralReplayed: the divisions a local structural edit replayed onto `rebased` (F10), so its registration half merges too (split by division, F32).
 */
export function mergeLocalEditsThreeWay(rebased?,localPayload?,basePayload?,structuralReplayed:boolean|string[]=false){
  const conflicts=[];
  if(!basePayload||!localPayload)return conflicts;
  const serverSetup=rebased.setup||{},localSetup=localPayload.setup||{},baseSetup=basePayload.setup||{};
  const setup={...serverSetup};
  Object.keys(localSetup).forEach(k=>{const v=mergeValueThreeWay(serverSetup[k],localSetup[k],baseSetup[k],KSM_MERGE_LABELS[k]||k,conflicts);if(v!==undefined)setup[k]=v});
  rebased.setup=setup;
  const localState=localPayload.state||{},baseState=basePayload.state||{};
  // A local structural edit changes matches/pools too; merging only its registration half would
  // split it, so that half merges only when the structure was replayed (F10).
  if(structuralReplayed||(localState.managementRevision||0)===(baseState.managementRevision||0)){
    rebased.state=rebased.state||{};
    const serverTeams=cloneJson(rebased.state.teams||[]);
    KSM_MERGED_STATE_KEYS.forEach(k=>{
      const server=rebased.state[k],local=localState[k],base=baseState[k],label=KSM_MERGE_LABELS[k]||k;
      const split=Array.isArray(structuralReplayed)&&registrationListSplits(server,local,base,k,structuralReplayed);
      let value;
      if((k==='teamDivisions'||k==='grandChampions'||(k==='teams'&&!split))&&[...(server||[]),...(local||[]),...(base||[])].every(row=>row.id)){
        value=k==='grandChampions'?KSMEngine.mergeGrandChampionRecords(KSMEngine.mergeTeamDivisionRecords,server||[],local||[],base||[],label,conflicts):KSMEngine.mergeTeamDivisionRecords(server||[],local||[],base||[],label,conflicts);
        if(k==='grandChampions'&&!value.length&&server===undefined)value=undefined;
      }else if(split)value=mergeRegistrationListSplit(server,local,base,structuralReplayed,label,conflicts,k);
      // #287: competitors merge row by row, so two devices adding players at once keep them all.
      else if(k==='competitors'&&[server,local,base].every(Array.isArray))value=KSMEngine.mergeCompetitorRows(server,local,base,label,conflicts);
      // #331: exhibitions and awards too.
      else if((k==='exhibitions'||k==='awards')&&[server,local,base].every(Array.isArray))value=(k==='awards'?KSMEngine.mergeAwardRows:KSMEngine.mergeExhibitionRows)(server,local,base,label,conflicts);
      // #13: court by court, also when a side has none yet.
      else if(k==='courtDivisionOrder'&&(server||local||base))value=mergeValueThreeWay(server||{},local||{},base||{},label,conflicts);
      else value=mergeValueThreeWay(server,local,base,label,conflicts);
      if(value===undefined)delete rebased.state[k];else rebased.state[k]=value;
    });
    ksmKeepDrawnTeamAssignments(rebased.state,serverTeams,Array.isArray(structuralReplayed)?structuralReplayed:[],conflicts);
    // #216 PR B: a Registration roster rename also renamed the team's unstarted bouts (ksmFollowRosterEdit()), but allMatches is
    // the server's here: follow each rename that survived the merge again (never a started, claimed or lineup-set bout).
    const follow=KSMEngine.reconcileRosterFollow(rebased.state,localState.teams,baseState.teams,{claimed:b=>!!claimHeldByOther(b)});
    if(follow.changed)ksmSetAllMatches(follow.allMatches as any,rebased.state);
  }
  Object.assign(rebased.state,KSMEngine.reconcileTeamAssignments(rebased.state,conflicts));
  (rebased.state.teamDivisions||[]).forEach(d=>{rebased.state.divisionCourts=rebased.state.divisionCourts||{};rebased.state.divisionCourts[d.id]=d.court});
  (rebased.state.grandChampions||[]).forEach(g=>{rebased.state.divisionCourts=rebased.state.divisionCourts||{};rebased.state.divisionCourts[g.id]=KSMEngine.grandChampionCourt(g)});
  return conflicts;
}
// F32: a replayed division's registration entries (players, teams) belong to its structure: when
// both devices changed the list, the replayed divisions' entries are this device's (the matches
// were built from them) and only the other divisions' entries merge three-way (players row by row,
// #287; server kept on a conflict, with the notice); replayStructuralEdit() asks first when the other device changed a
// replayed division's entries. Never a structure without the registration it was built from.
const KSM_REGISTRATION_LIST_KEYS=['competitors','teams'];
// Persisted team division IDs partition structural registration ownership. Unmigrated legacy
// rows retain the old event key until the common load boundary assigns their IDs.
function registrationEntryDivision(e?,key?){return key==='teams'?(e?.teamDivisionId||'Team Tournament'):e?.division}
function registrationEntriesIn(list?,divisions?,inside=true,key='competitors'){return (Array.isArray(list)?list:[]).filter(e=>divisions.includes(registrationEntryDivision(e,key))===inside)}
/** True when list key `k` changed on both sides (a whole-list conflict) and divisions were replayed: it is merged split by division. */
function registrationListSplits(server?,local?,base?,k?,divisions?){
  return KSM_REGISTRATION_LIST_KEYS.includes(k)&&divisions.length>0&&!sameJsonValue(local,base)&&!sameJsonValue(local,server)&&!sameJsonValue(server,base);
}
/** Replayed divisions whose entries the other device changed in a list that conflicts as a whole (the question's registration half). */
function registrationConflictDivisions(serverState?,localState?,baseState?,divisions?){
  const out=new Set();
  KSM_REGISTRATION_LIST_KEYS.forEach(k=>{
    if(!registrationListSplits(serverState?.[k],localState?.[k],baseState?.[k],k,divisions))return;
    divisions.forEach(d=>{if(!sameJsonValue(registrationEntriesIn(serverState?.[k],[d],true,k),registrationEntriesIn(baseState?.[k],[d],true,k)))out.add(d)});
  });
  return [...out];
}
function mergeRegistrationListSplit(server?,local?,base?,divisions?,label?,conflicts?,key='competitors'){
  // #95: a team can move between team divisions, so split teams by id: a team that is in a replayed
  // division in any copy (server, local, base) is this device's (its structure was built without the
  // other device's move), never dropped by the outside merge nor kept twice.
  const rows=list=>Array.isArray(list)?list:[];
  const byId=key==='teams'&&[server,local,base].every(list=>rows(list).every(t=>t?.id));
  const insideIds=byId?new Set([server,local,base].flatMap(list=>registrationEntriesIn(list,divisions,true,key)).map(t=>t.id)):null;
  const isInside=e=>byId?insideIds.has(e.id):divisions.includes(registrationEntryDivision(e,key));
  const lists=[server,local,base].map(list=>rows(list).filter(e=>!isInside(e)));
  const outside=key==='competitors'?KSMEngine.mergeCompetitorRows(lists[0],lists[1],lists[2],label,conflicts)
    :lists.flat().every(t=>t.id)?KSMEngine.mergeTeamDivisionRecords(lists[0],lists[1],lists[2],label,conflicts):mergeValueThreeWay(lists[0],lists[1],lists[2],label,conflicts)||[];
  const inside=cloneJson(rows(local).filter(isInside));
  // In the server list's order: the replayed divisions' entries where its first one was (else at the end).
  const at=rows(server).findIndex(isInside);
  const before=at<0?outside.length:Math.min(at,outside.length);
  return outside.slice(0,before).concat(inside,outside.slice(before));
}
/**
 * #95: a team in a draw that moved to another division would change that draw's team list under its
 * matches (they refer to teams by position), and a division that has started takes no new teams: the
 * server's assignment is kept, with the usual "their version was kept" notice. A team not in any draw
 * (added after the draw) may join a drawn division that has not started, as ksmAssignTeamDivision()
 * allows; Regenerate Single Division then draws it in. A division this device's own structural edit
 * replays is not the server's draw (its teams come from this device, see above).
 */
function ksmKeepDrawnTeamAssignments(st?,serverTeams?,replayed?,conflicts?){
  const theirs=div=>Boolean(div)&&!replayed.includes(div);
  const started=div=>theirs(div)&&(st.allMatches?.[div]||[]).some(m=>m&&m.done);
  const onServer=new Map<any,any>(serverTeams.filter(t=>t?.id).map(t=>[t.id,t]));
  (st.teams||[]).forEach(t=>{
    const s=t?.id&&onServer.get(t.id);
    if(!s||t.teamDivisionId===s.teamDivisionId)return;
    const from=s.teamDivisionId,inDraw=theirs(from)&&(ksmTeamInDrawOf(st,s,from)||ksmTeamInDrawOf(st,t,from));
    if(!inDraw&&!started(t.teamDivisionId))return;
    t.teamDivisionId=s.teamDivisionId;
    const label='Team division assignment (division already drawn)';
    if(!conflicts.includes(label))conflicts.push(label);
  });
}
/**
 * The moved matches (#13) through a save conflict, after everything else is merged: KSMEngine.mergeMatchCourts() decides per
 * match; its courts are written on the rebased matches and a court left on a match that is now elsewhere gets its next one.
 * `replayed`: the divisions replayStructuralEdit() copied over from this device, or false. Nothing is written without moves.
 */
/** Returns the courts on which a match being played here stayed, though the server had moved it (noteMergeConflicts()). */
function ksmMergeMatchCourts(rebased?,localPayload?,basePayload?,serverPayload?,replayed?,court?,conflicts?){
  const local=localPayload?.state,base=basePayload?.state,server=serverPayload?.state||{},st=rebased.state;
  if(!local||!base)return [];
  // #334: "All on the third court" chosen on one device while the other drew: a Final from a copy that did not have the setting.
  // The other way round it goes back to its own court, unless staff sent it there on the copy with the setting off.
  const there=KSMEngine.finalsOnCenterCourt(rebased.setup),center=KSMEngine.CENTER_COURT;
  const sent=(own:string[])=>Object.keys(st.allMatches||{}).filter(d=>KSMEngine.finalsOnCenterCourt((own.includes(d)?localPayload:serverPayload)?.setup)!==there).flatMap(d=>KSMEngine.finalsOf(st,d).filter(f=>{
    const at=KSMEngine.movedCourt(st.matchCourts,d,f.key),off=own.includes(d)?server:local;
    return f.drawn&&f.drawn!==center&&(there?!at:at===center&&KSMEngine.movedCourt(off.matchCourts,d,f.key)!==center)
      &&!st.allMatches[d].some(m=>KSMEngine.matchCourtKey(m)===f.key&&(KSMEngine.matchStarted(m)||claimIsFresh(m.scoredBy)));
  }).map(f=>({division:d,key:f.key,to:(there?center:f.drawn) as Court})));
  if(!(local.matchCourts||base.matchCourts||server.matchCourts||there))return [];
  // This device's draw: replayed, or a grand champion's the server did not have (ksmCarryGrandChampionDraws()). The server's
  // moves of an undrawn grand champion wait for its draw: those are merged like any other.
  const own=Object.keys(st.allMatches||{}).filter(d=>(Array.isArray(replayed)&&replayed.includes(d))||(!server.allMatches?.[d]?.length&&st.allMatches[d]?.length&&!server.matchCourts?.[d]));
  const merged=KSMEngine.mergeMatchCourts({server,local,base,rebased:st,own,held:m=>!!claimHeldByOther(m),mine:m=>claimIsMine(m.scoredBy)&&claimIsFresh(m.scoredBy)});
  if(merged.matchCourts)st.matchCourts=merged.matchCourts;else delete st.matchCourts;
  if(merged.conflict&&!conflicts.includes(KSM_MERGE_LABELS.matchCourts))conflicts.push(KSM_MERGE_LABELS.matchCourts);
  sent(own).forEach(({division,key,to})=>{
    st.matchCourts={...st.matchCourts,[division]:{...st.matchCourts?.[division],[key]:to}};
    st.allMatches[division].forEach((m,index)=>{if(KSMEngine.matchCourtKey(m)===key)merged.courts.push({division,index,court:to})});
  });
  const touched=[...new Set(merged.courts.map(c=>c.division))];
  touched.forEach(d=>ksmUpdateMatches(d,merged.courts.filter(c=>c.division===d).map(c=>({index:c.index,set:{court:c.court as Court}})),st));
  KSMEngine.COURTS.forEach(c=>{
    const cs=st.courtState?.[c];if(!cs||!touched.includes(cs.division))return;
    const m=st.allMatches[cs.division]?.[cs.index];
    // This device's court was put on its next match before the moves were known (preserveOwnedCourtRuntimeState()). It stays on
    // the match it is playing.
    const at=c===court&&local.courtState?.[c]?.division===cs.division?local.allMatches?.[cs.division]?.[local.courtState[c].index]:null;
    const playing=at&&!at.done?st.allMatches[cs.division].findIndex(x=>matchHasSyncIdentity(x,matchSyncIdentity(at))&&!x.done&&matchBelongsToCourtInState(st,x,c)&&(KSMEngine.matchStarted(x)||claimIsMine(x.scoredBy))):-1;
    if(playing>=0)st.courtState[c]={...cs,index:playing};
    else if(c===court||(m&&!m.done&&!matchBelongsToCourtInState(st,m,c)))st.courtState[c]={...cs,index:KSMEngine.keepOpenMatch(st,cs.division,c,nextReadyIndexInState(st,cs.division,c),openMatchesForRebase(server,local,c,c===court?base:null))};
  });
  return merged.stayed;
}
/** `lost`: the scores and lineups of this court that were not saved, a sentence each. */
function noteMergeConflicts(conflicts?,stayed=[],refused='',lost:string[]=[]){
  // One toast: a second one would replace the first.
  const messages=stayed.map(c=>`Match stayed on ${KSMEngine.courtName(c,getState().tournament.settings)}: it was already being played.`);
  // A move made earlier from this tab that was refused (#13), unless the conflicts name it already.
  if(refused&&!conflicts.includes(KSM_MERGE_LABELS.matchCourts))messages.push(refused);
  if(conflicts.length){
    messages.unshift(`Changed on another device at the same time, their version was kept: ${conflicts.join(', ')}${messages.length?'.':''}`);
    writeCloudDiagnosticsState({stage:'Edit conflict: server version kept',mergeConflicts:conflicts});
  }
  if(lost.length){
    writeCloudDiagnosticsState({stage:'Score or lineup not applied',notApplied:lost});
    updateSaveStatus(lost.join(' '));
    messages.unshift(...lost);
  }
  if(messages.length)showKsmToast(messages.join(' '),10000,true);
}
// Issue #25: a division rename touches divisions, divisionTypes, divisionCourts and competitors,
// which the merge above treats as separate values: merged one by one, a rename could be split (the
// division renamed, its competitors left on the old name by the other device's registration edit).
// So renames are replayed as whole operations before the merge (KSMEngine.rebaseDivisionRenames(),
// app/engine/divisions.ts): the other devices' renames are applied to this device's state and the
// base, this device's to the server copy and the base. A competitor the other device added to or
// edited under the old name lands on the new one, and both edits survive. A rename of this device
// that cannot be applied over the server copy (the draw made there, its division removed or
// renamed there, its new name taken there) is undone with every later one: none of it is saved,
// with a notice. Without a merge base the server copy is kept whole, as for every edit (also with
// a notice for a rename it drops).
// Returns the payloads to merge: {local, base, server (the server copy for the structural replay,
// F10, with this device's renames applied), refused}.
function rebaseDivisionRenamesForMerge(rebased?,localPayload?,basePayload?,serverPayload?){
  const out={local:localPayload,base:basePayload,server:serverPayload,refused:[],blocked:[]};
  const localState=localPayload?.state;
  if(!localState)return out;
  if(!basePayload?.state){
    const saved=new Set((rebased.state?.divisionRenames||[]).map(r=>r.id));
    out.refused=(localState.divisionRenames||[]).filter(r=>!saved.has(r.id)).map(rename=>({rename,reason:'it could not be combined with another device\'s save'}));
    return out;
  }
  const r=KSMEngine.rebaseDivisionRenames(rebased.state||{},localState,basePayload.state,DIVISION_PRESETS.map(p=>p[0]));
  if(!r)return out;
  rebased.state=r.server;
  let serverState=serverPayload?.state||{};
  r.accepted.forEach(a=>{serverState={...serverState,...KSMEngine.renamedDivisionState(serverState,a.from,a.to)}});
  return {local:{...localPayload,state:r.local},base:{...basePayload,state:r.base},server:{...serverPayload,state:serverState},refused:r.refused,blocked:r.blocked};
}
// External PR review (#36): a draw (or another structural edit) on this device racing another
// device's rename of a division it covers. Replayed, it would be saved under the old name while
// the registrations follow the rename: a draw separated from its division. So the structural edit
// is not saved, all of it (a Generate is one operation; saved without the renamed division it
// would leave a generated tournament with one division undrawn); the rename and the other device's
// state win, and the director is told to generate again.
function noteStructuralEditBlockedByRename(blocked?){
  if(!blocked.length)return;
  const names=blocked.map(r=>`"${r.from}" to "${r.to}"`).join(', ');
  writeCloudDiagnosticsState({stage:'Structural edit not saved: a division was renamed on another device',renameBlocked:blocked.map(r=>({from:r.from,to:r.to}))});
  showKsmToast(`Your draw was not saved. Another device renamed ${names}. Generate again.`,12000,true);
}
// The last guard before a rebased save (#36 review): pools, matches and brackets this device would
// add for a name that is no division (nor the team event or the exhibitions) are not saved.
function dropOrphanedDivisionStructure(rebased?,serverPayload?){
  const orphans=KSMEngine.orphanedDivisionStructure(rebased.state||{},DIVISION_PRESETS.map(p=>p[0]),serverPayload?.state||{});
  if(!orphans.length)return orphans;
  Object.assign(rebased.state,KSMEngine.withoutDivisionStructure(rebased.state,orphans));
  writeCloudDiagnosticsState({stage:'Pools and matches without a division not saved',orphanedDivisions:orphans});
  showKsmToast(`Pools and matches for ${orphans.join(', ')} were not saved: no division has that name any more. Generate again.`,12000,true);
  return orphans;
}
function noteDivisionRenamesRefused(refused?){
  if(!refused.length)return;
  const names=refused.map(x=>`"${x.rename.from}" to "${x.rename.to}"`).join(', ');
  writeCloudDiagnosticsState({stage:'Division rename conflict: server version kept',renameConflict:refused.map(x=>({from:x.rename.from,to:x.rename.to,reason:x.reason}))});
  showKsmToast(`Your rename of ${names} was not saved: ${refused[0].reason}. The other device's version was kept.`,10000,true);
}
// F10: a structural director edit (Generate/Regenerate Tournament, Regenerate Single Division,
// Edit Pool's Save Pool Changes, a no-show that rebuilds a division) raises managementRevision and
// replaces divisions' pools and matches. On a save conflict (409 rebase) it is replayed onto the
// server copy: every division whose structure this device changed since the merge base is copied
// over whole, when the server's copy of it still equals the base (no other device played in it
// or changed it meanwhile). Otherwise the director is asked: re-apply the change (it replaces the
// other device's version of those divisions, their new results included) or keep the other
// device's version (the change is dropped, with a notice). Never silently. Limits: whole
// divisions, not operations (the operation-based sync is issues #15/#16); without a merge base
// that holds the structure (an outbox queued by an older version) the server copy is kept, as
// before, with a notice.
const KSM_STRUCTURAL_DIVISION_KEYS=['pools','teamPools','allMatches','teamBracketNodes','singleElimNodes','singleElimComps','teamElimTeams','brackets','championshipNodes','byeWinners'];
function structuralDivisionNames(...states){const names=new Set();states.forEach(st=>KSM_STRUCTURAL_DIVISION_KEYS.forEach(k=>Object.keys(st?.[k]||{}).forEach(d=>names.add(d))));return [...names]}
function structuralDivisionSnapshot(st?,div?){return KSM_STRUCTURAL_DIVISION_KEYS.map(k=>st?.[k]?.[div]??null)}
/** The same without the courts of its moved matches (#13): a match moved on this device is no structural edit of its division. */
function ksmStructureWithoutMoves(st?,div?,moves?){
  return structuralDivisionSnapshot(st,div).map((v,i)=>KSM_STRUCTURAL_DIVISION_KEYS[i]==='allMatches'&&Array.isArray(v)?v.map(m=>moves.some(x=>KSMEngine.movedCourtFor(x,div,m))?{...m,court:null}:m):v);
}
function copyStructuralDivision(target?,source?,div?){
  KSM_STRUCTURAL_DIVISION_KEYS.concat(['currentByDivision']).forEach(k=>{
    const value=source?.[k]?.[div];
    // `allMatches` through match-writes.js (a payload copy: `root`, in place; #206 review L2).
    if(k==='allMatches'){if(value===undefined)ksmDeleteDivisionMatches(div,target);else ksmSetDivisionMatches(div,cloneJson(value),target);return}
    if(value===undefined){if(target[k])delete target[k][div];return}
    target[k]=target[k]||{};target[k][div]=cloneJson(value);
  });
}
function playedMatchCount(st?,div?){return (st?.allMatches?.[div]||[]).filter(m=>m&&m.done).length}
function noteStructuralEditDropped(divisions?){
  writeCloudDiagnosticsState({stage:'Structural edit conflict: server version kept',structuralConflict:divisions});
  showKsmToast(divisions.length
    ?`Your change to ${divisions.join(', ')} was not saved: another device changed it at the same time, their version was kept.`
    :'Your change to the pools and matches was not saved: it could not be combined with another device\'s save, their version was kept.',10000,true);
}
/** Replays this device's structural edit (vs basePayload) onto `rebased`; the replayed division names when applied (F32), else false. */
function replayStructuralEdit(rebased?,localPayload?,basePayload?,serverPayload?){
  const localState=localPayload?.state,baseState=basePayload?.state,serverState=serverPayload?.state||{};
  if(!localState||!baseState)return false;
  const localRev=Number(localState.managementRevision||0),baseRev=Number(baseState.managementRevision||0);
  if(localRev===baseRev)return false;
  if(baseState.allMatches===undefined){noteStructuralEditDropped([]);return false}
  // #86: a grand champion's draw is derived from its sources: the server's is kept and the app redraws
  // it after the rebase if the replayed sources call for it (01-grand-champion.js).
  const moves=[localState.matchCourts,baseState.matchCourts];
  const changed=structuralDivisionNames(localState,baseState).filter(d=>!KSMEngine.isGrandChampionId(d)&&!sameJsonValue(ksmStructureWithoutMoves(localState,d,moves),ksmStructureWithoutMoves(baseState,d,moves)));
  const structuralConflicts=changed.filter(d=>!sameJsonValue(structuralDivisionSnapshot(serverState,d),structuralDivisionSnapshot(baseState,d)));
  // F32: the other device also changed the registration entries of a division this edit rebuilt.
  const conflicting=structuralConflicts.concat(registrationConflictDivisions(serverState,localState,baseState,changed).filter(d=>!structuralConflicts.includes(d)));
  if(conflicting.length){
    const names=conflicting.join(', '),played=conflicting.reduce((n:number,d)=>n+Math.max(0,playedMatchCount(serverState,d)-playedMatchCount(baseState,d)),0);
    const results=played?` and recorded ${played} match result${played===1?'':'s'}`:'';
    if(!confirm(`Re-apply your change to ${names}?\n\nAnother device changed ${names} at the same time${results}.\n\nOK: re-apply your change. It replaces the other device's version of ${names}${played?' (those results are deleted)':''}.\nCancel: keep the other device's version. Your change is not saved.`)){
      noteStructuralEditDropped(changed);
      return false;
    }
  }
  rebased.state=rebased.state||{};
  changed.forEach(d=>copyStructuralDivision(rebased.state,localState,d));
  if(localState.generated)rebased.state.generated=true;
  rebased.state.managementRevision=Math.max(Number(serverState.managementRevision||0),baseRev)+Math.max(1,localRev-baseRev);
  // Court pointers into a replayed (or removed) division are re-resolved, as the edit does.
  rebased.state.courtState=rebased.state.courtState||{};rebased.state.courtActiveDivision=rebased.state.courtActiveDivision||{};
  // The edit has put its courts where they belong (a new draw's first match, #302; the open match after a No Show), so they come first.
  KSMEngine.COURTS.forEach(c=>{
    const div=rebased.state.courtState[c]?.division;
    if(div&&!changed.includes(div))return;
    const target=div&&Array.isArray(rebased.state.allMatches?.[div])?div:localState.courtState?.[c]?.division;
    if(!target||!Array.isArray(rebased.state.allMatches?.[target]))return;
    rebased.state.courtState[c]={division:target,index:KSMEngine.keepOpenMatch(rebased.state,target,c,nextReadyIndexInState(rebased.state,target,c),courtMatchesIn(c,localState,serverState))};
    rebased.state.courtActiveDivision[c]=target;
  });
  writeCloudDiagnosticsState({stage:conflicting.length?'Structural edit re-applied over a conflict':'Structural edit replayed',structuralReplay:changed});
  return changed; // F32: the replayed divisions (truthy), for the registration merge
}
export function rebaseLocalPayloadOnRecord(localPayload?,serverRecord?,originalBaseRevision?,basePayload=null){
  localPayload=ksmTeamDivisionPayload(localPayload);basePayload=ksmTeamDivisionPayload(basePayload);
  serverRecord={...serverRecord,payload:ksmTeamDivisionPayload(serverRecord.payload)};
  // #15: a name corrected after the draw is corrected on every copy first, so all three name each player the same.
  const names=KSMEngine.rebaseNameCorrections(serverRecord.payload?.state||{},localPayload?.state||{},basePayload?.state);
  if(names){
    serverRecord={...serverRecord,payload:{...serverRecord.payload,state:names.server}};localPayload={...localPayload,state:names.local};
    if(basePayload)basePayload={...basePayload,state:names.base};
  }
  const court=pinnedCourt()||normalizeCourt(cloudSession.court||selectCurrentCourt(getState()));
  const localState=localPayload?.state||{};
  // F36: this tab's actions on the other court too (a closed tab's work it took over, or a director scoring both courts).
  const otherCourts=((ksmOtherRebaseCourts(localPayload,serverRecord,originalBaseRevision,court)) as any[]);
  const courts=[court,...otherCourts].map(c=>({court:c,actions:pendingLocalCourtActionsForRebase(localPayload,serverRecord,originalBaseRevision,c),undoLog:pendingLocalUndoLogForRebase(localPayload,serverRecord,originalBaseRevision,c)}));
  serverRecord={...serverRecord,payload:ksmWithTakeOvers(serverRecord.payload,courts,localState,basePayload?.state)};
  const rebased=cloneJson(serverRecord.payload),serverState=serverRecord.payload?.state;
  rebased.state=rebased.state||{};
  // #305: the replay starts over on the server copy without the actions whose match other players got to, until every score left
  // has its players: a refused result can take the later rounds with it.
  const pending=ksmPendingScores(courts,localState,serverState,basePayload?.state),refused=ksmRefusedByServer(pending,serverState,basePayload?.state);
  const isEdit=b=>ksmEditedHere(b,basePayload?.state);
  let carried,redrawn:RedrawnScore[],lineups:{court:string,ids:string[],why:string[],left:Map<string,any>,out:TakenOut[]}[],dropped:Set<string>;
  for(let first=true;;first=false){
    if(!first)rebased.state=cloneJson(serverState||{});
    redrawn=[];dropped=new Set();
    ksmCarryGrandChampionDraws(rebased.state,localState,basePayload?.state);
    carried=ksmCarryFilledPlaces(rebased.state,localState);
    ksmBringAgedScores(rebased.state,localState,basePayload?.state,pending,refused);
    lineups=courts.map(({court:c,actions,undoLog})=>({court:c,...replayPendingCourtHistory(actions,undoLog,localState,rebased.state,serverState,c,redrawn,refused,dropped)}));
    if(ksmReplayLacks(rebased.state,pending,refused))continue;
    let stray=ksmStrayScores(rebased.state,serverState,localState,pending,refused);
    if(!stray.length)stray=ksmUpsets(rebased.state,serverState,localState,basePayload?.state,pending,refused,lineups.flatMap(l=>l.out));
    if(!stray.length)stray=ksmSettleTiebreaks(rebased.state,serverState,localState,basePayload?.state,pending.filter(b=>b.live&&!refused.has(ksmScoreKey(b))),isEdit);
    // A corrected result (here or on another device) settles what follows from it, unless that has started.
    // (On the final points: a match both devices scored has them from its result only now.)
    if(!stray.length&&(ksmCorrectedDivisions(rebased.state).length||pending.some(isEdit)))repairCompletedMatchResults(rebased.state,'concurrent rebase');
    if(!stray.length){const at=ksmSettleEdits(rebased.state,serverState,basePayload?.state,pending.filter(isEdit),b=>refused.has(ksmScoreKey(b as any)),b=>pending.find(x=>x.div===b.div&&x.id===b.id));if(at)stray=[at]}
    if(!stray.length)break;
    stray.forEach(b=>refused.set(ksmScoreKey(b),b));
  }
  ksmSettleBrackets(rebased.state,serverState,pending,refused,[...new Set([...ksmCorrectedDivisions(rebased.state),...pending.filter(isEdit).map(b=>b.div)])]);
  ksmSettleCarriedPlaces(rebased.state,carried);
  ksmKeepDecidedPlaces(rebased.state,localState);
  sanitizeLoadedTournamentState(rebased.state,'concurrent rebase');
  normalizeAllIndividualPoolTiebreakOrder(rebased.state,'concurrent rebase');
  repairCompletedMatchResults(rebased.state,'concurrent rebase');
  // Court navigation is owner-scoped runtime state, not a tournament-wide view.
  // Preserve only this device's pinned court while retaining the other court from
  // the newest server record. Recompute the index against the rebased match list.
  preserveOwnedCourtRuntimeState(rebased.state,localState,court,basePayload?.state);
  rebased.state.courtActionHistory=rebased.state.courtActionHistory||KSMEngine.byCourt(()=>[]);
  rebased.state.courtRedoHistory=rebased.state.courtRedoHistory||KSMEngine.byCourt(()=>[]);
  mergeCourtHistoryStacks(rebased.state,localState,court);
  otherCourts.forEach(c=>{rebased.state.courtActionHistory[c]=rebased.state.courtActionHistory[c]||[];rebased.state.courtRedoHistory[c]=rebased.state.courtRedoHistory[c]||[];mergeCourtHistoryStacks(rebased.state,localState,c,true)});
  ksmForgetMovedPlayers(rebased.state,localState);
  ksmForgetEmptiedScores(rebased.state,pending,refused,isEdit);
  ksmForgetRefusedTakeOvers(rebased.state,courts,localState,refused,serverRecord.payload?.state);
  lineups.forEach(({court:c,left})=>{if(left.size)for(const key of ['courtActionHistory','courtRedoHistory','courtUndoLog'])if(rebased.state[key]?.[c])
    rebased.state[key][c]=rebased.state[key][c].map(e=>{const lineup=left.get(key!=='courtUndoLog'?historyEntryIdentity(e):e.kind==='REDO'?e.target:undoLogEntryIdentity(e));return lineup?{...e,lineup}:e})});
  // #216 review: a dropped Lineup leaves the Undo/Redo stacks (a local Undo/Redo must not write its names, and a retry must not replay it).
  lineups.forEach(({court:c,ids})=>{if(!ids.length)return;const drop=new Set(ids),keep=e=>!drop.has(historyEntryIdentity(e));
    for(const key of ['courtActionHistory','courtRedoHistory'])if(rebased.state[key]?.[c])rebased.state[key][c]=rebased.state[key][c].filter(keep)});
  {const renames=rebaseDivisionRenamesForMerge(rebased,localPayload,basePayload,serverRecord.payload);
    const replayed=!renames.blocked.length&&(replayStructuralEdit(rebased,renames.local,renames.base,renames.server) as any),conflicts=mergeLocalEditsThreeWay(rebased,renames.local,renames.base,replayed);
    // A division this device's own copy replaced has its scores with it.
    if(Array.isArray(replayed))refused.forEach((b,key)=>{if(replayed.includes(b.div))refused.delete(key)});
    ksmForgetRefusedScores(rebased.state,refused,localState);
    const lost=[...(names?.refused||[]).map(c=>`${c.from}${c.field==='dojo'?"'s dojo":''} was not changed to ${c.to||'(none)'}: another device changed Registration first.`),...ksmSettleRedrawnScores(rebased.state,redrawn,replayed),...ksmRefusedScoreTexts(refused),
      ...[...dropped].map(id=>`${ksmDivisionName(id)}: the players changed on another device, so this court's score for the old players was not saved.`),...new Set(lineups.flatMap(l=>l.why))];
    const stayed=ksmMergeMatchCourts(rebased,renames.local,renames.base,renames.server,replayed,court,conflicts);ksmKeepStartedGrandChampions(rebased.state,localState,serverRecord.payload?.state);
    lost.push(...ksmLostEditTexts(rebased.state,localState,basePayload?.state,(div,id)=>refused.has(ksmScoreKey({div,id}))));
    lost.push(...ksmLostReopenTexts(rebased.state,serverRecord.payload?.state,localState,basePayload?.state,refused));
    // #119: switched off on one device while another put matches on it: it stays on, or no screen would show them.
    if(rebased.setup&&rebased.setup.centerCourt!=='Enabled'&&KSMEngine.courtStillUsedBy(rebased.state,KSMEngine.CENTER_COURT)){rebased.setup.centerCourt='Enabled';lost.push(`${KSMEngine.courtName(KSMEngine.CENTER_COURT,rebased.setup)} stays on: there are still matches on it.`)}
    noteMergeConflicts(conflicts,stayed,ksmTakeRefusedMoves(rebased.state),lost);
    noteDivisionRenamesRefused(renames.refused);noteStructuralEditBlockedByRename(renames.blocked);dropOrphanedDivisionStructure(rebased,serverRecord.payload);}
  rebased.savedAt=new Date().toISOString();
  return rebased;
}
// Replaceable by tests (golden *_SAVES_INIT_JS wrap it through window): see app/modules/replaceable.js.
function noteLocalMutationImpl(){setKsmLocalMutationVersion(ksmLocalMutationVersion+1);ksmPendingMutationRevisions().push([ksmLocalMutationVersion,Number(cloudSession?.revision||0)]);ksmLocalTvChange()}
export const noteLocalMutation=replaceable('noteLocalMutation',noteLocalMutationImpl);
