import {getState} from '../../store/index.ts';
import {selectAllMatches,selectChampionshipNodes,selectSingleElimComps,selectSingleElimNodes,selectTeamBracketNodes} from '../selectors.ts';
import {matchBelongsToCourt} from '../engine/engine-generation.ts';
import {ksmNodeCourt,teamBracketPlaces} from '../engine/engine-pools.ts';
import {isTeamRoundRobinDivision} from '../engine/engine-standings-and-tiebreaks.ts';
import {champWinnerObj} from '../engine/engine-championship.ts';
import {courtSummaryFor} from '../setup/director-progress.ts';
import {ksmBracket,ksmTeamResults} from './court.ts';
import * as KSMEngine from '../../engine/index.ts';
import type {TreeInput,TreeMatchInput,TreeSide,TreeSideInput} from '../../react/shared/ui/bracket-tree-model.ts';
// #218: a drawn bracket as a tree, for the opened bracket (Brackets screen). The names, points and warnings are the
// list's own rows (ksmBracket(), ksmTeamResults()), so the tree and the list cannot disagree; this adds what joins them:
// which match each side comes from, who won, the court and which match is being played. The bracket's left side is
// Red and its right side White, as in the list.

const ABBR:Record<string,string>={'Play-in':'P',Quarterfinal:'QF',Semifinal:'SF',Final:'F'};
/** "QF2": a single elimination's own node id; a championship's (C-Quarterfinal-1) is made from its round and slot. */
const labelOf=(node:any):string=>node.round==='Final'?'Final':!String(node.id).startsWith('C-')?String(node.id):`${ABBR[node.round]||`${String(node.round).replace('Round of ','R')}-`}${node.slot+1}`;

/** The division's bracket as a tree, or null when it has none (pools only, a team round robin, not drawn yet). */
export function ksmBracketTree(div:string):TreeInput|null{
  if(isTeamRoundRobinDivision(div))return null;
  const s=getState(),all=(selectAllMatches(s)?.[div]||[]) as any[];
  const elim=selectSingleElimNodes(s)?.[div]||[],team=selectTeamBracketNodes(s)?.[div]||[],champ=selectChampionshipNodes(s)?.[div]||[];
  const kind=elim.length?'elim':team.length?'team':'champ';
  const nodes=(kind==='elim'?elim:kind==='team'?team:champ) as any[];
  if(!nodes.length)return null;
  const list=kind==='team'?ksmTeamResults(div):ksmBracket(div);
  const rounds:any[]=list.kind==='cards'?(list as any).cards:list.kind==='team-bracket'?(list as any).rounds:[];
  const matchOf=(node:any)=>all.find(m=>kind==='elim'?m.singleElim&&m.elimNodeId===node.id:kind==='team'?m.teamNodeId===node.id:m.championship&&m.champNodeId===node.id);
  const places:any[]=kind==='elim'?selectSingleElimComps(s)?.[div]||[]:kind==='team'?teamBracketPlaces(div):[];
  // An empty place (a player removed after the draw, a No Show) is a bye, as when the winners are advanced (syncIndividualSingleElim).
  const pending=(source:any)=>!!source?.team&&KSMEngine.isPendingPlace(places[source.team-1]);
  const played=(node:any)=>all.some(m=>m.done&&(m.elimNodeId||m.teamNodeId||m.champNodeId)===node.id);
  const empty=(source:any):boolean=>{
    if(!source)return true;
    if(source.team)return !pending(source)&&!(places[source.team-1]?.team||places[source.team-1]?.name);
    if(kind==='team')return false; // syncTeamBracket() waits for a match before this one, whoever is in it
    const from=source.ref&&nodes.find(n=>n.id===source.ref);
    return !!from&&!from.winner&&!played(from)&&empty(from.left)&&empty(from.right);
  };
  const live=new Set<string>();
  KSMEngine.activeCourts(s.tournament?.settings as any).forEach(court=>{
    const now=courtSummaryFor(court),m:any=now.current;
    if(now.division===div&&m&&!m.done&&all.includes(m))live.add(m.elimNodeId||m.champNodeId||m.teamNodeId);
  });
  const winnerOfNode=(node:any,match:any,row:any):TreeSide|undefined=>{
    if(kind==='team')return !node.winner?undefined:node.winner===row.red?'red':node.winner===row.white?'white':undefined;
    const won=match?.done?champWinnerObj(match):null;
    if(!won)return undefined;
    const is=(name:any,dojo:any)=>name===won.name&&(dojo||'')===(won.dojo||'');
    return is(match.red,match.rdojo)?'red':is(match.white,match.wdojo)?'white':won.name===match.red?'red':won.name===match.white?'white':undefined;
  };
  const out:TreeInput={team:kind==='team',rounds:[]};
  for(const {round,rows} of rounds){
    const own=nodes.filter(n=>n.round===round);
    if(kind==='champ')own.sort((a,b)=>a.slot-b.slot);
    if(own.length!==rows.length)return null; // not the bracket the list shows: the list alone
    out.rounds.push({round,matches:own.map((node,i):TreeMatchInput=>{
      const row=rows[i],match=matchOf(node),open=!played(node);
      const side=(source:any,name:string,points:string[],actual:any):TreeSideInput=>{
        if(!source||(open&&empty(source)))return {name:'Bye',points:[],known:false,bye:true,...(source?.ref?{from:source.ref}:{})};
        const from=source.ref?nodes.find(n=>n.id===source.ref):null;
        const known=!!(actual||(from?.winner)||(source.team&&!pending(source)&&(places[source.team-1]?.team||places[source.team-1]?.name)));
        return {name:!known&&from?`Winner ${labelOf(from)}`:name,points:(points||[]).filter(Boolean),known,...(source.ref?{from:source.ref}:{})};
      };
      const on=match?KSMEngine.COURTS.filter(c=>matchBelongsToCourt(match,c)):[ksmNodeCourt(div,kind,node)];
      const bye=!node.left||!node.right||(open&&(empty(node.left)||empty(node.right))),winner=winnerOfNode(node,match,row);
      return {id:node.id,label:labelOf(node),
        red:side(node.left,row.red,row.rp,match?.red||match?.teamRed),white:side(node.right,row.white,row.wp,match?.white||match?.teamWhite),
        ...(winner&&!bye?{winner}:{}),...(!bye&&on.length===1&&on[0]?{court:on[0]}:{}),...(!bye&&live.has(node.id)?{live:true}:{}),
        ...(row.warning?{warning:row.warning}:{}),...(row.reopen?{reopen:true}:{})};
    })});
  }
  return out.rounds.length?out:null;
}
