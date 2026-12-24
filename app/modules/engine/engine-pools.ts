import {getState} from '../../store/index.ts';
import {selectAllMatches,selectChampionshipNodes,selectMatchCourts,selectCompetitors,selectDivisionCourts,selectDivisionTypes,selectPools,selectTeamDivisions,selectTeamElimTeams,selectTeams} from '../selectors.ts';
import {ksmTeamDivision} from '../registration/team-divisions.ts';
import {ksmDrawHolds,ksmEditedPools,ksmSetDraw} from './structure-store.ts';
import * as KSMEngine from '../../engine/index.ts';
/**
 * Dojo group used to keep dojo-mates apart in pools (Aiea and Waipahu count as one).
 */
function clubGroup(d:string):string{
  return KSMEngine.clubGroup(d);// moved to app/engine/pools.ts
}
/**
 */
function shuffleDeterministic<T extends {name: string, dojo: string}>(arr:T[]):T[]{
  return KSMEngine.shuffleDeterministic(arr);// moved to app/engine/pools.ts
}
/**
 * Registered competitors of a division who are not no-shows.
 */
export function eligibleIndividuals(div:string):Competitor[]{
  return KSMEngine.eligibleIndividuals(selectCompetitors(getState()),div);
}
export function eligibleTeams(div:string):Team[]{
  return KSMEngine.eligibleTeams(selectTeams(getState()).filter(t=>!selectTeamDivisions(getState())||(t.teamDivisionId||'Team Tournament')===div));
}
/**
 * A team bracket's places as the draw has them (`teamElimTeams`: the drawn order, `null` = an empty place), each team's
 * members as Registration has them now, so a roster edit after the draw reaches the bouts made later and a place never
 * moves with registration order (#216). A division with no drawn list: its eligible teams.
 */
export function teamBracketPlaces(div:string):(Team|null|undefined)[]{
  const stored=selectTeamElimTeams(getState())?.[div];
  return stored?.length?KSMEngine.currentTeamPlaces(stored as Team[],(selectTeams(getState())||[]).filter(t=>(t.teamDivisionId||'Team Tournament')===div)):eligibleTeams(div);
}
/**
 * Pool sizes for n entrants (frozen template library). Delegates to app/engine/pools.ts.
 */
function poolSizes(n:number):number[]{
  return KSMEngine.poolSizes(n);// moved to app/engine/pools.ts
}
export function poolPlayerSlotLetter(index:number):string{
  return KSMEngine.poolPlayerSlotLetter(index);// moved to app/engine/pools.ts
}
/**
 * Gives each pool player its A/B/C/D slot (copies the players).
 */
export function assignPoolPlayerSlots(pools:Pool[]):Pool[]{
  KSMEngine.assignPoolPlayerSlots(pools).forEach((p,i)=>{pools[i].players=p.players});return pools;// moved to app/engine/pools.ts
}
export function poolPlayerSlot(player:PoolPlayer,index:number):string{
  return KSMEngine.poolPlayerSlot(player,index);// moved to app/engine/pools.ts
}
/**
 * Seeds, then dojo-separated fill.
 */
function buildPools(comps:Competitor[]):Pool[]{
  return KSMEngine.buildPools(comps);// moved to app/engine/pools.ts
}
export function divisionCourtMode(div:string):CourtMode{return selectDivisionCourts(getState())[div]||'A'}
export function poolCourtFor(div:string,poolLabel:string,pools:Pool[]=selectPools(getState())[div]||[]):Court{let mode=divisionCourtMode(div);let pool=pools.find(p=>p.label===poolLabel);if(pool&&pool.court)return pool.court;if(mode!=='split')return mode as Court;let idx=pools.findIndex(p=>p.label===poolLabel),aCount=Math.floor(pools.length/2);let court=(idx>=0&&idx<aCount?'A':'B') as Court;if(pool)ksmKeepPoolCourt(div,pool,court);return court}
/**
 * The split court a pool was given is kept on the pool (poolCourtFor() reads it first next time; the snapshot carries it).
 * A pool of the draw is store data (#15 PR 12a): a new pool row in one tournament/drawEntriesUpdated (in both maps when
 * a team round robin shares it, ksmEditedPools()). Any other pool (the pool editor's copy, a list a caller built) is
 * written as before; a stale pool of an older draw (frozen in the tests) is left alone, as nothing reads it any more.
*/
function ksmKeepPoolCourt(div:string,pool:Pool,court:Court){
  if(ksmDrawHolds(div,pool))ksmSetDraw('drawEntriesUpdated',ksmEditedPools(div,p=>p===pool?{...p,court}:p));
  else if(!Object.isFrozen(pool))pool.court=court;
}
/**
 * The court of a bracket node's bout, moved (#13) or drawn (KSMEngine.bracketNodeCourt(), the one rule every screen uses); a
 * championship slot without a node is given as {round, slot}, with how many are in its round.
 */
export function ksmNodeCourt(div:string,kind:'elim'|'champ'|'team',node:{id?:string,round?:string,slot?:number,court?:string},inRound?:number):Court|undefined{
  return KSMEngine.bracketNodeCourt({divisionCourts:selectDivisionCourts(getState()),matchCourts:selectMatchCourts(getState()),championshipNodes:selectChampionshipNodes(getState())},div,kind,node,inRound) as Court|undefined;
}
/** Whether Court `court` lists the division: its court setting (split and a team event on both), or a match moved there (#13). */
export function ksmDivisionOnCourt(div:string,court:string):boolean{
  const c=selectDivisionCourts(getState())[div]||'A';
  return c===court||c==='split'||(isTeamDivision(div)&&(selectDivisionCourts(getState())[div]||'Both')==='Both')||KSMEngine.divisionMovedTo(selectMatchCourts(getState()),div,court,selectAllMatches(getState())?.[div]);
}
/** Whether a single elimination shows each court its own queue: split between the courts, or by moved matches (#13). */
export function ksmSplitPresentation(div:string):boolean{
  return divisionCourtMode(div)==='split'||KSMEngine.splitByMoves(selectMatchCourts(getState()),div,selectAllMatches(getState())?.[div]);
}
export function championshipCourtFor(div:string,round:RoundName,slot:number,totalInRound:number):Court{
  return KSMEngine.championshipCourtFor(divisionCourtMode(div),round,slot,totalInRound) as Court;
}
const POOL_MATCH_TEMPLATES=Object.freeze({
  2:Object.freeze([[0,1]]),
  3:Object.freeze([[0,1],[2,1],[2,0]]),
  4:Object.freeze([[0,1],[2,3],[2,0],[1,3],[1,2],[3,0]])
});
/**
 * Bout order of a pool as [white, red] player indexes.
 */
export function poolMatchPairs(size:number):number[][]{
  return KSMEngine.poolMatchPairs(size);// moved to app/engine/pools.ts
}
export function buildPoolMatches(div:string,pools:Pool[]):Match[]{
  return KSMEngine.buildPoolMatches(div,pools,(pools||[]).map(pool=>poolCourtFor(div,pool.label,pools)));// moved to app/engine/pools.ts
}
export function isTeamDivision(div:string):boolean{return !!ksmTeamDivision(div)||div==='Team Tournament'||/team|kachinuki/i.test(selectDivisionTypes(getState())[div]||'')}
