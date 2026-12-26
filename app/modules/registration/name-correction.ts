// A name or dojo corrected in Registration after the draw follows into the division's pools, bracket, matches, results and Undo
// lists (#15; the rules and the record a save conflict replays are app/engine/name-corrections.ts).
import * as KSMEngine from '../../engine/index.ts';
import {getState,holdNotifications,selectTournament} from '../../store/index.ts';
import {ksmSetCourtHistories} from '../court/court-history-store.ts';
import {ksmSetAllMatches} from '../court/match-writes.ts';
import {ksmSetDraw} from '../engine/structure-store.ts';
import {showKsmToast} from '../sync/cloud-realtime-save-and-load.ts';
import {ksmPersonAt} from './people-store.ts';

/** For a player's row about to change (`key`, `value`): what to run once it has. */
export function ksmNameCorrection(index:number,key:string,value:unknown):()=>void{
  const row=ksmPersonAt('competitor',index) as {name?:string,dojo?:string,division?:string}|undefined,none=()=>{};
  if(!row?.division||!row.name||(key!=='name'&&key!=='dojo')||String(value??'')===String(row[key]??''))return none;
  const from={name:row.name,dojo:row.dojo||''},to={...from,[key]:String(value??'').trim()},division=row.division;
  const error=KSMEngine.correctionError(selectTournament(getState()) as any,{division,from,to});
  if(error==='taken')return ()=>showKsmToast(`The matches keep the name ${from.name}: ${division} already has a player named ${to.name}.`,10000,true);
  if(error)return none;
  return ()=>{
    const c={id:`${Date.now().toString(36)}:${Math.random().toString(36).slice(2,10)}`,division,from,to};
    const {allMatches,courtActionHistory,courtRedoHistory,courtUndoLog,...rest}=KSMEngine.correctedState(selectTournament(getState()) as any,c) as any;
    holdNotifications(()=>{
      ksmSetDraw('drawEntriesUpdated',rest);
      if(allMatches)ksmSetAllMatches(allMatches);
      ksmSetCourtHistories('historyNormalized',Object.fromEntries(Object.entries({courtActionHistory,courtRedoHistory,courtUndoLog}).filter(([,v])=>v)) as any);
    });
    showKsmToast(key==='name'?`${from.name} is now ${to.name} in the draw, matches and results too.`:`${to.name}'s dojo is changed in the draw and matches too.`,6000);
  };
}
