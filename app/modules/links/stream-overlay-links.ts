import {getState} from '../../store/index.ts';
import * as KSMEngine from '../../engine/index.ts';
import {ksmLinkUrl} from './path-urls.ts';
import {closeNavMenus} from '../navigation.ts';
import {copyTextValue} from '../sync/cloud-realtime-save-and-load.ts';
import {cloudSession,saveNow} from '../sync/cloud-session-and-autosave.ts';
import {normalizeCourt} from '../sync/sync-state-and-rebase.ts';
// Step 3d of #136: from app/js/33-stream-overlay-links.js.
// ==========================================================
// Stream overlay links (feat/react-overlay)
// /t/<id>/overlay/a|b (M.9; was /overlay?tournament=<id>&court=A|B, which still works) is a
// read-only React page (app/overlay.html) for
// OBS / PRISM browser sources. The TV menu gets a "copy link" item per court: the React
// navigation bar draws them (app/react/shell/nav-model.ts; they were added here at startup
// until the shell moved to React, M.13).
// ==========================================================
export function streamOverlayLink(court:string):string{if(!cloudSession.tournamentId)return '';return ksmLinkUrl({screen:'overlay',id:cloudSession.tournamentId,court:normalizeCourt(court)})}
export async function copyStreamOverlayLink(court:string){closeNavMenus();if(!cloudSession.tournamentId)await saveNow();const link=streamOverlayLink(court);if(!link){alert('Save the tournament to cloud before copying a stream overlay link.');return}copyTextValue(link,`${KSMEngine.courtName(normalizeCourt(court),getState().tournament.settings)} stream overlay link copied`)}
