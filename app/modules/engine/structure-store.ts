// The draw structure in the store (#15 PR 12a and 12b, docs/STORE.md section 3 item 12): `pools`, `teamPools`, `brackets`,
// `singleElimComps`, `byeWinners`, `generated`, `managementRevision` and the bracket nodes (`championshipNodes`,
// `singleElimNodes`, `teamBracketNodes`, `teamElimTeams`) are the `tournament` slice's; `state` reads them through getters
// (app/modules/app-state.ts). Every write is one tournament/… action through ksmSetDraw(), with maps the caller computed
// from the current ones (ksmDrawWith(), ksmEditedPools(), ksmNodesWithWinners()), like the division and people edits. The
// draw is store data (frozen in the tests): a pool, a player row, an entrant, a node or a template is never edited in
// place; an edit builds the new rows. A division drawn starts its queue position (`currentByDivision`, the court pointers'
// map since #15 PR 13a) in its draw action. What is not in the store yet (`allMatches`: PR 13c) the caller writes as before,
// in the same synchronous step, before the dispatch.
// Like the old in-place writes, none of these schedules a save or renders: the caller does what it did before.
import {selectManagementRevision,selectTournamentField} from '../selectors.ts';
import {dispatch,getState,tournamentSlice} from '../../store/index.ts';
import * as KSMEngine from '../../engine/index.ts';
import {settingsMeta} from '../sync/cloud-session-and-autosave.ts';
import type {DrawLists} from '../../store/index.ts';
export type DrawKey='pools'|'teamPools'|'brackets'|'singleElimComps'|'byeWinners'|'championshipNodes'|'singleElimNodes'|'teamBracketNodes'|'teamElimTeams'|'currentByDivision';
export type DrawAction='drawReset'|'divisionGenerated'|'tournamentGenerated'|'divisionRegenerated'|'divisionCleared'|'poolsEdited'|'drawEntriesUpdated'|'advancementApplied';
/** The nine maps by division (KSM_STRUCTURAL_DIVISION_KEYS has them with `allMatches`); a division's queue position (`currentByDivision`, #15 PR 13a) goes with its draw too. */
export const KSM_DRAW_KEYS:readonly DrawKey[]=Object.freeze(['pools','teamPools','brackets','singleElimComps','byeWinners','championshipNodes','singleElimNodes','teamBracketNodes','teamElimTeams']);
/** One structure action; none for an empty edit. */
export function ksmSetDraw(type:DrawAction,lists:DrawLists){
  if(!Object.keys(lists).length)return;
  dispatch(tournamentSlice.actions[type](lists as any,settingsMeta()));
}
/**
 * The maps with `div`'s entries changed, as the old writes left them: each key of `remove` loses the entry (a map that is
 * not there stays so, as `if(state.x)delete state.x[div]` did), then each key of `set` gets its value (at the end of the
 * map when the entry is new or was just removed, as an assignment after a `delete` put it; the map is created when
 * missing). Only the maps it touches are in the result.
 */
export function ksmDrawWith(div:string,set:Partial<Record<DrawKey,unknown>>,remove:readonly DrawKey[]=[]):DrawLists{
  const out:Record<string,Record<string,unknown>>={};
  const now=(key:DrawKey)=>(out[key]||selectTournamentField(getState(),key)) as Record<string,unknown>|undefined;
  for(const key of remove){const map=now(key);if(map&&Object.hasOwn(map,div)){const next={...map};delete next[div];out[key]=next}}
  for(const [key,value] of Object.entries(set))out[key]={...(now(key as DrawKey)||{}),[div]:value};
  return out as DrawLists;
}
/**
 * `div`'s pools and team pools with each pool `edit` returns (the pool itself: unchanged). The draw can hold one pool
 * object, or one list, in both maps (a team round robin's pools are its team pools until a load copies them): an edit in
 * place showed in both, so the edited pool replaces it in both, and a list both maps share stays one list.
 */
export function ksmEditedPools(div:string,edit:(pool:any)=>any):DrawLists{
  const pools=new Map<unknown,unknown>(),lists=new Map<unknown,unknown>();
  const once=(p:unknown)=>{if(!pools.has(p))pools.set(p,p&&typeof p==='object'?edit(p):p);return pools.get(p)};
  let out:DrawLists={};
  for(const key of ['pools','teamPools'] as const){
    const list=selectTournamentField(getState(),key)?.[div];if(!Array.isArray(list))continue;
    if(!lists.has(list)){const mapped=list.map(once);lists.set(list,mapped.some((p,i)=>p!==list[i])?mapped:list)}
    const next=lists.get(list);
    if(next!==list)out={...out,...ksmDrawWith(div,{[key]:next})};
  }
  return out;
}
/** Division `div`'s places in one list (KSMEngine.drawPlaces()): a bracket's entrants, else its pools' players. */
export function ksmDrawPlaces(div:string|null|undefined){return KSMEngine.drawPlaces({singleElimComps:selectTournamentField(getState(),'singleElimComps'),pools:selectTournamentField(getState(),'pools')},div||'')}
/** Whether `pool` is one of the draw's pools of `div` now (store data), in `pools` or `teamPools`. */
export function ksmDrawHolds(div:string,pool:unknown){return (['pools','teamPools'] as const).some(k=>Array.isArray(selectTournamentField(getState(),k)?.[div])&&(selectTournamentField(getState(),k)[div] as unknown[]).includes(pool))}
/** The managementRevision a structural edit saves: the current one plus one (F10: the rebase compares it). */
export function ksmNextManagementRevision(){return (selectManagementRevision(getState())||0)+1}
/**
 * `nodes` with each winner of a bracket sync's plan ({index, winner}) set: a new node for each (the same key order an
 * assignment left), the other nodes and the winner values themselves kept; the list itself when there is none.
  */
export function ksmNodesWithWinners<T>(nodes:readonly T[],winners:readonly {index:number,winner:unknown}[]):T[]{
  if(!winners.length)return nodes as T[];
  const next=[...nodes];
  for(const w of winners)next[w.index]={...next[w.index],winner:w.winner} as T;
  return next;
}
/**
 * A bracket sync's result (PR 12b): `div`'s node list under `key` when the sync gave it new winners, one
 * tournament/advancementApplied; none when nothing changed. A map that is missing is created empty, as the old
 * `state[key]=state[key]||{}` at the top of each sync did.
  * `before` is the list the sync read.
 */
export function ksmAdvanceBracket(div:string,key:'singleElimNodes'|'teamBracketNodes',before:readonly unknown[],after:readonly unknown[]){
  if(after!==before)ksmSetDraw('advancementApplied',ksmDrawWith(div,{[key]:after}));
  else if(!selectTournamentField(getState(),key))ksmSetDraw('advancementApplied',{[key]:{}});
}
