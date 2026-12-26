// The bracket scores of this device a save conflict does not keep (#305, #316): which ones, what is left of the bracket
// without them, and what the scorekeeper is told. rebaseLocalPayloadOnRecord() (sync-state-and-rebase.ts) replays this
// device's actions, asks strayBouts() (app/engine/stray-bouts.ts) whose players did not get there, and replays again
// without every action that scored those matches, so an action is saved whole or not at all. A pool's matches are not judged
// here, but a change to one that would take the players of a match started on another device is refused too (ksmUpsets()).
import {claimHeldByOther,newClaim} from '../court/match-claim.ts';
import {ksmInsertMatches,ksmSetDivisionMatches,ksmUpdateMatches} from '../court/match-writes.ts';
import type {MatchUpdate} from '../court/match-writes.ts';
import {ksmPutPlaces} from '../registration/grand-champion.ts';
import {ksmDivisionName} from '../registration/team-divisions.ts';
import {MATCH_RESULT_FIELDS,cloneJson,historyEntryIdentity,ksmRedrawnBracketOf,matchHasSyncIdentity,matchSyncIdentity} from './sync-state-and-rebase.ts';
import {cloudSession} from './cloud-session-and-autosave.ts';
import {ksmOwnHistoryEntry} from './two-tabs.ts';
import * as KSMEngine from '../../engine/index.ts';

/**
 * A match with scores of this device the server copy does not have. `here`: the match on this device; `live`: false
 * when all of them were undone here again (only a Redo is left); `wasDone` / `wasWinner`: its result before the first of them.
 * `bring`: the server copy has nothing on it, so its result comes along as it is here when the replay lacks it (`lacks`): its
 * actions are gone from the Undo list, which keeps the last 100. `gone`: no action left, and another device has scored it.
 * `emptied`: a Reopen here cleared it.
 */
type PendingScore={div:string;id:string;here:any;live:boolean;wasDone?:boolean;wasWinner?:string;bring?:boolean;lacks?:boolean;gone?:boolean;emptied?:boolean};
/** Why it is not kept: another device scores the match, finished it with another result, other players are in it now, or it feeds a match (`later`) started there. */
type RefusedScore=PendingScore&{why:'held'|'finished'|'changed'|'started';later?:any};
/** A match an Undo or an action of this device (`by`) took out of the merged copy, as it was there. */
export type TakenOut={div:string;id:string;match:any;by:any};
/** By division and match (ksmScoreKey()). */
export type RefusedScores=Map<string,RefusedScore>;
export function ksmScoreKey(b:{div:string;id:string}){return `${b.div}\u0000${b.id}`}

/** The matches a court action, or an Undo/Redo log entry, scores: one row per result field. `was`: the field before it. `gone`: only the ones no longer on this device (a next bout undone here). */
function ksmScoresOf(entry?,localState?,gone=false):{div:string;id:string;here:any;field:string;was:any}[]{
  const ops=entry?.matchOps||{},undo=entry?.kind==='UNDO';
  // A division replayed by identity (matchOps) has its scores there; its index patches name shifted matches.
  const rows=[...(entry?.patches||[]).filter(p=>!Object.hasOwn(ops,p?.path?.[1])).map(p=>[p,undo?p.after:p.before]),...Object.values(ops).flatMap((op:any)=>op?.patches||[]).map(p=>[p,p.before])];
  return rows.flatMap(([patch,was])=>{
    const [top,div,index,field]=patch?.path||[];
    if(top!=='allMatches'||typeof index!=='number'||!MATCH_RESULT_FIELDS.has(field))return [];
    const list=localState?.allMatches?.[div]||[],id=patch.matchIdentity||matchSyncIdentity(list[index]),here=id&&list.find(m=>matchHasSyncIdentity(m,id));
    return gone?(here||!id?[]:[{div,id,here,field,was}]):here?[{div,id:matchSyncIdentity(here),here,field,was}]:[];
  });
}
/** Whether an action (or Undo/Redo) scores a refused match: it is then left out whole. */
export function ksmScoresRefused(entry,refused:RefusedScores,localState){return refused.size>0&&[false,true].some(gone=>ksmScoresOf(entry,localState,gone).some(s=>refused.has(ksmScoreKey(s))))}

/** The pending scores of `courts` (each its actions and Undo/Redo log, not saved yet), in the order they were made. */
export function ksmPendingScores(courts:{court:string;actions:any[];undoLog:any[]}[],localState,serverState,baseState):PendingScore[]{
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
  // A result with an action on the Undo list that is not one of the pending ones (another device's, or an older one) is not aged out.
  const pendingIds=new Set(courts.flatMap(c=>c.actions.map(historyEntryIdentity))),listed=new Set(KSMEngine.COURTS.flatMap(c=>localState?.courtActionHistory?.[c]||[])
    .filter(e=>!pendingIds.has(historyEntryIdentity(e))).flatMap(e=>ksmScoresOf(e,localState).map(ksmScoreKey)));
  ksmAgedScores(localState,serverState,baseState).filter(b=>!listed.has(ksmScoreKey(b))).forEach(b=>{
    const known=out.get(ksmScoreKey(b));
    if(!known?.live)out.set(ksmScoreKey(b),b);else if(b.bring)known.bring=true;
  });
  return [...out.values()];
}
function ksmMatchIn(st,{div,id}:{div:string;id:string}){return (st?.allMatches?.[div]||[]).find(m=>matchHasSyncIdentity(m,id))}
/**
 * The matches scored here since the copy this device last loaded (`baseState`). The Undo list keeps the last 100 actions, so
 * after a long time offline the replay alone would lose the first ones, and the later rounds with them. A result is brought
 * along only when it is certain that the server never had it and nobody touched the match; in doubt it is left to the replay:
 * nothing without that copy, after a save of this device landed unseen (ksmSaveLanded()), or in a division drawn again.
 */
function ksmAgedScores(localState,serverState,baseState):PendingScore[]{
  if(!baseState)return [];
  const landed=ksmSaveLanded(localState,serverState,baseState);
  // A draw made again here empties matches too: that is an edit of Setup, with its own question.
  const redrawn=(localState?.managementRevision||0)!==(baseState.managementRevision||0);
  const correctedHere=(div:string)=>localState.allMatches[div].some(m=>KSMEngine.editedAtOf(m)&&KSMEngine.editedAtOf(m)!==KSMEngine.editedAtOf(ksmMatchIn(baseState,{div,id:matchSyncIdentity(m)})));
  return Object.keys(localState?.allMatches||{}).filter(div=>[baseState,serverState].every(st=>Array.isArray(st?.allMatches?.[div]))&&ksmDrawOf(baseState,div)===ksmDrawOf(serverState,div)).flatMap(div=>localState.allMatches[div].flatMap((here,index)=>{
    const id=matchSyncIdentity(here),b={div,id,here,live:true},was=id&&ksmMatchIn(baseState,b),there=id&&ksmMatchIn(serverState,b);
    // A match missing in that copy was made here (the next round of teams, a tiebreak), or the division was drawn again.
    // Emptied here: a Reopen ("Edit result") cleared it, which is on no Undo list (#319). It comes along if nobody touched the match since.
    if(id&&was&&!here.teamNodeId&&KSMEngine.isBracketBout(here)&&!KSMEngine.matchStarted(here)&&KSMEngine.matchStarted(was)&&there&&!landed&&!redrawn&&ksmResultOf(was)===ksmResultOf(there)&&!claimHeldByOther(there)
      &&!ksmRedrawnBracketOf({patches:[{path:['allMatches',div,index,'done'],matchIdentity:id}]},localState,serverState))return [{...b,bring:true,emptied:true}];
    // (In a division with a result corrected here, also the next kachinuki bout: what made it is not on the Undo list any more, #13.)
    if(!id||!KSMEngine.matchStarted(here)||(was?ksmResultOf(was)===ksmResultOf(here):!here.teamNodeId&&!here.tiebreak&&(redrawn||!correctedHere(div))))return [];
    if(ksmRedrawnBracketOf({patches:[{path:['allMatches',div,index,'done'],matchIdentity:id}]},localState,serverState))return [];
    if(!there||ksmUntouched(was,there,here))return landed?[]:[{...b,bring:true}];
    return KSMEngine.matchStarted(there)||claimHeldByOther(there)?[{...b,gone:true}]:[];
  }));
}
const ksmResultOf=m=>JSON.stringify([!!m.done,m.wp||[],m.rp||[],m.wt||0,m.rt||0,m.winner??null,m.completedResult?.winner||'']);
/** Whether the server's copy of a match (`there`) is as this device last loaded it (`was`), and no other device holds it. A later round can have got the player there that it got here. */
function ksmUntouched(was,there,here){
  if(claimHeldByOther(there))return false;
  if(!was)return !KSMEngine.matchStarted(there);
  return ksmResultOf(was)===ksmResultOf(there)&&['white','red','teamWhite','teamRed'].every(k=>(there[k]||'')===(was[k]||'')||(!was[k]&&there[k]===here[k]));
}
/** A division's draw: its entrants, pools, nodes and drawn matches, without what scoring changes (winners, team bouts, tiebreaks) and without courts. */
function ksmDrawOf(st,div:string){
  const parts=['pools','teamPools','brackets','singleElimComps','teamElimTeams','singleElimNodes','championshipNodes','teamBracketNodes'].map(k=>st?.[k]?.[div]??null);
  const drawn=st.allMatches[div].filter(m=>!m.teamWhite&&!m.teamRed&&!m.teamNodeId&&!m.tiebreak).map(matchSyncIdentity).sort();
  return JSON.stringify([parts,drawn],(k,v)=>k==='winner'||k==='court'||k==='status'?undefined:v);
}
const KSM_HISTORY_LISTS=['courtActionHistory','courtRedoHistory'];
/** The identities of the court actions a copy lists, also the ones its Undo log names. The base copy keeps them as `courtHistoryIds` (cloudBaseSubset()). */
export function ksmHistoryIds(st):string[]{
  return KSMEngine.COURTS.flatMap(c=>[...KSM_HISTORY_LISTS.flatMap(k=>(st?.[k]?.[c]||[]).map(historyEntryIdentity)),...(st?.courtUndoLog?.[c]||[]).map(e=>e?.target||'')]);
}
/**
 * Whether a save of this device may have landed after the copy it last loaded, with the reply lost: the server copy lists an
 * action of this device, or an Undo of one, which that copy does not have. Then a match that looks untouched can be one another
 * device reopened. Also true when it cannot be told: no list of that copy, or a full one here that no longer reaches back to it.
 */
function ksmSaveLanded(localState,serverState,baseState){
  if(!baseState.courtHistoryIds&&!baseState.courtActionHistory)return true;
  const known=new Set(baseState.courtHistoryIds||ksmHistoryIds(baseState)),lists=KSMEngine.COURTS.map(c=>({c,entries:KSM_HISTORY_LISTS.flatMap(k=>serverState?.[k]?.[c]||[])}));
  const own=localState?.courtActionHistory||{},client=`${cloudSession.clientId}|`;
  return lists.some(({c,entries})=>entries.some(e=>ksmOwnHistoryEntry(e)&&!known.has(historyEntryIdentity(e)))
    ||(serverState?.courtUndoLog?.[c]||[]).some(e=>String(e?.target||'').startsWith(client)&&!known.has(e.target))
    ||(entries.length>=80&&(own[c]||[]).some(ksmOwnHistoryEntry)&&!entries.some(e=>known.has(historyEntryIdentity(e)))));
}
/** Marks the results marked `bring` that the replay did not make whole, with their players; true when there are new ones, so the replay starts over with them. */
export function ksmReplayLacks(rebasedState,pending:PendingScore[],refused:RefusedScores):boolean{
  const of=m=>JSON.stringify([!!m.done,m.wp||[],m.rp||[],m.wt||0,m.rt||0]);
  const late=pending.filter(b=>{const m=ksmMatchIn(rebasedState,b);return b.bring&&!b.lacks&&!refused.has(ksmScoreKey(b))&&(!m||of(m)!==of(b.here)||['white','red'].some(side=>!m[side]&&b.here[side]))});
  late.forEach(b=>{b.lacks=true});
  return late.length>0;
}
/** The scores of the matches a Reopen here emptied (`emptied`), or whose result was corrected here (`edited`), leave the merged copy's Undo and Redo lists, as they left this device's. */
export function ksmForgetEmptiedScores(state,pending:PendingScore[],refused:RefusedScores,edited:(b:PendingScore)=>boolean){
  pending.filter(b=>(b.emptied||edited(b))&&b.lacks&&!refused.has(ksmScoreKey(b))).forEach(b=>{
    const index=(state.allMatches?.[b.div]||[]).findIndex(m=>matchHasSyncIdentity(m,b.id));
    KSM_HISTORY_LISTS.forEach(k=>KSMEngine.COURTS.forEach(c=>{if(state[k]?.[c])state[k][c]=KSMEngine.forgetReopenedHistory(state[k][c],b.div,[b.id],[index],true,edited(b)?[b.id]:[])}));
  });
}
/**
 * A Reopen here that could not be brought along (#338: an own save landed unseen, a name corrected on another device) is told: the
 * match has its result again. Nothing without the copy this device last loaded, or after a draw made again here.
 */
export function ksmLostReopenTexts(rebasedState,serverState,localState,baseState,refused:RefusedScores):string[]{
  if(!baseState||(localState?.managementRevision||0)!==(baseState.managementRevision||0))return [];
  return Object.keys(localState?.allMatches||{}).filter(div=>![...refused.values()].some(b=>b.div===div)).flatMap(div=>(Array.isArray(localState.allMatches[div])?localState.allMatches[div]:[]).flatMap(here=>{
    const id=matchSyncIdentity(here);if(!id||!KSMEngine.isBracketBout(here)||KSMEngine.matchStarted(here))return [];
    // As a save of this device that landed unseen left it, or as it was loaded; `after` is the merged copy.
    const [was,there,after]=[baseState,serverState,rebasedState].map(st=>ksmMatchIn(st,{div,id}));
    return was&&there&&after&&KSMEngine.matchStarted(was)&&KSMEngine.matchStarted(after)&&ksmResultOf(was)===ksmResultOf(there)&&ksmResultOf(there)===ksmResultOf(after)
      ?[`${ksmDivisionName(div)}: ${after.white||'TBD'} vs ${after.red||'TBD'} was not reopened. Please reopen it again.`]:[];
  }));
}
/** Puts the results marked `lacks` on the merged copy, before the replay. A match made here (not one that is gone there) goes after the one it follows here. */
export function ksmBringAgedScores(rebasedState,localState,baseState,pending:PendingScore[],refused:RefusedScores){
  pending.filter(b=>b.lacks&&!refused.has(ksmScoreKey(b))).forEach(b=>{
    const {div,here}=b,list=rebasedState.allMatches?.[div];if(!list)return;
    const m=ksmMatchIn(rebasedState,b),was=ksmMatchIn(baseState,b),result={};
    if(m){
      if(b.emptied?ksmResultOf(was)!==ksmResultOf(m):!ksmUntouched(was,m,here))return;// a grand champion's match found only now that its places are filled
      // With the names of a later round as they are here: the bracket decides below whether they are right.
      const names=KSMEngine.isBracketBout(m)&&!b.emptied?[['white','wdojo'],['red','rdojo']].flatMap(([side,dojo])=>here[side]?[side,dojo]:[]):[];
      [...MATCH_RESULT_FIELDS,...names].forEach(k=>{if(here[k]!==undefined)result[k]=cloneJson(here[k])});
      ksmUpdateMatches(div,[{index:list.indexOf(m),set:result,remove:[...MATCH_RESULT_FIELDS].filter(k=>here[k]===undefined&&m[k]!==undefined)}] as MatchUpdate[],rebasedState);return;
    }
    if(was||KSMEngine.isGrandChampionId(div))return;
    // With the other bouts of its team match: they are made together, and a team match with some of them only would end too early.
    const mine=localState.allMatches[div],team=here.type==='teamPosition'?mine.filter(x=>x.type===here.type&&x.teamPair===here.teamPair&&x.teamNodeId===here.teamNodeId):[here];
    team.filter(x=>x===here||!ksmMatchIn(rebasedState,{div,id:matchSyncIdentity(x)})).forEach(x=>{
      const before=mine.slice(0,mine.indexOf(x)).map(matchSyncIdentity),{scoredBy,completedResult,winner,...rest}=cloneJson(x);
      const bout=x===here?{...rest,...(completedResult===undefined?{}:{completedResult}),...(winner===undefined?{}:{winner})}:{...rest,done:false,wp:[],rp:[],wt:0,rt:0};
      ksmInsertMatches(div,rebasedState.allMatches[div].findLastIndex(y=>before.includes(matchSyncIdentity(y)))+1,[bout],rebasedState);
    });
  });
}
/** Whether the last action that scored match `b` on the server copy (with `finish`: that finished it) is this device's: a save that landed though its reply was lost. */
function ksmOwnOnServer(serverState,b:{div:string;id:string},finish=false){
  // (An Undo or Redo counts: another device can have taken back what this one scored.)
  const last=KSMEngine.COURTS.flatMap(c=>[...serverState?.courtActionHistory?.[c]||[],...serverState?.courtUndoLog?.[c]||[]]).filter(e=>ksmScoresOf(e,serverState).some(s=>s.div===b.div&&s.id===b.id&&(!finish||s.field==='done')))
    .sort((x,y)=>String(x.when||'').localeCompare(String(y.when||''))).at(-1);
  return ksmOwnHistoryEntry(last);
}
/**
 * The scores refused for what the server copy has on the match itself: another device holds it, or finished it with another
 * result. The first saved result stands, but not over a result this device had and changed on purpose: its first action here
 * started from that result, the copy it last loaded (`baseState`) has it, or this device saved it itself, so the match was reopened here. Without that
 * copy (a reload), a match that was ever reopened counts as one. With other names on the match there, the notice says the players changed.
 */
export function ksmRefusedByServer(pending:PendingScore[],serverState,baseState):RefusedScores{
  const out:RefusedScores=new Map();
  pending.filter(b=>b.gone||KSMEngine.isBracketBout(b.here)).forEach(b=>{
    const there=ksmMatchIn(serverState,b);if(!there)return;
    const sides=KSMEngine.boutSides,same=JSON.stringify(sides(there))===JSON.stringify(sides(b.here)),won=KSMEngine.winningSide;
    if(claimHeldByOther(there)||(b.gone&&!there.done)){out.set(ksmScoreKey(b),{...b,why:same?'held':'changed'});return}
    // The same side won on both: the bracket decides whether it is the same player (ksmStrayScores()).
    if(!there.done||(b.here.done&&won(b.here)===won(there)))return;
    const base=baseState&&ksmMatchIn(baseState,b);
    if((b.wasDone&&(!b.wasWinner||b.wasWinner===KSMEngine.winnerOf(there)))||(baseState?base?.done&&won(base)===won(there):b.here.winner==='')||ksmOwnOnServer(serverState,b,true))return;
    // A grand champion's walkover there is a player who withdrew (Setup), not a match someone scored.
    const points=[...(there.wp||[]),...(there.rp||[])],withdrawn=KSMEngine.isGrandChampionId(b.div)&&points.length>0&&points.every(p=>p==='F');
    out.set(ksmScoreKey(b),{...b,why:withdrawn||!same?'changed':'finished'});
  });
  return out;
}
/** The take overs among the pending actions: the entry, the match and the device it was taken from. */
function ksmTakeOversIn(courts:{actions:any[]}[],localState){
  return courts.flatMap(c=>c.actions).filter(e=>/^Take over/.test(String(e?.label||''))).flatMap(entry=>(entry.patches||[]).flatMap(p=>{
    const [top,div,index,field,key]=p?.path||[];if(top!=='allMatches'||field!=='scoredBy'||key!=='clientId'||typeof index!=='number')return [];
    const id=p.matchIdentity||matchSyncIdentity(localState?.allMatches?.[div]?.[index]);return id?[{entry,from:p.before,b:{div,id}}]:[];
  }));
}
/** A take over that was not honoured leaves the lists: pending, it would take the match at the next save conflict, unasked. */
export function ksmForgetRefusedTakeOvers(rebasedState,courts:{actions:any[]}[],localState,refused:RefusedScores,serverState){
  const gone=new Set(ksmTakeOversIn(courts,localState).filter(({b})=>refused.has(ksmScoreKey(b))||ksmMatchIn(serverState,b)?.done||claimHeldByOther(ksmMatchIn(rebasedState,b)||{})).map(({entry})=>historyEntryIdentity(entry)));
  if(gone.size)for(const key of ['courtActionHistory','courtRedoHistory','courtUndoLog'])for(const c of KSMEngine.COURTS)if(Array.isArray(rebasedState[key]?.[c]))
    rebasedState[key][c]=rebasedState[key][c].filter(e=>!gone.has(e.target||historyEntryIdentity(e)));
}
/**
 * The server copy `payload` with this device as the scorer of each match it took over (confirmed on this device, not saved yet) from
 * the device whose claim is still there (#320); `payload` itself when there is none. Only while that device has not scored on it
 * since the copy this one last loaded: this device's points were made on what it saw, so a newer score there stands, and is told.
 */
export function ksmWithTakeOvers(payload,courts:{actions:any[]}[],localState,baseState){
  const taken=ksmTakeOversIn(courts,localState).flatMap(({b,from})=>{
    const there=ksmMatchIn(payload?.state,b),was=ksmMatchIn(baseState,b);
    const same=there&&was&&ksmResultOf(there)===ksmResultOf(was)&&JSON.stringify(KSMEngine.boutSides(there))===JSON.stringify(KSMEngine.boutSides(was));
    return same&&claimHeldByOther(there)?.clientId===from?[b]:[];
  });
  if(!taken.length)return payload;
  const out=cloneJson(payload);
  taken.forEach(b=>{ksmMatchIn(out.state,b).scoredBy=newClaim()});
  return out;
}
/** `div`'s bracket and bouts in a tournament copy, as the engine's bracket rules read them. */
export function ksmBracketCopy(st,div:string){
  return {matches:st?.allMatches?.[div]||[],teamFormat:(st?.teamDivisions||[]).find(d=>d.id===div)?.teamFormat,
    ...Object.fromEntries(['singleElimNodes','singleElimComps','championshipNodes','brackets','pools','teamBracketNodes','teamElimTeams'].map(k=>[k,st?.[k]?.[div]]))} as import('../../engine/index.ts').BracketCopy;
}
/** The scores refused because the merged copy's bracket sends other players to the match, or its draw has no such match any more. */
export function ksmStrayScores(rebasedState,serverState,localState,pending:PendingScore[],refused:RefusedScores):RefusedScore[]{
  const left=pending.filter(b=>KSMEngine.isBracketBout(b.here)&&!b.emptied&&!refused.has(ksmScoreKey(b)));
  return [...new Set(left.map(b=>b.div))].flatMap(div=>{
    const mine=left.filter(b=>b.div===div),stray=KSMEngine.strayBouts(div,ksmBracketCopy(rebasedState,div),ksmBracketCopy(serverState,div),ksmBracketCopy(localState,div),mine.map(b=>b.id));
    // Not in the merged copy: a grand champion's match is not added to another draw (resolveRebasePatch()), and a team bout went
    // with the refused bout it followed from.
    const missing=b=>b.live&&(KSMEngine.isGrandChampionId(div)||(b.here.teamNodeId&&Array.isArray(rebasedState?.allMatches?.[div])))&&!ksmMatchIn(rebasedState,b);
    return mine.filter(b=>stray.includes(b.id)||missing(b)).map(b=>({...b,why:'changed' as const}));
  });
}
/**
 * The other way round: a change made here (a result edited or undone) after which the bracket sends others to a match that has
 * started on another device, unknown here. The first saved stands: the changes on the way to that match are refused. A match
 * this device had seen started as it is there now (its last loaded copy, or its own save) was changed on purpose.
 * `out`: the bouts an Undo here took out (the next kachinuki bout, a playoff, a tiebreak). One that has started there is such a match too (#318).
 */
export function ksmUpsets(rebasedState,serverState,localState,baseState,pending:PendingScore[],refused:RefusedScores,out:TakenOut[]=[]):RefusedScore[]{
  const left=pending.filter(b=>b.live&&!refused.has(ksmScoreKey(b)));
  const changed=b=>{
    const now=ksmMatchIn(rebasedState,b),there=ksmMatchIn(serverState,b);if(!now||!there)return !!there;
    // In a bracket of single matches only the winner counts; a pool and a team match count points as well.
    const of=m=>b.here.teamNodeId||!KSMEngine.isBracketBout(m)?JSON.stringify([!!m.done,m.wp||[],m.rp||[]]):m.done?KSMEngine.winningSide(m):'-';
    return of(now)!==of(there);
  };
  // (Another device that holds it now, after a take over, has it: it is not as it was seen.)
  const known=b=>{if(claimHeldByOther(ksmMatchIn(serverState,b)))return false;const was=ksmMatchIn(baseState||localState,b);return (was&&(baseState?KSMEngine.matchStarted(was)&&ksmResultOf(was)===ksmResultOf(ksmMatchIn(serverState,b)):KSMEngine.matchStarted(was)||was.winner===''))||ksmOwnOnServer(serverState,b)};
  for(const {div,id,by} of out){
    const later=ksmMatchIn(serverState,{div,id});if(!later||!KSMEngine.matchStarted(later)||known({div,id}))continue;
    const scored=new Set(ksmScoresOf(by,localState).map(ksmScoreKey)),series=m=>m.teamNodeId||m.teamPair||m.pool||'';
    // And every other change to that pairing or pool: the bout it scored can be gone here too, and an open match before a started one is as wrong.
    const on=left.filter(b=>scored.has(ksmScoreKey(b))||(b.div===div&&b.id!==id&&!!series(later)&&series(b.here)===series(later)&&changed(b)));
    // A bout it scored that is not here any more is refused by its name on the server copy, so what was undone with it stays there too.
    const gone=[...new Map(ksmScoresOf(by,localState,true).map(s=>[ksmScoreKey(s),s])).values()].flatMap(s=>{const here=ksmMatchIn(serverState,s);return here&&!refused.has(ksmScoreKey(s))?[{div:s.div,id:s.id,here,live:true}]:[]});
    if(on.length||gone.length)return [...on,...gone].map(b=>({...b,why:'started' as const,later}));
  }
  for(const div of new Set(left.map(b=>b.div))){
    const there=ksmBracketCopy(serverState,div),now=ksmBracketCopy(rebasedState,div);
    const ids=there.matches.filter(m=>KSMEngine.isBracketBout(m)&&KSMEngine.matchStarted(m)).map(matchSyncIdentity).filter(id=>!known({div,id}));
    if(!ids.length)continue;
    const before=KSMEngine.strayBouts(div,there,there,there,ids),upset=[...ids.filter(id=>!ksmMatchIn(rebasedState,{div,id})),...KSMEngine.strayBouts(div,now,there,there,ids)].filter(id=>!before.includes(id));
    for(const id of upset){
      const later=ksmMatchIn(serverState,{div,id}),on=left.filter(b=>b.div===div&&KSMEngine.leadsTo(there,b.here,later)&&changed(b));
      if(on.length)return on.map(b=>({...b,why:'started',later}));
    }
  }
  return [];
}
/** Whether a grand champion match has its result from a player who withdrew (Setup), so nobody scored it: it is settled again when its players change (#307). */
export function ksmIsWithdrawal(state,div:string,m):boolean{
  if(!KSMEngine.isGrandChampionId(div)||!m?.done)return false;
  const points=[...(m.wp||[]),...(m.rp||[])],gone=KSMEngine.grandChampionWithdrawn((state?.grandChampions||[]).find(g=>g.id===div)||{standIns:{}} as any);
  return points.length>0&&points.every(p=>p==='F')&&gone.includes((m.wp||[]).length?m.red:m.white);
}
/**
 * Why Undo of `action` is refused, '' when it is not (#337): it takes back a result whose winner is in a later match that has
 * started, on the other court or by another device, or it takes out a bout that has started (the next kachinuki bout, a
 * playoff, a tiebreak). The first saved stands, as in a save conflict (ksmUpsets()).
 */
export function ksmUndoStartedRefusal(action,state):string{
  const started=m=>KSMEngine.matchStarted(m)||claimHeldByOther(m);
  let later;
  Object.entries(action?.matchOps||{}).forEach(([div,op]:[string,any])=>(op?.insert||[]).forEach(({match})=>{const m=match&&ksmMatchIn(state,{div,id:matchSyncIdentity(match)});if(m&&started(m))later||={div,here:m}}));
  for(const {div,here,field,was} of ksmScoresOf(action,state)){
    if(later||field!=='done'||was||!here.done)continue;
    // Or a tiebreak of its pool (between teams: of the round robin) that has started, made by a match finished later on another court
    // (#340). Not when two or more are finished: Undo there takes back one, so this one could never be reached.
    const series=x=>Number(x.tiebreakSeries||1),isTie=x=>x.teamPair?!!x.roundRobinTiebreak:!!x.tiebreak,after=isTie(here)?series(here):0;
    const tied=KSMEngine.isBracketBout(here)?[]:(state.allMatches[div]||[]).filter(x=>x&&!KSMEngine.isBracketBout(x)&&isTie(x)&&series(x)>after&&(here.teamPair?!!x.teamPair:x.type==='individual'&&here.type===x.type&&x.pool===here.pool));
    const ties=x=>tied.includes(x)&&tied.filter(t=>t.done).length<2;
    const copy=ksmBracketCopy(state,div),m=copy.matches.find(x=>started(x)&&(KSMEngine.isBracketBout(x)?!ksmIsWithdrawal(state,div,x)&&KSMEngine.leadsTo(copy,here,x):ties(x)));
    if(m)later={div,here:m};
  }
  if(!later)return '';
  const {white,red}=KSMEngine.boutSides(later.here);
  return `Undo stops here: ${white||'TBD'} vs ${red||'TBD'} (${ksmDivisionName(later.div)}) has started. Take back its score first.`;
}
/**
 * The merged copy's brackets once the refused scores are left out: filled again in every division this device scored, as a kept
 * score can have been made next to a refused one (the match it feeds was "ready", or got its teams, only on this device; also
 * at the next conflict, when only the kept one is replayed), and in the divisions with a corrected result (`corrected`). A kept match both players did reach, though the server copy had not written them on it yet, gets their names.
 */
export function ksmSettleBrackets(rebasedState,serverState,pending:PendingScore[],refused:RefusedScores,corrected:string[]){
  pending.filter(b=>b.live&&!refused.has(ksmScoreKey(b))&&KSMEngine.isBracketBout(b.here)&&!b.here.teamNodeId).forEach(b=>{
    const m=ksmMatchIn(rebasedState,b);if(!m||(m.white&&m.red))return;
    const set={...(m.white?{}:{white:b.here.white,wdojo:b.here.wdojo}),...(m.red?{}:{red:b.here.red,rdojo:b.here.rdojo})};
    ksmUpdateMatches(b.div,[{index:rebasedState.allMatches[b.div].indexOf(m),set}] as MatchUpdate[],rebasedState);
  });
  new Set([...pending.filter(b=>b.live&&(b.lacks||KSMEngine.isBracketBout(b.here))),...refused.values()].map(b=>b.div).concat(corrected)).forEach(div=>{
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
  for(const c of KSMEngine.COURTS){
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
  const pair=({here})=>`${here.white||'TBD'} vs ${here.red||'TBD'}`;
  const started=told.filter(b=>b.why==='started').map(b=>`${ksmDivisionName(b.div)}: ${pair({here:b.later})} has started on another device, so this court's change to an earlier match was not saved.`);
  const lost=told.filter(b=>b.why!=='started'),more=lost.slice(4);
  return [...new Set(started),...lost.slice(0,4).map(b=>{
    const {div,why}=b,name=ksmDivisionName(div),match=pair(b);
    if(why==='held')return `${name}: ${match} is being scored on another device, so this court's score was not saved.`;
    if(why==='finished')return `${name}: ${match} was already finished on another device, so this court's result was not saved.`;
    return `${name}: the players changed on another device, so this court's score for ${match} was not saved.`;
  }),...(more.length?[`Also not saved: ${more.map(pair).join(', ')}.`]:[])];
}
