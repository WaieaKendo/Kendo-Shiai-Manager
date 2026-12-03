// Court view commands (step 3 of #15, docs/COMMANDS.md): which court this device scores, and which court Live Scores
// follows. Behaviour as the nav's handlers had it; the nav still closes its own menus (view state stays out of commands).
import {openCourt,openPublicCourt} from '../court/court-match-order.js';
import {pinCourtLocally} from '../sync/sync-state-and-rebase.js';
import {OK} from './result.js';

/** @typedef {import('./result.js').CommandResult} CommandResult */

/** Pins this device to `court` and opens its scoring screen. @param {string} court @returns {CommandResult} */
export function chooseScoringCourt(court){pinCourtLocally(court);openCourt(court);return OK}
/** Points Live Scores at `court` and opens it. @param {string} court @returns {CommandResult} */
export function followLiveCourt(court){openPublicCourt(court);return OK}
