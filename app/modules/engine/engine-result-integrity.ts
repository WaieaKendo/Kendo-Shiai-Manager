import {state} from '../app-state.js';
import {ksmUpdateMatch} from '../court/match-writes.ts';
import * as KSMEngine from '../../engine/index.ts';
function completedResultWinnerValid(m:Match,winner:string):boolean{
  return KSMEngine.completedResultWinnerValid(m,winner);
}
function completedResultSnapshotValid(m:Match,snapshot?:CompletedResult):boolean{
  return KSMEngine.completedResultSnapshotValid(m,snapshot);
}
/**
 * Winner's name from the points, or 'Hikiwake'.
 */
function scoreWinnerOf(m:Match):string{
  return KSMEngine.scoreWinnerOf(m);
}
function pointsFor(m:Match,side:'W'|'R'):PointLetter[]{return KSMEngine.pointsFor(m,side);// moved to app/engine/bracket-helpers.ts
  }
/**
 * Winner's name (the saved result when it is valid), or 'Hikiwake'.
 */
export function winnerOf(m:Match):string{
  return KSMEngine.winnerOf(m);
}
export function completedResultSnapshot(m:Match):CompletedResult{
  return KSMEngine.completedResultSnapshot(m,new Date().toISOString()) as CompletedResult;
}
export function repairCompletedMatchResults(targetState:TournamentState=state,source:string='load'):{restored:number,created:number,reopened:number}{
  const plan=KSMEngine.planCompletedResultRepairs(targetState?.allMatches,new Date().toISOString());
  // Each repair is one write (#15 PR 13c-1: match-writes.js; a payload copy is written in place).
  plan.repairs.forEach(r=>{
    if(r.action==='reopen'){
      // A completed elimination match without an identifiable winner is unsafe.
      // Re-open the feeder instead of allowing the literal word Hikiwake to
      // advance into a semifinal/final and freeze the bracket.
      const m=ksmUpdateMatch(r.division,r.index,r.set,['completedResult'],targetState) as Match;
      console.warn('[KSM Result Integrity] Re-opened completed winner-required match with no winner',{source,division:r.division,index:r.index,position:m.position,white:m.white,red:m.red});
    }else ksmUpdateMatch(r.division,r.index,r.set,[],targetState);
  });
  const {restored,created,reopened}=plan;
  if(restored||created||reopened)console.info('[KSM Result Integrity] Normalized completed match results',{source,restored,created,reopened});
  return {restored,created,reopened};
}
