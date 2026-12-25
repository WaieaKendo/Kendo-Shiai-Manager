import {getState} from '../../store/index.ts';
import {selectAllMatches,selectCompetitors,selectCurrentCourt,selectCurrentDivision,selectCurrentIndex,selectDivisionTypes,selectMatches,selectPools,selectTeamBracketNodes,selectTeams} from '../selectors.ts';
import {performCourtAction} from '../court/court-scoring-and-history.ts';
import {ksmUpdateMatch} from '../court/match-writes.ts';
import {renderScore} from '../court/scorekeeper-screen.ts';
import {championshipLabels} from '../engine/engine-championship.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {isTeamDivision,teamBracketPlaces} from '../engine/engine-pools.ts';
import {isTeamRoundRobinDivision,teamRoundRobinPlacements} from '../engine/engine-standings-and-tiebreaks.ts';
import {esc} from '../html-text.ts';
import {ksmTeamSettings} from '../registration/team-divisions.ts';
import {isReadOnlySession} from '../session/staff-session-and-library.ts';
import {cloudSession,ksmSessionRole,updateSaveStatus} from '../sync/cloud-session-and-autosave.ts';
import {isValidMatchObject} from '../sync/sync-state-and-rebase.ts';
import * as KSMEngine from '../../engine/index.ts';
export function divisionComplete(div?){const matches=(selectAllMatches(getState())[div]||[]).filter(isValidMatchObject);return matches.some(m=>m.championship&&m.position==='Final'&&m.done) || ((isTeamDivision(div)||isPoolOnlyDivision(div))&&matches.length && matches.every(m=>m.done));}
// Individual round robins too small for a championship bracket (3–5 entrants: a single pool
// and no frozen template) have no Final; they are decided by the final pool standings.
export function isPoolOnlyDivision(div?){
  if(isTeamDivision(div)||(selectDivisionTypes(getState())?.[div]||'Round Robin')!=='Round Robin')return false;
  const pools=selectPools(getState())?.[div]||[];
  return pools.length===1&&!championshipLabels(div).length;
}

function teamNodeSideName(side?,div?){
  return KSMEngine.teamNodeSideName(side,teamBracketPlaces(div),selectTeamBracketNodes(getState())?.[div]||[]);
}
export function teamFinalPlacements(div?){
  if(isTeamRoundRobinDivision(div))return teamRoundRobinPlacements(div);
  return KSMEngine.teamFinalPlacements(selectTeamBracketNodes(getState())?.[div]||[],teamBracketPlaces(div));
}

// The Draw column (#118) is written once a player has one.
export function exportCSV(){const people=selectCompetitors(getState()),draws=people.some(c=>c.draw);let rows=[['Name','Dojo','Division','Seed','Status',...(draws?['Draw']:[])],...people.map(c=>[c.name,c.dojo,c.division,c.seed,c.status,...(draws?[c.draw]:[])])];let csv=rows.map(r=>r.map(x=>`"${String(x||'').replace(/"/g,'""')}"`).join(',')).join('\n');let blob=new Blob([csv],{type:'text/csv'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ksm-registration.csv';a.click();URL.revokeObjectURL(url)}
export function teamRoster(team?,div?){let t=(selectTeams(getState())||[]).find(x=>String(x.team).trim()===String(team).trim()&&(!div||(x.teamDivisionId||'Team Tournament')===div));if(!t)return [];let fmt=ksmTeamSettings(t.teamDivisionId).teamFormat||t.type||'5-Person Team';let keys=(fmt==='3-Person Team'||fmt==='Kachinuki')?['senpo','chuken','taisho']:['senpo','jiho','chuken','fukusho','taisho'];return keys.map(k=>t[k]).filter(n=>n&&String(n).trim());}
export function canModifyRepresentative(m?){
  if(!m||m.type!=='teamPlayoff'||isReadOnlySession())return false;
  if(['local','admin','director','staff'].includes(ksmSessionRole))return true;
  if(ksmSessionRole==='scorekeeper'){
    const assigned=(cloudSession.court||selectCurrentCourt(getState())||'').toUpperCase();
    return !!assigned&&matchBelongsToCourt(m,assigned);
  }
  return false;
}
function repSelect(side?,team?,current?){
  let m=selectMatches(getState())[selectCurrentIndex(getState())];
  let roster=(m&&m.type==='teamPlayoff')?(side==='W'?teamRoster(m.teamWhite,m.division):teamRoster(m.teamRed,m.division)):teamRoster(team,m?.division);
  let placeholder=!current||/Representative/.test(current);
  if(!canModifyRepresentative(m))return `<span class="representative-readonly" data-testid="representative-readonly">${esc(placeholder?`${team||'Dojo'} Representative`:current)}</span>`;
  let opts=`<option value="" ${placeholder?'selected':''}>${esc(team||'Dojo')} Representative</option>`+roster.map(n=>`<option value="${esc(n)}" ${n===current?'selected':''}>${esc(n)}</option>`).join('');
  return `<select onchange="setRepresentative('${side}',this.value)" data-testid="representative-select">${opts}</select>`;
}
export function setRepresentative(side?,val?){
  let m=selectMatches(getState())[selectCurrentIndex(getState())];
  if(!m||!val||!canModifyRepresentative(m)){if(m&&!canModifyRepresentative(m))updateSaveStatus('Representative selection is read only');return;}
  // Looked up again inside the action (by sync identity, the held index on a tie or a renamed bout), not written through the held object (#15).
  const div=selectCurrentDivision(getState()),index=selectCurrentIndex(getState());
  // One write through match-writes.js (#15 PR 13c-1); a bout no longer in its list (none is: nothing writes in between) is left as it is.
  performCourtAction(`${side==='W'?'White':'Red'} Representative`,()=>{const at=KSMEngine.matchIndexIn(selectAllMatches(getState())?.[div],m,index);if(at>=0)ksmUpdateMatch(div,at,side==='W'?{white:val}:{red:val});renderScore()});
}
