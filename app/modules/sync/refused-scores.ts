// The bracket scores of this device a save conflict does not keep (#305, #316): which ones, what is left of the bracket
// without them, and what the scorekeeper is told. rebaseLocalPayloadOnRecord() (sync-state-and-rebase.ts) replays this
// device's actions, asks strayBouts() (app/engine/stray-bouts.ts) whose players did not get there, and replays again
// without every action that scored those matches, so an action is saved whole or not at all. Pools' matches are not judged here.
import {claimHeldByOther} from '../court/match-claim.ts';
import {ksmSetDivisionMatches,ksmUpdateMatches} from '../court/match-writes.ts';
import type {MatchUpdate} from '../court/match-writes.ts';
import {ksmPutPlaces} from '../registration/grand-champion.ts';
import {ksmDivisionName} from '../registration/team-divisions.ts';
import {MATCH_RESULT_FIELDS,historyEntryIdentity,ksmRedrawnBracketOf,matchHasSyncIdentity,matchSyncIdentity} from './sync-state-and-rebase.ts';
import {ksmOwnHistoryEntry} from './two-tabs.ts';
import * as KSMEngine from '../../engine/index.ts';

/**
 * A bracket match with scores of this device the server copy does not have. `here`: the match on this device; `live`: false
 * when all of them were undone here again (only a Redo is left); `wasDone` / `wasWinner`: its result before the first of them.
 */
type PendingScore={div:string;id:string;here:any;live:boolean;wasDone?:boolean;wasWinner?:string};
/** Why it is not kept: another device scores the match, finished it with another result, or other players are in it now. */
type RefusedScore=PendingScore&{why:'held'|'finished'|'changed'};
/** By division and match (ksmScoreKey()). */
export type RefusedScores=Map<string,RefusedScore>;
export function ksmScoreKey(b:{div:string;id:string}){return `${b.div}\u0000${b.id}`}

/** The bracket matches a court action, or an Undo/Redo log entry, scores: one row per result field. `was`: the field before it. */
function ksmScoresOf(entry?,localState?):{div:string;id:string;here:any;field:string;was:any}[]{
  const ops=entry?.matchOps||{},undo=entry?.kind==='UNDO';
  // A division replayed by identity (matchOps) has its scores there; its index patches name shifted matches.
  const rows=[...(entry?.patches||[]).filter(p=>!Object.hasOwn(ops,p?.path?.[1])).map(p=>[p,undo?p.after:p.before]),...Object.values(ops).flatMap((op:any)=>op?.patches||[]).map(p=>[p,p.before])];
  return rows.flatMap(([patch,was])=>{
    const [top,div,index,field]=patch?.path||[];
    if(top!=='allMatches'||typeof index!=='number'||!MATCH_RESULT_FIELDS.has(field))return [];
    const list=localState?.allMatches?.[div]||[],id=patch.matchIdentity||matchSyncIdentity(list[index]),here=id&&list.find(m=>matchHasSyncIdentity(m,id));
    return here&&KSMEngine.isBracketBout(here)?[{div,id:matchSyncIdentity(here),here,field,was}]:[];
  });
}
/** Whether an action (or Undo/Redo) scores a refused match: it is then left out whole. */
export function ksmScoresRefused(entry,refused:RefusedScores,localState){return refused.size>0&&ksmScoresOf(entry,localState).some(s=>refused.has(ksmScoreKey(s)))}

/** The pending scores of `courts` (each its actions and Undo/Redo log, not saved yet), in the order they were made. */
export function ksmPendingScores(courts:{court:string;actions:any[];undoLog:any[]}[],localState,serverState):PendingScore[]{
  const out=new Map<string,PendingScore>();
  const steps=courts.flatMap(({court,actions,undoLog})=>{
    const saved=new Set(['courtActionHistory','courtRedoHistory'].flatMap(k=>(serverState?.[k]?.[court]||[]).map(historyEntryIdentity)));
    const undone=(localState?.courtRedoHistory?.[court]||[]).filter(e=>e?.format==='patch-v1'&&ksmOwnHistoryEntry(e)&&!saved.has(historyEntryIdentity(e)));
    return [...actions.map(entry=>({entry,live:true})),...undoLog.map(entry=>({entry,live:saved.has(entry.target)})),...undone.map(entry=>({entry,live:false}))];
  }).sort((a,b)=>String(a.entry.when||'').localeCompare(String(b.entry.when||'')));
  steps.forEach(({entry,live})=>{
    if(ksmRedrawnBracketOf(entry,localState,serverState))return;// #118 has its own rule and notice
    ksmScoresOf(entry,localState).forEach(({div,id,here,field,was})=>{
      const key=ksmScoreKey({div,id}),b=out.get(key)||{div,id,here,live:false};
      out.set(key,b);if(!live)return;
      b.live=true;
      if(field==='done'&&b.wasDone===undefined)b.wasDone=was===true;
      if(field==='completedResult'&&b.wasWinner===undefined)b.wasWinner=was?.winner||'';
    });
  });
  return [...out.values()];
}
const ksmMatchIn=(st,{div,id}:{div:string;id:string})=>(st?.allMatches?.[div]||[]).find(m=>matchHasSyncIdentity(m,id));
/**
 * The scores refused for what the server copy has on the match itself: another device holds it, or finished it with another
 * result. The first saved result stands, but not over a result this device had and changed on purpose: its first action here
 * started from that result, or the copy it last loaded (`baseState`) has it, so the match was reopened here. Without that
 * copy (a reload), a match that was ever reopened counts as one. With other names on the match there, the notice says the players changed.
 */
export function ksmRefusedByServer(pending:PendingScore[],serverState,baseState):RefusedScores{
  const out:RefusedScores=new Map();
  pending.forEach(b=>{
    const there=ksmMatchIn(serverState,b);if(!there)return;
    const sides=KSMEngine.boutSides,same=JSON.stringify(sides(there))===JSON.stringify(sides(b.here)),won=KSMEngine.winningSide;
    if(claimHeldByOther(there)){out.set(ksmScoreKey(b),{...b,why:same?'held':'changed'});return}
    // The same side won on both: the bracket decides whether it is the same player (ksmStrayScores()).
    if(!there.done||(b.here.done&&won(b.here)===won(there)))return;
    const base=baseState&&ksmMatchIn(baseState,b);
    if((b.wasDone&&(!b.wasWinner||b.wasWinner===KSMEngine.winnerOf(there)))||(baseState?base?.done&&won(base)===won(there):b.here.winner===''))return;
    // A grand champion's walkover there is a player who withdrew (Setup), not a match someone scored.
    const points=[...(there.wp||[]),...(there.rp||[])],withdrawn=KSMEngine.isGrandChampionId(b.div)&&points.length>0&&points.every(p=>p==='F');
    out.set(ksmScoreKey(b),{...b,why:withdrawn||!same?'changed':'finished'});
  });
  return out;
}
function ksmBracketCopy(st,div:string){
  return {matches:st?.allMatches?.[div]||[],teamFormat:(st?.teamDivisions||[]).find(d=>d.id===div)?.teamFormat,
    ...Object.fromEntries(['singleElimNodes','singleElimComps','championshipNodes','brackets','pools','teamBracketNodes','teamElimTeams'].map(k=>[k,st?.[k]?.[div]]))} as import('../../engine/index.ts').BracketCopy;
}
/** The scores refused because the merged copy's bracket sends other players to the match, or its draw has no such match any more. */
export function ksmStrayScores(rebasedState,serverState,localState,pending:PendingScore[],refused:RefusedScores):RefusedScore[]{
  const left=pending.filter(b=>!refused.has(ksmScoreKey(b)));
  return [...new Set(left.map(b=>b.div))].flatMap(div=>{
    const mine=left.filter(b=>b.div===div),stray=KSMEngine.strayBouts(div,ksmBracketCopy(rebasedState,div),ksmBracketCopy(serverState,div),ksmBracketCopy(localState,div),mine.map(b=>b.id));
    // A grand champion's match is not added to another draw (resolveRebasePatch()).
    return mine.filter(b=>stray.includes(b.id)||(b.live&&KSMEngine.isGrandChampionId(div)&&!ksmMatchIn(rebasedState,b))).map(b=>({...b,why:'changed' as const}));
  });
}
/**
 * The merged copy's brackets once the refused scores are left out: filled again in every division this device scored, as a kept
 * score can have been made next to a refused one (the match it feeds was "ready", or got its teams, only on this device; also
 * at the next conflict, when only the kept one is replayed). A kept match both players did reach, though the server copy had not written them on it yet, gets their names.
 */
export function ksmSettleBrackets(rebasedState,serverState,pending:PendingScore[],refused:RefusedScores){
  pending.filter(b=>b.live&&!refused.has(ksmScoreKey(b))&&!b.here.teamNodeId).forEach(b=>{
    const m=ksmMatchIn(rebasedState,b);if(!m||(m.white&&m.red))return;
    const set={...(m.white?{}:{white:b.here.white,wdojo:b.here.wdojo}),...(m.red?{}:{red:b.here.red,rdojo:b.here.rdojo})};
    ksmUpdateMatches(b.div,[{index:rebasedState.allMatches[b.div].indexOf(m),set}] as MatchUpdate[],rebasedState);
  });
  new Set([...pending.filter(b=>b.live),...refused.values()].map(b=>b.div)).forEach(div=>{
    const copy=ksmBracketCopy(rebasedState,div);
    if(copy.singleElimNodes?.length&&copy.singleElimComps?.length)ksmPutPlaces(rebasedState,div,[]);
    if(copy.championshipNodes?.length)ksmUpdateMatches(div,KSMEngine.championshipSides(div,copy) as MatchUpdate[],rebasedState);
    if(copy.teamBracketNodes?.length&&copy.teamElimTeams?.length){
      const {nodes,matches}=KSMEngine.settledTeamBracket(div,copy,ksmBracketCopy(serverState,div));
      ksmSetDivisionMatches(div,matches as any,rebasedState);rebasedState.teamBracketNodes[div]=nodes;
    }
  });
}
/** Takes this device's actions on refused matches off the Undo and Redo lists and the Undo log: a later conflict must not replay them. */
export function ksmForgetRefusedScores(rebasedState,refused:RefusedScores,localState){
  if(!refused.size)return;
  for(const c of ['A','B']){
    const mine=['courtActionHistory','courtRedoHistory','courtUndoLog'].flatMap(k=>localState?.[k]?.[c]||[]).filter(e=>ksmOwnHistoryEntry(e)&&ksmScoresRefused(e,refused,localState));
    const gone=new Set(mine.map(e=>e.target||historyEntryIdentity(e)));
    for(const key of ['courtActionHistory','courtRedoHistory','courtUndoLog'])if(Array.isArray(rebasedState[key]?.[c]))
      rebasedState[key][c]=rebasedState[key][c].filter(e=>!gone.has(e.target||historyEntryIdentity(e)));
  }
}
/** One sentence per lost score. Points that were undone here again are no loss: named only next to a real one in that division, as their Redo goes too.
 * After four sentences the other matches are only listed: a whole bracket scored offline must still fit the notice. */
export function ksmRefusedScoreTexts(refused:RefusedScores):string[]{
  const all=[...refused.values()],told=all.filter(b=>b.live||all.some(x=>x.live&&x.div===b.div));
  const pair=({here})=>`${here.white||'TBD'} vs ${here.red||'TBD'}`,more=told.slice(4);
  return [...told.slice(0,4).map(b=>{
    const {div,why}=b,name=ksmDivisionName(div),match=pair(b);
    if(why==='held')return `${name}: ${match} is being scored on another device, so this court's score was not saved.`;
    if(why==='finished')return `${name}: ${match} was already finished on another device, so this court's result was not saved.`;
    return `${name}: the players changed on another device, so this court's score for ${match} was not saved.`;
  }),...(more.length?[`Also not saved: ${more.map(pair).join(', ')}.`]:[])];
}
