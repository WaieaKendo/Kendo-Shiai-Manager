import {getState} from '../../store/index.ts';
import {selectAllMatches,selectCurrentCourt,selectCurrentDivision,selectCurrentIndex,selectMatchCourts,selectMatches,selectPools,selectSingleElimComps} from '../selectors.ts';
import {applyCourtState,findNextForCourt,individualMatchReady,ksmKeepOpenMatch,ksmPointerMatch} from './court-match-order.ts';
import {fusen,matchRequiresWinner,updateUndoButton} from './court-scoring-and-history.ts';
import {closeLineupDialog} from './team-lineup.ts';
import {renderContext,renderQueue,setCourtCompletePresentation} from './split-court-templates.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {ksmSignalCourtHeader,ksmSignalCourtScoreboard} from '../react-bridges/court.ts';
import {ksmSetFusenOpen} from '../react-bridges/shell.ts';
import {renderPublic} from '../results/live-scores.ts';
import {divisionComplete} from '../results/results-and-awards.ts';
import {redOnLeftForCourt,rememberLocalCourtDivision} from '../sync/sync-state-and-rebase.ts';
import {ksmSetting} from '../sync/cloud-session-and-autosave.ts';
// ---------- KSM v3.9.1 Scorekeeper redesign helpers ----------
export function matchDisplayMeta(m?){
  if(!m)return {division:'—', line:'No active match'};
  let division=m.division||selectCurrentDivision(getState())||'—';
  let line='';
  if(m.type==='teamPosition') line=`${m.teamWhite||''} vs ${m.teamRed||''} · ${m.position||'Team Match'}`;
  else if(m.type==='teamPlayoff') line=`${m.teamWhite||''} vs ${m.teamRed||''} · ${m.position||'Playoff'}`;
  else if(m.type==='kachinuki') line=`Kachinuki · ${m.position||'Winner Stays In'}`;
  else if(m.championship || m.pool==='Championship') line=`${m.position||'Championship'}${typeof selectCurrentIndex(getState())==='number'?' · Match '+(selectCurrentIndex(getState())+1):''}`;
  else line=`Pool ${m.pool||'A'}${typeof selectCurrentIndex(getState())==='number'?' · Match '+(selectCurrentIndex(getState())+1):''}`;
  return {division,line};
}
export function openFusenDialog(){
  const m=selectMatches(getState())?.[selectCurrentIndex(getState())];
  if(!m){return;}
  ksmSetFusenOpen(true,{white:m.white||'TBD',red:m.red||'TBD',redLeft:redOnLeftForCourt(selectCurrentCourt(getState()))});
}
export function closeFusenDialog(){
  ksmSetFusenOpen(false);
}
export function confirmFusen(side?){
  closeFusenDialog();
  // #38: the dialog asks who won; fusen() takes the forfeiting side (the stored label and F F points are unchanged).
  fusen(side==='W'?'R':'W');
}
document.addEventListener('keydown',function(e){
  if(e.key==='Escape'){closeFusenDialog();closeLineupDialog();}
});


// ---------- KSM v3.9.1 Score rendering ----------
export function ensureScorableCurrentMatch(){
  const court=selectCurrentCourt(getState())||'A',div=selectCurrentDivision(getState());
  if(!div)return null;
  const arr=selectAllMatches(getState())?.[div]||[];
  const active=arr[selectCurrentIndex(getState())];
  // state.matches is allMatches[currentDivision] (derived, #15 PR 7), so it is already `arr`.
  if(individualMatchReady(active)&&matchBelongsToCourt(active,court))return active;
  const next=findNextForCourt(court,div,0);
  if(next.division!==div){// a grand champion that waits: the court goes on to its next ready match (#210)
    applyCourtState(court,next,true);rememberLocalCourtDivision(court,next.division);ksmSignalCourtHeader({currentDivision:next.division});
    return selectMatches(getState())[selectCurrentIndex(getState())]||null;
  }
  // Not off its open match for a moved one (#13), or for one of a draw with "Winner of" places that became ready meanwhile (#210).
  const keeps=selectMatchCourts(getState())||[...(selectSingleElimComps(getState())?.[div]||[]),...(selectPools(getState())?.[div]||[]).flatMap(p=>p.players||[])].some(c=>c?.winnerOf);
  if(next.index<arr.length){applyCourtState(court,keeps?ksmKeepOpenMatch(court,next,ksmPointerMatch(court),active):next,true);return selectMatches(getState())[selectCurrentIndex(getState())]||null;}
  return null;
}


// ---------- KSM v3.9.1 Header helpers ----------
export function updateScoreTournamentName(){
  // The React court header (35-react-court.js) shows it.
  ksmSignalCourtHeader({tournamentName:ksmSetting('tName')||'Kendo Tournament'});
}

// renderScore() (step 4a of #136; was app/js/22-scorekeeper-screen.js): ONE final function. 32-split-court-templates.js used to
// reassign it at load (the "division complete" screen, then the original); the original body is renderScoreForMatch().
// Nothing called renderScore() between the two files' load (no load-time call before 32-).
function renderScoreForMatch(){
  // The court screen is React (app/react/court/, 35-react-court.js): the division title, match
  // line and match display are published to it instead of written (M.8).
  updateScoreTournamentName();
  let m=ensureScorableCurrentMatch();
  if(m && !matchBelongsToCourt(m,selectCurrentCourt(getState())||'A'))m=null;
  const meta=matchDisplayMeta(m);
  ksmSignalCourtHeader({matchLine:meta.line,divisionTitle:m?meta.division:(selectCurrentDivision(getState())||'—'),requiresWinner:m?!!matchRequiresWinner(m):null,redLeft:redOnLeftForCourt(selectCurrentCourt(getState()))});
  ksmSignalCourtScoreboard(m);
  renderQueue();renderPublic();renderContext();
  // #216: the Lineup button and the one-tap fusen follow the match on the screen (published with Undo/Redo).
  updateUndoButton();
}
export function renderScore(){
  const div=selectCurrentDivision(getState());
  const current=selectMatches(getState())?.[selectCurrentIndex(getState())];
  if(div&&divisionComplete(div)&&(!current||current.done||!matchBelongsToCourt(current,selectCurrentCourt(getState())||'A'))){
    updateScoreTournamentName();ksmSignalCourtHeader({divisionTitle:div,matchLine:'Division complete'});setCourtCompletePresentation(div,true);renderQueue();renderPublic();renderContext();return;
  }
  setCourtCompletePresentation(div,false);renderScoreForMatch();
}
