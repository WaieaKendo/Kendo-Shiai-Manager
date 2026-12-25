// #119: "All Finals on the third court". A Final sent there is a moved match (#13, match-courts-store.ts), so the queues, the
// brackets, a save conflict and Overview's "Move back" treat it as one. A Final staff moved elsewhere has its own entry and
// stays where they put it until its division is drawn again or the setting is chosen again.
import {getState,holdNotifications} from '../../store/index.ts';
import {selectAllMatches,selectChampionshipNodes,selectDivisionCourts,selectMatchCourts,selectSingleElimNodes,selectTeamBracketNodes} from '../selectors.ts';
import {ksmClearMatchCourts,ksmMatchHeld,ksmSetMatchCourts} from './match-courts-store.ts';
import * as KSMEngine from '../../engine/index.ts';

const finalsState=()=>({divisionCourts:selectDivisionCourts(getState()),matchCourts:selectMatchCourts(getState()),singleElimNodes:selectSingleElimNodes(getState()),championshipNodes:selectChampionshipNodes(getState()),teamBracketNodes:selectTeamBracketNodes(getState())});

/** A drawn division whose Final has no court of its own choice yet: sent to the third court, when the setting says so. */
export function ksmPlaceFinals(division:string){
  if(!KSMEngine.finalsOnCenterCourt(getState().tournament.settings))return;
  const st=finalsState(),c=KSMEngine.CENTER_COURT;
  for(const f of KSMEngine.finalsOf(st,division))if(!KSMEngine.movedCourt(st.matchCourts,division,f.key)&&f.drawn!==c)ksmSetMatchCourts(division,[f.key],c,true);
}
/** The setting was chosen: every Final not started yet goes to the third court, or back to the court it was drawn on. */
export function ksmSendFinals(){holdNotifications(()=>{
  const st=finalsState(),c=KSMEngine.CENTER_COURT,there=KSMEngine.finalsOnCenterCourt(getState().tournament.settings);
  for(const division of Object.keys(selectAllMatches(getState())||{}))for(const f of KSMEngine.finalsOf(st,division)){
    const at=KSMEngine.movedCourt(st.matchCourts,division,f.key)||f.drawn,to=there?c:f.drawn;
    if(to&&at!==to&&(there||at===c))ksmSetMatchCourts(division,[f.key],to);
  }
  // A grand champion whose draw is gone (a source switched off) keeps its moves for the next one: not to a court left here.
  if(!there)for(const [division,moves] of Object.entries(st.matchCourts||{}))if(!selectAllMatches(getState())?.[division]?.length&&Object.values(moves||{}).includes(c))ksmClearMatchCourts(division);
})}
/** What stays on the third court when its Finals that have not started go home; null when it can be switched off. */
export function ksmHeldOnCenterCourt(state:TournamentState):string|null{
  const c=KSMEngine.CENTER_COURT,st=finalsState(),all:Record<string,Match[]>={},moves:Record<string,Record<string,string>>={};
  for(const [division,list] of Object.entries(state.allMatches||{})){
    const home=new Set(KSMEngine.finalsOf(st,division).filter(f=>f.drawn!==c&&!list.some((m,i)=>KSMEngine.matchCourtKey(m)===f.key&&ksmMatchHeld(division,m,i))).map(f=>f.key));
    all[division]=list.filter(m=>!home.has(KSMEngine.matchCourtKey(m)));
    if(list.length)moves[division]=Object.fromEntries(Object.entries(st.matchCourts?.[division]||{}).filter(([key])=>!home.has(key)));
  }
  return KSMEngine.courtStillUsedBy({...state,allMatches:all,matchCourts:moves},c);
}
