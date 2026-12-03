// Court scoring commands (step 3 of #15, docs/COMMANDS.md): the one place a button, a shortcut or an island calls to
// score a point, give a hansoku, finish a match, or undo/redo. Each runs the existing court action unchanged (the
// action wrapper still records the Undo entry) and returns a CommandResult. No new rule is added in this first step:
// the permission checks stay where they are today.
import {hansoku,nextMatch,point,redo,undo} from '../court/court-scoring-and-history.js';
import {OK,refuse} from './result.js';

/** @typedef {import('./result.js').CommandResult} CommandResult */

/** @param {'W'|'R'} side @param {string} letter @returns {CommandResult} */
export function scorePoint(side,letter){point(side,letter);return OK}
/** @param {'W'|'R'} side @returns {CommandResult} */
export function giveHansoku(side){hansoku(side);return OK}
/** Refused with 'tie-not-allowed' (the existing alert still shows) when the match needs a winner. @returns {CommandResult} */
export function finishMatch(){return nextMatch()===false?refuse('tie-not-allowed'):OK}
/** @returns {CommandResult} */
export function undoAction(){return undo()===false?refuse('nothing-to-do'):OK}
/** @returns {CommandResult} */
export function redoAction(){return redo()===false?refuse('nothing-to-do'):OK}
