// Selectors over the store's state (#15 item 14c, docs/STORE.md section 3): what a module's `state.x` read turns into,
// `selectX(getState())`. Each returns what the `state` getter of that key returns (state.matches is derived as in app-state.ts),
// typed as `state` was (TournamentState, app/types/tournament.d.ts), so a read after a write is the new value. They are
// functions of the two slices (selectDevice, selectTournament: the only selectors in the store bundle, whose exports keep their
// names and are at the size budget, section 5), so these cost the store bundle nothing and the bundler mangles their names.
import {selectDevice,selectTournament} from '../store/index.ts';
import type {RootState} from '../store/index.ts';
type T=TournamentState;
/** The `tournament` slice's field `key`, as `state[key]` was typed. */
export const selectTournamentField=<K extends keyof T>(s:RootState,key:K):T[K]=>(selectTournament(s) as any)[key];
/** `state.currentCourt` (this device's court). */
export const selectCurrentCourt=(s:RootState):T['currentCourt']=>(selectDevice(s) as any).currentCourt;
/** `state.currentDivision`. */
export const selectCurrentDivision=(s:RootState):T['currentDivision']=>selectDevice(s).currentDivision;
/** `state.poolViewDivision`. */
export const selectPoolViewDivision=(s:RootState):T['poolViewDivision']=>selectDevice(s).poolViewDivision;
/** `state.current`: the index of the match this device shows. */
export const selectCurrentIndex=(s:RootState):T['current']=>selectDevice(s).currentMatchIndex;
/** `state.regMode`. */
export const selectRegMode=(s:RootState):T['regMode']=>selectDevice(s).regMode;
/** `state.score`: the pad of this device's court. */
export const selectScore=(s:RootState):T['score']=>(selectDevice(s).activeScore as any)[selectDevice(s).currentCourt||'A'];
/** `state.allMatches`: every division's bouts. */
export const selectAllMatches=(s:RootState):T['allMatches']=>selectTournamentField(s,'allMatches');
/** `state.matches`: the bouts of the division this device shows ([] when it has none). */
export const selectMatches=(s:RootState):T['matches']=>{const div=selectCurrentDivision(s),list=div!=null?selectAllMatches(s)?.[div]:undefined;return Array.isArray(list)?list:[]};
/** `state.courtState`. */
export const selectCourtState=(s:RootState)=>selectTournamentField(s,'courtState');
/** `state.courtActiveDivision`. */
export const selectCourtActiveDivision=(s:RootState)=>selectTournamentField(s,'courtActiveDivision');
/** `state.brackets`. */
export const selectBrackets=(s:RootState)=>selectTournamentField(s,'brackets');
/** `state.teamBracketNodes`. */
export const selectTeamBracketNodes=(s:RootState)=>selectTournamentField(s,'teamBracketNodes');
/** `state.singleElimNodes`. */
export const selectSingleElimNodes=(s:RootState)=>selectTournamentField(s,'singleElimNodes');
/** `state.divisionCourts`. */
export const selectDivisionCourts=(s:RootState)=>selectTournamentField(s,'divisionCourts');
/** `state.matchCourts`: the matches moved to another court (#13); undefined until the first move. */
export const selectMatchCourts=(s:RootState)=>selectTournamentField(s,'matchCourts');
/** `state.divisions`. */
export const selectDivisions=(s:RootState)=>selectTournamentField(s,'divisions');
/** `state.competitors`. */
export const selectCompetitors=(s:RootState)=>selectTournamentField(s,'competitors');
/** `state.teams`. */
export const selectTeams=(s:RootState)=>selectTournamentField(s,'teams');
/** `state.courtActionHistory`. */
export const selectCourtActionHistory=(s:RootState)=>selectTournamentField(s,'courtActionHistory');
/** `state.courtRedoHistory`. */
export const selectCourtRedoHistory=(s:RootState)=>selectTournamentField(s,'courtRedoHistory');
/** `state.divisionTypes`. */
export const selectDivisionTypes=(s:RootState)=>selectTournamentField(s,'divisionTypes');
/** `state.exhibitions`. */
export const selectExhibitions=(s:RootState)=>selectTournamentField(s,'exhibitions');
/** `state.teamDivisions`. */
export const selectTeamDivisions=(s:RootState)=>selectTournamentField(s,'teamDivisions');
/** `state.pools`. */
export const selectPools=(s:RootState)=>selectTournamentField(s,'pools');
/** `state.teamPools`. */
export const selectTeamPools=(s:RootState)=>selectTournamentField(s,'teamPools');
/** `state.singleElimComps`. */
export const selectSingleElimComps=(s:RootState)=>selectTournamentField(s,'singleElimComps');
/** `state.byeWinners`. */
export const selectByeWinners=(s:RootState)=>selectTournamentField(s,'byeWinners');
/** `state.generated`. */
export const selectGenerated=(s:RootState)=>selectTournamentField(s,'generated');
/** `state.managementRevision`. */
export const selectManagementRevision=(s:RootState)=>selectTournamentField(s,'managementRevision');
/** `state.championshipNodes`. */
export const selectChampionshipNodes=(s:RootState)=>selectTournamentField(s,'championshipNodes');
/** `state.teamElimTeams`. */
export const selectTeamElimTeams=(s:RootState)=>selectTournamentField(s,'teamElimTeams');
/** `state.currentByDivision`. */
export const selectCurrentByDivision=(s:RootState)=>selectTournamentField(s,'currentByDivision');
/** `state.grandChampions`. */
export const selectGrandChampions=(s:RootState)=>selectTournamentField(s,'grandChampions');
/** `state.awards`. */
export const selectAwards=(s:RootState)=>selectTournamentField(s,'awards');
/** `state.teamAwardMode` (the Setup field settings.teamAwardMode). */
export const selectTeamAwardMode=(s:RootState)=>(selectTournament(s)).settings.teamAwardMode;
/** `state.publicCourt` (the court Live Scores / the TV follows). */
export const selectPublicCourt=(s:RootState):T['publicCourt']=>(selectDevice(s) as any).publicCourt;
/** `state.hiddenPresets`. */
export const selectHiddenPresets=(s:RootState)=>selectTournamentField(s,'hiddenPresets');
/** `state.divisionOrder` (#200): the combined running order, or undefined. */
export const selectDivisionOrder=(s:RootState)=>selectTournamentField(s,'divisionOrder');
/** `state.courtDivisionOrder` (#13): the courts' own orders, or undefined. */
export const selectCourtDivisionOrder=(s:RootState)=>selectTournamentField(s,'courtDivisionOrder');
/** `state.divisionRenames`. */
export const selectDivisionRenames=(s:RootState)=>selectTournamentField(s,'divisionRenames');
/** `state.nameCorrections`. */
export const selectNameCorrections=(s:RootState)=>selectTournamentField(s,'nameCorrections');
