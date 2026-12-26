import {getState} from '../../store/index.ts';
import {selectAllMatches,selectCompetitors,selectDivisions,selectExhibitions,selectGenerated,selectTeams} from '../selectors.ts';
import {DIVISION_PRESETS} from '../app-state.ts';
import {ksmShowDivision} from '../device-actions.ts';
import {renderAll} from '../court/court-context-and-pool-editing.ts';
import {renderDivisions} from '../court/court-match-order.ts';
import {applyIndividualNoShow,applyWholeTeamNoShow} from '../engine/engine-generation.ts';
import {eligibleIndividuals,eligibleTeams} from '../engine/engine-pools.ts';
import {ksmSetting,scheduleAutoSave} from '../sync/cloud-session-and-autosave.ts';
import {ksmConfirmNoShow,ksmRenderExhibitions,ksmRenderRegistration,ksmRenderTeams} from '../react-bridges/registration.ts';
import {ksmCloseShellDialog,ksmContinueRegenerateDivision,ksmOpenRegenerateDialog} from '../react-bridges/shell.ts';
import {ksmDefaultTeamDivisionId,ksmNewTeamIdentity,ksmNewTeamRows,ksmSetTeamCourt,ksmTeamDivision,ksmTeamSettings} from './team-divisions.ts';
import {renderTournamentStatus} from './validation.ts';
import {ksmIndividualDivisions,ksmOfferDivision,ksmReplaceDivisions} from '../setup/divisions-store.ts';
import {ksmNameCorrection} from './name-correction.ts';
import {ksmAddPeople,ksmCyclePersonStatus,ksmLoadPeople,ksmUpdatePerson} from './people-store.ts';
import * as KSMEngine from '../../engine/index.ts';
// #15 PR 10: the people are store data (app/modules/registration/people-store.js): each write below is one action.
export function addRow(n=1){ksmAddPeople('competitor',Array.from({length:Math.max(0,n)},()=>({name:'',dojo:'',division:ksmIndividualDivisions()[0]||'',seed:'',status:'Registered'})));if(window.regFilter)regFilter.value='';renderReg()}
// A new team's row is built as before (its team division may run the load-time migration first), then added.
const newTeamRow=(fields:Record<string,unknown>)=>({team:'',division:'Team Tournament',id:ksmNewTeamIdentity(),teamDivisionId:ksmDefaultTeamDivisionId(),type:ksmTeamSettings().teamFormat,...fields});
export function addTeamRow(n=1){ksmAddPeople('team',Array.from({length:Math.max(0,n)},()=>newTeamRow({senpo:'',jiho:'',chuken:'',fukusho:'',taisho:'',status:'Registered'})));if(window.teamFilter)teamFilter.value='';renderTeams()}
export function addAutoTeam(){let n=(selectTeams(getState())||[]).length+1;let team='Auto Team '+n;ksmAddPeople('team',[newTeamRow({team,senpo:team,jiho:team,chuken:team,fukusho:team,taisho:team,status:'Checked'})]);renderTeams()}
export function statusCycle(s?){return KSMEngine.statusCycle(s);// moved to app/engine/registration.ts
  }
export function divisionHasCompletedMatches(div?){return (selectAllMatches(getState())?.[div]||[]).some(m=>m&&m.done)}
export function closeManagementModal(id?){if(!ksmCloseShellDialog(id))document.getElementById(id)?.classList.add('hidden');}
export function structuralNoShowAllowed(div?){return !!selectGenerated(getState()) && !!(selectAllMatches(getState())?.[div]) && !divisionHasCompletedMatches(div)}
export function cycleCompetitorStatus(i?){
  let c=selectCompetitors(getState())[i];if(!c)return;let next=statusCycle(c.status);
  if(next==='NoShow'&&selectGenerated(getState())&&structuralNoShowAllowed(c.division)&&!ksmConfirmNoShow(c.name||'this player',c.division))return;
  ksmCyclePersonStatus('competitor',i);
  if(next==='NoShow'&&selectGenerated(getState())){
    if(structuralNoShowAllowed(c.division))applyIndividualNoShow(c.division,c.name);
    else if(selectAllMatches(getState())?.[c.division])alert('This division has already started. The bracket or pools were not changed; handle the absence with Fusen-sho.');
  }
  renderAll();scheduleAutoSave();
}
export function cycleTeamStatus(i?){
  let t=selectTeams(getState())[i];if(!t)return;let next=statusCycle(t.status);if(next==='NoShow'&&selectGenerated(getState())&&structuralNoShowAllowed(t.teamDivisionId||'Team Tournament')&&!ksmConfirmNoShow(t.team||'this team',t.teamDivisionId||'Team Tournament'))return;ksmCyclePersonStatus('team',i);
  if(next==='NoShow'&&selectGenerated(getState())){
    let div=t.teamDivisionId||'Team Tournament';
    if(structuralNoShowAllowed(div))applyWholeTeamNoShow(div,t.team);
    else if(selectAllMatches(getState())?.[div])alert('This team division has already started. The bracket was not changed; handle remaining absences through normal match procedures.');
  }
  renderAll();scheduleAutoSave();
}
export function divisionRegenerationStatus(div?){if(!selectAllMatches(getState())?.[div])return selectGenerated(getState())&&((ksmTeamDivision(div)?eligibleTeams(div):eligibleIndividuals(div))||[]).length?'new':'not-generated';return divisionHasCompletedMatches(div)?'started':'ready'}
export function openRegenerateDivisionDialog(){
  ksmOpenRegenerateDialog();
}
export function continueRegenerateDivision(){ksmContinueRegenerateDivision();}
export function renderReg(){ksmRenderRegistration();renderTournamentStatus();}
export function renderTeams(){ksmRenderTeams();renderTournamentStatus();}
export function addExhibitionRow(n=1){ksmAddPeople('exhibition',Array.from({length:Math.max(0,n)},()=>({white:'',red:'',division:'Exhibition Matches',status:'Registered'})));renderExhibitions()}
export function renderExhibitions(){ksmRenderExhibitions();renderTournamentStatus();}
// A row's division not offered any more (its select keeps it as an extra option) is offered again when chosen; the team
// event's and the exhibitions' names never are (KSMEngine.divisionAddError(), #15 PR 9). Only the running order: the
// format and court stay as they were (#15 PR 9 keeps this).
export function updateComp(i?,k?,v?){const follow=ksmNameCorrection(i,k,v);if(!follow){renderReg();return}ksmUpdatePerson('competitor',i,{[k]:follow.value});follow.after?.();if(k==='division'&&v&&!selectDivisions(getState()).includes(v)&&!KSMEngine.divisionAddError(v)){ksmOfferDivision(v);renderDivisions()}renderTournamentStatus()}
export function loadSamples(){if(selectCompetitors(getState()).length&&!confirm('Replace all individual competitors with the sample players?'))return;ksmLoadPeople({competitors:[{name:'Riku Tanaka',dojo:'Aiea Taiheiji',division:'Women’s Open',seed:'1',status:'Checked'},{name:'Hana Sato',dojo:'Waipahu Seibukan',division:'Women’s Open',seed:'2',status:'Checked'},{name:'Mika Ito',dojo:'Honolulu Myohoji',division:'Women’s Open',seed:'',status:'Checked'},{name:'Emi Nakamura',dojo:'Mililani',division:'Women’s Open',seed:'',status:'Checked'},{name:'Yui Watanabe',dojo:'Maui',division:'Women’s Open',seed:'',status:'Checked'},{name:'Aiko Kimura',dojo:'Kailua',division:'Women’s Open',seed:'',status:'Checked'},{name:'Mai Kobayashi',dojo:'Honolulu Myohoji',division:'Women’s Open',seed:'',status:'Checked'},{name:'Sora Yamamoto',dojo:'Aiea Taiheiji',division:'Women’s Open',seed:'',status:'Checked'},{name:'Ken Suzuki',dojo:'Aiea Taiheiji',division:'Yudansha 1–3 Dan',seed:'1',status:'Checked'},{name:'Daichi Mori',dojo:'Waipahu Seibukan',division:'Yudansha 1–3 Dan',seed:'2',status:'Checked'},{name:'Ren Watanabe',dojo:'Maui',division:'Yudansha 1–3 Dan',seed:'',status:'Checked'}]});renderReg()}
export function loadTeamSamples(){if(selectTeams(getState()).length&&!confirm('Replace all teams with the sample teams?'))return;const teams=[{team:'Aiea Team A',senpo:'Tanaka',jiho:'Ito',chuken:'Suzuki',fukusho:'Nakamura',taisho:'Kato',status:'Checked'},{team:'Waipahu Team A',senpo:'Sato',jiho:'Kimura',chuken:'Yamamoto',fukusho:'Lee',taisho:'Chen',status:'Checked'},{team:'Maui Team A',senpo:'Mori',jiho:'Miura',chuken:'Maeda',fukusho:'Goto',taisho:'Higa',status:'Checked'},{team:'University of Hawaii',senpo:'Arai',jiho:'Ono',chuken:'Kondo',fukusho:'Shima',taisho:'Ueda',status:'Checked'}];
  // As before: the samples first, then each given an id and the default team division (which may run the migration on them).
  ksmLoadPeople({teams});ksmLoadPeople({teams:ksmNewTeamRows(teams)});renderTeams()}
export function loadFullTournament(){
  if((selectCompetitors(getState()).length||selectTeams(getState()).length)&&!confirm('Replace the divisions, competitors and teams with the sample tournament?'))return;
  // The standard divisions with their formats and courts (one action); the team court's entry stays the Setup's.
  ksmReplaceDivisions(DIVISION_PRESETS.map(x=>x[0]),Object.fromEntries(DIVISION_PRESETS.map(([d,f])=>[d,f])),Object.fromEntries(DIVISION_PRESETS.map(([d,,c])=>[d,c])),{resetOrder:true});ksmSetTeamCourt(ksmSetting('teamCourt'));
  const dojos=['Aiea Taiheiji','Waipahu Seibukan','Honolulu Myohoji','Mililani','Maui','Kailua','Hilo','Kauai','Manoa','Palolo'];
  const first=['Riku','Hana','Mika','Emi','Yui','Aiko','Mai','Sora','Ken','Daichi','Ren','Haruto','Kaito','Yuna','Mei','Akira','Naoki','Takumi','Satoshi','Kei','Nori','Yoshi','Taro','Hiro','Aya','Mina','Noa','Kai','Leo','Ema','Mao','Rena','Kota','Sena','Rei','Shun','Yuto','Nana','Mio','Asa','Ryo','Koki','Sho','Kazu','Miki','Sara','Toma','Haru','Yuki','Kenta'];
  const last=['Tanaka','Sato','Ito','Nakamura','Watanabe','Kimura','Kobayashi','Yamamoto','Suzuki','Mori','Fujimoto','Takahashi','Kondo','Matsuda','Inoue','Hayashi','Oda','Miura','Kato','Shimizu','Ishikawa','Okada','Goto','Higa','Uehara','Arakaki','Nishimura','Tamura','Yoshida','Maeda'];
  const divPlan=(([[DIVISION_PRESETS[0][0],8],[DIVISION_PRESETS[1][0],8],['Women’s Open',8],['Yudansha 1–3 Dan',12],['Yudansha 4 Dan+',8],[DIVISION_PRESETS[6][0],6]]) as [string,number][]);
  let comps=[]; let idx=0;
  divPlan.forEach(([division,count])=>{
    for(let i=0;i<count;i++){
      const dojo=dojos[(i*3+idx)%dojos.length];
      comps.push({name:first[idx%first.length]+' '+last[(idx*2)%last.length], dojo, division, seed:(i<4?String(i+1):''), status:'Registered'});
      idx++;
    }
  });
  const teams=[
    {team:'Aiea Team A',senpo:'Tanaka',jiho:'Ito',chuken:'Suzuki',fukusho:'Nakamura',taisho:'Kato',status:'Registered'},
    {team:'Waipahu Team A',senpo:'Sato',jiho:'Kimura',chuken:'Yamamoto',fukusho:'Lee',taisho:'Chen',status:'Registered'},
    {team:'Maui Team A',senpo:'Mori',jiho:'Miura',chuken:'Maeda',fukusho:'Goto',taisho:'Higa',status:'Registered'},
    {team:'University of Hawaii',senpo:'Arai',jiho:'Ono',chuken:'Kondo',fukusho:'Shima',taisho:'Ueda',status:'Registered'}
  ];
  ksmLoadPeople({competitors:comps,teams});ksmLoadPeople({teams:ksmNewTeamRows(teams)});
  ksmShowDivision('Women’s Open');
  renderAll();
  alert('Loaded 50 individual competitors across 6 divisions plus sample team entries.');
}
// #129: Clear says how many entries go. After the draw the matches, pools and results keep the names
// they were drawn with (checked in a browser test), so clearing leaves drawn divisions consistent; the
// confirm says so.
function ksmClearQuestion(count?,one?,many?){
  const n=count===1?`the 1 ${one}`:`all ${count} ${many}`;
  return `Clear ${n}? This cannot be undone.`+(selectGenerated(getState())?'\n\nDrawn divisions keep their matches and results. To redraw a division later you will need to register its entries again.':'');
}
export function clearCompetitors(){if(confirm(ksmClearQuestion(selectCompetitors(getState()).length,'individual competitor','individual competitors'))){ksmLoadPeople({competitors:[]});renderReg()}}
// F8: Clear Teams and Clear Exhibitions ask first, like Clear Registration (clearCompetitors).
export function clearTeams(){if(confirm(ksmClearQuestion(selectTeams(getState()).length,'team','teams'))){ksmLoadPeople({teams:[]});renderTeams()}}
export function clearExhibitions(){if(confirm(ksmClearQuestion(selectExhibitions(getState()).length,'exhibition match','exhibition matches'))){ksmLoadPeople({exhibitions:[]});renderExhibitions()}}
