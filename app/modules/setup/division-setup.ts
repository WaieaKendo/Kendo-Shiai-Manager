import {getState} from '../../store/index.ts';
import type {MatchUpdate} from '../court/match-writes.ts';
import {selectMatchCourts,selectAllMatches,selectCourtState,selectCurrentCourt,selectDivisionCourts,selectDivisionTypes,selectDivisions,selectSingleElimNodes} from '../selectors.ts';
import {DIVISION_PRESETS,state} from '../app-state.ts';
import {ksmShowDivision,ksmShowMatch} from '../device-actions.ts';
import {findNextForCourt,individualMatchReady,isTeamMatch,ksmKeepOpenMatch,ksmPointerMatch,renderDivisions} from '../court/court-match-order.ts';
import {ksmDivisionReadyOnCourt} from '../react-bridges/court.ts';
import {ksmResolveCourts} from '../court/court-pointers-store.ts';
import {ksmClearMatchCourts} from '../court/match-courts-store.ts';
import {ksmHeldOnCenterCourt,ksmPlaceFinals,ksmSendFinals} from '../court/center-finals.ts';
import {ksmUpdateMatches} from '../court/match-writes.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {championshipCourtFor,divisionCourtMode,poolCourtFor} from '../engine/engine-pools.ts';
import {ksmEditedPools,ksmSetDraw} from '../engine/structure-store.ts';
import {ksmRenderSetupDivisions,ksmRenderSetupHeader} from '../react-bridges/setup.ts';
import {ksmRenderGrandChampionSetup} from '../registration/grand-champion.ts';
import {renderReg} from '../registration/registration.ts';
import {ksmDivisionName,ksmRenderTeamDivisions,ksmSetTeamCourt,ksmSyncLegacyTeamDivision} from '../registration/team-divisions.ts';
import {renderTournamentStatus} from '../registration/validation.ts';
import {ksmRefreshTournamentChip} from '../session/tournament-switcher.ts';
import {showKsmToast} from '../sync/cloud-realtime-save-and-load.ts';
import {ksmSetSetting,ksmSetting} from '../sync/cloud-session-and-autosave.ts';
import {ksmAddDivision,ksmRemoveDivision,ksmSetDivisionCourt,ksmSetDivisionFormat} from './divisions-store.ts';
import * as KSMEngine from '../../engine/index.ts';
import {renderAll} from '../court/court-context-and-pool-editing.ts';
import {ksmPublishNav} from '../react-bridges/shell.ts';
// #15 PR 9: the division lists are the store's; each edit is one action (./divisions-store.js).
// A name the add path refuses (KSMEngine.divisionAddError(): the team event's or the exhibitions' name, the #185 review's
// L1) is not added: the custom division field says why in a toast and keeps the text.
function addDivision(v?){v=v||customDivName?.value?.trim()||window.newDiv?.value?.trim();if(!v)return true;const refused=KSMEngine.divisionAddError(v);if(refused){showKsmToast(refused);return false}if(!selectDivisions(getState()).includes(v))ksmAddDivision(v,customDivFormat?.value||window.newDivType?.value||'Round Robin',customDivCourt?.value||'A');if(window.customDivName)customDivName.value='';renderDivisionSetup();renderDivisions();renderReg();return true}
export function addCustomDivision(){const name=customDivName.value.trim();const added=name&&!selectDivisions(getState()).includes(name);if(!addDivision())return;((document.querySelector('[data-testid="custom-division-add"]')) as HTMLButtonElement).disabled=true;if(added)ksmAnnounceAddedDivision(name);}
export function removeDivision(i?){ksmRemoveDivision(selectDivisions(getState())[i],{index:i});renderDivisionSetup();renderDivisions();renderReg()}
export function toggleDivision(d?,on?){if(on&&!selectDivisions(getState()).includes(d)){const refused=KSMEngine.divisionAddError(d);if(refused){showKsmToast(refused);renderDivisionSetup();return}let p=DIVISION_PRESETS.find(x=>x[0]===d);const was=selectDivisionCourts(getState())[d],off=KSMEngine.isCourt(was)&&!KSMEngine.activeCourts(getState().tournament.settings).includes(was);ksmAddDivision(d,selectDivisionTypes(getState())[d]||(p?p[1]:'Round Robin'),(!off&&was)||(p?p[2]:'A'))}if(!on&&selectDivisions(getState()).includes(d)){ksmRemoveDivision(d,{keepSettings:true})}renderDivisionSetup();renderDivisions();renderReg()}
// A division's court changed after the draw: its unplayed matches move with it (before, every
// match kept the court it was drawn with, so the court screens and Overview still showed the old
// court). Pools, pool championships and single elimination get the court the draw would have given
// them (split: the same A/B rule); played matches stay where they were. A court left showing this
// division, or one now holding the division's next match while idle, picks its next match again.
// A court with nothing of its own to play: no match picked, or its division finished or waiting.
function ksmCourtIdle(c?,cs?){
  const m=cs?(selectAllMatches(getState())?.[cs.division]||[])[cs.index]:null;
  return !m||m.done||!individualMatchReady(m)||!matchBelongsToCourt(m,c);
}
// moved: the court setting really changed (an idle court only picks the division up then).
export function ksmReassignDivisionCourt(d?,moved=true){
  const all=selectAllMatches(getState())?.[d];if(!all)return;
  const mode=divisionCourtMode(d);
  // The director's choice for the whole division wins over its moved matches (#13); the same court chosen again keeps them.
  if(moved)ksmClearMatchCourts(d);
  const moves=selectMatchCourts(getState());
  // The pools lose their split-court letter (new pool rows: the draw is store data, #15 PR 12a).
  if(mode!=='split')ksmSetDraw('drawEntriesUpdated',ksmEditedPools(d,p=>{if(!Object.hasOwn(p,'court'))return p;const {court,...rest}=p;return rest}));
  const roundSize={};all.forEach(m=>{if(m&&m.championship&&!m.singleElim)roundSize[m.position]=(roundSize[m.position]||0)+1});
  const elimNodes=selectSingleElimNodes(getState())?.[d]||[];
  // Every unplayed bout's court in one write (#15 PR 13c-1: match-writes.js).
  const updates:MatchUpdate[]=[];
  all.forEach((m,index)=>{
    if(!m||m.done||isTeamMatch(m))return;
    let court;
    if(m.singleElim){const node=elimNodes.find(n=>n.id===m.elimNodeId);court=node?KSMEngine.singleElimCourtFor(mode,node as any)||'A':mode==='split'?'A':mode}
    else if(m.championship)court=championshipCourtFor(d,m.position,m.bracketSlot,roundSize[m.position]||1);
    else court=poolCourtFor(d,m.pool);
    updates.push({index,set:{court:KSMEngine.movedCourtFor(moves,d,m)||court}});
  });
  ksmUpdateMatches(d,updates);
  if(moved)ksmPlaceFinals(d);
  // A court on this division goes to its first ready bout (one court/pointersResolved, #15 PR 13a).
  ksmResolveCourts(KSMEngine.COURTS.filter(c=>selectCourtState(getState())?.[c]?.division===d),c=>{const open=ksmPointerMatch(c);return ksmKeepOpenMatch(c,findNextForCourt(c,null,0),open)});
  // A court with nothing of its own to play picks the division up, when the court setting really changed.
  if(moved){
    const idle=KSMEngine.activeCourts(getState().tournament.settings).filter(c=>selectCourtState(getState())?.[c]?.division!==d&&ksmCourtIdle(c,selectCourtState(getState())?.[c])&&ksmDivisionReadyOnCourt(d,c));
    ksmResolveCourts(idle,c=>findNextForCourt(c,d,0));
    // This device's own court view follows its court (a view left behind would push the old division back onto the court at
    // the next Staff Login or role change: syncOwnCourtPointer()); another court's view catches up when that device loads.
    const own=idle.find(c=>c===selectCurrentCourt(getState()));
    if(own){ksmShowDivision(selectCourtState(getState())[own].division);ksmShowMatch(selectCourtState(getState())[own].index||0)}
  }
}
/** The third court in Setup's plain lists (team court, a new division's court): offered with its name while it is on. */
export function ksmSyncThirdCourtOptions(){
  const s=getState().tournament.settings,on=KSMEngine.activeCourts(s).length>2;
  document.querySelectorAll<HTMLOptionElement>('option[data-third-court]').forEach(o=>{o.hidden=o.disabled=!on;o.textContent=KSMEngine.courtName(KSMEngine.CENTER_COURT,s);const list=o.parentElement as HTMLSelectElement;if(!on&&o.selected&&list.id==='customDivCourt')list.selectedIndex=0});
}
/** Setup's third court switched on or off. Off: its Finals go home first; anything else on it keeps it on, with nothing changed. */
export function ksmSaveCenterCourt(){
  const c=KSMEngine.CENTER_COURT;
  if(ksmSetting('centerCourt')!=='Enabled'){
    const finals=ksmSetting('centerCourtFinals');
    ksmSetSetting('centerCourt','Enabled');
    let left=ksmHeldOnCenterCourt(state);
    if(!left){ksmSetSetting('centerCourtFinals','Disabled');ksmSendFinals();ksmSetSetting('centerCourtFinals',finals);left=KSMEngine.courtStillUsedBy(state,c)}
    if(left)showKsmToast(`${KSMEngine.courtName(c,getState().tournament.settings)} stays on: ${ksmDivisionName(left)} is set, drawn or played there.`,6000,true);
    else ksmSetSetting('centerCourt','Disabled');
  }else ksmSendFinals();
  ksmCenterCourtChanged();
}
/** Where the Finals are played was chosen: those not started go there now. */
export function ksmSaveCenterFinals(){ksmSendFinals();ksmCenterCourtChanged()}
/** The third court renamed, or changed as above: every screen shows it. */
export function ksmCenterCourtChanged(){saveSetup();ksmPublishNav();renderAll()}
export function setDivisionFormat(d?,v?){ksmSetDivisionFormat(d,v);renderReg()}
export function renderDivisionSetup(){
  // The divisions table's rows are React (app/react/setup/, 42-react-setup.js): they are published
  // to it instead of written (M.13). The team court and awards fields stay legacy markup.
  ksmSyncThirdCourtOptions();
  if(!window.divisionSetupRows)return;ksmRenderSetupDivisions();ksmRenderTeamDivisions();ksmRenderGrandChampionSetup()}
function courtEligibleDivisions(court?){
  let all=[...new Set([...Object.keys(selectAllMatches(getState())||{}),...selectDivisions(getState())])];
  return all.filter(d=>{
    let arr=selectAllMatches(getState())[d]||[];
    if(!arr.length)return false;
    return arr.some(m=>!m.done && matchBelongsToCourt(m,court));
  });
}
function ksmAnnounceAddedDivision(name?){
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const row=[...document.querySelectorAll('[data-testid="setup-division-row"]')].find(row=>row.querySelector('[data-testid="setup-division-name"]')?.textContent===name);
    if(row){row.scrollIntoView({block:'center'});row.classList.add('setup-division-added');row.addEventListener('animationend',()=>row.classList.remove('setup-division-added'),{once:true})}
    showKsmToast('Added division: '+name);
  }));
}
// ---------- KSM v3.9.1 Setup header synchronization ----------
export function syncSetupHeader(){
  // The hero's name is React (app/react/setup/, 42-react-setup.js): the name field's value is
  // published to it instead of written (M.13).
  ksmRenderSetupHeader();ksmRefreshTournamentChip();}

// saveSetup() and setDivisionCourt() (step 4a of #136; were app/js/01-state-and-setup.js). saveSetup() is ONE final function:
// 30-setup-header-and-director.js used to wrap it at load to end with syncSetupHeader(); that call is the last line below.
// No load-time call of saveSetup() ran before 30- (renderAll(), its only caller there, is first called after it).
export function saveSetup(){
  ksmSyncLegacyTeamDivision();
  // The team court's entry in divisionCourts follows the Setup field; state.teamAwardMode is the field itself (#15 PR 8b).
  // An empty value is the default, where renderDivisionSetup() put it back into the field (the entry followed a render later).
  ksmSetTeamCourt(ksmSetting('teamCourt')||'Both');
  if(!ksmSetting('teamAwardMode'))ksmSetSetting('teamAwardMode','top2');
  renderDivisionSetup();renderDivisions();renderReg();renderTournamentStatus();
  syncSetupHeader();
}
// A `let`: tests replace window.setDivisionCourt (a spy under an inline onclick), so its window accessor writes through setSetDivisionCourt().
export let setDivisionCourt=function setDivisionCourt(d,v){const before=selectDivisionCourts(getState())[d];ksmSetDivisionCourt(d,v);ksmReassignDivisionCourt(d,before!==v);renderDivisions();renderTournamentStatus()};
export function setSetDivisionCourt(value?){setDivisionCourt=value}
// The tournament-name listener (app/js, where 30- used to load).
export function initSetupHeader(){
if(window.tName){
  tName.addEventListener('input',syncSetupHeader);
}
}
