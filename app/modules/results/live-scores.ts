import {getState} from '../../store/index.ts';
import {selectAllMatches,selectChampionshipNodes,selectCurrentDivision,selectMatchCourts,selectPools,selectSingleElimComps,selectSingleElimNodes,selectTeamBracketNodes} from '../selectors.ts';
import {isTeamMatch,sortIndividualDivisionMatches,sortTeamMatches} from '../court/court-match-order.ts';
import {teamSideLabel} from '../court/court-queue-and-views.ts';
import {championshipLabels,firstRoundName,previousRoundName,sourceLabelForRound} from '../engine/engine-championship.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {ksmNodeCourt} from '../engine/engine-pools.ts';
import {sideLabelGeneric} from '../engine/engine-single-elim.ts';
import {ksmDrawPlaces} from '../engine/structure-store.ts';
import * as KSMEngine from '../../engine/index.ts';
import {ksmLinkParams} from '../links/path-urls.ts';
import {closeNavMenus} from '../navigation.ts';
import {ksmRenderLiveScores} from '../react-bridges/live-scores.ts';
import {tvLink} from '../sync/cloud-realtime-save-and-load.ts';
import {cloudSession,saveNow} from '../sync/cloud-session-and-autosave.ts';
// ==========================================================
// KSM v3.9.1 — Live Scores render modes
// ==========================================================
export function audienceMeta(m?){
  if(!m)return {division:'—',line:'No active match'};
  let line='';
  if(m.type==='teamPosition'||m.type==='teamPlayoff'||m.type==='kachinuki'){
    line=m.position||m.pool||'Team Match';
  }else if(m.championship||m.pool==='Championship'){
    line=m.position||'Championship';
  }else{
    line=`Pool ${m.pool||'A'}`;
  }
  return {division:m.division||selectCurrentDivision(getState())||'—',line};
}
export function renderPublic(){
  // Live Scores is React (app/react/features/live-scores/, 36-react-live-scores.js): this only
  // signals; publish.ts computes the screen (M.13, #136) and, on a TV device, redraws the TV too.
  ksmRenderLiveScores();
}
export function tvIndividualSideLabel(match?,side?){
  const direct=side==='white'?match?.white:match?.red;if(direct)return direct;
  // Before the championship wording: a single elimination bout is a championship bout too (#13).
  const pending=match&&KSMEngine.pendingMatchSideLabel(match,side,ksmDrawPlaces(match.division),selectSingleElimNodes(getState())?.[match.division]);if(pending)return pending;
  if(match?.championship){
    const node=(selectChampionshipNodes(getState())?.[match.division]||[]).find(n=>n.id===match.champNodeId);
    if(node){const source=side==='white'?node.right:node.left;if(source?.seed)return source.seed;if(source?.ref){const prev=(selectChampionshipNodes(getState())?.[match.division]||[]).find(n=>n.id===source.ref);return `Winner of ${prev?.round||'Previous Round'} Match ${(prev?.slot??0)+1}`}}
    if(match.position&&match.position!==firstRoundName(championshipLabels(match.division).length)){const prev=previousRoundName(match.position);const slot=(match.bracketSlot||0)*2+(side==='white'?1:0);return sourceLabelForRound(match.division,prev,slot).name}
  }
  if(match?.singleElim&&match.elimNodeId){const node=(selectSingleElimNodes(getState())?.[match.division]||[]).find(n=>n.id===match.elimNodeId);if(node)return sideLabelGeneric(side==='white'?node.right:node.left,match.division)}
  return 'TBD';
}
function tvTeamNodeEntries(court?,current?){
  const div=current.division,nodes=selectTeamBracketNodes(getState())?.[div]||[],all=selectAllMatches(getState())?.[div]||[],entries=[],seen=new Set();
  let currentNodeIndex=nodes.findIndex(n=>n.id===current.teamNodeId);
  if(currentNodeIndex<0&&current.teamPair){
    const sibling=all.find(x=>x.teamPair===current.teamPair&&x.teamNodeId);
    if(sibling)currentNodeIndex=nodes.findIndex(n=>n.id===sibling.teamNodeId);
  }
  nodes.forEach((node,nodeIndex)=>{
    if(nodeIndex<=currentNodeIndex||node.winner)return;
    const nodeCourt=String(ksmNodeCourt(div,'team',node)||'').toUpperCase();
    if(nodeCourt&&nodeCourt!=='BOTH'&&nodeCourt!==court)return;
    const matches=all.filter(m=>isTeamMatch(m)&&m.teamNodeId===node.id&&!m.done);
    const m=matches[0];
    const white=m?(m.teamWhite||m.wdojo||teamSideLabel(node.right,div)):teamSideLabel(node.right,div);
    const red=m?(m.teamRed||m.rdojo||teamSideLabel(node.left,div)):teamSideLabel(node.left,div);
    const key=m?.teamPair||node.id;
    if(seen.has(key))return;
    seen.add(key);
    entries.push({teamWhite:white||'TBD',teamRed:red||'TBD',position:node.round||m?.position||'',teamNodeId:node.id,teamPair:m?.teamPair||'',placeholder:!m});
  });
  return entries;
}
export function tvUpcomingMatches(court?,current?,teamMode=false){
  let all=selectAllMatches(getState())[current.division]||[];
  if(all.some(isTeamMatch))all=sortTeamMatches(current.division);else all=sortIndividualDivisionMatches(current.division,all);
  const idx=KSMEngine.matchIndexIn(all,current); // by sync identity, not Match Object identity (#15, before 13c)
  let candidates=KSMEngine.matchesAfter(selectMatchCourts(getState()),current.division,all,idx,selectSingleElimComps(getState()),selectPools(getState())).filter(x=>!x.done&&matchBelongsToCourt(x,court));
  if(teamMode){
    const seen=new Set(),actual=[];
    candidates.forEach(x=>{
      const key=x.teamPair||x.teamNodeId||`${x.teamWhite}|${x.teamRed}`;
      if(!isTeamMatch(x)||key===current.teamPair||seen.has(key))return;
      seen.add(key);actual.push(x);
    });
    tvTeamNodeEntries(court,current).forEach(x=>{
      const key=x.teamPair||x.teamNodeId||`${x.teamWhite}|${x.teamRed}`;
      if(!seen.has(key)){seen.add(key);actual.push(x)}
    });
    return actual.slice(0,2);
  }
  return candidates.slice(0,2);
}
export async function launchTvDisplay(court?){closeNavMenus();if(!cloudSession.tournamentId)await saveNow();if(!cloudSession.tournamentId){alert('Save the tournament to cloud before opening TV Display.');return}window.open(tvLink(court),'_blank','noopener')}

// The TV's assigned court (step 4a of #136; was app/js/25-live-scores.js). Read from the address by initTvAssignedCourt()
// (app/js, where 25- used to load): ksmLinkParams() cannot be read while the modules load. Tests read the name.
let KSM_TV_ASSIGNED_COURT;
export function initTvAssignedCourt(){KSM_TV_ASSIGNED_COURT=(()=>{const value=(ksmLinkParams().get('court')||'A').toUpperCase();return value==='B'?'B':'A'})()}
export function tvAssignedCourt(){return KSM_TV_ASSIGNED_COURT}

// ==========================================================
// KSM v3.10.9 — spectator presentation refinements (was app/js/31-spectator-refinements.js)
// ==========================================================
export function poolDisplayComplete(div?,label?){
  const matches=(selectAllMatches(getState())?.[div]||[]).filter(match=>match.pool===label&&!match.championship);
  return matches.length>0&&matches.every(match=>match.done);
}
