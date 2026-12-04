import {getState} from '../../store/index.ts';
import {selectAllMatches,selectTeamElimTeams} from '../selectors.ts';
import {eligibleTeams} from './engine-pools.ts';
import {teamPairMatches} from './engine-standings-and-tiebreaks.js';
import {syncTeamBracket} from './engine-team-matches.ts';
import {ksmTeamSettings} from '../registration/team-divisions.js';
import * as KSMEngine from '../../engine/index.ts';
/**
 * Bracket side: team number n (1-based registration order).
 */
function T(n:number):BracketSource{
  return KSMEngine.teamSource(n);
}
/**
 * Bracket side: winner of node id.
 */
function W(id:string):BracketSource{
  return KSMEngine.winnerSource(id);
}
function N(id:string,round:RoundName,court:Court,left:BracketSource|null,right:BracketSource|null,slot:number):TeamBracketNode{
  return KSMEngine.teamNode(id,round,court,left,right,slot);
}
/**
 * Frozen bracket template for n teams (also used for individual single elimination).
 */
export function teamBracketNodesForCount(n:number):TeamBracketNode[]{
  const nodes=KSMEngine.teamBracketNodesForCount(n);
  if(!nodes){alert('Team single-elimination templates currently support 2–32 teams.');return [];}
  return nodes;
}
/**
 * Adds a pairing's bouts (one kachinuki bout, or one per position).
 * White team
 * Red team
 */
function addTeamPairMatches(m:Match[],div:string,a:Team,b:Team,pool:string,pairId:string,court:Court,matchFmt:string,slots:TeamPosition[]){
  m.push(...((KSMEngine.teamPairMatchObjects(div,a,b,pool,pairId,court,matchFmt,slots)) as Match[]));
}
/**
 * Next lineup indexes after a kachinuki bout: the winner stays, a draw eliminates both (except a last player).
 */
function kachinukiTransitionState(m:Match):{wi: number, ri: number, whiteExhausted: boolean, redExhausted: boolean}{
  return KSMEngine.kachinukiTransitionState(m);
}
function kachinukiPairWinner(div:string,pair:string):string|null{
  return KSMEngine.kachinukiPairWinner(teamPairMatches(div,pair));
}
/**
 * Winning team name of a pairing, or null while undecided.
 */
export function teamWinner(div:string,pair:string):string|null{
  return KSMEngine.teamWinner(selectAllMatches(getState())[div]||[],pair);
}
export function maybeAdvanceTeamBracket(m:Match){
  if(!m || !(m.type==='teamPosition'||m.type==='teamPlayoff'||m.type==='kachinuki'))return;
  let div=m.division, fmt=ksmTeamSettings(div).teamTournamentFormat||'Single Elimination';
  if(fmt!=='Single Elimination')return;
  syncTeamBracket(div,selectAllMatches(getState())[div]||[],selectTeamElimTeams(getState())?.[div]||eligibleTeams(div));
}
