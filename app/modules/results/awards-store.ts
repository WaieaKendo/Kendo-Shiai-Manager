// The awards and the grand champions in the store (#15 PR 11, docs/STORE.md section 3 item 11): `awards` and
// `grandChampions` are the `tournament` slice's; `state` reads them through getters (app/modules/app-state.js). Every
// write is one of these helpers, one tournament/… action each. Rows are store data (frozen in the tests): a row is never
// edited in place.
// An award has no id: its row is named by its index (the awards editor's handlers pass the index of the row they draw),
// resolved right before the dispatch in the same synchronous step. A grand champion has an id and engine rules
// (app/engine/grand-champion.ts). Either way the caller computes the new list from the current rows, like a team division
// edit, and the action sets it, so an edit is one action. Like the old in-place writes, none of them schedules a save or renders:
// the caller does what it did before.
import {selectAwards} from '../selectors.js';
import {dispatch,getState,tournamentSlice} from '../../store/index.ts';
import {settingsMeta} from '../sync/cloud-session-and-autosave.js';
type AwardRow=Award;
type AwardChanges=Partial<Award>&Record<string,unknown>;
type GrandChampionRow=import('../../engine/grand-champion.ts').GrandChampion;
type GrandChampionAction='grandChampionAdded'|'grandChampionUpdated'|'grandChampionMoved'|'grandChampionRemoved';
type AwardAction='awardAdded'|'awardSet'|'awardRemoved'|'awardsLoaded';
function setLists(type:AwardAction|GrandChampionAction,lists:{awards:AwardRow[]}|{grandChampions:GrandChampionRow[]}){dispatch((tournamentSlice.actions as any)[type](lists,settingsMeta()))}
/** An award row added at the end (Results' Add award; a list that was never set is created). */
export function ksmAddAward(row:AwardRow){setLists('awardAdded',{awards:[...(selectAwards(getState())||[]),row]})}
/** The award at `index` with these fields (an input's change); a row that is not there changes nothing. */
export function ksmSetAward(index:number,changes:AwardChanges){if(selectAwards(getState())?.[index])setLists('awardSet',{awards:selectAwards(getState()).map((r,i)=>i===index?{...r,...changes}:r)})}
/** The award at `index` removed (×). */
export function ksmRemoveAward(index:number){if(selectAwards(getState())?.[index])setLists('awardRemoved',{awards:selectAwards(getState()).filter((_,i)=>i!==index)})}
/** The whole award list at once (the test API). */
export function ksmLoadAwards(awards:AwardRow[]){setLists('awardsLoaded',{awards})}
/** One grand champion action with the rows the edit computed (the whole list, in its order). */
export function ksmSetGrandChampions(type:GrandChampionAction,grandChampions:GrandChampionRow[]){setLists(type,{grandChampions})}
