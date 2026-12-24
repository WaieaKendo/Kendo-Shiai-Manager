// The notice of matches moved to this court (#13), for the court's own scorekeeper: it is told, and nothing on its screen
// changes until it presses "Go to match". Only with a cloud tournament: without one there is no other device to tell it.
// - What is new comes from state.matchCourts. What the device has seen is in localStorage, per tournament and court; the first
//   time it opens a court, the moves that are there already count as seen.
// - A tab's own moves are kept in sessionStorage: it is not told of them, and it is told when one did not hold because the
//   match was being played (the other court's save won: KSMEngine.mergeMatchCourts()).
// None of it is saved with the tournament.
import {getState} from '../../store/index.ts';
import {selectAllMatches,selectCourtState,selectCurrentCourt,selectCurrentDivision,selectCurrentIndex,selectMatchCourts,selectMatches} from '../selectors.ts';
import {cloudSession,ksmSessionRole} from '../sync/cloud-session-and-autosave.ts';
import {isTvSession,showKsmToast} from '../sync/cloud-realtime-save-and-load.ts';
import {ksmDivisionName} from '../registration/team-divisions.ts';
import {isCourtScorekeeper} from './court-match-order.ts';
import {updateUndoButton} from './court-scoring-and-history.ts';
import {claimIsFresh,claimIsMine} from './match-claim.ts';
import {ksmMoveUnits,ksmShownMatchInUse} from './move-units.ts';
import type {MoveUnit} from './move-units.ts';
import * as KSMEngine from '../../engine/index.ts';

/** `key` names the match when `count` is 1. `after`: matches to play first in that division. `open`: the division is on the screen. */
export type MovedNotice={division:string,divisionName:string,key:string,count:number,white:string,red:string,after:number,open:boolean};
type OwnMove={division:string,key:string,court:string,from:string,before:string|null,white:string,red:string};

type Kept='device'|'tab';
// Looked up inside the try: a browser can refuse storage altogether.
function storageOf(kept:Kept):Storage{return kept==='device'?localStorage:sessionStorage}
function storedList(kept:Kept,key:string):any[]|null{try{const list=JSON.parse(storageOf(kept).getItem(key)||'null');return Array.isArray(list)?list:null}catch(_){return null}}
function storeList(kept:Kept,key:string,list:unknown[]){try{storageOf(kept).setItem(key,JSON.stringify(list))}catch(_){/* storage full or blocked: the notice shows again */}}
function seenKey(court:string){return `ksm.movedSeen.v1:${cloudSession.tournamentId}:${court}`}
function ownMovesKey(){return `ksm.ownMoves.v1:${cloudSession.tournamentId}`}
function ownMoves():OwnMove[]{return storedList('tab',ownMovesKey())||[]}
function moveId(division:string,key:string){return JSON.stringify([division,key])}
function movedEntry(m:OwnMove){return KSMEngine.movedCourt(selectMatchCourts(getState()),m.division,m.key)}
/** The matches moved to `court`, as moveId()s. */
function movedTo(court:string):string[]{return Object.entries(selectMatchCourts(getState())||{}).flatMap(([division,entries])=>Object.entries(entries).filter(([key,to])=>to===court&&KSMEngine.tiebreakMarkerPool(key)===null).map(([key])=>moveId(division,key)))}

/** The court this device scores, or null (a spectator, a TV, another court's device). */
function ownCourt():string|null{
  const court=selectCurrentCourt(getState());
  return court&&isCourtScorekeeper(court)&&ksmSessionRole!=='spectator'&&!isTvSession()?court:null;
}
/** The match on this court's screen has begun, or this device has work on it: it is finished before the court goes elsewhere. */
export function ksmCurrentMatchBusy():boolean{
  const list=selectMatches(getState())||[],m=list[selectCurrentIndex(getState())];if(!m||m.done)return false;
  const key=KSMEngine.matchCourtKey(m);
  // A team pairing is one match: between two of its bouts it is under way.
  return ksmShownMatchInUse()||(claimIsMine(m.scoredBy)&&claimIsFresh(m.scoredBy))||list.some(x=>x===m||(key&&KSMEngine.matchCourtKey(x)===key)?KSMEngine.matchStarted(x):false);
}
/** Whether a moved unit is still to be played on `court`. */
export function ksmWaitsOnCourt(unit:MoveUnit|undefined,court:string):unit is MoveUnit{return !!unit&&unit.open&&!unit.started&&unit.at===court}

/** What the court screen shows (updateUndoButton() sends it with the court's buttons); null: nothing. */
export function ksmMovedNotices():{notices:MovedNotice[],blocked:boolean}|null{
  const court=cloudSession.tournamentId?ownCourt():null;if(!court)return null;
  const moved=movedTo(court);
  let seen=storedList('device',seenKey(court));
  if(!seen){
    // The first time this device has the court open, with the tournament's matches loaded.
    if(document.getElementById('score')?.classList.contains('hidden')!==false||!Object.keys(selectAllMatches(getState())||{}).length)return null;
    storeList('device',seenKey(court),seen=moved);
  }
  const told=seen,own=new Set(ownMoves().filter(m=>m.court===court).map(m=>moveId(m.division,m.key)));
  const fresh=moved.filter(x=>!told.includes(x)&&!own.has(x)).map(x=>JSON.parse(x) as [string,string]);
  if(!fresh.length)return null;
  const cs=selectCourtState(getState())?.[court],notices:MovedNotice[]=[];
  for(const division of new Set(fresh.map(([d])=>d))){
    const units=[...ksmMoveUnits(division).values()],keys=new Set(fresh.filter(([d])=>d===division).map(([,key])=>key));
    const floor=cs?.division===division?KSMEngine.matchCourtKey(selectAllMatches(getState())?.[division]?.[cs.index]):'';
    const waiting=units.filter(u=>keys.has(u.key)&&u.key!==floor&&ksmWaitsOnCourt(u,court)),first=waiting[0];if(!first)continue;
    notices.push({division,divisionName:ksmDivisionName(division),key:first.key,count:waiting.length,white:first.white,red:first.red,
      after:units.slice(0,units.indexOf(first)).filter(u=>u.open&&u.playable&&u.at===court).length,open:selectCurrentDivision(getState())===division});
  }
  return notices.length?{notices,blocked:ksmCurrentMatchBusy()}:null;
}
/** "Dismiss": every move the notice stands for is seen on this device. */
export function ksmDismissMovedNotices(){
  const court=selectCurrentCourt(getState());if(!court||!cloudSession.tournamentId)return;
  storeList('device',seenKey(court),movedTo(court));updateUndoButton();
}

/** A move that is gone is told again when it is made again. */
function ksmForgetSeenMoves(){
  for(const court of ['A','B']){
    const seen=storedList('device',seenKey(court));if(!seen)continue;
    const now=new Set(movedTo(court)),kept=seen.filter(x=>now.has(x));
    if(kept.length!==seen.length)storeList('device',seenKey(court),kept);
  }
}
/** What moveMatches() moved from this tab, with each unit's court and entry before the move. */
export function ksmNoteOwnMoves(moves:OwnMove[]){
  if(!cloudSession.tournamentId)return;
  const now=new Set(moves.map(m=>moveId(m.division,m.key)));
  storeList('tab',ownMovesKey(),[...ownMoves().filter(m=>!now.has(moveId(m.division,m.key))),...moves]);
  ksmForgetSeenMoves();
}
/**
 * After the tournament is loaded or updated from elsewhere (applyTournamentPayload()): moves that are gone are forgotten. A
 * live update that took this tab's own move back because the match had begun says so; a conflict in this device's own save
 * has its own notice (noteMergeConflicts()).
 */
export function ksmMovesAfterLoad(source?:string){
  if(!cloudSession.tournamentId)return;
  ksmForgetSeenMoves();
  const own=ownMoves(),kept=own.filter(m=>movedEntry(m)===m.court);
  if(kept.length===own.length)return;
  storeList('tab',ownMovesKey(),kept);
  if(source!=='live sync')return;
  const refused=own.filter(m=>{
    if(kept.includes(m)||(movedEntry(m)??null)!==m.before)return false;
    return (selectAllMatches(getState())?.[m.division]||[]).some(x=>KSMEngine.matchCourtKey(x)===m.key&&x.court===m.from&&(KSMEngine.matchStarted(x)||claimIsFresh(x.scoredBy)));
  });
  if(!refused.length)return;
  const from=[...new Set(refused.map(m=>m.from))].join(' and ');
  showKsmToast(`Not moved: ${refused.length===1?`${refused[0]!.white} vs ${refused[0]!.red} was`:`${refused.length} matches were`} already being played on Court ${from}.`,8000,true);
}
