// The command registry: everything the inline handlers and the React islands (a separate bundle that cannot import
// app/modules) may call, registered on window.KSMCommands by app/main.ts.
import {chooseScoringCourt,followLiveCourt} from './court-view.ts';
import {reopenBracketMatch} from './bracket.ts';
import {editableResults,previewResultEdit,saveResultEdit} from './edit-result.ts';
import {goToMovedMatch,moveMatches} from './move-match.ts';
import {moveCourtDivision,resetCourtOrder} from './court-order.ts';
import {finishMatch,giveHansoku,redoAction,scorePoint,undoAction} from './court.ts';

export const KSMCommands=Object.freeze({scorePoint,giveHansoku,finishMatch,undoAction,redoAction,chooseScoringCourt,followLiveCourt,reopenBracketMatch,editableResults,previewResultEdit,saveResultEdit,moveMatches,goToMovedMatch,moveCourtDivision,resetCourtOrder});
