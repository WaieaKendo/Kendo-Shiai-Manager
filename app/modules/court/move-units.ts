// What can be moved to the other court (#13), as the Overview, the moving commands and the court's notice see it: one unit
// per KSMEngine.matchCourtKey(), a match or a whole team pairing. Reads only: these run on every Overview refresh.
import {getState} from '../../store/index.ts';
import {selectAllMatches,selectChampionshipNodes,selectCourtState,selectCurrentDivision,selectCurrentIndex,selectDivisionCourts,selectMatchCourts,selectPools,selectSingleElimNodes,selectTeamBracketNodes} from '../selectors.ts';
import {cloudSession,ksmSessionRole} from '../sync/cloud-session-and-autosave.ts';
import {canCloudWrite} from '../session/staff-session-and-library.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {specificMatchSideLabel} from '../engine/engine-single-elim.ts';
import {ksmCourtDivisionList} from '../react-bridges/court.ts';
import {ksmDivisionName} from '../registration/team-divisions.ts';
import {individualMatchReady,individualMatchesInOrder,isTeamMatch,ksmKeepOpenMatch,sortTeamMatches} from './court-match-order.ts';
import {teamSideLabel} from './court-queue-and-views.ts';
import {ksmPadHasPoints} from './match-courts-store.ts';
import {claimIsFresh} from './match-claim.ts';
import {ksmMatchClockStarted} from './match-timer.ts';
import * as KSMEngine from '../../engine/index.ts';

export type MoveUnit={key:string,matches:Match[],node?:{kind:'elim'|'champ'|'team',node:any},
  /** The court its unfinished bouts are on. */
  at:string|undefined,
  /** Something is left to play. */
  open:boolean,
  /** Points, hansoku, a finished bout, a device's claim, or work on it on this device (points on the pad, a clock started). */
  started:boolean,
  /** A bout can be played now (both sides known). */
  playable:boolean,white:string,red:string};
export type MoveOptions={to:{court:string,name:string}[],next:{division:string,divisionName:string,key:string,white:string,red:string,ask?:string}|null,
  rest:{division:string,divisionName:string,keys:string[],count:number}[],
  movedHere:{back:string,division:string,key:string,white:string,red:string,ask?:string}[]};

/** Whether this session may move matches: it can write the tournament (the offline app too), and is not a spectator's. */
export function ksmMayMoveMatches():boolean{return canCloudWrite()&&ksmSessionRole!=='spectator'}

function drawState(){const s=getState();return {allMatches:selectAllMatches(s),divisionCourts:selectDivisionCourts(s),matchCourts:selectMatchCourts(s),singleElimNodes:selectSingleElimNodes(s),championshipNodes:selectChampionshipNodes(s),teamBracketNodes:selectTeamBracketNodes(s)} as any};

/** This device is at work on the match it shows: points on the pad, or its clock was started. */
export function ksmShownMatchInUse():boolean{return ksmPadHasPoints()||ksmMatchClockStarted()}

/** The division's units in the order its matches are played, by key. A bracket place nobody plays is left out. */
export function ksmMoveUnits(division:string):Map<string,MoveUnit>{
  const list=selectAllMatches(getState())?.[division]||[],st=drawState(),nodes=KSMEngine.openNodes(st,division),units=new Map<string,MoveUnit>();
  const drawn=new Set([...(st.singleElimNodes?.[division]||[]),...(st.championshipNodes?.[division]||[]),...(st.teamBracketNodes?.[division]||[])].map(n=>n?.id));
  const shown=selectCurrentDivision(getState())===division&&ksmShownMatchInUse()?KSMEngine.matchCourtKey(list[selectCurrentIndex(getState())]):'';
  for(const m of list.some(isTeamMatch)?sortTeamMatches(division,undefined,true):individualMatchesInOrder(division,list)){
    const key=KSMEngine.matchCourtKey(m),id=(m as any).elimNodeId||(m as any).champNodeId;
    if(!key||(!m.done&&id&&drawn.has(id)&&!nodes.has(key)))continue;
    let unit=units.get(key);
    if(!unit){
      const team=isTeamMatch(m);
      units.set(key,unit={key,matches:[],node:nodes.get(key),at:undefined,open:false,started:key===shown,playable:false,
        white:String((team&&m.teamWhite)||specificMatchSideLabel(m,'white')),red:String((team&&m.teamRed)||specificMatchSideLabel(m,'red'))});
    }
    unit.matches.push(m);
    if(KSMEngine.matchStarted(m)||claimIsFresh(m.scoredBy))unit.started=true;
    if(!m.done){unit.open=true;unit.at??=KSMEngine.COURTS.find(c=>matchBelongsToCourt(m,c));if(individualMatchReady(m))unit.playable=true}
  }
  // A pairing whose teams are not known yet has no bouts: its node stands for it.
  nodes.forEach((node,key)=>{if(!units.has(key))units.set(key,{key,matches:[],node,at:KSMEngine.bracketNodeCourt(st,division,node.kind,node.node as any),open:true,started:false,playable:false,white:teamSideLabel(node.node.right,division),red:teamSideLabel(node.node.left,division)})});
  return units;
}

/** The court a unit was drawn on, whatever it was moved to since; undefined when that cannot be told. */
function ksmDrawnCourt(division:string,unit:MoveUnit):string|undefined{
  if(unit.node)return KSMEngine.bracketNodeCourt({...drawState(),matchCourts:undefined},division,unit.node.kind,unit.node.node);
  const m=unit.matches[0] as any,mode=(selectDivisionCourts(getState()) as any)?.[division]||'A';
  if(m?.teamPair&&!KSMEngine.isCourt(mode)){const pair=/^(\d+)-(\d+)$/.exec(m.teamPair);return pair?((Number(pair[1])+Number(pair[2]))%2?'B':'A'):undefined}
  const pools=selectPools(getState())?.[division]||[],at=pools.findIndex(p=>p.label===m?.pool);
  return pools[at]?.court||(mode==='split'?(at>=0&&at<Math.floor(pools.length/2)?'A':'B'):mode);
}

/** The match Court `court` has open: the one its pointer is on, if it is still to be played there. */
function ksmOpenMatch(court:string):{division:string,index:number,match:Match}|null{
  const cs=selectCourtState(getState())?.[court],division=cs?.division;if(!division)return null;
  const list=selectAllMatches(getState())?.[division]||[],on=(m:Match|undefined)=>!!m&&!m.done&&matchBelongsToCourt(m,court);
  if(on(list[cs.index]))return {division,index:cs.index,match:list[cs.index]!};
  // The court's own device goes on to its first match before its pointer reaches the others.
  if(!cloudSession.tournamentId)return null;
  for(const unit of ksmMoveUnits(division).values()){
    const match=unit.at===court&&unit.playable&&unit.matches.find(m=>on(m)&&individualMatchReady(m));
    if(match){const {index}=ksmKeepOpenMatch(court,{division,index:list.indexOf(match)},list[cs.index]);return {division,index,match:list[index]!}}
  }
  return null;
}

/** What Overview's "Move to Court …" offers on Court `court`'s card; undefined for a session that cannot move matches, and while there is nothing to play. */
export function ksmMoveOptions(court:string):MoveOptions|undefined{
  if(!ksmMayMoveMatches()||!Object.values(selectAllMatches(getState())||{}).some(list=>list?.some(m=>!m.done&&individualMatchReady(m))))return undefined;
  const open=ksmOpenMatch(court),openKey=open?KSMEngine.matchCourtKey(open.match):'',ask=`${KSMEngine.courtName(court,getState().tournament.settings)} has this match open. Move it only if it has not begun.`;
  const divisions=ksmCourtDivisionList(court).filter(d=>(selectAllMatches(getState())?.[d]||[]).length);
  const movable=(u:MoveUnit|undefined):u is MoveUnit=>!!u&&u.open&&!u.started&&u.at===court;
  const all=divisions.map(division=>({division,divisionName:ksmDivisionName(division),units:ksmMoveUnits(division)}));
  // In the order the court plays them: from the open match on, then the divisions after it.
  const start=Math.max(0,all.findIndex(d=>d.division===(open?.division||selectCourtState(getState())?.[court]?.division)));
  const queue=[...all.slice(start),...all.slice(0,start)].flatMap(d=>{
    const units=[...d.units.values()],at=d.division===open?.division?units.findIndex(u=>u.key===openKey):-1;
    return [...units.slice(at+1),...units.slice(0,Math.max(0,at))].filter(movable).map(u=>({division:d.division,divisionName:d.divisionName,key:u.key,white:u.white,red:u.red,playable:u.playable}));
  });
  const first=queue.find(u=>u.playable)||queue[0],openUnit=open?all.find(d=>d.division===open.division)?.units.get(openKey):undefined;
  const next=first?(({playable,...u})=>u)(first):open&&movable(openUnit)?{division:open.division,divisionName:ksmDivisionName(open.division),key:openKey,white:openUnit.white,red:openUnit.red,ask}:null;
  const rest=all.flatMap(({division,divisionName,units})=>{
    const keys=KSMEngine.restOfDivisionKeys(drawState(),division,court,open?.division===division?open.index:-1).filter(key=>KSMEngine.tiebreakMarkerPool(key)!==null||movable(units.get(key)));
    const count=keys.filter(key=>KSMEngine.tiebreakMarkerPool(key)===null).length;
    return count?[{division,divisionName,keys,count}]:[];
  });
  const movedHere=all.flatMap(({division,units})=>Object.entries(selectMatchCourts(getState())?.[division]||{}).filter(([key,to])=>to===court&&movable(units.get(key))&&ksmDrawnCourt(division,units.get(key)!)!==court)
    .map(([key])=>({division,key,back:ksmDrawnCourt(division,units.get(key)!)||KSMEngine.otherCourts(court)[0]!,white:units.get(key)!.white,red:units.get(key)!.red,...(open?.division===division&&key===openKey?{ask}:{})})));
  return {to:KSMEngine.otherCourts(court,KSMEngine.activeCourts(getState().tournament.settings)).map(c=>({court:c,name:KSMEngine.courtName(c,getState().tournament.settings)})),next,rest,movedHere};
}
