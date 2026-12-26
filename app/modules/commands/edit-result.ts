// Edit a finished result (#13, 1.8): the score of any finished match, in a bracket, a pool or a team match, is corrected
// without playing it again, by staff and scorekeepers. The rules are the engine's (app/engine/edit-result.ts): what follows
// from the match is settled, and an edit that a started match depends on is refused. Not a court action: Undo never touches it.
import {getState,holdNotifications} from '../../store/index.ts';
import {selectAllMatches,selectCourtState,selectCurrentCourt,selectCurrentDivision,selectCurrentIndex,selectGrandChampions,selectSingleElimComps,selectSingleElimNodes,selectTeamBracketNodes} from '../selectors.ts';
import {state} from '../app-state.ts';
import {criticalAutoSave} from '../sync/cloud-session-and-autosave.ts';
import {matchSyncIdentity} from '../sync/sync-state-and-rebase.ts';
import {ksmEditCopy,ksmEditRules} from '../sync/edited-results.ts';
import {ksmForgetBoutHistory} from '../court/court-history-store.ts';
import {ksmMoveCourtPointers} from '../court/court-pointers-store.ts';
import {loadScoreFromMatch} from '../court/court-scoring-and-history.ts';
import {findNextForCourt} from '../court/court-match-order.ts';
import {ksmOnMovedCourts} from '../court/match-courts-store.ts';
import {ksmSetDivisionMatches} from '../court/match-writes.ts';
import {syncIndividualSingleElim} from '../court/split-court-templates.ts';
import {renderAll} from '../court/court-context-and-pool-editing.ts';
import {ksmShowMatch} from '../device-actions.ts';
import {syncChampionshipTemplate} from '../engine/engine-championship.ts';
import {eligibleIndividuals,teamBracketPlaces} from '../engine/engine-pools.ts';
import {specificMatchSideLabel} from '../engine/engine-single-elim.ts';
import {normalizeIndividualPoolTiebreakOrderInState} from '../engine/engine-standings-and-tiebreaks.ts';
import {syncTeamBracket} from '../engine/engine-team-matches.ts';
import {ksmAdvanceBracket,ksmNodesWithWinners} from '../engine/structure-store.ts';
import {ksmDivisionName} from '../registration/team-divisions.ts';
import * as KSMEngine from '../../engine/index.ts';
import type {EditedScore} from '../../engine/index.ts';
import {canReopenRole} from './bracket.ts';
import {OK,refuse} from './result.ts';
import type {CommandResult} from './result.ts';

/** A finished match as the editor lists it. `seen`: its result now, given back when saving. */
export type EditableResult={id:string;label:string;white:string;red:string;score:EditedScore;seen:string;winnerNeeded:boolean};
export type ResultEditPreview={ok:boolean;/** Why not, or who wins. */text:string;/** What else changes. */changes:string[]};

function editedMatchesOf(div:string){return (selectAllMatches(getState())?.[div]||[]) as any[]}
function editedScoreOf(m:any):EditedScore{return {wp:[...(m.wp||[])],rp:[...(m.rp||[])],wt:Number(m.wt||0),rt:Number(m.rt||0)}}
function seenOf(m:any){return JSON.stringify([editedScoreOf(m),KSMEngine.editedAtOf(m)])}
function sameScore(a:EditedScore,b:EditedScore){return JSON.stringify([a.wp,a.rp,a.wt,a.rt])===JSON.stringify([b.wp,b.rp,b.wt,b.rt])}
function winnerNeeded(m:any){return KSMEngine.editedScoreError(m,{wp:[],rp:[],wt:0,rt:0})==='tie'}

function resultLabel(m:any):string{
  if(m.teamPair){
    const round=m.roundRobinTiebreak?'':m.teamNodeId?m.pool:'';
    return [round,`${m.teamWhite} vs ${m.teamRed}`,m.position].filter(Boolean).join(' · ');
  }
  if(m.elimNodeId||m.champNodeId)return `${m.position||'Match'}${['Final','Third Place'].includes(m.position)?'':` ${Number(m.bracketSlot||0)+1}`}`;
  return `Pool ${m.pool}${m.tiebreak?' · Tiebreak':''}`;
}
/** The finished matches of a division this session may edit; none for a spectator. */
export function editableResults(div:string):EditableResult[]{
  if(!canReopenRole())return [];
  return editedMatchesOf(div).filter(m=>m?.done&&matchSyncIdentity(m)).map(m=>({id:matchSyncIdentity(m),label:resultLabel(m),white:String(specificMatchSideLabel(m,'white')),red:String(specificMatchSideLabel(m,'red')),
    score:editedScoreOf(m),seen:seenOf(m),winnerNeeded:winnerNeeded(m)}));
}
export function ksmCanEditResults(div:string):boolean{return canReopenRole()&&editedMatchesOf(div).some(m=>m?.done)}
function sidesText(m:any){const {white,red}=m.teamPair?{white:m.teamWhite,red:m.teamRed}:{white:m.white,red:m.red};return `${white||'TBD'} vs ${red||'TBD'}`}

function editPlanFor(div:string,id:string,score:EditedScore,seen?:string){
  const index=editedMatchesOf(div).findIndex(m=>matchSyncIdentity(m)===id),m=editedMatchesOf(div)[index];
  if(!m?.done||(seen!==undefined&&seen!==seenOf(m)))return {error:'This match was changed on another device. Look at it again.'};
  const wrong=KSMEngine.editedScoreError(m,score);
  if(wrong)return {error:wrong==='tie'?'This match needs a winner.':'A match has at most two points, and two for one side only.'};
  if(sameScore(editedScoreOf(m),score))return {error:''};
  const before=ksmEditCopy(state,div),{edited,settled}=KSMEngine.planResultEdit(div,before,index,score,new Date().toISOString(),ksmEditRules(div));
  if(settled.ok===false)return {error:`${sidesText(settled.later)} has started and depends on this result.${m.elimNodeId||m.champNodeId?' Use "Reopen this match" to play both again.':' It cannot be changed any more.'}`};
  return {index,m,edited:edited as any,matches:settled.matches as any[],before};
}
/** What saving this score would do, or why it cannot be saved ('' when nothing has changed yet). Writes nothing. */
export function previewResultEdit(div:string,id:string,score:EditedScore,seen?:string):ResultEditPreview{
  if(!canReopenRole())return {ok:false,text:'Only staff can change a result.',changes:[]};
  const p=editPlanFor(div,id,score,seen);
  if('error' in p)return {ok:false,text:p.error!,changes:[]};
  const was=KSMEngine.winnerOf(p.m),now=KSMEngine.winnerOf(p.edited),name=(w:string)=>w==='Hikiwake'?'Draw (hikiwake)':`${w} wins`;
  const after={...p.before,matches:p.matches},changes=KSMEngine.changedSides(div,p.before,after)
    .map(c=>`${c.round}: ${c.now||'open again'}${c.was?` instead of ${c.was}`:''}`);
  const gone=p.before.matches.filter(x=>x!==p.m&&!p.matches.includes(x)&&!x.teamNodeId).length,made=p.matches.filter(x=>x!==p.edited&&!p.before.matches.includes(x)).length;
  if(!p.edited.elimNodeId&&!p.edited.champNodeId&&!p.edited.tiebreak)changes.unshift(p.edited.teamPair?'The team result is counted again.':`The standings of Pool ${p.edited.pool} are counted again.`);
  if(gone)changes.push(`${gone===1?'A match that is':`${gone} matches that are`} not needed any more ${gone===1?'goes':'go'}.`);
  if(made)changes.push(`${made===1?'A new match is':`${made} new matches are`} needed.`);
  if(((selectGrandChampions(getState())||[]) as any[]).some(g=>(g.sources||[]).includes(div)))changes.push('If the winner of this division changes, the grand champion match follows. Once that player has a score there, Setup asks what to do.');
  return {ok:true,text:was===now?`${name(now)}, as before.`:`${name(now)}. Before: ${name(was).replace(/^D/,'d')}.`,changes};
}

/** Each court's open match of `div`, to find it again after the list has changed. */
function openMatches(div:string){
  const list=editedMatchesOf(div);
  return {shown:selectCurrentDivision(getState())===div?list[selectCurrentIndex(getState())]:null,
    courts:KSMEngine.COURTS.filter(c=>selectCourtState(getState())?.[c]?.division===div).map(c=>({c,open:list[selectCourtState(getState())[c]!.index]}))};
}
function putCourtsBack(div:string,before:ReturnType<typeof openMatches>){
  const at=(open:any,c:string)=>{
    const next=findNextForCourt(c,div,0),index=open&&!open.done?KSMEngine.matchIndexIn(editedMatchesOf(div),open):-1;
    return index>=0&&KSMEngine.individualMatchReady(editedMatchesOf(div)[index])?index:next.index;
  };
  const courtState=Object.fromEntries(before.courts.map(({c,open})=>[c,{division:div,index:at(open,c)}]));
  if(before.courts.length)ksmMoveCourtPointers('pointersResolved',{courtState} as any);
  if(selectCurrentDivision(getState())!==div)return;
  const index=at(before.shown,String(selectCurrentCourt(getState())||'A')),now=editedMatchesOf(div)[index];
  ksmShowMatch(index);
  if(!before.shown||before.shown.done||matchSyncIdentity(now)!==matchSyncIdentity(before.shown))loadScoreFromMatch(now);
}
/** The later rounds again from the matches: the nodes remember each winner, and without them the sync finds every one. */
function syncRounds(div:string){
  const cleared=(nodes:any[])=>ksmNodesWithWinners(nodes,nodes.map((_n,index)=>({index,winner:null})));
  const elim=(selectSingleElimNodes(getState())?.[div]||[]) as any[],team=(selectTeamBracketNodes(getState())?.[div]||[]) as any[];
  if(elim.length){
    ksmAdvanceBracket(div,'singleElimNodes',elim,cleared(elim));
    syncIndividualSingleElim(div,editedMatchesOf(div) as any,(selectSingleElimComps(getState())?.[div]||eligibleIndividuals(div).filter((c:any)=>c.name)) as any);
  }
  if(team.length){ksmAdvanceBracket(div,'teamBracketNodes',team,cleared(team));syncTeamBracket(div,editedMatchesOf(div) as any,teamBracketPlaces(div) as any)}
  syncChampionshipTemplate(div);
}
/**
 * After an Undo or Redo in `div`: the entry holds what followed when it was made, before a result was corrected (a team match's
 * winner, a pool that needed no tiebreak then), so a division with a corrected result is settled again.
 */
export function ksmSettleAfterHistory(div:string){
  const list=editedMatchesOf(div).filter(m=>m?.done);if(!list.some(m=>KSMEngine.editedAtOf(m)))return;
  // One match of each pool and team match: a correction can change what another one of them needed.
  const corrected=[...new Map(list.map(m=>[m.teamPair?`${m.teamNodeId||''} ${m.teamPair}`:String(m.pool),matchSyncIdentity(m)])).values()];
  const open=openMatches(div);
  for(const id of corrected){
    const now=ksmEditCopy(state,div),m=now.matches.find(x=>matchSyncIdentity(x)===id),settled=m&&KSMEngine.settleEditedResult(div,now,now,m,ksmEditRules(div));
    if(!settled||settled.ok===false)continue;
    const made=settled.matches.filter(x=>!now.matches.includes(x)),placed=ksmOnMovedCourts(div,made as any[]);
    if(made.length||settled.matches.length!==now.matches.length)ksmSetDivisionMatches(div,settled.matches.map(x=>made.includes(x)?placed[made.indexOf(x)]:x) as any);
  }
  syncRounds(div);
  putCourtsBack(div,open);
}
/** Saves a corrected score. `seen`: the result the editor showed; another one now refuses, so nobody's correction is written over unseen. */
export function saveResultEdit(div:string,id:string,score:EditedScore,seen?:string):CommandResult{
  if(!canReopenRole())return refuse('not-allowed');
  const p=editPlanFor(div,id,score,seen);
  if('error' in p)return refuse(p.error||'nothing-to-do');
  const old=p.before.matches,gone=old.filter(x=>x!==p.m&&!p.matches.includes(x)),made=p.matches.filter(x=>x!==p.edited&&!old.includes(x));
  holdNotifications(()=>{
    const open=openMatches(div),ids=[p.m,...gone].map(matchSyncIdentity),placed=ksmOnMovedCourts(div,made);
    ksmForgetBoutHistory(div,ids,[p.m,...gone].map(x=>old.indexOf(x)),true,[ids[0]!]);
    ksmSetDivisionMatches(div,p.matches.map(x=>made.includes(x)?placed[made.indexOf(x)]:x));
    normalizeIndividualPoolTiebreakOrderInState(state,div,'result edited');
    syncRounds(div);
    putCourtsBack(div,open);
    renderAll();
  });
  criticalAutoSave(`Result changed: ${ksmDivisionName(div)}, ${sidesText(p.m)}`);
  return OK;
}
