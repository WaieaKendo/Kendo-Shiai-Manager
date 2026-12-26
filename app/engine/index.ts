// The engine's public surface. app/modules import it as `import * as KSMEngine from '.../engine/index.ts'`
// (the build bundles it into app.js; app/js/99-window-exports.js also sets window.KSMEngine from it);
// app/react/ imports the modules directly. Add each moved module's exports here.
export {
  poolSizes, clubGroup, shuffleDeterministic, poolPlayerSlotLetter, poolPlayerSlot,
  assignPoolPlayerSlots, buildPools, poolMatchPairs, buildPoolMatches, poolNoShowPlan,
} from './pools.ts';
export type { PoolEntrant, SlottedPlayer, BuiltPool, PoolMatch, PoolNoShowMatch } from './pools.ts';
export { readSettings, DEFAULT_SETTINGS, SETUP_KEYS, SETUP_SELECT_OPTIONS, isSetupKey, normalizeSetup, normalizeSetupValue } from './settings.ts';
export { statusCycle, validationIssue } from './registration.ts';
export { parseDraw, bracketLines, planDrawPositions } from './draw-positions.ts';
export type { DrawPlan, DrawPosition, DrawRow } from './draw-positions.ts';
export {
  isTeamMatch, teamPositionOrder, individualMatchReady, waitsForPlayers, CLAIM_HELD_MS, isIndividualPoolTiebreakMatch, directorMatchLabel,
  matchBelongsToCourtInState,
} from './match-helpers.ts';
export type { HelperMatch } from './match-helpers.ts';
export { formatSnapshotBytes, snapshotValueSummary, normalizeQueueGroupLabel } from './labels.ts';
export {
  normalizeCourt, historyValuesEqual, historyEntryIdentity,
  cloneJson, mergeHistoryEntries, stampHistoryPatchMatchIdentity, nextReadyIndexInState,
} from './sync-helpers.ts';
export { mapQuery, mapLinks, isApplePlatform, preferredMapLink } from './venue.ts';
export type { MapLinks } from './venue.ts';
export { esc, jsArg, printSheet, printNameBlock } from './html-text.ts';
export {
  bracketPairsFromSeeds, poolRowsStillTied, indivNodeHasMatch, canonicalSingleElimMatch, pointsFor,
} from './bracket-helpers.ts';
export type { EntryStatus } from './registration.ts';
export type { SetupKey, TournamentSettings } from './settings.ts';
export {
  matchRequiresWinner, completedResultWinnerValid, completedResultSnapshotValid, scoreWinnerOf, winnerOf,
  pendingTiebreak, initialPoolStandings, tiebreakStatsForPlayers, tiebreakSeriesStats, resolveTiebreakBaseGroup,
  unresolvedRequiredTiebreakGroup, poolStandings, requiredSeedPlaces, makeTiebreakMatch, tiebreakMatchesForGroup, tiebreakBlocks,
} from './standings.ts';
export type {
  StandingsMatch, CompletedResultLike, StandingRow, TiebreakStatsRow, TiedGroup, StandingsPool, TiebreakMatch, TiebreakBlock,
} from './standings.ts';
export {
  championshipTemplateForTotal, championshipTemplateForPools, championshipLabels, firstRoundName, nextRoundFromName, previousRoundName, nextChampRoundName,
  champRoundOrder, roundSequenceFromFirst, roundMatchCount,
  championshipCourtFor, championshipNodesForCourtMode, championshipMatchObjectForNode, buildChampionshipTemplateMatches, poolFinished,
  poolSeedResolution, parseSeedLabel, seedNameForLabel, champWinnerObj, championshipNodeSource,
  syncChampionshipTemplate, sourceLabelForRound, individualPlacements,
} from './championship.ts';
export type {
  ChampSource, ChampNode, ChampMatchLike, Competitor, ChampionshipMatch, SeedResolution as ChampSeedResolution,
  ChampionshipUpdate, Placement,
} from './championship.ts';
export {
  singleElimBracketSize, protectedSeedQuadrant, singleElimSlotInfo, chooseBestSeedSlot, placeIndividualsForSingleElim,
  singleElimCourtFor, buildIndividualSingleElimMatches, indivSide, syncIndividualSingleElim, sideLabelGeneric,
  isPendingPlace, placeLabel, drawPlaces, placeLists, poolSides, hasWinnerSlots, drawLeavesCourtFree, fillWinnerSlots, placeBouts, pendingMatchSideLabel, pendingMatchSources, carriedPlaceStarted, placesToCarry, putPlaces, movedFusenBouts,
} from './single-elim.ts';
export type {
  SingleElimSource, SingleElimTemplateNode, SingleElimNode, SingleElimWinner, SingleElimEntrant, SlotInfo,
  SingleElimMatch, SingleElimMatchLike, SingleElimUpdate,
} from './single-elim.ts';
export {
  teamSlots, slotLabel, teamPairMatchObjects, buildTeamMatches, teamSource, winnerSource, teamNode, teamBracketNodesForCount,
  teamPairMatches, teamPositionMatches, teamPairSummary, teamWinner, teamPairIds, teamSideTeam, nodeHasMatch, nodePairId,
  syncTeamBracket, maybeCreateTeamTiebreak, teamRoundRobinPairResolved, teamStandings, teamRoundRobinProgress,
  teamRoundRobinPlacements, teamNodeSideName, teamFinalPlacements, teamRoundRobinTiebreakPlan, TEAM_ROUND_ROBIN_COUNTED_PLACES, teamRoundRobinCountedPlaces,
  teamRoundRobinMissingDaihyosen, keepTeamPlaces, currentTeamPlaces,
} from './teams.ts';
export type {
  TeamPosition, TeamEntry, TeamBracketSource, TeamBracketNode, TeamPositionMatch, KachinukiStartMatch, TeamBout, TeamMatchLike,
  TeamPairSummary as TeamPairSummaryData, TeamPlayoffSource, TeamPlayoff, TeamRepresentativeType, TeamStandingRow, TeamPlacements,
  TeamDaihyosen, TeamRoundRobinTiebreakType,
} from './teams.ts';
export { kachinukiTransitionState, kachinukiPairWinner, maybeCreateKachinukiNext } from './kachinuki.ts';
export type { KachinukiMatchLike, KachinukiBoutLike, KachinukiTransition, KachinukiPlayoff, KachinukiContinuation, KachinukiNext } from './kachinuki.ts';
export {
  completedResultSnapshot, planCompletedResultRepairs, loadedEliminationRepairPlan, isValidMatchObject,
  individualLogicalMatchKey, uniqueIndividualMatches, legacyTiebreakSyncIdentity, matchSyncIdentity, matchHasSyncIdentity, matchIndexIn, findMatchAgain,
} from './integrity.ts';
export type { CompletedResult, CompletedResultRepair, IdentityMatch } from './integrity.ts';
export { bracketEditable, bracketEditMatches, swapBracketPlaces, sameClubMatches, bracketMatchRedrawn } from './bracket-edit.ts';
export type { BracketEditMatch, BracketEditSide } from './bracket-edit.ts';
export { planDrawUpdate, planBracketUpdate } from './draw-update.ts';
export type { BracketUpdateOption, BracketUpdatePlan, DrawUpdateOption, DrawUpdatePlan } from './draw-update.ts';
export { eligibleIndividuals, eligibleTeams, generateDivision, TEAM_DIVISION, EXHIBITION_DIVISION } from './generation.ts';
export type { CompetitorRow, TeamRow, ExhibitionRow, GenerationInput, DivisionPlan, RoundRobinPool, ExhibitionMatch } from './generation.ts';
export {
  TOURNAMENT_HOME, DEFAULT_TOURNAMENT_SCREEN, routePath, routeUrl, parseRoutePath, parseLegacyLink, resolveUrl, legacyQuery, servesAppShell, servesOverlay,
} from './routes.ts';
export type { Route, RouteCourt, ResolvedUrl } from './routes.ts';
export {
  RENAME_AFTER_DRAW_MESSAGE, RENAME_EMPTY_MESSAGE, DIVISION_STRUCTURE_KEYS, drawMade, presetNames, divisionNamesInUse, isDivision,
  divisionRenameError, renamedDivisionState, rebaseDivisionRenames, orphanedDivisionStructure, withoutDivisionStructure,
  DIVISION_PRESETS, divisionAddError, loadedDivisionCourts, TEAM_COURT_KEY, addedDivision, defaultedDivisionCourts, movedDivision,
  removedDivision, withDivisionCourts, orderedDivisions, courtRunningOrder, divisionsAfter, movedCourtOrder, setupRunningOrder, movedRunningOrder, runningTeamDivisions,
} from './divisions.ts';
export type { DivisionRename, DivisionCourtsState, DivisionListsState, RunningOrderState, RenameState, RefusedRename, RenameRebase } from './divisions.ts';

export { isValidSlug, suggestSlug, RESERVED_SLUGS } from './routes.ts';

export { correctedState, correctionError, drawnPersonRow, earlierIdentities, rebaseNameCorrections } from './name-corrections.ts';
export type { NameCorrection, PersonName } from './name-corrections.ts';
export { migrateTeamDivisions, mergeTeamDivisionRecords, reconcileTeamAssignments, teamDivisionName, LEGACY_TEAM_DIVISION_ID } from './team-divisions.ts';
export type { TeamDivision } from './team-divisions.ts';
export {
  GRAND_CHAMPION_SPLIT_MIN, grandChampionCanSplit, grandChampionCourt, grandChampionFinalCourt,
  GRAND_CHAMPION_PREFIX, GRAND_CHAMPION_FORMATS, GRAND_CHAMPION_POOL_MIN, GRAND_CHAMPION_POOL_MAX, isGrandChampionId, grandChampionEntrants,
  grandChampionSignature, grandChampionFormat, grandChampionCompetitors, drawnEntrants, grandChampionStarted, grandChampionPlan,
  grandChampionFusenBouts, grandChampionPlacements, grandChampionSetupError, newGrandChampion, migrateGrandChampions, sortGrandChampions,
  renameGrandChampionSources, grandChampionName, grandChampionWithdrawn, grandChampionSubstitutions, mergeGrandChampionRecords,
  grandChampionPlaces, startedPlaces, drawnRow, withoutUsedDecisions,
} from './grand-champion.ts';
export type {
  GrandChampion, GrandChampionStandIn, GrandChampionDecision, GrandChampionFormat, GrandChampionAwardMode, SourceResult, GrandChampionEntrant,
  GrandChampionEntrants, GrandChampionStructure, GrandChampionAction,
} from './grand-champion.ts';

export { finishedMatchSummary } from './finished-matches.ts';
export { findAllBracketProblems, findBracketProblems } from './bracket-health.ts';
export type { BracketNodeSets, BracketProblem, HealthMatch, HealthNode } from './bracket-health.ts';
export { boutSides, championshipSides, isBracketBout, leadsTo, seedsOf, settledTeamBracket, strayBouts, winningSide } from './stray-bouts.ts';
export type { BracketBout, BracketCopy } from './stray-bouts.ts';
export { forgetReopenedHistory, forgetTiebreakHistory, planReopen, REOPEN_REMOVE, REOPEN_SET } from './bracket-reopen.ts';
export type { ReopenPlan, ReopenStep } from './bracket-reopen.ts';
export { COURTS, MAIN_COURTS, CENTER_COURT, CENTER_COURT_NAME, activeCourts, finalsOnCenterCourt, isCourt, otherCourts, courtName, byCourt, courtSettingKey } from './courts.ts';
export type { CourtId, CourtSetting, CourtSettings } from './courts.ts';
export { reconcileRosterFollow } from './team-substitution.ts';
export { mergeAwardRows, mergeCompetitorRows, mergeExhibitionRows } from './competitor-merge.ts';
export {
  matchCourtKey, matchCourtKeyForNode, tiebreakSeriesKey, movedCourt, divisionMovedTo, applyMatchCourts, splitByMoves, bracketNodeCourt,
  tiebreakMarkerKey, tiebreakMarkerPool, tiebreakPoolOf, movedCourtFor, openNodes, restOfDivisionKeys, sanitizedMatchCourts, matchStarted, mergeMatchCourts,
  keepOpenMatch, matchesAfter, courtStillUsedBy, finalsOf, guestOnCenterCourt,
} from './match-courts.ts';
export type { MatchCourt, MatchCourts, BracketKind } from './match-courts.ts';
export { changedSides, editedAtOf, editedScoreError, planResultEdit, settleEditedResult } from './edit-result.ts';
export type { EditCopy, EditedScore, EditRules, SettledEdit, SideChange } from './edit-result.ts';
