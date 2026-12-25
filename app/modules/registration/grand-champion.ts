import {selectDivisionCourts,selectAllMatches,selectCompetitors,selectCourtActiveDivision,selectCourtState,selectCurrentDivision,selectCurrentIndex,selectDivisions,selectGenerated,selectGrandChampions,selectPools,selectScore,selectSingleElimComps,selectSingleElimNodes,selectTeamDivisions,selectTournamentField} from '../selectors.ts';
import {getState,holdNotifications} from '../../store/index.ts';
import {ksmEmptyScore,ksmSetScore,ksmShowDivision,ksmShowMatch,ksmClearHistory} from '../device-actions.ts';
import {ksmIndividualDivisions,ksmSetDivisionCourt} from '../setup/divisions-store.ts';
import {renderAll} from '../court/court-context-and-pool-editing.ts';
import {findNextForCourt,renderDivisions} from '../court/court-match-order.ts';
import {ksmForgetBoutHistory,ksmForgetTiebreakHistory,ksmSetCourtHistories} from '../court/court-history-store.ts';
import {ksmResolveCourts} from '../court/court-pointers-store.ts';
import {ksmDeleteDivisionMatches,ksmSetDivisionMatches,ksmUpdateMatch,ksmUpdateMatches} from '../court/match-writes.ts';
import {enforceUniqueIndividualMatches,maybeAdvanceChampionship,maybeCreateChampionship} from '../engine/engine-championship.ts';
import {generateDivisionState,matchBelongsToCourt} from '../engine/engine-generation.ts';
import {ksmClearMatchCourts} from '../court/match-courts-store.ts';
import {KSM_DRAW_KEYS,ksmDrawWith,ksmEditedPools,ksmSetDraw,ksmDrawPlaces} from '../engine/structure-store.ts';
import {completedResultSnapshot} from '../engine/engine-result-integrity.ts';
import {maybeAdvanceIndividualSingleElim} from '../engine/engine-single-elim.ts';
import {syncIndividualSingleElim} from '../court/split-court-templates.ts';
import {maybeCreateTiebreaks} from '../engine/engine-standings-and-tiebreaks.ts';
import {scheduleAutoSave} from '../sync/cloud-session-and-autosave.ts';
import {ksmPublishSetup} from '../react-bridges/setup.ts';
import {ksmCloseCloudModal,ksmCloudModalOpen,ksmOpenCloudModal} from '../react-bridges/shell.ts';
import {ksmDivisionName} from './team-divisions.ts';
import {renderTournamentStatus} from './validation.ts';
import {divisionComplete} from '../results/results-and-awards.ts';
import {ksmSetGrandChampions} from '../results/awards-store.ts';
import {resultPlacements} from '../results/results-screen.ts';
import {isReadOnlySession} from '../session/staff-session-and-library.ts';
import {renderDivisionSetup} from '../setup/division-setup.ts';
import {writeCloudDiagnosticsState} from '../sync/cloud-diagnostics.ts';
import {ksmApplyingRemoteSnapshot,showKsmToast} from '../sync/cloud-realtime-save-and-load.ts';
import * as KSMEngine from '../../engine/index.ts';
// ==========================================================
// Grand champion (#86): the winners of chosen individual divisions meet for a Grand Champion
// award. Rules and data shape: app/engine/grand-champion.ts.
// state.grandChampions[]: one row per grand champion, edited in Setup (React island,
// app/react/setup/GrandChampions.tsx): its sources, format and court are fixed once its first match has started
// (name and award stay editable; ksmGrandChampionFixed()). Its court is also kept in
// state.divisionCourts[id], like a team division's.
// The draw lives under the row's id (state.allMatches[id], pools / singleElimNodes /
// singleElimComps …), made by generateDivisionState(id) (08-) from the winners, and is derived:
// ksmSyncGrandChampions() makes it follow the sources on every device that saves, after court
// actions and edits (scheduleAutoSave / criticalAutoSave, 20-) and after every load, live update
// and rebase (applyTournamentPayload, 21-). Idempotent: the same sources give the same draw on
// every device. A change after the grand champion started is asked (an in-page question): the
// decision is saved in the row (keep / rebuild), so every device then does the same.
// It is drawn at once (#210), with a "Winner of <division>" place per source: `winnerOf` on a bracket's entrants (singleElimComps[id])
// or on a pool's players (pools[id][0].players), both read as one list (ksmGrandChampionPlaceRows(), KSMEngine.drawPlaces()).
// Its places fill and empty by themselves until their player starts; then a corrected source is asked about alone (decisions).
// ==========================================================
function ksmNewGrandChampionId(){return KSMEngine.GRAND_CHAMPION_PREFIX+Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('')}
export function ksmGrandChampions(){return KSMEngine.sortGrandChampions(selectGrandChampions(getState())||[])}
export function ksmGrandChampion(id?){return KSMEngine.isGrandChampionId(id)?(selectGrandChampions(getState())||[]).find(g=>g.id===id)||null:null}
export function ksmGrandChampionError(gc?){return KSMEngine.grandChampionSetupError(gc,selectDivisions(getState())||[],(selectTeamDivisions(getState())||[]).map(d=>d.id))}
function ksmGrandChampionChanged(reason='Grand champion'){
  renderDivisionSetup();renderDivisions();renderTournamentStatus();scheduleAutoSave(reason);
}
// ---------------------------------------------------------- Setup rows
// A grand champion match can be added, changed and removed after generation until its first match starts (#210): it is then
// drawn again.
function ksmGrandChampionDrawn(id?){return (selectAllMatches(getState())?.[id]||[]).length>0}
function ksmGrandChampionFixed(id?){return ksmGrandChampionDrawn(id)&&KSMEngine.grandChampionStarted(ksmGrandChampionStructure(id).matches)}
export function ksmAddGrandChampion(){
  if(isReadOnlySession())return null;
  const rows=ksmGrandChampions(),gc=KSMEngine.newGrandChampion(ksmNewGrandChampionId(),Math.max(-1,...rows.map(r=>r.order))+1);
  ksmSetGrandChampions('grandChampionAdded',[...rows,gc]);ksmSetDivisionCourt(gc.id,KSMEngine.grandChampionCourt(gc));
  ksmGrandChampionChanged();return gc.id;
}
const KSM_GC_ALWAYS_EDITABLE=['name','awardMode'];
// What a draw is made from. This device's last change of them (null: the row removed), until its draw starts: when the match
// had started on another device meanwhile, that draw is kept and the change is not applied (ksmKeepStartedGrandChampions()).
const KSM_GC_DRAW_FIELDS=['sources','format','court','finalCourt'];
const ksmGrandChampionEdits=new Map<string,any>();
const ksmDrawFieldsChanged=(a,b)=>KSM_GC_DRAW_FIELDS.filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k]));
/** Tells the director, once, that a change made on this device was not applied: the row is not as it was left, and its draw has started. */
function ksmTellUnappliedEdit(gc){
  if(!ksmGrandChampionEdits.has(gc.id))return;
  const edit=ksmGrandChampionEdits.get(gc.id),changed=edit?ksmDrawFieldsChanged(edit,gc):['removed'];
  const started=!!ksmGrandChampionPlaceRows(gc.id)&&KSMEngine.grandChampionStarted(selectAllMatches(getState())?.[gc.id]);
  if(!started&&!changed.length)return;
  ksmGrandChampionEdits.delete(gc.id);
  if(!started||!changed.length)return;
  const names={sources:'divisions',format:'format',court:'court',finalCourt:'Final court'};
  showKsmToast(`${gc.name}: a match had already started, so ${edit?`your change to its ${changed.map(k=>names[k]).join(' and ')} was not applied`:'it was not removed'}.`,8000,true);
}
/**
 * The row `gc` with `changes` assigned (a key it lacks is added at its end, as the assignment did), in its place in the
 * list, as one tournament/grandChampionUpdated: a row is store data, never edited in place. Returns the new row.
 */
function ksmReplaceGrandChampion(gc?,changes?){
  const next={...gc,...changes};
  if(!next.decisions)delete next.decisions;
  ksmSetGrandChampions('grandChampionUpdated',(selectGrandChampions(getState())||[]).map(r=>r===gc?next:r));
  return next;
}
/** Both rows put their matches on the same courts (#208: split, and the court of the Final). */
const ksmSameCourts=(a,b)=>KSMEngine.grandChampionCourt(a)===KSMEngine.grandChampionCourt(b)&&(KSMEngine.grandChampionCourt(a)!=='split'||KSMEngine.grandChampionFinalCourt(a)===KSMEngine.grandChampionFinalCourt(b));
/** Changes fields of a row; why not (nothing changed), or null. Its draw follows in the same notification (#210). */
export function ksmUpdateGrandChampion(id?,patch?){return holdNotifications(()=>{
  const gc=ksmGrandChampion(id);if(!gc)return 'This grand champion match no longer exists.';
  if(isReadOnlySession())return 'Read only';
  if(patch.name!==undefined&&!String(patch.name).trim())return 'Enter a name for the grand champion match.';
  if(ksmGrandChampionFixed(id)&&Object.keys(patch).some(k=>!KSM_GC_ALWAYS_EDITABLE.includes(k)))return 'Divisions, format and court cannot change once this match has started.';
  if(KSM_GC_DRAW_FIELDS.some(k=>k in patch))ksmGrandChampionEdits.set(id,{...gc,...patch});
  const next=ksmReplaceGrandChampion(gc,{...patch,id:gc.id,...(patch.name!==undefined?{name:String(patch.name).trim()}:{})});
  // #208: other divisions or another format can also change it (a bracket of fewer than four is not split).
  if(KSM_GC_DRAW_FIELDS.some(k=>k in patch))ksmSetDivisionCourt(id,KSMEngine.grandChampionCourt(next));
  // Another court, format or list of divisions is another draw: its moved matches (#13) are forgotten. (A draw that is only
  // cleared and made again as its sources change keeps them.)
  if(ksmDrawFieldsChanged(next,gc).length)ksmClearMatchCourts(id);
  // Its bouts are on the old court: drawn again (other divisions or another format draw again in the sync below).
  // So is a draw made before the places: what it was made from is not in it, so the sync cannot tell.
  const placed=!!ksmGrandChampionPlaceRows(id);
  if((!ksmSameCourts(next,gc)||(!placed&&ksmDrawFieldsChanged(next,gc).length))&&ksmGrandChampionDrawn(id)&&!ksmGrandChampionError(next))ksmDrawGrandChampion(next);
  ksmGrandChampionChanged();return null;
})}
export function ksmToggleGrandChampionSource(id?,div?,on?){
  const gc=ksmGrandChampion(id);if(!gc)return 'This grand champion match no longer exists.';
  if(!on)return ksmUpdateGrandChampion(id,{sources:gc.sources.filter(s=>s!==div)});
  if(gc.sources.includes(div))return null;
  // The sources are the bracket order (1st plays 2nd, ...). A new one goes in at its place in Setup's running
  // order (before the first source that runs after it), so the director's reordering of the others stays.
  const run=ksmIndividualDivisions(),at=run.indexOf(div),sources=[...gc.sources];
  const before=at<0?-1:sources.findIndex(s=>run.indexOf(s)>at);
  sources.splice(before<0?sources.length:before,0,div);
  return ksmUpdateGrandChampion(id,{sources});
}
// Setup's bracket: two divisions trade places (bracket slots), until the match starts.
export function ksmSwapGrandChampionSources(id?,a?,b?){
  const gc=ksmGrandChampion(id);if(!gc)return 'This grand champion match no longer exists.';
  const i=gc.sources.indexOf(a),j=gc.sources.indexOf(b);
  if(i<0||j<0||i===j)return null;
  const sources=[...gc.sources];[sources[i],sources[j]]=[sources[j],sources[i]];
  return ksmUpdateGrandChampion(id,{sources});
}
/**
 * The pool editor's Save for a grand champion's pool of winners (#210): its order is that of its divisions in Setup, so the edited
 * order goes there, and draws it again; refused once the match has started. False for any other pool, which is saved as edited.
 */
export function ksmReorderGrandChampionPool(id?,pools?){
  const gc=ksmGrandChampion(id);if(!gc||!ksmGrandChampionPlaceRows(id))return false;
  const sources=pools.flatMap(p=>p.players).map(x=>x.winnerOf);
  const refused=JSON.stringify(sources)===JSON.stringify(gc.sources)?null:ksmUpdateGrandChampion(id,{sources});
  if(refused)showKsmToast(refused,4000,true);
  return true;
}
export function ksmMoveGrandChampion(id?,direction?){
  const rows=ksmGrandChampions(),i=rows.findIndex(r=>r.id===id),j=i+(direction==='up'?-1:1);
  if(i<0||j<0||j>=rows.length||isReadOnlySession())return;
  [rows[i],rows[j]]=[rows[j],rows[i]];ksmSetGrandChampions('grandChampionMoved',rows.map((r,index)=>({...r,order:index})));ksmGrandChampionChanged();
}
export function ksmRemoveGrandChampion(id?){return holdNotifications(()=>{
  if(ksmGrandChampionFixed(id)||isReadOnlySession()||!ksmGrandChampion(id))return false;
  ksmGrandChampionEdits.set(id,null);
  ksmSetGrandChampions('grandChampionRemoved',ksmGrandChampions().filter(r=>r.id!==id));ksmSetDivisionCourt(id,null);
  // A court screen on it (it can be removed after its draw, #210) goes to the first division: no list or pointer is left under its id.
  if(selectCurrentDivision(getState())===id){ksmSetScore(ksmEmptyScore());ksmClearHistory();ksmShowDivision(selectDivisions(getState())[0]||null);ksmShowMatch(0)}
  ksmClearGrandChampionStructure(id);ksmClearMatchCourts(id);ksmGrandChampionChanged();return true;
})}
// ---------------------------------------------------------- the sources
function ksmGrandChampionEntrantOf(div?,name?){
  const c=(selectCompetitors(getState())||[]).find(c=>c&&c.division===div&&c.name===name);
  if(c)return {name,dojo:c.dojo||''};
  const m=(selectAllMatches(getState())?.[div]||[]).find(m=>m&&(m.white===name||m.red===name));
  return {name,dojo:m?((m.white===name?m.wdojo:m.rdojo)||''):''};
}
/** A source division's result: complete, its winner and runner-up (Results' placements). */
function ksmGrandChampionSourceResult(div?){
  if(!(selectAllMatches(getState())?.[div]||[]).length||!divisionComplete(div))return {complete:false};
  const p=resultPlacements(div),first=p.find(r=>r.place==='1st'),second=p.find(r=>r.place==='2nd');
  if(!first?.name)return {complete:false};
  return {complete:true,winner:ksmGrandChampionEntrantOf(div,first.name),runnerUp:second?.name?ksmGrandChampionEntrantOf(div,second.name):null};
}
/** The draw's places (#13, #210), a bracket's entrants or a pool's players; null for a draw made before "Winner of" places. */
function ksmGrandChampionPlaceRows(id?):any[]|null{const places=ksmDrawPlaces(id);return KSMEngine.hasWinnerSlots(places)?places as any[]:null}
/** The row its draw was made from: once a draw with places has started, the divisions of its places (two devices: one edited the row, one started the match). */
function ksmDrawnGrandChampion(gc?){
  const draw=ksmGrandChampionStructure(gc.id);
  return ksmGrandChampionPlaceRows(gc.id)&&KSMEngine.grandChampionStarted(draw.matches)?KSMEngine.drawnRow(gc,draw as any):gc;
}
function ksmGrandChampionNow(gc?){
  const comps=ksmGrandChampionPlaceRows(gc.id);
  // A division switched off keeps its result; if its matches are gone too, its filled place stays as it is (#13).
  const result=s=>{const c=comps?.find(c=>c?.winnerOf===s);
    return c?.name&&!(selectDivisions(getState())||[]).includes(s)&&!(selectAllMatches(getState())?.[s]||[]).length?{complete:true,winner:{name:c.name,dojo:c.dojo}}:ksmGrandChampionSourceResult(s)};
  return KSMEngine.grandChampionEntrants(gc,Object.fromEntries(gc.sources.map(s=>[s,result(s)])),comps?KSMEngine.startedPlaces(ksmGrandChampionStructure(gc.id)):{});
}
/** The draw's competitors (generateDivisionState(id), 08-): its places, decided or not. */
export function ksmGrandChampionCompetitors(id?){
  const gc=ksmGrandChampion(id);if(!gc)return [];
  return KSMEngine.grandChampionCompetitors(id,KSMEngine.grandChampionPlaces(ksmGrandChampionNow(gc),gc.sources));
}
/**
 * #210: what Court `court` waits for on a grand champion with places, when none of its matches there can start: the divisions
 * its next match is for, or the director (the same person won two of them, or the runner-up chosen is not there). Else null.
 */
export function ksmGrandChampionWaiting(id?,court?):string|null{
  const row=ksmGrandChampion(id),comps=row&&ksmGrandChampionPlaceRows(id);if(!comps)return null;
  const open=(selectAllMatches(getState())?.[id]||[]).filter(m=>!m.done&&matchBelongsToCourt(m,court));
  if(open.some(m=>KSMEngine.individualMatchReady(m)))return null;
  const sources=open.map(m=>KSMEngine.pendingMatchSources(m as any,comps,selectSingleElimNodes(getState())?.[id] as any||[])).find(s=>s.length);
  if(!sources)return null;
  const now=ksmGrandChampionNow(ksmDrawnGrandChampion(row)),stuck=sources.find(s=>now.duplicates.includes(s)||now.unavailable.includes(s));
  return stuck?`Waiting for the director: who plays for ${ksmSourceName(stuck)}`:`Waiting for ${sources.map(ksmSourceName).join(', ')}`;
}
function ksmGrandChampionStructure(id?){
  let matches=selectAllMatches(getState())?.[id];
  if(ksmGrandChampionPlaceRows(id)){
    // The points on this court's screen for its open match, on that match.
    const pad=selectScore(getState()),points={wp:pad?.W||[],rp:pad?.R||[],wt:pad?.WT,rt:pad?.RT};
    const open=selectCurrentDivision(getState())===id&&KSMEngine.grandChampionStarted([points])?selectCurrentIndex(getState()):-1;
    return {matches:(matches||[]).map((m,i)=>i===open&&!m.done?{...m,...points}:m),singleElimComps:selectSingleElimComps(getState())?.[id],pools:selectPools(getState())?.[id]};
  }
  // Points on this court's screen for the grand champion count as started, also before they reach the match.
  const live=selectCurrentDivision(getState())===id&&selectScore(getState())&&((selectScore(getState()).W||[]).length||(selectScore(getState()).R||[]).length||selectScore(getState()).WT||selectScore(getState()).RT);
  if(live&&Array.isArray(matches))matches=[...matches,(({done:false,wp:selectScore(getState()).W||[],rp:selectScore(getState()).R||[],wt:selectScore(getState()).WT,rt:selectScore(getState()).RT}) as any)];
  return {matches,singleElimComps:selectSingleElimComps(getState())?.[id],pools:selectPools(getState())?.[id]};
}
// ---------------------------------------------------------- the draw
const KSM_GC_STRUCTURE_KEYS=['pools','teamPools','allMatches','singleElimNodes','singleElimComps','teamBracketNodes','teamElimTeams','brackets','championshipNodes','byeWinners','currentByDivision'];
// Undo / Redo of a score for a draw that no longer exists must not land on its replacement (the
// bracket match keeps its identity whoever plays it): those parts of the courts' history go too.
// The history is store data (#15 PR 13b): the lists that change go in one court/historyForgotten (none when none does).
function ksmForgetGrandChampionHistory(id?){
  const out:any={};
  ['courtActionHistory','courtRedoHistory'].forEach(key=>KSMEngine.COURTS.forEach(c=>{
    const stack=selectTournamentField(getState(),(key as any))?.[c];if(!Array.isArray(stack))return;
    const next=stack.map(a=>a&&Array.isArray(a.patches)&&(a.patches.some(p=>p?.path?.[0]==='allMatches'&&p.path[1]===id)||a.matchOps?.[id])
      ?{...a,patches:a.patches.filter(p=>!(p?.path?.[0]==='allMatches'&&p.path[1]===id)),...(a.matchOps?.[id]?{matchOps:Object.fromEntries(Object.entries(a.matchOps).filter(([d])=>d!==id))}:{})}:a)
      .filter(a=>!a||!Array.isArray(a.patches)||a.patches.length||Object.keys(a.matchOps||{}).length);
    if(next.length!==stack.length||next.some((a,i)=>a!==stack[i]))(out[key]||={...selectTournamentField(getState(),(key as any))})[c]=next;
  }));
  ksmSetCourtHistories('historyForgotten',out);
}
function ksmClearGrandChampionStructure(id?,keepCourts=false){return holdNotifications(()=>{
  // One notification (#15 PR 13c-2): the bouts' delete is its own dispatch, before the draw's tournament/divisionCleared.
  let had=false;
  // The plain parts are deleted, then the draw's own entries go in one tournament/divisionCleared (#15 PR 12a).
  // (`currentByDivision`, the court pointers' map since #15 PR 13a, goes with the draw's entries.)
  KSM_GC_STRUCTURE_KEYS.forEach(k=>{if(selectTournamentField(getState(),(k as any))&&Object.hasOwn(selectTournamentField(getState(),(k as any)),id)){if(k==='allMatches')ksmDeleteDivisionMatches(id);had=true}});
  // A court on the draw is re-resolved in the same tournament/divisionCleared (#15 PR 13b, #201 review L2): no store
  // notification shows it on the deleted list. Its next bout is found on the lists without this draw (allMatches, deleted
  // above), as the court/pointersResolved after the clear found it; a draw already gone keeps that separate action.
  const draw=ksmDrawWith(id,{},[...KSM_DRAW_KEYS,'currentByDivision']),courts=keepCourts?[]:KSMEngine.COURTS.filter(c=>selectCourtState(getState())?.[c]?.division===id);
  if(courts.length&&Object.keys(draw).length){
    const courtState={...selectCourtState(getState())},courtActiveDivision={...selectCourtActiveDivision(getState())};
    for(const c of courts){const cs=findNextForCourt(c,null,0);courtState[c]=cs;courtActiveDivision[c]=cs.division}
    Object.assign(draw,{courtState,courtActiveDivision});courts.length=0;
  }
  ksmSetDraw('divisionCleared',draw);
  if(had)ksmForgetGrandChampionHistory(id);
  if(courts.length)ksmResolveCourts(courts,c=>findNextForCourt(c,null,0));
  if(selectCurrentDivision(getState())===id&&had){ksmSetScore(ksmEmptyScore());ksmClearHistory()}
  // state.matches follows allMatches[currentDivision] (derived, #15 PR 7): [] once the draw is gone.
  if(selectCurrentDivision(getState())===id&&!selectAllMatches(getState())?.[id])ksmShowMatch(0);
  return had;
})}
function ksmDrawGrandChampion(gc?){
  const courts=KSMEngine.COURTS.filter(c=>selectCourtState(getState())?.[c]?.division===gc.id);
  ksmClearGrandChampionStructure(gc.id,true);
  ksmSetDivisionCourt(gc.id,KSMEngine.grandChampionCourt(gc));
  const drawn=generateDivisionState(gc.id);// its queue position starts at 0 with its draw (#15 PR 13a)
  // A court that was on the grand champion stays on it (its new first match); none moves elsewhere. A court with no match of
  // its division (it has only the grand champion, drawn after the courts' first matches were found) goes on to it.
  const idle=drawn&&ksmGrandChampionPlaceRows(gc.id)?KSMEngine.activeCourts(getState().tournament.settings).filter(c=>!courts.includes(c)&&!(selectAllMatches(getState())?.[selectCourtState(getState())?.[c]?.division as string]||[]).some(m=>matchBelongsToCourt(m,c))):[];
  ksmResolveCourts([...courts,...idle],c=>findNextForCourt(c,drawn&&courts.some(x=>x===c)?gc.id:null,0));
  if(selectCurrentDivision(getState())===gc.id)ksmShowMatch(0);
  return drawn;
}
// A runner-up standing in for a winner who has played nothing yet, in a draw already under way:
// the runner-up takes the winner's place (slot, bouts) and nothing played is touched.
function ksmSubstituteGrandChampion(gc?,swaps?){
  const same=(name,dojo,e)=>name===e.name&&(dojo||'')===(e.dojo||'');
  // The unplayed bouts' names in one write (#15 PR 13c-1: match-writes.js), each bout's keys in the old order.
  const updates:import('../court/match-writes.ts').MatchUpdate[]=[];
  const swap=(o,set,nameKey,dojoKey)=>{const s=o&&swaps.find(x=>same(o[nameKey],o[dojoKey],x.from));if(s){set[nameKey]=s.to.name;set[dojoKey]=s.to.dojo}};
  (selectAllMatches(getState())?.[gc.id]||[]).forEach((m,index)=>{if(m&&!KSMEngine.grandChampionStarted([m])){const set={};swap(m,set,'white','wdojo');swap(m,set,'red','rdojo');if(Object.keys(set).length)updates.push({index,set})}});
  ksmUpdateMatches(gc.id,updates);
  // The draw's rows are store data (#15 PR 12a): the stand-in is a new row in the entrants and the pools. A bracket node
  // whose winner is the entrant's row itself follows to the new row, as the old in-place swap reached it; the nodes are
  // store data too (PR 12b): new nodes, in the same action.
  const replaced:Map<object,object>=new Map();
  const swapped=o=>{if(replaced.has(o))return replaced.get(o);const s=o&&swaps.find(x=>same(o.name,o.dojo,x.from));if(!s)return o;const to={...o,name:s.to.name,dojo:s.to.dojo};replaced.set(o,to);return to};
  const comps=selectSingleElimComps(getState())?.[gc.id],nextComps=Array.isArray(comps)?comps.map(swapped):null;
  const pools=ksmEditedPools(gc.id,p=>{const players=(p.players||[]).map(swapped);return players.some((x,i)=>x!==p.players[i])?{...p,players}:p});
  const nodes=selectSingleElimNodes(getState())?.[gc.id]||[],nextNodes=nodes.map(n=>{const to=n&&replaced.get(n.winner);return to?{...n,winner:to}:n});
  ksmSetDraw('drawEntriesUpdated',{...(nextComps&&nextComps.some((c,i)=>c!==comps[i])?ksmDrawWith(gc.id,{singleElimComps:nextComps}):{}),...pools,
    ...(nextNodes.some((n,i)=>n!==nodes[i])?ksmDrawWith(gc.id,{singleElimNodes:nextNodes}):{})});
  ksmForgetGrandChampionHistory(gc.id);
  return true;
}
/**
 * #307: the withdrawn players' Fusen-sho bouts whose opponent changed (the bout before was undone, or won by the other
 * player) are open again, and the bracket's sides are filled again from its results. ksmApplyGrandChampionWithdrawals() then
 * records the withdrawal for the opponent there is now, if any. Undo and Redo keep their entries: a Redo made for other players is refused.
 */
function ksmReopenMovedFusenBouts(id?,now?){return holdNotifications(()=>{
  const moved=KSMEngine.movedFusenBouts(ksmPlacedDraw(getState().tournament,id),now.entrants.filter(e=>e?.via==='fusen-sho'));
  if(!moved.length)return false;
  ksmUpdateMatches(id,moved.map(index=>({index,set:{...KSMEngine.REOPEN_SET,wp:[],rp:[]},remove:[...KSMEngine.REOPEN_REMOVE]})) as import('../court/match-writes.ts').MatchUpdate[]);
  const {updates,singleElimNodes}=KSMEngine.putPlaces(ksmPlacedDraw(getState().tournament,id),[]);
  ksmUpdateMatches(id,updates as import('../court/match-writes.ts').MatchUpdate[]);
  ksmSetDraw('drawEntriesUpdated',ksmDrawWith(id,{singleElimNodes}));
  if(selectCurrentDivision(getState())===id&&moved.includes(selectCurrentIndex(getState())))ksmSetScore(ksmEmptyScore());
  return true;
})}
// A withdrawal by Fusen-sho: the entrant's unplayed bouts are recorded as the court's Fusen-sho
// records them (the winner gets F F), then the bracket or pool moves on as after any result.
function ksmApplyGrandChampionWithdrawals(gc?,now?){
  const withdrawn=now.entrants.filter(e=>e&&e.via==='fusen-sho');if(!withdrawn.length)return false;
  let changed=false;
  for(let guard=0;guard<40;guard++){
    const arr=selectAllMatches(getState())?.[gc.id]||[],bout=KSMEngine.grandChampionFusenBouts(arr,withdrawn)[0];
    if(!bout)break;
    // The bout's result in one write (#15 PR 13c-1), as Next Match writes it: the snapshot taken before `done`.
    const result={wp:bout.winner==='W'?['F','F']:[],rp:bout.winner==='R'?['F','F']:[],wt:0,rt:0};
    const m=((ksmUpdateMatch(gc.id,bout.index,{...result,completedResult:completedResultSnapshot((({...arr[bout.index],...result}) as Match)),done:true})) as Match);changed=true;
    maybeCreateTiebreaks(m);maybeCreateChampionship(m);maybeAdvanceChampionship(m);maybeAdvanceIndividualSingleElim(m);
    enforceUniqueIndividualMatches(gc.id);
  }
  return changed;
}
/**
 * #13: a draw with "Winner of <division>" places follows its divisions place by place (KSMEngine.fillWinnerSlots()): a place
 * is filled when its division is decided (`now`; a stand-in too) and emptied when that is reopened, or when its winner is on
 * another place already, until the entrant's match starts. A pool's places are its players, and its match of two slots keeps its place in the
 * order. Where a place changes its player, the courts' Undo and Redo of the
 * bouts on its way are forgotten: a Redo would put the old player's points on the new one, or on an empty side. The bouts,
 * then the places and nodes, in one notification; none when nothing changes. Returns whether the draw changed.
 */
function ksmFillWinnerSlots(gc?,now?){return holdNotifications(()=>{
  const comps=ksmGrandChampionPlaceRows(gc.id)!,pool=!(selectSingleElimComps(getState())?.[gc.id]||[]).length,nodes:any[]=selectSingleElimNodes(getState())?.[gc.id]||[],matches=selectAllMatches(getState())?.[gc.id]||[];
  const next=KSMEngine.fillWinnerSlots(comps,ksmGrandChampionStructure(gc.id).matches as any,
    Object.fromEntries(KSMEngine.grandChampionPlaces(now,gc.sources).map(e=>[e.source,{complete:!!e.name,winner:e}])),nodes);
  const moved=[...new Set(comps.flatMap((c,i)=>c!==next[i]&&c.name?KSMEngine.placeBouts(i+1,matches,nodes,c.poolSlot):[]))];
  if(moved.length)ksmForgetBoutHistory(gc.id,moved.map(i=>KSMEngine.matchSyncIdentity(matches[i])).filter(Boolean),moved);
  if(pool){
    if(moved.length)ksmForgetTiebreakHistory(gc.id);
    ksmUpdateMatches(gc.id,KSMEngine.poolSides(matches as any,next));
    if(next!==comps)ksmSetDraw('drawEntriesUpdated',ksmEditedPools(gc.id,p=>({...p,players:p.players.map(x=>next[comps.indexOf(x)]||x)})));
    return next!==comps||matches!==selectAllMatches(getState())?.[gc.id];
  }
  // Every node's winner is found again from the bouts (as a load's repair does), so a bye of an emptied place cannot stay.
  const draft={singleElimNodes:nodes.map(n=>({...n,winner:null}))};
  syncIndividualSingleElim(gc.id,matches,next as any,draft);
  const advanced=JSON.stringify(draft.singleElimNodes)!==JSON.stringify(nodes);
  ksmSetDraw('drawEntriesUpdated',ksmDrawWith(gc.id,{...(next!==comps?{singleElimComps:next}:{}),...(advanced?{singleElimNodes:draft.singleElimNodes}:{})}));
  return next!==comps||advanced||matches!==selectAllMatches(getState())?.[gc.id];
})}
/**
 * #210: the director put `source`'s new winner in: the bouts on its place's way through the bracket (its player's, and the
 * later ones that depended on them: in a pool its tiebreaks, which are made again) are not played again yet; no other bout is touched.
 * The fill then changes the player.
 */
function ksmClearStartedPlace(gc?,source?){return holdNotifications(()=>{
  const places=ksmGrandChampionPlaceRows(gc.id)||[],place=places.findIndex(c=>c?.winnerOf===source),matches=selectAllMatches(getState())?.[gc.id]||[];
  const way=KSMEngine.placeBouts(place+1,matches,selectSingleElimNodes(getState())?.[gc.id] as any||[],places[place]?.poolSlot);
  const bouts=way.filter(i=>KSMEngine.grandChampionStarted([matches[i]])||matches[i].scoredBy),at=selectCurrentIndex(getState());
  const open=selectCurrentDivision(getState())===gc.id&&(way.includes(at)||KSMEngine.isIndividualPoolTiebreakMatch(matches[at]));
  ksmUpdateMatches(gc.id,bouts.map(index=>({index,set:{...KSMEngine.REOPEN_SET,wp:[],rp:[]},remove:[...KSMEngine.REOPEN_REMOVE]})) as import('../court/match-writes.ts').MatchUpdate[]);
  const all=selectAllMatches(getState())?.[gc.id]||[],kept=all.filter(m=>!KSMEngine.isIndividualPoolTiebreakMatch(m));
  if(kept.length<all.length){
    ksmSetDivisionMatches(gc.id,kept);
    // A court that was on a tiebreak finds its match again (and never one of the tiebreaks made later by the old place in the list).
    ksmResolveCourts(KSMEngine.COURTS.filter(c=>{const cs=selectCourtState(getState())?.[c];return cs?.division===gc.id&&cs.index>=kept.length}),c=>findNextForCourt(c,gc.id,0));
  }
  if(open){ksmSetScore(ksmEmptyScore());ksmClearHistory()}
})}
/** Decisions waiting for the director on this device (row id -> the plan's ask), for Setup. */
const ksmGrandChampionAsks={};
const ksmGrandChampionAsked=new Set(),ksmGrandChampionToldAt=new Set();
let ksmGrandChampionSyncing=false;
/** One grand champion's draw follows its sources; whether it changed. `off`: a source is switched off (its places only fill). */
function ksmFollowGrandChampionSources(id?,off?){
  let changed=false;
  // A draw made again is looked at again (places to fill, a withdrawal), and one removed is drawn with its places at once.
  for(let step=0;step<5;step++){
    const row=ksmGrandChampion(id),gc=ksmDrawnGrandChampion(row),now=ksmGrandChampionNow(gc),placed=!!ksmGrandChampionPlaceRows(id);
    // A started draw is kept, so its row says what it was made from again (saved by a device that did not).
    if(gc!==row){ksmReplaceGrandChampion(row,{sources:gc.sources,format:gc.format});changed=true;continue}
    if(!off){
      // Before the plan: a bout that is open again no longer holds its players' places.
      if(ksmReopenMovedFusenBouts(id,now)){changed=true;continue}
      const swaps=placed?null:KSMEngine.grandChampionSubstitutions(now,ksmGrandChampionStructure(id));
      if(swaps&&ksmSubstituteGrandChampion(gc,swaps))changed=true;
      const rest=KSMEngine.withoutUsedDecisions(gc,now);
      if(rest!==gc){ksmReplaceGrandChampion(ksmGrandChampion(id),{decisions:rest.decisions});changed=true;continue}
      const plan=KSMEngine.grandChampionPlan(gc,now,ksmGrandChampionStructure(id));
      if(plan.kind==='draw'){if(!ksmDrawGrandChampion(gc))return changed;changed=true;continue}
      if(plan.kind==='clear'){if(!ksmClearGrandChampionStructure(id))return changed;changed=true;continue}
      if(plan.kind==='replace'){ksmClearStartedPlace(gc,plan.source);changed=true;continue}
      if(plan.kind==='ask'){ksmGrandChampionAsks[id]=plan;ksmAskGrandChampion(gc,plan);if(!placed)return changed}
    }
    if(placed&&ksmFillWinnerSlots(gc,now))changed=true;
    if(!off&&ksmGrandChampionDrawn(id)&&ksmApplyGrandChampionWithdrawals(gc,now))changed=true;
    break;
  }
  return changed;
}
/**
 * Makes every grand champion's draw follow its sources (see the top of this file). Only on a
 * device that saves, once the tournament is generated. Returns whether `state` changed.
 */
/**
 * #208: the row is split, or its draw is, and the draw that has not started is not on the row's courts: two devices changed
 * the row at once (one the courts, one the divisions), and the merged row goes with the draw of one of them.
 */
function ksmDrawnOnOtherCourts(gc){
  const id=gc.id,mode=selectDivisionCourts(getState())?.[id],court=KSMEngine.grandChampionCourt(gc);
  if(court!=='split'&&mode!=='split')return false;
  const nodes=selectSingleElimNodes(getState())?.[id]||[];
  if(!nodes.length||KSMEngine.grandChampionStarted(ksmGrandChampionStructure(id).matches))return false;
  return mode!==court||KSMEngine.grandChampionFinalCourt((nodes.find(n=>n.round==='Final')||{}) as any)!==KSMEngine.grandChampionFinalCourt(gc);
}
export function ksmSyncGrandChampions(source='sync'){
  if(ksmGrandChampionSyncing||!selectGenerated(getState())||!(selectGrandChampions(getState())||[]).length)return false;
  if(typeof isReadOnlySession==='function'&&isReadOnlySession())return false;
  ksmGrandChampionSyncing=true;let changed=false;
  try{
    holdNotifications(()=>{for(const gc of ksmGrandChampions()){
      ksmTellUnappliedEdit(gc);
      delete ksmGrandChampionAsks[gc.id];
      // A row that can no longer be drawn (a source switched off after generation) loses an unplayed
      // draw; a started one is kept as played (never deleted without the director), and its "Winner of" places (#13) still fill.
      const error=ksmGrandChampionError(gc),started=!!error&&KSMEngine.grandChampionStarted(selectAllMatches(getState())?.[gc.id]);
      if(error&&!started){if(ksmClearGrandChampionStructure(gc.id))changed=true;continue}
      if(error&&!ksmGrandChampionPlaceRows(gc.id))continue;
      if(!error&&ksmDrawnOnOtherCourts(gc)){ksmDrawGrandChampion(gc);changed=true}
      if(ksmFollowGrandChampionSources(gc.id,!!error))changed=true;
    }});
    if(changed){
      writeCloudDiagnosticsState({stage:'Grand champion draw updated',source});
      if(!ksmApplyingRemoteSnapshot)renderAll();
    }
  }finally{ksmGrandChampionSyncing=false}
  return changed;
}
/** #210: a device that opened a saved tournament as a spectator draws what is missing at Staff Login (a load does it for staff). */
export function ksmGrandChampionsForStaff(){if(ksmSyncGrandChampions('staff login'))scheduleAutoSave('Grand champion draw')}
// A save conflict (18-, rebaseLocalPayloadOnRecord()): the server copy has no draw for a grand
// champion this device has drawn (it finished the last source, or scored the match, offline or
// meanwhile). The draw comes along so this court's scores replay onto it; afterwards the sync
// compares it with the merged sources (kept as is, or the director is asked once it started).
// #210: so it does where the server copy has the draw in the other format, not started (the director changed it meanwhile), and
// this device started it since its last save: no bout there could take the score.
export function ksmCarryGrandChampionDraws(rebasedState?,localState?,baseState?){
  Object.keys(localState?.allMatches||{}).filter(id=>KSMEngine.isGrandChampionId(id)&&(localState.allMatches[id]||[]).length).forEach(id=>{
    const there=rebasedState.allMatches?.[id]||[],started=KSMEngine.grandChampionStarted,bracket=st=>!!(st.singleElimComps?.[id]||[]).length;
    if(there.length&&!(ksmHasPlaces(localState,id)&&bracket(localState)!==bracket(rebasedState)&&started(localState.allMatches[id])&&!started(there)&&!started(baseState?.allMatches?.[id])))return;
    if(!(rebasedState.grandChampions||[]).some(g=>g.id===id))return;
    KSM_GC_STRUCTURE_KEYS.forEach(k=>{const v=localState[k]?.[id];if(v===undefined){if(there.length)delete rebasedState[k]?.[id];return}rebasedState[k]=rebasedState[k]||{};rebasedState[k][id]=JSON.parse(JSON.stringify(v))});
  });
}
// #210: a save conflict where the server copy has a "Winner of" place empty (its source reopened elsewhere, or decided
// only here) and this device has started that player's bout. The player is put on the server copy, place and bouts,
// before this device's actions are replayed: on an emptied side their score would be dropped. Returns what was put.
const ksmPlacedDraw=(st,id)=>({matches:st.allMatches?.[id],singleElimComps:st.singleElimComps?.[id],singleElimNodes:st.singleElimNodes?.[id],pools:st.pools?.[id]});
/** Puts `places` on `st`'s draw of `id` and fills its bracket again; with no places only the bracket is filled again (#305). */
export function ksmPutPlaces(st?,id?,places?){
  const {updates,...draw}=KSMEngine.putPlaces(ksmPlacedDraw(st,id),places);
  Object.entries(draw).forEach(([k,v])=>{if(st[k]?.[id])st[k][id]=v});
  ksmUpdateMatches(id,updates as import('../court/match-writes.ts').MatchUpdate[],st);
}
export function ksmCarryFilledPlaces(rebasedState?,localState?){
  return Object.keys(localState?.allMatches||{}).filter(id=>KSMEngine.isGrandChampionId(id)&&rebasedState.allMatches?.[id]?.length).flatMap(id=>{
    const places=KSMEngine.placesToCarry(ksmPlacedDraw(rebasedState,id),ksmPlacedDraw(localState,id));
    if(places.length)ksmPutPlaces(rebasedState,id,places);
    return places.map(place=>({id,place}));
  });
}
// After the replay: a carried player with no started bout left (its score was refused, or undone there) leaves the place empty again.
export function ksmSettleCarriedPlaces(rebasedState?,carried?){
  new Set<string>(carried.map(c=>c.id)).forEach(id=>{
    const gone=carried.filter(c=>c.id===id).map(c=>c.place).filter(p=>!KSMEngine.carriedPlaceStarted(ksmPlacedDraw(rebasedState,id),p));
    if(gone.length)ksmPutPlaces(rebasedState,id,gone.map(p=>({...p,name:'',dojo:''})));
  });
}
// #210: a place this device filled, with nothing scored on it yet, stays filled when the merged copy has that division's results
// and stand-in as here, so the copy that is saved has the match and this court's pointer stays on it. Any other place is left
// to the sync after the load. Not a person who has another place there.
export function ksmKeepDecidedPlaces(rebasedState?,localState?){
  const results=(st,source)=>JSON.stringify([(st.allMatches?.[source]||[]).map(m=>[KSMEngine.matchSyncIdentity(m),m.white,m.red,!!m.done,m.wp,m.rp,m.wt||0,m.rt||0,m.completedResult?.winner||'']),st.divisions?.includes(source)]);
  Object.keys(localState?.allMatches||{}).filter(id=>KSMEngine.isGrandChampionId(id)&&rebasedState.allMatches?.[id]?.length).forEach(id=>{
    const draw=ksmPlacedDraw(rebasedState,id),lists=KSMEngine.placeLists(draw),standIn=(st,source)=>JSON.stringify((st.grandChampions||[]).find(g=>g.id===id)?.standIns?.[source]||null);
    const places=KSMEngine.placesToCarry(draw,ksmPlacedDraw(localState,id),false).filter(p=>{
      const source=lists[p.list]?.[p.index]?.winnerOf;
      return source&&results(rebasedState,source)===results(localState,source)&&standIn(rebasedState,source)===standIn(localState,source)&&!lists.flat().some(c=>c?.name===p.name&&(c.dojo||'')===p.dojo);
    });
    if(places.length)ksmPutPlaces(rebasedState,id,places);
  });
}
// #210: this device's Undo and Redo stacks are kept through a save conflict. Where another device has put another player (or
// nobody) on a side of a bout with places, the entries of that bout go: a Redo would put the points on the wrong player. A pool
// bout's identity has its players' names, so both are looked for, and the tiebreaks of the pool as it was go too.
const ksmHasPlaces=(st,id)=>KSMEngine.hasWinnerSlots(KSMEngine.drawPlaces(st,id));
/** The bout of `st`'s draw `id` on the same place as `m`: the bracket's node, or the pool's two slots, whoever plays there. */
const ksmSameBout=(st,id,m)=>{const key=KSMEngine.matchCourtKey(m);return key?(st?.allMatches?.[id]||[]).find(x=>KSMEngine.matchCourtKey(x)===key):undefined};
export function ksmForgetMovedPlayers(rebasedState?,localState?){
  Object.keys(rebasedState.allMatches||{}).filter(id=>KSMEngine.isGrandChampionId(id)&&ksmHasPlaces(localState,id)).forEach(id=>{
    const moved=(a,b)=>!!a&&a!==(b||''),bouts=(rebasedState.allMatches[id]||[]).map((m,index)=>({m,index,was:ksmSameBout(localState,id,m)}))
      .filter(({m,was})=>was&&(moved(was.white,m.white)||moved(was.red,m.red)));
    if(bouts.length)for(const key of ['courtActionHistory','courtRedoHistory'])for(const c of KSMEngine.COURTS)if(Array.isArray(rebasedState[key]?.[c]))
      rebasedState[key][c]=KSMEngine.forgetTiebreakHistory(KSMEngine.forgetReopenedHistory(rebasedState[key][c],id,bouts.flatMap(b=>[b.m,b.was]).map(KSMEngine.matchSyncIdentity),bouts.map(b=>b.index)),id,key==='courtRedoHistory');
  });
}
/**
 * #210: a save conflict where one device changed the grand champion's divisions, format or court (or removed it) and the
 * other started its match. The started draw is kept, so its row, its court and its moved matches are again those of the
 * device that started it (the server's, else this device's). After the merge of the rows; ksmTellUnappliedEdit() tells.
 */
export function ksmKeepStartedGrandChampions(st?,localState?,serverState?){
  const started=(s,id)=>ksmHasPlaces(s,id)&&KSMEngine.grandChampionStarted(s.allMatches?.[id]);
  Object.keys(st.allMatches||{}).filter(id=>KSMEngine.isGrandChampionId(id)&&started(st,id)).forEach(id=>{
    const from=[serverState,localState].find(s=>started(s,id)),was=(from?.grandChampions||[]).find(g=>g.id===id),rows=st.grandChampions||[],gc=rows.find(g=>g.id===id);
    if(!was)return;
    const row=gc?KSMEngine.drawnRow(gc.court===was.court&&gc.finalCourt===was.finalCourt?gc:ksmRowOnCourts(gc,was),ksmPlacedDraw(st,id)):cloneRow(was);
    if(row===gc)return;
    st.grandChampions=gc?rows.map(g=>g===gc?row:g):KSMEngine.sortGrandChampions([...rows,row]);
    st.divisionCourts={...st.divisionCourts,[id]:KSMEngine.grandChampionCourt(row)};
    const {[id]:_moved,...moves}=st.matchCourts||{},mine=from.matchCourts?.[id];
    if(mine)st.matchCourts={...moves,[id]:cloneRow(mine)};else if(_moved){if(Object.keys(moves).length)st.matchCourts=moves;else delete st.matchCourts}
    const court=m=>ksmSameBout(from,id,m)?.court;
    ksmUpdateMatches(id,st.allMatches[id].flatMap((m,index)=>!m.done&&court(m)&&court(m)!==m.court?[{index,set:{court:court(m)}}]:[]),st);
  });
}
/** `gc` with the court settings of `was`. */
function ksmRowOnCourts(gc,was){const {finalCourt,...row}=gc;return {...row,court:was.court,...(was.finalCourt?{finalCourt:was.finalCourt}:{})}}
const cloneRow=x=>JSON.parse(JSON.stringify(x));
/** Both copies' draws have the same places (the same divisions in the same order), as a bracket or as a pool, whoever is on them. */
export function ksmSamePlaces(localState?,rebasedState?,id?){
  const places=st=>JSON.stringify([!!(st?.singleElimComps?.[id]||[]).length,KSMEngine.drawPlaces(st,id).map(c=>c?.winnerOf||'')]);
  return ksmHasPlaces(localState,id)&&places(localState)===places(rebasedState);
}
// Both copies hold a draw of the same players (a bout or tiebreak added here then comes along).
export function ksmSameGrandChampionDraw(localState?,rebasedState?,id?){
  const players=st=>{const d=KSMEngine.drawnEntrants({matches:st?.allMatches?.[id],singleElimComps:st?.singleElimComps?.[id],pools:st?.pools?.[id]});return d?JSON.stringify(d.map(e=>e.name+'|'+e.dojo).sort()):null};
  const mine=players(localState);
  // With places also the same divisions: a draw made again with one less has the same players while that one is undecided (#210).
  if([localState,rebasedState].some(st=>ksmHasPlaces(st,id))&&!ksmSamePlaces(localState,rebasedState,id))return false;
  return !!mine&&mine===players(rebasedState);
}
// ---------------------------------------------------------- the director's questions (in-page)
// One question at a time, in the cloud modal (kind 'grand-champion', app/react/shell/Dialogs.tsx):
// a message and choice buttons, each calling ksmGrandChampionChoose(choice). Closing it decides
// nothing; Setup's row keeps a "Decide" button while a decision is open.
let ksmGrandChampionQuestion=null;
function ksmShowGrandChampionQuestion(question?,title?,message?,choices?){
  ksmGrandChampionQuestion=question;
  ksmOpenCloudModal(title,{kind:'grand-champion',message,choices});
}
function ksmSourceName(div?){return ksmDivisionName(div)}
function ksmEntrantsText(entrants?){return entrants.filter(Boolean).map(e=>e.name).join(' vs ')}
// A source corrected after the grand champion started.
function ksmAskGrandChampion(gc?,plan?,force=false){
  const key=gc.id+plan.signature;
  if(!force&&ksmGrandChampionAsked.has(key))return;
  // Asked only where the director decides (Setup on screen), so no two devices answer it; every
  // other saving device (courts, Results, …) is told once and the question waits in Setup.
  if(!force&&document.getElementById('setup')?.classList.contains('hidden')!==false){
    if(!ksmGrandChampionToldAt.has(key)){ksmGrandChampionToldAt.add(key);showKsmToast(`${gc.name}: a source division changed after it started. The director decides in Setup.`,6000,true)}
    return;
  }
  // Another question is open: this one is asked at the next change (Setup's Decide… meanwhile).
  if(!force&&ksmCloudModalOpen())return;
  ksmGrandChampionAsked.add(key);
  if(plan.source!==undefined){
    const source=ksmSourceName(plan.source),{name,dojo}=plan.from;
    // A player who only had a walkover (Fusen-sho) has a result, but did not start.
    const played=(ksmGrandChampionStructure(gc.id).matches||[]).filter(m=>((m.white===name&&(m.wdojo||'')===dojo)||(m.red===name&&(m.rdojo||'')===dojo))&&KSMEngine.grandChampionStarted([m]));
    const walkover=played.every(m=>{const points=[...(m.wp||[]),...(m.rp||[])];return m.done&&points.length>0&&points.every(p=>p==='F')});
    return ksmShowGrandChampionQuestion({kind:'ask',id:gc.id,signature:plan.signature,source:plan.source},`${gc.name}: ${source} changed`,
      `${source} changed after ${walkover?`${name}'s ${gc.name} result was recorded`:`${name} started in ${gc.name}`}. Its winner is now ${plan.to.name}.`,[
      {id:'keep',label:`Keep ${plan.from.name} and the results as played`,primary:true},
      {id:'rebuild',label:`Put ${plan.to.name} in (only ${plan.from.name}'s matches, and ${KSMEngine.grandChampionFormat(gc)==='Round Robin'?'any tiebreaks':'later ones that depended on them'}, are deleted)`},
    ]);
  }
  const now=ksmGrandChampionNow(gc),changed=gc.sources.filter((s,i)=>{
    const drawn=KSMEngine.drawnEntrants(ksmGrandChampionStructure(gc.id))||[],e=now.entrants[i];
    return !e||!drawn.some(d=>d.name===e.name&&d.dojo===e.dojo);
  }).map(ksmSourceName);
  const message=`${changed.join(', ')||'A source division'} changed after ${gc.name} started.`
    +(plan.ready?` The players are now ${ksmEntrantsText(now.entrants)}.`:` ${now.waiting.map(ksmSourceName).join(', ')||'A division'} is no longer decided.`);
  ksmShowGrandChampionQuestion({kind:'ask',id:gc.id,signature:plan.signature},`${gc.name}: source changed`,message,[
    {id:'keep',label:'Keep the match as played',primary:true},
    {id:'rebuild',label:plan.ready?`Draw again: ${ksmEntrantsText(now.entrants)} (its results are deleted)`:'Remove the match until the divisions are decided (its results are deleted)'},
  ]);
}
// Setup's "Withdraw…": first who, then how.
function ksmGrandChampionWithdrawChoices(gc?){
  const now=ksmGrandChampionNow(gc),arr=selectAllMatches(getState())?.[gc.id]||[],comps=ksmGrandChampionPlaceRows(gc.id);
  return gc.sources.map((s,i)=>({source:s,entrant:now.entrants[i]})).filter(({entrant})=>{
    // A runner-up already standing in who cannot play either loses at the court (its Fusen-sho).
    if(!entrant||entrant.via!=='winner')return false;
    // On a draw with places: only who has their place (not a second win, nor a winner the director has not put in).
    if(comps&&!comps.some(c=>c?.winnerOf===entrant.source&&c.name===entrant.name))return false;
    // Not once one of their bouts has been played or scored.
    return !arr.some(m=>m&&(m.white===entrant.name||m.red===entrant.name)&&KSMEngine.grandChampionStarted([m]));
  });
}
export function ksmOpenGrandChampionWithdraw(id?){
  const gc=ksmGrandChampion(id);if(!gc||isReadOnlySession())return;
  const now=ksmGrandChampionNow(gc);
  const duplicate=now.unavailable[0]||now.duplicates[0];
  if(duplicate)return ksmOpenGrandChampionStandIn(id,duplicate);
  const choices=ksmGrandChampionWithdrawChoices(gc);
  if(!choices.length){showKsmToast('Nobody can withdraw now: every player\'s match has started or is not decided yet.',4000,true);return}
  ksmShowGrandChampionQuestion({kind:'withdraw',id},`${gc.name}: withdraw a player`,'Who withdraws?',
    choices.map(({source,entrant})=>({id:'source:'+source,label:`${entrant.name} (${entrant.via==='runner-up'?'runner-up':'winner'} of ${ksmSourceName(source)})`})));
}
function ksmOpenGrandChampionStandIn(id?,source?){
  const gc=ksmGrandChampion(id);if(!gc)return;
  const result=ksmGrandChampionSourceResult(source),now=ksmGrandChampionNow(gc),i=gc.sources.indexOf(source);
  // A stand-in whose runner-up is not there: the winner's place is chosen again (Fusen-sho).
  const entrant=now.entrants[i]||(now.unavailable.includes(source)&&result.winner?{...result.winner,source,via:'winner'}:null);
  if(!result.complete||!entrant)return;
  const duplicate=now.duplicates.includes(source);
  const choices=[];
  if(result.runnerUp&&entrant.via!=='runner-up')choices.push({id:'runner-up',label:`${result.runnerUp.name} plays instead (runner-up of ${ksmSourceName(source)})`,primary:true});
  if(!duplicate)choices.push({id:'fusen-sho',label:`Fusen-sho: ${entrant.name}'s ${KSMEngine.grandChampionFormat(gc)==='Round Robin'?'bouts are':'match is'} lost by default`});
  choices.push({id:'cancel',label:'Cancel'});
  const message=duplicate
    ?`${entrant.name} won ${ksmSourceName(source)} and an earlier division. Who plays for ${ksmSourceName(source)}?`
    :`${entrant.name} withdraws from ${gc.name}. This cannot be undone once the match is decided.`;
  ksmShowGrandChampionQuestion({kind:'stand-in',id,source,winner:result.winner.name},`${gc.name}: ${ksmSourceName(source)}`,message,choices);
}
export function ksmGrandChampionChoose(choice?){
  const q=ksmGrandChampionQuestion;ksmGrandChampionQuestion=null;ksmCloseCloudModal();
  const gc=q&&ksmGrandChampion(q.id);if(!gc||isReadOnlySession())return;
  if(q.kind==='withdraw'&&String(choice).startsWith('source:'))return ksmOpenGrandChampionStandIn(gc.id,String(choice).slice(7));
  if(q.kind==='stand-in'&&(choice==='runner-up'||choice==='fusen-sho')){
    ksmReplaceGrandChampion(gc,{standIns:{...(gc.standIns||{}),[q.source]:{winner:q.winner,kind:choice}}});
  }else if(q.kind==='ask'&&(choice==='keep'||choice==='rebuild')){
    ksmReplaceGrandChampion(gc,q.source!==undefined?{decisions:{...(gc.decisions||{}),[q.source]:{kind:choice==='keep'?'keep':'replace',signature:q.signature}}}
      :choice==='keep'?{keep:q.signature}:{rebuild:q.signature});
  }else return;
  ksmSyncGrandChampions('director decision');
  ksmGrandChampionChanged('Grand champion decision');
}
// Setup's "Decide…" for an open question.
export function ksmDecideGrandChampion(id?){
  const gc=ksmGrandChampion(id),plan=ksmGrandChampionAsks[id];
  if(gc&&plan)ksmAskGrandChampion(gc,plan,true);
}
// ---------------------------------------------------------- Setup's island (React)
function ksmGrandChampionRowData(gc?,i?,rows?){
  const error=ksmGrandChampionError(gc),now=ksmGrandChampionNow(gc),arr=selectAllMatches(getState())?.[gc.id]||[];
  // Who has started on their place plays, also while their division is reopened or corrected (#210).
  const placed=ksmGrandChampionPlaceRows(gc.id)?KSMEngine.startedPlaces(ksmGrandChampionStructure(gc.id)):{};
  const drawn=arr.length>0,complete=drawn&&divisionComplete(gc.id),placements=complete?resultPlacements(gc.id):[];
  return {
    id:gc.id,name:gc.name,sources:[...gc.sources],format:gc.format,court:KSMEngine.grandChampionCourt(gc),finalCourt:KSMEngine.grandChampionFinalCourt(gc),awardMode:gc.awardMode,
    move:{up:i>0,down:i<rows.length-1},
    error,
    waiting:now.waiting.filter(s=>!placed[s]).map(ksmSourceName),
    duplicates:now.duplicates.map(ksmSourceName),
    unavailable:now.unavailable.map(ksmSourceName),
    entrants:now.entrants.map((was,j)=>{const mine=placed[gc.sources[j]],e=mine&&was?.name!==mine.name?{...mine,via:'winner'}:was;return e?{name:e.name,via:e.via,source:ksmSourceName(gc.sources[j])}:null}),
    drawn,started:drawn&&KSMEngine.grandChampionStarted(arr),complete,
    champion:placements[0]?.name||null,
    decide:!!ksmGrandChampionAsks[gc.id],
    canWithdraw:!!selectGenerated(getState())&&!complete&&(now.duplicates.length>0||now.unavailable.length>0||ksmGrandChampionWithdrawChoices(gc).length>0),
  };
}
function ksmGrandChampionSetupData(){
  const rows=ksmGrandChampions();
  return {
    locked:rows.some(gc=>ksmGrandChampionFixed(gc.id)),readOnly:isReadOnlySession(),...(KSMEngine.activeCourts(getState().tournament.settings).length>2?{thirdCourt:KSMEngine.courtName(KSMEngine.CENTER_COURT,getState().tournament.settings)}:{}),
    divisions:ksmIndividualDivisions().map(d=>({key:String(d),name:String(d)})),
    rows:rows.map((gc,i)=>ksmGrandChampionRowData(gc,i,rows)),
  };
}
export function ksmRenderGrandChampionSetup(){
  if(typeof ksmPublishSetup==='function')ksmPublishSetup('ksm:setup-grand-champions','ksmGrandChampionSetupInput',ksmGrandChampionSetupData());
}
