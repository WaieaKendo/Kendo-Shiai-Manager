import {getState} from '../../store/index.ts';
import {selectAllMatches,selectDivisions,selectGenerated} from '../selectors.ts';
import {cloudHeaders,ksmAccount,readTournamentLibrary,renderHomeTournamentLibrary,setSessionRole,writeTournamentLibrary} from '../auth/auth0-access.ts';
import {closeManagementModal,divisionRegenerationStatus} from '../registration/registration.ts';
import {ksmDivisionName,ksmTeamDivisions} from '../registration/team-divisions.ts';
import {KSM_V316_STAFF_SESSION,isReadOnlySession} from '../session/staff-session-and-library.ts';
import {ksmResetTournament,ksmShowLibrary,ksmStartupHasCache,ksmStartupLoadFailed} from '../session/tournament-switcher.ts';
import {formatDiagnosticTime,formatSnapshotBytes} from '../sync/cloud-diagnostics.ts';
import {closeCloudModal,cloudDiagnostics,disconnectCloudSocket,ksmCancelReplace,ksmCloudSavePending,ksmCloudTimer,ksmDeferredRemoteTimer,ksmFileReplace,ksmLocalMutationVersion,ksmQueuedSaveRetryTimer,ksmSaveStatusMode,ksmSaveTimer,setKsmCloudSavePending,setKsmCloudTimer,setKsmConfirmedMutationVersion,setKsmDeferredRemoteRecord,setKsmFileReplace,setKsmLastSuccessfulSaveAt,setKsmOutboxMutationVersion,setKsmQueuedSaveRetryAttempt,setKsmQueuedSaveRetryTimer,setKsmSaveStatusMode,setKsmSaveTimer,showKsmToast} from '../sync/cloud-realtime-save-and-load.ts';
import {clearOutbox,cloudSession,humanSaveAge,ksmClearAutosave,ksmSessionRole,ksmSetting,persistCloudSession,readOutbox,renderPersistentSaveStatus,tournamentSettings} from '../sync/cloud-session-and-autosave.ts';
import {ksmForgetRecording,ksmRecordingOn,ksmSetRecording} from '../recorder/index.ts';
import {KSM_CLOUD_BASE,KSM_CLOUD_RECOVERY_KEY,ksmClearRestoreRecoveries,ksmDeferredSyncTimer,setKsmDeferredSyncRecord,setKsmDeferredSyncTimer} from '../sync/sync-state-and-rebase.ts';
import {ksmDropOutboxesFor} from '../sync/two-tabs.ts';
import {ksmCanManageLibraryTournament,ksmLibraryStaffTokens,ksmRenderLibrary} from './library.ts';
import {ksmHtmlText} from './registration.ts';
import {prepareDrawUpdate} from '../engine/engine-generation.ts';
import {ksmInRunningOrder} from '../setup/divisions-store.ts';
import * as KSMEngine from '../../engine/index.ts';
// ==========================================================
// React shell (app/react/features/shell/, roadmap M.13: the navigation bar and its menus, the
// header's status row and the pop-up dialogs)
// React islands draw the navigation bar (the contents of header nav.minimal-nav), the status row
// (the contents of header .cloud-status-wrap), the Fusen-gachi dialog (#fusenDialog), the
// generation check (#validationModal), Regenerate Single Division (#regenerateModal) and the cloud
// modal (#ksmCloudModal, appended to <body>), mounted by app/react/features/shell/main.tsx. The
// legacy code still decides what is shown and when, and runs every action.
// #136 step 2: the three inputs the islands draw are computed by app/react/features/shell/publish.ts
// (startShellInput(), which main.tsx calls before any island mounts). What stays here is the
// state, because the shell's writers (ksmRenderSessionRole(), ksmRenderSaveStatus(),
// ksmShowValidationDialog(), ksmCloseShellDialog(), the nav menu functions, ...) patch it
// synchronously and read it back (ksmShellHeaderState(), ksmShellDialogsState(), ksmNavOpenMenu /
// ksmNavMenuStyle / ksmNavActive, ksmValidationConfirm, ksmShellDialogKey), and the values they
// patch in (the save status from readOutbox(), the dialog keys, the focus blur) must be worked out
// at call time. The three signal stubs patch that state and signal; publish.ts copies it:
// - ksm:shell-nav (window.ksmShellNavRequested): the open menu, its placement on a phone or tablet
//   and the screen shown (toggleNavMenu(), closeNavMenus(), setNavMenuState(),
//   positionMobileNavMenu() and the resize listener in 23; setActiveNavForView() in 24);
// - ksm:shell-header (window.ksmShellHeaderRequested): the staff button's text, the role, the
//   connection status, the devices online and the save status (setSessionRole() in 33,
//   setConnectionStatus() / renderPersistentSaveStatus() / updateSaveStatus() in 20,
//   renderCloudPresence() in 21);
// - ksm:shell-dialogs (window.ksmShellDialogsRequested): which dialog is shown and what it says
//   (openFusenDialog() / closeFusenDialog() in 22; showValidationDialog(),
//   openRegenerateDivisionDialog(), continueRegenerateDivision() and closeManagementModal() in 03;
//   regenerateSingleDivision() in 08; openTournamentAccess() in 33; cloudDiagnostics(),
//   confirmTournamentFileLoad() and closeCloudModal() in 21).
// A signal sets its flag, so publish.ts also computes an input signalled before the module ran
// (boot code signals first).
// tests/golden/shell/*.json (recorded from the legacy shell) pin the result. Texts are what esc()
// showed after the HTML parser read it (ksmHtmlText(), 43). What a redraw replaced (the dialogs'
// innerHTML, a new cloud modal) lost the focus at that moment; React replaces it later, so the
// focus leaves it here, at the same moment (ksmShellBlurIn()).
// The legacy shell's DOM writing was removed in M.13 (the class and style writes of the menu
// functions and of setActiveNavForView(), the status writers' text writes, openCloudModal() and
// the dialogs' innerHTML); without the React module the header says so (the end of this part).
// Stays legacy: the brand (static markup), the body classes (ksm-staff, ksm-spectator, ...,
// read by the CSS and by code), the spectator banner (installRoleBanner() in 33: an element of
// <body> before the header, sticky at the top, which the CSS selects as a child of <body>; a React
// root needs an element of its own around it, which would change both) and the toast
// (showKsmToast() in 21).
// ==========================================================
// A focused element inside `el` loses the focus, as when the legacy code replaced it.
function ksmShellBlurIn(el?){
  const active=(document.activeElement as HTMLElement|null);
  if(window.ksmShellMounted&&el&&active&&active!==document.body&&el.contains(active))active.blur();
}

// ---------------------------------------------------------- the navigation bar
// The open menu's id, its placement on a phone or tablet ({top,left,right,maxHeight} as CSS texts)
// and the label of the screen shown. Declared without a value: the app's boot code runs before
// this part of app.js, and a value here would undo what it set.
export let ksmNavOpenMenu:string|null|undefined;
export let ksmNavMenuStyle:any;
export let ksmNavActive:string|null|undefined;
// Signal: publish.ts computes the input (with the Courts and TV menus' links, ksmNavLinks()).
export function ksmPublishNav(){
  window.ksmShellNavRequested=true;
  window.dispatchEvent(new CustomEvent('ksm:shell-nav'));
}
// setNavMenuState(menu,open): a menu shown or hidden; hiding it drops its placement.
export function ksmSetNavMenuState(menu?,open?){
  if(!menu)return;
  if(open)ksmNavOpenMenu=menu.id;
  else if(ksmNavOpenMenu===menu.id){ksmNavOpenMenu=null;ksmNavMenuStyle=null}
  ksmPublishNav();
}
// closeNavMenus(exceptId): every menu but that one hidden.
export function ksmCloseNavMenus(exceptId?){
  if(ksmNavOpenMenu&&ksmNavOpenMenu!==exceptId){ksmNavOpenMenu=null;ksmNavMenuStyle=null}
  ksmPublishNav();
}
// positionMobileNavMenu(menu,trigger): on a phone or tablet (900 px or less) the open menu is
// placed under its tile, inside the window, with a height limit.
export function ksmPositionNavMenu(menu?,trigger?){
  if(!menu||!trigger||!window.matchMedia('(max-width:900px)').matches)return;
  const rect=trigger.getBoundingClientRect();
  const margin=12;
  const top=Math.max(margin,Math.min(window.innerHeight-160,rect.bottom+8));
  ksmNavMenuStyle={top:`${top}px`,left:`${margin}px`,right:`${margin}px`,maxHeight:`${Math.max(0,window.innerHeight-top-margin)}px`};
  ksmPublishNav();
}
// The resize listener on a wider window: the open menu hangs from its tile again.
export function ksmUnplaceNavMenu(){
  ksmNavMenuStyle=null;
  ksmPublishNav();
}
// setActiveNavForView(viewId): the tile of the screen shown (the first tile whose text starts with
// the screen's label; the island finds it).
export function ksmSetActiveNav(viewId?){
  const mapping={
    setup:"Setup",
    registration:"Registration",
    score:"Courts",
    public:"Live Scores",
    director:"Overview",
    tv:"TV Display",
    results:"Brackets",
    print:"Export"
  };
  ksmNavActive=mapping[viewId]||null;
  ksmPublishNav();
}

// ---------------------------------------------------------- the status row
let ksmShellHeader:any;
export function ksmShellHeaderState(){
  if(!ksmShellHeader)ksmShellHeader={staffLabel:'Staff Login',role:{text:'Spectator',dataRole:null},connection:{text:'Local',mode:null,title:null},presence:'',save:'Not saved yet'};
  return ksmShellHeader;
}
export function ksmPublishHeader(patch?){
  Object.assign(ksmShellHeaderState(),patch);
  window.ksmShellHeaderRequested=true;
  window.dispatchEvent(new CustomEvent('ksm:shell-header'));
}
// setSessionRole() (33): the role (hidden) and the staff button.
export function ksmRenderSessionRole(){
  ksmPublishHeader({role:{text:ksmSessionRole==='staff'?'Staff':'Spectator',dataRole:String(ksmSessionRole)},staffLabel:ksmSessionRole==='staff'?'Logout':'Staff Login'});
  ksmRenderSaveStatus(ksmPersistentSaveStatusText());
  if(window.ksmLibraryInput?.kind==='library')ksmRenderLibrary(readTournamentLibrary());
}
// setConnectionStatus(text,mode) (20): the mode's label, the mode and the text as the tooltip.
export function ksmRenderConnectionStatus(text?,mode='local'){
  const labels={online:'🟢 Online',offline:'🟠 Offline',connecting:'🟡 Connecting',error:'🔴 Attention',local:'Local'};
  const label=String(labels[mode]||text||'Local');
  ksmPublishHeader({connection:{text:label,mode:String(mode),title:String(text||label)}});
}
// renderPersistentSaveStatus() (20): the save status's text.
export function ksmPersistentSaveStatusText(){
  if(ksmSaveStatusMode==='saving')return 'Saving…';
  if(ksmSaveStatusMode==='syncing')return 'Synchronizing…';
  // A spectator page saves nothing: staff work queued on this device (this tab's after its session
  // expired, or a closed staff tab's) is sent after Staff Login, which the status says.
  if(isReadOnlySession())return ksmSpectatorHoldsStaffWork()?KSM_UNSENT_STAFF_WORK:humanSaveAge();
  if(readOutbox())return 'Not saved · Changes waiting';
  if(ksmSaveStatusMode==='offline'||ksmSaveStatusMode==='error')return 'Save needs attention';
  return humanSaveAge();
}
// renderPersistentSaveStatus() and updateSaveStatus(text) (20): the save status (textContent).
const KSM_UNSENT_STAFF_WORK='Unsent staff changes on this device · Staff Login to send';
function ksmSpectatorHoldsStaffWork(){const q=readOutbox();return q?.role==='staff'&&(!q.tournamentId||q.tournamentId===cloudSession.tournamentId)}
export function ksmRenderSaveStatus(text?){
  const spectator=isReadOnlySession();
  const warning=spectator?ksmSpectatorHoldsStaffWork():!!readOutbox()||['offline','error'].includes(ksmSaveStatusMode);
  const blocked=ksmStartupLoadFailed&&!ksmStartupHasCache;
  // Save now is staff only: on a spectator page Staff Login is the action (the status says so).
  const retry=warning&&!blocked&&!spectator&&!['saving','syncing'].includes(ksmSaveStatusMode);
  const message=text==null?'':String(text),persistent=ksmPersistentSaveStatusText();
  // A backup/load notice must not hide the warning that cloud work is still waiting.
  const save=warning&&message!==persistent?persistent+(message?' · '+message:''):message;
  ksmPublishHeader({save,warning,retry});
}
// renderCloudPresence(clients) (21): the devices online (hidden).
export function ksmRenderPresence(clients?){
  ksmPublishHeader({presence:clients.length?`${clients.length} online`:''});
  ksmRefreshDeleteDevices();
}

// ---------------------------------------------------------- the dialogs
export let ksmShellDialogs:any;
let ksmShellDialogKey:number|undefined;
let ksmValidationConfirm:any;
export function ksmShellDialogsState(){
  if(!ksmShellDialogs)ksmShellDialogs={
    fusen:{open:false},
    lineup:{open:false},
    validation:{open:false,key:0,title:'Tournament Validation',content:null},
    regenerate:{open:false,key:0,title:'Regenerate Division',content:null},
    cloud:null,
  };
  return ksmShellDialogs;
}
function ksmPublishDialogs(part?,value?){
  const d=ksmShellDialogsState();
  d[part]=value;
  window.ksmShellDialogsRequested=true;
  window.dispatchEvent(new CustomEvent('ksm:shell-dialogs'));
}
function ksmNextDialogKey(){ksmShellDialogKey=(ksmShellDialogKey||0)+1;return ksmShellDialogKey}
// openFusenDialog() / closeFusenDialog() (22).
// #38: the dialog asks who won: it also gets the bout's fighters and the court's Red side.
export function ksmSetFusenOpen(open?,info?){ksmPublishDialogs('fusen',{open:!!open,...(open&&info?info:{})})}
// openLineupDialog() / closeLineupDialog() (app/modules/court/team-lineup.ts, #216): the pairing's two teams; a new key per open.
export function ksmSetLineupOpen(open?,info?){ksmPublishDialogs('lineup',{open:!!open,...(open&&info?{...info,key:ksmNextDialogKey()}:{})})}
// closeManagementModal(id) (03): the generation check or Regenerate hidden; whether it was one of
// them.
export function ksmCloseShellDialog(id?){
  if(id!=='validationModal'&&id!=='regenerateModal')return false;
  const part=id==='validationModal'?'validation':'regenerate';
  ksmPublishDialogs(part,{...ksmShellDialogsState()[part],open:false});
  return true;
}
// showValidationDialog(result,onConfirm) (03): the title, the issues or the question, and the
// buttons, drawn afresh; Generate closes it and runs onConfirm (what the legacy code assigned to
// the button's onclick).
export function ksmShowValidationDialog(result?,onConfirm?){
  ksmShellBlurIn(document.getElementById('validationModalBody'));
  ksmShellBlurIn(document.getElementById('validationModalActions'));
  ksmValidationConfirm=result.valid?onConfirm:null;
  const issues=result.issues.map(x=>({
    severity:ksmHtmlText(x.severity),division:ksmHtmlText(ksmDivisionName(x.divisionId||'Tournament')),message:ksmHtmlText(x.message),
    action:x.suggestedAction?ksmHtmlText(x.suggestedAction):'',
  }));
  // Nothing blocks, but there may be warnings to read before Generate (#118: the Draw column).
  ksmPublishDialogs('validation',{open:true,key:ksmNextDialogKey(),
    title:result.valid?'Tournament Validation Passed':'Tournament Validation',
    content:result.valid?{valid:true,...(issues.length?{issues}:{})}:{valid:false,issues}});
}
// The generation check's Generate.
export function ksmConfirmValidation(){
  const onConfirm=ksmValidationConfirm;
  closeManagementModal('validationModal');
  if(onConfirm)onConfirm();
}
function ksmShowRegenerate(title?,content?){
  ksmShellBlurIn(document.getElementById('regenerateModalBody'));
  ksmShellBlurIn(document.getElementById('regenerateModalActions'));
  ksmPublishDialogs('regenerate',{open:true,key:ksmNextDialogKey(),title:String(title),content});
}
// openRegenerateDivisionDialog() (03): every division (set up or generated) with its status; the
// first ready one chosen.
// Owner decision 3 (#29): the Pools tab's Regenerate (ksmRegeneratePoolDivision()) opens it with
// the Pools select's division chosen when it is ready (none chosen when it is not).
export function ksmOpenRegenerateDialog(preferred?){
  // A division added after generation ('new', not drawn yet) is drawn here too, team divisions included.
  // #86: a grand champion's draw follows its source divisions; it is never regenerated by hand.
  const teamIds=selectGenerated(getState())&&tournamentSettings().teamEnabled!=='Disabled'?ksmTeamDivisions().map(d=>d.id):[];
  let all=ksmInRunningOrder([...new Set([...selectDivisions(getState()),...teamIds,...Object.keys(selectAllMatches(getState())||{})])]).filter(d=>d&&!KSMEngine.isGrandChampionId(d));let selected='';
  const choosable=d=>['ready','new'].includes(divisionRegenerationStatus(d));
  if(preferred!==undefined)selected=choosable(preferred)?preferred:null;
  const options=all.map(d=>{let st=divisionRegenerationStatus(d),ready=choosable(d);if(ready&&!selected&&selected!==null)selected=d;return {name:ksmHtmlText(d),label:ksmHtmlText(ksmDivisionName(d)),status:st,checked:ready&&d===selected}});
  ksmShowRegenerate('Regenerate Division',{view:'list',options});
}
// The Pools tab's Regenerate button (app/index.html): Regenerate Single Division for the division
// in the Pools select (owner decision 3; it regenerated the whole tournament, which stays with
// Generate Tournament).
export function ksmRegeneratePoolDivision(){
  const div=window.poolDiv?poolDiv.value:'';
  ksmOpenRegenerateDialog(div||undefined);
}
// continueRegenerateDivision() (03): the division chosen in the list (read from the page) to
// confirm.
export function ksmContinueRegenerateDivision(){
  let selected=((document.querySelector('input[name="regenDiv"]:checked')) as HTMLInputElement|null)?.value;if(!selected){alert('No division is ready to regenerate.');return}const status=divisionRegenerationStatus(selected);if(!['ready','new'].includes(status)){alert('This division cannot be regenerated.');return}
  const update=status==='ready'?prepareDrawUpdate(selected):null;
  if(update){ksmShowRegenerate(`Update ${ksmDivisionName(selected)}?`,{view:'update',division:selected,added:update.added,removed:update.removed,options:update.options});return}
  ksmShowRegenerate(`${status==='new'?'Draw':'Regenerate'} ${ksmDivisionName(selected)}?`,{view:'confirm',division:selected,isNew:status==='new'});
}
// regenerateSingleDivision(div) (08): done.
export function ksmRegenerateDone(div?){
  ksmShowRegenerate('Division Regenerated',{view:'done',division:ksmHtmlText(div),label:ksmHtmlText(ksmDivisionName(div))});
}
// Escape closes the generation check, Regenerate Single Division and the cloud modal (Tournament
// Access, Developer Tools, the Load Tournament File confirmation) as their Close / Cancel button
// or the backdrop does, like the open menu, Fusen-gachi and the Results bracket (quirk pass).
// openCloudModal(title,body) (21): a new cloud modal at the end of <body> (the one open closed
// first).
export function ksmOpenCloudModal(title?,body?){
  // F37: another dialog never silently replaces the Replace question: that is Cancel first.
  if(ksmFileReplace?.record&&body?.kind!=='replace-conflict')ksmCancelReplace();
  ksmShellBlurIn(document.getElementById('ksmCloudModal'));
  ksmPublishDialogs('cloud',{key:ksmNextDialogKey(),title:ksmHtmlText(title),body});
}
// Whether a cloud modal is open (read by app/modules/registration/grand-champion.js).
export function ksmCloudModalOpen(){return !!(typeof ksmShellDialogs==='object'&&ksmShellDialogs?.cloud)}
// closeCloudModal() (21).
export function ksmCloseCloudModal(){
  ksmShellBlurIn(document.getElementById('ksmCloudModal'));
  ksmPublishDialogs('cloud',null);
}
// openTournamentAccess() (33): the spectator link, Copy Link and its QR code.
export function ksmOpenTournamentAccess(link?,qr?){
  ksmOpenCloudModal('Tournament Access',{kind:'access',link:ksmHtmlText(link),copy:String(link),qr:String(qr),canEditSlug:!isReadOnlySession(),slug:cloudSession.slug||''});
}
// cloudDiagnostics() (21): Developer Tools with the details, the snapshot analysis
// (snapshotAnalysisHtml()), the action history analysis (actionHistoryAnalysisHtml(),
// historyEntryCard()) and the buttons ("Retry queued save" with work queued on a staff device).
function ksmSizeText(bytes?){return ksmHtmlText(formatSnapshotBytes(bytes))}
// Owner decision 4 (#29): a court action's label as shown: "Fusen-gachi" reads "Fusen-sho" (the
// stored label in state.courtActionHistory is unchanged, so saved tournaments are unaffected).
function ksmActionLabelText(label?){return String(label??'').replace(/Fusen-gachi/g,'Fusen-sho')}
function ksmHistoryEntryCard(title?,item?){
  if(!item)return {title:ksmHtmlText(title),entry:null};
  const largestChanges=(item.changes||[]).slice(0,6).map(x=>`${x.key}: ${formatSnapshotBytes(x.bytes)}`).join(' • ');
  return {title:ksmHtmlText(title),entry:{heading:`${ksmHtmlText(title)} • #${item.index+1}`,line:`${ksmHtmlText(ksmActionLabelText(item.label))} — ${ksmSizeText(item.totalBytes)}`,changes:ksmHtmlText(largestChanges||'No changed state properties')}};
}
// Owner decision 20 (#29): the sample-data buttons (Load Sample Players / Teams / Tournament,
// + Auto Test Team) show only while this device's test tools are on: body.ksm-test-tools (the
// owner-decisions CSS hides them otherwise), switched in Developer Tools ("Show test tools" /
// "Hide test tools") and kept in this device's storage (not the tournament: nothing is synced).
const KSM_TEST_TOOLS_KEY='ksm-test-tools';
function ksmTestToolsOn(){try{return localStorage.getItem(KSM_TEST_TOOLS_KEY)==='1'}catch(_){return false}}
function ksmApplyTestTools(){if(document.body)document.body.classList.toggle('ksm-test-tools',ksmTestToolsOn())}
export function ksmSetTestTools(on?){
  try{if(on)localStorage.setItem(KSM_TEST_TOOLS_KEY,'1');else localStorage.removeItem(KSM_TEST_TOOLS_KEY)}catch(_){}
  ksmApplyTestTools();
}
// Developer Tools' button: switch them and show Developer Tools again with the new label.
export function ksmToggleTestTools(){ksmSetTestTools(!ksmTestToolsOn());cloudDiagnostics()}
// #184: the same for this device's recording.
export function ksmToggleRecording(){ksmSetRecording(!ksmRecordingOn());cloudDiagnostics()}
export function ksmOpenDiagnostics(details?,analysis?,historyAnalysis?,retry?){
  ksmOpenCloudModal('Developer Tools',{kind:'diagnostics',
    details:details.map(([a,b])=>({label:ksmHtmlText(a),value:ksmHtmlText(b)})),
    analysis:analysis?{
      total:ksmSizeText(analysis.totalBytes),analyzed:ksmHtmlText(formatDiagnosticTime(analysis.analyzedAt)),
      breakdown:(analysis.stateBreakdown||[]).slice(0,16).map(x=>({label:`state.${ksmHtmlText(x.key)}`,value:ksmSizeText(x.bytes),summary:ksmHtmlText(x.summary)})),
      largest:(analysis.largest||[]).slice(0,16).map(x=>({label:ksmHtmlText(x.path),value:ksmSizeText(x.bytes),summary:ksmHtmlText(x.summary)})),
    }:null,
    history:KSMEngine.activeCourts(getState().tournament.settings).map(court=>{const c=historyAnalysis.courts[court];return {court,entries:ksmHtmlText(`${c.entryCount}`),
      total:ksmSizeText(c.totalBytes),average:ksmSizeText(c.averageBytes),largest:ksmSizeText(c.largest?.totalBytes||0),
      cards:[ksmHistoryEntryCard('First entry',c.first),ksmHistoryEntryCard('Latest entry',c.latest),ksmHistoryEntryCard('Largest entry',c.largest)]}}),
    retry:!!retry,testTools:ksmTestToolsOn(),...(ksmSessionRole==='staff'?{recording:ksmRecordingOn()}:{}),canDelete:ksmCanDeleteTournament()});
}
// ---------------------------------------------------------- Delete tournament (issue #26)
// A staff device of the tournament deletes it from Developer Tools: a dialog says it cannot be
// undone, how many devices are connected right now (the live presence list), offers the tournament
// file as a backup, and enables Delete once the tournament's name is typed. The server then keeps a
// tombstone and answers every later request for the ID with 410 {code:'tournament-deleted'}, and
// closes the live connections ('Tournament deleted'). Every device that learns of it (the socket,
// any 410) goes through ksmTournamentGone(): it forgets the tournament (cache, outbox, recovery,
// session, retry timers) and returns to the Tournament Library with a message; nothing is retried.
let ksmDeletingTournamentId:string|null=null;
// Staff of the open cloud tournament (a spectator never sees the action).
// The original (no account) and the final function: the account rule app/js/54-auth0-access.js used to add by reassigning it at
// load (step 3d of #136). No account can be enabled before 54 runs, so until then the final function does what the original did.
function ksmAccountCanDelete(){return ksmSessionRole==='staff'&&!!cloudSession.tournamentId}
export function ksmCanDeleteTournament(){return ksmAccount.enabled?ksmAccount.globalRole==='admin'&&!!ksmAccount.token&&!!cloudSession.tournamentId:ksmAccountCanDelete()}
function ksmDeleteDevices(){return (cloudSession.presence||[]).length}
function ksmDeleteBody(patch?){
  return Object.assign({kind:'delete',name:String(ksmSetting('tName')||''),devices:ksmDeleteDevices(),busy:false,error:''},patch);
}
export function ksmOpenDeleteTournament(){
  if(!ksmCanDeleteTournament())return;
  ksmOpenCloudModal('Delete Tournament',ksmDeleteBody({}));
}
// Republish the open delete dialog with a changed part (the same modal: the typed name stays).
function ksmUpdateDeleteDialog(patch?){
  const cloud=ksmShellDialogsState().cloud;
  if(!cloud||cloud.body.kind!=='delete')return;
  ksmPublishDialogs('cloud',{...cloud,body:{...cloud.body,...patch}});
}
// The devices connected change while the dialog is open.
function ksmRefreshDeleteDevices(){
  const cloud=ksmShellDialogs&&ksmShellDialogs.cloud;
  if(cloud&&cloud.body.kind==='delete'&&!cloud.body.libraryId&&cloud.body.devices!==ksmDeleteDevices())ksmUpdateDeleteDialog({devices:ksmDeleteDevices()});
}
export async function ksmConfirmDeleteTournament(){
  const cloud=ksmShellDialogs&&ksmShellDialogs.cloud,id=cloud?.body?.libraryId||cloudSession.tournamentId;
  if(!id||!cloud||cloud.body.kind!=='delete'||cloud.body.busy)return;
  // A save refused with 401 while the dialog was open made this device a spectator (F33): say so
  // instead of a Delete that silently does nothing; Staff Login, then Delete works again.
  if(cloud.body.libraryId?!ksmCanManageLibraryTournament(id):!ksmCanDeleteTournament()){
    ksmUpdateDeleteDialog({busy:false,error:'This device is no longer logged in as Staff. Use Staff Login again, then delete. Nothing was deleted.'});
    return;
  }
  ksmUpdateDeleteDialog({busy:true,error:''});
  ksmDeletingTournamentId=id;
  try{
    const response=await fetch(`/api/tournaments/${encodeURIComponent(id)}`,{method:'DELETE',headers:cloud.body.libraryId?{...cloudHeaders(),'x-ksm-role':'staff','x-ksm-session-key':ksmLibraryStaffTokens.get(id)}:cloudHeaders()});
    if(cloud.body.libraryId&&id!==cloudSession.tournamentId&&(response.ok||response.status===410)){
      ksmLibraryStaffTokens.delete(id);localStorage.removeItem('ksm.tournament.record:'+id);ksmForgetRecording(id);
      writeTournamentLibrary(readTournamentLibrary().filter(row=>row.id!==id));closeCloudModal();renderHomeTournamentLibrary();showKsmToast('Tournament deleted',4000);return;
    }
    if(response.status===410){ksmDeletingTournamentId=null;ksmTournamentGone(id);return}
    if(response.ok){
      ksmForgetTournament(id);
      closeCloudModal();
      ksmLeaveTournamentAddress();
      ksmShowLibrary({deleted:true});
      showKsmToast('Tournament deleted',4000);
      return;
    }
    const info=await response.json().catch(()=>null);
    if(cloud.body.libraryId&&[401,403].includes(response.status))ksmLibraryStaffTokens.delete(id);
    ksmUpdateDeleteDialog({busy:false,error:response.status===401||response.status===403
      ?'Your Staff session is not valid any more. Use Staff Login again, then delete. Nothing was deleted.'
      :`${(info&&info.error)||`Delete failed (${response.status})`}. Nothing was deleted.`});
  }catch(err){
    console.warn('Delete tournament failed',err);
    ksmUpdateDeleteDialog({busy:false,error:'The server could not be reached. Nothing was deleted.'});
  }finally{ksmDeletingTournamentId=null}
}
// Everything this device keeps for the tournament: its Library entry, queued and recovery copies,
// the autosave, the session and any timer that would send or retry a save.
function ksmForgetTournament(id?){
  if(cloudSession.tournamentId===id)setKsmFileReplace(null);
  localStorage.removeItem('ksm.tournament.record:'+id);
  if(cloudSession.tournamentId===id){clearOutbox();ksmResetTournament()}

  clearTimeout(ksmQueuedSaveRetryTimer);setKsmQueuedSaveRetryTimer(null);setKsmQueuedSaveRetryAttempt(0);setKsmOutboxMutationVersion(0);
  clearTimeout(ksmCloudTimer);setKsmCloudTimer(null);clearTimeout(ksmSaveTimer);setKsmSaveTimer(null);
  clearTimeout(ksmDeferredRemoteTimer);setKsmDeferredRemoteRecord(null);
  clearTimeout(ksmDeferredSyncTimer);setKsmDeferredSyncTimer(null);setKsmDeferredSyncRecord(null);
  const waiting=ksmCloudSavePending;setKsmCloudSavePending(null);
  if(waiting)waiting.resolvers.forEach(resolve=>resolve(false));
  disconnectCloudSocket();
  writeTournamentLibrary(readTournamentLibrary().filter(x=>x.id!==id));
  const outbox=readOutbox();
  if(outbox&&outbox.tournamentId===id)clearOutbox();
  ksmDropOutboxesFor(id);  // F36: also work a closed tab left for it
  ksmClearRestoreRecoveries(id);  // #129: work an Undo regenerate dropped
  ksmForgetRecording(id);  // #184
  try{
    const recovery=JSON.parse(localStorage.getItem(KSM_CLOUD_RECOVERY_KEY)||'null');
    if(recovery&&recovery.outbox&&recovery.outbox.tournamentId===id)localStorage.removeItem(KSM_CLOUD_RECOVERY_KEY);
  }catch(_){localStorage.removeItem(KSM_CLOUD_RECOVERY_KEY)}
  if(cloudSession.tournamentId===id){
    ksmClearAutosave();
    cloudSession.tournamentId=null;cloudSession.revision=0;cloudSession.updatedAt=null;cloudSession.court='';cloudSession.presence=[];
    delete cloudSession.credentials;
    persistCloudSession();
    KSM_CLOUD_BASE.revision=-1;KSM_CLOUD_BASE.payload=null;
    setKsmConfirmedMutationVersion(ksmLocalMutationVersion);
    setKsmSaveStatusMode('saved');setKsmLastSuccessfulSaveAt(0);
  }
  ksmForgotTournament=true;
  sessionStorage.removeItem(KSM_V316_STAFF_SESSION);
  setSessionRole('spectator');
  renderPersistentSaveStatus();
}
// A TV (body.ksm-tv, /t/<id>/tv/a) or any device on the deleted tournament's address leaves it:
// out of TV mode and back to / , so the Library is visible and a reload doesn't reopen the TV view.
function ksmLeaveTournamentAddress(){
  document.body.classList.remove('ksm-tv');
  if(location.pathname!=='/'||location.search)history.replaceState(null,'','/');
}
// The unload autosave (21) writes the screens' leftover data back as this device's autosave, which
// the next start offers to restore: not for a tournament deleted here, while the Library is shown.
let ksmForgotTournament=false;
// Set by app/modules/session (ksmResetTournament(), ksmShowLibrary()) (through a setter: a module cannot assign another module's `let`).
export function setKsmForgotTournament(value?){ksmForgotTournament=value}
// This device learned that tournament `id` was deleted (the socket closed with 'Tournament deleted',
// or a request answered 410 tournament-deleted): forget it and return to the Library. Not for the
// device that is deleting it (its own flow finishes), nor for a tournament it no longer has open
// (unless opening it just failed: fromLoad).
function ksmTournamentGone(id?,fromLoad?){
  if(!id||ksmDeletingTournamentId===id||(id!==cloudSession.tournamentId&&!fromLoad))return false;
  ksmForgetTournament(id);
  closeCloudModal();
  ksmLeaveTournamentAddress();
  ksmShowLibrary({deleted:true});
  showKsmToast('This tournament was deleted',8000,true);
  return true;
}
// The cloud code announces them (ksmAnnounceTournamentGone(), ksmAnnounceSocketEnd(), 21).
// A live connection of `id` ended: told so by the server ('Tournament deleted'), or ended without
// a reason (a refused upgrade shows only as a failed connection): ask whether it is gone.
function ksmCheckGoneAfterSocketEnd(id?,reason?){
  if(reason==='Tournament deleted'){ksmTournamentGone(id);return}
  if(!id||id!==cloudSession.tournamentId||!navigator.onLine||location.protocol==='file:')return;
  fetch(`/api/tournaments/${encodeURIComponent(id)}/status`,{cache:'no-store'}).then(response=>{if(response.status===410)ksmTournamentGone(id)}).catch(()=>{});
}

// confirmTournamentFileLoad() (21, roadmap 0.5): the file's and the open tournament's details,
// what loading it does, Cancel and Replace open tournament / Load as new tournament.
export function ksmOpenFileLoadModal(title?,details?,message?,same?){
  ksmOpenCloudModal(title,{kind:'file',same:!!same,details:details.map(([a,b,id])=>({label:ksmHtmlText(a),value:ksmHtmlText(b),testId:id})),message});
}

// If the React module (app/react/main.tsx, a module script after app.js) did not run, say so in the
// header (e.g. an offline device whose cached copy lacks the module): nothing opens the menus or
// shows the dialogs any more, and the status line is not updated. The bar's plain tiles and Staff
// Login (static markup with their inline handlers) still work. Module scripts run before
// DOMContentLoaded, so a working page never shows this. Existing styles only (.muted-card, .small).
function ksmShowShellModuleMissing(){
  if(window.ksmShellMounted)return;
  const nav=document.querySelector('header.ksm-topbar nav.minimal-nav');
  if(!nav||document.getElementById('shellModuleMissing'))return;
  const notice=document.createElement('div');
  notice.id='shellModuleMissing';notice.className='muted-card';notice.setAttribute('role','alert');notice.setAttribute('data-testid','shell-module-missing');
  notice.innerHTML='<b>Menus and dialogs could not load</b><div class="small">Reload the page. If this device is offline, reconnect once so it can download the current version of the app.</div>';
  nav.before(notice);
}

// Load-time side effects (initReactBridges() in ./index.js runs them from app/main.ts, in the order the file used to load): the two `var`s with a
// value, the test-tools class, and the listeners.
export function initShellBridge(){
  ksmDeletingTournamentId=null;
  ksmForgotTournament=false;
  document.addEventListener('keydown',function(e){
    if(e.key!=='Escape'||!ksmShellDialogs)return;
    if(ksmShellDialogs.cloud)closeCloudModal();
    if(ksmShellDialogs.validation.open)closeManagementModal('validationModal');
    if(ksmShellDialogs.regenerate.open)closeManagementModal('regenerateModal');
  });
  ksmApplyTestTools();
  document.addEventListener('DOMContentLoaded',ksmApplyTestTools);
  window.addEventListener('beforeunload',function(){
    if(ksmForgotTournament&&!cloudSession.tournamentId&&document.body.classList.contains('ksm-home'))ksmClearAutosave();
  });
  window.addEventListener('ksm:tournament-gone',function(event:any){ksmTournamentGone(event.detail.id,event.detail.fromLoad)});
  window.addEventListener('ksm:tournament-socket-end',function(event:any){ksmCheckGoneAfterSocketEnd(event.detail.id,event.detail.reason)});
  document.addEventListener('DOMContentLoaded',ksmShowShellModuleMissing);
}
