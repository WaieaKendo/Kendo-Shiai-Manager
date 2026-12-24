import {getState} from '../../store/index.ts';
import {selectCurrentCourt} from '../selectors.ts';
import {renderTvDisplay} from '../results/tv-display.ts';
import {tvAssignedCourt} from '../results/live-scores.ts';
import {isReadOnlySession} from '../session/staff-session-and-library.ts';
import {applyRemoteCloudRecord,applyTournamentPayload,isTvSession,ksmApplyingRemoteSnapshot,ksmCloudSocket,ksmFileReplace,setKsmApplyingRemoteSnapshot,updateTvRealtimeDiagnostics} from './cloud-realtime-save-and-load.ts';
import {cloudSession,tournamentPayload} from './cloud-session-and-autosave.ts';
import {localChangesPending,normalizeCourt,pinnedCourt,restorePinnedCourt} from './sync-state-and-rebase.ts';
import {KSM_TAB_ID,ksmWriterId} from './two-tabs.ts';
// #214: a TV tab in the same browser as a court tab shows the court's changes at once, also offline. The court tab
// posts its copy on a BroadcastChannel (which never leaves this browser); a TV on another device keeps the cloud path.
//
// The cloud stays the source of truth:
// - what a TV got here is only on its screen: its revision, the cloud base, the record cache and the autosave do
//   not change (ksmTvShowsLocalCopy());
// - a cloud record that has the court tab's change (saved by that tab, not before its last change) replaces it at once;
// - any other cloud record waits up to KSM_LOCAL_TV_HOLD_MS for that save, so a point does not vanish and come back,
//   and then replaces it, also when its revision is the one the TV already had (the 15 s verification);
// - a court copy older than the TV's cloud revision is not shown, unless the cloud cannot be reached.
// An edit is saved about 3.2 s after it is made (the 2 s autosave, then the 1.2 s cloud delay), so the wait is longer than that.
// Without a TV tab the court tab posts nothing. Without BroadcastChannel everything goes through the cloud.
const KSM_LOCAL_TV_HOLD_MS=5000,KSM_LOCAL_TV_GAP_MS=200;
const KSM_LOCAL_TV={
  channel:null as BroadcastChannel|null,
  // Court tab: the open TV tabs of this browser (tab id -> what they show), and the post that is due.
  open:new Map<string,{tournamentId:string,court:string}>(),
  postTimer:null as ReturnType<typeof setTimeout>|null,
  lastPostAt:0,
  // Court tab: when this tab last changed its copy: a save made since then has everything a post shows.
  changedAt:'',
  // TV tab: whose copy is on the screen instead of a cloud record, and the cloud record that waits.
  shown:null as {tournamentId:string,writer:string,changedAt:string}|null,
  held:null as any,
  holdTimer:null as ReturnType<typeof setTimeout>|null
};

/** Court tab: this tab's copy changes (noteLocalMutation()). */
export function ksmLocalTvChange(){KSM_LOCAL_TV.changedAt=new Date().toISOString();ksmPostToLocalTv()}
/** Court tab: posts its copy, once the running action is finished; a burst (typing) is one post. */
export function ksmPostToLocalTv(){
  if(!KSM_LOCAL_TV.channel||KSM_LOCAL_TV.postTimer||!KSM_LOCAL_TV.open.size)return;
  KSM_LOCAL_TV.postTimer=setTimeout(postNow,Math.max(0,KSM_LOCAL_TV.lastPostAt+KSM_LOCAL_TV_GAP_MS-Date.now()));
}
function postNow(){
  KSM_LOCAL_TV.postTimer=null;
  // A file waiting to replace the tournament is not the tournament yet.
  if(isReadOnlySession()||isTvSession()||ksmApplyingRemoteSnapshot||ksmFileReplace||!cloudSession.tournamentId)return;
  const tournamentId=cloudSession.tournamentId,court=normalizeCourt(selectCurrentCourt(getState()));
  if(![...KSM_LOCAL_TV.open.values()].some(tv=>tv.tournamentId===tournamentId&&tv.court===court))return;
  KSM_LOCAL_TV.lastPostAt=Date.now();
  KSM_LOCAL_TV.channel?.postMessage({type:'court',tournamentId,court,writer:ksmWriterId(),revision:Number(cloudSession.revision||0),changedAt:KSM_LOCAL_TV.changedAt,payload:tournamentPayload()});
}
/** TV tab: tells the court tabs it is open (after its load, and when a court tab opens). */
export function ksmAnnounceLocalTv(){
  if(KSM_LOCAL_TV.channel&&tvReady())KSM_LOCAL_TV.channel.postMessage({type:'tv',tab:KSM_TAB_ID,tournamentId:cloudSession.tournamentId,court:tvAssignedCourt()});
}
function tvReady(){return document.body.classList.contains('ksm-tv')&&Boolean(cloudSession.tournamentId)}
function cloudReachable(){return navigator.onLine&&ksmCloudSocket?.readyState===WebSocket.OPEN}
/** TV tab: the screen shows a court tab's copy, not a cloud record. False once the tab left the TV or its tournament. */
export function ksmTvShowsLocalCopy(){return KSM_LOCAL_TV.shown!==null&&tvReady()&&KSM_LOCAL_TV.shown.tournamentId===cloudSession.tournamentId}
function showCourtCopy(message){
  if(!tvReady()||message.tournamentId!==cloudSession.tournamentId||message.court!==tvAssignedCourt())return;
  if(message.revision<Number(cloudSession.revision||0)&&cloudReachable())return;
  // Before the apply: if that throws half-way, the next cloud record still replaces it.
  KSM_LOCAL_TV.shown={tournamentId:message.tournamentId,writer:message.writer,changedAt:message.changedAt};
  setKsmApplyingRemoteSnapshot(true);
  try{applyTournamentPayload(message.payload,false,{pinnedCourt:pinnedCourt(),preserveLocalDivision:false,source:'court tab'});restorePinnedCourt()}
  finally{setKsmApplyingRemoteSnapshot(false)}
  renderTvDisplay();
  updateTvRealtimeDiagnostics({lastReason:'Showing the court tab of this browser'});
}
function clearLocalCopy(){KSM_LOCAL_TV.shown=null;KSM_LOCAL_TV.held=null;if(KSM_LOCAL_TV.holdTimer)clearTimeout(KSM_LOCAL_TV.holdTimer);KSM_LOCAL_TV.holdTimer=null}
/** TV tab, for a cloud record about to be applied: true when it waits for the court tab's save (see above). */
export function ksmHoldCloudForLocalTv(record){
  if(!KSM_LOCAL_TV.shown)return false;
  if(record.updatedBy?.clientId===KSM_LOCAL_TV.shown.writer&&String(record.payload?.savedAt||'')>=KSM_LOCAL_TV.shown.changedAt){clearLocalCopy();return false}
  if(!KSM_LOCAL_TV.held||Number(record.revision||0)>=Number(KSM_LOCAL_TV.held.revision||0))KSM_LOCAL_TV.held=record;
  KSM_LOCAL_TV.holdTimer??=setTimeout(()=>{const waiting=KSM_LOCAL_TV.held;clearLocalCopy();applyRemoteCloudRecord(waiting,false,true)},KSM_LOCAL_TV_HOLD_MS);
  return true;
}
/** Opens the channel (app/main.ts, once the TV's court is known). */
export function initLocalTv(){
  if(typeof BroadcastChannel==='undefined')return;
  KSM_LOCAL_TV.channel=new BroadcastChannel('ksm.local-tv.v1');
  KSM_LOCAL_TV.channel.addEventListener('message',({data})=>{
    if(data?.type==='court')showCourtCopy(data);
    else if(data?.type==='court-opened')ksmAnnounceLocalTv();
    else if(data?.type==='tv-closed')KSM_LOCAL_TV.open.delete(data.tab);
    else if(data?.type==='tv'){KSM_LOCAL_TV.open.set(data.tab,{tournamentId:data.tournamentId,court:data.court});if(localChangesPending())ksmPostToLocalTv()}
  });
  if(!isTvSession())KSM_LOCAL_TV.channel.postMessage({type:'court-opened'});
  window.addEventListener('pagehide',()=>KSM_LOCAL_TV.channel?.postMessage({type:'tv-closed',tab:KSM_TAB_ID}));
  window.addEventListener('pageshow',event=>{if(event.persisted)ksmAnnounceLocalTv()});
}
