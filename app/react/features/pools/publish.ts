// The Pools view's input, built from the store's tournament state plus the engine's helpers (was
// ksmPoolsViewInput() and the editor's input in app/js/41-react-pools.js). Same output as the
// legacy builders gave, which tests/golden/pools/*.json (recorded from the legacy renderer) pin;
// text is what esc() showed (ksmText(), String(x||'')). The state is a parameter: Pools.tsx reads
// it from the store (useStoreSelector), so nothing publishes the input any more. The engine's
// helpers (and the F12 edit copy) are still called through shared/legacy.ts.
import { placeLabel } from '../../../engine/single-elim.ts';
import { legacy } from '../../shared/legacy.ts';
import type { TournamentSliceState } from '../../../store/slices/tournament.ts';
import { bracketEditable, bracketEditMatches, sameClubMatches } from '../../../engine/bracket-edit.ts';
import { isGrandChampionId } from '../../../engine/grand-champion.ts';
import type { SingleElimTemplateNode } from '../../../engine/single-elim.ts';
import type { PoolsInput } from './pools-model.ts';

/** What legacy asked for last (renderPools() asks for the view, or for the open bracket editor; toggleEditPools() for the pool editor). */
export interface PoolsRequest {
  kind: 'pools' | 'editor' | 'bracketEditor';
  div: string;
}

/** The part of the store's tournament state the Pools view reads. */
export type PoolsState = Pick<TournamentSliceState, 'pools' | 'allMatches' | 'divisionTypes' | 'singleElimComps' | 'singleElimNodes' | 'matchCourts'>;

/** Edit Bracket (#118): offered for an individual single elimination with a drawn bracket, locked once a match started; null for any other. */
function bracketEditOffer(state: PoolsState, div: string): 'open' | 'locked' | null {
  if (state.divisionTypes?.[div] !== 'Single Elimination' || isGrandChampionId(div)) return null;
  const players = (state.singleElimComps?.[div] || []).filter(Boolean);
  if (players.length < 2 || !state.singleElimNodes?.[div]?.length || legacy('isReadOnlySession')()) return null;
  return bracketEditable(state.allMatches?.[div]) ? 'open' : 'locked';
}

/** The bracket editor (#118): the matches players start in, on the places being edited. */
export function ksmBracketEditorInput(state: PoolsState, div: string): Extract<PoolsInput, { kind: 'bracketEditor' }> {
  const matches = bracketEditMatches(legacy('ksmBracketEditPlaces')(div), (state.singleElimNodes?.[div] || []) as unknown as SingleElimTemplateNode[]);
  return { kind: 'bracketEditor', division: div, matches, sameClub: sameClubMatches(matches), moved: Object.keys(state.matchCourts?.[div] || {}).length > 0 };
}

/** renderPools() (08) as data. */
export function ksmPoolsViewInput(state: PoolsState, div: string): Extract<PoolsInput, { kind: 'pools' }> {
  const text = legacy('ksmText');
  const isTeamDivision = legacy('isTeamDivision');
  const isTeamRoundRobinDivision = legacy('isTeamRoundRobinDivision');
  const poolPlayerSlot = legacy('poolPlayerSlot');
  const pools = (state.pools?.[div] || []) as Array<{ label?: unknown; players: Parameters<typeof poolPlayerSlot>[0][] }>;
  // The heading printed the label as it is (no esc()); labels are the engine's A, B, C, ...
  const poolData = pools.map(p => ({
    label: String(p.label ?? ''), title: `${isTeamDivision(div) ? 'Team Pool' : 'Pool'} ${p.label}`,
    players: p.players.map((x, idx) => ({ slot: text(poolPlayerSlot(x, idx)), name: text(placeLabel(x)), dojo: text(x.dojo) })),
  }));
  const message = pools.length ? null : (isTeamDivision(div) && state.allMatches?.[div]?.length ? 'Single-elimination team bracket created. Team position matches are available in the Court queue.' : ((state.divisionTypes?.[div] === 'Single Elimination' && state.allMatches?.[div]?.length) ? 'Single-elimination bracket created. Matches are available in the Court queue.' : 'No pools generated yet.'));
  const edit = !!(pools.length && !isTeamRoundRobinDivision(div));
  const rightTitle = isTeamRoundRobinDivision(div) ? 'Team Standings' : 'Championship Preview';
  return { kind: 'pools', pools: poolData, message, edit, bracketEdit: bracketEditOffer(state, div), rightTitle, bracket: legacy('ksmBracket')(div, { courts: true }) };
}

/**
 * toggleEditPools() (16) as data: the editor of the division's pools (slot letters by position).
 * The pools are the F12 edit copy (classic state, ksmPoolEditPools()); classic created it before
 * signalling, so this returns the existing copy.
 */
export function ksmPoolEditorInput(div: string): Extract<PoolsInput, { kind: 'editor' }> {
  const text = legacy('ksmText');
  const poolPlayerSlotLetter = legacy('poolPlayerSlotLetter');
  const pools = legacy('ksmPoolEditPools')(div);
  return {
    kind: 'editor',
    pools: pools.map(p => ({
      label: String(p.label ?? ''), title: `Pool ${text(p.label)}`,
      players: p.players.map((x, idx) => ({ slot: text(poolPlayerSlotLetter(idx)), name: text(placeLabel(x)), dojo: text(x.dojo || '') })),
    })),
    bracket: legacy('ksmBracket')(div, { courts: true }),
  };
}

/** The input of a request (the view or the editor, of its division) over the given state. */
export function poolsInputFor(state: PoolsState, request: PoolsRequest): PoolsInput {
  if (request.kind === 'bracketEditor') return ksmBracketEditorInput(state, request.div);
  return request.kind === 'editor' ? ksmPoolEditorInput(request.div) : ksmPoolsViewInput(state, request.div);
}
