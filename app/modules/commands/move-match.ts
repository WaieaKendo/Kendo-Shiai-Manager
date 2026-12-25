// Moving matches to the other court from Overview, and the receiving court's "Go to match" (#13). A move is not a court
// action: Undo never touches it, moving back is another move.
import {getState,holdNotifications} from '../../store/index.ts';
import {selectCurrentCourt,selectMatchCourts} from '../selectors.ts';
import {criticalAutoSave} from '../sync/cloud-session-and-autosave.ts';
import {showKsmToast} from '../sync/cloud-realtime-save-and-load.ts';
import {ksmDivisionName} from '../registration/team-divisions.ts';
import {renderAll} from '../court/court-context-and-pool-editing.ts';
import {isCourtScorekeeper} from '../court/court-match-order.ts';
import {updateUndoButton} from '../court/court-scoring-and-history.ts';
import {ksmSetMatchCourts} from '../court/match-courts-store.ts';
import {ksmCurrentMatchBusy,ksmNoteOwnMoves,ksmWaitsOnCourt} from '../court/moved-notice.ts';
import {ksmMayMoveMatches,ksmMoveUnits} from '../court/move-units.ts';
import {selectScorekeeperDivision} from '../engine/engine-generation.ts';
import * as KSMEngine from '../../engine/index.ts';
import {OK,refuse} from './result.ts';
import type {CommandResult} from './result.ts';

/** Moves what `keys` name (KSMEngine.matchCourtKey(), a pool's tiebreakMarkerKey()) to `court`: all of it, or nothing and why not. */
export function moveMatches(division:string,keys:readonly string[],court:string):CommandResult{
  if(!ksmMayMoveMatches())return refuse('not-allowed');
  // The names and courts as they are before the move.
  const units=ksmMoveUnits(division),entries=selectMatchCourts(getState())?.[division],named=[...new Set(keys)].filter(key=>KSMEngine.tiebreakMarkerPool(key)===null);
  // Work on it that only this device has (points on the pad, a running clock) is a start too.
  const moved=named.map(key=>units.get(key));
  if(KSMEngine.isCourt(court)&&moved.some(u=>u?.open&&u.started))return refuse('A match that has started cannot be moved to the other court.');
  const refused=holdNotifications(()=>{
    const reason=ksmSetMatchCourts(division,keys,court);if(reason)return reason;
    ksmNoteOwnMoves(moved.flatMap(u=>u?[{division,key:u.key,court,from:u.at||'',before:entries?.[u.key]??null,white:u.white,red:u.red}]:[]));
    renderAll();
    return null;
  });
  if(refused)return refuse(refused);
  showKsmToast(`Moved to ${KSMEngine.courtName(court,getState().tournament.settings)}: ${moved.length===1&&moved[0]?`${moved[0].white} vs ${moved[0].red}`:`${moved.length} matches of ${ksmDivisionName(division)}`}`,4000);
  criticalAutoSave(`Matches moved to ${KSMEngine.courtName(court,getState().tournament.settings)}`);
  return OK;
}

/**
 * The court goes to the division of a match moved to it, as if picked in its list: its first ready match there, which can be
 * another one. Refused, with the screen as it is, while the match on the screen is under way.
 */
export function goToMovedMatch(division:string,key:string):CommandResult{
  const court=selectCurrentCourt(getState());
  if(!court||!isCourtScorekeeper(court)||!ksmMayMoveMatches())return refuse('not-allowed');
  if(KSMEngine.movedCourt(selectMatchCourts(getState()),division,key)!==court||!ksmWaitsOnCourt(ksmMoveUnits(division).get(key),court)){
    showKsmToast('That match has moved or finished.',4000,true);updateUndoButton();return refuse('stale');
  }
  if(ksmCurrentMatchBusy()){updateUndoButton();return refuse('busy')}
  selectScorekeeperDivision(division);updateUndoButton();
  return OK;
}
