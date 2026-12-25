// A court per match (#13): every write of `state.matchCourts` (app/engine/match-courts.ts says what it holds). The map is the
// `tournament` slice's, written by one action, tournament/matchCourtsChanged, with the whole new map. The matches' own
// `court`, which the queues read, is written with it in one store notification (match-writes.ts).
// Like the other store helpers, none of these saves or renders: the caller does.
import {dispatch,getState,holdNotifications,tournamentSlice} from '../../store/index.ts';
import {selectAllMatches,selectCourtState,selectCurrentCourt,selectCurrentDivision,selectCurrentIndex,selectMatchCourts,selectMatches,selectScore,selectSingleElimNodes,selectChampionshipNodes,selectTeamBracketNodes} from '../selectors.ts';
import {settingsMeta} from '../sync/cloud-session-and-autosave.ts';
import {ksmShowMatch} from '../device-actions.ts';
import {findNextForCourt} from './court-match-order.ts';
import {ksmResolveCourts} from './court-pointers-store.ts';
import {loadScoreFromMatch} from './court-scoring-and-history.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {poolCourtFor} from '../engine/engine-pools.ts';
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
/**
 * Bouts made during play (a tiebreak, a playoff, kachinuki's next bout), on the court they were moved to: an Undo takes a
 * moved bout away, Next Match makes it again, and a first tiebreak goes where its pool's were moved. A tie made again between others starts unmoved: the moves of its series, whose
 * players are not all in it, are forgotten first. The same list when none is moved.
 */
export function ksmOnMovedCourts<M extends object>(division:string,made:M[]):M[]{
  const series=KSMEngine.tiebreakSeriesKey(made[0]),keys=made.map(m=>KSMEngine.matchCourtKey(m)),now=selectMatchCourts(getState()),entries=now?.[division];
  if(!entries)return made;
  if(series&&Object.keys(entries).some(k=>k.startsWith(series)&&!keys.includes(k))){
    const kept=Object.entries(entries).filter(([k])=>!k.startsWith(series));
    if(kept.length)ksmPutMatchCourts({...now,[division]:Object.fromEntries(kept)});else ksmClearMatchCourts(division);
  }
  const moves=selectMatchCourts(getState());
  return made.map((m,i)=>{const court=KSMEngine.movedCourtFor(moves,division,m);return court?{...m,court}:m});
}
/** This device's pad holds points for the match it shows, before they reach the match. */
export function ksmPadHasPoints(){const s=selectScore(getState());return !!s&&!!((s.W||[]).length||(s.R||[]).length||Number(s.WT)||Number(s.RT))}
/**
 * The entries of `division` after a move, with the tiebreaks still to come of a pool that has nothing left on their court back
 * on the pool's own: moved there with matches that are all back since, they would be made on a court that has none of them.
 * `moved`: what was just moved.
 */
function ksmTiebreaksBack(division:string,entries:Record<string,KSMEngine.CourtId>,moved:ReadonlySet<string>):Record<string,KSMEngine.CourtId>{
  const list=(selectAllMatches(getState())?.[division]||[]),left=(court:string,pool?:string)=>list.some(m=>!m.done&&matchBelongsToCourt(m,court)&&(pool===undefined||KSMEngine.tiebreakPoolOf(m)===pool));
  const back:Record<string,KSMEngine.CourtId>={};
  for(const [key,court] of Object.entries(entries)){
    const pool=KSMEngine.tiebreakMarkerPool(key);
    if(pool===null||moved.has(key)||left(court,pool)||!(list.some(m=>KSMEngine.tiebreakPoolOf(m)===pool&&moved.has(KSMEngine.matchCourtKey(m)))||!left(court)))continue;
    const own=poolCourtFor(division,pool);
    // The other letter, as for a match moved back: a cleared entry could not be told from one another device never had.
    if(KSMEngine.isCourt(own)&&own!==court)back[key]=own;
  }
  return Object.keys(back).length?{...entries,...back}:entries;
}
/** Whether match `i` of the division stays on its court: it has started, a device holds it, or this device's pad has its points. */
export const ksmMatchHeld=(division:string,m:Match,i:number,drawn=false):boolean=>KSMEngine.matchStarted(m)||claimIsFresh(m.scoredBy)
  ||(!drawn&&selectCurrentDivision(getState())===division&&selectCurrentIndex(getState())===i&&ksmPadHasPoints());
/**
 * Moves what `keys` name (KSMEngine.matchCourtKey()) to `court`. Returns null when it did, else why not, with nothing
 * changed: one match that has started, or is held by a device, refuses the whole call (`drawn`: the division was just drawn,
 * so points left on this device's pad are the old draw's).
 */
export function ksmSetMatchCourts(division:string,keys:readonly string[],court:string,drawn=false):string|null{
  if(!KSMEngine.activeCourts(getState().tournament.settings).some(c=>c===court))return 'Choose a court that is in use.';
  const wanted=new Set(keys),list=selectAllMatches(getState())?.[division]||[];
  const moves=(m:Match|undefined)=>!!m&&wanted.has(KSMEngine.matchCourtKey(m));
  // A bracket place whose bouts are not made yet has its node to stand for it, and a pool's tiebreaks have the pool.
  const known=new Set([...list.flatMap(m=>[KSMEngine.matchCourtKey(m),...(KSMEngine.tiebreakPoolOf(m)?[KSMEngine.tiebreakMarkerKey(KSMEngine.tiebreakPoolOf(m))]:[])]),
    ...([['elim',selectSingleElimNodes(getState())],['champ',selectChampionshipNodes(getState())],['team',selectTeamBracketNodes(getState())]] as const).flatMap(([kind,nodes])=>((nodes as any)?.[division]||[]).map(n=>KSMEngine.matchCourtKeyForNode(kind,n)))]);
  if(!wanted.size||[...wanted].some(key=>!key||!known.has(key)))return 'This match is not in the draw any more.';
  const shown=selectCurrentDivision(getState())===division?selectCurrentIndex(getState()):-1;
  if(list.some((m,i)=>moves(m)&&ksmMatchHeld(division,m,i,drawn)))return 'A match that has started cannot be moved to the other court.';
  return holdNotifications(()=>{
    const now=selectMatchCourts(getState())||{};
    ksmPutMatchCourts({...now,[division]:{...now[division],...(Object.fromEntries([...wanted].map(key=>[key,court])) as Record<string,KSMEngine.CourtId>)}});
    // The courts that were on a moved match, read before the look-up below can sort the list.
    const left=KSMEngine.COURTS.filter(c=>{const cs=selectCourtState(getState())?.[c];return c!==court&&cs?.division===division&&moves(list[cs.index])});
    const own=selectCurrentCourt(getState())||'A',ownLeft=own!==court&&moves(list[shown]);
    ksmUpdateMatches(division,KSMEngine.applyMatchCourts(selectMatchCourts(getState()),division,list.map(m=>moves(m)?m:null)));
    const entries=selectMatchCourts(getState())![division]!,settled=ksmTiebreaksBack(division,entries,wanted);
    if(settled!==entries)ksmPutMatchCourts({...selectMatchCourts(getState()),[division]:settled});
    ksmResolveCourts(left,c=>findNextForCourt(c,division,0));
    // This device's own view goes on with its court: a view left on the moved match would put the court back on it at the
    // next court action (syncOwnCourtPointer()).
    if(ownLeft){ksmShowMatch(findNextForCourt(own,division,0).index);loadScoreFromMatch(selectMatches(getState())[selectCurrentIndex(getState())])}
    return null;
  });
}
