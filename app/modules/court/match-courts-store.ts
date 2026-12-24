// A court per match (#13): every write of `state.matchCourts` (app/engine/match-courts.ts says what it holds). The map is the
// `tournament` slice's, written by one action, tournament/matchCourtsChanged, with the whole new map. The matches' own
// `court`, which the queues read, is written with it in one store notification (match-writes.ts).
// Like the other store helpers, none of these saves or renders: the caller does.
import {dispatch,getState,holdNotifications,tournamentSlice} from '../../store/index.ts';
import {selectAllMatches,selectCourtState,selectCurrentCourt,selectCurrentDivision,selectCurrentIndex,selectMatchCourts,selectMatches,selectScore,selectTeamBracketNodes} from '../selectors.ts';
import {settingsMeta} from '../sync/cloud-session-and-autosave.ts';
import {ksmShowMatch} from '../device-actions.ts';
import {findNextForCourt} from './court-match-order.ts';
import {ksmResolveCourts} from './court-pointers-store.ts';
import {loadScoreFromMatch} from './court-scoring-and-history.ts';
import {claimIsFresh} from './match-claim.ts';
import {ksmUpdateMatches} from './match-writes.ts';
import * as KSMEngine from '../../engine/index.ts';
/** The whole map put in place (a failed regenerate's old one); nothing when it is the store's already. */
export function ksmPutMatchCourts(matchCourts:TournamentState['matchCourts']){
  if(selectMatchCourts(getState())!==matchCourts)dispatch(tournamentSlice.actions.matchCourtsChanged({matchCourts},settingsMeta()));
}
/** `division`'s moves forgotten (drawn again, removed, its court chosen in Setup), or everyone's; nothing when there are none. The matches' courts are the caller's. */
export function ksmClearMatchCourts(division?:string){
  const now=selectMatchCourts(getState());
  if(!now||(division===undefined?!Object.keys(now).length:!Object.hasOwn(now,division)))return;
  const next=division===undefined?{}:{...now};
  if(division!==undefined)delete next[division];
  ksmPutMatchCourts(next);
}
/** `division`'s unfinished matches put on their moved courts again (its list was built again from the draw). */
export function ksmReapplyMatchCourts(division:string){
  ksmUpdateMatches(division,KSMEngine.applyMatchCourts(selectMatchCourts(getState()),division,selectAllMatches(getState())?.[division]));
}
/** This device's pad holds points for the match it shows, before they reach the match. */
function ksmPadHasPoints(){const s=selectScore(getState());return !!s&&!!((s.W||[]).length||(s.R||[]).length||Number(s.WT)||Number(s.RT))}
/**
 * Moves what `keys` name (KSMEngine.matchCourtKey()) to `court`. Returns null when it did, else why not, with nothing
 * changed: one match that has started, or is held by a device, refuses the whole call.
 */
export function ksmSetMatchCourts(division:string,keys:readonly string[],court:string):string|null{
  if(court!=='A'&&court!=='B')return 'Choose Court A or Court B.';
  const wanted=new Set(keys),list=selectAllMatches(getState())?.[division]||[];
  const moves=(m:Match|undefined)=>!!m&&wanted.has(KSMEngine.matchCourtKey(m));
  // A bracket pairing whose teams are not known yet has no bouts: its node stands for it.
  const known=new Set([...list.map(m=>KSMEngine.matchCourtKey(m)),...(selectTeamBracketNodes(getState())?.[division]||[]).map(n=>KSMEngine.matchCourtKeyForNode('team',n))]);
  if(!wanted.size||[...wanted].some(key=>!key||!known.has(key)))return 'This match is not in the draw any more.';
  const shown=selectCurrentDivision(getState())===division?selectCurrentIndex(getState()):-1;
  if(list.some((m,i)=>moves(m)&&(KSMEngine.matchStarted(m)||claimIsFresh(m.scoredBy)||(i===shown&&ksmPadHasPoints()))))return 'A match that has started cannot be moved to the other court.';
  return holdNotifications(()=>{
    const now=selectMatchCourts(getState())||{};
    ksmPutMatchCourts({...now,[division]:{...now[division],...(Object.fromEntries([...wanted].map(key=>[key,court])) as Record<string,'A'|'B'>)}});
    // The courts that were on a moved match, read before the look-up below can sort the list.
    const left=['A','B'].filter(c=>{const cs=selectCourtState(getState())?.[c];return c!==court&&cs?.division===division&&moves(list[cs.index])});
    const own=selectCurrentCourt(getState())||'A',ownLeft=own!==court&&moves(list[shown]);
    ksmReapplyMatchCourts(division);
    ksmResolveCourts(left,c=>findNextForCourt(c,division,0));
    // This device's own view goes on with its court: a view left on the moved match would put the court back on it at the
    // next court action (syncOwnCourtPointer()).
    if(ownLeft){ksmShowMatch(findNextForCourt(own,division,0).index);loadScoreFromMatch(selectMatches(getState())[selectCurrentIndex(getState())])}
    return null;
  });
}
