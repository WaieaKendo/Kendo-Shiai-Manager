// Reopen a finished bracket match (#215, "edit result"): resets that match and the later rounds it feeds (app/engine/
// bracket-reopen.ts), then lets the bracket fill again from the matches that are still finished. Directors, owners and
// admins only: a scorekeeper cannot, because it can undo a round that was already announced. Individual single
// elimination and championship brackets; a team bracket match is refused for now.
import {getState,holdNotifications} from '../../store/index.ts';
import {selectAllMatches,selectChampionshipNodes,selectSingleElimComps,selectSingleElimNodes} from '../selectors.ts';
import {planReopen,REOPEN_REMOVE,REOPEN_SET} from '../../engine/index.ts';
import type {ReopenPlan} from '../../engine/index.ts';
import {ksmSessionRole,criticalAutoSave} from '../sync/cloud-session-and-autosave.ts';
import {ksmUpdateMatches} from '../court/match-writes.ts';
import {ksmAdvanceBracket,ksmNodesWithWinners} from '../engine/structure-store.ts';
import {syncChampionshipTemplate} from '../engine/engine-championship.ts';
import {syncIndividualSingleElim} from '../court/split-court-templates.ts';
import {eligibleIndividuals} from '../engine/engine-pools.ts';
import {renderAll} from '../court/court-context-and-pool-editing.ts';
import {OK,refuse} from './result.ts';
import type {CommandResult} from './result.ts';

const ADMIN_ROLES=['local','admin','director','staff'];
/** Who may reopen: the same sessions that may edit a team playoff's representative; never a scorekeeper or a spectator. */
export const canReopenRole=()=>ADMIN_ROLES.includes(ksmSessionRole);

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
  const list=found.plan.steps.map(x=>`• ${x.label}: ${x.white||'TBD'} vs ${x.red||'TBD'}`).join('\n');
  return `Reopen ${found.plan.steps.length===1?'this match':`these ${found.plan.steps.length} matches`}? Their results are cleared and they must be scored again.\n\n${list}`;
}
/**
 * Reopen the finished match of a bracket node and the later rounds it feeds. `ask` (the caller's confirmation) gets the
 * list of every match about to be reopened, and a false answer refuses with 'cancelled' before anything is written.
 */
export function reopenBracketMatch(div:string,nodeId:string,ask?:(summary:string)=>boolean):CommandResult{
  if(!canReopenRole())return refuse('not-allowed');
  const found=planFor(div,nodeId);
  if(!found)return refuse('nothing-to-do');
  if(ask&&!ask(reopenSummary(div,nodeId)))return refuse('cancelled');
  const {plan,kind}=found;
  holdNotifications(()=>{
    ksmUpdateMatches(div,plan.steps.map(x=>({index:x.index,set:{...REOPEN_SET,wp:[],rp:[]},remove:[...REOPEN_REMOVE]})));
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
