// The court Lineup action (#216 PR A): before a team match starts, the scorekeeper scoring it changes who fights for
// either team in that pairing only. The change is planned by planTeamSubstitution() with `pair` (app/engine/
// team-substitution.ts), which marks the bouts `lineupSet` so a later roster edit in Registration leaves them alone, and
// applied as a court action (performCourtAction()), so Undo, sync and the scorer claim work as they do for scoring.
// Offered only on a scoring device (never a spectator or the TV), on a team match whose pairing exists and has no bout
// started, and that no other device holds. v1: Lineup works only on pairings whose bouts already exist; an empty
// position of a team-position bout offers fusen to the opponent in one tap (not for kachinuki).
import {getState} from '../../store/index.ts';
import {selectAllMatches,selectCurrentDivision,selectCurrentIndex,selectMatches,selectTeams} from '../selectors.ts';
import {fusen,performCourtAction} from './court-scoring-and-history.ts';
import {renderScore} from './scorekeeper-screen.ts';
import {claimHeldByOther} from './match-claim.ts';
import {ksmUpdateMatches} from './match-writes.ts';
import {isNoOneNamed,planTeamSubstitution} from '../../engine/team-substitution.ts';
import type {SubstitutionChange} from '../../engine/team-substitution.ts';
import {slotLabel} from '../../engine/teams.ts';
import type {TeamPosition} from '../../engine/teams.ts';
import {ksmSetLineupOpen} from '../react-bridges/shell.ts';
import {isReadOnlySession} from '../session/staff-session-and-library.ts';
import {isTvSession,showKsmToast} from '../sync/cloud-realtime-save-and-load.ts';
import {updateSaveStatus} from '../sync/cloud-session-and-autosave.ts';

type Side='W'|'R';
const POSITIONS:readonly TeamPosition[]=['senpo','jiho','chuken','fukusho','taisho'];
const KACHINUKI_SLOTS:readonly TeamPosition[]=['senpo','chuken','taisho'];
const positionOf=(label?:string)=>POSITIONS.find(p=>slotLabel(p)===label);
const pairBout=(m:any,pair:string)=>m&&m.teamPair===pair&&!m.tiebreak&&!m.roundRobinTiebreak&&(m.type==='teamPosition'||m.type==='kachinuki');
const boutStarted=(m:any)=>!!m.done||!!m.wp?.length||!!m.rp?.length||Number(m.wIndex)>0||Number(m.rIndex)>0;

/** The current match's pairing, and who holds a bout of it (null: no team match on the screen). */
function currentPairing(){
  const div=selectCurrentDivision(getState()) as string,m=selectMatches(getState())?.[selectCurrentIndex(getState())] as any;
  if(!div||!m||!m.teamPair||(m.type!=='teamPosition'&&m.type!=='kachinuki'))return null;
  const all=(selectAllMatches(getState())?.[div]||[]) as any[];
  const bouts=all.filter(b=>pairBout(b,m.teamPair));
  const holder=bouts.map(b=>claimHeldByOther(b)).find(Boolean)||null;
  return {div,m,pair:m.teamPair as string,bouts,holder};
}
const canScoreHere=()=>!isReadOnlySession()&&!isTvSession();

/** Whether the Lineup button is offered for the match on this court's screen. */
export function lineupAvailable():boolean{
  if(!canScoreHere())return false;
  const p=currentPairing();
  return !!p&&!p.holder&&!p.bouts.some(boutStarted);
}

/** The court's one-tap fusen for a bout where a side has no one named (team-position bouts only), or null. */
export function lineupFusenOffer():{side:Side,opponent:string}|null{
  if(!canScoreHere())return null;
  const m=selectMatches(getState())?.[selectCurrentIndex(getState())] as any;
  if(!m||m.type!=='teamPosition'||boutStarted(m)||claimHeldByOther(m))return null;
  const position=positionOf(m.position);if(!position)return null;
  if(isNoOneNamed(m.white,m.teamWhite||'',position))return {side:'W',opponent:m.teamRed||'Red'};
  if(isNoOneNamed(m.red,m.teamRed||'',position))return {side:'R',opponent:m.teamWhite||'White'};
  return null;
}
/** Award the bout to the opponent of the side with no one named (fusen() takes the forfeiting side). */
export function awardLineupFusen(){const offer=lineupFusenOffer();if(offer)fusen(offer.side)}

/** The team's registered members, in position order (no empty ones). */
function teamRows(div:string){return ((selectTeams(getState())||[]) as any[]).filter(t=>(t.teamDivisionId||'Team Tournament')===div)}
function sideInfo(p:NonNullable<ReturnType<typeof currentPairing>>,side:Side){
  const team=String((side==='W'?p.m.teamWhite:p.m.teamRed)||'');
  const rows=teamRows(p.div);
  const row=rows.find(t=>t.team===team);
  const members=[...new Set(POSITIONS.map(k=>String(row?.[k]||'')).filter(Boolean))];
  const others:Record<string,string>={};
  for(const t of rows)if(t.team!==team)for(const k of POSITIONS)if(t[k]&&!members.includes(t[k]))others[t[k]]=String(t.team||'');
  let positions:{position:TeamPosition,label:string,name:string}[];
  if(p.m.type==='kachinuki'){
    const lineup=((side==='W'?p.m.lineupW:p.m.lineupR)||[]) as string[];
    positions=KACHINUKI_SLOTS.slice(0,lineup.length).map((k,i)=>({position:k,label:slotLabel(k),name:lineup[i]||''}));
  }else{
    positions=p.bouts.filter(b=>b.type==='teamPosition'&&positionOf(b.position)).map(b=>({position:positionOf(b.position)!,label:String(b.position),name:String((side==='W'?b.white:b.red)||'')}));
  }
  positions=positions.map(x=>({...x,name:isNoOneNamed(x.name,team,x.position)?'':x.name}));
  return {team,members,others,positions};
}

export function openLineupDialog(){
  if(!lineupAvailable())return;
  const p=currentPairing()!;
  openedFor={div:p.div,pair:p.pair};
  ksmSetLineupOpen(true,{white:sideInfo(p,'W'),red:sideInfo(p,'R')});
}
/** The pairing the open dialog was filled from: a save after the court moved on must not land on another pairing. */
let openedFor:{div:string,pair:string}|null=null;
export function closeLineupDialog(){openedFor=null;ksmSetLineupOpen(false)}
function refuseLineup(message:string){updateSaveStatus(message);showKsmToast(message,3000,true);return false}

/**
 * Change the current pairing's lineup: `changes.W` / `changes.R` (`to` empty = no one named). One court action, so Undo
 * takes the whole lineup back. Refused while another device holds a bout of the pairing, or once a bout has started.
 */
export function applyLineup(changes:{W?:{position:TeamPosition,to:string}[],R?:{position:TeamPosition,to:string}[]}={}){
  const p=currentPairing();
  if(p?.holder)return refuseLineup(`Being scored on ${p.holder.name}. Take over to score it here.`);
  if(openedFor&&(!p||openedFor.div!==p.div||openedFor.pair!==p.pair))return refuseLineup('Lineup not changed: the court moved on to another match.');
  if(!p||!lineupAvailable())return refuseLineup('Lineup not changed: the match has started.');
  const sides=(['W','R'] as Side[]).filter(s=>changes[s]?.length);
  if(!sides.length)return false;
  const label=`Lineup: ${sides.map(s=>(s==='W'?p.m.teamWhite:p.m.teamRed)||(s==='W'?'White':'Red')).join(', ')}`;
  return performCourtAction(label,()=>{
    for(const side of sides){
      const team=String((side==='W'?p.m.teamWhite:p.m.teamRed)||'');
      const all=(selectAllMatches(getState())?.[p.div]||[]) as any[];
      const list:SubstitutionChange[]=changes[side]!.map(c=>({position:c.position,to:String(c.to||'').trim()}));
      const plan=planTeamSubstitution(all,team,list,{pair:p.pair,claimed:b=>!!claimHeldByOther(b)});
      if(plan.edits.length)ksmUpdateMatches(p.div,plan.edits.map(e=>({index:e.index,set:e.patch})));
    }
    renderScore();
    return true;
  });
}
