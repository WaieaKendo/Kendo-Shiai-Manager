import {getState} from '../../store/index.ts';
import {selectAllMatches,selectChampionshipNodes,selectCourtActiveDivision,selectGrandChampions,selectCourtState,selectMatchCourts,selectDivisionCourts,selectPools,selectSingleElimComps,selectSingleElimNodes,selectTeamBracketNodes,selectTeams} from '../selectors.ts';
import {individualMatchReady,individualMatchesInOrder,isTeamMatch,ksmGrandChampionLeavesCourt,ksmKeepOpenMatch,sortTeamMatches} from '../court/court-match-order.ts';
import {ksmInRunningOrder} from './divisions-store.ts';
import {ksmDivisionReadyOnCourt,ksmNextCourtDivision} from '../react-bridges/court.ts';
import {championshipLabels,firstRoundName,nextRoundFromName} from '../engine/engine-championship.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {isTeamDivision,ksmNodeCourt} from '../engine/engine-pools.ts';
import {ksmRenderOverview} from '../react-bridges/overview.ts';
import {ksmGrandChampionWaiting} from '../registration/grand-champion.ts';
import {ksmDivisionName,ksmTeamSettings} from '../registration/team-divisions.ts';
import {ksmDrawPlaces} from '../engine/structure-store.ts';
import * as KSMEngine from '../../engine/index.ts';
function directorMatchLabel(m?){return KSMEngine.directorMatchLabel(m);// moved to app/engine/match-helpers.ts
  }
// Director progress is a read-only projection of canonical tournament state.
// Totals intentionally follow the operational units shown in Court Queue/Context:
// - pool divisions: all pool bouts + the complete championship bracket
// - direct individual elimination: all scoreable Court Context bracket nodes
// - 3/5-person teams: team pairings x roster size (+ any created representative playoff)
// - kachinuki: completed bouts only; no fixed total is displayed
function directorTeamFormat(div?){
  const matches=selectAllMatches(getState())?.[div]||[];
  const teamDivision=matches.some(isTeamMatch)||(selectTeamBracketNodes(getState())?.[div]||[]).length>0||isTeamDivision(div);
  if(!teamDivision)return null;
  if(matches.some(m=>m.type==='kachinuki'))return 'Kachinuki';
  const registered=(selectTeams(getState())||[]).find(t=>t.teamDivisionId===div||(!t.teamDivisionId&&div==='Team Tournament'));
  return (registered?.teamDivisionId?ksmTeamSettings(div).teamFormat:registered?.type)||ksmTeamSettings(div).teamFormat||'5-Person Team';
}
function directorTeamSize(div?){
  return directorTeamFormat(div)==='3-Person Team'?3:5;
}
function directorPoolTotal(div?,court=null){
  const all=selectAllMatches(getState())?.[div]||[];
  const belongs=m=>!court||matchBelongsToCourt(m,court);
  const poolBouts=all.filter(m=>belongs(m)&&m.type==='individual'&&!m.championship).length;
  const firstRound=championshipLabels(div).length;
  const nodes=selectChampionshipNodes(getState())?.[div]||[];
  let championshipBouts=0;
  if(firstRound){let round=firstRoundName(firstRound),count=firstRound;while(count>=1){for(let slot=0;slot<count;slot++){if(!court||ksmNodeCourt(div,'champ',nodes.find(n=>n.round===round&&n.slot===slot)||{round,slot},count)===court)championshipBouts++;}if(round==='Final')break;round=nextRoundFromName(round);count=Math.ceil(count/2)}}
  return poolBouts+championshipBouts;
}
export function directorSingleElimTotal(div?,court=null){
  const nodes=selectSingleElimNodes(getState())?.[div]||[];
  if(nodes.length){return nodes.filter(node=>node.left&&node.right&&(!court||ksmNodeCourt(div,'elim',node)===court)).length}
  const entrants=(selectSingleElimComps(getState())?.[div]||[]).filter(Boolean).length;
  if(!court||court===(selectDivisionCourts(getState())?.[div]||'A'))return Math.max(0,entrants-1);
  return 0;
}
function directorTeamPairCount(div?,court=null){
  const nodes=selectTeamBracketNodes(getState())?.[div]||[];
  if(nodes.length){
    return nodes.filter(node=>{
      if(!node.left||!node.right)return false;
      if(!court)return true;
      return (ksmNodeCourt(div,'team',node)||'A')===court;
    }).length;
  }
  const pairs=new Set((selectAllMatches(getState())?.[div]||[])
    .filter(m=>m.teamPair&&(!court||matchBelongsToCourt(m,court)))
    .map(m=>m.teamPair));
  return pairs.size;
}
export function directorDivisionProgress(div?,court=null){
  const all=(selectAllMatches(getState())?.[div]||[]).filter(m=>!court||matchBelongsToCourt(m,court));
  const isTeam=all.some(isTeamMatch)||(selectTeamBracketNodes(getState())?.[div]||[]).length>0||isTeamDivision(div);
  const isKachinuki=isTeam&&(directorTeamFormat(div)==='Kachinuki'||all.some(m=>m.type==='kachinuki'));
  if(isKachinuki){
    const completed=all.filter(m=>m.done&&(m.type==='kachinuki'||m.type==='teamPlayoff')).length;
    return {completed,total:null,remaining:null,variable:true};
  }
  if(isTeam){
    const base=directorTeamPairCount(div,court)*directorTeamSize(div);
    const playoffs=all.filter(m=>m.type==='teamPlayoff').length;
    const completed=all.filter(m=>m.done&&(m.type==='teamPosition'||m.type==='teamPlayoff')).length;
    const total=base+playoffs;
    return {completed,total,remaining:Math.max(0,total-completed),variable:false};
  }
  const isSingle=(selectSingleElimNodes(getState())?.[div]||[]).length>0||all.some(m=>m.singleElim);
  if(isSingle){
    const total=directorSingleElimTotal(div,court);
    const completed=all.filter(m=>m.done&&m.singleElim).length;
    return {completed,total,remaining:Math.max(0,total-completed),variable:false};
  }
  const hasPools=(selectPools(getState())?.[div]||[]).length>0;
  if(hasPools){
    const total=directorPoolTotal(div,court);
    const completed=all.filter(m=>m.done&&m.type==='individual').length;
    return {completed,total,remaining:Math.max(0,total-completed),variable:false};
  }
  const completed=all.filter(m=>m.done).length,total=all.length;
  return {completed,total,remaining:Math.max(0,total-completed),variable:false};
}
export function courtSummaryFor(court?){
  let cs=selectCourtState(getState())?.[court]||{};
  let div=cs.division||selectCourtActiveDivision(getState())?.[court]||null;
  // The court has gone on from a grand champion that waits (#210), also before its device has saved that.
  // Read only, on every Overview refresh: the same division findNextForCourt() goes to, without its sorting.
  const goesTo=div&&ksmGrandChampionLeavesCourt(div,court)&&ksmInRunningOrder(Object.keys(selectAllMatches(getState())||{}),court).find(d=>ksmDivisionReadyOnCourt(d,court));
  if(goesTo){cs={};div=goesTo}
  const all=div?(selectAllMatches(getState())?.[div]||[]):[];
  const relevant=all.filter(m=>matchBelongsToCourt(m,court));
  // A draw with "Winner of <division>" places (#210): a match whose players are not both known is not the current one. (An
  // ordinary bracket still shows its waiting match with its label.)
  const waits=m=>KSMEngine.waitsForPlayers(m)&&KSMEngine.hasWinnerSlots(ksmDrawPlaces(div));
  const pending=relevant.filter(m=>!m.done),startable=pending.filter(m=>!waits(m));
  let current=null;
  if(div&&Number.isInteger(cs.index))current=all[cs.index]||null;
  if(!current||current.done||waits(current)||!matchBelongsToCourt(current,court)){
    const open=current;current=startable[0]||null;
    if(current)current=all[ksmKeepOpenMatch(court,{division:div,index:all.indexOf(current)},open||undefined).index]!;
  }
  const ordered=relevant.some(isTeamMatch)?sortTeamMatches(div).filter(m=>matchBelongsToCourt(m,court)):relevant;
  const currentPos=current?KSMEngine.matchIndexIn(ordered,current):-1; // by sync identity, not object identity (#15)
  const later=currentPos>=0?KSMEngine.matchesAfter(ordered,currentPos).filter(m=>!m.done):pending.slice(current?1:0);
  const progress=div?directorDivisionProgress(div,court):{completed:0,total:0,remaining:0,variable:false};
  let slots=[current,later[0]||null,later[1]||null];
  // #209: when the court's division runs out, Current / On Deck / Following carry on into the divisions the court
  // plays next, in the order the court itself moves on (ksmNextCourtDivision()), each tagged with its division.
  const missing=slots.filter(x=>!x).length;
  if(missing)slots=fillFromNextDivisions(court,div,slots);
  return {court,division:div,round:directorMatchLabel(current),...progress,current:slots[0],onDeck:slots[1],following:slots[2]};
}
/** The next matches ready on `court` after division `from`, as plain {white,red,division} entries ('division' is the display name). */
function nextDivisionMatches(court:string,div:string|null,limit:number){
  const out:any[]=[];
  const seen=new Set<string>(div?[div]:[]);
  let d:string|null=div;
  while(out.length<limit){
    d=ksmNextCourtDivision(court,d);
    if(!d||seen.has(d))break;
    seen.add(d);
    let arr=selectAllMatches(getState())?.[d]||[];
    // A copy in the court's order: this runs on every Overview refresh, so it must not write the store.
    arr=arr.some(isTeamMatch)?sortTeamMatches(d,undefined,true):individualMatchesInOrder(d,arr);
    const pairs=new Set<string>();
    for(const m of arr){
      if(out.length>=limit)break;
      if(!individualMatchReady(m)||!matchBelongsToCourt(m,court))continue;
      if(isTeamMatch(m)){
        const key=m.teamPair||m.teamNodeId||`${m.teamWhite}|${m.teamRed}`;
        if(pairs.has(key))continue;
        pairs.add(key);
        out.push({white:m.teamWhite||'',red:m.teamRed||'',lookaheadDivision:ksmDivisionName(d)});
      }else out.push({white:m.white||'',red:m.red||'',lookaheadDivision:ksmDivisionName(d)});
    }
  }
  return out;
}
/** Where an undrawn grand champion waits: the court its matches were moved to (#13) when they all were, else its own. */
function undrawnCourt(gc:any){
  const moved=Object.entries(selectMatchCourts(getState())?.[gc.id]||{}).filter(([key])=>KSMEngine.tiebreakMarkerPool(key)===null).map(([,court])=>court);
  // Its matches are not made, so they are counted from its source divisions' winners.
  const n=(gc.sources||[]).length,all=KSMEngine.grandChampionFormat(gc)==='Round Robin'?n*(n-1)/2:n-1;
  return moved.length&&moved.length>=all&&new Set(moved).size===1?moved[0]:KSMEngine.grandChampionCourt(gc)==='split'?KSMEngine.grandChampionFinalCourt(gc):KSMEngine.grandChampionCourt(gc);
}
/** A grand champion on this court that cannot start yet shows as a placeholder: drawn (#210) it says which divisions its next match waits for; one that cannot be drawn as set up has no matches. */
function waitingGrandChampions(court:string){
  const all=selectAllMatches(getState())||{},rows=(selectGrandChampions(getState())||[]) as any[];
  const drawn=rows.map(gc=>({gc,note:gc&&ksmGrandChampionWaiting(gc.id,court)})).filter(x=>x.note)
    .map(({gc,note})=>({white:'',red:'',lookaheadDivision:String(gc.name||'Grand Champion'),lookaheadNote:note}));
  return [...drawn,...rows
    .filter(gc=>gc&&undrawnCourt(gc)===court&&!(all[gc.id]||[]).length)
    .map(gc=>({white:'',red:'',lookaheadDivision:String(gc.name||'Grand Champion'),lookaheadNote:`Waiting for ${(gc.sources||[]).map((x:string)=>ksmDivisionName(x)).join(', ')||'its source divisions'}`}))];
}
function fillFromNextDivisions(court:string,div:string|null,slots:any[]){
  const need=slots.filter(x=>!x).length;
  const found=[...nextDivisionMatches(court,div,need),...waitingGrandChampions(court)].slice(0,need);
  const it=found[Symbol.iterator]();
  return slots.map(x=>x||(it.next().value??null));
}
export function tournamentSummary(){
  const divisions=Object.keys(selectAllMatches(getState())||{});
  return divisions.reduce((sum,div)=>{
    const x=directorDivisionProgress(div,null);
    sum.completed+=x.completed||0;
    if(x.total==null){sum.variable=true;
      // F15: a kachinuki division adds the bouts known so far (played and created) to the total, the
      // same bouts its completed count is taken from, so the overall bar never passes 100%.
      const known=(selectAllMatches(getState())?.[div]||[]).filter(m=>m.type==='kachinuki'||m.type==='teamPlayoff').length;
      sum.total+=Math.max(known,x.completed||0);sum.remaining+=Math.max(0,known-(x.completed||0));
      return sum;}
    sum.total+=x.total;
    sum.remaining+=x.remaining||0;
    return sum;
  },{completed:0,total:0,remaining:0,variable:false});
}
export function renderDirector(){
  ksmRenderOverview();
}

// The Overview's refresh timer (step 4a of #136; was app/js/30-setup-header-and-director.js).
let directorRefreshTimer=null;
// Read and cleared by app/modules/session (ksmResetTournament()).
export function ksmDirectorRefreshTimer(){return directorRefreshTimer}
export function setDirectorRefreshTimer(value?){directorRefreshTimer=value}
export function startDirectorRefresh(){stopDirectorRefresh();renderDirector();directorRefreshTimer=setInterval(()=>{if(!document.getElementById('director')?.classList.contains('hidden'))renderDirector();},5000)}
export function stopDirectorRefresh(){if(directorRefreshTimer){clearInterval(directorRefreshTimer);directorRefreshTimer=null}}
// The visibility listener (app/js, where 30- used to load).
export function initDirectorRefresh(){
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopDirectorRefresh();else if(!document.getElementById('director')?.classList.contains('hidden'))startDirectorRefresh()});
}
