import * as KSMEngine from '../../engine/index.ts';
import {getState} from '../../store/index.ts';
import {selectCurrentCourt,selectCurrentIndex,selectGrandChampions,selectMatches,selectNameCorrections,selectScore,selectTeamBracketNodes} from '../selectors.ts';
import {renderAll} from './court-context-and-pool-editing.ts';
import {matchRequiresWinner} from './court-scoring-and-history.ts';
import {isTeamMatch} from './court-match-order.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {isReadOnlySession} from '../session/staff-session-and-library.ts';
import {saveSetup} from '../setup/division-setup.ts';
import {isTvSession} from '../sync/cloud-realtime-save-and-load.ts';
import {cloudSession,getSetupSnapshot,ksmSetSetting} from '../sync/cloud-session-and-autosave.ts';
import {matchSyncIdentity} from '../sync/sync-state-and-rebase.ts';
// Only configuration enters SetupSnapshot. Running timers live in the React court island.
export function ksmNormalizeTimerSettings(data){
  const out:Record<string,string>={};
  ['timeRegular','timeQuarterfinal','timeSemifinal','timeFinal','timeTeam','timeEncho'].forEach(id=>{
    const fallback=id==='timeRegular'||id==='timeEncho'?'3:00':'';
    let value=typeof data[id]==='string'?data[id].trim():null;
    // Shorthand: "5" or "5:" is 5:00, "2:3" is 2:03 (it used to be cleared).
    if(value!==null){const m=value.match(/^(\d{1,3})(?::(\d?))?$/);if(m)value=`${Number(m[1])}:${(m[2]||'0').padStart(2,'0')}`}
    const valid=value!==null&&/^\d{1,3}:[0-5]\d$/.test(value)&&value!=='0:00'&&Number(value.split(':')[0])*60+Number(value.split(':')[1])>0;
    out[id]=valid?value:(value===''&&id!=='timeRegular'?'':fallback);
  });
  out.court1TimerSound=data.court1TimerSound==='whistle02'?'whistle02':'whistle01';
  out.court2TimerSound=data.court2TimerSound==='whistle01'?'whistle01':'whistle02';
  out.court3TimerSound=data.court3TimerSound==='whistle02'?'whistle02':'whistle01';
  out.court1TimerEnabled=data.court1TimerEnabled==='Off'?'Off':'On';
  out.court2TimerEnabled=data.court2TimerEnabled==='Off'?'Off':'On';
  out.court3TimerEnabled=data.court3TimerEnabled==='Off'?'Off':'On';
  return out;
}
export function ksmSaveTimerSettings(){
  const settings=ksmNormalizeTimerSettings(getSetupSnapshot());
  Object.keys(settings).forEach(id=>ksmSetSetting(id,settings[id]));
  saveSetup();renderAll();
}
export function ksmSetCourtTimerSound(sound){
  if(sound!=='whistle01'&&sound!=='whistle02')return;
  const key=KSMEngine.courtSettingKey(selectCurrentCourt(getState()),'TimerSound'),el=document.getElementById(key);
  // The field's own change path (ksmSaveTimerSettings(), the autosave), as a Setup edit.
  if(el){ksmSetSetting(key,sound);el.dispatchEvent(new Event('change',{bubbles:true}))}
}
export function ksmSetCourtTimerEnabled(enabled){
  const key=KSMEngine.courtSettingKey(selectCurrentCourt(getState()),'TimerEnabled'),el=document.getElementById(key);
  if(el){ksmSetSetting(key,enabled?'On':'Off');el.dispatchEvent(new Event('change',{bubbles:true}))}
}
/** The clock of the match on this court's screen was started (and not reset): it is kept on this device only (MatchTimer.tsx). */
export function ksmMatchClockStarted():boolean{
  const input=ksmMatchTimerInput();return !!input?.enabled&&ksmClockStarted(input);
}
/** The clock kept on this device for a match was started (and not reset), also when the match is not on the screen. */
export function ksmClockStarted(input:{tournamentId:string,court:string,matchKey:string}):boolean{
  try{
    const clock=JSON.parse(localStorage.getItem(`ksm:match-timer:${JSON.stringify([input.tournamentId,input.court,input.matchKey])}`)||'null');
    return !!clock&&clock.matchKey===input.matchKey&&!!(clock.hasStarted??(clock.runningSince!==null||clock.elapsedBeforeMs));
  }catch(_){return false}
}
/** A match whose player's name was corrected (#15) has another key: its clock, running or not, goes with it. */
function ksmKeepClock(m,court:string){
  const was=KSMEngine.earlierIdentities(m,selectNameCorrections(getState()),[m.division,...((selectGrandChampions(getState())||[]).find(g=>g.id===m.division)?.sources||[])]);if(!was.length)return;
  const matchKey=matchSyncIdentity(m),at=(key:string)=>`ksm:match-timer:${JSON.stringify([cloudSession.tournamentId||'local',court,key])}`;
  try{
    const from=localStorage.getItem(at(matchKey))?undefined:was.find(key=>key!==matchKey&&localStorage.getItem(at(key)));if(!from)return;
    localStorage.setItem(at(matchKey),JSON.stringify({...JSON.parse(localStorage.getItem(at(from))),matchKey}));localStorage.removeItem(at(from));
  }catch(_){/* no storage: the clock starts again */}
}
export function ksmMatchTimerInput(){
  const m=selectMatches(getState())?.[selectCurrentIndex(getState())],court=selectCurrentCourt(getState())||'A';
  if(isReadOnlySession()||isTvSession()||!m||m.done||!matchBelongsToCourt(m,court))return null;
  const settings=ksmNormalizeTimerSettings(getSetupSnapshot());
  const node=(selectTeamBracketNodes(getState())?.[m.division]||[]).find(n=>n.id===m.teamNodeId);
  const stage=node?.round||m.round||m.position;
  const field={Quarterfinal:'timeQuarterfinal',Semifinal:'timeSemifinal',Final:'timeFinal'}[stage];
  const ms=value=>{if(!value)return 0;const [minutes,seconds]=value.split(':').map(Number);return (minutes*60+seconds)*1000};
  ksmKeepClock(m,court);
  // Unassigned local tournaments have one local autosave slot; cloud tournaments use their ID.
  return {tournamentId:cloudSession.tournamentId||'local',court,matchKey:matchSyncIdentity(m),
    sound:settings[KSMEngine.courtSettingKey(court,'TimerSound')],enabled:settings[KSMEngine.courtSettingKey(court,'TimerEnabled')]!=='Off',durationMs:ms((isTeamMatch(m)&&settings.timeTeam)||settings[field]||settings.timeRegular),enchoMs:ms(settings.timeEncho),
    tied:(selectScore(getState())?.W||[]).length===(selectScore(getState())?.R||[]).length,scored:(selectScore(getState())?.W||[]).length+(selectScore(getState())?.R||[]).length>0,requiresWinner:!!matchRequiresWinner(m)};
}
