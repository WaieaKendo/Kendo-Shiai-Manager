// The recorder in the app (#184): every staff device records its own day of a saved tournament (recorder.ts) and a
// staff member downloads it in Setup, Advanced. Nothing goes to the server or into the tournament's record.
import {store} from '../../store/index.ts';
import {cloudSession,downloadJson,ksmSetting,updateSaveStatus} from '../sync/cloud-session-and-autosave.ts';
import {isTvSession,ksmApplyingRemoteSnapshot} from '../sync/cloud-realtime-save-and-load.ts';
import {isReadOnlySession} from '../session/staff-session-and-library.ts';
import {KSM_TAB_ID} from '../sync/two-tabs.ts';
import {createRecorder} from './recorder.ts';
import {appendRecording,deleteRecordings,recordingEntries,recordingSessions} from './storage.ts';
const OFF_KEY='ksm.recording.off',KEEP_DAYS=30,LIMIT=50_000_000;
// Made by initRecorder(): the diagnostics call ksmRecordSync() while the page is still loading.
let recorder:ReturnType<typeof createRecorder>|null=null;

export function ksmRecordingOn(){try{return localStorage.getItem(OFF_KEY)!=='1'}catch(_){return true}}
export function ksmSetRecording(on:boolean){
  try{if(on)localStorage.removeItem(OFF_KEY);else localStorage.setItem(OFF_KEY,'1')}catch(_){}
  if(on)recorder?.watch(store.getState());
  recorder?.turn(on);store.onStep(on&&recorder?recorder.step:null);
}
/** A cloud diagnostics note (writeCloudDiagnosticsState()): saves, conflicts, refusals. */
export function ksmRecordSync(note:Record<string,any>){recorder?.sync(note)}
/** This device's user restored an earlier copy (ksmApplyRestoredRecord()): the copy itself follows as a remote update. */
export function ksmRecordRestore(source:string){recorder?.user(source.charAt(0).toUpperCase()+source.slice(1))}

/** This device's recording of a tournament (the open one). */
export async function ksmRecordingSummary(id=cloudSession.tournamentId){
  await recorder?.flush();
  const sessions=id?await recordingSessions(id).catch(()=>[]):[];
  return {sessions:sessions.length,steps:sessions.reduce((sum,s)=>sum+s.steps,0),since:sessions[0]?.startedAt||null,stopped:recorder?.stopped()||''};
}
/** The line under Download Recording. */
export async function ksmRenderRecordingNote(){
  const note=document.getElementById('setupRecordingNote');if(!note)return;
  const {steps,since,stopped}=await ksmRecordingSummary();
  const kept=since?`${steps} action${steps===1?'':'s'} recorded on this device since ${new Date(since).toLocaleString([],{dateStyle:'medium',timeStyle:'short'})}.`:'Nothing recorded on this device yet.';
  const state=!ksmRecordingOn()?' Recording is switched off in Developer Tools.':stopped==='full'?' Recording stopped: this device’s space for it is full.':stopped?' Recording stopped: this browser could not store it.':'';
  note.textContent=`${kept}${state} Download it from each court device on the day itself.`;note.hidden=false;
}
export async function ksmDownloadRecording(){
  if(isReadOnlySession())return false;
  const id=cloudSession.tournamentId;
  try{
    await recorder?.flush();
    const sessions=id?await recordingSessions(id):[];
    if(!sessions.length){updateSaveStatus('Nothing recorded on this device yet');return false}
    const withEntries:any[]=[];for(const s of sessions)withEntries.push({...s,entries:await recordingEntries(s.id)});
    const name=String(ksmSetting('tName')||'Tournament').replace(/[^\p{L}\p{N}]+/gu,'_').slice(0,60),court=cloudSession.court?`_Court-${cloudSession.court}`:'';
    downloadJson({fileType:'KSM_RECORDING',format:'ksm-recording/1',tournamentId:id,clientId:cloudSession.clientId||'',downloadedAt:new Date().toISOString(),sessions:withEntries},
      `${name}${court}_recording_${new Date().toISOString().replace(/[:.]/g,'-').slice(0,19)}.json`);
    updateSaveStatus('Recording downloaded');return true;
  }catch(err){console.warn('Recording download failed',err);updateSaveStatus('The recording could not be read on this device');return false}
}
/** The tournament was deleted: its recording on this device too. */
export function ksmForgetRecording(id:string){
  recorder?.restart(id);
  void (async()=>{await recorder?.flush();await deleteRecordings((await recordingSessions(id)).map(s=>s.id))})().catch(err=>console.warn('Recording not deleted',err));
}
async function deleteOldRecordings(){
  const before=new Date(Date.now()-KEEP_DAYS*86_400_000).toISOString();
  await deleteRecordings((await recordingSessions()).filter(s=>s.updatedAt<before).map(s=>s.id));
}
export function initRecorder(){
  recorder=createRecorder({
    who:()=>({tournamentId:cloudSession?.tournamentId||null,staff:!isReadOnlySession()&&!isTvSession(),revision:Number(cloudSession?.revision||0),updatedAt:cloudSession?.updatedAt||null,
      remote:!!ksmApplyingRemoteSnapshot,clientId:cloudSession?.clientId||'',tabId:KSM_TAB_ID,version:'__KSM_VERSION__'}),
    now:()=>new Date(),schedule:fn=>{setTimeout(fn,250)},append:appendRecording,limit:LIMIT,
    used:async id=>(await recordingSessions(id)).reduce((sum,s)=>sum+s.bytes,0),
  });
  ksmSetRecording(ksmRecordingOn());
  for(const stage of ['online','offline'])window.addEventListener(stage,()=>ksmRecordSync({stage}));
  // A tablet put to sleep or a closed tab: what waits is written now.
  const flush=()=>{void recorder?.flush()};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush()});window.addEventListener('pagehide',flush);
  setTimeout(()=>{void deleteOldRecordings().catch(()=>{})},5000);
}
