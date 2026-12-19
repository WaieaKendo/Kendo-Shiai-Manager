// Reopen a finished bracket match (#215, "edit result"): resets that match and the later rounds it feeds (app/engine/
// bracket-reopen.ts), then lets the bracket fill again from the matches that are still finished. Directors, owners and
// staff and scorekeepers (owner decision on #215); never a spectator. Individual single
// elimination and championship brackets; a team bracket match is refused for now.
import {getState,holdNotifications} from '../../store/index.ts';
import {selectTournamentField,selectAllMatches,selectChampionshipNodes,selectSingleElimComps,selectSingleElimNodes} from '../selectors.ts';
import {planReopen,REOPEN_REMOVE,REOPEN_SET} from '../../engine/index.ts';
import type {ReopenPlan} from '../../engine/index.ts';
import {ksmSessionRole,criticalAutoSave} from '../sync/cloud-session-and-autosave.ts';
import {claimHeldByOther,claimsApply,newClaim} from '../court/match-claim.ts';
import {ksmSetCourtHistories} from '../court/court-history-store.ts';
import {ksmUpdateMatches} from '../court/match-writes.ts';
import {ksmAdvanceBracket,ksmNodesWithWinners} from '../engine/structure-store.ts';
import {syncChampionshipTemplate} from '../engine/engine-championship.ts';
import {syncIndividualSingleElim} from '../court/split-court-templates.ts';
import {eligibleIndividuals} from '../engine/engine-pools.ts';
import {renderAll} from '../court/court-context-and-pool-editing.ts';
import {OK,refuse} from './result.ts';
import type {CommandResult} from './result.ts';

const REOPEN_ROLES=['local','admin','director','staff','scorekeeper'];
/** Who may reopen (owner decision on #215: a scorekeeper may edit a finished result); never a spectator. */
export const canReopenRole=()=>REOPEN_ROLES.includes(ksmSessionRole);

type Kind='singleElim'|'championship';
function planFor(div:string,nodeId:string):{plan:ReopenPlan,kind:Kind}|null{
  const s=getState(),matches=(selectAllMatches(s)?.[div]||[]) as any[];
  for(const [kind,nodes] of [['singleElim',selectSingleElimNodes(s)?.[div]],['championship',selectChampionshipNodes(s)?.[div]]] as const){
    const plan=planReopen(matches,nodes as any,nodeId);
    if(plan)return {plan,kind};
  }
  return null;
}
/** Whether the match of this bracket node can be reopened by this session (a finished individual bracket match; staff only). */
export function canReopenMatch(div:string,nodeId:string|undefined):boolean{
  return !!nodeId&&canReopenRole()&&!!planFor(div,nodeId);
}
/** The confirmation text: every match that will be reopened, by name. '' when there is nothing to reopen. */
function reopenSummary(div:string,nodeId:string):string{
  const found=planFor(div,nodeId);
  if(!found)return '';
  const list=found.plan.steps.map(x=>`• ${x.label}: ${x.white||'TBD'} vs ${x.red||'TBD'}${x.inProgress?' (being scored: its points are cleared)':''}`).join('\n');
  return `EDIT A FINISHED RESULT\n\nReopen ${found.plan.steps.length===1?'this match':`these ${found.plan.steps.length} matches`}? Their results are cleared, they must be scored again, and Undo cannot bring them back.\n\n${list}`;
}
// Undo and Redo of a score on a reopened match would land on a result that no longer exists (a Redo of "Finish" would bring
// back the old winner): the parts of both courts' history that touch those matches go, the rest stays. Same shape as the
// grand champion's draw clearing (registration/grand-champion.ts).
function forgetHistoryOf(div:string,indexes:number[]){
  const out:any={};
  for(const key of ['courtActionHistory','courtRedoHistory'] as const)for(const c of ['A','B']){
    const stack=(selectTournamentField(getState(),key as any) as any)?.[c];if(!Array.isArray(stack))continue;
    const hit=(p:any)=>p?.path?.[0]==='allMatches'&&p.path[1]===div&&indexes.includes(Number(p.path[2]));
    const next=stack.map((a:any)=>a&&Array.isArray(a.patches)&&(a.patches.some(hit)||a.matchOps?.[div])
      ?{...a,patches:a.patches.filter((p:any)=>!hit(p)),...(a.matchOps?.[div]?{matchOps:Object.fromEntries(Object.entries(a.matchOps).filter(([d])=>d!==div))}:{})}:a)
      .filter((a:any)=>!a||!Array.isArray(a.patches)||a.patches.length||Object.keys(a.matchOps||{}).length);
    if(next.length!==stack.length||next.some((a:any,i:number)=>a!==stack[i]))(out[key]||={...(selectTournamentField(getState(),key as any) as any)})[c]=next;
  }
  ksmSetCourtHistories('historyForgotten',out);
}
/**
 * Reopen the finished match of a bracket node and the later rounds it feeds. `ask` (the caller's confirmation) gets the
 * list of every match about to be reopened, and a false answer refuses with 'cancelled' before anything is written.
 */
export function reopenBracketMatch(div:string,nodeId:string,ask?:(summary:string)=>boolean):CommandResult{
  if(!canReopenRole())return refuse('not-allowed');
  const found=planFor(div,nodeId);
  if(!found)return refuse('nothing-to-do');
  // A later match another device is scoring right now keeps its scorer: reopening waits until that device lets go.
  const live=(selectAllMatches(getState())?.[div]||[]) as any[];
  if(found.plan.steps.some(x=>claimHeldByOther(live[x.index])))return refuse('held-by-other');
  if(ask&&!ask(reopenSummary(div,nodeId)))return refuse('cancelled');
  const {plan,kind}=found;
  holdNotifications(()=>{
    // The reopened match is the editor's while it is open (one scorer per match); later rounds are only reset.
    ksmUpdateMatches(div,plan.steps.map((x,i)=>({index:x.index,set:{...REOPEN_SET,wp:[],rp:[],...(i===0&&claimsApply()?{scoredBy:newClaim()}:{})},remove:[...REOPEN_REMOVE].filter(k=>!(i===0&&claimsApply()&&k==='scoredBy'))})));
    forgetHistoryOf(div,plan.steps.map(x=>x.index));
    if(kind==='singleElim'){
      // The nodes remember each winner; clear the reopened ones, then the sync fills sides and winners again.
      const nodes=(selectSingleElimNodes(getState())?.[div]||[]) as any[];
      const cleared=ksmNodesWithWinners(nodes,nodes.map((n,index)=>({index,winner:null})).filter(x=>plan.nodeIds.includes(nodes[x.index].id)));
      ksmAdvanceBracket(div,'singleElimNodes',nodes,cleared);
      const comps=((selectSingleElimComps(getState())&&selectSingleElimComps(getState())[div])||eligibleIndividuals(div).filter((c:any)=>c.name)) as any[];
      syncIndividualSingleElim(div,selectAllMatches(getState())[div] as any,comps);
    }else syncChampionshipTemplate(div);
    renderAll();
  });
  criticalAutoSave(`Reopened ${plan.steps.map(x=>x.label).join(', ')}`);
  return OK;
}
