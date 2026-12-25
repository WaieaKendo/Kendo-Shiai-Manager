// The Pools view (Registration -> Pools, #poolsReg): the contents of #poolOutput, either the
// division's pools next to its Championship Preview (or a team round robin's Team Standings), or
// the Edit Pool editor (Save Pool Changes, Cancel, pool cards with drop zones between names, the
// Championship Preview).
//
// The legacy app decides what is shown and computes it: renderPools()
// (app/js/08-engine-generation.js) publishes a PoolsInput of kind 'pools' and toggleEditPools()
// (16-court-context-and-pool-editing.js) one of kind 'editor' (ksm:pools, through
// app/js/41-react-pools.js): the pools with their players' slot letters (the engine's
// poolPlayerSlot() / poolPlayerSlotLetter()), the message when there are none, and the court
// screen's bracket data (ksmBracket(), the legacy bracketHtml()). The legacy renderer (the
// innerHTML of renderPools() and toggleEditPools()) is mirrored here: its texts, classes and
// test IDs (pool, pool-title, pool-slot, pool-player, pool-edit, pool-edit-save,
// pool-edit-pool, pool-edit-player, pool-edit-drop), which tests/golden/pools (recorded from
// it) pin. Drag and drop and the buttons call the legacy functions (dragPoolPlayer(),
// dropPoolPlayer(), insertPoolPlayer(), toggleEditPools(), saveEditedPools(), renderPools()).
import type { BracketEditMatch, BracketEditSide } from '../../../engine/bracket-edit.ts';
import { bracketView, type BracketInput, type BracketView } from '../../shared/ui/context-model.ts';

// ------------------------------------------------------------------------------ input

/** The signal legacy sends (app/js/41-react-pools.js); publish.ts recomputes the input on it. */
export const POOLS_EVENT = 'ksm:pools';

/** One player of a pool (text as esc() showed it). */
export interface PoolPlayerInput {
  /** The slot letter: poolPlayerSlot() in the view, poolPlayerSlotLetter(index) in the editor. */
  slot: string;
  name: string;
  dojo: string;
}

/** One pool card. */
export interface PoolInput {
  /** The pool's label as the drag-and-drop handlers get it (jsArg(): String(label ?? '')). */
  label: string;
  /** The heading: "Pool A", "Team Pool A". */
  title: string;
  players: PoolPlayerInput[];
}

export type PoolsInput =
  /** Nothing published yet: the static markup (an empty #poolOutput). */
  | { kind: 'empty' }
  /** renderPools(div). */
  | {
    kind: 'pools';
    pools: PoolInput[];
    /** Without pools: what is shown instead (the bracket messages, "No pools generated yet."). */
    message: string | null;
    /** Edit Pool is offered (pools, not a team round robin). */
    edit: boolean;
    /** Edit Bracket (#118): offered, shown but locked (a match started), or not offered. */
    bracketEdit?: 'open' | 'locked' | null;
    /** "Championship Preview" or "Team Standings". */
    rightTitle: string;
    bracket: BracketInput;
  }
  /** toggleEditPools(): the editor. */
  | { kind: 'editor'; pools: PoolInput[]; bracket: BracketInput }
  /** Edit Bracket (#118). */
  | BracketEditorInput;

export interface BracketEditorInput {
  kind: 'bracketEditor';
  division: string;
  matches: BracketEditMatch[];
  /** First matches between two players of one club: a warning, not a refusal. */
  sameClub: Array<{ id: string; red: string; white: string }>;
  /** Some matches were moved to the other court: saving puts them back on their drawn court. */
  moved: boolean;
}

// ------------------------------------------------------------------------------- view

export const EMPTY_POOLS: PoolsInput = { kind: 'empty' };

export const POOLS_HEADING = 'Pools';
export const EDIT_POOL_TEXT = 'Edit Pool';
export const SAVE_POOLS_TEXT = 'Save Pool Changes';
export const CANCEL_TEXT = 'Cancel';
export const EDITOR_HELP = 'Drag players between pools or drop between names to insert into that position. Top-to-bottom order is always A, B, C, D.';
export const EDITOR_RIGHT_TITLE = 'Championship Preview';

export const BRACKET_EDIT_TEXTS = {
  edit: 'Edit Bracket',
  locked: 'The bracket is locked because a match has started.',
  heading: 'Edit Bracket',
  save: 'Save Bracket Changes',
  help: 'Tap a player, then another, to swap their places. You can also drag one player onto another. The bracket locks when its first match starts.',
  moved: 'Some matches were moved to the other court. If you save a swap, they go back to the court they were drawn on.',
  empty: 'Empty place',
  bye: 'Bye',
  picked: (name: string) => `${name} is picked. Tap the player to swap with, or ${name} again to cancel.`,
  swapped: (a: string, b: string) => `Swapped ${a} and ${b}.`,
  sameClub: (m: { id: string; red: string; white: string }) => `${m.red} and ${m.white} are from the same club and meet in their first match (${m.id}).`,
  winner: (ref: string) => `Winner ${ref}`,
};

/** A player's button: where they are and what a tap does. */
export function bracketSlotLabel(side: { place: number; name: string }, match: string, color: string, picked: { place: number; name: string } | null): string {
  const does = !picked ? 'pick to swap' : picked.place === side.place ? 'picked, tap again to cancel' : `swap with ${picked.name}`;
  return `Place ${side.place}, ${side.name}, ${match} ${color}: ${does}`;
}

export type BracketEditorPlayer = Extract<BracketEditSide, { kind: 'player' }>;

/** The editor's columns: its matches by round, in the bracket's order. */
export function bracketEditRounds(matches: readonly BracketEditMatch[]): Array<{ round: string; matches: BracketEditMatch[] }> {
  const rounds: Array<{ round: string; matches: BracketEditMatch[] }> = [];
  for (const m of matches) {
    const r = rounds.find(x => x.round === m.round);
    if (r) r.matches.push(m); else rounds.push({ round: m.round, matches: [m] });
  }
  return rounds;
}

/** One row of an editor pool card: a drop zone (insert at `index`) or a player (at `index`). */
export type EditorRow =
  | { kind: 'drop'; index: number }
  | { kind: 'player'; index: number; player: PoolPlayerInput };

/** An editor pool card: a drop zone first, then each player followed by a drop zone. */
export function editorRows(pool: PoolInput): EditorRow[] {
  const rows: EditorRow[] = [{ kind: 'drop', index: 0 }];
  pool.players.forEach((player, index) => rows.push({ kind: 'player', index, player }, { kind: 'drop', index: index + 1 }));
  return rows;
}

export type PoolsView =
  | { kind: 'empty' }
  | { kind: 'pools'; pools: PoolInput[]; message: string | null; edit: boolean; bracketEdit: 'open' | 'locked' | null; rightTitle: string; bracket: BracketView }
  | BracketEditorInput
  | { kind: 'editor'; pools: Array<PoolInput & { rows: EditorRow[] }>; rightTitle: string; bracket: BracketView };

export function poolsView(input: PoolsInput): PoolsView {
  switch (input.kind) {
    case 'empty': case 'bracketEditor': return input;
    case 'pools': return {
      kind: 'pools', pools: input.pools, message: input.pools.length ? null : input.message ?? '',
      edit: input.edit, bracketEdit: input.bracketEdit ?? null, rightTitle: input.rightTitle, bracket: bracketView(input.bracket),
    };
    case 'editor': return {
      kind: 'editor', pools: input.pools.map(p => ({ ...p, rows: editorRows(p) })),
      rightTitle: EDITOR_RIGHT_TITLE, bracket: bracketView(input.bracket),
    };
  }
}
