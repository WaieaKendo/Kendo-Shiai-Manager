// A name or dojo corrected in Registration after the draw follows into the division's pools, bracket, matches, results and Undo
// lists (#15; the rules and the record a save conflict replays are app/engine/name-corrections.ts).
import * as KSMEngine from '../../engine/index.ts';
import {getState,holdNotifications,selectTournament} from '../../store/index.ts';
import {ksmSetCourtHistories} from '../court/court-history-store.ts';
import {ksmSetAllMatches} from '../court/match-writes.ts';
import {ksmSetDraw} from '../engine/structure-store.ts';
import {showKsmToast} from '../sync/cloud-realtime-save-and-load.ts';
import {ksmDivisionName} from './team-divisions.ts';
import {ksmPersonAt} from './people-store.ts';

type Follow={value:unknown,after?:()=>void}|null;
/** What runs once the corrected row is saved: the draw and all made from it. */
function ksmFollowCorrection(st:any,division:string,from:KSMEngine.PersonName,to:KSMEngine.PersonName,told:string){
  const c={id:`${Date.now().toString(36)}:${Math.random().toString(36).slice(2,10)}`,division,from,to};
  const {competitors,teams,allMatches,courtActionHistory,courtRedoHistory,courtUndoLog,...rest}=KSMEngine.correctedState(st,c) as any;
  holdNotifications(()=>{
    ksmSetDraw('drawEntriesUpdated',rest);
    if(allMatches)ksmSetAllMatches(allMatches);
    ksmSetCourtHistories('historyNormalized',Object.fromEntries(Object.entries({courtActionHistory,courtRedoHistory,courtUndoLog}).filter(([,v])=>v)) as any);
  });
  showKsmToast(told,6000);
}

/**
 * For a player's row about to change (`key`, `value`): the value to save and what to run after that. Null when a drawn
 * player would lose the name the matches know them by (an empty name, or another player's): the row stays as it is, told.
 */
export function ksmNameCorrection(index:number,key:string,value:unknown):Follow{
  const st=selectTournament(getState()) as any,row=ksmPersonAt('competitor',index) as {name?:string,dojo?:string,division?:string}|undefined;
  if(!row?.division||!row.name||(key!=='name'&&key!=='dojo'))return {value};
  const from={name:row.name,dojo:row.dojo||''},text=String(value??'').trim(),to={...from,[key]:text},division=row.division;
  if(KSMEngine.correctionError(st,{division,from,to:from})==='none'||KSMEngine.drawnPersonRow(st,division,from)!==index)return {value};// not in the draw
  if(text===from[key as 'name'|'dojo'])return {value:text};
  if(!to.name){showKsmToast(`${from.name} is in the draw of ${ksmDivisionName(division)}, so the name cannot be empty.`,10000,true);return null}
  if(KSMEngine.correctionError(st,{division,from,to})==='taken'){showKsmToast(`${from.name} was not changed: ${ksmDivisionName(division)} already has a player named ${to.name}.`,10000,true);return null}
  return {value:text,after:()=>ksmFollowCorrection(st,division,from,to,key==='name'?`${from.name} is now ${to.name} in the draw, matches and results too.`:`${to.name}'s dojo is changed in the draw and matches too.`)};
}
/** The same for a team's name (#345). */
export function ksmTeamNameCorrection(index:number,value:unknown):Follow{
  const st=selectTournament(getState()) as any,row=ksmPersonAt('team',index) as {team?:string,teamDivisionId?:string}|undefined;
  if(!row?.team)return {value};
  const division=row.teamDivisionId||'Team Tournament',from={name:row.team,dojo:'',team:true as const},to={...from,name:String(value??'').trim()};
  if(KSMEngine.correctionError(st,{division,from,to:from})==='none'||KSMEngine.drawnPersonRow(st,division,from)!==index)return {value};// not in the draw
  if(to.name===from.name)return {value:to.name};
  if(!to.name){showKsmToast(`${from.name} is in the draw of ${ksmDivisionName(division)}, so the name cannot be empty.`,10000,true);return null}
  if(KSMEngine.correctionError(st,{division,from,to})==='taken'){showKsmToast(`${from.name} was not changed: ${ksmDivisionName(division)} already has a team named ${to.name}.`,10000,true);return null}
  return {value:to.name,after:()=>ksmFollowCorrection(st,division,from,to,`${from.name} is now ${to.name} in the draw, matches and results too.`)};
}
