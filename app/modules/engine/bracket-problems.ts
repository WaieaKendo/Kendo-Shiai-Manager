// #215 problem 4: finished bracket matches that cannot be right (a side empty, a feeder match still open), found by
// findAllBracketProblems() (app/engine/bracket-health.ts). Shown only to staff (admin, owner, scorekeeper: every
// session that can write); spectators, the TV and the overlay are read-only sessions and get nothing.
import {getState} from '../../store/index.ts';
import {selectAllMatches,selectChampionshipNodes,selectSingleElimNodes,selectTeamBracketNodes} from '../selectors.ts';
import {findAllBracketProblems} from '../../engine/index.ts';
import type {BracketProblem} from '../../engine/index.ts';
import {isReadOnlySession} from '../session/staff-session-and-library.ts';

/** Every bracket problem of the tournament; [] for a read-only session. */
export function staffBracketProblems():BracketProblem[]{
  if(isReadOnlySession())return [];
  const s=getState();
  return findAllBracketProblems(selectAllMatches(s) as any,{singleElimNodes:selectSingleElimNodes(s) as any,championshipNodes:selectChampionshipNodes(s) as any,teamBracketNodes:selectTeamBracketNodes(s) as any});
}
/** The problem texts for a match of a division's bracket (by its node id), '' when it has none (or for a read-only session). */
export function bracketProblemTextFor(div:string,nodeId:string|undefined):string{
  if(!nodeId)return '';
  return staffBracketProblems().filter(p=>p.division===div&&p.nodeId===nodeId).map(p=>p.text).join(' ');
}
