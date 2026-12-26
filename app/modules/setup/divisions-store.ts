// The division lists in the store (#15 PR 9, docs/STORE.md section 3 item 9): `divisions`, `divisionTypes`,
// `divisionCourts`, `hiddenPresets` and `divisionRenames` are the `tournament` slice's; `state` reads them through
// getters (app/modules/app-state.ts). Every write is one of these helpers: the edit is pure engine code
// (app/engine/division-lists.ts, divisions.ts) run on the current lists, and its result is one tournament/division…
// action. Nothing is dispatched when nothing changes. Like the old in-place writes, none of them schedules a save or
// renders: the caller does what it did before.
// The team court: `divisionCourts['Team Tournament']` is the Setup field `settings.teamCourt` (the store keeps the two
// equal after every action); a court change for that key is the Setup's (ksmSetTeamCourt()), never a division action.
import {selectCourtDivisionOrder,selectDivisionCourts,selectDivisionOrder,selectDivisionRenames,selectDivisionTypes,selectDivisions,selectHiddenPresets,selectTeamDivisions} from '../selectors.ts';
import {dispatch,getState,tournamentSlice} from '../../store/index.ts';
import {ksmClearMatchCourts} from '../court/match-courts-store.ts';
import {ksmSetTeamCourt} from '../registration/team-divisions.ts';
import {settingsMeta} from '../sync/cloud-session-and-autosave.ts';
import * as KSMEngine from '../../engine/index.ts';
import type {RunningOrderState as DivisionLists} from '../../engine/index.ts';
type DivisionAction='divisionAdded'|'divisionRemoved'|'divisionMoved'|'divisionRenamed'|'divisionFormatChanged'|'divisionCourtChanged'|'divisionsReplaced'|'presetHidden'|'presetsRestored';
/**
 * The lists as the store holds them now (the engine's input).
 */
const lists=():DivisionLists=>({divisions:selectDivisions(getState()),divisionTypes:selectDivisionTypes(getState()),divisionCourts:selectDivisionCourts(getState()),hiddenPresets:selectHiddenPresets(getState()),divisionOrder:selectDivisionOrder(getState()),courtDivisionOrder:selectCourtDivisionOrder(getState()),divisionRenames:selectDivisionRenames(getState())});
/** One division action with the lists the edit changed; none for an edit that changes nothing. */
function divisionAction(type:DivisionAction,changed:DivisionLists){
  if(!Object.keys(changed).length)return;
  dispatch(tournamentSlice.actions[type](changed as any,settingsMeta()));
}
/** An individual division added at the end of the running order (nothing when it is there already). */
export function ksmAddDivision(division:string,format:string,court:string){divisionAction('divisionAdded',KSMEngine.addedDivision(lists(),division,format,court))}
/** A division put back at the end of the running order alone (a Registration row choosing it), its format and court as they are. */
export function ksmOfferDivision(division:string){if(!(selectDivisions(getState())||[]).includes(division))divisionAction('divisionAdded',{divisions:[...(selectDivisions(getState())||[]),division]})}
/**
 * A division taken out of the running order, at `index` (removeDivision(i)) or wherever it is; its format and court
 * are forgotten unless `keepSettings` (a preset switched off).
 */
export function ksmRemoveDivision(division:string,options:{index?:number,keepSettings?:boolean}={}){
  divisionAction('divisionRemoved',KSMEngine.removedDivision(lists(),division,options));
  if(!options.keepSettings)ksmClearMatchCourts(division);// its moved matches (#13)
}
/**
 * A division or team event one place up or down in the running order (#31, #200), past the nearest of `visible` (the rows of
 * the table whose button was pressed). Returns whether it moved.
 */
export function ksmMoveDivision(id:string,direction:'up'|'down',visible:readonly string[]){
  const changed=KSMEngine.movedRunningOrder({...lists(),teamDivisions:selectTeamDivisions(getState())},visible,id,direction);
  divisionAction('divisionMoved',changed);
  return Object.keys(changed).length>0;
}
/** A court's own order of its divisions (#13); null: it follows the running order again. */
export function ksmSetCourtOrder(court:string,order:string[]|null){
  const {[court]:_before,...rest}=selectCourtDivisionOrder(getState())||{};
  divisionAction('divisionMoved',{courtDivisionOrder:order?{...rest,[court]:order}:rest});
}
/** `divisions` in the saved running order (#200), as they are when none is saved; with `court`, in the order that court plays them (#13). */
export function ksmInRunningOrder(divisions:readonly string[],court=''){return KSMEngine.courtRunningOrder(divisions,selectDivisionOrder(getState()),selectCourtDivisionOrder(getState()),court)}
/**
 * The individual divisions in running order (#200): what a list shows and generation follows. `state.divisions` itself can
 * be in another order after two devices' moves merged; use that one only for membership and positions in the stored list.
 */
export function ksmIndividualDivisions(){return ksmInRunningOrder(selectDivisions(getState())||[])}
/** A division's format. */
export function ksmSetDivisionFormat(division:string,format:string){
  if(selectDivisionTypes(getState())?.[division]===format&&Object.hasOwn(selectDivisionTypes(getState()),division))return;
  divisionAction('divisionFormatChanged',{divisionTypes:{...(selectDivisionTypes(getState())||{}),[division]:format}});
}
/**
 * Courts of divisions (an individual division, a team division, a grand champion, the exhibitions), `null` to forget
 * one. 'Team Tournament' is the Setup's team court: ksmSetTeamCourt() (forgetting it keeps it, as removing the team
 * division always did).
 */
export function ksmSetDivisionCourts(changes:Record<string,string|null>){
  const rest={...changes};
  if(Object.hasOwn(rest,KSMEngine.TEAM_COURT_KEY)){const court=rest[KSMEngine.TEAM_COURT_KEY];delete rest[KSMEngine.TEAM_COURT_KEY];if(court!==null&&court!==undefined)ksmSetTeamCourt(court)}
  const now=selectDivisionCourts(getState())||{};
  if(!Object.entries(rest).some(([d,c])=>c===null?Object.hasOwn(now,d):now[d]!==c||!Object.hasOwn(now,d)))return;
  divisionAction('divisionCourtChanged',{divisionCourts:KSMEngine.withDivisionCourts(now,rest)});
}
/** One division's court (see ksmSetDivisionCourts()). */
export function ksmSetDivisionCourt(division:string,court:string|null){ksmSetDivisionCourts({[division]:court})}
/** Each listed division without a court gets `court` (renderDivisions(): 'A'). */
export function ksmDefaultDivisionCourts(divisions:readonly string[],court:string='A'){divisionAction('divisionCourtChanged',KSMEngine.defaultedDivisionCourts(lists(),divisions,court))}
/**
 * All individual divisions at once (the sample tournament; the test API). The team court's entry stays the Setup's: where
 * `divisionCourts` names it, it keeps its place with the current value; where not, the store adds it after the others.
 * `resetOrder` forgets a saved running order (#200; the sample tournament): `[]`, which reads as none.
 */
export function ksmReplaceDivisions(divisions:string[],divisionTypes:Record<string,string>,divisionCourts:Record<string,string>,{resetOrder=false}:{resetOrder?:boolean}={}){
  const courts={...divisionCourts};
  if(Object.hasOwn(courts,KSMEngine.TEAM_COURT_KEY))courts[KSMEngine.TEAM_COURT_KEY]=selectDivisionCourts(getState())?.[KSMEngine.TEAM_COURT_KEY];
  divisionAction('divisionsReplaced',{divisions:[...divisions],divisionTypes:{...divisionTypes},divisionCourts:courts,...(resetOrder&&selectDivisionOrder(getState())?{divisionOrder:[]}:{}),...(resetOrder&&selectCourtDivisionOrder(getState())?{courtDivisionOrder:{}}:{})});
}
/** A standard division removed from this tournament: hidden from the presets (nothing when it already is). */
export function ksmHidePreset(name:string){
  const hidden=selectHiddenPresets(getState())||[];
  if(!hidden.includes(name))divisionAction('presetHidden',{hiddenPresets:[...hidden,name]});
}
/** Restore standard divisions: none hidden. */
export function ksmRestorePresets(){divisionAction('presetsRestored',{hiddenPresets:[]})}
/**
 * A division rename's store lists as renamedDivisionState() rewrote them (`divisions`, `divisionTypes`, `divisionCourts`,
 * `divisionRenames` with the record appended, and since #15 PR 10 `competitors` with the division's players moved, since
 * PR 11 `grandChampions` with its sources renamed, since PR 13a the courts' pointers, `courtState` and
 * `courtActiveDivision`): one tournament/divisionRenamed, everything the engine rewrites (ksmRenameSetupDivision()).
 */
export function ksmRenameDivisionLists(renamed:Record<string,unknown>){
  const changed:DivisionLists={};
  for(const key of KSM_RENAMED_STATE_KEYS)if(Object.hasOwn(renamed,key))(changed as any)[key]=renamed[key];
  divisionAction('divisionRenamed',changed);
}
/** The keys of `state` this module's actions own. */
export const KSM_DIVISION_STATE_KEYS=Object.freeze(['divisions','divisionTypes','divisionCourts','hiddenPresets','divisionOrder','courtDivisionOrder','divisionRenames']);
/** The keys a rename's tournament/divisionRenamed sets (the keys the rename writes in its one action; it assigns nothing else). */
export const KSM_RENAMED_STATE_KEYS=Object.freeze([...KSM_DIVISION_STATE_KEYS,'competitors','grandChampions','courtState','courtActiveDivision']);
