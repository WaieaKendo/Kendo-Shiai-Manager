import {ksmRenderRecordingNote} from '../recorder/index.ts';
import {getState} from '../../store/index.ts';
import {selectGenerated} from '../selectors.ts';
import {ksmCanDeleteTournament} from '../react-bridges/shell.ts';
import {requestTournamentGeneration} from '../registration/validation.ts';
import {isReadOnlySession} from '../session/staff-session-and-library.ts';
import {ksmRefreshRestorePoint,ksmRenderUndoRegenerate} from '../sync/undo-regenerate.ts';
import {ksmRefreshRestorePoints,ksmRenderRestorePoints} from '../sync/restore-points.ts';
// #129: Setup → Advanced → Danger zone holds Regenerate Tournament (the toolbar drops it once the
// tournament is drawn) and Delete tournament (also in Cloud Diagnostics). Both call the existing flows.
export function ksmDangerRegenerate(){if(!selectGenerated(getState())||isReadOnlySession())return;requestTournamentGeneration()}
// refresh: the Advanced section was opened (its ontoggle), so the server's restore points are asked again.
export function ksmSyncDangerZone(refresh?:boolean){
  const regen=document.querySelector<HTMLButtonElement>('[data-testid="setup-regenerate-tournament"]'),del=document.querySelector<HTMLButtonElement>('[data-testid="setup-delete-tournament"]'),note=document.getElementById('setupDangerReason');
  if(!regen||!del||!note)return;
  const canDelete=typeof ksmCanDeleteTournament==='function'&&!!ksmCanDeleteTournament(),reasons=[];
  regen.disabled=isReadOnlySession()||!selectGenerated(getState());del.disabled=!canDelete;
  if(!selectGenerated(getState()))reasons.push('Regenerate Tournament is available once the tournament has been generated.');
  if(!canDelete)reasons.push('Delete tournament is available to staff of a saved cloud tournament.');
  note.textContent=reasons.join(' ');note.hidden=!reasons.length;
  ksmRenderUndoRegenerate();ksmRenderRestorePoints();void ksmRenderRecordingNote();
  if(refresh===true){ksmRefreshRestorePoint();ksmRefreshRestorePoints()}
}
