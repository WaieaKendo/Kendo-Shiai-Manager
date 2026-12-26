// One active scorer per match (#215 problem 1, owner decision 2026-12-07). The device that scores a point, a hansoku or a
// fusen in a match holds it: `scoredBy` on the match ({clientId, tabId, name, at}), saved and merged with the match like any
// other field. Another device sees who holds it, cannot score or finish it, and may take it over on purpose
// (takeOverMatch()). A claim lapses after CLAIM_LAPSE_MS without an action by its holder, ends with Next Match, and a device
// that reloads (same clientId, new tab) is still the holder. Nothing here is a lock the server enforces: a device that scores
// offline or at the same moment still gets through, and the rebase then keeps the earlier claim (resolveRebasePatch()), unless this
// one was taken over on purpose (ksmWithTakeOvers()).
import {cloudSession} from '../sync/cloud-session-and-autosave.ts';
import * as KSMEngine from '../../engine/index.ts';
import {KSM_TAB_ID} from '../sync/two-tabs.ts';

export type MatchClaim={clientId:string,tabId:string,name:string,at:number};
/** A claim with no action by its holder for this long is free. */
export const CLAIM_LAPSE_MS=KSMEngine.CLAIM_HELD_MS;
/** An action by the holder refreshes `at` at most this often (the claim is saved with every action; a refresh each time would add a patch to each). */
export const CLAIM_REFRESH_MS=20*1000;

function validClaim(c?:any):boolean{return !!c&&typeof c==='object'&&typeof c.clientId==='string'&&c.clientId!==''&&Number.isFinite(Number(c.at))}
/** This device (a reloaded tab of it included) wrote `claim`. */
export function claimIsMine(claim?:any):boolean{return validClaim(claim)&&claim.clientId===cloudSession?.clientId}
export function claimIsFresh(claim?:any,now:number=Date.now()):boolean{return validClaim(claim)&&now-Number(claim.at)<CLAIM_LAPSE_MS}
/** The claim of another device that is still held on `match`, or null (no claim, mine, lapsed, or the match is finished). */
export function claimHeldByOther(match?:any,now:number=Date.now()):MatchClaim|null{
  const claim=match?.scoredBy;
  return match&&!match.done&&claimIsFresh(claim,now)&&!claimIsMine(claim)?claim:null;
}
/** A device with no shared tournament (the offline app, one device) has nobody to hold a match against: it writes no claim. */
export function claimsApply():boolean{return !!cloudSession?.tournamentId}
/** The claim this device writes now. */
export function newClaim(now:number=Date.now()):MatchClaim{
  return {clientId:String(cloudSession?.clientId||''),tabId:KSM_TAB_ID,name:String(cloudSession?.clientName||'KSM Device'),at:now};
}
/** Whether an action by this device needs to write its claim: none held by it yet, or the held one is due a refresh. */
export function claimNeedsWrite(match?:any,now:number=Date.now()):boolean{
  const claim=match?.scoredBy;
  return !(claimIsMine(claim)&&claim.tabId===KSM_TAB_ID&&now-Number(claim.at)<CLAIM_REFRESH_MS);
}
/** Labels of the court actions that start or keep a claim: scoring, not Next Match (it ends the claim) or Take over (it forces one). */
export function isScoringLabel(label?:string):boolean{return !/^(Next Match|Take over)/.test(String(label||''))}
