import {getState} from '../../store/index.ts';
import {selectAllMatches,selectBrackets,selectByeWinners,selectChampionshipNodes,selectCurrentDivision,selectDivisionCourts,selectGenerated,selectMatchCourts,selectMatches,selectPools} from '../selectors.ts';
import {ksmAppendMatches,ksmSetDivisionMatches,ksmUpdateMatches} from '../court/match-writes.ts';
import {championshipCourtFor} from './engine-pools.ts';
import {ksmDrawWith,ksmSetDraw} from './structure-store.ts';
import {isPoolOnlyDivision} from '../results/results-and-awards.ts';
import {replaceable} from '../replaceable.ts';
import * as KSMEngine from '../../engine/index.ts';
const CHAMPIONSHIP_TEMPLATE_VERSION='v1.0';
/**
 * Frozen first-round seed pairs for `total` pool entrants, e.g. [['A1','B2'],['B1','A2']].
 */
export function championshipTemplateForTotal(total:number):string[][]{
  return KSMEngine.championshipTemplateForTotal(total);
}
export function championshipLabels(div:string):string[][]{
  return KSMEngine.championshipLabels(selectGenerated(getState()),selectBrackets(getState())?.[div],selectPools(getState())[div]||[]);
}
function poolRowsStillTied(a:PoolStandingRow,b:PoolStandingRow):boolean{return KSMEngine.poolRowsStillTied(a,b);// moved to app/engine/bracket-helpers.ts
  }
function championshipMatchObjectForNode(div:string,node:ChampionshipNode):Match{
  return ((KSMEngine.championshipMatchObjectForNode(div,node)) as Match);
}
/**
 * The championship nodes and their Match Objects for `seedPairs` (the division's template, Edit Pool's): the nodes go to
 * `draft.championshipNodes` (none for an empty template), for the caller's tournament/poolsEdited with the template they
 * are built from (#15 PR 12b).
 */
export function buildChampionshipTemplateMatches(div:string,seedPairs:string[][],draft:{championshipNodes?:any[]}):Match[]{
  if(!(seedPairs||[]).length)return [];
  const built=KSMEngine.buildChampionshipTemplateMatches(div,seedPairs,(round,slot,total)=>championshipCourtFor(div,round,slot,total),seedPairs.length);
  draft.championshipNodes=built.nodes;
  return (built.matches as Match[]);
}
function bracketPairsFromSeeds(seeds?){return KSMEngine.bracketPairsFromSeeds(seeds);// moved to app/engine/bracket-helpers.ts
  }
function champRoundOrder(name?){return KSMEngine.champRoundOrder(name);// moved to app/engine/championship.ts
  }
export function champWinnerObj(m:Match):{name: string, dojo: string}|null{
  return KSMEngine.champWinnerObj(m);
}
function nextChampRoundName(current?,count?){return KSMEngine.nextChampRoundName(current,count);// moved to app/engine/championship.ts
  }
function champSourceWinner(div?,round?,slot?){
  let arr=selectAllMatches(getState())[div]||[];
  let m=arr.find(x=>x.championship&&x.position===round&&x.bracketSlot===slot);
  if(m&&m.done)return champWinnerObj(m);
  if(round===firstRoundName((selectBrackets(getState())[div]||[]).length)){
    let b=((selectByeWinners(getState())&&selectByeWinners(getState())[div])||[]).find(x=>x.slot===slot);
    if(b)return b.obj;
  }
  return null;
}
function roundMatchCountForDivision(div?,round?){
  return KSMEngine.roundMatchCount((selectBrackets(getState())[div]||championshipLabels(div)||[]).length,round);
}
export function individualLogicalMatchKey(m:Match):string{
  return ((KSMEngine.individualLogicalMatchKey(m)) as string);
}
export function enforceUniqueIndividualMatches(div:string){
  const out=KSMEngine.uniqueIndividualMatches(selectAllMatches(getState())?.[div]||[]);
  ksmSetDivisionMatches(div,out); // state.matches follows (it is allMatches[currentDivision], #15 PR 7)
  return selectAllMatches(getState())[div];
}
/**
 * number of first-round matches
 */
export function firstRoundName(n:number):RoundName{
  return KSMEngine.firstRoundName(n);
}
export function nextRoundFromName(name:RoundName):RoundName|null{
  return KSMEngine.nextRoundFromName(name);
}
export function previousRoundName(name:RoundName):RoundName|null{return KSMEngine.previousRoundName(name);// moved to app/engine/championship.ts
  }
export function expectedRoundCount(div?,round?){
  let labels=championshipLabels(div);let first=firstRoundName(labels.length);let count=labels.length;
  if(round===first)return count;
  let r=nextRoundFromName(first);
  while(r){count=Math.ceil(count/2);if(r===round)return count;if(r==='Final')break;r=nextRoundFromName(r)}
  return 0;
}
export function roundSequenceFromFirst(first:RoundName):RoundName[]{return KSMEngine.roundSequenceFromFirst(first);// moved to app/engine/championship.ts
  }
export function champMatchBySlot(div:string,round:RoundName,slot:number):Match|undefined{return (selectAllMatches(getState())[div]||[]).find(x=>x.championship&&x.position===round&&x.bracketSlot===slot)}
export function sourceLabelForRound(div?,prevRound?,slot?){
  return KSMEngine.sourceLabelForRound(selectAllMatches(getState())[div]||[],prevRound,slot);
}
/**
 * How many places of each pool feed the championship (pool label -> places).
 */
export function requiredSeedPlaces(div:string):Record<string, number>{
  const poolOnly=isPoolOnlyDivision(div);return KSMEngine.requiredSeedPlaces(poolOnly?selectPools(getState())[div][0]:null,poolOnly?[]:championshipLabels(div));
}
export function poolSeedResolution(poolLabel:string,div:string=selectCurrentDivision(getState())):SeedResolution{
  return ((KSMEngine.poolSeedResolution((selectPools(getState())[div]||[]).find(p=>p.label===poolLabel),poolLabel,selectAllMatches(getState())[div]||[],requiredSeedPlaces(div)[poolLabel]||2)) as SeedResolution);
}
/**
 * The standings row for a seed label ('A1'), or null while undecided.
 */
export function seedNameForLabel(div:string,label:string,onlyFinalized:boolean=true):PoolStandingRow|null{
  return KSMEngine.seedNameForLabel(label,poolLabel=>poolSeedResolution(poolLabel,div),onlyFinalized);
}
function championshipNodeSource(div:string,side:BracketSource):{name: string, dojo: string}|null{
  return KSMEngine.championshipNodeSource(side,label=>seedNameForLabel(div,label,true),selectAllMatches(getState())?.[div]||[]);
}
/**
 * Fills championship matches from pool seeds and earlier winners.
 */
export function syncChampionshipTemplate(div:string):Match[]{
  const arr=selectAllMatches(getState())?.[div]||[];
  if(!(selectChampionshipNodes(getState())?.[div]||[]).length)return arr;
  // The nodes' courts follow the division's court setting now, not the one at the draw: a division
  // split between the courts after the draw would otherwise have every bout go back to its old court.
  // Written to the store only when a court really changed.
  const drawn=selectChampionshipNodes(getState())[div];
  const nodes=((KSMEngine.championshipNodesForCourtMode(drawn,selectDivisionCourts(getState())?.[div]||'A')) as any[]);
  if(nodes.some((n,i)=>n.court!==drawn[i].court))ksmSetDraw('drawEntriesUpdated',ksmDrawWith(div,{championshipNodes:nodes}));
  // A moved bout (#13) stays on its court: only the plan sees it, the stored nodes keep the court the draw gives them.
  const moves=selectMatchCourts(getState());
  const played=nodes.map(n=>({...n,court:KSMEngine.movedCourt(moves,div,KSMEngine.matchCourtKeyForNode('champ',n))||n.court}));
  const plan=KSMEngine.syncChampionshipTemplate(div,played,arr,label=>seedNameForLabel(div,label,true));
  // Written through match-writes.js (#15 PR 13c-1): a division without a list gets one, the missing bouts are appended
  // (their indexes are the plan's), then the plan's values in one write; the list is read again for the caller.
  if(!Array.isArray(selectAllMatches(getState())?.[div]))ksmSetDivisionMatches(div,[]);
  // Self-heal: a generated championship node must always have a Match Object.
  plan.missing.forEach(m=>console.warn('KSM repaired missing championship Match Object',div,m.champNodeId));
  ksmAppendMatches(div,(plan.missing as Match[]));
  ksmUpdateMatches(div,plan.updates);
  return selectAllMatches(getState())[div];
}
function championshipSeeds(div?){
  return championshipLabels(div).map(([r,w])=>[r==='BYE'?{name:'BYE',dojo:''}:seedNameForLabel(div,r,true),w==='BYE'?{name:'BYE',dojo:''}:seedNameForLabel(div,w,true),r,w]);
}
export function recomputeChampionshipAdvancement(div:string){return syncChampionshipTemplate(div)}
export function maybeAdvanceChampionship(m:Match){if(!m||!m.championship||m.type!=='individual')return;syncChampionshipTemplate(m.division)}
export function maybeCreateChampionship(m:Match){if(!m||m.type!=='individual'||m.championship)return;syncChampionshipTemplate(m.division)}
// Replaceable by tests (KSMTest.app.poolPositionsResolved = ...): see app/modules/replaceable.js.
function poolPositionsResolvedImpl(poolLabel:string,div:string=selectCurrentDivision(getState())):boolean{return poolSeedResolution(poolLabel,div).complete;}
export const poolPositionsResolved=replaceable('poolPositionsResolved',poolPositionsResolvedImpl);
