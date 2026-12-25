// Editing a single-elimination bracket's draw by hand, to match a draw made on paper (#118): two players swap places
// before the first match starts. Pure: it reads the stored places and nodes and returns new lists; nothing is applied here.
import { clubGroup } from './pools.ts';
import { matchStarted } from './match-courts.ts';
import type { SingleElimEntrant, SingleElimSource, SingleElimTemplateNode } from './single-elim.ts';

type Places<T> = readonly (T | null | undefined)[];

/** One side of a match in the editor: a place (1-based) and who is on it, or where its player comes from. */
export type BracketEditSide =
  | { kind: 'player'; place: number; name: string; dojo: string }
  /** A place left empty by a No Show or a removed player. */
  | { kind: 'empty'; place: number }
  | { kind: 'winner'; ref: string }
  | { kind: 'bye' };
/** A match with at least one player's place on it; `red` is the bracket's upper (left) side. */
export interface BracketEditMatch { id: string; round: string; red: BracketEditSide; white: BracketEditSide }

/** Whether the bracket can still be edited: none of its matches has a point, a hansoku or a result. */
export function bracketEditable(matches: readonly object[] | null | undefined): boolean {
  return !!matches?.length && !matches.some(matchStarted);
}

/** The matches players start in, in the bracket's order (play-ins first). */
export function bracketEditMatches(places: Places<SingleElimEntrant>, nodes: readonly SingleElimTemplateNode[]): BracketEditMatch[] {
  const side = (s: SingleElimSource | null): BracketEditSide => {
    if (s?.team) { const c = places[s.team - 1]; return c ? { kind: 'player', place: s.team, name: c.name, dojo: c.dojo || '' } : { kind: 'empty', place: s.team }; }
    return s?.ref ? { kind: 'winner', ref: s.ref } : { kind: 'bye' };
  };
  return nodes.filter(n => n.left?.team || n.right?.team).map(n => ({ id: n.id, round: n.round, red: side(n.left), white: side(n.right) }));
}

/** `places` with the players of places `a` and `b` (1-based) swapped; the same list when either place has no player or they are one place. */
export function swapBracketPlaces<T>(places: Places<T>, a: number, b: number): Places<T> {
  const x = places[a - 1], y = places[b - 1];
  if (!x || !y || a === b) return places;
  return places.map((c, i) => (i === a - 1 ? y : i === b - 1 ? x : c));
}

/** The matches where two players of one club (as the draw separates clubs) meet in their first match. */
export function sameClubMatches(matches: readonly BracketEditMatch[]): { id: string; red: string; white: string }[] {
  return matches.flatMap(({ id, red, white }) => (red.kind === 'player' && white.kind === 'player' && red.dojo.trim() && clubGroup(red.dojo.trim()) === clubGroup(white.dojo.trim())
    ? [{ id, red: red.name, white: white.name }] : []));
}

/**
 * Whether the match of node `nodeId` is another match in `now`'s bracket than in `mine`'s: a player on a place that leads to
 * it stands on another place in the other draw (swapped, or drawn again). A score of one is not the other's. A player in only
 * one of the draws (a corrected name, a No Show, a late entry) does not count.
 */
export function bracketMatchRedrawn(mine: Places<SingleElimEntrant>, now: Places<SingleElimEntrant>, nodes: readonly Pick<SingleElimTemplateNode, 'id' | 'left' | 'right'>[], nodeId: string): boolean {
  const same = (a: SingleElimEntrant | null | undefined, b: SingleElimEntrant | null | undefined) => !!a?.name && a.name === b?.name && (a.dojo || '') === (b.dojo || '');
  const elsewhere = (list: Places<SingleElimEntrant>, c: SingleElimEntrant | null | undefined) => list.some(x => same(x, c));
  const seen = new Set<string>();
  const redrawn = (id: string): boolean => {
    const node = seen.has(id) ? undefined : nodes.find(n => n.id === id);
    seen.add(id);
    return !!node && [node.left, node.right].some(s => {
      if (s?.ref) return redrawn(s.ref);
      if (!s?.team) return false;
      const a = mine[s.team - 1], b = now[s.team - 1];
      return !same(a, b) && (elsewhere(now, a) || elsewhere(mine, b));
    });
  };
  return redrawn(nodeId);
}
