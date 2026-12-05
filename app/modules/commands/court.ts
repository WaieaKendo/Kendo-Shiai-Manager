// Court scoring commands (step 3 of #15, docs/COMMANDS.md): the one place a button, a shortcut or an island calls to
// score a point, give a hansoku, finish a match, or undo/redo. Each runs the existing court action unchanged (the
// action wrapper still records the Undo entry) and returns a CommandResult. No new rule is added in this first step:
// the permission checks stay where they are today. nextMatch(), undo() and redo() must return strictly true when they
// acted and false when they refused; anything else is read as a refusal.
import {hansoku,nextMatch,point,redo,undo} from '../court/court-scoring-and-history.ts';
import {OK,refuse} from './result.ts';
import type {CommandResult} from './result.ts';

type Side='W'|'R';

export function scorePoint(side:Side,letter:string):CommandResult{point(side,letter);return OK}
export function giveHansoku(side:Side):CommandResult{hansoku(side);return OK}
/** Refused with 'tie-not-allowed' (the existing alert still shows: a caller must not show a second message) when the match needs a winner. */
export function finishMatch():CommandResult{return nextMatch()!==true?refuse('tie-not-allowed'):OK}
export function undoAction():CommandResult{return undo()!==true?refuse('nothing-to-do'):OK}
export function redoAction():CommandResult{return redo()!==true?refuse('nothing-to-do'):OK}
