import {getState} from '../../store/index.ts';
import {selectAllMatches,selectBrackets,selectCourtActiveDivision,selectCourtState,selectCurrentDivision,selectRegMode} from '../selectors.ts';
import {findNextForCourt,renderDivisions} from './court-match-order.ts';
import {ksmResolveCourts} from './court-pointers-store.ts';
import {ksmInsertMatches,ksmSetDivisionMatches} from './match-writes.ts';
import {ensureCourtHistory,updateUndoButton} from './court-scoring-and-history.ts';
import {renderScore} from './scorekeeper-screen.ts';
import {renderContext} from './split-court-templates.ts';
import {buildChampionshipTemplateMatches,championshipTemplateForTotal,syncChampionshipTemplate} from '../engine/engine-championship.ts';
import {renderPools,setActiveDivision} from '../engine/engine-generation.ts';
import {assignPoolPlayerSlots,buildPoolMatches} from '../engine/engine-pools.ts';
import {ksmPlaceFinals} from './center-finals.ts';
import {ksmClearMatchCourts,ksmOnMovedCourts} from './match-courts-store.ts';
import {ksmDrawWith,ksmNextManagementRevision,ksmSetDraw} from '../engine/structure-store.ts';
import {appendApprovedDynamicMatches} from '../engine/engine-standings-and-tiebreaks.ts';
import {scheduleAutoSave} from '../sync/cloud-session-and-autosave.ts';
import {renderProgress} from '../navigation.ts';
import {ksmPoolEditPools,ksmPoolEditToSave,ksmRenderPoolEditor} from '../react-bridges/pools.ts';
import {ksmPasteNotice,ksmPasteRow} from '../react-bridges/registration.ts';
import {renderExhibitions,renderReg,renderTeams} from '../registration/registration.ts';
import {ksmReorderGrandChampionPool} from '../registration/grand-champion.ts';
import {renderTournamentStatus} from '../registration/validation.ts';
import {ksmRefreshTournamentChip} from '../session/tournament-switcher.ts';
import {ksmSyncDangerZone} from '../setup/danger-zone.ts';
import {renderDirector} from '../setup/director-progress.ts';
import {saveSetup} from '../setup/division-setup.ts';
import * as KSMEngine from '../../engine/index.ts';
/**
 * After a kachinuki bout: the next bout (or the playoff) after it. `hint`: where the caller held `m` (a pairing's bouts
 * share one sync identity, so the held index decides when `m` is no longer the list's object: #15, before 13c).
 */
export function maybeCreateKachinukiNext(m:any,hint?:number){
  const plan=KSMEngine.maybeCreateKachinukiNext(m);if(!plan)return;
  let div=m.division,arr=selectAllMatches(getState())[div]||[];
  if(plan.kind==='playoff')appendApprovedDynamicMatches(div,m,(plan.match as Match),'KACHINUKI_REPRESENTATIVE');
  // After `m` found by sync identity (KSMEngine.matchIndexIn()), not Match Object identity (#15, before 13c).
  else{let idx=KSMEngine.matchIndexIn(arr,m,hint);ksmInsertMatches(div,idx+1,ksmOnMovedCourts(div,[(plan.match as Match)]));}
}

export function dragPoolPlayer(ev?,poolLabel?,idx?){ev.dataTransfer.setData('text/plain',JSON.stringify({poolLabel,idx}));}
export function insertPoolPlayer(ev?,toLabel?,toIndex?){
  ev.preventDefault();ev.stopPropagation();let div=poolDiv?.value||selectCurrentDivision(getState());let pools=ksmPoolEditPools(div);let data;try{data=JSON.parse(ev.dataTransfer.getData('text/plain'))}catch(e){return}
  let from=pools.find(p=>p.label===data.poolLabel),to=pools.find(p=>p.label===toLabel);if(!from||!to)return;
  let player=from.players.splice(data.idx,1)[0];if(!player)return;
  if(from===to && data.idx<toIndex)toIndex--;
  to.players.splice(Math.max(0,Math.min(toIndex,to.players.length)),0,player);
  toggleEditPools();
}
export function dropPoolPlayer(ev?,toLabel?){ev.preventDefault();let div=poolDiv?.value||selectCurrentDivision(getState());let pools=ksmPoolEditPools(div);let data;try{data=JSON.parse(ev.dataTransfer.getData('text/plain'))}catch(e){return}let from=pools.find(p=>p.label===data.poolLabel),to=pools.find(p=>p.label===toLabel);if(!from||!to)return;let player=from.players.splice(data.idx,1)[0];if(player)to.players.push(player);toggleEditPools();}
export function toggleEditPools(){let div=poolDiv?.value||selectCurrentDivision(getState());let pools=ksmPoolEditPools(div);if(!pools.length)return;poolOutput.className='pools-layout';ksmRenderPoolEditor(div);}
function movePoolPlayer(fromPool?,idx?,toPool?){let div=poolDiv?.value||selectCurrentDivision(getState());let pools=ksmPoolEditPools(div);toPool=parseInt(toPool,10);if(fromPool===toPool)return;let player=pools[fromPool].players.splice(idx,1)[0];if(player)pools[toPool].players.push(player);toggleEditPools();}
export function saveEditedPools(){
  let div=poolDiv?.value||selectCurrentDivision(getState());
  if(KSMEngine.isGrandChampionId(div)&&ksmReorderGrandChampionPool(div,ksmPoolEditPools(div))){renderPools();return}
  const edited=ksmPoolEditToSave(div);if(!edited)return;const pools=assignPoolPlayerSlots(edited);

  // Pool editing occurs after the division has already been generated. Rebuild the
  // complete division Match Object set, not just the preliminary pool matches.
  // The championship preview is driven by state.brackets/standings, so dropping
  // the championship Match Objects here can make a QF look populated in the
  // bracket while leaving nothing scorable in the Court queue.
  const total=pools.reduce((sum,pool)=>sum+(pool.players?.length||0),0);
  const bracket=(Array.isArray(selectBrackets(getState())?.[div])&&selectBrackets(getState())[div].length)
    ? selectBrackets(getState())[div]
    : championshipTemplateForTotal(total);
  // The pools, the template, its championship nodes (#15 PR 12b: built from the template alone) and the
  // managementRevision bump in one tournament/poolsEdited (#15 PR 12a), before the pool matches are rebuilt (their
  // builder reads the pools from the store); the matches and court pointers follow in the same synchronous step.
  // Its moved matches (#13) are forgotten first: other players now stand on their places.
  ksmClearMatchCourts(div);
  const draft:{championshipNodes?:any[]}={};
  const championshipMatches=buildChampionshipTemplateMatches(div,bracket,draft);
  ksmSetDraw('poolsEdited',{...ksmDrawWith(div,{pools,brackets:bracket,...(draft.championshipNodes?{championshipNodes:draft.championshipNodes}:{})}),managementRevision:ksmNextManagementRevision()});

  const poolMatches=buildPoolMatches(div,pools);
  ksmSetDivisionMatches(div,poolMatches.concat(championshipMatches));
  syncChampionshipTemplate(div);
  ksmPlaceFinals(div);

  // Any saved court pointer into the pre-edit array is now stale because the
  // division Match Objects were intentionally rebuilt. Re-resolve each affected
  // court against the canonical queue before tournament play begins: with the
  // division's queue position back at 0, one court/pointersResolved (#15 PR 13a).
  ksmResolveCourts(KSMEngine.COURTS.filter(court=>selectCourtState(getState())?.[court]?.division===div||selectCourtActiveDivision(getState())?.[court]===div),court=>findNextForCourt(court,div,0),{[div]:0});
  if(div===selectCurrentDivision(getState()))setActiveDivision(div,false,[]);
  renderPools();
  scheduleAutoSave();
}

// renderAll() (step 4a of #136): ONE final function. The setup header code used to wrap it at load to redraw the Overview
// when it is shown; that redraw is the last line below. Every load-time caller ran after that wrapper (the first
// renderAll() is initFirstRender(), app/modules/boot.js), and nothing that runs before it calls renderAll().
export function renderAll(){if(typeof ksmRefreshTournamentChip==='function')ksmRefreshTournamentChip();ksmSyncDangerZone();ensureCourtHistory();renderDivisions();renderReg();renderTeams();renderExhibitions();renderPools();renderScore();renderProgress();renderContext();saveSetup();renderTournamentStatus();updateUndoButton();
  if(!document.getElementById('director')?.classList.contains('hidden'))renderDirector();}
// The paste listener (initPasteFromExcel(), run from app/main.ts).
export function initPasteFromExcel(){
document.addEventListener('paste',e=>{if(!(window as any).registration.classList.contains('hidden')&&selectRegMode(getState())==='individual'){let text=e.clipboardData.getData('text');if(text&&text.includes('\t')){e.preventDefault();text.trim().split(/\r\n|\r|\n/).forEach(line=>{let[name,dojo,division,seed,status]=line.split('\t').map(cell=>cell.trim());if(name)ksmPasteRow(name,dojo,division,seed,status)});ksmPasteNotice();renderDivisions();renderReg();scheduleAutoSave('Paste from Excel')}}});
}
