// Court view commands (step 3 of #15, docs/COMMANDS.md): which court this device scores, and which court Live Scores
// follows. Behaviour as the nav's handlers had it; the nav still closes its own menus (view state stays out of commands).
import {openCourt,openPublicCourt} from '../court/court-match-order.ts';
import {pinCourtLocally} from '../sync/sync-state-and-rebase.js';
import {OK} from './result.ts';
import type {CommandResult} from './result.ts';

/** Pins this device to `court` and opens its scoring screen. */
export function chooseScoringCourt(court:string):CommandResult{pinCourtLocally(court);openCourt(court);return OK}
/** Points Live Scores at `court` and opens it. */
export function followLiveCourt(court:string):CommandResult{openPublicCourt(court);return OK}
