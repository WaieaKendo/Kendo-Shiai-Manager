// What this device shows and its score pad: the court it runs, the court Live Scores / the TV follows, the division and
// bout its court screen shows, the Pools tab's division, and the pad's score. Written only through device/… actions
// (docs/STORE.md section 2 point 1, #15 PRs 5-7); read through the store's selectors. Moved out of app-state.js in item
// 14c-6, so that file no longer holds anything an app module reads `state` for.
import {deviceSlice,dispatch,getState,tournamentLoaded} from '../store/index.ts';
import {selectCurrentCourt,selectCurrentDivision,selectCurrentIndex,selectPoolViewDivision,selectPublicCourt,selectScore} from './selectors.ts';
/** The Pools tab's division, as this device shows it (a device field: device/poolViewDivisionChanged). */
export function ksmSetPoolViewDivision(division:string){dispatch(deviceSlice.actions.poolViewDivisionChanged(division))}
/** The court this device shows. */
export function ksmSetCurrentCourt(court:string){if(selectCurrentCourt(getState())!==court)dispatch(deviceSlice.actions.courtChosen(court))}
/** The court Live Scores / the TV follows. */
export function ksmSetPublicCourt(court:string){if(selectPublicCourt(getState())!==court)dispatch(deviceSlice.actions.publicCourtChanged(court))}
/** The division this device's court screen shows. */
export function ksmShowDivision(division:string|null){if(selectCurrentDivision(getState())!==division)dispatch(deviceSlice.actions.divisionShown(division))}
/** The match this device's court screen shows: its index in the shown division's list. */
export function ksmShowMatch(index:number){if(selectCurrentIndex(getState())!==index)dispatch(deviceSlice.actions.matchShown(index))}
/** A tournament closed (ksmResetTournament()): the shown match is the first and every court's pad is empty. */
export function ksmResetCourtPads(){ksmShowMatch(0);dispatch(deviceSlice.actions.scoresCleared())}
export type ScorePad={W:string[],R:string[],WT:number,RT:number};
/** An empty score pad. */
export const ksmEmptyScore=():ScorePad=>({W:[],R:[],WT:0,RT:0});
/**
 * The score pad of this device's court: one device/scoreChanged, none when `score` equals the pad. The pad is frozen
 * store data: build a new value (`{...pad, W:[...pad.W, 'M']}`), never write into it.
 */
export function ksmSetScore(score:ScorePad){
  const next={W:[...(score?.W||[])],R:[...(score?.R||[])],WT:score?.WT||0,RT:score?.RT||0},now=selectScore(getState());
  const same=(a:string[],b:string[])=>Array.isArray(a)&&a.length===b.length&&a.every((x,i)=>x===b[i]);
  if(now&&same(now.W,next.W)&&same(now.R,next.R)&&now.WT===next.WT&&now.RT===next.RT)return;
  dispatch(deviceSlice.actions.scoreChanged({court:selectCurrentCourt(getState())||'A',score:next}));
}
/** The dead `history` key (saved, never read): a Next Match resets it, as before (docs/STORE.md section 3 item 14). */
export function ksmClearHistory(){const h=(getState().tournament as any).legacyKeys?.history;if(!Array.isArray(h)||h.length)dispatch(tournamentLoaded({writes:[{path:['tournament','legacyKeys','history'],value:[]}]}))}
