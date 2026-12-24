import {getState} from '../../store/index.ts';
import {selectMatchCourts,selectAllMatches,selectTeamBracketNodes} from '../selectors.ts';
import {sortTeamMatches} from '../court/court-match-order.ts';
import {ksmAppendMatches,ksmSetDivisionMatches} from '../court/match-writes.ts';
import {ksmTeamSettings} from '../registration/team-divisions.ts';
import {ksmAdvanceBracket,ksmNodesWithWinners} from './structure-store.ts';
import * as KSMEngine from '../../engine/index.ts';
export function slotLabel(k:string):string{
  return KSMEngine.slotLabel(k);
}
function teamSideTeam(side:BracketSource|null,teams:Team[],div:string):Team|null{
  return ((KSMEngine.teamSideTeam(side,teams,selectTeamBracketNodes(getState())?.[div]||[])) as Team|null);
}
function nodeHasMatch(arr,node){
  return KSMEngine.nodeHasMatch(arr,node);
}
export function nodePairId(node:TeamBracketNode):string{
  return KSMEngine.nodePairId(node);
}
/**
 * Member positions of the team format in Setup, in bout order.
 */
export function teamSlots(div):TeamPosition[]{
  return KSMEngine.teamSlots(ksmTeamSettings(div).teamFormat);
}
/**
 * Creates the bouts of every team node whose two teams are known and advances the winners (KSMEngine.syncTeamBracket(),
 * a plan on copies). The bouts are written first (`allMatches` through match-writes.js, #15 PR 13c-1: a list that is not
 * the division's yet, a draw's, is put in place first, then the new bouts appended and the list sorted; the caller reads
 * the list again, never `arr`), then the nodes with their new winners in one
 * tournament/advancementApplied (#15 PR 12b). `draft` (a draw being built: generation, a team's No Show): the nodes are
 * read from and written to `draft.teamBracketNodes` instead, and the caller puts them in its own action.
 */
export function syncTeamBracket(div:string,arr:Match[],teams:Team[],draft?:{teamBracketNodes?:any[]}){
  const nodes=(draft?draft.teamBracketNodes:selectTeamBracketNodes(getState())?.[div])||[],current=selectAllMatches(getState())[div];
  // A moved pairing's (#13) bouts are made on its court: only the plan sees it, the stored nodes keep the drawn court.
  const moves=selectMatchCourts(getState());
  const played=nodes.map(n=>({...n,court:KSMEngine.movedCourt(moves,div,KSMEngine.matchCourtKeyForNode('team',n))||n.court}));
  const plan=KSMEngine.syncTeamBracket(div,played,arr,teams,ksmTeamSettings(div).teamFormat,current===arr?undefined:(current||[]));
  const next=ksmNodesWithWinners(nodes,plan.winners);
  if(current!==arr)ksmSetDivisionMatches(div,arr);
  ksmAppendMatches(div,(plan.added as Match[]));sortTeamMatches(div,next);
  if(draft)draft.teamBracketNodes=next;else ksmAdvanceBracket(div,'teamBracketNodes',nodes,next);
  return selectAllMatches(getState())[div];
}
