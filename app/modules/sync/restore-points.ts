import {cloudHeaders} from '../auth/auth0-access.ts';
import {applyRemoteCloudRecord,flushCloudOutbox,ksmAnnounceTournamentGone,ksmCloudTimer,ksmSaveTimer,saveTournamentToCloudWithReason,setKsmCloudTimer,setKsmSaveTimer,showKsmToast} from './cloud-realtime-save-and-load.ts';
import {cloudSession,readOutbox} from './cloud-session-and-autosave.ts';
import {localChangesPending} from './sync-state-and-rebase.ts';
import {ksmApplyRestoredRecord,ksmRefreshRestorePoint,ksmRestoreTime,ksmUndoRegenerateOffered} from './undo-regenerate.ts';
import {getState} from '../../store/index.ts';
import {selectAllMatches} from '../selectors.ts';
import * as KSMEngine from '../../engine/index.ts';
import {restorePointLabel,restorePointMatches,restorePointOutcome,restorePointRequestBody,type RestorePoint} from '../../engine/restore-points.ts';
// #261 part 2: Setup → Advanced → Danger zone → Restore points. The server's automatic restore points
// (GET /checkpoints, newest first) for a director (the same sessions as Undo regenerate); Restore sends
// POST /restore-point with checkpoint: true. The section is added only for those sessions once the list
// has loaded (Setup goldens unchanged). Tests: tests/restore-points-ui-test.py, tests/restore-points-model-test.mjs.
let ksmRestorePoints:{tournamentId:string,points:RestorePoint[]}|null=null,ksmRestorePointsBusy=false;
function ksmListedPoints(){return ksmRestorePoints&&ksmRestorePoints.tournamentId===cloudSession.tournamentId&&ksmUndoRegenerateOffered()?ksmRestorePoints.points:null}
export async function ksmRefreshRestorePoints(){
  const id=cloudSession.tournamentId;
  if(!ksmUndoRegenerateOffered()){ksmRestorePoints=null;ksmRenderRestorePoints();return}
  if(navigator.onLine){
    try{
      const response=await fetch(`/api/tournaments/${encodeURIComponent(id)}/checkpoints`,{cache:'no-store',headers:cloudHeaders()});
      const body=response.ok?await response.json():null;
      if(id!==cloudSession.tournamentId)return;
      if(Array.isArray(body?.checkpoints))ksmRestorePoints={tournamentId:id,points:body.checkpoints};
      // No longer a director here (the session ended or lost access): the rows loaded before go.
      else if(response.status===401||response.status===403)ksmRestorePoints=null;
    }catch(_){}
  }
  ksmRenderRestorePoints();
}
export function ksmRenderRestorePoints(){
  const zone=document.querySelector('[data-testid="setup-danger-zone"]');
  if(!zone)return;
  const points=ksmListedPoints();
  let section=zone.querySelector<HTMLElement>('[data-testid="setup-restore-points"]');
  if(!points){section?.remove();return}
  if(!section){section=document.createElement('div');section.className='setup-restore-points';section.dataset.testid='setup-restore-points';zone.append(section)}
  const offline=!navigator.onLine;
  section.replaceChildren();
  const heading=document.createElement('h4');heading.textContent='Restore points';
  const note=document.createElement('p');note.className='small';
  note.textContent=(points.length?'The server keeps the tournament as it was at these moments. Restore brings one back on every device; the tournament it replaces is kept as a "Before a restore" point.':'No restore points yet: the server keeps one before Generate and when a division starts and finishes.')+(offline?' Restore needs a connection.':'');
  section.append(heading,note);
  for(const point of points){
    const row=document.createElement('div');row.className='actions';row.dataset.testid='restore-point';row.dataset.id=String(point.id??'');row.dataset.kind=String(point.kind||'');
    const text=document.createElement('span');
    const label=document.createElement('strong');label.dataset.testid='restore-point-label';label.textContent=restorePointLabel(point);
    const info=document.createElement('span');info.className='small';info.dataset.testid='restore-point-info';info.textContent=` ${ksmRestoreTime(point.takenAt)} · ${restorePointMatches(point.finishedMatches)}`;
    text.append(label,info);
    const button=document.createElement('button');button.type='button';button.className='secondary danger';button.dataset.testid='restore-point-restore';button.textContent='Restore';
    button.disabled=offline||ksmRestorePointsBusy;button.addEventListener('click',()=>ksmRestoreFromPoint(point));
    row.append(text,button);section.append(row);
  }
}
async function ksmRestoreFromPoint(point:RestorePoint){
  if(ksmRestorePointsBusy)return;
  if(!navigator.onLine){alert('Restore needs a connection.');return}
  const label=restorePointLabel(point);
  // The tournament the director sees when pressing Restore (its revision): the restore replaces that one.
  const id=cloudSession.tournamentId;
  let revision=Number(cloudSession.revision||0);
  const now=KSMEngine.finishedMatchSummary(selectAllMatches(getState())).total;
  if(!confirm(`Restore "${label}" (${ksmRestoreTime(point.takenAt)}, ${restorePointMatches(point.finishedMatches)})? The tournament goes back to how it was then. Everything done since (${restorePointMatches(now)} now) is replaced on every device. The tournament as it is now is kept as a "Before a restore" point.`))return;
  ksmRestorePointsBusy=true;ksmRenderRestorePoints();
  const changed=()=>alert('The tournament changed on another device since you pressed Restore. Nothing was restored. Check the tournament and the list, then restore again.');
  try{
    // This device's own unsaved work is sent first (the server copy is what the restore replaces). Each
    // own save moves the revision by one; a step that moves it further means another device's save came
    // in (a 409 and rebase, or a live update applied meanwhile), so the restore is refused. Kept simple:
    // a remote update applied during a step that made no save of this device's own is not told apart.
    const step=async(save:()=>Promise<unknown>)=>{const before=Number(cloudSession.revision||0);if(before!==revision)return false;await save();const after=Number(cloudSession.revision||0);if(after>before+1)return false;revision=after;return true};
    if(localChangesPending()){
      clearTimeout(ksmSaveTimer);setKsmSaveTimer(null);clearTimeout(ksmCloudTimer);setKsmCloudTimer(null);
      if(readOutbox()&&!(await step(()=>flushCloudOutbox()))){changed();return}
      if(localChangesPending()&&!(await step(()=>saveTournamentToCloudWithReason('Before restore',true)))){changed();return}
    }
    if(id!==cloudSession.tournamentId)return;
    if(localChangesPending()){alert('This device has changes that are not saved yet. Wait until they are saved, then try again.');return}
    if(Number(cloudSession.revision||0)!==revision){changed();return}
    let response,parsed=null;
    try{response=await fetch(`/api/tournaments/${encodeURIComponent(id)}/restore-point`,{method:'POST',headers:cloudHeaders(),body:JSON.stringify(restorePointRequestBody(revision,point))})}
    catch(_){alert('Restore needs a connection. Nothing was changed.');return}
    try{parsed=await response.json()}catch(_){}
    if(id!==cloudSession.tournamentId)return;
    const outcome=restorePointOutcome(response.status,parsed);
    if(outcome.kind==='restored'){ksmApplyRestoredRecord(outcome.record,'restore point');showKsmToast(`✓ Restored "${label}"`,2600);return}
    if(outcome.kind==='changed'){applyRemoteCloudRecord(outcome.record,true,false);alert('The tournament changed on another device since the list was shown. Nothing was restored. Check the tournament and the list, then restore again.');return}
    if(outcome.kind==='deleted'){ksmAnnounceTournamentGone(id);return}
    if(outcome.kind==='gone'){alert('That restore point is gone. Nothing was changed.');return}
    if(outcome.kind==='retry'){alert('The server could not keep a copy of the current tournament first, so nothing was restored. Please try again.');return}
    if(outcome.kind==='denied'){alert('Restore needs a director login. Nothing was changed.');return}
    alert(`Restore failed: ${outcome.kind==='failed'?outcome.error:`HTTP ${response.status}`}. Nothing was changed.`);
  }finally{ksmRestorePointsBusy=false;ksmRefreshRestorePoint();ksmRefreshRestorePoints()}
}
export function initRestorePoints(){
  window.addEventListener('online',()=>ksmRenderRestorePoints());
  window.addEventListener('offline',()=>ksmRenderRestorePoints());
}
