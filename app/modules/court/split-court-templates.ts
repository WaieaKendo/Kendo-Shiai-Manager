import {getState} from '../../store/index.ts';
import {selectMatchCourts,selectAllMatches,selectCourtActiveDivision,selectCourtState,selectCurrentCourt,selectCurrentDivision,selectDivisionCourts,selectSingleElimNodes} from '../selectors.ts';
import {enforceUniqueIndividualMatches} from '../engine/engine-championship.ts';
import {singleElimMatchCompare} from '../engine/engine-single-elim.ts';
import {ksmSetDivisionMatches,ksmSortDivisionMatches,ksmUpdateMatches} from './match-writes.ts';
import {ksmAdvanceBracket,ksmNodesWithWinners} from '../engine/structure-store.ts';
import * as KSMEngine from '../../engine/index.ts';
// ==========================================================
// KSM v3.12.4 — Split-Court Template Consolidation
// ==========================================================
function canonicalSingleElimMatch(div,node,arr){return KSMEngine.canonicalSingleElimMatch(div,node,arr);// moved to app/engine/bracket-helpers.ts
  }
/**
 * Fills a single elimination's bouts from its nodes and advances the winners (KSMEngine.syncIndividualSingleElim(), a
 * plan on copies). The bouts are written first (`allMatches` through match-writes.js, #15 PR 13c-1: a list that is not
 * the division's yet, a draw's, is put in place first, then the plan's values and the bracket order are written to the
 * division's list; the caller reads the list again, never `arr`), then the nodes with their new winners go in
 * one tournament/advancementApplied (#15 PR 12b), so no store notification shows a finished bout whose node has not got
 * its winner. `draft` (a draw being built: generation, a No Show, a load's repair): the nodes are read from and written
 * to `draft.singleElimNodes` instead, and the caller puts them in its own action.
 */
export function syncIndividualSingleElim(div:string,arr:Match[],comps:Competitor[],draft?:{singleElimNodes?:any[]}){
  const nodes=(draft?draft.singleElimNodes:selectSingleElimNodes(getState())?.[div])||[];
  const moves=selectMatchCourts(getState());
  const plan=KSMEngine.syncIndividualSingleElim(nodes,arr,comps,((selectDivisionCourts(getState())[div]||'A') as Court|'split'),
    node=>KSMEngine.movedCourt(moves,div,KSMEngine.matchCourtKeyForNode('elim',node)));// a moved bout stays on its court (#13)
  plan.missing.forEach(id=>console.error('KSM template invariant: missing Match Object for',div,id));
  const next=ksmNodesWithWinners(nodes,plan.winners);
  if(arr!==selectAllMatches(getState())?.[div])ksmSetDivisionMatches(div,arr);
  ksmUpdateMatches(div,plan.updates);
  ksmSortDivisionMatches(div,singleElimMatchCompare(div,next));
  const out=enforceUniqueIndividualMatches(div);
  if(draft)draft.singleElimNodes=next;else ksmAdvanceBracket(div,'singleElimNodes',nodes,next);
  return out;
}
// The court queue panel is React (CourtQueue): the module's ksmQueuePanelInput()
// (app/react/features/court/publish.ts) makes the decisions of the legacy queue renderer (this
// file's split-court wrapper around renderQueue() in 24-, removed with the legacy court renderer
// in M.8 step 5). This signals the request (see 35-react-court.js).
export function renderQueue(){
  if(!document.getElementById('queue'))return;
  window.ksmCourtQueueRequested=true;
  window.dispatchEvent(new CustomEvent('ksm:court-queue'));
}

export function contextDivisionForCourt(){
  return selectCurrentDivision(getState())||selectCourtActiveDivision(getState())?.[selectCurrentCourt(getState())||'A']||selectCourtState(getState())?.[selectCurrentCourt(getState())||'A']?.division||null;
}
// The court context panel is React (CourtContext): the module's ksmContextPanelInput()
// (app/react/features/court/publish.ts) makes the decisions of the legacy context renderer (this
// file's wrapper around renderContext() in 31-, removed with the legacy court renderer in M.8
// step 5) and sets the layout classes (setCourtSupportMode()). This signals the request (see
// 35-react-court.js).
export function renderContext(){
  if(!window.courtContext)return;
  window.ksmCourtContextRequested=true;
  window.dispatchEvent(new CustomEvent('ksm:court-context'));
}

export function setCourtCompletePresentation(div,complete){
  // The React court screen (CourtComplete) sets .division-complete on #score .scoreboard-card and
  // draws the division-complete panel in it; the module computes the panel (35-react-court.js).
  window.ksmCourtCompleteRequested={div,complete};
  window.dispatchEvent(new CustomEvent('ksm:court-complete'));
}
