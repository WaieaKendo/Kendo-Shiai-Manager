// KSM test API: the ONLY place browser tests reach into index.html internals
// (the global `state` object and global functions). Operations tests use are the named members
// below; what a test still needs from the internals goes through `KSMTest.app` (issue #61).
//
// tests/ksm_app.py injects this file into every page it drives (add_init_script),
// so it defines `window.KSMTest` before the app's own scripts run; every member
// looks up app globals lazily, at call time.
//
// Use it only for what the app has no UI for (bulk setup, engine snapshots,
// sync status). When index.html is split into modules / React, update this file
// (and ksm_app.py) instead of the tests.
// The store runs strict in the browser tests, as in the Node tests: a write to a store field that misses the
// conversion throws instead of being applied as in production (app/main.ts, docs/STORE.md section 2 point 8).
window.KSM_STRICT_STORE = true;
window.KSMTest = {
  // Instrument browser capabilities without replacing the timer or its epoch clock.
  installTimerProbes() {
    const probe = window.__ksmTimerProbe = {requests:0,releases:0,buzzers:0,sounds:[],lock:null};
    Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{request:async()=>{
      probe.requests++;
      const lock={released:false,release:async()=>{lock.released=true;probe.releases++}};
      probe.lock=lock;return lock;
    }}});
    const originalFetch=window.fetch;
    window.fetch=(...args)=>{const url=String(args[0]);if(url.includes('/assets/sounds/'))probe.sounds.push(url);return originalFetch(...args)};
    const NativeAudio=window.AudioContext;
    window.AudioContext=class extends NativeAudio {
      createBufferSource(){const oscillator=super.createBufferSource(),start=oscillator.start.bind(oscillator);
        oscillator.start=(...args)=>{probe.buzzers++;return start(...args)};return oscillator;}
    };
  },
  timerProbes() { const p=window.__ksmTimerProbe;return {requests:p.requests,releases:p.releases,buzzers:p.buzzers,sounds:p.sounds}; },
  async timerVisibility(visible) {
    if(!visible)await window.__ksmTimerProbe.lock?.release();
    Object.defineProperty(document,'visibilityState',{configurable:true,value:visible?'visible':'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
  },
  timerStorage() { return Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith('ksm:match-timer:')).map(k=>[k,JSON.parse(localStorage.getItem(k))])); },
  booted() { return window.ksmBootstrapReady === true && typeof state === 'object' && typeof cloudSession === 'object'; },

  // --- Cloud / sync status -----------------------------------------------------
  tournamentId() { return cloudSession.tournamentId || null; },
  revision() { return Number(cloudSession.revision) || 0; },
  role() { return ksmSessionRole; },
  // What the device keeps for its staff session and sends as x-ksm-session-key (a session token
  // after Staff Login; issue #9).
  staffSession() { return sessionKey(); },
  pending() { return localChangesPending(); },
  // Why pending() is true (what wait_idle reports when it times out): each thing that keeps the
  // device "unsaved", plus the last save attempt as the cloud diagnostics recorded it.
  pendingReason() {
    const d = readCloudDiagnosticsState(), socket = typeof ksmCloudSocket === 'object' && ksmCloudSocket;
    return {
      pending: localChangesPending(),
      mutationVersion: ksmLocalMutationVersion, confirmedVersion: ksmConfirmedMutationVersion,
      autosaveTimer: !!ksmSaveTimer, cloudSaveTimer: !!ksmCloudTimer, saveInFlight: ksmCloudSaveInFlight,
      queuedSave: ksmCloudSavePending ? {reason: ksmCloudSavePending.reason, force: !!ksmCloudSavePending.force} : null,
      outbox: KSMTest.outbox(), applyingRemote: ksmApplyingRemoteSnapshot,
      role: ksmSessionRole, revision: KSMTest.revision(), online: navigator.onLine,
      socket: socket ? ['connecting', 'open', 'closing', 'closed'][socket.readyState] : 'none',
      saveStatus: ksmSaveStatusMode,
      lastSave: {attemptId: d.attemptId, stage: d.stage, at: d.lastAttemptAt, httpStatus: d.httpStatus,
                 error: d.errorMessage || '', body: String(d.errorBody || '').slice(0, 200), lastSuccessAt: d.lastSuccessAt, serverRevision: d.serverRevision},
      now: new Date().toISOString(),
    };
  },
  diagnostics() { return readCloudDiagnosticsState(); },
  // Snapshot queued for the cloud (offline, failed save, reload before a save): who queued it, for which tournament.
  outbox() { const o = readOutbox(); return o ? {tournamentId: o.tournamentId, role: o.role, baseRevision: o.baseRevision, reason: o.actions?.[0]?.reason || ''} : null; },
  manualSave() { return saveNow(); },
  autosavePayload() { return JSON.parse(localStorage.getItem(KSM_SAVE_KEY)||'null'); },
  autosaveOrigin() { return localStorage.getItem(KSM_AUTOSAVE_CLOUD_ID); },
  legacyFixture(cloud) {
    return {saveKey:KSM_SAVE_KEY, originKey:KSM_AUTOSAVE_CLOUD_ID,
      sessionKey:KSM_CLOUD_SESSION_KEY,payload:tournamentPayload(),storage:{...localStorage},
      session:cloud?{...cloudSession}: {}};
  },
  seedLegacy(fixture) {
    Object.entries(fixture.storage).forEach(([key,value])=>localStorage.setItem(key,value));
    localStorage.setItem(fixture.saveKey,JSON.stringify(fixture.payload));
    localStorage.removeItem(fixture.originKey);
    localStorage.setItem(fixture.sessionKey,JSON.stringify(fixture.session));
    window.__originWrites=[];
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(this===localStorage&&key===fixture.originKey)window.__originWrites.push(String(value));
      return set.call(this,key,value);
    };
  },
  originWrites() { return window.__originWrites || []; },
  hasAutosave() { return !!localStorage.getItem(KSM_SAVE_KEY); },
  // Deliver a record as if it arrived on the live socket; returns whether it was applied.
  receive(record) { return applyRemoteCloudRecord(record, false, false); },
  // This device's tournament as it would be saved (a copy: change it and hand it to applyLiveUpdate).
  payload() { return tournamentPayload(); },
  // Apply a tournament copy the way an applied live update does (applyRemoteCloudRecord(); also a
  // 409 rebase, the cloud copy loaded, Staff Login with queued work): the state is replaced and
  // every screen redrawn, without the staff device's while-editing deferral.
  applyLiveUpdate(payload) {
    ksmApplyingRemoteSnapshot = true;
    try { applyTournamentPayload(payload, false, {source: 'live sync'}); } finally { ksmApplyingRemoteSnapshot = false; }
  },
  clientId() { return cloudSession.clientId; },
  // F36: what this tab's saves record as updatedBy.clientId (the device's clientId/this tab's id).
  writerId() { return ksmWriterId(); },
  // F37: a Replace from a tournament file is still unsettled (sending, or the director is being asked).
  replacing() { return Boolean(ksmFileReplace); },
  // Count the save conflicts this device meets (HTTP 409 answers to its saves, each followed by
  // a rebase); conflicts() returns the total since watchConflicts().
  watchConflicts() {
    if (window.__ksmTestConflicts) return;
    window.__ksmTestConflicts = {count: 0};
    const orig = window.fetch;
    window.fetch = async function (...args) {
      const response = await orig.apply(this, args);
      if (response.status === 409) window.__ksmTestConflicts.count++;
      return response;
    };
  },
  conflicts() { return window.__ksmTestConflicts?.count || 0; },
  generated() { return !!state.generated && Object.keys(state.allMatches || {}).length > 0; },
  allMatches() { return state.allMatches; },
  pools() { return state.pools; },
  saveNow(label) { criticalAutoSave(label); },
  // Count the saves this device asks for (every scheduleAutoSave()/criticalAutoSave(), also from the
  // document-wide input/change/click listeners, which look them up at call time); savesAsked()
  // returns how many since the last call.
  watchSaves() {
    if (window.__ksmTestSaves) return;
    window.__ksmTestSaves = {count: 0};
    ['scheduleAutoSave', 'criticalAutoSave'].forEach(f => {
      const orig = window[f];
      window[f] = function (...args) { window.__ksmTestSaves.count++; return orig.apply(this, args); };
    });
  },
  savesAsked() { const n = window.__ksmTestSaves?.count || 0; if (window.__ksmTestSaves) window.__ksmTestSaves.count = 0; return n; },
  // Test-only realtime controls. The ping reply is a barrier: all earlier messages on this
  // socket have been handled by the worker before the promise resolves.
  socketBarrier(timeoutMs = 5000) {
    const socket = typeof ksmCloudSocket === 'object' && ksmCloudSocket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return Promise.resolve(false);
    return new Promise(resolve => {
      const timer = setTimeout(() => finish(false), timeoutMs);
      const finish = result => {
        clearTimeout(timer);
        socket.removeEventListener('message', done);
        resolve(result);
      };
      const done = event => {
        let message;
        try { message = JSON.parse(event.data); } catch (_) { return; }
        if (message.type !== 'pong') return;
        finish(true);
      };
      socket.addEventListener('message', done);
      socket.send('ping');
    });
  },
  sendSocketMessage(message) {
    const socket = typeof ksmCloudSocket === 'object' && ksmCloudSocket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  },
  timerMounted() {
    const timer = document.querySelector('[data-testid=match-timer]');
    // Role changes hide the existing court tree before its next render; spectators must see no timer.
    const input = window.ksmMatchTimerInput?.();
    if (!input) return !timer;  // not merely hidden: the island unmounts on its next render (<= 250 ms)
    if (!timer) return false;
    // Same mode and the same tied/untied reading as the court, not just "a timer exists".
    const tv = timer.querySelector('[data-testid=timer-show-tv]');
    return !!timer.querySelector('[data-testid=timer-display]') === input.enabled && (!tv || tv.title.includes('not tied') === !input.tied);
  },
  sendTieFlash() { ksmSendTieFlash(); },
  dispatchTieFlash(message) {
    window.dispatchEvent(new CustomEvent('ksm:tie-flash', {detail: message}));
  },
  disconnectSocket() { disconnectCloudSocket(); },
  // Show a screen without re-running its menu action ('score' has no plain nav item).
  show(view) { navigateTo(view); },
  // Owner decision 20: this device's test tools (the sample-data buttons) on or off.
  testTools(on) { ksmSetTestTools(!!on); },
  // #184: this device's recording: what is kept (of a tournament, the open one) and its switch.
  recording(id) { return ksmRecordingSummary(id); },
  async recordedLabels() {
    await ksmRecordingSummary();
    const db = await new Promise((ok, fail) => { const r = indexedDB.open('ksm-recordings'); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
    const rows = await new Promise((ok, fail) => { const r = db.transaction('entries').objectStore('entries').getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
    db.close();
    return rows.map(row => JSON.parse(row.text).label).filter(Boolean);
  },
  setRecording(on) { ksmSetRecording(!!on); },
  // Render the TV display in this page (a real TV device opens the ?view=tv link).
  renderTv() { renderTvDisplay(); },

  // Gateway to the app's internals (issue #61). Tests that still need an internal (the engine tests that
  // build a tournament state by hand, the golden tests that stage a screen) reach it as
  // KSMTest.app.<name>, never as a bare global, so the day the store (#15) replaces `state`, the
  // functions or the sync variables, only this table changes. Functions are thin pass-throughs;
  // variables are accessors; the few functions a test replaces (stubs) have setters. Assigning to a name
  // without a setter throws (see the Proxy below), so a stub can never silently miss the app.
  // tests/test-api-boundary-test.py fails if a test script reaches an internal any other way.
  localDraft() { return ksmReadLocalDraft(); },
  seedDetachedDraft(payload) { localStorage.setItem(KSM_DETACHED_DRAFT_KEY,JSON.stringify(payload)); },
  shortName() { return {slug:cloudSession.slug||'',pending:ksmPendingSlug}; },
  app: {
    get KSMCommands() { return KSMCommands; },
    flushCloudOutbox: (...a) => flushCloudOutbox(...a),
    takeOverMatch: () => takeOverMatch(),
    showKsmToast: (...a) => { showKsmToast(...a); },
    ksmFetchTournament: (...a) => ksmFetchTournament(...a),
    ksmRenameTournamentSlug: (...a) => ksmRenameTournamentSlug(...a),
    mergeLocalEditsThreeWay: (...a) => mergeLocalEditsThreeWay(...a),
    rebaseLocalPayloadOnRecord: (...a) => rebaseLocalPayloadOnRecord(...a),
    ksmUpNext: (...a) => ksmUpNext(...a),
    downloadTournamentFile: (...a) => downloadTournamentFile(...a),
    triggerLoadTournament: (...a) => triggerLoadTournament(...a),
    loadTournamentFileAsNew: (...a) => loadTournamentFileAsNew(...a),
    manualSaveTournament: (...a) => manualSaveTournament(...a),
    ksmCourtDivisionList: (...a) => ksmCourtDivisionList(...a),
    // A court per match (#13): the one way a match is moved, and the key of the unit that moves.
    ksmSetMatchCourts: (...a) => ksmSetMatchCourts(...a),
    matchCourtKey: m => KSMEngine.matchCourtKey(m),
    ksmRenameSetupDivision: (...a) => ksmRenameSetupDivision(...a),
    ksmRemoveSetupDivision: (...a) => ksmRemoveSetupDivision(...a),
    toggleDivision: (...a) => toggleDivision(...a),
    selectScorekeeperDivision: (...a) => selectScorekeeperDivision(...a),

    // Tournament data and settings (objects: read, and change their fields)
    get state() { return state; },
    // The division lists (divisions, divisionTypes, divisionCourts) are store data (#15 PR 9): a test sets them here,
    // one action; a list it leaves out keeps its value. The team court's entry stays the Setup's (setSetting / teamCourt).
    setDivisionLists: lists => ksmReplaceDivisions(lists.divisions ?? state.divisions, lists.divisionTypes ?? state.divisionTypes, lists.divisionCourts ?? state.divisionCourts),
    // The people (competitors, teams, exhibitions, teamDivisions) are store data too (#15 PR 10): a test sets whole lists
    // here, one tournament/peopleLoaded; a list it leaves out keeps its value, `teamDivisions: undefined` clears it (the
    // app builds it again on its next read). A row is never edited in place: set the list again with the row changed.
    setPeople: lists => ksmLoadPeople(lists),
    // The bouts (allMatches) are store data too (#15 PR 13c-2): a test writes them through the app's write module, one
    // action per call; a bout or a list is never edited in place (frozen in the tests). `set`: the fields to set, in their
    // order; `remove`: the fields to delete. A division's list is stored as given; `setAllMatches` replaces the whole map.
    setAllMatches: map => ksmSetAllMatches(map),
    setDivisionMatches: (div, list) => ksmSetDivisionMatches(div, list),
    updateMatch: (div, index, set, remove = []) => ksmUpdateMatch(div, index, set, remove),
    updateMatches: (div, updates) => ksmUpdateMatches(div, updates),
    // A bout the test holds (read from the list just before, no write between): its fields set through updateMatch(),
    // the bout as it is after returned (the one held keeps its old values).
    updateBout: (m, set, remove = []) => {
      // (by identity; else the bout found again, as the app does: a sync may have given it a new object since)
      const div = m.division, list = state.allMatches?.[div] || [], i = list.includes(m) ? list.indexOf(m) : KSMEngine.matchIndexIn(list, m);
      if (i < 0) throw new Error(`KSMTest.app.updateBout: the bout is not in allMatches[${div}] (read it again)`);
      return ksmUpdateMatch(div, i, set, remove);
    },
    // Results' awards editor and Setup's grand champion rows, as their islands call them (tests/awards-store-test.py).
    // Awards are store data (#15 PR 11): a test sets the list or a row's fields here, one action each; a row is never edited in place.
    setAwards: awards => ksmLoadAwards(awards),
    // The draw (pools, teamPools, brackets, singleElimComps, byeWinners, generated, managementRevision) is store data too
    // (#15 PR 12a): a test sets whole maps here, one action; a key it leaves out keeps its value. An entry is never edited
    // in place: set the map again with the entry changed.
    setDraw: lists => ksmSetDraw('drawEntriesUpdated', lists),
    // The court pointers (courtState, courtActiveDivision, currentByDivision) are store data too (#15 PR 13a): a test sets
    // whole maps here, one action; a map it leaves out keeps its value. A pointer is never edited in place: set the map again.
    setCourtPointers: lists => ksmSetDraw('drawEntriesUpdated', lists),
    setAward: (index, changes) => ksmSetAward(index, changes),
    addResultAward: (...a) => addResultAward(...a),
    removeResultAward: (...a) => removeResultAward(...a),
    ksmSetResultAward: (...a) => ksmSetResultAward(...a),
    ksmMoveGrandChampion: (...a) => ksmMoveGrandChampion(...a),
    ksmToggleGrandChampionSource: (...a) => ksmToggleGrandChampionSource(...a),
    // Registration's operations, as its islands and buttons call them (tests/people-store-test.py).
    addRow: (...a) => addRow(...a),
    addTeamRow: (...a) => addTeamRow(...a),
    addAutoTeam: (...a) => addAutoTeam(...a),
    addExhibitionRow: (...a) => addExhibitionRow(...a),
    cycleCompetitorStatus: (...a) => cycleCompetitorStatus(...a),
    cycleTeamStatus: (...a) => cycleTeamStatus(...a),
    ksmCycleExhibitionStatus: (...a) => ksmCycleExhibitionStatus(...a),
    ksmUpdateCompetitor: (...a) => ksmUpdateCompetitor(...a),
    ksmSetTeamField: (...a) => ksmSetTeamField(...a),
    ksmSetExhibitionField: (...a) => ksmSetExhibitionField(...a),
    ksmRemoveCompetitor: (...a) => ksmRemoveCompetitor(...a),
    ksmRemoveTeam: (...a) => ksmRemoveTeam(...a),
    ksmRemoveExhibition: (...a) => ksmRemoveExhibition(...a),
    ksmImportCSVFile: (...a) => ksmImportCSVFile(...a),
    loadSamples: (...a) => loadSamples(...a),
    loadTeamSamples: (...a) => loadTeamSamples(...a),
    clearCompetitors: (...a) => clearCompetitors(...a),
    clearTeams: (...a) => clearTeams(...a),
    ksmMatchTimerInput: (...a) => ksmMatchTimerInput(...a),
    clearExhibitions: (...a) => clearExhibitions(...a),
    get registrationInputs() { return {players: window.ksmRegistrationPlayersInput, teams: window.ksmRegistrationTeamsInput, exhibitions: window.ksmRegistrationExhibitionsInput}; },
    get cloudSession() { return cloudSession; },
    get APPROVED_DYNAMIC_MATCH_TYPES() { return APPROVED_DYNAMIC_MATCH_TYPES; },
    get KSM_MERGE_LABELS() { return KSM_MERGE_LABELS; },
    // Storage keys
    get KSM_AUTOSAVE_CLOUD_ID() { return KSM_AUTOSAVE_CLOUD_ID; },
    get KSM_CLOUD_OUTBOX_KEY() { return KSM_CLOUD_OUTBOX_KEY; },
    get KSM_CLOUD_SESSION_KEY() { return KSM_CLOUD_SESSION_KEY; },
    get KSM_SAVE_KEY() { return KSM_SAVE_KEY; },
    get KSM_STAFF_TOURNAMENT() { return KSM_STAFF_TOURNAMENT; },
    get KSM_V316_STAFF_SESSION() { return KSM_V316_STAFF_SESSION; },
    // Cloud session, save and sync variables (read and write)
    get ksmApplyingRemoteSnapshot() { return ksmApplyingRemoteSnapshot; }, set ksmApplyingRemoteSnapshot(v) { ksmApplyingRemoteSnapshot = v; },
    get ksmCloudReconnectTimer() { return ksmCloudReconnectTimer; }, set ksmCloudReconnectTimer(v) { ksmCloudReconnectTimer = v; },
    get ksmCloudSaveInFlight() { return ksmCloudSaveInFlight; }, set ksmCloudSaveInFlight(v) { ksmCloudSaveInFlight = v; },
    get ksmCloudSavePending() { return ksmCloudSavePending; }, set ksmCloudSavePending(v) { ksmCloudSavePending = v; },
    get ksmCloudSocket() { return ksmCloudSocket; }, set ksmCloudSocket(v) { ksmCloudSocket = v; },
    get ksmCloudTimer() { return ksmCloudTimer; }, set ksmCloudTimer(v) { ksmCloudTimer = v; },
    get ksmConfirmedMutationVersion() { return ksmConfirmedMutationVersion; }, set ksmConfirmedMutationVersion(v) { ksmConfirmedMutationVersion = v; },
    get ksmDeferredRemoteRecord() { return ksmDeferredRemoteRecord; }, set ksmDeferredRemoteRecord(v) { ksmDeferredRemoteRecord = v; },
    get ksmDeferredSyncRecord() { return ksmDeferredSyncRecord; }, set ksmDeferredSyncRecord(v) { ksmDeferredSyncRecord = v; },
    get ksmLastSuccessfulSaveAt() { return ksmLastSuccessfulSaveAt; }, set ksmLastSuccessfulSaveAt(v) { ksmLastSuccessfulSaveAt = v; },
    get ksmLocalMutationVersion() { return ksmLocalMutationVersion; }, set ksmLocalMutationVersion(v) { ksmLocalMutationVersion = v; },
    get ksmNavActive() { return ksmNavActive; },
    get ksmNavOpenMenu() { return ksmNavOpenMenu; },
    get ksmPendingTournamentFile() { return ksmPendingTournamentFile; }, set ksmPendingTournamentFile(v) { ksmPendingTournamentFile = v; },
    get ksmSaveStatusMode() { return ksmSaveStatusMode; }, set ksmSaveStatusMode(v) { ksmSaveStatusMode = v; },
    get ksmSaveTimer() { return ksmSaveTimer; }, set ksmSaveTimer(v) { ksmSaveTimer = v; },
    get ksmSessionRole() { return ksmSessionRole; }, set ksmSessionRole(v) { ksmSessionRole = v; },
    get ksmStartupHasCache() { return ksmStartupHasCache; }, set ksmStartupHasCache(v) { ksmStartupHasCache = v; },
    get ksmRouteLoading() { return ksmRouteLoading; }, set ksmRouteLoading(v) { ksmRouteLoading = v; },
    get ksmTournamentTransition() { return ksmTournamentTransition; }, set ksmTournamentTransition(v) { ksmTournamentTransition = v; },
    // Functions
    buildPoolMatches: (...a) => buildPoolMatches(...a),
    championshipTemplateForTotal: (...a) => championshipTemplateForTotal(...a),
    matchRequiresWinner: (...a) => matchRequiresWinner(...a),
    matchSyncIdentity: (...a) => matchSyncIdentity(...a),
    addCustomDivision: (...a) => addCustomDivision(...a),
    // Setup's divisions table: what its rows' controls call (#15 PR 9, tests/divisions-store-test.py).
    ksmRenameSetupDivision: (...a) => ksmRenameSetupDivision(...a),
    ksmMoveSetupDivision: (...a) => ksmMoveSetupDivision(...a),
    ksmRemoveSetupDivision: (...a) => ksmRemoveSetupDivision(...a),
    ksmRestoreStandardDivisions: (...a) => ksmRestoreStandardDivisions(...a),
    setDivisionFormat: (...a) => setDivisionFormat(...a),
    setDivisionCourtNow: (...a) => setDivisionCourt(...a),
    loadFullTournament: (...a) => loadFullTournament(...a),
    appendApprovedDynamicMatches: (...a) => appendApprovedDynamicMatches(...a),
    applyIndividualNoShow: (...a) => applyIndividualNoShow(...a),
    applyRemoteCloudRecord: (...a) => applyRemoteCloudRecord(...a),
    applySetupSnapshot: (...a) => applySetupSnapshot(...a),
    ksmSetSetting: (...a) => ksmSetSetting(...a),
    ksmNormalizeTimerSettings: (...a) => ksmNormalizeTimerSettings(...a),
    ksmExhibitionsEnabled: (...a) => ksmExhibitionsEnabled(...a),
    ksmSetting: (...a) => ksmSetting(...a),
    applyTournamentPayload: (...a) => applyTournamentPayload(...a),
    // Since #15 PR 12b the app's builder gives the nodes to its caller's action; here they go into the store as before.
    buildChampionshipTemplateMatches: (div, pairs) => { const draft = {}, out = buildChampionshipTemplateMatches(div, pairs, draft);
      if (draft.championshipNodes) ksmSetDraw('drawEntriesUpdated', ksmDrawWith(div, {championshipNodes: draft.championshipNodes})); return out; },
    buildTV3ViewModel: (...a) => buildTV3ViewModel(...a),
    chooseCourt: (...a) => chooseCourt(...a),
    clearOutbox: (...a) => clearOutbox(...a),
    cloudDiagnostics: (...a) => cloudDiagnostics(...a),
    confirmTournamentFileLoad: (...a) => confirmTournamentFileLoad(...a),
    connectCloudSocket: (...a) => connectCloudSocket(...a),
    courtSummaryFor: (...a) => courtSummaryFor(...a),
    createNewTournament: (...a) => createNewTournament(...a),
    criticalAutoSave: (...a) => criticalAutoSave(...a),
    directorDivisionProgress: (...a) => directorDivisionProgress(...a),
    directorSingleElimTotal: (...a) => directorSingleElimTotal(...a),
    disconnectCloudSocket: (...a) => disconnectCloudSocket(...a),
    generateDivisionState: (...a) => generateDivisionState(...a),
    generatePools: (...a) => generatePools(...a),
    getSetupSnapshot: (...a) => getSetupSnapshot(...a),
    individualLogicalMatchKey: (...a) => individualLogicalMatchKey(...a),
    individualMatchReady: (...a) => individualMatchReady(...a), applyCourtState: (...a) => applyCourtState(...a),
    initCourtStates: (...a) => initCourtStates(...a),
    get initialPoolStandings() { return initialPoolStandings; }, set initialPoolStandings(v) { initialPoolStandings = v; },
    initializeCloudRoleFromUrl: (...a) => initializeCloudRoleFromUrl(...a),
    installRoleBanner: (...a) => installRoleBanner(...a),
    jsArg: (...a) => jsArg(...a),
    ksmDeleteLibraryTournament: (...a) => ksmDeleteLibraryTournament(...a),
    ksmExportLibraryTournament: (...a) => ksmExportLibraryTournament(...a),
    ksmOpenDeleteTournament: (...a) => ksmOpenDeleteTournament(...a),
    ksmPersistentSaveStatusText: (...a) => ksmPersistentSaveStatusText(...a),
    ksmReplaceUrl: (...a) => ksmReplaceUrl(...a),
    ksmSaveShortUrl: (...a) => ksmSaveShortUrl(...a),
    ksmSetActiveNav: (...a) => ksmSetActiveNav(...a),
    ksmShellDialogsState: (...a) => ksmShellDialogsState(...a),
    ksmShowLibrary: (...a) => ksmShowLibrary(...a),
    localChangesPending: (...a) => localChangesPending(...a),
    makeTiebreakMatch: (...a) => makeTiebreakMatch(...a),
    markLocalSave: (...a) => markLocalSave(...a),
    maybeAdvanceChampionship: (...a) => maybeAdvanceChampionship(...a),
    maybeAdvanceIndividualSingleElim: (...a) => maybeAdvanceIndividualSingleElim(...a),
    maybeCreateChampionship: (...a) => maybeCreateChampionship(...a),
    maybeCreateTiebreaks: (...a) => maybeCreateTiebreaks(...a),
    navigateTo: (...a) => navigateTo(...a),
    nextMatch: (...a) => nextMatch(...a),
    undo: (...a) => undo(...a),
    redo: (...a) => redo(...a),
    get noteLocalMutation() { return noteLocalMutation; }, set noteLocalMutation(v) { noteLocalMutation = v; },
    openFusenDialog: (...a) => openFusenDialog(...a),
    openRegistrationTab: (...a) => openRegistrationTab(...a),
    openTournamentAccess: (...a) => openTournamentAccess(...a),
    openTournamentFromHome: (...a) => openTournamentFromHome(...a),
    get pendingTiebreak() { return pendingTiebreak; }, set pendingTiebreak(v) { pendingTiebreak = v; },
    persistCloudSession: (...a) => persistCloudSession(...a),
    get compactCourtActionEntry() { return compactCourtActionEntry; }, set compactCourtActionEntry(v) { compactCourtActionEntry = v; },
    pinCourtLocally: (...a) => pinCourtLocally(...a),
    point: (...a) => point(...a),
    applyLineup: (...a) => applyLineup(...a),
    get poolFinished() { return poolFinished; }, set poolFinished(v) { poolFinished = v; },
    poolMatchPairs: (...a) => poolMatchPairs(...a),
    get poolPositionsResolved() { return poolPositionsResolved; }, set poolPositionsResolved(v) { poolPositionsResolved = v; },
    poolSeedResolution: (...a) => poolSeedResolution(...a),
    get poolStandings() { return poolStandings; }, set poolStandings(v) { poolStandings = v; },
    printDivisionSheet: (...a) => printDivisionSheet(...a),
    readOutbox: (...a) => readOutbox(...a),
    ksmKeepRestoreRecovery: (...a) => ksmKeepRestoreRecovery(...a),
    ksmRestoreRecoveries: (...a) => ksmRestoreRecoveries(...a),
    recomputeChampionshipAdvancement: (...a) => recomputeChampionshipAdvancement(...a),
    regTab: (...a) => regTab(...a),
    regenerateSingleDivision: (...a) => regenerateSingleDivision(...a),
    rememberTournament: (...a) => rememberTournament(...a),
    renderAll: (...a) => renderAll(...a),
    renderCloudPresence: (...a) => renderCloudPresence(...a),
    renderDirector: (...a) => renderDirector(...a),
    renderDivisionSetup: (...a) => renderDivisionSetup(...a),
    renderPools: (...a) => renderPools(...a),
    toggleEditPools: (...a) => toggleEditPools(...a),
    renderHomeTournamentLibrary: (...a) => renderHomeTournamentLibrary(...a),
    renderPersistentSaveStatus: (...a) => renderPersistentSaveStatus(...a),
    renderPublic: (...a) => renderPublic(...a),
    renderContext: (...a) => renderContext(...a),
    renderDivisions: (...a) => renderDivisions(...a),
    renderQueue: (...a) => renderQueue(...a),
    renderScore: (...a) => renderScore(...a),
    setCourtCompletePresentation: (...a) => setCourtCompletePresentation(...a),
    updateScoreTournamentName: (...a) => updateScoreTournamentName(...a),
    updateUndoButton: (...a) => updateUndoButton(...a),
    renderReg: (...a) => renderReg(...a),
    renderResultsDashboard: (...a) => renderResultsDashboard(...a),
    openResultsBracket: (...a) => openResultsBracket(...a),
    closeResultsBracket: (...a) => closeResultsBracket(...a),
    renderTeams: (...a) => renderTeams(...a),
    renderExhibitions: (...a) => renderExhibitions(...a),
    renderTournamentStatus: (...a) => renderTournamentStatus(...a),
    renderTvDisplay: (...a) => renderTvDisplay(...a),
    replaceTournamentFromFile: (...a) => replaceTournamentFromFile(...a),
    requestTournamentGeneration: (...a) => requestTournamentGeneration(...a),
    get resolveTiebreakBaseGroup() { return resolveTiebreakBaseGroup; }, set resolveTiebreakBaseGroup(v) { resolveTiebreakBaseGroup = v; },
    resultPlacements: (...a) => resultPlacements(...a),
    saveNow: (...a) => saveNow(...a),
    saveTournamentToCloudWithReason: (...a) => saveTournamentToCloudWithReason(...a),
    selectScorekeeperDivision: (...a) => selectScorekeeperDivision(...a),
    // The court view is in the store (#15 PR 6): set it through the app's helpers, never `state.currentCourt = …`.
    setCurrentCourt: (...a) => ksmSetCurrentCourt(...a),
    setPublicCourt: (...a) => ksmSetPublicCourt(...a),
    showDivision: (...a) => ksmShowDivision(...a),
    // PR 7: state.matches is derived from the shown division; the shown match and the score pad have their helpers.
    showMatch: (...a) => ksmShowMatch(...a),
    setScore: (...a) => ksmSetScore(...a),
    setConnectionStatus: (...a) => setConnectionStatus(...a),
    setCourtSupportMode: (...a) => setCourtSupportMode(...a),
    setSessionRole: (...a) => setSessionRole(...a),
    // Staff Login's role change (with its court pointer catch-up, #15 PR 6) and closing the tournament (tests/court-pointers-store-test.py).
    ksmAccountSetRole: (...a) => ksmAccountSetRole(...a),
    ksmResetTournament: (...a) => ksmResetTournament(...a),
    show: (...a) => show(...a),
    showHomePage: (...a) => showHomePage(...a),
    sortIndividualDivisionMatches: (...a) => sortIndividualDivisionMatches(...a),
    syncChampionshipTemplate: (...a) => syncChampionshipTemplate(...a),
    syncIndividualSingleElim: (...a) => syncIndividualSingleElim(...a),
    syncSetupHeader: (...a) => syncSetupHeader(...a),
    teamBracketNodesForCount: (...a) => teamBracketNodesForCount(...a),
    tiebreakMatchesForGroup: (...a) => tiebreakMatchesForGroup(...a),
    toggleStaffSession: (...a) => toggleStaffSession(...a),
    tournamentFilePayload: (...a) => tournamentFilePayload(...a),
    tournamentPayload: (...a) => tournamentPayload(...a),
    tournamentSettings: (...a) => tournamentSettings(...a),
    setRepresentative: (...a) => setRepresentative(...a),
    teamRoster: (...a) => teamRoster(...a),
    tournamentSummary: (...a) => tournamentSummary(...a),
    tvAssignedCourt: (...a) => tvAssignedCourt(...a),
    tvIndividualSideLabel: (...a) => tvIndividualSideLabel(...a),
    unresolvedRequiredTiebreakGroup: (...a) => unresolvedRequiredTiebreakGroup(...a),
    updateSaveStatus: (...a) => updateSaveStatus(...a),
    v316StaffPassword: (...a) => v316StaffPassword(...a),
    validateTournament: (...a) => validateTournament(...a),
    writeOutbox: (...a) => writeOutbox(...a),
    ksmRenderTeamDivisions: () => ksmRenderTeamDivisions(),
    // F36: this tab's writer id, its outbox slot, and the rebase (old-client compatibility checks)
    get KSM_TAB_ID() { return KSM_TAB_ID; },
    ksmOutboxKey: (...a) => ksmOutboxKey(...a),
    ksmReleaseReplaceBackups: () => ksmReleaseReplaceBackups(),
    rebaseLocalPayloadOnRecord: (...a) => rebaseLocalPayloadOnRecord(...a),
  },

  // --- Bulk setup without the Setup/Registration UI ------------------------------
  // entries: [{name, format, court, entrants:[{name,dojo,seed,status}]}, {team:true, format, tournament, teams, court}]
  // Mirrors what Setup + Registration + Generate do; used by the golden engine test.
  // Court actions recorded as an older version did (index patches kept): compactCourtActionEntry() off, or back on.
  historyCompaction(on) {
    if (!on && !KSMTest._compact) { KSMTest._compact = KSMTest.app.compactCourtActionEntry; KSMTest.app.compactCourtActionEntry = entry => { const { matchOps, ...older } = entry; return older; }; } // off: an older version's entry (index patches, no match ops)
    if (on && KSMTest._compact) { KSMTest.app.compactCourtActionEntry = KSMTest._compact; KSMTest._compact = null; }
  },
  teamDivisions() { return JSON.parse(JSON.stringify(ksmTeamDivisions())); },
  addTeamDivision(name) { return ksmAddTeamDivision(name); },
  updateTeamDivision(id, patch) { return ksmUpdateTeamDivision(id, patch); },
  moveTeamDivision(id, direction) { return ksmMoveTeamDivision(id, direction); },
  removeTeamDivision(id) { return ksmRemoveTeamDivision(id); },
  assignTeamDivision(index, id) { return ksmAssignTeamDivision(state.teams[index], id); },
  // New registrations (after generation they go to a team division without a draw) and the Regenerate dialog.
  addTeams(rows) { ksmLoadPeople({teams: [...state.teams, ...ksmNewTeamRows(rows)]}); renderTeams(); return state.teams.slice(-rows.length).map(t => t.teamDivisionId); },
  addIndividualDivision(name, format, court, entrants) {
    // The division lists are the store's (#15 PR 9): set through the app's action, as its own code does.
    ksmReplaceDivisions([...state.divisions, name], {...state.divisionTypes, [name]: format}, {...state.divisionCourts, [name]: court});
    ksmLoadPeople({competitors: [...state.competitors, ...entrants.map(e => ({...e, division: name}))]}); renderDivisionSetup(); renderDivisions();
  },
  openRegenerate() { openRegenerateDivisionDialog(); },
  // #86: grand champion rows (Setup's island calls the same actions).
  grandChampions() { return JSON.parse(JSON.stringify(ksmGrandChampions())); },
  addGrandChampion(sources, patch = {}) { const id = ksmAddGrandChampion(); if (id) ksmUpdateGrandChampion(id, {sources, ...patch}); return id; },
  updateGrandChampion(id, patch) { return ksmUpdateGrandChampion(id, patch); },
  swapGrandChampionSources(id, a, b) { return ksmSwapGrandChampionSources(id, a, b); },
  removeGrandChampion(id) { return ksmRemoveGrandChampion(id); },
  grandChampionQuestion() { const c = ksmShellDialogs?.cloud; return c?.body?.kind === 'grand-champion' ? {title: c.title, message: c.body.message, choices: c.body.choices.map(x => x.id)} : null; },
  configure(entries) {
    const divs = entries.filter(d => !d.team), team = entries.find(d => d.team);
    ksmReplaceDivisions(divs.map(d => d.name), Object.fromEntries(divs.map(d => [d.name, d.format])), Object.fromEntries(divs.map(d => [d.name, d.court])));
    ksmLoadPeople({competitors: divs.flatMap(d => d.entrants.map(e => ({...e, division: d.name}))), teams: [], exhibitions: []});
    // The Setup fields are the store's (tournament.settings, #15 PR 8): set through the app, as its own code does.
    ksmSetSetting('teamEnabled', team ? 'Enabled' : 'Disabled');
    if (team) {
      ksmSetSetting('teamFormat', team.format); ksmSetSetting('teamTournamentFormat', team.tournament);
      // The Setup field and its divisionCourts entry together, as the app's own writers do (#15 PR 8b).
      ksmSetTeamCourt(team.court);
      const slots = team.format === '5-Person Team' ? ['senpo','jiho','chuken','fukusho','taisho'] : ['senpo','chuken','taisho'];
      ksmLoadPeople({teams: Array.from({length: team.teams}, (_, i) => {
        const code = String.fromCharCode(65 + i);
        return {team: `Team ${code}`, type: team.format, status: 'Checked', ...Object.fromEntries(slots.map((s, j) => [s, `T${code}${j + 1}`]))};
      })});
    }
    // `teams` may also be the team rows themselves ({team, senpo, chuken, taisho, ...}).
    if (team && Array.isArray(team.teams)) ksmLoadPeople({teams: team.teams.map(t => ({type: team.format, status: 'Checked', ...t}))});
    ksmLoadPeople({teamDivisions: undefined});ksmTeamDivisions(); // the app's own migration (tournament/peopleLoaded)
    // More team divisions: each further {team:true, name, format, tournament, court, teams: [rows]} entry.
    entries.filter(d => d.team).slice(1).forEach(d => {
      const id = ksmAddTeamDivision(d.name || 'Team division');
      ksmUpdateTeamDivision(id, {teamFormat: d.format, teamTournamentFormat: d.tournament, court: d.court});
      ksmLoadPeople({teams: [...JSON.parse(JSON.stringify(state.teams)), ...d.teams.map(t => ({type: d.format, status: 'Checked', ...t, teamDivisionId: id}))]});
    });
    generatePools({validated: true});
  },

  // --- Engine snapshots ------------------------------------------------------------
  matchSummary(m) {
    return m ? ({
      pool: m.pool || null, position: m.position || null, node: m.elimNodeId || m.champNodeId || null,
      court: m.court || null, white: m.white || '', red: m.red || '',
      teams: m.teamWhite || m.teamRed ? `${m.teamWhite || ''} v ${m.teamRed || ''}` : null, type: m.type || null,
      championship: !!m.championship, singleElim: !!m.singleElim, tiebreak: !!m.tiebreak,
      done: !!m.done, wp: m.wp || [], rp: m.rp || [],
      winner: m.done ? (winnerOf(m) || null) : null,
    }) : null;
  },
  structure() {
    const summary = m => KSMTest.matchSummary(m);
    return Object.fromEntries(Object.keys(state.allMatches).filter(div => (state.allMatches[div] || []).length).map(div => [div, {
      pools: (state.pools[div] || []).map(p => ({label: p.label, players: (p.players || []).map(x => x.name)})),
      matches: (state.allMatches[div] || []).map(summary),
    }]));
  },
  finalState() {
    const summary = m => KSMTest.matchSummary(m);
    return Object.fromEntries(Object.keys(state.allMatches).filter(div => (state.allMatches[div] || []).length).map(div => [div, {
      complete: divisionComplete(div),
      matches: (state.allMatches[div] || []).map(summary),
      standings: isTeamDivision(div)
        ? (isTeamRoundRobinDivision(div) ? {team: teamStandings(div).map(r => ({name: r.name, wins: r.wins, pts: r.pts}))} : {})
        : Object.fromEntries((state.pools[div] || []).map(p => [p.label,
            poolStandings(p.label, div).map(r => ({name: r.name, wins: r.wins, pts: r.pts}))])),
      placements: resultPlacements(div).map(r => ({place: r.place, name: r.name})),
    }]));
  },
  standings(div) {
    return Object.fromEntries((state.pools[div] || []).map(p => [p.label, poolStandings(p.label, div).map(r => ({name: r.name, wins: r.wins, pts: r.pts}))]));
  },

  // --- Scorekeeper shortcuts (engine-level, no clicks) ----------------------------
  // Open `court` like the Courts menu does; if it has nothing to play in its current
  // division, move it to the next division with a ready match (the app has no
  // auto-advance yet). Returns the live match object or null when the court is done.
  prepareCourt(court) {
    chooseCourt(court);
    let m = state.matches[state.current];
    if (!individualMatchReady(m) || !matchBelongsToCourt(m, court)) {
      const cs = findNextForCourt(court, null, 0);
      if (!cs || cs.index >= (state.allMatches[cs.division] || []).length) return null;
      applyCourtState(court, cs, true); rememberLocalCourtDivision(court, cs.division); renderScore();
      m = state.matches[state.current];
      if (!individualMatchReady(m)) return null;
    }
    return m;
  },
  mustWin(m) { return matchRequiresWinner(m) || m.singleElim || m.championship || m.tiebreak; },
  // pts: [['W','M'], ['R','K'], ...] — what the point buttons call, then Next Match.
  play(pts) {
    pts.forEach(([side, letter]) => point(side, letter));
    nextMatch();
  },
};

// A test that assigns KSMTest.app.<name> must reach the app's own global: only names with a setter
// accept an assignment, anything else throws instead of overwriting a gateway property.
KSMTest.app = new Proxy(KSMTest.app, {
  set(target, key, value, receiver) {
    if (Object.getOwnPropertyDescriptor(target, key)?.set) return Reflect.set(target, key, value, receiver);
    throw new TypeError(`KSMTest.app.${String(key)} has no setter: add one to tests/lib/ksm-test-api.js to stub it`);
  },
  defineProperty() { throw new TypeError('KSMTest.app cannot be redefined'); },
  deleteProperty() { throw new TypeError('KSMTest.app cannot be changed'); },
});

// Every toast the device showed, in order. A toast is transient (it fades after a few seconds and
// the next one replaces its text), so a test that polls the element can miss one on a slow
// machine; this keeps the history for KsmApp.wait_toast().
(function recordToasts() {
  const seen = [];
  let last = null;
  const read = () => {
    const el = document.getElementById('ksmToast');
    const text = el ? el.textContent : null;
    if (text && text !== last) { seen.push(text); last = text; }
  };
  new MutationObserver(read).observe(document, {subtree: true, childList: true, characterData: true});
  window.KSMTest.toasts = () => { read(); return seen.slice(); };
})();
