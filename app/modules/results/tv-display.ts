import {getState} from '../../store/index.ts';
import {selectAllMatches,selectCourtActiveDivision,selectCourtState} from '../selectors.ts';
import {individualMatchesInOrder,isTeamMatch} from '../court/court-match-order.ts';
import {courtCurrentMatch,teamSideLabel} from '../court/court-queue-and-views.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {ksmRenderTv} from '../react-bridges/tv.ts';
import {audienceMeta,tvIndividualSideLabel,tvUpcomingMatches} from './live-scores.ts';
import {divisionComplete} from './results-and-awards.ts';
import {resultPlacements} from './results-screen.ts';
import {ksmDrawPlaces} from '../engine/structure-store.ts';
import * as KSMEngine from '../../engine/index.ts';
// ==========================================================
// KSM v3.15.14 — clean-room fixed-grid TV renderer
// ==========================================================
function tv3Side(match,side,teamMode){
  if(teamMode)return side==='white'?(match.teamWhite||match.wdojo||teamSideLabel(match.right,match.division)||'TBD'):(match.teamRed||match.rdojo||teamSideLabel(match.left,match.division)||'TBD');
  return tvIndividualSideLabel(match,side);
}
function tv3UpcomingModel(court,current,teamMode){
  const found=(tvUpcomingMatches(court,current,teamMode)||[]).slice(0,2).map(m=>({
    left:tv3Side(m,'white',teamMode),right:tv3Side(m,'red',teamMode),
    leftSub:teamMode?(m.position||m.round||''):(m.wdojo||m.position||''),
    rightSub:teamMode?'':(m.rdojo||''),round:teamMode?(m.position||m.round||''):''
  }));
  while(found.length<2)found.push(null);
  return found;
}
/** #210: while a grand champion waits for its divisions, its next matches on the court with their "Winner of" labels; else two empty cards. */
function tv3WaitingMatches(court,division){
  const waits=division&&KSMEngine.hasWinnerSlots(ksmDrawPlaces(division));
  const next=waits?individualMatchesInOrder(division,selectAllMatches(getState())?.[division]||[]).filter(m=>!m.done&&matchBelongsToCourt(m,court)).slice(0,2):[];
  const cards=next.map(m=>({left:tv3Side(m,'white',false),right:tv3Side(m,'red',false),leftSub:m.wdojo||'',rightSub:m.rdojo||'',round:''}));
  return [cards[0]||null,cards[1]||null];
}
export function buildTV3ViewModel(court){
  const data=courtCurrentMatch(court);
  const division=selectCourtActiveDivision(getState())?.[court]||selectCourtState(getState())?.[court]?.division||null;
  if(!data){
    if(division&&divisionComplete(division)&&resultPlacements(division).length){
      return {court,empty:false,division,format:'results',meta:{division,line:'Final Results'},upcoming:[null,null]};
    }
    return {court,empty:true,division,upcoming:tv3WaitingMatches(court,division)};
  }
  const m=data.match,meta=audienceMeta(m),teamMode=isTeamMatch(m);
  return {court,empty:false,division:m.division,data,match:m,meta,teamMode,format:m.type==='kachinuki'?'kachinuki':(teamMode?'team':'individual'),upcoming:tv3UpcomingModel(court,m,teamMode)};
}
export function renderTvDisplay(){
  // The TV display is React (app/react/features/tv/, 37-react-tv.js): this only signals;
  // publish.ts computes what buildTV3ViewModel() chose into data (M.13, #136).
  ksmRenderTv();
}
