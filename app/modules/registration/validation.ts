import {getState} from '../../store/index.ts';
import {selectAllMatches,selectCompetitors,selectDivisionCourts,selectDivisionTypes,selectDivisions,selectExhibitions,selectGenerated} from '../selectors.ts';
import {ksmIndividualDivisions} from '../setup/divisions-store.ts';
import {generatePools} from '../engine/engine-generation.ts';
import {eligibleIndividuals,eligibleTeams,isTeamDivision} from '../engine/engine-pools.ts';
import {ksmRenderTournamentStatus} from '../react-bridges/registration.ts';
import {ksmShowValidationDialog} from '../react-bridges/shell.ts';
import {ksmGrandChampionError,ksmGrandChampions} from './grand-champion.ts';
import {ksmDivisionName,ksmTeamDivisions} from './team-divisions.ts';
import {manualSaveTournament} from '../sync/cloud-realtime-save-and-load.ts';
import {ksmSetting,tournamentSettings} from '../sync/cloud-session-and-autosave.ts';
import {ksmUndoRegenerateOffered} from '../sync/undo-regenerate.ts';
import * as KSMEngine from '../../engine/index.ts';
function validationIssue(severity?,code?,divisionId?,message?,suggestedAction=''){return KSMEngine.validationIssue(severity,code,divisionId,message,suggestedAction);// moved to app/engine/registration.ts
  }
// `keepsDraw`: the division keeps the pools or bracket it has (Regenerate's update), so the Draw column is not used.
export function validateTournament(options:{division?:string,keepsDraw?:boolean}={}){
  let issues=[],target=options.division||null;
  let divisions=target?(isTeamDivision(target)?[]:[target]):ksmIndividualDivisions().filter(d=>eligibleIndividuals(d).length||selectCompetitors(getState()).some(c=>c.division===d));
  let seenNames=new Map();
  selectCompetitors(getState()).forEach((c,i)=>{
    if(target&&c.division!==target)return;
    if((c.name||c.dojo||c.seed)&&!String(c.name||'').trim())issues.push(validationIssue('error','MISSING_NAME',c.division,'Registration row '+(i+1)+' is missing a competitor name.','Enter a name or remove the row.'));
    if(c.name&&!selectDivisions(getState()).includes(c.division))issues.push(validationIssue('error','INVALID_DIVISION',c.division,`${c.name} references an unavailable division.`,`Choose an enabled division.`));
    if(c.name){let key=(c.division+'|'+c.name).toLowerCase();if(seenNames.has(key))issues.push(validationIssue('error','DUPLICATE_ENTRY',c.division,`${c.name} appears more than once in ${c.division}.`,'Remove the duplicate registration.'));else seenNames.set(key,true)}
  });
  divisions.forEach(div=>{
    let comps=eligibleIndividuals(div),n=comps.length,fmt=selectDivisionTypes(getState())[div]||'Round Robin',court=selectDivisionCourts(getState())[div]||'A';
    if(!KSMEngine.activeCourts(getState().tournament.settings).some(c=>c===court)&&court!=='split')issues.push(validationIssue('error','INVALID_COURT',div,`${div} has an invalid court assignment.`,'Choose a court or Split Between Courts.'));
    if(court==='split'&&n<4)issues.push(validationIssue('error','SPLIT_MINIMUM',div,`${div} has ${n} competitors. Split Between Courts requires at least 4.`,'Add competitors or choose one court.'));
    if(fmt==='Single Elimination'&&(n<2||n>32))issues.push(validationIssue('error','ELIM_COUNT',div,`${div} single elimination supports 2–32 competitors; found ${n}.`,'Adjust registration or format.'));
    if(fmt!=='Single Elimination'&&(n<2||n>32))issues.push(validationIssue('error','POOL_COUNT',div,`${div} pool play supports 2–32 competitors in the current engine; found ${n}.`,'Adjust registration or format.'));
    let seeds=comps.map(c=>String(c.seed||'').trim()).filter(Boolean);let nums=seeds.map(Number);
    if(nums.some(x=>!Number.isInteger(x)||x<1))issues.push(validationIssue('error','INVALID_SEED',div,`${div} contains an invalid seed.`,'Use positive whole numbers.'));
    if(new Set(seeds).size!==seeds.length)issues.push(validationIssue('error','DUPLICATE_SEED',div,`${div} contains duplicate seed numbers.`,'Use each seed once.'));
    // #118: the places given on a paper draw (the Draw column). What does not fit stops Generate; nothing is guessed.
    const paper=options.keepsDraw?null:KSMEngine.planDrawPositions(selectCompetitors(getState()).filter(c=>c.division===div),fmt,k=>(KSMEngine.teamBracketNodesForCount(k)||[]) as any);
    paper?.problems.forEach(p=>issues.push(validationIssue('error','INVALID_DRAW',div,`${div}: ${p}`,'Correct the Draw in Registration, or import the corrected file again.')));
    paper?.warnings.forEach(w=>issues.push(validationIssue('warning','DRAW_NOTICE',div,`${div}: ${w}`,'Change the Draw in Registration if this is not intended.')));
  });
  if((ksmSetting('teamEnabled')||'Enabled')==='Enabled')ksmTeamDivisions().filter(d=>!target||d.id===target).forEach(d=>{
    const teams=eligibleTeams(d.id);
    if(teams.length===1)issues.push(validationIssue('error','TEAM_COUNT',d.id,d.name+': at least two teams are required.','Add another team or disable the team tournament.'));
    if(d.teamTournamentFormat==='Single Elimination'&&teams.length>32)issues.push(validationIssue('error','TEAM_TEMPLATE',d.id,d.name+': single elimination supports no more than 32 teams.','Reduce the number of teams.'));
  });
  
  // #86: a grand champion row that cannot be drawn as set up stops Generate, like a division's error.
  if(!target)ksmGrandChampions().forEach(gc=>{const error=ksmGrandChampionError(gc);if(error)issues.push(validationIssue('error','GRAND_CHAMPION',gc.id,`${gc.name||'Grand Champion'}: ${error}`,'Fix the grand champion row in Setup, or remove it.'))});
  
  // Owner decision 2 (#29): nothing to generate (no individual, team or exhibition entry that is
  // not a No Show) is an error of the check itself, so Generate cannot proceed (it alerted after).
  if(!target){
    const st=tournamentSettings(),teamsOn=(st.teamEnabled||'Enabled')==='Enabled',exOn=st.exhibitionEnabled==='Enabled';
    const any=selectDivisions(getState()).some(d=>eligibleIndividuals(d).length)||(teamsOn&&ksmTeamDivisions().some(d=>eligibleTeams(d.id).length))||(exOn&&(selectExhibitions(getState())||[]).some(e=>e&&e.status!=='NoShow'&&e.white&&e.red));
    if(!any)issues.push(validationIssue('error','NO_ENTRIES',null,'No competitors registered.','Register competitors or teams first (No Show entries are excluded).'));
  }
  return {valid:!issues.some(x=>x.severity==='error'),issues};
}
export function renderTournamentStatus(){
  let el=window.tournamentStatusCard;if(!el)return;let v=validateTournament();let competitors=selectCompetitors(getState()).filter(c=>c.name&&c.status!=='NoShow').length;let divs=selectDivisions(getState()).filter(d=>eligibleIndividuals(d).length).length+((ksmSetting('teamEnabled')||'Enabled')==='Enabled'?ksmTeamDivisions().filter(d=>eligibleTeams(d.id).length).length:0);
  el.className='tournament-status-card '+(v.valid?'ready':'attention');
  ksmRenderTournamentStatus(v.valid,competitors,divs,v.issues.filter(x=>x.severity==='error').length);
}
export function showValidationDialog(result?,onConfirm?){
  ksmShowValidationDialog(result,onConfirm);
}
export function requestTournamentGeneration(){
  const result=validateTournament();
  showValidationDialog(result,()=>{
    const summary=KSMEngine.finishedMatchSummary(selectAllMatches(getState()));
    if(!selectGenerated(getState())||!summary.total){generatePools({validated:true});return}
    window.dispatchEvent(new CustomEvent('ksm:regenerate-warning',{detail:{
      total:summary.total,divisions:summary.divisions.map(ksmDivisionName),
      // #129 part 3: a cloud tournament this session can write keeps the pre-regenerate copy on the server.
      undo:ksmUndoRegenerateOffered(),
      confirm:async()=>{await manualSaveTournament({throwOnError:true});generatePools({validated:true})}
    }}));
  });
}
