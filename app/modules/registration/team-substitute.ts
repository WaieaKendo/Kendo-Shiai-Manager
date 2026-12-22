// A roster edit reaches the bouts that have not started (#216, PR 4b). Editing a team's member in Registration used to
// change nothing in a drawn division (only a regenerate picked it up). The edit now also renames the member in that
// team's upcoming bouts, by planTeamSubstitution() (app/engine/team-substitution.ts): a bout that is done, has points, or
// is held by another device keeps who fought, and a lineup set on purpose at the table (a name that is not the old roster
// one) is left alone.
import {getState} from '../../store/index.ts';
import {selectAllMatches} from '../selectors.ts';
import {planTeamSubstitution} from '../../engine/team-substitution.ts';
import {slotLabel} from '../../engine/teams.ts';
import type {TeamPosition} from '../../engine/teams.ts';
import {ksmUpdateMatches} from '../court/match-writes.ts';
import {claimHeldByOther} from '../court/match-claim.ts';
import {showKsmToast} from '../sync/cloud-realtime-save-and-load.ts';

export const KSM_TEAM_POSITIONS=['senpo','jiho','chuken','fukusho','taisho'] as const;
/** Whether `key` of a team row is a member position. */
export function ksmIsTeamPosition(key?:string):key is TeamPosition{return (KSM_TEAM_POSITIONS as readonly string[]).includes(String(key))}

/**
 * The team's bouts that follow its position `position` changing from `before` to `after` (an empty value is "no one
 * named": the bout shows "<team> <Position>"). Returns how many bouts changed, how many kept who fought, and how many keep
 * a lineup set at the court (#216 Lineup action; counted apart from `kept`).
 */
export function ksmFollowRosterEdit(team:{team?:string,teamDivisionId?:string},position:TeamPosition,before:string,after:string):{changed:number,kept:number,lineup:number}{
  const none={changed:0,kept:0,lineup:0};
  const name=String(team.team||''),div=team.teamDivisionId||'Team Tournament';
  const matches=selectAllMatches(getState())?.[div] as any[]|undefined;
  if(!name||!matches||!matches.length||before===after)return none;
  const placeholder=`${name} ${slotLabel(position)}`;
  const plan=planTeamSubstitution(matches,name,[{position,to:after,from:before||placeholder}],{claimed:b=>!!claimHeldByOther(b)});
  if(plan.edits.length)ksmUpdateMatches(div,plan.edits.map(e=>({index:e.index,set:e.patch})));
  const lineup=plan.kept.filter(k=>k.reason==='lineup').length;
  return {changed:plan.edits.length,kept:plan.kept.length-lineup,lineup};
}

/** The toast after a roster edit that changed or kept bouts (nothing is shown when no bout was affected). */
export function ksmRosterEditNotice(team:{team?:string},position:TeamPosition,after:string,result:{changed:number,kept:number,lineup?:number}){
  if(!result.changed&&!result.kept&&!result.lineup)return;
  const bouts=(n:number)=>`${n} bout${n===1?'':'s'}`;
  const parts=[];
  if(result.changed)parts.push(`${bouts(result.changed)} not yet started now ${result.changed===1?'shows':'show'} ${after||'no one named'}`);
  if(result.kept)parts.push(`${bouts(result.kept)} already played, started or being scored keep${result.kept===1?'s':''} the earlier name`);
  if(result.lineup)parts.push(`${bouts(result.lineup)} keep${result.lineup===1?'s':''} the lineup set at the court`);
  showKsmToast(`${team.team||'Team'} ${slotLabel(position)}: ${parts.join('; ')}.`,8000);
}
