// The command registry: everything the inline handlers and the React islands (a separate bundle that cannot import
// app/modules) may call, registered on window.KSMCommands by app/main.js.
import {chooseScoringCourt,followLiveCourt} from './court-view.js';
import {finishMatch,giveHansoku,redoAction,scorePoint,undoAction} from './court.js';

export const KSMCommands=Object.freeze({scorePoint,giveHansoku,finishMatch,undoAction,redoAction,chooseScoringCourt,followLiveCourt});
