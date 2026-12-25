// Generation, the no-show rebuilds, the court helpers and the Pools view entry (step 4a of #136; was app/js/08-engine-generation.js).
import {ksmClearHistory,ksmSetPoolViewDivision,ksmShowDivision,ksmShowMatch} from '../device-actions.ts';
import {ksmIndividualDivisions,ksmSetDivisionCourt} from '../setup/divisions-store.ts';
import {getState,holdNotifications} from '../../store/index.ts';
import {selectAllMatches,selectBrackets,selectByeWinners,selectChampionshipNodes,selectCompetitors,selectCourtState,selectCurrentByDivision,selectCurrentCourt,selectCurrentDivision,selectCurrentIndex,selectDivisionCourts,selectDivisionTypes,selectDivisions,selectExhibitions,selectGenerated,selectManagementRevision,selectMatchCourts,selectMatches,selectPoolViewDivision,selectPools,selectSingleElimComps,selectSingleElimNodes,selectTeamBracketNodes,selectTeamElimTeams,selectTeamPools,selectTeams} from '../selectors.ts';
import {renderAll} from '../court/court-context-and-pool-editing.ts';
import {ksmResolveCourts} from '../court/court-pointers-store.ts';
import {findNextForCourt,individualMatchReady,initCourtStates,isCourtScorekeeper,ksmKeepOpenMatch,ksmOpenMatches,ksmPointerMatch,isTeamMatch,renderDivisions,sortIndividualDivisionMatches,setCourtPointer,sortTeamMatches} from '../court/court-match-order.ts';
import {loadScoreFromMatch} from '../court/court-scoring-and-history.ts';
import {ksmPlaceFinals} from '../court/center-finals.ts';
import {ksmClearMatchCourts,ksmPutMatchCourts} from '../court/match-courts-store.ts';
import {ksmDeleteDivisionMatches,ksmSetAllMatches,ksmSetDivisionMatches,ksmUpdateMatches} from '../court/match-writes.ts';
import {renderScore} from '../court/scorekeeper-screen.ts';
import {renderContext,syncIndividualSingleElim} from '../court/split-court-templates.ts';
import {syncChampionshipTemplate} from './engine-championship.ts';
import {buildPoolMatches,eligibleTeams,poolCourtFor,teamBracketPlaces} from './engine-pools.ts';
import {buildIndividualSingleElimMatches} from './engine-single-elim.ts';
import {teamBracketNodesForCount} from './engine-team-bracket.ts';
import {syncTeamBracket} from './engine-team-matches.ts';
import {criticalAutoSave,scheduleAutoSave} from '../sync/cloud-session-and-autosave.ts';
import {regTab,renderProgress,show} from '../navigation.ts';
import {ksmRenderPools} from '../react-bridges/pools.ts';
import {ksmRegenerateDone} from '../react-bridges/shell.ts';
import {ksmGrandChampion,ksmGrandChampionCompetitors} from '../registration/grand-champion.ts';
import {closeManagementModal,divisionRegenerationStatus,structuralNoShowAllowed} from '../registration/registration.ts';
import {ksmTeamDivision,ksmTeamDivisions,ksmTeamSettings} from '../registration/team-divisions.ts';
import {requestTournamentGeneration,showValidationDialog,validateTournament} from '../registration/validation.ts';
import {renderResultsDashboard} from '../results/results-screen.ts';
import {isReadOnlySession} from '../session/staff-session-and-library.ts';
import {tournamentSettings} from '../sync/cloud-session-and-autosave.ts';
import {rememberLocalCourtDivision} from '../sync/sync-state-and-rebase.ts';
import {ksmMarkRegenerateSave} from '../sync/undo-regenerate.ts';
import {KSM_DRAW_KEYS,ksmDrawWith,ksmEditedPools,ksmNextManagementRevision,ksmSetDraw} from './structure-store.ts';
import * as KSMEngine from '../../engine/index.ts';
/**
 * One division drawn from the engine's plan (KSMEngine.generateDivision()): its matches (`allMatches`, through
 * app/modules/court/match-writes.js since #15 PR 13c-1) are
 * written first, then its pools, team pools, template, entrants, bracket nodes and queue position (`currentByDivision`)
 * (with the winners the bracket's first sync gave them, on the plan's own lists) in one tournament/… action (`how.type`,
 * default divisionGenerated), so no store notification shows the division half drawn; the steps that read the new draw
 * from the store (the championship template's seeds, the division court) follow. `how.fresh`: the division's old entries are removed in the same action (Regenerate Single
 * Division); `how.lists`: more of the slice set with it when the division was drawn (the regenerate's managementRevision).
 */
export function generateDivisionState(div:string,how:{type?:import('./structure-store.ts').DrawAction,fresh?:boolean,redraw?:boolean,pools?:readonly import('../../engine/pools.ts').BuiltPool<any>[],places?:{places:readonly any[],courts:Record<string,string>},lists?:import('../../store/index.ts').DrawLists}={}){return holdNotifications(()=>{
  // One notification for the division's bouts and its draw (#15 PR 13c-2: the bouts are their own dispatches before it).
  const settings=ksmTeamSettings(div);
  const plan=KSMEngine.generateDivision({division:div,finalCourt:ksmGrandChampion(div)?.finalCourt,teamDivisionId:ksmTeamDivision(div)?.id,competitors:ksmGrandChampion(div)?ksmGrandChampionCompetitors(div):selectCompetitors(getState()),teams:selectTeams(getState()),exhibitions:selectExhibitions(getState()),divisionType:ksmGrandChampion(div)?KSMEngine.grandChampionFormat(ksmGrandChampion(div)):selectDivisionTypes(getState())[div],courtMode:selectDivisionCourts(getState())[div],settings,bracketNodesForCount:teamBracketNodesForCount,keepOrder:!!ksmGrandChampion(div),keepPools:how.pools,keepPlaces:how.places,
    // A team division's regenerate keeps the drawn places (#216): deleting or adding a team cannot shift the others; `redraw` starts from registration order.
    keepTeams:!how.redraw?selectTeamElimTeams(getState())?.[div]:undefined});
  if(!plan)return false;
  // A new draw: the old one's moved matches (#13) are forgotten, before the bracket syncs below read them. A grand champion's
  // draw only follows its sources: its places are the same, so its moves stay until its row changes (or it is regenerated).
  const keepMoves=!!ksmGrandChampion(div)&&how.type!=='divisionRegenerated';
  if(!keepMoves)ksmClearMatchCourts(div);
  // The division's queue position (currentByDivision, #15 PR 13a) starts at 0 with its draw, in the same action.
  const draw=(entries:Record<string,unknown>,drawn=true)=>ksmSetDraw(how.type||'divisionGenerated',{...ksmDrawWith(div,{...entries,currentByDivision:0},how.fresh?[...KSM_DRAW_KEYS,'currentByDivision']:[]),...(drawn?how.lists:{})});
  if(plan.kind==='team'){
    const m=(plan.matches as Match[]),draft:any={teamBracketNodes:plan.teamBracketNodes||undefined};
    // A bracket's sync puts the list in place (sorted, with its first bouts); a round robin's list is put as it is.
    if(plan.teamBracketNodes)syncTeamBracket(div,m,plan.teamElimTeams as any,draft);else ksmSetDivisionMatches(div,m);
    // A team round robin's pools are its team pools (one list; KSMEngine.generateDivision()).
    draw({teamElimTeams:plan.teamElimTeams,...(draft.teamBracketNodes?{teamBracketNodes:draft.teamBracketNodes}:{}),pools:plan.pools,teamPools:plan.teamPools});
    // The legacy team division's court is the Setup's team court too (#15 PR 8b).
    ksmSetDivisionCourt(div,plan.divisionCourt);ksmPlaceFinals(div);return true;// the legacy team division's is the Setup's team court (ksmSetTeamCourt())
  }
  if(plan.kind==='exhibition'){
    ksmSetDivisionMatches(div,(plan.matches as Match[]));draw({pools:plan.pools},plan.generated);ksmSetDivisionCourt(div,plan.divisionCourt);return plan.generated;
  }
  if(plan.kind==='singleElim'){
    const arr=(plan.matches as Match[]),draft:any={singleElimNodes:plan.singleElimNodes};// The sync puts the list in place (a new bracket has nothing to dedupe: the list is `arr` sorted, as the old
    // assignment after the sync put it again).
    syncIndividualSingleElim(div,arr,plan.singleElimComps as any,draft);
    draw({singleElimNodes:draft.singleElimNodes,pools:[],singleElimComps:plan.singleElimComps});
  }else{
    ksmSetDivisionMatches(div,(plan.matches as Match[]));
    draw({...(plan.championshipNodes?{championshipNodes:plan.championshipNodes}:{}),pools:plan.pools,brackets:plan.brackets});
    syncChampionshipTemplate(div);// reads the pools' seeds and the template from the store
  }
  ksmPlaceFinals(div);
  if(keepMoves)ksmUpdateMatches(div,KSMEngine.applyMatchCourts(selectMatchCourts(getState()),div,selectAllMatches(getState())?.[div]));
  return true;
})}
export function generatePools(options:any={}){
  if(!options.validated){requestTournamentGeneration();return}
  const regenerating=Boolean(selectGenerated(getState()));
  // Every bout and every draw emptied, one notification (#15 PR 13c-2: the bouts are their own dispatch).
  holdNotifications(()=>{ksmSetAllMatches({});ksmClearMatchCourts();
    ksmSetDraw('drawReset',{currentByDivision:{},pools:{},teamPools:{},singleElimComps:{},brackets:{},byeWinners:{},teamBracketNodes:{},singleElimNodes:{},teamElimTeams:{},championshipNodes:{}})});let generated=0;
  ksmIndividualDivisions().forEach(div=>{if(generateDivisionState(div))generated++});
  if(tournamentSettings().teamEnabled!=='Disabled')ksmTeamDivisions().forEach(d=>{if(generateDivisionState(d.id))generated++});
  if(generateDivisionState('Exhibition Matches'))generated++;
  if(!generated){alert('No registered or checked-in competitors, teams, or exhibitions found. No-show entries are excluded.');return}
  initCourtStates();let chosen=selectCourtState(getState())[selectCurrentCourt(getState())||'A']?.division||Object.keys(selectAllMatches(getState()))[0];setActiveDivision(chosen,true,[]);ksmSetDraw('tournamentGenerated',{generated:true,managementRevision:ksmNextManagementRevision()});if((window as any).generateBtn)(window as any).generateBtn.textContent='Regenerate Tournament';
  // #129 part 3: a full regenerate marks its save, so the server keeps the copy it replaces (Undo regenerate).
  if(regenerating)ksmMarkRegenerateSave();
  renderAll();show('registration');regTab('pools');scheduleAutoSave();
}
/**
 * #213, #200: regenerating one division, or a No Show in it, puts back only the court that was on it (to the first match the new draw has for it: not on to another division);
 * the other court, and a court that had been moved on to another division, keep their division and match. (initCourtStates() put both courts
 * back on the first division with a match to play: a court on its later division jumped back, on the other court's account.)
 */
function initCourtStatesForDivision(div?,open?:Record<string,Match|undefined>){
  const state=selectCourtState(getState());
  // `open`: the courts' matches before a No Show made the bouts again: the court stays on its open one (#302).
  ksmResolveCourts(KSMEngine.activeCourts(getState().tournament.settings),c=>{const cur=state?.[c];if(cur&&cur.division&&cur.division!==div)return {...cur};const next=findNextForCourt(c,cur?.division===div?div:null,0);return open?ksmKeepOpenMatch(c,next,open[c]):next});
  // Drawn again (Regenerate, Edit Bracket): this screen too starts at the first match; its old index would be any match (#302).
  if(!open&&selectCurrentDivision(getState())===div){ksmShowMatch(nextIndexForCourt(div,selectCurrentCourt(getState())||'A'));loadScoreFromMatch(selectMatches(getState())[selectCurrentIndex(getState())])}
}
// #213: when people were added or removed since the draw, the Regenerate dialog shows what would change and the choices
// (planDrawUpdate(), or planBracketUpdate() for an individual single-elimination bracket); the plan's pools or places wait
// here until the director picks one. Team divisions and championship formats are drawn again.
type PendingOption={id:string,label:string,changes:string[],recommended?:boolean,warning?:string,pools?:any,places?:any[]|null,courts?:Record<string,string>|null};
let pendingDrawUpdate:{division:string,options:PendingOption[]}|null=null;
/** A bracket's matches, each on the court it was drawn on: a match moved to the other court (#13) counts with its drawn one. */
function drawnBracketMatches(div:string):Match[]{
  const nodes=selectSingleElimNodes(getState())?.[div]||[],mode=selectDivisionCourts(getState())[div],moves=selectMatchCourts(getState());
  return (selectAllMatches(getState())[div]||[]).map(m=>{const node=KSMEngine.movedCourt(moves,div,KSMEngine.matchCourtKey(m))&&nodes.find(n=>n.id===m.elimNodeId);return node?{...m,court:KSMEngine.singleElimCourtFor(mode,node as any) as Court}:m});
}
// An individual single-elimination bracket (#213): the same preview from planBracketUpdate() over the stored places.
function planUpdateFor(div:string){
  const type=selectDivisionTypes(getState())[div]||'Round Robin';
  const eligible=KSMEngine.eligibleIndividuals(selectCompetitors(getState()),div);
  if(type==='Single Elimination'){
    const places=selectSingleElimComps(getState())?.[div],nodes=selectSingleElimNodes(getState())?.[div];if(!places?.length||!nodes?.length)return null;
    // "Keep the bracket" keeps each bout's court; a moved bout (#13) counts with its drawn one: a regenerate forgets the moves.
    const mode=selectDivisionCourts(getState())[div],matches=drawnBracketMatches(div);
    return KSMEngine.planBracketUpdate({places:places as any,nodes:nodes as any,matches,courtMode:mode},eligible as any) as {changed:boolean,added:string[],removed:string[],options:PendingOption[]};
  }
  if(type!=='Round Robin')return null;
  const pools=selectPools(getState())[div];if(!pools?.length)return null;
  return KSMEngine.planDrawUpdate(pools as any,eligible) as {changed:boolean,added:string[],removed:string[],options:PendingOption[]};
}
export function prepareDrawUpdate(div:string){
  if(ksmTeamDivision(div)&&!ksmGrandChampion(div))return prepareTeamDrawUpdate(div);
  if(ksmTeamDivision(div)||ksmGrandChampion(div)||div===KSMEngine.EXHIBITION_DIVISION||div===KSMEngine.TEAM_DIVISION)return null;
  pendingDrawUpdate=null;
  const plan=planUpdateFor(div);if(!plan)return null;
  if(!plan.changed||plan.options.length<2)return null;// nothing changed, or only Draw again to offer: the plain confirm (and the generation check)
  pendingDrawUpdate={division:div,options:plan.options};
  return {added:plan.added,removed:plan.removed,options:plan.options.map(o=>({id:o.id,label:o.label,changes:o.changes,recommended:!!o.recommended,warning:o.warning||''}))};
}
export function applyDrawUpdate(div:string,id:string){
  if(ksmTeamDivision(div))return applyTeamDrawUpdate(div,id);
  const o=pendingDrawUpdate?.division===div?pendingDrawUpdate.options.find(x=>x.id===id):null;pendingDrawUpdate=null;
  // The plan was made when the dialog opened: plan again now and apply only if it is the same (people may have changed meanwhile).
  const now=o&&prepareDrawUpdate(div),again=now&&pendingDrawUpdate!.options.find(x=>x.id===id);pendingDrawUpdate=null;
  const shape=(x:any)=>JSON.stringify([x?.pools?.map((p:any)=>p.players.map((q:any)=>[q.name,q.dojo,q.seed])),x?.places?.map((q:any)=>q&&[q.name,q.dojo,q.seed]),x?.courts]);
  if(!o||!again||shape(o)!==shape(again)){closeManagementModal('regenerateModal');alert('People changed since this preview was made. Open Regenerate again to see the current changes.');return}
  // Apply the plan just made (its rows are the current registration rows), not the one from when the dialog opened.
  regenerateSingleDivision(div,again.pools||undefined,again.places?{places:again.places,courts:again.courts||{}}:undefined);
}
// A team division's Regenerate (#216): the teams keep their drawn places, so a team deleted or added in Registration moves nobody
// (a bracket's places, a round robin's pair ids). The preview lists who is added and who is removed; Draw again starts from
// registration order. Nothing was drawn, or nobody changed: the plain confirm (it keeps the places too).
let pendingTeamUpdate:{division:string,sig:string}|null=null;
function teamUpdatePlan(div:string){
  const stored=selectTeamElimTeams(getState())?.[div];if(!stored?.some(Boolean))return null;
  const bracket=(selectTeamBracketNodes(getState())?.[div]||[]).length>0||!(selectTeamPools(getState())?.[div]?.length);
  const kept=KSMEngine.keepTeamPlaces(stored as any,eligibleTeams(div),bracket);
  return kept.added.length||kept.removed.length?{kept,bracket}:null;
}
export function prepareTeamDrawUpdate(div:string){
  pendingTeamUpdate=null;const plan=teamUpdatePlan(div);if(!plan)return null;
  const {kept,bracket}=plan,names=(xs:string[])=>xs.join(', ');
  const changes:string[]=[];
  if(kept.removed.length)changes.push(bracket?`${names(kept.removed)}: the place is released (a bye, unless a new team takes it); nobody else moves.`:`${names(kept.removed)}: their unplayed bouts are removed; every other pairing keeps its number.`);
  kept.added.forEach(n=>{
    const at=kept.places.findIndex(t=>t&&t.team===n);
    changes.push(bracket?`${n} ${at<stored(div).length?'takes the empty place':'is added as place'} ${at+1}; every other team keeps its place number${at<stored(div).length?'':' (the bracket may change shape)'}.`:`${n} is added with new bouts; the other bouts are not changed.`);
  });
  pendingTeamUpdate={division:div,sig:JSON.stringify(kept.places.map(t=>t&&t.team))};
  return {added:kept.added,removed:kept.removed,options:[
    {id:'keep',label:'Update (recommended)',changes,recommended:true,warning:''},
    {id:'redraw',label:'Draw again',changes:['Every team is placed again from the registration order.'],recommended:false,warning:'Places and pairings may change for every team.'},
  ]};
}
function stored(div:string){return (selectTeamElimTeams(getState())?.[div]||[]) as (Team|null)[]}
export function applyTeamDrawUpdate(div:string,id:string){
  const was=pendingTeamUpdate;pendingTeamUpdate=null;
  if(!was||was.division!==div||(id!=='keep'&&id!=='redraw')){closeManagementModal('regenerateModal');return}
  // The plan was made when the dialog opened: apply only if it is still the same (teams may have changed meanwhile).
  const plan=teamUpdatePlan(div);
  if(id==='keep'&&(!plan||JSON.stringify(plan.kept.places.map(t=>t&&t.team))!==was.sig)){closeManagementModal('regenerateModal');alert('Teams changed since this preview was made. Open Regenerate again to see the current changes.');return}
  regenerateSingleDivision(div,undefined,undefined,id==='redraw');
}
export function regenerateSingleDivision(div?,keepPools?:readonly import('../../engine/pools.ts').BuiltPool<any>[],keepPlaces?:{places:readonly any[],courts:Record<string,string>},redraw?:boolean){
  if(!['ready','new'].includes(divisionRegenerationStatus(div))){alert('This division cannot be regenerated after matches have started.');return}
  let validation=validateTournament({division:div,keepsDraw:!!(keepPools||keepPlaces)});if(!validation.valid){closeManagementModal('regenerateModal');showValidationDialog(validation,()=>{});return}
  let snapshot=JSON.parse(JSON.stringify({pools:selectPools(getState())[div],teamPools:selectTeamPools(getState())[div],allMatches:selectAllMatches(getState())[div],teamBracketNodes:selectTeamBracketNodes(getState())[div],singleElimNodes:selectSingleElimNodes(getState())[div],singleElimComps:selectSingleElimComps(getState())?.[div],teamElimTeams:selectTeamElimTeams(getState())?.[div],brackets:selectBrackets(getState())[div],championshipNodes:selectChampionshipNodes(getState())?.[div],byeWinners:selectByeWinners(getState())?.[div],currentByDivision:selectCurrentByDivision(getState())[div]}));
  // The managementRevision bump goes with the new draw (one tournament/divisionRegenerated); a failure before the
  // court pointers were re-resolved puts the old revision back with the old draw, as the bump came after them.
  const revision=selectManagementRevision(getState()),moves=selectMatchCourts(getState());let bumped=false;
  // The old bouts' delete, the new draw (or the old one put back) notify once (#15 PR 13c-2); a failure's alert comes after
  // that notification, so the restored draw is announced before the alert waits for the director (#207 review L3).
  let failed:any=null;
  holdNotifications(()=>{try{
    // The bracket nodes and `teamElimTeams` go with the rest of the draw: removed and drawn again in the one action.
    ksmDeleteDivisionMatches(div);
    if(!generateDivisionState(div,{type:'divisionRegenerated',fresh:true,redraw,pools:keepPools,places:keepPlaces,lists:{managementRevision:ksmNextManagementRevision()}}))throw new Error('No eligible entrants remain in this division.');
    initCourtStatesForDivision(div);
    bumped=true;renderAll();scheduleAutoSave();ksmRegenerateDone(div);
  }catch(err){
    ksmSetDivisionMatches(div,snapshot.allMatches);ksmPutMatchCourts(moves);
    ksmSetDraw('divisionCleared',{...ksmDrawWith(div,{currentByDivision:snapshot.currentByDivision,teamBracketNodes:snapshot.teamBracketNodes,singleElimNodes:snapshot.singleElimNodes,teamElimTeams:snapshot.teamElimTeams,championshipNodes:snapshot.championshipNodes,pools:snapshot.pools,teamPools:snapshot.teamPools,singleElimComps:snapshot.singleElimComps,brackets:snapshot.brackets,byeWinners:snapshot.byeWinners},[...KSM_DRAW_KEYS,'currentByDivision']),...(bumped?{}:{managementRevision:revision})});
    failed=err;
  }});
  if(failed)alert('Unable to regenerate '+div+': '+failed.message);
}
/**
 * Edit Bracket's Save (#118): the division's bracket drawn again on `places` (the same players, some swapped), as "Keep the
 * bracket" does: every match keeps its drawn court. Nothing is written, and false returned, once a match has started.
 */
export function applyBracketPlaces(div:string,places:readonly any[]):boolean{
  const matches=drawnBracketMatches(div);
  if(ksmGrandChampion(div)||!KSMEngine.bracketEditable(matches))return false;
  // One court: the bracket's sync puts every match on it. Split: each match's own.
  const courts=selectDivisionCourts(getState())[div]==='split'?Object.fromEntries(matches.flatMap(m=>m.elimNodeId&&m.court?[[m.elimNodeId,m.court]]:[])):{};
  return holdNotifications(()=>{
    if(!generateDivisionState(div,{type:'divisionRegenerated',fresh:true,places:{places,courts},lists:{managementRevision:ksmNextManagementRevision()}}))return false;
    initCourtStatesForDivision(div);return true;
  });
}
// A No Show: the division's bouts and its draw notify once (#15 PR 13c-2).
export function applyIndividualNoShow(div?,name?){return holdNotifications(()=>{
  if(!structuralNoShowAllowed(div))return false;
  const open=Object.fromEntries(KSMEngine.COURTS.map(c=>[c,ksmPointerMatch(c)]));
  let fmt=selectDivisionTypes(getState())[div]||'Round Robin';
  if(fmt==='Single Elimination'){
    const comps=selectSingleElimComps(getState())?.[div]||[];const idx=comps.findIndex(c=>c&&c.name===name);if(idx<0)return false;
    // The entrant's place is empty (null): a new list, the bracket built again from it.
    const next=comps.map((c,i)=>i===idx?null:c),draft:any={};
    ksmSetDivisionMatches(div,buildIndividualSingleElimMatches(div,next,draft));
    ksmSetDraw('drawEntriesUpdated',{...ksmDrawWith(div,{singleElimNodes:draft.singleElimNodes,singleElimComps:next}),managementRevision:ksmNextManagementRevision()});
  }else{
    const pool=(selectPools(getState())[div]||[]).find(p=>p.players.some(x=>x.name===name));if(!pool)return false;
    // #24 (product owner): the pool's bouts are rebuilt in the standard order for its new size
    // (4 -> 3: A-B, C-B, C-A, nobody changes tasuki between consecutive bouts), the remaining
    // players keep their slots; other pools and the championship template are unchanged
    // (KSMEngine.poolNoShowPlan). Refused when a bout of the pool was played.
    const plan=KSMEngine.poolNoShowPlan(div,selectPools(getState())[div]||[],selectAllMatches(getState())[div]||[],name);if(!plan)return false;
    // The rebuilt bouts take the pool's first bout's court: with a moved bout (#13) in the division, each gets its own again.
    const moves=selectMatchCourts(getState());
    ksmSetDivisionMatches(div,!Object.hasOwn(moves||{},div)?(plan.matches as Match[]):(plan.matches as Match[]).map(m=>m.championship||m.pool!==pool.label?m:{...m,court:KSMEngine.movedCourt(moves,div,KSMEngine.matchCourtKey(m))||poolCourtFor(div,pool.label)}));
    ksmSetDraw('drawEntriesUpdated',{...ksmEditedPools(div,p=>p===pool?{...p,players:plan.players,size:plan.players.length}:p),managementRevision:ksmNextManagementRevision()});
    syncChampionshipTemplate(div);
  }
  initCourtStatesForDivision(div,open);return true;
})}
export function applyWholeTeamNoShow(div?,teamName?){return holdNotifications(()=>{
  if(!structuralNoShowAllowed(div))return false;
  const open=Object.fromEntries(KSMEngine.COURTS.map(c=>[c,ksmPointerMatch(c)]));
  let nodes=selectTeamBracketNodes(getState())?.[div]||[];
  if(nodes.length){
    let teams=selectTeamElimTeams(getState())?.[div]?.length?teamBracketPlaces(div):[];let idx=teams.findIndex(t=>t&&t.team===teamName);if(idx<0)return false;
    // The team's place is empty (null) and the bracket starts again: new lists and nodes, in one action with the bump.
    const nextTeams=teams.map((t,i)=>i===idx?null:t),draft={teamBracketNodes:nodes.map(n=>({...n,winner:null}))};
    ksmSetDivisionMatches(div,[]);syncTeamBracket(div,selectAllMatches(getState())[div],nextTeams,draft);
    ksmSetDraw('drawEntriesUpdated',{...ksmDrawWith(div,{teamElimTeams:nextTeams,teamBracketNodes:draft.teamBracketNodes}),managementRevision:ksmNextManagementRevision()});
  }
  else{
    ksmSetDivisionMatches(div,(selectAllMatches(getState())[div]||[]).filter(m=>m.teamWhite!==teamName&&m.teamRed!==teamName));
    // The first pool without the team (a team round robin's pools are its team pools: both, ksmEditedPools()).
    const first=selectPools(getState())?.[div]?.[0];
    ksmSetDraw('drawEntriesUpdated',{...(first?ksmEditedPools(div,p=>p===first?{...p,players:p.players.filter(x=>x.name!==teamName)}:p):{}),managementRevision:ksmNextManagementRevision()});
  }
  initCourtStatesForDivision(div,open);return true;
})}
export function matchBelongsToCourt(m?,c?){if(!m)return false;if(m.court)return m.court===c;let mode=selectDivisionCourts(getState())[m.division]||'A';return mode==='split'?c==='A':mode===c}
export function eliminationFinalDone(div?){let arr=selectAllMatches(getState())[div]||[];return arr.some(m=>m&&m.singleElim&&m.position==='Final'&&m.done)}
function nextIndexForCourt(div?,c?,start=0){let arr=selectAllMatches(getState())[div]||[];if(eliminationFinalDone(div))return arr.length;if(arr.some(isTeamMatch)){arr=sortTeamMatches(div);start=0;}else{arr=sortIndividualDivisionMatches(div,arr);start=0;}let idx=arr.findIndex((m,i)=>i>=start && individualMatchReady(m) && matchBelongsToCourt(m,c));return idx<0?arr.length:idx}
/** `open`: the court's open match, kept when it is in `div` (ksmKeepOpenMatch()); none after a new draw, which starts at its first match. */
export function setActiveDivision(div?,keepScore=false,open?:(Match|undefined)[]){
  if(selectCurrentCourt(getState()))rememberLocalCourtDivision(selectCurrentCourt(getState()),div);
  const court=selectCurrentCourt(getState())||'A';open??=ksmOpenMatches(court);
  ksmShowDivision(div); // state.matches is now allMatches[div] (derived, #15 PR 7)
  let idx=nextIndexForCourt(div,court,selectCurrentByDivision(getState())[div]||0);
  idx=ksmKeepOpenMatch(court,{division:div,index:idx},...open).index;
  ksmShowMatch(idx);
  // The court's shared pointer moves only on the court's own scorekeeper (isCourtScorekeeper(), docs/STORE.md 1.2):
  // a spectator or TV picking a division changes only what this device shows.
  if(selectCurrentCourt(getState())&&isCourtScorekeeper(selectCurrentCourt(getState())))setCourtPointer(selectCurrentCourt(getState()),{division:div,index:idx},'divisionSelected',idx);
  // Show the points the landed match already has (an empty pad for a fresh or finished match), so the
  // next tapped point is added to them instead of overwriting them via syncActiveScoreToMatch().
  // state.history is only this pad's local tap list (court Undo/Redo is separate), so a switch starts it empty.
  loadScoreFromMatch(selectMatches(getState())[selectCurrentIndex(getState())]);
  if(!keepScore)ksmClearHistory();
  renderDivisions();renderScore();renderPools();renderProgress();renderContext();
}
export function selectScorekeeperDivision(div?){
  // A court's active division is operational shared state: the local scorekeeper
  // owns the selection, while spectator/TV clients must follow it. Publish the
  // change immediately so a TV window does not wait for the next scored point.
  setActiveDivision(div);
  if(!isReadOnlySession())criticalAutoSave(`Court ${selectCurrentCourt(getState())||'A'} division changed: ${div}`);
}
function makeMatches(div?){ksmSetDivisionMatches(div,buildPoolMatches(div,selectPools(getState())[div]||[]));setActiveDivision(div)}
export function renderPools(){
  // The Pools view is React (app/react/pools/, 41-react-pools.js): #poolOutput's contents are
  // published to it instead of written (M.13).
  let div=poolDiv?.value||selectPoolViewDivision(getState())||selectCurrentDivision(getState());ksmSetPoolViewDivision(div);
  poolOutput.className='pools-layout';
  ksmRenderPools(div);
  renderResultsDashboard();
}
