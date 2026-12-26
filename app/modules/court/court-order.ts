// A court's coming divisions and their own order (#13), and whether the court goes on to the next one by itself.
import {getState} from '../../store/index.ts';
import {selectAllMatches,selectCourtActionHistory,selectCourtDivisionOrder,selectCurrentCourt,selectCurrentDivision} from '../selectors.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {ksmCourtDivisionList,ksmDivisionReadyOnCourt} from '../react-bridges/court.ts';
import {ksmDivisionName} from '../registration/team-divisions.ts';
import {courtSummaryFor} from '../setup/director-progress.ts';
import {ksmSetting} from '../sync/cloud-session-and-autosave.ts';
import {ksmOwnHistoryEntry} from '../sync/two-tabs.ts';
import {isCourtScorekeeper} from './court-match-order.ts';
import {ksmMayMoveMatches} from './move-units.ts';
import * as KSMEngine from '../../engine/index.ts';

/** Overview's list on a court card: `ready` false while a division's matches there wait for others; `own`: the order was changed for this court. */
export type CourtOrderOptions={divisions:{division:string,name:string,ready:boolean}[],own:boolean};

/** The divisions a court has yet to play after the one it is on, in the order it goes to them. */
export function ksmComingDivisions(court:string):string[]{
  const current=courtSummaryFor(court).division,all=selectAllMatches(getState())||{};
  return KSMEngine.divisionsAfter(ksmCourtDivisionList(court),current).filter(d=>d!==current&&(all[d]||[]).some(m=>!m.done&&matchBelongsToCourt(m,court)));
}
/** undefined for a session that cannot change it, and while there is nothing to put in order. */
export function ksmCourtOrderOptions(court:string):CourtOrderOptions|undefined{
  if(!ksmMayMoveMatches())return undefined;
  const coming=ksmComingDivisions(court),own=!!selectCourtDivisionOrder(getState())?.[court]?.length;
  return coming.length>1||(own&&coming.length)?{divisions:coming.map(d=>({division:d,name:ksmDivisionName(d),ready:ksmDivisionReadyOnCourt(d,court)})),own}:undefined;
}
// The finish whose results this device kept or went on from (`<court>|<division>|<when>`): no second countdown for it, also
// after a reload, when somebody opens the division again to look at it.
const SETTLED_KEY='ksm-auto-next-settled';
let settled='';
function lastFinish(division:string):{own:boolean,key:string}|null{
  const court=selectCurrentCourt(getState()),last=court&&selectCourtActionHistory(getState())?.[court]?.at(-1) as any;
  if(!last||!(last.patches||[]).some((p:any)=>p?.path?.[0]==='allMatches'&&p.path[1]===division))return null;
  return {own:ksmOwnHistoryEntry(last),key:`${court}|${division}|${last.when||''}`};
}
/** Keep showing results was pressed, or the court went to another division. */
export function ksmSettleAutoNext(division:string){
  const finish=lastFinish(division);if(!finish)return;
  settled=finish.key;try{sessionStorage.setItem(SETTLED_KEY,settled)}catch{/* this page only */}
}
/**
 * Whether this device takes its court on from the completed `division` by itself: the Setup choice is on, and the court's
 * last action was made here, in that division, and is not settled yet. So never a second device on the same court, nor a
 * finished division that somebody opened to look at.
 */
export function ksmAutoNextDivision(division:string):boolean{
  const court=selectCurrentCourt(getState());
  if(ksmSetting('autoNextDivision')!=='Enabled'||!court||!isCourtScorekeeper(court)||selectCurrentDivision(getState())!==division)return false;
  const finish=lastFinish(division);if(!finish?.own)return false;
  if(!settled)try{settled=sessionStorage.getItem(SETTLED_KEY)||''}catch{/* none */}
  return finish.key!==settled;
}
