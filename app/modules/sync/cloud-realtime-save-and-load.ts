import {selectAllMatches,selectChampionshipNodes,selectCourtActiveDivision,selectCourtState,selectCurrentByDivision,selectCurrentCourt,selectCurrentDivision,selectDivisions,selectMatches,selectPublicCourt,selectSingleElimComps,selectSingleElimNodes} from '../selectors.ts';
import {ksmShownMatchInUse} from '../court/move-units.ts';
import {ksmMovesAfterLoad} from '../court/moved-notice.ts';
import {getState,holdNotifications} from '../../store/index.ts';
import {ksmLoadTournamentState,state} from '../app-state.ts';
import {ksmEmptyScore,ksmSetCurrentCourt,ksmSetPublicCourt,ksmSetScore,ksmShowDivision,ksmShowMatch} from '../device-actions.ts';
import {cloudSocketUrl,connectCloudSocket,ksmCacheTournament,ksmReadHeaders,ksmRequireTournamentFiles,ksmUsesAccountAuth,loadTournamentFromCloud,setSessionRole} from '../auth/auth0-access.ts';
import {renderAll} from '../court/court-context-and-pool-editing.ts';
import {applyCourtState,findNextForCourt,individualMatchReady,isCourtScorekeeper,ksmKeepOpenMatch,ksmPointerMatch,ksmScreenMatch} from '../court/court-match-order.ts';
import {ensureCourtHistory,updateUndoButton} from '../court/court-scoring-and-history.ts';
import {syncIndividualSingleElim} from '../court/split-court-templates.ts';
import {syncChampionshipTemplate} from '../engine/engine-championship.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {eligibleIndividuals} from '../engine/engine-pools.ts';
import {repairCompletedMatchResults} from '../engine/engine-result-integrity.ts';
import {ksmDrawWith,ksmSetDraw} from '../engine/structure-store.ts';
import {ksmAddDaihyosenForTeamAwards,normalizeAllIndividualPoolTiebreakOrder} from '../engine/engine-standings-and-tiebreaks.ts';
import {esc} from '../html-text.ts';
import {noteLocalMutation} from './sync-state-and-rebase.ts';
import {scheduleAutoSave} from './cloud-session-and-autosave.ts';
import {ksmLinkParams,ksmLinkUrl,ksmReplaceUrl} from '../links/path-urls.ts';
import {ksmHtmlText} from '../react-bridges/registration.ts';
import {ksmCloseCloudModal,ksmOpenCloudModal,ksmOpenDiagnostics,ksmOpenFileLoadModal,ksmRenderPresence} from '../react-bridges/shell.ts';
import {ksmSyncGrandChampions} from '../registration/grand-champion.ts';
import {ksmNoteTeamsReassigned} from '../registration/team-divisions.ts';
import {tvAssignedCourt} from '../results/live-scores.ts';
import {renderTvDisplay} from '../results/tv-display.ts';
import {KSM_V316_STAFF_SESSION,canCloudWrite,installRoleBanner,isReadOnlySession,performCloudSave,promptNewStaffPassword,spectatorLink,v316StaffPassword} from '../session/staff-session-and-library.ts';
import {ksmStartupHasCache,ksmStartupLoadFailed,ksmTournamentEpoch} from '../session/tournament-switcher.ts';
import {analyzeCourtActionHistory,analyzeTournamentSnapshot,formatDiagnosticTime,formatSnapshotBytes,payloadByteSize,readCloudDiagnosticsState,writeCloudDiagnosticsState} from './cloud-diagnostics.ts';
import {applySetupSnapshot,autoSaveTournament,clearOutbox,cloudSession,ksmSessionRole,ksmSetting,ksmStoreAutosave,markLocalSave,persistCloudSession,preserveRecovery,readOutbox,renderPersistentSaveStatus,setConnectionStatus,tournamentPayload,updateSaveStatus,writeOutbox} from './cloud-session-and-autosave.ts';
import {KSM_CLOUD_BASE,KSM_SAVE_KEY,applyDeferredSyncRecord,clearLocalCourtDivisions,cloudBaseFor,courtPointerUnmoved,deferRemoteRecord,ksmKnownRestoredRevision,localChangesPending,localCourtDivision,normalizeCourt,pinCourtLocally,pinnedCourt,rebaseLocalPayloadOnRecord,rememberCloudBase,rememberLocalCourtDivision,restorePinnedCourt,setLocalCourtDivision,sanitizeLoadedTournamentState} from './sync-state-and-rebase.ts';
import {ksmHoldCloudForLocalTv,ksmPostToLocalTv,ksmTvShowsLocalCopy} from './local-tv.ts';
import {KSM_REPLACE_BACKUP_PREFIX,KSM_TAB_ID,ksmDropOutboxesFor,ksmMarkOutboxMerged,ksmOutboxKey,ksmRetagHistory,ksmSendAdoptedOutbox,ksmTakeOrphanNow,ksmWriterId} from './two-tabs.ts';
import {ksmClearRestoreMark,ksmDropQueuedWorkBeforeRestore,ksmDropWorkBeforeRestore,ksmRestoredSince,ksmSetRestoreMark,setKsmRestorePoint} from './undo-regenerate.ts';
import * as KSMEngine from '../../engine/index.ts';
// Live sync, cloud saves, the offline outbox replay and tournament files (step 3d of #136, from
// app/js/21-cloud-realtime-save-and-load.js; the save state lets of 18- are declared here, where they are written).
// Its load-time side effects are initCloudRealtime(), run from app/js/21-. connectCloudSocket() and
// loadTournamentFileAsNew() are the account-aware ones of app/modules/auth/auth0-access.js; ksmAccountConnect() and
// ksmAccountFileAsNew() below are the plain ones they call (54-auth0-access.js replaced them at load until step 3d).
export let ksmSaveTimer=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmSaveTimer(value?){ksmSaveTimer=value}
export let ksmCloudTimer=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmCloudTimer(value?){ksmCloudTimer=value}
export let ksmCloudSocket=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmCloudSocket(value?){ksmCloudSocket=value}
export let ksmCloudReconnectTimer=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmCloudReconnectTimer(value?){ksmCloudReconnectTimer=value}
let ksmTvInitialSyncTimer=null;
let ksmTvVerificationTimer=null;
let ksmTvRefreshInFlight=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmTvRefreshInFlight(value?){ksmTvRefreshInFlight=value}
let ksmTvLastVerifiedAt=0;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmTvLastVerifiedAt(value?){ksmTvLastVerifiedAt=value}
export let ksmApplyingRemoteSnapshot=false;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmApplyingRemoteSnapshot(value?){ksmApplyingRemoteSnapshot=value}
export let ksmCloudSaveInFlight=false;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmCloudSaveInFlight(value?){ksmCloudSaveInFlight=value}
export let ksmCloudSavePending=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmCloudSavePending(value?){ksmCloudSavePending=value}
export let ksmLastSuccessfulSaveAt=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmLastSuccessfulSaveAt(value?){ksmLastSuccessfulSaveAt=value}
export let ksmSaveStatusMode='idle';
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmSaveStatusMode(value?){ksmSaveStatusMode=value}
export let ksmLocalMutationVersion=0;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmLocalMutationVersion(value?){ksmLocalMutationVersion=value}
export let ksmConfirmedMutationVersion=0;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmConfirmedMutationVersion(value?){ksmConfirmedMutationVersion=value}
export const ksmTvRealtimeDiagnostics={status:'Not connected',messages:0,ignored:0,lastMessageAt:null,lastReceivedRevision:0,lastAppliedRevision:0,lastVerifiedRevision:0,lastVerifiedAt:null,refreshes:0,lastReason:'Waiting'};
export function isTvSession(){return document.body.classList.contains('ksm-tv')||ksmLinkParams().get('view')==='tv'}
function preserveLocalDivisionForRemoteSync(){
  // v3.17.17 intentionally made the scorekeeper-selected division local so a
  // remote court could not switch it back. That rule must NOT apply to a
  // read-only TV/spectator client: its job is to follow the authoritative
  // courtState/courtActiveDivision published by the scorekeeper.
  return canCloudWrite()&&!isTvSession();
}
function formatTvDiagTime(value?){return value?new Date(value).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—'}
export function renderTvRealtimeDiagnostics(){
  const el=document.getElementById('tvRealtimeDiagnostics');
  if(!el||!document.body.classList.contains('ksm-tv'))return;
  const d=ksmTvRealtimeDiagnostics;
  el.innerHTML=`<strong>TV Realtime Diagnostics</strong><div class="tvdiag-grid"><span class="tvdiag-label">Status</span><span>${esc(d.status)}</span><span class="tvdiag-label">Messages</span><span>${d.messages}</span><span class="tvdiag-label">Last message</span><span>${esc(formatTvDiagTime(d.lastMessageAt))}</span><span class="tvdiag-label">Received revision</span><span>${d.lastReceivedRevision||'—'}</span><span class="tvdiag-label">Applied revision</span><span>${d.lastAppliedRevision||'—'}</span><span class="tvdiag-label">Verified revision</span><span>${d.lastVerifiedRevision||'—'}</span><span class="tvdiag-label">Last verified</span><span>${esc(formatTvDiagTime(d.lastVerifiedAt))}</span><span class="tvdiag-label">Full refreshes</span><span>${d.refreshes}</span><span class="tvdiag-label">Ignored</span><span>${d.ignored}</span><span class="tvdiag-label">Last action</span><span>${esc(d.lastReason)}</span></div><button type="button" onclick="reconnectTvRealtime()">Reconnect Realtime</button>`;
}
export function updateTvRealtimeDiagnostics(patch?){Object.assign(ksmTvRealtimeDiagnostics,patch);renderTvRealtimeDiagnostics()}
export function clearTvSyncTimers(){clearTimeout(ksmTvInitialSyncTimer);ksmTvInitialSyncTimer=null;clearInterval(ksmTvVerificationTimer);ksmTvVerificationTimer=null}
function scheduleTvVerification(){
  if(!isTvSession())return;
  clearInterval(ksmTvVerificationTimer);
  ksmTvVerificationTimer=setInterval(()=>refreshTvFromCloud('Periodic verification',false),15000);
}
// Issue #26: how the cloud code tells the app that a tournament was deleted (the answer is in
// 44-react-shell.js: ksmTournamentGone()). Events, so the save and load code does not depend on
// the Library and the dialogs.
export function ksmAnnounceTournamentGone(id?,fromLoad?){window.dispatchEvent(new CustomEvent('ksm:tournament-gone',{detail:{id,fromLoad:!!fromLoad}}))}
export function ksmAnnounceSocketEnd(id?,reason?){window.dispatchEvent(new CustomEvent('ksm:tournament-socket-end',{detail:{id,reason}}))}
export function ksmGoneError(){return Object.assign(new Error('Tournament deleted'),{code:'tournament-deleted'})}
export async function refreshTvFromCloud(reason='TV full refresh',forceApply=true){
  if(!isTvSession()||!cloudSession.tournamentId||location.protocol==='file:'||!navigator.onLine)return false;
  if(ksmTvRefreshInFlight)return ksmTvRefreshInFlight;
  updateTvRealtimeDiagnostics({status:'Verifying',lastReason:reason});
  const refreshEpoch=ksmTournamentEpoch;
  ksmTvRefreshInFlight=(async()=>{
    try{
      const response=await fetch(`/api/tournaments/${encodeURIComponent(cloudSession.tournamentId)}?tvRefresh=${Date.now()}`,{cache:'no-store',headers:{'cache-control':'no-cache', ...ksmReadHeaders()}});
      if(refreshEpoch!==ksmTournamentEpoch)return false;
      if(response.status===410){ksmAnnounceTournamentGone(cloudSession.tournamentId);throw ksmGoneError()}
      if(!response.ok)throw new Error(`Refresh failed (${response.status})`);
      const record=await response.json();
      const applied=applyRemoteCloudRecord(record,false,forceApply);
      ksmTvLastVerifiedAt=Date.now();
      updateTvRealtimeDiagnostics({status:'Connected',lastVerifiedRevision:Number(record.revision||0),lastVerifiedAt:ksmTvLastVerifiedAt,refreshes:ksmTvRealtimeDiagnostics.refreshes+1,lastReason:applied?`${reason}: applied ${record.revision}`:`${reason}: verified ${record.revision}`});
      return true;
    }catch(err){
      console.warn('[TV Realtime] Full refresh failed',err);
      updateTvRealtimeDiagnostics({status:navigator.onLine?'Refresh failed':'Offline',lastReason:`${reason}: ${err?.message||err}`});
      return false;
    }finally{if(refreshEpoch===ksmTournamentEpoch)ksmTvRefreshInFlight=null}
  })();
  return ksmTvRefreshInFlight;
}
export function beginTvInitialSync(){
  if(!isTvSession())return;
  clearTimeout(ksmTvInitialSyncTimer);
  refreshTvFromCloud('Connection handshake');
  ksmTvInitialSyncTimer=setTimeout(()=>{
    const current=Number(cloudSession.revision||0),verified=Number(ksmTvRealtimeDiagnostics.lastVerifiedRevision||0);
    if(!verified||verified<current)refreshTvFromCloud('Initial sync fallback');
  },3000);
  scheduleTvVerification();
}
export function reconnectTvRealtime(){updateTvRealtimeDiagnostics({status:'Reconnecting',lastReason:'Manual reconnect requested'});disconnectCloudSocket();connectCloudSocket()}
// Ephemeral live events: never enter tournament state, the outbox or the save queue.
export function ksmTieFlashConnected(){return ksmSessionRole==='staff'&&ksmCloudSocket?.readyState===WebSocket.OPEN}
export function ksmTieFlashConnectionChanged(){window.dispatchEvent(new Event('ksm:tie-flash-connection'))}
// Names this tab as one reporter of a court's clock; kept across reloads so a reload replaces its own earlier report.
// (crypto.randomUUID needs a secure context; a tablet on a plain-http LAN address does not have it, and a top-level
// throw here would stop the rest of this script from running.)
export function ksmClockId(){try{return crypto.randomUUID()}catch(_){return Math.random().toString(36).slice(2)+Date.now().toString(36)}}
let ksmClockSource;
export function ksmSendCourtClock(court?,state?){
  if(!ksmTieFlashConnected()||!KSMEngine.isCourt(court)||!['running','stopped','off'].includes(state))return;
  try{ksmCloudSocket.send(JSON.stringify({type:'clock',court,source:ksmClockSource,state}))}catch(_){ksmTieFlashConnectionChanged()}
}
export function ksmSendTieFlash(){
  const input=window.ksmCourtScoreboardInput,header=window.ksmCourtHeaderInput;
  if(!ksmTieFlashConnected()||!input?.match||!header||input.score.W.length!==input.score.R.length)return;
  const court=header.court,kind=header.requiresWinner?'encho':'hikiwake';
  if(!KSMEngine.isCourt(court))return;
  try{ksmCloudSocket.send(JSON.stringify({type:'flash',court,kind,id:crypto.randomUUID()}))}catch(_){ksmTieFlashConnectionChanged()}
}
export function disconnectCloudSocket(){clearTimeout(ksmCloudReconnectTimer);ksmCloudReconnectTimer=null;clearTvSyncTimers();if(ksmCloudSocket){const socket=ksmCloudSocket;ksmCloudSocket=null;ksmTieFlashConnectionChanged();try{socket.close(1000,'Reconnect')}catch(_){}}}
export function scheduleCloudReconnect(){clearTimeout(ksmCloudReconnectTimer);if(!cloudSession.tournamentId||location.protocol==='file:')return;ksmCloudReconnectTimer=setTimeout(()=>connectCloudSocket(),2000)}
export function ksmAccountConnect(){
  if((document.body.classList.contains('ksm-home')&&!ksmLinkParams().get('tournament')&&!ksmLinkParams().get('spectator'))||ksmStartupLoadFailed)return;
  if(!cloudSession.tournamentId||location.protocol==='file:'||!location.host)return;
  if(ksmCloudSocket&&(ksmCloudSocket.readyState===WebSocket.OPEN||ksmCloudSocket.readyState===WebSocket.CONNECTING))return;
  clearTimeout(ksmCloudReconnectTimer);setConnectionStatus('Sync connecting…','connecting');
  const socket=new WebSocket(cloudSocketUrl(cloudSession.tournamentId));setKsmCloudSocket(socket);
  socket.addEventListener('open',()=>{if(socket!==ksmCloudSocket)return;console.info('[TV Realtime] Connected');updateTvRealtimeDiagnostics({status:'Connected',lastReason:'Socket opened'});setConnectionStatus('Live sync','online');try{socket.send('ping')}catch(_){}flushCloudOutbox();beginTvInitialSync()});
  socket.addEventListener('message',event=>{if(socket!==ksmCloudSocket)return;try{
    const message=JSON.parse(event.data);const revision=Number(message.record?.revision||0),current=Number(cloudSession.revision||0);
    console.info('[TV Realtime] Message',message.type,revision||'');
    updateTvRealtimeDiagnostics({messages:ksmTvRealtimeDiagnostics.messages+1,lastMessageAt:Date.now(),lastReceivedRevision:revision||ksmTvRealtimeDiagnostics.lastReceivedRevision,lastReason:`Received ${message.type||'message'}`});
    if((message.type==='snapshot'||message.type==='connected')&&message.record){
      if(isTvSession()&&revision>current+1){updateTvRealtimeDiagnostics({lastReason:`Revision gap ${current} → ${revision}; requesting full refresh`});refreshTvFromCloud('Revision gap recovery')}
      else applyRemoteCloudRecord(message.record,false,isTvSession()&&message.type==='connected');
    }
    if(message.type==='flash')window.dispatchEvent(new CustomEvent('ksm:tie-flash',{detail:message}));
    if(message.type==='clock')window.dispatchEvent(new CustomEvent('ksm:court-clock',{detail:message}));
    if(message.presence)renderCloudPresence(message.presence);if(message.type==='presence')renderCloudPresence(message.clients||[]);
    if(message.type==='credential-rotated'&&message.role===ksmSessionRole){setConnectionStatus('Access key changed','offline');disconnectCloudSocket()}
  }catch(err){console.warn('Cloud sync message failed',err);updateTvRealtimeDiagnostics({lastReason:`Message error: ${err?.message||err}`})}});
  socket.addEventListener('close',()=>{if(socket!==ksmCloudSocket)return;console.info('[TV Realtime] Disconnected');setKsmCloudSocket(null);clearTvSyncTimers();updateTvRealtimeDiagnostics({status:navigator.onLine?'Reconnecting':'Offline',lastReason:'Socket closed'});setConnectionStatus(navigator.onLine?'Sync reconnecting…':'Offline • local saved',navigator.onLine?'connecting':'offline');scheduleCloudReconnect()});
  // Issue #26: a deleted tournament closes every live connection ('Tournament deleted') after a
  // 'deleted' message; a device that reconnects later is refused (410) and ends the same way.
  {const tournamentId=cloudSession.tournamentId;
  socket.addEventListener('message',event=>{try{if(JSON.parse(event.data).type==='deleted')ksmAnnounceTournamentGone(tournamentId)}catch(_){}});
  socket.addEventListener('close',event=>{if(event.reason!=='Reconnect')ksmAnnounceSocketEnd(tournamentId,event.reason)})}
  for(const event of ['open','close','error'])socket.addEventListener(event,ksmTieFlashConnectionChanged);
  socket.addEventListener('error',()=>{if(socket===ksmCloudSocket){console.warn('[TV Realtime] Socket error');updateTvRealtimeDiagnostics({status:'Interrupted',lastReason:'Socket error'});setConnectionStatus('Sync interrupted','offline')}});
}
export function renderCloudPresence(clients=[]){cloudSession.presence=clients;ksmRenderPresence(clients);}
export let ksmDeferredRemoteRecord=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmDeferredRemoteRecord(value?){ksmDeferredRemoteRecord=value}
let ksmLastEditorInputAt=0;
export let ksmDeferredRemoteTimer=null;
function activeEditorHasFocus(){
  const el=document.activeElement;
  return Boolean(el&&el!==document.body&&(el.matches?.('input,textarea,select,[contenteditable="true"]')));
}
function recentEditorActivity(){return Date.now()-ksmLastEditorInputAt<3000}
function applyDeferredRemoteRecord(){
  clearTimeout(ksmDeferredRemoteTimer);
  if(activeEditorHasFocus()||recentEditorActivity()||!ksmDeferredRemoteRecord){
    if(ksmDeferredRemoteRecord)ksmDeferredRemoteTimer=setTimeout(applyDeferredRemoteRecord,3200);
    return;
  }
  const record=ksmDeferredRemoteRecord;ksmDeferredRemoteRecord=null;applyRemoteCloudRecord(record,true);
}
// #261: how many saves of other devices (or tabs) this tab has seen: a newer record from another writer, or a
// save of ours answered by a rebase onto one. A restore refuses when it moved after the director pressed Restore.
export let ksmRemoteChangeCount=0;
export function applyRemoteCloudRecord(record?,allowWhileEditing=false,forceApply=false){
  const tvCourt=isTvSession()?tvAssignedCourt():normalizeCourt(cloudSession.court||selectPublicCourt(getState())||'A');
  const priorTvDivision=selectCourtActiveDivision(getState())?.[tvCourt]||selectCourtState(getState())?.[tvCourt]?.division||null;
  if(!record||record.tournamentId!==cloudSession.tournamentId){updateTvRealtimeDiagnostics({ignored:ksmTvRealtimeDiagnostics.ignored+1,lastReason:'Ignored wrong tournament'});return false}
  if(Number(record.revision||0)>=Number(cloudSession.revision||0))ksmCacheTournament(record);
  const incomingRevision=Number(record.revision||0);
  if(incomingRevision>Number(cloudSession.revision||0)&&!(record.updatedBy?.clientId&&record.updatedBy.clientId===ksmWriterId()))ksmRemoteChangeCount++;
  // #129 part 3: an Undo regenerate this device has not seen. Its unsaved work (made on the regenerated
  // draw) is not kept on top of the restored tournament: it goes to the recovery file. A save already
  // on its way is answered 409 and handled the same way in its catch.
  const restoredHere=ksmRestoredSince(record);
  if(restoredHere&&canCloudWrite()&&!ksmCloudSaveInFlight&&localChangesPending())ksmDropWorkBeforeRestore(record);
  if(!forceApply&&canCloudWrite()&&localChangesPending())return deferRemoteRecord(record,`Revision ${incomingRevision} arrived while local Court ${pinnedCourt()||selectCurrentCourt(getState())||'—'} changes were pending`);
  // #214: a TV that shows a court tab's copy goes back to the cloud's, also at the revision it already has.
  const localShown=ksmTvShowsLocalCopy();
  if(!forceApply&&(localShown?incomingRevision<Number(cloudSession.revision||0):incomingRevision<=Number(cloudSession.revision||0))){updateTvRealtimeDiagnostics({ignored:ksmTvRealtimeDiagnostics.ignored+1,lastReason:`Ignored old revision ${incomingRevision}`});return false}
  if(localShown&&ksmHoldCloudForLocalTv(record)){updateTvRealtimeDiagnostics({lastReason:`Revision ${incomingRevision} waits for the court tab's save`});return false}
  // Staff pages ignore their own echoed save. Spectator/TV pages must apply it even when
  // they share the same browser-level client ID with the Staff tab.
  // F36: the saving tab, not the device: another tab's save (same clientId) is a remote update.
  const isOwnWritableUpdate=canCloudWrite()&&Boolean(record.updatedBy?.clientId&&record.updatedBy.clientId===ksmWriterId());
  if(isOwnWritableUpdate){
    cloudSession.revision=incomingRevision;cloudSession.updatedAt=record.updatedAt;persistCloudSession();rememberCloudBase(record);ksmLastSuccessfulSaveAt=Date.parse(record.updatedAt)||Date.now();ksmSaveStatusMode='saved';clearOutbox();renderPersistentSaveStatus();setConnectionStatus('Live sync','online');updateTvRealtimeDiagnostics({ignored:ksmTvRealtimeDiagnostics.ignored+1,lastReason:`Ignored own Staff echo ${incomingRevision}`});return false
  }
  if(!allowWhileEditing&&ksmSessionRole==='staff'&&(activeEditorHasFocus()||recentEditorActivity())){
    if(!ksmDeferredRemoteRecord||incomingRevision>Number(ksmDeferredRemoteRecord.revision||0))ksmDeferredRemoteRecord=record;
    // A record may arrive after focusout's callback while recent input still blocks it.
    // Always schedule its retry; otherwise no further input means it waits forever.
    clearTimeout(ksmDeferredRemoteTimer);ksmDeferredRemoteTimer=setTimeout(applyDeferredRemoteRecord,3200);
    updateSaveStatus('Live update waiting for editing to finish');updateTvRealtimeDiagnostics({lastReason:`Deferred revision ${incomingRevision} while editing`});return false;
  }
  const outbox=readOutbox();if(outbox&&!outbox.peeked&&Number(outbox.baseRevision||0)<incomingRevision&&!(isReadOnlySession()&&outbox.role==='staff'&&outbox.tournamentId===record.tournamentId)){preserveRecovery(outbox,record);clearOutbox()}
  // After an Undo regenerate the court positions and current matches are the restored copy's, not the
  // division this court device last chose on the regenerated draw (with no local choice left, the
  // division preservation below takes the copy's courtState).
  if(restoredHere){clearLocalCourtDivisions();setKsmRestorePoint(null);ksmClearRestoreMark()}
  ksmApplyingRemoteSnapshot=true;
  try{
    applyTournamentPayload(record.payload,false,{pinnedCourt:pinnedCourt(),preserveLocalDivision:preserveLocalDivisionForRemoteSync(),source:'live sync'});restorePinnedCourt();ksmStoreAutosave(record.payload);cloudSession.revision=Math.max(Number(cloudSession.revision||0),incomingRevision);cloudSession.updatedAt=record.updatedAt;persistCloudSession();rememberCloudBase(record);const by=record.updatedBy?.name||record.updatedBy?.role;updateSaveStatus((by?`Updated by ${by} • `:'Live update • ')+new Date(record.updatedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}));setConnectionStatus('Live sync','online');const nextTvDivision=selectCourtActiveDivision(getState())?.[tvCourt]||selectCourtState(getState())?.[tvCourt]?.division||null;if(isTvSession()){renderTvDisplay();if(priorTvDivision!==nextTvDivision)console.info('[TV Realtime] Active division changed',tvCourt,priorTvDivision,'→',nextTvDivision)}console.info('[TV Realtime] Applied revision',incomingRevision);updateTvRealtimeDiagnostics({lastAppliedRevision:incomingRevision,lastReason:priorTvDivision!==nextTvDivision?`Applied ${incomingRevision}; Court ${tvCourt} division refreshed`:`Applied revision ${incomingRevision}`});return true
  }finally{ksmApplyingRemoteSnapshot=false}
}
function saveTournamentToCloud(){return saveTournamentToCloudWithReason('Manual cloud save',true)}
function queuePendingCloudSave(reason='Autosave',force=false){
  return new Promise(resolve=>{
    if(!ksmCloudSavePending)ksmCloudSavePending={reason,force:Boolean(force),resolvers:[]};
    else{ksmCloudSavePending.reason=reason||ksmCloudSavePending.reason;ksmCloudSavePending.force=ksmCloudSavePending.force||Boolean(force)}
    ksmCloudSavePending.resolvers.push(resolve);
    if(force){ksmSaveStatusMode='syncing';renderPersistentSaveStatus()}
  })
}
async function runPendingCloudSave(){
  const pending=ksmCloudSavePending;if(!pending)return;
  ksmCloudSavePending=null;
  const saved=await saveTournamentToCloudWithReason(pending.reason,pending.force);
  pending.resolvers.forEach(resolve=>resolve(saved));
}
export async function saveTournamentToCloudWithReason(reason='Autosave',force=false){
  if(location.protocol==='file:'||ksmApplyingRemoteSnapshot||isReadOnlySession()||!canCloudWrite())return false;
  if(ksmCloudSaveInFlight||ksmFileReplace)return queuePendingCloudSave(reason,force);
  const payload=tournamentPayload();
  if(!navigator.onLine&&!force){writeOutbox(payload,reason);noteQueuedMutation(payload,ksmLocalMutationVersion);setConnectionStatus('Offline','offline');return false}
  ksmCloudSaveInFlight=true;
  ksmSaveStatusMode=readOutbox()?'syncing':'saving';
  setConnectionStatus('Connected','online');
  renderPersistentSaveStatus();
  const savingMutationVersion=ksmLocalMutationVersion;
  try{
    const savedRecord=await performCloudSave(payload,cloudSession.revision||0);
    ksmConfirmedMutationVersion=Math.max(ksmConfirmedMutationVersion,savingMutationVersion);
    if(savedRecord?.__ksmRebased){
      ksmRemoteChangeCount++;
      let localPayload=savedRecord.payload;
      const newerLocalActions=ksmLocalMutationVersion!==savingMutationVersion;
      if(newerLocalActions){
        localPayload=rebaseLocalPayloadOnRecord(
          tournamentPayload(),
          savedRecord,
          Number(savedRecord.__ksmOriginalBaseRevision||0),
          payload
        );
        writeCloudDiagnosticsState({
          stage:'Rebased cloud result merged with newer local court actions',
          serverRevision:Number(savedRecord.revision||0),
          rebaseAttempt:Number(savedRecord.__ksmRebaseAttempts||0),
          pinnedCourt:pinnedCourt()||''
        });
      }
      ksmApplyingRemoteSnapshot=true;
      try{
        applyTournamentPayload(localPayload,false,{pinnedCourt:pinnedCourt(),preserveLocalDivision:true,source:'concurrent rebase'});
        ksmStoreAutosave(localPayload);
      }finally{ksmApplyingRemoteSnapshot=false}
    }
    return true;
  }catch(err){
    console.warn('Cloud save failed',err);
    if(['slug-taken','invalid-slug'].includes(err?.code))writeCloudDiagnosticsState({errorMessage:String(err?.message||err)});
if(err?.code==='transition-cancelled')return false;if(err?.code==='tournament-deleted')return false;
    // #129 part 3: another device's Undo regenerate wins over this work (handled in 03-, synchronously).
    if(err?.code==='superseded-by-restore'){globalThis.dispatchEvent?.(new CustomEvent('ksm:superseded-by-restore',{detail:{record:err.record,payload}}));return false}
    if(!String(err.message).includes('conflict'))writeOutbox(payload,reason);
    ksmSaveStatusMode=String(err.message).includes('conflict')?'error':'offline';
    setConnectionStatus(String(err.message).includes('conflict')?'Conflict':'Offline',String(err.message).includes('conflict')?'error':'offline');
    renderPersistentSaveStatus();
    scheduleCloudReconnect();
    noteQueuedMutation(payload,savingMutationVersion);
    scheduleQueuedSaveRetry(err);
    return false;
  }finally{
    ksmCloudSaveInFlight=false;
    await runPendingCloudSave();
    if(!localChangesPending())applyDeferredSyncRecord();else ksmPostToLocalTv();
  }
}
// After a link reload the device is read-only and follows the cloud copy, so staff work queued
// before the reload exists only in the outbox, and any successful save clears the outbox. When
// staff logs in again, replay the queued court actions onto the current copy (the same rebase
// as a 409), so every save from then on carries them, not only the flush.
export function mergeQueuedStaffWork(){
  let outbox=readOutbox();
  if(!outbox?.payload||isReadOnlySession()||(outbox.tournamentId&&outbox.tournamentId!==cloudSession.tournamentId))return false;
  if(outbox.peeked&&!(outbox=ksmTakeOrphanNow()))return false;  // F36: a closed tab's work, taken over first
  // #129: work queued before an Undo regenerate that this tab's copy already shows is not merged onto the
  // restored tournament (its save would go out at the current revision, past performCloudSave's 409 check).
  const restoredRevision=ksmKnownRestoredRevision(cloudSession.tournamentId);
  // The copy is kept first; the queue is cleared only once it is (else the work stays queued).
  if(restoredRevision>Number(outbox.baseRevision||0)){if(ksmDropQueuedWorkBeforeRestore(outbox,restoredRevision)){ksmMarkOutboxMerged();clearOutbox()}return false}
  const merged=rebaseLocalPayloadOnRecord(outbox.payload,{payload:tournamentPayload(),revision:cloudSession.revision},Number(outbox.baseRevision||0),outbox.basePayload||null);
  // #129 part 3: queued regenerate work keeps its restore-point mark in this tab (its next save sends it).
  if(outbox.restorePoint==='regenerate')ksmSetRestoreMark(cloudSession.tournamentId,String(outbox.restorePointId||''),outbox.restorePointRevision);
  ksmApplyingRemoteSnapshot=true;
  try{applyTournamentPayload(merged,false,{pinnedCourt:pinnedCourt(),preserveLocalDivision:true,source:'queued work merge'});ksmStoreAutosave(merged)}finally{ksmApplyingRemoteSnapshot=false}
  ksmMarkOutboxMerged();
  return true;
}
export async function flushCloudOutbox(){const outbox=readOutbox();if(!outbox||ksmCloudSaveInFlight||ksmFileReplace||isReadOnlySession()||!navigator.onLine)return false;if(outbox.peeked)return false;if(outbox.adoptedFrom!=null)return ksmSendAdoptedOutbox();if(outbox.tournamentId&&outbox.tournamentId!==cloudSession.tournamentId){writeCloudDiagnosticsState({stage:'Outbox blocked',errorMessage:'Queued snapshot belongs to a different tournament',queuedTournamentId:outbox.tournamentId||'',activeTournamentId:cloudSession.tournamentId||''});return false}ksmCloudSaveInFlight=true;ksmSaveStatusMode='syncing';writeCloudDiagnosticsState({stage:'Retrying queued snapshot',lastAttemptAt:new Date().toISOString(),baseRevision:outbox.baseRevision||0,snapshotBytes:payloadByteSize(outbox.payload),retryCount:(readCloudDiagnosticsState().retryCount||0)+1});renderPersistentSaveStatus();const mutationVersion=ksmLocalMutationVersion;try{const record=await performCloudSave(outbox.payload,outbox.baseRevision,0,outbox.baseRevision,outbox.basePayload||cloudBaseFor(outbox.baseRevision),{adopted:Boolean(outbox.adopted),restoreMark:outbox.restorePoint==='regenerate'?{restorePoint:'regenerate',restorePointId:String(outbox.restorePointId||'')}:null});
  // After a reload the screen shows the older cloud copy and our own echo is ignored: show what
  // was just saved, replaying court actions taken while the flush was in flight (as a rebase does).
  // Also replay actions taken before the flush started (after a reload, staff can score before
  // the socket opens and triggers the flush): any unconfirmed local change, not only newer ones.
  if(record?.payload){const localPayload=ksmLocalMutationVersion===mutationVersion&&ksmLocalMutationVersion<=ksmConfirmedMutationVersion?record.payload:rebaseLocalPayloadOnRecord(tournamentPayload(),record,Number(outbox.baseRevision||0),outbox.payload);ksmApplyingRemoteSnapshot=true;try{applyTournamentPayload(localPayload,false,{pinnedCourt:pinnedCourt(),preserveLocalDivision:true,source:'outbox flush'});ksmStoreAutosave(localPayload)}finally{ksmApplyingRemoteSnapshot=false}}
confirmQueuedMutation();
  return true}catch(err){console.warn('Queued cloud save failed',err);if(err?.code==='transition-cancelled')return false;if(err?.code==='tournament-deleted')return false;if(err?.code==='superseded-by-restore'){globalThis.dispatchEvent?.(new CustomEvent('ksm:superseded-by-restore',{detail:{record:err.record,payload:outbox.payload}}));return false}writeCloudDiagnosticsState({stage:'Queued save failed',errorMessage:String(err?.message||err),lastFailureAt:new Date().toISOString()});ksmSaveStatusMode='error';renderPersistentSaveStatus();scheduleQueuedSaveRetry(err);return false}finally{ksmCloudSaveInFlight=false;await runPendingCloudSave()}}
// F35: a save that fails while the live connection stays open (a 5xx, a dropped request, one
// that never answers) is queued in the outbox, but only the socket opening, the browser's
// `online` event or the next edit sent the queue: with none of them the device stayed
// "unsaved" indefinitely. Retry the queue with backoff, and give up on a save that has not
// answered after KSM_CLOUD_SAVE_TIMEOUT_MS (test audit N1), so it is queued and retried too.
const KSM_CLOUD_SAVE_TIMEOUT_MS=20000;
const KSM_QUEUED_SAVE_RETRY_MS=[2000,5000,10000,30000];
export let ksmOutboxMutationVersion=0,ksmQueuedSaveRetryTimer=null,ksmQueuedSaveRetryAttempt=0;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmOutboxMutationVersion(value?){ksmOutboxMutationVersion=value}
export function setKsmQueuedSaveRetryTimer(value?){ksmQueuedSaveRetryTimer=value}
export function setKsmQueuedSaveRetryAttempt(value?){ksmQueuedSaveRetryAttempt=value}
// The local changes a queued snapshot carries (the outbox lives in localStorage, the change
// counter only in this page): confirmed when the queue is sent, else the device would stay
// "unsaved" until its next edit. Only when the queued snapshot is this payload (a logged-out
// device keeps an older staff snapshot instead; see ksmKeepStaffOutbox()).
export function noteQueuedMutation(payload?,version?){if(readOutbox()?.payload?.savedAt===payload?.savedAt)ksmOutboxMutationVersion=Math.max(ksmOutboxMutationVersion,version)}
function confirmQueuedMutation(){ksmConfirmedMutationVersion=Math.max(ksmConfirmedMutationVersion,ksmOutboxMutationVersion);ksmOutboxMutationVersion=0;ksmQueuedSaveRetryAttempt=0}
function scheduleQueuedSaveRetry(err?){
  const outbox=readOutbox();
  if(ksmQueuedSaveRetryTimer||!outbox||isReadOnlySession()||(outbox.tournamentId&&outbox.tournamentId!==cloudSession.tournamentId))return;
  // A refused staff session needs Staff Login, not another try.
  if(/authorization required|password required|reload the page/i.test(String(err?.message||'')))return;
  const delay=KSM_QUEUED_SAVE_RETRY_MS[Math.min(ksmQueuedSaveRetryAttempt++,KSM_QUEUED_SAVE_RETRY_MS.length-1)];
  ksmQueuedSaveRetryTimer=setTimeout(async()=>{
    ksmQueuedSaveRetryTimer=null;
    if(!readOutbox()){ksmQueuedSaveRetryAttempt=0;return}
    if(!navigator.onLine)return;  // the online event sends the queue
    if(!await flushCloudOutbox())scheduleQueuedSaveRetry();
  },delay);
}
export function cloudSaveTimeoutSignal(existing?){
  // Only for saves to an existing tournament: a create that timed out and was sent again could
  // create a second tournament.
  if(!existing||typeof AbortController!=='function')return undefined;
  const controller=new AbortController();
  setTimeout(()=>controller.abort(new Error('Cloud save timed out')),KSM_CLOUD_SAVE_TIMEOUT_MS);
  return controller.signal;
}
export async function retryQueuedCloudSave(){if(!readOutbox()){showKsmToast('No queued snapshot to retry',1800);return}showKsmToast('Retrying queued save…',1200);const ok=await flushCloudOutbox();showKsmToast(ok?'✓ Queued save completed':'Queued save still needs attention',2600,!ok);cloudDiagnostics()}
export function scheduleCloudSave(reason='Autosave',delay=1200){if(ksmApplyingRemoteSnapshot||isReadOnlySession())return;clearTimeout(ksmCloudTimer);ksmCloudTimer=setTimeout(()=>{ksmCloudTimer=null;saveTournamentToCloudWithReason(reason)},delay)}
async function promptLoadTournamentFromCloud(){const id=prompt('Enter Tournament ID',cloudSession.tournamentId||'');if(!id)return;try{await loadTournamentFromCloud(id,{spectator:true});updateSaveStatus('Loaded cloud tournament')}catch(err){alert('Unable to load that cloud tournament.');console.error(err);setConnectionStatus('Cloud load failed','offline')}}
export async function copyTournamentId(){if(!cloudSession.tournamentId)await saveTournamentToCloud();if(!cloudSession.tournamentId){alert('A Tournament ID could not be created while offline.');return}await copyTextValue(cloudSession.tournamentId,'Tournament ID copied')}
/** The lines the toast shows, each until its own time (`until`); `button` follows its text. */
let ksmToastLines:{text:string;button?:HTMLElement;isError:boolean;until:number}[]=[],ksmToastTimer:any;
/** At most this many errors at once: the oldest goes. */
const KSM_TOAST_LINES=4;
/**
 * One notice at the bottom of the screen for `duration` ms (0: until the next one). A new one replaces it, but an error that is
 * still showing stays when another error comes: both are read (#313). The same text again only starts its time over.
 */
export function showKsmToast(message?,duration=2000,isError=false,button?:HTMLElement){
  let toast=document.getElementById('ksmToast');
  if(!toast){toast=document.createElement('div');toast.id='ksmToast';toast.className='ksm-toast';toast.dataset.testid='toast';document.body.appendChild(toast)}
  const text=String(message??'');
  const kept=isError?ksmToastLines.filter(x=>x.isError&&x.text!==text&&x.until>Date.now()).slice(1-KSM_TOAST_LINES):[];
  ksmToastLines=[...kept,{text,button,isError:Boolean(isError),until:duration>0?Date.now()+duration:Infinity}];
  ksmFillToast(toast);toast.classList.toggle('error',Boolean(isError));
  requestAnimationFrame(()=>toast.classList.add('show'));ksmExpireToast();
}
/** One notice is the toast's own text; more are a line each. */
function ksmFillToast(toast:HTMLElement){
  const parts=ksmToastLines.map(x=>x.button?[x.text,' ',x.button]:[x.text]);
  toast.replaceChildren(...(parts.length===1?parts[0]!:parts.map(p=>{const line=document.createElement('div');line.append(...p);return line})));
}
/** Takes out the lines whose time is over; the last one stays in the hidden toast, so its text does not vanish before it has faded. */
function ksmExpireToast(){
  clearTimeout(ksmToastTimer);const now=Date.now(),left=ksmToastLines.filter(x=>x.until>now);
  const toast=document.getElementById('ksmToast');
  if(!left.length||!toast){toast?.classList.remove('show');return}
  if(left.length<ksmToastLines.length){ksmToastLines=left;ksmFillToast(toast)}
  const next=Math.min(...left.map(x=>x.until));if(Number.isFinite(next))ksmToastTimer=setTimeout(ksmExpireToast,next-now);
}
export async function copyTextValue(value?,success?,closeAfter=false){try{await navigator.clipboard.writeText(value);showKsmToast('✓ '+success,1200);if(closeAfter)setTimeout(closeCloudModal,850);return true}catch(_){prompt(success.replace(/ copied$/,'')+' (copy it from here):',value);return false}}
function roleLink(role?,court=''){if(!cloudSession.tournamentId)return '';const id=cloudSession.tournamentId;return ksmLinkUrl(court?{screen:'court',id,court:normalizeCourt(court)}:{screen:'tournament',id},[['role',role==='spectator'?'':role],['key',cloudSession.credentials?.[role]]])}
export function tvLink(court?){if(!cloudSession.tournamentId)return '';return ksmLinkUrl({screen:'tv',id:cloudSession.tournamentId,court:normalizeCourt(court)},[['key',cloudSession.credentials?.spectator]])}
function directorLink(){return roleLink('director')}
async function copySpectatorLink(){if(!cloudSession.tournamentId)await saveTournamentToCloud();const link=spectatorLink();if(!link){alert('Create the cloud tournament while online first.');return}await copyTextValue(link,'Spectator link copied')}
async function copyDirectorLink(){const link=directorLink();if(!link||!cloudSession.credentials?.director){alert('This device does not have director access.');return}await copyTextValue(link,'Director link copied')}
// Court access helpers remain available: copyScorekeeperLink('A') copyScorekeeperLink('B')
async function copyScorekeeperLink(court?){const link=roleLink('scorekeeper',court);if(!link||!cloudSession.credentials?.scorekeeper){alert('This device does not have the scorekeeper credential.');return}await copyTextValue(link,`${KSMEngine.courtName(court,getState().tournament.settings)} scorekeeper link copied`)}
async function copyAdminLink(){const link=roleLink('admin');if(!link||!cloudSession.credentials?.admin){alert('This device does not have admin access.');return}await copyTextValue(link,'Admin link copied')}
export function closeCloudModal(){if(ksmFileReplace?.record)return ksmCancelReplace();ksmCloseCloudModal();}
export function cloudDiagnostics(){const outbox=readOutbox(),presence=cloudSession.presence||[],diag=readCloudDiagnosticsState(),currentAnalysis=analyzeTournamentSnapshot(),analysis=diag.snapshotAnalysis||currentAnalysis,historyAnalysis=analyzeCourtActionHistory();const details=[['Connection',navigator.onLine?'Online':'Offline'],['Realtime',ksmCloudSocket?.readyState===1?'Connected':'Not connected'],['Last successful save',ksmLastSuccessfulSaveAt?new Date(ksmLastSuccessfulSaveAt).toLocaleString():'None'],['Pending offline changes',outbox?'1 queued snapshot':'None'],['Tournament ID',cloudSession.tournamentId||'None'],['Role',ksmSessionRole],['Pinned court',pinnedCourt()||'—'],['Displayed court',selectCurrentCourt(getState())||'—'],['Local changes pending',localChangesPending()?'Yes':'No'],['Court',cloudSession.court||selectCurrentCourt(getState())||'—'],['Connected devices',String(presence.length)],['Cloud revision',String(cloudSession.revision||0)],['Last save stage',diag.stage||'No diagnostic attempt recorded'],['Last attempt',formatDiagnosticTime(diag.lastAttemptAt)],['HTTP status',diag.httpStatus==null?'None':String(diag.httpStatus)],['Last error',diag.errorMessage||'None'],['Server response',diag.errorBody||'None'],['Retry count',String(diag.retryCount||0)],['Queued base revision',outbox?String(outbox.baseRevision||0):'None'],['Queued since',outbox?formatDiagnosticTime(outbox.queuedAt):'None'],['Snapshot size',formatSnapshotBytes(outbox?payloadByteSize(outbox.payload):(diag.snapshotBytes||currentAnalysis.totalBytes))]];ksmOpenDiagnostics(details,analysis,historyAnalysis,outbox&&!isReadOnlySession());}
function promptDeviceName(role?,current?){if(role==='spectator')return current||'Spectator';const suggested=current&&current!=='KSM Device'?current:(role==='scorekeeper'?`Court Device`:'Director Device');return prompt('Name this device for live session status',suggested)||suggested}
export function triggerLoadRecoveryFile(){document.getElementById('ksmRecoveryFile')?.click()}
// F7: Load Recovery File always makes a new tournament from the file's snapshot. Ask first when a
// tournament is open (its old "different Tournament ID" confirm ran after the ID was cleared, so
// it never showed), and never load while this device still has work queued for the cloud: the
// file's outbox would replace it and that work would never arrive. Same rule as Load Tournament
// File (0.5).
async function confirmRecoveryFileLoad(pack?){
  const name=pack.latestLocalSnapshot?.setup?.tName||'Unnamed tournament';
  const when=pack.createdAt&&!isNaN(((new Date(pack.createdAt)) as any))?new Date(pack.createdAt).toLocaleString():'unknown date';
  if(cloudSession.tournamentId){
    const open=ksmSetting('tName')||'The open tournament';
    if(!confirm(`Load this recovery file as a new tournament? File: ${name}, saved ${when}. ${open} stays unchanged.`))return false;
  }
  // Only when there is something to save: a save with nothing new would still add a revision.
  const saved=cloudSession.tournamentId&&!isReadOnlySession()&&localChangesPending()?await saveTournamentToCloudWithReason('Before loading a recovery file',true):true;
  if(!saved||readOutbox()){alert('This device has changes that could not be saved to the cloud yet. Connect to the internet (or use Save Now), then load the recovery file again. Nothing was changed.');return false}
  return true;
}
export async function loadRecoveryFile(event?){const file=event.target.files&&event.target.files[0];if(!file)return;try{const pack=JSON.parse(await file.text());if(pack.fileType!=='KSM_RECOVERY'||!pack.latestLocalSnapshot?.state)throw new Error('Invalid recovery file');if(!(await confirmRecoveryFileLoad(pack)))return;const restoredPassword=ksmUsesAccountAuth()?'':promptNewStaffPassword();if(!ksmUsesAccountAuth()&&!restoredPassword)throw new Error('New Staff password required');sessionStorage.setItem(KSM_V316_STAFF_SESSION,restoredPassword);setSessionRole('staff');cloudSession.tournamentId=null;cloudSession.revision=0;if(cloudSession.tournamentId&&pack.tournamentId&&cloudSession.tournamentId!==pack.tournamentId&&!confirm('This recovery file belongs to a different Tournament ID. Load its local snapshot anyway?'))return;applyTournamentPayload(pack.latestLocalSnapshot,false);ksmStoreAutosave(pack.latestLocalSnapshot);if(pack.outbox){ksmRetagHistory(pack.outbox,KSM_TAB_ID);const {adoptedFrom:_,...entry}=pack.outbox;localStorage.setItem(ksmOutboxKey(),JSON.stringify({...entry,writer:KSM_TAB_ID}))};cloudSession.tournamentId=null;cloudSession.revision=0;if(pack.assignedCourt)cloudSession.court=pack.assignedCourt;persistCloudSession();ksmSaveStatusMode='offline';setConnectionStatus(navigator.onLine?'Connected':'Offline',navigator.onLine?'online':'offline');renderPersistentSaveStatus();if(navigator.onLine&&pack.outbox)await flushCloudOutbox();updateSaveStatus('Recovery file loaded')}catch(err){console.error(err);alert('Unable to load this recovery file.')}finally{event.target.value=''}}
export function manualSaveTournament(options:any={}){
  try{
    const payload=tournamentFilePayload();
    const base=(payload.setup?.tName||'KSM_Tournament').replace(/[^a-z0-9]+/gi,'_').replace(/^_+|_+$/g,'') || 'KSM_Tournament';
    const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url; a.download=base+'.ksm';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    updateSaveStatus('Saved file');
  }catch(err){ if(options.throwOnError)throw err;alert('Unable to save tournament file.'); console.error(err); }
}
// Setup's Download Tournament File and the delete dialog's backup (#261). manualSaveTournament() itself has no role check: it also makes the copy before a regenerate.
export function downloadTournamentFile(){ if(ksmRequireTournamentFiles())manualSaveTournament(); }
export function triggerLoadTournament(){ if(ksmRequireTournamentFiles())document.getElementById('ksmLoadFile')?.click(); }
export function loadTournamentFromFile(event?){
  const file=event.target.files && event.target.files[0];
  if(!file) return;
  const reader=new FileReader();
  reader.onload=()=>{
    try{
      const payload=JSON.parse(String(reader.result||''));
      confirmTournamentFileLoad(payload,file.name);
      
    }catch(err){ alert('Unable to load this tournament file.'); console.error(err); }
  };
  reader.readAsText(file);
  event.target.value='';
}
// Roadmap 0.5: Load Tournament File never replaces the open tournament without a confirmation,
// and a file from another tournament never replaces it at all: it is loaded as a new cloud
// tournament instead. The file names its tournament (ID, revision), written by
// Download Tournament File; older files without an ID count as another tournament.
// An invalid file changes nothing.
export function tournamentFilePayload(){return {...tournamentPayload(),tournamentId:cloudSession.tournamentId||null,revision:Number(cloudSession.revision)||0}}
export function tournamentFileProblem(payload?){
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return 'it is not a tournament file';
  if(payload.fileType==='KSM_RECOVERY')return 'it is a recovery file (use Load Recovery File)';
  const s=payload.state;
  if(!s||typeof s!=='object'||Array.isArray(s))return 'it holds no tournament data';
  if(!Array.isArray(s.divisions)||!Array.isArray(s.competitors))return 'its tournament data is incomplete';
  if(payload.setup!=null&&(typeof payload.setup!=='object'||Array.isArray(payload.setup)))return 'its setup data is damaged';
  return '';
}
// The details the confirmation shows: [label, value, test ID] (the React shell draws them,
// app/js/44-react-shell.js).
function tournamentFileDetails(payload?){
  const saved=payload.savedAt&&!isNaN(((new Date(payload.savedAt)) as any))?new Date(payload.savedAt).toLocaleString():'Unknown';
  return [['File',payload.setup?.tName||'Unnamed tournament','file-load-name'],['Saved',saved,'file-load-saved'],['Revision',payload.revision==null?'Unknown':String(payload.revision),'file-load-revision'],['Tournament ID',payload.tournamentId||'None (older file)','file-load-id'],['Open tournament',`${ksmSetting('tName')||'Kendo Tournament'} · revision ${Number(cloudSession.revision)||0}`,'file-load-open']];
}
// #129: what Replace trades, in finished matches: the open tournament's and the file's.
function ksmReplaceCounts(payload?){
  const open=KSMEngine.finishedMatchSummary(selectAllMatches(getState())).total,file=KSMEngine.finishedMatchSummary(payload.state?.allMatches).total;
  const n=count=>`${count} finished ${count===1?'match':'matches'}`;
  return `The open tournament has ${n(open)}; the file has ${file}.`;
}
export let ksmPendingTournamentFile=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmPendingTournamentFile(value?){ksmPendingTournamentFile=value}
export function confirmTournamentFileLoad(payload?,fileName?){
  if(!ksmRequireTournamentFiles())return;
  const problem=tournamentFileProblem(payload);
  if(problem){alert(`Unable to load ${fileName}: ${problem}. Nothing was changed.`);return}
  ksmPendingTournamentFile={payload,fileName};
  const same=Boolean(!isReadOnlySession()&&cloudSession.tournamentId&&payload.tournamentId===cloudSession.tournamentId);
  const message=same
    ?`This file is a copy of the open tournament. Replacing makes the file the tournament on every device: changes made after it was saved are lost. ${ksmReplaceCounts(payload)}`
    :`This file is ${cloudSession.tournamentId?'not the open tournament':'not an open cloud tournament'}, so it will not replace ${cloudSession.tournamentId?'it':'anything'}. It can be loaded as a new tournament with its own Staff password; the open tournament stays unchanged.`;
  const title=same?'Replace the open tournament?':'Load as a new tournament?';
  // The React shell (app/js/44-react-shell.js) draws the confirmation.
  ksmOpenFileLoadModal(title,tournamentFileDetails(payload),message,same);
}
export function applyTournamentFilePayload(payload?,saveAfter?){
  const before=tournamentPayload();
  // This device's view before the file (#177 review): a load that throws after ksmLoadTournamentState() may already have moved
  // it to the file's court entry, so the restore is given this view, not the one the failed load left.
  const view={division:selectCurrentDivision(getState()),local:Object.fromEntries(KSMEngine.COURTS.map(c=>[c,localCourtDivision(c)]))};
  // The load and, when it throws, the restore are one held step (one store notification); the alert is outside it.
  const ok=holdNotifications(()=>{
    try{applyTournamentPayload(payload,saveAfter);return true}
    catch(err){console.error(err);try{KSMEngine.COURTS.forEach(c=>setLocalCourtDivision(c,view.local[c]));ksmShowDivision(view.division);applyTournamentPayload(before,false,{deviceView:{division:view.division}})}catch(_){}return false}
  });
  if(!ok)alert('Unable to load this tournament file. Nothing was changed.');
  return ok;
}
export function replaceTournamentFromFile(){
  if(!ksmRequireTournamentFiles())return;
  if(isReadOnlySession()){showKsmToast('Staff Login required to replace this tournament',3500,true);return}
  const pending=ksmPendingTournamentFile;ksmPendingTournamentFile=null;closeCloudModal();
  if(!pending||pending.payload.tournamentId!==cloudSession.tournamentId)return;
  // F37 (#88): Replace is saved on its own (never merged into another device's save), so it needs the
  // cloud now: queued for later it would meet that save silently.
  if(!navigator.onLine||ksmFileReplace){alert('Connect to the internet to replace the tournament. Nothing was changed.');return}
  const before={payload:tournamentPayload(),outbox:localStorage.getItem(ksmOutboxKey()),pending:localChangesPending()};
  if(!applyTournamentFilePayload(pending.payload,false))return;
  noteLocalMutation();markLocalSave('Tournament file replace');updateSaveStatus('Loaded '+pending.fileName);
  // The file as applied: what Replace sends, also after a save in flight has applied its own result meanwhile.
  // version: the local changes the file stands for (an edit made later, e.g. while asked, is saved after it).
  ksmSendFileReplace({fileName:pending.fileName,before,record:null,payload:tournamentPayload(),version:ksmLocalMutationVersion});
}
// F37 (#88): the Replace in progress: {fileName, before: what to put back if it fails, record: the other
// device's copy while the director is asked}. Ordinary saves wait meanwhile (they would merge the file away).
export let ksmFileReplace=null;
// A module's `let` is read-only to importers: app/js, the window accessors and the other sync modules assign it here.
export function setKsmFileReplace(value?){ksmFileReplace=value}
// baseRevision: Replace anyway's (the other device's copy); else this device's after its own save in flight.
async function ksmSendFileReplace(replace?,baseRevision=null){
  ksmFileReplace=replace;
  clearTimeout(ksmSaveTimer);ksmSaveTimer=null;clearTimeout(ksmCloudTimer);ksmCloudTimer=null;
  let waited=false;
  for(let i=0;ksmCloudSaveInFlight&&i<250;i++){waited=true;await new Promise(resolve=>setTimeout(resolve,100))}
  if(ksmFileReplace!==replace)return;  // the tournament was closed meanwhile
  // That save may have applied its (rebased) result over the file: show the file again.
  if(waited){ksmApplyingRemoteSnapshot=true;try{applyTournamentPayload(replace.payload,false,{pinnedCourt:pinnedCourt(),preserveLocalDivision:true,source:'file replace'})}finally{ksmApplyingRemoteSnapshot=false};ksmStoreAutosave(replace.payload)}
  if(baseRevision==null)baseRevision=Number(cloudSession.revision)||0;
  const version=replace.version;
  // The file replaces this device's queued work: dropped now, so the save's success cannot give a closed
  // tab's work it took over back as a new queue (it would replay over the file). Put back if it fails.
  // A copy survives a crash meanwhile (no beforeunload): released as a closed tab's work (18-two-tabs.js).
  if(replace.before.outbox)localStorage.setItem(KSM_REPLACE_BACKUP_PREFIX+KSM_TAB_ID,replace.before.outbox);
  localStorage.removeItem(ksmOutboxKey());
  ksmCloudSaveInFlight=true;ksmSaveStatusMode='saving';renderPersistentSaveStatus();
  try{
    await performCloudSave({...replace.payload,savedAt:new Date().toISOString()},baseRevision,0,baseRevision,null,{wholeReplace:true});
    ksmConfirmedMutationVersion=Math.max(ksmConfirmedMutationVersion,version);
    ksmFileReplace=null;localStorage.removeItem(KSM_REPLACE_BACKUP_PREFIX+KSM_TAB_ID);
    // Edits made while it was sent or asked are saved on top of it.
    if(ksmLocalMutationVersion>version&&!ksmCloudSavePending)scheduleCloudSave('Changes during the replace');
    // The file is the tournament now, on every device: work queued here before it, and closed tabs' work
    // for it, is replaced too.
    ksmDropOutboxesFor(cloudSession.tournamentId);
    showKsmToast(`✓ Tournament replaced from ${replace.fileName}`,2600);
  }catch(err){
    console.warn('Replace from file failed',err);
    if(err?.code==='replace-conflict'){
      replace.record=err.record;
      ksmOpenCloudModal('Another device changed the tournament during the replace.',{kind:'replace-conflict',fileName:ksmHtmlText(replace.fileName)});
      return;
    }
    if(err?.code==='transition-cancelled'||err?.code==='tournament-deleted'){ksmFileReplace=null;return}
    const message=String(err?.message||err||'');
    // A request that failed or timed out may still have reached the server: it decides.
    if(!/authorization|conflict|invalid|rejected|\(4\d\d\)/i.test(message)&&await ksmFileReplaceLanded(baseRevision)){
      ksmFileReplace=null;ksmConfirmedMutationVersion=Math.max(ksmConfirmedMutationVersion,version);
      localStorage.removeItem(KSM_REPLACE_BACKUP_PREFIX+KSM_TAB_ID);
      ksmDropOutboxesFor(cloudSession.tournamentId);
      if(ksmLocalMutationVersion>version&&!ksmCloudSavePending)scheduleCloudSave('Changes during the replace');
      showKsmToast(`✓ Tournament replaced from ${replace.fileName}`,2600);
      return;
    }
    ksmFileReplace=null;
    ksmUndoFileReplace(replace,null);
    const reason=/authorization/i.test(message)?'Staff Login required':/fetch|network|timed out|abort|failed \(5/i.test(message)?'the cloud could not be reached':message;
    showKsmToast(`Tournament file not loaded · ${reason}`,4000,true);
  }finally{
    ksmCloudSaveInFlight=false;
    if(!ksmFileReplace){await runPendingCloudSave();if(!localChangesPending())applyDeferredSyncRecord()}
  }
}
// Replace anyway: the file again, against the other device's revision (asked again if yet another save came first).
export function ksmReplaceAnyway(){
  const replace=ksmFileReplace;if(!replace?.record)return;
  if(!ksmRequireTournamentFiles())return;  // #261: the admin role was lost while the question was open; Cancel still settles it
  const revision=Number(replace.record.revision)||0;
  replace.record=null;ksmCloseCloudModal();
  ksmSendFileReplace(replace,revision);
}
// Cancel (also closing the question): the other device's copy stays; this device follows it.
export function ksmCancelReplace(){
  const replace=ksmFileReplace;if(!replace?.record)return;
  ksmFileReplace=null;ksmCloseCloudModal();
  ksmUndoFileReplace(replace,replace.record);
  const waiting=ksmCloudSavePending;ksmCloudSavePending=null;waiting?.resolvers.forEach(resolve=>resolve(false));
  showKsmToast('Tournament file not loaded · the other device\'s change was kept',4000,true);
  if(!localChangesPending())applyDeferredSyncRecord();
}
// Puts back the copy from before the Replace (or the server's newer one) and this device's queued work.
function ksmUndoFileReplace(replace?,record?){
  ksmApplyingRemoteSnapshot=true;
  try{
    const payload=record?.payload||replace.before.payload;
    applyTournamentPayload(payload,false,{pinnedCourt:pinnedCourt(),preserveLocalDivision:true,source:'replace undone'});ksmStoreAutosave(payload);
    if(record){cloudSession.revision=Number(record.revision)||0;cloudSession.updatedAt=record.updatedAt;persistCloudSession();rememberCloudBase(record)}
  }finally{ksmApplyingRemoteSnapshot=false}
  if(replace.before.outbox)localStorage.setItem(ksmOutboxKey(),replace.before.outbox);else localStorage.removeItem(ksmOutboxKey());
  localStorage.removeItem(KSM_REPLACE_BACKUP_PREFIX+KSM_TAB_ID);
  if(!replace.before.pending||record)ksmConfirmedMutationVersion=ksmLocalMutationVersion;
  else scheduleCloudSave('Changes before the replace');
  renderPersistentSaveStatus();
}
// Whether this tab's Replace reached the server although its answer did not: the next revision is this
// tab's save (F36: updatedBy.clientId is this tab's writer id).
async function ksmFileReplaceLanded(baseRevision?){
  try{
    const response=await fetch(`/api/tournaments/${encodeURIComponent(cloudSession.tournamentId)}`,{cache:'no-store',headers:ksmReadHeaders()});
    if(!response.ok)return false;
    const record=await response.json();
    if(Number(record.revision)!==Number(baseRevision)+1||record.updatedBy?.clientId!==ksmWriterId())return false;
    cloudSession.revision=Number(record.revision);cloudSession.updatedAt=record.updatedAt;persistCloudSession();rememberCloudBase(record);
    return true;
  }catch(_){return false}
}
// A reload or a closed tab while a Replace is unsettled: the file is not queued (a later flush would merge
// it into the other device's copy without asking); what was queued and autosaved before it is put back.
function ksmFileReplaceBeforeUnload(){
  const replace=ksmFileReplace;if(!replace)return false;
  if(replace.before.outbox)localStorage.setItem(ksmOutboxKey(),replace.before.outbox);else localStorage.removeItem(ksmOutboxKey());
  localStorage.removeItem(KSM_REPLACE_BACKUP_PREFIX+KSM_TAB_ID);
  ksmStoreAutosave(replace.before.payload);
  return true;
}
export async function ksmAccountFileAsNew(){
  const pending=ksmPendingTournamentFile;if(!pending)return;
  // The open tournament's own unsaved work must reach the cloud first: its offline queue would
  // otherwise be replaced by the new tournament's.
  const saved=cloudSession.tournamentId&&!isReadOnlySession()?await saveTournamentToCloudWithReason('Before loading a tournament file',true):true;
  if(!saved||readOutbox()){alert('The open tournament has changes that could not be saved to the cloud yet. Connect to the internet (or use Save Now), then load the file again. Nothing was changed.');return}
  const password=ksmUsesAccountAuth()?'':promptNewStaffPassword();if(!ksmUsesAccountAuth()&&!password)return;
  setKsmPendingTournamentFile(null);closeCloudModal();
  clearTimeout(ksmSaveTimer);setKsmSaveTimer(null);clearTimeout(ksmCloudTimer);setKsmCloudTimer(null);
  const previous={session:{...cloudSession},password:v316StaffPassword(),role:ksmSessionRole};
  disconnectCloudSocket();cloudSession.tournamentId=null;cloudSession.revision=0;cloudSession.updatedAt=null;cloudSession.court='';persistCloudSession();
  if(password)sessionStorage.setItem(KSM_V316_STAFF_SESSION,password);setSessionRole('staff');installRoleBanner('staff');document.body.classList.remove('ksm-home');
  if(!applyTournamentFilePayload(pending.payload,false)){Object.assign(cloudSession,previous.session);persistCloudSession();if(previous.password)sessionStorage.setItem(KSM_V316_STAFF_SESSION,previous.password);else sessionStorage.removeItem(KSM_V316_STAFF_SESSION);setSessionRole(previous.role);if(cloudSession.tournamentId)connectCloudSocket();return}
  // A tournament link in the address bar would reopen the old tournament after a reload.
  const linked=Boolean(ksmLinkParams().get('tournament'));if(linked)ksmReplaceUrl('/');
  markLocalSave('Tournament file loaded as new tournament');updateSaveStatus('Loaded '+pending.fileName);showKsmToast('Creating tournament in cloud…',0);
  try{await performCloudSave(tournamentPayload(),0);if(linked&&cloudSession.tournamentId)ksmReplaceUrl(KSMEngine.routePath({screen:'tournament',id:cloudSession.tournamentId}));showKsmToast('✓ Loaded as a new tournament',2200)}
  catch(err){console.error(err);writeOutbox(tournamentPayload(),'Tournament file loaded as new tournament');showKsmToast(navigator.onLine?'Unable to create tournament in cloud':'Offline · Tournament will sync when connected',3500,true)}
}
function repairLoadedEliminationAdvancement(source='tournament load'){
  repairCompletedMatchResults(state,source);
  KSMEngine.loadedEliminationRepairPlan(Object.keys(selectAllMatches(getState())||{}),selectChampionshipNodes(getState()),selectSingleElimNodes(getState())).forEach(({division:div,championship,singleElim})=>{
    if(championship)syncChampionshipTemplate(div);
    if(singleElim){
      // Every winner found again from the bouts: on new nodes (store data, #15 PR 12b), one action when it differs.
      const nodes=selectSingleElimNodes(getState())[div]||[],draft={singleElimNodes:nodes.map(node=>({...node,winner:null}))};
      const comps=(selectSingleElimComps(getState())?.[div]||eligibleIndividuals(div).filter(c=>c.name));
      syncIndividualSingleElim(div,selectAllMatches(getState())[div]||[],comps,draft);
      if(JSON.stringify(draft.singleElimNodes)!==JSON.stringify(nodes))ksmSetDraw('advancementApplied',ksmDrawWith(div,{singleElimNodes:draft.singleElimNodes}));
    }
  });
}
// #15 PR 4 (docs/STORE.md section 2 point 4): a load builds this device's court view from this device's own state,
// never from the payload's currentDivision / current / matches / score (the saving device's view): the court
// (state.currentCourt, set from this device's pin before this runs), the division this court device chose
// (ksmLocalCourtDivision, kept on a writable court device) and the court's shared courtState entry (tournament data).
// With no shared entry the court's first scorable match is used. options.deviceView is this device's view from before
// the load (applyTournamentPayload); its division is kept when the court has nothing to show. Returns whether the court stays on
// another match than the loaded pointer's, which the other screens show until this device saves its own (#210).
function rehydrateLoadedTournamentState(options?){
  options=options||{};
  const court=selectCurrentCourt(getState())||'A';let movedOn=false;
  const own=options.deviceView||{};
  const hasMatches=d=>Boolean(d)&&Array.isArray(selectAllMatches(getState())?.[d]);
  const preserveLocalDivision=options.preserveLocalDivision===true;
  const preferred=preserveLocalDivision?localCourtDivision(court):null;
  let cs=hasMatches(preferred)?{division:preferred,index:0}:selectCourtState(getState())?.[court];
  if(!cs||!cs.division){
    // No shared entry: the court's active division first (#177 review), else the first division with a ready match.
    const ready=next=>hasMatches(next.division)&&next.index<selectAllMatches(getState())[next.division].length?next:null;
    const active=selectCourtActiveDivision(getState())?.[court];
    cs=(hasMatches(active)?ready(findNextForCourt(court,active,0)):null)||ready(findNextForCourt(court,null,0));
  }
  if(cs&&cs.division){
    const arr=selectAllMatches(getState())?.[cs.division]||[];
    let index=Number.isInteger(cs.index)?cs.index:(selectCurrentByDivision(getState())?.[cs.division]||0);
    index=Math.max(0,Math.min(index,arr.length));
    let normalized={division:cs.division,index};
    const active=arr[index],pointer=ksmPointerMatch(court);
    // A saved pointer at arr.length (or at an unresolved championship placeholder)
    // is not an active match. This commonly occurs when pool play finishes before
    // the first QF becomes ready on another synchronized client. Always self-heal
    // to the first currently scorable match for this court/division.
    if(!individualMatchReady(active)||!matchBelongsToCourt(active,court)){
      normalized=findNextForCourt(court,cs.division,0);
    }
    // The court's open match: the one this device is at work on, else the loaded pointer's, else this device's screen
    // (before an update of the same tournament only), whatever became ready before it (#302). The screen comes first too when no
    // other device moved the court since the copy loaded before (#210): it was moved off a match that lost its player, which the
    // pointer (in the same division) still names. The other screens follow the pointer, so this one is saved then.
    const screen=preserveLocalDivision?own.match:undefined,first=normalized;
    const unmoved=screen&&pointer?.division===cs.division&&isCourtScorekeeper(court)&&courtPointerUnmoved(KSM_CLOUD_BASE.payload?.state,{courtState:selectCourtState(getState())},court);
    normalized=ksmKeepOpenMatch(court,first,...(own.inUse||unmoved?[screen,pointer]:[pointer,screen]));
    movedOn=Boolean(unmoved)&&ksmKeepOpenMatch(court,first,pointer).index!==normalized.index;
    // The load's reconciliation of the court's shared pointer runs only on that court's scorekeeper; any other device
    // (a spectator, a TV, a device pinned to the other court) builds only its own view (docs/STORE.md section 1.2).
    applyCourtState(court,normalized,true);
    if(normalized.division)rememberLocalCourtDivision(court,normalized.division);
  }else{
    const known=d=>Boolean(d)&&(hasMatches(d)||(selectDivisions(getState())||[]).includes(d));
    ksmShowDivision(known(own.division)?own.division:((selectDivisions(getState())||[])[0]||null));
    // Nothing to show: state.matches is that division's list (derived, #15 PR 7), so the shown index is past its end and
    // the shown match is undefined, as when this branch set matches=[] and current=0 (#181 review). Index 0
    // would be a real bout: possibly the other court's, or one that is not ready.
    ksmShowMatch(selectMatches(getState()).length);
    ksmSetScore(ksmEmptyScore());
  }
  return movedOn;
}
/**
 * Loads a tournament payload (a file, a cloud record, a remote apply, a rebase's result): its migrated, repaired copy as one
 * tournament/loaded, then this device's court view, the Setup and the load-time repairs. Store subscribers are notified
 * once, at the end (holdNotifications(), #15 item 14a), so no island renders a tournament loaded but not yet repaired.
 */
export function applyTournamentPayload(payload?,saveAfter?,options:any={}){return holdNotifications(()=>{
  if(!payload || !payload.state) throw new Error('Invalid KSM file');
  const localCourt=options.pinnedCourt||pinnedCourt()||cloudSession.court||selectCurrentCourt(getState())||null;
  const localPublicCourt=selectPublicCourt(getState())||localCourt||'A';
  // This device's view before the load: the payload's own currentDivision / current / score are not this device's.
  // A restore after a failed load passes the view from before that load (applyTournamentFilePayload()).
  const deviceView=options.deviceView||{division:selectCurrentDivision(getState()),match:ksmScreenMatch(localCourt||'A'),inUse:ksmShownMatchInUse()};
  const loaded=KSMEngine.migrateGrandChampions(KSMEngine.migrateTeamDivisions(JSON.parse(JSON.stringify(payload.state)),payload.setup||{}));ksmNoteTeamsReassigned(payload.state,loaded,options.source);
  // The load repairs run on the loaded copy, before it replaces `state` (docs/STORE.md section 2, point 4): the same
  // result as running them on `state` after the assign (tests/store/load-order.test.mjs).
  sanitizeLoadedTournamentState(loaded,options.source||'tournament load');
  normalizeAllIndividualPoolTiebreakOrder(loaded,options.source||'tournament load');
  // divisionCourts as the load keeps it ({} when missing; an individual division's 4.0 'Both' is 'split'): on the loaded
  // copy, before ksmLoadTournamentState(), now that the courts are the store's (#15 PR 9; was a loop on the live state after it,
  // reading only what the copy holds: KSMEngine.loadedDivisionCourts()).
  loaded.divisionCourts=KSMEngine.loadedDivisionCourts(loaded);
  // A save without `teamElimTeams` / `managementRevision` loads with {} / 0: on the copy, in that order, now that the
  // revision is the store's (#15 PR 12a; both were set on the live state after the assign, which put them in this order).
  loaded.teamElimTeams=loaded.teamElimTeams||{};loaded.managementRevision=loaded.managementRevision||0;
  ksmLoadTournamentState(loaded);
  if(localCourt){pinCourtLocally(localCourt);ksmSetCurrentCourt(normalizeCourt(localCourt))}else ksmSetCurrentCourt('A');
  if(isTvSession())ksmSetPublicCourt(normalizeCourt(localCourt||localPublicCourt));else ksmSetPublicCourt(normalizeCourt(localPublicCourt));
  applySetupSnapshot(payload.setup);
  ensureCourtHistory();
  repairLoadedEliminationAdvancement(options.source||'tournament load');
  // The grand champions follow the loaded results before this court looks for its match (#210): a copy saved before a player
  // was put on a place would move the court off a match that is ready.
  const followed=ksmSyncGrandChampions(options.source||'tournament load');
  const movedOn=rehydrateLoadedTournamentState({...options,deviceView});
  restorePinnedCourt();
  if(ksmAddDaihyosenForTeamAwards().length&&!saveAfter)setTimeout(()=>scheduleAutoSave('Daihyosen for the team awards'),0);
  if((followed||movedOn)&&!saveAfter)setTimeout(()=>scheduleAutoSave(followed?'Grand champion draw':'Court position'),0);
  ksmMovesAfterLoad(options.source);
  renderAll();
  updateUndoButton();
  if(saveAfter) autoSaveTournament();
})}
export function restoreAutoSaveIfWanted(){
  return false;
  try{
    // A tournament link (spectator, TV, court device) always loads the cloud copy, which would
    // replace anything restored here. Unsynced staff work is kept in the outbox instead.
    const params=ksmLinkParams();
    if(params.get('tournament')||params.get('spectator'))return false;
    const raw=localStorage.getItem(KSM_SAVE_KEY);
    if(!raw) return false;
    const payload=JSON.parse(raw);
    const label=payload?.setup?.tName || 'autosaved tournament';
    const when=payload?.savedAt ? new Date(payload.savedAt).toLocaleString() : 'unknown time';
    if(confirm('Restore autosaved tournament?\n\n'+label+'\nSaved: '+when)){
      applyTournamentPayload(payload,false);
      updateSaveStatus('Restored autosave');
      return true;
    }
  }catch(err){console.warn('Autosave restore failed',err)}
  return false;
}
// A reload before the debounced cloud save runs must not drop staff work: queue it in the
// outbox, which survives the reload and is flushed once staff access is back.
// An older queued snapshot keeps its base revision so the flush still replays its court actions.
export function queueUnsyncedStaffWorkBeforeUnload(){if(ksmStartupLoadFailed&&!ksmStartupHasCache)return;if(ksmFileReplaceBeforeUnload())return;if(isReadOnlySession()||!cloudSession.tournamentId||!localChangesPending())return;const earlier=readOutbox();if(earlier?.tournamentId&&earlier.tournamentId!==cloudSession.tournamentId)return;writeOutbox(tournamentPayload(),'Unsynced changes at page unload');if(earlier&&earlier.adoptedFrom==null){const queued=readOutbox();if(Number(earlier.baseRevision||0)<Number(queued.baseRevision||0)){queued.baseRevision=Number(earlier.baseRevision||0);queued.basePayload=earlier.basePayload||null}localStorage.setItem(ksmOutboxKey(),JSON.stringify(queued))}}
// Load-time side effects (the clock source read from sessionStorage, the live-update, editing and connection
// listeners), run from app/js where this file was loaded. The save listeners and timers below stay in app/js.
export function initCloudRealtime(){
ksmClockSource=(()=>{try{let id=sessionStorage.getItem('ksm:clock-source');if(!id){id=ksmClockId();sessionStorage.setItem('ksm:clock-source',id)}return id}catch(_){return ksmClockId()}})();
window.addEventListener('online',()=>{if(isTvSession()){updateTvRealtimeDiagnostics({status:'Reconnecting',lastReason:'Network restored'});disconnectCloudSocket();connectCloudSocket()}});
document.addEventListener('visibilitychange',()=>{if(isTvSession()&&!document.hidden)refreshTvFromCloud('TV became visible')});
document.addEventListener('input',event=>{
  if((event.target as any)?.matches?.('input,textarea,[contenteditable="true"]')){
    ksmLastEditorInputAt=Date.now();
    clearTimeout(ksmDeferredRemoteTimer);
    if(ksmDeferredRemoteRecord)ksmDeferredRemoteTimer=setTimeout(applyDeferredRemoteRecord,3200);
  }
},true);
document.addEventListener('focusout',()=>setTimeout(applyDeferredRemoteRecord,50),true);
window.addEventListener('online',()=>{setConnectionStatus('Reconnecting','connecting');ksmSaveStatusMode=readOutbox()?'syncing':'saved';renderPersistentSaveStatus();connectCloudSocket();flushCloudOutbox()});window.addEventListener('offline',()=>{setConnectionStatus('Offline','offline');if(!isReadOnlySession()&&(!document.body.classList.contains('ksm-home')||cloudSession.tournamentId)&&!(ksmStartupLoadFailed&&!ksmStartupHasCache)){markLocalSave('Offline safety save');writeOutbox(tournamentPayload(),'Connection lost')}});
}
