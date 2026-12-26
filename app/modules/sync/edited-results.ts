// Corrected results (app/modules/commands/edit-result.ts) and a save conflict. A correction is on no Undo list, so the merge
// brings it along like a result whose actions have aged out (ksmPendingScores()); what follows from it is settled here by the
// same rules, on the merged copy. One that cannot be kept is told.
import {claimHeldByOther} from '../court/match-claim.ts';
import {ksmSetDivisionMatches,ksmUpdateMatches} from '../court/match-writes.ts';
import type {MatchUpdate} from '../court/match-writes.ts';
import {eligibleTeams,poolCourtFor} from '../engine/engine-pools.ts';
import {ksmDivisionName,ksmTeamSettings} from '../registration/team-divisions.ts';
import {matchHasSyncIdentity,matchSyncIdentity} from './sync-state-and-rebase.ts';
import {state} from '../app-state.ts';
import {ksmBracketCopy,ksmIsWithdrawal} from './refused-scores.ts';
import * as KSMEngine from '../../engine/index.ts';
import type {EditCopy,EditRules} from '../../engine/index.ts';

/** `div` in a tournament copy, as the edit rules read it. */
export function ksmEditCopy(st,div:string):EditCopy{
  const copy=ksmBracketCopy(st,div);if(!copy.matches.some(m=>m.teamPair))return copy;
  const settings=ksmTeamSettings(div);
  return {...copy,teamFormat:settings.teamFormat as any,teams:(eligibleTeams(div)||[]) as any,countedPlaces:KSMEngine.teamRoundRobinCountedPlaces(settings.teamAwardMode)};
}
export function ksmEditRules(div:string):EditRules{
  return {started:m=>(KSMEngine.matchStarted(m)&&!ksmIsWithdrawal(state,div,m))||!!claimHeldByOther(m),poolCourt:pool=>poolCourtFor(div,pool)};
}
type Bout={div:string;id:string;here:any};
function inCopy(st,{div,id}:{div:string;id:string}){return (st?.allMatches?.[div]||[]).find(m=>matchHasSyncIdentity(m,id))}
/** Whether `here` was corrected on this device since the copy it last loaded. */
export function ksmEditedHere(b:Bout,baseState){return !!KSMEngine.editedAtOf(b.here)&&KSMEngine.editedAtOf(b.here)!==KSMEngine.editedAtOf(inCopy(baseState,b))}
function samePoints(a,b){return JSON.stringify([a?.wp,a?.rp])===JSON.stringify([b?.wp,b?.rp])}
/** A championship match that has started though the pool one of its places comes from is not decided (any more). */
function nobodySent(copy:Pick<EditCopy,'matches'|'championshipNodes'|'pools'|'brackets'>,among:(m)=>boolean,lost=(seed:string)=>true){
  const seeded=KSMEngine.seedsOf(copy);
  return copy.matches.find(m=>{
    const node:any=(copy.championshipNodes||[]).find((n:any)=>n.id===m.champNodeId);
    return !!node&&KSMEngine.matchStarted(m)&&among(m)&&[node.left?.seed,node.right?.seed].some(seed=>!!seed&&!seeded(seed)&&lost(seed));
  });
}
/** The matches whose result was corrected since the copy this device last loaded: here (`edits`), or on another device. */
function corrected(rebasedState,serverState,baseState,edits:Bout[]):Bout[]{
  const there=Object.keys(baseState?.allMatches||{}).flatMap(div=>(Array.isArray(serverState?.allMatches?.[div])?serverState.allMatches[div]:[]).filter(m=>KSMEngine.editedAtOf(m)).map(here=>({div,id:matchSyncIdentity(here),here})))
    .filter(b=>ksmEditedHere(b,baseState)&&!edits.some(e=>e.div===b.div&&e.id===b.id));
  // Then one match of each pool and team match of a division with a corrected result, also an older one: an Undo or Redo replayed
  // here has what followed before the correction (on the device ksmSettleAfterHistory() has settled it).
  const groups=ksmCorrectedDivisions(rebasedState).flatMap(div=>[...new Map(rebasedState.allMatches[div].filter(m=>m?.done).map(m=>[m.teamPair?`${m.teamNodeId||''} ${m.teamPair}`:String(m.pool),{div,id:matchSyncIdentity(m),here:m}])).values()] as Bout[]);
  return [...edits,...there,...groups.filter(g=>![...edits,...there].some(e=>e.div===g.div&&e.id===g.id))];
}
/** The divisions of a tournament copy with a corrected result. */
export function ksmCorrectedDivisions(st):string[]{return Object.keys(st?.allMatches||{}).filter(div=>Array.isArray(st.allMatches[div])&&st.allMatches[div].some(m=>KSMEngine.editedAtOf(m)))}
/**
 * Settles the merged copy after each correction since the copy this device last loaded: the ones made here (`edits`, `refused`
 * or not) and the ones another device saved. What cannot stay is returned, to be left out when the merge starts over: a score made
 * here (`mine`) that no longer follows, or the correction itself when a match started on another device depends on it.
 */
export function ksmSettleEdits(rebasedState,serverState,baseState,edits:Bout[],refused:(b:{div:string;id:string})=>boolean,mine:(b:{div:string;id:string})=>Bout|undefined):any|null{
  for(const edit of corrected(rebasedState,serverState,baseState,edits)){
    const {div}=edit,m=inCopy(rebasedState,edit),there=inCopy(serverState,edit),was=inCopy(baseState,edit);
    if(!m?.done)continue;
    const other=samePoints(m,there)?was||there:there;// its result without the correction
    const now=ksmEditCopy(rebasedState,div),before={...now,matches:now.matches.map(x=>x===m?{...x,...other}:x)};
    const rules=ksmEditRules(div),settle=(started:EditRules['started'])=>KSMEngine.settleEditedResult(div,before,now,m,{...rules,started});
    const at=x=>({div,id:matchSyncIdentity(x)}),startedThere=x=>{const on=inCopy(serverState,at(x));return (!!on&&KSMEngine.matchStarted(on)&&!ksmIsWithdrawal(serverState,div,on))||!!claimHeldByOther(x)};
    if(edits.includes(edit)&&!refused(edit)){const theirs=settle(startedThere);if(theirs.ok===false)return {...edit,why:'started',later:theirs.later}}
    const ours=settle(x=>rules.started(x)&&!startedThere(x)&&!!mine(at(x))&&!refused(at(x)));
    if(ours.ok===false)return {...mine(at(ours.later)),why:'changed'};
    // A championship match started here whose pool is open again: its place has nobody yet.
    const open=nobodySent(now,x=>!startedThere(x)&&!!mine(at(x))&&!refused(at(x)));
    if(open)return {...mine(at(open)),why:'changed'};
    const settled=settle(rules.started);if(settled.ok===false)continue;
    ksmSetDivisionMatches(div,settled.matches as any,rebasedState);
  }
  // A bracket match another device started keeps the players it was scored for: a finish replayed here can have put in the one its
  // pool or round sent on before the correction.
  new Set([...edits.map(e=>e.div),...ksmCorrectedDivisions(rebasedState)]).forEach(div=>{
    // The winners are found again from the matches (ksmSettleBrackets(), for every one of these divisions).
    for(const key of ['singleElimNodes','teamBracketNodes'])if(rebasedState[key]?.[div])rebasedState[key][div]=rebasedState[key][div].map(n=>({...n,winner:null}));
    const updates=(rebasedState.allMatches?.[div]||[]).flatMap((m,index)=>{
      const at={div,id:matchSyncIdentity(m)},there=KSMEngine.isBracketBout(m)&&inCopy(serverState,at);
      if(!there||!KSMEngine.matchStarted(there)||!samePoints(m,there)||(mine(at)&&!refused(at)))return [];
      const set=Object.fromEntries(['white','red','wdojo','rdojo'].filter(k=>there[k]!==undefined&&there[k]!==m[k]).map(k=>[k,there[k]]));
      return Object.keys(set).length?[{index,set}]:[];
    });
    if(updates.length)ksmUpdateMatches(div,updates as MatchUpdate[],rebasedState);
  });
  return null;
}
/**
 * The bouts a result asks for, played on one device, and that result undone or finished otherwise on the other (#340): a pool's
 * tiebreaks, and in a round robin of teams also the next kachinuki bout and a playoff (in a bracket: ksmStrayScores()). One that
 * has started on another device stands, so what this device changed before it is returned, to be left out (`started`); one
 * scored here is left out itself. The rest follows the results: bouts they do not ask for go, new ones come. Corrections
 * (`isEdit`) have their own rule (ksmSettleEdits()).
 */
export function ksmSettleTiebreaks(rebasedState,serverState,localState,baseState,left:Bout[],isEdit:(b:Bout)=>boolean):any[]{
  const at=(div:string,m)=>({div,id:matchSyncIdentity(m)}),bouts=(st,div:string):any[]=>(Array.isArray(st?.allMatches?.[div])?st.allMatches[div]:[]).filter(m=>m&&!KSMEngine.isBracketBout(m));
  // One pool, or one team match with the tiebreaks between teams.
  const samePool=(a,b)=>!a.teamPair&&!b.teamPair&&a.type==='individual'&&b.type===a.type&&a.pool===b.pool,isTie=m=>m.teamPair?!!m.roundRobinTiebreak:!!m.tiebreak;
  const results=(st,div:string,m)=>JSON.stringify(bouts(st,div).filter(x=>!isTie(x)&&(m.teamPair?!!x.teamPair:samePool(x,m))).map(x=>[matchSyncIdentity(x),!!x.done,x.wp||[],x.rp||[]]).sort());
  for(const div of new Set(left.map(b=>b.div))){
    // A tiebreak whose copy has other results than the ones it is there for now.
    const stale=bouts(rebasedState,div).filter(m=>{const from=[serverState,localState].find(st=>inCopy(st,at(div,m)));return isTie(m)&&from&&results(from,div,m)!==results(rebasedState,div,m)});
    const pairs=left.filter(b=>b.div===div&&b.here.teamPair&&!b.here.roundRobinTiebreak&&!KSMEngine.isBracketBout(b.here)).map(b=>b.here);
    // A pool whose last matches were finished on two devices: neither could make the tiebreak it needs.
    const whole=left.filter(b=>b.div===div&&b.here.type==='individual'&&!isTie(b.here)&&!KSMEngine.isBracketBout(b.here)&&bouts(rebasedState,div).every(m=>!samePool(m,b.here)||(!isTie(m)&&m.done))).map(b=>({...b.here,tiebreak:true}));
    const groups=new Map([...stale,...pairs,...whole].map(m=>[isTie(m)?(m.teamPair?'teams':`pool ${m.pool}`):`pair ${m.teamPair}`,m]));
    for(const m of groups.values()){
      const any=bouts(rebasedState,div).find(x=>!isTie(x)&&(!m.teamPair?samePool(x,m):isTie(m)||x.teamPair===m.teamPair));if(!any)continue;
      const copy=ksmEditCopy(rebasedState,div),rules=ksmEditRules(div);
      if(!m.teamPair&&!(copy.pools||[]).some((p:any)=>p.label===m.pool&&p.players?.length))continue;// its standings cannot be told
      const settle=(started:EditRules['started'])=>KSMEngine.settleEditedResult(div,copy,copy,any,{...rules,started});
      const mine=x=>left.find(b=>b.div===div&&b.id===matchSyncIdentity(x)),startedThere=x=>{
        const [there,was]=[serverState,baseState].map(st=>inCopy(st,at(div,x)));if(claimHeldByOther(x))return true;
        // Not when this device took back the points it knew there.
        return !!there&&KSMEngine.matchStarted(there)&&!(mine(x)&&!KSMEngine.matchStarted(x)&&(!baseState||(samePoints(there,was)&&!!there.done===!!was?.done)));
      };
      const theirs=settle(startedThere);
      if(theirs.ok===false){
        const later:any=theirs.later,on=left.filter(b=>{
          const x=b.here,[after,there]=[rebasedState,serverState].map(st=>inCopy(st,b));
          return b.div===div&&!KSMEngine.isBracketBout(x)&&!isEdit(b)&&(later.teamPair?!!x.teamPair&&(isTie(later)||x.teamPair===later.teamPair):samePool(x,later))&&(!samePoints(after,there)||!!after?.done!==!!there?.done);
        });
        if(on.length)return on.map(b=>({...b,why:'started',later}));
        continue;
      }
      const ours=settle(x=>rules.started(x)&&!!mine(x));
      if(ours.ok===false)return [{...mine(ours.later),why:'changed'}];
      const settled=settle(rules.started);
      if(settled.ok)ksmSetDivisionMatches(div,settled.matches as any,rebasedState);
    }
    // A championship match scored here, though another device undid a match of the pool one of its places comes from: nobody is sent yet.
    const mine=x=>left.find(b=>b.div===div&&b.id===matchSyncIdentity(x)),undone=(seed:string)=>bouts(baseState,div).some(m=>m.done&&m.pool===seed.replace(/\d+$/,'')&&!inCopy(serverState,at(div,m))?.done);
    const open=nobodySent(ksmBracketCopy(rebasedState,div),x=>!!mine(x)&&!KSMEngine.matchStarted(inCopy(serverState,at(div,x))||{}),undone);
    if(open)return [{...mine(open),why:'changed'}];
  }
  return [];
}
/** The corrections made here that the merged copy does not have, and no other sentence names. */
export function ksmLostEditTexts(rebasedState,localState,baseState,told:(div:string,id:string)=>boolean):string[]{
  if(!baseState||(localState?.managementRevision||0)!==(baseState.managementRevision||0))return [];
  return Object.keys(localState?.allMatches||{}).flatMap(div=>(Array.isArray(localState.allMatches[div])?localState.allMatches[div]:[]).flatMap(here=>{
    const b={div,id:matchSyncIdentity(here),here};if(!b.id||!here.done||!ksmEditedHere(b,baseState)||told(div,b.id))return [];
    const after=inCopy(rebasedState,b),points=m=>JSON.stringify([!!m.done,m.wp||[],m.rp||[],m.wt||0,m.rt||0]);
    return after&&points(after)===points(here)?[]:[`${ksmDivisionName(div)}: your change to the result of ${here.white||'TBD'} vs ${here.red||'TBD'} was not saved: another device changed it meanwhile. Look at it again.`];
  }));
}
