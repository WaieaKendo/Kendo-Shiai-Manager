// A court's own order of its coming divisions, from Overview (#13). Not a court action: Undo never touches it.
import {holdNotifications,getState} from '../../store/index.ts';
import {criticalAutoSave} from '../sync/cloud-session-and-autosave.ts';
import {renderAll} from '../court/court-context-and-pool-editing.ts';
import {ksmComingDivisions} from '../court/court-order.ts';
import {ksmMayMoveMatches} from '../court/move-units.ts';
import {ksmCourtDivisionList} from '../react-bridges/court.ts';
import {ksmSetCourtOrder} from '../setup/divisions-store.ts';
import {selectAllMatches} from '../selectors.ts';
import * as KSMEngine from '../../engine/index.ts';
import {OK,refuse} from './result.ts';
import type {CommandResult} from './result.ts';

function setOrder(court:string,order:string[]|null){
  holdNotifications(()=>{ksmSetCourtOrder(court,order);renderAll()});
  criticalAutoSave(`Division order changed on ${KSMEngine.courtName(court,getState().tournament.settings)}`);
}
/** One place up or down among the divisions Court `court` has yet to play. */
export function moveCourtDivision(court:string,division:string,direction:'up'|'down'):CommandResult{
  if(!ksmMayMoveMatches())return refuse('not-allowed');
  const order=KSMEngine.movedCourtOrder(ksmCourtDivisionList(court).filter(d=>(selectAllMatches(getState())?.[d]||[]).length),ksmComingDivisions(court),division,direction);
  if(!order)return refuse('stale');
  setOrder(court,order);
  return OK;
}
/** Court `court` follows the running order from Setup again. */
export function resetCourtOrder(court:string):CommandResult{
  if(!ksmMayMoveMatches())return refuse('not-allowed');
  setOrder(court,null);
  return OK;
}
